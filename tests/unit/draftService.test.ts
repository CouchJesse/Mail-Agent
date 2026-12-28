import http from 'node:http'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { VaultService, type CryptoProvider } from '../../src/main/security/vault'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { ProviderService } from '../../src/main/services/ai/providerService'
import {
  DraftService,
  DRAFT_TONE_LABELS,
  DRAFT_LENGTH_LABELS,
  DRAFT_REWRITE_PROMPTS,
  REPLY_CONTEXT_LIMIT,
  REPLY_MESSAGE_BODY_LIMIT,
  REWRITE_MAX_CHARS,
  TOPIC_MAX_CHARS,
  cleanDraftText,
  detectLanguage,
  splitQuotedBlock,
  type DraftTone,
  type DraftLength,
  type RewriteAction,
} from '../../src/main/services/ai/draftService'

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

function replyText(res: http.ServerResponse, content: string): void {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  res.write(sseData({ choices: [{ delta: { content } }] }))
  res.write(
    sseData({
      choices: [{ delta: {}, finish_reason: 'stop' }],
      usage: { prompt_tokens: 120, completion_tokens: 60, completion_tokens_details: { reasoning_tokens: 0 } },
    }),
  )
  res.end('data: [DONE]\n\n')
}

function replyError(res: http.ServerResponse, status: number, message: string): void {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ error: { message } }))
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
let draft: DraftService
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
  responder = (_body, res) => replyText(res, '')
  db.prepare(
    "INSERT INTO accounts(id, type, email, display_name, auth_type, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','李强','password','online',1,1)",
  ).run()
  db.prepare(
    "INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1','a1','收件箱','inbox',1,1)",
  ).run()
  providers = new ProviderService(db, { vault, now: () => clock })
  providers.saveProvider({
    name: 'DraftAI',
    baseUrl: server.url,
    allowLocalGateway: true,
    apiKey: 'sk-draft-key',
    models: ['draft-model'],
    defaultModel: 'draft-model',
  })
  draft = new DraftService(db, { providers, now: () => clock })
})

afterEach(async () => {
  await Promise.all(servers.splice(0).map((item) => item.close()))
})

function seedThread(threadId: string, subject: string): void {
  db.prepare(
    "INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES (?, 'a1', ?, 1, 1)",
  ).run(threadId, subject)
}

function addMessage(input: {
  id: string
  threadId: string
  subject: string
  bodyText: string
  sentAt: number
  from: { name: string; email: string }
  to?: Array<{ name: string; email: string }>
}): void {
  write.upsertMessage({
    id: input.id,
    accountId: 'a1',
    folderId: 'f1',
    threadId: input.threadId,
    subject: input.subject,
    bodyText: input.bodyText,
    attachmentNames: [],
    sentAt: input.sentAt,
    receivedAt: input.sentAt,
    from: [input.from],
    to: input.to ?? [{ name: '李强', email: 'me@example.com' }],
  })
}

function seedLongReplyThread(): void {
  seedThread('t-reply', '报价确认')
  for (let i = 1; i <= 12; i += 1) {
    const idx = String(i).padStart(2, '0')
    const from = i % 2 === 1 ? { name: '王敏', email: 'wangmin@example.com' } : { name: '李强', email: 'me@example.com' }
    const body =
      i <= 2
        ? `早期标记${idx}`
        : i === 12
          ? '请确认 12 月报价与 45 天账期，我方希望 12 月 23 日前收到盖章版。'
          : `近期标记${idx}`
    addMessage({
      id: `r-${idx}`,
      threadId: 't-reply',
      subject: '报价确认',
      bodyText: body,
      sentAt: clock - (12 - i) * 60_000,
      from,
    })
  }
}

