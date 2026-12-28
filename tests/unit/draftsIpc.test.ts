import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'

const now = new Date(2026, 11, 25, 10, 0, 0, 0).getTime()
let db: Database.Database
let handlers: ReturnType<typeof createIpcHandlers>

beforeEach(() => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  db.prepare("INSERT INTO accounts(id, type, email, display_name, auth_type, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','我','password','online',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1','a1','收件箱','inbox',1,1)").run()
  handlers = createIpcHandlers(db, { vault: undefined, write: new MailWriteService(db), now: () => now })
})

afterEach(() => {
  db.close()
})

describe('本地草稿 IPC', () => {
  it('保存草稿写入 outbox，可列出、更新与删除', async () => {
    const saved = await handlers['drafts:save']({
      accountId: 'a1',
      draft: { subject: '季度汇报', bodyText: '正文内容', to: ['boss@example.com'], cc: [], bcc: [] },
    })
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    expect(saved.draft).toMatchObject({
      accountId: 'a1',
      subject: '季度汇报',
      to: ['boss@example.com'],
      bodyText: '正文内容',
      updatedAt: now,
    })

    const listed = await handlers['drafts:list']({})
    expect(listed.ok).toBe(true)
    if (!listed.ok) return
    expect(listed.drafts).toHaveLength(1)
    expect(listed.drafts[0].id).toBe(saved.draft.id)

    const updated = await handlers['drafts:save']({
      id: saved.draft.id,
      accountId: 'a1',
      draft: { subject: '季度汇报（修订）', bodyText: '正文内容', to: ['boss@example.com'] },
    })
    expect(updated.ok).toBe(true)
    if (!updated.ok) return
    expect(updated.draft.id).toBe(saved.draft.id)
    expect(updated.draft.subject).toBe('季度汇报（修订）')

    const removed = await handlers['drafts:delete']({ id: saved.draft.id })
    expect(removed).toMatchObject({ ok: true, deleted: true })
    const empty = await handlers['drafts:list']({})
    expect(empty.ok).toBe(true)
    if (!empty.ok) return
    expect(empty.drafts).toHaveLength(0)
  })

  it('草稿参数校验：账号不存在与非法收件人', async () => {
    const missing = await handlers['drafts:save']({
      accountId: 'missing',
      draft: { subject: 'x', bodyText: 'y' },
    })
    expect(missing).toMatchObject({ ok: false, code: 'NOT_FOUND' })

    const invalid = await handlers['drafts:save']({
      accountId: 'a1',
      draft: { subject: 'x', bodyText: 'y', to: ['not-an-email'] },
    })
    expect(invalid).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
  })
})

describe('P2 草稿身份保护与草稿箱计数口径', () => {
  beforeEach(() => {
    db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('fd','a1','草稿箱','drafts',1,1)").run()
  })

  const insertOutboxRow = (id: string, state: string, draftJson = '{}') => {
    db.prepare(
      'INSERT INTO outbox(id, account_id, draft_json, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(id, 'a1', draftJson, state, now, now)
  }

  it('drafts:save 携带非 draft 的已发送 id 时返回 CONFLICT，且不静默新建行', async () => {
    insertOutboxRow('sent-1', 'sent', JSON.stringify({ subject: '已发出的邮件' }))
    const before = (db.prepare('SELECT COUNT(*) AS c FROM outbox').get() as { c: number }).c

    const res = await handlers['drafts:save']({
      id: 'sent-1',
      accountId: 'a1',
      draft: { subject: '尝试覆盖已发送记录', bodyText: 'x', to: ['a@example.com'] },
    })
    expect(res).toMatchObject({ ok: false, code: 'CONFLICT' })

    const after = db.prepare('SELECT COUNT(*) AS c FROM outbox').get() as { c: number }
    expect(after.c).toBe(before)
    const row = db.prepare('SELECT state, draft_json FROM outbox WHERE id = ?').get('sent-1') as {
      state: string
      draft_json: string
    }
    expect(row.state).toBe('sent')
    expect(row.draft_json).toContain('已发出的邮件')
  })

  it('drafts:save 携带不存在的 id 时返回 NOT_FOUND，不新建行', async () => {
    const before = (db.prepare('SELECT COUNT(*) AS c FROM outbox').get() as { c: number }).c
    const res = await handlers['drafts:save']({
      id: 'ghost-id',
      accountId: 'a1',
      draft: { subject: 'x', bodyText: 'y' },
    })
    expect(res).toMatchObject({ ok: false, code: 'NOT_FOUND' })
    const after = db.prepare('SELECT COUNT(*) AS c FROM outbox').get() as { c: number }
    expect(after.c).toBe(before)
  })

  it('草稿目录计数以 outbox draft 行为准，不受 messages 表与非 draft 行影响', async () => {
    insertOutboxRow('d-1', 'draft')
    insertOutboxRow('q-1', 'queued')
    insertOutboxRow('s-1', 'sent')
    // 即使草稿目录里存在 messages 行（历史/同步残留），也不计入草稿箱数字
    db.prepare("INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t2','a1','x',1,1)").run()
    new MailWriteService(db).upsertMessage({
      id: 'm-draft-folder', accountId: 'a1', folderId: 'fd', threadId: 't2',
      subject: '服务端草稿残留', bodyText: '正文', attachmentNames: [], sentAt: 1, receivedAt: 1,
    })

    const foldersRes = await handlers['mail:listFolders']({})
    expect(foldersRes.ok).toBe(true)
    if (!foldersRes.ok) return
    const draftFolder = foldersRes.folders.find((folder) => folder.id === 'fd')
    expect(draftFolder).toMatchObject({ role: 'drafts', totalCount: 1, unreadCount: 0 })

    // 新增草稿后缓存列同步为 outbox draft 数
    const saved = await handlers['drafts:save']({
      accountId: 'a1',
      draft: { subject: '第二篇', bodyText: 'b' },
    })
    expect(saved.ok).toBe(true)
    const cachedAfterSave = db.prepare('SELECT total_count FROM folders WHERE id = ?').get('fd') as {
      total_count: number
    }
    expect(cachedAfterSave.total_count).toBe(2)

    // 删除草稿后计数回落
    if (saved.ok) {
      const removed = await handlers['drafts:delete']({ id: saved.draft.id })
      expect(removed).toMatchObject({ ok: true, deleted: true })
    }
    const foldersRes2 = await handlers['mail:listFolders']({})
    if (!foldersRes2.ok) return
    const draftFolder2 = foldersRes2.folders.find((folder) => folder.id === 'fd')
    expect(draftFolder2?.totalCount).toBe(1)
    const cachedAfterDelete = db.prepare('SELECT total_count FROM folders WHERE id = ?').get('fd') as {
      total_count: number
    }
    expect(cachedAfterDelete.total_count).toBe(1)
  })
})

describe('存储统计 IPC', () => {
  it('返回数据库体积、索引覆盖与邮件数', async () => {
    db.prepare("INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t1','a1','x',1,1)").run()
    new MailWriteService(db).upsertMessage({
      id: 'm1', accountId: 'a1', folderId: 'f1', threadId: 't1',
      subject: '报价单', bodyText: '正文', attachmentNames: [], sentAt: 1, receivedAt: 1,
    })

    const res = await handlers['app:storage:stats']({})
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.messageCount).toBe(1)
    expect(res.indexedCount).toBe(1)
    expect(res.folderCount).toBe(1)
    expect(res.mailDbBytes).toBeGreaterThanOrEqual(0)
    expect(res.indexBytes).toBeGreaterThan(0)
  })
})
