import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'
import { ProviderServiceError, type ProviderService, type ResolvedChatTarget } from './providerService'
import { AiError, parseJsonLoose, type ChatCompletionResult, type ChatMessage } from './gateway'
import { DEFAULT_REDACTION_RULES, type RedactionRule } from './redaction'
import { createOutboundRedaction, type OutboundRedaction } from './outboundRedaction'

export const SUMMARY_BODY_LIMIT = 8000
export const ATTACHMENT_PER_CHAR_LIMIT = 2000
export const ATTACHMENT_TOTAL_CHAR_LIMIT = 8000
export const THREAD_RECENT_FULL_LIMIT = 20
export const THREAD_RECENT_ONLY_LIMIT = 5
export const THREAD_RECENT_ONLY_THRESHOLD = 10
export const BATCH_CHUNK_SIZE = 10
export const BATCH_CONCURRENCY = 2
export const BATCH_MAX = 50
const THREAD_MESSAGE_BODY_LIMIT = 4000
const BATCH_MESSAGE_BODY_LIMIT = 2000

export type SummaryServiceErrorCode =
  | 'ai_unavailable'
  | 'empty_body'
  | 'invalid_output'
  | 'not_found'
  | 'validation'
  | 'generation_failed'

export class SummaryServiceError extends Error {
  readonly code: SummaryServiceErrorCode

  constructor(code: SummaryServiceErrorCode, message: string) {
    super(message)
    this.name = 'SummaryServiceError'
    this.code = code
  }
}

export interface SummaryPointDto {
  text: string
  cite?: number
}

export interface SummaryTodoDto {
  text: string
  due?: string
  cite?: number
}

export interface SummaryKeyInfoDto {
  label: string
  value: string
}

export interface SummaryDeadlineDto {
  text: string
  date: string | null
  quote?: string
}

export interface SummaryAmountDto {
  text: string
  amount: string
  currency?: string
  quote?: string
}

export interface ThreadPositionDto {
  party: string
  view: string
  cite?: number
}

export interface ThreadKeyDateDto {
  text: string
  date: string | null
  cite?: number
}

export interface ThreadSummaryDetail {
  subject: string
  progress: string[]
  positions: ThreadPositionDto[]
  openQuestions: string[]
  pendingForMe: string[]
  keyDates: ThreadKeyDateDto[]
}

export interface BatchSummaryItemDto {
  messageId: string
  conclusion: string
  todos: string[]
  cite: number
}

export interface BatchSummaryGroupDto {
  subject: string
  conclusion: string
  items: BatchSummaryItemDto[]
}

export interface SummaryMetaDto {
  sources: number
  model: string
  generatedAt: string
  generatedAtMs: number
  stale: boolean
  sampled: boolean
  confidence?: number
  attachmentNote?: string
  truncated?: boolean
  threadHash?: string
  failedCount?: number
  total?: number
  contentHash?: string
  [key: string]: unknown
}

export interface MailSummaryDto {
  kind: 'single' | 'thread' | 'batch'
  conclusion: string
  points: SummaryPointDto[]
  todos: SummaryTodoDto[]
  keyInfo: SummaryKeyInfoDto[]
  meta: SummaryMetaDto
  deadlines?: SummaryDeadlineDto[]
  amounts?: SummaryAmountDto[]
  thread?: ThreadSummaryDetail
  groups?: BatchSummaryGroupDto[]
}

export interface SingleSummaryResult {
  kind: 'single'
  messageId: string
  summary: MailSummaryDto
  cached: boolean
  model: string
  contentHash: string
  aiVersion: number
  truncated: boolean
  retries: number
  attachmentNote?: string
}

export interface ThreadSummaryResult {
  kind: 'thread'
  threadId: string
  summary: MailSummaryDto
  cached: boolean
  model: string
  threadHash: string
  retries: number
}

export interface BatchSummaryItemResult {
  messageId: string
  conclusion: string
  todos: string[]
  cite: number
  groupSubject: string
}

export interface BatchSummaryFailure {
  messageId: string
  error: string
}

export interface BatchSummaryResult {
  kind: 'batch'
  summary: MailSummaryDto
  succeeded: BatchSummaryItemResult[]
  failed: BatchSummaryFailure[]
  total: number
}

export interface SummaryServiceOptions {
  providers: ProviderService
  now?: () => number
  redactionRules?: RedactionRule[]
}

interface MessageRow {
  id: string
  thread_id: string
  subject: string
  from_json: string
  sent_at: number
  received_at: number
  body_text: string | null
  snippet: string | null
  content_hash: string | null
  ai_version: number
  ai_summary_stale: number
}

