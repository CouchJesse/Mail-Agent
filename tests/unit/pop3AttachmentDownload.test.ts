import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { VaultService } from '../../src/main/security/vault'
import type { Pop3ClientLike, Pop3UidlEntry } from '../../src/main/adapters/pop3/Pop3Client'

const attachmentBytes = Buffer.from('POP3-ATTACHMENT-DATA')
const rawWithAttachment = [
  'From: 王敏 <wang@example.com>',
  'To: me@example.com',
  'Subject: POP3 附件测试',
  'Date: Tue, 28 Dec 2026 10:00:00 +0800',
  'Message-ID: <pop3-attachment@example.com>',
  'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary="pop3-boundary"',
  '',
  '--pop3-boundary',
  'Content-Type: text/plain; charset=utf-8',
  '',
  '正文',
  '--pop3-boundary',
  'Content-Type: application/pdf; name="quote.pdf"',
  'Content-Disposition: attachment; filename="quote.pdf"',
  'Content-Transfer-Encoding: base64',
  '',
  attachmentBytes.toString('base64'),
  '--pop3-boundary--',
  '',
].join('\r\n')

describe('POP3 附件按需下载', () => {
  let db: Database.Database
  let handlers: ReturnType<typeof createIpcHandlers>
  let accountId: string
  let uidlEntries: Pop3UidlEntry[] | null
  let retrCalls: number[]
  let quitCount: number
  let messageId: string

  beforeEach(async () => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(db, migrations)
    uidlEntries = [{ index: 2, uid: 'uidl-1', size: rawWithAttachment.length }]
    retrCalls = []
    quitCount = 0
    const vault = new VaultService(db, {
      isAvailable: () => true,
      encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
      decrypt: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
    })
    const createPop3Client = (): Pop3ClientLike => ({
      connect: async () => undefined,
      login: async () => undefined,
      stat: async () => ({ count: uidlEntries?.length ?? 0, size: rawWithAttachment.length }),
      uidl: async () => uidlEntries,
      retr: async (index) => {
        retrCalls.push(index)
        return Buffer.from(rawWithAttachment)
      },
      dele: async () => undefined,
      quit: async () => {
        quitCount += 1
      },
    })
    handlers = createIpcHandlers(db, {
      vault,
      write: new MailWriteService(db),
      createPop3Client,
      flushTrigger: { schedule: () => {} },
    })
    const saved = await handlers['accounts:save']({
      type: 'pop3',
      email: 'pop3-attachment@example.com',
      providerPreset: 'custom',
      pop3: { host: 'pop.example.com', port: 995, security: 'ssl' },
      smtp: { host: 'smtp.example.com', port: 465, security: 'ssl' },
      authType: 'password',
      username: 'pop3-attachment@example.com',
      password: 'auth-code',
    })
    expect(saved.ok).toBe(true)
    if (!saved.ok) throw new Error('账号保存失败')
    accountId = saved.account.id
    db.prepare(
      "INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f-pop-inbox', ?, '收件箱', 'inbox', 1, 1)",
    ).run(accountId)
    db.prepare(
      "INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t-pop-attachment', ?, 'POP3 附件测试', 1, 1)",
    ).run(accountId)
    messageId = `pop3:${accountId}:uidl-1`
    db.prepare(
      `INSERT INTO messages(
        id, account_id, folder_id, thread_id, subject, message_id, has_attachments, attachment_names, created_at, updated_at
      ) VALUES (?, ?, 'f-pop-inbox', 't-pop-attachment', 'POP3 附件测试', '<pop3-attachment@example.com>', 1, '["quote.pdf"]', 1, 1)`,
    ).run(messageId, accountId)
  })

  afterEach(() => {
    db.close()
  })

  it('按 UIDL 重新定位服务器原邮件并返回真实附件字节', async () => {
    const res = await handlers['mail:downloadAttachment']({
      messageId,
      attachmentId: `${messageId}:attachment:0`,
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.attachment).toMatchObject({
      name: 'quote.pdf',
      contentType: 'application/pdf',
      size: attachmentBytes.length,
    })
    expect(Buffer.from(res.attachment.contentBase64, 'base64').equals(attachmentBytes)).toBe(true)
    expect(retrCalls).toEqual([2])
    expect(quitCount).toBe(1)
  })

  it('服务器副本已被保留策略删除或服务器不支持 UIDL 时明确拒绝', async () => {
    uidlEntries = []
    expect(
      await handlers['mail:downloadAttachment']({ messageId, attachmentId: `${messageId}:attachment:0` }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND' })
    expect(retrCalls).toEqual([])
    expect(quitCount).toBe(1)

    uidlEntries = null
    expect(
      await handlers['mail:downloadAttachment']({ messageId, attachmentId: `${messageId}:attachment:0` }),
    ).toMatchObject({ ok: false, code: 'NOT_AVAILABLE' })
    expect(quitCount).toBe(2)
  })
})
