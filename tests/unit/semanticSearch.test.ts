import http from 'node:http'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { VaultService, type CryptoProvider } from '../../src/main/security/vault'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { SearchService } from '../../src/main/services/SearchService'
import { ProviderService } from '../../src/main/services/ai/providerService'
import {
  SemanticSearchService,
  SEMANTIC_TIMEOUT_MS,
  SEMANTIC_CACHE_TTL_MS,
  applyRerankOrder,
} from '../../src/main/services/ai/semanticSearch'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'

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
      usage: { prompt_tokens: 80, completion_tokens: 30, completion_tokens_details: { reasoning_tokens: 0 } },
    }),
  )
  res.end('data: [DONE]\n\n')
}

function replyError(res: http.ServerResponse, status: number, message: string): void {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ error: { message } }))
}

function intentJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    timeRange: null,
    people: [],
    topics: [],
    attachment: null,
    actions: [],
    keywords: [],
    filters: null,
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
let search: SearchService
let providers: ProviderService
let semantic: SemanticSearchService
let server: MockServer
let clock: number

function localMs(year: number, month: number, day: number, hour = 10): number {
  return new Date(year, month - 1, day, hour, 0, 0, 0).getTime()
}

beforeEach(async () => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  vault = new VaultService(db, fakeCrypto)
  write = new MailWriteService(db)
  search = new SearchService(db)
  clock = localMs(2026, 12, 22, 12)
  captured = []
  server = await startServer()
  responder = (_body, res) => replyText(res, intentJson())
  db.prepare(
    "INSERT INTO accounts(id, type, email, display_name, auth_type, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','李强','password','online',1,1)",
  ).run()
  db.prepare(
    "INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1','a1','收件箱','inbox',1,1)",
  ).run()
  providers = new ProviderService(db, { vault, now: () => clock })
  semantic = new SemanticSearchService(db, { providers, search, now: () => clock })
})

afterEach(async () => {
  await Promise.all(servers.splice(0).map((item) => item.close()))
})

function configureProvider(): void {
  providers.saveProvider({
    name: 'SearchAI',
    baseUrl: server.url,
    allowLocalGateway: true,
    apiKey: 'sk-search-key',
    models: ['search-model'],
    defaultModel: 'search-model',
  })
}

interface SeedOptions {
  from?: { name: string; email: string } | Array<{ name: string; email: string }>
  to?: { name: string; email: string } | Array<{ name: string; email: string }>
  sentAt?: number
  attachmentNames?: string[]
  flags?: Record<string, unknown>
  threadId?: string
}

function addMessage(id: string, subject: string, body: string, options: SeedOptions = {}): void {
  const threadId = options.threadId ?? `t-${id}`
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
    attachmentNames: options.attachmentNames ?? [],
    sentAt: options.sentAt ?? clock - 3_600_000,
    receivedAt: options.sentAt ?? clock - 3_600_000,
    from: options.from
      ? Array.isArray(options.from)
        ? options.from
        : [options.from]
      : [{ name: '王敏', email: 'wangmin@example.com' }],
    to: options.to
      ? Array.isArray(options.to)
        ? options.to
        : [options.to]
      : [{ name: '李强', email: 'me@example.com' }],
    ...(options.flags ? { flags: options.flags } : {}),
  })
}

function addAttachmentText(messageId: string, attachmentId: string, filename: string, contentType: string, text: string): void {
  db.prepare(
    `INSERT INTO attachments(id, message_id, filename, content_type, size_bytes, state, text_status, created_at, updated_at)
     VALUES (?, ?, ?, ?, 100, 'local', 'done', 1, 1)`,
  ).run(attachmentId, messageId, filename, contentType)
  db.prepare(
    `INSERT INTO attachment_texts(attachment_id, message_id, status, text, text_len, text_hash, extractor, extracted_at)
     VALUES (?, ?, 'done', ?, ?, 'hash', 'test', 1)`,
  ).run(attachmentId, messageId, text, text.length)
  const row = db.prepare('SELECT rowid AS rowid FROM attachment_texts WHERE attachment_id = ?').get(attachmentId) as {
    rowid: number
  }
  db.prepare('INSERT INTO attachment_texts_fts(rowid, text) VALUES (?, ?)').run(row.rowid, text)
}

