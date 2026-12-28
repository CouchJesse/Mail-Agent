import type {
  SearchIntentAttachment,
  SearchIntentInfo,
  SearchIntentTimeRange,
} from '../../main/services/SearchService'

export type IntentTagKind =
  | 'time'
  | 'person'
  | 'topic'
  | 'attachment'
  | 'action'
  | 'filter'
  | 'keyword'

export interface IntentTag {
  kind: IntentTagKind
  label: string
}

const ACTION_LABELS: Record<string, string> = {
  unreplied: '未回复',
  has_deadline: '有截止时间',
}

const IMPORTANCE_LABELS: Record<string, string> = {
  high: '高',
  medium: '中',
  low: '低',
}

export const SEMANTIC_SORT_EXPLANATION =
  '模型仅负责意图解析、同义扩展与结果重排；候选集来自本地全文索引、AI 摘要与附件文本，按 BM25 与字段权重排序，最多展示前 50 封。'

export const KEYWORD_SORT_EXPLANATION =
  '关键词模式：按全文索引 BM25 与字段权重排序，并叠加时间衰减、星标与重要度加分。'

export const DEGRADED_SEMANTIC_MESSAGE = '语义解析不可用，已展示关键词结果'

export type SemanticFallbackReason =
  | 'query_too_short'
  | 'ai_unavailable'
  | 'timeout'
  | 'ai_failed'
  | 'invalid_intent'
  | 'empty_intent'

const FALLBACK_REASONS: SemanticFallbackReason[] = [
  'query_too_short',
  'ai_unavailable',
  'timeout',
  'ai_failed',
  'invalid_intent',
  'empty_intent',
]

export function isSemanticFallbackReason(value: unknown): value is SemanticFallbackReason {
  return typeof value === 'string' && (FALLBACK_REASONS as string[]).includes(value)
}

export function formatTimeRangeLabel(timeRange: SearchIntentTimeRange | null): string | null {
  if (!timeRange) return null
  const label = timeRange.label?.trim()
  if (label) return label
  const from = timeRange.from?.trim()
  const to = timeRange.to?.trim()
  if (from && to) return `${from} 至 ${to}`
  if (from) return `${from} 之后`
  if (to) return `${to} 之前`
  return null
}

export function formatAttachmentLabel(attachment: SearchIntentAttachment | null): string | null {
  if (!attachment) return null
  const parts = [
    ...attachment.filenameKeywords,
    ...attachment.types,
    ...attachment.contentKeywords,
  ]
    .map((item) => item.trim())
    .filter(Boolean)
  return parts.length > 0 ? parts.join(' / ') : null
}

function formatActions(actions: string[]): string {
  return actions.map((action) => ACTION_LABELS[action] ?? action).join('、')
}

function formatFilters(filters: SearchIntentInfo['filters']): string {
  if (!filters) return ''
  const parts: string[] = []
  if (filters.label) parts.push(`标签：${filters.label}`)
  if (filters.unreadOnly) parts.push('未读')
  if (filters.starredOnly) parts.push('星标')
  if (filters.attachmentOnly) parts.push('有附件')
  if (filters.importance) parts.push(`重要度：${IMPORTANCE_LABELS[filters.importance] ?? filters.importance}`)
  return parts.join('、')
}

export function buildIntentTags(intent: SearchIntentInfo | null | undefined): IntentTag[] {
  if (!intent) return []
  const tags: IntentTag[] = []
  const time = formatTimeRangeLabel(intent.timeRange)
  if (time) tags.push({ kind: 'time', label: `时间：${time}` })
  if (intent.people.length > 0) tags.push({ kind: 'person', label: `人物：${intent.people.join('、')}` })
  if (intent.topics.length > 0) tags.push({ kind: 'topic', label: `主题：${intent.topics.join('、')}` })
  const attachment = formatAttachmentLabel(intent.attachment)
  if (attachment) tags.push({ kind: 'attachment', label: `附件：${attachment}` })
  if (intent.actions.length > 0) {
    tags.push({ kind: 'action', label: `动作：${formatActions(intent.actions)}` })
  }
  const filters = formatFilters(intent.filters)
  if (filters) tags.push({ kind: 'filter', label: `筛选：${filters}` })
  if (intent.keywords.length > 0) {
    tags.push({ kind: 'keyword', label: `关键词：${intent.keywords.join('、')}` })
  }
  return tags
}

export function buildIntentDetailLines(intent: SearchIntentInfo | null | undefined): string[] {
  if (!intent) return []
  const lines: string[] = []
  const time = formatTimeRangeLabel(intent.timeRange)
  if (time) lines.push(`时间：${time}`)
  if (intent.people.length > 0) lines.push(`人物：${intent.people.join('、')}`)
  if (intent.topics.length > 0) lines.push(`主题：${intent.topics.join('、')}`)
  const attachment = formatAttachmentLabel(intent.attachment)
  if (attachment) lines.push(`附件：${attachment}`)
  if (intent.actions.length > 0) lines.push(`动作：${formatActions(intent.actions)}`)
  const filters = formatFilters(intent.filters)
  if (filters) lines.push(`筛选：${filters}`)
  if (intent.keywords.length > 0) lines.push(`关键词：${intent.keywords.join('、')}`)
  if (intent.ignored.length > 0) lines.push(`已忽略：${intent.ignored.join('、')}`)
  return lines
}

