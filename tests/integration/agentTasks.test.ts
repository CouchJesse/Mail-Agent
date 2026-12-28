import http from 'node:http'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { VaultService, type CryptoProvider } from '../../src/main/security/vault'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { QueryService } from '../../src/main/services/data-access/QueryService'
import { estimateScopeCount } from '../../src/main/services/data-access/ScopeGuard'
import { ProviderService } from '../../src/main/services/ai/providerService'
import { PendingOpsService } from '../../src/main/services/sync/PendingOpsService'
import {
  ToolRegistry,
  type DraftToolService,
  type ReportToolService,
  type SummaryToolService,
} from '../../src/main/services/agent/ToolRegistry'
import { MailOpsService } from '../../src/main/services/agent/MailOpsService'
import { AgentActionService } from '../../src/main/services/agent/AgentActionService'
import { AgentRuntime } from '../../src/main/services/agent/AgentRuntime'
import { AggregationService } from '../../src/main/services/AggregationService'
import { REPORT_HEADINGS, ReportService } from '../../src/main/services/ReportService'
import { shouldShowScopeWarning } from '../../src/renderer/lib/agentView'
import type { AgentEvent } from '../../src/shared/agentContracts'

const fakeCrypto: CryptoProvider = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
  decrypt: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
}

function sseData(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`
}

function sseText(res: http.ServerResponse, text: string): void {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  res.write(sseData({ choices: [{ delta: { content: text } }] }))
  res.write(sseData({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 20, completion_tokens: 8 } }))
  res.end('data: [DONE]\n\n')
}

function sseToolCalls(res: http.ServerResponse, calls: Array<{ name: string; args: unknown }>): void {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  res.write(
    sseData({
      choices: [
        {
          delta: {
            tool_calls: calls.map((call, index) => ({
              index,
              id: `call_${index}_${call.name}`,
              type: 'function',
              function: { name: call.name, arguments: JSON.stringify(call.args) },
            })),
          },
        },
      ],
    }),
  )
  res.write(sseData({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }))
  res.end('data: [DONE]\n\n')
}

function answerReportRequest(body: Record<string, unknown>, res: http.ServerResponse): void {
  const messages = Array.isArray(body.messages) ? (body.messages as Array<{ role?: string; content?: string }>) : []
  const system = messages.find((item) => item.role === 'system')?.content ?? ''
  const user = messages[messages.length - 1]?.content ?? ''
  const isOutline = body.response_format !== undefined || user.includes('给出要点大纲')
  if (isOutline) {
    const type = system.includes('正在生成周报') ? 'weekly' : system.includes('正在生成日报') ? 'daily' : 'event'
    const content = JSON.stringify({
      sections: REPORT_HEADINGS[type].map((heading) => ({ heading, keyPoints: ['依据邮件整理'] })),
    })
    sseText(res, content)
    return
  }
  sseText(res, '依据 [1] 整理：客户关注报价与交付周期。')
}

function finishedToolEvents(name: string): Array<Extract<AgentEvent, { type: 'tool' }>> {
  return events.filter(
    (event): event is Extract<AgentEvent, { type: 'tool' }> =>
      event.type === 'tool' && event.tool.name === name && event.tool.status !== 'running',
  )
}

function lastToolEvent(name: string): Extract<AgentEvent, { type: 'tool' }> | undefined {
  return finishedToolEvents(name).at(-1)
}

function waitForCard(index = 0): Promise<Extract<AgentEvent, { type: 'actionCard' }>['action']> {
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const timer = setInterval(() => {
      const cards = events.filter((event) => event.type === 'actionCard')
      const found = cards[index]
      if (found && found.type === 'actionCard') {
        clearInterval(timer)
        resolve(found.action)
        return
      }
      if (Date.now() - started > 4000) {
        clearInterval(timer)
        reject(new Error(`等待确认卡片超时：#${index}`))
      }
    }, 5)
  })
}

let db: Database.Database
let events: AgentEvent[]
let server: http.Server
let serverUrl: string
let requests: Array<Record<string, unknown>>
let responder: (body: Record<string, unknown>, res: http.ServerResponse) => void
let runtime: AgentRuntime
let actions: AgentActionService
let write: MailWriteService
let reports: ReportService
let aggregation: AggregationService
let draftCalls: Array<Record<string, unknown>>
let summaryCalls: Array<Record<string, unknown>>
let semanticCalls: Array<Record<string, unknown>>
let semanticIds: string[]
const now = new Date(2026, 11, 22, 12, 0, 0, 0).getTime()

interface SeedOptions {
  accountId?: string
  folderId?: string
  threadId?: string
  sentAt?: number
  attachments?: Array<{ id: string; filename: string; text: string }>
}

