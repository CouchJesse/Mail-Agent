import { mkdtempSync } from 'node:fs'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { closeDatabase } from '../../src/main/db/lifecycle'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'
import { AttachmentExtractService } from '../../src/main/services/ai/attachmentExtract'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'

let rootDir: string
let userDataDir: string
let db: Database.Database | undefined
let handlers: ReturnType<typeof createIpcHandlers>
let relaunches: number

beforeEach(async () => {
  rootDir = mkdtempSync(path.join(os.tmpdir(), 'mailagent-clear-ipc-'))
  userDataDir = path.join(rootDir, 'user')
  await fs.mkdir(userDataDir, { recursive: true })
  relaunches = 0
  db = new Database(path.join(userDataDir, 'mail.db'))
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  db.prepare(
    `INSERT INTO accounts(id, type, email, auth_type, status, secret_ref, created_at, updated_at)
     VALUES ('a1','imap','clear-ipc@example.com','password','online','account-ref',1,1)`,
  ).run()
  db.prepare("INSERT INTO secrets(ref, cipher, updated_at) VALUES ('account-ref', 'CIPHER', 1)").run()
  db.prepare(
    `INSERT INTO ai_providers(id, name, base_url, secret_ref, key_last4, verified, created_at, updated_at)
     VALUES ('p1','测试','https://api.example.com/v1','provider-ref','abcd',1,1,1)`,
  ).run()
  db.prepare("INSERT INTO secrets(ref, cipher, updated_at) VALUES ('provider-ref', 'AI', 1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1','a1','收件箱','inbox',1,1)").run()
  db.prepare("INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t1','a1','清除',1,1)").run()
  new MailWriteService(db).upsertMessage({
    id: 'm1',
    accountId: 'a1',
    folderId: 'f1',
    threadId: 't1',
    subject: '清除 IPC 测试',
    bodyText: '正文',
    attachmentNames: ['note.txt'],
    sentAt: 1,
    receivedAt: 1,
  })
  db.prepare(
    "INSERT INTO attachments(id, message_id, filename, content_type, size_bytes, state, text_status, created_at, updated_at) VALUES ('att-1','m1','note.txt','text/plain',8,'remote','none',1,1)",
  ).run()
  await new AttachmentExtractService(db, { now: () => 100 }).extractAttachment(
    'att-1',
    Buffer.from('附件报价单文本', 'utf8'),
  )
  handlers = createIpcHandlers(db, {
    appDataDir: userDataDir,
    now: () => 100,
    relaunchApp: () => {
      relaunches += 1
    },
  })
})

afterEach(async () => {
  if (db?.open) closeDatabase(db)
  await fs.rm(rootDir, { recursive: true, force: true })
})

describe('数据清除 IPC', () => {
  it('清理附件缓存、清除凭据后刷新类操作返回真实计数，并保留数据', async () => {
    const cache = await handlers['data:clearAttachmentCache']()
    expect(cache).toEqual({ ok: true, clearedTexts: 1 })
    expect(db!.prepare('SELECT COUNT(*) AS c FROM attachment_texts').get()).toEqual({ c: 0 })
    expect(db!.prepare('SELECT COUNT(*) AS c FROM messages').get()).toEqual({ c: 1 })
    expect(db!.prepare('SELECT COUNT(*) AS c FROM secrets').get()).toEqual({ c: 2 })

    const credentials = await handlers['data:clearCredentials']()
    expect(credentials).toEqual({
      ok: true,
      secretsCleared: 2,
      accountsMarked: 1,
      aiProvidersMarked: 1,
    })
    expect(db!.prepare('SELECT COUNT(*) AS c FROM secrets').get()).toEqual({ c: 0 })
    expect(db!.prepare('SELECT COUNT(*) AS c FROM messages').get()).toEqual({ c: 1 })
  })

  it('全部数据清除先写暂存标记，收到重启请求后调用重启回调', async () => {
    expect(await handlers['app:restart']()).toMatchObject({ ok: false, code: 'CONFLICT' })
    const cleared = await handlers['data:clearAll']()
    expect(cleared).toEqual({ ok: true, restartRequired: true })
    await expect(fs.access(path.join(userDataDir, 'data-clear-pending.json'))).resolves.toBeUndefined()
    expect(db!.prepare('SELECT COUNT(*) AS c FROM accounts').get()).toEqual({ c: 1 })

    expect(await handlers['app:restart']()).toEqual({ ok: true, restarting: true })
    expect(relaunches).toBe(1)
  })

  it('缺少应用数据目录时相关功能明确不可用', async () => {
    const unavailable = createIpcHandlers(db!, {})
    expect(await unavailable['data:clearAttachmentCache']()).toMatchObject({ ok: false, code: 'NOT_AVAILABLE' })
    expect(await unavailable['data:clearCredentials']()).toMatchObject({ ok: false, code: 'NOT_AVAILABLE' })
    expect(await unavailable['data:clearAll']()).toMatchObject({ ok: false, code: 'NOT_AVAILABLE' })
    expect(await unavailable['app:restart']()).toMatchObject({ ok: false, code: 'NOT_AVAILABLE' })
  })
})
