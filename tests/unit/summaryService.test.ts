import http from 'node:http'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { VaultService, type CryptoProvider } from '../../src/main/security/vault'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { ProviderService } from '../../src/main/services/ai/providerService'
import { UsageService } from '../../src/main/services/ai/usageService'
import {
  SummaryService,
  buildAttachmentBlock,
  truncateBody,
  SUMMARY_BODY_LIMIT,
  ATTACHMENT_PER_CHAR_LIMIT,
  ATTACHMENT_TOTAL_CHAR_LIMIT,
  BATCH_CHUNK_SIZE,
  BATCH_CONCURRENCY,
  BATCH_MAX,
  THREAD_RECENT_FULL_LIMIT,
  THREAD_RECENT_ONLY_LIMIT,
  THREAD_RECENT_ONLY_THRESHOLD,
} from '../../src/main/services/ai/summaryService'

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
let server: MockServer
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

function replyJsonContent(res: http.ServerResponse, content: string, status = 200): void {
  if (status !== 200) {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: { message: content } }))
    return
  }
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  res.write(sseData({ choices: [{ delta: { content } }] }))
  res.write(
    sseData({
      choices: [{ delta: {}, finish_reason: 'stop' }],
      usage: { prompt_tokens: 100, completion_tokens: 50, completion_tokens_details: { reasoning_tokens: 0 } },
    }),
  )
  res.end('data: [DONE]\n\n')
}

function lastUserContent(body: Record<string, unknown>): string {
  const messages = (body.messages ?? []) as Array<{ role: string; content: string }>
  const userMessages = messages.filter((item) => item.role === 'user')
  return userMessages[userMessages.length - 1]?.content ?? ''
}

function systemPrompt(body: Record<string, unknown>): string {
  const messages = (body.messages ?? []) as Array<{ role: string; content: string }>
  return messages.find((item) => item.role === 'system')?.content ?? ''
}

let db: Database.Database
let vault: VaultService
let write: MailWriteService
let providers: ProviderService
let summary: SummaryService
let clock: number

beforeEach(async () => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  vault = new VaultService(db, fakeCrypto)
  write = new MailWriteService(db)
  clock = new Date(2026, 11, 22, 12, 0, 0).getTime()
  captured = []
  server = await startServer()
  responder = (_body, res) => replyJsonContent(res, '{}')
  db.prepare(
    "INSERT INTO accounts(id, type, email, auth_type, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','password','online',1,1)",
  ).run()
  db.prepare(
    "INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1','a1','收件箱','inbox',1,1)",
  ).run()
  db.prepare(
    "INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f-sent','a1','已发送','sent',1,1)",
  ).run()
  db.prepare(
    "INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t1','a1','报价',1,1)",
  ).run()
  providers = new ProviderService(db, {
    vault,
    now: () => clock,
    usage: new UsageService(db, { now: () => clock }),
  })
  summary = new SummaryService(db, { providers, now: () => clock })
})

afterEach(async () => {
  await Promise.all(servers.splice(0).map((item) => item.close()))
})

function createProvider(overrides: Record<string, unknown> = {}) {
  return providers.saveProvider({
    name: 'TestAI',
    baseUrl: server.url,
    allowLocalGateway: true,
    apiKey: 'sk-summary-key',
    models: ['sum-model'],
    defaultModel: 'sum-model',
    inputPricePerM: 1,
    outputPricePerM: 2,
    ...overrides,
  })
}

function seedMessage(input: {
  id: string
  threadId?: string
  folderId?: string
  subject: string
  bodyText: string
  snippet?: string
  sentAt?: number
  from?: Array<{ name: string; email: string }>
}): void {
  write.upsertMessage({
    id: input.id,
    accountId: 'a1',
    folderId: input.folderId ?? 'f1',
    threadId: input.threadId ?? 't1',
    subject: input.subject,
    bodyText: input.bodyText,
    ...(input.snippet !== undefined ? { snippet: input.snippet } : {}),
    attachmentNames: [],
    sentAt: input.sentAt ?? clock,
    receivedAt: input.sentAt ?? clock,
    from: input.from ?? [{ name: '王敏', email: 'wangmin@example.com' }],
  })
}

