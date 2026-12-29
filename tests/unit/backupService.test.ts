import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream, mkdtempSync } from 'node:fs'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import Database from 'better-sqlite3'
import * as yauzl from 'yauzl'
import * as yazl from 'yazl'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { closeDatabase } from '../../src/main/db/lifecycle'
import { rebuildSearchIndexes } from '../../src/main/db/ftsMaintenance'
import { BackupService, applyPendingRestore, CURRENT_SCHEMA_VERSION, hasPendingRestore } from '../../src/main/services/backup/BackupService'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { BACKUP_DATABASE_ENTRY, BACKUP_MANIFEST_ENTRY, BACKUP_STAGING_PREFIX } from '../../src/shared/backupContracts'

const fixedNow = 1_800_000_000_000
const secretCipher = 'CIPHER-SHOULD-NEVER-BE-IN-BACKUP'
const accountSecretRef = 'account-secret-ref'
const providerSecretRef = 'provider-secret-ref'

let rootDir: string
let userDataDir: string
let stagingDir: string
let dbPath: string
let db: Database.Database | undefined
let stagedId: string

function sha256(input: Buffer | string): string {
  return createHash('sha256').update(input).digest('hex')
}

async function openZipNames(filePath: string): Promise<string[]> {
  const zipfile = await yauzl.openPromise(filePath, { lazyEntries: true, autoClose: false })
  const names: string[] = []
  try {
    for await (const entry of zipfile.eachEntry()) names.push(entry.fileName)
  } finally {
    zipfile.close()
  }
  return names
}

async function writeRawZip(filePath: string, entries: Array<{ name: string; buffer: Buffer }>): Promise<void> {
  const zipfile = new yazl.ZipFile()
  for (const entry of entries) zipfile.addBuffer(entry.buffer, entry.name, { compress: true })
  zipfile.end()
  await pipeline(zipfile.outputStream as NodeJS.ReadableStream, createWriteStream(filePath))
}

