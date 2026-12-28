import type Database from 'better-sqlite3'
import { ProviderServiceError, type ProviderService, type ResolvedChatTarget } from './providerService'
import { AiError, parseJsonLoose, type ChatCompletionResult, type ChatMessage } from './gateway'
import { DEFAULT_REDACTION_RULES, type RedactionRule } from './redaction'
import { createOutboundRedaction } from './outboundRedaction'

export const REPLY_CONTEXT_LIMIT = 10
export const REPLY_MESSAGE_BODY_LIMIT = 2000
export const REWRITE_MAX_CHARS = 10_000
export const TOPIC_MAX_CHARS = 100

export type DraftTone = 'formal' | 'friendly' | 'concise' | 'assertive' | 'diplomatic'
export type DraftLength = 'short' | 'medium' | 'long'
export type DraftLanguage = 'auto' | 'zh' | 'en'
export type RewriteAction =
  | 'polish'
  | 'more_formal'
  | 'more_concise'
  | 'expand'
  | 'restructure'
  | 'translate_en'
  | 'translate_zh'

export const DRAFT_TONE_LABELS: Record<DraftTone, string> = {
  formal: '正式',
  friendly: '友好',
  concise: '简洁',
  assertive: '坚定',
  diplomatic: '委婉',
}

export const DRAFT_TONE_PROMPTS: Record<DraftTone, string> = {
  formal: '用词正式、结构清晰、避免口语与网络用语',
  friendly: '友好自然、有温度但不过度热情',
  concise: '直接简洁、减少修饰与重复',
  assertive: '立场明确、表达坚定但保持礼貌',
  diplomatic: '表达委婉、照顾对方感受、避免强硬措辞',
}

export const DRAFT_LENGTH_LABELS: Record<DraftLength, string> = {
  short: '短（≤80 字）',
  medium: '中（80–200 字）',
  long: '长（200 字以上）',
}

export const DRAFT_LENGTH_PROMPTS: Record<DraftLength, string> = {
  short: '正文不超过 80 字',
  medium: '正文 80–200 字',
  long: '正文 200 字以上，按内容需要展开',
}

const DRAFT_LENGTH_LIMITS: Record<DraftLength, number | null> = {
  short: 80,
  medium: 200,
  long: null,
}

export const DRAFT_REWRITE_PROMPTS: Record<RewriteAction, string> = {
  polish: '润色：修正语法、错别字与表达，使文字通顺自然，保留原意、称呼与落款格式',
  more_formal: '更正式：使用更正式的书面表达与措辞，保留原意、称呼与落款格式',
  more_concise: '更简洁：压缩冗余表达，保留关键信息，保留原意、称呼与落款格式',
  expand: '扩写：在不添加新事实的前提下适当补充解释与过渡，保留原意、称呼与落款格式',
  restructure: '优化结构：调整段落与层次使逻辑更清晰，保留原意、称呼与落款格式',
  translate_en: '翻译为英文：翻译为自然英文，保留原意、称呼与落款格式',
  translate_zh: '翻译为中文：翻译为自然中文，保留原意、称呼与落款格式',
}

export type DraftServiceErrorCode = 'ai_unavailable' | 'not_found' | 'validation' | 'generation_failed'

export class DraftServiceError extends Error {
  readonly code: DraftServiceErrorCode

  constructor(code: DraftServiceErrorCode, message: string) {
    super(message)
    this.name = 'DraftServiceError'
    this.code = code
  }
}

export interface DraftAddress {
  name: string
  email: string
}

export interface GenerateReplyInput {
  threadId: string
  points?: string
  tone?: DraftTone
  length?: DraftLength
  language?: DraftLanguage
  includeOriginal?: boolean
  signal?: AbortSignal
}

export interface GenerateReplyResult {
  kind: 'reply'
  threadId: string
  subject: string
  bodyText: string
  bodyHtml: string
  to: DraftAddress[]
  tone: DraftTone
  length: DraftLength
  language: 'zh' | 'en'
  containsAi: true
  lengthWarning: boolean
  lengthWarningMessage?: string
  contextCount: number
  truncatedContext: boolean
  model: string
  retries: number
}

