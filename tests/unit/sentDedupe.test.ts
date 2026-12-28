import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { migration0018 } from '../../src/main/db/migrations/0018_dedupe_sent_copies'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { SyncService, type SyncAdapterLike } from '../../src/main/services/sync/SyncService'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'
import { VaultService, type CryptoProvider } from '../../src/main/security/vault'
import type { SmtpTransportLike } from '../../src/main/adapters/smtp/SmtpSender'
import type { RemoteEnvelope } from '../../src/main/adapters/imap/ImapAdapter'

// 第 15 章 P1-3：已发送按 message_id 去重（本地发件副本与 IMAP 同步副本合并）
const now = new Date(2026, 11, 26, 9, 0, 0, 0).getTime()
const SMTP_ID = '<dedupe-1@163.com>'

const fakeCrypto: CryptoProvider = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
  decrypt: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
}

let db: Database.Database
let write: MailWriteService
let handlers: ReturnType<typeof createIpcHandlers>

function envelope(uid: number, overrides: Partial<RemoteEnvelope> = {}): RemoteEnvelope {
  return {
    uid,
    messageId: SMTP_ID,
    subject: '已发送主题',
    from: [{ name: '我', email: 'me@example.com' }],
    to: [{ name: '王敏', email: 'wang@example.com' }],
    cc: [],
    sentAt: now - 60_000,
    receivedAt: now - 60_000,
    size: 2048,
    flags: { seen: true, flagged: false, answered: false, draft: false, deleted: false, forwarded: false },
    attachmentNames: [],
    ...overrides,
  }
}

function syncAdapter(envelopes: RemoteEnvelope[]): SyncAdapterLike {
  return {
    listFolders: async () => [{ path: 'Sent', name: 'Sent', role: 'sent', delimiter: '/' }],
    openFolder: async () => ({ uidValidity: 100, uidNext: 300, exists: envelopes.length }),
    fetchRecent: async () => envelopes,
    fetchSinceUid: async () => envelopes,
  }
}

function sentRows() {
  return db.prepare("SELECT id, uid, message_id, body_text, is_header_only FROM messages WHERE folder_id = 'f-sent' ORDER BY id").all() as Array<{
    id: string
    uid: number | null
    message_id: string | null
    body_text: string | null
    is_header_only: number
  }>
}

async function sendMail(subject = '已发送主题') {
  const res = await handlers['send:queue']({
    accountId: 'a1',
    draft: { subject, bodyText: '发件正文', to: ['wang@example.com'], cc: [] },
  })
  expect(res).toMatchObject({ ok: true, state: 'sent' })
}

beforeEach(() => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  write = new MailWriteService(db)
  const vault = new VaultService(db, fakeCrypto)
  const secretRef = vault.store('mail-password')
  db.prepare("INSERT INTO accounts(id, type, email, smtp_host, smtp_port, smtp_security, auth_type, username, secret_ref, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','smtp.example.com',465,'ssl','password','me@example.com',?,'online',1,1)").run(secretRef)
  db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, uidvalidity, last_uid, created_at, updated_at) VALUES ('f-sent','a1','Sent','已发送','sent',100,0,1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f-in','a1','INBOX','收件箱','inbox',1,1)").run()
  const transport: SmtpTransportLike = {
    sendMail: async () => ({ messageId: SMTP_ID }),
    close: () => undefined,
  }
  handlers = createIpcHandlers(db, {
    write,
    vault,
    createSmtpTransport: () => transport,
    flushTrigger: { schedule: () => undefined },
    now: () => now,
  })
})

afterEach(() => {
  db.close()
})

