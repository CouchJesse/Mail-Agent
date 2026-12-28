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
import { MailOpsService } from '../../src/main/services/agent/MailOpsService'
import { AgentActionService } from '../../src/main/services/agent/AgentActionService'
import { InsightService } from '../../src/main/services/InsightService'
import { RuleService } from '../../src/main/services/rules/RuleService'

const fakeCrypto: CryptoProvider = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
  decrypt: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
}

function sseData(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`
}

let db: Database.Database
let write: MailWriteService
let query: QueryService
let providers: ProviderService
let actions: AgentActionService
let server: http.Server
let requests: Array<Record<string, unknown>>
let queue: Array<(body: Record<string, unknown>, res: http.ServerResponse) => void>
let insights: InsightService
let clock: number
const now = new Date(2026, 11, 22, 12, 0, 0, 0).getTime()
const DAY = 24 * 60 * 60 * 1000
const scope = { accountIds: ['a1'], from: now - 90 * DAY, to: now }

function addMessage(
  id: string,
  subject: string,
  body: string,
  options: { from?: { name: string; email: string }; sentAt?: number; threadId?: string; accountId?: string; folderId?: string } = {},
): void {
  const accountId = options.accountId ?? 'a1'
  const folderId = options.folderId ?? 'f1'
  const threadId = options.threadId ?? `t-${id}`
  if (!db.prepare('SELECT id FROM message_threads WHERE id = ?').get(threadId)) {
    db.prepare('INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES (?, ?, ?, 1, 1)').run(threadId, accountId, subject)
  }
  const sentAt = options.sentAt ?? clock - 3_600_000
  write.upsertMessage({
    id,
    accountId,
    folderId,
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

function setSummary(messageId: string, summary: Record<string, unknown>): void {
  db.prepare(
    'INSERT INTO message_ai_meta(message_id, summary_json, updated_at) VALUES (?, ?, 1) ON CONFLICT(message_id) DO UPDATE SET summary_json = excluded.summary_json',
  ).run(messageId, JSON.stringify(summary))
}

function replyJson(res: http.ServerResponse, content: string): void {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  res.write(sseData({ choices: [{ delta: { content } }] }))
  res.write(sseData({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 30 } }))
  res.end('data: [DONE]\n\n')
}

function createInsightService(overrides: { draft?: unknown } = {}): InsightService {
  const mailOpsForRules = new MailOpsService(db, write, { now: () => clock })
  const rules = new RuleService(db, mailOpsForRules, { now: () => clock })
  return new InsightService(db, query, {
    providers,
    actions,
    rules,
    now: () => clock,
    ...(overrides.draft ? { draft: overrides.draft as never } : {}),
  })
}

beforeEach(async () => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  clock = now
  requests = []
  queue = []
  write = new MailWriteService(db)
  query = new QueryService(db, { now: () => clock })
  db.prepare("INSERT INTO accounts(id, type, email, display_name, auth_type, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','我','password','online',1,1)").run()
  db.prepare("INSERT INTO accounts(id, type, email, display_name, auth_type, status, created_at, updated_at) VALUES ('a2','imap','other@example.com','其他','password','online',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1','a1','收件箱','inbox',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f-archive','a1','归档','archive',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f-trash','a1','已删除','trash',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f2','a2','收件箱','inbox',1,1)").run()
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
      requests.push(body)
      const handler = queue.shift()
      if (handler) handler(body, res)
      else replyJson(res, JSON.stringify({ insights: [] }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('bind failed')
  const vault = new VaultService(db, fakeCrypto)
  providers = new ProviderService(db, { vault, now: () => clock })
  providers.saveProvider({
    name: 'InsightAI',
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    allowLocalGateway: true,
    apiKey: 'sk-test',
    models: ['insight-model'],
    defaultModel: 'insight-model',
  })
  const pending = new PendingOpsService(db, write, { now: () => clock })
  const ops = new MailOpsService(db, write, { pending, now: () => clock })
  actions = new AgentActionService(db, query, ops, { now: () => clock })
  insights = createInsightService()
})

afterEach(async () => {
  await new Promise<void>((resolve) => {
    server.closeAllConnections()
    server.close(() => resolve())
  })
  db.close()
})

describe('InsightService 规则型与模型型洞察', () => {
  it('规则型洞察覆盖未回复、临近截止、长期未联系与金额承诺，均带有效引用', async () => {
    addMessage('m1', '客户询价', '请尽快回复报价', { sentAt: clock - 3 * DAY })
    addMessage('m2', '交付计划', '请确认周五交付', { sentAt: clock - 2 * 3_600_000 })
    setSummary('m2', { conclusion: '周五交付', deadlines: [{ text: '周五前确认交付', date: '2026-12-23' }] })
    addMessage('m3', '旧项目', '很久之前的往来', { from: { name: '老王', email: 'laowang@old.cn' }, sentAt: clock - 40 * DAY })
    addMessage('m4', '报价与账期', '总价 120000 元，付款方式待确认', { sentAt: clock - 4 * 3_600_000 })

    const result = await insights.generate({ scope, includeModel: false })
    const types = result.insights.map((item) => item.type)
    expect(types).toContain('follow_up')
    expect(types).toContain('next_action')
    expect(types).toContain('risk')
    for (const insight of result.insights) {
      expect(insight.source).toBe('rule')
      expect(insight.citations.length).toBeGreaterThan(0)
      for (const citation of insight.citations) {
        expect(['m1', 'm2', 'm3', 'm4']).toContain(citation.messageId)
      }
    }
    const deadlineInsight = result.insights.find((item) => item.type === 'next_action')
    expect(deadlineInsight?.priority).toBe('high')
    expect(deadlineInsight?.detail).toContain('交付')
    const unreplied = result.insights.find((item) => item.title.includes('待回复'))
    expect(unreplied?.detail).toContain('王敏')
    const stale = result.insights.find((item) => item.title.includes('长期未联系'))
    expect(stale?.citations[0].messageId).toBe('m3')
    const amount = result.insights.find((item) => item.title.includes('金额'))
    expect(amount?.citations[0].messageId).toBe('m4')
    expect(insights.list({ scope }).length).toBe(result.insights.length)
  })

  it('同一会话重复生成不产生重复洞察，无邮件时返回明确说明', async () => {
    addMessage('m1', '客户询价', '请回复', { sentAt: clock - 3 * DAY })
    const first = await insights.generate({ scope, sessionId: 's1', includeModel: false })
    const second = await insights.generate({ scope, sessionId: 's1', includeModel: false })
    expect(first.insights.length).toBeGreaterThan(0)
    expect(second.insights.length).toBe(first.insights.length)
    const count = (db.prepare("SELECT COUNT(*) AS c FROM insights WHERE session_id = 's1'").get() as { c: number }).c
    expect(count).toBe(first.insights.length)
    const empty = await insights.generate({ scope: { accountIds: ['a2'] }, includeModel: true })
    expect(empty.insights).toEqual([])
    expect(empty.hint).toContain('没有可分析')
    expect(requests).toHaveLength(0)
  })

  it('模型洞察 JSON 形状非法重试 1 次，只保留范围内有效引用并去重', async () => {
    addMessage('m1', '客户询价', '请回复报价', { sentAt: clock - 3 * DAY })
    addMessage('m-trash', '垃圾邮件', '垃圾', { folderId: 'f-trash' })
    const modelPayload = {
      insights: [
        {
          type: 'next_action',
          title: '今天回复客户询价',
          detail: '客户在等待报价回复',
          priority: 'high',
          confidence: 0.92,
          messageIds: ['m1', 'm-trash'],
        },
        {
          type: 'risk',
          title: '无效引用洞察',
          detail: '只引用了范围外邮件',
          priority: 'medium',
          confidence: 0.5,
          messageIds: ['m-trash'],
        },
      ],
    }
    queue.push((_body, res) => replyJson(res, JSON.stringify({ foo: 'bar' })))
    queue.push((_body, res) => replyJson(res, JSON.stringify(modelPayload)))
    const result = await insights.generate({ scope, includeModel: true })
    expect(requests).toHaveLength(2)
    const modelInsights = result.insights.filter((item) => item.source === 'model')
    expect(modelInsights).toHaveLength(1)
    expect(modelInsights[0].title).toBe('今天回复客户询价')
    expect(modelInsights[0].confidence).toBe(0.92)
    expect(modelInsights[0].citations.map((item) => item.messageId)).toEqual(['m1'])
    expect(result.insights.some((item) => item.title === '无效引用洞察')).toBe(false)
    expect(result.degraded).toBe(false)
  })

  it('模型不可用或返回非法时降级为规则型并标注', async () => {
    addMessage('m1', '客户询价', '请回复', { sentAt: clock - 3 * DAY })
    queue.push((_body, res) => replyJson(res, 'not-json'))
    queue.push((_body, res) => replyJson(res, '{"still":"bad"}'))
    const result = await insights.generate({ scope, includeModel: true })
    expect(result.degraded).toBe(true)
    expect(result.hint).toBeTruthy()
    expect(result.insights.length).toBeGreaterThan(0)
    expect(result.insights.every((item) => item.source === 'rule')).toBe(true)
    expect(requests).toHaveLength(2)
  })
})

describe('InsightService 采纳动作与有用/无用样例', () => {
  async function seedInsight(): Promise<string> {
    addMessage('m1', '客户询价', '请回复报价', { sentAt: clock - 3 * DAY })
    const result = await insights.generate({ scope, sessionId: 's1', includeModel: false })
    return result.insights[0].id
  }

  it('ignore / useful / useless 更新状态并写样例表', async () => {
    const id = await seedInsight()
    const ignored = await insights.act({ insightId: id, action: 'ignore' })
    expect(ignored.insight.status).toBe('ignored')
    const useful = await insights.act({ insightId: id, action: 'useful' })
    expect(useful.insight.status).toBe('useful')
    await insights.act({ insightId: id, action: 'useless' })
    const samples = db.prepare('SELECT verdict FROM insight_feedback_samples ORDER BY created_at ASC, rowid ASC').all() as Array<{ verdict: string }>
    expect(samples.map((row) => row.verdict)).toEqual(['useful', 'useless'])
  })

  it('rule_draft 持久化一条未启用规则并返回草稿', async () => {
    const id = await seedInsight()
    const result = await insights.act({ insightId: id, action: 'rule_draft' })
    expect(result.ruleDraft?.enabled).toBe(false)
    expect(result.ruleDraft?.conditions.length).toBeGreaterThan(0)
    expect(result.ruleDraft?.actions[0].type).toBe('apply_label')
    expect(result.insight.status).toBe('accepted')
    const saved = db.prepare('SELECT name, enabled FROM rules LIMIT 1').get() as { name: string; enabled: number } | undefined
    expect(saved).toMatchObject({ name: result.ruleDraft?.name, enabled: 0 })
  })

  it('create_todo 生成确认提案并可确认执行；draft 返回预览', async () => {
    const id = await seedInsight()
    const proposed = await insights.act({ insightId: id, action: 'create_todo' })
    expect(proposed.actionProposal?.status).toBe('proposed')
    expect(proposed.actionProposal?.actionType).toBe('create_todo')
    expect(db.prepare('SELECT COUNT(*) AS c FROM todos').get()).toEqual({ c: 0 })
    const confirmed = await insights.act({ insightId: id, action: 'create_todo', confirm: true })
    expect(confirmed.actionProposal?.status).toBe('executed')
    expect((db.prepare('SELECT COUNT(*) AS c FROM todos').get() as { c: number }).c).toBe(1)
    expect(confirmed.todo).toMatchObject({ title: expect.any(String) })
    expect(confirmed.insight.status).toBe('accepted')

    const id2 = await seedInsight()
    const fakeDraft = {
      generateReply: async (input: { threadId: string }) => ({
        subject: 'Re: 客户询价',
        bodyText: `您好，关于 ${input.threadId} 的报价如下`,
      }),
    }
    const withDraft = createInsightService({ draft: fakeDraft })
    const draftResult = await withDraft.act({ insightId: id2, action: 'draft' })
    expect(draftResult.draftPreview?.subject).toBe('Re: 客户询价')
    expect(draftResult.draftPreview?.bodyText).toContain('t-m1')
    expect(draftResult.insight.status).toBe('accepted')
  })
})

describe('InsightService 出站脱敏安全', () => {
  it('模型洞察请求脱敏来源主题与发件人，并把返回占位符还原后入库', async () => {
    addMessage('m-sec-1', '询价 13800138000', '请尽快回复', {
      from: { name: '', email: 'client@example.com' },
      sentAt: clock - 3 * DAY,
    })
    queue.push((_body, res) =>
      replyJson(res, JSON.stringify({
        insights: [
          {
            type: 'next_action',
            title: '联系【手机号_1】',
            detail: '请回复【邮箱_1】',
            priority: 'high',
            confidence: 0.9,
            messageIds: ['m-sec-1'],
          },
        ],
      })),
    )
    const result = await insights.generate({ scope, includeModel: true })
    expect(requests).toHaveLength(1)
    const prompt = JSON.stringify(requests[0].messages ?? [])
    expect(prompt).not.toContain('13800138000')
    expect(prompt).not.toContain('client@example.com')
    expect(prompt).toContain('【手机号_1】')
    expect(prompt).toContain('【邮箱_1】')
    const modelInsight = result.insights.find((item) => item.source === 'model')
    expect(modelInsight?.title).toBe('联系13800138000')
    expect(modelInsight?.detail).toBe('请回复client@example.com')
  })
})
