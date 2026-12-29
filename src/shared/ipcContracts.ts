import type { IpcChannel } from './ipcChannels'
import type { ConnectivityResult } from '../main/adapters/connectivity'
import type { SearchItem, SearchResult } from '../main/services/SearchService'
import type { SingleSummaryResult, ThreadSummaryResult } from '../main/services/ai/summaryService'
import type { GenerateReplyResult, RewriteSelectionResult } from '../main/services/ai/draftService'
import type {
  AiAvailabilityDto,
  AiListModelsResult,
  AiProviderDto,
  AiSettingsDto,
  AiSupportsThinking,
  AiTaskRouteDto,
  AiTaskRoutesResponse,
  AiTaskType,
  AiTestConnectionResult,
  AiUsageExportResult,
  AiUsageSummary,
} from './aiContracts'

import type { UpdateCheckResult, UpdateDownloadResult } from './updateContracts'
import type {
  BackupCreateResponse,
  BackupInspectResponse,
  BackupRestartResponse,
  BackupRestoreResponse,
} from './backupContracts'
import type { DiagnosticsClearResult, DiagnosticsExportResponse } from './diagnosticsContracts'
import type { FeedbackEntryDto, FeedbackExportDto } from './feedbackContracts'

export type { ConnectivityResult, SearchItem, SearchResult }
export type * from './aiContracts'
export type * from './agentContracts'
export type * from './updateContracts'
export type * from './backupContracts'
export type * from './diagnosticsContracts'
export type * from './feedbackContracts'

export type IpcErrorCode =
  | 'NOT_AVAILABLE'
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'CONFLICT'
  | 'INTERNAL_ERROR'
  | 'VAULT_UNAVAILABLE'
  | 'OUT_OF_SCOPE'
  | 'NO_AI_CONFIG'
  | 'NO_SOURCE'
  | 'INPUT_TOO_LARGE'
  | 'REPORT_LIMIT'
  | 'ACTION_EXPIRED'
  | 'FORBIDDEN_ACTION'
  | 'INVALID_STATE'
  | 'TOO_MANY_TARGETS'
  | 'SAME_TOPIC'
  | 'QUERY_TIMEOUT'
  | 'UNKNOWN'

export interface IpcFailure {
  ok: false
  code: IpcErrorCode
  message?: string
}

export type IpcResult<T extends object = object> = ({ ok: true } & T) | IpcFailure

export interface MailAddressDto {
  name: string
  email: string
}

export interface AttachmentDto {
  id: string
  name: string
  sizeBytes: number
  contentType: string | null
  state: string
  textStatus: string
}

export interface AttachmentPreviewTextResult {
  status: 'done' | 'skipped' | 'failed'
  extractor: string
  text: string
  truncated: boolean
  message: string | null
  reason: string | null
}

export interface MessageLabelDto {
  name: string
  source: string
}

export type MessageImportance = 'high' | 'medium' | 'low'

export interface MessageDto {
  id: string
  accountId: string
  folderId: string
  threadId: string
  from: MailAddressDto
  to: MailAddressDto[]
  cc: MailAddressDto[]
  subject: string
  snippet: string
  bodyHtml: string | null
  bodyText: string | null
  sentAt: number
  receivedAt: number
  unread: boolean
  starred: boolean
  answered: boolean
  important: MessageImportance
  labels: MessageLabelDto[]
  attachments: AttachmentDto[]
  hasAttachments: boolean
  threadCount: number
  aiCategory: string | null
  aiSummaryJson: string | null
}

export interface AccountDto {
  id: string
  type: string
  email: string
  displayName: string | null
  providerPreset: string | null
  imapHost: string | null
  imapPort: number | null
  imapSecurity: string | null
  smtpHost: string | null
  smtpPort: number | null
  smtpSecurity: string | null
  pop3Host: string | null
  pop3Port: number | null
  pop3Security: string | null
  pop3Retention: string | null
  pop3RetentionDays: number | null
  authType: string
  username: string | null
  oauthProvider: string | null
  oauthTenant: string | null
  status: string
  lastSyncAt: number | null
  lastError: string | null
  syncingProgress: string | null
  isDefault: boolean
  enabled: boolean
  color: string | null
  hasSecret: boolean
  createdAt: number
  updatedAt: number
}

