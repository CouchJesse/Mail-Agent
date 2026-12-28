import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { classifyConnectError } from '../../../shared/errors'
import type { RemoteEnvelope, RemoteFolder } from '../../adapters/imap/ImapAdapter'
import type { MailWriteService } from '../data-access/MailWriteService'
import { backoffDelay } from './Backoff'
import { refreshThread, resolveThread } from './ThreadResolver'

export type { RemoteFolder }

export interface FolderState { uidValidity: number; uidNext: number; exists: number; unseen?: number | null }

export interface SyncAdapterLike {
  listFolders(): Promise<RemoteFolder[]>
  openFolder(folder: string): Promise<FolderState>
  fetchRecent(folder: string, limit: number): Promise<RemoteEnvelope[]>
  fetchSinceUid(folder: string, fromUid: number): Promise<RemoteEnvelope[]>
  // 可选：返回指定 UID 在服务端的已读状态，用于纠正本地陈旧标记
  fetchSeenStates?(folder: string, uids: number[]): Promise<Map<number, boolean>>
  // 可选：按 UID 回填更早的信封（历史邮件后台补齐）
  fetchOlder?(folder: string, beforeUid: number, limit: number): Promise<RemoteEnvelope[]>
}

export interface SyncServiceOptions {
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  initialLimit?: number
  maxAttempts?: number
  // 新邮件信封首次入库后的回调（用于自动规则与 AI 自动标签）
  onMessagesIngested?: (messageIds: string[]) => void
}

export type SyncStatus = 'ok' | 'auth_failed' | 'offline'

export interface FolderSyncResult {
  folderId: string
  path: string
  status: SyncStatus
  added: number
  deleted: number
  resynced: boolean
  // 本次同步按服务端状态纠正为已读的邮件数
  reconciled?: number
  error?: string
}

const MAX_ATTEMPTS = 5

interface FolderRow { id: string; remote_path: string; role: string; uidvalidity: number | null; last_uid: number; last_synced_at: number | null }

export class SyncService {
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly initialLimit: number
  private readonly maxAttempts: number
  private readonly onMessagesIngested?: (messageIds: string[]) => void
  private readonly backfillBatchSize = 200

  constructor(
    private readonly db: Database.Database,
    private readonly write: MailWriteService,
    options: SyncServiceOptions = {},
  ) {
    this.now = options.now ?? Date.now
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.initialLimit = options.initialLimit ?? 500
    this.maxAttempts = Math.max(1, options.maxAttempts ?? MAX_ATTEMPTS)
    this.onMessagesIngested = options.onMessagesIngested
  }

  ensureFolders(accountId: string, remoteFolders: RemoteFolder[]): void {
    const now = this.now()
    this.db.transaction(() => {
      for (const remote of remoteFolders) {
        const existing = this.db.prepare('SELECT id FROM folders WHERE account_id = ? AND remote_path = ?').get(accountId, remote.path) as { id: string } | undefined
        if (existing) {
          this.db.prepare('UPDATE folders SET name = ?, role = ?, delimiter = ?, updated_at = ? WHERE id = ?')
            .run(remote.name, remote.role, remote.delimiter, now, existing.id)
        } else {
          this.db.prepare(`INSERT INTO folders(id, account_id, remote_path, name, role, delimiter, sync_state, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, 'idle', ?, ?)`)
            .run(randomUUID(), accountId, remote.path, remote.name, remote.role, remote.delimiter, now, now)
        }
      }
    })()
  }

  async syncAccount(accountId: string, adapter: SyncAdapterLike): Promise<FolderSyncResult[]> {
    let remoteFolders: RemoteFolder[]
    try {
      remoteFolders = await this.listFoldersWithRetry(accountId, adapter)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const status = classifyConnectError(error) === 'auth_failed' ? 'auth_failed' : 'offline'
      this.updateAccount(accountId, status, message)
      return []
    }
    this.ensureFolders(accountId, remoteFolders)
    const folders = this.db
      .prepare('SELECT id, remote_path FROM folders WHERE account_id = ? AND remote_path IS NOT NULL AND hidden = 0 ORDER BY created_at ASC, id ASC')
      .all(accountId) as Array<{ id: string; remote_path: string }>
    const results: FolderSyncResult[] = []
    for (const folder of folders) {
      results.push(await this.syncFolderWithRetry(accountId, folder.id, adapter))
    }
    return results
  }

