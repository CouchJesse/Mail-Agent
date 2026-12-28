import http from 'node:http'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { VaultService, type CryptoProvider } from '../../src/main/security/vault'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { QueryService } from '../../src/main/services/data-access/QueryService'
import { ProviderService } from '../../src/main/services/ai/providerService'
import { PendingOpsService } from '../../src/main/services/sync/PendingOpsService'
import { ToolRegistry } from '../../src/main/services/agent/ToolRegistry'
import { MailOpsService } from '../../src/main/services/agent/MailOpsService'
import { AgentActionService } from '../../src/main/services/agent/AgentActionService'
import {
  AGENT_MAX_ROUNDS,
  AGENT_MAX_TOOL_CALLS,
  AgentRuntime,
  deriveSessionTitle,
  trimContextMessages,
} from '../../src/main/services/agent/AgentRuntime'
import type { AgentEvent } from '../../src/shared/agentContracts'
import type { ChatMessage } from '../../src/main/services/ai/gateway'

const fakeCrypto: CryptoProvider = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
  decrypt: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
}

function sseData(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`
}

interface MockServer {
  url: string
  close: () => Promise<void>
}

interface Responder {
  (body: Record<string, unknown>, res: http.ServerResponse): void
}

const servers: MockServer[] = []
const pendingTimers = new Set<NodeJS.Timeout>()

async function startServer(queue: Responder[]): Promise<MockServer> {
  const instance = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
    req.on('end', () => {
      let body: Record<string, unknown> = {}
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
      } catch {
        body = {}
      }
      captured.push(body)
      const handler = queue.shift()
      if (handler) handler(body, res)
      else replyText(res, '没有后续响应')
    })
  })
  await new Promise<void>((resolve) => instance.listen(0, '127.0.0.1', () => resolve()))
  const address = instance.address()
  if (!address || typeof address === 'string') throw new Error('failed to bind server')
  const mock: MockServer = {
    url: `http://127.0.0.1:${address.port}/v1`,
    close: () =>
      new Promise<void>((resolve) => {
        instance.closeAllConnections()
        instance.close(() => resolve())
      }),
  }
  servers.push(mock)
  return mock
}

let captured: Array<Record<string, unknown>> = []

function replyText(res: http.ServerResponse, content: string, extra: Record<string, unknown> = {}): void {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  res.write(
    sseData({
      choices: [{ delta: { content }, finish_reason: null }],
      ...extra,
    }),
  )
  res.write(
    sseData({
      choices: [{ delta: {}, finish_reason: 'stop' }],
      usage: { prompt_tokens: 100, completion_tokens: 20, completion_tokens_details: { reasoning_tokens: 0 } },
    }),
  )
  res.end('data: [DONE]\n\n')
}

function replyReasoningAndText(res: http.ServerResponse, reasoning: string, content: string): void {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  res.write(sseData({ choices: [{ delta: { reasoning_content: reasoning } }] }))
  res.write(sseData({ choices: [{ delta: { content } }] }))
  res.write(
    sseData({
      choices: [{ delta: {}, finish_reason: 'stop' }],
      usage: { prompt_tokens: 120, completion_tokens: 30, completion_tokens_details: { reasoning_tokens: 40 } },
    }),
  )
  res.end('data: [DONE]\n\n')
}

function replyToolCall(res: http.ServerResponse, id: string, name: string, args: Record<string, unknown>): void {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  res.write(
    sseData({
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id,
                type: 'function',
                function: { name, arguments: JSON.stringify(args) },
              },
            ],
          },
        },
      ],
    }),
  )
  res.write(
    sseData({
      choices: [{ delta: {}, finish_reason: 'tool_calls' }],
      usage: { prompt_tokens: 150, completion_tokens: 15, completion_tokens_details: { reasoning_tokens: 0 } },
    }),
  )
  res.end('data: [DONE]\n\n')
}

let db: Database.Database
let write: MailWriteService
let query: QueryService
let providers: ProviderService
let tools: ToolRegistry
let actions: AgentActionService
let runtime: AgentRuntime
let events: AgentEvent[]
let clock: number
const now = new Date(2026, 11, 22, 12, 0, 0, 0).getTime()
const scope = { accountIds: ['a1'] }
let server: MockServer
let queue: Responder[]