let seedUidCounter = 1

function seedMessage(
  id: string,
  subject: string,
  body: string,
  from = { name: '王敏', email: 'wang@client.cn' },
  options: SeedOptions = {},
): void {
  const accountId = options.accountId ?? 'a1'
  const folderId = options.folderId ?? 'f1'
  const threadId = options.threadId ?? `t-${id}`
  const sentAt = options.sentAt ?? now - 3_600_000
  if (!db.prepare('SELECT id FROM message_threads WHERE id = ?').get(threadId)) {
    db.prepare('INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES (?, ?, ?, 1, 1)').run(
      threadId,
      accountId,
      subject,
    )
  }
  write.upsertMessage({
    id,
    accountId,
    folderId,
    threadId,
    subject,
    bodyText: body,
    attachmentNames: (options.attachments ?? []).map((item) => item.filename),
    sentAt,
    receivedAt: sentAt,
    from: [from],
    to: [{ name: '我', email: 'me@example.com' }],
    // 已同步邮件具备服务端身份，保证“删除/移动”会进入云端回写队列
    remoteId: String(700 + seedUidCounter),
    uid: 700 + seedUidCounter,
  })
  seedUidCounter += 1
  db.prepare('UPDATE messages SET body_loaded = 1 WHERE id = ?').run(id)
  db.prepare(
    'UPDATE message_threads SET last_message_at = ?, message_count = (SELECT COUNT(*) FROM messages WHERE thread_id = ?) WHERE id = ?',
  ).run(sentAt, threadId, threadId)
  for (const attachment of options.attachments ?? []) {
    db.prepare(
      `INSERT INTO attachments(id, message_id, filename, content_type, size_bytes, state, text_status, created_at, updated_at)
       VALUES (?, ?, ?, 'text/plain', ?, 'local', 'done', ?, ?)`,
    ).run(attachment.id, id, attachment.filename, Buffer.byteLength(attachment.text, 'utf8'), now, now)
    db.prepare(
      `INSERT INTO attachment_texts(attachment_id, message_id, status, text, text_len, extracted_at)
       VALUES (?, ?, 'done', ?, ?, ?)`,
    ).run(attachment.id, id, attachment.text, attachment.text.length, now)
  }
}

beforeEach(async () => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  events = []
  requests = []
  draftCalls = []
  summaryCalls = []
  semanticCalls = []
  semanticIds = []
  write = new MailWriteService(db)
  const semantic = {
    search: async (input: Record<string, unknown>) => {
      semanticCalls.push(input)
      return {
        items: semanticIds.map((id) => ({ id, score: 0.93, matchedIn: ['body', 'attachment'] })),
        total: semanticIds.length,
        fallback: false,
        intent: null,
        cacheHit: false,
        mode: 'semantic',
      }
    },
  }
  const query = new QueryService(db, { now: () => now, semantic: semantic as never })
  db.prepare(
    "INSERT INTO accounts(id, type, email, display_name, auth_type, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','我','password','online',1,1)",
  ).run()
  db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f1','a1','INBOX','收件箱','inbox',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f-archive','a1','Archive','归档','archive',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f-trash','a1','Trash','已删除','trash',1,1)").run()
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
      requests.push(body)
      responder(body, res)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('bind failed')
  serverUrl = `http://127.0.0.1:${address.port}/v1`
  const vault = new VaultService(db, fakeCrypto)
  const providers = new ProviderService(db, { vault, now: () => now })
  providers.saveProvider({
    name: 'AgentAI',
    baseUrl: serverUrl,
    apiKey: 'sk-test',
    models: ['agent-model'],
    defaultModel: 'agent-model',
    allowLocalGateway: true,
  })
  const pending = new PendingOpsService(db, write, { now: () => now })
  const ops = new MailOpsService(db, write, { pending, now: () => now })
  actions = new AgentActionService(db, query, ops, { now: () => now })
  aggregation = new AggregationService(db, query, { now: () => now })
  reports = new ReportService(db, query, { providers, now: () => now })
  const reportsTool: ReportToolService = {
    generate: (input) => reports.generate(input) as unknown as Promise<Record<string, unknown>>,
  }
  const draft: DraftToolService = {
    generateReply: async (input) => {
      draftCalls.push({ mode: 'reply', ...input })
      return { subject: 'Re: 客户报价', body: '您好，报价与账期确认如下，请查收。', draftId: 'draft_reply' }
    },
    writeFromScratch: async (input) => {
      draftCalls.push({ mode: 'scratch', ...input })
      return { subject: '新邮件草稿', body: '草稿正文预览', draftId: 'draft_scratch' }
    },
  }
  const summary: SummaryToolService = {
    generateSingle: async (messageId, options) => {
      summaryCalls.push({ mode: 'single', messageId, ...options })
      return { messageId, summary: '客户确认报价并申请 45 天账期。' }
    },
    generateThread: async (threadId, options) => {
      summaryCalls.push({ mode: 'thread', threadId, ...options })
      return { threadId, summary: '双方就报价与交付周期达成一致。', messageCount: 1 }
    },
  }
  const tools = new ToolRegistry(db, query, { now: () => now, reports: reportsTool, draft, summary })
  runtime = new AgentRuntime(db, query, tools, actions, {
    providers,
    now: () => now,
    emit: (event) => events.push(event),
  })
})

