import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import {
  LARGE_SCOPE_THRESHOLD,
  ScopeError,
  assertIdsInScope,
  buildScopeSql,
  checkIdsInScope,
  estimateScopeCount,
  normalizeScope,
  scopeFingerprint,
  scopeTags,
} from '../../src/main/services/data-access/ScopeGuard'

let db: Database.Database
let write: MailWriteService
const now = new Date(2026, 11, 22, 12, 0, 0, 0).getTime()
const DAY = 24 * 60 * 60 * 1000

function addMessage(id: string, options: { accountId?: string; folderId?: string; sentAt?: number; subject?: string } = {}): void {
  const accountId = options.accountId ?? 'a1'
  const folderId = options.folderId ?? 'f1'
  const threadId = `t-${id}`
  if (!db.prepare('SELECT id FROM message_threads WHERE id = ?').get(threadId)) {
    db.prepare('INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES (?, ?, ?, 1, 1)').run(
      threadId,
      accountId,
      options.subject ?? id,
    )
  }
  const sentAt = options.sentAt ?? now - 1000
  write.upsertMessage({
    id,
    accountId,
    folderId,
    threadId,
    subject: options.subject ?? `主题 ${id}`,
    bodyText: `正文 ${id}`,
    attachmentNames: [],
    sentAt,
    receivedAt: sentAt,
    from: [{ name: '王敏', email: 'wang@client.cn' }],
    to: [{ name: '我', email: 'me@example.com' }],
  })
}

beforeEach(() => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  write = new MailWriteService(db)
  db.prepare("INSERT INTO accounts(id, type, email, display_name, auth_type, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','我','password','online',1,1)").run()
  db.prepare("INSERT INTO accounts(id, type, email, display_name, auth_type, status, created_at, updated_at) VALUES ('a2','imap','work@company.cn','工作','password','online',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1','a1','收件箱','inbox',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f-junk','a1','垃圾邮件','junk',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f-trash','a1','已删除','trash',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f2','a2','收件箱','inbox',1,1)").run()
  db.prepare("INSERT INTO labels(id, name, color, source, created_at) VALUES ('l1','客户','#f00','user',1)").run()
})

afterEach(() => db.close())

describe('ScopeGuard 范围归一化与下推', () => {
  it('默认范围为近 30 天全部账号且排除垃圾邮件与已删除', () => {
    const normalized = normalizeScope(undefined, { now })
    expect(normalized.accountIds).toEqual([])
    expect(normalized.includeJunkTrash).toBe(false)
    expect(normalized.to).toBe(now)
    expect(normalized.from).toBe(now - 30 * DAY)
    addMessage('inbox')
    addMessage('junk', { folderId: 'f-junk' })
    addMessage('trash', { folderId: 'f-trash' })
    addMessage('deleted-flag', { folderId: 'f1' })
    db.prepare("UPDATE messages SET flags = '{\"deleted\":true}' WHERE id = 'deleted-flag'").run()
    const sql = buildScopeSql(undefined, { now })
    const ids = (db.prepare(`SELECT m.id FROM messages m WHERE ${sql.where}`).all(sql.params) as Array<{ id: string }>).map((row) => row.id)
    expect(ids).toEqual(['inbox'])
  })

  it('账号、文件夹、时间、标签、会话与选中邮件条件正确下推', () => {
    addMessage('m1', { sentAt: now - DAY })
    addMessage('m2', { accountId: 'a2', folderId: 'f2', sentAt: now - 2 * DAY })
    addMessage('m3', { sentAt: now - 40 * DAY })
    db.prepare("INSERT INTO message_labels(message_id, label_id, source, created_at) VALUES ('m1','l1','user',1)").run()
    const byAccount = buildScopeSql({ accountIds: ['a2'] }, { now })
    expect((db.prepare(`SELECT m.id FROM messages m WHERE ${byAccount.where}`).all(byAccount.params) as Array<{ id: string }>).map((r) => r.id)).toEqual(['m2'])
    const byFolder = buildScopeSql({ folderIds: ['f2'] }, { now })
    expect((db.prepare(`SELECT m.id FROM messages m WHERE ${byFolder.where}`).all(byFolder.params) as Array<{ id: string }>).map((r) => r.id)).toEqual(['m2'])
    const byTime = buildScopeSql({ from: now - 3 * DAY, to: now }, { now })
    expect((db.prepare(`SELECT m.id FROM messages m WHERE ${byTime.where}`).all(byTime.params) as Array<{ id: string }>).map((r) => r.id).sort()).toEqual(['m1', 'm2'])
    const byLabel = buildScopeSql({ label: '客户' }, { now })
    expect((db.prepare(`SELECT m.id FROM messages m WHERE ${byLabel.where}`).all(byLabel.params) as Array<{ id: string }>).map((r) => r.id)).toEqual(['m1'])
    const byThread = buildScopeSql({ threadIds: ['t-m2'] }, { now })
    expect((db.prepare(`SELECT m.id FROM messages m WHERE ${byThread.where}`).all(byThread.params) as Array<{ id: string }>).map((r) => r.id)).toEqual(['m2'])
    addMessage('selected-old', { sentAt: now - 90 * DAY })
    const bySelected = buildScopeSql({ messageIds: ['selected-old', 'm1'] }, { now })
    expect(bySelected.kind).toBe('selected')
    expect((db.prepare(`SELECT m.id FROM messages m WHERE ${bySelected.where}`).all(bySelected.params) as Array<{ id: string }>).map((r) => r.id).sort()).toEqual(['m1', 'selected-old'])
    expect(bySelected.params).not.toHaveProperty('scopeFrom')
  })

  it('includeJunkTrash 纳入垃圾邮件与已删除', () => {
    addMessage('inbox')
    addMessage('junk', { folderId: 'f-junk' })
    addMessage('trash', { folderId: 'f-trash' })
    const sql = buildScopeSql({ includeJunkTrash: true }, { now })
    const count = (db.prepare(`SELECT COUNT(*) AS c FROM messages m WHERE ${sql.where}`).get(sql.params) as { c: number }).c
    expect(count).toBe(3)
  })
})

