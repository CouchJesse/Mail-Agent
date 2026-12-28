import type Database from 'better-sqlite3'
import { AuthExpiredError, classifyConnectError } from '../../../shared/errors'
import type { MailWriteService } from '../data-access/MailWriteService'
import { backoffDelay } from './Backoff'

export type PendingOpType = 'seen' | 'flagged' | 'moved' | 'deleted' | 'purged'

export interface RemoteOpTarget {
  localMessageId: string
  remoteId: string | null
  uid: number | null
  folderRemotePath: string | null
}

// 移动/删除回写成功后服务端在目标目录分配的新 UID（COPYUID 映射）
export interface MoveOutcome {
  uid?: number
  uidValidity?: number
}

export interface MailOpsAdapterLike {
  markSeen(target: RemoteOpTarget, seen: boolean): Promise<void>
  markFlagged(target: RemoteOpTarget, flagged: boolean): Promise<void>
  moveMessage(target: RemoteOpTarget, destinationFolder: string): Promise<MoveOutcome | void>
  deleteMessage(target: RemoteOpTarget, trashFolder: string): Promise<MoveOutcome | void>
  // 可选：服务端不支持 UIDPLUS（无 COPYUID）时，按 Message-ID 在目标目录反查新 UID
  resolveMovedUid?(folderRemotePath: string, messageId: string): Promise<number | null>
  // 可选：服务端永久删除（清空已删除/永久删除使用）
  purgeMessage?(target: RemoteOpTarget): Promise<void>
}

export interface PendingOpsServiceOptions {
  now?: () => number
  maxAttempts?: number
}

export interface PendingFlushResult {
  processed: number
  failed: number
  remaining: number
  // 已判定为永久失败（不再自动重试）的操作总数，用于告警
  failedTotal: number
  // 本次被判为不可重试的操作明细（缺少服务端 UID/路径、服务端已不存在等）
  rejected: RejectedOp[]
}

export interface RejectedOp {
  opId: number
  opType: PendingOpType
  messageId: string
  reason: string
}

interface PendingOpRow {
  id: number
  account_id: string
  message_id: string
  op_type: PendingOpType
  payload_json: string
  attempts: number
  next_attempt_at: number | null
  last_error: string | null
  error_category: string | null
  status: string
}

const AUTH_FAILURE_THRESHOLD = 3

export class PendingOpsService {
  private readonly now: () => number
  private readonly maxAttempts: number

  constructor(
    private readonly db: Database.Database,
    private readonly write: MailWriteService,
    options: PendingOpsServiceOptions = {},
  ) {
    this.now = options.now ?? Date.now
    this.maxAttempts = options.maxAttempts ?? 5
  }

  setSeen(accountId: string, messageId: string, seen: boolean): number {
    return this.applyLocalAndEnqueue(accountId, messageId, 'seen', { seen }, () => this.write.updateFlags(messageId, { seen }))
  }

  setFlagged(accountId: string, messageId: string, flagged: boolean): number {
    return this.applyLocalAndEnqueue(accountId, messageId, 'flagged', { flagged }, () => this.write.updateFlags(messageId, { flagged }))
  }

  move(accountId: string, messageId: string, destinationFolderId: string): number {
    return this.applyLocalAndEnqueue(accountId, messageId, 'moved', { folderId: destinationFolderId }, () => this.write.moveMessage(messageId, destinationFolderId))
  }

  remove(accountId: string, messageId: string, trashFolderId: string): number {
    return this.applyLocalAndEnqueue(accountId, messageId, 'deleted', { folderId: trashFolderId }, () => {
      this.write.updateFlags(messageId, { deleted: true })
      this.write.moveMessage(messageId, trashFolderId)
    })
  }