describe('草稿工具函数与常量', () => {
  it('语气 5 枚举、长度 3 枚举、上下文与改写上限常量', () => {
    expect(Object.keys(DRAFT_TONE_LABELS)).toEqual(['formal', 'friendly', 'concise', 'assertive', 'diplomatic'])
    expect(DRAFT_TONE_LABELS.formal).toBe('正式')
    expect(DRAFT_TONE_LABELS.friendly).toBe('友好')
    expect(DRAFT_TONE_LABELS.concise).toBe('简洁')
    expect(DRAFT_TONE_LABELS.assertive).toBe('坚定')
    expect(DRAFT_TONE_LABELS.diplomatic).toBe('委婉')
    expect(Object.keys(DRAFT_LENGTH_LABELS)).toEqual(['short', 'medium', 'long'])
    expect(DRAFT_LENGTH_LABELS.short).toContain('80')
    expect(DRAFT_LENGTH_LABELS.medium).toContain('80')
    expect(DRAFT_LENGTH_LABELS.medium).toContain('200')
    expect(DRAFT_LENGTH_LABELS.long).toContain('200')
    expect(REPLY_CONTEXT_LIMIT).toBe(10)
    expect(REPLY_MESSAGE_BODY_LIMIT).toBe(2000)
    expect(REWRITE_MAX_CHARS).toBe(10_000)
    expect(TOPIC_MAX_CHARS).toBe(100)

    const actions: RewriteAction[] = ['polish', 'more_formal', 'more_concise', 'expand', 'restructure', 'translate_en', 'translate_zh']
    for (const action of actions) {
      expect(DRAFT_REWRITE_PROMPTS[action]).toBeTruthy()
      expect(DRAFT_REWRITE_PROMPTS[action]).toContain('保留原意')
    }
  })

  it('cleanDraftText 去除主题/正文前缀与代码块；detectLanguage；splitQuotedBlock', () => {
    expect(cleanDraftText('主题：Re: 报价确认\n\n王敏，你好：\n\n感谢确认。')).toBe('王敏，你好：\n\n感谢确认。')
    expect(cleanDraftText('Subject: Re: quote\nHi Wang,')).toBe('Hi Wang,')
    expect(cleanDraftText('```text\n正文：\n你好\n```')).toBe('你好')

    expect(detectLanguage('Hi Wang, please confirm the quotation by December 23.')).toBe('en')
    expect(detectLanguage('请确认 12 月报价与账期安排。')).toBe('zh')

    const split = splitQuotedBlock('请确认报价。\n\n> 原始邮件内容\n> 报价 100 万')
    expect(split.main).toBe('请确认报价。')
    expect(split.quoted).toBe('> 原始邮件内容\n> 报价 100 万')
    expect(splitQuotedBlock('没有引用')).toEqual({ main: '没有引用', quoted: '' })
  })
})

