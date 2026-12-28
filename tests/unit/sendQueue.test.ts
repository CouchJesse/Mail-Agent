import { describe, it, expect, beforeEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { classifySendError } from '../../src/main/services/send/SendErrorClassifier'
import { OutboxService, SEND_BACKOFF_MS, type OutboxRow } from '../../src/main/services/send/OutboxService'

function err(message: string, extra: Record<string, unknown> = {}): Error & Record<string, unknown> {
  return Object.assign(new Error(message), extra)
}

describe('classifySendError', () => {
  it('maps permanent, temporary, auth, too_large and ambiguous failures', () => {
    expect(classifySendError(err('Mailbox unavailable', { responseCode: 550 }))).toBe('permanent')
    expect(classifySendError(err('Content rejected', { responseCode: 554 }))).toBe('permanent')
    expect(classifySendError(err('Try later', { responseCode: 451 }))).toBe('temporary')
    expect(classifySendError(err('Rate limited', { responseCode: 429 }))).toBe('temporary')
    // P1-1 起：拿不到失败命令的 socket 断连无法确定是否已过 DATA，保守判 ambiguous（禁止自动重试）
    expect(classifySendError(err('read ECONNRESET', { code: 'ECONNRESET' }))).toBe('ambiguous')
    expect(classifySendError(err('read ECONNRESET', { code: 'ECONNRESET', command: 'MAIL' }))).toBe('temporary')
    expect(classifySendError(err('Invalid login', { code: 'EAUTH', responseCode: 535 }))).toBe('auth')
    expect(classifySendError(err('message too large', { responseCode: 552 }))).toBe('too_large')
    expect(classifySendError(err('Message size exceeds fixed limit', { code: 'EMSGSIZE' }))).toBe('too_large')
    expect(classifySendError(err('timeout after DATA', { code: 'ETIMEDOUT', command: 'DATA' }))).toBe('ambiguous')
    expect(classifySendError(err('timeout before data', { code: 'ETIMEDOUT', command: 'CONN' }))).toBe('temporary')
  })
})

describe('OutboxService', () => {
  let db: Database.Database
  let clock: number
  let svc: OutboxService

  const draft = { subject: '报价单', bodyText: '请查收', bodyHtml: '<p>请查收</p>', to: ['wang@example.com'], cc: [] }

  beforeEach(() => {
    db = new Database(':memory:'); db.pragma('foreign_keys = ON'); runMigrations(db, migrations)
    db.prepare("INSERT INTO accounts(id, type, email, auth_type, status, created_at, updated_at) VALUES ('a1','imap','u@example.com','password','online',1,1)").run()
    clock = 1_800_000_000_000
    svc = new OutboxService(db, { now: () => clock })
  })

  it('moves a queued draft through sending to sent and records message id', async () => {
    const id = svc.enqueue('a1', draft)
    expect(svc.get(id)).toMatchObject({ state: 'queued', attempts: 0 })

    const send = vi.fn(async () => ({ messageId: '<smtp-1@example.com>' }))
    const appendToSent = vi.fn(async () => {})
    const row = await svc.processNext({ send, appendToSent })
    expect(row?.state).toBe('sent')
    expect(row?.smtp_message_id).toBe('<smtp-1@example.com>')
    expect(send).toHaveBeenCalledOnce()
    expect(appendToSent).toHaveBeenCalledOnce()
    expect(svc.claimDue()).toBeUndefined()
  })

  it('keeps sent state and flags sent_append_failed when appending to sent folder fails', async () => {
    const id = svc.enqueue('a1', draft)
    const row = await svc.processNext({ send: async () => ({ messageId: 'x' }), appendToSent: async () => { throw new Error('append failed') } })
    expect(row).toMatchObject({ id, state: 'sent', sent_append_failed: 1 })
  })

  it('retries temporary failures with backoff and fails after three attempts', async () => {
    const id = svc.enqueue('a1', draft)
    const send = vi.fn(async () => { throw err('Try later', { responseCode: 451 }) })

    let row = await svc.processNext({ send })
    expect(row).toMatchObject({ state: 'retry_wait', attempts: 1, error_category: 'temporary', next_attempt_at: clock + SEND_BACKOFF_MS[0] })
    expect(svc.claimDue()).toBeUndefined()

    clock += SEND_BACKOFF_MS[0]
    row = await svc.processNext({ send })
    expect(row).toMatchObject({ state: 'retry_wait', attempts: 2, next_attempt_at: clock + SEND_BACKOFF_MS[1] })

    clock += SEND_BACKOFF_MS[1]
    row = await svc.processNext({ send })
    expect(row).toMatchObject({ id, state: 'failed', attempts: 3, error_category: 'temporary' })
    expect(send).toHaveBeenCalledTimes(3)
  })

  it('fails immediately on permanent failure and never retries ambiguous sends', async () => {
    const id = svc.enqueue('a1', draft)
    const row = await svc.processNext({ send: async () => { throw err('Mailbox unavailable', { responseCode: 550 }) } })
    expect(row).toMatchObject({ id, state: 'failed', error_category: 'permanent' })

    const id2 = svc.enqueue('a1', draft)
    const ambiguous = await svc.processNext({ send: async () => { throw err('timeout after DATA', { code: 'ETIMEDOUT', command: 'DATA' }) } })
    expect(ambiguous).toMatchObject({ id: id2, state: 'maybe_sent', error_category: 'ambiguous' })
    expect(svc.claimDue()).toBeUndefined()
    svc.confirmMaybeSent(id2)
    expect(svc.get(id2).state).toBe('sent')
  })

  it('holds scheduled drafts until due then promotes them to queued', async () => {
    const id = svc.enqueue('a1', draft, { scheduledAt: clock + 60_000 })
    expect(svc.get(id).state).toBe('scheduled')
    expect(svc.claimDue()).toBeUndefined()
    clock += 60_000
    expect(svc.promoteScheduled()).toBe(1)
    expect(svc.get(id).state).toBe('queued')
    expect(svc.claimDue()?.id).toBe(id)
  })

  it('parses stored draft json with attachments count and exposes rows for UI', () => {
    const id = svc.enqueue('a1', { ...draft, attachments: [{ filename: 'a.pdf', size: 10 }] })
    const row: OutboxRow = svc.get(id)
    expect(row.account_id).toBe('a1')
    expect(JSON.parse(row.draft_json).subject).toBe('报价单')
    expect(JSON.parse(row.attachments_json)).toHaveLength(1)
  })
})
