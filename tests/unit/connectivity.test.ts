import { describe, it, expect, vi } from 'vitest'
import { classifyConnectError, AuthExpiredError } from '../../src/shared/errors'
import { ConnectivityTester, type ConnectivityDeps } from '../../src/main/adapters/connectivity'

function err(message: string, extra: Record<string, unknown> = {}): Error & Record<string, unknown> {
  return Object.assign(new Error(message), extra)
}

describe('classifyConnectError', () => {
  it('classifies authentication failures from codes and smtp response codes', () => {
    expect(classifyConnectError(err('Login failed', { code: 'EAUTH' }))).toBe('auth_failed')
    expect(classifyConnectError(err('Invalid login', { responseCode: 535 }))).toBe('auth_failed')
    expect(classifyConnectError(err('AUTHENTICATIONFAILED'))).toBe('auth_failed')
  })

  it('classifies configuration errors for unreachable host or untrusted certificate', () => {
    expect(classifyConnectError(err('getaddrinfo ENOTFOUND', { code: 'ENOTFOUND' }))).toBe('config_error')
    expect(classifyConnectError(err('connect ECONNREFUSED', { code: 'ECONNREFUSED' }))).toBe('config_error')
    expect(classifyConnectError(err('self-signed certificate', { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }))).toBe('config_error')
  })

  it('classifies timeouts and generic network failures', () => {
    expect(classifyConnectError(err('socket timeout', { code: 'ETIMEDOUT' }))).toBe('timeout')
    expect(classifyConnectError(err('连接超时'))).toBe('timeout')
    expect(classifyConnectError(err('read ECONNRESET', { code: 'ECONNRESET' }))).toBe('network_error')
    expect(classifyConnectError('boom')).toBe('network_error')
  })

  it('exposes AuthExpiredError with stable name', () => {
    const error = new AuthExpiredError()
    expect(error.name).toBe('AuthExpiredError')
    expect(error).toBeInstanceOf(Error)
  })
})

function fakeDeps(overrides: Partial<ConnectivityDeps> = {}): ConnectivityDeps {
  return {
    timeoutMs: 200,
    createImap: () => ({ connect: vi.fn().mockResolvedValue(undefined), list: vi.fn().mockResolvedValue([{ path: 'INBOX' }]), noop: vi.fn().mockResolvedValue(true), logout: vi.fn().mockResolvedValue(undefined) }),
    createSmtp: () => ({ verify: vi.fn().mockResolvedValue(true), close: vi.fn() }),
    createPop3: () => ({ connect: vi.fn().mockResolvedValue(undefined), login: vi.fn().mockResolvedValue(undefined), stat: vi.fn().mockResolvedValue({ count: 1, size: 100 }), quit: vi.fn().mockResolvedValue(undefined) }),
    ...overrides,
  }
}

const endpoint = { host: 'imap.example.com', port: 993, security: 'ssl' as const }
const creds = { endpoint, username: 'u@example.com', password: 'secret' }

describe('ConnectivityTester', () => {
  it('reports ok for imap when connect, list and noop succeed', async () => {
    const imap = { connect: vi.fn().mockResolvedValue(undefined), list: vi.fn().mockResolvedValue([{ path: 'INBOX' }]), noop: vi.fn().mockResolvedValue(true), logout: vi.fn().mockResolvedValue(undefined) }
    const tester = new ConnectivityTester(fakeDeps({ createImap: () => imap }))
    const result = await tester.testImap(creds)
    expect(result).toMatchObject({ ok: true, category: 'ok' })
    expect(imap.connect).toHaveBeenCalledOnce()
    expect(imap.list).toHaveBeenCalledOnce()
    expect(imap.noop).toHaveBeenCalledOnce()
  })

  it('reports auth_failed for imap rejected login', async () => {
    const imap = { connect: vi.fn().mockRejectedValue(err('AUTHENTICATIONFAILED', { code: 'EAUTH' })), list: vi.fn(), noop: vi.fn(), logout: vi.fn() }
    const tester = new ConnectivityTester(fakeDeps({ createImap: () => imap }))
    const result = await tester.testImap(creds)
    expect(result.ok).toBe(false)
    expect(result.category).toBe('auth_failed')
    expect(result.detail).toContain('AUTHENTICATIONFAILED')
  })

  it('reports ok or auth_failed for smtp verify', async () => {
    const okTester = new ConnectivityTester(fakeDeps())
    expect((await okTester.testSmtp(creds)).category).toBe('ok')

    const badTester = new ConnectivityTester(fakeDeps({ createSmtp: () => ({ verify: vi.fn().mockRejectedValue(err('Invalid login', { responseCode: 535 })) }) }))
    expect((await badTester.testSmtp(creds)).category).toBe('auth_failed')
  })

  it('reports ok for pop3 after user pass and stat', async () => {
    const pop3 = { connect: vi.fn().mockResolvedValue(undefined), login: vi.fn().mockResolvedValue(undefined), stat: vi.fn().mockResolvedValue({ count: 2, size: 200 }), quit: vi.fn().mockResolvedValue(undefined) }
    const tester = new ConnectivityTester(fakeDeps({ createPop3: () => pop3 }))
    const result = await tester.testPop3(creds)
    expect(result.category).toBe('ok')
    expect(pop3.login).toHaveBeenCalledWith('u@example.com', 'secret')
    expect(pop3.stat).toHaveBeenCalledOnce()
    expect(pop3.quit).toHaveBeenCalledOnce()
  })

  it('reports config_error when pop3 connection is refused', async () => {
    const pop3 = { connect: vi.fn().mockRejectedValue(err('connect ECONNREFUSED', { code: 'ECONNREFUSED' })), login: vi.fn(), stat: vi.fn(), quit: vi.fn() }
    const tester = new ConnectivityTester(fakeDeps({ createPop3: () => pop3 }))
    expect((await tester.testPop3(creds)).category).toBe('config_error')
  })

  it('blocks unencrypted POP3 credentials as config_error before connecting', async () => {
    const createPop3 = vi.fn()
    const tester = new ConnectivityTester(fakeDeps({ createPop3 }))
    const result = await tester.testPop3({
      endpoint: { host: 'pop.example.com', port: 110, security: 'none' },
      username: 'u@example.com',
      password: 'secret',
    })
    expect(result).toMatchObject({ ok: false, category: 'config_error' })
    expect(createPop3).not.toHaveBeenCalled()
  })

  it('times out a hanging probe and reports timeout', async () => {
    const hanging = { connect: () => new Promise<void>(() => {}), list: vi.fn(), noop: vi.fn(), logout: vi.fn() }
    const tester = new ConnectivityTester(fakeDeps({ createImap: () => hanging, timeoutMs: 20 }))
    const result = await tester.testImap(creds)
    expect(result).toMatchObject({ ok: false, category: 'timeout' })
  })
})