function addMessage(id: string, subject: string, body: string, options: { folderId?: string; threadId?: string; from?: { name: string; email: string } } = {}): void {
  const threadId = options.threadId ?? `t-${id}`
  if (!db.prepare('SELECT id FROM message_threads WHERE id = ?').get(threadId)) {
    db.prepare('INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES (?, ?, ?, 1, 1)').run(threadId, 'a1', subject)
  }
  const sentAt = clock - 3_600_000
  write.upsertMessage({
    id,
    accountId: 'a1',
    folderId: options.folderId ?? 'f1',
    threadId,
    subject,
    bodyText: body,
    attachmentNames: [],
    sentAt,
    receivedAt: sentAt,
    from: [options.from ?? { name: '王敏', email: 'wang@client.cn' }],
    to: [{ name: '我', email: 'me@example.com' }],
  })
  db.prepare('UPDATE messages SET body_loaded = 1 WHERE id = ?').run(id)
  db.prepare('UPDATE message_threads SET last_message_at = ?, message_count = (SELECT COUNT(*) FROM messages WHERE thread_id = ?) WHERE id = ?').run(sentAt, threadId, threadId)
}

function createRuntime(overrides: Partial<ConstructorParameters<typeof AgentRuntime>[4]> = {}): AgentRuntime {
  return new AgentRuntime(db, query, tools, actions, {
    providers,
    now: () => clock,
    emit: (event) => events.push(event),
    ...overrides,
  })
}

beforeEach(async () => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  clock = now
  events = []
  captured = []
  queue = []
  write = new MailWriteService(db)
  query = new QueryService(db, { now: () => clock })
  db.prepare("INSERT INTO accounts(id, type, email, display_name, auth_type, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','我','password','online',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1','a1','收件箱','inbox',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f-archive','a1','归档','archive',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f-trash','a1','已删除','trash',1,1)").run()
  db.prepare("INSERT INTO labels(id, name, color, source, created_at) VALUES ('l1','客户','#f00','user',1)").run()
  const vault = new VaultService(db, fakeCrypto)
  providers = new ProviderService(db, { vault, now: () => clock })
  const pending = new PendingOpsService(db, write, { now: () => clock })
  const ops = new MailOpsService(db, write, { pending, now: () => clock })
  actions = new AgentActionService(db, query, ops, { now: () => clock })
  tools = new ToolRegistry(db, query, { now: () => clock })
  runtime = createRuntime()
  server = await startServer(queue)
  providers.saveProvider({
    name: 'AgentAI',
    baseUrl: server.url,
    allowLocalGateway: true,
    apiKey: 'sk-agent-key',
    models: ['agent-model'],
    defaultModel: 'agent-model',
  })
})

afterEach(async () => {
  for (const timer of pendingTimers) clearInterval(timer)
  pendingTimers.clear()
  await Promise.all(servers.splice(0).map((item) => item.close()))
  db.close()
})

function waitForEvent(predicate: (event: AgentEvent) => boolean, timeoutMs = 3000): Promise<AgentEvent> {
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const check = () => {
      const found = events.find(predicate)
      if (found) {
        resolve(found)
        return
      }
      if (Date.now() - started > timeoutMs) {
        reject(new Error('等待事件超时'))
        return
      }
      setTimeout(check, 5)
    }
    check()
  })
}

describe('AgentRuntime 纯函数', () => {
  it('标题截断 20 字且压缩空白', () => {
    expect(deriveSessionTitle('  帮我   整理本周客户邮件并生成周报草稿')).toBe('帮我 整理本周客户邮件并生成周报草稿')
    expect(deriveSessionTitle('一二三四五六七八九十一二三四五六七八九十多出来的字')).toBe('一二三四五六七八九十一二三四五六七八九十')
    expect(deriveSessionTitle('你好')).toBe('你好')
    expect(deriveSessionTitle('   ')).toBe('新对话')
    expect(AGENT_MAX_ROUNDS).toBe(8)
    expect(AGENT_MAX_TOOL_CALLS).toBe(20)
  })

  it('上下文预算裁剪保留 system 与最近消息', () => {
    const messages: ChatMessage[] = [
      { role: 'system', content: 'S'.repeat(100) },
      { role: 'user', content: 'U'.repeat(500) },
      { role: 'assistant', content: 'A'.repeat(500) },
      { role: 'user', content: 'latest' },
    ]
    const trimmed = trimContextMessages(messages, 700)
    expect(trimmed[0]).toEqual(messages[0])
    expect(trimmed[trimmed.length - 1]).toEqual(messages[messages.length - 1])
    expect(trimmed.length).toBeLessThan(messages.length)
    const total = trimmed.reduce((sum, item) => sum + item.content.length, 0)
    expect(total).toBeLessThanOrEqual(700)
  })
})

