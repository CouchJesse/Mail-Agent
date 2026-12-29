import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createFileSyncLog } from '../../src/main/services/sync/SyncLog'

describe('SyncLog', () => {
  let dir: string

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mailagent-synclog-'))
  })

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('按天写入结构化日志并对凭据字段脱敏', () => {
    const now = new Date(2026, 11, 25, 12, 0, 0).getTime()
    const log = createFileSyncLog(dir, { now: () => now })
    log({ scope: 'flush', accountId: 'a1', message: '开始回写', detail: { pending: 2, password: 'auth-code' } })
    log({ scope: 'pending-op', accountId: 'a1', message: 'seen 回写失败', detail: { error: 'UID 101 not found' } })

    const file = path.join(dir, 'sync-20261225.log')
    expect(fs.existsSync(file)).toBe(true)
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('[flush] account=a1 开始回写')
    expect(lines[0]).toContain('"password":"[redacted]"')
    expect(lines[0]).toContain('"pending":2')
    expect(lines[1]).toContain('[pending-op] account=a1 seen 回写失败')
    expect(lines[1]).toContain('UID 101 not found')
  })

  it('清理超过保留期的历史日志文件', () => {
    const now = new Date(2026, 11, 25, 12, 0, 0).getTime()
    const stale = path.join(dir, 'sync-20200101.log')
    fs.writeFileSync(stale, 'old\n', 'utf8')
    const current = path.join(dir, 'sync-20261225.log')
    fs.writeFileSync(current, 'keep\n', 'utf8')

    const log = createFileSyncLog(dir, { now: () => now })
    log({ scope: 'sync', accountId: 'a1', message: '同步开始' })

    expect(fs.existsSync(stale)).toBe(false)
    expect(fs.existsSync(current)).toBe(true)
  })

  it('进程长期运行跨天后也会清理过期日志', () => {
    let current = new Date(2026, 11, 25, 12, 0, 0).getTime()
    const log = createFileSyncLog(dir, { now: () => current })
    log({ scope: 'sync', accountId: 'a1', message: '第一天同步' })
    const stale = path.join(dir, 'sync-20261217.log')
    fs.writeFileSync(stale, 'old\n', 'utf8')

    current = new Date(2026, 11, 27, 12, 0, 0).getTime()
    log({ scope: 'sync', accountId: 'a1', message: '跨天后同步' })

    expect(fs.existsSync(stale)).toBe(false)
    expect(fs.existsSync(path.join(dir, 'sync-20261227.log'))).toBe(true)
  })

  it('日志目录不可写时不影响主流程', () => {
    const log = createFileSyncLog(path.join(dir, 'nested', 'logs'), { now: () => Date.now() })
    expect(() => log({ scope: 'flush', accountId: 'a1', message: 'ok' })).not.toThrow()
  })

  it('消息与详情值中的邮箱、手机号、令牌和凭据赋值同样脱敏', () => {
    const now = new Date(2026, 11, 25, 12, 0, 0).getTime()
    const log = createFileSyncLog(dir, { now: () => now })
    log({
      scope: 'sync',
      accountId: 'a1',
      message: '同步 user@example.com 13800138000 Bearer abc.def.ghi 失败',
      detail: { error: 'token=secret-token-value user2@example.com' },
    })
    const content = fs.readFileSync(path.join(dir, 'sync-20261225.log'), 'utf8')
    for (const sensitive of ['user@example.com', 'user2@example.com', '13800138000', 'abc.def.ghi', 'secret-token-value']) {
      expect(content).not.toContain(sensitive)
    }
    expect(content).toContain('[邮箱]')
    expect(content).toContain('[手机号]')
    expect(content).toContain('Bearer [redacted]')
    expect(content).toContain('token=[redacted]')
  })
})
