import { createHash } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import * as yauzl from 'yauzl'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { closeDatabase } from '../../src/main/db/lifecycle'
import { DiagnosticsService, defaultDiagnosticsFileName } from '../../src/main/services/diagnostics/DiagnosticsService'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { DIAGNOSTICS_FORMAT, DIAGNOSTICS_FORMAT_VERSION } from '../../src/shared/diagnosticsContracts'

const fixedNow = 1_800_000_000_000
const rawLog = [
  '2026-12-29T00:00:00.000Z [sync] account=a1 同步失败 user@example.com 13800138000',
  '2026-12-29T00:00:01.000Z [flush] account=a1 Bearer abc.def.ghi password=secret123',
  '',
].join('\n')

let rootDir: string
let userDataDir: string
let logsDir: string
let db: Database.Database | undefined

async function readZip(filePath: string): Promise<Record<string, Buffer>> {
  const zipfile = await yauzl.openPromise(filePath, { lazyEntries: true, autoClose: false })
  const result: Record<string, Buffer> = {}
  try {
    for await (const entry of zipfile.eachEntry()) {
      const stream = await zipfile.openReadStreamPromise(entry)
      const chunks: Buffer[] = []
      for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      result[entry.fileName] = Buffer.concat(chunks)
    }
  } finally {
    zipfile.close()
  }
  return result
}

function seed(): void {
  db = new Database(path.join(userDataDir, 'mail.db'))
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  db.prepare(
    "INSERT INTO accounts(id, type, email, auth_type, status, created_at, updated_at) VALUES ('a1','imap','seed@example.com','password','online',1,1)",
  ).run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1','a1','收件箱','inbox',1,1)").run()
  db.prepare("INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t1','a1','诊断测试',1,1)").run()
  new MailWriteService(db).upsertMessage({
    id: 'm1',
    accountId: 'a1',
    folderId: 'f1',
    threadId: 't1',
    subject: '不应出现在诊断包中的主题',
    bodyText: '不应出现在诊断包中的正文',
    attachmentNames: [],
    sentAt: 1,
    receivedAt: 1,
  })
  db.prepare(
    "INSERT INTO outbox(id, account_id, draft_json, attachments_json, state, attempts, created_at, updated_at) VALUES ('o1','a1','{}','[]','draft',0,1,1)",
  ).run()
  db.prepare(
    "INSERT INTO pending_ops(account_id, message_id, op_type, payload_json, status, created_at, updated_at) VALUES ('a1','m1','seen','{}','failed',1,1)",
  ).run()
  db.prepare(
    "INSERT INTO ai_providers(id, name, base_url, created_at, updated_at) VALUES ('p1','模型服务','https://api.example.com',1,1)",
  ).run()
  db.prepare(
    "INSERT INTO ai_usage(provider_id, model, task_type, tokens_in, tokens_out, reasoning_tokens, status, created_at) VALUES ('p1','m','summary',10,5,2,'success',1)",
  ).run()
  db.prepare(
    "INSERT INTO ai_usage(provider_id, model, task_type, status, created_at) VALUES ('p1','m','draft','failed',2)",
  ).run()
}

beforeEach(async () => {
  rootDir = mkdtempSync(path.join(os.tmpdir(), 'mailagent-diagnostics-test-'))
  userDataDir = path.join(rootDir, 'user')
  logsDir = path.join(userDataDir, 'logs')
  await fs.mkdir(logsDir, { recursive: true })
  seed()
  await fs.writeFile(path.join(logsDir, 'sync-20261229.log'), rawLog, 'utf8')
  await fs.writeFile(path.join(logsDir, 'unrelated.txt'), 'not a log', 'utf8')
})

afterEach(async () => {
  if (db?.open) closeDatabase(db)
  await fs.rm(rootDir, { recursive: true, force: true })
})

