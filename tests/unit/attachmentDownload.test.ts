import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { createIpcHandlers, type ImapSyncClientLike } from '../../src/main/ipc/registerHandlers'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { AttachmentExtractService } from '../../src/main/services/ai/attachmentExtract'
import { VaultService } from '../../src/main/security/vault'
import type { RemoteFolder } from '../../src/main/adapters/imap/ImapAdapter'

const attachmentBytes = Buffer.from('PDFDATA')
const rawWithAttachment = [
  'From: 王敏 <wang@example.com>',
  'To: me@example.com',
  'Subject: 附件下载测试',
  'Date: Tue, 28 Dec 2026 10:00:00 +0800',
  'Message-ID: <attachment-1@example.com>',
  'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary="mail-agent-boundary"',
  '',
  '--mail-agent-boundary',
  'Content-Type: text/plain; charset=utf-8',
  '',
  '正文',
  '--mail-agent-boundary',
  'Content-Type: application/pdf; name="report.pdf"',
  'Content-Disposition: attachment; filename="report.pdf"',
  'Content-Transfer-Encoding: base64',
  '',
  attachmentBytes.toString('base64'),
  '--mail-agent-boundary--',
  '',
].join('\r\n')

const inboxFolder: RemoteFolder = { path: 'INBOX', name: '收件箱', role: 'inbox', delimiter: '/' }

describe('附件按需下载', () => {
  let db: Database.Database
  let handlers: ReturnType<typeof createIpcHandlers>
  let raw: Buffer
  let oversized: boolean
  let logoutCount: number
  let imapFetches: Array<{ folder: string; uid: number }>

  beforeEach(async () => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(db, migrations)
    raw = Buffer.from(rawWithAttachment)
    oversized = false
    logoutCount = 0
    imapFetches = []
    const vault = new VaultService(db, {
      isAvailable: () => true,
      encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
      decrypt: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
    })
    const createImapAdapter = (): ImapSyncClientLike => ({
      listFolders: async () => [inboxFolder],
      openFolder: async () => ({ uidValidity: 1, uidNext: 2, exists: 1 }),
      fetchRecent: async () => [],
      fetchSinceUid: async () => [],
      fetchRawBody: async (folder, uid) => {
        imapFetches.push({ folder, uid })
        return { raw, oversized }
      },
      logout: async () => {
        logoutCount += 1
      },
    })
    const attachmentExtractor = new AttachmentExtractService(db, {
      now: () => 1_700_000_000_000,
      write: new MailWriteService(db),
      extractInWorker: async () => ({
        status: 'done',
        extractor: 'fake-pdf',
        text: 'PDF 文本',
        truncated: false,
        reason: null,
        message: null,
      }),
    })
    handlers = createIpcHandlers(db, {
      vault,
      write: new MailWriteService(db),
      createImapAdapter,
      flushTrigger: { schedule: () => {} },
      attachmentExtractor,
    })
  })

  afterEach(() => {
    db.close()
  })

  async function saveAccount(type: 'imap' | 'pop3'): Promise<string> {
    const saved = await handlers['accounts:save'](
      type === 'imap'
        ? {
            type: 'imap',
            email: 'attachment@example.com',
            providerPreset: 'custom',
            imap: { host: 'imap.example.com', port: 993, security: 'ssl' },
            smtp: { host: 'smtp.example.com', port: 465, security: 'ssl' },
            authType: 'password',
            username: 'attachment@example.com',
            password: 'auth-code',
          }
        : {
            type: 'pop3',
            email: 'attachment-pop@example.com',
            providerPreset: 'custom',
            pop3: { host: 'pop.example.com', port: 995, security: 'ssl' },
            smtp: { host: 'smtp.example.com', port: 465, security: 'ssl' },
            authType: 'password',
            username: 'attachment-pop@example.com',
            password: 'auth-code',
          },
    )
    expect(saved.ok).toBe(true)
    if (!saved.ok) throw new Error('账号保存失败')
    return saved.account.id
  }

  function seedMessage(accountId: string): void {
    db.prepare(
      "INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f-attachment', ?, 'INBOX', '收件箱', 'inbox', 1, 1)",
    ).run(accountId)
    db.prepare(
      "INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t-attachment', ?, '附件下载测试', 1, 1)",
    ).run(accountId)
    db.prepare(
      `INSERT INTO messages(
        id, account_id, folder_id, thread_id, uid, subject, sent_at, received_at,
        has_attachments, attachment_names, is_header_only, created_at, updated_at
      ) VALUES ('m-attachment', ?, 'f-attachment', 't-attachment', 7, '附件下载测试', 1, 1, 1, '["report.pdf"]', 1, 1, 1)`,
    ).run(accountId)
  }

  it('IMAP 按需拉取原始邮件并返回附件字节，落库元数据与提取文本但不保存二进制缓存', async () => {
    const accountId = await saveAccount('imap')
    seedMessage(accountId)
    const result = await handlers['mail:downloadAttachment']({
      messageId: 'm-attachment',
      attachmentId: 'm-attachment:attachment:0',
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.attachment).toMatchObject({
      name: 'report.pdf',
      contentType: 'application/pdf',
      size: attachmentBytes.length,
    })
    expect(Buffer.from(result.attachment.contentBase64, 'base64').equals(attachmentBytes)).toBe(true)
    expect(imapFetches).toEqual([{ folder: 'INBOX', uid: 7 }])
    expect(logoutCount).toBe(1)
    const attachment = db
      .prepare('SELECT id, filename, state, text_status, local_path FROM attachments WHERE message_id = ?')
      .get('m-attachment') as
      | { id: string; filename: string; state: string; text_status: string; local_path: string | null }
      | undefined
    expect(attachment).toEqual({
      id: 'm-attachment:attachment:0',
      filename: 'report.pdf',
      state: 'remote',
      text_status: 'done',
      local_path: null,
    })
    const text = db
      .prepare("SELECT status, text, extractor, source_hash FROM attachment_texts WHERE attachment_id = 'm-attachment:attachment:0'")
      .get() as { status: string; text: string; extractor: string; source_hash: string }
    expect(text).toMatchObject({ status: 'done', text: 'PDF 文本', extractor: 'fake-pdf' })
    expect(text.source_hash).toHaveLength(64)
  })

  it('邮件超出体积上限或不支持 IMAP 时返回明确错误并退出连接', async () => {
    const accountId = await saveAccount('imap')
    seedMessage(accountId)
    oversized = true
    expect(
      await handlers['mail:downloadAttachment']({
        messageId: 'm-attachment',
        attachmentId: 'm-attachment:attachment:0',
      }),
    ).toMatchObject({ ok: false, code: 'INPUT_TOO_LARGE' })
    expect(logoutCount).toBe(1)

    const popAccountId = await saveAccount('pop3')
    db.prepare(
      "INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f-pop', ?, 'INBOX', '收件箱', 'inbox', 1, 1)",
    ).run(popAccountId)
    db.prepare(
      "INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t-pop', ?, '测试', 1, 1)",
    ).run(popAccountId)
    db.prepare(
      "INSERT INTO messages(id, account_id, folder_id, thread_id, subject, created_at, updated_at) VALUES ('m-pop', ?, 'f-pop', 't-pop', '测试', 1, 1)",
    ).run(popAccountId)
    expect(
      await handlers['mail:downloadAttachment']({ messageId: 'm-pop', attachmentId: 'm-pop:attachment:0' }),
    ).toMatchObject({ ok: false, code: 'NOT_AVAILABLE' })
    expect(await handlers['mail:downloadAttachment']({ messageId: 'm-attachment', attachmentId: 'missing' })).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    })
  })
})
