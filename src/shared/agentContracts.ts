import type { AiThinkingDepth } from './aiContracts'

export interface AgentScope {
  accountIds?: string[] | null
  folderIds?: string[] | null
  includeJunkTrash?: boolean
  label?: string | null
  from?: number | null
  to?: number | null
  messageIds?: string[] | null
  threadIds?: string[] | null
  maxResults?: number | null
}

export interface AgentAddress {
  name: string
  email: string
}

export interface AgentMessageCard {
  id: string
  accountId: string
  folderId: string
  threadId: string
  subject: string
  from: AgentAddress
  to: AgentAddress[]
  sentAt: number
  receivedAt: number
  snippet: string
  summary: string | null
  labels: string[]
  aiCategory: string | null
  importance: 'high' | 'medium' | 'low'
  hasAttachments: boolean
  attachmentNames: string[]
  bodyLoaded: boolean
  stale: boolean
  dataVersion: number
  folderRole: string
}

export interface AgentCitation {
  n: number
  messageId: string
  subject: string
  from: string
  sentAt: number
  snippet?: string
  contentHash?: string
  missing?: boolean
}

export interface QueryEnvelope<T> {
  data: T
  total: number
  truncated: boolean
  dataAsOf: number
  dataVersion: number
  degraded: boolean
  missingFields: string[]
}

export interface AgentThreadMessage extends AgentMessageCard {
  bodyText: string | null
  direction: 'them' | 'me'
  truncated: boolean
}

export interface AgentThreadDto {
  threadId: string
  accountId: string
  subject: string
  participants: string[]
  messageCount: number
  unreadCount: number
  lastAt: number
  lastFromEmail: string | null
  unreplied: boolean
  topicId: string | null
  messages: AgentThreadMessage[]
}

export interface AgentSearchResultItem extends AgentMessageCard {
  score: number
  matchedIn: string[]
  reason?: string
}

export interface AgentSearchResponse extends QueryEnvelope<AgentSearchResultItem[]> {
  fallback: boolean
  hint?: string
  mode: 'keyword' | 'semantic'
}

export interface AgentReadMessage extends AgentMessageCard {
  bodyText: string
  bodyTruncated: boolean
  bodyChars: number
  attachments: Array<{
    id: string
    filename: string
    textStatus: string
    text: string | null
    truncated: boolean
  }>
}

export interface AggregationTimeBucket {
  key: string
  label: string
  start: number
  end: number
  messageCount: number
  threadCount: number
  senderCount: number
  topics: string[]
  summary: string
  citations: AgentCitation[]
  source: 'rule' | 'model'
}

export interface AggregationSenderRow {
  name: string
  email: string
  domain: string
  messageCount: number
  threadCount: number
  unrepliedCount: number
  lastContactAt: number
  lastSubject: string
  topics: string
  summary: string
}

export interface AggregationTopicThread {
  threadId: string
  subject: string
  participants: string[]
  messageCount: number
  unreadCount: number
  lastAt: number
  unreplied: boolean
  messageIds: string[]
}

export interface AggregationTopicDto {
  id: string
  title: string
  summary: string
  startAt: number
  endAt: number
  participants: string[]
  keywords: string[]
  messageCount: number
  threadCount: number
  unrepliedCount: number
  deadline: string | null
  userRenamed: boolean
  pinned: boolean
  threads: AggregationTopicThread[]
}

export type AggregationDimension = 'time' | 'sender' | 'event' | 'insight'
export type AggregationGranularity = 'day' | 'week' | 'month'

export interface AggregationResult {
  dimension: AggregationDimension
  scope: AgentScope
  scopeTags: string[]
  range: { from: number; to: number }
  granularity: AggregationGranularity
  generatedAt: number
  dataAsOf: number
  dataVersion: number
  messageCount: number
  threadCount: number
  truncated: boolean
  degraded: boolean
  hints: string[]
  byDomain?: boolean
  sortBy?: 'messages' | 'unreplied'
  timeline?: AggregationTimeBucket[]
  senders?: AggregationSenderRow[]
  topics?: AggregationTopicDto[]
  insights?: AgentInsightDto[]
  summary?: string
}

