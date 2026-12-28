import http from 'node:http'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { VaultService, type CryptoProvider } from '../../src/main/security/vault'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { QueryService } from '../../src/main/services/data-access/QueryService'
import { ProviderService } from '../../src/main/services/ai/providerService'
import { InsightService } from '../../src/main/services/InsightService'
import { REPORT_HEADINGS, ReportError, ReportService } from '../../src/main/services/ReportService'

const fakeCrypto: CryptoProvider = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
  decrypt: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
}

const ALL_HEADINGS = [
  '当日概览',
  '重要邮件',
  '需回复',
  '待办与日期',
  '本周成果',
  '进行中事项',
  '风险与阻塞',
  '下周待跟进',
  '建议与洞察',
  '背景',
  '时间线',
  '关键决定',
  '未决事项',
  '风险',
  '建议下一步',
]

function sseData(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`
}

function replyText(res: http.ServerResponse, text: string): void {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  res.write(sseData({ choices: [{ delta: { content: text } }] }))
  res.write(sseData({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 120, completion_tokens: 30 } }))
  res.end('data: [DONE]\n\n')
}

function promptText(body: Record<string, unknown>): string {
  const messages = Array.isArray(body.messages) ? (body.messages as Array<{ content?: string }>) : []
  return messages.map((message) => message.content ?? '').join('\n')
}

function outlinePayload(headings = ALL_HEADINGS, keyPoints = ['大纲要点']): string {
  return JSON.stringify({ sections: headings.map((heading) => ({ heading, keyPoints })) })
}

let db: Database.Database
let write: MailWriteService
let query: QueryService
let providers: ProviderService
let server: http.Server
let requests: Array<Record<string, unknown>>
let responder: (body: Record<string, unknown>, res: http.ServerResponse) => void
let clock: number
const now = new Date(2026, 11, 22, 12, 0, 0, 0).getTime()
const DAY = 24 * 60 * 60 * 1000
const scope = { accountIds: ['a1'], from: now - 30 * DAY, to: now }

function addMessage(
  id: string,
  subject: string,
  body: string,
  options: { from?: { name: string; email: string }; sentAt?: number; threadId?: string } = {},
): void {
  const threadId = options.threadId ?? `t-${id}`
  if (!db.prepare('SELECT id FROM message_threads WHERE id = ?').get(threadId)) {
    db.prepare('INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES (?, ?, ?, 1, 1)').run(threadId, 'a1', subject)
  }
  const sentAt = options.sentAt ?? clock - 3_600_000
  write.upsertMessage({
    id,
    accountId: 'a1',
    folderId: 'f1',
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
  db.prepare('UPDATE message_threads SET last_message_at = ?, message_count = (SELECT COUNT(*) FROM messages WHERE thread_id = ?) WHERE id = ?').run(
    sentAt,
    threadId,
    threadId,
  )
}

function seedThree(): void {
  addMessage('m1', '报价单 12 月', '总价 120000 元，报价有效期至周五。', { sentAt: clock - 1 * 3_600_000 })
  addMessage('m2', '交付计划', '请确认周五交付并回复。', { sentAt: clock - 2 * 3_600_000 })
  addMessage('m3', '合同评审', '合同条款需要法务确认。', { sentAt: clock - 3 * 3_600_000 })
}

function createService(options: { maxInputChars?: number; insights?: InsightService } = {}): ReportService {
  return new ReportService(db, query, {
    providers,
    now: () => clock,
    ...(options.insights ? { insights: options.insights } : {}),
    ...(options.maxInputChars ? { maxInputChars: options.maxInputChars } : {}),
  })
}

function defaultResponder(body: Record<string, unknown>, res: http.ServerResponse): void {
  const prompt = promptText(body)
  if (prompt.includes('要点大纲')) {
    replyText(res, outlinePayload())
    return
  }
  const heading = prompt.match(/请撰写「(.+?)」章节/)?.[1] ?? ''
  if (heading.includes('洞察')) {
    replyText(res, '建议关注重点客户 [1]。\n- 继续跟进 [2]')
    return
  }
  replyText(res, `根据 [1]，${heading}要点。\n- 需跟进 [2]`)
}

beforeEach(async () => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  clock = now
  requests = []
  responder = defaultResponder
  write = new MailWriteService(db)
  query = new QueryService(db, { now: () => clock })
  db.prepare(
    "INSERT INTO accounts(id, type, email, display_name, auth_type, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','我','password','online',1,1)",
  ).run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1','a1','收件箱','inbox',1,1)").run()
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
  const vault = new VaultService(db, fakeCrypto)
  providers = new ProviderService(db, { vault, now: () => clock })
  providers.saveProvider({
    name: 'ReportAI',
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    allowLocalGateway: true,
    apiKey: 'sk-test',
    models: ['report-model'],
    defaultModel: 'report-model',
  })
})

afterEach(async () => {
  await new Promise<void>((resolve) => {
    server.closeAllConnections()
    server.close(() => resolve())
  })
  db.close()
})

describe('ReportService 报告生成与引用校验', () => {
  it('日报/周报/事件报告章节结构固定，写入 reports 并支持列表与导出', async () => {
    seedThree()
    const service = createService()
    for (const type of ['daily', 'weekly', 'event'] as const) {
      const report = await service.generate({ type, scope })
      expect(report.status).toBe('done')
      expect(report.sections.map((section) => section.heading)).toEqual(REPORT_HEADINGS[type])
      expect(report.citations.length).toBeGreaterThan(0)
      expect(report.citations.every((citation) => citation.messageId === 'm1' || citation.messageId === 'm2')).toBe(true)
      expect(report.contentMarkdown).toContain(`# ${report.title}`)
      for (const heading of REPORT_HEADINGS[type]) {
        expect(report.contentMarkdown).toContain(`## ${heading}`)
      }
      const listed = service.list({ type })
      expect(listed.data.some((item) => item.id === report.id)).toBe(true)
      const exported = service.exportMarkdown(report.id)
      expect(exported.filename).toMatch(new RegExp(`^${report.typeLabel}_20261222\\.md$`))
      expect(exported.markdown).toBe(report.contentMarkdown)
    }
  })

  it('事件报告传入 topicIds 时只引用该事件且在当前范围内的邮件', async () => {
    seedThree()
    db.prepare(
      "INSERT INTO topics(id, title, summary, start_at, end_at, participants_json, keywords_json, user_renamed, pinned, created_at) VALUES ('tp1','报价事件','报价',?,?, '[]', '[]', 0, 0, 1)",
    ).run(clock - 86_400_000, clock)
    db.prepare(
      "INSERT INTO topic_messages(topic_id, message_id, added_by, thread_id, created_at) VALUES ('tp1','m1','auto','t-m1',1)",
    ).run()
    db.prepare(
      "INSERT INTO topic_messages(topic_id, message_id, added_by, thread_id, created_at) VALUES ('tp1','m2','auto','t-m2',1)",
    ).run()

    const report = await createService().generate({ type: 'event', scope, topicIds: ['tp1'] })
    expect(report.sourceCount).toBe(2)
    expect(report.citations.map((citation) => citation.messageId).sort()).toEqual(['m1', 'm2'])
    expect(report.citations.some((citation) => citation.messageId === 'm3')).toBe(false)
  })

  it('洞察章节接入 InsightService 并把洞察关联写入报告', async () => {
    seedThree()
    const insights = new InsightService(db, query, { now: () => clock })
    const service = createService({ insights })
    const report = await service.generate({ type: 'weekly', scope })
    expect(report.insightIds.length).toBeGreaterThan(0)
    expect(report.insights.length).toBe(report.insightIds.length)
    const insightSection = report.sections.find((section) => section.heading === '建议与洞察')
    expect(insightSection?.contentMarkdown).toContain(report.insights[0].title)
    expect(insightSection?.items.some((item) => item.citations.length > 0)).toBe(true)
  })

  it('大纲非法 JSON 重试一次后使用合法大纲，章节请求沿用大纲要点', async () => {
    seedThree()
    let outlineAttempt = 0
    responder = (body, res) => {
      const prompt = promptText(body)
      if (prompt.includes('要点大纲')) {
        outlineAttempt += 1
        if (outlineAttempt === 1) {
          replyText(res, JSON.stringify({ sections: [] }))
          return
        }
        replyText(res, outlinePayload(['当日概览'], ['核心里程碑X']))
        return
      }
      defaultResponder(body, res)
    }
    const service = createService()
    const report = await service.generate({ type: 'daily', scope })
    expect(outlineAttempt).toBe(2)
    expect(requests.length).toBe(2 + REPORT_HEADINGS.daily.length)
    expect(promptText(requests[1])).toContain('上一次输出不是有效 JSON')
    expect(report.warnings).not.toContain('OUTLINE_FALLBACK')
    const overviewRequest = requests[2]
    expect(promptText(overviewRequest)).toContain('核心里程碑X')
  })

  it('章节引用校验：非法编号被剔除，空章节写信息不足文案', async () => {
    seedThree()
    responder = (body, res) => {
      const prompt = promptText(body)
      if (prompt.includes('要点大纲')) {
        replyText(res, outlinePayload())
        return
      }
      const heading = prompt.match(/请撰写「(.+?)」章节/)?.[1] ?? ''
      if (heading === '需回复') {
        replyText(res, '')
        return
      }
      replyText(res, `根据 [1] 与 [99]，${heading}要点。\n- 无效引用 [88]`)
    }
    const service = createService()
    const report = await service.generate({ type: 'daily', scope })
    const replySection = report.sections.find((section) => section.heading === '需回复')
    expect(replySection).toBeTruthy()
    expect(replySection?.contentMarkdown).toContain('未找到相关依据')
    expect(replySection?.items.every((item) => item.citations.length === 0)).toBe(true)
    const overview = report.sections.find((section) => section.heading === '当日概览')
    expect(overview?.contentMarkdown).not.toContain('[99]')
    expect(overview?.contentMarkdown).not.toContain('[88]')
    expect(overview?.items[0].citations.map((citation) => citation.n)).toEqual([1])
  })

  it('源邮件不足3封标记警告，无邮件拒绝生成，输入过大拒绝生成，未配置AI明确报错', async () => {
    const service = createService()
    const emptyError = await service.generate({ type: 'daily', scope }).catch((error: unknown) => error)
    expect(emptyError).toBeInstanceOf(ReportError)
    expect((emptyError as ReportError).code).toBe('NO_SOURCE')

    addMessage('m1', '报价单 12 月', '总价 120000 元。')
    addMessage('m2', '交付计划', '请确认周五交付。')
    const small = await service.generate({ type: 'daily', scope })
    expect(small.warnings).toContain('LOW_SOURCE_WARNING')
    expect(small.status).toBe('done')

    const tooLarge = createService({ maxInputChars: 120 })
    const largeError = await tooLarge.generate({ type: 'daily', scope }).catch((error: unknown) => error)
    expect(largeError).toBeInstanceOf(ReportError)
    expect((largeError as ReportError).code).toBe('INPUT_TOO_LARGE')

    const beforeCount = (db.prepare('SELECT COUNT(*) AS c FROM reports').get() as { c: number }).c
    const noAi = new ReportService(db, query, { now: () => clock })
    const aiError = await noAi.generate({ type: 'daily', scope }).catch((error: unknown) => error)
    expect(aiError).toBeInstanceOf(ReportError)
    expect((aiError as ReportError).code).toBe('NO_AI_CONFIG')
    expect((db.prepare('SELECT COUNT(*) AS c FROM reports').get() as { c: number }).c).toBe(beforeCount)
  })

  it('模型章节失败时保留已完成章节并标记 partial，其余章节补信息不足文案', async () => {
    seedThree()
    let sectionCount = 0
    responder = (body, res) => {
      const prompt = promptText(body)
      if (prompt.includes('要点大纲')) {
        replyText(res, outlinePayload())
        return
      }
      sectionCount += 1
      if (sectionCount <= 2) {
        defaultResponder(body, res)
        return
      }
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'bad request' } }))
    }
    const service = createService()
    const report = await service.generate({ type: 'daily', scope })
    expect(report.status).toBe('partial')
    expect(report.warnings).toContain('SECTION_GENERATION_FAILED')
    expect(report.sections.length).toBe(REPORT_HEADINGS.daily.length)
    expect(report.sections[0].contentMarkdown).toContain('当日概览要点')
    expect(report.sections[1].contentMarkdown).toContain('重要邮件要点')
    expect(report.sections[2].contentMarkdown).toContain('未找到相关依据')
    expect(report.sections[3].contentMarkdown).toContain('未找到相关依据')
    const stored = service.get(report.id)
    expect(stored.status).toBe('partial')
    expect(stored.contentMarkdown).toContain('当日概览要点')
  })

  it('报告引用随邮件内容变化标记 stale，邮件缺失标 missing，删除报告后不可读取，并受500份上限约束', async () => {
    seedThree()
    const service = createService()
    const report = await service.generate({ type: 'weekly', scope })
    expect(service.get(report.id).citationsStale).toBe(false)
    expect(service.get(report.id).missingCitationIds).toEqual([])

    db.prepare("UPDATE messages SET content_hash = 'changed-hash' WHERE id = 'm1'").run()
    const stale = service.get(report.id)
    expect(stale.citationsStale).toBe(true)

    db.prepare("DELETE FROM messages WHERE id = 'm1'").run()
    const missing = service.get(report.id)
    expect(missing.missingCitationIds).toContain('m1')
    expect(missing.citations.find((citation) => citation.messageId === 'm1')?.missing).toBe(true)
    expect(missing.contentMarkdown).toContain('根据')

    expect(service.delete(report.id)).toBe(true)
    expect(() => service.get(report.id)).toThrowError(/不存在/)
    expect(service.delete(report.id)).toBe(false)

    const insert = db.prepare(
      `INSERT INTO reports(id, type, title, scope_json, content_markdown, outline_json, citations_json, insight_ids_json, model, provider_name, thinking_enabled, thinking_depth, source_count, status, created_at, updated_at)
       VALUES (?, 'daily', '旧报告', '{}', '', NULL, '[]', '[]', 'report-model', 'ReportAI', 0, NULL, 0, 'done', 1, 1)`,
    )
    const insertMany = db.transaction(() => {
      for (let i = 0; i < 500; i += 1) insert.run(`old-${i}`)
    })
    insertMany()
    const limitError = await service.generate({ type: 'daily', scope }).catch((error: unknown) => error)
    expect(limitError).toBeInstanceOf(ReportError)
    expect((limitError as ReportError).code).toBe('REPORT_LIMIT')
  })

  it('报告出站提示词脱敏主题、发件人与正文，并还原流式返回占位符', async () => {
    addMessage('m-sec-report', '报价 13800138000', '请联系 13900139000 或 client@example.com', {
      from: { name: '', email: 'sender@client.cn' },
      sentAt: clock - 1 * 3_600_000,
    })
    responder = (body, res) => {
      const prompt = promptText(body)
      if (prompt.includes('要点大纲')) {
        replyText(res, outlinePayload())
        return
      }
      replyText(res, '根据 [1]，请联系【手机号_1】。')
    }
    const service = createService()
    const report = await service.generate({ type: 'daily', scope })
    const allPrompts = requests.map((body) => promptText(body)).join('\n')
    for (const sensitive of ['13800138000', '13900139000', 'client@example.com', 'sender@client.cn']) {
      expect(allPrompts).not.toContain(sensitive)
    }
    expect(allPrompts).toContain('【手机号_1】')
    expect(allPrompts).toContain('【邮箱_1】')
    expect(report.contentMarkdown).toContain('13800138000')
    expect(report.contentMarkdown).not.toContain('【手机号_1】')
  })
})
