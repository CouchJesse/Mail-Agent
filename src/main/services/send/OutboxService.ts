import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { classifySendError, type SendErrorCategory } from './SendErrorClassifier'

export const SEND_BACKOFF_MS = [60_000, 300_000, 900_000]
export const MAX_SEND_ATTEMPTS = 3
// 幂等窗口：刚发送成功的同一内容在窗口内重复提交，直接视为重复（防连点/请求重放产生第二封真实投递）
export const SEND_DEDUPE_WINDOW_MS = 30_000

export type OutboxState = 'draft' | 'scheduled' | 'queued' | 'sending' | 'retry_wait' | 'failed' | 'maybe_sent' | 'sent'

export interface OutboxDraft {
  subject: string
  bodyText: string
  bodyHtml?: string
  to: string[]
  cc: string[]
  bcc?: string[]
  signatureId?: string
  attachments?: Array<{
    filename: string
    size?: number
    contentType?: string
    stagedId?: string
    // 仅主进程在发送前解析暂存文件后写入；不要把渲染层传入的路径直接用于投递。
    path?: string
  }>
}

export interface OutboxRow {
  id: string
  account_id: string
  draft_json: string
  attachments_json: string
  state: OutboxState
  attempts: number
  next_attempt_at: number | null
  last_error: string | null
  error_category: string | null
  smtp_message_id: string | null
  sent_append_failed: number
  scheduled_at: number | null
  client_token: string | null
  created_at: number
  updated_at: number
}

// 未终结状态：同一 clientToken 命中这些状态时直接复用，不再新建/重复投递
const ACTIVE_STATES: OutboxState[] = ['queued', 'scheduled', 'sending', 'retry_wait', 'maybe_sent']

export interface OutboxSendResult { messageId?: string }

export interface OutboxSendDeps {
  send(row: OutboxRow): Promise<OutboxSendResult>
  appendToSent?(row: OutboxRow): Promise<void>
}

export interface OutboxServiceOptions { now?: () => number }

export function parseOutboxDraft(row: OutboxRow): OutboxDraft {
  return JSON.parse(row.draft_json) as OutboxDraft
}

export class OutboxService {
  private readonly now: () => number

  constructor(private readonly db: Database.Database, options: OutboxServiceOptions = {}) {
    this.now = options.now ?? Date.now
  }

  /**
   * 入队并立即返回记录 id。
   * 带 clientToken 时具备幂等性：同一账号下该 token 若已有未终结记录，直接返回既有 id，
   * 避免「重复点击发送 / 请求重放」产生第二封真实投递。
   */
  enqueue(accountId: string, draft: OutboxDraft, options: { scheduledAt?: number; clientToken?: string } = {}): string {
    const now = this.now()
    const token = options.clientToken?.trim() ? options.clientToken.trim() : null
    if (token) {
      const existing = this.db
        .prepare(`SELECT id FROM outbox WHERE account_id = ? AND client_token = ?
          AND (state IN (${ACTIVE_STATES.map(() => '?').join(',')}) OR (state = 'sent' AND updated_at >= ?))
          ORDER BY created_at DESC LIMIT 1`)
        .get(accountId, token, ...ACTIVE_STATES, now - SEND_DEDUPE_WINDOW_MS) as { id: string } | undefined
      if (existing) return existing.id
    }
    const id = randomUUID()
    const scheduled = options.scheduledAt != null && options.scheduledAt > now
    const state: OutboxState = scheduled ? 'scheduled' : 'queued'
    const nextAttemptAt = scheduled ? options.scheduledAt ?? now : now
    this.db.prepare(`INSERT INTO outbox(id, account_id, draft_json, attachments_json, state, attempts, next_attempt_at, scheduled_at, client_token, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`)
      .run(id, accountId, JSON.stringify(draft), JSON.stringify(draft.attachments ?? []), state, nextAttemptAt, options.scheduledAt ?? null, token, now, now)
    return id
  }

  get(id: string): OutboxRow {
    const row = this.db.prepare('SELECT * FROM outbox WHERE id = ?').get(id) as OutboxRow | undefined
    if (!row) throw new Error(`发件箱记录不存在: ${id}`)
    return row
  }

  promoteScheduled(): number {
    const now = this.now()
    const result = this.db
      .prepare("UPDATE outbox SET state = 'queued', updated_at = ? WHERE state = 'scheduled' AND scheduled_at IS NOT NULL AND scheduled_at <= ?")
      .run(now, now)
    return result.changes
  }

  claimDue(now: number = this.now()): OutboxRow | undefined {
    const row = this.db
      .prepare(`SELECT * FROM outbox WHERE state IN ('queued', 'retry_wait') AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
        ORDER BY COALESCE(next_attempt_at, 0) ASC, created_at ASC LIMIT 1`)
      .get(now) as OutboxRow | undefined
    if (!row) return undefined
    // 条件抢占：并发调用时只有一方能把状态从 queued/retry_wait 改为 sending，避免同一封邮件被投递两次
    const claimed = this.db
      .prepare("UPDATE outbox SET state = 'sending', updated_at = ? WHERE id = ? AND state IN ('queued', 'retry_wait')")
      .run(this.now(), row.id)
    if (claimed.changes === 0) return undefined
    return { ...row, state: 'sending' }
  }

