import Database from 'better-sqlite3'
import { simpleParser } from 'mailparser'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { createIpcHandlers, type ImapSyncClientLike } from '../../src/main/ipc/registerHandlers'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { VaultService, type CryptoProvider } from '../../src/main/security/vault'
import type { SmtpTransportLike } from '../../src/main/adapters/smtp/SmtpSender'
import type { RemoteFolder } from '../../src/main/adapters/imap/ImapAdapter'
import type { SyncLogEntry } from '../../src/main/services/sync/SyncLog'

const now = new Date(2026, 11, 28, 15, 0, 0, 0).getTime()
const SMTP_ID = '<sent-remote-1@example.com>'
const sentFolder: RemoteFolder = { path: 'Sent', name: '已发送', role: 'sent', delimiter: '/' }
const inboxFolder: RemoteFolder = { path: 'INBOX', name: '收件箱', role: 'inbox', delimiter: '/' }

const fakeCrypto: CryptoProvider = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
  decrypt: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
}

describe('已发送服务器副本 APPEND', () => {
  let db: Database.Database
  let handlers: ReturnType<typeof createIpcHandlers>
  let appendCalls: Array<{ folder: string; raw: Buffer; flags?: string[]; date?: Date }>
  let appendFail: Error | null
  let remoteFolders: RemoteFolder[]
  let logoutCount: number
  let syncLogs: SyncLogEntry[]

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(db, migrations)
    appendCalls = []
    appendFail = null
    remoteFolders = [inboxFolder, sentFolder]
    logoutCount = 0
    syncLogs = []
    const vault = new VaultService(db, fakeCrypto)
    const secretRef = vault.store('smtp-and-imap-password')
    db.prepare(`INSERT INTO accounts(
        id, type, email, display_name, imap_host, imap_port, imap_security, smtp_host, smtp_port, smtp_security,
        auth_type, username, secret_ref, status, created_at, updated_at
      ) VALUES ('a1','imap','me@example.com','我','imap.example.com',993,'ssl','smtp.example.com',465,'ssl',
        'password','me@example.com',?,'online',1,1)`).run(secretRef)
    db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f-in','a1','INBOX','收件箱','inbox',1,1)").run()
    db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f-sent','a1','Sent','已发送','sent',2,2)").run()
    const createImapAdapter = (): ImapSyncClientLike => ({
      listFolders: async () => remoteFolders,
      openFolder: async () => ({ uidValidity: 1, uidNext: 10, exists: 0 }),
      fetchRecent: async () => [],
      fetchSinceUid: async () => [],
      fetchRawBody: async () => ({ raw: Buffer.from(''), oversized: false }),
      appendMessage: async (folder, raw, flags, date) => {
        if (appendFail) throw appendFail
        appendCalls.push({ folder, raw, flags, date })
        return { uid: 9, uidValidity: 1 }
      },
      logout: async () => {
        logoutCount += 1
      },
    })
    const smtp: SmtpTransportLike = {
      sendMail: async () => ({ messageId: SMTP_ID }),
      close: () => undefined,
    }
    handlers = createIpcHandlers(db, {
      vault,
      write: new MailWriteService(db),
      createImapAdapter,
      createSmtpTransport: () => smtp,
      flushTrigger: { schedule: () => undefined },
      syncLog: (entry) => syncLogs.push(entry),
      now: () => now,
    })
  })

  afterEach(() => {
    db.close()
  })

  async function send(subject = '带服务器副本的邮件') {
    return await handlers['send:queue']({
      accountId: 'a1',
      draft: {
        subject,
        bodyText: '发件正文',
        bodyHtml: '<p>发件正文</p>',
        to: ['target@example.com'],
        cc: [],
        bcc: ['hidden@example.com'],
      },
    })
  }

  it('SMTP 成功后向 IMAP 已发送目录 APPEND 同一 Message-ID 的原始邮件', async () => {
    const sent = await send()
    expect(sent).toMatchObject({ ok: true, state: 'sent', messageId: SMTP_ID })
    expect(appendCalls).toHaveLength(1)
    expect(appendCalls[0].folder).toBe('Sent')
    expect(appendCalls[0].flags).toEqual(['\\Seen'])
    expect(appendCalls[0].date).toBeInstanceOf(Date)
    const parsed = await simpleParser(appendCalls[0].raw)
    expect(parsed.subject).toBe('带服务器副本的邮件')
    expect(parsed.messageId).toBe(SMTP_ID)
    expect(parsed.text).toContain('发件正文')
    expect(parsed.html).toContain('发件正文')
    expect(parsed.from?.value[0]?.address).toBe('me@example.com')

    const outbox = db.prepare('SELECT state, sent_append_failed FROM outbox WHERE id = ?').get((sent as { id?: string }).id) as
      | { state: string; sent_append_failed: number }
      | undefined
    expect(outbox).toEqual({ state: 'sent', sent_append_failed: 0 })
    const local = db.prepare("SELECT message_id, folder_id FROM messages WHERE source = 'send'").get() as
      | { message_id: string; folder_id: string }
      | undefined
    expect(local).toEqual({ message_id: SMTP_ID, folder_id: 'f-sent' })
    expect(logoutCount).toBe(1)
  })

  it('APPEND 失败时邮件仍为已发送，本地副本保留，并标记服务器副本缺失供发件箱告警', async () => {
    appendFail = new Error('APPEND failed')
    const sent = await send('服务器副本失败')
    expect(sent).toMatchObject({ ok: true, state: 'sent', messageId: SMTP_ID })
    const row = db.prepare("SELECT state, last_error, sent_append_failed FROM outbox WHERE smtp_message_id = ?").get(SMTP_ID) as
      | { state: string; last_error: string | null; sent_append_failed: number }
      | undefined
    expect(row).toMatchObject({ state: 'sent', last_error: null, sent_append_failed: 1 })
    const local = db.prepare("SELECT subject FROM messages WHERE source = 'send'").get() as { subject: string } | undefined
    expect(local?.subject).toBe('服务器副本失败')
    expect(syncLogs.some((entry) => entry.message.includes('追加服务器已发送副本失败'))).toBe(true)
    expect(logoutCount).toBe(1)
  })

  it('本地缺少已发送目录行时从服务器目录列表发现 Sent 并回填远端路径', async () => {
    db.prepare("DELETE FROM folders WHERE id = 'f-sent'").run()
    const sent = await send('自动发现 Sent')
    expect(sent).toMatchObject({ ok: true, state: 'sent' })
    expect(appendCalls[0]?.folder).toBe('Sent')
    const folder = db.prepare("SELECT id, remote_path, role FROM folders WHERE account_id = 'a1' AND role = 'sent'").get() as
      | { id: string; remote_path: string | null; role: string }
      | undefined
    expect(folder).toMatchObject({ remote_path: 'Sent', role: 'sent' })
    const local = db.prepare("SELECT folder_id FROM messages WHERE source = 'send'").get() as { folder_id: string } | undefined
    expect(local?.folder_id).toBe(folder?.id)
  })
})