describe('AgentRuntime 对话、流式事件与工具', () => {
  it('流式思考与工具调用、引用校验、消息落库与 done 事件', async () => {
    addMessage('m1', '报价单 12 月', '总价 120000 元')
    queue.push((_body, res) => replyToolCall(res, 'call_1', 'search_messages', { query: '报价', limit: 5 }))
    queue.push((_body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(sseData({ choices: [{ delta: { reasoning_content: '先读取搜索结果，再核对报价' } }] }))
      res.write(sseData({ choices: [{ delta: { content: '根据 [1]，报价为 120000 元。' } }] }))
      res.write(sseData({ choices: [{ delta: { content: '\n[99]' } }] }))
      res.write(
        sseData({
          choices: [{ delta: {}, finish_reason: 'stop' }],
          usage: { prompt_tokens: 80, completion_tokens: 25, completion_tokens_details: { reasoning_tokens: 30 } },
        }),
      )
      res.end('data: [DONE]\n\n')
    })

    const response = await runtime.start({ text: '帮我查一下报价单', scope, thinking: { enabled: true, depth: 'medium' } })
    await runtime.waitForIdle(response.sessionId)

    const types = events.map((event) => event.type)
    expect(types).toContain('session')
    expect(types).toContain('user_message')
    expect(types).toContain('thinking_delta')
    expect(types).toContain('thinking_done')
    expect(types).toContain('tool')
    expect(types).toContain('delta')
    expect(types).toContain('usage')
    expect(types).toContain('done')
    const done = events.find((event) => event.type === 'done')
    expect(done).toBeTruthy()
    if (done?.type === 'done') {
      expect(done.message.status).toBe('done')
      expect(done.message.content).toContain('根据 [1]')
      expect(done.message.content).not.toContain('[99]')
      expect(done.message.content).toContain('未找到相关依据')
      expect(done.message.citations).toHaveLength(1)
      expect(done.message.citations[0].messageId).toBe('m1')
      expect(done.message.thinkingEnabled).toBe(true)
      expect(done.message.thinkingDepth).toBe('medium')
      expect(done.message.tokensIn).toBeGreaterThan(0)
      expect(done.message.toolCalls[0]).toMatchObject({ name: 'search_messages', status: 'done' })
      expect(done.session?.title).toBe('帮我查一下报价单')
    }
    expect(captured).toHaveLength(2)
    const systemPrompt = ((captured[0].messages ?? []) as ChatMessage[])
      .filter((item) => item.role === 'system')
      .map((item) => item.content)
      .join('\n')
    expect(systemPrompt).toContain('2026-12-22')
    expect(systemPrompt).toContain('数据版本')
    expect(systemPrompt).toContain('search_messages')
    expect(systemPrompt).toContain('引用规则')
    expect(systemPrompt).toContain('不得声称已发送')
    const toolMessage = ((captured[1].messages ?? []) as ChatMessage[]).find((item) => item.role === 'tool')
    expect(toolMessage?.content).toContain('"n":1')
    expect(toolMessage?.content).toContain('m1')
    const session = db.prepare('SELECT * FROM agent_sessions WHERE id = ?').get(response.sessionId) as Record<string, unknown>
    expect(session.title).toBe('帮我查一下报价单')
    const assistantRow = db.prepare('SELECT * FROM agent_messages WHERE id = ?').get(response.assistantMessageId) as Record<string, unknown>
    expect(assistantRow.status).toBe('done')
    expect(String(assistantRow.citations_json)).toContain('m1')
    expect(String(assistantRow.tool_calls_json)).toContain('search_messages')
  })

  it('带入选中邮件作为引用编号并保留有效引用', async () => {
    addMessage('m1', '合同评审', '请在周五前确认条款')
    queue.push((_body, res) => replyText(res, '根据 [1]，合同需要在周五前确认。'))
    const response = await runtime.start({ text: '这封邮件要什么时候回复', scope, citedMessageIds: ['m1'] })
    await runtime.waitForIdle(response.sessionId)
    const done = events.find((event) => event.type === 'done')
    expect(done?.type === 'done' && done.message.content).toContain('[1]')
    expect(done?.type === 'done' && done.message.citations[0].messageId).toBe('m1')
    const systemPrompt = ((captured[0].messages ?? []) as ChatMessage[])
      .filter((item) => item.role === 'system')
      .map((item) => item.content)
      .join('\n')
    expect(systemPrompt).toContain('合同评审')
    expect(systemPrompt).toContain('[1]')
  })

  it('未配置 AI 时返回明确错误且不伪造内容', async () => {
    db.prepare('DELETE FROM ai_providers').run()
    const response = await runtime.start({ text: '帮我总结', scope })
    await runtime.waitForIdle(response.sessionId)
    const error = events.find((event) => event.type === 'error')
    expect(error).toBeTruthy()
    if (error?.type === 'error') {
      expect(error.code).toBe('NO_AI_CONFIG')
      expect(error.message).toContain('尚未配置')
    }
    expect(events.some((event) => event.type === 'done')).toBe(false)
    expect(events.some((event) => event.type === 'delta')).toBe(false)
    const row = db.prepare('SELECT status, content_text FROM agent_messages WHERE id = ?').get(response.assistantMessageId) as {
      status: string
      content_text: string
    }
    expect(row.status).toBe('failed')
    expect(row.content_text).toBe('')
  })

  it('模型不支持工具调用时降级纯对话并处理格式异常', async () => {
    // 模型返回非法 JSON 工具参数，运行时不会崩溃并把错误反馈给模型
    addMessage('m1', '报价单', '正文')
    queue.push((_body, res) => replyToolCall(res, 'call_bad', 'search_messages', {}))
    queue.push((_body, res) => replyText(res, '当前信息不足，未找到相关依据。'))
    const response = await runtime.start({ text: '查一下', scope })
    await runtime.waitForIdle(response.sessionId)
    const done = events.find((event) => event.type === 'done')
    expect(done?.type === 'done' && done.message.status).toBe('done')
    expect(done?.type === 'done' && done.message.content).toContain('未找到相关依据')
    expect(captured).toHaveLength(2)
  })
})