function addSummary(messageId: string, value: Record<string, unknown>): void {
  db.prepare('UPDATE messages SET ai_summary_json = ? WHERE id = ?').run(JSON.stringify(value), messageId)
}

describe('语义搜索常量与纯函数', () => {
  it('超时 6 秒、缓存 TTL 10 分钟；重排只能调整现有候选顺序', () => {
    expect(SEMANTIC_TIMEOUT_MS).toBe(6000)
    expect(SEMANTIC_CACHE_TTL_MS).toBe(10 * 60 * 1000)
    const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    expect(applyRerankOrder(items, ['unknown', 'c', 'c', 'a']).map((item) => item.id)).toEqual(['c', 'a', 'b'])
    expect(applyRerankOrder(items, []).map((item) => item.id)).toEqual(['a', 'b', 'c'])
    expect(applyRerankOrder(items, ['a']).map((item) => item.id)).toEqual(['a', 'b', 'c'])
  })
})

describe('SemanticSearchService 意图解析与回退', () => {
  it('查询少于 4 字直接走关键词，不调用模型', async () => {
    addMessage('short-1', '报价单 12 月', '请查收报价')
    const res = await semantic.search({ query: '报价', mode: 'semantic' })
    expect(captured).toHaveLength(0)
    expect(res.fallback).toBe(true)
    expect(res.fallbackReason).toBe('query_too_short')
    expect(res.hint).toContain('关键词')
    expect(res.items.map((item) => item.id)).toContain('short-1')
  })

  it('解析 JSON schema、脱敏还原、忽略无法映射条件、实体与附件及时间过滤', async () => {
    configureProvider()
    addMessage('i-1', '报价单 12 月', '王敏表示 45 天账期可以接受', {
      from: { name: '王敏', email: 'wangmin@client.cn' },
      sentAt: localMs(2026, 12, 18, 10),
      attachmentNames: ['12月报价单.pdf'],
    })
    addMessage('i-2', '报价单 11 月', '王敏旧报价', {
      from: { name: '王敏', email: 'wangmin@client.cn' },
      sentAt: localMs(2026, 11, 3, 10),
      attachmentNames: ['11月报价单.pdf'],
    })
    responder = (_body, res) => {
      replyText(
        res,
        intentJson({
          timeRange: { from: '2026-12-15', to: '2026-12-21', label: '上周' },
          people: ['王敏'],
          topics: ['报价'],
          attachment: { filenameKeywords: ['报价单'], types: ['pdf'], contentKeywords: ['账期'] },
          actions: ['send_now'],
          keywords: ['报价单', '【手机号_1】'],
          filters: { region: 'east', starredOnly: false },
          unknownRoot: true,
        }),
      )
    }
    const query = '上周王敏发来的报价单附件，电话 13800138000'
    const res = await semantic.search({ query, mode: 'semantic' })
    expect(res.fallback).toBe(false)
    expect(res.cacheHit).toBe(false)
    expect(res.mode).toBe('semantic')
    expect(res.intent).not.toBeNull()
    expect(res.intent).toMatchObject({
      timeRange: { from: '2026-12-15', to: '2026-12-21', label: '上周' },
      people: ['王敏'],
      topics: ['报价'],
      attachment: { filenameKeywords: ['报价单'], types: ['pdf'], contentKeywords: ['账期'] },
      actions: [],
    })
    expect(res.intent?.keywords).toEqual(['报价单', '13800138000'])
    expect(res.intent?.filters).toMatchObject({ starredOnly: false })
    expect(res.intent?.ignored.some((item) => item.includes('send_now'))).toBe(true)
    expect(res.intent?.ignored.some((item) => item.includes('region'))).toBe(true)
    expect(res.intent?.ignored.some((item) => item.includes('unknownRoot'))).toBe(true)

    expect(captured).toHaveLength(1)
    expect(captured[0].response_format).toEqual({ type: 'json_object' })
    expect(captured[0].temperature).toBe(0.1)
    const system = systemPrompt(captured[0])
    expect(system).toContain('当前时间')
    expect(system).toContain('时区')
    expect(system).toContain('2026-12-22')
    const sent = lastUserContent(captured[0])
    expect(sent).toContain('【手机号_1】')
    expect(sent).not.toContain('13800138000')

    expect(res.items.map((item) => item.id)).toContain('i-1')
    expect(res.items.map((item) => item.id)).not.toContain('i-2')
    const hit = res.items.find((item) => item.id === 'i-1')
    expect(hit?.matchedIn).toEqual(expect.arrayContaining(['subject']))
  })

  it('非法 JSON 结果重试一次后回退关键词；空意图提示未识别条件并展示关键词结果', async () => {
    configureProvider()
    addMessage('inv-1', '报价单附件', '报价单附件正文')
    search.rebuildFts()
    responder = (_body, res) => replyText(res, JSON.stringify({ people: '王敏', actions: 'unreplied' }))
    const invalid = await semantic.search({ query: '报价单附件', mode: 'semantic' })
    expect(captured).toHaveLength(2)
    expect(invalid.fallback).toBe(true)
    expect(invalid.fallbackReason).toBe('invalid_intent')
    expect(invalid.hint).toContain('解析失败')
    expect(invalid.hint?.includes('关键词')).toBe(true)
    expect(invalid.items.map((item) => item.id)).toContain('inv-1')
    expect(invalid.intent).toBeNull()

    responder = (_body, res) => replyText(res, intentJson())
    const empty = await semantic.search({ query: '报价单附件', mode: 'semantic' })
    expect(captured).toHaveLength(3)
    expect(empty.fallback).toBe(true)
    expect(empty.fallbackReason).toBe('empty_intent')
    expect(empty.hint).toContain('未识别到可检索条件')
    expect(empty.items.map((item) => item.id)).toContain('inv-1')
  })

  it('无配置、调用失败与 6 秒超时均回退关键词并给出提示', async () => {
    addMessage('fb-1', '报价单附件', '报价单附件正文')
    search.rebuildFts()

    // 无配置
    const noProvider = await semantic.search({ query: '报价单附件', mode: 'semantic' })
    expect(captured).toHaveLength(0)
    expect(noProvider.fallback).toBe(true)
    expect(noProvider.fallbackReason).toBe('ai_unavailable')
    expect(noProvider.hint).toContain('尚未配置 AI 服务')
    expect(noProvider.hint).toContain('关键词')
    expect(noProvider.items.map((item) => item.id)).toContain('fb-1')

    // 调用失败
    configureProvider()
    responder = (_body, res) => replyError(res, 400, 'bad request')
    const failed = await semantic.search({ query: '报价单附件', mode: 'semantic' })
    expect(captured).toHaveLength(1)
    expect(failed.fallback).toBe(true)
    expect(failed.fallbackReason).toBe('ai_failed')
    expect(failed.hint).toContain('关键词')
    expect(failed.items.map((item) => item.id)).toContain('fb-1')

    // 超时（注入短超时验证逻辑，常量默认 6000ms）
    const timeoutService = new SemanticSearchService(db, {
      providers,
      search,
      now: () => clock,
      timeoutMs: 60,
    })
    responder = () => {
      // 故意不响应，等待客户端超时中止
    }
    const started = Date.now()
    const timedOut = await timeoutService.search({ query: '报价单附件', mode: 'semantic' })
    expect(Date.now() - started).toBeLessThan(2000)
    expect(timedOut.fallback).toBe(true)
    expect(timedOut.fallbackReason).toBe('timeout')
    expect(timedOut.hint).toContain('超时')
    expect(timedOut.hint).toContain('关键词')
    expect(timedOut.items.map((item) => item.id)).toContain('fb-1')
  })

  it('实体别名匹配与 actions 映射过滤（unreplied / has_deadline）', async () => {
    configureProvider()
    addMessage('e-1', '报价单', '请查收报价', {
      threadId: 'te-1',
      from: { name: '王敏', email: 'wangmin@example.com' },
      sentAt: clock - 60_000,
    })
    addMessage('e-2', '报价单', '我发给王敏的报价', {
      threadId: 'te-2',
      from: { name: '李强', email: 'me@example.com' },
      to: [{ name: '王敏', email: 'wangmin@example.com' }],
      sentAt: clock - 30_000,
    })
    addMessage('e-4', '项目同步', '正文不出现姓名', {
      from: { name: 'Alice', email: 'alice@partner.com' },
      sentAt: clock - 60_000,
    })
    db.prepare(
      "INSERT INTO entity_aliases(alias, canonical, kind, created_at) VALUES ('A总', 'Alice', 'person', 1)",
    ).run()
    db.prepare(
      "INSERT INTO message_entities(message_id, kind, value, normalized, aliases_json, created_at) VALUES ('e-4', 'person', 'Alice', 'Alice', '[\"A总\"]', 1)",
    ).run()
    addMessage('e-3', '待办事项', '请处理待办事项', {
      from: { name: '张伟', email: 'zhang@client.cn' },
      sentAt: clock - 60_000,
    })
    addSummary('e-3', { conclusion: '需要发送合同', todos: [{ text: '发合同', due: '2026-12-23' }] })

    // 别名实体匹配
    responder = (_body, res) => replyText(res, intentJson({ people: ['A总'] }))
    const aliasResult = await semantic.search({ query: 'A总发来的项目同步邮件', mode: 'semantic' })
    expect(aliasResult.fallback).toBe(false)
    expect(aliasResult.items.map((item) => item.id)).toEqual(['e-4'])
    expect(aliasResult.items[0].matchedIn).toContain('entity')

    // actions: unreplied 过滤 + 未知 action 忽略
    responder = (_body, res) =>
      replyText(res, intentJson({ keywords: ['报价单'], actions: ['unreplied', 'send_now'] }))
    const unreplied = await semantic.search({ query: '找一下未回复的报价单邮件', mode: 'semantic' })
    expect(unreplied.fallback).toBe(false)
    expect(unreplied.items.map((item) => item.id)).toEqual(['e-1'])
    expect(unreplied.intent?.actions).toEqual(['unreplied'])
    expect(unreplied.intent?.ignored.some((item) => item.includes('send_now'))).toBe(true)

    // actions: has_deadline（无关键词时按结构化条件聚合候选）
    responder = (_body, res) => replyText(res, intentJson({ actions: ['has_deadline'] }))
    const deadline = await semantic.search({ query: '带截止日期的待办邮件', mode: 'semantic' })
    expect(deadline.fallback).toBe(false)
    expect(deadline.items.map((item) => item.id)).toContain('e-3')
    expect(deadline.items.map((item) => item.id)).not.toContain('e-1')
    expect(deadline.items.find((item) => item.id === 'e-3')?.matchedIn).toContain('filter')
  })
})

