import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createServer, type Server } from 'node:net'
import { SmtpSender } from '../../src/main/adapters/smtp/SmtpSender'
import { classifySendError } from '../../src/main/services/send/SendErrorClassifier'

interface FakeSmtp { port: number; messages: string[]; close: () => Promise<void> }

function startFakeSmtpServer(options: { rejectRecipient?: boolean } = {}): Promise<FakeSmtp> {
  return new Promise((resolve) => {
    const messages: string[] = []
    const server: Server = createServer((socket) => {
      socket.write('220 fake-smtp ready\r\n')
      let buffer = ''
      let inData = false
      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8')
        for (;;) {
          if (inData) {
            const endIdx = buffer.indexOf('\r\n.\r\n')
            if (endIdx === -1) return
            messages.push(buffer.slice(0, endIdx))
            buffer = buffer.slice(endIdx + 5)
            inData = false
            socket.write('250 OK id=12345\r\n')
            continue
          }
          const idx = buffer.indexOf('\r\n')
          if (idx === -1) return
          const line = buffer.slice(0, idx)
          buffer = buffer.slice(idx + 2)
          const cmd = line.split(' ')[0].toUpperCase()
          if (cmd === 'EHLO' || cmd === 'HELO') socket.write('250-fake-smtp\r\n250 OK\r\n')
          else if (cmd === 'MAIL') socket.write('250 OK\r\n')
          else if (cmd === 'RCPT') socket.write(options.rejectRecipient ? '550 5.1.1 Mailbox unavailable\r\n' : '250 OK\r\n')
          else if (cmd === 'DATA') {
            inData = true
            socket.write('354 End data with <CR><LF>.<CR><LF>\r\n')
          } else if (cmd === 'QUIT') {
            socket.write('221 Bye\r\n')
            socket.end()
          } else socket.write('250 OK\r\n')
        }
      })
    })
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      resolve({ port, messages, close: () => new Promise<void>((r) => { server.close(() => r()) }) })
    })
  })
}

const draft = { subject: '报价单', bodyText: '请查收报价', bodyHtml: '<p>请查收报价</p>', to: ['wang@example.com'], cc: [] }

describe('SmtpSender over local fake server', () => {
  let server: FakeSmtp
  beforeAll(async () => { server = await startFakeSmtpServer() })
  afterAll(async () => { await server.close() })

  it('delivers a message and returns the server message id', async () => {
    const sender = new SmtpSender({ config: { host: '127.0.0.1', port: server.port, security: 'none', timeoutMs: 2000 }, from: 'me@example.com' })
    const info = await sender.send(draft)
    expect(info.messageId).toMatch(/@/)
    expect(server.messages).toHaveLength(1)
    expect(server.messages[0]).toContain('To: wang@example.com')
    expect(server.messages[0]).toContain('From: me@example.com')
  })

  it('STARTTLS 服务器不支持时不降级明文发送', async () => {
    const before = server.messages.length
    const sender = new SmtpSender({
      config: { host: '127.0.0.1', port: server.port, security: 'starttls', timeoutMs: 2000 },
      from: 'me@example.com',
    })
    await expect(sender.send(draft)).rejects.toThrow()
    expect(server.messages).toHaveLength(before)
  })

  it('拒绝在未加密连接上使用账号密码认证', async () => {
    const sender = new SmtpSender({
      config: {
        host: '127.0.0.1',
        port: server.port,
        security: 'none',
        auth: { username: 'u@example.com', password: 'secret' },
        timeoutMs: 1000,
      },
      from: 'me@example.com',
    })
    await expect(sender.send(draft)).rejects.toThrow(/禁止在未加密连接上传输账号密码/)
  })
})

describe('SmtpSender rejection classification', () => {
  let server: FakeSmtp
  beforeAll(async () => { server = await startFakeSmtpServer({ rejectRecipient: true }) })
  afterAll(async () => { await server.close() })

  it('classifies rejected recipient as permanent', async () => {
    const sender = new SmtpSender({ config: { host: '127.0.0.1', port: server.port, security: 'none', timeoutMs: 2000 }, from: 'me@example.com' })
    let caught: unknown
    try {
      await sender.send(draft)
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(Error)
    expect(classifySendError(caught)).toBe('permanent')
  })
})