function seed(): void {
  db = new Database(dbPath)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  const write = new MailWriteService(db)
  db.prepare(
    `INSERT INTO accounts(id, type, email, auth_type, status, secret_ref, created_at, updated_at)
     VALUES ('a1', 'imap', 'backup@example.com', 'password', 'online', ?, 1, 1)`,
  ).run(accountSecretRef)
  db.prepare('INSERT INTO secrets(ref, cipher, updated_at) VALUES (?, ?, 1)').run(accountSecretRef, secretCipher)
  db.prepare(
    `INSERT INTO ai_providers(id, name, base_url, secret_ref, key_last4, verified, created_at, updated_at)
     VALUES ('p1', '测试模型', 'https://api.example.com/v1', ?, 'abcd', 1, 1, 1)`,
  ).run(providerSecretRef)
  db.prepare('INSERT INTO secrets(ref, cipher, updated_at) VALUES (?, ?, 1)').run(providerSecretRef, 'AI-KEY-CIPHER')
  db.prepare(
    "INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1', 'a1', '收件箱', 'inbox', 1, 1)",
  ).run()
  db.prepare(
    "INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t1', 'a1', '备份测试', 1, 1)",
  ).run()
  write.upsertMessage({
    id: 'm1',
    accountId: 'a1',
    folderId: 'f1',
    threadId: 't1',
    subject: '机密备份测试邮件',
    bodyText: '备份正文，不应丢失',
    attachmentNames: [],
    sentAt: 1,
    receivedAt: 1,
  })
  db.prepare(
    `INSERT INTO app_settings(key, value_json) VALUES ('ui.signatures', ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
  ).run(JSON.stringify([{ id: 's1', name: '默认签名', account: '全部账号', scene: '新邮件', content: '签名正文' }]))
  stagedId = randomUUID()
  db.prepare(
    `INSERT INTO outbox(id, account_id, draft_json, attachments_json, state, attempts, created_at, updated_at)
     VALUES ('draft-1', 'a1', ?, ?, 'draft', 0, 1, 1)`,
  ).run(
    JSON.stringify({
      subject: '草稿',
      bodyText: '草稿正文',
      to: ['backup@example.com'],
      cc: [],
      attachments: [{ filename: 'draft.txt', stagedId }],
    }),
    JSON.stringify([{ filename: 'draft.txt', stagedId }]),
  )
}

function createService(): BackupService {
  return new BackupService(db!, {
    userDataDir,
    appVersion: '9.9.9-test',
    attachmentStagingDir: stagingDir,
    now: () => fixedNow,
  })
}

beforeEach(async () => {
  rootDir = mkdtempSync(path.join(os.tmpdir(), 'mailagent-backup-test-'))
  userDataDir = path.join(rootDir, 'user')
  stagingDir = path.join(userDataDir, 'attachment-staging')
  dbPath = path.join(userDataDir, 'mail.db')
  await fs.mkdir(stagingDir, { recursive: true })
  seed()
})

afterEach(async () => {
  if (db?.open) closeDatabase(db)
  await fs.rm(rootDir, { recursive: true, force: true })
})

describe('BackupService 备份与恢复', () => {
  it('生成不含凭据的备份包，保留邮件、签名与草稿附件，并可通过清单预览', async () => {
    // 先让暂存附件进入待备份状态；备份过程不能改动当前实时数据库。
    await fs.writeFile(path.join(stagingDir, stagedId), '草稿附件内容', 'utf8')
    const service = createService()
    const backupPath = path.join(rootDir, 'mailagent_backup_test.zip')
    const summary = await service.createBackup(backupPath)

    expect(summary).toMatchObject({
      format: 'mail-agent-backup',
      formatVersion: 1,
      appVersion: '9.9.9-test',
      schemaVersion: CURRENT_SCHEMA_VERSION,
      counts: { accounts: 1, messages: 1, aiProviders: 1, stagedAttachments: 1 },
      fileCount: 2,
    })
    const inspected = await service.inspectBackup(backupPath)
    expect(inspected).toEqual(summary)

    const names = await openZipNames(backupPath)
    expect(names.sort()).toEqual(
      [BACKUP_MANIFEST_ENTRY, BACKUP_DATABASE_ENTRY, `${BACKUP_STAGING_PREFIX}${stagedId}`].sort(),
    )
    expect((db!.prepare('SELECT COUNT(*) AS c FROM secrets').get() as { c: number }).c).toBe(2)

    const staged = await service.stageRestore(backupPath)
    expect(staged).toEqual(summary)
    expect(await hasPendingRestore(userDataDir)).toBe(true)
    const pendingDatabase = path.join(userDataDir, 'restore-pending', BACKUP_DATABASE_ENTRY)
    const snapshotBytes = await fs.readFile(pendingDatabase)
    expect(snapshotBytes.includes(Buffer.from(secretCipher, 'utf8'))).toBe(false)

    const snapshot = new Database(pendingDatabase, { readonly: true })
    try {
      expect(snapshot.prepare('SELECT COUNT(*) AS c FROM secrets').get()).toEqual({ c: 0 })
      const account = snapshot
        .prepare('SELECT secret_ref, status, last_error FROM accounts WHERE id = ?')
        .get('a1') as { secret_ref: string | null; status: string; last_error: string }
      expect(account.secret_ref).toBeNull()
      expect(account.status).toBe('offline')
      expect(account.last_error).toContain('重新输入')
      const provider = snapshot
        .prepare('SELECT secret_ref, key_last4, verified FROM ai_providers WHERE id = ?')
        .get('p1') as { secret_ref: string | null; key_last4: string | null; verified: number }
      expect(provider).toEqual({ secret_ref: null, key_last4: null, verified: 0 })
      expect(snapshot.prepare('SELECT COUNT(*) AS c FROM messages').get()).toEqual({ c: 1 })
      expect(
        snapshot.prepare("SELECT value_json FROM app_settings WHERE key = 'ui.signatures'").get() as {
          value_json: string
        },
      ).toBeTruthy()
    } finally {
      snapshot.close()
    }
    await expect(fs.readFile(path.join(userDataDir, 'restore-pending', BACKUP_STAGING_PREFIX, stagedId), 'utf8')).resolves.toBe(
      '草稿附件内容',
    )
  })

  it('发现清单声明被篡改或存在不允许路径时拒绝恢复，且不生成恢复暂存', async () => {
    await fs.writeFile(path.join(stagingDir, stagedId), '备份附件', 'utf8')
    const service = createService()
    const backupPath = path.join(rootDir, 'valid.zip')
    await service.createBackup(backupPath)

    const badBytes = Buffer.from('tampered')
    const badManifest = {
      format: 'mail-agent-backup',
      formatVersion: 1,
      appVersion: 'test',
      schemaVersion: CURRENT_SCHEMA_VERSION,
      createdAt: new Date(fixedNow).toISOString(),
      counts: {
        accounts: 0,
        messages: 0,
        rules: 0,
        contacts: 0,
        calendarEvents: 0,
        todos: 0,
        aiProviders: 0,
        stagedAttachments: 0,
      },
      fileCount: 1,
      totalBytes: badBytes.length,
      files: [{ path: BACKUP_DATABASE_ENTRY, size: badBytes.length, sha256: '0'.repeat(64) }],
    }
    const tamperedPath = path.join(rootDir, 'tampered.zip')
    await writeRawZip(tamperedPath, [
      { name: BACKUP_DATABASE_ENTRY, buffer: badBytes },
      { name: BACKUP_MANIFEST_ENTRY, buffer: Buffer.from(JSON.stringify(badManifest)) },
    ])
    await expect(service.stageRestore(tamperedPath)).rejects.toThrow(/完整性校验失败/)
    expect(await hasPendingRestore(userDataDir)).toBe(false)

    const traversalPath = path.join(rootDir, 'traversal.zip')
    const validManifest = { ...badManifest, files: [{ path: BACKUP_DATABASE_ENTRY, size: 4, sha256: sha256('data') }], totalBytes: 4 }
    await writeRawZip(traversalPath, [
      { name: BACKUP_DATABASE_ENTRY, buffer: Buffer.from('data') },
      { name: 'outside.txt', buffer: Buffer.from('bad') },
      { name: BACKUP_MANIFEST_ENTRY, buffer: Buffer.from(JSON.stringify(validManifest)) },
    ])
    await expect(service.inspectBackup(traversalPath)).rejects.toThrow(/不允许的路径/)
    expect(await hasPendingRestore(userDataDir)).toBe(false)
  })

  it('草稿引用的暂存附件缺失时中止备份，避免生成不完整备份', async () => {
    const service = createService()
    const backupPath = path.join(rootDir, 'missing-staged.zip')
    await expect(service.createBackup(backupPath)).rejects.toThrow(/草稿附件发生变化/)
  })

  it('应用暂存恢复会替换数据库与暂存附件，清除实时新增数据并保留原备份内容', async () => {
    await fs.writeFile(path.join(stagingDir, stagedId), '备份内草稿附件', 'utf8')
    const service = createService()
    const backupPath = path.join(rootDir, 'apply.zip')
    const summary = await service.createBackup(backupPath)
    await service.stageRestore(backupPath)

    // 模拟备份之后产生的实时修改：新增邮件、新增密钥、替换草稿附件。
    db!.prepare('INSERT INTO secrets(ref, cipher, updated_at) VALUES (?, ?, 1)').run('after-backup', 'after-cipher')
    db!.prepare(
      "INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f2', 'a1', '收件箱2', 'custom', 1, 1)",
    ).run()
    db!.prepare(
      "INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t2', 'a1', '临时', 1, 1)",
    ).run()
    new MailWriteService(db!).upsertMessage({
      id: 'm2',
      accountId: 'a1',
      folderId: 'f2',
      threadId: 't2',
      subject: '备份后新增的临时邮件',
      bodyText: '应被恢复覆盖',
      attachmentNames: [],
      sentAt: 1,
      receivedAt: 1,
    })
    closeDatabase(db!)
    db = undefined
    await fs.rm(path.join(stagingDir, stagedId), { force: true })
    await fs.writeFile(path.join(stagingDir, randomUUID()), '备份后新增附件', 'utf8')

    const applied = await applyPendingRestore(userDataDir)
    expect(applied).toMatchObject({ applied: true, summary })
    expect(await hasPendingRestore(userDataDir)).toBe(false)

    db = new Database(dbPath)
    db.pragma('foreign_keys = ON')
    try {
      expect(db.prepare('SELECT COUNT(*) AS c FROM secrets').get()).toEqual({ c: 0 })
      expect(db.prepare('SELECT COUNT(*) AS c FROM messages').get()).toEqual({ c: 1 })
      expect(db.prepare("SELECT subject FROM messages WHERE id = 'm1'").get()).toEqual({ subject: '机密备份测试邮件' })
      expect(db.prepare("SELECT COUNT(*) AS c FROM messages WHERE id = 'm2'").get()).toEqual({ c: 0 })
      expect(db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' })
      rebuildSearchIndexes(db)
      const hit = db.prepare('SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?').get('"机密备份测试邮件"')
      expect(hit).toBeTruthy()
    } finally {
      closeDatabase(db)
      db = undefined
    }
    const stagingAfter = await fs.readdir(stagingDir)
    expect(stagingAfter).toEqual([stagedId])
    await expect(fs.readFile(path.join(stagingDir, stagedId), 'utf8')).resolves.toBe('备份内草稿附件')
  })
})
