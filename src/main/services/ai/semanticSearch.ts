import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'
import {
  SearchService,
  type SearchIntentAttachment,
  type SearchIntentFilters,
  type SearchIntentInfo,
  type SearchIntentTimeRange,
  type SearchItem,
  type SearchMatchField,
  type SearchQuery,
  type SearchResult,
} from '../SearchService'
import { ProviderServiceError, type ProviderService, type ResolvedChatTarget } from './providerService'
import { parseJsonLoose, type ChatMessage } from './gateway'
import { DEFAULT_REDACTION_RULES, type RedactionRule } from './redaction'
import { createOutboundRedaction } from './outboundRedaction'

export const SEMANTIC_TIMEOUT_MS = 6000
export const SEMANTIC_CACHE_TTL_MS = 10 * 60 * 1000
export const SEMANTIC_MIN_QUERY_LENGTH = 4
export const SEMANTIC_CANDIDATE_LIMIT = 200
export const SEMANTIC_RESULT_LIMIT = 50

const FIELD_WEIGHTS: Record<SearchMatchField, number> = {
  subject: 6,
  attachment_names: 6,
  attachment_text: 4,
  ai_summary: 4,
  entity: 3,
  body_text: 2,
  filter: 1,
  semantic: 1,
}

const FIELD_ORDER: SearchMatchField[] = [
  'subject',
  'attachment_names',
  'attachment_text',
  'ai_summary',
  'entity',
  'body_text',
  'filter',
  'semantic',
]

const ALLOWED_ACTIONS = new Set(['unreplied', 'has_deadline'])
const ALLOWED_IMPORTANCE = new Set(['high', 'medium', 'low'])

export type SemanticFallbackReason =
  | 'query_too_short'
  | 'ai_unavailable'
  | 'timeout'
  | 'ai_failed'
  | 'invalid_intent'
  | 'empty_intent'

export interface SemanticSearchInput extends Omit<SearchQuery, 'mode'> {
  mode?: 'keyword' | 'semantic'
  rerank?: boolean
  signal?: AbortSignal
}

export interface SemanticSearchServiceOptions {
  providers?: ProviderService
  search?: SearchService
  now?: () => number
  timeoutMs?: number
  cacheTtlMs?: number
  redactionRules?: RedactionRule[]
  timeZone?: string
}

export function applyRerankOrder<T extends { id: string }>(items: T[], orderIds: string[]): T[] {
  const byId = new Map(items.map((item) => [item.id, item]))
  const result: T[] = []
  const used = new Set<string>()
  for (const id of orderIds) {
    if (typeof id !== 'string' || used.has(id)) continue
    const item = byId.get(id)
    if (!item) continue
    used.add(id)
    result.push(item)
  }
  for (const item of items) {
    if (!used.has(item.id)) result.push(item)
  }
  return result
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function assertValid(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function stringArray(value: unknown, field: string): string[] {
  if (value === undefined || value === null) return []
  assertValid(Array.isArray(value), `${field} 必须为字符串数组`)
  const result: string[] = []
  for (const item of value) {
    assertValid(typeof item === 'string', `${field} 必须为字符串数组`)
    const trimmed = item.trim()
    if (trimmed) result.push(trimmed)
  }
  return result
}

function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const value of values) {
    const trimmed = value.trim()
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(trimmed)
  }
  return result
}

function isValidDateString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
}

function localDateStart(value: string): number {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(year, month - 1, day, 0, 0, 0, 0).getTime()
}

function localDateEnd(value: string): number {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(year, month - 1, day, 23, 59, 59, 999).getTime()
}

