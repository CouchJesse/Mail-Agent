import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { GraphClient } from '../../src/main/adapters/graph/GraphClient'
import { ImapAdapter } from '../../src/main/adapters/imap/ImapAdapter'

interface MockGraph {
  url: string
  requests: Array<{ method: string; url: string; authorization: string | undefined; body: string }>
  close: () => Promise<void>
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let data = ''
    req.on('data', (chunk) => { data += String(chunk) })
    req.on('end', () => resolve(data))
  })
}

function startMockGraph(): Promise<MockGraph> {
  return new Promise((resolve) => {
    const requests: MockGraph['requests'] = []
    let sendAttempts = 0
    const server: Server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      const body = await readBody(req)
      const url = req.url ?? ''
      requests.push({ method: req.method ?? '', url, authorization: req.headers.authorization, body })

      if (req.method === 'GET' && url.startsWith('/v1.0/me/mailFolders?$top')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ value: [
          { id: 'f1', displayName: '收件箱', wellKnownName: 'inbox' },
          { id: 'f2', displayName: '已发送', wellKnownName: 'sentitems' },
        ] }))
        return
      }
      if (req.method === 'GET' && url.startsWith('/v1.0/me/mailFolders/f1/messages/delta')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ value: [{ id: 'gm1' }], '@odata.deltaLink': `http://${req.headers.host}/v1.0/me/mailFolders/f1/messages/delta?token=next` }))
        return
      }
      if (req.method === 'POST' && url === '/v1.0/me/sendMail') {
        sendAttempts += 1
        if (sendAttempts === 1) {
          res.writeHead(429, { 'retry-after': '1' })
          res.end('')
          return
        }
        res.writeHead(202)
        res.end()
        return
      }
      res.writeHead(404)
      res.end('not found')
    })
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      resolve({
        url: `http://127.0.0.1:${port}/v1.0`,
        requests,
        close: () => new Promise<void>((r) => { server.close(() => r()) }),
      })
    })
  })
}

describe('GraphClient against local mock Graph HTTP server', () => {
  let graph: MockGraph
  beforeAll(async () => { graph = await startMockGraph() })
  afterAll(async () => { await graph.close() })

  it('lists folders, reads delta and sends mail with bearer auth and 429 retry', async () => {
    const sleeps: number[] = []
    const client = new GraphClient({
      getAccessToken: async () => 'live-token',
      baseUrl: graph.url,
      sleep: async (ms) => { sleeps.push(ms) },
    })

    const folders = await client.listFolders()
    expect(folders.map((f) => f.role)).toEqual(['inbox', 'sent'])

    const delta = await client.delta('f1')
    expect(delta.messages.map((m) => m.id)).toEqual(['gm1'])
    expect(delta.deltaLink).toContain('token=next')

    await client.sendMail({ subject: '报价单', bodyHtml: '<p>请查收</p>', to: ['wang@example.com'], cc: [] })
    expect(sleeps).toEqual([1000])
    expect(graph.requests.every((r) => r.authorization === 'Bearer live-token')).toBe(true)
    const sent = graph.requests.filter((r) => r.url === '/v1.0/me/sendMail')
    expect(sent).toHaveLength(2)
    expect(JSON.parse(sent[1].body).message.subject).toBe('报价单')
  })
})

const itEnabled = process.env.MAIL_AGENT_IT === '1'

// 真实邮箱协议集成测试：默认跳过，仅在设置 MAIL_AGENT_IT=1 且提供测试账号时运行（不得使用个人真实邮箱）
describe.skipIf(!itEnabled)('IMAP real protocol integration (gated by MAIL_AGENT_IT=1)', () => {
  it('lists folders on the configured test server', async () => {
    const adapter = new ImapAdapter({
      host: process.env.MAIL_AGENT_IT_IMAP_HOST ?? '127.0.0.1',
      port: Number(process.env.MAIL_AGENT_IT_IMAP_PORT ?? 993),
      security: (process.env.MAIL_AGENT_IT_IMAP_SECURITY as 'ssl' | 'starttls' | 'none' | undefined) ?? 'ssl',
      username: process.env.MAIL_AGENT_IT_IMAP_USER ?? '',
      password: process.env.MAIL_AGENT_IT_IMAP_PASS ?? '',
    })
    const folders = await adapter.listFolders()
    expect(folders.some((f) => f.role === 'inbox')).toBe(true)
    await adapter.logout()
  })
})