const validSingleJson = JSON.stringify({
  conclusion: '对方确认报价并请我方回复截止时间',
  points: [
    { text: '报价金额为 12 万元', cite: 1 },
    { text: '请联系【手机号_1】', cite: 1 },
  ],
  todos: [
    { text: '回复截止时间', due: '2026-12-25' },
    { text: '确认盖章', due: '不是日期' },
  ],
  deadlines: [
    { text: '报价截止', date: '2026-12-25', quote: '请问报价截止时间？' },
    { text: '虚假截止', date: '2026-13-99', quote: '不存在的原文' },
  ],
  amounts: [
    { text: '报价金额', amount: '120000', currency: 'CNY', quote: '报价说明' },
    { text: '虚假金额', amount: '999', quote: '不存在金额片段' },
  ],
  keyInfo: [{ label: '金额', value: '¥120,000' }],
  confidence: 0.9,
})

describe('摘要工具函数', () => {
  it('常量与 8k 截断保留首尾和问题句', () => {
    expect(SUMMARY_BODY_LIMIT).toBe(8000)
    expect(ATTACHMENT_PER_CHAR_LIMIT).toBe(2000)
    expect(ATTACHMENT_TOTAL_CHAR_LIMIT).toBe(8000)
    expect(BATCH_CHUNK_SIZE).toBe(10)
    expect(BATCH_CONCURRENCY).toBe(2)
    expect(BATCH_MAX).toBe(50)
    expect(THREAD_RECENT_FULL_LIMIT).toBe(20)
    expect(THREAD_RECENT_ONLY_LIMIT).toBe(5)
    expect(THREAD_RECENT_ONLY_THRESHOLD).toBe(10)

    const body = `开头标记\n${'甲'.repeat(5000)}\n请问报价截止时间？\n${'乙'.repeat(5000)}\n结尾标记`
    const result = truncateBody(body)
    expect(result.truncated).toBe(true)
    expect(result.text.length).toBeLessThanOrEqual(8000)
    expect(result.text).toContain('开头标记')
    expect(result.text).toContain('结尾标记')
    expect(result.text).toContain('请问报价截止时间？')
    expect(result.text).toContain('正文过长已截取')

    const short = truncateBody('很短')
    expect(short.truncated).toBe(false)
    expect(short.text).toBe('很短')
  })

  it('附件上下文单附件 2k、总计 8k 并标注来源', () => {
    const items = Array.from({ length: 5 }, (_, i) => ({
      filename: `附件${i + 1}.txt`,
      text: `${String.fromCharCode(65 + i)}`.repeat(2500),
    }))
    const block = buildAttachmentBlock(items)
    expect(block.text.length).toBeLessThanOrEqual(8000)
    expect(block.text).toContain('来自附件：附件1.txt')
    expect(block.text).toContain('A'.repeat(2000))
    expect(block.text).not.toContain('A'.repeat(2001))
    expect(block.truncated).toBe(true)

    const single = buildAttachmentBlock([{ filename: '报价单.txt', text: '甲'.repeat(2600) }])
    expect(single.text).toContain('来自附件：报价单.txt')
    expect(single.text).toContain('甲'.repeat(2000))
    expect(single.text).not.toContain('甲'.repeat(2001))
    expect(single.text.length).toBeLessThanOrEqual(2000 + '来自附件：报价单.txt\n'.length + 1)
  })
})