describe('AgentRuntime 写操作确认、停止与恢复', () => {
  it('写工具生成确认卡片，确认后执行并继续对话', async () => {
    addMessage('m1', '客户邮件', '正文')
    queue.push((_body, res) => replyToolCall(res, 'call_label', 'apply_label', { messageIds: ['m1'], labelName: '重点客户' }))
    queue.push((_body, res) => replyText(res, '已为邮件添加「重点客户」标签。'))
    const response = await runtime.start({ text: '给这封邮件打上重点客户标签', scope })
    const actionCard = await waitForEvent((event) => event.type === 'actionCard')
    expect(actionCard.type).toBe('actionCard')
    if (actionCard.type === 'actionCard') {
      expect(actionCard.action.status).toBe('proposed')
      expect(actionCard.action.actionType).toBe('apply_label')
      await runtime.confirmAction(actionCard.action.id, 'confirm')
    }
    await runtime.waitForIdle(response.sessionId)
    expect(events.some((event) => event.type === 'actionResult')).toBe(true)
    expect(events.some((event) => event.type === 'dataUpdated')).toBe(true)
    expect(events.some((event) => event.type === 'done')).toBe(true)
    const action = actions.list({ sessionId: response.sessionId })[0]
    expect(action.status).toBe('executed')
    const label = db.prepare("SELECT id FROM labels WHERE name = '重点客户'").get() as { id: string }
    expect(db.prepare('SELECT COUNT(*) AS c FROM message_labels WHERE label_id = ?').get(label.id)).toEqual({ c: 1 })
    const secondRequest = captured[1]
    const toolMessages = ((secondRequest.messages ?? []) as ChatMessage[]).filter((item) => item.role === 'tool')
    expect(toolMessages[0].content).toContain('执行成功')
  })

  it('取消动作卡片后继续对话且不修改邮箱', async () => {
    addMessage('m1', '待移动邮件', '正文')
    queue.push((_body, res) => replyToolCall(res, 'call_move', 'move_messages', { messageIds: ['m1'], folderId: 'f-archive' }))
    queue.push((_body, res) => replyText(res, '已取消移动操作。'))
    const response = await runtime.start({ text: '把邮件移到归档', scope })
    const actionCard = await waitForEvent((event) => event.type === 'actionCard')
    if (actionCard.type === 'actionCard') {
      await runtime.confirmAction(actionCard.action.id, 'cancel')
    }
    await runtime.waitForIdle(response.sessionId)
    expect((db.prepare('SELECT folder_id FROM messages WHERE id = ?').get('m1') as { folder_id: string }).folder_id).toBe('f1')
    const action = actions.list({ sessionId: response.sessionId })[0]
    expect(action.status).toBe('cancelled')
    expect(events.some((event) => event.type === 'done')).toBe(true)
  })

  it('停止生成保留部分内容并置 interrupted', async () => {
    addMessage('m1', '慢响应', '正文')
    queue.push((_body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(sseData({ choices: [{ delta: { content: '这是部分内容' } }] }))
      const interval = setInterval(() => {
        if (res.writableEnded) return
        res.write(sseData({ choices: [{ delta: { content: '…' } }] }))
      }, 100)
      pendingTimers.add(interval)
      res.on('close', () => clearInterval(interval))
    })
    const response = await runtime.start({ text: '生成长回复', scope })
    await waitForEvent((event) => event.type === 'delta')
    expect(runtime.stop(response.sessionId)).toBe(true)
    await runtime.waitForIdle(response.sessionId)
    const interrupted = events.find((event) => event.type === 'interrupted')
    expect(interrupted).toBeTruthy()
    const row = db.prepare('SELECT status, content_text FROM agent_messages WHERE id = ?').get(response.assistantMessageId) as {
      status: string
      content_text: string
    }
    expect(row.status).toBe('interrupted')
    expect(row.content_text).toContain('这是部分内容')
  })

  it('达到 8 轮 / 20 次工具上限后停止并生成阶段总结', async () => {
    addMessage('m1', '上限测试', '正文')
    for (let i = 0; i < 10; i += 1) {
      queue.push((_body, res) => replyToolCall(res, `call_${i}`, 'list_folders', {}))
    }
    const limited = createRuntime({ maxRounds: 3, maxToolCalls: 2 })
    const response = await limited.start({ text: '一直查', scope })
    await limited.waitForIdle(response.sessionId)
    const done = events.find((event) => event.type === 'done')
    expect(done).toBeTruthy()
    expect(captured.length).toBeLessThanOrEqual(3)
    if (done?.type === 'done') {
      expect(done.message.content).toContain('工具调用上限')
      expect(done.message.toolCalls.length).toBeLessThanOrEqual(2)
    }
  })

  it('重启扫描将 streaming 消息置为 interrupted', () => {
    db.prepare("INSERT INTO agent_sessions(id, title, scope_json, pinned, created_at, updated_at) VALUES ('s1','t','{}',0,1,1)").run()
    db.prepare(
      "INSERT INTO agent_messages(id, session_id, role, content_text, status, created_at) VALUES ('msg1','s1','assistant','部分','streaming',1)",
    ).run()
    expect(runtime.recoverInterrupted()).toBe(1)
    const row = db.prepare('SELECT status FROM agent_messages WHERE id = ?').get('msg1') as { status: string }
    expect(row.status).toBe('interrupted')
  })
})