export type InsightType = 'risk' | 'follow_up' | 'next_action' | 'rule_suggestion'
export type InsightPriority = 'high' | 'medium' | 'low'
export type InsightSource = 'rule' | 'model'
export type InsightStatus = 'open' | 'accepted' | 'dismissed' | 'ignored' | 'useful' | 'useless'

export interface AgentInsightDto {
  id: string
  sessionId: string | null
  reportId: string | null
  type: InsightType
  title: string
  detail: string
  priority: InsightPriority
  citations: AgentCitation[]
  confidence: number | null
  source: InsightSource
  status: InsightStatus
  createdAt: number
}

export interface AgentSessionDto {
  id: string
  title: string
  scope: AgentScope
  pinned: boolean
  createdAt: number
  updatedAt: number
  lastMessageAt: number | null
  model: string | null
}

export interface AgentPreviewItem {
  id: string
  subject: string
  from: string
  sentAt: number
}

export type AgentActionType =
  | 'apply_label'
  | 'remove_label'
  | 'move_messages'
  | 'mark_messages'
  | 'delete_to_trash'
  | 'create_todo'

export type AgentActionStatus =
  | 'proposed'
  | 'confirmed'
  | 'cancelled'
  | 'expired'
  | 'executing'
  | 'executed'
  | 'partial_failed'
  | 'failed'
  | 'undone'

export interface AgentActionFailure {
  messageId: string
  error: string
}

export interface AgentActionTarget {
  messageIds?: string[]
  accountIds?: string[]
  folderId?: string
  labelName?: string
  flag?: 'seen' | 'unseen' | 'flagged' | 'unflagged'
  value?: boolean
  todo?: {
    title: string
    dueAt?: number | null
    priority?: 'high' | 'medium' | 'low'
    note?: string
  }
}

export interface AgentActionDto {
  id: string
  sessionId: string | null
  messageId: string | null
  actionType: AgentActionType
  target: AgentActionTarget
  payload: Record<string, unknown>
  affectedCount: number
  status: AgentActionStatus
  result: {
    successCount: number
    failedCount: number
    failures: AgentActionFailure[]
  } | null
  preview: AgentPreviewItem[]
  accounts: Array<{ id: string; email: string; displayName: string }>
  riskHint: string
  expiresAt: number
  confirmedAt: number | null
  executedAt: number | null
  createdAt: number
}

export interface AgentToolCallRecord {
  id: string
  name: string
  argsPreview: string
  resultSummary: string
  status: 'running' | 'done' | 'error'
  durationMs?: number
  scopeError?: boolean
}

export type AgentMessageStatus = 'streaming' | 'done' | 'interrupted' | 'failed'

export interface AgentMessageDto {
  id: string
  sessionId: string
  role: 'user' | 'assistant' | 'tool' | 'system'
  content: string
  contentJson: string | null
  toolCalls: AgentToolCallRecord[]
  toolCallId: string | null
  status: AgentMessageStatus
  tokensIn: number
  tokensOut: number
  reasoningTokens: number
  reasoningText: string | null
  thinkingEnabled: boolean
  thinkingDepth: AiThinkingDepth | null
  model: string | null
  providerName: string | null
  citations: AgentCitation[]
  createdAt: number
}

export interface AgentUsageDto {
  tokensIn: number
  tokensOut: number
  reasoningTokens: number
  model: string | null
  providerName: string | null
}

