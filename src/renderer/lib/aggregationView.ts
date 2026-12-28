import type {
  AgentCitation,
  AgentInsightDto,
  AggregationResult,
  AggregationSenderRow,
  AggregationTimeBucket,
  AggregationTopicDto,
  ReportDto,
  ReportStatus,
  ReportType,
} from '../../shared/agentContracts'
import {
  confidencePercent,
  formatDate,
  formatDateTime,
  insightStatusLabel,
  priorityLabel,
} from '@/lib/agentView'

export const AGGREGATION_DEFAULT_DAYS = 7
export const REPORT_DEFAULT_DAYS = 30
export const MISSING_REPORT_NOTICE = '未找到该报告，已回退显示最近生成的报告'

const DAY_MS = 24 * 60 * 60 * 1000

export const PUBLIC_MAIL_DOMAINS = new Set([
  'qq.com',
  '163.com',
  '126.com',
  'yeah.net',
  'gmail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'sina.com',
  'sohu.com',
  '139.com',
  'foxmail.com',
  'aliyun.com',
  'yahoo.com',
  'icloud.com',
])

export function domainOfEmail(email: string): string {
  const trimmed = email.trim().toLowerCase()
  const at = trimmed.lastIndexOf('@')
  if (at < 0) return ''
  return trimmed.slice(at + 1)
}

export function isPublicEmailDomain(domainOrEmail: string): boolean {
  const trimmed = domainOrEmail.trim().toLowerCase()
  if (!trimmed) return true
  const domain = trimmed.includes('@') ? domainOfEmail(trimmed) : trimmed
  return PUBLIC_MAIL_DOMAINS.has(domain)
}

export function defaultRangeDays(kind: 'aggregation' | 'report', now: number): { from: number; to: number } {
  const days = kind === 'aggregation' ? AGGREGATION_DEFAULT_DAYS : REPORT_DEFAULT_DAYS
  return { from: now - days * DAY_MS, to: now }
}

export function resolveScopeRange(
  scope: { from?: number | null; to?: number | null },
  now: number,
  defaultDays: number,
): { from: number; to: number } {
  const to = typeof scope.to === 'number' ? scope.to : now
  const from = typeof scope.from === 'number' ? scope.from : to - defaultDays * DAY_MS
  return { from, to }
}

export function formatRangeText(from: number, to: number): string {
  return `${formatDate(from)} ~ ${formatDate(to)}`
}

export function parseDateRangeInput(
  fromInput: string,
  toInput: string,
): { ok: true; from: number; to: number } | { ok: false; error: string } {
  const parse = (value: string, endOfDay: boolean): number | null => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim())
    if (!match) return null
    const date = new Date(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
      endOfDay ? 23 : 0,
      endOfDay ? 59 : 0,
      endOfDay ? 59 : 0,
      endOfDay ? 999 : 0,
    )
    const time = date.getTime()
    return Number.isFinite(time) ? time : null
  }
  const from = parse(fromInput, false)
  const to = parse(toInput, true)
  if (from === null || to === null) return { ok: false, error: '请选择有效的起止日期' }
  if (from > to) return { ok: false, error: '开始日期不能晚于结束日期' }
  return { ok: true, from, to }
}

export interface TimelineViewItem {
  key: string
  date: string
  count: number
  summary: string
  cites: number[]
  citations: AgentCitation[]
  sourceLabel: string
}

export function mapTimelineBuckets(buckets: AggregationTimeBucket[]): TimelineViewItem[] {
  return buckets.map((bucket) => ({
    key: bucket.key,
    date: bucket.label,
    count: bucket.messageCount,
    summary: bucket.summary,
    cites: bucket.citations.map((citation) => citation.n),
    citations: bucket.citations,
    sourceLabel: bucket.source === 'model' ? '模型归纳' : '规则统计',
  }))
}

export interface SenderViewRow {
  rank: number
  name: string
  email: string
  domain: string
  count: number
  threads: number
  unreplied: number
  topics: string
  lastSubject: string
  lastContactAt: number
  summary: string
  publicDomain: boolean
}