describe('SemanticSearchService 混合检索与排序', () => {
  it('合并全文/附件文本/AI 摘要/实体并去重，按字段权重与命中原因排序', async () => {
    configureProvider()
    const sameTime = clock - 3_600_000
    addMessage('h-subject', '报价单 12 月', '普通内容', { sentAt: sameTime })
    addMessage('h-attname', '普通主题一', '普通内容', { sentAt: sameTime, attachmentNames: ['报价单.pdf'] })
    addMessage('h-atttext', '普通主题二', '普通内容', { sentAt: sameTime, attachmentNames: ['条款.pdf'] })
    addAttachmentText('h-atttext', 'att-1', '条款.pdf', 'application/pdf', '报价单包含 45 天账期条款')
    addMessage('h-summary', '普通主题三', '普通内容', { sentAt: sameTime })
    addSummary('h-summary', { conclusion: '报价单已确认', points: [] })
    addMessage('h-body', '普通主题四', '邮件正文里面提到报价单内容', { sentAt: sameTime })
    addMessage('h-dupe', '报价单重复', '正文也包含报价单', { sentAt: sameTime, attachmentNames: ['报价单重复.pdf'] })

    responder = (_body, res) => replyText(res, intentJson({ keywords: ['报价单'] }))
    const res = await semantic.search({ query: '帮我找报价单相关的邮件', mode: 'semantic' })
    expect(res.fallback).toBe(false)
    const ids = res.items.map((item) => item.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toEqual(expect.arrayContaining(['h-subject', 'h-attname', 'h-atttext', 'h-summary', 'h-body', 'h-dupe']))

    const find = (id: string) => res.items.find((item) => item.id === id)
    expect(find('h-subject')?.matchedIn).toContain('subject')
    expect(find('h-attname')?.matchedIn).toContain('attachment_names')
    expect(find('h-atttext')?.matchedIn).toContain('attachment_text')
    expect(find('h-summary')?.matchedIn).toContain('ai_summary')
    expect(find('h-body')?.matchedIn).toContain('body_text')
    expect(find('h-dupe')?.matchedIn).toEqual(
      expect.arrayContaining(['subject', 'body_text', 'attachment_names']),
    )

    // 字段权重：附件名/主题 > 附件文本/AI 摘要 > 正文
    expect(find('h-subject')?.score ?? 0).toBeGreaterThan(find('h-atttext')?.score ?? 0)
    expect(find('h-attname')?.score ?? 0).toBeGreaterThan(find('h-summary')?.score ?? 0)
    expect(find('h-atttext')?.score ?? 0).toBeGreaterThan(find('h-body')?.score ?? 0)
    expect(find('h-summary')?.score ?? 0).toBeGreaterThan(find('h-body')?.score ?? 0)
    expect(ids.indexOf('h-body')).toBe(ids.length - 1)
    expect(ids.indexOf('h-subject')).toBeLessThan(ids.indexOf('h-atttext'))
    expect(ids.indexOf('h-attname')).toBeLessThan(ids.indexOf('h-atttext'))
  })

  it('时间衰减、星标与重要度加分，结构化 filters 生效并标注忽略条件', async () => {
    configureProvider()
    const recent = clock - 3_600_000
    addMessage('rank-star', '排序测试 星标', '普通内容', { sentAt: recent, flags: { flagged: true, seen: true } })
    addMessage('rank-normal', '排序测试 普通', '普通内容', { sentAt: recent, flags: { seen: true } })
    addMessage('rank-important', '排序测试 重要', '普通内容', { sentAt: recent, flags: { seen: true } })
    db.prepare("UPDATE messages SET importance = 'high' WHERE id = 'rank-important'").run()
    addMessage('rank-old', '排序测试 较早', '普通内容', { sentAt: clock - 90 * 86_400_000, flags: { seen: true } })
    responder = (_body, res) => replyText(res, intentJson({ keywords: ['排序测试'] }))
    const ranked = await semantic.search({ query: '找排序测试邮件', mode: 'semantic' })
    const score = (id: string) => ranked.items.find((item) => item.id === id)?.score ?? 0
    expect(score('rank-star')).toBeGreaterThan(score('rank-normal'))
    expect(score('rank-important')).toBeGreaterThan(score('rank-normal'))
    expect(score('rank-normal')).toBeGreaterThan(score('rank-old'))
    const ids = ranked.items.map((item) => item.id)
    expect(ids.indexOf('rank-star')).toBeLessThan(ids.indexOf('rank-normal'))
    expect(ids.indexOf('rank-normal')).toBeLessThan(ids.indexOf('rank-old'))

    // structured filters + 忽略未知筛选
    addMessage('f-unread-bill', '报价单 账单', '账单邮件', {
      flags: { seen: false },
      sentAt: recent,
    })
    db.prepare("INSERT INTO labels(id, name, color, source, account_id, created_at) VALUES ('lb', '账单', NULL, 'user', NULL, 1)").run()
    db.prepare("INSERT INTO message_labels(message_id, label_id, source, created_at) VALUES ('f-unread-bill', 'lb', 'user', 1)").run()
    addMessage('f-read-other', '报价单 其他', '已读其他邮件', {
      flags: { seen: true },
      sentAt: recent,
    })
    responder = (_body, res) =>
      replyText(
        res,
        intentJson({ keywords: ['报价单'], filters: { label: '账单', unreadOnly: true, region: 'east' } }),
      )
    const filtered = await semantic.search({ query: '找未读的账单报价单邮件', mode: 'semantic' })
    expect(filtered.fallback).toBe(false)
    expect(filtered.items.map((item) => item.id)).toEqual(['f-unread-bill'])
    expect(filtered.intent?.filters).toMatchObject({ label: '账单', unreadOnly: true })
    expect(filtered.intent?.ignored.some((item) => item.includes('region'))).toBe(true)
  })
})

describe('SemanticSearchService 缓存、重排与 IPC 接入', () => {
  it('解析缓存 10 分钟键含查询/范围/数据版本，数据版本变化失效', async () => {
    configureProvider()
    addMessage('cache-1', '报价单缓存测试', '请查收报价单')
    responder = (_body, res) => replyText(res, intentJson({ keywords: ['报价单'] }))
    const query = '帮我找出报价单邮件'

    const first = await semantic.search({ query, mode: 'semantic' })
    expect(first.fallback).toBe(false)
    expect(first.cacheHit).toBe(false)
    expect(captured).toHaveLength(1)
    expect(first.items.map((item) => item.id)).toContain('cache-1')

    const second = await semantic.search({ query, mode: 'semantic' })
    expect(second.cacheHit).toBe(true)
    expect(captured).toHaveLength(1)
    expect(second.items.map((item) => item.id)).toEqual(first.items.map((item) => item.id))

    clock += 9 * 60 * 1000
    const stillCached = await semantic.search({ query, mode: 'semantic' })
    expect(stillCached.cacheHit).toBe(true)
    expect(captured).toHaveLength(1)

    clock += 2 * 60 * 1000
    const expired = await semantic.search({ query, mode: 'semantic' })
    expect(expired.cacheHit).toBe(false)
    expect(captured).toHaveLength(2)

    // 数据版本变化（新邮件写入）使缓存失效
    addMessage('cache-2', '新邮件', '数据版本变化')
    const afterWrite = await semantic.search({ query, mode: 'semantic' })
    expect(afterWrite.cacheHit).toBe(false)
    expect(captured).toHaveLength(3)

    const cacheRows = db.prepare("SELECT key FROM app_settings WHERE key LIKE 'ai.semantic_cache.%'").all() as Array<{
      key: string
    }>
    expect(cacheRows.length).toBeGreaterThanOrEqual(2)
  })

  it('可选重排只调整候选顺序且候选不超过 50 条', async () => {
    configureProvider()
    addMessage('rr-1', '重排关键词 一', '普通内容')
    addMessage('rr-2', '重排关键词 二', '普通内容')
    responder = (body, res) => {
      if (systemPrompt(body).includes('重排')) {
        replyText(res, JSON.stringify({ order: ['not-exist', 'rr-2'] }))
      } else {
        replyText(res, intentJson({ keywords: ['重排关键词'] }))
      }
    }
    const reranked = await semantic.search({ query: '找重排关键词邮件', mode: 'semantic', rerank: true })
    expect(captured).toHaveLength(2)
    expect(reranked.rerankApplied).toBe(true)
    expect(reranked.items.map((item) => item.id)).toEqual(['rr-2', 'rr-1'])
    expect(new Set(reranked.items.map((item) => item.id)).size).toBe(2)

    // 候选上限 50（默认展示上限）与全量候选截断
    const bulkIds: string[] = []
    for (let i = 1; i <= 55; i += 1) {
      const id = `bulk-${String(i).padStart(2, '0')}`
      addMessage(id, `大量候选 ${id}`, '批量候选正文', { sentAt: clock - 10_000 })
      bulkIds.push(id)
    }
    responder = (body, res) => {
      if (systemPrompt(body).includes('重排')) {
        replyText(res, JSON.stringify({ order: [] }))
      } else {
        replyText(res, intentJson({ keywords: ['大量候选'] }))
      }
    }
    const bulk = await semantic.search({ query: '找一下大量候选邮件', mode: 'semantic', rerank: true })
    expect(bulk.items).toHaveLength(50)
    expect(bulk.rerankApplied).toBe(true)
    const rerankRequest = captured[captured.length - 1]
    const rerankPrompt = allUserContent(rerankRequest)
    expect(rerankPrompt).not.toContain('bulk-55')
    expect(rerankPrompt).toContain('bulk-01')
    expect(systemPrompt(rerankRequest)).toContain('不得新增或删除候选')
  })

  it('IPC：search:semantic 与 search:query mode=semantic 返回 fallback/intent/cacheHit', async () => {
    configureProvider()
    providers.setAiSetting('privacyAccepted', true)
    addMessage('ipc-1', '报价单 IPC', '请查收报价单')
    search.rebuildFts()
    responder = (_body, res) => replyText(res, intentJson({ keywords: ['报价单'] }))
    const handlers = createIpcHandlers(db, { vault, search, now: () => clock })

    const first = await handlers['search:semantic']({ query: '再找一下报价单邮件' })
    expect(first.ok).toBe(true)
    if (!first.ok) return
    expect(first.fallback).toBe(false)
    expect(first.cacheHit).toBe(false)
    expect(first.intent?.keywords).toEqual(['报价单'])
    expect(first.items.map((item) => item.id)).toContain('ipc-1')

    const viaQuery = await handlers['search:query']({ query: '再找一下报价单邮件', mode: 'semantic' })
    expect(viaQuery.ok).toBe(true)
    if (!viaQuery.ok) return
    expect(viaQuery.cacheHit).toBe(true)
    expect(viaQuery.items.map((item) => item.id)).toContain('ipc-1')

    const short = await handlers['search:semantic']({ query: '报价' })
    expect(short.ok).toBe(true)
    if (!short.ok) return
    expect(short.fallback).toBe(true)
    expect(short.fallbackReason).toBe('query_too_short')
    expect(short.items.map((item) => item.id)).toContain('ipc-1')
  })
})

describe('SemanticSearchService 出站脱敏安全', () => {
  it('重排候选主题中的手机号与邮箱在发送前脱敏', async () => {
    configureProvider()
    addMessage('sec-rr-1', '报价联系 13800138000', '普通正文')
    addMessage('sec-rr-2', '报价其他', '普通正文', { from: { name: '王敏', email: 'sec@client.cn' } })
    responder = (body, res) => {
      if (systemPrompt(body).includes('重排')) {
        replyText(res, JSON.stringify({ order: ['sec-rr-1', 'sec-rr-2'] }))
        return
      }
      replyText(res, intentJson({ keywords: ['报价'] }))
    }
    const result = await semantic.search({ query: '找报价邮件', mode: 'semantic', rerank: true })
    expect(result.rerankApplied).toBe(true)
    const rerankRequest = captured[captured.length - 1]
    const rerankPrompt = allUserContent(rerankRequest)
    expect(rerankPrompt).not.toContain('13800138000')
    expect(rerankPrompt).toContain('【手机号_1】')
  })
})
