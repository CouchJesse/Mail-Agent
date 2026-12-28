import type Database from 'better-sqlite3'
import type {
  AgentAddress,
  AgentCitation,
  AgentMessageCard,
  AgentReadMessage,
  AgentScope,
  AgentSearchResponse,
  AgentSearchResultItem,
  AgentThreadDto,
  AgentThreadMessage,
  AggregationGranularity,
  AggregationResult,
  AggregationSenderRow,
  AggregationTimeBucket,
  AggregationTopicDto,
  AgentInsightDto,
  QueryEnvelope,
  ReportDto,
} from '../../../shared/agentContracts'
import type { SemanticSearchService } from '../ai/semanticSearch'
import {
  ScopeError,
  assertIdsInScope,
  buildScopeSql,
  normalizeScope,
  scopeTags,
  type ScopeSqlOptions,
} from './ScopeGuard'

export const QUERY_TIMEOUT_MS = 3000
export const DEFAULT_CURSOR_LIMIT = 50
export const MAX_MESSAGE_CARDS = 200
export const MAX_READ_MESSAGE_IDS = 50
export const MAX_READ_CHARS_PER_MESSAGE = 4000
export const MAX_READ_TOTAL_BUDGET = 60_000
export const MAX_ATTACHMENT_TEXT_IDS = 10
export const PUBLIC_EMAIL_DOMAINS = new Set([
  'qq.com',
  '163.com',
  '126.com',
  'sina.com',
  'gmail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'yahoo.com',
  'icloud.com',
  'foxmail.com',
  'sohu.com',
  'yeah.net',
  '139.com',
  '189.cn',
])

export const ALLOWED_CARD_FIELDS = new Set([
  'id',
  'accountId',
  'folderId',
  'threadId',
  'subject',
  'from',
  'to',
  'sentAt',
  'receivedAt',
  'snippet',
  'summary',
  'labels',
  'aiCategory',
  'importance',
  'hasAttachments',
  'attachmentNames',
  'bodyLoaded',
  'stale',
  'dataVersion',
  'folderRole',
])

const FORBIDDEN_FIELDS = new Set([
  'bodyHtml',
  'body_html',
  'bodyText',
  'body_text',
  'secret',
  'secretRef',
  'secret_ref',
  'localPath',
  'local_path',
  'rawPath',
  'raw_path',
])

export interface QueryServiceOptions {
  now?: () => number
  timeoutMs?: number
  semantic?: SemanticSearchService
}

export interface AgentSearchFilters {
  sender?: string
  folderId?: string
  label?: string
  unreadOnly?: boolean
  starredOnly?: boolean
  hasAttachment?: boolean
  from?: number
  to?: number
}

export interface AgentEntityOverview {
  type: string
  id: string
  name: string
  messageCount: number
  threadCount: number
  unrepliedCount: number
  lastContactAt: number | null
  recent: AgentMessageCard[]
  topics: AggregationTopicDto[]
  todos: Array<{ id: string; title: string; dueAt: number | null; priority: string; status: string }>
  reports: Array<{ id: string; title: string; type: string; createdAt: number }>
}

export interface AgentDeadlineFact {
  messageId: string
  text: string
  date: string | null
}

export interface AgentUnrepliedThreadFact {
  threadId: string
  subject: string
  lastAt: number
  lastFromEmail: string
  messageCount: number
  recipients: string[]
}

interface CardRow {
  message_id: string
  account_id: string
  folder_id: string
  folder_role: string
  thread_id: string
  subject: string
  from_json: string
  to_json: string
  sent_at: number
  received_at: number
  snippet: string | null
  summary_json: string | null
  labels: string | null
  ai_category: string | null
  importance: string | null
  has_attachments: number
  attachment_names: string
  body_loaded: number
  stale: number
  data_version: number
  body_text: string | null
}

interface ThreadRow {
  thread_id: string
  account_id: string
  subject_norm: string
  participants: string
  last_message_at: number
  message_count: number
  unread_count: number
  actual_message_count: number
  last_sent_at: number | null
  last_from_json: string | null
  last_from_email: string | null
  last_subject: string | null
  account_email: string | null
  topic_id: string | null
  has_unreplied: number
}

interface TopicRow {
  topic_id: string
  title: string
  summary: string | null
  start_at: number | null
  end_at: number | null
  participants_json: string
  keywords_json: string
  user_renamed: number
  pinned: number
  created_at: number
  message_count: number
  thread_count: number
  last_at: number | null
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function parseAddressList(raw: string | null | undefined): AgentAddress[] {
  const parsed = parseJson<unknown>(raw, [])
  if (!Array.isArray(parsed)) return []
  return parsed
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map((item) => ({
      name: typeof item.name === 'string' ? item.name : '',
      email: typeof item.email === 'string' ? item.email : '',
    }))
}

function parseStringArray(raw: string | null | undefined): string[] {
  const parsed = parseJson<unknown>(raw, [])
  return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
}

function normalizeImportance(value: string | null | undefined): AgentMessageCard['importance'] {
  return value === 'high' || value === 'medium' || value === 'low' ? value : 'medium'
}

function summaryConclusion(raw: string | null | undefined): string | null {
  if (!raw) return null
  const parsed = parseJson<Record<string, unknown> | null>(raw, null)
  if (!parsed || typeof parsed !== 'object') return null
  if (typeof parsed.conclusion === 'string' && parsed.conclusion.trim()) return parsed.conclusion.trim()
  if (typeof parsed.summary === 'string' && parsed.summary.trim()) return parsed.summary.trim()
  return null
}

function mapCardRow(row: CardRow): AgentMessageCard {
  const fromList = parseAddressList(row.from_json)
  return {
    id: row.message_id,
    accountId: row.account_id,
    folderId: row.folder_id,
    threadId: row.thread_id,
    subject: row.subject,
    from: fromList[0] ?? { name: '', email: '' },
    to: parseAddressList(row.to_json),
    sentAt: row.sent_at,
    receivedAt: row.received_at,
    snippet: row.snippet ?? '',
    summary: summaryConclusion(row.summary_json),
    labels: (row.labels ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
    aiCategory: row.ai_category,
    importance: normalizeImportance(row.importance),
    hasAttachments: row.has_attachments === 1,
    attachmentNames: parseStringArray(row.attachment_names),
    bodyLoaded: row.body_loaded === 1,
    stale: row.stale === 1,
    dataVersion: row.data_version,
    folderRole: row.folder_role,
  }
}

function clampLimit(limit: number | undefined, fallback: number, max = MAX_MESSAGE_CARDS): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit) || limit <= 0) return fallback
  return Math.min(Math.floor(limit), max)
}