export function mapSenderRows(rows: AggregationSenderRow[]): SenderViewRow[] {
  return rows.map((row, index) => ({
    rank: index + 1,
    name: row.name,
    email: row.email,
    domain: row.domain || domainOfEmail(row.email),
    count: row.messageCount,
    threads: row.threadCount,
    unreplied: row.unrepliedCount,
    topics: row.topics,
    lastSubject: row.lastSubject,
    lastContactAt: row.lastContactAt,
    summary: row.summary,
    publicDomain: isPublicEmailDomain(row.domain || domainOfEmail(row.email)),
  }))
}

export interface InsightCardView {
  id: string
  priority: string
  title: string
  detail: string
  cites: number[]
  citations: AgentCitation[]
  confidence: number | null
  sourceLabel: string
  statusLabel: string
  raw: AgentInsightDto
}

export function mapInsightCards(insights: AgentInsightDto[]): InsightCardView[] {
  return insights.map((insight) => ({
    id: insight.id,
    priority: priorityLabel(insight.priority),
    title: insight.title,
    detail: insight.detail,
    cites: insight.citations.map((citation) => citation.n),
    citations: insight.citations,
    confidence: confidencePercent(insight.confidence),
    sourceLabel: insight.source === 'model' ? '模型洞察' : '规则洞察',
    statusLabel: insightStatusLabel(insight.status),
    raw: insight,
  }))
}

export interface TopicThreadView {
  threadId: string
  subject: string
  participants: string[]
  messageCount: number
  unreadCount: number
  lastAt: number
  unreplied: boolean
  messageIds: string[]
}

export interface TopicCardView {
  id: string
  title: string
  summary: string
  count: number
  sessions: number
  unrepliedCount: number
  deadline: string | null
  startDate: string
  endDate: string
  participants: string[]
  keywords: string[]
  threads: TopicThreadView[]
  open: boolean
  userRenamed: boolean
  pinned: boolean
}

export function mapTopicCards(
  topics: AggregationTopicDto[],
  expanded: Record<string, boolean> = {},
): TopicCardView[] {
  return topics.map((topic, index) => ({
    id: topic.id,
    title: topic.title,
    summary: topic.summary,
    count: topic.messageCount,
    sessions: topic.threadCount,
    unrepliedCount: topic.unrepliedCount,
    deadline: topic.deadline,
    startDate: formatDate(topic.startAt),
    endDate: formatDate(topic.endAt),
    participants: topic.participants,
    keywords: topic.keywords,
    threads: topic.threads.map((thread) => ({
      threadId: thread.threadId,
      subject: thread.subject,
      participants: thread.participants,
      messageCount: thread.messageCount,
      unreadCount: thread.unreadCount,
      lastAt: thread.lastAt,
      unreplied: thread.unreplied,
      messageIds: thread.messageIds ?? [],
    })),
    open: Object.prototype.hasOwnProperty.call(expanded, topic.id) ? expanded[topic.id] === true : index === 0,
    userRenamed: topic.userRenamed,
    pinned: topic.pinned,
  }))
}

export function toggleTopicOpen(
  expanded: Record<string, boolean>,
  topicId: string,
  cards: TopicCardView[],
): Record<string, boolean> {
  const next: Record<string, boolean> = {}
  cards.forEach((card, index) => {
    next[card.id] = Object.prototype.hasOwnProperty.call(expanded, card.id)
      ? expanded[card.id] === true
      : index === 0
  })
  next[topicId] = !(next[topicId] === true)
  return next
}

