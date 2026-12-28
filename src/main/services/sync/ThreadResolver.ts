import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { normalizeSubject } from '../../../shared/subject'
import type { MailAddressLike } from '../data-access/MailWriteService'

export interface ThreadResolveInput {
  messageId?: string
  inReplyTo?: string
  references?: string
  subject: string
  from?: MailAddressLike[]
  to?: MailAddressLike[]
  cc?: MailAddressLike[]
  sentAt: number
  snippet?: string
}

function extractMessageIds(...inputs: Array<string | undefined>): string[] {
  const ids: string[] = []
  for (const input of inputs) {
    if (!input) continue
    const bracketed = input.match(/<[^>]+>/g)
    if (bracketed) ids.push(...bracketed)
    else ids.push(...input.split(/\s+/).filter(Boolean))
  }
  return ids
}

export function resolveThread(db: Database.Database, accountId: string, input: ThreadResolveInput): string {
  const refIds = extractMessageIds(input.inReplyTo, input.references)
  if (refIds.length > 0) {
    const placeholders = refIds.map(() => '?').join(',')
    const parent = db
      .prepare(`SELECT thread_id FROM messages WHERE account_id = ? AND message_id IN (${placeholders}) ORDER BY sent_at DESC LIMIT 1`)
      .get(accountId, ...refIds) as { thread_id: string } | undefined
    if (parent) return parent.thread_id
  }

  const subjectNorm = normalizeSubject(input.subject)
  const existing = db
    .prepare('SELECT id FROM message_threads WHERE account_id = ? AND subject_norm = ? AND merged_manually_disabled = 0 ORDER BY last_message_at DESC LIMIT 1')
    .get(accountId, subjectNorm) as { id: string } | undefined
  if (existing) return existing.id

  const id = randomUUID()
  const now = Date.now()
  const participants = (input.from ?? []).map((a) => a.email.toLowerCase())
  db.prepare(`INSERT INTO message_threads(id, account_id, subject_norm, participants, last_message_at, message_count, unread_count, last_snippet, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`)
    .run(id, accountId, subjectNorm, JSON.stringify(participants), input.sentAt, input.snippet ?? null, now, now)
  return id
}

interface FlaggedJson { flags?: string }

export function refreshThread(db: Database.Database, threadId: string): void {
  const stats = db.prepare(`SELECT COUNT(*) AS total,
      COALESCE(SUM(CASE WHEN json_extract(flags, '$.seen') = 0 OR json_extract(flags, '$.seen') IS NULL THEN 1 ELSE 0 END), 0) AS unread,
      COALESCE(MAX(sent_at), 0) AS last_at
    FROM messages WHERE thread_id = ?`).get(threadId) as { total: number; unread: number; last_at: number }
  const latest = db.prepare('SELECT snippet FROM messages WHERE thread_id = ? ORDER BY sent_at DESC LIMIT 1').get(threadId) as { snippet: string | null } | undefined

  const rows = db.prepare('SELECT from_json, to_json, cc_json FROM messages WHERE thread_id = ? ORDER BY sent_at ASC').all(threadId) as Array<{ from_json: string; to_json: string; cc_json: string }>
  const participants: string[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    for (const json of [row.from_json, row.to_json, row.cc_json]) {
      for (const addr of JSON.parse(json || '[]') as MailAddressLike[]) {
        const email = (addr.email ?? '').toLowerCase()
        if (email && !seen.has(email)) {
          seen.add(email)
          participants.push(email)
        }
      }
    }
  }

  db.prepare('UPDATE message_threads SET message_count = ?, unread_count = ?, last_message_at = ?, last_snippet = ?, participants = ?, updated_at = ? WHERE id = ?')
    .run(stats.total, stats.unread, stats.last_at, latest?.snippet ?? null, JSON.stringify(participants), Date.now(), threadId)
}

export type { FlaggedJson }