describe('ScopeGuard 数量估算、越权校验与指纹标签', () => {
  it('estimateScopeCount 与 tooLarge 阈值', () => {
    addMessage('m1')
    addMessage('m2')
    addMessage('m3', { folderId: 'f-trash' })
    const estimate = estimateScopeCount(db, { accountIds: ['a1'] }, { now })
    expect(estimate.count).toBe(2)
    expect(estimate.tooLarge).toBe(false)
    expect(LARGE_SCOPE_THRESHOLD).toBe(5000)
    const insert = db.prepare(
      `INSERT INTO messages(id, account_id, folder_id, thread_id, subject, sent_at, received_at, flags, attachment_names, created_at, updated_at)
       VALUES (?, 'a1', 'f1', 't-m1', 'bulk', ?, ?, '{}', '[]', 1, 1)`,
    )
    const tx = db.transaction(() => {
      for (let i = 0; i < 5000; i += 1) insert.run(`bulk-${i}`, now - 1000, now - 1000)
    })
    tx()
    expect(estimateScopeCount(db, { accountIds: ['a1'] }, { now }).tooLarge).toBe(true)
  })

  it('越权与不存在分别返回 OUT_OF_SCOPE / NOT_FOUND，通过校验返回允许 ID', () => {
    addMessage('m1')
    addMessage('m2', { folderId: 'f-trash' })
    addMessage('m3', { sentAt: now - 60 * DAY })
    addMessage('m4', { accountId: 'a2', folderId: 'f2' })
    expect(assertIdsInScope(db, { accountIds: ['a1'] }, ['m1'], { now })).toEqual(['m1'])
    const denied = checkIdsInScope(db, { accountIds: ['a1'] }, ['m1', 'm2', 'm3', 'm4'], { now })
    expect(denied.ok).toBe(false)
    expect(denied.code).toBe('OUT_OF_SCOPE')
    expect(denied.allowedIds).toEqual(['m1'])
    expect(denied.deniedIds.sort()).toEqual(['m2', 'm3', 'm4'])
    let error: unknown
    try {
      assertIdsInScope(db, { accountIds: ['a1'] }, ['m1', 'm4'], { now })
    } catch (err) {
      error = err
    }
    expect(error).toBeInstanceOf(ScopeError)
    expect((error as ScopeError).code).toBe('OUT_OF_SCOPE')
    expect((error as ScopeError).deniedIds).toEqual(['m4'])
    const missing = checkIdsInScope(db, { accountIds: ['a1'] }, ['m1', 'ghost'], { now })
    expect(missing.ok).toBe(false)
    expect(missing.code).toBe('NOT_FOUND')
    expect(missing.missingIds).toEqual(['ghost'])
  })

  it('范围指纹稳定且忽略数组顺序，范围标签为中文描述', () => {
    const a = scopeFingerprint({ accountIds: ['a2', 'a1'], from: now - 7 * DAY, to: now }, { now })
    const b = scopeFingerprint({ accountIds: ['a1', 'a2'], from: now - 7 * DAY, to: now }, { now })
    const c = scopeFingerprint({ accountIds: ['a1'], from: now - 7 * DAY, to: now }, { now })
    expect(a).toBe(b)
    expect(a).not.toBe(c)
    const tags = scopeTags(
      { accountIds: ['a1'], from: now - 7 * DAY, to: now },
      { now, accounts: [{ id: 'a1', name: '工作邮箱', email: 'me@example.com' }] },
    )
    expect(tags).toContain('工作邮箱')
    expect(tags).toContain('近 7 天')
    expect(tags).toContain('不含垃圾邮件与已删除')
    const selected = scopeTags({ messageIds: ['m1', 'm2'] }, { now })
    expect(selected).toEqual(['选中邮件 2 封'])
  })
})