function cursorOffset(cursor: string | null | undefined): number {
  const parsed = cursor ? Number.parseInt(cursor, 10) : 0
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

export function dayKey(ms: number): string {
  const date = new Date(ms)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function startOfDay(ms: number): number {
  const date = new Date(ms)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

function startOfWeek(ms: number): number {
  const day = new Date(startOfDay(ms))
  const weekday = (day.getDay() + 6) % 7
  day.setDate(day.getDate() - weekday)
  return day.getTime()
}

function startOfMonth(ms: number): number {
  const date = new Date(ms)
  return new Date(date.getFullYear(), date.getMonth(), 1).getTime()
}

function bucketBounds(ms: number, granularity: AggregationGranularity): { start: number; end: number; key: string; label: string } {
  if (granularity === 'month') {
    const start = startOfMonth(ms)
    const date = new Date(start)
    const end = new Date(date.getFullYear(), date.getMonth() + 1, 1).getTime()
    return { start, end, key: `${date.getFullYear()}-${pad(date.getMonth() + 1)}`, label: `${date.getFullYear()}-${pad(date.getMonth() + 1)}` }
  }
  if (granularity === 'week') {
    const start = startOfWeek(ms)
    const end = start + 7 * 24 * 60 * 60 * 1000
    const startDate = new Date(start)
    const endDate = new Date(end - 1)
    return {
      start,
      end,
      key: dayKey(start),
      label: `${pad(startDate.getMonth() + 1)}-${pad(startDate.getDate())} ~ ${pad(endDate.getMonth() + 1)}-${pad(endDate.getDate())}`,
    }
  }
  const start = startOfDay(ms)
  const end = start + 24 * 60 * 60 * 1000
  const date = new Date(start)
  return { start, end, key: dayKey(start), label: `${pad(date.getMonth() + 1)}-${pad(date.getDate())}` }
}

export function topicCoreWords(subject: string): string[] {
  let cleaned = subject
    .replace(/^(\s*(re|fw|fwd|回复|转发)\s*[:：]\s*)+/gi, '')
    .replace(/[\[(（【].*?[\])）】]/g, ' ')
    .replace(/\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?/g, ' ')
    .replace(/\b\d{1,2}[-/.月]\d{1,2}日?\b/g, ' ')
    .trim()
  const stopWords = new Set(['的', '了', '和', '与', '及', '关于', '请', '查收', '确认', '通知', '邮件', 'the', 'a', 'an', 'and', 'or', 'for', 'to', 'of', 'in', 'on', 're', 'fw'])
  const words: string[] = []
  const segments = cleaned.split(/[\s,，。;；:：!！?？、/|]+/).filter(Boolean)
  for (const segment of segments) {
    if (stopWords.has(segment.toLowerCase())) continue
    if (segment.length <= 8) {
      words.push(segment)
    } else {
      words.push(segment.slice(0, 8))
    }
  }
  const hadPrefixRemoved = cleaned.length === 0
  cleaned = words.join(' ')
  if (!cleaned && !hadPrefixRemoved) return [subject.trim().slice(0, 16) || '未命名主题']
  return words.length > 0 ? words : [subject.trim().slice(0, 16) || '未命名主题']
}

function citationFromRow(row: CardRow, n: number): AgentCitation {
  const from = parseAddressList(row.from_json)[0]
  return {
    n,
    messageId: row.message_id,
    subject: row.subject,
    from: from ? from.name || from.email : '未知发件人',
    sentAt: row.sent_at,
    ...(row.snippet ? { snippet: row.snippet.slice(0, 200) } : {}),
  }
}

export class QueryService {
  private readonly db: Database.Database
  private readonly now: () => number
  private readonly timeoutMs: number
  private readonly semantic?: SemanticSearchService

  constructor(db: Database.Database, options: QueryServiceOptions = {}) {
    this.db = db
    this.now = options.now ?? Date.now
    this.timeoutMs = options.timeoutMs ?? QUERY_TIMEOUT_MS
    this.semantic = options.semantic
  }

  private timed<T>(fn: () => T): T {
    const started = this.now()
    const result = fn()
    const elapsed = this.now() - started
    if (elapsed > this.timeoutMs) {
      throw new ScopeError('QUERY_TIMEOUT', '查询超过 3 秒，请缩小上下文范围后重试')
    }
    return result
  }

  private async timedAsync<T>(fn: () => Promise<T>): Promise<T> {
    const started = this.now()
    const result = await fn()
    const elapsed = this.now() - started
    if (elapsed > this.timeoutMs) {
      throw new ScopeError('QUERY_TIMEOUT', '查询超过 3 秒，请缩小上下文范围后重试')
    }
    return result
  }

  currentDataVersion(): number {
    const row = this.db.prepare("SELECT version FROM agent_data_versions WHERE key = 'global'").get() as
      | { version: number }
      | undefined
    if (row) return row.version
    const max = this.db.prepare('SELECT COALESCE(MAX(data_version), 0) AS v FROM messages').get() as { v: number }
    return max.v
  }

  private envelope<T>(data: T, total: number, truncated: boolean, degraded = false, missingFields: string[] = []): QueryEnvelope<T> {
    return {
      data,
      total,
      truncated,
      dataAsOf: this.now(),
      dataVersion: this.currentDataVersion(),
      degraded,
      missingFields,
    }
  }

  private scopeOptions(extra?: Partial<AgentScope>, options: ScopeSqlOptions = {}): ScopeSqlOptions {
    void extra
    return { now: this.now(), ...options }
  }

  getMessageCards(input: {
    ids?: string[]
    scope?: AgentScope
    fields?: string[]
    limit?: number
    cursor?: string | null
  } = {}): QueryEnvelope<AgentMessageCard[]> {
    return this.timed(() => {
      const fields = input.fields
      if (fields) {
        for (const field of fields) {
          if (FORBIDDEN_FIELDS.has(field)) {
            throw new ScopeError('FIELD_NOT_ALLOWED', `字段 ${field} 不在允许返回的白名单中`)
          }
          if (!ALLOWED_CARD_FIELDS.has(field)) {
            throw new ScopeError('FIELD_NOT_ALLOWED', `未知或未授权字段：${field}`)
          }
        }
      }
      const scopeOpts = this.scopeOptions(undefined, { now: this.now() })
      const limit = clampLimit(input.limit, DEFAULT_CURSOR_LIMIT)
      const offset = cursorOffset(input.cursor)
      if (input.ids && input.ids.length > 0) {
        const allowed = assertIdsInScope(this.db, input.scope, input.ids, scopeOpts)
        if (allowed.length === 0) return this.envelope([], 0, false)
        const placeholders = allowed.map((_, index) => `@id${index}`).join(', ')
        const params: Record<string, unknown> = {}
        allowed.forEach((id, index) => {
          params[`id${index}`] = id
        })
        const rows = this.db
          .prepare(`SELECT * FROM v_agent_message_card WHERE message_id IN (${placeholders}) ORDER BY sent_at DESC, message_id DESC`)
          .all(params) as CardRow[]
        const page = rows.slice(offset, offset + limit)
        return this.envelope(page.map(mapCardRow), rows.length, offset + page.length < rows.length)
      }
      const sql = buildScopeSql(input.scope, scopeOpts)
      const totalRow = this.db.prepare(`SELECT COUNT(*) AS c FROM messages m WHERE ${sql.where}`).get(sql.params) as { c: number }
      const rows = this.db
        .prepare(
          `SELECT vc.* FROM messages m JOIN v_agent_message_card vc ON vc.message_id = m.id
            WHERE ${sql.where} ORDER BY vc.sent_at DESC, vc.message_id DESC LIMIT @limit OFFSET @offset`,
        )
        .all({ ...sql.params, limit, offset }) as CardRow[]
      const total = totalRow.c
      return this.envelope(rows.map(mapCardRow), total, offset + rows.length < total)
    })
  }

  readMessages(input: {
    ids: string[]
    scope?: AgentScope
    maxCharsPerMessage?: number
    totalBudget?: number
  }): QueryEnvelope<AgentReadMessage[]> {
    return this.timed(() => {
      if (!Array.isArray(input.ids) || input.ids.length === 0) {
        throw new ScopeError('VALIDATION_ERROR', '邮件 ID 列表不能为空')
      }
      if (input.ids.length > MAX_READ_MESSAGE_IDS) {
        throw new ScopeError('VALIDATION_ERROR', `单次最多读取 ${MAX_READ_MESSAGE_IDS} 封邮件`)
      }
      const allowed = assertIdsInScope(this.db, input.scope, input.ids, { now: this.now() })
      const maxChars = Math.max(100, Math.min(input.maxCharsPerMessage ?? MAX_READ_CHARS_PER_MESSAGE, MAX_READ_TOTAL_BUDGET))
      const budget = Math.max(100, Math.min(input.totalBudget ?? MAX_READ_TOTAL_BUDGET, MAX_READ_TOTAL_BUDGET))
      const placeholders = allowed.map((_, index) => `@id${index}`).join(', ')
      const params: Record<string, unknown> = {}
      allowed.forEach((id, index) => {
        params[`id${index}`] = id
      })
      const rows = this.db
        .prepare(`SELECT * FROM v_agent_message_card WHERE message_id IN (${placeholders}) ORDER BY sent_at DESC, message_id DESC`)
        .all(params) as CardRow[]
      const attachmentRows = this.db
        .prepare(
          `SELECT vaa.attachment_id, vaa.message_id, vaa.filename, vaa.text_status, atx.text
             FROM v_agent_attachment vaa
             LEFT JOIN attachment_texts atx ON atx.attachment_id = vaa.attachment_id
             WHERE vaa.message_id IN (${placeholders})
             ORDER BY vaa.attachment_id ASC`,
        )
        .all(params) as Array<{
        attachment_id: string
        message_id: string
        filename: string
        text_status: string
        text: string | null
      }>
      const attachmentsByMessage = new Map<string, AgentReadMessage['attachments']>()
      for (const attachment of attachmentRows) {
        const list = attachmentsByMessage.get(attachment.message_id) ?? []
        const rawText = attachment.text ?? ''
        const textTruncated = rawText.length > 2000
        list.push({
          id: attachment.attachment_id,
          filename: attachment.filename,
          textStatus: attachment.text_status,
          text: rawText ? (textTruncated ? rawText.slice(0, 2000) : rawText) : null,
          truncated: textTruncated,
        })
        attachmentsByMessage.set(attachment.message_id, list)
      }

      let remaining = budget
      let truncated = rows.length < allowed.length
      const result: AgentReadMessage[] = []
      const missingFields: string[] = []
      for (const row of rows) {
        const card = mapCardRow(row)
        const body = row.body_text ?? ''
        if (!body) missingFields.push(`body:${row.message_id}`)
        let bodyWithBudget = body
        let bodyTruncated = false
        if (bodyWithBudget.length > maxChars) {
          bodyWithBudget = bodyWithBudget.slice(0, maxChars)
          bodyTruncated = true
        }
        if (bodyWithBudget.length > remaining) {
          if (remaining < 200) {
            truncated = true
            continue
          }
          bodyWithBudget = bodyWithBudget.slice(0, remaining)
          bodyTruncated = true
        }
        remaining -= bodyWithBudget.length
        if (bodyTruncated) truncated = true
        result.push({
          ...card,
          bodyText: bodyWithBudget,
          bodyTruncated,
          bodyChars: body.length,
          attachments: attachmentsByMessage.get(row.message_id) ?? [],
        })
      }
      return this.envelope(result, allowed.length, truncated, missingFields.length > 0, missingFields.slice(0, 20))
    })
  }

  getThread(input: { threadId: string; scope?: AgentScope }): QueryEnvelope<AgentThreadDto> {
    return this.timed(() => {
      const thread = this.db.prepare('SELECT * FROM v_agent_thread WHERE thread_id = ?').get(input.threadId) as
        | ThreadRow
        | undefined
      if (!thread) throw new ScopeError('NOT_FOUND', '会话不存在')
      const sql = buildScopeSql(input.scope, { now: this.now() })
      const rows = this.db
        .prepare(
          `SELECT vc.* FROM messages m JOIN v_agent_message_card vc ON vc.message_id = m.id
            WHERE m.thread_id = @threadId AND (${sql.where}) ORDER BY vc.sent_at ASC, vc.message_id ASC`,
        )
        .all({ ...sql.params, threadId: input.threadId }) as CardRow[]
      if (rows.length === 0) {
        throw new ScopeError('OUT_OF_SCOPE', '该会话不在当前上下文范围内')
      }
      const accountEmail = (thread.account_email ?? '').toLowerCase()
      const messages: AgentThreadMessage[] = rows.map((row) => {
        const card = mapCardRow(row)
        const body = row.body_text ?? ''
        const truncated = body.length > MAX_READ_CHARS_PER_MESSAGE
        return {
          ...card,
          bodyText: truncated ? body.slice(0, MAX_READ_CHARS_PER_MESSAGE) : body,
          direction: card.from.email.toLowerCase() === accountEmail ? 'me' : 'them',
          truncated,
        }
      })
      const participants = parseStringArray(thread.participants)
      const participantSet = new Set(participants)
      for (const message of messages) {
        if (message.from.name || message.from.email) participantSet.add(message.from.name || message.from.email)
        for (const recipient of message.to) if (recipient.name || recipient.email) participantSet.add(recipient.name || recipient.email)
      }
      const dto: AgentThreadDto = {
        threadId: thread.thread_id,
        accountId: thread.account_id,
        subject: messages[messages.length - 1]?.subject ?? thread.last_subject ?? thread.subject_norm,
        participants: [...participantSet],
        messageCount: messages.length,
        unreadCount: messages.filter((item) => item.from.email.toLowerCase() !== accountEmail && item.folderRole !== 'sent' && item.snippet !== null).length,
        lastAt: messages[messages.length - 1]?.sentAt ?? thread.last_sent_at ?? thread.last_message_at,
        lastFromEmail: thread.last_from_email,
        unreplied: thread.has_unreplied === 1,
        topicId: thread.topic_id,
        messages,
      }
      return this.envelope(dto, messages.length, messages.length < thread.actual_message_count)
    })
  }

  async searchMessages(input: {
    query?: string
    mode?: 'keyword' | 'semantic'
    scope?: AgentScope
    filters?: AgentSearchFilters
    limit?: number
    cursor?: string | null
    signal?: AbortSignal
  }): Promise<AgentSearchResponse> {
    return this.timedAsync(async () => {
      const query = (input.query ?? '').trim()
      const scope = { ...(input.scope ?? {}) }
      const filters = input.filters ?? {}
      if (filters.from != null) scope.from = filters.from
      if (filters.to != null) scope.to = filters.to
      if (filters.folderId) scope.folderIds = [filters.folderId]
      if (filters.label) scope.label = filters.label
      const limit = clampLimit(input.limit, 20)
      const offset = cursorOffset(input.cursor)

      if (input.mode === 'semantic' && this.semantic && query) {
        const normalized = normalizeScope(scope, { now: this.now() })
        const semanticResult = await this.semantic.search({
          query,
          mode: 'semantic',
          accountId: normalized.accountIds.length === 1 ? normalized.accountIds[0] : undefined,
          folderId: normalized.folderIds.length === 1 ? normalized.folderIds[0] : undefined,
          label: normalized.label ?? undefined,
          unreadOnly: filters.unreadOnly,
          attachmentOnly: filters.hasAttachment,
          starredOnly: filters.starredOnly,
          from: normalized.from,
          to: normalized.to,
          limit: 100,
          signal: input.signal,
        })
        const byId = new Map(semanticResult.items.map((item) => [item.id, item]))
        const ids = semanticResult.items.map((item) => item.id)
        const cards = ids.length > 0 ? this.getMessageCards({ ids, scope, limit: Math.max(ids.length, 1) }).data : []
        const cardById = new Map(cards.map((card) => [card.id, card]))
        const items: AgentSearchResultItem[] = []
        for (const id of ids) {
          const card = cardById.get(id)
          const hit = byId.get(id)
          if (!card || !hit) continue
          items.push({
            ...card,
            score: hit.score ?? 0,
            matchedIn: hit.matchedIn ?? [],
          })
        }
        const page = items.slice(offset, offset + limit)
        return {
          ...this.envelope(page, items.length, offset + page.length < items.length, semanticResult.fallback),
          fallback: semanticResult.fallback,
          ...(semanticResult.hint ? { hint: semanticResult.hint } : {}),
          mode: 'semantic',
        }
      }

      const sql = buildScopeSql(scope, { now: this.now() })
      const conditions = [sql.where]
      const params: Record<string, unknown> = { ...sql.params }
      if (filters.sender) {
        // 必须整体加括号：否则 OR 会绕过 scope 以及其他 AND 条件（只按发件人姓名命中即可越界）。
        conditions.push("(LOWER(COALESCE(json_extract(m.from_json, '$[0].email'), '')) LIKE @senderLike OR LOWER(COALESCE(json_extract(m.from_json, '$[0].name'), '')) LIKE @senderLike)")
        params.senderLike = `%${filters.sender.trim().toLowerCase()}%`
      }
      if (filters.unreadOnly) conditions.push("COALESCE(json_extract(m.flags, '$.seen'), 0) = 0")
      if (filters.starredOnly) conditions.push("COALESCE(json_extract(m.flags, '$.flagged'), 0) = 1")
      if (filters.hasAttachment) conditions.push('m.has_attachments = 1')
      if (query) {
        conditions.push(
          "(vc.subject LIKE @queryLike ESCAPE '\\' OR COALESCE(vc.snippet, '') LIKE @queryLike ESCAPE '\\' OR COALESCE(vc.body_text, '') LIKE @queryLike ESCAPE '\\' OR vc.attachment_names LIKE @queryLike ESCAPE '\\' OR COALESCE(vc.summary_json, '') LIKE @queryLike ESCAPE '\\')",
        )
        params.queryLike = `%${query.replace(/[%_]/g, (char) => `\\${char}`)}%`
      }
      const where = conditions.join(' AND ')
      const totalRow = this.db
        .prepare(
          `SELECT COUNT(*) AS c FROM messages m JOIN v_agent_message_card vc ON vc.message_id = m.id WHERE ${where}`,
        )
        .get(params) as { c: number }
      const rows = this.db
        .prepare(
          `SELECT vc.* FROM messages m JOIN v_agent_message_card vc ON vc.message_id = m.id
            WHERE ${where} ORDER BY vc.sent_at DESC, vc.message_id DESC LIMIT @limit OFFSET @offset`,
        )
        .all({ ...params, limit, offset }) as CardRow[]
      const items = rows.map((row): AgentSearchResultItem => {
        const card = mapCardRow(row)
        const matchedIn: string[] = []
        const lowered = query.toLowerCase()
        if (query) {
          if (card.subject.toLowerCase().includes(lowered)) matchedIn.push('subject')
          if (card.snippet.toLowerCase().includes(lowered) || (row.body_text ?? '').toLowerCase().includes(lowered)) matchedIn.push('body_text')
          if (card.attachmentNames.some((name) => name.toLowerCase().includes(lowered))) matchedIn.push('attachment_names')
          if (summaryConclusion(row.summary_json)?.toLowerCase().includes(lowered)) matchedIn.push('ai_summary')
        }
        if (matchedIn.length === 0) matchedIn.push('filter')
        return { ...card, score: matchedIn.includes('subject') ? 6 : 2, matchedIn }
      })
      const total = totalRow.c
      return {
        ...this.envelope(items, total, offset + items.length < total),
        fallback: false,
        mode: 'keyword' as const,
      }
    })
  }

  aggregate(input: {
    dimension: AggregationResult['dimension']
    scope?: AgentScope
    range?: { from?: number | null; to?: number | null }
    granularity?: AggregationGranularity
    sortBy?: 'messages' | 'unreplied'
    byDomain?: boolean
    includeModel?: boolean
  }): QueryEnvelope<AggregationResult> {
    return this.timed(() => {
      const scope: AgentScope = {
        ...(input.scope ?? {}),
        ...(input.range?.from != null ? { from: input.range.from } : {}),
        ...(input.range?.to != null ? { to: input.range.to } : {}),
      }
      const normalized = normalizeScope(scope, { now: this.now() })
      const sql = buildScopeSql(scope, { now: this.now() })
      const rows = this.db
        .prepare(
          `SELECT vc.* FROM messages m JOIN v_agent_message_card vc ON vc.message_id = m.id
            WHERE ${sql.where} ORDER BY vc.sent_at DESC, vc.message_id DESC LIMIT 2001`,
        )
        .all(sql.params) as CardRow[]
      const truncated = rows.length > 2000
      const limitedRows = truncated ? rows.slice(0, 2000) : rows
      const cards = limitedRows.map(mapCardRow)
      const threadIds = new Set(cards.map((card) => card.threadId))
      const granularity = input.granularity ?? 'day'
      const base: AggregationResult = {
        dimension: input.dimension,
        scope,
        scopeTags: scopeTags(scope, { now: this.now() }),
        range: { from: normalized.from, to: normalized.to },
        granularity,
        generatedAt: this.now(),
        dataAsOf: this.now(),
        dataVersion: this.currentDataVersion(),
        messageCount: cards.length,
        threadCount: threadIds.size,
        truncated,
        degraded: truncated,
        hints: truncated ? ['范围内邮件超过 2000 封，仅统计最近 2000 封，请缩小范围'] : [],
      }
      if (input.dimension === 'time') {
        const buckets = new Map<string, { bounds: ReturnType<typeof bucketBounds>; rows: CardRow[] }>()
        for (const row of limitedRows) {
          const bounds = bucketBounds(row.sent_at, granularity)
          const existing = buckets.get(bounds.key) ?? { bounds, rows: [] }
          existing.rows.push(row)
          buckets.set(bounds.key, existing)
        }
        const timeline: AggregationTimeBucket[] = [...buckets.values()]
          .sort((a, b) => b.bounds.start - a.bounds.start)
          .map(({ bounds, rows: bucketRows }) => {
            const bucketCards = bucketRows.map(mapCardRow)
            const topicCounts = new Map<string, number>()
            for (const row of bucketRows) {
              for (const word of topicCoreWords(row.subject)) {
                topicCounts.set(word, (topicCounts.get(word) ?? 0) + 1)
              }
            }
            const topics = [...topicCounts.entries()]
              .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
              .slice(0, 5)
              .map(([word]) => word)
            const citations = bucketRows.slice(0, 5).map((row, index) => citationFromRow(row, index + 1))
            const senderCount = new Set(bucketCards.map((card) => card.from.email.toLowerCase()).filter(Boolean)).size
            const summary =
              bucketRows.length <= 1
                ? `${bucketCards.length} 封邮件，主题：${topics.join('、') || '无'}`
                : `共 ${bucketCards.length} 封邮件，涉及 ${new Set(bucketCards.map((c) => c.threadId)).size} 个会话、${senderCount} 位发件人，主要主题：${topics.join('、') || '无'}`
            return {
              key: bounds.key,
              label: bounds.label,
              start: bounds.start,
              end: bounds.end,
              messageCount: bucketCards.length,
              threadCount: new Set(bucketCards.map((card) => card.threadId)).size,
              senderCount,
              topics,
              summary,
              citations,
              source: 'rule' as const,
            }
          })
        return this.envelope({ ...base, timeline }, timeline.length, truncated, truncated)
      }
      if (input.dimension === 'sender') {
        const byDomain = input.byDomain === true
        const stats = this.computeSenderStats(limitedRows, byDomain)
        const sorted = [...stats].sort((a, b) => {
          if (input.sortBy === 'unreplied') return b.unrepliedCount - a.unrepliedCount || b.messageCount - a.messageCount
          return b.messageCount - a.messageCount || b.unrepliedCount - a.unrepliedCount
        })
        const visible = sorted.slice(0, 100)
        const hints = [...base.hints]
        if (sorted.length > 100) hints.push(`共 ${sorted.length} 个发件人，仅展示前 100 个，可缩小范围或搜索`)
        return this.envelope(
          { ...base, senders: visible, byDomain, sortBy: input.sortBy ?? 'messages', hints },
          sorted.length,
          truncated || sorted.length > 100,
          truncated,
        )
      }
      if (input.dimension === 'event') {
        const scopedIds = this.scopedMessageIds(scope)
        const topics = this.loadTopics().filter((topic) => this.topicWithinScope(topic, scopedIds))
        return this.envelope({ ...base, topics }, topics.length, truncated, truncated)
      }
      const scopedIds = this.scopedMessageIds(scope)
      const insights = this.loadInsights({}).filter((insight) =>
        this.citationsWithinScope(insight.citations, scopedIds),
      )
      return this.envelope({ ...base, insights }, insights.length, truncated, truncated)
    })
  }

  private computeSenderStats(rows: CardRow[], byDomain: boolean): AggregationSenderRow[] {
    const threadRows = this.db.prepare('SELECT * FROM v_agent_thread').all() as ThreadRow[]
    const threadById = new Map(threadRows.map((row) => [row.thread_id, row]))
    const threadIdsInScope = new Set(rows.map((row) => row.thread_id))
    const groups = new Map<string, { rows: CardRow[]; name: string; email: string; domain: string }>()
    for (const row of rows) {
      const from = parseAddressList(row.from_json)[0]
      const email = (from?.email ?? '').toLowerCase()
      const domain = email.includes('@') ? email.split('@').pop() ?? '' : ''
      if (!email) continue
      if (byDomain && PUBLIC_EMAIL_DOMAINS.has(domain)) continue
      const key = byDomain ? domain : email
      if (!key) continue
      const existing = groups.get(key) ?? { rows: [], name: byDomain ? domain : from?.name || email, email: byDomain ? '' : email, domain }
      existing.rows.push(row)
      if (!byDomain && !existing.name && from?.name) existing.name = from.name
      groups.set(key, existing)
    }
    return [...groups.values()].map(({ rows: groupRows, name, email, domain }) => {
      const groupThreadIds = new Set(groupRows.map((row) => row.thread_id))
      let unrepliedCount = 0
      for (const threadId of groupThreadIds) {
        const thread = threadById.get(threadId)
        if (!thread || !threadIdsInScope.has(threadId) || thread.has_unreplied !== 1) continue
        const lastEmail = (thread.last_from_email ?? '').toLowerCase()
        if (byDomain ? lastEmail.endsWith(`@${domain}`) || lastEmail === domain : lastEmail === email) {
          unrepliedCount += 1
        }
      }
      const topicCounts = new Map<string, number>()
      for (const row of groupRows) {
        for (const word of topicCoreWords(row.subject)) topicCounts.set(word, (topicCounts.get(word) ?? 0) + 1)
      }
      const topics = [...topicCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([word]) => word)
        .join('、')
      const last = [...groupRows].sort((a, b) => b.sent_at - a.sent_at)[0]
      const displayName = byDomain ? domain : name || email
      return {
        name: displayName,
        email: byDomain ? '' : email,
        domain,
        messageCount: groupRows.length,
        threadCount: groupThreadIds.size,
        unrepliedCount,
        lastContactAt: last?.sent_at ?? 0,
        lastSubject: last?.subject ?? '',
        topics,
        summary: `${groupRows.length} 封邮件 / ${groupThreadIds.size} 个会话${unrepliedCount > 0 ? `，${unrepliedCount} 个会话待回复` : ''}`,
      }
    })
  }

  loadTopics(topicIds?: string[]): AggregationTopicDto[] {
    const rows = (
      topicIds && topicIds.length > 0
        ? this.db
            .prepare(`SELECT * FROM v_agent_topic WHERE topic_id IN (${topicIds.map(() => '?').join(', ')}) ORDER BY COALESCE(start_at, 0) DESC`)
            .all(...topicIds)
        : this.db.prepare('SELECT * FROM v_agent_topic ORDER BY COALESCE(start_at, 0) DESC').all()
    ) as TopicRow[]
    return rows.map((row) => {
      const messageRows = this.db
        .prepare(
          `SELECT vc.*, tm.added_by FROM topic_messages tm JOIN v_agent_message_card vc ON vc.message_id = tm.message_id
            WHERE tm.topic_id = ? ORDER BY vc.sent_at ASC, vc.message_id ASC`,
        )
        .all(row.topic_id) as Array<CardRow & { added_by: string }>
      const threadMap = new Map<string, AggregationTopicDto['threads'][number]>()
      for (const message of messageRows) {
        const card = mapCardRow(message)
        const existing = threadMap.get(card.threadId) ?? {
          threadId: card.threadId,
          subject: card.subject,
          participants: [],
          messageCount: 0,
          unreadCount: 0,
          lastAt: 0,
          unreplied: false,
          messageIds: [],
        }
        existing.messageCount += 1
        existing.messageIds.push(card.id)
        existing.lastAt = Math.max(existing.lastAt, card.sentAt)
        if (card.from.name && !existing.participants.includes(card.from.name)) existing.participants.push(card.from.name)
        threadMap.set(card.threadId, existing)
      }
      const threads = [...threadMap.values()].map((thread) => {
        const threadRow = this.db.prepare('SELECT has_unreplied, unread_count FROM v_agent_thread WHERE thread_id = ?').get(thread.threadId) as
          | { has_unreplied: number; unread_count: number }
          | undefined
        return {
          ...thread,
          unreplied: threadRow?.has_unreplied === 1,
          unreadCount: threadRow?.unread_count ?? 0,
        }
      })
      const unrepliedCount = threads.filter((thread) => thread.unreplied).length
      return {
        id: row.topic_id,
        title: row.title,
        summary: row.summary ?? '',
        startAt: row.start_at ?? Math.min(...messageRows.map((item) => item.sent_at), row.created_at),
        endAt: row.end_at ?? Math.max(...messageRows.map((item) => item.sent_at), row.created_at),
        participants: parseStringArray(row.participants_json),
        keywords: parseStringArray(row.keywords_json),
        messageCount: messageRows.length,
        threadCount: threads.length,
        unrepliedCount,
        deadline: null,
        userRenamed: row.user_renamed === 1,
        pinned: row.pinned === 1,
        threads,
      }
    })
  }

  loadInsights(filter: { sessionId?: string | null; reportId?: string | null; limit?: number }): AgentInsightDto[] {
    const conditions: string[] = []
    const params: Record<string, unknown> = {}
    if (filter.sessionId) {
      conditions.push('session_id = @sessionId')
      params.sessionId = filter.sessionId
    }
    if (filter.reportId) {
      conditions.push('report_id = @reportId')
      params.reportId = filter.reportId
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    const limit = filter.limit ?? 100
    const rows = this.db
      .prepare(`SELECT * FROM insights ${where} ORDER BY CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, created_at DESC LIMIT @limit`)
      .all({ ...params, limit }) as Array<Record<string, unknown>>
    return rows.map((row) => {
      const citations = parseJson<AgentCitation[]>(row.citations_json as string, [])
      return {
        id: String(row.id),
        sessionId: (row.session_id as string | null) ?? null,
        reportId: (row.report_id as string | null) ?? null,
        type: row.type as AgentInsightDto['type'],
        title: String(row.title ?? ''),
        detail: String(row.detail ?? ''),
        priority: (row.priority as AgentInsightDto['priority']) ?? 'medium',
        citations,
        confidence: typeof row.confidence === 'number' ? row.confidence : null,
        source: (row.source as AgentInsightDto['source']) ?? 'rule',
        status: (row.status as AgentInsightDto['status']) ?? 'open',
        createdAt: Number(row.created_at ?? 0),
      }
    })
  }

  getEntityOverview(input: { type: string; idOrName: string; scope?: AgentScope }): QueryEnvelope<AgentEntityOverview> {
    return this.timed(() => {
      const sql = buildScopeSql(input.scope, { now: this.now() })
      const rows = this.db
        .prepare(
          `SELECT vc.* FROM messages m JOIN v_agent_message_card vc ON vc.message_id = m.id
            WHERE ${sql.where} ORDER BY vc.sent_at DESC, vc.message_id DESC LIMIT 500`,
        )
        .all(sql.params) as CardRow[]
      const cards = rows.map(mapCardRow)
      const scopedIds = this.scopedMessageIds(input.scope)
      const type = input.type
      const needle = input.idOrName.trim().toLowerCase()
      let matched = cards
      if (type === 'sender') {
        matched = cards.filter((card) => {
          const email = card.from.email.toLowerCase()
          return email === needle || email.endsWith(`@${needle}`) || card.from.name.toLowerCase().includes(needle)
        })
      } else if (type === 'label') {
        matched = cards.filter((card) => card.labels.some((label) => label.toLowerCase() === needle))
      } else if (type === 'topic') {
        const topics = this.loadTopics()
          .filter((topic) => this.topicWithinScope(topic, scopedIds))
          .filter((topic) => topic.id === input.idOrName || topic.title.toLowerCase().includes(needle))
        const topicIds = new Set(topics.flatMap((topic) => topic.threads.flatMap((thread) => thread.messageIds)))
        matched = cards.filter((card) => topicIds.has(card.id))
        return this.envelope(
          {
            type,
            id: topics[0]?.id ?? input.idOrName,
            name: topics[0]?.title ?? input.idOrName,
            messageCount: matched.length,
            threadCount: new Set(matched.map((card) => card.threadId)).size,
            unrepliedCount: topics.reduce((total, topic) => total + topic.unrepliedCount, 0),
            lastContactAt: matched[0]?.sentAt ?? null,
            recent: matched.slice(0, 10),
            topics,
            todos: this.listTodosForMessageIds(matched.map((card) => card.id)),
            reports: this.listReportSummaries(scopedIds),
          },
          matched.length,
          matched.length > 10,
        )
      } else if (type === 'report') {
        const reports = this.listReportSummaries(scopedIds).filter(
          (report) => report.id === input.idOrName || report.title.toLowerCase().includes(needle),
        )
        return this.envelope(
          {
            type,
            id: reports[0]?.id ?? input.idOrName,
            name: reports[0]?.title ?? input.idOrName,
            messageCount: 0,
            threadCount: 0,
            unrepliedCount: 0,
            lastContactAt: reports[0]?.createdAt ?? null,
            recent: [],
            topics: [],
            todos: [],
            reports,
          },
          reports.length,
          false,
        )
      } else if (type === 'todo') {
        const todos = this.listTodosForMessageIds(matched.map((card) => card.id))
        return this.envelope(
          {
            type,
            id: input.idOrName,
            name: input.idOrName,
            messageCount: matched.length,
            threadCount: new Set(matched.map((card) => card.threadId)).size,
            unrepliedCount: 0,
            lastContactAt: matched[0]?.sentAt ?? null,
            recent: matched.slice(0, 10),
            topics: [],
            todos,
            reports: [],
          },
          todos.length,
          false,
        )
      }
      return this.envelope(
        {
          type,
          id: input.idOrName,
          name: input.idOrName,
          messageCount: matched.length,
          threadCount: new Set(matched.map((card) => card.threadId)).size,
          unrepliedCount: 0,
          lastContactAt: matched[0]?.sentAt ?? null,
          recent: matched.slice(0, 10),
          topics: [],
          todos: this.listTodosForMessageIds(matched.map((card) => card.id)),
          reports: [],
        },
        matched.length,
        matched.length > 10,
      )
    })
  }

  private listTodosForMessageIds(messageIds: string[]): AgentEntityOverview['todos'] {
    if (messageIds.length === 0) return []
    const placeholders = messageIds.map(() => '?').join(', ')
    const rows = this.db
      .prepare(`SELECT id, title, due_at, priority, status FROM todos WHERE source_message_id IN (${placeholders}) ORDER BY created_at DESC LIMIT 50`)
      .all(...messageIds) as Array<{ id: string; title: string; due_at: number | null; priority: string; status: string }>
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      dueAt: row.due_at,
      priority: row.priority,
      status: row.status,
    }))
  }

  private scopedMessageIds(scope: AgentScope | undefined): Set<string> {
    const sql = buildScopeSql(scope, { now: this.now() })
    const rows = this.db
      .prepare(`SELECT m.id FROM messages m WHERE ${sql.where}`)
      .all(sql.params) as Array<{ id: string }>
    return new Set(rows.map((row) => row.id))
  }

  private topicWithinScope(topic: AggregationTopicDto, scopedIds: Set<string>): boolean {
    const messageIds = topic.threads.flatMap((thread) => thread.messageIds)
    return messageIds.length > 0 && messageIds.every((id) => scopedIds.has(id))
  }

  private citationsWithinScope(citations: AgentCitation[], scopedIds: Set<string>): boolean {
    return citations.length > 0 && citations.every((citation) => scopedIds.has(citation.messageId))
  }

  private listReportSummaries(scopedIds?: Set<string>): AgentEntityOverview['reports'] {
    const rows = this.db
      .prepare('SELECT id, title, type, created_at, citations_json FROM reports ORDER BY created_at DESC LIMIT 50')
      .all() as Array<{ id: string; title: string; type: string; created_at: number; citations_json: string }>
    return rows
      .filter((row) => {
        if (!scopedIds) return true
        // 报告可能引用多封邮件：只有引用全部属于当前范围时才暴露报告摘要，避免跨账号泄露。
        const citations = parseJson<AgentCitation[]>(row.citations_json, [])
        return this.citationsWithinScope(citations, scopedIds)
      })
      .map((row) => ({ id: row.id, title: row.title, type: row.type, createdAt: row.created_at }))
  }

  listResources(input: {
    type: 'todos' | 'reports' | 'topics' | 'attachments' | 'insights'
    scope?: AgentScope
    limit?: number
    cursor?: string | null
  }): QueryEnvelope<unknown[]> {
    return this.timed(() => {
      const limit = clampLimit(input.limit, DEFAULT_CURSOR_LIMIT)
      const offset = cursorOffset(input.cursor)
      if (input.type === 'todos') {
        const rows = this.db.prepare('SELECT * FROM v_agent_todo ORDER BY created_at DESC LIMIT ? OFFSET ?').all(limit, offset)
        const total = (this.db.prepare('SELECT COUNT(*) AS c FROM todos').get() as { c: number }).c
        return this.envelope(rows, total, offset + rows.length < total)
      }
      if (input.type === 'reports') {
        const rows = this.db.prepare('SELECT * FROM v_agent_report ORDER BY created_at DESC LIMIT ? OFFSET ?').all(limit, offset)
        const total = (this.db.prepare('SELECT COUNT(*) AS c FROM reports').get() as { c: number }).c
        return this.envelope(rows, total, offset + rows.length < total)
      }
      if (input.type === 'topics') {
        const topics = this.loadTopics()
        const page = topics.slice(offset, offset + limit)
        return this.envelope(page, topics.length, offset + page.length < topics.length)
      }
      if (input.type === 'attachments') {
        const sql = buildScopeSql(input.scope, { now: this.now() })
        const rows = this.db
          .prepare(
            `SELECT vaa.attachment_id, vaa.message_id, vaa.filename, vaa.content_type, vaa.size_bytes, vaa.text_status, vaa.text_len
               FROM messages m JOIN v_agent_attachment vaa ON vaa.message_id = m.id
              WHERE ${sql.where} ORDER BY vaa.attachment_id ASC LIMIT @limit OFFSET @offset`,
          )
          .all({ ...sql.params, limit, offset })
        const totalRow = this.db
          .prepare(`SELECT COUNT(*) AS c FROM messages m JOIN v_agent_attachment vaa ON vaa.message_id = m.id WHERE ${sql.where}`)
          .get(sql.params) as { c: number }
        return this.envelope(rows, totalRow.c, offset + rows.length < totalRow.c)
      }
      const insights = this.loadInsights({ limit })
      return this.envelope(insights, insights.length, false)
    })
  }

  getAttachmentTexts(input: {
    ids: string[]
    scope?: AgentScope
    maxChars?: number
    maxCount?: number
  }): QueryEnvelope<
    Array<{
      attachmentId: string
      messageId: string
      filename: string
      textStatus: string
      text: string | null
      truncated: boolean
      message: string
    }>
  > {
    return this.timed(() => {
      const ids = [...new Set(input.ids.filter((id) => typeof id === 'string' && id.trim()))]
      if (ids.length === 0) throw new ScopeError('VALIDATION_ERROR', '附件 ID 列表不能为空')
      const maxCount = input.maxCount ?? MAX_ATTACHMENT_TEXT_IDS
      if (ids.length > maxCount) throw new ScopeError('VALIDATION_ERROR', `单次最多读取 ${maxCount} 个附件`)
      const placeholders = ids.map((_, index) => `@id${index}`).join(', ')
      const idParams: Record<string, unknown> = {}
      ids.forEach((id, index) => {
        idParams[`id${index}`] = id
      })
      const sql = buildScopeSql(input.scope, { now: this.now() })
      const rows = this.db
        .prepare(
          `SELECT vaa.*, atx.text FROM messages m JOIN v_agent_attachment vaa ON vaa.message_id = m.id
             LEFT JOIN attachment_texts atx ON atx.attachment_id = vaa.attachment_id
            WHERE vaa.attachment_id IN (${placeholders}) AND (${sql.where})`,
        )
        .all({ ...idParams, ...sql.params }) as Array<{
        attachment_id: string
        message_id: string
        filename: string
        text_status: string
        extraction_status: string | null
        text: string | null
      }>
      if (rows.length === 0) {
        throw new ScopeError('OUT_OF_SCOPE', '附件不存在或不在当前上下文范围内')
      }
      const foundIds = new Set(rows.map((row) => row.attachment_id))
      if (foundIds.size < ids.length) {
        const missing = ids.filter((id) => !foundIds.has(id))
        throw new ScopeError('OUT_OF_SCOPE', `有 ${missing.length} 个附件超出当前上下文范围`, { deniedIds: missing })
      }
      const maxChars = Math.max(100, input.maxChars ?? 2000)
      let truncated = false
      const data = rows.map((row) => {
        const status = row.extraction_status ?? row.text_status ?? 'none'
        const raw = row.text ?? ''
        const isTruncated = raw.length > maxChars
        if (isTruncated) truncated = true
        const message =
          status === 'done'
            ? isTruncated
              ? `附件文本超过 ${maxChars} 字符，已截断`
              : '附件文本已解析'
            : status === 'queued'
              ? '附件文本排队解析中'
              : status === 'failed'
                ? '附件文本解析失败'
                : status === 'skipped'
                  ? '附件文本已跳过解析'
                  : '附件尚未解析'
        return {
          attachmentId: row.attachment_id,
          messageId: row.message_id,
          filename: row.filename,
          textStatus: status,
          text: raw ? (isTruncated ? raw.slice(0, maxChars) : raw) : null,
          truncated: isTruncated,
          message,
        }
      })
      return this.envelope(data, data.length, truncated)
    })
  }

  listFolders(scope?: AgentScope): QueryEnvelope<Array<{ id: string; accountId: string; name: string; role: string }>> {
    return this.timed(() => {
      const normalized = normalizeScope(scope, { now: this.now() })
      const params: Record<string, unknown> = {}
      let where = ''
      if (normalized.accountIds.length > 0) {
        const names = normalized.accountIds.map((id, index) => {
          params[`account${index}`] = id
          return `@account${index}`
        })
        where = `WHERE account_id IN (${names.join(', ')})`
      }
      const rows = this.db
        .prepare(`SELECT id, account_id, name, role FROM folders ${where} ORDER BY created_at ASC, id ASC`)
        .all(params) as Array<{ id: string; account_id: string; name: string; role: string }>
      const data = rows.map((row) => ({ id: row.id, accountId: row.account_id, name: row.name, role: row.role }))
      return this.envelope(data, data.length, false)
    })
  }

  listLabels(): QueryEnvelope<Array<{ id: string; name: string; color: string | null; source: string }>> {
    return this.timed(() => {
      const rows = this.db.prepare('SELECT id, name, color, source FROM labels ORDER BY name ASC').all() as Array<{
        id: string
        name: string
        color: string | null
        source: string
      }>
      return this.envelope(rows, rows.length, false)
    })
  }

  getUnrepliedThreads(scope?: AgentScope): AgentUnrepliedThreadFact[] {
    const sql = buildScopeSql(scope, { now: this.now() })
    const threads = this.db
      .prepare(
        `SELECT DISTINCT vt.* FROM v_agent_thread vt
          JOIN messages m ON m.thread_id = vt.thread_id
         WHERE vt.has_unreplied = 1 AND (${sql.where})`,
      )
      .all(sql.params) as ThreadRow[]
    return threads.map((thread) => {
      const lastFrom = parseAddressList(thread.last_from_json ?? '[]')
      return {
        threadId: thread.thread_id,
        subject: thread.last_subject ?? thread.subject_norm,
        lastAt: thread.last_sent_at ?? thread.last_message_at,
        lastFromEmail: thread.last_from_email ?? '',
        messageCount: thread.actual_message_count,
        recipients: lastFrom.map((item) => item.name || item.email).filter(Boolean),
      }
    })
  }

  getDeadlines(scope?: AgentScope): AgentDeadlineFact[] {
    const sql = buildScopeSql(scope, { now: this.now() })
    const rows = this.db
      .prepare(
        `SELECT vc.message_id, vc.summary_json FROM messages m JOIN v_agent_message_card vc ON vc.message_id = m.id
          WHERE ${sql.where} AND vc.summary_json IS NOT NULL`,
      )
      .all(sql.params) as Array<{ message_id: string; summary_json: string }>
    const facts: AgentDeadlineFact[] = []
    for (const row of rows) {
      const summary = parseJson<Record<string, unknown> | null>(row.summary_json, null)
      if (!summary) continue
      const deadlines = summary.deadlines
      if (Array.isArray(deadlines)) {
        for (const item of deadlines) {
          if (!item || typeof item !== 'object') continue
          const record = item as Record<string, unknown>
          const text = typeof record.text === 'string' ? record.text : ''
          const date = typeof record.date === 'string' ? record.date : null
          if (text || date) facts.push({ messageId: row.message_id, text: text || date || '', date })
        }
      }
      const todos = summary.todos
      if (Array.isArray(todos)) {
        for (const item of todos) {
          if (!item || typeof item !== 'object') continue
          const record = item as Record<string, unknown>
          if (typeof record.due === 'string' && record.due) {
            facts.push({ messageId: row.message_id, text: String(record.text ?? record.due), date: record.due })
          }
        }
      }
    }
    return facts
  }

  getStaleSenders(scope?: AgentScope, inactiveDays = 14): AggregationSenderRow[] {
    const normalized = normalizeScope(scope, { now: this.now() })
    const result = this.aggregate({ dimension: 'sender', scope: { ...normalized, from: Math.min(normalized.from, this.now() - 365 * 86400000) } })
    const cutoff = this.now() - inactiveDays * 86400000
    return result.data.senders?.filter((sender) => sender.unrepliedCount > 0 || sender.lastContactAt < cutoff) ?? []
  }
}