interface CachedSummaryRow {
  summary_json: string | null
  content_hash: string | null
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function assertValid(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function isoDateOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null
  const date = new Date(`${trimmed}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString().slice(0, 10) === trimmed ? trimmed : null
}

function formatDateTime(ms: number): string {
  const date = new Date(ms)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function fromDisplay(json: string): string {
  try {
    const parsed = JSON.parse(json) as unknown
    if (!Array.isArray(parsed) || parsed.length === 0) return '未知发件人'
    const first = parsed[0] as Record<string, unknown>
    const name = typeof first.name === 'string' ? first.name : ''
    const email = typeof first.email === 'string' ? first.email : ''
    return name || email || '未知发件人'
  } catch {
    return '未知发件人'
  }
}

function clipOneLine(text: string, limit = 120): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= limit) return clean
  return `${clean.slice(0, limit)}…`
}

function firstSentence(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  const match = clean.match(/^(.{1,120}?[。！？!?])/)
  return match ? match[1] : clipOneLine(clean, 120)
}

function extractQuestionSentences(text: string): string[] {
  const sentences: string[] = []
  const matches = text.match(/[^。！？!?\n]*[？?]/g) ?? []
  for (const raw of matches) {
    const sentence = raw.replace(/\s+/g, ' ').trim()
    if (sentence.length < 4) continue
    const clipped = sentence.length > 80 ? `${sentence.slice(0, 80)}…` : sentence
    if (!sentences.includes(clipped)) sentences.push(clipped)
    if (sentences.join('；').length >= 600) break
  }
  return sentences
}

export function truncateBody(
  text: string,
  limit: number = SUMMARY_BODY_LIMIT,
): { text: string; truncated: boolean } {
  if (text.length <= limit) return { text, truncated: false }
  const marker = '…（正文过长已截取）…'
  const middleStart = Math.floor(limit * 0.5)
  const middleEnd = Math.max(middleStart, text.length - Math.floor(limit * 0.25))
  let questions = extractQuestionSentences(text.slice(middleStart, middleEnd)).join('；')
  const questionBudget = Math.max(0, Math.floor(limit * 0.15))
  if (questions.length > questionBudget) {
    questions = `${questions.slice(0, Math.max(0, questionBudget - 1))}…`
  }
  const questionBlock = questions ? `\n关键问题：${questions}\n` : ''
  const remaining = Math.max(0, limit - marker.length - questionBlock.length)
  const headLen = Math.ceil(remaining * 0.65)
  const tailLen = remaining - headLen
  let output = `${text.slice(0, headLen)}${marker}${questionBlock}${text.slice(text.length - tailLen)}`
  if (output.length > limit) output = output.slice(0, limit)
  return { text: output, truncated: true }
}

export interface AttachmentBlockItem {
  filename: string
  text: string
}

export interface AttachmentBlockResult {
  text: string
  included: number
  truncated: boolean
}

export function buildAttachmentBlock(
  items: AttachmentBlockItem[],
  options: { perAttachmentChars?: number; totalChars?: number } = {},
): AttachmentBlockResult {
  const perAttachment = options.perAttachmentChars ?? ATTACHMENT_PER_CHAR_LIMIT
  const totalChars = options.totalChars ?? ATTACHMENT_TOTAL_CHAR_LIMIT
  const blocks: string[] = []
  let used = 0
  let truncated = false
  for (const item of items) {
    const separator = blocks.length > 0 ? 2 : 0
    const remaining = totalChars - used - separator
    const label = `来自附件：${item.filename}\n`
    if (remaining <= label.length + 1) {
      truncated = true
      break
    }
    const bodyBudget = Math.min(perAttachment, remaining - label.length)
    let body = item.text.slice(0, bodyBudget)
    if (body.length < item.text.length) {
      truncated = true
      if (body.length + 1 <= perAttachment + 1 && label.length + body.length + 1 <= remaining) {
        body = `${body}…`
      } else {
        body = `${body.slice(0, Math.max(0, body.length - 1))}…`
      }
    }
    const block = label + body
    blocks.push(block)
    used += separator + block.length
  }
  let text = blocks.join('\n\n')
  if (text.length > totalChars) {
    text = text.slice(0, totalChars)
    truncated = true
  }
  return { text, included: blocks.length, truncated }
}

interface NormalizedSingle {
  conclusion: string
  points: SummaryPointDto[]
  todos: SummaryTodoDto[]
  deadlines: SummaryDeadlineDto[]
  amounts: SummaryAmountDto[]
  keyInfo: SummaryKeyInfoDto[]
  confidence?: number
}

function validateSingleSummary(
  raw: Record<string, unknown>,
  source: { bodyText: string; attachmentText: string },
): NormalizedSingle {
  const conclusion = typeof raw.conclusion === 'string' ? raw.conclusion.trim() : ''
  assertValid(conclusion.length > 0, '缺少 conclusion 结论')

  assertValid(raw.points === undefined || Array.isArray(raw.points), 'points 必须为数组')
  const rawPoints = (raw.points ?? []) as unknown[]
  assertValid(rawPoints.length <= 5, '要点不能超过 5 条')
  const points: SummaryPointDto[] = rawPoints.map((item) => {
    const record = typeof item === 'string' ? { text: item } : item
    assertValid(isObject(record), '要点项必须为对象或字符串')
    const text = typeof record.text === 'string' ? record.text.trim() : ''
    assertValid(text.length > 0, '要点内容不能为空')
    let cite: number | undefined
    if (record.cite !== undefined && record.cite !== null) {
      assertValid(Number.isInteger(record.cite), '引用编号必须为整数')
      assertValid(record.cite === 1, '引用编号超出范围')
      cite = 1
    }
    return { text, ...(cite !== undefined ? { cite } : {}) }
  })

  assertValid(raw.todos === undefined || Array.isArray(raw.todos), 'todos 必须为数组')
  const todos: SummaryTodoDto[] = ((raw.todos ?? []) as unknown[]).flatMap((item) => {
    const record = typeof item === 'string' ? { text: item } : item
    if (!isObject(record)) return []
    const text = typeof record.text === 'string' ? record.text.trim() : ''
    if (!text) return []
    const due = isoDateOrNull(record.due)
    return [{ text, ...(due ? { due } : {}) }]
  })

  const combinedSource = `${source.bodyText}\n${source.attachmentText}`
  const quoteMatches = (quote: unknown): boolean => {
    if (quote === undefined || quote === null) return true
    if (typeof quote !== 'string') return false
    const trimmed = quote.trim()
    if (!trimmed) return true
    return combinedSource.includes(trimmed)
  }

  assertValid(raw.deadlines === undefined || Array.isArray(raw.deadlines), 'deadlines 必须为数组')
  const deadlines: SummaryDeadlineDto[] = ((raw.deadlines ?? []) as unknown[]).flatMap((item) => {
    if (!isObject(item)) return []
    const text = typeof item.text === 'string' ? item.text.trim() : ''
    if (!text) return []
    if (!quoteMatches(item.quote)) return []
    const date = isoDateOrNull(item.date)
    const quote = typeof item.quote === 'string' && item.quote.trim() ? item.quote.trim() : undefined
    return [{ text, date, ...(quote ? { quote } : {}) }]
  })

  assertValid(raw.amounts === undefined || Array.isArray(raw.amounts), 'amounts 必须为数组')
  const amounts: SummaryAmountDto[] = ((raw.amounts ?? []) as unknown[]).flatMap((item) => {
    if (!isObject(item)) return []
    const rawAmount = typeof item.amount === 'number' ? String(item.amount) : item.amount
    const amount = typeof rawAmount === 'string' ? rawAmount.trim() : ''
    if (!amount) return []
    if (!quoteMatches(item.quote)) return []
    const text = typeof item.text === 'string' && item.text.trim() ? item.text.trim() : `金额 ${amount}`
    const currency = typeof item.currency === 'string' && item.currency.trim() ? item.currency.trim() : undefined
    const quote = typeof item.quote === 'string' && item.quote.trim() ? item.quote.trim() : undefined
    return [{ text, amount, ...(currency ? { currency } : {}), ...(quote ? { quote } : {}) }]
  })

  assertValid(raw.keyInfo === undefined || Array.isArray(raw.keyInfo), 'keyInfo 必须为数组')
  let keyInfo: SummaryKeyInfoDto[] = ((raw.keyInfo ?? []) as unknown[]).flatMap((item) => {
    if (!isObject(item)) return []
    const label = typeof item.label === 'string' ? item.label.trim() : ''
    const value = typeof item.value === 'string' ? item.value.trim() : ''
    if (!label || !value) return []
    return [{ label, value }]
  })
  if (keyInfo.length === 0) {
    keyInfo = deadlines
      .filter((item) => item.date)
      .map((item) => ({ label: '截止', value: `${item.text}（${item.date}）` }))
      .concat(
        amounts.map((item) => ({
          label: '金额',
          value: `${item.currency ?? ''} ${item.amount}`.trim(),
        })),
      )
  }

  let confidence: number | undefined
  if (typeof raw.confidence === 'number' && Number.isFinite(raw.confidence)) {
    confidence = Math.max(0, Math.min(1, raw.confidence))
  }

  return {
    conclusion,
    points,
    todos,
    deadlines,
    amounts,
    keyInfo,
    ...(confidence !== undefined ? { confidence } : {}),
  }
}

interface NormalizedThread {
  conclusion: string
  progress: Array<{ text: string; cite?: number }>
  positions: ThreadPositionDto[]
  openQuestions: string[]
  pendingForMe: Array<{ text: string; due?: string }>
  keyDates: ThreadKeyDateDto[]
  confidence?: number
}

function validateCite(value: unknown, sources: number): number | undefined {
  if (value === undefined || value === null) return undefined
  assertValid(Number.isInteger(value), '引用编号必须为整数')
  const cite = value as number
  assertValid(cite >= 1 && cite <= sources, '引用编号超出范围')
  return cite
}

function validateThreadSummary(
  raw: Record<string, unknown>,
  source: { sources: number; sourceText: string },
): NormalizedThread {
  const conclusion = typeof raw.conclusion === 'string' ? raw.conclusion.trim() : ''
  assertValid(conclusion.length > 0, '缺少 conclusion 结论')

  assertValid(Array.isArray(raw.progress) && raw.progress.length > 0, 'progress 必须为非空数组')
  const rawProgress = raw.progress as unknown[]
  assertValid(rawProgress.length <= 5, '要点不能超过 5 条')
  const progress = rawProgress.map((item) => {
    const record = typeof item === 'string' ? { text: item } : item
    assertValid(isObject(record), '进展项必须为对象或字符串')
    const text = typeof record.text === 'string' ? record.text.trim() : ''
    assertValid(text.length > 0, '进展内容不能为空')
    const cite = validateCite(record.cite, source.sources)
    return { text, ...(cite !== undefined ? { cite } : {}) }
  })

  assertValid(raw.positions === undefined || Array.isArray(raw.positions), 'positions 必须为数组')
  const positions: ThreadPositionDto[] = ((raw.positions ?? []) as unknown[]).map((item) => {
    assertValid(isObject(item), '立场项必须为对象')
    const party = typeof item.party === 'string' ? item.party.trim() : ''
    const view = typeof item.view === 'string' ? item.view.trim() : ''
    assertValid(party.length > 0 && view.length > 0, '立场项缺少 party 或 view')
    const cite = validateCite(item.cite, source.sources)
    return { party, view, ...(cite !== undefined ? { cite } : {}) }
  })

  assertValid(raw.openQuestions === undefined || Array.isArray(raw.openQuestions), 'openQuestions 必须为数组')
  const openQuestions = ((raw.openQuestions ?? []) as unknown[])
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((item) => item.length > 0)

  assertValid(raw.pendingForMe === undefined || Array.isArray(raw.pendingForMe), 'pendingForMe 必须为数组')
  const pendingForMe = ((raw.pendingForMe ?? []) as unknown[]).flatMap((item) => {
    const record = typeof item === 'string' ? { text: item } : item
    if (!isObject(record)) return []
    const text = typeof record.text === 'string' ? record.text.trim() : ''
    if (!text) return []
    const due = isoDateOrNull(record.due)
    return [{ text, ...(due ? { due } : {}) }]
  })

  assertValid(raw.keyDates === undefined || Array.isArray(raw.keyDates), 'keyDates 必须为数组')
  const keyDates: ThreadKeyDateDto[] = ((raw.keyDates ?? []) as unknown[]).flatMap((item) => {
    if (!isObject(item)) return []
    const text = typeof item.text === 'string' ? item.text.trim() : ''
    if (!text) return []
    if (typeof item.quote === 'string' && item.quote.trim() && !source.sourceText.includes(item.quote.trim())) {
      return []
    }
    const date = isoDateOrNull(item.date)
    const cite = validateCite(item.cite, source.sources)
    return [{ text, date, ...(cite !== undefined ? { cite } : {}) }]
  })

  let confidence: number | undefined
  if (typeof raw.confidence === 'number' && Number.isFinite(raw.confidence)) {
    confidence = Math.max(0, Math.min(1, raw.confidence))
  }

  return {
    conclusion,
    progress,
    positions,
    openQuestions,
    pendingForMe,
    keyDates,
    ...(confidence !== undefined ? { confidence } : {}),
  }
}

interface RawBatchGroup {
  subject: string
  conclusion: string
  items: Array<{ messageId: string; conclusion: string; todos: string[] }>
}

function validateBatchSummary(raw: Record<string, unknown>, chunkIds: string[]): { groups: RawBatchGroup[] } {
  assertValid(Array.isArray(raw.groups) && raw.groups.length > 0, 'groups 必须为非空数组')
  const validIds = new Set(chunkIds)
  const groups: RawBatchGroup[] = []
  for (const rawGroup of raw.groups as unknown[]) {
    if (!isObject(rawGroup)) continue
    const subject = typeof rawGroup.subject === 'string' ? rawGroup.subject.trim() : ''
    if (!subject) continue
    assertValid(Array.isArray(rawGroup.items), 'groups[].items 必须为数组')
    const items: RawBatchGroup['items'] = []
    for (const rawItem of rawGroup.items as unknown[]) {
      if (!isObject(rawItem)) continue
      const messageId = typeof rawItem.messageId === 'string' ? rawItem.messageId.trim() : ''
      if (!messageId || !validIds.has(messageId)) continue
      if (items.some((item) => item.messageId === messageId)) continue
      const conclusion = typeof rawItem.conclusion === 'string' ? rawItem.conclusion.trim() : ''
      if (!conclusion) continue
      const todos = Array.isArray(rawItem.todos)
        ? (rawItem.todos as unknown[])
            .map((todo) => (typeof todo === 'string' ? todo.trim() : ''))
            .filter((todo) => todo.length > 0)
        : []
      items.push({ messageId, conclusion, todos })
    }
    if (items.length === 0) continue
    const conclusion =
      typeof rawGroup.conclusion === 'string' && rawGroup.conclusion.trim()
        ? rawGroup.conclusion.trim()
        : items[0].conclusion
    groups.push({ subject, conclusion, items })
  }
  assertValid(groups.length > 0, '简报结果未包含有效邮件')
  return { groups }
}

const SINGLE_SYSTEM_PROMPT = `你是一名严谨的邮件助理。请阅读用户提供的邮件正文与附件文本，只输出一个 JSON 对象，不要输出 Markdown 代码块或任何额外说明。
JSON 结构：
{
  "conclusion": "一句话结论（不超过 60 字）",
  "points": [{"text": "关键要点，最多 5 条", "cite": 1}],
  "todos": [{"text": "需要我做的事", "due": "YYYY-MM-DD，可省略"}],
  "deadlines": [{"text": "截止事项", "date": "YYYY-MM-DD 或 null", "quote": "正文原文片段"}],
  "amounts": [{"text": "金额事项", "amount": "原文数字", "currency": "币种，可省略", "quote": "正文原文片段"}],
  "keyInfo": [{"label": "金额/承诺/日期", "value": "摘要值"}],
  "confidence": 0.0
}
规则：
1. points 最多 5 条，每条必须有 text；cite 只能为 1。
2. 日期必须是 YYYY-MM-DD，无法确认时留 null 或省略；不得编造邮件未提及的承诺、日期或金额。
3. quote 必须逐字摘自用户提供的正文或附件文本，否则不要输出该项。
4. 引用附件内容时请在要点中注明“来自附件：文件名”。
5. 只输出 JSON。`

const THREAD_SYSTEM_PROMPT = `你是一名严谨的邮件助理。请阅读按时间排序的会话邮件（方括号编号为引用序号），只输出一个 JSON 对象，不要输出 Markdown 代码块或任何额外说明。
JSON 结构：
{
  "conclusion": "会话一句话结论",
  "progress": [{"text": "当前进展，最多 5 条", "cite": 1}],
  "positions": [{"party": "各方", "view": "观点与承诺", "cite": 1}],
  "openQuestions": ["未决问题"],
  "pendingForMe": [{"text": "待我处理", "due": "YYYY-MM-DD，可省略"}],
  "keyDates": [{"text": "关键日期事项", "date": "YYYY-MM-DD 或 null", "cite": 1}],
  "confidence": 0.0
}
规则：
1. progress 最多 5 条，cite 必须是方括号中存在的引用序号。
2. 日期必须是 YYYY-MM-DD，无法确认时留 null 或省略。
3. 不得加入邮件未提及的承诺与日期。
4. 只输出 JSON。`

const BATCH_SYSTEM_PROMPT = `你是一名严谨的邮件助理。请阅读多封邮件（每封以 [mailId=...] 标识），按主题分组生成简报，只输出一个 JSON 对象，不要输出 Markdown 代码块或任何额外说明。
JSON 结构：
{
  "groups": [
    {
      "subject": "主题",
      "conclusion": "本组一句话结论",
      "items": [{"messageId": "必须使用给定的 mailId", "conclusion": "逐封一句话结论", "todos": ["待办"]}]
    }
  ]
}
规则：
1. 每个 mailId 只能出现一次，且必须来自输入。
2. 只输出 JSON。`

export class SummaryService {
  private readonly providers: ProviderService
  private readonly now: () => number
  private readonly redactionRules: RedactionRule[]

  constructor(private readonly db: Database.Database, options: SummaryServiceOptions) {
    this.providers = options.providers
    this.now = options.now ?? Date.now
    this.redactionRules = options.redactionRules ?? DEFAULT_REDACTION_RULES
  }

  async generateSingle(
    messageId: string,
    options: { force?: boolean; signal?: AbortSignal } = {},
  ): Promise<SingleSummaryResult> {
    const message = this.getMessage(messageId)
    if (!message) throw new SummaryServiceError('not_found', '邮件不存在')

    const cachedSummary = this.readSingleCache(message, options.force === true)
    if (cachedSummary) {
      const meta = cachedSummary.meta ?? { sources: 1, model: '', generatedAt: '', generatedAtMs: 0, stale: false, sampled: false }
      return {
        kind: 'single',
        messageId,
        summary: cachedSummary,
        cached: true,
        model: String(meta.model ?? ''),
        contentHash: message.content_hash ?? '',
        aiVersion: message.ai_version,
        truncated: meta.truncated === true,
        retries: 0,
        ...(typeof meta.attachmentNote === 'string' ? { attachmentNote: meta.attachmentNote } : {}),
      }
    }

    const rawBody = message.body_text ?? ''
    if (rawBody.trim().length === 0) {
      throw new SummaryServiceError('empty_body', '邮件正文为空或为图片，无法生成摘要')
    }

    const target = this.resolveTarget()
    const attachment = this.getAttachmentContext(messageId)
    const bodyBlock = truncateBody(rawBody)
    const call = await this.callJson<NormalizedSingle>({
      target,
      system: SINGLE_SYSTEM_PROMPT,
      userContent: (redaction) =>
        this.buildSingleUserContent(message, bodyBlock.text, bodyBlock.truncated, attachment, redaction),
      validate: (raw) =>
        validateSingleSummary(raw, { bodyText: rawBody, attachmentText: attachment.sourceText }),
      signal: options.signal,
    })

    const timestamp = this.now()
    const value = call.value
    const summary: MailSummaryDto = {
      kind: 'single',
      conclusion: value.conclusion,
      points: value.points,
      todos: value.todos,
      keyInfo: value.keyInfo,
      deadlines: value.deadlines,
      amounts: value.amounts,
      meta: {
        sources: 1,
        model: target.model,
        generatedAt: new Date(timestamp).toISOString(),
        generatedAtMs: timestamp,
        stale: false,
        sampled: false,
        truncated: bodyBlock.truncated,
        contentHash: message.content_hash ?? '',
        ...(value.confidence !== undefined ? { confidence: value.confidence } : {}),
        ...(attachment.note ? { attachmentNote: attachment.note } : {}),
      },
    }
    this.persistSingleSummary(messageId, message.content_hash ?? '', summary)
    return {
      kind: 'single',
      messageId,
      summary,
      cached: false,
      model: target.model,
      contentHash: message.content_hash ?? '',
      aiVersion: message.ai_version,
      truncated: bodyBlock.truncated,
      retries: call.retries,
      ...(attachment.note ? { attachmentNote: attachment.note } : {}),
    }
  }

  async generateThread(
    threadId: string,
    options: { force?: boolean; recentOnly?: boolean; signal?: AbortSignal } = {},
  ): Promise<ThreadSummaryResult> {
    const thread = this.db
      .prepare('SELECT id, subject_norm FROM message_threads WHERE id = ?')
      .get(threadId) as { id: string; subject_norm: string } | undefined
    if (!thread) throw new SummaryServiceError('not_found', '会话不存在')
    const messages = this.db
      .prepare(
        `SELECT id, thread_id, subject, from_json, sent_at, received_at, body_text, snippet, content_hash, ai_version, ai_summary_stale
          FROM messages WHERE thread_id = ? ORDER BY sent_at ASC, id ASC`,
      )
      .all(threadId) as MessageRow[]
    if (messages.length === 0) throw new SummaryServiceError('empty_body', '会话内没有可摘要的邮件')

    const threadHash = createHash('sha256')
      .update(messages.map((item) => `${item.id}:${item.content_hash ?? ''}`).join('\n'))
      .digest('hex')
    const recentOnly = options.recentOnly === true && messages.length > THREAD_RECENT_ONLY_THRESHOLD
    const cacheKey = recentOnly ? `ai.thread_summary.${threadId}.recent5` : `ai.thread_summary.${threadId}`
    if (!options.force) {
      const cached = this.readThreadCache(cacheKey, threadHash)
      if (cached) {
        return {
          kind: 'thread',
          threadId,
          summary: cached,
          cached: true,
          model: cached.meta?.model ?? '',
          threadHash,
          retries: 0,
        }
      }
    }

    const recentOnlyApplied = recentOnly || (options.recentOnly === true && messages.length <= THREAD_RECENT_ONLY_THRESHOLD)
    const selected = recentOnlyApplied ? messages.slice(-THREAD_RECENT_ONLY_LIMIT) : messages
    const olderCount = recentOnlyApplied ? 0 : Math.max(0, selected.length - THREAD_RECENT_FULL_LIMIT)
    const older = selected.slice(0, olderCount)
    const recent = selected.slice(olderCount)
    const sources = selected.length
    const sampled = recentOnlyApplied || olderCount > 0

    const sourceTexts: string[] = []
    for (const message of recent) {
      sourceTexts.push(message.body_text ?? '')
    }
    const latestMessage = messages[messages.length - 1]
    const attachment = latestMessage ? this.getAttachmentContext(latestMessage.id) : { note: undefined, sourceText: '', text: '' }
    const buildThreadUserContent = (redaction: OutboundRedaction): string => {
      const lines: string[] = []
      let index = 0
      for (const message of older) {
        index += 1
        const oneLine = redaction.redactText(this.oneLineSummary(message))
        lines.push(
          `[${index}]（仅一句话摘要）${redaction.redactText(fromDisplay(message.from_json))} ${formatDateTime(message.sent_at)}\n${oneLine}`,
        )
      }
      for (const message of recent) {
        index += 1
        const rawBody = message.body_text ?? ''
        const body =
          rawBody.length > THREAD_MESSAGE_BODY_LIMIT ? `${rawBody.slice(0, THREAD_MESSAGE_BODY_LIMIT)}…` : rawBody
        lines.push(
          `[${index}] ${redaction.redactText(fromDisplay(message.from_json))} ${formatDateTime(message.sent_at)}\n主题：${redaction.redactText(message.subject)}\n正文：${redaction.redactText(body)}`,
        )
      }
      return `会话主题：${redaction.redactText(latestMessage?.subject || thread.subject_norm)}\n共 ${sources} 封邮件参与摘要${recentOnlyApplied ? '（仅总结最近 5 封）' : olderCount > 0 ? `（更早 ${olderCount} 封使用一句话摘要）` : ''}。\n\n${lines.join('\n\n')}`
    }

    const target = this.resolveTarget()
    const call = await this.callJson<NormalizedThread>({
      target,
      system: THREAD_SYSTEM_PROMPT,
      userContent: buildThreadUserContent,
      validate: (raw) => validateThreadSummary(raw, { sources, sourceText: sourceTexts.join('\n') }),
      signal: options.signal,
    })
    const timestamp = this.now()
    const value = call.value
    const summary: MailSummaryDto = {
      kind: 'thread',
      conclusion: value.conclusion,
      points: value.progress.map((item) => ({ text: item.text, ...(item.cite !== undefined ? { cite: item.cite } : {}) })),
      todos: value.pendingForMe.map((item) => ({ text: item.text, ...(item.due ? { due: item.due } : {}) })),
      keyInfo: value.keyDates.map((item) => ({
        label: '关键日期',
        value: item.date ? `${item.text}（${item.date}）` : item.text,
      })),
      thread: {
        subject: latestMessage?.subject || thread.subject_norm,
        progress: value.progress.map((item) => item.text),
        positions: value.positions,
        openQuestions: value.openQuestions,
        pendingForMe: value.pendingForMe.map((item) => item.text),
        keyDates: value.keyDates,
      },
      meta: {
        sources,
        model: target.model,
        generatedAt: new Date(timestamp).toISOString(),
        generatedAtMs: timestamp,
        stale: false,
        sampled,
        threadHash,
        ...(value.confidence !== undefined ? { confidence: value.confidence } : {}),
        ...(attachment.note ? { attachmentNote: attachment.note } : {}),
      },
    }
    this.db
      .prepare(
        'INSERT INTO app_settings(key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json',
      )
      .run(cacheKey, JSON.stringify({ threadHash, summary }))
    return { kind: 'thread', threadId, summary, cached: false, model: target.model, threadHash, retries: call.retries }
  }

  async generateBatch(
    messageIds: string[],
    options: { force?: boolean; signal?: AbortSignal } = {},
  ): Promise<BatchSummaryResult> {
    const ids = [...new Set(messageIds.filter((id) => typeof id === 'string' && id.length > 0))]
    if (ids.length === 0) throw new SummaryServiceError('validation', '请至少选择 1 封邮件生成简报')
    if (ids.length > BATCH_MAX) {
      throw new SummaryServiceError('validation', '单次批量最多 50 封，请分批或改用聚合报告')
    }
    const target = this.resolveTarget()
    const messages = new Map<string, MessageRow>()
    const missing = new Set<string>()
    for (const id of ids) {
      const row = this.getMessage(id)
      if (row) messages.set(id, row)
      else missing.add(id)
    }

    const chunks: string[][] = []
    for (let i = 0; i < ids.length; i += BATCH_CHUNK_SIZE) {
      const chunk = ids.slice(i, i + BATCH_CHUNK_SIZE).filter((id) => messages.has(id))
      if (chunk.length > 0) chunks.push(chunk)
    }

    type ChunkOutcome = { ok: true; groups: RawBatchGroup[] } | { ok: false; error: string }
    const outcomes: Array<ChunkOutcome | undefined> = new Array(chunks.length).fill(undefined)
    let nextIndex = 0
    const worker = async (): Promise<void> => {
      while (true) {
        const index = nextIndex
        nextIndex += 1
        if (index >= chunks.length) return
        const chunkIds = chunks[index]
        try {
          const buildBatchUserContent = (redaction: OutboundRedaction): string => {
            const lines = chunkIds.map((id) => {
              const message = messages.get(id)!
              const body = (message.body_text ?? '').slice(0, BATCH_MESSAGE_BODY_LIMIT)
              return `[mailId=${id}] 主题：${redaction.redactText(message.subject)}\n发件人：${redaction.redactText(fromDisplay(message.from_json))}\n正文：${redaction.redactText(body)}`
            })
            return `请为以下 ${chunkIds.length} 封邮件生成按主题分组的批量简报，并为每封保留 mailId：\n\n${lines.join('\n\n')}`
          }
          const call = await this.callJson<{ groups: RawBatchGroup[] }>({
            target,
            system: BATCH_SYSTEM_PROMPT,
            userContent: buildBatchUserContent,
            validate: (raw) => validateBatchSummary(raw, chunkIds),
            signal: options.signal,
          })
          outcomes[index] = { ok: true, groups: call.value.groups }
        } catch (error) {
          outcomes[index] = {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          }
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(BATCH_CONCURRENCY, chunks.length) }, () => worker()))

    const orderIndex = new Map(ids.map((id, index) => [id, index]))
    const failed: BatchSummaryFailure[] = [...missing].map((messageId) => ({ messageId, error: '邮件不存在' }))
    const groupMap = new Map<string, BatchSummaryGroupDto>()
    for (let index = 0; index < chunks.length; index += 1) {
      const outcome = outcomes[index]
      const chunkIds = chunks[index]
      if (!outcome) {
        for (const id of chunkIds) failed.push({ messageId: id, error: '批量任务未执行' })
        continue
      }
      if (!outcome.ok) {
        for (const id of chunkIds) failed.push({ messageId: id, error: outcome.error })
        continue
      }
      for (const group of outcome.groups) {
        const key = group.subject.trim().toLowerCase()
        const existingGroup = groupMap.get(key) ?? {
          subject: group.subject.trim(),
          conclusion: group.conclusion,
          items: [] as BatchSummaryItemDto[],
        }
        for (const item of group.items) {
          existingGroup.items.push({
            messageId: item.messageId,
            conclusion: item.conclusion,
            todos: item.todos,
            cite: (orderIndex.get(item.messageId) ?? 0) + 1,
          })
        }
        groupMap.set(key, existingGroup)
      }
    }
    const groups = [...groupMap.values()].map((group) => ({
      ...group,
      items: [...group.items].sort((a, b) => a.cite - b.cite),
    }))
    const succeeded: BatchSummaryItemResult[] = groups.flatMap((group) =>
      group.items.map((item) => ({
        messageId: item.messageId,
        conclusion: item.conclusion,
        todos: item.todos,
        cite: item.cite,
        groupSubject: group.subject,
      })),
    )
    succeeded.sort((a, b) => a.cite - b.cite)
    failed.sort((a, b) => (orderIndex.get(a.messageId) ?? 0) - (orderIndex.get(b.messageId) ?? 0))

    const timestamp = this.now()
    const successCount = succeeded.length
    const summary: MailSummaryDto = {
      kind: 'batch',
      conclusion:
        groups.length > 0
          ? `共整理 ${successCount} 封邮件，分为 ${groups.length} 个主题`
          : '未生成有效的批量简报',
      points: groups.slice(0, 5).map((group) => ({
        text: `${group.subject}：${group.conclusion}`,
        ...(group.items[0] ? { cite: group.items[0].cite } : {}),
      })),
      todos: groups.flatMap((group) =>
        group.items.flatMap((item) => item.todos.map((text) => ({ text, cite: item.cite }))),
      ),
      keyInfo: [],
      groups,
      meta: {
        sources: successCount,
        model: target.model,
        generatedAt: new Date(timestamp).toISOString(),
        generatedAtMs: timestamp,
        stale: false,
        sampled: false,
        failedCount: failed.length,
        total: ids.length,
      },
    }
    return { kind: 'batch', summary, succeeded, failed, total: ids.length }
  }

  private getMessage(messageId: string): MessageRow | undefined {
    return this.db
      .prepare(
        `SELECT id, thread_id, subject, from_json, sent_at, received_at, body_text, snippet, content_hash, ai_version, ai_summary_stale
          FROM messages WHERE id = ?`,
      )
      .get(messageId) as MessageRow | undefined
  }

  private readSingleCache(message: MessageRow, force: boolean): MailSummaryDto | null {
    if (force) return null
    if (message.ai_summary_stale === 1) return null
    const meta = this.db
      .prepare('SELECT summary_json, content_hash FROM message_ai_meta WHERE message_id = ?')
      .get(message.id) as CachedSummaryRow | undefined
    if (!meta?.summary_json) return null
    if (!meta.content_hash || meta.content_hash !== message.content_hash) return null
    try {
      const parsed = JSON.parse(meta.summary_json) as unknown
      if (!isObject(parsed)) return null
      const summary = parsed as unknown as MailSummaryDto
      if (!summary.meta || typeof summary.meta !== 'object') return null
      return { ...summary, meta: { ...summary.meta, stale: false } }
    } catch {
      return null
    }
  }

  private readThreadCache(cacheKey: string, threadHash: string): MailSummaryDto | null {
    const row = this.db.prepare('SELECT value_json FROM app_settings WHERE key = ?').get(cacheKey) as
      | { value_json: string }
      | undefined
    if (!row) return null
    try {
      const parsed = JSON.parse(row.value_json) as unknown
      if (!isObject(parsed)) return null
      if (parsed.threadHash !== threadHash) return null
      const summary = parsed.summary
      if (!isObject(summary) || !isObject(summary.meta)) return null
      return { ...(summary as unknown as MailSummaryDto), meta: { ...(summary.meta as SummaryMetaDto), stale: false } }
    } catch {
      return null
    }
  }

  private persistSingleSummary(messageId: string, contentHash: string, summary: MailSummaryDto): void {
    const now = this.now()
    const json = JSON.stringify(summary)
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO message_ai_meta(message_id, summary_json, content_hash, ai_version, stale, updated_at)
            VALUES (?, ?, ?, (SELECT ai_version FROM messages WHERE id = ?), 0, ?)
            ON CONFLICT(message_id) DO UPDATE SET
              summary_json = excluded.summary_json, content_hash = excluded.content_hash,
              ai_version = excluded.ai_version, stale = 0, updated_at = excluded.updated_at`,
        )
        .run(messageId, json, contentHash, messageId, now)
      this.db
        .prepare('UPDATE messages SET ai_summary_json = ?, ai_summary_stale = 0, updated_at = ? WHERE id = ?')
        .run(json, now, messageId)
    })()
  }

  private oneLineSummary(message: MessageRow): string {
    const meta = this.db
      .prepare('SELECT summary_json FROM message_ai_meta WHERE message_id = ?')
      .get(message.id) as { summary_json: string | null } | undefined
    if (meta?.summary_json) {
      try {
        const parsed = JSON.parse(meta.summary_json) as unknown
        if (isObject(parsed) && typeof parsed.conclusion === 'string' && parsed.conclusion.trim()) {
          return clipOneLine(parsed.conclusion)
        }
      } catch {
        // ignore
      }
    }
    if (message.snippet && message.snippet.trim()) return clipOneLine(message.snippet)
    return firstSentence(message.body_text ?? '')
  }

  private getAttachmentContext(messageId: string): {
    text: string
    sourceText: string
    note?: string
  } {
    const rows = this.db
      .prepare(
        `SELECT a.filename, a.text_status, t.text
          FROM attachments a LEFT JOIN attachment_texts t ON t.attachment_id = a.id
          WHERE a.message_id = ? ORDER BY a.created_at ASC, a.id ASC`,
      )
      .all(messageId) as Array<{ filename: string; text_status: string; text: string | null }>
    if (rows.length === 0) return { text: '', sourceText: '' }
    const parsedRows = rows.filter((row) => row.text_status === 'done' && typeof row.text === 'string' && row.text.length > 0)
    const skippedCount = rows.length - parsedRows.length
    const note = `已解析 ${parsedRows.length} 个附件，跳过 ${skippedCount} 个`
    const items = parsedRows.map((row) => ({ filename: row.filename, text: row.text ?? '' }))
    const block = buildAttachmentBlock(items)
    const sourceText = items.map((item) => item.text.slice(0, ATTACHMENT_PER_CHAR_LIMIT)).join('\n')
    return { text: block.text, sourceText, note }
  }

  private buildSingleUserContent(
    message: MessageRow,
    bodyText: string,
    truncated: boolean,
    attachment: { text: string; note?: string },
    redaction: OutboundRedaction,
  ): string {
    const parts = [
      `主题：${redaction.redactText(message.subject)}`,
      `发件人：${redaction.redactText(fromDisplay(message.from_json))}`,
      `时间：${formatDateTime(message.sent_at || message.received_at)}`,
    ]
    if (truncated) parts.push('（正文过长已截取，仅保留开头、结尾与关键问题）')
    parts.push(`正文：\n${redaction.redactText(bodyText)}`)
    if (attachment.text) {
      parts.push(
        `附件内容（${attachment.note ?? ''}；引用时请标注来源）：\n${redaction.redactAttachment(attachment.text)}`,
      )
    }
    return parts.join('\n')
  }

  private resolveTarget(): ResolvedChatTarget {
    try {
      return this.providers.resolveChatTarget({ taskType: 'summary_label' })
    } catch (error) {
      if (error instanceof ProviderServiceError) {
        if (error.code === 'no_provider') {
          throw new SummaryServiceError('ai_unavailable', `尚未配置 AI 服务，无法生成摘要：${error.message}`)
        }
        throw new SummaryServiceError('ai_unavailable', error.message)
      }
      throw error
    }
  }

  private async callJson<T>(input: {
    target: ResolvedChatTarget
    system: string
    userContent: string | ((redaction: OutboundRedaction) => string)
    validate: (raw: Record<string, unknown>) => T
    signal?: AbortSignal
  }): Promise<{ value: T; rawText: string; retries: number }> {
    const redaction = createOutboundRedaction(this.db, this.redactionRules)
    const userContent =
      typeof input.userContent === 'function' ? input.userContent(redaction) : redaction.redactText(input.userContent)
    const messages: ChatMessage[] = [
      { role: 'system', content: input.system },
      { role: 'user', content: userContent },
    ]
    const target = input.target
    let retries = 0
    while (true) {
      let result: ChatCompletionResult
      try {
        result = await this.providers.gateway.run({
          baseUrl: target.baseUrl,
          allowLocalGateway: target.allowLocalGateway,
          apiKey: target.apiKey,
          model: target.model,
          messages,
          responseFormat: 'json_object',
          ...(input.signal ? { signal: input.signal } : {}),
          taskType: 'summary_label',
          usageMeta: {
            providerId: target.providerId,
            providerName: target.providerName,
            taskType: 'summary_label',
            thinkingEnabled: target.thinking.enabled,
            thinkingDepth: target.thinking.depth,
          },
          ...(Object.keys(target.thinking.params).length > 0 ? { thinkingParams: target.thinking.params } : {}),
          ...(target.thinking.promptHint ? { thinkingPromptHint: target.thinking.promptHint } : {}),
          ...(target.thinking.notice ? { thinkingFallbackNotice: target.thinking.notice } : {}),
        })
      } catch (error) {
        if (error instanceof AiError) {
          throw new SummaryServiceError('generation_failed', `AI 生成失败：${error.message}`)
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
          return { value, rawText: restored, retries }
        } catch (error) {
          validationError = error instanceof Error ? error.message : '输出结构不符合约定'
        }
      }
      if (retries >= 1) {
        throw new SummaryServiceError('invalid_output', `模型输出校验失败：${validationError}`)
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
