import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { classifyConnectError } from '../../../shared/errors'
import type { Pop3ClientLike } from '../../adapters/pop3/Pop3Client'
import type { ParseTaskResult } from '../../workers/parse/parseTask'
import { toAttachmentMetadata, type MailWriteService } from '../data-access/MailWriteService'
import { refreshThread, resolveThread } from './ThreadResolver'

export interface Pop3SyncCredentials { username: string; password: string }
export interface Pop3SyncOptions {
  now?: () => number
  onMessagesIngested?: (messageIds: string[]) => void
}

export interface Pop3SyncResult {
  status: 'ok' | 'auth_failed' | 'offline'
  added: number
  skipped: number
  deletedServerCopies: number
  error?: string
}

interface AccountRow { id: string; pop3_retention: string | null; pop3_retention_days: number | null }

const DAY_MS = 86_400_000

export class Pop3SyncService {
  private readonly now: () => number
  private readonly onMessagesIngested?: (messageIds: string[]) => void

  constructor(
    private readonly db: Database.Database,
    private readonly write: MailWriteService,
    private readonly parse: (raw: Buffer | string) => Promise<ParseTaskResult>,
    options: Pop3SyncOptions = {},
  ) {
    this.now = options.now ?? Date.now
    this.onMessagesIngested = options.onMessagesIngested
  }

  async syncAccount(accountId: string, client: Pop3ClientLike, creds: Pop3SyncCredentials): Promise<Pop3SyncResult> {
    const account = this.db
      .prepare('SELECT id, pop3_retention, pop3_retention_days FROM accounts WHERE id = ?')
      .get(accountId) as AccountRow | undefined
    if (!account) throw new Error('账号不存在')

    const now = this.now()
    const folderId = this.ensureInboxFolder(accountId, now)

    try {
      await client.connect()
      await client.login(creds.username, creds.password)
    } catch (error) {
      const status = classifyConnectError(error) === 'auth_failed' ? 'auth_failed' : 'offline'
      const message = error instanceof Error ? error.message : String(error)
      this.db.prepare('UPDATE accounts SET status = ?, last_error = ?, updated_at = ? WHERE id = ?').run(status, message, now, accountId)
      return { status, added: 0, skipped: 0, deletedServerCopies: 0, error: message }
    }

    const uidlList = await client.uidl()
    const knownRows = this.db.prepare('SELECT uid, seen_at FROM pop3_uids WHERE account_id = ?').all(accountId) as Array<{ uid: string; seen_at: number }>
    const known = new Map(knownRows.map((row) => [row.uid, row.seen_at]))

    let added = 0
    let skipped = 0
    const deleteIndexes: number[] = []
    const newMessageIds: string[] = []

    try {
      if (uidlList) {
        for (const entry of uidlList) {
          if (known.has(entry.uid)) continue
          const raw = await client.retr(entry.index)
          const parsed = await this.parse(raw)
          const stored = this.persist(accountId, folderId, entry.uid, raw.length, parsed, now)
          if (stored) {
            added += 1
            newMessageIds.push(stored)
          } else skipped += 1
          if (account.pop3_retention === 'delete_now') deleteIndexes.push(entry.index)
        }
        if (account.pop3_retention === 'delete_now') {
          for (const entry of uidlList) {
            if (!deleteIndexes.includes(entry.index) && known.has(entry.uid)) deleteIndexes.push(entry.index)
          }
        } else if (account.pop3_retention === 'keep_days') {
          const days = account.pop3_retention_days ?? 7
          const cutoff = now - days * DAY_MS
          for (const entry of uidlList) {
            const seenAt = known.get(entry.uid)
            if (seenAt != null && seenAt < cutoff) deleteIndexes.push(entry.index)
          }
        }
      } else {
        const { count } = await client.stat()
        for (let index = 1; index <= count; index++) {
          const raw = await client.retr(index)
          const parsed = await this.parse(raw)
          const uid = `idx:${index}:${parsed.messageId ?? ''}`
          if (known.has(uid)) { skipped += 1; continue }
          const stored = this.persist(accountId, folderId, uid, raw.length, parsed, now)
          if (stored) {
            added += 1
            newMessageIds.push(stored)
          } else skipped += 1
          if (account.pop3_retention === 'delete_now') deleteIndexes.push(index)
        }
      }

      if (newMessageIds.length > 0) {
        try {
          this.onMessagesIngested?.(newMessageIds)
        } catch {
          // 自动规则/标签异常不能回滚已完成的邮件入库。
        }
      }

      let deletedServerCopies = 0
      for (const index of deleteIndexes) {
        await client.dele(index)
        deletedServerCopies += 1
      }

      await client.quit().catch(() => undefined)
      this.finishSuccess(accountId, folderId, now)
      return { status: 'ok', added, skipped, deletedServerCopies }
    } catch (error) {
      await client.quit().catch(() => undefined)
      throw error
    }
  }

