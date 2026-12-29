import { randomUUID } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { closeDatabase } from '../../src/main/db/lifecycle'
import { AttachmentExtractService } from '../../src/main/services/ai/attachmentExtract'
import {
  DataClearService,
  applyPendingDataClear,
  hasPendingDataClear,
} from '../../src/main/services/backup/DataClearService'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'

const fixedNow = 1_800_000_000_000
const secretCipher = 'CIPHER-FOR-DATA-CLEAR-TEST'

let rootDir: string
let userDataDir: string
let stagingDir: string
let logsDir: string
let updatesDir: string
let dbPath: string
let db: Database.Database | undefined

function seed(): void {
  db = new Database(dbPath)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  db.prepare(
    `INSERT INTO accounts(id, type, email, auth_type, status, secret_ref, created_at, updated_at)
     VALUES ('a1', 'imap', 'clear@example.com', 'password', 'online', 'account-ref', 1, 1)`,
  ).run()
  db.prepare("INSERT INTO secrets(ref, cipher, updated_at) VALUES ('account-ref', ?, 1)").run(secretCipher)
  db.prepare(
    `INSERT INTO ai_providers(id, name, base_url, secret_ref, key_last4, verified, created_at, updated_at)
     VALUES ('p1', '清除测试', 'https://api.example.com/v1', 'provider-ref', 'wxyz', 1, 1, 1)`,
  ).run()
  db.prepare("INSERT INTO secrets(ref, cipher, updated_at) VALUES ('provider-ref', 'AI-CIPHER', 1)").run()
  db.prepare(
    "INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1', 'a1', '收件箱', 'inbox', 1, 1)",
  ).run()
  db.prepare(
    "INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t1', 'a1', '清除测试', 1, 1)",
  ).run()
  new MailWriteService(db).upsertMessage({
    id: 'm1',
    accountId: 'a1',
    folderId: 'f1',
    threadId: 't1',
    subject: '清除测试邮件',
    bodyText: '需要保留的正文',
    attachmentNames: ['报价.txt'],
    sentAt: 1,
    receivedAt: 1,
  })
  db.prepare(
    "INSERT INTO attachments(id, message_id, filename, content_type, size_bytes, state, text_status, created_at, updated_at) VALUES ('att-1', 'm1', '报价.txt', 'text/plain', 32, 'remote', 'none', 1, 1)",
  ).run()
  db.prepare(
    "INSERT INTO app_settings(key, value_json) VALUES ('ui.signatures', '[{\"id\":\"s1\"}]')",
  ).run()
}

beforeEach(async () => {
  rootDir = mkdtempSync(path.join(os.tmpdir(), 'mailagent-clear-test-'))
  userDataDir = path.join(rootDir, 'user')
  stagingDir = path.join(userDataDir, 'attachment-staging')
  logsDir = path.join(userDataDir, 'logs')
  updatesDir = path.join(userDataDir, 'updates')
  dbPath = path.join(userDataDir, 'mail.db')
  await fs.mkdir(stagingDir, { recursive: true })
  await fs.mkdir(logsDir, { recursive: true })
  await fs.mkdir(updatesDir, { recursive: true })
  seed()
})

afterEach(async () => {
  if (db?.open) closeDatabase(db)
  await fs.rm(rootDir, { recursive: true, force: true })
})

