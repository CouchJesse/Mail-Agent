import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'

const now = new Date(2026, 11, 28, 12, 0, 0).getTime()

describe('待办 IPC', () => {
  let db: Database.Database
  let handlers: ReturnType<typeof createIpcHandlers>

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(db, migrations)
    handlers = createIpcHandlers(db, { now: () => now })
  })

  afterEach(() => {
    db.close()
  })

  it('创建、列出、完成与删除待办', async () => {
    const created = await handlers['todos:create']({
      title: '  回复客户报价确认邮件  ',
      dueAt: now + 3_600_000,
      priority: 'high',
      note: '来自摘要卡',
    })
    expect(created.ok).toBe(true)
    if (!created.ok) return
    expect(created.todo).toMatchObject({
      title: '回复客户报价确认邮件',
      dueAt: now + 3_600_000,
      priority: 'high',
      status: 'open',
      note: '来自摘要卡',
    })

    const second = await handlers['todos:create']({ title: '低优先级待办', priority: 'low' })
    expect(second.ok).toBe(true)

    const listed = await handlers['todos:list']({ status: 'open' })
    expect(listed.ok).toBe(true)
    if (listed.ok) {
      expect(listed.todos).toHaveLength(2)
      expect(listed.todos[0].title).toBe('回复客户报价确认邮件')
    }

    const done = await handlers['todos:update']({ id: created.todo.id, status: 'done' })
    expect(done.ok).toBe(true)
    if (done.ok) expect(done.todo.status).toBe('done')

    const openOnly = await handlers['todos:list']({ status: 'open' })
    expect(openOnly.ok && openOnly.todos.map((item) => item.title)).toEqual(['低优先级待办'])
    const all = await handlers['todos:list']({})
    expect(all.ok && all.todos.map((item) => item.status)).toEqual(['open', 'done'])

    const deleted = await handlers['todos:delete']({ id: created.todo.id })
    expect(deleted).toMatchObject({ ok: true, deleted: true })
    const after = await handlers['todos:list']({})
    expect(after.ok && after.todos).toHaveLength(1)
  })

  it('参数校验与不存在的待办返回结构化错误', async () => {
    expect(await handlers['todos:create']({ title: '   ' })).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
    expect(await handlers['todos:create']({ title: 'x', sourceMessageId: 'missing' })).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    })
    expect(await handlers['todos:update']({ id: 'missing', status: 'done' })).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    })
  })
})
