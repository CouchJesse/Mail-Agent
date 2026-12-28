import { describe, it, expect, beforeEach } from 'vitest'
import Database from 'better-sqlite3'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { VaultService, type CryptoProvider } from '../../src/main/security/vault'
import { createIpcHandlers, type IpcHandlerDeps, type ImapSyncClientLike } from '../../src/main/ipc/registerHandlers'
import type { Pop3ClientLike } from '../../src/main/adapters/pop3/Pop3Client'
import type { SmtpTransportLike } from '../../src/main/adapters/smtp/SmtpSender'
import type { RemoteEnvelope, RemoteFolder } from '../../src/main/adapters/imap/ImapAdapter'
import type { SyncLogEntry } from '../../src/main/services/sync/SyncLog'
import type { SyncWarningEvent } from '../../src/shared/ipcContracts'

const fakeCrypto: CryptoProvider = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
  decrypt: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
}

const rawMail = [
  'From: 王敏 <wang@example.com>',
  'To: me@example.com',
  'Subject: 端到端测试邮件',
  'Date: Tue, 23 Dec 2026 10:00:00 +0800',
  'Message-ID: <e2e-1@example.com>',
  'Content-Type: text/plain; charset=utf-8',
  '',
  '这是邮件正文，用于验证收信与正文加载。',
].join('\r\n')

function envelope(uid: number, subject: string): RemoteEnvelope {
  return {
    uid,
    messageId: `<e2e-${uid}@example.com>`,
    subject,
    from: [{ name: '王敏', email: 'wang@example.com' }],
    to: [{ name: '我', email: 'me@example.com' }],
    cc: [],
    sentAt: 1_800_000_000_000 + uid * 1000,
    receivedAt: 1_800_000_000_000 + uid * 1000,
    size: 512,
    flags: { seen: false, flagged: false, answered: false, draft: false, deleted: false, forwarded: false },
    attachmentNames: [],
  }
}

const inboxFolder: RemoteFolder = { path: 'INBOX', name: '收件箱', role: 'inbox', delimiter: '/' }