  /**
   * 撤销已删除邮件。
   * - 删除操作尚未回写（pending/failed）：取消该删除操作并只恢复本地，服务器端邮件仍在原目录。
   * - 删除操作已经回写：先记录当前（垃圾箱）目录与新 UID，再恢复本地并加入反向 moved 操作。
   * 返回的 opId 为 0 表示没有新的远端回写需要排队。
   */
  restore(
    accountId: string,
    messageId: string,
    destinationFolderId: string,
  ): { opId: number; canceledDeleteOps: number } {
    return this.db.transaction(() => {
      const message = this.db
        .prepare('SELECT id FROM messages WHERE id = ? AND account_id = ?')
        .get(messageId, accountId) as { id: string } | undefined
      if (!message) throw new Error('邮件不存在或已被永久删除，无法撤销删除')
      const destination = this.db
        .prepare('SELECT remote_path FROM folders WHERE id = ? AND account_id = ?')
        .get(destinationFolderId, accountId) as { remote_path: string | null } | undefined
      if (!destination) throw new Error('原目录已不存在，无法撤销删除')

      const now = this.now()
      // 尚未成功回写的删除操作可以先取消；本地恢复后服务器仍处于原目录，不需要反向 MOVE。
      const deleteOps = this.db
        .prepare(
          "SELECT id FROM pending_ops WHERE account_id = ? AND message_id = ? AND op_type = 'deleted' AND status IN ('pending', 'failed') ORDER BY id DESC",
        )
        .all(accountId, messageId) as Array<{ id: number }>
      if (deleteOps.length > 0) {
        const placeholders = deleteOps.map(() => '?').join(',')
        this.db
          .prepare(`DELETE FROM pending_ops WHERE id IN (${placeholders})`)
          .run(...deleteOps.map((op) => op.id))
        this.write.restoreMessage(messageId, destinationFolderId)
        return { opId: 0, canceledDeleteOps: deleteOps.length }
      }

      // 删除已回写：必须在本地迁移前记录当前所在的垃圾箱目录与最新 UID。
      const source = this.sourceLocation(messageId)
      this.write.restoreMessage(messageId, destinationFolderId)
      const destinationRemotePath = destination.remote_path
      if (!source || destinationRemotePath == null || source.remotePath === destinationRemotePath) {
        return { opId: 0, canceledDeleteOps: 0 }
      }
      const payload = {
        folderId: destinationFolderId,
        sourceUid: source.uid,
        sourceFolderRemotePath: source.remotePath,
      }
      const result = this.db
        .prepare(
          `INSERT INTO pending_ops(account_id, message_id, op_type, payload_json, attempts, next_attempt_at, status, created_at, updated_at)
           VALUES (?, ?, 'moved', ?, 0, ?, 'pending', ?, ?)`,
        )
        .run(accountId, messageId, JSON.stringify(payload), now, now, now)
      return { opId: Number(result.lastInsertRowid), canceledDeleteOps: 0 }
    })()
  }

  // 永久删除（清空已删除 / 单封永久删除）：本地行会被删除，因此把服务端定位信息写进 payload，
  // 回写时不再依赖 messages 行，确保服务器侧真正 expunge，避免下次同步又把邮件拉回来
  enqueuePurge(
    accountId: string,
    target: { uid: number | null; folderRemotePath: string | null; localMessageId?: string },
  ): number {
    if (target.uid == null || !target.folderRemotePath) return 0
    const payload = { uid: target.uid, folderRemotePath: target.folderRemotePath, purge: true }
    const messageId = target.localMessageId ?? `purged:${accountId}:${target.folderRemotePath}:${target.uid}`
    const now = this.now()
    const result = this.db
      .prepare(`INSERT INTO pending_ops(account_id, message_id, op_type, payload_json, attempts, next_attempt_at, status, created_at, updated_at)
        VALUES (?, ?, 'purged', ?, 0, ?, 'pending', ?, ?)`)
      .run(accountId, messageId, JSON.stringify(payload), now, now, now)
    return Number(result.lastInsertRowid)
  }

  private applyLocalAndEnqueue(accountId: string, messageId: string, opType: PendingOpType, payload: Record<string, unknown>, applyLocal: () => void): number {
    let opId = 0
    this.db.transaction(() => {
      const now = this.now()
      // 必须在本地迁移之前记录源位置：移动/删除会改变邮件所属目录与 UID，
      // 之后回写只能拿到目标侧信息，导致服务端按「目标目录 + 源目录 UID」去找邮件而失败
      const source = this.sourceLocation(messageId)
      const canSync = source != null && (!payload.folderId || this.folderRemotePath(payload.folderId as string) != null)
      applyLocal()
      // 没有服务端定位信息（本地邮件/本地发送副本/本地目录）时只在本地生效，不入队避免必然失败
      if (!canSync) return
      const enriched = source ? { ...payload, sourceUid: source.uid, sourceFolderRemotePath: source.remotePath } : payload
      const result = this.db.prepare(`INSERT INTO pending_ops(account_id, message_id, op_type, payload_json, attempts, next_attempt_at, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, 0, ?, 'pending', ?, ?)`)
        .run(accountId, messageId, opType, JSON.stringify(enriched), now, now, now)
      opId = Number(result.lastInsertRowid)
    })()
    return opId
  }

