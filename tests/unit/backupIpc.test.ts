import { mkdtempSync } from 'node:fs'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { closeDatabase } from '../../src/main/db/lifecycle'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'

let rootDir: string
let userDataDir: string
let db: Database.Database | undefined
let handlers: ReturnType<typeof createIpcHandlers>
let savePath: string | null
let openPath: string | null
let relaunches: number
let clock: number

beforeEach(async () => {
  rootDir = mkdtempSync(path.join(os.tmpdir(), 'mailagent-backup-ipc-'))
  userDataDir = path.join(rootDir, 'user')
  await fs.mkdir(userDataDir, { recursive: true })
  db = new Database(path.join(userDataDir, 'mail.db'))
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  db.prepare(
    "INSERT INTO accounts(id, type, email, auth_type, status, created_at, updated_at) VALUES ('a1','imap','ipc@example.com','password','online',1,1)",
  ).run()
  savePath = null
  openPath = null
  relaunches = 0
  clock = 1_800_000_000_000
  handlers = createIpcHandlers(db, {
    backupUserDataDir: userDataDir,
    appVersion: '0.1.1-test',
    now: () => clock,
    pickBackupSavePath: async () => savePath,
    pickBackupOpenPath: async () => openPath,
    relaunchApp: () => {
      relaunches += 1
    },
  })
})

afterEach(async () => {
  if (db?.open) closeDatabase(db)
  await fs.rm(rootDir, { recursive: true, force: true })
})

describe('备份恢复 IPC', () => {
  it('保存对话框取消时返回 canceled，不生成文件', async () => {
    expect(await handlers['backup:create']()).toEqual({ ok: true, canceled: true })
    expect(await handlers['backup:inspect']()).toEqual({ ok: true, canceled: true })
  })

  it('创建、预览、恢复与重启走通，恢复令牌只能用一次', async () => {
    savePath = path.join(rootDir, 'ipc-backup')
    const created = await handlers['backup:create']()
    expect(created).toMatchObject({
      ok: true,
      canceled: false,
      path: `${savePath}.zip`,
      summary: { counts: { accounts: 1, messages: 0 } },
    })
    if (!created.ok || created.canceled) throw new Error('备份未创建')
    await expect(fs.access(created.path)).resolves.toBeUndefined()

    expect(await handlers['backup:restart']()).toMatchObject({
      ok: false,
      code: 'CONFLICT',
    })

    openPath = created.path
    const inspected = await handlers['backup:inspect']()
    expect(inspected).toMatchObject({
      ok: true,
      canceled: false,
      fileName: 'ipc-backup.zip',
      summary: created.summary,
    })
    if (!inspected.ok || inspected.canceled) throw new Error('备份未通过预览')
    expect(inspected.token).toMatch(/^[0-9a-f-]{36}$/)

    const restored = await handlers['backup:restore']({ token: inspected.token, confirm: true })
    expect(restored).toMatchObject({
      ok: true,
      summary: created.summary,
      restartRequired: true,
    })
    const reused = await handlers['backup:restore']({ token: inspected.token, confirm: true })
    expect(reused).toMatchObject({ ok: false, code: 'ACTION_EXPIRED' })

    expect(await handlers['backup:restart']()).toEqual({ ok: true, restarting: true })
    expect(relaunches).toBe(1)
  })

  it('拒绝过期预览令牌，且不写入恢复暂存', async () => {
    savePath = path.join(rootDir, 'expire')
    const created = await handlers['backup:create']()
    if (!created.ok || created.canceled) throw new Error('备份未创建')
    openPath = created.path
    const inspected = await handlers['backup:inspect']()
    if (!inspected.ok || inspected.canceled) throw new Error('备份未通过预览')
    clock += 11 * 60_000
    const result = await handlers['backup:restore']({ token: inspected.token, confirm: true })
    expect(result).toMatchObject({ ok: false, code: 'ACTION_EXPIRED' })
    await expect(fs.access(path.join(userDataDir, 'restore-pending.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    })
  })

  it('restore 参数必须明确确认，且缺少备份目录时不暴露功能', async () => {
    expect(await handlers['backup:restore']({ token: '12345678', confirm: false })).toMatchObject({
      ok: false,
      code: 'VALIDATION_ERROR',
    })
    const unavailable = createIpcHandlers(db!, {})
    expect(await unavailable['backup:create']()).toMatchObject({ ok: false, code: 'NOT_AVAILABLE' })
  })
})