export type AgentEvent =
  | { type: 'session'; session: AgentSessionDto }
  | { type: 'user_message'; sessionId: string; message: AgentMessageDto }
  | { type: 'thinking_delta'; sessionId: string; delta: string }
  | { type: 'thinking_done'; sessionId: string; durationMs: number; reasoningTokens: number; reasoningText?: string }
  | { type: 'delta'; sessionId: string; delta: string }
  | { type: 'tool'; sessionId: string; tool: AgentToolCallRecord }
  | { type: 'actionCard'; sessionId: string; action: AgentActionDto }
  | { type: 'actionResult'; sessionId: string; action: AgentActionDto }
  | { type: 'insight'; sessionId: string; insights: AgentInsightDto[] }
  | { type: 'dataUpdated'; sessionId: string; dataVersion: number }
  | { type: 'usage'; sessionId: string; usage: AgentUsageDto }
  | { type: 'done'; sessionId: string; message: AgentMessageDto; session?: AgentSessionDto }
  | { type: 'error'; sessionId: string; messageId?: string; code: string; message: string; retryable?: boolean }
  | { type: 'interrupted'; sessionId: string; messageId?: string }

export interface AgentSessionDetail {
  session: AgentSessionDto
  messages: AgentMessageDto[]
  actions: AgentActionDto[]
  insights: AgentInsightDto[]
}

export interface AgentSendInput {
  sessionId?: string
  text: string
  scope?: AgentScope
  citedMessageIds?: string[]
  thinking?: { enabled?: boolean; depth?: AiThinkingDepth }
}

export interface AgentSendResponse {
  sessionId: string
  userMessageId: string
  assistantMessageId: string
}

export interface AgentConfirmActionInput {
  actionId: string
  decision: 'confirm' | 'cancel'
  skipFutureLabelConfirm?: boolean
}

export type ReportType = 'daily' | 'weekly' | 'event'
export type ReportStatus = 'streaming' | 'done' | 'partial' | 'failed'

export interface ReportLine {
  text: string
  citations: AgentCitation[]
}

export interface ReportSection {
  heading: string
  items: ReportLine[]
  contentMarkdown: string
}

export interface ReportDto {
  id: string
  type: ReportType
  typeLabel: string
  title: string
  scope: AgentScope
  range: { from: number; to: number }
  scopeDescription: string
  sections: ReportSection[]
  contentMarkdown: string
  outline: Array<{ heading: string; keyPoints: string[] }>
  citations: AgentCitation[]
  insights: AgentInsightDto[]
  insightIds: string[]
  model: string | null
  providerName: string | null
  thinkingEnabled: boolean
  thinkingDepth: string | null
  sourceCount: number
  status: ReportStatus
  citationsStale: boolean
  missingCitationIds: string[]
  warnings: string[]
  createdAt: number
  updatedAt: number
}

export interface ReportGenerateInput {
  type: ReportType
  scope?: AgentScope
  range?: { from?: number | null; to?: number | null }
  topicIds?: string[]
  title?: string
  thinking?: { enabled?: boolean; depth?: AiThinkingDepth }
  includeModel?: boolean
}

export interface InsightActionInput {
  insightId: string
  action: 'create_todo' | 'draft' | 'rule_draft' | 'ignore' | 'useful' | 'useless' | 'confirm_todo'
  payload?: Record<string, unknown>
  confirm?: boolean
}

export interface InsightActionResult {
  insight: AgentInsightDto
  action: string
  todo?: { id: string; title: string }
  actionProposal?: AgentActionDto
  draftPreview?: { subject: string; bodyText: string; threadId?: string }
  ruleDraft?: { name: string; conditions: Array<{ field: string; operator: string; value: string }>; actions: Array<{ type: string; value: string }>; enabled: false }
}

export interface AggregationQueryInput {
  dimension: AggregationDimension
  scope?: AgentScope
  range?: { from?: number | null; to?: number | null }
  granularity?: AggregationGranularity
  sortBy?: 'messages' | 'unreplied'
  byDomain?: boolean
  includeModel?: boolean
}

export interface TopicMutationInput {
  topicId?: string
  title?: string
  threadId?: string
  messageId?: string
  targetTopicId?: string
  sourceTopicId?: string
  topicIds?: string[]
}

export interface AggregateExportResult {
  markdown: string
  filename: string
}

export interface ReportExportResult {
  markdown: string
  filename: string
  reportId: string
}