export function buildSortExplanation(input: {
  semantic: boolean
  fallback?: boolean
  rerankApplied?: boolean
  cacheHit?: boolean
  candidatesConsidered?: number
}): string {
  if (!input.semantic || input.fallback) return KEYWORD_SORT_EXPLANATION
  const hasDetails =
    input.candidatesConsidered !== undefined ||
    input.rerankApplied !== undefined ||
    input.cacheHit !== undefined
  if (!hasDetails) return SEMANTIC_SORT_EXPLANATION
  const extras: string[] = []
  if (input.candidatesConsidered !== undefined) extras.push(`候选集 ${input.candidatesConsidered} 封`)
  if (input.rerankApplied) extras.push('已应用模型重排')
  else extras.push('未应用模型重排，保持混合检索排序')
  if (input.cacheHit) extras.push('本次意图解析来自缓存')
  return extras.length > 0 ? `${SEMANTIC_SORT_EXPLANATION}（${extras.join('；')}）` : SEMANTIC_SORT_EXPLANATION
}

export function semanticFallbackHint(reason?: string | null, hint?: string | null): string {
  const provided = hint?.trim()
  if (provided) return provided
  switch (reason) {
    case 'query_too_short':
      return '查询少于 4 个字，已使用关键词搜索'
    case 'ai_unavailable':
      return '尚未配置 AI 服务，已回退关键词搜索'
    case 'timeout':
      return '语义解析超时，已回退关键词搜索'
    case 'invalid_intent':
      return '查询意图解析失败，已回退关键词搜索'
    case 'empty_intent':
      return '未识别到可检索条件，已展示关键词搜索结果'
    case 'ai_failed':
      return '语义解析失败，已回退关键词搜索'
    default:
      return DEGRADED_SEMANTIC_MESSAGE
  }
}

export interface SemanticResultViewInput {
  fallback?: boolean
  fallbackReason?: string | null
  hint?: string | null
  intent?: SearchIntentInfo | null
  mode?: string | null
  cacheHit?: boolean
  candidatesConsidered?: number
  rerankApplied?: boolean
  items?: unknown[]
}

export interface SemanticViewInput {
  semantic: boolean
  loading?: boolean
  error?: string | null
  result?: SemanticResultViewInput | null
}

export interface SemanticViewState {
  active: boolean
  showAlert: boolean
  loading: boolean
  fallback: boolean
  fallbackReason: SemanticFallbackReason | null
  headline: string
  hint: string | null
  tags: IntentTag[]
  details: string[]
  sortExplanation: string
  cacheHit: boolean
  rerankApplied: boolean
  intent: SearchIntentInfo | null
  empty: boolean
  degraded: boolean
}

function inactiveSemanticView(): SemanticViewState {
  return {
    active: false,
    showAlert: false,
    loading: false,
    fallback: false,
    fallbackReason: null,
    headline: '',
    hint: null,
    tags: [],
    details: [],
    sortExplanation: '',
    cacheHit: false,
    rerankApplied: false,
    intent: null,
    empty: false,
    degraded: false,
  }
}

export function resolveSemanticView(input: SemanticViewInput): SemanticViewState {
  if (!input.semantic) return inactiveSemanticView()
  const result = input.result ?? null
  if (input.loading && !result) {
    return {
      active: true,
      showAlert: true,
      loading: true,
      fallback: false,
      fallbackReason: null,
      headline: '正在解析查询意图…',
      hint: null,
      tags: [],
      details: [],
      sortExplanation: '',
      cacheHit: false,
      rerankApplied: false,
      intent: null,
      empty: false,
      degraded: false,
    }
  }
  if (input.error || !result) {
    const hint = input.error?.trim() || DEGRADED_SEMANTIC_MESSAGE
    return {
      active: true,
      showAlert: true,
      loading: false,
      fallback: true,
      fallbackReason: 'ai_failed',
      headline: DEGRADED_SEMANTIC_MESSAGE,
      hint,
      tags: [],
      details: [],
      sortExplanation: buildSortExplanation({ semantic: true, fallback: true }),
      cacheHit: false,
      rerankApplied: false,
      intent: null,
      empty: false,
      degraded: true,
    }
  }

  const fallback = Boolean(result.fallback || result.mode === 'keyword')
  const fallbackReason = fallback
    ? isSemanticFallbackReason(result.fallbackReason)
      ? result.fallbackReason
      : 'ai_unavailable'
    : null
  const intent = result.intent ?? null
  const tags = fallback ? [] : buildIntentTags(intent)
  const details = fallback ? [] : buildIntentDetailLines(intent)
  return {
    active: true,
    showAlert: true,
    loading: Boolean(input.loading),
    fallback,
    fallbackReason,
    headline: fallback ? DEGRADED_SEMANTIC_MESSAGE : '语义结果 · 已理解意图',
    hint: fallback ? semanticFallbackHint(result.fallbackReason, result.hint) : null,
    tags,
    details,
    sortExplanation: buildSortExplanation({
      semantic: true,
      fallback,
      rerankApplied: result.rerankApplied,
      cacheHit: result.cacheHit,
      candidatesConsidered: result.candidatesConsidered,
    }),
    cacheHit: Boolean(result.cacheHit),
    rerankApplied: Boolean(result.rerankApplied),
    intent,
    empty: !input.loading && (result.items?.length ?? 0) === 0,
    degraded: fallback,
  }
}

export function initialSemanticEnabled(param: string | null, isMock: boolean): boolean {
  if (param === '1') return true
  if (param === '0') return false
  return isMock
}