export interface AccountEndpointInput {
  host: string
  port: number
  security: 'ssl' | 'starttls' | 'none'
}

export interface AccountSaveInput {
  id?: string
  type: 'imap' | 'pop3' | 'graph'
  email: string
  displayName?: string
  providerPreset?: string
  imap?: AccountEndpointInput | null
  smtp?: AccountEndpointInput | null
  pop3?: AccountEndpointInput | null
  pop3Retention?: string
  pop3RetentionDays?: number
  authType: 'password' | 'oauth2'
  username?: string
  password?: string
  oauthProvider?: string
  oauthTenant?: string
  isDefault?: boolean
  color?: string
}

export interface AccountTestRequest {
  protocol: 'imap' | 'smtp' | 'pop3'
  host: string
  port: number
  security: 'ssl' | 'starttls' | 'none'
  username: string
  password: string
}

export type SmartView = 'all' | 'unread' | 'starred' | 'important' | 'action' | 'attachment'

export interface ListMessagesRequest {
  accountId?: string
  folderId?: string
  smartView?: SmartView
  label?: string
  query?: string
  sort?: 'time' | 'sender' | 'subject'
  order?: 'asc' | 'desc'
  limit?: number
  cursor?: string | null
}

export interface ListMessagesResponse {
  items: MessageDto[]
  total: number
  nextCursor: string | null
}

export interface FolderDto {
  id: string
  accountId: string
  name: string
  role: string
  parentId?: string | null
  unreadCount: number
  totalCount: number
}

export type FolderActionRequest =
  | { action: 'create'; accountId: string; parentFolderId: string; name: string }
  | { action: 'rename'; folderId: string; name: string }
  | { action: 'delete' | 'empty' | 'markSeen'; folderId: string }

export interface FolderActionResponse {
  folder?: FolderDto
  deletedFolderIds?: string[]
  affectedMessages?: number
  affected?: number
  mode?: 'trash' | 'purge'
}

export interface ListFoldersRequest {
  accountId?: string
}

export interface ListFoldersResponse {
  folders: FolderDto[]
}

export interface GetThreadRequest {
  messageId: string
}

export interface GetThreadResponse {
  threadId: string
  messages: MessageDto[]
}

export interface FetchBodyRequest {
  messageId: string
  folderId?: string
}

export interface FetchBodyResponse {
  bodyHtml: string | null
  bodyText: string | null
}

export type MailActionType = 'seen' | 'flagged' | 'move' | 'copy' | 'delete' | 'purge' | 'restore'

export interface ApplyActionRequest {
  messageId: string
  action: MailActionType
  value?: boolean
  folderId?: string
}

export interface ApplyActionResponse {
  opId: number
  messageId?: string
  affected?: number
}

export interface LabelRequest {
  messageIds: string[]
  labelName: string
  value?: boolean
}

export interface LabelResponse {
  updated: number
  failed: number
}

export interface PrintEmailRequest {
  subject: string
  from?: string
  to?: string
  dateText?: string
  html?: string
  text?: string
}

export interface PrintEmailResponse {
  printed: boolean
}

/** 通过 .eml 文件关联打开时，主进程解析后推送给渲染进程的内容 */
export interface EmlOpenPayload {
  filePath: string
  subject: string
  from: string
  to: string
  dateText: string
  text: string
  html: string
  truncated: boolean
}

export type SendState = 'draft' | 'scheduled' | 'queued' | 'sending' | 'retry_wait' | 'failed' | 'maybe_sent' | 'sent'

export interface SendQueueDraft {
  subject: string
  bodyText: string
  bodyHtml?: string
  to: string[]
  cc: string[]
  bcc?: string[]
  signatureId?: string
  attachments?: Array<{ filename: string; size?: number; stagedId?: string; contentType?: string }>
}