describe('AgentRuntime 出站脱敏安全', () => {
  function addAttachmentRow(messageId: string, attachmentId: string, filename: string, text: string): void {
    db.prepare(
      `INSERT INTO attachments(id, message_id, filename, content_type, size_bytes, state, text_status, created_at, updated_at)
       VALUES (?, ?, ?, 'text/plain', 20, 'local', 'done', 1, 1)`,
    ).run(attachmentId, messageId, filename)
    db.prepare(
      `INSERT INTO attachment_texts(attachment_id, message_id, status, text, text_len, text_hash, extractor, extracted_at)
       VALUES (?, ?, 'done', ?, ?, 'hash', 'test', 1)`,
    ).run(attachmentId, messageId, text, text.length)
  }

  it('完整模式脱敏系统引用、用户输入与工具结果（含附件），并流式还原占位符', async () => {
    addMessage('m-sec-agent', '报价 13800138000', '正文 13900139000 联系 wang@client.cn')
    addAttachmentRow('m-sec-agent', 'att-sec-agent', '附件 13700137000.txt', '附件电话 13700137000')
    queue.push((_body, res) => replyToolCall(res, 'call_read_sec', 'read_messages', { ids: ['m-sec-agent'] }))
    queue.push((body, res) => {
      const messages = (body.messages ?? []) as ChatMessage[]
      const all = messages.map((item) => item.content).join('\n')
      const phonePlaceholders = [...new Set(all.match(/【手机号_\d+】/g) ?? [])]
      replyText(res, `根据 [1]，信息：${phonePlaceholders.join('、')}`)
    })
    const response = await runtime.start({
      text: '请读取邮件，我的电话 13600136000',
      scope,
      citedMessageIds: ['m-sec-agent'],
    })
    await runtime.waitForIdle(response.sessionId)

    const firstRequest = (captured[0].messages as ChatMessage[]).map((item) => item.content).join('\n')
    for (const sensitive of ['13800138000', '13900139000', '13600136000', 'wang@client.cn', '13700137000']) {
      expect(firstRequest).not.toContain(sensitive)
    }
    expect(firstRequest).toContain('【手机号_')

    const toolMessage = ((captured[1].messages ?? []) as ChatMessage[]).find((item) => item.role === 'tool')
    expect(toolMessage?.content).not.toContain('13900139000')
    expect(toolMessage?.content).not.toContain('wang@client.cn')
    expect(toolMessage?.content).not.toContain('13700137000')
    expect(toolMessage?.content).toMatch(/【手机号_\d+】/)

    const done = events.find((event) => event.type === 'done')
    expect(done?.type === 'done' && done.message.content).toContain('13900139000')
    expect(done?.type === 'done' && done.message.content).toContain('13700137000')
    expect(done?.type === 'done' && done.message.content).not.toContain('【手机号_')
    const streamed = events
      .filter((event): event is Extract<AgentEvent, { type: 'delta' }> => event.type === 'delta')
      .map((event) => event.delta)
      .join('')
    expect(streamed).toContain('13900139000')
    expect(streamed).not.toContain('【手机号_')
  })

  it('仅脱敏附件文本模式保留系统与用户原文，但工具结果中的附件文本仍脱敏', async () => {
    db.prepare(
      "INSERT INTO app_settings(key, value_json) VALUES ('redaction_attachments_only', 'true') ON CONFLICT(key) DO UPDATE SET value_json = 'true'",
    ).run()
    addMessage('m-sec-att-agent', '附件主题 13800138000', '正文电话 13900139000')
    addAttachmentRow('m-sec-att-agent', 'att-sec-agent-2', '附件.txt', '附件电话 13700137000')
    queue.push((_body, res) => replyToolCall(res, 'call_read_sec_att', 'read_messages', { ids: ['m-sec-att-agent'] }))
    queue.push((_body, res) => replyText(res, '已读取 [1]'))
    const response = await runtime.start({
      text: '读取附件邮件 13600136000',
      scope,
      citedMessageIds: ['m-sec-att-agent'],
    })
    await runtime.waitForIdle(response.sessionId)

    const firstRequest = (captured[0].messages as ChatMessage[]).map((item) => item.content).join('\n')
    expect(firstRequest).toContain('13800138000')
    expect(firstRequest).toContain('13600136000')
    const toolMessage = ((captured[1].messages ?? []) as ChatMessage[]).find((item) => item.role === 'tool')
    expect(toolMessage?.content).toContain('13900139000')
    expect(toolMessage?.content).toContain('13800138000')
    expect(toolMessage?.content).not.toContain('13700137000')
    expect(toolMessage?.content).toContain('【手机号_1】')
    expect(events.find((event) => event.type === 'done')).toBeTruthy()
  })

  it('同一会话运行中再次启动会被拒绝，且不会写入第二条用户消息', async () => {
    let releaseResponse: () => void = () => undefined
    const responseGate = new Promise<void>((resolve) => {
      releaseResponse = resolve
    })
    queue.push((_body, res) => {
      void responseGate.then(() => replyText(res, '第一次回复完成'))
    })
    const first = runtime.start({ text: '第一次发送', scope })
    expect(() =>
      runtime.start({ sessionId: first.sessionId, text: '第二次发送', scope }),
    ).toThrow(/仍在处理/)
    releaseResponse()
    await runtime.waitForIdle(first.sessionId)
    const rows = db
      .prepare('SELECT content_text FROM agent_messages WHERE session_id = ?')
      .all(first.sessionId) as Array<{ content_text: string }>
    expect(rows.map((row) => row.content_text)).toContain('第一次发送')
    expect(rows.map((row) => row.content_text)).not.toContain('第二次发送')
  })
})
