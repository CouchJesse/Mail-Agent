import { beforeEach, describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'

// 第 15 章 P1-2：发件箱列表视图（outbox:list）
let db: Database.Database
let handlers: ReturnType<typeof createIpcHandlers>

function insertRow(id: string, state: string, extra: Record<string, unknown> = {}) {
  const now = 1_800_000_000_000
  db.prepare(`INSERT INTO outbox(id, account_id, draft_json, attachments_json, state, attempts, next_attempt_at, scheduled_at,
      last_error, error_category, sent_append_failed, created_at, updated_at)
    VALUES (?, 'a1', ?, '[]', ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(
      id,
      JSON.stringify({ subject: `主题-${id}`, bodyText: '正文', to: ['wang@example.com'], cc: [] }),
      state,
      extra.attempts ?? 0,
      extra.nextAttemptAt ?? null,
      extra.scheduledAt ?? null,
      extra.lastError ?? null,
      extra.errorCategory ?? null,
      extra.sentAppendFailed ?? 0,
      now,
      now,
    )
}

beforeEach(() => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  db.prepare("INSERT INTO accounts(id, type, email, auth_type, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','password','online',1,1)").run()
  db.prepare("INSERT INTO accounts(id, type, email, auth_type, status, created_at, updated_at) VALUES ('a2','imap','other@example.com','password','online',1,1)").run()
  const write = new MailWriteService(db)
  handlers = createIpcHandlers(db, { write, flushTrigger: { schedule: () => undefined } })
})

describe('outbox:list 发件箱列表', () => {
  it('返回排队/发送中/待重试/失败/可能已发出的记录，且不含草稿与已发送', async () => {
    insertRow('r-queued', 'queued')
    insertRow('r-sending', 'sending')
    insertRow('r-retry', 'retry_wait', { attempts: 1, nextAttemptAt: 1_800_000_060_000, lastError: '连接超时', errorCategory: 'temporary' })
    insertRow('r-failed', 'failed', { attempts: 3, lastError: '550 收件人不存在', errorCategory: 'permanent' })
    insertRow('r-maybe', 'maybe_sent', { attempts: 1, lastError: 'DATA 后断连', errorCategory: 'ambiguous' })
    insertRow('r-scheduled', 'scheduled', { scheduledAt: 1_800_000_300_000 })
    insertRow('r-draft', 'draft')
    insertRow('r-sent', 'sent', { sentAppendFailed: 1 })

    const res = await handlers['outbox:list']({})
    expect(res.ok).toBe(true)
    if (!res.ok) return
    const ids = res.items.map((item) => item.id).sort()
    expect(ids).toEqual(['r-failed', 'r-maybe', 'r-queued', 'r-retry', 'r-scheduled', 'r-sending'])

    const retry = res.items.find((item) => item.id === 'r-retry')
    expect(retry).toMatchObject({
      subject: '主题-r-retry',
      to: ['wang@example.com'],
      state: 'retry_wait',
      attempts: 1,
      nextAttemptAt: 1_800_000_060_000,
      lastError: '连接超时',
      errorCategory: 'temporary',
      accountEmail: 'me@example.com',
    })
  })

  it('includeDone 时附带已发送记录，并暴露 sentAppendFailed', async () => {
    insertRow('r-sent', 'sent', { sentAppendFailed: 1 })
    insertRow('r-queued', 'queued')
    const res = await handlers['outbox:list']({ includeDone: true })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.items).toHaveLength(2)
    expect(res.items.find((item) => item.id === 'r-sent')).toMatchObject({ state: 'sent', sentAppendFailed: true })
  })

  it('按账号过滤', async () => {
    insertRow('r-a1', 'queued')
    db.prepare(`INSERT INTO outbox(id, account_id, draft_json, attachments_json, state, attempts, created_at, updated_at)
      VALUES ('r-a2','a2','{}','[]','queued',0,1,1)`).run()
    const res = await handlers['outbox:list']({ accountId: 'a2' })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.items.map((item) => item.id)).toEqual(['r-a2'])
  })

  it('脏 draft_json 不影响整张列表', async () => {
    db.prepare(`INSERT INTO outbox(id, account_id, draft_json, attachments_json, state, attempts, created_at, updated_at)
      VALUES ('r-bad','a1','not-json','[]','failed',1,1,1)`).run()
    const res = await handlers['outbox:list']({})
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.items[0]).toMatchObject({ id: 'r-bad', subject: '' })
  })
})