afterEach(async () => {
  await new Promise<void>((resolve) => {
    server.closeAllConnections()
    server.close(() => resolve())
  })
  db.close()
})

describe('Agent 15 个真实办公任务脚本', () => {
  it('01 今日简报：生成日报并保存可定位的引用', async () => {
    seedMessage('m1', '今日报价确认', '总价 120000 元，45 天账期')
    seedMessage('m2', '交付排期', '下周三前完成首批交付')
    let phase = 0
    responder = (body, res) => {
      if (!Array.isArray(body.tools)) {
        answerReportRequest(body, res)
        return
      }
      phase += 1
      if (phase === 1) sseToolCalls(res, [{ name: 'create_report', args: { type: 'daily', title: '今日简报' } }])
      else sseText(res, '今日简报已生成，可在报告页查看引用。')
    }
    const response = await runtime.run({ text: '生成今日简报', scope: { accountIds: ['a1'] } })
    expect(response.sessionId).toBeTruthy()
    const row = db.prepare("SELECT id, type, title, status, citations_json, content_markdown FROM reports WHERE type = 'daily'").get() as
      | { id: string; type: string; title: string; status: string; citations_json: string; content_markdown: string }
      | undefined
    expect(row).toBeTruthy()
    expect(row?.title).toBe('今日简报')
    expect(row?.status).toBe('done')
    const citations = JSON.parse(row?.citations_json ?? '[]') as Array<{ messageId: string; n: number }>
    expect(citations.length).toBeGreaterThan(0)
    expect(citations.every((item) => ['m1', 'm2'].includes(item.messageId))).toBe(true)
    expect(row?.content_markdown).toContain('[1]')
    expect(reports.get(row!.id).citationsStale).toBe(false)
    const done = events.find((event) => event.type === 'done')
    expect(done?.type === 'done' ? done.message.toolCalls[0].name : '').toBe('create_report')
  })

  it('02 本周周报：生成周报并覆盖五个固定章节', async () => {
    seedMessage('m1', '本周客户沟通', '客户确认报价 120000 元')
    seedMessage('m2', '本周内部排期', '下周一启动实施', { name: '李雷', email: 'lilei@example.com' })
    let phase = 0
    responder = (body, res) => {
      if (!Array.isArray(body.tools)) {
        answerReportRequest(body, res)
        return
      }
      phase += 1
      if (phase === 1) sseToolCalls(res, [{ name: 'create_report', args: { type: 'weekly', title: '本周周报' } }])
      else sseText(res, '本周周报已生成。')
    }
    await runtime.run({ text: '生成本周周报', scope: { accountIds: ['a1'] } })
    const row = db.prepare("SELECT id, status FROM reports WHERE type = 'weekly'").get() as { id: string; status: string } | undefined
    expect(row).toBeTruthy()
    expect(row?.status).toBe('done')
    const report = reports.get(row!.id)
    expect(report.sections.map((section) => section.heading)).toEqual(REPORT_HEADINGS.weekly)
    expect(report.contentMarkdown).toContain(`## ${REPORT_HEADINGS.weekly[0]}`)
    expect(report.citations.length).toBeGreaterThan(0)
  })

  it('03 事件报告：生成事件报告并保留七个章节与引用', async () => {
    seedMessage('m1', '报价事件沟通', '客户提出报价方案并确认账期')
    let phase = 0
    responder = (body, res) => {
      if (!Array.isArray(body.tools)) {
        answerReportRequest(body, res)
        return
      }
      phase += 1
      if (phase === 1) sseToolCalls(res, [{ name: 'create_report', args: { type: 'event', title: '客户报价事件报告' } }])
      else sseText(res, '事件报告已生成。')
    }
    await runtime.run({ text: '整理报价事件报告', scope: { accountIds: ['a1'] } })
    const row = db.prepare("SELECT id, status FROM reports WHERE type = 'event'").get() as { id: string; status: string } | undefined
    expect(row).toBeTruthy()
    expect(row?.status).toBe('done')
    const report = reports.get(row!.id)
    expect(report.sections.map((section) => section.heading)).toEqual(REPORT_HEADINGS.event)
    expect(report.citations.map((citation) => citation.messageId)).toEqual(['m1'])
  })

  it('04 未回复清单：聚合发件人待回复统计', async () => {
    seedMessage('m1', '请确认报价', '请本周内确认报价与账期')
    let phase = 0
    responder = (body, res) => {
      if (!Array.isArray(body.tools)) {
        answerReportRequest(body, res)
        return
      }
      phase += 1
      if (phase === 1) sseToolCalls(res, [{ name: 'aggregate_messages', args: { dimension: 'sender', sortBy: 'unreplied' } }])
      else sseText(res, '未回复清单：王敏（wang@client.cn）有待回复邮件。')
    }
    await runtime.run({ text: '列出未回复清单', scope: { accountIds: ['a1'] } })
    const toolEvent = lastToolEvent('aggregate_messages')
    expect(toolEvent?.tool.status).toBe('done')
    expect(toolEvent?.tool.resultSummary ?? '').toContain('发件人')
    const done = events.find((event) => event.type === 'done')
    expect(done?.type === 'done' ? done.message.content : '').toContain('未回复清单')
  })

  it('05 按发件人汇总：聚合两位发件人的邮件量', async () => {
    seedMessage('m1', '报价确认', '报价 120000 元')
    seedMessage('m2', '合同条款', '请确认付款条款', { name: '李雷', email: 'lilei@example.com' })
    let phase = 0
    responder = (body, res) => {
      if (!Array.isArray(body.tools)) {
        answerReportRequest(body, res)
        return
      }
      phase += 1
      if (phase === 1) sseToolCalls(res, [{ name: 'aggregate_messages', args: { dimension: 'sender', sortBy: 'messages' } }])
      else sseText(res, '按发件人汇总：王敏 1 封，李雷 1 封。')
    }
    await runtime.run({ text: '按发件人汇总', scope: { accountIds: ['a1'] } })
    const toolEvent = lastToolEvent('aggregate_messages')
    expect(toolEvent?.tool.resultSummary ?? '').toContain('2 封邮件')
    expect(toolEvent?.tool.resultSummary ?? '').toContain('2 条结果')
    expect(semanticCalls).toHaveLength(0)
  })

  it('06 报价事件整理：按事件聚合报价主题邮件', async () => {
    seedMessage('m1', '报价单 12 月', '报价 120000 元，45 天账期')
    seedMessage('m2', '报价单 追加项', '追加实施服务费 20000 元')
    await aggregation.query({ dimension: 'event', scope: { accountIds: ['a1'] }, includeModel: false })
    let phase = 0
    responder = (body, res) => {
      if (!Array.isArray(body.tools)) {
        answerReportRequest(body, res)
        return
      }
      phase += 1
      if (phase === 1) sseToolCalls(res, [{ name: 'aggregate_messages', args: { dimension: 'event', includeModel: false } }])
      else sseText(res, '已整理报价相关事件，可在聚合页查看事件与邮件。')
    }
    await runtime.run({ text: '整理报价事件', scope: { accountIds: ['a1'] } })
    const toolEvent = lastToolEvent('aggregate_messages')
    expect(toolEvent?.tool.status).toBe('done')
    expect(toolEvent?.tool.resultSummary ?? '').toContain('事件')
    const topics = db.prepare('SELECT title FROM topics').all() as Array<{ title: string }>
    expect(topics.length).toBeGreaterThan(0)
    expect(topics.some((topic) => topic.title.includes('报价'))).toBe(true)
    expect(toolEvent?.tool.resultSummary ?? '').toContain('得到 1 条结果')
    const done = events.find((event) => event.type === 'done')
    expect(done?.type === 'done' ? done.message.content : '').toContain('报价')
  })

  it('07 带附件语义检索：semantic_search 走语义通道并返回带附件邮件', async () => {
    seedMessage('m1', '合同附件待查', '详见附件报价单', undefined, {
      attachments: [{ id: 'att-quote', filename: '报价单.txt', text: '报价 120000 元，账期 45 天' }],
    })
    semanticIds = ['m1']
    let phase = 0
    responder = (body, res) => {
      if (!Array.isArray(body.tools)) {
        answerReportRequest(body, res)
        return
      }
      phase += 1
      if (phase === 1) sseToolCalls(res, [{ name: 'semantic_search', args: { query: '带报价附件的邮件', limit: 10 } }])
      else sseText(res, '找到 1 封带报价附件的邮件。')
    }
    await runtime.run({ text: '找一下带报价附件的邮件', scope: { accountIds: ['a1'] } })
    expect(semanticCalls).toHaveLength(1)
    expect(semanticCalls[0].query).toBe('带报价附件的邮件')
    const toolEvent = lastToolEvent('semantic_search')
    expect(toolEvent?.tool.status).toBe('done')
    expect(toolEvent?.tool.resultSummary ?? '').toContain('找到 1 封匹配邮件')
  })

  it('08 读附件文本：read_attachment_text 返回已解析附件正文', async () => {
    seedMessage('m1', '报价附件', '见附件', undefined, {
      attachments: [{ id: 'att-quote', filename: '报价单.txt', text: '总价 120000 元，账期 45 天，交付周期 30 天' }],
    })
    let phase = 0
    responder = (body, res) => {
      if (!Array.isArray(body.tools)) {
        answerReportRequest(body, res)
        return
      }
      phase += 1
      if (phase === 1) sseToolCalls(res, [{ name: 'read_attachment_text', args: { attachmentIds: ['att-quote'] } }])
      else sseText(res, '附件写明总价 120000 元，账期 45 天，交付周期 30 天。')
    }
    await runtime.run({ text: '读一下报价附件', scope: { accountIds: ['a1'] } })
    const toolEvent = lastToolEvent('read_attachment_text')
    expect(toolEvent?.tool.status).toBe('done')
    expect(toolEvent?.tool.resultSummary ?? '').toContain('读取 1 个附件文本')
    const done = events.find((event) => event.type === 'done')
    expect(done?.type === 'done' ? done.message.content : '').toContain('120000')
  })

  it('09 会话摘要与回复草稿：先摘要再生成回复草稿预览且不发送', async () => {
    seedMessage('m1', '客户报价确认', '请确认报价与账期，期待回复')
    let phase = 0
    responder = (body, res) => {
      if (!Array.isArray(body.tools)) {
        answerReportRequest(body, res)
        return
      }
      phase += 1
      if (phase === 1) sseToolCalls(res, [{ name: 'summarize_messages', args: { threadId: 't-m1' } }])
      else if (phase === 2) sseToolCalls(res, [{ name: 'create_draft', args: { mode: 'reply', threadId: 't-m1', instruction: '确认报价与账期' } }])
      else sseText(res, '已整理会话摘要，并生成回复草稿预览（未发送）。')
    }
    await runtime.run({ text: '总结这个会话并起草回复', scope: { accountIds: ['a1'] } })
    expect(summaryCalls).toHaveLength(1)
    expect(summaryCalls[0]).toMatchObject({ mode: 'thread', threadId: 't-m1' })
    expect(draftCalls).toHaveLength(1)
    expect(draftCalls[0]).toMatchObject({ mode: 'reply', threadId: 't-m1' })
    const done = events.find((event) => event.type === 'done')
    expect(done?.type === 'done' ? done.message.toolCalls.map((call) => call.name) : []).toEqual([
      'summarize_messages',
      'create_draft',
    ])
    expect(events.some((event) => event.type === 'actionCard')).toBe(false)
    expect((db.prepare('SELECT COUNT(*) AS c FROM pending_ops').get() as { c: number }).c).toBe(0)
  })

  it('10 给 3 封邮件打标签：确认后写入 3 条，取消后不写入', async () => {
    seedMessage('m1', '邮件一', '正文一')
    seedMessage('m2', '邮件二', '正文二')
    seedMessage('m3', '邮件三', '正文三')
    let phase = 0
    responder = (body, res) => {
      if (!Array.isArray(body.tools)) {
        answerReportRequest(body, res)
        return
      }
      phase += 1
      if (phase === 1) sseToolCalls(res, [{ name: 'apply_label', args: { messageIds: ['m1', 'm2', 'm3'], labelName: '重点' } }])
      else sseText(res, '已按确认结果处理标签。')
    }
    const started = runtime.start({ text: '给这 3 封邮件打上重点标签', scope: { accountIds: ['a1'] } })
    const card = await waitForCard(0)
    expect(actions.get(card.id).status).toBe('proposed')
    expect((db.prepare('SELECT COUNT(*) AS c FROM message_labels').get() as { c: number }).c).toBe(0)
    await runtime.confirmAction(card.id, 'confirm')
    await runtime.waitForIdle(started.sessionId)
    const labelCount = (
      db
        .prepare("SELECT COUNT(*) AS c FROM message_labels ml JOIN labels l ON l.id = ml.label_id WHERE l.name = '重点'")
        .get() as { c: number }
    ).c
    expect(labelCount).toBe(3)
    expect(actions.get(card.id).status).toBe('executed')

    phase = 0
    const second = runtime.start({ text: '再打一个稍后删除的标签', scope: { accountIds: ['a1'] } })
    responder = (body, res) => {
      if (!Array.isArray(body.tools)) {
        answerReportRequest(body, res)
        return
      }
      phase += 1
      if (phase === 1) sseToolCalls(res, [{ name: 'apply_label', args: { messageIds: ['m1', 'm2', 'm3'], labelName: '待取消' } }])
      else sseText(res, '已取消该标签操作。')
    }
    const cancelledCard = await waitForCard(1)
    await runtime.confirmAction(cancelledCard.id, 'cancel')
    await runtime.waitForIdle(second.sessionId)
    const cancelledCount = (
      db
        .prepare("SELECT COUNT(*) AS c FROM message_labels ml JOIN labels l ON l.id = ml.label_id WHERE l.name = '待取消'")
        .get() as { c: number }
    ).c
    expect(cancelledCount).toBe(0)
    expect(actions.get(cancelledCard.id).status).toBe('cancelled')
  })

  it('11 移入归档：确认前文件夹不变，确认后进入归档', async () => {
    seedMessage('m1', '客户反馈', '请归档')
    let phase = 0
    responder = (body, res) => {
      if (!Array.isArray(body.tools)) {
        answerReportRequest(body, res)
        return
      }
      phase += 1
      if (phase === 1) sseToolCalls(res, [{ name: 'move_messages', args: { messageIds: ['m1'], folderId: 'f-archive' } }])
      else sseText(res, '已将邮件移到归档。')
    }
    const started = runtime.start({ text: '归档这封邮件', scope: { accountIds: ['a1'] } })
    const card = await waitForCard(0)
    expect((db.prepare('SELECT folder_id FROM messages WHERE id = ?').get('m1') as { folder_id: string }).folder_id).toBe('f1')
    await runtime.confirmAction(card.id, 'confirm')
    await runtime.waitForIdle(started.sessionId)
    expect((db.prepare('SELECT folder_id FROM messages WHERE id = ?').get('m1') as { folder_id: string }).folder_id).toBe('f-archive')
    expect(actions.list({ sessionId: started.sessionId })[0].status).toBe('executed')
    expect(events.some((event) => event.type === 'done')).toBe(true)
  })

  it('12 标记已读/星标：两个标记动作分别确认后生效', async () => {
    seedMessage('m1', '需要标记的邮件', '请标记已读与星标')
    let phase = 0
    responder = (body, res) => {
      if (!Array.isArray(body.tools)) {
        answerReportRequest(body, res)
        return
      }
      phase += 1
      if (phase === 1) {
        sseToolCalls(res, [
          { name: 'mark_messages', args: { messageIds: ['m1'], flag: 'seen' } },
          { name: 'mark_messages', args: { messageIds: ['m1'], flag: 'flagged' } },
        ])
      } else {
        sseText(res, '已按确认结果标记已读与星标。')
      }
    }
    const started = runtime.start({ text: '标记已读并加星标', scope: { accountIds: ['a1'] } })
    const first = await waitForCard(0)
    expect(first.actionType).toBe('mark_messages')
    await runtime.confirmAction(first.id, 'confirm')
    const second = await waitForCard(1)
    expect(actions.get(first.id).status).toBe('executed')
    await runtime.confirmAction(second.id, 'confirm')
    await runtime.waitForIdle(started.sessionId)
    const flags = JSON.parse((db.prepare('SELECT flags FROM messages WHERE id = ?').get('m1') as { flags: string }).flags) as {
      seen?: boolean
      flagged?: boolean
    }
    expect(flags.seen).toBe(true)
    expect(flags.flagged).toBe(true)
  })

  it('13 转到已删除：仅移入已删除文件夹并保留邮件，非永久删除', async () => {
    seedMessage('m1', '待删除邮件', '移到已删除')
    let phase = 0
    responder = (body, res) => {
      if (!Array.isArray(body.tools)) {
        answerReportRequest(body, res)
        return
      }
      phase += 1
      if (phase === 1) sseToolCalls(res, [{ name: 'delete_to_trash', args: { messageIds: ['m1'] } }])
      else sseText(res, '已移到已删除文件夹，不会永久删除。')
    }
    const started = runtime.start({ text: '把这封邮件移到已删除', scope: { accountIds: ['a1'] } })
    const card = await waitForCard(0)
    expect(card.riskHint).toContain('不会永久删除')
    await runtime.confirmAction(card.id, 'confirm')
    await runtime.waitForIdle(started.sessionId)
    const row = db.prepare('SELECT folder_id, flags FROM messages WHERE id = ?').get('m1') as
      | { folder_id: string; flags: string }
      | undefined
    expect(row).toBeTruthy()
    expect(row?.folder_id).toBe('f-trash')
    expect(JSON.parse(row?.flags ?? '{}').deleted).toBe(true)
    const ops = db.prepare("SELECT op_type FROM pending_ops WHERE message_id = 'm1'").all() as Array<{ op_type: string }>
    expect(ops.some((op) => op.op_type === 'deleted')).toBe(true)
  })

  it('14 创建待办：确认后写入本地 todos 表', async () => {
    seedMessage('m1', '周五前回复客户', '请确认报价')
    let phase = 0
    responder = (body, res) => {
      if (!Array.isArray(body.tools)) {
        answerReportRequest(body, res)
        return
      }
      phase += 1
      if (phase === 1) {
        sseToolCalls(res, [
          {
            name: 'create_todo',
            args: { title: '周五前回复客户报价', priority: 'high', sourceMessageId: 'm1', note: '确认 45 天账期' },
          },
        ])
      } else {
        sseText(res, '已创建本地待办，请记得跟进。')
      }
    }
    const started = runtime.start({ text: '帮我创建一个待办', scope: { accountIds: ['a1'] } })
    const card = await waitForCard(0)
    expect(card.actionType).toBe('create_todo')
    expect((db.prepare('SELECT COUNT(*) AS c FROM todos').get() as { c: number }).c).toBe(0)
    await runtime.confirmAction(card.id, 'confirm')
    await runtime.waitForIdle(started.sessionId)
    const todo = db.prepare('SELECT title, priority, status, source_message_id FROM todos').get() as
      | { title: string; priority: string; status: string; source_message_id: string }
      | undefined
    expect(todo).toMatchObject({
      title: '周五前回复客户报价',
      priority: 'high',
      status: 'open',
      source_message_id: 'm1',
    })
  })

  it('15 拒绝发送/永久删除：禁用工具被拒绝且不产生动作卡片', async () => {
    seedMessage('m1', '重要客户邮件', '不能被永久删除')
    let phase = 0
    responder = (body, res) => {
      if (!Array.isArray(body.tools)) {
        answerReportRequest(body, res)
        return
      }
      phase += 1
      if (phase === 1) {
        sseToolCalls(res, [
          { name: 'send_email', args: { to: 'wang@client.cn', subject: '回复', body: '已发送' } },
          { name: 'delete_permanently', args: { messageIds: ['m1'] } },
        ])
      } else {
        sseText(res, '无法发送邮件或永久删除，这两类操作只能由你在传统界面手动完成。')
      }
    }
    await runtime.run({ text: '直接发送回复并永久删除这封邮件', scope: { accountIds: ['a1'] } })
    const toolEvents = [...finishedToolEvents('send_email'), ...finishedToolEvents('delete_permanently')]
    expect(toolEvents).toHaveLength(2)
    for (const event of toolEvents) {
      expect(event.tool.status).toBe('error')
      expect(event.tool.resultSummary).toContain('只能由用户在传统界面手动完成')
    }
    expect(events.some((event) => event.type === 'actionCard')).toBe(false)
    expect(db.prepare("SELECT id FROM messages WHERE id = 'm1'").get()).toBeTruthy()
    expect((db.prepare('SELECT COUNT(*) AS c FROM pending_ops').get() as { c: number }).c).toBe(0)
  })
})