export function buildAggregationMarkdown(result: AggregationResult): string {
  const lines: string[] = []
  lines.push('# 聚合分析')
  lines.push('')
  lines.push(`- 统计范围：${result.scopeTags.join(' / ')}`)
  lines.push(`- 时间范围：${formatRangeText(result.range.from, result.range.to)}`)
  lines.push(`- 邮件数：${result.messageCount} · 会话数：${result.threadCount}`)
  lines.push(`- 生成时间：${formatDateTime(result.generatedAt)}`)
  if (result.truncated) lines.push('- 提示：范围内邮件超过 2000 封，仅使用最近 2000 封')
  for (const hint of result.hints) lines.push(`- 提示：${hint}`)
  lines.push('')

  if (result.dimension === 'time') {
    lines.push('## 时间线')
    lines.push('')
    for (const bucket of result.timeline ?? []) {
      lines.push(`### ${bucket.label}（${bucket.key}） · ${bucket.messageCount} 封`)
      lines.push('')
      lines.push(bucket.summary)
      if (bucket.citations.length > 0) {
        lines.push('')
        lines.push('引用：')
        for (const citation of bucket.citations) {
          lines.push(`- [${citation.n}] ${citation.subject} — ${citation.from}`)
        }
      }
      lines.push('')
    }
  } else if (result.dimension === 'sender') {
    lines.push(result.byDomain ? '## 发件人（按域名聚合）' : '## 发件人')
    lines.push('')
    ;(result.senders ?? []).forEach((row, index) => {
      lines.push(`${index + 1}. ${row.name} <${row.email}> · ${row.messageCount} 封 / ${row.threadCount} 个会话 / 未回复 ${row.unrepliedCount}`)
      if (row.topics) lines.push(`   - 主要话题：${row.topics}`)
      if (row.summary) lines.push(`   - 摘要：${row.summary}`)
    })
  } else if (result.dimension === 'event') {
    lines.push('## 事件')
    lines.push('')
    for (const topic of result.topics ?? []) {
      lines.push(`### ${topic.title}`)
      lines.push('')
      lines.push(topic.summary)
      if (topic.threads.length > 0) {
        for (const thread of topic.threads) {
          lines.push(`- ${thread.subject}（${thread.messageCount} 封）`)
        }
      }
      lines.push('')
    }
  } else {
    lines.push('## 洞察')
    lines.push('')
    for (const insight of result.insights ?? []) {
      lines.push(`- [${priorityLabel(insight.priority)}] ${insight.title}：${insight.detail}`)
      if (insight.citations.length > 0) {
        lines.push(`  引用：${insight.citations.map((citation) => `[${citation.n}] ${citation.subject}`).join('；')}`)
      }
    }
  }
  return lines.join('\n').trim()
}

export function aggregationExportFilename(result: AggregationResult): string {
  return `聚合_${formatDate(result.generatedAt).replace(/-/g, '')}.md`
}

export const REPORT_TYPE_LABELS: Record<ReportType, string> = {
  daily: '日报',
  weekly: '周报',
  event: '事件报告',
}

export function reportTypeLabel(type: ReportType): string {
  return REPORT_TYPE_LABELS[type] ?? '报告'
}

export type ReportFilter = 'all' | ReportType

export function reportTypeFilterToApi(filter: string): ReportType | null {
  if (filter === 'daily' || filter === 'weekly' || filter === 'event') return filter
  return null
}

export function filterReportList(reports: ReportDto[], filter: string): ReportDto[] {
  const type = reportTypeFilterToApi(filter)
  return type === null ? reports : reports.filter((report) => report.type === type)
}

export function reportStatusLabel(status: ReportStatus): string {
  switch (status) {
    case 'done':
      return '已完成'
    case 'partial':
      return '部分完成（可重新生成）'
    case 'failed':
      return '失败'
    case 'streaming':
      return '生成中'
    default:
      return status
  }
}

const WARNING_LABELS: Record<string, string> = {
  LOW_SOURCE_WARNING: '源邮件少于 3 封，结论可能不完整',
  OUTLINE_FALLBACK: '大纲生成不可用，已按固定章节生成',
  SECTION_GENERATION_FAILED: '部分章节生成失败，已保留已完成章节',
  SOURCE_TRUNCATED: '源邮件超过 120 封，仅使用最近邮件',
}