export function normalizeIntent(raw: unknown): SearchIntentInfo {
  assertValid(isObject(raw), '意图结果必须为 JSON 对象')
  const ignored: string[] = []
  const knownRoot = new Set([
    'timeRange',
    'people',
    'topics',
    'attachment',
    'actions',
    'keywords',
    'filters',
    'ignored',
  ])
  for (const key of Object.keys(raw)) {
    if (!knownRoot.has(key)) ignored.push(key)
  }
  ignored.push(...stringArray(raw.ignored, 'ignored'))

  let timeRange: SearchIntentTimeRange | null = null
  if (raw.timeRange !== undefined && raw.timeRange !== null) {
    assertValid(isObject(raw.timeRange), 'timeRange 必须为对象或 null')
    const fromRaw = raw.timeRange.from
    const toRaw = raw.timeRange.to
    const labelRaw = raw.timeRange.label
    assertValid(fromRaw === undefined || fromRaw === null || typeof fromRaw === 'string', 'timeRange.from 必须为日期字符串')
    assertValid(toRaw === undefined || toRaw === null || typeof toRaw === 'string', 'timeRange.to 必须为日期字符串')
    assertValid(labelRaw === undefined || labelRaw === null || typeof labelRaw === 'string', 'timeRange.label 必须为字符串')
    const from = typeof fromRaw === 'string' && fromRaw.trim() ? fromRaw.trim() : undefined
    const to = typeof toRaw === 'string' && toRaw.trim() ? toRaw.trim() : undefined
    if (from) assertValid(isValidDateString(from), 'timeRange.from 必须为 YYYY-MM-DD')
    if (to) assertValid(isValidDateString(to), 'timeRange.to 必须为 YYYY-MM-DD')
    if (from && to && from > to) throw new Error('timeRange.from 不能晚于 timeRange.to')
    const label = typeof labelRaw === 'string' && labelRaw.trim() ? labelRaw.trim() : undefined
    if (from || to || label) {
      timeRange = {
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
        ...(label ? { label } : {}),
      }
    }
  }

  const people = uniqueStrings(stringArray(raw.people, 'people'))
  const topics = uniqueStrings(stringArray(raw.topics, 'topics'))
  const keywords = uniqueStrings(stringArray(raw.keywords, 'keywords'))

  let attachment: SearchIntentAttachment | null = null
  if (raw.attachment !== undefined && raw.attachment !== null) {
    assertValid(isObject(raw.attachment), 'attachment 必须为对象或 null')
    for (const key of Object.keys(raw.attachment)) {
      if (!['filenameKeywords', 'types', 'contentKeywords'].includes(key)) ignored.push(`attachment.${key}`)
    }
    attachment = {
      filenameKeywords: uniqueStrings(stringArray(raw.attachment.filenameKeywords, 'attachment.filenameKeywords')),
      types: uniqueStrings(stringArray(raw.attachment.types, 'attachment.types')),
      contentKeywords: uniqueStrings(stringArray(raw.attachment.contentKeywords, 'attachment.contentKeywords')),
    }
  }

  const actions: string[] = []
  if (raw.actions !== undefined && raw.actions !== null) {
    assertValid(Array.isArray(raw.actions), 'actions 必须为数组')
    for (const item of raw.actions) {
      assertValid(typeof item === 'string', 'actions 元素必须为字符串')
      const action = item.trim()
      if (!action) continue
      if (ALLOWED_ACTIONS.has(action)) {
        if (!actions.includes(action)) actions.push(action)
      } else {
        ignored.push(`actions.${action}`)
      }
    }
  }

  let filters: SearchIntentFilters | null = null
  if (raw.filters !== undefined && raw.filters !== null) {
    assertValid(isObject(raw.filters), 'filters 必须为对象或 null')
    const parsedFilters: SearchIntentFilters = {}
    for (const [key, value] of Object.entries(raw.filters)) {
      if (value === undefined || value === null) continue
      if (key === 'label') {
        assertValid(typeof value === 'string', 'filters.label 必须为字符串')
        if (value.trim()) parsedFilters.label = value.trim()
      } else if (key === 'unreadOnly' || key === 'starredOnly' || key === 'attachmentOnly') {
        assertValid(typeof value === 'boolean', `filters.${key} 必须为布尔值`)
        parsedFilters[key] = value
      } else if (key === 'importance') {
        assertValid(typeof value === 'string' && ALLOWED_IMPORTANCE.has(value), 'filters.importance 必须为 high/medium/low')
        parsedFilters.importance = value as 'high' | 'medium' | 'low'
      } else {
        ignored.push(`filters.${key}`)
      }
    }
    if (Object.keys(parsedFilters).length > 0) filters = parsedFilters
  }

  return { timeRange, people, topics, attachment, actions, keywords, filters, ignored }
}

function intentHasConditions(intent: SearchIntentInfo): boolean {
  return Boolean(
    intent.timeRange ||
      intent.people.length > 0 ||
      intent.topics.length > 0 ||
      intent.attachment ||
      intent.actions.length > 0 ||
      intent.keywords.length > 0 ||
      intent.filters,
  )
}