describe('已发送按 message_id 去重', () => {
  it('发送成功后本地发件副本写入 SMTP message_id', async () => {
    await sendMail()
    const rows = sentRows()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ uid: null, message_id: SMTP_ID, body_text: '发件正文' })
  })

  it('同步到达时按 message_id 合并本地副本（补 UID，不新增行）', async () => {
    await sendMail()
    expect(sentRows()).toHaveLength(1)

    const sync = new SyncService(db, write, { now: () => now, sleep: async () => {}, maxAttempts: 1 })
    await sync.syncFolder('a1', 'f-sent', syncAdapter([envelope(88)]))

    const rows = sentRows()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ uid: 88, message_id: SMTP_ID, is_header_only: 0 })
    expect(rows[0].id.startsWith('sent:')).toBe(true)
    expect(rows[0].body_text).toBe('发件正文')
  })

  it('服务器副本先同步时不再插第二条，而是补正文', async () => {
    const sync = new SyncService(db, write, { now: () => now, sleep: async () => {}, maxAttempts: 1 })
    await sync.syncFolder('a1', 'f-sent', syncAdapter([envelope(88)]))
    expect(sentRows()).toHaveLength(1)

    await sendMail()
    const rows = sentRows()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ uid: 88, is_header_only: 0 })
    expect(rows[0].body_text).toBe('发件正文')
  })

  it('迁移 0018 清理历史重复并把正文并回服务器副本', async () => {
    db.prepare("INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t1','a1','历史重复',1,1)").run()
    write.upsertMessage({
      id: 'imap:a1:f-sent:100:77', accountId: 'a1', folderId: 'f-sent', threadId: 't1',
      subject: '历史重复', bodyText: '', attachmentNames: [], sentAt: now, receivedAt: now,
      messageId: '<old-dup@163.com>', uid: 77, isHeaderOnly: true,
    })
    write.upsertMessage({
      id: 'sent:a1:old-outbox', accountId: 'a1', folderId: 'f-sent', threadId: 't1',
      subject: '历史重复', bodyText: '历史正文', attachmentNames: [], sentAt: now, receivedAt: now,
      messageId: '<old-dup@163.com>',
    })
    expect(sentRows()).toHaveLength(2)

    migration0018.up(db)

    const rows = sentRows()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: 'imap:a1:f-sent:100:77', uid: 77, body_text: '历史正文', is_header_only: 0 })
  })

  it('同步时把残留的无 Message-ID 副本并回服务器副本（不再重复展示）', async () => {
    db.prepare("INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t3','a1','已发送主题',1,1)").run()
    const sync = new SyncService(db, write, { now: () => now, sleep: async () => {}, maxAttempts: 1 })
    await sync.syncFolder('a1', 'f-sent', syncAdapter([envelope(88)]))
    // 早期版本写下的副本：无 message_id、无 uid，与服务器副本同主题、时间相差不到 1 秒
    write.upsertMessage({
      id: 'sent:a1:legacy-no-msgid', accountId: 'a1', folderId: 'f-sent', threadId: 't3',
      subject: '已发送主题', bodyText: '早期正文', attachmentNames: [], sentAt: now - 59_500, receivedAt: now - 59_500,
    })
    expect(sentRows()).toHaveLength(2)

    await sync.syncFolder('a1', 'f-sent', syncAdapter([envelope(88)]))
    const rows = sentRows()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ uid: 88, message_id: SMTP_ID, body_text: '早期正文' })
  })

  it('迁移 0018 兼容早期无 Message-ID 的副本（同主题同时间窗保守合并）', async () => {
    db.prepare("INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t2','a1','早期重复',1,1)").run()
    write.upsertMessage({
      id: 'imap:a1:f-sent:100:66', accountId: 'a1', folderId: 'f-sent', threadId: 't2',
      subject: '早期重复', bodyText: '', attachmentNames: [], sentAt: now, receivedAt: now,
      messageId: '<legacy@163.com>', uid: 66, isHeaderOnly: true,
    })
    write.upsertMessage({
      id: 'sent:a1:legacy-outbox', accountId: 'a1', folderId: 'f-sent', threadId: 't2',
      subject: '早期重复', bodyText: '早期正文', attachmentNames: [], sentAt: now + 30_000, receivedAt: now + 30_000,
    })
    expect(sentRows()).toHaveLength(2)

    migration0018.up(db)

    const rows = sentRows()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: 'imap:a1:f-sent:100:66', body_text: '早期正文' })
  })
})