describe('SummaryService 单封摘要', () => {
  it('8k 截断保留引用与问题句、发送前脱敏返回后还原、写库并命中缓存', async () => {
    createProvider()
    const body = `开头标记：报价说明\n${'甲'.repeat(5000)}\n请问报价截止时间？\n${'乙'.repeat(5000)}\n结尾标记：请确认 联系电话 13800138000`
    seedMessage({ id: 'm1', subject: '报价确认', bodyText: body })

    responder = (_body, res) => replyJsonContent(res, validSingleJson)
    const result = await summary.generateSingle('m1')

    expect(result.kind).toBe('single')
    expect(result.cached).toBe(false)
    expect(result.truncated).toBe(true)
    expect(result.retries).toBe(0)
    expect(result.summary.conclusion).toBe('对方确认报价并请我方回复截止时间')
    expect(result.summary.points).toHaveLength(2)
    expect(result.summary.points[1].text).toBe('请联系13800138000')
    expect(result.summary.points[0].cite).toBe(1)
    // 无效日期清空、无效 quote 丢弃
    expect(result.summary.todos[0]).toMatchObject({ text: '回复截止时间', due: '2026-12-25' })
    expect(result.summary.todos[1].due).toBeUndefined()
    expect(result.summary.deadlines).toEqual([
      { text: '报价截止', date: '2026-12-25', quote: '请问报价截止时间？' },
    ])
    expect(result.summary.amounts).toEqual([
      { text: '报价金额', amount: '120000', currency: 'CNY', quote: '报价说明' },
    ])
    expect(result.summary.keyInfo).toEqual([{ label: '金额', value: '¥120,000' }])
    expect(result.summary.meta).toMatchObject({
      sources: 1,
      model: 'sum-model',
      generatedAtMs: clock,
      stale: false,
      confidence: 0.9,
      truncated: true,
    })
    expect(result.summary.meta.generatedAt).toMatch(/^2026-12-22/)

    // 发送内容校验：脱敏、截断、JSON 模式、系统提示
    expect(captured).toHaveLength(1)
    const request = captured[0]
    expect(request.stream).toBe(true)
    expect(request.response_format).toEqual({ type: 'json_object' })
    const sent = lastUserContent(request)
    expect(sent).not.toContain('13800138000')
    expect(sent).toContain('【手机号_1】')
    expect(sent).toContain('开头标记')
    expect(sent).toContain('结尾标记')
    expect(sent).toContain('请问报价截止时间？')
    expect(sent.length).toBeLessThan(9000)
    expect(systemPrompt(request)).toContain('JSON')

    // 落库
    const metaRow = db
      .prepare('SELECT summary_json, content_hash, ai_version, stale FROM message_ai_meta WHERE message_id = ?')
      .get('m1') as { summary_json: string; content_hash: string; ai_version: number; stale: number }
    const messageRow = db
      .prepare('SELECT content_hash, ai_version, ai_summary_json, ai_summary_stale FROM messages WHERE id = ?')
      .get('m1') as { content_hash: string; ai_version: number; ai_summary_json: string; ai_summary_stale: number }
    expect(metaRow.content_hash).toBe(messageRow.content_hash)
    expect(metaRow.ai_version).toBe(messageRow.ai_version)
    expect(metaRow.stale).toBe(0)
    expect(messageRow.ai_summary_stale).toBe(0)
    expect(JSON.parse(metaRow.summary_json).conclusion).toBe('对方确认报价并请我方回复截止时间')
    expect(JSON.parse(messageRow.ai_summary_json).points).toHaveLength(2)

    // 缓存命中：原文未变化不重复请求
    const cached = await summary.generateSingle('m1')
    expect(cached.cached).toBe(true)
    expect(captured).toHaveLength(1)
    expect(cached.summary.conclusion).toBe(result.summary.conclusion)

    // force 强制刷新
    const forced = await summary.generateSingle('m1', { force: true })
    expect(forced.cached).toBe(false)
    expect(captured).toHaveLength(2)

    // 原文变化：pipeline 标过期，重新请求并更新 content_hash
    write.upsertMessage({
      id: 'm1',
      accountId: 'a1',
      folderId: 'f1',
      threadId: 't1',
      subject: '报价确认',
      bodyText: `${body}\n补充内容`,
      attachmentNames: [],
      sentAt: clock,
      receivedAt: clock,
    })
    const staleRow = db.prepare('SELECT ai_summary_stale, content_hash FROM messages WHERE id = ?').get('m1') as {
      ai_summary_stale: number
      content_hash: string
    }
    expect(staleRow.ai_summary_stale).toBe(1)
    expect(staleRow.content_hash).not.toBe(messageRow.content_hash)

    const regenerated = await summary.generateSingle('m1')
    expect(regenerated.cached).toBe(false)
    expect(captured).toHaveLength(3)
    const metaAfter = db
      .prepare('SELECT content_hash, stale FROM message_ai_meta WHERE message_id = ?')
      .get('m1') as { content_hash: string; stale: number }
    expect(metaAfter.content_hash).toBe(staleRow.content_hash)
    expect(metaAfter.stale).toBe(0)
  })

  it('JSON 校验失败自动重试一次；空正文与未配置 AI 返回错误且不写伪造结果', async () => {
    createProvider()
    seedMessage({ id: 'm1', subject: '报价确认', bodyText: '正文内容，包含有效信息。' })

    let call = 0
    responder = (_body, res) => {
      call += 1
      if (call === 1) {
        replyJsonContent(
          res,
          JSON.stringify({ conclusion: '结论', points: [{ text: '1' }, { text: '2' }, { text: '3' }, { text: '4' }, { text: '5' }, { text: '6' }] }),
        )
        return
      }
      replyJsonContent(res, JSON.stringify({ conclusion: '重试后结论', points: [{ text: '要点一' }], todos: [], keyInfo: [] }))
    }
    const result = await summary.generateSingle('m1')
    expect(result.retries).toBe(1)
    expect(result.summary.conclusion).toBe('重试后结论')
    expect(captured).toHaveLength(2)
    expect(lastUserContent(captured[1])).toContain('上一次输出不符合约定 JSON')

    // 持续非法 → 抛出校验错误且不写库
    seedMessage({ id: 'm-bad', subject: '非法输出', bodyText: '正文内容' })
    // 使用非法结构：points 非数组
    responder = (_body, res) => replyJsonContent(res, JSON.stringify({ conclusion: '结论', points: 'bad' }))
    await expect(summary.generateSingle('m-bad')).rejects.toThrow(/校验失败/)
    const badMeta = db.prepare('SELECT COUNT(*) AS c FROM message_ai_meta WHERE message_id = ?').get('m-bad') as { c: number }
    expect(badMeta.c).toBe(0)

    // 空正文：不调用模型，明确报错
    seedMessage({ id: 'm-empty', subject: '空正文', bodyText: '   ' })
    const beforeCalls = captured.length
    await expect(summary.generateSingle('m-empty')).rejects.toThrow(/正文为空/)
    expect(captured.length).toBe(beforeCalls)

    // 未配置 AI 服务：返回明确错误，不伪造结果
    const db2 = new Database(':memory:')
    db2.pragma('foreign_keys = ON')
    runMigrations(db2, migrations)
    const emptyProviders = new ProviderService(db2, { vault: new VaultService(db2, fakeCrypto), now: () => clock })
    const emptySummary = new SummaryService(db2, { providers: emptyProviders, now: () => clock })
    db2
      .prepare("INSERT INTO accounts(id, type, email, auth_type, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','password','online',1,1)")
      .run()
    db2
      .prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1','a1','收件箱','inbox',1,1)")
      .run()
    db2
      .prepare("INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t1','a1','报价',1,1)")
      .run()
    new MailWriteService(db2).upsertMessage({
      id: 'm1',
      accountId: 'a1',
      folderId: 'f1',
      threadId: 't1',
      subject: '报价',
      bodyText: '有正文',
      attachmentNames: [],
      sentAt: clock,
      receivedAt: clock,
    })
    await expect(emptySummary.generateSingle('m1')).rejects.toThrow(/尚未配置 AI 服务/)
    const untouched = db2.prepare('SELECT ai_summary_json FROM messages WHERE id = ?').get('m1') as { ai_summary_json: string | null }
    expect(untouched.ai_summary_json).toBeNull()
    db2.close()
  })
})