function parseFlags(json: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(json) as unknown
    return isObject(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function parseEntityAliases(json: string): string[] {
  try {
    const parsed = JSON.parse(json) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is string => typeof item === 'string')
  } catch {
    return []
  }
}

interface CandidateRow {
  id: string
  subject: string
  body_text: string | null
  attachment_names: string
  ai_summary_json: string | null
  meta_summary: string | null
  from_json: string
  to_json: string
  cc_json: string
  sent_at: number
  received_at: number
  flags: string
  importance: string | null
  meta_importance: string | null
  attachment_text: string | null
}

interface EntityRow {
  message_id: string
  value: string
  normalized: string
  aliases_json: string
}

interface PeopleTerm {
  original: string
  candidates: string[]
}

export class SemanticSearchService {
  private readonly db: Database.Database
  private readonly providers?: ProviderService
  private readonly searchService: SearchService
  private readonly now: () => number
  private readonly timeoutMs: number
  private readonly cacheTtlMs: number
  private readonly redactionRules: RedactionRule[]
  private readonly timeZone: string

  constructor(db: Database.Database, options: SemanticSearchServiceOptions = {}) {
    this.db = db
    this.providers = options.providers
    this.searchService = options.search ?? new SearchService(db)
    this.now = options.now ?? Date.now
    this.timeoutMs = options.timeoutMs ?? SEMANTIC_TIMEOUT_MS
    this.cacheTtlMs = options.cacheTtlMs ?? SEMANTIC_CACHE_TTL_MS
    this.redactionRules = options.redactionRules ?? DEFAULT_REDACTION_RULES
    this.timeZone = options.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'Asia/Shanghai'
  }

  async search(input: SemanticSearchInput): Promise<SearchResult> {
    const query = (input.query ?? '').trim()
    if (!query) {
      return { items: [], total: 0, fallback: false, intent: null, cacheHit: false, mode: 'semantic' }
    }
    if (input.mode === 'keyword') {
      const keywordResult = this.searchService.search({
        query,
        mode: 'keyword',
        accountId: input.accountId,
        folderId: input.folderId,
        label: input.label,
        unreadOnly: input.unreadOnly,
        attachmentOnly: input.attachmentOnly,
        starredOnly: input.starredOnly,
        from: input.from,
        to: input.to,
        limit: input.limit,
      })
      return { ...keywordResult, mode: 'keyword' }
    }
    if (query.length < SEMANTIC_MIN_QUERY_LENGTH) {
      return this.keywordFallback(input, query, 'query_too_short', '查询少于 4 个字，已使用关键词搜索')
    }
    if (!this.providers) {
      return this.keywordFallback(input, query, 'ai_unavailable', '尚未配置 AI 服务，已回退关键词搜索')
    }

    let target: ResolvedChatTarget
    try {
      target = this.providers.resolveChatTarget({ taskType: 'agent_chat' })
    } catch (error) {
      if (error instanceof ProviderServiceError && error.code === 'no_provider') {
        return this.keywordFallback(input, query, 'ai_unavailable', '尚未配置 AI 服务，已回退关键词搜索')
      }
      return this.keywordFallback(input, query, 'ai_failed', '语义解析失败，已回退关键词搜索')
    }

    const dataVersion = this.currentDataVersion()
    const cacheKey = this.buildCacheKey(query, input, dataVersion)
    const cachedIntent = this.readCache(cacheKey)
    let intent: SearchIntentInfo
    let cacheHit = false
    if (cachedIntent) {
      intent = cachedIntent
      cacheHit = true
    } else {
      const parsed = await this.parseIntent({ target, query, signal: input.signal })
      if (!parsed.ok) {
        return this.keywordFallback(input, query, parsed.reason, parsed.hint)
      }
      intent = parsed.intent
      if (!intentHasConditions(intent)) {
        return this.keywordFallback(
          input,
          query,
          'empty_intent',
          '未识别到可检索条件，已展示关键词搜索结果',
          intent,
          false,
        )
      }
      this.writeCache(cacheKey, intent)
    }

    if (!intentHasConditions(intent)) {
      return this.keywordFallback(
        input,
        query,
        'empty_intent',
        '未识别到可检索条件，已展示关键词搜索结果',
        intent,
        cacheHit,
      )
    }

    const result = this.hybridSearch(input, intent)
    result.cacheHit = cacheHit
    if (input.rerank && result.items.length > 0) {
      const order = await this.rerank({
        target,
        items: result.items.slice(0, SEMANTIC_RESULT_LIMIT),
        query,
        signal: input.signal,
      })
      if (order) {
        result.items = applyRerankOrder(result.items, order)
        result.rerankApplied = true
      } else {
        result.rerankApplied = false
      }
    }
    return result
  }

  private keywordFallback(
    input: SemanticSearchInput,
    query: string,
    reason: SemanticFallbackReason,
    hint: string,
    intent: SearchIntentInfo | null = null,
    cacheHit = false,
  ): SearchResult {
    const keywordResult = this.searchService.search({
      query,
      mode: 'keyword',
      accountId: input.accountId,
      folderId: input.folderId,
      label: input.label,
      unreadOnly: input.unreadOnly,
      attachmentOnly: input.attachmentOnly,
      starredOnly: input.starredOnly,
      from: input.from,
      to: input.to,
      limit: input.limit,
    })
    return {
      items: keywordResult.items,
      total: keywordResult.total,
      fallback: true,
      fallbackReason: reason,
      hint,
      intent,
      cacheHit,
      mode: 'semantic',
    }
  }

  private currentDataVersion(): number {
    const row = this.db
      .prepare("SELECT version FROM agent_data_versions WHERE key = 'global'")
      .get() as { version: number } | undefined
    if (row) return row.version
    const max = this.db.prepare('SELECT COALESCE(MAX(data_version), 0) AS v FROM messages').get() as { v: number }
    return max.v
  }

  private buildCacheKey(query: string, input: SemanticSearchInput, dataVersion: number): string {
    const scope = {
      accountId: input.accountId ?? null,
      folderId: input.folderId ?? null,
      label: input.label ?? null,
      unreadOnly: input.unreadOnly ?? false,
      attachmentOnly: input.attachmentOnly ?? false,
      starredOnly: input.starredOnly ?? false,
      from: input.from ?? null,
      to: input.to ?? null,
    }
    return createHash('sha256').update(JSON.stringify({ query, scope, dataVersion })).digest('hex')
  }

  private cacheSettingKey(key: string): string {
    return `ai.semantic_cache.${key}`
  }

  private readCache(key: string): SearchIntentInfo | null {
    const row = this.db.prepare('SELECT value_json FROM app_settings WHERE key = ?').get(this.cacheSettingKey(key)) as
      | { value_json: string }
      | undefined
    if (!row) return null
    try {
      const parsed = JSON.parse(row.value_json) as unknown
      if (!isObject(parsed) || typeof parsed.cachedAt !== 'number' || !isObject(parsed.intent)) return null
      if (this.now() - parsed.cachedAt > this.cacheTtlMs) return null
      return normalizeIntent(parsed.intent)
    } catch {
      return null
    }
  }

  private writeCache(key: string, intent: SearchIntentInfo): void {
    this.db
      .prepare(
        'INSERT INTO app_settings(key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json',
      )
      .run(this.cacheSettingKey(key), JSON.stringify({ cachedAt: this.now(), intent }))
  }

  private buildIntentSystemPrompt(): string {
    const nowMs = this.now()
    const offsetMinutes = -new Date(nowMs).getTimezoneOffset()
    const sign = offsetMinutes >= 0 ? '+' : '-'
    const abs = Math.abs(offsetMinutes)
    const offsetLabel = `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`
    const local = new Date(nowMs)
    const localDate = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, '0')}-${String(local.getDate()).padStart(2, '0')}`
    return [
      '你是一名邮件搜索意图解析助手。请把用户的自然语言搜索查询解析为结构化检索条件，只输出一个 JSON 对象，不要输出 Markdown 代码块或额外说明。',
      `当前时间：${new Date(nowMs).toISOString()}（本地日期：${localDate}，时区：${this.timeZone}，${offsetLabel}）`,
      'JSON 结构：',
      '{ "timeRange": { "from": "YYYY-MM-DD", "to": "YYYY-MM-DD", "label": "原始时间表达" } | null, "people": ["人物姓名或邮箱"], "topics": ["主题或事件关键词"], "attachment": { "filenameKeywords": ["..."], "types": ["pdf"], "contentKeywords": ["..."] } | null, "actions": ["unreplied" | "has_deadline"], "keywords": ["扩展检索关键词"], "filters": { "label": "...", "unreadOnly": true, "starredOnly": true, "attachmentOnly": true, "importance": "high|medium|low" } | null }',
      '规则：',
      '1. 时间表达按本地时区解析为 YYYY-MM-DD（例如“上周”给出起止日期）。',
      '2. 人物保留原始称呼，主题与关键词做必要的同义扩展。',
      '3. 只能使用上面列出的字段与动作；无法映射到本地字段的条件忽略并在 ignored 数组说明。',
      '4. 不要输出不存在的筛选字段。',
    ].join('\n')
  }

  private buildGatewayRequest(target: ResolvedChatTarget, messages: ChatMessage[], signal: AbortSignal) {
    return {
      baseUrl: target.baseUrl,
      allowLocalGateway: target.allowLocalGateway,
      apiKey: target.apiKey,
      model: target.model,
      messages,
      responseFormat: 'json_object' as const,
      signal,
      extraBody: { temperature: 0.1 },
      taskType: 'agent_chat',
      usageMeta: {
        providerId: target.providerId,
        providerName: target.providerName,
        taskType: 'agent_chat',
        thinkingEnabled: target.thinking.enabled,
        thinkingDepth: target.thinking.depth,
      },
      ...(Object.keys(target.thinking.params).length > 0 ? { thinkingParams: target.thinking.params } : {}),
      ...(target.thinking.promptHint ? { thinkingPromptHint: target.thinking.promptHint } : {}),
      ...(target.thinking.notice ? { thinkingFallbackNotice: target.thinking.notice } : {}),
    }
  }

  private async runGatewayWithTimeout(
    target: ResolvedChatTarget,
    messages: ChatMessage[],
    externalSignal?: AbortSignal,
  ): Promise<{ ok: true; text: string } | { ok: false; reason: 'timeout' | 'cancelled' | 'error'; error?: string }> {
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, this.timeoutMs)
    const onAbort = () => controller.abort()
    if (externalSignal) {
      if (externalSignal.aborted) controller.abort()
      else externalSignal.addEventListener('abort', onAbort, { once: true })
    }
    try {
      const result = await this.providers!.gateway.run(this.buildGatewayRequest(target, messages, controller.signal))
      return { ok: true, text: result.text }
    } catch (error) {
      if (timedOut) return { ok: false, reason: 'timeout' }
      if (externalSignal?.aborted) return { ok: false, reason: 'cancelled' }
      return { ok: false, reason: 'error', error: error instanceof Error ? error.message : String(error) }
    } finally {
      clearTimeout(timer)
      externalSignal?.removeEventListener('abort', onAbort)
    }
  }

  private async parseIntent(input: {
    target: ResolvedChatTarget
    query: string
    signal?: AbortSignal
  }): Promise<
    | { ok: true; intent: SearchIntentInfo }
    | { ok: false; reason: Extract<SemanticFallbackReason, 'timeout' | 'ai_failed' | 'invalid_intent'>; hint: string }
  > {
    const redaction = createOutboundRedaction(this.db, this.redactionRules)
    const messages: ChatMessage[] = [
      { role: 'system', content: this.buildIntentSystemPrompt() },
      { role: 'user', content: `用户查询：${redaction.redactText(input.query)}` },
    ]
    let retries = 0
    while (true) {
      const run = await this.runGatewayWithTimeout(input.target, messages, input.signal)
      if (!run.ok) {
        if (run.reason === 'timeout') {
          const seconds = (this.timeoutMs / 1000).toFixed(1).replace(/\.0$/, '')
          return { ok: false, reason: 'timeout', hint: `语义解析超时（超过 ${seconds} 秒），已回退关键词搜索` }
        }
        return { ok: false, reason: 'ai_failed', hint: '语义解析失败，已回退关键词搜索' }
      }
      const restored = redaction.restore(run.text)
      const parsed = parseJsonLoose(restored)
      try {
        const intent = normalizeIntent(parsed)
        return { ok: true, intent }
      } catch (error) {
        const message = error instanceof Error ? error.message : '输出不符合约定结构'
        if (retries >= 1) {
          return { ok: false, reason: 'invalid_intent', hint: '查询意图解析失败，已回退关键词搜索' }
        }
        retries += 1
        messages.push(
          { role: 'assistant', content: run.text },
          {
            role: 'user',
            content: `上一次输出不符合约定 JSON（${message}）。请只返回符合约定结构的 JSON 对象，不要包含代码块或多余说明。`,
          },
        )
      }
    }
  }

  private resolvePeopleTerms(people: string[]): PeopleTerm[] {
    const stmt = this.db.prepare('SELECT canonical FROM entity_aliases WHERE lower(alias) = lower(?)')
    return people.map((term) => {
      const candidates = new Set<string>([term])
      const rows = stmt.all(term) as Array<{ canonical: string }>
      for (const row of rows) {
        if (typeof row.canonical === 'string' && row.canonical.trim()) candidates.add(row.canonical.trim())
      }
      return { original: term, candidates: [...candidates] }
    })
  }

  private buildWhere(conditions: string[], extra: string[] = []): string {
    const all = [...conditions, ...extra]
    return all.length > 0 ? `WHERE ${all.join(' AND ')}` : ''
  }

  private hybridSearch(input: SemanticSearchInput, intent: SearchIntentInfo): SearchResult {
    const conditions: string[] = []
    const params: Record<string, unknown> = {}
    if (input.accountId) {
      conditions.push('m.account_id = @accountId')
      params.accountId = input.accountId
    }
    if (input.folderId) {
      conditions.push('m.folder_id = @folderId')
      params.folderId = input.folderId
    }

    let fromMs = input.from
    let toMs = input.to
    if (intent.timeRange?.from) {
      const value = localDateStart(intent.timeRange.from)
      fromMs = fromMs !== undefined ? Math.max(fromMs, value) : value
    }
    if (intent.timeRange?.to) {
      const value = localDateEnd(intent.timeRange.to)
      toMs = toMs !== undefined ? Math.min(toMs, value) : value
    }
    if (fromMs !== undefined) {
      conditions.push('m.sent_at >= @fromMs')
      params.fromMs = fromMs
    }
    if (toMs !== undefined) {
      conditions.push('m.sent_at <= @toMs')
      params.toMs = toMs
    }

    const filters = intent.filters
    const label = input.label ?? filters?.label
    if (label) {
      conditions.push(
        'EXISTS (SELECT 1 FROM message_labels ml JOIN labels l ON l.id = ml.label_id WHERE ml.message_id = m.id AND l.name = @label)',
      )
      params.label = label
    }
    if (input.unreadOnly || filters?.unreadOnly) {
      conditions.push("COALESCE(json_extract(m.flags, '$.seen'), 0) = 0")
    }
    if (input.starredOnly || filters?.starredOnly) {
      conditions.push("COALESCE(json_extract(m.flags, '$.flagged'), 0) = 1")
    }
    if (input.attachmentOnly || filters?.attachmentOnly) {
      conditions.push('m.has_attachments = 1')
    }
    if (filters?.importance) {
      conditions.push(
        '(m.importance = @importance OR EXISTS (SELECT 1 FROM message_ai_meta am WHERE am.message_id = m.id AND am.importance = @importance))',
      )
      params.importance = filters.importance
    }

    for (const action of intent.actions) {
      if (action === 'unreplied') {
        conditions.push(
          "m.id = (SELECT m2.id FROM messages m2 WHERE m2.thread_id = m.thread_id ORDER BY m2.sent_at DESC, m2.id DESC LIMIT 1) AND NOT EXISTS (SELECT 1 FROM accounts a WHERE a.id = m.account_id AND lower(a.email) = lower(COALESCE(json_extract(m.from_json, '$[0].email'), '')))",
        )
      } else if (action === 'has_deadline') {
        conditions.push(
          `(INSTR(COALESCE(m.ai_summary_json, ''), '"due"') > 0 OR INSTR(COALESCE(m.ai_summary_json, ''), '"deadline') > 0)`,
        )
      }
    }

    const peopleTerms = this.resolvePeopleTerms(intent.people)
    if (peopleTerms.length > 0) {
      const clauses: string[] = []
      peopleTerms.forEach((person, personIndex) => {
        for (const candidate of person.candidates) {
          const lower = candidate.toLowerCase()
          const key = `person_${personIndex}_${clauses.length}`
          params[key] = lower
          clauses.push(
            `(INSTR(LOWER(COALESCE(m.from_json, '')), @${key}) > 0 OR INSTR(LOWER(COALESCE(m.to_json, '')), @${key}) > 0 OR INSTR(LOWER(COALESCE(m.cc_json, '')), @${key}) > 0 OR EXISTS (SELECT 1 FROM message_entities me WHERE me.message_id = m.id AND (LOWER(me.value) = @${key} OR LOWER(me.normalized) = @${key} OR INSTR(LOWER(COALESCE(me.aliases_json, '')), @${key}) > 0)))`,
          )
        }
      })
      conditions.push(`(${clauses.join(' OR ')})`)
    }

    if (intent.attachment) {
      const attachmentClauses: string[] = []
      intent.attachment.filenameKeywords.forEach((keyword, index) => {
        const key = `att_fn_${index}`
        params[key] = keyword.toLowerCase()
        attachmentClauses.push(
          `(INSTR(LOWER(COALESCE(m.attachment_names, '')), @${key}) > 0 OR EXISTS (SELECT 1 FROM attachments a WHERE a.message_id = m.id AND (INSTR(LOWER(COALESCE(a.filename, '')), @${key}) > 0 OR INSTR(LOWER(COALESCE(a.content_type, '')), @${key}) > 0)))`,
        )
      })
      intent.attachment.types.forEach((type, index) => {
        const key = `att_type_${index}`
        params[key] = type.toLowerCase().replace(/^\./, '')
        attachmentClauses.push(
          `(INSTR(LOWER(COALESCE(m.attachment_names, '')), @${key}) > 0 OR EXISTS (SELECT 1 FROM attachments a WHERE a.message_id = m.id AND (INSTR(LOWER(COALESCE(a.filename, '')), @${key}) > 0 OR INSTR(LOWER(COALESCE(a.content_type, '')), @${key}) > 0)))`,
        )
      })
      intent.attachment.contentKeywords.forEach((keyword, index) => {
        const key = `att_ck_${index}`
        params[key] = keyword.toLowerCase()
        attachmentClauses.push(
          `EXISTS (SELECT 1 FROM attachment_texts at WHERE at.message_id = m.id AND at.status IN ('done', 'truncated') AND INSTR(LOWER(COALESCE(at.text, '')), @${key}) > 0)`,
        )
      })
      if (attachmentClauses.length === 0) {
        if (!(input.attachmentOnly || filters?.attachmentOnly)) conditions.push('m.has_attachments = 1')
      } else {
        conditions.push(`(m.has_attachments = 1 AND (${attachmentClauses.join(' OR ')}))`)
      }
    }

    const textKeywords = uniqueStrings([
      ...intent.keywords,
      ...intent.topics,
      ...(intent.attachment?.filenameKeywords ?? []),
      ...(intent.attachment?.contentKeywords ?? []),
    ])

    const candidateIds = new Set<string>()
    if (textKeywords.length > 0) {
      const messageStmt = this.db.prepare(
        `SELECT m.id FROM messages m LEFT JOIN message_ai_meta am ON am.message_id = m.id
         ${this.buildWhere(conditions, [
           `(INSTR(LOWER(COALESCE(m.subject, '')), @kw) > 0 OR INSTR(LOWER(COALESCE(m.body_text, '')), @kw) > 0 OR INSTR(LOWER(COALESCE(m.attachment_names, '')), @kw) > 0 OR INSTR(LOWER(COALESCE(m.ai_summary_json, '')), @kw) > 0 OR INSTR(LOWER(COALESCE(am.summary_json, '')), @kw) > 0)`,
         ])}
         LIMIT ${SEMANTIC_CANDIDATE_LIMIT}`,
      )
      const attachmentTextStmt = this.db.prepare(
        `SELECT at.message_id AS id FROM attachment_texts at JOIN messages m ON m.id = at.message_id
         ${this.buildWhere(conditions, [
           "at.status IN ('done', 'truncated')",
           "INSTR(LOWER(COALESCE(at.text, '')), @kw) > 0",
         ])}
         LIMIT ${SEMANTIC_CANDIDATE_LIMIT}`,
      )
      for (const keyword of textKeywords) {
        const kw = keyword.toLowerCase()
        try {
          for (const row of messageStmt.all({ ...params, kw }) as Array<{ id: string }>) candidateIds.add(row.id)
        } catch {
          // ignore keyword query errors
        }
        try {
          for (const row of attachmentTextStmt.all({ ...params, kw }) as Array<{ id: string }>) candidateIds.add(row.id)
        } catch {
          // ignore attachment text query errors
        }
        if (keyword.length >= 3) {
          const match = `"${keyword.replace(/"/g, '""')}"`
          try {
            const ftsRows = this.db
              .prepare(
                `SELECT m.id FROM messages_fts f JOIN messages m ON m.rowid = f.rowid
                 ${this.buildWhere(conditions, ['messages_fts MATCH @match'])}
                 LIMIT ${SEMANTIC_CANDIDATE_LIMIT}`,
              )
              .all({ ...params, match }) as Array<{ id: string }>
            for (const row of ftsRows) candidateIds.add(row.id)
          } catch {
            // FTS 未建立或查询语法不兼容时忽略，LIKE 结果仍然可用
          }
          try {
            const ftsRows = this.db
              .prepare(
                `SELECT at.message_id AS id FROM attachment_texts_fts f
                 JOIN attachment_texts at ON at.rowid = f.rowid
                 JOIN messages m ON m.id = at.message_id
                 ${this.buildWhere(conditions, ['attachment_texts_fts MATCH @match'])}
                 LIMIT ${SEMANTIC_CANDIDATE_LIMIT}`,
              )
              .all({ ...params, match }) as Array<{ id: string }>
            for (const row of ftsRows) candidateIds.add(row.id)
          } catch {
            // 忽略附件 FTS 错误
          }
        }
      }
    } else {
      const rows = this.db
        .prepare(
          `SELECT m.id FROM messages m ${this.buildWhere(conditions)}
           ORDER BY m.sent_at DESC LIMIT ${SEMANTIC_CANDIDATE_LIMIT}`,
        )
        .all(params) as Array<{ id: string }>
      for (const row of rows) candidateIds.add(row.id)
    }

    if (candidateIds.size === 0) {
      return {
        items: [],
        total: 0,
        fallback: false,
        intent,
        cacheHit: false,
        mode: 'semantic',
        candidatesConsidered: 0,
      }
    }

    let ids = [...candidateIds]
    const placeholders = ids.map(() => '?').join(',')
    let rows = this.db
      .prepare(
        `SELECT m.id, m.subject, m.body_text, m.attachment_names, m.ai_summary_json,
           am.summary_json AS meta_summary, m.from_json, m.to_json, m.cc_json,
           m.sent_at, m.received_at, m.flags, m.importance, am.importance AS meta_importance,
           (SELECT group_concat(at.text, ' ') FROM attachment_texts at
             WHERE at.message_id = m.id AND at.status IN ('done', 'truncated')) AS attachment_text
         FROM messages m LEFT JOIN message_ai_meta am ON am.message_id = m.id
         WHERE m.id IN (${placeholders})`,
      )
      .all(...ids) as CandidateRow[]
    if (rows.length > SEMANTIC_CANDIDATE_LIMIT) {
      rows = rows
        .slice()
        .sort((a, b) => (b.sent_at || b.received_at) - (a.sent_at || a.received_at) || a.id.localeCompare(b.id))
        .slice(0, SEMANTIC_CANDIDATE_LIMIT)
    }
    ids = rows.map((row) => row.id)

    const entitiesByMessage = new Map<string, EntityRow[]>()
    if (ids.length > 0) {
      const entityPlaceholders = ids.map(() => '?').join(',')
      const entityRows = this.db
        .prepare(
          `SELECT message_id, value, normalized, aliases_json FROM message_entities WHERE message_id IN (${entityPlaceholders})`,
        )
        .all(...ids) as EntityRow[]
      for (const row of entityRows) {
        const list = entitiesByMessage.get(row.message_id) ?? []
        list.push(row)
        entitiesByMessage.set(row.message_id, list)
      }
    }

    const keywordsLower = uniqueStrings(textKeywords).map((keyword) => keyword.toLowerCase())
    const nowMs = this.now()
    const scored = rows.map((row) => {
      const fields = new Set<SearchMatchField>()
      const subjectLower = (row.subject ?? '').toLowerCase()
      const bodyLower = (row.body_text ?? '').toLowerCase()
      const attachmentNamesLower = (row.attachment_names ?? '').toLowerCase()
      const summaryLower = `${row.ai_summary_json ?? ''} ${row.meta_summary ?? ''}`.toLowerCase()
      const attachmentTextLower = (row.attachment_text ?? '').toLowerCase()
      for (const keyword of keywordsLower) {
        if (subjectLower.includes(keyword)) fields.add('subject')
        if (bodyLower.includes(keyword)) fields.add('body_text')
        if (attachmentNamesLower.includes(keyword)) fields.add('attachment_names')
        if (summaryLower.includes(keyword)) fields.add('ai_summary')
        if (attachmentTextLower.includes(keyword)) fields.add('attachment_text')
      }
      if (peopleTerms.length > 0) {
        const addressText = `${row.from_json} ${row.to_json} ${row.cc_json}`.toLowerCase()
        const entities = entitiesByMessage.get(row.id) ?? []
        const matchedPerson = peopleTerms.some((person) =>
          person.candidates.some((candidate) => {
            const lower = candidate.toLowerCase()
            if (addressText.includes(lower)) return true
            return entities.some((entity) => {
              const value = entity.value.toLowerCase()
              const normalized = entity.normalized.toLowerCase()
              const aliases = parseEntityAliases(entity.aliases_json).map((alias) => alias.toLowerCase())
              return value === lower || normalized === lower || aliases.includes(lower)
            })
          }),
        )
        if (matchedPerson) fields.add('entity')
      }
      if (fields.size === 0) fields.add('filter')

      let fieldScore = 0
      for (const field of fields) fieldScore += FIELD_WEIGHTS[field]
      if (fieldScore === 0) fieldScore = 1
      const sentAt = row.sent_at || row.received_at || 0
      const ageDays = sentAt > 0 ? Math.max(0, (nowMs - sentAt) / 86_400_000) : 0
      const timeFactor = 1 / (1 + ageDays / 30)
      let score = fieldScore * timeFactor
      const flags = parseFlags(row.flags)
      if (flags.flagged === true) score += 1.5
      if (row.importance === 'high' || row.meta_importance === 'high') score += 1.5
      score = Math.round(score * 10000) / 10000

      const matchedIn = FIELD_ORDER.filter((field) => fields.has(field))
      const item: SearchItem = {
        id: row.id,
        subject: row.subject,
        snippet: (row.body_text ?? '').slice(0, 160),
        matchedIn,
        score,
      }
      return { item, sentAt }
    })

    scored.sort((a, b) => b.item.score! - a.item.score! || b.sentAt - a.sentAt || a.item.id.localeCompare(b.item.id))
    const limit = input.limit ?? SEMANTIC_RESULT_LIMIT
    return {
      items: scored.slice(0, limit).map((entry) => entry.item),
      total: scored.length,
      fallback: false,
      intent,
      cacheHit: false,
      mode: 'semantic',
      candidatesConsidered: rows.length,
    }
  }

  private async rerank(input: {
    target: ResolvedChatTarget
    items: SearchItem[]
    query: string
    signal?: AbortSignal
  }): Promise<string[] | null> {
    const redaction = createOutboundRedaction(this.db, this.redactionRules)
    const candidateLines = input.items
      .slice(0, SEMANTIC_RESULT_LIMIT)
      .map((item) => `- ${item.id}: ${redaction.redactText(item.subject)}`)
      .join('\n')
    const messages: ChatMessage[] = [
      {
        role: 'system',
        content:
          '你是一名搜索结果重排助手。只能使用候选列表中的 id，不得新增或删除候选。请按与查询的相关性返回排好序的 id 列表，只输出一个 JSON 对象：{ "order": ["id1", "id2"] }，不要输出代码块或额外说明。',
      },
      {
        role: 'user',
        content: `查询：${redaction.redactText(input.query)}\n候选列表（最多 50 条）：\n${candidateLines}`,
      },
    ]
    const run = await this.runGatewayWithTimeout(input.target, messages, input.signal)
    if (!run.ok) return null
    const restored = redaction.restore(run.text)
    const parsed = parseJsonLoose(restored)
    if (!isObject(parsed) || !Array.isArray(parsed.order)) return null
    return parsed.order.filter((item): item is string => typeof item === 'string')
  }
}