describe('账号设置保存后的收信与发信端到端链路', () => {
  let db: Database.Database
  let vault: VaultService
  let write: MailWriteService
  let sentConfigs: Array<{ auth?: { username: string; password: string } }>
  let sentMessages: Array<Record<string, unknown>>
  let smtpFail: Error | null
  let imapConfigs: Array<{ host: string; port: number; username: string; password: string }>
  let imapLogoutCount: number
  let imapRawFetches: Array<{ folder: string; uid: number }>
  let imapSeenCalls: Array<{ uid: number; seen: boolean }>
  let imapMoveCalls: Array<{ uid: number; destination: string }>
  let failImap: Error | null
  let pop3RetrIndexes: number[]
  let pop3DeleIndexes: number[]
  let pop3QuitCount: number
  let flushSchedules: string[]
  let syncWarnings: SyncWarningEvent[]
  let syncLogs: SyncLogEntry[]
  let seenError: Error | null
  let handlers: ReturnType<typeof createIpcHandlers>

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(db, migrations)
    vault = new VaultService(db, fakeCrypto)
    write = new MailWriteService(db)
    sentConfigs = []
    sentMessages = []
    smtpFail = null
    imapConfigs = []
    imapLogoutCount = 0
    imapRawFetches = []
    imapSeenCalls = []
    imapMoveCalls = []
    failImap = null
    pop3RetrIndexes = []
    pop3DeleIndexes = []
    pop3QuitCount = 0
    flushSchedules = []
    syncWarnings = []
    syncLogs = []
    seenError = null

    const createImapAdapter = (config: { host: string; port: number; username: string; password: string }): ImapSyncClientLike => {
      imapConfigs.push({ host: config.host, port: config.port, username: config.username, password: config.password })
      return {
        listFolders: async () => {
          if (failImap) throw failImap
          return [inboxFolder]
        },
        openFolder: async () => ({ uidValidity: 1, uidNext: 3, exists: 2 }),
        fetchRecent: async () => [envelope(1, '第一封测试邮件'), envelope(2, '第二封测试邮件')],
        fetchSinceUid: async () => [],
        fetchRawBody: async (folder, uid) => {
          imapRawFetches.push({ folder, uid })
          return { raw: Buffer.from(rawMail), oversized: false }
        },
        markSeen: async (target, seen) => {
          if (seenError) throw seenError
          imapSeenCalls.push({ uid: Number(target.uid), seen })
        },
        markFlagged: async () => undefined,
        moveMessage: async (target, destination) => {
          imapMoveCalls.push({ uid: Number(target.uid), destination })
        },
        deleteMessage: async (target, trashFolder) => {
          imapMoveCalls.push({ uid: Number(target.uid), destination: trashFolder })
        },
        logout: async () => { imapLogoutCount += 1 },
      }
    }
    const createPop3Client = (): Pop3ClientLike => ({
      connect: async () => undefined,
      login: async () => undefined,
      stat: async () => ({ count: 1, size: rawMail.length }),
      uidl: async () => [{ index: 1, uid: 'pop-uid-1', size: rawMail.length }],
      retr: async (index) => {
        pop3RetrIndexes.push(index)
        return Buffer.from(rawMail)
      },
      dele: async (index) => { pop3DeleIndexes.push(index) },
      quit: async () => { pop3QuitCount += 1 },
    })
    const createSmtpTransport = (config: { auth?: { username: string; password: string } }): SmtpTransportLike => {
      sentConfigs.push(config)
      return {
        sendMail: async (message) => {
          if (smtpFail) throw smtpFail
          sentMessages.push(message)
          return { messageId: `<smtp-${sentMessages.length}@example.com>` }
        },
        close: () => undefined,
      }
    }
    const deps: IpcHandlerDeps = {
      vault,
      write,
      createImapAdapter,
      createPop3Client,
      createSmtpTransport,
      flushTrigger: { schedule: (accountId) => flushSchedules.push(accountId) },
      emitSyncWarning: (event) => syncWarnings.push(event),
      syncLog: (entry) => syncLogs.push(entry),
    }
    handlers = createIpcHandlers(db, deps)
  })

  it('保存全部账号参数：POP3 保留策略与默认账号持久化且不泄露密码', async () => {
    const res = await handlers['accounts:save']({
      type: 'pop3',
      email: 'pop@example.com',
      displayName: 'POP3 测试账号',
      providerPreset: 'custom',
      pop3: { host: 'pop.example.com', port: 995, security: 'ssl' },
      smtp: { host: 'smtp.example.com', port: 587, security: 'starttls' },
      pop3Retention: 'keep_days',
      pop3RetentionDays: 30,
      authType: 'password',
      username: 'pop@example.com',
      password: 'pop-auth-code',
      isDefault: true,
      color: 'bg-chart-2',
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.account).toMatchObject({
      type: 'pop3',
      email: 'pop@example.com',
      displayName: 'POP3 测试账号',
      pop3Host: 'pop.example.com',
      pop3Port: 995,
      pop3Security: 'ssl',
      pop3Retention: 'keep_days',
      pop3RetentionDays: 30,
      smtpHost: 'smtp.example.com',
      smtpPort: 587,
      smtpSecurity: 'starttls',
      isDefault: true,
      hasSecret: true,
    })
    expect(JSON.stringify(res)).not.toContain('pop-auth-code')
    const row = db.prepare('SELECT * FROM accounts WHERE id = ?').get(res.account.id) as Record<string, unknown>
    expect(row.secret_ref).toBeTruthy()
    expect(JSON.stringify(row)).not.toContain('pop-auth-code')
  })

  it('同步时把本地排队的已读/删除操作回写云端，成功后清空队列', async () => {
    const saved = await handlers['accounts:save']({
      type: 'imap', email: 'writeback@example.com', providerPreset: '163',
      imap: { host: 'imap.163.com', port: 993, security: 'ssl' },
      smtp: { host: 'smtp.163.com', port: 465, security: 'ssl' },
      authType: 'password', username: 'writeback@example.com', password: 'auth-code',
    })
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    const accountId = saved.account.id
    await handlers['accounts:sync']({ accountId })

    const target = db.prepare('SELECT id, uid FROM messages WHERE account_id = ? ORDER BY uid ASC LIMIT 1').get(accountId) as { id: string; uid: number }
    expect(target.uid).toBe(1)

    // 本地标记已读：只落本地并入队，尚未触碰云端
    await handlers['mail:applyAction']({ messageId: target.id, action: 'seen', value: true })
    expect(db.prepare("SELECT COUNT(*) AS c FROM pending_ops WHERE status = 'pending'").get()).toEqual({ c: 1 })
    expect(imapSeenCalls).toHaveLength(0)

    // 再次同步：先把队列回写云端，再拉取服务端状态
    await handlers['accounts:sync']({ accountId })
    expect(imapSeenCalls).toEqual([{ uid: 1, seen: true }])
    expect(db.prepare('SELECT COUNT(*) AS c FROM pending_ops').get()).toEqual({ c: 0 })
  })

  it('客户端标记已读后自动调度后台回写，不再依赖手动同步', async () => {
    const saved = await handlers['accounts:save']({
      type: 'imap', email: 'autoflush@example.com', providerPreset: '163',
      imap: { host: 'imap.163.com', port: 993, security: 'ssl' },
      smtp: { host: 'smtp.163.com', port: 465, security: 'ssl' },
      authType: 'password', username: 'autoflush@example.com', password: 'auth-code',
    })
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    const accountId = saved.account.id
    await handlers['accounts:sync']({ accountId })
    const target = db.prepare('SELECT id FROM messages WHERE account_id = ? ORDER BY uid ASC LIMIT 1').get(accountId) as { id: string }

    await handlers['mail:applyAction']({ messageId: target.id, action: 'seen', value: true })

    expect(flushSchedules).toEqual([accountId])
    // 调度只负责排队，真正的连接与回写由后台任务执行
    expect(imapSeenCalls).toHaveLength(0)
    expect(db.prepare("SELECT COUNT(*) AS c FROM pending_ops WHERE status = 'pending'").get()).toEqual({ c: 1 })
  })

  it('回写遇到服务端已不存在的邮件时写入同步日志并推送告警', async () => {
    const saved = await handlers['accounts:save']({
      type: 'imap', email: 'warn@example.com', providerPreset: '163',
      imap: { host: 'imap.163.com', port: 993, security: 'ssl' },
      smtp: { host: 'smtp.163.com', port: 465, security: 'ssl' },
      authType: 'password', username: 'warn@example.com', password: 'auth-code',
    })
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    const accountId = saved.account.id
    await handlers['accounts:sync']({ accountId })
    const target = db.prepare('SELECT id FROM messages WHERE account_id = ? ORDER BY uid ASC LIMIT 1').get(accountId) as { id: string }

    await handlers['mail:applyAction']({ messageId: target.id, action: 'seen', value: true })
    seenError = new Error('UID 1 not found')
    await handlers['accounts:sync']({ accountId })

    expect(syncWarnings).toHaveLength(1)
    expect(syncWarnings[0]).toMatchObject({ accountId, kind: 'ops_failed', count: 1 })
    expect(syncLogs.some((entry) => entry.scope === 'flush' && entry.message.includes('回写完成'))).toBe(true)
    const op = db.prepare('SELECT status, error_category FROM pending_ops').get() as { status: string; error_category: string }
    expect(op).toEqual({ status: 'failed', error_category: 'invalid_target' })
  })

  it('IMAP 账号保存后同步：文件夹/收件列表/本地存储/同步状态/正文懒加载全部正常', async () => {
    const saved = await handlers['accounts:save']({
      type: 'imap',
      email: 'imap@example.com',
      displayName: 'IMAP 测试账号',
      providerPreset: 'custom',
      imap: { host: 'imap.example.com', port: 993, security: 'ssl' },
      smtp: { host: 'smtp.example.com', port: 465, security: 'ssl' },
      authType: 'password',
      username: 'imap@example.com',
      password: 'imap-auth-code',
      isDefault: true,
    })
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    const accountId = saved.account.id

    const syncRes = await handlers['accounts:sync']({ accountId })
    expect(syncRes.ok).toBe(true)
    if (!syncRes.ok) return
    expect(syncRes).toMatchObject({ succeeded: 1, failed: 0, totalAdded: 2 })
    expect(syncRes.results[0]).toMatchObject({ accountId, status: 'ok', added: 2 })
    expect(imapConfigs[0]).toMatchObject({ host: 'imap.example.com', port: 993, username: 'imap@example.com', password: 'imap-auth-code' })
    expect(imapLogoutCount).toBe(1)

    const accountRow = db.prepare('SELECT status, last_sync_at, last_error FROM accounts WHERE id = ?').get(accountId) as { status: string; last_sync_at: number | null; last_error: string | null }
    expect(accountRow.status).toBe('online')
    expect(accountRow.last_sync_at).toBeTruthy()
    expect(accountRow.last_error).toBeNull()

    const folders = await handlers['mail:listFolders']({ accountId })
    expect(folders.ok).toBe(true)
    if (!folders.ok) return
    const inbox = folders.folders.find((item) => item.role === 'inbox')
    expect(inbox).toMatchObject({ name: '收件箱', totalCount: 2, unreadCount: 2 })

    const list = await handlers['mail:listMessages']({ accountId, folderId: inbox?.id })
    expect(list.ok).toBe(true)
    if (!list.ok) return
    expect(list.total).toBe(2)
    expect(list.items.map((item) => item.subject)).toEqual(['第二封测试邮件', '第一封测试邮件'])
    const stored = db.prepare('SELECT COUNT(*) AS c FROM messages WHERE account_id = ? AND is_header_only = 1').get(accountId) as { c: number }
    expect(stored.c).toBe(2)

    const thread = await handlers['mail:getThread']({ messageId: list.items[0].id })
    expect(thread.ok).toBe(true)
    if (!thread.ok) return
    expect(imapRawFetches[0]).toEqual({ folder: 'INBOX', uid: 2 })
    expect(thread.messages[0].bodyText).toContain('这是邮件正文')
    const afterBody = db.prepare('SELECT body_loaded, is_header_only, body_text FROM messages WHERE id = ?').get(list.items[0].id) as { body_loaded: number; is_header_only: number; body_text: string }
    expect(afterBody.body_loaded).toBe(1)
    expect(afterBody.is_header_only).toBe(0)
    expect(afterBody.body_text).toContain('这是邮件正文')
  })

  it('IMAP 同步认证失败时返回明确状态与错误，收件列表为空而非假成功', async () => {
    const saved = await handlers['accounts:save']({
      type: 'imap', email: 'bad@example.com', providerPreset: 'qq',
      imap: { host: 'imap.qq.com', port: 993, security: 'ssl' },
      smtp: { host: 'smtp.qq.com', port: 465, security: 'ssl' },
      authType: 'password', username: 'bad@example.com', password: 'wrong-code',
    })
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    failImap = Object.assign(new Error('AUTHENTICATIONFAILED'), { code: 'EAUTH' })
    const syncRes = await handlers['accounts:sync']({ accountId: saved.account.id })
    expect(syncRes.ok).toBe(true)
    if (!syncRes.ok) return
    expect(syncRes.failed).toBe(1)
    expect(syncRes.results[0]).toMatchObject({ status: 'auth_failed' })
    expect(syncRes.results[0].error).toContain('AUTHENTICATIONFAILED')
    expect(imapLogoutCount).toBe(1)
    const row = db.prepare('SELECT status, last_error FROM accounts WHERE id = ?').get(saved.account.id) as { status: string; last_error: string }
    expect(row.status).toBe('auth_failed')
    expect(row.last_error).toContain('AUTHENTICATIONFAILED')
    const list = await handlers['mail:listMessages']({ accountId: saved.account.id })
    expect(list.ok && list.total).toBe(0)
  })

  it('POP3 账号保存后同步：拉取解析入库、保留策略执行、收件列表与账户状态正常', async () => {
    const saved = await handlers['accounts:save']({
      type: 'pop3', email: 'pop@example.com', displayName: 'POP3 账号', providerPreset: 'custom',
      pop3: { host: 'pop.example.com', port: 995, security: 'ssl' },
      smtp: { host: 'smtp.example.com', port: 587, security: 'starttls' },
      pop3Retention: 'delete_now',
      authType: 'password', username: 'pop@example.com', password: 'pop-auth-code',
    })
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    const syncRes = await handlers['accounts:sync']({ accountId: saved.account.id })
    expect(syncRes.ok).toBe(true)
    if (!syncRes.ok) return
    expect(syncRes.results[0]).toMatchObject({ status: 'ok', added: 1 })
    expect(pop3RetrIndexes).toEqual([1])
    expect(pop3DeleIndexes).toEqual([1])
    expect(pop3QuitCount).toBe(1)
    const folders = await handlers['mail:listFolders']({ accountId: saved.account.id })
    expect(folders.ok && folders.folders.find((f) => f.role === 'inbox')).toMatchObject({ totalCount: 1, unreadCount: 1 })
    const list = await handlers['mail:listMessages']({ accountId: saved.account.id })
    expect(list.ok).toBe(true)
    if (!list.ok) return
    expect(list.items[0]).toMatchObject({ subject: '端到端测试邮件', snippet: expect.stringContaining('这是邮件正文') })
    const body = await handlers['mail:fetchBody']({ messageId: list.items[0].id })
    expect(body.ok).toBe(true)
    if (!body.ok) return
    expect(body.bodyText).toContain('这是邮件正文')
    const row = db.prepare('SELECT status FROM accounts WHERE id = ?').get(saved.account.id) as { status: string }
    expect(row.status).toBe('online')
  })

  it('发信测试：真实投递链路成功返回 sent，并写入本地已发送；失败不返回假成功，可重试成功', async () => {
    const saved = await handlers['accounts:save']({
      type: 'imap', email: 'sender@example.com', displayName: '发信测试', providerPreset: 'custom',
      imap: { host: 'imap.example.com', port: 993, security: 'ssl' },
      smtp: { host: 'smtp.example.com', port: 587, security: 'starttls' },
      authType: 'password', username: 'sender@example.com', password: 'smtp-auth-code',
    })
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    const accountId = saved.account.id
    const draft = { subject: '投递链路测试', bodyText: '测试正文', to: ['target@example.com'], cc: [] }

    const sent = await handlers['send:queue']({ accountId, draft })
    expect(sent.ok).toBe(true)
    if (!sent.ok) return
    expect(sent.state).toBe('sent')
    expect(sent.messageId).toBe('<smtp-1@example.com>')
    expect(sentConfigs[0].auth).toEqual({ username: 'sender@example.com', password: 'smtp-auth-code' })
    expect(sentMessages).toHaveLength(1)
    expect(sentMessages[0]).toMatchObject({ to: ['target@example.com'], subject: '投递链路测试' })
    const folders = await handlers['mail:listFolders']({ accountId })
    expect(folders.ok).toBe(true)
    if (!folders.ok) return
    const sentFolder = folders.folders.find((item) => item.role === 'sent')
    expect(sentFolder).toMatchObject({ totalCount: 1 })
    const sentList = await handlers['mail:listMessages']({ accountId, folderId: sentFolder?.id })
    expect(sentList.ok && sentList.items[0].subject).toBe('投递链路测试')

    smtpFail = Object.assign(new Error('535 Authentication failed'), { code: 'EAUTH', responseCode: 535 })
    const failed = await handlers['send:queue']({ accountId, draft: { ...draft, subject: '失败测试' } })
    expect(failed.ok).toBe(true)
    if (!failed.ok) return
    expect(failed.state).toBe('failed')
    expect(failed.error).toContain('535')
    expect(sentMessages).toHaveLength(1)
    const failedRow = db.prepare('SELECT state, error_category, last_error FROM outbox WHERE id = ?').get(failed.id) as { state: string; error_category: string; last_error: string }
    expect(failedRow).toMatchObject({ state: 'failed', error_category: 'auth' })
    const sentCountBeforeRetry = (db.prepare("SELECT COUNT(*) AS c FROM messages WHERE source = 'send'").get() as { c: number }).c
    expect(sentCountBeforeRetry).toBe(1)

    smtpFail = null
    const retried = await handlers['send:retry']({ id: failed.id })
    expect(retried.ok).toBe(true)
    if (!retried.ok) return
    expect(retried.state).toBe('sent')
    expect(sentMessages).toHaveLength(2)
    expect(sentMessages[1]).toMatchObject({ subject: '失败测试' })
    expect((db.prepare("SELECT COUNT(*) AS c FROM messages WHERE source = 'send'").get() as { c: number }).c).toBe(2)
  })
})