describe('DataClearService 数据清除', () => {
  it('清理附件提取缓存会删除文本与 FTS，但不删除凭据和邮件数据', async () => {
    const extractor = new AttachmentExtractService(db!, { now: () => fixedNow })
    await extractor.extractAttachment('att-1', Buffer.from('附件报价单内容 120000 元，账期 45 天', 'utf8'))
    expect((db!.prepare('SELECT text_status FROM attachments WHERE id = ?').get('att-1') as { text_status: string }).text_status).toBe('done')
    expect(
      (db!.prepare('SELECT COUNT(*) AS c FROM attachment_texts_fts WHERE attachment_texts_fts MATCH ?').get('"报价单"') as { c: number }).c,
    ).toBeGreaterThan(0)
    db!.prepare("UPDATE messages SET ai_summary_stale = 0 WHERE id = 'm1'").run()
    const beforeHash = (db!.prepare("SELECT content_hash FROM messages WHERE id = 'm1'").get() as { content_hash: string }).content_hash

    const service = new DataClearService(db!, {
      userDataDir,
      now: () => fixedNow,
      extractor,
    })
    expect(service.clearAttachmentCache()).toBe(1)

    expect(db!.prepare('SELECT COUNT(*) AS c FROM attachment_texts').get()).toEqual({ c: 0 })
    expect((db!.prepare('SELECT text_status FROM attachments WHERE id = ?').get('att-1') as { text_status: string }).text_status).toBe('none')
    expect(
      (db!.prepare('SELECT COUNT(*) AS c FROM attachment_texts_fts WHERE attachment_texts_fts MATCH ?').get('"报价单"') as { c: number }).c,
    ).toBe(0)
    const message = db!.prepare("SELECT content_hash, ai_summary_stale FROM messages WHERE id = 'm1'").get() as {
      content_hash: string
      ai_summary_stale: number
    }
    expect(message.content_hash).not.toBe(beforeHash)
    expect(message.ai_summary_stale).toBe(1)
    expect(db!.prepare('SELECT COUNT(*) AS c FROM secrets').get()).toEqual({ c: 2 })
    expect(db!.prepare('SELECT COUNT(*) AS c FROM messages').get()).toEqual({ c: 1 })
  })

  it('清除全部凭据会清空 secrets、凭据引用与 AI 验证状态，但保留邮件和设置', async () => {
    const service = new DataClearService(db!, { userDataDir, now: () => fixedNow })
    expect(service.clearAllCredentials()).toEqual({
      secretsCleared: 2,
      accountsMarked: 1,
      aiProvidersMarked: 1,
    })
    expect(db!.prepare('SELECT COUNT(*) AS c FROM secrets').get()).toEqual({ c: 0 })
    expect(
      db!.prepare("SELECT secret_ref, status, last_error FROM accounts WHERE id = 'a1'").get(),
    ).toMatchObject({
      secret_ref: null,
      status: 'offline',
      last_error: expect.stringContaining('凭据已清除'),
    })
    expect(
      db!.prepare("SELECT secret_ref, key_last4, verified FROM ai_providers WHERE id = 'p1'").get(),
    ).toEqual({ secret_ref: null, key_last4: null, verified: 0 })
    expect(db!.prepare('SELECT COUNT(*) AS c FROM messages').get()).toEqual({ c: 1 })
    expect(db!.prepare("SELECT COUNT(*) AS c FROM app_settings WHERE key = 'ui.signatures'").get()).toEqual({ c: 1 })
    expect(db!.prepare("SELECT COUNT(*) AS c FROM accounts WHERE id = 'a1'").get()).toEqual({ c: 1 })
    const dbFiles = (await fs.readdir(userDataDir)).filter((name) => name.startsWith('mail.db'))
    const rawParts = await Promise.all(
      dbFiles.map((name) => fs.readFile(path.join(userDataDir, name), 'utf8').catch(() => '')),
    )
    expect(rawParts.join('\n')).not.toContain(secretCipher)
    expect(rawParts.join('\n')).not.toContain('AI-CIPHER')
  })

  it('全部数据清除标记暂存后，在下次启动清理应用自有数据并保留无关文件', async () => {
    const service = new DataClearService(db!, { userDataDir, now: () => fixedNow })
    await fs.writeFile(path.join(stagingDir, randomUUID()), '草稿附件', 'utf8')
    await fs.writeFile(path.join(logsDir, 'sync-20261229.log'), 'log', 'utf8')
    await fs.writeFile(path.join(updatesDir, 'update.exe'), 'update', 'utf8')
    const restoreDir = path.join(userDataDir, 'restore-pending')
    await fs.mkdir(restoreDir, { recursive: true })
    await fs.writeFile(path.join(restoreDir, 'database.sqlite'), 'restore', 'utf8')
    await fs.writeFile(path.join(userDataDir, 'restore-pending.json'), '{}', 'utf8')
    const backupTmp = path.join(userDataDir, 'backup-tmp-test')
    await fs.mkdir(backupTmp, { recursive: true })
    await fs.writeFile(path.join(backupTmp, 'x'), 'x', 'utf8')
    const unrelated = path.join(userDataDir, 'user-kept-file.txt')
    await fs.writeFile(unrelated, 'keep me', 'utf8')

    await service.stageClearAll()
    expect(await hasPendingDataClear(userDataDir)).toBe(true)
    expect(db!.prepare('SELECT COUNT(*) AS c FROM accounts').get()).toEqual({ c: 1 })
    expect(await fs.readFile(unrelated, 'utf8')).toBe('keep me')
    closeDatabase(db!)
    db = undefined

    expect(await applyPendingDataClear(userDataDir)).toEqual({ cleared: true })
    for (const target of [
      dbPath,
      logsDir,
      updatesDir,
      stagingDir,
      restoreDir,
      backupTmp,
      path.join(userDataDir, 'restore-pending.json'),
      path.join(userDataDir, 'data-clear-pending.json'),
    ]) {
      await expect(fs.access(target)).rejects.toMatchObject({ code: 'ENOENT' })
    }
    expect(await hasPendingDataClear(userDataDir)).toBe(false)
    expect(await fs.readFile(unrelated, 'utf8')).toBe('keep me')
    expect(await applyPendingDataClear(userDataDir)).toEqual({ cleared: false })
  })
})