describe('SummaryService 会话摘要', () => {
  function seedThread(threadId: string, count: number, prefix = 'm'): void {
    db.prepare(
      "INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES (?, 'a1', ?, 1, 1)",
    ).run(threadId, threadId)
    for (let i = 1; i <= count; i += 1) {
      const idx = String(i).padStart(2, '0')
      seedMessage({
        id: `${prefix}-${idx}`,
        threadId,
        subject: `报价进展 ${i}`,
        bodyText: i <= count - THREAD_RECENT_FULL_LIMIT ? `早期完整正文标记${idx}` : `近期正文标记${idx}${'丙'.repeat(30)}`,
        snippet: i <= count - THREAD_RECENT_FULL_LIMIT ? `早期一句话摘要${idx}` : undefined,
        sentAt: clock - (count - i) * 60_000,
      })
    }
  }

  const threadJson = (cite: number) =>
    JSON.stringify({
      conclusion: '双方就报价与账期达成一致，待我方回传盖章件',
      progress: [
        { text: '对方确认按上周价格执行', cite },
        { text: '账期调整为 45 天', cite },
      ],
      positions: [
        { party: '对方', view: '45 天账期', cite },
        { party: '我方', view: '12 月 23 日前回传', cite },
      ],
      openQuestions: ['盖章版何时回传'],
      pendingForMe: [{ text: '回传盖章版报价单', due: '2026-12-23' }],
      keyDates: [{ text: '回传盖章版', date: '2026-12-23', cite }],
    })

  it('默认最近 20 封完整正文 + 更早一句话摘要，支持仅最近 5 封与缓存失效', async () => {
    createProvider()
    seedThread('t-long', 25, 'tm')

    responder = (_body, res) => replyJsonContent(res, threadJson(2))
    const result = await summary.generateThread('t-long')

    expect(result.kind).toBe('thread')
    expect(result.cached).toBe(false)
    expect(result.summary.meta.sources).toBe(25)
    expect(result.summary.meta.sampled).toBe(true)
    expect(result.summary.meta.stale).toBe(false)
    expect(result.summary.points[0]).toMatchObject({ text: '对方确认按上周价格执行', cite: 2 })
    expect(result.summary.todos[0]).toMatchObject({ text: '回传盖章版报价单', due: '2026-12-23' })
    expect(result.summary.thread?.progress).toEqual(['对方确认按上周价格执行', '账期调整为 45 天'])
    expect(result.summary.thread?.openQuestions).toEqual(['盖章版何时回传'])
    expect(result.summary.thread?.keyDates).toEqual([{ text: '回传盖章版', date: '2026-12-23', cite: 2 }])

    const sent = lastUserContent(captured[0])
    expect(sent).toContain('早期一句话摘要01')
    expect(sent).not.toContain('早期完整正文标记01')
    expect(sent).toContain('近期正文标记06')
    expect(sent).toContain('近期正文标记25')
    expect(sent).toContain('[1]')
    expect(sent).toContain('[25]')

    // 缓存命中
    const cached = await summary.generateThread('t-long')
    expect(cached.cached).toBe(true)
    expect(captured).toHaveLength(1)

    // 新邮件到达后会话哈希变化 → 过期重算
    seedMessage({
      id: 'tm-26',
      threadId: 't-long',
      subject: '报价进展 26',
      bodyText: '新邮件正文标记26',
      sentAt: clock + 60_000,
    })
    const afterNew = await summary.generateThread('t-long')
    expect(afterNew.cached).toBe(false)
    expect(afterNew.summary.meta.sources).toBe(26)
    expect(captured).toHaveLength(2)
    expect(lastUserContent(captured[1])).toContain('新邮件正文标记26')

    // 仅总结最近 5 封
    const recentOnly = await summary.generateThread('t-long', { recentOnly: true })
    expect(recentOnly.summary.meta.sources).toBe(5)
    expect(recentOnly.summary.meta.sampled).toBe(true)
    const sentRecent = lastUserContent(captured[captured.length - 1])
    expect(sentRecent).toContain('[5]')
    expect(sentRecent).not.toContain('[26]')
    expect(sentRecent).not.toContain('早期一句话摘要01')
    expect(sentRecent).toContain('新邮件正文标记26')
  })

  it('会话引用编号越界视为非法输出，重试一次后报错', async () => {
    createProvider()
    seedThread('t-small', 2, 'ts')
    responder = (_body, res) => replyJsonContent(res, threadJson(99))
    await expect(summary.generateThread('t-small')).rejects.toThrow(/校验失败/)
    expect(captured).toHaveLength(2)
    const setting = db.prepare("SELECT value_json FROM app_settings WHERE key = 'ai.thread_summary.t-small'").get()
    expect(setting).toBeUndefined()
  })
})

