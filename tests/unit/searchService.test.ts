import { describe, it, expect, beforeEach } from 'vitest'
import Database from 'better-sqlite3'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { SearchService } from '../../src/main/services/SearchService'

describe('SearchService', () => {
  let db: Database.Database
  beforeEach(() => {
    db = new Database(':memory:'); db.pragma('foreign_keys = ON'); runMigrations(db, migrations)
    db.prepare("INSERT INTO accounts(id, type, email, auth_type, status, created_at, updated_at) VALUES ('a1','imap','u@example.com','password','online',1,1)").run()
    db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1','a1','Inbox','inbox',1,1)").run()
    db.prepare("INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t1','a1','x',1,1)").run()
    const w = new MailWriteService(db)
    w.upsertMessage({ id: 'm1', accountId: 'a1', folderId: 'f1', threadId: 't1', subject: '2026年度报价单', bodyText: '请查收附件中的报价明细', attachmentNames: ['quote.pdf'], sentAt: 100, receivedAt: 100 })
    w.upsertMessage({ id: 'm2', accountId: 'a1', folderId: 'f1', threadId: 't1', subject: '项目周报', bodyText: '本周完成联调', attachmentNames: [], sentAt: 200, receivedAt: 200 })
  })

  it('matches chinese substring with trigram index and returns hit reason', () => {
    const svc = new SearchService(db)
    svc.rebuildFts()
    const res = svc.search({ query: '报价单', mode: 'keyword' })
    expect(res.items.map((i) => i.id)).toContain('m1')
    expect(res.items[0].matchedIn).toContain('subject')
  })

  it('falls back to LIKE for queries shorter than 3 chars', () => {
    const svc = new SearchService(db)
    svc.rebuildFts()
    const res = svc.search({ query: '报价', mode: 'keyword' })
    expect(res.items.map((i) => i.id)).toEqual(['m1'])
  })

  it('filters by account and time range', () => {
    const svc = new SearchService(db)
    svc.rebuildFts()
    expect(svc.search({ query: '周报', mode: 'keyword', from: 150, accountId: 'a1' }).items.map((i) => i.id)).toEqual(['m2'])
    expect(svc.search({ query: '周报', mode: 'keyword', accountId: 'other' }).items).toHaveLength(0)
  })

  it('新增邮件自动写入全文索引，无需手动重建', () => {
    const svc = new SearchService(db)
    expect(svc.search({ query: '报价单', mode: 'keyword' }).items.map((i) => i.id)).toContain('m1')
    expect(svc.indexStats()).toEqual({ indexed: 2, total: 2 })
  })

  it('删除邮件后索引同步移除，索引覆盖数随之下降', () => {
    const svc = new SearchService(db)
    db.prepare("DELETE FROM messages WHERE id = 'm1'").run()
    expect(svc.search({ query: '报价单', mode: 'keyword' }).items.map((i) => i.id)).not.toContain('m1')
    expect(svc.indexStats()).toEqual({ indexed: 1, total: 1 })
  })
})