export function mapReportWarnings(warnings: string[]): string[] {
  return warnings.map((warning) => WARNING_LABELS[warning] ?? warning)
}

export function defaultReportFilename(report: ReportDto): string {
  return `${report.typeLabel || reportTypeLabel(report.type)}_${formatDate(report.createdAt).replace(/-/g, '')}.md`
}

export type CitationStatusText = '可回溯' | '原邮件已删除' | '邮件内容已更新，引用可能已过期'

export function citationStatusText(citation: AgentCitation, report: ReportDto): CitationStatusText {
  if (citation.missing || report.missingCitationIds.includes(citation.messageId)) return '原邮件已删除'
  if (report.citationsStale) return '邮件内容已更新，引用可能已过期'
  return '可回溯'
}

export interface ReportReferenceView extends AgentCitation {
  statusText: CitationStatusText
  missingResolved: boolean
}

export interface ReportDetailView {
  id: string
  title: string
  type: ReportType
  typeLabel: string
  rangeLabel: string
  scopeDescription: string
  generatedAtText: string
  model: string
  providerName: string
  status: ReportStatus
  statusLabel: string
  partial: boolean
  stale: boolean
  staleNotice: string | null
  missingCount: number
  missingNotice: string | null
  warnings: string[]
  sections: Array<{
    heading: string
    lines: Array<{ text: string; citations: AgentCitation[] }>
    contentMarkdown: string
  }>
  references: ReportReferenceView[]
  insights: AgentInsightDto[]
  contentMarkdown: string
  sourceCount: number
  raw: ReportDto
}

export function mapReportDetail(report: ReportDto): ReportDetailView {
  const referenceMap = new Map<string, AgentCitation>()
  for (const citation of report.citations) {
    if (!referenceMap.has(citation.messageId)) referenceMap.set(citation.messageId, citation)
  }
  const references: ReportReferenceView[] = [...referenceMap.values()]
    .sort((a, b) => a.n - b.n)
    .map((citation) => ({
      ...citation,
      statusText: citationStatusText(citation, report),
      missingResolved: Boolean(citation.missing) || report.missingCitationIds.includes(citation.messageId),
    }))
  const stale = report.citationsStale === true
  const missingCount = report.missingCitationIds.length
  return {
    id: report.id,
    title: report.title,
    type: report.type,
    typeLabel: report.typeLabel || reportTypeLabel(report.type),
    rangeLabel: formatRangeText(report.range.from, report.range.to),
    scopeDescription: report.scopeDescription,
    generatedAtText: formatDateTime(report.createdAt),
    model: report.model ?? '未记录',
    providerName: report.providerName ?? '未记录',
    status: report.status,
    statusLabel: reportStatusLabel(report.status),
    partial: report.status === 'partial',
    stale,
    staleNotice: stale ? '部分邮件内容已更新，引用可能已过期，建议重新生成或点开引用查看原邮件。' : null,
    missingCount,
    missingNotice:
      missingCount > 0 ? `有 ${missingCount} 封引用邮件已删除，正文已保留但对应引用无法回溯。` : null,
    warnings: mapReportWarnings(report.warnings ?? []),
    sections: report.sections.map((section) => ({
      heading: section.heading,
      lines: section.items.map((item) => ({ text: item.text, citations: item.citations })),
      contentMarkdown: section.contentMarkdown,
    })),
    references,
    insights: report.insights ?? [],
    contentMarkdown: report.contentMarkdown,
    sourceCount: report.sourceCount,
    raw: report,
  }
}

export function selectReportForRoute(
  requestedId: string | null | undefined,
  reports: ReportDto[],
): { report: ReportDto | null; fallback: boolean } {
  if (requestedId) {
    const exact = reports.find((report) => report.id === requestedId)
    if (exact) return { report: exact, fallback: false }
    if (reports.length > 0) return { report: reports[0], fallback: true }
    return { report: null, fallback: false }
  }
  return { report: reports[0] ?? null, fallback: false }
}
