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

let rootDir: string
let userDataDir: string
let logsDir: string
let db: Database.Database | undefined
let handlers: ReturnType<typeof createIpcHandlers>
let savePath: string | null
let openedLogs: number

beforeEach(async () => {
  rootDir = mkdtempSync(path.join(os.tmpdir(), 'mailagent-diagnostics-ipc-'))
  userDataDir = path.join(rootDir, 'user')
  logsDir = path.join(userDataDir, 'logs')
  await fs.mkdir(logsDir, { recursive: true })
  db = new Database(path.join(userDataDir, 'mail.db'))
  runMigrations(db, migrations)
  savePath = null
  openedLogs = 0
  handlers = createIpcHandlers(db, {
    appDataDir: userDataDir,
    appVersion: '0.1.1-test',
    pickDiagnosticsSavePath: async () => savePath,
    openLogDirectory: () => {
      openedLogs += 1
    },
  })
})

afterEach(async () => {
  if (db?.open) closeDatabase(db)
  await fs.rm(rootDir, { recursive: true, force: true })
})

describe('日志与诊断 IPC', () => {
  it('打开日志目录、导出诊断包与清除日志走真实实现', async () => {
    await fs.writeFile(
      path.join(logsDir, 'sync-20261229.log'),
      '同步 user@example.com Bearer abc.def password=secret\n',
      'utf8',
    )
    expect(await handlers['diagnostics:openLogs']()).toEqual({ ok: true, opened: true })
    expect(openedLogs).toBe(1)

    savePath = path.join(rootDir, 'diagnostics-export')
    const exported = await handlers['diagnostics:export']()
    expect(exported).toMatchObject({
      ok: true,
      canceled: false,
      path: `${savePath}.zip`,
      summary: { logFileCount: 1, appVersion: '0.1.1-test' },
    })
    if (!exported.ok || exported.canceled) throw new Error('诊断包未导出')
    await expect(fs.access(exported.path)).resolves.toBeUndefined()

    expect(await handlers['diagnostics:clearLogs']()).toMatchObject({ ok: true, removed: 1 })
    await expect(fs.access(path.join(logsDir, 'sync-20261229.log'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('保存对话框取消时返回 canceled，不创建文件', async () => {
    savePath = null
    expect(await handlers['diagnostics:export']()).toEqual({ ok: true, canceled: true })
  })

  it('未注入日志目录回调时明确返回不可用', async () => {
    const unavailable = createIpcHandlers(db!, { appDataDir: userDataDir })
    expect(await unavailable['diagnostics:openLogs']()).toMatchObject({ ok: false, code: 'NOT_AVAILABLE' })
    expect(await unavailable['diagnostics:export']()).toMatchObject({ ok: false, code: 'NOT_AVAILABLE' })
  })
})
