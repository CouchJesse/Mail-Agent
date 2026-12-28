import Database from 'better-sqlite3'
import { describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { ConnectivityTester, type ConnectivityDeps } from '../../src/main/adapters/connectivity'
import {
  buildImapSecurityOptions,
  buildSmtpSecurityOptions,
} from '../../src/main/adapters/transportSecurity'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'

describe('SEC-06 邮件传输加密强制校验', () => {
  it('STARTTLS 配置必须启用强制升级，SSL 配置保持 TLS 1.2 与证书校验', () => {
    expect(buildImapSecurityOptions('starttls', true)).toEqual({
      secure: false,
      doSTARTTLS: true,
      tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
    })
    expect(buildImapSecurityOptions('ssl', true)).toMatchObject({
      secure: true,
      doSTARTTLS: false,
      tls: { rejectUnauthorized: true },
    })
    expect(buildSmtpSecurityOptions('starttls', true)).toEqual({
      secure: false,
      requireTLS: true,
      ignoreTLS: false,
      tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
    })
    expect(buildSmtpSecurityOptions('ssl', true)).toMatchObject({
      secure: true,
      requireTLS: false,
      ignoreTLS: false,
    })
    expect(buildSmtpSecurityOptions('none', false)).toMatchObject({ ignoreTLS: true, requireTLS: false })
  })

  it('禁止在未加密连接上传输账号密码', () => {
    expect(() => buildImapSecurityOptions('none', true)).toThrow(/禁止在未加密连接上传输账号密码/)
    expect(() => buildSmtpSecurityOptions('none', true)).toThrow(/禁止在未加密连接上传输账号密码/)
  })

  it('ConnectivityTester 对 none+账号密码直接返回 config_error 且不发起连接', async () => {
    const createImap = vi.fn()
    const createSmtp = vi.fn()
    const deps: ConnectivityDeps = {
      timeoutMs: 200,
      createImap,
      createSmtp,
      createPop3: vi.fn(),
    }
    const tester = new ConnectivityTester(deps)
    const creds = {
      endpoint: { host: 'imap.example.com', port: 143, security: 'none' as const },
      username: 'u@example.com',
      password: 'secret',
    }
    expect(await tester.testImap(creds)).toMatchObject({ ok: false, category: 'config_error' })
    expect(await tester.testSmtp(creds)).toMatchObject({ ok: false, category: 'config_error' })
    expect(createImap).not.toHaveBeenCalled()
    expect(createSmtp).not.toHaveBeenCalled()
  })

  it('IPC 账号测试拒绝 security=none 并返回 VALIDATION_ERROR', async () => {
    const db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(db, migrations)
    try {
      const handlers = createIpcHandlers(db)
      const result = await handlers['accounts:test']({
        protocol: 'imap',
        host: 'imap.example.com',
        port: 143,
        security: 'none',
        username: 'u@example.com',
        password: 'secret',
      })
      expect(result).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
    } finally {
      db.close()
    }
  })
})
