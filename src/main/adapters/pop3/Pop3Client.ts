import net from 'node:net'
import tls from 'node:tls'

export interface Pop3ClientOptions {
  host: string
  port: number
  security: 'ssl' | 'starttls' | 'none'
  timeoutMs?: number
}

export interface Pop3UidlEntry { index: number; uid: string; size?: number }

const MAX_CREDENTIAL_LENGTH = 512
const MAX_COMMAND_LINE_LENGTH = 1024

function assertSafeCredential(value: string, label: string): string {
  if (typeof value !== 'string' || value.length === 0) throw new Error(`POP3 ${label}不能为空`)
  if (value.length > MAX_CREDENTIAL_LENGTH) throw new Error(`POP3 ${label}长度超出限制`)
  if (/[\r\n\0]/.test(value)) throw new Error(`POP3 ${label}包含非法控制字符`)
  return value
}

export class Pop3CommandError extends Error {
  constructor(public readonly response: string) {
    super(`POP3 命令失败: ${response}`)
    this.name = 'Pop3CommandError'
  }
}

export interface Pop3ClientLike {
  connect(): Promise<void>
  login(username: string, password: string): Promise<void>
  stat(): Promise<{ count: number; size: number }>
  uidl(): Promise<Pop3UidlEntry[] | null>
  retr(index: number): Promise<Buffer>
  dele(index: number): Promise<void>
  quit(): Promise<void>
  close?(): void
}

interface Waiter { resolve: () => void; reject: (error: Error) => void }

export class Pop3Client implements Pop3ClientLike {
  private socket: net.Socket | tls.TLSSocket | undefined
  private buffer = ''
  private waiters: Waiter[] = []
  private failure: Error | undefined

  constructor(private readonly options: Pop3ClientOptions) {}

  private attach(socket: net.Socket | tls.TLSSocket): void {
    this.socket = socket
    socket.setTimeout(this.options.timeoutMs ?? 30_000)
    socket.on('timeout', () => { socket.destroy(Object.assign(new Error('连接超时'), { code: 'ETIMEDOUT' })) })
    socket.on('data', (chunk: Buffer) => {
      this.buffer += chunk.toString('utf8')
      this.flushWaiters()
    })
    socket.on('error', (error: Error) => { this.fail(error) })
    socket.on('close', () => { this.fail(Object.assign(new Error('连接已关闭'), { code: 'ECONNRESET' })) })
  }

  private flushWaiters(): void {
    const waiters = this.waiters
    this.waiters = []
    for (const waiter of waiters) waiter.resolve()
  }

  private fail(error: Error): void {
    if (!this.failure) this.failure = error
    const waiters = this.waiters
    this.waiters = []
    for (const waiter of waiters) waiter.reject(error)
  }

  private waitForData(): Promise<void> {
    if (this.failure) return Promise.reject(this.failure)
    return new Promise<void>((resolve, reject) => { this.waiters.push({ resolve, reject }) })
  }

  private async readLine(): Promise<string> {
    for (;;) {
      const idx = this.buffer.indexOf('\r\n')
      if (idx >= 0) {
        const line = this.buffer.slice(0, idx)
        this.buffer = this.buffer.slice(idx + 2)
        return line
      }
      await this.waitForData()
    }
  }

  private async readMultiline(): Promise<string[]> {
    const lines: string[] = []
    for (;;) {
      const line = await this.readLine()
      if (line === '.') return lines
      lines.push(line.startsWith('..') ? line.slice(1) : line)
    }
  }

  private async command(line: string, allowError = false): Promise<string> {
    // 统一的协议命令卫生检查，避免 CRLF/NUL 造成命令注入
    if (!line || line.length > MAX_COMMAND_LINE_LENGTH || /[\r\n\0]/.test(line)) {
      throw new Error('POP3 命令包含非法字符或超出长度限制')
    }
    if (!this.socket) throw new Error('POP3 尚未连接')
    this.socket.write(`${line}\r\n`)
    const response = await this.readLine()
    if (!response.startsWith('+OK') && !allowError) throw new Pop3CommandError(response)
    return response
  }

  async connect(): Promise<void> {
    const socket = this.options.security === 'ssl'
      ? tls.connect({ host: this.options.host, port: this.options.port, servername: this.options.host, rejectUnauthorized: true })
      : net.connect({ host: this.options.host, port: this.options.port })
    this.attach(socket)
    await new Promise<void>((resolve, reject) => {
      socket.once(this.options.security === 'ssl' ? 'secureConnect' : 'connect', () => resolve())
      socket.once('error', reject)
    })
    const greeting = await this.readLine()
    if (!greeting.startsWith('+OK')) throw new Pop3CommandError(greeting)
    if (this.options.security === 'starttls') await this.upgradeStartTls()
  }

  private async upgradeStartTls(): Promise<void> {
    await this.command('STLS')
    const plain = this.socket as net.Socket
    plain.removeAllListeners()
    this.buffer = ''
    const secured = tls.connect({ socket: plain, servername: this.options.host, rejectUnauthorized: true })
    this.attach(secured)
    await new Promise<void>((resolve, reject) => {
      secured.once('secureConnect', () => resolve())
      secured.once('error', reject)
    })
  }

  async login(username: string, password: string): Promise<void> {
    const user = assertSafeCredential(username, '用户名')
    const pass = assertSafeCredential(password, '密码')
    // 无 TLS 连接一律拒绝发送账号密码，fail-closed
    if (this.options.security === 'none') {
      throw new Error('未加密连接禁止发送 POP3 凭据，请使用 SSL 或 STARTTLS')
    }
    await this.command(`USER ${user}`)
    await this.command(`PASS ${pass}`)
  }

  async stat(): Promise<{ count: number; size: number }> {
    const response = await this.command('STAT')
    const parts = response.split(/\s+/)
    return { count: Number(parts[1] ?? 0), size: Number(parts[2] ?? 0) }
  }

  async uidl(): Promise<Pop3UidlEntry[] | null> {
    const response = await this.command('UIDL', true)
    if (!response.startsWith('+OK')) return null
    const lines = await this.readMultiline()
    return lines.map((line) => {
      const [index, uid] = line.trim().split(/\s+/)
      return { index: Number(index), uid: uid ?? index }
    })
  }

  async retr(index: number): Promise<Buffer> {
    await this.command(`RETR ${index}`)
    const lines = await this.readMultiline()
    return Buffer.from(`${lines.join('\r\n')}\r\n`, 'utf8')
  }

  async dele(index: number): Promise<void> {
    await this.command(`DELE ${index}`)
  }

  async quit(): Promise<void> {
    if (!this.socket) return
    try {
      await this.command('QUIT')
    } finally {
      this.close()
    }
  }

  close(): void {
    this.socket?.destroy()
    this.socket = undefined
  }
}
