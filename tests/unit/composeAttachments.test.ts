import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { createIpcHandlers, type ImapSyncClientLike } from '../../src/main/ipc/registerHandlers'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { VaultService } from '../../src/main/security/vault'
import type { SmtpTransportLike } from '../../src/main/adapters/smtp/SmtpSender'
import type { RemoteFolder } from '../../src/main/adapters/imap/ImapAdapter'

const inboxFolder: RemoteFolder = { path: 'INBOX', name: '收件箱', role: 'inbox', delimiter: '/' }
const attachmentBytes = Buffer.from('真实附件内容 attachment-bytes')

describe('写信附件暂存与投递', () => {
  let db: Database.Database
  let handlers: ReturnType<typeof createIpcHandlers>
  let tempRoot: string
  let stagingDir: string
  let sourceFile: string
  let sentMessages: Array<Record<string, unknown>>

  beforeEach(() => {
    tempRoot = mkdtempSync(path.join(os.tmpdir(), 'mail-agent-compose-'))
    stagingDir = path.join(tempRoot, 'staging')
    const sourceDir = path.join(tempRoot, 'source')
    mkdirSync(sourceDir, { recursive: true })
    sourceFile = path.join(sourceDir, '报价单.txt')
    writeFileSync(sourceFile, attachmentBytes)
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(db, migrations)
    sentMessages = []
    const vault = new VaultService(db, {
      isAvailable: () => true,
      encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
      decrypt: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
    })
    const createImapAdapter = (): ImapSyncClientLike => ({
      listFolders: async () => [inboxFolder],
      openFolder: async () => ({ uidValidity: 1, uidNext: 1, exists: 0 }),
      fetchRecent: async () => [],
      fetchSinceUid: async () => [],
      fetchRawBody: async () => ({ raw: Buffer.from(''), oversized: false }),
      logout: async () => undefined,
    })
    const createSmtpTransport = (): SmtpTransportLike => ({
      sendMail: async (message) => {
        sentMessages.push(message)
        return { messageId: '<with-attachment@example.com>' }
      },
      close: () => undefined,
    })
    handlers = createIpcHandlers(db, {
      vault,
      write: new MailWriteService(db),
      createImapAdapter,
      createSmtpTransport,
      pickAttachmentFiles: async () => [sourceFile],
      attachmentStagingDir: stagingDir,
      flushTrigger: { schedule: () => {} },
    })
  })

  afterEach(() => {
    db.close()
    rmSync(tempRoot, { recursive: true, force: true })
  })

  async function saveAccount(): Promise<string> {
    const saved = await handlers['accounts:save']({
      type: 'imap',
      email: 'compose-attachment@example.com',
      providerPreset: 'custom',
      imap: { host: 'imap.example.com', port: 993, security: 'ssl' },
      smtp: { host: 'smtp.example.com', port: 465, security: 'ssl' },
      authType: 'password',
      username: 'compose-attachment@example.com',
      password: 'auth-code',
    })
    expect(saved.ok).toBe(true)
    if (!saved.ok) throw new Error('账号保存失败')
    return saved.account.id
  }

  it('选择附件后复制到受控暂存目录，草稿可恢复，发送时真实交给 SMTP 并在成功后清理', async () => {
    const accountId = await saveAccount()
    const picked = await handlers['compose:pickAttachments']({})
    expect(picked.ok).toBe(true)
    if (!picked.ok) return
    expect(picked.attachments).toEqual([
      { id: expect.any(String), name: '报价单.txt', sizeBytes: attachmentBytes.length },
    ])
    const stagedId = picked.attachments[0].id
    const stagedFile = path.join(stagingDir, stagedId)
    expect(existsSync(stagedFile)).toBe(true)
    expect(readFileSync(stagedFile).equals(attachmentBytes)).toBe(true)

    const saved = await handlers['drafts:save']({
      accountId,
      draft: {
        subject: '带附件的草稿',
        bodyText: '请查收附件',
        bodyHtml: '<p>请查收附件</p>',
        to: ['target@example.com'],
        cc: [],
        attachments: [{ filename: '报价单.txt', size: attachmentBytes.length, stagedId }],
      },
    })
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    expect(saved.draft.attachments).toEqual([
      { id: stagedId, name: '报价单.txt', sizeBytes: attachmentBytes.length },
    ])
    const listed = await handlers['drafts:list']({})
    expect(listed.ok).toBe(true)
    if (listed.ok) {
      expect(listed.drafts.find((draft) => draft.id === saved.draft.id)?.attachments).toEqual(saved.draft.attachments)
    }

    const sent = await handlers['send:queue']({
      accountId,
      draftId: saved.draft.id,
      draft: {
        subject: '带附件的草稿',
        bodyText: '请查收附件',
        bodyHtml: '<p>请查收附件</p>',
        to: ['target@example.com'],
        cc: [],
        attachments: [{ filename: '报价单.txt', size: attachmentBytes.length, stagedId }],
      },
    })
    expect(sent).toMatchObject({ ok: true, state: 'sent' })
    expect(sentMessages).toHaveLength(1)
    expect(sentMessages[0].attachments).toEqual([{ filename: '报价单.txt', path: stagedFile }])
    expect(existsSync(stagedFile)).toBe(false)
    const afterList = await handlers['drafts:list']({})
    if (afterList.ok) expect(afterList.drafts.some((draft) => draft.id === saved.draft.id)).toBe(false)
  })

  it('暂存文件缺失时拒绝入队投递；移除未使用附件时清理暂存文件', async () => {
    const accountId = await saveAccount()
    const rejected = await handlers['send:queue']({
      accountId,
      draft: {
        subject: '附件丢失',
        bodyText: '正文',
        to: ['target@example.com'],
        cc: [],
        attachments: [
          { filename: '报价单.txt', stagedId: '00000000-0000-4000-8000-000000000000' },
        ],
      },
    })
    expect(rejected).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
    expect(sentMessages).toHaveLength(0)
    expect((db.prepare('SELECT COUNT(*) AS c FROM outbox').get() as { c: number }).c).toBe(0)

    const picked = await handlers['compose:pickAttachments']({})
    expect(picked.ok).toBe(true)
    if (!picked.ok) return
    const stagedId = picked.attachments[0].id
    expect(await handlers['compose:discardAttachments']({ ids: [stagedId] })).toMatchObject({
      ok: true,
      removed: 1,
    })
    expect(existsSync(path.join(stagingDir, stagedId))).toBe(false)
  })
})
