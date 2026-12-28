import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createServer, type Server } from 'node:net'
import { Pop3Client } from '../../src/main/adapters/pop3/Pop3Client'

interface FakePop3 { port: number; commands: string[]; reset: () => void; close: () => Promise<void> }

function startFakePop3Server(options: { retrPayload?: string } = {}): Promise<FakePop3> {
  return new Promise((resolve) => {
    let commands: string[] = []
    const server: Server = createServer((socket) => {
      socket.write('+OK fake POP3 ready\r\n')
      let buffer = ''
      socket.on('error', () => undefined)
      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8')
        let idx: number
        while ((idx = buffer.indexOf('\r\n')) >= 0) {
          const line = buffer.slice(0, idx)
          buffer = buffer.slice(idx + 2)
          commands.push(line)
          const [cmd, ...rest] = line.split(' ')
          const arg = rest.join(' ')
          if (cmd === 'USER') socket.write('+OK\r\n')
          else if (cmd === 'PASS') socket.write(arg === 'bad' ? '-ERR invalid password\r\n' : '+OK\r\n')
          else if (cmd === 'STAT') socket.write('+OK 2 120\r\n')
          else if (cmd === 'UIDL') socket.write('+OK\r\n1 uid-1\r\n2 uid-2\r\n.\r\n')
          else if (cmd === 'RETR') {
            socket.write(`+OK\r\n${options.retrPayload ?? 'Subject: hi\r\n\r\nhello\r\n..dotline'}\r\n.\r\n`)
          }
          else if (cmd === 'DELE') socket.write('+OK\r\n')
          else if (cmd === 'QUIT') { socket.write('+OK bye\r\n'); socket.end() }
          else socket.write('-ERR unknown\r\n')
        }
      })
    })
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      resolve({
        port,
        commands,
        reset: () => { commands = [] },
        close: () => new Promise<void>((resolveClose) => { server.close(() => resolveClose()) }),
      })
    })
  })
}

describe('Pop3Client over local fake server', () => {
  let server: FakePop3
  beforeEach(async () => { server = await startFakePop3Server() })
  afterEach(async () => { await server.close() })

  it('handles protocol commands without plaintext authentication', async () => {
    const client = new Pop3Client({ host: '127.0.0.1', port: server.port, security: 'none', timeoutMs: 2000 })
    await client.connect()
    expect(await client.stat()).toEqual({ count: 2, size: 120 })
    expect(await client.uidl()).toEqual([{ index: 1, uid: 'uid-1' }, { index: 2, uid: 'uid-2' }])
    const raw = await client.retr(1)
    expect(raw.toString('utf8')).toContain('Subject: hi')
    expect(raw.toString('utf8')).toContain('.dotline')
    expect(raw.toString('utf8')).not.toContain('..dotline')
    await client.dele(1)
    await client.quit()
    expect(server.commands).toEqual(expect.arrayContaining(['STAT', 'UIDL', 'RETR 1', 'DELE 1', 'QUIT']))
    expect(server.commands.some((line) => line.startsWith('USER ') || line.startsWith('PASS '))).toBe(false)
  })

  it('fails closed before writing USER/PASS when security is none', async () => {
    const client = new Pop3Client({ host: '127.0.0.1', port: server.port, security: 'none', timeoutMs: 2000 })
    await client.connect()
    await expect(client.login('u@example.com', 'secret')).rejects.toThrow(/未加密连接/)
    await client.quit()
    expect(server.commands.some((line) => line.startsWith('USER ') || line.startsWith('PASS '))).toBe(false)
  })

  it('rejects CRLF/NUL credential injection before writing any command', async () => {
    const client = new Pop3Client({ host: '127.0.0.1', port: server.port, security: 'none', timeoutMs: 2000 })
    await client.connect()
    await expect(client.login('u@example.com\r\nDELE 1', 'secret')).rejects.toThrow(/控制字符/)
    await expect(client.login('u@example.com', 'secret\r\nRETR 1')).rejects.toThrow(/控制字符/)
    await expect(client.login('u@example.com\0admin', 'secret')).rejects.toThrow(/控制字符/)
    await expect(client.login('u@example.com', 'x'.repeat(600))).rejects.toThrow(/长度超出限制/)
    await client.quit()
    expect(server.commands.some((line) => line.startsWith('USER ') || line.startsWith('PASS ') || line === 'DELE 1' || line === 'RETR 1')).toBe(false)
  })

  it('aborts RETR when the message exceeds the configured byte limit', async () => {
    const bounded = await startFakePop3Server({ retrPayload: 'x'.repeat(4096) })
    const client = new Pop3Client({
      host: '127.0.0.1',
      port: bounded.port,
      security: 'none',
      timeoutMs: 2000,
      maxMessageBytes: 128,
    })
    try {
      await client.connect()
      await expect(client.retr(1)).rejects.toThrow(/超过安全上限/)
      expect(bounded.commands).toContain('RETR 1')
    } finally {
      await bounded.close()
    }
  })
})
