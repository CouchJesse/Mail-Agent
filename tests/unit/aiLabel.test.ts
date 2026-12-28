import http from 'node:http'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { VaultService, type CryptoProvider } from '../../src/main/security/vault'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { ProviderService } from '../../src/main/services/ai/providerService'
import {
  LabelService,
  LABEL_BATCH_SIZE,
  LABEL_BODY_LIMIT,
  LABEL_CONFIDENCE_THRESHOLD,
  MAX_CORRECTION_SAMPLES,
  KEYWORD_FALLBACK_RULES,
  classifyByKeywords,
} from '../../src/main/services/ai/labelService'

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

const servers: MockServer[] = []
let responder: (body: Record<string, unknown>, res: http.ServerResponse) => void
let captured: Array<Record<string, unknown>>

async function startServer(): Promise<MockServer> {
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
      responder(body, res)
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

function replyText(res: http.ServerResponse, content: string): void {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  res.write(sseData({ choices: [{ delta: { content } }] }))
  res.write(
    sseData({
      choices: [{ delta: {}, finish_reason: 'stop' }],
      usage: { prompt_tokens: 100, completion_tokens: 30, completion_tokens_details: { reasoning_tokens: 0 } },
    }),
  )
  res.end('data: [DONE]\n\n')
}

function validJson(overrides: Partial<{ category: string; importance: string; confidence: number; reason: string }> = {}): string {
  return JSON.stringify({
    category: '通知',
    importance: '中',
    confidence: 0.9,
    reason: '判断依据',
    ...overrides,
  })
}

function systemPrompt(body: Record<string, unknown>): string {
  const messages = (body.messages ?? []) as Array<{ role: string; content: string }>
  return messages.find((item) => item.role === 'system')?.content ?? ''
}

function lastUserContent(body: Record<string, unknown>): string {
  const messages = (body.messages ?? []) as Array<{ role: string; content: string }>
  const users = messages.filter((item) => item.role === 'user')
  return users[users.length - 1]?.content ?? ''
}

function allUserContent(body: Record<string, unknown>): string {
  const messages = (body.messages ?? []) as Array<{ role: string; content: string }>
  return messages
    .filter((item) => item.role === 'user')
    .map((item) => item.content)
    .join('\n')
}

let db: Database.Database
let vault: VaultService
let write: MailWriteService
let providers: ProviderService
let label: LabelService
let clock: number
let server: MockServer

beforeEach(async () => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  vault = new VaultService(db, fakeCrypto)
  write = new MailWriteService(db)
  clock = new Date(2026, 11, 22, 12, 0, 0).getTime()
  captured = []
  server = await startServer()
  responder = (_body, res) => replyText(res, validJson())
  db.prepare(
    "INSERT INTO accounts(id, type, email, display_name, auth_type, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','李强','password','online',1,1)",
  ).run()
  db.prepare(
    "INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1','a1','收件箱','inbox',1,1)",
  ).run()
  providers = new ProviderService(db, { vault, now: () => clock })
  label = new LabelService(db, { providers, now: () => clock })
})

afterEach(async () => {
  await Promise.all(servers.splice(0).map((item) => item.close()))
})

function configureProvider(): void {
  providers.saveProvider({
    name: 'LabelAI',
    baseUrl: server.url,
    allowLocalGateway: true,
    apiKey: 'sk-label-key',
    models: ['label-model'],
    defaultModel: 'label-model',
  })
}

function addMessage(id: string, subject: string, body: string, flags?: Record<string, unknown>): void {
  const threadId = `t-${id}`
  const exists = db.prepare('SELECT id FROM message_threads WHERE id = ?').get(threadId)
  if (!exists) {
    db.prepare(
      "INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES (?, 'a1', ?, 1, 1)",
    ).run(threadId, subject)
  }
  write.upsertMessage({
    id,
    accountId: 'a1',
    folderId: 'f1',
    threadId,
    subject,
    bodyText: body,
    attachmentNames: [],
    sentAt: clock,
    receivedAt: clock,
    from: [{ name: '王敏', email: 'wangmin@example.com' }],
    to: [{ name: '李强', email: 'me@example.com' }],
    ...(flags ? { flags } : {}),
  })
}

