import { describe, it, expect, beforeEach } from 'vitest'
import Database from 'better-sqlite3'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { resolveThread, refreshThread } from '../../src/main/services/sync/ThreadResolver'

function seed(db: Database.Database) {
  db.prepare("INSERT INTO accounts(id, type, email, auth_type, status, created_at, updated_at) VALUES ('a1','imap','u@example.com','password','online',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1','a1','Inbox','inbox',1,1)").run()
}

describe('ThreadResolver', () => {
  let db: Database.Database
  beforeEach(() => { db = new Database(':memory:'); db.pragma('foreign_keys = ON'); runMigrations(db, migrations); seed(db) })

  it('merges messages by normalized subject', () => {
    const t1 = resolveThread(db, 'a1', { subject: 'Re: 报价单', from: [{ name: '王敏', email: 'wang@example.com' }], sentAt: 100, snippet: '第一封' })
    const t2 = resolveThread(db, 'a1', { subject: '回复：报价单', from: [{ name: '我', email: 'me@example.com' }], sentAt: 200, snippet: '第二封' })
    expect(t2).toBe(t1)
  })

  it('prefers the reference chain over subject when available', () => {
    const parentThread = resolveThread(db, 'a1', { subject: '项目周报', from: [{ name: '王敏', email: 'wang@example.com' }], sentAt: 100, snippet: '' })
    const writer = new MailWriteService(db)
    writer.upsertMessage({ id: 'm1', accountId: 'a1', folderId: 'f1', threadId: parentThread, subject: '项目周报', bodyText: '', attachmentNames: [], sentAt: 100, receivedAt: 100, messageId: '<root@example.com>' })

    const replyThread = resolveThread(db, 'a1', { subject: '完全不同的主题', inReplyTo: '<root@example.com>', references: '<other@example.com> <root@example.com>', from: [{ name: '我', email: 'me@example.com' }], sentAt: 300, snippet: '' })
    expect(replyThread).toBe(parentThread)
  })

  it('refreshes counts, participants and last snippet from stored messages', () => {
    const threadId = resolveThread(db, 'a1', { subject: '报价单', from: [{ name: '王敏', email: 'wang@example.com' }], sentAt: 100, snippet: '' })
    const writer = new MailWriteService(db)
    writer.upsertMessage({ id: 'm1', accountId: 'a1', folderId: 'f1', threadId, subject: '报价单', bodyText: '最早一条', attachmentNames: [], sentAt: 100, receivedAt: 100, from: [{ name: '王敏', email: 'wang@example.com' }], flags: { seen: true } })
    writer.upsertMessage({ id: 'm2', accountId: 'a1', folderId: 'f1', threadId, subject: 'Re: 报价单', bodyText: '最新一条', attachmentNames: [], sentAt: 200, receivedAt: 200, from: [{ name: '我', email: 'me@example.com' }], flags: { seen: false } })

    refreshThread(db, threadId)
    const thread = db.prepare('SELECT message_count, unread_count, last_message_at, last_snippet, participants FROM message_threads WHERE id = ?').get(threadId) as { message_count: number; unread_count: number; last_message_at: number; last_snippet: string; participants: string }
    expect(thread.message_count).toBe(2)
    expect(thread.unread_count).toBe(1)
    expect(thread.last_message_at).toBe(200)
    expect(thread.last_snippet).toBe('最新一条')
    const participants = JSON.parse(thread.participants) as string[]
    expect(participants).toEqual(['wang@example.com', 'me@example.com'])
  })
})