  async processNext(deps: OutboxSendDeps, now: number = this.now()): Promise<OutboxRow | undefined> {
    const row = this.claimDue(now)
    if (!row) return undefined
    try {
      const result = await deps.send(row)
      this.markSent(row.id, result.messageId ?? null)
      if (deps.appendToSent) {
        try {
          await deps.appendToSent(row)
        } catch {
          this.markAppendFailed(row.id)
        }
      }
    } catch (error) {
      this.handleError(row.id, error)
    }
    return this.get(row.id)
  }

  /** 处理指定 outbox 记录（用于“立即发送”与单封重试），不抢占其他账号的队列 */
  async processById(id: string, deps: OutboxSendDeps, now: number = this.now()): Promise<OutboxRow> {
    const row = this.get(id)
    if (row.state !== 'queued' && row.state !== 'retry_wait') return row
    if (row.next_attempt_at != null && row.next_attempt_at > now) return row
    // 与 claimDue 一致：状态条件写入，重复调用（连点重试）只有第一次能进入投递
    const claimed = this.db
      .prepare("UPDATE outbox SET state = 'sending', updated_at = ? WHERE id = ? AND state IN ('queued', 'retry_wait')")
      .run(this.now(), id)
    if (claimed.changes === 0) return this.get(id)
    const claimedRow: OutboxRow = { ...row, state: 'sending' }
    try {
      const result = await deps.send(claimedRow)
      this.markSent(id, result.messageId ?? null)
      if (deps.appendToSent) {
        try {
          await deps.appendToSent(claimedRow)
        } catch {
          this.markAppendFailed(id)
        }
      }
    } catch (error) {
      this.handleError(id, error)
    }
    return this.get(id)
  }

  markSent(id: string, smtpMessageId: string | null): void {
    this.db.prepare("UPDATE outbox SET state = 'sent', smtp_message_id = ?, last_error = NULL, error_category = NULL, next_attempt_at = NULL, updated_at = ? WHERE id = ?")
      .run(smtpMessageId, this.now(), id)
  }

  // 发送成功后终结来源草稿，避免草稿箱残留同一封邮件被再次发送
  discardDraft(draftId: string): boolean {
    const result = this.db
      .prepare("UPDATE outbox SET state = 'sent', next_attempt_at = NULL, updated_at = ? WHERE id = ? AND state = 'draft'")
      .run(this.now(), draftId)
    return result.changes > 0
  }

  // 崩溃/强退后滞留的 sending 不能自动重投：服务器可能已经收下邮件。
  // 统一转为 maybe_sent，等待用户在发件箱核对后显式确认或重发。
  releaseStuckSending(before: number): number {
    const now = this.now()
    const result = this.db
      .prepare(
        "UPDATE outbox SET state = 'maybe_sent', last_error = COALESCE(last_error, ?), next_attempt_at = NULL, updated_at = ? WHERE state = 'sending' AND updated_at <= ?",
      )
      .run('上次发送过程中断，结果未知，请核对已发送或收件方后确认', now, before)
    return result.changes
  }

  markAppendFailed(id: string): void {
    this.db.prepare('UPDATE outbox SET sent_append_failed = 1, updated_at = ? WHERE id = ?').run(this.now(), id)
  }

  confirmMaybeSent(id: string): void {
    this.db.prepare("UPDATE outbox SET state = 'sent', updated_at = ? WHERE id = ? AND state = 'maybe_sent'").run(this.now(), id)
  }

  handleError(id: string, error: unknown): { state: OutboxState; category: SendErrorCategory } {
    const category = classifySendError(error)
    const message = error instanceof Error ? error.message : String(error)
    const now = this.now()
    const row = this.get(id)
    const attempts = row.attempts + 1
    let state: OutboxState
    let nextAttemptAt: number | null = null

    if (category === 'temporary') {
      if (attempts >= MAX_SEND_ATTEMPTS) {
        state = 'failed'
      } else {
        state = 'retry_wait'
        nextAttemptAt = now + SEND_BACKOFF_MS[Math.min(attempts - 1, SEND_BACKOFF_MS.length - 1)]
      }
    } else if (category === 'ambiguous') {
      state = 'maybe_sent'
    } else {
      state = 'failed'
    }

    this.db.prepare('UPDATE outbox SET state = ?, attempts = ?, next_attempt_at = ?, last_error = ?, error_category = ?, updated_at = ? WHERE id = ?')
      .run(state, attempts, nextAttemptAt, message, category, now, id)
    return { state, category }
  }
}