  private persist(accountId: string, folderId: string, uid: string, rawBytes: number, parsed: ParseTaskResult, now: number): string | null {
    const sentAt = parsed.date ?? now
    if (parsed.messageId) {
      const duplicate = this.db
        .prepare('SELECT id FROM messages WHERE account_id = ? AND message_id = ? AND sent_at = ? AND size_bytes = ?')
        .get(accountId, parsed.messageId, sentAt, rawBytes) as { id: string } | undefined
      if (duplicate) {
        this.recordUid(accountId, uid, parsed.messageId, now)
        return null
      }
    }
    const messageId = `pop3:${accountId}:${uid}`
    const threadId = resolveThread(this.db, accountId, {
      messageId: parsed.messageId,
      inReplyTo: parsed.inReplyTo,
      references: parsed.references,
      subject: parsed.subject,
      from: parsed.from,
      to: parsed.to,
      cc: parsed.cc,
      sentAt,
      snippet: parsed.text.slice(0, 160),
    })
    this.db.transaction(() => {
      this.write.upsertMessage({
        id: messageId,
        accountId,
        folderId,
        threadId,
        subject: parsed.subject,
        bodyText: parsed.text,
        bodyHtml: parsed.html || undefined,
        attachmentNames: parsed.attachments.map((a) => a.filename),
        sentAt,
        receivedAt: now,
        messageId: parsed.messageId,
        inReplyTo: parsed.inReplyTo,
        references: parsed.references,
        from: parsed.from,
        to: parsed.to,
        cc: parsed.cc,
        flags: { seen: false },
        hasAttachments: parsed.attachments.length > 0,
        isHeaderOnly: false,
        sizeBytes: rawBytes,
        degradedFlags: parsed.degradedFlags,
      })
      this.write.upsertAttachments(messageId, parsed.attachments.map(toAttachmentMetadata))
      this.recordUid(accountId, uid, parsed.messageId ?? null, now)
    })()
    refreshThread(this.db, threadId)
    return messageId
  }

  private recordUid(accountId: string, uid: string, messageId: string | null, now: number): void {
    this.db.prepare('INSERT OR REPLACE INTO pop3_uids(account_id, uid, message_id, seen_at) VALUES (?, ?, ?, ?)').run(accountId, uid, messageId, now)
  }

  private ensureInboxFolder(accountId: string, now: number): string {
    const existing = this.db.prepare("SELECT id FROM folders WHERE account_id = ? AND role = 'inbox' AND remote_path IS NULL").get(accountId) as { id: string } | undefined
    if (existing) return existing.id
    const id = randomUUID()
    this.db.prepare("INSERT INTO folders(id, account_id, name, role, sync_state, created_at, updated_at) VALUES (?, ?, '收件箱', 'inbox', 'idle', ?, ?)").run(id, accountId, now, now)
    return id
  }

  private finishSuccess(accountId: string, folderId: string, now: number): void {
    const counts = this.db.prepare(`SELECT COUNT(*) AS total,
        COALESCE(SUM(CASE WHEN json_extract(flags, '$.seen') = 0 OR json_extract(flags, '$.seen') IS NULL THEN 1 ELSE 0 END), 0) AS unread
      FROM messages WHERE folder_id = ?`).get(folderId) as { total: number; unread: number }
    this.db.prepare("UPDATE folders SET total_count = ?, unread_count = ?, last_synced_at = ?, sync_state = 'idle', updated_at = ? WHERE id = ?")
      .run(counts.total, counts.unread, now, now, folderId)
    this.db.prepare('UPDATE accounts SET status = ?, last_sync_at = ?, last_error = NULL, updated_at = ? WHERE id = ?')
      .run('online', now, now, accountId)
  }
}