  // 记录邮件当前所在目录的远程路径与 UID（必须在本地移动/删除之前调用）
  private sourceLocation(messageId: string): { uid: number; remotePath: string } | null {
    const row = this.db
      .prepare('SELECT m.uid AS uid, f.remote_path AS remotePath FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.id = ?')
      .get(messageId) as { uid: number | null; remotePath: string | null } | undefined
    if (!row || row.uid == null || !row.remotePath) return null
    return { uid: Number(row.uid), remotePath: row.remotePath }
  }

  async flush(accountId: string, adapter: MailOpsAdapterLike): Promise<PendingFlushResult> {
    const now = this.now()
    const ops = this.db
      .prepare("SELECT * FROM pending_ops WHERE account_id = ? AND status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= ?) ORDER BY id ASC")
      .all(accountId, now) as PendingOpRow[]

    let processed = 0
    let failed = 0
    const rejected: RejectedOp[] = []

    for (const op of ops) {
      const target = this.resolveTarget(op)
      if (!target) {
        this.db.prepare('DELETE FROM pending_ops WHERE id = ?').run(op.id)
        processed += 1
        continue
      }
      // 目标邮件缺少服务端定位信息时，重试多少次都不会成功，直接判定永久失败并告警
      const invalidReason = this.invalidTargetReason(target)
      if (invalidReason) {
        this.markPermanentFailure(op, invalidReason)
        rejected.push({ opId: op.id, opType: op.op_type, messageId: op.message_id, reason: invalidReason })
        failed += 1
        continue
      }
      try {
        const outcome = await this.executeOp(adapter, op, target)
        // 移动/删除成功后服务端会分配新 UID：立即刷新本地行，否则后续「清空已删除」会拿旧 UID 去 expunge
        if (op.op_type === 'moved' || op.op_type === 'deleted') {
          const uid = outcome?.uid ?? (await this.resolveUidAfterMove(adapter, op))
          if (uid != null) this.refreshMovedUid(op, uid)
        }
        if (op.op_type === 'purged') this.dropLocalCopies(op.account_id, target)
        this.db.prepare('DELETE FROM pending_ops WHERE id = ?').run(op.id)
        processed += 1
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const category = classifyConnectError(error)
        const attempts = op.attempts + 1

        if (category === 'auth_failed') {
          this.db.prepare("UPDATE pending_ops SET attempts = ?, last_error = ?, error_category = 'auth_failed', updated_at = ? WHERE id = ?")
            .run(attempts, message, this.now(), op.id)
          const authCount = this.db
            .prepare("SELECT COUNT(*) AS c FROM pending_ops WHERE account_id = ? AND status = 'pending' AND error_category = 'auth_failed'")
            .get(accountId) as { c: number }
          if (authCount.c >= AUTH_FAILURE_THRESHOLD) {
            throw new AuthExpiredError('服务器连续认证失败，请重新授权或检查凭据')
          }
          failed += 1
          continue
        }

        // 服务端已不存在该邮件/目录等永久错误：不再退避重试，标记失败等待告警与人工确认
        if (this.isPermanentError(message)) {
          this.markPermanentFailure(op, message)
          rejected.push({ opId: op.id, opType: op.op_type, messageId: op.message_id, reason: message })
          failed += 1
          continue
        }

        if (attempts >= this.maxAttempts) {
          this.db.prepare("UPDATE pending_ops SET attempts = ?, status = 'failed', last_error = ?, error_category = 'network', updated_at = ? WHERE id = ?")
            .run(attempts, message, this.now(), op.id)
        } else {
          this.db.prepare("UPDATE pending_ops SET attempts = ?, next_attempt_at = ?, last_error = ?, error_category = 'network', updated_at = ? WHERE id = ?")
            .run(attempts, this.now() + backoffDelay(attempts), message, this.now(), op.id)
        }
        failed += 1

        // 判定为离线：停止后续操作，剩余操作统一按首档退避重排
        const restDelay = this.now() + backoffDelay(1)
        this.db.prepare('UPDATE pending_ops SET next_attempt_at = ?, updated_at = ? WHERE account_id = ? AND status = ? AND id > ?')
          .run(restDelay, this.now(), accountId, 'pending', op.id)
        break
      }
    }

    const remaining = this.db
      .prepare("SELECT COUNT(*) AS c FROM pending_ops WHERE account_id = ? AND status = 'pending'")
      .get(accountId) as { c: number }
    return { processed, failed, remaining: remaining.c, failedTotal: this.countFailed(accountId), rejected }
  }

