import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'

describe('反馈 IPC', () => {
  let db: Database.Database
  let handlers: ReturnType<typeof createIpcHandlers>

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(db, migrations)
    handlers = createIpcHandlers(db, { appVersion: '9.9.9-ipc', now: () => 1_800_000_000_000 })
  })

  afterEach(() => {
    db.close()
  })

  it('提交、列出、导出与删除反馈走真实 IPC 并拒绝非法输入', async () => {
    const submitted = await handlers['feedback:submit']({
      category: '优化建议',
      module: '搜索',
      severity: '建议',
      title: '搜索建议 user@example.com',
      detail: '希望支持更多筛选条件',
    })
    expect(submitted).toMatchObject({
      ok: true,
      entry: {
        category: '优化建议',
        module: '搜索',
        severity: '建议',
        appVersion: '9.9.9-ipc',
      },
    })
    if (!submitted.ok) throw new Error('反馈提交失败')
    expect(submitted.entry.title).toContain('[邮箱]')

    expect(await handlers['feedback:list']({})).toMatchObject({
      ok: true,
      entries: [{ id: submitted.entry.id }],
    })
    const exported = await handlers['feedback:export']()
    expect(exported).toMatchObject({ ok: true, filename: expect.stringMatching(/^mailagent_feedback_/) })
    if (!exported.ok) throw new Error('导出失败')
    expect(exported.content).toContain('搜索建议 [邮箱]')
    expect(exported.content).not.toContain('user@example.com')

    expect(await handlers['feedback:delete']({ id: submitted.entry.id })).toEqual({ ok: true, deleted: true })
    expect(await handlers['feedback:delete']({ id: submitted.entry.id })).toEqual({ ok: true, deleted: false })

    expect(
      await handlers['feedback:submit']({
        category: '不存在的类型',
        module: '搜索',
        severity: '建议',
        title: 'x',
        detail: 'y',
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
    expect(await handlers['feedback:list']({ limit: 0 })).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
  })
})
