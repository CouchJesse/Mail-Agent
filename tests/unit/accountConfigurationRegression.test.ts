import { describe, it, expect, vi, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'
import { createDefaultConnectivityTester } from '../../src/main/connectivityFactory'

const root = path.resolve(__dirname, '../..')
let db: Database.Database | undefined

function createTestHandlers() {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  return db
}

afterEach(() => {
  db?.close()
  db = undefined
})

describe('账号配置错误回归', () => {
  it('生产桌面端默认创建连通性测试器，并允许 E2E 注入测试实现', () => {
    const desktopApp = readFileSync(path.join(root, 'src/main/desktopApp.ts'), 'utf8')
    expect(desktopApp).toContain("import('./connectivityFactory')")
    expect(desktopApp).toContain('createDefaultConnectivityTester()')
    expect(desktopApp).toMatch(
      /connectivity:\s*options\.connectivity\s*\?\?\s*createDefaultConnectivityTester\(\)/,
    )
  })

  it('未注入 connectivity 时返回原始故障：NOT_AVAILABLE / 连通性测试不可用', async () => {
    const handlers = createIpcHandlers(createTestHandlers())
    const res = await handlers['accounts:test']({
      protocol: 'imap',
      host: 'imap.qq.com',
      port: 993,
      security: 'ssl',
      username: 'user@qq.com',
      password: 'auth-code',
    })
    expect(res).toEqual({ ok: false, code: 'NOT_AVAILABLE', message: '连通性测试不可用' })
  })

  it('默认连通性测试器可执行真实 IMAP 探测并返回结构化失败分类', async () => {
    const connectivity = createDefaultConnectivityTester({ timeoutMs: 1500 })
    const handlers = createIpcHandlers(createTestHandlers(), { connectivity })
    const res = await handlers['accounts:test']({
      protocol: 'imap',
      host: '127.0.0.1',
      port: 1,
      security: 'ssl',
      username: 'user@example.com',
      password: 'secret',
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.result.ok).toBe(false)
    expect(['config_error', 'network_error', 'timeout']).toContain(res.result.category)
    expect(res.result.detail).toBeTruthy()
  })

  it('创建默认测试器时允许注入探针，统一返回 ok 结果', async () => {
    const imap = {
      connect: vi.fn().mockResolvedValue(undefined),
      list: vi.fn().mockResolvedValue([{ path: 'INBOX' }]),
      noop: vi.fn().mockResolvedValue(true),
      logout: vi.fn().mockResolvedValue(undefined),
    }
    const createImap = vi.fn(() => imap)
    const tester = createDefaultConnectivityTester({ timeoutMs: 50, createImap })
    const res = await tester.testImap({
      endpoint: { host: 'imap.example.com', port: 993, security: 'ssl' },
      username: 'u@example.com',
      password: 'secret',
    })
    expect(res).toMatchObject({ ok: true, category: 'ok' })
    expect(createImap).toHaveBeenCalledOnce()
  })
})