describe('DraftService 生成回复', () => {
  it('仅取最近 10 封并截断正文、清理主题前缀、语气长度提示、绝不调用发送', async () => {
    seedLongReplyThread()
    // 给第 12 封加长正文测试截断
    const longBody = `请确认 12 月报价与 45 天账期。\n${'细节'.repeat(1500)}`
    write.upsertMessage({
      id: 'r-12',
      accountId: 'a1',
      folderId: 'f1',
      threadId: 't-reply',
      subject: '报价确认',
      bodyText: longBody,
      attachmentNames: [],
      sentAt: clock,
      receivedAt: clock,
      from: [{ name: '王敏', email: 'wangmin@example.com' }],
      to: [{ name: '李强', email: 'me@example.com' }],
    })
    responder = (_body, res) => {
      replyText(
        res,
        '主题：Re: 报价确认\n\n王敏，你好：\n\n感谢确认，关于 12 月报价与 45 天账期，我方将在 12 月 23 日前回传盖章版，请放心。\n\n顺颂商祺\n李强',
      )
    }
    const outboxBefore = (db.prepare('SELECT COUNT(*) AS c FROM outbox').get() as { c: number }).c
    const result = await draft.generateReply({
      threadId: 't-reply',
      tone: 'formal',
      length: 'medium',
      points: '强调 12 月 23 日前回传盖章版',
    })

    expect(result.subject).toBe('Re: 报价确认')
    expect(result.bodyText.startsWith('王敏，你好：')).toBe(true)
    expect(result.bodyText).not.toContain('主题：')
    expect(result.bodyText).toContain('顺颂商祺')
    expect(result.containsAi).toBe(true)
    expect(result.language).toBe('zh')
    expect(result.tone).toBe('formal')
    expect(result.length).toBe('medium')
    expect(result.lengthWarning).toBe(false)
    expect(result.contextCount).toBe(10)
    expect(result.truncatedContext).toBe(true)
    expect(result.model).toBe('draft-model')
    expect(result.to).toEqual([{ name: '王敏', email: 'wangmin@example.com' }])

    // 绝不调用发送：outbox 无新增
    const outboxAfter = (db.prepare('SELECT COUNT(*) AS c FROM outbox').get() as { c: number }).c
    expect(outboxAfter).toBe(outboxBefore)
    expect(captured[0].tools).toBeUndefined()

    const sent = lastUserContent(captured[0])
    expect(sent).toContain('请确认 12 月报价与 45 天账期')
    expect(sent).toContain('近期标记11')
    expect(sent).not.toContain('早期标记01')
    expect(sent).not.toContain('早期标记02')
    expect(sent).toContain('强调 12 月 23 日前回传盖章版')
    // 单封正文被截断
    expect(sent).toContain('…')
    expect(sent.length).toBeLessThan(20000)
    expect(sent).not.toContain('细节'.repeat(1100))

    const system = systemPrompt(captured[0])
    expect(system).toContain('正式')
    expect(system).toContain('80–200')
    expect(system).toContain('占位')
    expect(system).toContain('绝不调用发送')
  })

  it('长度超上限 30% 标记提示但不阻断；英文来信默认英文回复且主题不重复 Re:', async () => {
    seedLongReplyThread()
    const longReply = '好的，'.repeat(60)
    responder = (_body, res) => replyText(res, longReply)
    const shortResult = await draft.generateReply({ threadId: 't-reply', tone: 'formal', length: 'short' })
    expect(shortResult.lengthWarning).toBe(true)
    expect(shortResult.lengthWarningMessage).toMatch(/超出|压缩/)
    expect(shortResult.bodyText).toBe(longReply)

    // 英文会话
    seedThread('t-en', 'December quotation')
    addMessage({
      id: 'en-1',
      threadId: 't-en',
      subject: 'Re: December quotation',
      bodyText: 'Hi, could you please confirm the December quotation and the 45-day payment terms by December 23?',
      sentAt: clock,
      from: { name: 'Alice', email: 'alice@example.com' },
    })
    responder = (_body, res) => replyText(res, 'Hi Alice,\n\nThanks for your email. We confirm the December quotation and the 45-day payment terms, and will send the stamped copy before December 23.\n\nBest regards,\nLi Qiang')
    const enResult = await draft.generateReply({ threadId: 't-en' })
    expect(enResult.language).toBe('en')
    expect(enResult.subject).toBe('Re: December quotation')
    expect(enResult.to).toEqual([{ name: 'Alice', email: 'alice@example.com' }])
    const enSystem = systemPrompt(captured[captured.length - 1])
    expect(enSystem).toContain('English')
  })

  it('回复上下文组装包含占位说明与可选补充要点', async () => {
    seedThread('t-short', '简短会话')
    addMessage({
      id: 's-1',
      threadId: 't-short',
      subject: '简短会话',
      bodyText: '请帮我确认一下后续安排。',
      sentAt: clock,
      from: { name: '王敏', email: 'wangmin@example.com' },
    })
    responder = (_body, res) => replyText(res, '王敏，你好：\n\n关于后续安排，[请确认日期] 前我会回复你。\n\n李强')
    const result = await draft.generateReply({ threadId: 't-short' })
    expect(result.contextCount).toBe(1)
    expect(result.truncatedContext).toBe(false)
    expect(result.bodyText).toContain('[请确认日期]')
    const system = systemPrompt(captured[0])
    expect(system).toContain('[请确认')
    expect(system).toContain('占位')
  })
})

