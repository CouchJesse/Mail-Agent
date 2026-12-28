import { beforeEach, describe, expect, it, vi } from 'vitest'
import Database from 'better-sqlite3'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { VaultService, type CryptoProvider } from '../../src/main/security/vault'
import { createIpcHandlers, type IpcHandlerDeps } from '../../src/main/ipc/registerHandlers'
import { OutboxService } from '../../src/main/services/send/OutboxService'
import { classifySendError } from '../../src/main/services/send/SendErrorClassifier'
import type { SmtpTransportLike } from '../../src/main/adapters/smtp/SmtpSender'

// 第 15 章 P1-1：歧义判定增强（DATA 之后的断连/超时一律 maybe_sent，禁止自动重试）
const fakeCrypto: CryptoProvider = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
  decrypt: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
}

function smtpError(fields: Record<string, unknown>): Error {
  return Object.assign(new Error(String(fields.message ?? 'smtp error')), fields)
}

describe('classifySendError 歧义判定', () => {
  it('DATA 后断连（无 SMTP 响应码）判为 ambiguous', () => {
    expect(classifySendError(smtpError({ code: 'ECONNRESET', command: 'DATA', message: 'Connection closed' }))).toBe('ambiguous')
  })

  it('命令缺失的 socket 断连/超时判为 ambiguous（无法确定是否已过 DATA）', () => {
    expect(classifySendError(smtpError({ code: 'ECONNRESET' }))).toBe('ambiguous')
    expect(classifySendError(smtpError({ code: 'ETIMEDOUT', message: 'Socket timeout' }))).toBe('ambiguous')
    expect(classifySendError(smtpError({ code: 'EPIPE' }))).toBe('ambiguous')
  })

  it('QUIT 阶段超时判为 ambiguous（正文已被接收）', () => {
    expect(classifySendError(smtpError({ code: 'ETIMEDOUT', command: 'QUIT' }))).toBe('ambiguous')
  })

  it('投递前命令失败仍按 temporary 重试', () => {
    expect(classifySendError(smtpError({ code: 'ECONNRESET', command: 'RCPT' }))).toBe('temporary')
    expect(classifySendError(smtpError({ code: 'ECONNREFUSED', message: 'connect ECONNREFUSED' }))).toBe('temporary')
    expect(classifySendError(smtpError({ message: 'Connection timeout' }))).toBe('temporary')
  })

  it('DATA 阶段收到 5xx 仍按 permanent（明确被拒，未投递）', () => {
    expect(classifySendError(smtpError({ command: 'DATA', responseCode: 554 }))).toBe('permanent')
  })

  it('鉴权/体积/本地配置错误分类不受影响', () => {
    expect(classifySendError(smtpError({ responseCode: 535 }))).toBe('auth')
    expect(classifySendError(smtpError({ code: 'EMSGSIZE' }))).toBe('too_large')
    expect(classifySendError(new Error('账号未配置发信服务器，请先在账号设置中完善配置'))).toBe('permanent')
  })
})

describe('可能已发出的发件记录处理', () => {
  let db: Database.Database
  let handlers: ReturnType<typeof createIpcHandlers>
  let sentMessages: Array<Record<string, unknown>>
  let failNext: Error | null

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(db, migrations)
    const write = new MailWriteService(db)
    const vault = new VaultService(db, fakeCrypto)
    const secretRef = vault.store('mail-password')
    db.prepare("INSERT INTO accounts(id, type, email, smtp_host, smtp_port, smtp_security, auth_type, username, secret_ref, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','smtp.example.com',465,'ssl','password','me@example.com',?,'online',1,1)").run(secretRef)
    db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('fsent','a1','Sent','已发送','sent',1,1)").run()
    sentMessages = []
    failNext = null
    const transport: SmtpTransportLike = {
      sendMail: async (message) => {
        if (failNext) throw failNext
        sentMessages.push(message as Record<string, unknown>)
        return { messageId: `<smtp-${sentMessages.length}@example.com>` }
      },
      close: () => undefined,
    }
    const deps: IpcHandlerDeps = {
      vault,
      write,
      createSmtpTransport: () => transport,
      flushTrigger: { schedule: () => undefined },
    }
    handlers = createIpcHandlers(db, deps)
  })

  const draft = () => ({ subject: '歧义验证', bodyText: '正文', to: ['wang@example.com'], cc: [] })

  it('DATA 后断连入队为 maybe_sent，且不写已发送副本', async () => {
    failNext = smtpError({ code: 'ECONNRESET', command: 'DATA', message: 'Connection closed during DATA' })
    const res = await handlers['send:queue']({ accountId: 'a1', draft: draft() })
    expect(res).toMatchObject({ ok: true, state: 'maybe_sent' })
    const row = db.prepare("SELECT state, error_category FROM outbox WHERE id = ?").get((res as { id: string }).id)
    expect(row).toEqual({ state: 'maybe_sent', error_category: 'ambiguous' })
    expect(db.prepare("SELECT COUNT(*) c FROM messages WHERE folder_id = 'fsent'").get()).toEqual({ c: 0 })
  })

  it('maybe_sent 不会被队列/调度器自动重试', async () => {
    failNext = smtpError({ code: 'ECONNRESET', command: 'DATA' })
    const res = await handlers['send:queue']({ accountId: 'a1', draft: draft() })
    const id = (res as { id: string }).id
    const outbox = new OutboxService(db)
    const send = vi.fn(async () => ({ messageId: 'never' }))
    expect(await outbox.processNext({ send })).toBeUndefined()
    expect(await outbox.processById(id, { send })).toMatchObject({ state: 'maybe_sent' })
    expect(send).not.toHaveBeenCalled()
  })

  it('未确认时不允许重试；force 重试需要显式传来且只投递一次', async () => {
    failNext = smtpError({ code: 'ECONNRESET', command: 'DATA' })
    const queued = await handlers['send:queue']({ accountId: 'a1', draft: draft() })
    const id = (queued as { id: string }).id

    const blocked = await handlers['send:retry']({ id })
    expect(blocked).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })

    failNext = null
    const forced = await handlers['send:retry']({ id, force: true })
    expect(forced).toMatchObject({ ok: true, state: 'sent' })
    expect(sentMessages).toHaveLength(1)
  })

  it('确认已发出后置为 sent，不产生第二次投递', async () => {
    failNext = smtpError({ code: 'ETIMEDOUT', command: 'QUIT' })
    const queued = await handlers['send:queue']({ accountId: 'a1', draft: draft() })
    const id = (queued as { id: string }).id

    const confirmed = await handlers['send:confirm']({ id })
    expect(confirmed).toMatchObject({ ok: true, state: 'sent' })
    expect(sentMessages).toHaveLength(0)
    // 已确认的记录不能再被重试
    expect(await handlers['send:retry']({ id, force: true })).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
  })

  it('非 maybe_sent 记录拒绝确认', async () => {
    const ok = await handlers['send:queue']({ accountId: 'a1', draft: draft() })
    expect(ok).toMatchObject({ ok: true, state: 'sent' })
    const res = await handlers['send:confirm']({ id: (ok as { id: string }).id })
    expect(res).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
  })
})