function getMeta(id: string): Record<string, unknown> | undefined {
  return db.prepare('SELECT * FROM message_ai_meta WHERE message_id = ?').get(id) as Record<string, unknown> | undefined
}

function getMessage(id: string): Record<string, unknown> {
  return db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as Record<string, unknown>
}

function getLabels(id: string): Array<{ name: string; source: string }> {
  return db
    .prepare(
      'SELECT l.name AS name, ml.source AS source FROM message_labels ml JOIN labels l ON l.id = ml.label_id WHERE ml.message_id = ? ORDER BY l.name ASC',
    )
    .all(id) as Array<{ name: string; source: string }>
}

function importantViewIds(): string[] {
  return (
    db
      .prepare(
        "SELECT m.id FROM messages m WHERE m.importance = 'high' OR EXISTS (SELECT 1 FROM message_ai_meta am WHERE am.message_id = m.id AND am.importance = 'high') ORDER BY m.id ASC",
      )
      .all() as Array<{ id: string }>
  ).map((row) => row.id)
}

describe('标签常量与关键词兜底', () => {
  it('批大小、截断长度、置信度阈值、修正样例上限与关键词表', () => {
    expect(LABEL_BATCH_SIZE).toBe(20)
    expect(LABEL_BODY_LIMIT).toBe(1500)
    expect(LABEL_CONFIDENCE_THRESHOLD).toBe(0.6)
    expect(MAX_CORRECTION_SAMPLES).toBe(20)
    expect(Object.keys(KEYWORD_FALLBACK_RULES)).toEqual(expect.arrayContaining(['账单', '会议', '推广', '通知']))
    expect(classifyByKeywords('请查收 12 月账单发票', '请及时付款').category).toBe('账单')
    expect(classifyByKeywords('会议邀请：项目周会', '请确认日程').category).toBe('会议')
    expect(classifyByKeywords('限时优惠促销，点此退订', '').category).toBe('推广')
    expect(classifyByKeywords('系统通知', '服务维护公告').category).toBe('通知')
  })
})