export interface SendQueueRequest {
  accountId: string
  draft: SendQueueDraft
  scheduledAt?: number
  // 幂等令牌：同一写信会话 + 同一内容重复提交时复用既有发送记录，不会二次投递
  clientToken?: string
  // 来源草稿 id：发送成功后该草稿置为已发送
  draftId?: string
}

export interface SendQueueResponse {
  id: string
  state: SendState
  error?: string
  messageId?: string
  remoteDraftCleanupFailed?: boolean
  remoteDraftCleanupError?: string
}

export interface AccountSyncRequest {
  accountId?: string
}

export interface AccountSyncResultDto {
  accountId: string
  email: string
  protocol: string
  status: 'ok' | 'auth_failed' | 'offline' | 'error'
  added: number
  error?: string
}

export interface AccountSyncResponse {
  results: AccountSyncResultDto[]
  totalAdded: number
  succeeded: number
  failed: number
}

// 同步告警：本地操作未能回写服务端（或回写通道本身失败）时推送，避免同类失败无感知
export interface SyncWarningEvent {
  accountId: string
  email: string
  kind: 'flush_error' | 'ops_failed'
  count: number
  message: string
  at: number
}

export interface SendRetryRequest {
  id: string
  // 人工确认后重新发送「可能已发出」的邮件（仅由用户显式二次确认触发，绝不自动）
  force?: boolean
}

export interface SendCancelRequest {
  id: string
}

export interface SendConfirmRequest {
  id: string
}

export interface OutboxListRequest {
  accountId?: string
  // 是否附带已发送记录（默认只看待发送/发送中/失败等未终结项）
  includeDone?: boolean
}

export interface OutboxItemDto {
  id: string
  accountId: string
  accountEmail: string
  subject: string
  to: string[]
  state: SendState
  attempts: number
  nextAttemptAt: number | null
  scheduledAt: number | null
  lastError: string | null
  errorCategory: string | null
  sentAppendFailed: boolean
  createdAt: number
  updatedAt: number
}

export interface SearchRequest {
  query: string
  mode?: 'keyword' | 'semantic'
  accountId?: string
  folderId?: string
  label?: string
  unreadOnly?: boolean
  attachmentOnly?: boolean
  starredOnly?: boolean
  from?: number
  to?: number
  limit?: number
}

export interface SettingsGetRequest {
  key: string
}

export interface SettingsGetResponse {
  value: unknown
}

export interface SettingsSetRequest {
  key: string
  value: unknown
}

// 账号数据管理：列表行、分页、审计与批量操作结果
export interface AccountDataRowDto {
  id: string
  email: string
  displayName: string | null
  type: string
  status: string
  enabled: boolean
  isDefault: boolean
  color: string | null
  lastSyncAt: number | null
  lastError: string | null
  createdAt: number
  messageCount: number
  unreadCount: number
  threadCount: number
  folderCount: number
  sizeBytes: number
}

export interface AccountDataPageDto {
  items: AccountDataRowDto[]
  total: number
  page: number
  pageSize: number
}

export interface AccountDeleteResultDto {
  accountId: string
  email: string
  purged: Record<string, number>
}

export interface AccountBatchFailureDto {
  accountId: string
  code: string
  message: string
}

export interface AccountBatchDeleteResultDto {
  succeeded: AccountDeleteResultDto[]
  failed: AccountBatchFailureDto[]
}

export interface AccountBatchUpdateResultDto {
  succeeded: AccountDataRowDto[]
  failed: AccountBatchFailureDto[]
}

export interface AccountAuditRowDto {
  id: number
  accountId: string | null
  accountEmail: string | null
  action: string
  detail: Record<string, unknown>
  actor: string
  result: 'success' | 'failed'
  errorMessage: string | null
  createdAt: number
}

export interface AccountAuditPageDto {
  items: AccountAuditRowDto[]
  total: number
  page: number
  pageSize: number
}

export interface AccountExportResultDto {
  filename: string
  content: string
  rows: number
}