  // 永久失败（不可重试）的操作数量，用于界面告警
  countFailed(accountId: string): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS c FROM pending_ops WHERE account_id = ? AND status = 'failed'")
      .get(accountId) as { c: number }
    return row.c
  }

  // 待回写（含退避等待）的操作数量，用于判断是否需要建立连接
  countPending(accountId: string): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS c FROM pending_ops WHERE account_id = ? AND status = 'pending'")
      .get(accountId) as { c: number }
    return row.c
  }

  // 同步前把网络类失败重新入队，给一次重试机会；永久失败（invalid_target）不重置
  retryNetworkFailures(accountId: string): number {
    const result = this.db
      .prepare(`UPDATE pending_ops SET status = 'pending', attempts = 0, next_attempt_at = NULL,
          last_error = NULL, error_category = NULL, updated_at = ?
        WHERE account_id = ? AND status = 'failed' AND (error_category IS NULL OR error_category = 'network')`)
      .run(this.now(), accountId)
    return result.changes
  }

  private invalidTargetReason(target: RemoteOpTarget): string | null {
    if (target.uid == null) return '邮件缺少服务端 UID，无法回写云端'
    if (!target.folderRemotePath) return '邮件所在目录缺少服务端路径，无法回写云端'
    return null
  }

  // 重试也不会成功的错误：服务端邮件/目录已不存在、UID 失效、目标目录未映射等
  private isPermanentError(message: string): boolean {
    return /缺少服务端|缺少远程路径|not found|no such|nonexistent|invalid uid|uid (is )?not|mailbox (not|doesn't) exist|mailbox not found|目标文件夹缺少/i.test(message)
  }

  private markPermanentFailure(op: PendingOpRow, reason: string): void {
    this.db
      .prepare("UPDATE pending_ops SET attempts = ?, status = 'failed', last_error = ?, error_category = 'invalid_target', updated_at = ? WHERE id = ?")
      .run(this.maxAttempts, reason, this.now(), op.id)
  }

  private executeOp(adapter: MailOpsAdapterLike, op: PendingOpRow, target: RemoteOpTarget): Promise<MoveOutcome | void> {
    const payload = JSON.parse(op.payload_json) as { seen?: boolean; flagged?: boolean; folderId?: string; purge?: boolean }
    if (op.op_type === 'purged') {
      if (!adapter.purgeMessage) return Promise.reject(new Error('当前协议不支持服务端永久删除，无法回写云端'))
      return adapter.purgeMessage(target)
    }
    if (op.op_type === 'seen') return adapter.markSeen(target, payload.seen ?? true)
    if (op.op_type === 'flagged') return adapter.markFlagged(target, payload.flagged ?? true)
    const destination = payload.folderId ? this.folderRemotePath(payload.folderId) : null
    if (!destination) return Promise.reject(new Error('目标文件夹缺少远程路径'))
    if (op.op_type === 'moved') return adapter.moveMessage(target, destination)
    return adapter.deleteMessage(target, destination)
  }

  // 服务端移动完成后本地行沿用旧 UID 会导致永久删除定位不到，这里把目标目录的新 UID 落库
  private refreshMovedUid(op: PendingOpRow, uid: number): void {
    this.db
      .prepare('UPDATE messages SET uid = ?, remote_id = ?, updated_at = ? WHERE id = ?')
      .run(uid, String(uid), this.now(), op.message_id)
  }

  // 没有 COPYUID 时（服务商不支持 UIDPLUS）：按 Message-ID 在目标目录反查移动后的新 UID
  private async resolveUidAfterMove(adapter: MailOpsAdapterLike, op: PendingOpRow): Promise<number | null> {
    if (!adapter.resolveMovedUid) return null
    const payload = JSON.parse(op.payload_json) as { folderId?: string }
    const destination = payload.folderId ? this.folderRemotePath(payload.folderId) : null
    const row = this.db.prepare('SELECT message_id FROM messages WHERE id = ?').get(op.message_id) as
      | { message_id: string | null }
      | undefined
    if (!destination || !row?.message_id) return null
    try {
      return await adapter.resolveMovedUid(destination, row.message_id)
    } catch {
      // 反查失败不影响操作本身的成功判定，保留旧 UID 由同步兜底
      return null
    }
  }

  // 该邮件是否还有未回写的排队操作（用于永久删除前先刷新服务端 UID）
  hasPendingForMessage(messageId: string): boolean {
    const row = this.db
      .prepare("SELECT COUNT(*) AS c FROM pending_ops WHERE message_id = ? AND status = 'pending'")
      .get(messageId) as { c: number }
    return row.c > 0
  }

  /** 是否存在尚未成功回写的操作（含失败待人工处理），用于永久删除前 fail-closed 判断。 */
  hasUnfinishedForMessage(messageId: string): boolean {
    const row = this.db
      .prepare(
        "SELECT COUNT(*) AS c FROM pending_ops WHERE message_id = ? AND op_type IN ('moved', 'deleted', 'purged') AND status IN ('pending', 'failed')",
      )
      .get(messageId) as { c: number }
    return row.c > 0
  }

  // 指定目录下还有多少封邮件的操作尚未回写（用于清空回收站前先回写）
  countPendingInFolder(accountId: string, folderId: string): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS c FROM pending_ops p JOIN messages m ON m.id = p.message_id
        WHERE p.account_id = ? AND p.status = 'pending' AND m.folder_id = ?`)
      .get(accountId, folderId) as { c: number }
    return row.c
  }

  countUnfinishedInFolder(accountId: string, folderId: string): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS c FROM pending_ops p JOIN messages m ON m.id = p.message_id
        WHERE p.account_id = ? AND p.op_type IN ('moved', 'deleted') AND p.status IN ('pending', 'failed') AND m.folder_id = ?`)
      .get(accountId, folderId) as { c: number }
    return row.c
  }

  // 永久删除成功后清理本地同 UID 的残留副本（例如离线清空后被同步重新拉回的邮件）
  private dropLocalCopies(accountId: string, target: RemoteOpTarget): void {
    if (target.uid == null || !target.folderRemotePath) return
    this.db
      .prepare(`DELETE FROM messages WHERE account_id = ? AND uid = ? AND folder_id IN (SELECT id FROM folders WHERE remote_path = ?)`)
      .run(accountId, target.uid, target.folderRemotePath)
  }

  private resolveTarget(op: PendingOpRow): RemoteOpTarget | undefined {
    const row = this.db
      .prepare('SELECT m.id AS localMessageId, m.remote_id AS remoteId, m.uid AS uid, f.remote_path AS folderRemotePath FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.id = ?')
      .get(op.message_id) as RemoteOpTarget | undefined
    if (row && row.uid != null && row.folderRemotePath) {
      // 移动/删除在本地已先落位，行内目录与 UID 已变成目标侧的；回写必须用入队时记录的源位置
      const payload = JSON.parse(op.payload_json) as { sourceUid?: number; sourceFolderRemotePath?: string }
      if ((op.op_type === 'moved' || op.op_type === 'deleted') && payload.sourceUid != null && payload.sourceFolderRemotePath) {
        return {
          localMessageId: op.message_id,
          remoteId: String(payload.sourceUid),
          uid: payload.sourceUid,
          folderRemotePath: payload.sourceFolderRemotePath,
        }
      }
      return row
    }
    // 永久删除操作在本地行已被移除后仍需回写：目标信息来自 payload
    if (op.op_type === 'purged') {
      const payload = JSON.parse(op.payload_json) as { uid?: number | null; folderRemotePath?: string | null }
      if (payload.uid == null || !payload.folderRemotePath) return undefined
      return { localMessageId: op.message_id, remoteId: null, uid: payload.uid, folderRemotePath: payload.folderRemotePath }
    }
    return row
  }

  private folderRemotePath(folderId: string): string | null {
    const row = this.db.prepare('SELECT remote_path FROM folders WHERE id = ?').get(folderId) as { remote_path: string | null } | undefined
    return row?.remote_path ?? null
  }
}