describe('LabelService 队列与模型调用', () => {
  it('队列每批 20 封、正文截断 1500、JSON 输出落库与 AI 来源标记', async () => {
    configureProvider()
    const ids: string[] = []
    for (let i = 1; i <= 25; i += 1) {
      const idx = String(i).padStart(2, '0')
      const id = `q-${idx}`
      addMessage(id, `主题 ${idx}`, i === 1 ? `正文开始${'甲'.repeat(1600)}结束后标记` : `正文内容 ${i}`)
      ids.push(id)
    }
    const enqueued = label.enqueue(ids)
    expect(enqueued.skipped).toEqual([])
    expect(enqueued.jobIds).toHaveLength(2)
    const jobRows = db
      .prepare("SELECT target_ids_json FROM ai_jobs WHERE type = 'label' ORDER BY rowid ASC")
      .all() as Array<{ target_ids_json: string }>
    expect((JSON.parse(jobRows[0].target_ids_json) as string[]).length).toBe(20)
    expect((JSON.parse(jobRows[1].target_ids_json) as string[]).length).toBe(5)

    const summary = await label.processQueue()
    expect(summary.batches).toBe(2)
    expect(summary.results).toHaveLength(25)
    expect(summary.results.every((item) => item.source === 'ai' && item.status === 'labeled')).toBe(true)
    expect(captured).toHaveLength(25)
    expect(captured[0].response_format).toEqual({ type: 'json_object' })

    const firstSent = lastUserContent(captured[0])
    expect(firstSent).toContain('正文开始')
    expect(firstSent).not.toContain('结束后标记')
    expect(firstSent).not.toContain('甲'.repeat(1500))
    expect(firstSent).toContain('甲'.repeat(100))
    const system = systemPrompt(captured[0])
    expect(system).toContain('待处理')
    expect(system).toContain('需回复')
    expect(system).toContain('账单')
    expect(system).toContain('会议')
    expect(system).toContain('推广')
    expect(system).toContain('置信度')

    const meta = getMeta('q-01')
    expect(meta?.category).toBe('通知')
    expect(meta?.importance).toBe('medium')
    expect(meta?.confidence).toBe(0.9)
    expect(meta?.reason).toBe('判断依据')
    expect(meta?.label_source).toBe('ai')
    expect(meta?.needs_review).toBe(0)
    expect(getMessage('q-01').importance).toBe('medium')
    expect(getLabels('q-01')).toEqual([{ name: '通知', source: 'AI' }])
    const labelRow = db.prepare("SELECT name, source FROM labels WHERE name = '通知'").get() as
      | { name: string; source: string }
      | undefined
    expect(labelRow).toEqual({ name: '通知', source: 'AI' })
    const jobs = db.prepare("SELECT status, attempts FROM ai_jobs WHERE type = 'label'").all() as Array<{
      status: string
      attempts: number
    }>
    expect(jobs.every((job) => job.status === 'done' && job.attempts === 1)).toBe(true)

    // 已处理邮件不重复入队
    const again = label.enqueue(['q-01'])
    expect(again.queuedIds).toEqual([])
    expect(again.skipped).toEqual([{ messageId: 'q-01', reason: 'already_labeled' }])
  })

  it('stop_processing 跳过且设置开启后仍执行', async () => {
    configureProvider()
    addMessage('s-1', '普通邮件', '这是一封普通工作邮件')
    addMessage('s-2', '停止处理规则邮件', '规则命中停止处理')
    addMessage('s-3', '标记停止处理邮件', '标志位标记停止处理', { stop_processing: true })

    const first = label.enqueue(['s-1', 's-2', 's-3'], { stopProcessingIds: ['s-2'] })
    expect(first.queuedIds).toEqual(['s-1'])
    expect(first.skipped).toEqual([
      { messageId: 's-2', reason: 'stop_processing' },
      { messageId: 's-3', reason: 'stop_processing' },
    ])
    const firstRun = await label.processQueue()
    expect(firstRun.results).toHaveLength(1)
    expect(captured).toHaveLength(1)

    db.prepare('INSERT OR REPLACE INTO app_settings(key, value_json) VALUES (?, ?)').run(
      'ai.autoLabelOnStopProcessing',
      'true',
    )
    const second = label.enqueue(['s-2', 's-3'], { stopProcessingIds: ['s-2'] })
    expect(second.queuedIds.slice().sort()).toEqual(['s-2', 's-3'])
    const secondRun = await label.processQueue()
    expect(secondRun.results).toHaveLength(2)
    expect(captured).toHaveLength(3)
  })

  it('JSON 校验失败重试一次；重试仍非法则降级关键词兜底', async () => {
    configureProvider()
    addMessage('v-1', '发票账单', '请查收发票账单并安排付款')
    let calls = 0
    responder = (_body, res) => {
      calls += 1
      if (calls === 1) {
        replyText(res, JSON.stringify({ category: '乱写', importance: '紧急', confidence: 2, reason: '' }))
      } else {
        replyText(res, validJson({ category: '账单', importance: '高', confidence: 0.92, reason: '包含发票与付款信息' }))
      }
    }
    label.enqueue(['v-1'])
    const summary = await label.processQueue()
    expect(summary.results).toHaveLength(1)
    expect(summary.results[0]).toMatchObject({
      messageId: 'v-1',
      source: 'ai',
      status: 'labeled',
      category: '账单',
      importance: 'high',
      retries: 1,
    })
    expect(captured).toHaveLength(2)
    const messages = captured[1].messages as Array<{ role: string; content: string }>
    expect(messages.length).toBeGreaterThanOrEqual(4)
    expect(allUserContent(captured[1])).toContain('上一次输出不符合约定')
    expect(getMeta('v-1')?.category).toBe('账单')
    expect(getMeta('v-1')?.importance).toBe('high')
    expect(getMessage('v-1').importance).toBe('high')

    addMessage('v-2', '会议邀请', '项目周会会议邀请，请确认日程')
    responder = (_body, res) => replyText(res, JSON.stringify({ category: '会议', importance: '高', confidence: 1.5, reason: 'x' }))
    const before = captured.length
    label.enqueue(['v-2'])
    const fallbackSummary = await label.processQueue()
    expect(captured.length - before).toBe(2)
    expect(fallbackSummary.results[0]).toMatchObject({
      messageId: 'v-2',
      source: 'fallback',
      status: 'labeled',
      category: '会议',
      confidence: null,
    })
    expect(getMeta('v-2')?.label_source).toBe('fallback')
    expect(getMeta('v-2')?.confidence).toBeNull()
  })

  it('置信度低于 0.6 不写正式标签并置 needs_review，恰好 0.6 正常打标', async () => {
    configureProvider()
    addMessage('c-1', '客户询价', '请确认 12 月报价')
    addMessage('c-2', '合同确认', '请确认合同条款')
    responder = (body, res) => {
      const sent = lastUserContent(body)
      if (sent.includes('报价')) {
        replyText(res, validJson({ category: '需回复', importance: '高', confidence: 0.55, reason: '客户等待确认报价' }))
      } else {
        replyText(res, validJson({ category: '待处理', importance: '中', confidence: 0.6, reason: '需要跟进合同' }))
      }
    }
    label.enqueue(['c-1', 'c-2'])
    const summary = await label.processQueue()
    const low = summary.results.find((item) => item.messageId === 'c-1')
    expect(low).toMatchObject({
      source: 'ai',
      status: 'needs_review',
      category: '需回复',
      importance: 'high',
      confidence: 0.55,
    })
    expect(getLabels('c-1')).toEqual([])
    const metaLow = getMeta('c-1')
    expect(metaLow?.category).toBeNull()
    expect(metaLow?.importance).toBeNull()
    expect(metaLow?.needs_review).toBe(1)
    expect(metaLow?.suggested_category).toBe('需回复')
    expect(metaLow?.suggested_importance).toBe('high')
    expect(metaLow?.confidence).toBe(0.55)
    expect(getMessage('c-1').ai_status).toBe('needs_review')
    expect(getMessage('c-1').importance).toBeNull()
    expect(importantViewIds()).not.toContain('c-1')

    const ok = summary.results.find((item) => item.messageId === 'c-2')
    expect(ok).toMatchObject({ status: 'labeled', category: '待处理', importance: 'medium', confidence: 0.6 })
    expect(getMeta('c-2')?.needs_review).toBe(0)
    expect(getLabels('c-2')).toEqual([{ name: '待处理', source: 'AI' }])
    expect(getMessage('c-2').ai_status).toBe('done')

    // 待人工判断可 force 重新判断
    const forced = label.enqueue(['c-1'], { force: true })
    expect(forced.queuedIds).toEqual(['c-1'])
  })

  it('AI 标签不覆盖用户/规则标签，重要度为高进入智能视图', async () => {
    configureProvider()
    addMessage('p-1', '报价评审会议', '会议邀请：12 月报价评审')
    db.prepare("INSERT INTO labels(id, name, color, source, account_id, created_at) VALUES ('lu', '账单', NULL, 'user', NULL, 1)").run()
    db.prepare("INSERT INTO labels(id, name, color, source, account_id, created_at) VALUES ('lr', '通知', NULL, 'rule', NULL, 1)").run()
    db.prepare("INSERT INTO message_labels(message_id, label_id, source, created_at) VALUES ('p-1', 'lu', 'user', 1)").run()
    db.prepare("INSERT INTO message_labels(message_id, label_id, source, created_at) VALUES ('p-1', 'lr', 'rule', 1)").run()
    responder = (_body, res) =>
      replyText(res, validJson({ category: '会议', importance: '高', confidence: 0.88, reason: '包含会议邀请与日程' }))

    label.enqueue(['p-1'])
    await label.processQueue()
    const labels = getLabels('p-1')
    expect(labels).toContainEqual({ name: '账单', source: 'user' })
    expect(labels).toContainEqual({ name: '通知', source: 'rule' })
    expect(labels).toContainEqual({ name: '会议', source: 'AI' })
    expect(labels).toHaveLength(3)
    expect(getMeta('p-1')?.category).toBe('会议')
    expect(getMeta('p-1')?.importance).toBe('high')
    expect(getMessage('p-1').importance).toBe('high')
    expect(importantViewIds()).toContain('p-1')

    const again = label.enqueue(['p-1'])
    expect(again.queuedIds).toEqual([])
    expect(again.skipped).toEqual([{ messageId: 'p-1', reason: 'already_labeled' }])
    expect(captured).toHaveLength(1)
  })
})