describe('SummaryService 批量摘要', () => {
  it('每 10 封一组并发 2、部分批次失败保留成功清单并按主题合并', async () => {
    createProvider()
    db.prepare(
      "INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t-batch','a1','批量',1,1)",
    ).run()
    const ids: string[] = []
    for (let i = 1; i <= 25; i += 1) {
      const id = `b-${String(i).padStart(2, '0')}`
      ids.push(id)
      seedMessage({ id, threadId: 't-batch', subject: `事项 ${i}`, bodyText: `邮件事项${i}`, sentAt: clock + i * 1000 })
    }

    let active = 0
    let maxActive = 0
    responder = (body, res) => {
      active += 1
      maxActive = Math.max(maxActive, active)
      const sent = lastUserContent(body)
      const mailIds = [...sent.matchAll(/\[mailId=([^\]]+)\]/g)].map((match) => match[1])
      const finish = () => {
        active -= 1
        if (mailIds.includes('b-11')) {
          replyJsonContent(res, 'mock batch failure', 400)
          return
        }
        const items = mailIds.map((mailId) => ({
          messageId: mailId,
          conclusion: `结论 ${mailId}`,
          todos: [`待办 ${mailId}`],
        }))
        replyJsonContent(
          res,
          JSON.stringify({ groups: [{ subject: '报价汇总', conclusion: '组结论', items }] }),
        )
      }
      setTimeout(finish, 40)
    }

    const result = await summary.generateBatch(ids)
    expect(result.kind).toBe('batch')
    expect(result.total).toBe(25)
    expect(result.succeeded).toHaveLength(15)
    expect(result.failed).toHaveLength(10)
    expect(result.failed.map((item) => item.messageId)).toEqual([
      'b-11', 'b-12', 'b-13', 'b-14', 'b-15', 'b-16', 'b-17', 'b-18', 'b-19', 'b-20',
    ])
    expect(result.failed[0].error).toMatch(/400|AI/)
    expect(captured).toHaveLength(3)
    expect(maxActive).toBe(2)

    expect(result.summary.kind).toBe('batch')
    expect(result.summary.meta.sources).toBe(15)
    expect(result.summary.groups).toHaveLength(1)
    expect(result.summary.groups?.[0].subject).toBe('报价汇总')
    expect(result.summary.groups?.[0].items).toHaveLength(15)
    expect(result.summary.groups?.[0].items[0]).toMatchObject({ messageId: 'b-01', cite: 1, conclusion: '结论 b-01' })
    expect(result.summary.groups?.[0].items[14]).toMatchObject({ messageId: 'b-25', cite: 25 })
    expect(result.summary.todos.some((todo) => todo.text === '待办 b-25' && todo.cite === 25)).toBe(true)

    await expect(summary.generateBatch(Array.from({ length: 51 }, (_, i) => `x-${i}`))).rejects.toThrow(/最多 50 封/)
    await expect(summary.generateBatch([])).rejects.toThrow(/至少/)
  })
})