// 本地存储与索引的真实统计（用于设置页/搜索页展示，替代写死的示例数值）
export interface StorageStatsDto {
  mailDbBytes: number
  attachmentsBytes: number
  indexBytes: number
  messageCount: number
  indexedCount: number
  folderCount: number
}

export interface DraftDto {
  id: string
  accountId: string
  subject: string
  to: string[]
  cc: string[]
  bcc: string[]
  bodyText: string
  bodyHtml: string | null
  signatureId: string | null
  attachments: Array<{ id: string; name: string; sizeBytes: number }>
  updatedAt: number
}

export interface TodoItemDto {
  id: string
  title: string
  dueAt: number | null
  priority: 'high' | 'medium' | 'low'
  status: 'open' | 'done'
  note: string | null
  sourceMessageId: string | null
  sourceSubject: string | null
  createdAt: number
  updatedAt: number
}

export interface IpcResponseMap {
  'accounts:list': IpcResult<{ accounts: AccountDto[] }>
  'accounts:save': IpcResult<{ account: AccountDto }>
  'accounts:test': IpcResult<{ result: ConnectivityResult }>
  'accounts:sync': IpcResult<AccountSyncResponse>
  'accounts:oauthStart': IpcResult<{ authUrl: string }>
  'accounts:delete': IpcResult<AccountDeleteResultDto>
  'accounts:batchDelete': IpcResult<AccountBatchDeleteResultDto>
  'accounts:update': IpcResult<{ account: AccountDataRowDto }>
  'accounts:batchUpdate': IpcResult<AccountBatchUpdateResultDto>
  'accounts:data': IpcResult<AccountDataPageDto>
  'accounts:export': IpcResult<AccountExportResultDto>
  'accounts:audit': IpcResult<AccountAuditPageDto>
  'mail:listMessages': IpcResult<ListMessagesResponse>
  'mail:listFolders': IpcResult<ListFoldersResponse>
  'mail:folderAction': IpcResult<FolderActionResponse>
  'mail:getThread': IpcResult<GetThreadResponse>
  'mail:fetchBody': IpcResult<FetchBodyResponse>
  'mail:downloadAttachment': IpcResult<{
    attachment: { name: string; contentType: string; size: number; contentBase64: string }
  }>
  'mail:previewAttachmentText': IpcResult<{ result: AttachmentPreviewTextResult }>
  'mail:applyAction': IpcResult<ApplyActionResponse>
  'mail:label': IpcResult<LabelResponse>
  'mail:print': IpcResult<PrintEmailResponse>
  'eml:current': EmlOpenPayload | null
  'send:queue': IpcResult<SendQueueResponse>
  'send:retry': IpcResult<{ state: SendState; error?: string }>
  'send:cancel': IpcResult<{ state: SendState }>
  'send:confirm': IpcResult<{ state: SendState }>
  'outbox:list': IpcResult<{ items: OutboxItemDto[] }>
  'drafts:save': IpcResult<{ draft: DraftDto; remoteSynced?: boolean; remoteError?: string }>
  'drafts:list': IpcResult<{ drafts: DraftDto[] }>
  'compose:pickAttachments': IpcResult<{
    attachments: Array<{ id: string; name: string; sizeBytes: number }>
  }>
  'compose:discardAttachments': IpcResult<{ removed: number }>
  'drafts:delete': IpcResult<{
    deleted: boolean
    remoteCleanupFailed?: boolean
    remoteCleanupError?: string
  }>
  'search:query': IpcResult<SearchResult>
  'search:semantic': IpcResult<SearchResult>
  'ai:test': IpcResult<AiAvailabilityDto>
  'ai:usage': IpcResult<{ summary: AiUsageSummary }>
  'ai:usage:export': IpcResult<AiUsageExportResult>
  'ai:providers:list': IpcResult<{ providers: AiProviderDto[] }>
  'ai:providers:save': IpcResult<{ provider: AiProviderDto }>
  'ai:providers:delete': IpcResult<{ deletedId: string; revertedRoutes: AiTaskType[] }>
  'ai:providers:test': IpcResult<{ result: AiTestConnectionResult; supportsThinking?: AiSupportsThinking; provider?: AiProviderDto }>
  'ai:providers:models': IpcResult<AiListModelsResult>
  'ai:routes:get': IpcResult<AiTaskRoutesResponse>
  'ai:routes:set': IpcResult<{ route: AiTaskRouteDto }>
  'ai:settings:get': IpcResult<{ settings: AiSettingsDto }>
  'ai:settings:set': IpcResult<{ settings: AiSettingsDto }>
  'ai:mail:summary': IpcResult<{ result: SingleSummaryResult | ThreadSummaryResult }>
  'ai:mail:rewrite': IpcResult<{ result: RewriteSelectionResult }>
  'ai:mail:draftReply': IpcResult<{ result: GenerateReplyResult }>
  'agent:sessions': IpcResult<{ sessions: import('./agentContracts').AgentSessionDto[] }>
  'agent:session:get': IpcResult<import('./agentContracts').AgentSessionDetail>
  'agent:session:update': IpcResult<{ session: import('./agentContracts').AgentSessionDto }>
  'agent:session:delete': IpcResult<{ deleted: boolean }>
  'agent:sessions:clear': IpcResult<{ cleared: number }>
  'agent:send': IpcResult<import('./agentContracts').AgentSendResponse>
  'agent:stop': IpcResult<{ stopped: boolean }>
  'agent:confirmAction': IpcResult<{ accepted: boolean; action?: import('./agentContracts').AgentActionDto }>
  'agent:action:retry': IpcResult<{ action: import('./agentContracts').AgentActionDto }>
  'insights:list': IpcResult<{ insights: import('./agentContracts').AgentInsightDto[] }>
  'insights:action': IpcResult<import('./agentContracts').InsightActionResult>
  'aggregate:query': IpcResult<import('./agentContracts').AggregationResult>
  'aggregate:export': IpcResult<import('./agentContracts').AggregateExportResult>
  'aggregate:topic:create': IpcResult<{ topic: import('./agentContracts').AggregationTopicDto }>
  'aggregate:topic:rename': IpcResult<{ topic: import('./agentContracts').AggregationTopicDto }>
  'aggregate:topic:delete': IpcResult<{ deleted: boolean }>
  'aggregate:topic:merge': IpcResult<{ topic: import('./agentContracts').AggregationTopicDto }>
  'aggregate:topic:move': IpcResult<{ topic: import('./agentContracts').AggregationTopicDto }>
  'reports:list': IpcResult<import('./agentContracts').QueryEnvelope<import('./agentContracts').ReportDto[]>>
  'reports:get': IpcResult<{ report: import('./agentContracts').ReportDto }>
  'reports:generate': IpcResult<{ report: import('./agentContracts').ReportDto }>
  'reports:delete': IpcResult<{ deleted: boolean }>
  'reports:export': IpcResult<import('./agentContracts').ReportExportResult>
  'rules:list': IpcResult<{ rules: import('./p6Contracts').RuleDto[]; sampleCount: number }>
  'rules:save': IpcResult<{ rule: import('./p6Contracts').RuleDto }>
  'rules:delete': IpcResult<{ deleted: boolean }>
  'rules:reorder': IpcResult<{ rules: import('./p6Contracts').RuleDto[] }>
  'rules:previewRun': IpcResult<import('./p6Contracts').RuleRunPreview>
  'rules:runExisting': IpcResult<import('./p6Contracts').RuleRunResult>
  'rules:runCancel': IpcResult<{ cancelled: boolean }>
  'rules:hits': IpcResult<{ hits: import('./p6Contracts').RuleHitDto[] }>
  'rules:clearHits': IpcResult<{ cleared: number }>
  'rules:clearSamples': IpcResult<{ cleared: number }>
  'contacts:list': IpcResult<import('./p6Contracts').ContactsListResult>
  'contacts:save': IpcResult<{ contact: import('./p6Contracts').ContactDto }>
  'contacts:delete': IpcResult<{ deleted: boolean }>
  'contacts:groups:save': IpcResult<{ group: import('./p6Contracts').ContactGroupDto; groups: import('./p6Contracts').ContactGroupDto[] }>
  'contacts:groups:delete': IpcResult<{ deleted: boolean; groups: import('./p6Contracts').ContactGroupDto[] }>
  'contacts:importPreview': IpcResult<import('./p6Contracts').ContactImportPreview>
  'contacts:import': IpcResult<{ result: import('./p6Contracts').ContactImportResult }>
  'contacts:export': IpcResult<{ export: import('./p6Contracts').ContactExportResult }>
  'contacts:collect': IpcResult<{ result: import('./p6Contracts').ContactAutoCollectResult }>
  'calendar:list': IpcResult<{ calendars: import('./p6Contracts').CalendarDto[] }>
  'calendar:save': IpcResult<{ calendar: import('./p6Contracts').CalendarDto; calendars: import('./p6Contracts').CalendarDto[] }>
  'calendar:delete': IpcResult<{ deleted: boolean; calendars: import('./p6Contracts').CalendarDto[] }>
  'calendar:ranges': IpcResult<{ occurrences: import('./p6Contracts').CalendarOccurrence[] }>
  'calendar:events:save': IpcResult<{ event: import('./p6Contracts').CalendarEventDto }>
  'calendar:events:delete': IpcResult<{ deleted: boolean }>
  'calendar:icsPreview': IpcResult<import('./p6Contracts').IcsParseResult>
  'calendar:icsApply': IpcResult<{ result: import('./p6Contracts').IcsApplyResult }>
  'calendar:reminders': IpcResult<{ reminders: import('./p6Contracts').CalendarReminder[] }>
  'todos:list': IpcResult<{ todos: TodoItemDto[] }>
  'todos:create': IpcResult<{ todo: TodoItemDto }>
  'todos:update': IpcResult<{ todo: TodoItemDto }>
  'todos:delete': IpcResult<{ deleted: boolean }>
  'settings:get': IpcResult<SettingsGetResponse>
  'settings:set': IpcResult
  'feedback:submit': IpcResult<{ entry: FeedbackEntryDto }>
  'feedback:list': IpcResult<{ entries: FeedbackEntryDto[] }>
  'feedback:delete': IpcResult<{ deleted: boolean }>
  'feedback:export': IpcResult<FeedbackExportDto>
  'backup:create': IpcResult<BackupCreateResponse>
  'backup:inspect': IpcResult<BackupInspectResponse>
  'backup:restore': IpcResult<BackupRestoreResponse>
  'backup:restart': IpcResult<BackupRestartResponse>
  'data:clearAttachmentCache': IpcResult<{ clearedTexts: number }>
  'data:clearCredentials': IpcResult<{ secretsCleared: number; accountsMarked: number; aiProvidersMarked: number }>
  'data:clearAll': IpcResult<{ restartRequired: true }>
  'diagnostics:openLogs': IpcResult<{ opened: true }>
  'diagnostics:export': IpcResult<DiagnosticsExportResponse>
  'diagnostics:clearLogs': IpcResult<DiagnosticsClearResult>
  'app:notify': IpcResult
  'app:openExternal': IpcResult
  'app:thirdPartyNotices': IpcResult<{ content: string }>
  'app:restart': IpcResult<{ restarting: boolean }>
  'app:storage:stats': IpcResult<StorageStatsDto>
  'app:update:check': IpcResult<{ result: UpdateCheckResult }>
  'app:update:download': IpcResult<{ result: UpdateDownloadResult }>
  'app:update:openDownloaded': IpcResult<{ opened: boolean }>
}

export type IpcHandlers = {
  [K in IpcChannel]: (payload?: unknown) => Promise<IpcResponseMap[K]>
}

export const notAvailable = (message = '该功能将在后续版本提供'): IpcFailure => ({
  ok: false,
  code: 'NOT_AVAILABLE',
  message,
})