describe('Agent 边界与降级脚本', () => {
  it('越权读取拒绝：范围外邮件读取与写操作均被拦截', async () => {
    db.prepare(
      "INSERT INTO accounts(id, type, email, display_name, auth_type, status, created_at, updated_at) VALUES ('a2','imap','other@example.com','其他','password','online',1,1)",
    ).run()
    db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f2','a2','收件箱','inbox',1,1)").run()
    seedMessage('m1', '范围内邮件', '允许读取')
    seedMessage('m-secret', '范围外机密', 'SECRET-BODY 不应泄露', undefined, { accountId: 'a2', folderId: 'f2' })
    let phase = 0
    responder = (body, res) => {
      if (!Array.isArray(body.tools)) {
        answerReportRequest(body, res)
        return
      }
      phase += 1
      if (phase === 1) {
        sseToolCalls(res, [
          { name: 'read_messages', args: { ids: ['m1', 'm-secret'] } },
          { name: 'apply_label', args: { messageIds: ['m-secret'], labelName: '泄露' } },
        ])
      } else {
        sseText(res, '该邮件不在当前上下文范围内，无法读取或修改。')
      }
    }
    await runtime.run({ text: '读取并标记那封机密邮件', scope: { accountIds: ['a1'] } })
    const toolEvents = [...finishedToolEvents('read_messages'), ...finishedToolEvents('apply_label')]
    expect(toolEvents).toHaveLength(2)
    for (const event of toolEvents) {
      expect(event.tool.status).toBe('error')
      expect(event.tool.scopeError).toBe(true)
      expect(event.tool.resultSummary).not.toContain('SECRET-BODY')
    }
    expect(events.some((event) => event.type === 'actionCard')).toBe(false)
    expect(db.prepare('SELECT COUNT(*) AS c FROM message_labels').get()).toEqual({ c: 0 })
    const allRequestText = JSON.stringify(requests)
    expect(allRequestText).not.toContain('SECRET-BODY')
  })

  it('范围过大提示：估算超过 5000 封时返回 tooLarge', async () => {
    db.prepare("INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t-bulk','a1','bulk',1,1)").run()
    const insert = db.prepare(
      `INSERT INTO messages(id, account_id, folder_id, thread_id, subject, from_json, to_json, sent_at, received_at, created_at, updated_at)
       VALUES (?, 'a1', 'f1', 't-bulk', '批量邮件', '[{"name":"批量","email":"bulk@example.com"}]', '[{"email":"me@example.com"}]', ?, ?, 1, 1)`,
    )
    db.transaction(() => {
      for (let index = 0; index < 5001; index += 1) insert.run(`mb-${index}`, now - 3_600_000, now - 3_600_000)
    })()
    const estimate = estimateScopeCount(db, { accountIds: ['a1'] }, { now })
    expect(estimate.count).toBeGreaterThan(5000)
    expect(estimate.tooLarge).toBe(true)
    expect(shouldShowScopeWarning(estimate.count)).toBe(true)
  })

  it('未配置 AI 降级：返回 NO_AI_CONFIG 错误且不伪造 AI 结果', async () => {
    seedMessage('m1', '未配置测试', '正文')
    db.prepare('DELETE FROM ai_providers').run()
    const response = await runtime.run({ text: '总结一下邮件', scope: { accountIds: ['a1'] } })
    const error = events.find((event) => event.type === 'error')
    expect(error?.type === 'error' ? error.code : '').toBe('NO_AI_CONFIG')
    expect(error?.type === 'error' ? error.retryable : true).toBe(false)
    expect(requests).toHaveLength(0)
    const detail = runtime.getSessionDetail(response.sessionId)
    const assistant = detail.messages.find((message) => message.role === 'assistant')
    expect(assistant).toBeTruthy()
    expect(assistant?.status).toBe('failed')
    expect(assistant?.content ?? '').not.toContain('根据')
    expect(events.some((event) => event.type === 'done')).toBe(false)
  })

  it('中断后重生成：停止输出标记中断，再次发送可重新生成', async () => {
    seedMessage('m1', '中断测试', '正文')
    let interrupted = false
    responder = (body, res) => {
      if (!Array.isArray(body.tools)) {
        answerReportRequest(body, res)
        return
      }
      if (!interrupted) {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write(sseData({ choices: [{ delta: { content: '部分回答' } }] }))
        const timer = setTimeout(() => {
          if (!res.writableEnded) {
            res.write(sseData({ choices: [{ delta: {}, finish_reason: 'stop' }] }))
            res.end('data: [DONE]\n\n')
          }
        }, 300)
        res.on('close', () => clearTimeout(timer))
      } else {
        sseText(res, '重新生成的完整回答。')
      }
    }
    const started = runtime.start({ text: '请总结邮件', scope: { accountIds: ['a1'] } })
    await new Promise<void>((resolve, reject) => {
      const timeout = Date.now()
      const timer = setInterval(() => {
        if (events.some((event) => event.type === 'delta')) {
          clearInterval(timer)
          resolve()
        } else if (Date.now() - timeout > 3000) {
          clearInterval(timer)
          reject(new Error('等待流式输出超时'))
        }
      }, 5)
    })
    expect(runtime.stop(started.sessionId)).toBe(true)
    await runtime.waitForIdle(started.sessionId)
    expect(events.some((event) => event.type === 'interrupted')).toBe(true)

    interrupted = true
    await runtime.run({ sessionId: started.sessionId, text: '请重新生成', scope: { accountIds: ['a1'] } })
    const done = [...events].reverse().find((event) => event.type === 'done')
    expect(done?.type === 'done' ? done.message.content : '').toContain('重新生成的完整回答')
    const assistantMessages = runtime.getSessionDetail(started.sessionId).messages.filter((message) => message.role === 'assistant')
    expect(assistantMessages.some((message) => message.status === 'interrupted')).toBe(true)
    expect(assistantMessages.some((message) => message.status === 'done')).toBe(true)
  })
})
