import { beforeEach, describe, expect, it, vi } from 'vitest'
import Database from 'better-sqlite3'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { OutboxService, SEND_BACKOFF_MS, SEND_DEDUPE_WINDOW_MS } from '../../src/main/services/send/OutboxService'
import { OutboxScheduler } from '../../src/main/services/send/OutboxScheduler'

// 第 15 章 P0：发信重复投递（幂等 / 原子抢占 / 队列驱动）
let db: Database.Database
let clock: number
let outbox: OutboxService

const draft = { subject: '测试主题', bodyText: '正文', to: ['wang@example.com'], cc: [] }

function err(message: string, extra: Record<string, unknown> = {}): Error & Record<string, unknown> {
  return Object.assign(new Error(message), extra)
}

beforeEach(() => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  db.prepare("INSERT INTO accounts(id, type, email, auth_type, status, created_at, updated_at) VALUES ('a1','imap','u@example.com','password','online',1,1)").run()
  clock = 1_800_000_000_000
  outbox = new OutboxService(db, { now: () => clock })
})

describe('P0-1 发信幂等（clientToken）', () => {
  it('同一 token 重复入队复用同一条记录，不会产生第二次投递', async () => {
    const first = outbox.enqueue('a1', draft, { clientToken: 'draft-1:abc' })
    const second = outbox.enqueue('a1', draft, { clientToken: 'draft-1:abc' })
    expect(second).toBe(first)
    expect(db.prepare('SELECT COUNT(*) c FROM outbox').get()).toEqual({ c: 1 })

    const send = vi.fn(async () => ({ messageId: '<m1@example.com>' }))
    await outbox.processById(first, { send })
    expect(send).toHaveBeenCalledOnce()
    expect(outbox.get(first).state).toBe('sent')
  })

  it('发送成功后 30s 内同 token 再提交视为重复，窗口外才允许重新发送', async () => {
    const first = outbox.enqueue('a1', draft, { clientToken: 'tok' })
    await outbox.processById(first, { send: async () => ({ messageId: 'x' }) })
    // 窗口内：直接复用已发送记录，不再投递
    expect(outbox.enqueue('a1', draft, { clientToken: 'tok' })).toBe(first)
    expect(db.prepare("SELECT COUNT(*) c FROM outbox WHERE client_token = 'tok'").get()).toEqual({ c: 1 })
    // 窗口外：用户主动再次发送同一内容，属于新意图
    clock += SEND_DEDUPE_WINDOW_MS + 1
    expect(outbox.enqueue('a1', draft, { clientToken: 'tok' })).not.toBe(first)
  })

  it('发送成功后终结来源草稿行，避免草稿箱可再次发送', async () => {
    const draftRow = outbox.enqueue('a1', draft, { clientToken: 'conv-9' })
    db.prepare("UPDATE outbox SET state = 'draft' WHERE id = ?").run(draftRow)
    const sendRow = outbox.enqueue('a1', draft, { clientToken: 'conv-9' })
    expect(sendRow).not.toBe(draftRow)
    await outbox.processById(sendRow, { send: async () => ({ messageId: 'y' }) })
    expect(outbox.discardDraft(draftRow)).toBe(true)
    expect(outbox.get(draftRow).state).toBe('sent')
    expect(outbox.get(sendRow).state).toBe('sent')
  })
})

describe('P0-2 原子抢占', () => {
  it('并发处理同一条记录只投递一次', async () => {
    const id = outbox.enqueue('a1', draft)
    const gate: { release: (() => void) | null } = { release: null }
    const send = vi.fn(async () => {
      await new Promise<void>((resolve) => {
        gate.release = resolve
      })
      return { messageId: 'z' }
    })
    const first = outbox.processById(id, { send })
    const second = outbox.processById(id, { send })
    await Promise.resolve()
    gate.release?.()
    const [rowA, rowB] = await Promise.all([first, second])
    expect(send).toHaveBeenCalledOnce()
    // 第二次调用被状态条件挡住，直接返回当时的记录（sending），不会再次投递
    expect(rowB.state).toBe('sending')
    expect(rowA.state).toBe('sent')
    expect(outbox.get(id).state).toBe('sent')
  })

  it('claimDue 在状态已被他人抢占时返回 undefined', () => {
    const id = outbox.enqueue('a1', draft)
    expect(outbox.claimDue()?.id).toBe(id)
    expect(outbox.claimDue()).toBeUndefined()
  })
})

describe('P0-3 队列驱动（调度器）', () => {
  it('tick 会推进到期的定时邮件并完成投递', async () => {
    const id = outbox.enqueue('a1', draft, { scheduledAt: clock + 60_000 })
    expect(outbox.get(id).state).toBe('scheduled')
    const send = vi.fn(async () => ({ messageId: 'm' }))
    const scheduler = new OutboxScheduler(outbox, () => ({ send }), {})

    expect(await scheduler.tick()).toBe(0)
    clock += 60_000
    expect(await scheduler.tick()).toBe(1)
    expect(outbox.get(id).state).toBe('sent')
    expect(send).toHaveBeenCalledOnce()
  })

  it('tick 在 backoff 到期后自动重试 retry_wait 记录', async () => {
    const id = outbox.enqueue('a1', draft)
    await outbox.processNext({ send: async () => { throw err('Try later', { responseCode: 451 }) } })
    expect(outbox.get(id).state).toBe('retry_wait')

    const ok = vi.fn(async () => ({ messageId: 'ok' }))
    const scheduler = new OutboxScheduler(outbox, () => ({ send: ok }), {})
    expect(await scheduler.tick()).toBe(0)
    clock += SEND_BACKOFF_MS[0]
    expect(await scheduler.tick()).toBe(1)
    expect(outbox.get(id).state).toBe('sent')
  })

  it('recoverStuck 把崩溃后滞留在 sending 的记录转为 maybe_sent，不自动重投', async () => {
    const id = outbox.enqueue('a1', draft)
    outbox.claimDue()
    expect(outbox.get(id).state).toBe('sending')
    const send = vi.fn(async () => ({ messageId: 'r' }))
    const scheduler = new OutboxScheduler(outbox, () => ({ send }), { stuckTimeoutMs: 60_000 })

    expect(scheduler.recoverStuck(clock + 10_000)).toBe(0)
    expect(scheduler.recoverStuck(clock + 120_000)).toBe(1)
    expect(outbox.get(id)).toMatchObject({ state: 'maybe_sent', next_attempt_at: null })
    expect(outbox.get(id)?.last_error).toContain('结果未知')
    expect(await scheduler.tick()).toBe(0)
    expect(send).not.toHaveBeenCalled()
  })
})