describe('DraftService 润色改写与翻译', () => {
  it('七类动作发送对应提示并保留称呼落款；脱敏与还原；代码块清理', async () => {
    const original = '王敏，你好：\n\n关于报价的事情我需要跟你确认一下，麻烦你联系 13800138000。\n\n顺颂商祺\n李强'
    responder = (_body, res) => replyText(res, '```text\n王敏，你好：\n\n关于报价，请通过【手机号_1】联系确认。\n\n顺颂商祺\n李强\n```')
    const actions: RewriteAction[] = ['polish', 'more_formal', 'more_concise', 'expand', 'restructure', 'translate_en', 'translate_zh']
    for (const action of actions) {
      const result = await draft.rewriteSelection({ text: original, action })
      expect(result.action).toBe(action)
      expect(result.containsAi).toBe(true)
      expect(result.text.startsWith('王敏，你好：')).toBe(true)
      expect(result.text).toContain('13800138000')
      expect(result.text).not.toContain('```')
      const sent = lastUserContent(captured[captured.length - 1])
      expect(sent).not.toContain('13800138000')
      expect(sent).toContain('【手机号_1】')
      const system = systemPrompt(captured[captured.length - 1])
      expect(system).toContain(DRAFT_REWRITE_PROMPTS[action])
      expect(system).toContain('称呼')
      expect(system).toContain('落款')
    }
    expect(captured).toHaveLength(actions.length)
  })

  it('单次超过 10k 字符拒绝；引用块默认不处理；选择包含引用块时提示并将处理', async () => {
    responder = (_body, res) => replyText(res, '改写后的正文。')
    const before = captured.length
    await expect(
      draft.rewriteSelection({ text: 'a'.repeat(REWRITE_MAX_CHARS + 1), action: 'polish' }),
    ).rejects.toThrow(/10,000|10k|超过/)
    expect(captured.length).toBe(before)

    // 纯引用块：默认跳过且不调用模型
    const quoteOnly = '> 原始邮件内容\n> 报价 100 万'
    const skipped = await draft.rewriteSelection({ text: quoteOnly, action: 'more_concise' })
    expect(skipped.skipped).toBe(true)
    expect(skipped.skipReason).toBe('quote_block')
    expect(skipped.warning).toContain('将改写引用原文')
    expect(skipped.text).toBe(quoteOnly)
    expect(captured.length).toBe(before)

    // 混排：只处理非引用部分，引用块原样保留
    const mixed = '请确认报价。\n\n> 原始邮件内容\n> 报价 100 万'
    const mixedResult = await draft.rewriteSelection({ text: mixed, action: 'more_concise' })
    expect(mixedResult.text).toBe('改写后的正文。\n\n> 原始邮件内容\n> 报价 100 万')
    expect(mixedResult.changed).toBe(true)
    expect(mixedResult.warning).toContain('引用')
    const mixedSent = lastUserContent(captured[captured.length - 1])
    expect(mixedSent).toContain('请确认报价。')
    expect(mixedSent).not.toContain('原始邮件内容')

    // 手动选择包含引用块
    const withQuotes = await draft.rewriteSelection({ text: mixed, action: 'polish', includeQuotes: true })
    expect(withQuotes.text).toBe('改写后的正文。')
    expect(withQuotes.warning).toContain('将改写引用原文')
    const quotesSent = lastUserContent(captured[captured.length - 1])
    expect(quotesSent).toContain('原始邮件内容')
  })

  it('生成失败抛出错误且不改变原文', async () => {
    responder = (_body, res) => replyError(res, 400, 'bad request')
    const original = '王敏，你好：\n\n请确认报价。\n\n李强'
    await expect(draft.rewriteSelection({ text: original, action: 'polish' })).rejects.toThrow(/AI 生成失败/)
    expect(original).toBe('王敏，你好：\n\n请确认报价。\n\n李强')
    const outbox = (db.prepare('SELECT COUNT(*) AS c FROM outbox').get() as { c: number }).c
    expect(outbox).toBe(0)
  })
})

describe('DraftService 从零生成邮件', () => {
  it('返回主题与正文、主题不超过 100 字、包含 AI 标记且不自动提取未确认收件人', async () => {
    responder = (_body, res) => {
      replyText(
        res,
        JSON.stringify({
          subject: '12 月报价调整与 45 天账期确认',
          body: '王敏，你好：\n\n关于 12 月报价调整与 45 天账期，[请确认生效日期] 后我们将按新价格执行。\n\n顺颂商祺\n李强',
        }),
      )
    }
    const result = await draft.writeFromScratch({
      purpose: '通知客户关于 12 月报价调整与 45 天账期确认，已与财务确认',
      points: ['12 月报价调整', '账期 45 天'],
      toName: '王敏',
      tone: 'formal',
      length: 'medium',
      senderName: '李强',
      signature: '顺颂商祺',
    })
    expect(result.subject).toBe('12 月报价调整与 45 天账期确认')
    expect(result.bodyText).toContain('王敏，你好：')
    expect(result.bodyText).toContain('顺颂商祺')
    expect(result.containsAi).toBe(true)
    expect(result.language).toBe('zh')
    expect(result.to).toBeUndefined()
    expect(captured[0].response_format).toEqual({ type: 'json_object' })
    const sent = lastUserContent(captured[0])
    expect(sent).toContain('12 月报价调整')
    expect(sent).toContain('王敏')
    const system = systemPrompt(captured[0])
    expect(system).toContain('落款')
    expect(system).toContain('100')
    expect(system).toContain('占位')
  })

  it('描述过于简略提示补充要点；主题超长截断；未提供落款时不生成落款', async () => {
    responder = (_body, res) => replyText(res, JSON.stringify({ subject: '标'.repeat(120), body: '王敏，你好：\n\n正文内容。' }))
    const before = captured.length
    await expect(draft.writeFromScratch({ purpose: '你好' })).rejects.toThrow(/描述过于简略/)
    expect(captured.length).toBe(before)

    const result = await draft.writeFromScratch({
      purpose: '向团队说明本周发布计划与风险点，请团队提前准备',
      toName: '团队',
      tone: 'friendly',
      length: 'short',
    })
    expect(result.subject).toHaveLength(100)
    expect(result.containsAi).toBe(true)
    const system = systemPrompt(captured[captured.length - 1])
    expect(system).toContain('签名')
    expect(system).toContain('不生成落款')
  })
})