describe('DiagnosticsService 诊断包与日志', () => {
  it('导出脱敏诊断 ZIP：含版本/计数/聚合与日志，不含数据库或敏感原文', async () => {
    const service = new DiagnosticsService(db!, {
      userDataDir,
      logsDir,
      appVersion: '9.9.9-test',
      now: () => fixedNow,
    })
    const target = path.join(rootDir, 'diag.zip')
    const summary = await service.exportDiagnostics(target)
    expect(summary).toMatchObject({
      format: DIAGNOSTICS_FORMAT,
      formatVersion: DIAGNOSTICS_FORMAT_VERSION,
      appVersion: '9.9.9-test',
      schemaVersion: Math.max(...migrations.map((migration) => migration.version)),
      counts: {
        accounts: 1,
        folders: 1,
        messageThreads: 1,
        messages: 1,
        attachments: 0,
        aiProviders: 1,
        pendingOps: 1,
        outbox: 1,
      },
      accountsByStatus: { online: 1 },
      outboxByState: { draft: 1 },
      pendingOpsByStatus: { failed: 1 },
      aiUsage: {
        calls: 2,
        success: 1,
        failed: 1,
        cancelled: 0,
        tokensIn: 10,
        tokensOut: 5,
        reasoningTokens: 2,
      },
      logFileCount: 1,
      logFilesOmitted: 0,
      entryCount: 3,
    })
    expect(summary.totalBytes).toBeGreaterThan(0)

    const entries = await readZip(target)
    expect(Object.keys(entries).sort()).toEqual([
      'README.txt',
      'diagnostics.json',
      'logs/sync-20261229.log',
      'manifest.json',
    ])
    expect(entries['logs/sync-20261229.log']).toBeTruthy()
    const logText = entries['logs/sync-20261229.log'].toString('utf8')
    expect(logText).not.toContain('user@example.com')
    expect(logText).not.toContain('13800138000')
    expect(logText).not.toContain('abc.def.ghi')
    expect(logText).not.toContain('secret123')
    expect(logText).toContain('[邮箱]')
    expect(logText).toContain('[手机号]')
    expect(logText).toContain('Bearer [redacted]')
    expect(logText).toContain('password=[redacted]')
    expect(entries['logs/unrelated.txt']).toBeUndefined()

    const diagnosticsText = entries['diagnostics.json'].toString('utf8')
    expect(diagnosticsText).not.toContain('user@example.com')
    expect(diagnosticsText).not.toContain('不应出现在诊断包中的主题')
    expect(diagnosticsText).not.toContain('不应出现在诊断包中的正文')
    expect(diagnosticsText).toContain('"omittedLogs": []')
    expect(JSON.parse(diagnosticsText)).toMatchObject({ format: DIAGNOSTICS_FORMAT })

    const manifest = JSON.parse(entries['manifest.json'].toString('utf8')) as {
      format: string
      formatVersion: number
      redaction: string
      entryCount: number
      totalBytes: number
      files: Array<{ path: string; size: number; sha256: string }>
    }
    expect(manifest).toMatchObject({
      format: DIAGNOSTICS_FORMAT,
      formatVersion: DIAGNOSTICS_FORMAT_VERSION,
      redaction: 'applied',
      entryCount: 3,
      totalBytes: summary.totalBytes,
    })
    for (const file of manifest.files) {
      const buffer = entries[file.path]
      expect(buffer).toBeTruthy()
      expect(file.size).toBe(buffer.length)
      expect(file.sha256).toBe(createHash('sha256').update(buffer).digest('hex'))
    }
  })

  it('没有日志目录时仍可导出，并生成默认文件名', async () => {
    const service = new DiagnosticsService(db!, {
      userDataDir,
      logsDir: path.join(rootDir, 'missing-logs'),
      appVersion: '9.9.9-test',
      now: () => fixedNow,
    })
    expect(service.defaultFileName()).toBe(defaultDiagnosticsFileName(fixedNow))
    const summary = await service.exportDiagnostics(path.join(rootDir, 'empty-diag.zip'))
    expect(summary).toMatchObject({ logFileCount: 0, logBytes: 0, logFilesOmitted: 0, entryCount: 2 })
    const entries = await readZip(path.join(rootDir, 'empty-diag.zip'))
    expect(Object.keys(entries).sort()).toEqual(['README.txt', 'diagnostics.json', 'manifest.json'])
  })

  it('清除日志只删除日志目录顶层 .log 文件并返回数量与字节数', async () => {
    const service = new DiagnosticsService(db!, { userDataDir, logsDir, appVersion: 'test' })
    const before = await fs.stat(path.join(logsDir, 'sync-20261229.log'))
    await fs.mkdir(path.join(logsDir, 'nested'), { recursive: true })
    await fs.writeFile(path.join(logsDir, 'nested', 'keep.log'), 'nested', 'utf8')
    const cleared = await service.clearLogs()
    expect(cleared).toEqual({ removed: 1, removedBytes: before.size })
    await expect(fs.access(path.join(logsDir, 'sync-20261229.log'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await fs.readFile(path.join(logsDir, 'unrelated.txt'), 'utf8')).toBe('not a log')
    expect(await fs.readFile(path.join(logsDir, 'nested', 'keep.log'), 'utf8')).toBe('nested')
  })
})
