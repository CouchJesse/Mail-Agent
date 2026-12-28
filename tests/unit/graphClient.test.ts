import { describe, it, expect, vi } from 'vitest'
import { GraphClient, GraphHttpError, GraphUrlNotAllowedError, mapGraphRole } from '../../src/main/adapters/graph/GraphClient'
import { AuthExpiredError } from '../../src/shared/errors'

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
}

function createClient(fetchImpl: typeof fetch, sleep = vi.fn(async (_ms: number) => {})) {
  return new GraphClient({ getAccessToken: async () => 'token-1', fetchImpl, sleep })
}

describe('mapGraphRole', () => {
  it('maps well-known graph folder names and falls back to display names', () => {
    expect(mapGraphRole('inbox', '收件箱')).toBe('inbox')
    expect(mapGraphRole('sentitems', 'Sent Items')).toBe('sent')
    expect(mapGraphRole('deleteditems', 'Deleted Items')).toBe('trash')
    expect(mapGraphRole(undefined, '已发送')).toBe('sent')
    expect(mapGraphRole(null, '项目/报价')).toBe('custom')
  })
})

describe('GraphClient', () => {
  it('lists mail folders with mapped roles', async () => {
    const fetchImpl = vi.fn(async () => json({ value: [
      { id: 'f1', displayName: '收件箱', wellKnownName: 'inbox' },
      { id: 'f2', displayName: '已发送', wellKnownName: 'sentitems' },
      { id: 'f3', displayName: '自定义文件夹', wellKnownName: null },
    ] })) as unknown as typeof fetch
    const client = createClient(fetchImpl)
    const folders = await client.listFolders()
    expect(folders).toEqual([
      { id: 'f1', name: '收件箱', role: 'inbox' },
      { id: 'f2', name: '已发送', role: 'sent' },
      { id: 'f3', name: '自定义文件夹', role: 'custom' },
    ])
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(String(url)).toContain('/me/mailFolders?$top=100')
    expect((init as RequestInit).headers).toMatchObject({ Authorization: 'Bearer token-1' })
  })

  it('follows nextLink pages and returns the deltaLink', async () => {
    const calls: string[] = []
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input)
      calls.push(url)
      if (calls.length === 1) return json({ value: [{ id: 'm1' }], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/mailFolders/f1/messages/delta?page=2' })
      return json({ value: [{ id: 'm2' }], '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/me/mailFolders/f1/messages/delta?token=abc' })
    }) as unknown as typeof fetch
    const client = createClient(fetchImpl)
    const result = await client.delta('f1')
    expect(result.messages.map((m) => m.id)).toEqual(['m1', 'm2'])
    expect(result.deltaLink).toBe('https://graph.microsoft.com/v1.0/me/mailFolders/f1/messages/delta?token=abc')
    expect(calls[0]).toContain('/me/mailFolders/f1/messages/delta')
    expect(calls[1]).toContain('page=2')

    calls.length = 0
    await client.delta('f1', 'https://graph.microsoft.com/v1.0/me/mailFolders/f1/messages/delta?token=abc')
    expect(calls[0]).toBe('https://graph.microsoft.com/v1.0/me/mailFolders/f1/messages/delta?token=abc')
  })

  it('sends mail via /me/sendMail with bearer token and json body', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 202 })) as unknown as typeof fetch
    const client = createClient(fetchImpl)
    await client.sendMail({ subject: '报价单', bodyHtml: '<p>请查收</p>', to: ['wang@example.com'], cc: [] })
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(String(url)).toMatch(/\/me\/sendMail$/)
    expect((init as RequestInit).method).toBe('POST')
    const body = JSON.parse(String((init as RequestInit).body))
    expect(body.message).toMatchObject({
      subject: '报价单',
      body: { contentType: 'HTML', content: '<p>请查收</p>' },
      toRecipients: [{ emailAddress: { address: 'wang@example.com' } }],
    })
    expect(body.saveToSentItems).toBe(true)
  })

  it('patches flags and moves messages', async () => {
    const fetchImpl = vi.fn(async () => json({}, 200)) as unknown as typeof fetch
    const client = createClient(fetchImpl)
    await client.patchMessage('m1', { isRead: true, flag: { flagStatus: 'flagged' } })
    await client.moveMessage('m1', 'trash-id')
    const calls = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls
    expect(String(calls[0][0])).toContain('/me/messages/m1')
    expect((calls[0][1] as RequestInit).method).toBe('PATCH')
    expect(JSON.parse(String((calls[0][1] as RequestInit).body))).toEqual({ isRead: true, flag: { flagStatus: 'flagged' } })
    expect(String(calls[1][0])).toContain('/me/messages/m1/move')
    expect(JSON.parse(String((calls[1][1] as RequestInit).body))).toEqual({ destinationId: 'trash-id' })
  })

  it('retries 429 honoring Retry-After and retries 5xx up to twice', async () => {
    const sleep = vi.fn(async (_ms: number) => {})
    const responses = [
      new Response('', { status: 429, headers: { 'retry-after': '2' } }),
      new Response('', { status: 503 }),
      new Response(null, { status: 202 }),
    ]
    const fetchImpl = vi.fn(async () => responses.shift() as Response) as unknown as typeof fetch
    const client = createClient(fetchImpl, sleep)
    await client.sendMail({ subject: 's', bodyHtml: 'b', to: ['a@example.com'], cc: [] })
    expect(fetchImpl).toHaveBeenCalledTimes(3)
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([2000, 2000])
  })

  it('拒绝外域 nextLink 且不携带令牌发起后续请求', async () => {
    const getAccessToken = vi.fn(async () => 'token-1')
    const fetchImpl = vi.fn(async () => json({
      value: [{ id: 'm1' }],
      '@odata.nextLink': 'https://attacker.example/steal?token=1',
    })) as unknown as typeof fetch
    const client = new GraphClient({ getAccessToken, fetchImpl, sleep: vi.fn(async (_ms: number) => {}) })
    await expect(client.delta('f1')).rejects.toBeInstanceOf(GraphUrlNotAllowedError)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(getAccessToken).toHaveBeenCalledTimes(1)
    const [url] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(String(url)).toBe('https://graph.microsoft.com/v1.0/me/mailFolders/f1/messages/delta')
  })

  it('拒绝外域 deltaLink，不返回也不持久化不受信任链接', async () => {
    const fetchImpl = vi.fn(async () => json({
      value: [{ id: 'm1' }],
      '@odata.deltaLink': 'https://attacker.example/v1.0/me/mailFolders/f1/messages/delta?token=abc',
    })) as unknown as typeof fetch
    const client = createClient(fetchImpl)
    await expect(client.delta('f1')).rejects.toBeInstanceOf(GraphUrlNotAllowedError)
  })

  it('拒绝非 https、带凭据、同域外路径及伪造协议地址', () => {
    const client = createClient(vi.fn(async () => json({})) as unknown as typeof fetch)
    expect(() => client.assertAllowedUrl('http://graph.microsoft.com/v1.0/me/mailFolders')).toThrow(GraphUrlNotAllowedError)
    expect(() => client.assertAllowedUrl('https://user:pass@graph.microsoft.com/v1.0/me/mailFolders')).toThrow(GraphUrlNotAllowedError)
    expect(() => client.assertAllowedUrl('https://graph.microsoft.com/beta/me/mailFolders')).toThrow(GraphUrlNotAllowedError)
    expect(() => client.assertAllowedUrl('https://graph.microsoft.com.evil.example/v1.0/me/mailFolders')).toThrow(GraphUrlNotAllowedError)
    expect(() => client.assertAllowedUrl('https://graph.microsoft.com:444/v1.0/me/mailFolders')).toThrow(GraphUrlNotAllowedError)
    expect(() => client.assertAllowedUrl('//attacker.example/steal')).toThrow(GraphUrlNotAllowedError)
    expect(() => client.assertAllowedUrl('file:///C:/Windows/win.ini')).toThrow(GraphUrlNotAllowedError)
    expect(() => client.assertAllowedUrl('/me/mailFolders?$top=100')).not.toThrow()
    expect(client.assertAllowedUrl('/me/mailFolders?$top=100')).toBe('https://graph.microsoft.com/v1.0/me/mailFolders?$top=100')
  })

  it('在发起同步前拒绝持久化的外域 deltaLink 且不请求令牌', async () => {
    const getAccessToken = vi.fn(async () => 'token-1')
    const fetchImpl = vi.fn(async () => json({ value: [] })) as unknown as typeof fetch
    const client = new GraphClient({ getAccessToken, fetchImpl })
    await expect(client.delta('f1', 'https://attacker.example/v1.0/me/mailFolders/f1/messages/delta?token=abc'))
      .rejects.toBeInstanceOf(GraphUrlNotAllowedError)
    expect(getAccessToken).not.toHaveBeenCalled()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('throws GraphHttpError when server errors persist and AuthExpiredError on 401', async () => {
    const failing = vi.fn(async () => new Response('server error', { status: 500 })) as unknown as typeof fetch
    const client = createClient(failing)
    await expect(client.listFolders()).rejects.toBeInstanceOf(GraphHttpError)
    expect(failing).toHaveBeenCalledTimes(3)

    const unauthorized = vi.fn(async () => new Response('unauthorized', { status: 401 })) as unknown as typeof fetch
    const client2 = createClient(unauthorized)
    await expect(client2.listFolders()).rejects.toBeInstanceOf(AuthExpiredError)
  })
})
