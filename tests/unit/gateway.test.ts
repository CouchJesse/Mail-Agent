import http from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AIGateway,
  AiError,
  estimateUsage,
  extractUsage,
  parseJsonLoose,
  type ChatRequest,
} from '../../src/main/services/ai/gateway'

interface MockServer {
  url: string
  requests: Array<{ body: Record<string, unknown>; headers: http.IncomingHttpHeaders }>
  close: () => Promise<void>
}

const servers: MockServer[] = []

async function startServer(
  handler: (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    body: Record<string, unknown>,
    index: number
  ) => void
): Promise<MockServer> {
  const requests: MockServer['requests'] = []
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
    req.on('end', () => {
      let body: Record<string, unknown> = {}
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
      } catch {
        body = {}
      }
      requests.push({ body, headers: req.headers })
      handler(req, res, body, requests.length - 1)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('failed to bind server')
  const mock: MockServer = {
    url: `http://127.0.0.1:${address.port}/v1`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
  servers.push(mock)
  return mock
}

function sseChunk(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`
}

function writeSse(res: http.ServerResponse, chunks: string[], end = true): void {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
  for (const chunk of chunks) res.write(chunk)
  if (end) res.end()
}

function baseRequest(overrides: Partial<ChatRequest> = {}): ChatRequest {
  return {
    baseUrl: 'http://127.0.0.1:1/v1',
    allowLocalGateway: true,
    apiKey: 'test-key',
    model: 'mock-model',
    messages: [{ role: 'user', content: '你好' }],
    ...overrides,
  }
}

async function collect(
  gateway: AIGateway,
  request: ChatRequest
): Promise<{ events: Array<{ type: string; delta?: string }>; result: Awaited<ReturnType<AIGateway['run']>> }> {
  const events: Array<{ type: string; delta?: string }> = []
  const iterator = gateway.chat(request)
  while (true) {
    const next = await iterator.next()
    if (next.done) return { events, result: next.value }
    events.push(next.value)
  }
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()))
})

describe('AIGateway', () => {
  it('流式解析正文增量与 usage', async () => {
    const server = await startServer((_req, res) => {
      writeSse(res, [
        sseChunk({ choices: [{ delta: { content: '你' } }] }),
        sseChunk({ choices: [{ delta: { content: '好' } }] }),
        sseChunk({ choices: [{ delta: {}, finish_reason: 'stop' }] }),
        sseChunk({
          choices: [],
          usage: { prompt_tokens: 12, completion_tokens: 3, completion_tokens_details: { reasoning_tokens: 1 } },
        }),
        'data: [DONE]\n\n',
      ])
    })
    const gateway = new AIGateway()
    const { events, result } = await collect(gateway, baseRequest({ baseUrl: server.url }))
    expect(events.map((event) => event.delta).filter(Boolean)).toEqual(['你', '好'])
    expect(result.text).toBe('你好')
    expect(result.finishReason).toBe('stop')
    expect(result.usage).toMatchObject({ promptTokens: 12, completionTokens: 3, reasoningTokens: 1 })
    expect(result.usage.tokensEstimated).toBe(false)
    expect(server.requests[0].headers.authorization).toBe('Bearer test-key')
    expect(server.requests[0].body.model).toBe('mock-model')
    expect(server.requests[0].body.stream).toBe(true)
  })

  it('JSON 模式非法输出时追加纠正提示并自动重试一次', async () => {
    const server = await startServer((_req, res, body, index) => {
      const content = index === 0 ? '这不是 JSON' : JSON.stringify({ ok: true, answer: 42 })
      writeSse(res, [sseChunk({ choices: [{ delta: { content } }] }), 'data: [DONE]\n\n'])
      void body
    })
    const gateway = new AIGateway()
    const first = { ...baseRequest(), baseUrl: server.url }
    const response = await gateway.chatJson<{ ok: boolean; answer: number }>({
      ...first,
      responseFormat: 'json_object',
      validate: (value) => {
        const data = value as { ok?: unknown; answer?: unknown }
        if (data.ok !== true || typeof data.answer !== 'number') throw new Error('schema mismatch')
        return data as { ok: boolean; answer: number }
      },
    })
    expect(response.value).toEqual({ ok: true, answer: 42 })
    expect(response.retries).toBe(1)
    expect(server.requests).toHaveLength(2)
    const secondMessages = server.requests[1].body.messages as Array<{ role: string; content: string }>
    expect(secondMessages.some((message) => message.role === 'assistant' && message.content === '这不是 JSON')).toBe(true)
    expect(secondMessages[secondMessages.length - 1].content).toContain('JSON')
  })

  it('429 尊重 Retry-After 并重试成功', async () => {
    const delays: number[] = []
    const server = await startServer((_req, res, _body, index) => {
      if (index === 0) {
        res.writeHead(429, { 'retry-after': '1', 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'rate limited' } }))
        return
      }
      writeSse(res, [sseChunk({ choices: [{ delta: { content: 'ok' } }] }), 'data: [DONE]\n\n'])
    })
    const gateway = new AIGateway({
      sleep: async (ms) => {
        delays.push(ms)
      },
    })
    const result = await gateway.run(baseRequest({ baseUrl: server.url }))
    expect(result.text).toBe('ok')
    expect(server.requests).toHaveLength(2)
    expect(delays).toEqual([1000])
  })

  it('5xx 最多重试 2 次并依次等待 1s、3s', async () => {
    const delays: number[] = []
    const server = await startServer((_req, res) => {
      res.writeHead(503, { 'content-type': 'application/json' })
      res.end('{"error":"busy"}')
    })
    const gateway = new AIGateway({
      sleep: async (ms) => {
        delays.push(ms)
      },
    })
    await expect(gateway.run(baseRequest({ baseUrl: server.url }))).rejects.toMatchObject({
      category: 'server',
      status: 503,
    })
    expect(server.requests).toHaveLength(3)
    expect(delays).toEqual([1000, 3000])
  })

  it('401 不重试并分类为 auth', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end('{"error":"bad key"}')
    })
    const gateway = new AIGateway()
    await expect(gateway.run(baseRequest({ baseUrl: server.url }))).rejects.toMatchObject({
      category: 'auth',
      status: 401,
      retryable: false,
    })
    expect(server.requests).toHaveLength(1)
  })

  it('超时按 timeout 分类且首字超时触发重试', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.flushHeaders()
      // 故意不发送任何增量
    })
    const gateway = new AIGateway({ sleep: async () => {} })
    const request = baseRequest({
      baseUrl: server.url,
      timeouts: { connectMs: 500, firstTokenMs: 40, totalMs: 500 },
    })
    await expect(gateway.run(request)).rejects.toMatchObject({ category: 'timeout', retryable: true })
    expect(server.requests).toHaveLength(3)
  })

  it('思考参数返回 400 时剥离参数降级重试一次且不重复发送', async () => {
    const server = await startServer((_req, res, body, index) => {
      if (index === 0) {
        expect((body as Record<string, unknown>).thinking_budget).toBe(2048)
        res.writeHead(400, { 'content-type': 'application/json' })
        res.end('{"error":"unknown field thinking_budget"}')
        return
      }
      expect((body as Record<string, unknown>).thinking_budget).toBeUndefined()
      writeSse(res, [sseChunk({ choices: [{ delta: { content: 'ok' } }] }), 'data: [DONE]\n\n'])
    })
    const gateway = new AIGateway()
    const result = await gateway.run({
      ...baseRequest(),
      baseUrl: server.url,
      thinkingParams: { enable_thinking: true, thinking_budget: 2048 },
      thinkingFallbackNotice: '当前模型不支持思考模式，已降级为普通输出',
    })
    expect(result.text).toBe('ok')
    expect(result.thinkingDegraded).toBe(true)
    expect(result.thinkingNotice).toBeTruthy()
    expect(server.requests).toHaveLength(2)
  })

  it('AbortSignal 立即中止并分类为 cancelled，不重试', async () => {
    let markRequestReceived: () => void = () => undefined
    let endResponse: () => void = () => undefined
    const requestReceived = new Promise<void>((resolve) => {
      markRequestReceived = resolve
    })
    const server = await startServer((_req, res) => {
      markRequestReceived()
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.flushHeaders()
      endResponse = () => {
        if (!res.writableEnded) res.end()
      }
    })
    const controller = new AbortController()
    const gateway = new AIGateway({ sleep: async () => {} })
    // 等请求确实到达服务器后再中止，避免高并发下 15ms 定时器先于请求发出的竞态。
    const runPromise = gateway
      .run(baseRequest({ baseUrl: server.url, signal: controller.signal, timeouts: { firstTokenMs: 5000 } }))
      .catch((error: unknown) => error)
    await requestReceived
    controller.abort()
    const failure = await runPromise
    endResponse()
    expect(failure).toMatchObject({ category: 'cancelled' })
    expect(server.requests).toHaveLength(1)
  })
})

describe('usage 与 JSON 解析纯函数', () => {
  it('缺失 usage 时按字符估算并标记 tokens_estimated', () => {
    const usage = estimateUsage('请总结这封邮件', '这是一段摘要文本', '')
    expect(usage.promptTokens).toBeGreaterThan(0)
    expect(usage.completionTokens).toBeGreaterThan(0)
    expect(usage.tokensEstimated).toBe(true)
  })

  it('缺失 reasoning_tokens 但有思考文本时估算思考 token', () => {
    const usage = extractUsage(
      { prompt_tokens: 10, completion_tokens: 5 },
      '思考过程用了很久',
      '你好',
      '请总结这封邮件'
    )
    expect(usage.reasoningTokens).toBeGreaterThan(0)
    expect(usage.tokensEstimated).toBe(true)
  })

  it('parseJsonLoose 去除代码块并截取首个 JSON', () => {
    expect(parseJsonLoose('```json\n{"a":1}\n```')).toEqual({ a: 1 })
    expect(parseJsonLoose('前缀 {"a":{"b":2}} 后缀')).toEqual({ a: { b: 2 } })
    expect(parseJsonLoose('不是 JSON')).toBeUndefined()
  })

  it('AiError 可序列化分类与重试标记', () => {
    const error = new AiError('busy', { category: 'rate_limit', status: 429, retryable: true, retryAfterMs: 1000 })
    expect(error).toBeInstanceOf(Error)
    expect(error.category).toBe('rate_limit')
    expect(error.retryable).toBe(true)
    expect(error.retryAfterMs).toBe(1000)
  })
})