describe('LabelService 修正样例与开关降级', () => {
  it('修正立即生效、样例脱敏、最多保留 20 条并进入少样本、关闭后不入样例、可清空', async () => {
    for (let i = 1; i <= 25; i += 1) {
      const idx = String(i).padStart(2, '0')
      const body = i === 25 ? '原始内容 25 联系电话 13800138000' : `原始内容 ${idx}`
      addMessage(`c-${idx}`, `修正主题${idx}`, body)
    }
    const categories = ['账单', '会议', '待处理', '需回复', '通知', '推广', '其他'] as const
    for (let i = 1; i <= 25; i += 1) {
      const idx = String(i).padStart(2, '0')
      const result = label.saveCorrection({
        messageId: `c-${idx}`,
        correctedCategory: categories[i % categories.length],
        correctedImportance: i % 3 === 0 ? 'high' : 'medium',
      })
      expect(result.sample).not.toBeNull()
      expect(result.category).toBe(categories[i % categories.length])
    }
    const samples = label.listCorrectionSamples()
    expect(samples).toHaveLength(20)
    expect(samples.some((item) => item.messageId === 'c-01')).toBe(false)
    expect(samples.some((item) => item.messageId === 'c-05')).toBe(false)
    expect(samples[0].messageId).toBe('c-25')
    expect(samples[0].snippet).toContain('修正主题25')
    expect(samples[0].snippet).not.toContain('13800138000')
    expect(samples[0].snippet).toContain('【手机号_1】')
    expect(getMeta('c-25')?.category).toBe(categories[25 % categories.length])
    expect(getMeta('c-25')?.label_source).toBe('correction')
    expect(getLabels('c-25').map((item) => item.name)).toContain(categories[25 % categories.length])

    configureProvider()
    addMessage('n-1', '新邮件一', '需要参考修正样例的邮件')
    label.enqueue(['n-1'])
    await label.processQueue()
    const promptWithSamples = systemPrompt(captured[captured.length - 1])
    expect(promptWithSamples).toContain('修正主题25')
    expect(promptWithSamples).toContain('→ 分类：')
    expect(promptWithSamples.split('- 摘要：').length - 1).toBe(20)
    expect(promptWithSamples).not.toContain('修正主题01')
    expect(promptWithSamples).not.toContain('修正主题05')

    providers.setAiSetting('correctionEnabled', false)
    addMessage('n-2', '新邮件二', '关闭修正样例后的邮件')
    label.enqueue(['n-2'])
    await label.processQueue()
    const promptWithoutSamples = systemPrompt(captured[captured.length - 1])
    expect(promptWithoutSamples).not.toContain('- 摘要：')
    expect(promptWithoutSamples).not.toContain('修正主题25')
    const skippedSample = label.saveCorrection({ messageId: 'n-2', correctedCategory: '会议' })
    expect(skippedSample.sample).toBeNull()
    expect(label.listCorrectionSamples()).toHaveLength(20)

    const cleared = label.clearCorrectionSamples()
    expect(cleared).toBe(20)
    expect(label.listCorrectionSamples()).toEqual([])
  })

  it('关闭自动标签不再生成且已有标签保留；队列暂停后重开可继续', async () => {
    configureProvider()
    addMessage('a-1', '已有标签邮件', '第一封邮件')
    label.enqueue(['a-1'])
    const first = await label.processQueue()
    expect(first.results).toHaveLength(1)
    const before = captured.length

    providers.setAiSetting('autoLabelEnabled', false)
    addMessage('a-2', '关闭后邮件', '第二封邮件')
    const enqueued = label.enqueue(['a-2'])
    expect(enqueued.queuedIds).toEqual([])
    expect(enqueued.jobIds).toEqual([])
    expect(enqueued.skipped).toEqual([{ messageId: 'a-2', reason: 'auto_label_disabled' }])
    const disabledRun = await label.processQueue()
    expect(disabledRun.results).toHaveLength(0)
    expect(captured.length).toBe(before)
    expect(getLabels('a-2')).toEqual([])
    expect(getMeta('a-2')).toBeUndefined()

    // 关闭前已入队的任务暂停不丢，重新开启后继续处理
    providers.setAiSetting('autoLabelEnabled', true)
    addMessage('a-3', '暂停前入队邮件', '第三封邮件')
    label.enqueue(['a-3'])
    providers.setAiSetting('autoLabelEnabled', false)
    const paused = await label.processQueue()
    expect(paused.results).toHaveLength(0)
    expect(captured.length).toBe(before)
    const queuedJob = db.prepare("SELECT status FROM ai_jobs WHERE target_ids_json LIKE '%a-3%'").get() as
      | { status: string }
      | undefined
    expect(queuedJob?.status).toBe('queued')

    providers.setAiSetting('autoLabelEnabled', true)
    const resumed = await label.processQueue()
    expect(resumed.results.map((item) => item.messageId)).toEqual(['a-3'])
    expect(captured.length).toBe(before + 1)
    // 已有标签保留
    expect(getLabels('a-1')).toEqual([{ name: '通知', source: 'AI' }])
  })

  it('AI 不可用或调用失败降级关键词分类 fallback 且不展示置信度', async () => {
    addMessage('f-1', '发票账单', '您有一张发票账单待支付，请及时付款')
    addMessage('f-2', '会议邀请', '会议邀请：项目周会，请确认日程')
    addMessage('f-3', '限时活动', '限时优惠促销，点此退订')
    addMessage('f-4', '系统通知', '系统通知：服务维护公告')

    const enqueued = label.enqueue(['f-1', 'f-2', 'f-3', 'f-4'])
    expect(enqueued.queuedIds).toHaveLength(4)
    const summary = await label.processQueue()
    expect(captured).toHaveLength(0)
    expect(summary.results).toHaveLength(4)
    const byId = new Map(summary.results.map((item) => [item.messageId, item]))
    expect(byId.get('f-1')).toMatchObject({ source: 'fallback', status: 'labeled', category: '账单', confidence: null })
    expect(byId.get('f-2')).toMatchObject({ source: 'fallback', status: 'labeled', category: '会议', confidence: null })
    expect(byId.get('f-3')).toMatchObject({ source: 'fallback', status: 'labeled', category: '推广', confidence: null })
    expect(byId.get('f-4')).toMatchObject({ source: 'fallback', status: 'labeled', category: '通知', confidence: null })

    for (const [id, expected] of [
      ['f-1', '账单'],
      ['f-2', '会议'],
      ['f-3', '推广'],
      ['f-4', '通知'],
    ] as const) {
      const meta = getMeta(id)
      expect(meta?.category).toBe(expected)
      expect(meta?.importance).toBe('medium')
      expect(meta?.confidence).toBeNull()
      expect(meta?.label_source).toBe('fallback')
      expect(meta?.needs_review).toBe(0)
      expect(String(meta?.reason)).toContain('关键词兜底')
      expect(getLabels(id)).toEqual([{ name: expected, source: 'fallback' }])
      expect(getMessage(id).importance).toBe('medium')
      expect(getMessage(id).ai_status).toBe('fallback')
    }
    expect(importantViewIds()).toEqual([])
  })
})