export interface WriteFromScratchInput {
  purpose: string
  points?: string[]
  toName?: string
  tone?: DraftTone
  length?: DraftLength
  language?: DraftLanguage
  senderName?: string
  signature?: string
  to?: string
  signal?: AbortSignal
}

export interface WriteFromScratchResult {
  kind: 'from_scratch'
  subject: string
  bodyText: string
  bodyHtml: string
  to?: string
  tone: DraftTone
  length: DraftLength
  language: 'zh' | 'en'
  containsAi: true
  lengthWarning: boolean
  lengthWarningMessage?: string
  model: string
  retries: number
}

export interface RewriteSelectionInput {
  text: string
  action: RewriteAction
  includeQuotes?: boolean
  signal?: AbortSignal
}

export interface RewriteSelectionResult {
  kind: 'rewrite'
  action: RewriteAction
  originalText: string
  text: string
  changed: boolean
  skipped: boolean
  skipReason?: 'quote_block'
  warning?: string
  containsAi: true
  model: string
  retries: number
}

export interface DraftServiceOptions {
  providers: ProviderService
  now?: () => number
  redactionRules?: RedactionRule[]
}

interface MessageRow {
  id: string
  account_id: string
  thread_id: string
  subject: string
  from_json: string
  to_json: string
  body_text: string | null
  sent_at: number
  received_at: number
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function assertValid(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

export function cleanDraftText(raw: string): string {
  let text = raw.replace(/\r\n/g, '\n').trim()
  const fenced = text.match(/^```[a-zA-Z0-9_-]*\n([\s\S]*?)\n```$/)
  if (fenced) text = fenced[1].trim()
  const lines = text.split('\n')
  while (lines.length > 0) {
    const first = lines[0].trim()
    if (/^(主题|subject)\s*[:：]/i.test(first) || /^正文\s*[:：]?\s*$/i.test(first)) {
      lines.shift()
      continue
    }
    break
  }
  while (lines.length > 0 && lines[0].trim() === '') lines.shift()
  return lines.join('\n').trim()
}

export function detectLanguage(text: string): 'zh' | 'en' {
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length
  const latinLetters = (text.match(/[A-Za-z]/g) ?? []).length
  if (cjk === 0 && latinLetters > 0) return 'en'
  return 'zh'
}

export function splitQuotedBlock(text: string): { main: string; quoted: string } {
  const lines = text.split(/\r?\n/)
  let quoteStart = -1
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const trimmed = line.trim()
    if (
      /^\s*>/.test(line) ||
      /^-{2,}\s*(原始邮件|Original Message)/i.test(trimmed) ||
      /^_{5,}/.test(trimmed)
    ) {
      quoteStart = i
      break
    }
  }
  if (quoteStart === -1) return { main: text, quoted: '' }
  return { main: lines.slice(0, quoteStart).join('\n').trimEnd(), quoted: lines.slice(quoteStart).join('\n') }
}

export function replySubject(subject: string): string {
  const trimmed = subject.trim()
  if (/^(re|回复)\s*[:：]/i.test(trimmed)) return trimmed
  return `Re: ${trimmed.replace(/^(fwd?|转发)\s*[:：]\s*/i, '')}`
}

export function plainTextToHtml(text: string): string {
  const escape = (value: string) =>
    value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return text
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escape(paragraph).replace(/\n/g, '<br>')}</p>`)
    .join('')
}

function parseAddresses(json: string): DraftAddress[] {
  try {
    const parsed = JSON.parse(json) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is Record<string, unknown> => isObject(item))
      .map((item) => ({
        name: typeof item.name === 'string' ? item.name : '',
        email: typeof item.email === 'string' ? item.email : '',
      }))
      .filter((item) => item.email.length > 0)
  } catch {
    return []
  }
}

function lengthCheck(length: DraftLength, text: string): { warning: boolean; message?: string } {
  const limit = DRAFT_LENGTH_LIMITS[length]
  if (!limit) return { warning: false }
  const count = text.trim().length
  if (count <= limit * 1.3) return { warning: false }
  const percent = Math.round((count / limit - 1) * 100)
  return {
    warning: true,
    message: `生成内容约 ${count} 字，超出目标长度 ${limit} 字的 ${percent}%，可压缩到目标长度`,
  }
}

function resolveLanguage(language: DraftLanguage | undefined, text: string): 'zh' | 'en' {
  if (language === 'zh' || language === 'en') return language
  return detectLanguage(text)
}

export class DraftService {
  private readonly providers: ProviderService
  private readonly now: () => number
  private readonly redactionRules: RedactionRule[]

  constructor(private readonly db: Database.Database, options: DraftServiceOptions) {
    this.providers = options.providers
    this.now = options.now ?? Date.now
    this.redactionRules = options.redactionRules ?? DEFAULT_REDACTION_RULES
  }

  async generateReply(input: GenerateReplyInput): Promise<GenerateReplyResult> {
    const tone = input.tone ?? 'formal'
    const length = input.length ?? 'medium'
    if (!(tone in DRAFT_TONE_LABELS)) throw new DraftServiceError('validation', '语气取值不合法')
    if (!(length in DRAFT_LENGTH_LABELS)) throw new DraftServiceError('validation', '长度取值不合法')

    const thread = this.db
      .prepare('SELECT id, subject_norm FROM message_threads WHERE id = ?')
      .get(input.threadId) as { id: string; subject_norm: string } | undefined
    if (!thread) throw new DraftServiceError('not_found', '会话不存在')
    const messages = this.db
      .prepare(
        `SELECT id, account_id, thread_id, subject, from_json, to_json, body_text, sent_at, received_at
          FROM messages WHERE thread_id = ? ORDER BY sent_at ASC, id ASC`,
      )
      .all(input.threadId) as MessageRow[]
    if (messages.length === 0) throw new DraftServiceError('not_found', '会话内没有可回复的邮件')

    const context = messages.slice(-REPLY_CONTEXT_LIMIT)
    const truncatedContext = messages.length > REPLY_CONTEXT_LIMIT
    const latest = messages[messages.length - 1]
    const latestBody = latest.body_text ?? ''
    const language = resolveLanguage(input.language, latestBody || latest.subject)

    const account = this.db.prepare('SELECT email FROM accounts WHERE id = ?').get(latest.account_id) as
      | { email: string }
      | undefined
    const fromList = parseAddresses(latest.from_json)
    const toList = parseAddresses(latest.to_json)
    const accountEmail = (account?.email ?? '').toLowerCase()
    const replyTo =
      fromList[0] && fromList[0].email.toLowerCase() !== accountEmail
        ? [fromList[0]]
        : toList[0]
          ? [toList[0]]
          : fromList.slice(0, 1)

    const points = input.points?.trim() ?? ''
    const contextLines = context.map((message, index) => {
      const rawBody = message.body_text ?? ''
      const body =
        rawBody.length > REPLY_MESSAGE_BODY_LIMIT ? `${rawBody.slice(0, REPLY_MESSAGE_BODY_LIMIT)}…` : rawBody
      const sender = parseAddresses(message.from_json)[0]
      const senderLabel = sender ? sender.name || sender.email : '未知发件人'
      return `[${index + 1}] 发件人：${senderLabel} ${new Date(message.sent_at || message.received_at).toISOString()}\n主题：${message.subject}\n正文：${body}`
    })
    const userParts = [
      `邮件会话上下文（按时间顺序，仅取最近 ${context.length} 封${truncatedContext ? `，更早 ${messages.length - context.length} 封已省略` : ''}）：`,
      contextLines.join('\n\n'),
    ]
    if (points) userParts.push(`用户补充要点：\n${points}`)
    userParts.push(`引用原文开关：${input.includeOriginal === false ? '关闭' : '开启'}`)
    const userContent = userParts.join('\n\n')

    const system = [
      '你是一名专业的邮件助理，请根据会话上下文起草一封可直接发送的回复邮件正文。',
      `语气要求：${DRAFT_TONE_LABELS[tone]}（${DRAFT_TONE_PROMPTS[tone]}）`,
      `长度要求：${DRAFT_LENGTH_LABELS[length]}（${DRAFT_LENGTH_PROMPTS[length]}）`,
      `回复语言：${language === 'en' ? '英文（English，与来信语言一致）' : '简体中文'}`,
      '规则：',
      '1. 只输出回复正文纯文本，不要输出“主题：”或任何标题、Markdown 代码块或额外说明。',
      '2. 保留称呼与落款格式；不要编造附件、日期、金额或承诺，信息不足时使用 [请确认…] 占位符。',
      '3. 绝不调用发送工具，只返回草稿内容；不要修改邮件主题。',
    ].join('\n')

    const target = this.resolveTarget()
    const call = await this.callText({ target, system, userContent, signal: input.signal })
    if (!call.text) throw new DraftServiceError('generation_failed', 'AI 生成失败：模型未返回有效回复内容')
    const lengthInfo = lengthCheck(length, call.text)

    return {
      kind: 'reply',
      threadId: input.threadId,
      subject: replySubject(latest.subject),
      bodyText: call.text,
      bodyHtml: plainTextToHtml(call.text),
      to: replyTo,
      tone,
      length,
      language,
      containsAi: true,
      lengthWarning: lengthInfo.warning,
      ...(lengthInfo.message ? { lengthWarningMessage: lengthInfo.message } : {}),
      contextCount: context.length,
      truncatedContext,
      model: target.model,
      retries: call.retries,
    }
  }

  async writeFromScratch(input: WriteFromScratchInput): Promise<WriteFromScratchResult> {
    const purpose = String(input.purpose ?? '').trim()
    const points = (input.points ?? []).map((item) => item.trim()).filter(Boolean)
    if (purpose.length < 10 && points.length === 0) {
      throw new DraftServiceError('validation', '描述过于简略，请补充邮件目的与要点后再生成')
    }
    const tone = input.tone ?? 'formal'
    const length = input.length ?? 'medium'
    if (!(tone in DRAFT_TONE_LABELS)) throw new DraftServiceError('validation', '语气取值不合法')
    if (!(length in DRAFT_LENGTH_LABELS)) throw new DraftServiceError('validation', '长度取值不合法')
    const language = resolveLanguage(input.language, purpose)

    const system = [
      '你是一名专业的邮件助理，请根据用户需求从零撰写一封完整邮件，只输出一个 JSON 对象，不要输出 Markdown 代码块或额外说明。',
      'JSON 结构：{ "subject": "邮件主题（不超过 100 字）", "body": "完整邮件正文（包含称呼、正文与落款）" }',
      `语气要求：${DRAFT_TONE_LABELS[tone]}（${DRAFT_TONE_PROMPTS[tone]}）`,
      `长度要求：${DRAFT_LENGTH_LABELS[length]}（${DRAFT_LENGTH_PROMPTS[length]}）`,
      `语言要求：${language === 'en' ? 'English（跟随用户输入语言）' : '简体中文'}`,
      '规则：',
      '1. 主题不超过 100 字，正文不要重复“主题：”前缀。',
      '2. 不虚构双方约定的时间与金额，缺失项使用 [请确认…] 占位符。',
      '3. 落款默认使用提供的发件人显示名与签名；未提供发件人显示名与签名时不生成落款。',
      '4. 不要从描述文本中提取或填写收件人邮箱地址。',
      '5. 只输出 JSON。',
    ].join('\n')
    const userContent = [
      `收件人称呼：${input.toName?.trim() || '（未提供，请使用通用称呼）'}`,
      `邮件目的与描述：${purpose}`,
      `要点：\n${points.length > 0 ? points.map((item, index) => `${index + 1}. ${item}`).join('\n') : '（无）'}`,
      `发件人显示名：${input.senderName?.trim() || '（未提供）'}`,
      `签名：${input.signature?.trim() || '（未提供）'}`,
    ].join('\n')

    const target = this.resolveTarget()
    const call = await this.callJson<{ subject: string; body: string }>({
      target,
      system,
      userContent,
      signal: input.signal,
      validate: (raw) => {
        const subjectRaw = typeof raw.subject === 'string' ? raw.subject.trim() : ''
        assertValid(subjectRaw.length > 0, '缺少 subject 主题')
        const bodyRaw = typeof raw.body === 'string' ? raw.body.trim() : ''
        assertValid(bodyRaw.length > 0, '缺少 body 正文')
        const subject = subjectRaw.replace(/^主题\s*[:：]\s*/i, '').trim().slice(0, TOPIC_MAX_CHARS)
        assertValid(subject.length > 0, '主题不能为空')
        const body = cleanDraftText(bodyRaw)
        assertValid(body.length > 0, '正文不能为空')
        return { subject, body }
      },
    })
    const lengthInfo = lengthCheck(length, call.value.body)
    const confirmedTo = typeof input.to === 'string' && input.to.trim() ? input.to.trim() : undefined
    return {
      kind: 'from_scratch',
      subject: call.value.subject,
      bodyText: call.value.body,
      bodyHtml: plainTextToHtml(call.value.body),
      ...(confirmedTo ? { to: confirmedTo } : {}),
      tone,
      length,
      language,
      containsAi: true,
      lengthWarning: lengthInfo.warning,
      ...(lengthInfo.message ? { lengthWarningMessage: lengthInfo.message } : {}),
      model: target.model,
      retries: call.retries,
    }
  }

  async rewriteSelection(input: RewriteSelectionInput): Promise<RewriteSelectionResult> {
    if (!(input.action in DRAFT_REWRITE_PROMPTS)) {
      throw new DraftServiceError('validation', '改写动作不合法')
    }
    const originalText = input.text ?? ''
    if (originalText.trim().length === 0) throw new DraftServiceError('validation', '选中内容为空，无法改写')
    if (originalText.length > REWRITE_MAX_CHARS) {
      throw new DraftServiceError('validation', '单次处理文本不能超过 10,000 字符，请分段处理')
    }

    const includeQuotes = input.includeQuotes === true
    const split = splitQuotedBlock(originalText)
    const hasQuote = split.quoted.length > 0
    if (hasQuote && !includeQuotes && split.main.trim().length === 0) {
      return {
        kind: 'rewrite',
        action: input.action,
        originalText,
        text: originalText,
        changed: false,
        skipped: true,
        skipReason: 'quote_block',
        warning: '将改写引用原文；默认不处理引用块，可手动选择包含引用块后重试',
        containsAi: true,
        model: '',
        retries: 0,
      }
    }

    const targetText = hasQuote && !includeQuotes ? split.main : originalText
    if (targetText.trim().length === 0) throw new DraftServiceError('validation', '待改写内容为空')

    const system = [
      '你是一名专业的邮件编辑，请对用户提供的邮件文本执行以下改写任务：',
      DRAFT_REWRITE_PROMPTS[input.action],
      '规则：',
      '1. 保留原意，不添加原文没有的新事实、日期、金额或承诺。',
      '2. 保留原有的称呼与落款格式，不要删改人名与问候语格式（翻译任务保持对应格式）。',
      '3. 只输出改写后的纯文本，不要输出解释、对比、Markdown 代码块或“改写结果：”等前缀。',
      '4. 不要调用任何工具或发送邮件。',
    ].join('\n')
    const userContent = `待处理文本：\n${targetText}`

    const target = this.resolveTarget()
    const call = await this.callText({ target, system, userContent, signal: input.signal })
    if (!call.text) throw new DraftServiceError('generation_failed', 'AI 生成失败：模型未返回改写结果')

    let resultText = call.text
    let warning: string | undefined
    if (hasQuote && !includeQuotes) {
      resultText = `${call.text}\n\n${split.quoted}`
      warning = '已保留引用块未改写（如需改写引用原文，请手动选择包含引用块）'
    } else if (hasQuote && includeQuotes) {
      warning = '将改写引用原文'
    }
    return {
      kind: 'rewrite',
      action: input.action,
      originalText,
      text: resultText,
      changed: resultText.trim() !== originalText.trim(),
      skipped: false,
      ...(warning ? { warning } : {}),
      containsAi: true,
      model: target.model,
      retries: call.retries,
    }
  }

  private resolveTarget(): ResolvedChatTarget {
    try {
      return this.providers.resolveChatTarget({ taskType: 'draft_polish' })
    } catch (error) {
      if (error instanceof ProviderServiceError) {
        if (error.code === 'no_provider') {
          throw new DraftServiceError('ai_unavailable', `尚未配置 AI 服务，无法生成草稿：${error.message}`)
        }
        throw new DraftServiceError('ai_unavailable', error.message)
      }
      throw error
    }
  }

  private buildGatewayRequest(
    target: ResolvedChatTarget,
    messages: ChatMessage[],
    options: { responseFormat?: 'json_object'; signal?: AbortSignal },
  ) {
    return {
      baseUrl: target.baseUrl,
      allowLocalGateway: target.allowLocalGateway,
      apiKey: target.apiKey,
      model: target.model,
      messages,
      ...(options.responseFormat ? { responseFormat: options.responseFormat } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
      taskType: 'draft_polish',
      usageMeta: {
        providerId: target.providerId,
        providerName: target.providerName,
        taskType: 'draft_polish',
        thinkingEnabled: target.thinking.enabled,
        thinkingDepth: target.thinking.depth,
      },
      ...(Object.keys(target.thinking.params).length > 0 ? { thinkingParams: target.thinking.params } : {}),
      ...(target.thinking.promptHint ? { thinkingPromptHint: target.thinking.promptHint } : {}),
      ...(target.thinking.notice ? { thinkingFallbackNotice: target.thinking.notice } : {}),
    }
  }

  private async callText(input: {
    target: ResolvedChatTarget
    system: string
    userContent: string
    signal?: AbortSignal
  }): Promise<{ text: string; retries: number }> {
    const redaction = createOutboundRedaction(this.db, this.redactionRules)
    const messages: ChatMessage[] = [
      { role: 'system', content: input.system },
      { role: 'user', content: redaction.redactText(input.userContent) },
    ]
    let result: ChatCompletionResult
    try {
      result = await this.providers.gateway.run(
        this.buildGatewayRequest(input.target, messages, input.signal ? { signal: input.signal } : {}),
      )
    } catch (error) {
      if (error instanceof AiError) {
        throw new DraftServiceError('generation_failed', `AI 生成失败：${error.message}`)
      }
      throw error
    }
    return { text: cleanDraftText(redaction.restore(result.text)), retries: 0 }
  }

  private async callJson<T>(input: {
    target: ResolvedChatTarget
    system: string
    userContent: string
    validate: (raw: Record<string, unknown>) => T
    signal?: AbortSignal
  }): Promise<{ value: T; retries: number }> {
    const redaction = createOutboundRedaction(this.db, this.redactionRules)
    const messages: ChatMessage[] = [
      { role: 'system', content: input.system },
      { role: 'user', content: redaction.redactText(input.userContent) },
    ]
    let retries = 0
    while (true) {
      let result: ChatCompletionResult
      try {
        result = await this.providers.gateway.run(
          this.buildGatewayRequest(input.target, messages, {
            responseFormat: 'json_object',
            ...(input.signal ? { signal: input.signal } : {}),
          }),
        )
      } catch (error) {
        if (error instanceof AiError) {
          throw new DraftServiceError('generation_failed', `AI 生成失败：${error.message}`)
        }
        throw error
      }
      const restored = redaction.restore(result.text)
      const parsed = parseJsonLoose(restored)
      let validationError: string | null = null
      if (!isObject(parsed)) {
        validationError = '输出必须为合法 JSON 对象'
      } else {
        try {
          const value = input.validate(parsed)
          return { value, retries }
        } catch (error) {
          validationError = error instanceof Error ? error.message : '输出结构不符合约定'
        }
      }
      if (retries >= 1) {
        throw new DraftServiceError('generation_failed', `AI 生成失败：模型输出校验失败（${validationError}）`)
      }
      retries += 1
      messages.push(
        { role: 'assistant', content: result.text },
        {
          role: 'user',
          content: `上一次输出不符合约定 JSON（${validationError}）。请只返回符合约定结构的 JSON 对象，不要包含代码块或多余说明。`,
        },
      )
    }
  }
}
