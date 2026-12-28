import http from 'node:http'
import { describe, expect, it } from 'vitest'
import { AIGateway } from '../../src/main/services/ai/gateway'

describe('OpenAI SSE 集成', () => {
  it('分别累积 reasoning 与正文，并合并多 chunk 的 tool_calls', async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const events = [
        { choices: [{ delta: { role: 'assistant', reasoning_content: '先看' } }] },
        { choices: [{ delta: { reasoning_content: '邮件内容。' } }] },
        { choices: [{ delta: { content: '好的，' } }] },
        {
          choices: [
            {
              delta: {
                tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'search', arguments: '{"q":' } }],
              },
            },
          ],
        },
        {
          choices: [
            {
              delta: {
                tool_calls: [{ index: 0, function: { arguments: '"报价"}' } }, { index: 1, id: 'call_2', type: 'function', function: { name: 'read', arguments: '{}' } }],
              },
            },
          ],
        },
        { choices: [{ delta: { content: '已找到。' }, finish_reason: 'tool_calls' }] },
        { choices: [], usage: { prompt_tokens: 20, completion_tokens: 10, reasoning_tokens: 4 } },
      ]
      for (const event of events) res.write(`data: ${JSON.stringify(event)}\n\n`)
      res.end('data: [DONE]\n\n')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('failed to bind')
    try {
      const gateway = new AIGateway()
      const iterator = gateway.chat({
        baseUrl: `http://127.0.0.1:${address.port}/v1`,
        allowLocalGateway: true,
        model: 'mock-model',
        messages: [{ role: 'user', content: '找报价邮件' }],
        tools: [
          {
            type: 'function',
            function: { name: 'search', description: '搜索邮件', parameters: { type: 'object', properties: {} } },
          },
        ],
      })
      const events: string[] = []
      let result: Awaited<ReturnType<AIGateway['run']>> | undefined
      while (true) {
        const next = await iterator.next()
        if (next.done) {
          result = next.value
          break
        }
        events.push(`${next.value.type}:${'delta' in next.value ? next.value.delta : ''}`)
      }
      expect(events.filter((event) => event.startsWith('reasoning_delta'))).toHaveLength(2)
      expect(events.filter((event) => event.startsWith('text_delta'))).toHaveLength(2)
      expect(result?.reasoning).toBe('先看邮件内容。')
      expect(result?.text).toBe('好的，已找到。')
      expect(result?.finishReason).toBe('tool_calls')
      expect(result?.toolCalls).toHaveLength(2)
      expect(result?.toolCalls[0]).toMatchObject({ id: 'call_1', function: { name: 'search', arguments: '{"q":"报价"}' } })
      expect(result?.toolCalls[1]).toMatchObject({ id: 'call_2', function: { name: 'read', arguments: '{}' } })
      expect(result?.usage).toMatchObject({ promptTokens: 20, completionTokens: 10, reasoningTokens: 4 })
    } finally {
      server.close()
    }
  })
})