  private async listFoldersWithRetry(accountId: string, adapter: SyncAdapterLike): Promise<RemoteFolder[]> {
    let lastError: unknown
    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      try {
        return await adapter.listFolders()
      } catch (error) {
        lastError = error
        if (!(await this.handleAttemptError(accountId, error, attempt))) break
      }
    }
    throw lastError instanceof Error ? lastError : new Error('列出文件夹失败')
  }

  private async syncFolderWithRetry(accountId: string, folderId: string, adapter: SyncAdapterLike): Promise<FolderSyncResult> {
    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      try {
        const result = await this.syncFolder(accountId, folderId, adapter)
        this.updateAccount(accountId, 'online', null)
        return result
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const willRetry = await this.handleAttemptError(accountId, error, attempt)
        if (willRetry) continue
        const category = classifyConnectError(error)
        const status: SyncStatus = category === 'auth_failed' ? 'auth_failed' : 'offline'
        this.updateAccount(accountId, status, message)
        this.setFolderState(folderId, 'error')
        return { folderId, path: this.folderPath(folderId), status, added: 0, deleted: 0, resynced: false, error: message }
      }
    }
    throw new Error('不可达分支')
  }

  // 返回 true 表示可继续重试；false 表示认证失败需立即停止
  private async handleAttemptError(accountId: string, error: unknown, attempt: number): Promise<boolean> {
    const category = classifyConnectError(error)
    if (category === 'auth_failed') {
      const message = error instanceof Error ? error.message : String(error)
      this.updateAccount(accountId, 'auth_failed', message)
      return false
    }
    if (attempt >= this.maxAttempts) return false
    await this.sleep(backoffDelay(attempt))
    return true
  }

  async syncFolder(accountId: string, folderId: string, adapter: SyncAdapterLike): Promise<FolderSyncResult> {
    const folder = this.db
      .prepare('SELECT id, remote_path, role, uidvalidity, last_uid, last_synced_at FROM folders WHERE id = ? AND account_id = ?')
      .get(folderId, accountId) as FolderRow | undefined
    if (!folder || !folder.remote_path) throw new Error('文件夹不存在或不是远程文件夹')

    const now = this.now()
    this.setFolderState(folderId, 'syncing')
    const remote = await adapter.openFolder(folder.remote_path)

    const isInitial = folder.uidvalidity == null || folder.last_synced_at == null
    const resynced = !isInitial && Number(folder.uidvalidity) !== remote.uidValidity
    let added = 0
    let deleted = 0
    let maxUid = Number(folder.last_uid ?? 0)

    if (isInitial || resynced) {
      const envelopes = await adapter.fetchRecent(folder.remote_path, this.initialLimit)
      if (resynced) deleted = this.markUnmatchedDeleted(folderId, envelopes)
      this.writeEnvelopes(accountId, folderId, remote.uidValidity, envelopes)
      added = envelopes.length
      maxUid = envelopes.reduce((max, e) => Math.max(max, e.uid), 0)
    } else {
      const fromUid = maxUid + 1
      const envelopes = await adapter.fetchSinceUid(folder.remote_path, fromUid)
      this.writeEnvelopes(accountId, folderId, remote.uidValidity, envelopes)
      added = envelopes.length
      maxUid = envelopes.reduce((max, e) => Math.max(max, e.uid), maxUid)
      // 历史回填：每次同步（含后台周期同步）向更早的 UID 补一批信封，直至追平最早一封。
      // 回填的历史邮件不触发“新邮件”自动规则/AI 标签，避免对历史库存批量执行副作用。
      if (adapter.fetchOlder) {
        const backfilled = await this.backfillOlder(accountId, folderId, remote.uidValidity, folder.remote_path, adapter)
        added += backfilled
      }
    }

    // 本地已读标记可能与云端不一致（例如在手机端读过），按服务端未读数做一次纠正
    const remoteUnseen = typeof remote.unseen === 'number' ? remote.unseen : null
    const reconciled = await this.reconcileSeenFlags(folder.remote_path, folderId, remoteUnseen, adapter)

    const counts = this.db.prepare(`SELECT COUNT(*) AS total,
        COALESCE(SUM(CASE WHEN json_extract(flags, '$.seen') = 0 OR json_extract(flags, '$.seen') IS NULL THEN 1 ELSE 0 END), 0) AS unread
      FROM messages WHERE folder_id = ?`).get(folderId) as { total: number; unread: number }
    // 未读数优先采用服务端 STATUS 结果，拿不到时回退本地统计
    let totalCount = counts.total
    let unreadCount = remoteUnseen ?? counts.unread
    if (folder.role === 'drafts') {
      // P2-1/O-5：草稿箱计数的事实来源是本地 outbox.state='draft'，同步服务端草稿目录不改变该口径
      const draftCounts = this.db
        .prepare("SELECT COUNT(*) AS total FROM outbox WHERE account_id = ? AND state = 'draft'")
        .get(accountId) as { total: number }
      totalCount = draftCounts.total
      unreadCount = 0
    }

    this.db.prepare(`UPDATE folders SET uidvalidity = ?, uidnext = ?, last_uid = ?, sync_state = 'idle',
        last_synced_at = ?, total_count = ?, unread_count = ?, updated_at = ? WHERE id = ?`)
      .run(remote.uidValidity, remote.uidNext, maxUid, now, totalCount, unreadCount, now, folderId)

    return { folderId, path: folder.remote_path, status: 'ok', added, deleted, resynced, reconciled }
  }

  private async backfillOlder(
    accountId: string,
    folderId: string,
    uidValidity: number,
    folderPath: string,
    adapter: SyncAdapterLike,
  ): Promise<number> {
    if (!adapter.fetchOlder) return 0
    const row = this.db
      .prepare('SELECT MIN(uid) AS minUid FROM messages WHERE folder_id = ? AND uid IS NOT NULL')
      .get(folderId) as { minUid: number | null } | undefined
    const minUid = Number(row?.minUid ?? 0)
    if (!Number.isFinite(minUid) || minUid <= 1) return 0
    try {
      const older = await adapter.fetchOlder(folderPath, minUid, this.backfillBatchSize)
      if (older.length === 0) return 0
      this.writeEnvelopes(accountId, folderId, uidValidity, older, false)
      return older.length
    } catch {
      // 历史回填失败不影响本次增量同步；下一次同步继续尝试。
      return 0
    }
  }

  // 本地未读数与服务端不一致时，用服务端已读状态纠正本地未读邮件（只会把已读纠正为已读，不会凭空增加未读）
  private async reconcileSeenFlags(
    folderPath: string,
    folderId: string,
    remoteUnseen: number | null,
    adapter: SyncAdapterLike,
  ): Promise<number> {
    if (remoteUnseen == null || !adapter.fetchSeenStates) return 0
    const rows = this.db
      .prepare(`SELECT id, uid FROM messages WHERE folder_id = ? AND uid IS NOT NULL
        AND (json_extract(flags, '$.seen') = 0 OR json_extract(flags, '$.seen') IS NULL)`)
      .all(folderId) as Array<{ id: string; uid: number }>
    if (rows.length === 0 || rows.length === remoteUnseen) return 0
    const uids = rows.map((row) => Number(row.uid)).sort((a, b) => a - b)
    const states = await adapter.fetchSeenStates(folderPath, uids)
    let reconciled = 0
    for (const row of rows) {
      if (states.get(Number(row.uid)) !== true) continue
      this.write.updateFlags(row.id, { seen: true })
      reconciled += 1
    }
    return reconciled
  }

  private writeEnvelopes(
    accountId: string,
    folderId: string,
    uidValidity: number,
    envelopes: RemoteEnvelope[],
    notifyOnNew = true,
  ): void {
    const touchedThreads = new Set<string>()
    const newMessageIds: string[] = []
    // 同目录同 UID 且 messageId 一致的本地行已存在（例如「删除/移动」回写后刷新过 UID 的行），
    // 直接复用该行同步标志位，避免再插一条重复邮件；UIDVALIDITY 变更导致的同 UID 不同邮件不在此列
    const localByUid = new Map<number, { id: string; threadId: string; messageId: string | null }>()
    const localRows = this.db
      .prepare('SELECT id, uid, thread_id, message_id FROM messages WHERE folder_id = ? AND uid IS NOT NULL')
      .all(folderId) as Array<{ id: string; uid: number; thread_id: string; message_id: string | null }>
    for (const row of localRows) localByUid.set(Number(row.uid), { id: row.id, threadId: row.thread_id, messageId: row.message_id })
    // 本地发件副本（无 UID）按 Message-ID 归并：同账号同目录下服务器副本到达时补 UID，避免「已发送」出现两条
    const localByMessageId = new Map<string, { id: string; threadId: string }>()
    const pending = this.db
      .prepare('SELECT id, thread_id, message_id FROM messages WHERE folder_id = ? AND uid IS NULL AND message_id IS NOT NULL')
      .all(folderId) as Array<{ id: string; thread_id: string; message_id: string }>
    for (const row of pending) localByMessageId.set(row.message_id, { id: row.id, threadId: row.thread_id })

    this.db.transaction(() => {
      for (const env of envelopes) {
        const existing = localByUid.get(env.uid)
        if (existing && env.messageId && existing.messageId === env.messageId) {
          this.write.updateFlags(existing.id, env.flags)
          touchedThreads.add(existing.threadId)
          continue
        }
        const localCopy = env.messageId ? localByMessageId.get(env.messageId) : undefined
        if (localCopy && !existing && env.messageId) {
          this.write.attachRemoteUid(localCopy.id, { uid: env.uid, messageId: env.messageId, flags: env.flags })
          localByMessageId.delete(env.messageId)
          touchedThreads.add(localCopy.threadId)
          continue
        }
        const threadId = resolveThread(this.db, accountId, {
          messageId: env.messageId,
          inReplyTo: env.inReplyTo,
          references: env.references,
          subject: env.subject,
          from: env.from,
          to: env.to,
          cc: env.cc,
          sentAt: env.sentAt,
          snippet: '',
        })
        touchedThreads.add(threadId)
        const messageId = `imap:${accountId}:${folderId}:${uidValidity}:${env.uid}`
        this.write.upsertMessage({
          id: messageId,
          accountId,
          folderId,
          threadId,
          subject: env.subject,
          bodyText: '',
          attachmentNames: env.attachmentNames,
          sentAt: env.sentAt,
          receivedAt: env.receivedAt,
          messageId: env.messageId,
          uid: env.uid,
          inReplyTo: env.inReplyTo,
          references: env.references,
          from: env.from,
          to: env.to,
          cc: env.cc,
          flags: env.flags,
          hasAttachments: env.attachmentNames.length > 0,
          isHeaderOnly: true,
          sizeBytes: env.size,
          degradedFlags: ['headers_only'],
        })
        newMessageIds.push(messageId)
      }
    })()
    this.mergeOrphanSentCopies(folderId)
    for (const threadId of touchedThreads) refreshThread(this.db, threadId)
    if (notifyOnNew && newMessageIds.length > 0) {
      try {
        this.onMessagesIngested?.(newMessageIds)
      } catch {
        // 自动化规则/标签异常不能回滚已完成的邮件入库。
      }
    }
  }

  // 已发送去重（P1-3）：把残留的本地发件副本（无 UID）正文并回服务器副本后删除副本行。
  // 早期副本没有 Message-ID，只能按「同目录 + 同主题 + 5 分钟窗口」保守匹配；误判也只会丢副本、不影响邮件本身。
  private mergeOrphanSentCopies(folderId: string): void {
    const orphans = this.db
      .prepare(`SELECT s.id AS local_id, s.body_text, s.body_html, s.attachment_names, s.message_id,
          (SELECT i.id FROM messages i
            WHERE i.account_id = s.account_id AND i.folder_id = s.folder_id AND i.id <> s.id AND i.uid IS NOT NULL
              AND ((s.message_id IS NOT NULL AND i.message_id = s.message_id)
                OR (s.message_id IS NULL AND i.subject = s.subject AND i.sent_at BETWEEN s.sent_at - 300000 AND s.sent_at + 300000))
            LIMIT 1) AS remote_id
        FROM messages s JOIN folders f ON f.id = s.folder_id
        WHERE s.id LIKE 'sent:%' AND s.uid IS NULL AND s.folder_id = ?`)
      .all(folderId) as Array<{
      local_id: string
      body_text: string | null
      body_html: string | null
      attachment_names: string | null
      message_id: string | null
      remote_id: string | null
    }>
    if (orphans.length === 0) return
    const fill = this.db.prepare(`UPDATE messages SET
        body_text = CASE WHEN body_text IS NULL OR body_text = '' THEN ? ELSE body_text END,
        body_html = CASE WHEN body_html IS NULL OR body_html = '' THEN ? ELSE body_html END,
        attachment_names = CASE WHEN attachment_names IS NULL OR attachment_names IN ('', '[]') THEN ? ELSE attachment_names END,
        has_attachments = CASE WHEN has_attachments = 0 AND ? <> '[]' THEN 1 ELSE has_attachments END,
        message_id = COALESCE(message_id, ?),
        is_header_only = 0,
        body_loaded = 1
      WHERE id = ?`)
    const drop = this.db.prepare('DELETE FROM messages WHERE id = ?')
    this.db.transaction(() => {
      for (const row of orphans) {
        if (!row.remote_id) continue
        const names = row.attachment_names && row.attachment_names !== '' ? row.attachment_names : '[]'
        fill.run(row.body_text, row.body_html, names, names, row.message_id, row.remote_id)
        drop.run(row.local_id)
      }
    })()
  }

  private markUnmatchedDeleted(folderId: string, envelopes: RemoteEnvelope[]): number {
    const incomingIds = new Set(envelopes.map((e) => e.messageId).filter((id): id is string => Boolean(id)))
    const locals = this.db.prepare("SELECT id, message_id FROM messages WHERE folder_id = ? AND COALESCE(json_extract(flags, '$.deleted'), 0) = 0").all(folderId) as Array<{ id: string; message_id: string | null }>
    let deleted = 0
    for (const local of locals) {
      if (local.message_id && incomingIds.has(local.message_id)) continue
      this.write.updateFlags(local.id, { deleted: true })
      deleted += 1
    }
    return deleted
  }

  private updateAccount(accountId: string, status: string, error: string | null): void {
    const now = this.now()
    if (status === 'online') {
      this.db.prepare('UPDATE accounts SET status = ?, last_sync_at = ?, last_error = NULL, updated_at = ? WHERE id = ?').run(status, now, now, accountId)
    } else {
      this.db.prepare('UPDATE accounts SET status = ?, last_error = ?, updated_at = ? WHERE id = ?').run(status, error, now, accountId)
    }
  }

  private setFolderState(folderId: string, state: string): void {
    this.db.prepare('UPDATE folders SET sync_state = ?, updated_at = ? WHERE id = ?').run(state, this.now(), folderId)
  }

  private folderPath(folderId: string): string {
    const row = this.db.prepare('SELECT remote_path FROM folders WHERE id = ?').get(folderId) as { remote_path: string | null } | undefined
    return row?.remote_path ?? ''
  }
}