describe('SummaryService 附件上下文', () => {
  it('附件文本单附件 2k/总计 8k 进入提示并统计已解析/跳过数量', async () => {
    createProvider()
    seedMessage({ id: 'm-att', subject: '带附件报价', bodyText: '请查收附件明细' })
    for (let i = 1; i <= 5; i += 1) {
      const attachmentId = `att-${i}`
      db.prepare(
        `INSERT INTO attachments(id, message_id, filename, content_type, size_bytes, state, text_status, created_at, updated_at)
          VALUES (?, 'm-att', ?, 'text/plain', 2500, 'local', 'done', ?, ?)`,
      ).run(attachmentId, `附件${i}.txt`, i, i)
      const letter = String.fromCharCode(64 + i)
      db.prepare(
        `INSERT INTO attachment_texts(attachment_id, message_id, status, text, text_len, text_hash, extractor, extracted_at)
          VALUES (?, 'm-att', 'done', ?, 2500, 'hash', 'txt', ?)`,
      ).run(attachmentId, letter.repeat(2500), clock)
    }
    db.prepare(
      `INSERT INTO attachments(id, message_id, filename, content_type, size_bytes, state, text_status, created_at, updated_at)
        VALUES ('att-img', 'm-att', 'photo.png', 'image/png', 100, 'local', 'skipped', 99, 99)`,
    ).run()
    db.prepare(
      `INSERT INTO attachment_texts(attachment_id, message_id, status, error, extracted_at)
        VALUES ('att-img', 'm-att', 'skipped', '图片文件不解析', ?)`,
    ).run(clock)

    responder = (_body, res) => replyJsonContent(res, validSingleJson)
    const result = await summary.generateSingle('m-att')

    expect(result.summary.meta.attachmentNote).toBe('已解析 5 个附件，跳过 1 个')
    const sent = lastUserContent(captured[0])
    expect(sent).toContain('来自附件：附件1.txt')
    expect(sent).toContain('A'.repeat(2000))
    expect(sent).not.toContain('A'.repeat(2001))
    expect(sent).toContain('已解析 5 个附件，跳过 1 个')
    const attachmentStart = sent.indexOf('附件内容')
    expect(attachmentStart).toBeGreaterThan(-1)
    expect(sent.length - attachmentStart).toBeLessThanOrEqual(8200)
  })

  it('默认脱敏覆盖主题与发件人邮箱，并还原模型返回的占位符', async () => {
    createProvider()
    seedMessage({
      id: 'm-sec-full',
      subject: '报价 13800138000',
      bodyText: '正文 13900139000',
      from: [{ name: '', email: 'boss@client.cn' }],
    })
    responder = (_body, res) =>
      replyJsonContent(
        res,
        JSON.stringify({
          conclusion: '请回复【手机号_1】或【邮箱_1】',
          points: [{ text: '联系【手机号_1】', cite: 1 }],
          todos: [],
          deadlines: [],
          amounts: [],
          keyInfo: [],
          confidence: 0.8,
        }),
      )
    const result = await summary.generateSingle('m-sec-full')
    const sent = lastUserContent(captured[captured.length - 1])
    expect(sent).not.toContain('13800138000')
    expect(sent).not.toContain('13900139000')
    expect(sent).not.toContain('boss@client.cn')
    expect(sent).toContain('【手机号_1】')
    expect(sent).toContain('【邮箱_1】')
    expect(result.summary.conclusion).toBe('请回复13800138000或boss@client.cn')
    expect(result.summary.points[0].text).toBe('联系13800138000')
  })

  it('仅脱敏附件文本时正文与主题保持原文、附件文本脱敏并在返回后还原', async () => {
    createProvider()
    db.prepare(
      "INSERT INTO app_settings(key, value_json) VALUES ('redaction_attachments_only', 'true') ON CONFLICT(key) DO UPDATE SET value_json = 'true'",
    ).run()
    seedMessage({ id: 'm-sec-att', subject: '附件报价', bodyText: '正文联系电话 13900139000' })
    db.prepare(
      `INSERT INTO attachments(id, message_id, filename, content_type, size_bytes, state, text_status, created_at, updated_at)
       VALUES ('att-sec-1', 'm-sec-att', '明细.txt', 'text/plain', 30, 'local', 'done', 1, 1)`,
    ).run()
    db.prepare(
      `INSERT INTO attachment_texts(attachment_id, message_id, status, text, text_len, text_hash, extractor, extracted_at)
       VALUES ('att-sec-1', 'm-sec-att', 'done', '附件联系电话 13800138000', 22, 'hash', 'test', 1)`,
    ).run()
    responder = (_body, res) =>
      replyJsonContent(
        res,
        JSON.stringify({
          conclusion: '已读取附件',
          points: [{ text: '附件电话【手机号_1】', cite: 1 }],
          todos: [],
          deadlines: [],
          amounts: [],
          keyInfo: [],
          confidence: 0.8,
        }),
      )
    const result = await summary.generateSingle('m-sec-att')
    const sent = lastUserContent(captured[captured.length - 1])
    expect(sent).toContain('13900139000')
    expect(sent).not.toContain('13800138000')
    expect(sent).toContain('附件联系电话 【手机号_1】')
    expect(result.summary.points[0].text).toBe('附件电话13800138000')
  })
})
