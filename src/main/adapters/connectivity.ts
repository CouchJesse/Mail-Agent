import { ImapFlow } from 'imapflow'
import nodemailer from 'nodemailer'
import { classifyConnectError, type ConnectivityCategory } from '../../shared/errors'
import { buildImapSecurityOptions, buildSmtpSecurityOptions } from './transportSecurity'
import { Pop3Client } from './pop3/Pop3Client'

export interface EndpointConfig { host: string; port: number; security: 'ssl' | 'starttls' | 'none' }
export interface MailCredentials { endpoint: EndpointConfig; username: string; password: string }

export interface ImapProbeClient {
  connect(): Promise<void>
  list(): Promise<unknown[]>
  noop(): Promise<boolean>
  logout(): Promise<void>
}

export interface SmtpProbeTransport {
  verify(): Promise<boolean>
  close?(): void
}

export interface Pop3ProbeClient {
  connect(): Promise<void>
  login(username: string, password: string): Promise<void>
  stat(): Promise<{ count: number; size: number }>
  quit(): Promise<void>
}

export interface ConnectivityDeps {
  createImap(creds: MailCredentials): ImapProbeClient
  createSmtp(creds: MailCredentials): SmtpProbeTransport
  createPop3(creds: MailCredentials): Pop3ProbeClient
  timeoutMs?: number
  now?: () => number
}

export interface ConnectivityResult {
  ok: boolean
  category: ConnectivityCategory
  detail?: string
  latencyMs: number
}

export const DEFAULT_CONNECTIVITY_TIMEOUT_MS = 30_000

function unsafeEndpointResult(creds: MailCredentials, protocol: string): ConnectivityResult | null {
  if (creds.endpoint.security === 'none' && (creds.username || creds.password)) {
    return {
      ok: false,
      category: 'config_error',
      detail: `${protocol} 禁止在未加密连接上传输账号密码，请使用 SSL/TLS 或 STARTTLS`,
      latencyMs: 0,
    }
  }
  return null
}

export function createImapFlowProbe(creds: MailCredentials, timeoutMs = DEFAULT_CONNECTIVITY_TIMEOUT_MS): ImapProbeClient {
  const securityOptions = buildImapSecurityOptions(
    creds.endpoint.security,
    Boolean(creds.username || creds.password),
  )
  const client = new ImapFlow({
    host: creds.endpoint.host,
    port: creds.endpoint.port,
    ...securityOptions,
    auth: { user: creds.username, pass: creds.password },
    logger: false,
    connectionTimeout: timeoutMs,
    greetingTimeout: timeoutMs,
    socketTimeout: timeoutMs,
  })
  return {
    connect: async () => { await client.connect() },
    list: async () => await client.list(),
    noop: async () => { await client.noop(); return true },
    logout: async () => { await client.logout() },
  }
}

export function createNodemailerProbe(creds: MailCredentials, timeoutMs = DEFAULT_CONNECTIVITY_TIMEOUT_MS): SmtpProbeTransport {
  const securityOptions = buildSmtpSecurityOptions(
    creds.endpoint.security,
    Boolean(creds.username || creds.password),
  )
  const transport = nodemailer.createTransport({
    host: creds.endpoint.host,
    port: creds.endpoint.port,
    ...securityOptions,
    auth: { user: creds.username, pass: creds.password },
    connectionTimeout: timeoutMs,
    greetingTimeout: timeoutMs,
    socketTimeout: timeoutMs,
  })
  return {
    verify: async () => { await transport.verify(); return true },
    close: () => transport.close(),
  }
}

export function createPop3Probe(creds: MailCredentials, timeoutMs = DEFAULT_CONNECTIVITY_TIMEOUT_MS): Pop3ProbeClient {
  const client = new Pop3Client({
    host: creds.endpoint.host,
    port: creds.endpoint.port,
    security: creds.endpoint.security,
    timeoutMs,
  })
  return {
    connect: async () => { await client.connect() },
    login: async (username, password) => { await client.login(username, password) },
    stat: async () => await client.stat(),
    quit: async () => { await client.quit() },
  }
}

function withTimeout<T>(task: () => Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error('连接超时'), { code: 'ETIMEDOUT' })), ms)
  })
  return Promise.race([task(), timeout]).finally(() => { if (timer) clearTimeout(timer) })
}

export class ConnectivityTester {
  private readonly timeoutMs: number
  private readonly now: () => number

  constructor(private readonly deps: ConnectivityDeps) {
    this.timeoutMs = deps.timeoutMs ?? DEFAULT_CONNECTIVITY_TIMEOUT_MS
    this.now = deps.now ?? Date.now
  }

  async testImap(creds: MailCredentials): Promise<ConnectivityResult> {
    const blocked = unsafeEndpointResult(creds, 'IMAP')
    if (blocked) return blocked
    return this.run(async () => {
      const client = this.deps.createImap(creds)
      try {
        await withTimeout(() => client.connect(), this.timeoutMs)
        await withTimeout(() => client.list(), this.timeoutMs)
        await withTimeout(() => client.noop(), this.timeoutMs)
      } finally {
        await Promise.resolve().then(() => client.logout()).catch(() => undefined)
      }
    })
  }

  async testSmtp(creds: MailCredentials): Promise<ConnectivityResult> {
    const blocked = unsafeEndpointResult(creds, 'SMTP')
    if (blocked) return blocked
    return this.run(async () => {
      const transport = this.deps.createSmtp(creds)
      try {
        await withTimeout(() => transport.verify(), this.timeoutMs)
      } finally {
        try { transport.close?.() } catch { /* 忽略关闭错误 */ }
      }
    })
  }

  async testPop3(creds: MailCredentials): Promise<ConnectivityResult> {
    const blocked = unsafeEndpointResult(creds, 'POP3')
    if (blocked) return blocked
    return this.run(async () => {
      const client = this.deps.createPop3(creds)
      try {
        await withTimeout(() => client.connect(), this.timeoutMs)
        await withTimeout(() => client.login(creds.username, creds.password), this.timeoutMs)
        await withTimeout(() => client.stat(), this.timeoutMs)
      } finally {
        await Promise.resolve().then(() => client.quit()).catch(() => undefined)
      }
    })
  }

  private async run(task: () => Promise<void>): Promise<ConnectivityResult> {
    const startedAt = this.now()
    try {
      await task()
      return { ok: true, category: 'ok', latencyMs: this.now() - startedAt }
    } catch (error) {
      return {
        ok: false,
        category: classifyConnectError(error),
        detail: error instanceof Error ? error.message : String(error),
        latencyMs: this.now() - startedAt,
      }
    }
  }
}
