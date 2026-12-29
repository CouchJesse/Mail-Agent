import { describe, it, expect, beforeEach } from 'vitest'
import Database from 'better-sqlite3'
import { runMigrations } from '../../src/main/db/migrate'
import { migration0001 } from '../../src/main/db/migrations/0001_init'
import { MailWriteService, computeContentHash } from '../../src/main/services/data-access/MailWriteService'

function seed(db: Database.Database) {
  db.prepare("INSERT INTO accounts(id, type, email, auth_type, status, created_at, updated_at) VALUES ('a1','imap','u@example.com','password','online',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1','a1','Inbox','inbox',1,1)").run()
  db.prepare("INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t1','a1','报价单',1,1)").run()
}

describe('MailWriteService', () => {
  let db: Database.Database
  let svc: MailWriteService
  beforeEach(() => { db = new Database(':memory:'); db.pragma('foreign_keys = ON'); runMigrations(db, [migration0001]); seed(db); svc = new MailWriteService(db) })

  it('writes message with content hash and bumps data version + change log atomically', () => {
    svc.upsertMessage({ id: 'm1', accountId: 'a1', folderId: 'f1', threadId: 't1', subject: '报价单', bodyText: '总价 1000 元', attachmentNames: ['quote.pdf'], sentAt: 100, receivedAt: 100 })
    const row = db.prepare('SELECT content_hash, data_version FROM messages WHERE id = ?').get('m1') as { content_hash: string; data_version: number }
    expect(row.content_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(row.data_version).toBe(1)
    expect(db.prepare("SELECT version FROM agent_data_versions WHERE key = 'global'").get()).toEqual({ version: 1 })
    expect(db.prepare("SELECT entity_type, change_type FROM data_change_log WHERE entity_id = 'm1'").get()).toEqual({ entity_type: 'message', change_type: 'upsert' })
  })

  it('does not leak partial writes when the transaction fails', () => {
    expect(() => svc.upsertMessage({ id: 'm2', accountId: 'a1', folderId: 'missing', threadId: 't1', subject: 's', bodyText: 'b', attachmentNames: [], sentAt: 1, receivedAt: 1 })).toThrow()
    expect(db.prepare("SELECT COUNT(*) AS c FROM messages WHERE id = 'm2'").get()).toEqual({ c: 0 })
    expect(db.prepare('SELECT COUNT(*) AS c FROM agent_data_versions').get()).toEqual({ c: 0 })
  })

  it('changes hash when body or attachment names change', () => {
    const a = computeContentHash({ subject: 's', bodyText: 'b', attachmentNames: ['x'] })
    const b = computeContentHash({ subject: 's', bodyText: 'b2', attachmentNames: ['x'] })
    const c = computeContentHash({ subject: 's', bodyText: 'b', attachmentNames: ['y'] })
    expect(a).not.toBe(b)
    expect(a).not.toBe(c)
  })

  it('upsertAttachments 以稳定 ID 写入元数据，重复解析不覆盖已有本地状态', () => {
    svc.upsertMessage({
      id: 'm-att',
      accountId: 'a1',
      folderId: 'f1',
      threadId: 't1',
      subject: '附件',
      bodyText: '正文',
      attachmentNames: ['a.pdf', 'b.txt'],
      sentAt: 1,
      receivedAt: 1,
    })
    svc.upsertAttachments('m-att', [
      { filename: 'a.pdf', contentType: 'application/pdf', sizeBytes: 100 },
      { filename: 'b.txt', contentType: 'text/plain', sizeBytes: 20, contentId: 'cid-b', isInline: true },
    ])
    db.prepare("UPDATE attachments SET state = 'local', text_status = 'done' WHERE id = 'm-att:attachment:0'").run()
    svc.upsertAttachments('m-att', [
      { filename: 'a-renamed.pdf', contentType: 'application/pdf', sizeBytes: 120 },
      { filename: 'b.txt', contentType: 'text/plain', sizeBytes: 20 },
    ])
    const rows = db
      .prepare('SELECT id, filename, size_bytes, state, text_status, content_id, is_inline FROM attachments WHERE message_id = ? ORDER BY rowid ASC')
      .all('m-att')
    expect(rows).toEqual([
      {
        id: 'm-att:attachment:0',
        filename: 'a-renamed.pdf',
        size_bytes: 120,
        state: 'local',
        text_status: 'done',
        content_id: null,
        is_inline: 0,
      },
      {
        id: 'm-att:attachment:1',
        filename: 'b.txt',
        size_bytes: 20,
        state: 'remote',
        text_status: 'none',
        content_id: null,
        is_inline: 0,
      },
    ])
  })
})
