import { randomUUID } from 'node:crypto'
import { promises as fsPromises, statSync } from 'node:fs'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { z } from 'zod'
import { IPC_CHANNELS } from '../../shared/ipcChannels'
import {
  notAvailable,
  type AccountDto,
  type AccountEndpointInput,
  type AccountSyncResultDto,
  type AttachmentDto,
  type DraftDto,
  type EmlOpenPayload,
  type IpcFailure,
  type IpcHandlers,
  type IpcResult,
  type MailAddressDto,
  type MessageDto,
  type MessageImportance,
  type PrintEmailRequest,
  type PrintEmailResponse,
  type SendState,
  type SyncWarningEvent,
} from '../../shared/ipcContracts'
import type { ConnectivityResult } from '../adapters/connectivity'
import { ImapAdapter, MAX_RAW_MESSAGE_BYTES, type ImapAdapterConfig } from '../adapters/imap/ImapAdapter'
import { Pop3Client, type Pop3ClientLike, type Pop3ClientOptions } from '../adapters/pop3/Pop3Client'
import { SmtpSender, type SmtpSenderConfig, type SmtpTransportLike } from '../adapters/smtp/SmtpSender'
import { buildRawMimeMessage } from '../services/send/mime'
import { runParseInWorker } from '../workers/parse/parseWorkerRunner'
import type { MailWriteService } from '../services/data-access/MailWriteService'
import type { OutboxService } from '../services/send/OutboxService'
import { OutboxService as OutboxServiceImpl, parseOutboxDraft, type OutboxDraft, type OutboxRow, type OutboxSendDeps } from '../services/send/OutboxService'
import { OutboxScheduler, type OutboxSchedulerOptions } from '../services/send/OutboxScheduler'
import { SyncService, type SyncAdapterLike } from '../services/sync/SyncService'
import { Pop3SyncService } from '../services/sync/Pop3SyncService'
import { refreshThread, resolveThread } from '../services/sync/ThreadResolver'
import type { PendingOpsService } from '../services/sync/PendingOpsService'
import { PendingOpsService as PendingOpsServiceImpl } from '../services/sync/PendingOpsService'
import type { MoveOutcome, RemoteOpTarget } from '../services/sync/PendingOpsService'
import { PendingOpsSyncTrigger } from '../services/sync/PendingOpsSyncTrigger'
import {
  BackgroundSyncScheduler,
  type BackgroundSyncSchedulerOptions,
} from '../services/sync/BackgroundSyncScheduler'
import type { SyncLogEntry } from '../services/sync/SyncLog'
import { MailWriteService as MailWriteServiceImpl, toAttachmentMetadata } from '../services/data-access/MailWriteService'
import { SearchService } from '../services/SearchService'
import { BackupService, BackupServiceError, hasPendingRestore } from '../services/backup/BackupService'
import { DataClearService, hasPendingDataClear } from '../services/backup/DataClearService'
import { DiagnosticsService } from '../services/diagnostics/DiagnosticsService'
import { FeedbackService, FEEDBACK_LIST_MAX } from '../services/feedback/FeedbackService'
import type { VaultService } from '../security/vault'
import type { MailCredentials } from '../adapters/connectivity'
import { ProviderService, ProviderServiceError } from '../services/ai/providerService'
import { LabelService } from '../services/ai/labelService'
import { SemanticSearchService } from '../services/ai/semanticSearch'
import { UsageService } from '../services/ai/usageService'
import {
  AttachmentExtractService,
  MAX_ATTACHMENT_INPUT_BYTES,
  type AttachmentTextResult,
} from '../services/ai/attachmentExtract'
import { runExtractInWorker } from '../services/ai/extractWorkerRunner'
import type { AiSettingKey } from '../../shared/aiContracts'
import {
  FEEDBACK_CATEGORIES,
  FEEDBACK_DETAIL_MAX,
  FEEDBACK_MODULES,
  FEEDBACK_SEVERITIES,
  FEEDBACK_TITLE_MAX,
} from '../../shared/feedbackContracts'
import type {
  AgentEvent,
  AgentScope,
  AggregationQueryInput,
  AggregationResult,
  InsightActionInput,
  ReportGenerateInput,
  ReportType,
} from '../../shared/agentContracts'
import { QueryService } from '../services/data-access/QueryService'
import { MailOpsService } from '../services/agent/MailOpsService'
import { AgentActionService } from '../services/agent/AgentActionService'
import {
  ToolRegistry,
  type DraftToolService,
  type ReportToolService,
  type SummaryToolService,
} from '../services/agent/ToolRegistry'
import { AgentRuntime } from '../services/agent/AgentRuntime'
import { InsightService } from '../services/InsightService'
import { AggregationService } from '../services/AggregationService'
import { ReportService } from '../services/ReportService'
import { DraftService } from '../services/ai/draftService'
import { SummaryService } from '../services/ai/summaryService'
import { RuleError } from '../services/rules/RuleEngine'
import { RuleService } from '../services/rules/RuleService'
import { ContactError, ContactsService } from '../services/contacts/ContactsService'
import { CalendarError, CalendarService } from '../services/calendar/CalendarService'
import {
  CalendarReminderScheduler,
  type CalendarReminderSchedulerOptions,
} from '../services/calendar/CalendarReminderScheduler'
import type { CalendarReminder, RuleRunEvent } from '../../shared/p6Contracts'
import { normalizeExternalHttpUrl } from '../externalLinks'
import { MailContextMenuService } from '../services/mail/MailContextMenuService'
import { AccountManagementError, AccountManagementService } from '../services/accounts/AccountManagementService'
import type { UpdateCheckResult, UpdateDownloadRequest, UpdateDownloadResult } from '../../shared/updateContracts'
import { normalizeSignatures, SIGNATURES_SETTING_KEY } from '../../shared/composeLibrary'

export interface ConnectivityTesterLike {
  testImap(creds: MailCredentials): Promise<ConnectivityResult>
  testSmtp(creds: MailCredentials): Promise<ConnectivityResult>
  testPop3(creds: MailCredentials): Promise<ConnectivityResult>
}

export interface ImapSyncClientLike extends SyncAdapterLike {
  fetchRawBody(folder: string, uid: number): Promise<{ raw: Buffer; oversized: boolean }>
  logout(): Promise<void>
  // 可选：云端写回能力，缺失时仅保留本地变更与排队操作
  markSeen?(target: RemoteOpTarget, seen: boolean): Promise<void>
  markFlagged?(target: RemoteOpTarget, flagged: boolean): Promise<void>
  moveMessage?(target: RemoteOpTarget, destination: string): Promise<MoveOutcome | void>
  deleteMessage?(target: RemoteOpTarget, trashFolder: string): Promise<MoveOutcome | void>
  resolveMovedUid?(folderRemotePath: string, messageId: string): Promise<number | null>
  purgeMessage?(target: RemoteOpTarget): Promise<void>
  createFolder?(folderPath: string): Promise<void>
  renameFolder?(folderPath: string, newPath: string): Promise<void>
  deleteFolder?(folderPath: string): Promise<void>
  appendMessage?(folderPath: string, raw: Buffer, flags?: string[], date?: Date): Promise<{ uid?: number; uidValidity?: number }>
}

export interface IpcHandlerDeps {
  vault?: VaultService
  connectivity?: ConnectivityTesterLike
  createImapAdapter?: (config: ImapAdapterConfig) => ImapSyncClientLike
  createPop3Client?: (options: Pop3ClientOptions) => Pop3ClientLike
  createSmtpTransport?: (config: SmtpSenderConfig) => SmtpTransportLike
  write?: MailWriteService
  outbox?: OutboxService
  // 传入即启用发件箱调度器（桌面端启用，单测不传以避免定时器泄漏）
  outboxScheduler?: OutboxSchedulerOptions
  // 传入即启用后台收信 / 待回写重试调度器（桌面端启用，单测不传）
  backgroundSync?: BackgroundSyncSchedulerOptions
  // 传入即启用日历提醒调度器（桌面端启用，单测不传）
  reminderScheduler?: CalendarReminderSchedulerOptions
  notifyCalendarReminder?: (reminder: CalendarReminder) => void
  pendingOps?: PendingOpsService
  search?: SearchService
  ai?: ProviderService
  usage?: UsageService
  semantic?: SemanticSearchService
  query?: QueryService
  actions?: AgentActionService
  insights?: InsightService
  aggregation?: AggregationService
  reports?: ReportService
  runtime?: AgentRuntime
  rules?: RuleService
  contacts?: ContactsService
  calendar?: CalendarService
  now?: () => number
  notify?: (input: { count?: number; from?: string; subject?: string }) => void
  emitAgentEvent?: (event: AgentEvent) => void
  emitRulesEvent?: (event: RuleRunEvent) => void
  // 同步链路日志（结构化落盘），未注入时静默
  syncLog?: (entry: SyncLogEntry) => void
  // 同步告警推送（主进程 → 渲染层）
  emitSyncWarning?: (event: SyncWarningEvent) => void
  // 客户端操作后的回写调度器（测试可注入），默认使用防抖实现
  flushTrigger?: { schedule: (accountId: string) => void }
  validateSender?: (event: unknown) => boolean
  openExternal?: (url: string) => Promise<void> | void
  readThirdPartyNotices?: () => Promise<string> | string
  printEmail?: (request: PrintEmailRequest) => Promise<PrintEmailResponse>
  takePendingEml?: () => EmlOpenPayload | null
  checkForUpdates?: () => Promise<UpdateCheckResult>
  downloadUpdate?: (request: UpdateDownloadRequest) => Promise<UpdateDownloadResult>
  openDownloadedUpdate?: (filePath: string) => Promise<{ ok: boolean; error?: string }>
  // 写信附件暂存目录与原生文件选择器（桌面端注入；未注入时附件入口明确不可用）。
  attachmentStagingDir?: string
  pickAttachmentFiles?: () => Promise<string[]>
  previewAttachmentText?: (
    input: { filename: string; contentType: string | null; content: Buffer },
    maxChars: number,
  ) => Promise<AttachmentTextResult>
  // 附件文本落库服务（测试可注入）；默认使用真实 SQLite + worker 实现。
  attachmentExtractor?: AttachmentExtractService
  // 应用自有数据根目录：备份恢复、数据清除与重启流程共用。
  appDataDir?: string
  appVersion?: string
  pickBackupSavePath?: (defaultFileName: string) => Promise<string | null>
  pickBackupOpenPath?: () => Promise<string | null>
  pickDiagnosticsSavePath?: (defaultFileName: string) => Promise<string | null>
  openLogDirectory?: () => Promise<void> | void
  relaunchApp?: () => void | Promise<void>
  // 桌面端设置生效回调（例如开机启动需要立即调用 Electron 登录项 API）
  onSettingChanged?: (key: string, value: unknown) => void
}

export interface IpcMainLike {
  handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): unknown
}

interface AccountRow {
  id: string
  type: string
  email: string
  display_name: string | null
  provider_preset: string | null
  imap_host: string | null
  imap_port: number | null
  imap_security: string | null
  smtp_host: string | null
  smtp_port: number | null
  smtp_security: string | null
  pop3_host: string | null
  pop3_port: number | null
  pop3_security: string | null
  pop3_retention: string | null
  pop3_retention_days: number | null
  auth_type: string
  username: string | null
  secret_ref: string | null
  oauth_provider: string | null
  oauth_tenant: string | null
  status: string
  last_sync_at: number | null
  last_error: string | null
  syncing_progress: string | null
  is_default: number
  enabled: number
  color: string | null
  created_at: number
  updated_at: number
}

interface MessageRow {
  id: string
  account_id: string
  folder_id: string
  thread_id: string
  uid: number | null
  message_id: string | null
  in_reply_to: string | null
  references_json: string | null
  bcc_json: string
  subject: string
  snippet: string | null
  body_html: string | null
  body_text: string | null
  from_json: string
  to_json: string
  cc_json: string
  sent_at: number
  received_at: number
  size_bytes: number
  flags: string
  importance: string | null
  attachment_names: string
  has_attachments: number
  is_header_only: number
  body_loaded: number
  degraded_flags: string
  source: string
  ai_summary_json: string | null
  ai_category_meta: string | null
  thread_count: number
}

const ok = <T extends object>(value: T): { ok: true } & T => ({ ok: true, ...value })

const validationFailure = (message: string): IpcFailure => ({ ok: false, code: 'VALIDATION_ERROR', message })
const notFoundFailure = (message: string): IpcFailure => ({ ok: false, code: 'NOT_FOUND', message })
const conflictFailure = (message: string): IpcFailure => ({ ok: false, code: 'CONFLICT', message })

function parsePayload<T extends z.ZodType>(
  schema: T,
  payload: unknown,
): { ok: true; data: z.infer<T> } | { ok: false; failure: IpcFailure } {
  const result = schema.safeParse(payload)
  if (result.success) return { ok: true, data: result.data }
  const issue = result.error.issues[0]
  const prefix = issue && issue.path.length > 0 ? `${issue.path.join('.')}: ` : ''
  return { ok: false, failure: validationFailure(`${prefix}${issue?.message ?? '参数不合法'}`) }
}

const endpointSchema = z.object({
  host: z.string().trim().min(1).max(253),
  port: z.number().int().min(1).max(65535),
  security: z.enum(['ssl', 'starttls']),
})

const emailSchema = z.string().trim().max(320).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, '邮箱格式不合法')

const accountSaveSchema = z.object({
  id: z.string().min(1).max(200).optional(),
  type: z.enum(['imap', 'pop3', 'graph']),
  email: emailSchema,
  displayName: z.string().max(100).optional(),
  providerPreset: z.string().max(50).optional(),
  imap: endpointSchema.nullish(),
  smtp: endpointSchema.nullish(),
  pop3: endpointSchema.nullish(),
  pop3Retention: z.string().max(50).optional(),
  pop3RetentionDays: z.number().int().min(1).max(3650).optional(),
  authType: z.enum(['password', 'oauth2']),
  username: z.string().max(320).optional(),
  password: z.string().max(4096).optional(),
  oauthProvider: z.string().max(50).optional(),
  oauthTenant: z.string().max(200).optional(),
  isDefault: z.boolean().optional(),
  color: z.string().max(32).optional(),
})

const accountTestSchema = z.object({
  protocol: z.enum(['imap', 'smtp', 'pop3']),
  host: z.string().trim().min(1).max(253),
  port: z.number().int().min(1).max(65535),
  security: z.enum(['ssl', 'starttls']),
  username: z.string().min(1).max(320),
  password: z.string().max(4096),
})

const accountsSyncSchema = z.object({
  accountId: z.string().min(1).max(200).optional(),
})

const accountDeleteSchema = z.object({
  accountId: z.string().min(1).max(200),
  // 二次确认：必须与待删除账号邮箱完全一致
  confirmEmail: emailSchema,
  purgeData: z.boolean().optional(),
})

const accountBatchDeleteSchema = z.object({
  accountIds: z.array(z.string().min(1).max(200)).min(1).max(50),
  // 二次确认：必须与待删除账号数量一致，避免误传整个列表
  confirmCount: z.number().int().min(1).max(50),
  purgeData: z.boolean().optional(),
})

const accountPatchSchema = z.object({
  displayName: z.string().max(100).nullish(),
  color: z.string().max(32).optional(),
  enabled: z.boolean().optional(),
  isDefault: z.boolean().optional(),
})

const accountUpdateSchema = z.object({
  accountId: z.string().min(1).max(200),
  patch: accountPatchSchema.refine((value) => Object.keys(value).length > 0, '至少需要提供一个待更新字段'),
})

const accountBatchUpdateSchema = z.object({
  accountIds: z.array(z.string().min(1).max(200)).min(1).max(50),
  patch: accountPatchSchema.refine((value) => Object.keys(value).length > 0, '至少需要提供一个待更新字段'),
})

const accountDataQuerySchema = z.object({
  page: z.number().int().min(1).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
  keyword: z.string().max(200).optional(),
  type: z.enum(['imap', 'pop3', 'graph']).optional(),
  status: z.string().max(30).optional(),
  enabled: z.boolean().optional(),
  sort: z.enum(['email', 'created_at', 'message_count', 'unread_count', 'last_sync_at']).optional(),
  order: z.enum(['asc', 'desc']).optional(),
})

const accountExportSchema = accountDataQuerySchema.omit({ page: true, pageSize: true })

const accountAuditQuerySchema = z.object({
  accountId: z.string().min(1).max(200).optional(),
  action: z.enum(['delete', 'batch_delete', 'update', 'batch_update', 'export']).optional(),
  page: z.number().int().min(1).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
})

const listMessagesSchema = z.object({
  accountId: z.string().min(1).max(200).optional(),
  folderId: z.string().min(1).max(200).optional(),
  inboxOnly: z.boolean().optional(),
  smartView: z.enum(['all', 'unread', 'starred', 'important', 'action', 'attachment']).optional(),
  label: z.string().min(1).max(100).optional(),
  query: z.string().max(500).optional(),
  sort: z.enum(['time', 'sender', 'subject']).optional(),
  order: z.enum(['asc', 'desc']).optional(),
  limit: z.number().int().min(1).max(200).optional(),
  cursor: z.string().max(1000).nullable().optional(),
})

const listFoldersSchema = z.object({ accountId: z.string().min(1).max(200).optional() })

const getThreadSchema = z.object({ messageId: z.string().min(1).max(200) })
const fetchBodySchema = z.object({
  messageId: z.string().min(1).max(200),
  folderId: z.string().max(200).optional(),
})
const downloadAttachmentSchema = z.object({
  messageId: z.string().min(1).max(200),
  attachmentId: z.string().min(1).max(300),
})

const applyActionSchema = z.object({
  messageId: z.string().min(1).max(200),
  action: z.enum(['seen', 'flagged', 'move', 'copy', 'delete', 'purge', 'restore']),
  value: z.boolean().optional(),
  folderId: z.string().min(1).max(200).optional(),
})

const labelSchema = z.object({
  messageIds: z.array(z.string().min(1).max(200)).min(1).max(200),
  labelName: z.string().trim().min(1).max(50),
  value: z.boolean().optional(),
})

const printEmailSchema = z
  .object({
    subject: z.string().max(500),
    from: z.string().max(500).optional(),
    to: z.string().max(2000).optional(),
    dateText: z.string().max(100).optional(),
    html: z.string().max(2_000_000).optional(),
    text: z.string().max(1_000_000).optional(),
  })
  .refine((value) => Boolean(value.html?.trim() || value.text?.trim()), '打印内容不能为空')

const ATTACHMENT_PREVIEW_BASE64_MAX = Math.ceil(MAX_ATTACHMENT_INPUT_BYTES / 3) * 4
const ATTACHMENT_PREVIEW_MAX_CHARS = 100_000
const attachmentPreviewTextSchema = z.object({
  filename: z
    .string()
    .min(1)
    .max(255)
    .refine((value) => !/[\u0000-\u001f\u007f]/.test(value), '附件名称包含非法字符'),
  contentType: z.string().max(200).nullable().optional(),
  contentBase64: z
    .string()
    .min(1)
    .max(ATTACHMENT_PREVIEW_BASE64_MAX)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/, '附件内容不是有效的 Base64'),
  messageId: z.string().min(1).max(200).optional(),
  attachmentId: z.string().min(1).max(300).optional(),
}).refine((value) => (!value.messageId && !value.attachmentId) || Boolean(value.messageId && value.attachmentId), {
  message: '附件归属信息不完整',
})

const BACKUP_INSPECT_TTL_MS = 10 * 60_000
const backupRestoreSchema = z.object({
  token: z.string().min(8).max(200),
  confirm: z.literal(true),
})
const feedbackSubmitSchema = z.object({
  category: z.enum(FEEDBACK_CATEGORIES),
  module: z.enum(FEEDBACK_MODULES),
  severity: z.enum(FEEDBACK_SEVERITIES),
  title: z.string().trim().min(1).max(FEEDBACK_TITLE_MAX),
  detail: z.string().trim().min(1).max(FEEDBACK_DETAIL_MAX),
})
const feedbackListSchema = z.object({
  limit: z.number().int().min(1).max(FEEDBACK_LIST_MAX).optional(),
})
const feedbackDeleteSchema = z.object({
  id: z.string().min(1).max(200),
})

const STAGED_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_SEND_ATTACHMENT_BYTES = 25 * 1024 * 1024

const attachmentInputSchema = z.object({
  filename: z.string().min(1).max(255).refine((value) => !/[\u0000-\u001f\u007f]/.test(value), '附件名称包含非法字符'),
  size: z.number().nonnegative().optional(),
  stagedId: z.string().regex(STAGED_ID_PATTERN).optional(),
})
const discardAttachmentsSchema = z.object({
  ids: z.array(z.string().regex(STAGED_ID_PATTERN)).min(1).max(50),
})

const sendQueueSchema = z.object({
  accountId: z.string().min(1).max(200),
  draft: z.object({
    subject: z.string().max(2000),
    bodyText: z.string().max(1_000_000),
    bodyHtml: z.string().max(2_000_000).optional(),
    to: z.array(emailSchema).min(1).max(200),
    cc: z.array(emailSchema).max(200),
    bcc: z.array(emailSchema).max(200).optional(),
    signatureId: z.string().min(1).max(200).optional(),
    attachments: z.array(attachmentInputSchema).max(50).optional(),
  }),
  scheduledAt: z.number().optional(),
  // 幂等令牌：同一写信会话+同一内容重复提交时复用既有记录，避免二次真实投递
  clientToken: z.string().min(1).max(200).optional(),
  // 来源草稿 id：发送成功后该草稿置为已发送，避免草稿箱残留可再次发送
  draftId: z.string().min(1).max(200).optional(),
})

const sendIdSchema = z.object({ id: z.string().min(1).max(200) })
const sendRetrySchema = z.object({ id: z.string().min(1).max(200), force: z.boolean().optional() })

const draftSaveSchema = z.object({
  id: z.string().min(1).max(200).optional(),
  accountId: z.string().min(1).max(200),
  draft: z.object({
    subject: z.string().max(2000).optional(),
    bodyText: z.string().max(1_000_000).optional(),
    bodyHtml: z.string().max(2_000_000).optional(),
    to: z.array(emailSchema).max(200).optional(),
    cc: z.array(emailSchema).max(200).optional(),
    bcc: z.array(emailSchema).max(200).optional(),
    signatureId: z.string().min(1).max(200).optional(),
    attachments: z.array(attachmentInputSchema).max(50).optional(),
  }),
})
const draftListSchema = z.object({ accountId: z.string().min(1).max(200).optional() }).optional()

interface DraftRow {
  id: string
  account_id: string
  draft_json: string
  updated_at: number
}

function toDraftDto(row: DraftRow): DraftDto {
  let payload: Record<string, unknown> = {}
  try {
    payload = JSON.parse(row.draft_json) as Record<string, unknown>
  } catch {
    payload = {}
  }
  const asList = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
  const attachments = Array.isArray(payload.attachments)
    ? payload.attachments.flatMap((item, index) => {
        if (!item || typeof item !== 'object') return []
        const record = item as Record<string, unknown>
        if (typeof record.filename !== 'string' || record.filename.length === 0) return []
        const id = typeof record.stagedId === 'string' && record.stagedId.length > 0
          ? record.stagedId
          : `draft-attachment:${index}`
        return [{
          id,
          name: record.filename,
          sizeBytes: typeof record.size === 'number' && record.size >= 0 ? record.size : 0,
        }]
      })
    : []
  return {
    id: row.id,
    accountId: row.account_id,
    subject: typeof payload.subject === 'string' ? payload.subject : '',
    to: asList(payload.to),
    cc: asList(payload.cc),
    bcc: asList(payload.bcc),
    bodyText: typeof payload.bodyText === 'string' ? payload.bodyText : '',
    bodyHtml: typeof payload.bodyHtml === 'string' ? payload.bodyHtml : null,
    signatureId: typeof payload.signatureId === 'string' ? payload.signatureId : null,
    attachments,
    updatedAt: row.updated_at,
  }
}

const searchQuerySchema = z.object({
  query: z.string().max(1000),
  mode: z.enum(['keyword', 'semantic']).optional(),
  accountId: z.string().min(1).max(200).optional(),
  folderId: z.string().min(1).max(200).optional(),
  label: z.string().min(1).max(100).optional(),
  unreadOnly: z.boolean().optional(),
  attachmentOnly: z.boolean().optional(),
  starredOnly: z.boolean().optional(),
  from: z.number().optional(),
  to: z.number().optional(),
  limit: z.number().int().min(1).max(200).optional(),
  rerank: z.boolean().optional(),
})

const GENERAL_SETTINGS_ALLOWED_PREFIXES = ['ui.'] as const
const GENERAL_SETTINGS_ALLOWED_EXACT_KEYS = new Set([
  'rules.aiThreshold',
  'shell.autoLaunch',
  'shell.closeToTray',
])
const GENERAL_SETTINGS_MAX_VALUE_BYTES = 64 * 1024

function isGeneralSettingKeyAllowed(key: string): boolean {
  return (
    GENERAL_SETTINGS_ALLOWED_PREFIXES.some((prefix) => key.startsWith(prefix)) ||
    GENERAL_SETTINGS_ALLOWED_EXACT_KEYS.has(key)
  )
}

const settingsGetSchema = z.object({ key: z.string().min(1).max(120) })
const settingsSetSchema = z.object({ key: z.string().min(1).max(120), value: z.unknown() })

const aiUsageSchema = z.object({ period: z.enum(['today', '7d', 'month']).optional() })

const aiMailSummarySchema = z.object({
  messageId: z.string().min(1).max(200).optional(),
  threadId: z.string().min(1).max(200).optional(),
  force: z.boolean().optional(),
})

const aiMailRewriteSchema = z.object({
  text: z.string().min(1).max(10_000),
  action: z.enum(['polish', 'more_formal', 'more_concise', 'expand', 'restructure', 'translate_en', 'translate_zh']),
  includeQuotes: z.boolean().optional(),
})

const aiMailDraftReplySchema = z.object({
  threadId: z.string().min(1).max(200),
  points: z.string().max(2000).optional(),
  tone: z.enum(['formal', 'friendly', 'concise', 'assertive', 'diplomatic']).optional(),
  length: z.enum(['short', 'medium', 'long']).optional(),
  language: z.enum(['auto', 'zh', 'en']).optional(),
  includeOriginal: z.boolean().optional(),
})

const aiProviderSaveSchema = z.object({
  id: z.string().min(1).max(200).optional(),
  name: z.string().min(1).max(100),
  baseUrl: z.string().max(2048),
  apiKey: z.string().max(4096).optional(),
  models: z.array(z.string().max(200)).max(200).optional(),
  defaultModel: z.string().max(200).nullable().optional(),
  enabled: z.boolean().optional(),
  isDefault: z.boolean().optional(),
  inputPricePerM: z.number().nullable().optional(),
  outputPricePerM: z.number().nullable().optional(),
  supportsThinking: z.enum(['yes', 'no', 'unknown']).optional(),
  allowLocalGateway: z.boolean().optional(),
  thinkingProfile: z
    .record(z.string(), z.unknown())
    .refine((value) => {
      try {
        return JSON.stringify(value).length <= 64 * 1024
      } catch {
        return false
      }
    }, 'thinkingProfile 超过大小限制')
    .optional(),
})

const aiProviderIdSchema = z.object({ id: z.string().min(1).max(200) })

const aiTestSchema = z.object({
  providerId: z.string().min(1).max(200).optional(),
  baseUrl: z.string().max(2048).optional(),
  apiKey: z.string().max(4096).optional(),
  model: z.string().max(200).optional(),
  probeThinking: z.boolean().optional(),
  timeoutMs: z.number().int().min(1).max(120000).optional(),
  allowLocalGateway: z.boolean().optional(),
})

const aiModelsSchema = z.object({
  providerId: z.string().min(1).max(200).optional(),
  baseUrl: z.string().max(2048).optional(),
  apiKey: z.string().max(4096).optional(),
  model: z.string().max(200).optional(),
  timeoutMs: z.number().int().min(1).max(120000).optional(),
  allowLocalGateway: z.boolean().optional(),
})

const aiRouteSetSchema = z.object({
  taskType: z.enum(['agent_chat', 'summary_label', 'draft_polish', 'aggregate_report']),
  providerId: z.string().max(200).nullable().optional(),
  model: z.string().max(200).nullable().optional(),
  thinkingEnabled: z.boolean().nullable().optional(),
  thinkingDepth: z.enum(['shallow', 'medium', 'deep']).nullable().optional(),
})

const aiSettingSetSchema = z.object({
  key: z.string().min(1).max(120),
  value: z.unknown().refine((value) => {
    try {
      return JSON.stringify(value ?? null).length <= 64 * 1024
    } catch {
      return false
    }
  }, '设置值超过大小限制'),
  confirmRedactionOff: z.boolean().optional(),
})

const agentScopeSchema = z.object({
  accountIds: z.array(z.string().min(1).max(200)).max(100).nullish(),
  folderIds: z.array(z.string().min(1).max(200)).max(200).nullish(),
  includeJunkTrash: z.boolean().optional(),
  label: z.string().max(100).nullish(),
  from: z.number().nullish(),
  to: z.number().nullish(),
  messageIds: z.array(z.string().min(1).max(200)).max(200).nullish(),
  threadIds: z.array(z.string().min(1).max(200)).max(200).nullish(),
  maxResults: z.number().int().positive().max(500).nullish(),
})

const agentThinkingSchema = z.object({
  enabled: z.boolean().optional(),
  depth: z.enum(['shallow', 'medium', 'deep']).optional(),
})

const agentSessionsSchema = z.object({ search: z.string().max(200).optional() })
const agentSessionGetSchema = z.object({ sessionId: z.string().min(1).max(200) })
const agentSessionUpdateSchema = z.object({
  sessionId: z.string().min(1).max(200),
  title: z.string().max(200).optional(),
  scope: agentScopeSchema.optional(),
  pinned: z.boolean().optional(),
})
const agentSessionIdSchema = z.object({ sessionId: z.string().min(1).max(200) })
const agentSendSchema = z.object({
  sessionId: z.string().min(1).max(200).optional(),
  text: z.string().min(1).max(20000),
  scope: agentScopeSchema.optional(),
  citedMessageIds: z.array(z.string().min(1).max(200)).max(100).optional(),
  thinking: agentThinkingSchema.optional(),
})
const agentConfirmSchema = z.object({
  actionId: z.string().min(1).max(200),
  decision: z.enum(['confirm', 'cancel']),
  skipFutureLabelConfirm: z.boolean().optional(),
})
const agentActionIdSchema = z.object({ actionId: z.string().min(1).max(200) })

function boundedJsonRecord(maxBytes: number) {
  return z.record(z.string(), z.unknown()).refine(
    (value) => {
      try {
        return Buffer.byteLength(JSON.stringify(value), 'utf8') <= maxBytes
      } catch {
        return false
      }
    },
    `JSON 数据超过 ${maxBytes} 字节上限`,
  )
}

const insightsListSchema = z.object({
  sessionId: z.string().min(1).max(200).nullish(),
  reportId: z.string().min(1).max(200).nullish(),
  scope: agentScopeSchema.optional(),
  status: z.enum(['open', 'accepted', 'dismissed', 'ignored', 'useful', 'useless']).optional(),
})
const insightActionSchema = z.object({
  insightId: z.string().min(1).max(200),
  action: z.enum(['create_todo', 'draft', 'rule_draft', 'ignore', 'useful', 'useless', 'confirm_todo']),
  payload: boundedJsonRecord(256 * 1024).optional(),
  confirm: z.boolean().optional(),
})

const aggregateQuerySchema = z.object({
  dimension: z.enum(['time', 'sender', 'event', 'insight']),
  scope: agentScopeSchema.optional(),
  range: z.object({ from: z.number().nullish(), to: z.number().nullish() }).optional(),
  granularity: z.enum(['day', 'week', 'month']).optional(),
  sortBy: z.enum(['messages', 'unreplied']).optional(),
  byDomain: z.boolean().optional(),
  includeModel: z.boolean().optional(),
})
const aggregateExportSchema = z.object({ result: boundedJsonRecord(4 * 1024 * 1024) })
const topicCreateSchema = z.object({
  title: z.string().min(1).max(200),
  threadId: z.string().min(1).max(200).optional(),
  messageId: z.string().min(1).max(200).optional(),
})
const topicRenameSchema = z.object({ topicId: z.string().min(1).max(200), title: z.string().min(1).max(200) })
const topicIdSchema = z.object({ topicId: z.string().min(1).max(200) })
const topicMergeSchema = z.object({
  targetTopicId: z.string().min(1).max(200),
  sourceTopicId: z.string().min(1).max(200),
})
const topicMoveSchema = z.object({
  topicId: z.string().min(1).max(200),
  threadId: z.string().min(1).max(200),
  action: z.enum(['add', 'remove']).optional(),
})

const reportTypeSchema = z.enum(['daily', 'weekly', 'event'])
const reportsListSchema = z.object({
  type: reportTypeSchema.optional(),
  limit: z.number().int().min(1).max(100).optional(),
  cursor: z.string().nullable().optional(),
})
const reportIdSchema = z.object({ id: z.string().min(1).max(200) })
const reportGenerateSchema = z.object({
  type: reportTypeSchema,
  scope: agentScopeSchema.optional(),
  range: z.object({ from: z.number().nullish(), to: z.number().nullish() }).optional(),
  topicIds: z.array(z.string().min(1).max(200)).max(100).optional(),
  title: z.string().max(100).optional(),
  thinking: agentThinkingSchema.optional(),
  includeModel: z.boolean().optional(),
})

const ruleConditionSchema = z.object({
  field: z.enum(['from', 'to', 'subject', 'body', 'hasAttachment', 'sizeKb', 'receivedAt', 'fromContact']),
  operator: z.enum([
    'contains',
    'not_contains',
    'equals',
    'not_equals',
    'starts_with',
    'ends_with',
    'is',
    'is_not',
    'greater_than',
    'less_than',
    'before',
    'after',
    'within_days',
    'older_than_days',
  ]),
  value: z.union([z.string().max(1000), z.number(), z.boolean()]),
})
const ruleActionSchema = z.object({
  type: z.enum([
    'move_to',
    'copy_to',
    'apply_label',
    'remove_label',
    'mark_read',
    'mark_unread',
    'star',
    'unstar',
    'mark_junk',
    'mark_not_junk',
    'delete_to_trash',
    'stop_processing',
  ]),
  value: z.string().max(500).optional(),
})
const ruleInputSchema = z.object({
  name: z.string().min(1).max(100),
  accountId: z.string().nullable().optional(),
  enabled: z.boolean().optional(),
  matchMode: z.enum(['all', 'any']).optional(),
  conditions: z.array(ruleConditionSchema).min(1).max(10),
  actions: z.array(ruleActionSchema).min(1).max(10),
  stopProcessing: z.boolean().optional(),
  mailActionOnStopAi: z.boolean().optional(),
})
const ruleSaveSchema = z.object({ id: z.string().min(1).max(200).optional(), rule: ruleInputSchema })
const ruleDeleteSchema = z.object({ id: z.string().min(1).max(200) })
const ruleReorderSchema = z.object({ ruleIds: z.array(z.string().min(1).max(200)).min(1).max(1000) })
const ruleRunInputSchema = z.object({
  ruleIds: z.array(z.string().min(1).max(200)).max(1000).optional(),
  accountId: z.string().max(200).nullable().optional(),
  messageIds: z.array(z.string().min(1).max(200)).max(1000).optional(),
  batchSize: z.number().int().min(1).max(500).optional(),
})
const ruleRunExistingSchema = ruleRunInputSchema.extend({ runId: z.string().min(1).max(100).optional() })
const ruleRunCancelSchema = z.object({ runId: z.string().min(1).max(100) })
const ruleHitsSchema = z.object({ ruleId: z.string().min(1).max(200), limit: z.number().int().min(1).max(100).optional() })
const ruleClearHitsSchema = z.object({ ruleId: z.string().min(1).max(200).optional() })

const contactSaveSchema = z.object({
  id: z.string().min(1).max(200).optional(),
  contact: z.object({
    name: z.string().max(200),
    nickname: z.string().max(200).optional(),
    company: z.string().max(200).optional(),
    title: z.string().max(200).optional(),
    emails: z.array(z.string().max(320)).max(100).optional(),
    phones: z.array(z.string().max(100)).max(100).optional(),
    groupIds: z.array(z.string().max(200)).max(100).optional(),
    note: z.string().max(2000).optional(),
  }),
})
const contactIdSchema = z.object({ id: z.string().min(1).max(200) })
const contactCollectSchema = z.object({})
const contactListSchema = z.object({
  groupId: z.string().max(200).nullable().optional(),
  query: z.string().max(200).optional(),
})
const contactGroupSaveSchema = z.object({
  id: z.string().min(1).max(200).optional(),
  group: z.object({ name: z.string().min(1).max(100) }),
})
const contactImportSchema = z.object({
  fileName: z.string().min(1).max(255),
  contentBase64: z.string().min(1).max(20_000_000),
  encoding: z.string().max(20).optional(),
  strategy: z.enum(['add', 'merge', 'skip']).optional(),
})
const contactExportSchema = z.object({
  format: z.enum(['vcf', 'csv']),
  groupId: z.string().max(200).nullable().optional(),
  contactIds: z.array(z.string().max(200)).max(500).optional(),
})

const calendarSaveSchema = z.object({
  id: z.string().min(1).max(200).optional(),
  calendar: z.object({ name: z.string().min(1).max(100), color: z.string().max(32).optional() }),
})
const calendarIdSchema = z.object({ id: z.string().min(1).max(200) })
const calendarEventSchema = z.object({
  calendarId: z.string().min(1).max(200).optional(),
  title: z.string().max(500),
  description: z.string().max(5000).optional(),
  location: z.string().max(500).optional(),
  organizer: z.string().max(500).optional(),
  attendees: z.array(z.string().max(254)).max(100).optional(),
  startAt: z.number().finite(),
  endAt: z.number().finite(),
  allDay: z.boolean().optional(),
  reminderMinutes: z.number().nullable().optional(),
  rrule: z.string().max(1000).nullable().optional(),
  source: z.enum(['local', 'ics', 'mail', 'ai']).optional(),
  sourceMessageId: z.string().max(200).nullable().optional(),
  uid: z.string().max(500).nullable().optional(),
  icsSequence: z.number().int().min(0).optional(),
})
const calendarEventSaveSchema = z.object({ id: z.string().min(1).max(200).optional(), event: calendarEventSchema })
const calendarRangeSchema = z.object({
  from: z.number().finite(),
  to: z.number().finite(),
  calendarIds: z.array(z.string().min(1).max(200)).max(200).optional(),
})
const MAX_ICS_TEXT_CHARS = 1_000_000
const calendarIcsPreviewSchema = z.object({ icsText: z.string().max(MAX_ICS_TEXT_CHARS) })
const calendarIcsApplySchema = z.object({
  icsText: z.string().max(MAX_ICS_TEXT_CHARS),
  calendarId: z.string().min(1).max(200).optional(),
  sourceMessageId: z.string().min(1).max(200).optional(),
})
const calendarRemindersSchema = z.object({ now: z.number().finite().optional() })

const todoListSchema = z.object({ status: z.enum(['all', 'open', 'done']).optional() })
const todoCreateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  dueAt: z.number().int().nullable().optional(),
  priority: z.enum(['high', 'medium', 'low']).optional(),
  note: z.string().max(2000).optional(),
  sourceMessageId: z.string().min(1).max(200).nullable().optional(),
})
const todoUpdateSchema = z.object({
  id: z.string().min(1).max(200),
  title: z.string().trim().min(1).max(200).optional(),
  dueAt: z.number().int().nullable().optional(),
  priority: z.enum(['high', 'medium', 'low']).optional(),
  status: z.enum(['open', 'done']).optional(),
  note: z.string().max(2000).nullable().optional(),
})
const todoDeleteSchema = z.object({ id: z.string().min(1).max(200) })

interface TodoRow {
  id: string
  title: string
  due_at: number | null
  priority: string
  status: string
  note: string | null
  source_message_id: string | null
  source_subject?: string | null
  created_at: number
  updated_at: number
}

function toTodoItemDto(row: TodoRow) {
  return {
    id: row.id,
    title: row.title,
    dueAt: row.due_at,
    priority: (row.priority === 'high' || row.priority === 'low' ? row.priority : 'medium') as 'high' | 'medium' | 'low',
    status: (row.status === 'done' ? 'done' : 'open') as 'open' | 'done',
    note: row.note,
    sourceMessageId: row.source_message_id,
    sourceSubject: row.source_subject ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function calendarFailure(error: unknown): IpcFailure {
  if (error instanceof CalendarError) {
    return {
      ok: false,
      code: error.code === 'NOT_FOUND' ? 'NOT_FOUND' : 'VALIDATION_ERROR',
      message: error.message,
    }
  }
  return domainFailure(error)
}

function contactFailure(error: unknown): IpcFailure {
  if (error instanceof ContactError) {
    return {
      ok: false,
      code: error.code === 'NOT_FOUND' ? 'NOT_FOUND' : 'VALIDATION_ERROR',
      message: error.message,
    }
  }
  return domainFailure(error)
}

const MAX_CONTACT_IMPORT_DECODED_BYTES = 10 * 1024 * 1024

function decodeContactImportBase64(
  raw: string,
): { ok: true; buffer: Buffer } | { ok: false; failure: IpcFailure } {
  const compact = raw.replace(/\s+/g, '')
  if (!compact) {
    return { ok: false, failure: { ok: false, code: 'VALIDATION_ERROR', message: '导入文件内容为空' } }
  }
  if (compact.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
    return { ok: false, failure: { ok: false, code: 'VALIDATION_ERROR', message: '导入文件内容不是合法的 Base64' } }
  }
  const padding = compact.endsWith('==') ? 2 : compact.endsWith('=') ? 1 : 0
  const estimatedBytes = (compact.length / 4) * 3 - padding
  if (estimatedBytes <= 0 || estimatedBytes > MAX_CONTACT_IMPORT_DECODED_BYTES) {
    return { ok: false, failure: { ok: false, code: 'VALIDATION_ERROR', message: '导入文件不能超过 10 MB' } }
  }
  return { ok: true, buffer: Buffer.from(compact, 'base64') }
}

function ruleFailure(error: unknown): IpcFailure {
  if (error instanceof RuleError) {
    return {
      ok: false,
      code: error.code === 'NOT_FOUND' ? 'NOT_FOUND' : 'VALIDATION_ERROR',
      message: error.message,
    }
  }
  return domainFailure(error)
}

function domainFailure(error: unknown): IpcFailure {
  if (error instanceof ProviderServiceError) return aiFailure(error)
  const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code).toUpperCase() : ''
  const allowed: IpcFailure['code'][] = [
    'VALIDATION_ERROR',
    'NOT_FOUND',
    'NOT_AVAILABLE',
    'OUT_OF_SCOPE',
    'NO_AI_CONFIG',
    'NO_SOURCE',
    'INPUT_TOO_LARGE',
    'REPORT_LIMIT',
    'ACTION_EXPIRED',
    'FORBIDDEN_ACTION',
    'INVALID_STATE',
    'TOO_MANY_TARGETS',
    'SAME_TOPIC',
    'QUERY_TIMEOUT',
  ]
  const mapped = allowed.includes(code as IpcFailure['code']) ? (code as IpcFailure['code']) : 'UNKNOWN'
  return { ok: false, code: mapped, message: error instanceof Error ? error.message : '服务处理失败' }
}

function backupFailure(error: unknown): IpcFailure {
  if (error instanceof BackupServiceError) {
    return { ok: false, code: error.code, message: error.message }
  }
  return {
    ok: false,
    code: 'UNKNOWN',
    message: error instanceof Error ? `备份或恢复失败：${error.message}` : '备份或恢复失败',
  }
}

function dataClearFailure(error: unknown): IpcFailure {
  if (error instanceof BackupServiceError) {
    return { ok: false, code: error.code, message: error.message }
  }
  return {
    ok: false,
    code: 'UNKNOWN',
    message: error instanceof Error ? `数据清除失败：${error.message}` : '数据清除失败',
  }
}

function diagnosticsFailure(error: unknown): IpcFailure {
  return {
    ok: false,
    code: 'UNKNOWN',
    message: error instanceof Error ? `诊断操作失败：${error.message}` : '诊断操作失败',
  }
}

function aiFailure(error: unknown): IpcFailure {
  if (error instanceof ProviderServiceError) {
    if (error.code === 'validation') return validationFailure(error.message)
    if (error.code === 'not_found') return notFoundFailure(error.message)
    if (error.code === 'vault_unavailable') return { ok: false, code: 'VAULT_UNAVAILABLE', message: error.message }
    return notAvailable(error.message)
  }
  return { ok: false, code: 'UNKNOWN', message: error instanceof Error ? error.message : 'AI 服务处理失败' }
}

function toAccountDto(row: AccountRow): AccountDto {
  return {
    id: row.id,
    type: row.type,
    email: row.email,
    displayName: row.display_name,
    providerPreset: row.provider_preset,
    imapHost: row.imap_host,
    imapPort: row.imap_port,
    imapSecurity: row.imap_security,
    smtpHost: row.smtp_host,
    smtpPort: row.smtp_port,
    smtpSecurity: row.smtp_security,
    pop3Host: row.pop3_host,
    pop3Port: row.pop3_port,
    pop3Security: row.pop3_security,
    pop3Retention: row.pop3_retention,
    pop3RetentionDays: row.pop3_retention_days,
    authType: row.auth_type,
    username: row.username,
    oauthProvider: row.oauth_provider,
    oauthTenant: row.oauth_tenant,
    status: row.status,
    lastSyncAt: row.last_sync_at,
    lastError: row.last_error,
    syncingProgress: row.syncing_progress,
    isDefault: row.is_default === 1,
    enabled: row.enabled === 1,
    color: row.color,
    hasSecret: Boolean(row.secret_ref),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function parseAddressList(json: string): MailAddressDto[] {
  try {
    const parsed = JSON.parse(json) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map((item) => ({
        name: typeof item.name === 'string' ? item.name : '',
        email: typeof item.email === 'string' ? item.email : '',
      }))
  } catch {
    return []
  }
}

function parseFlags(json: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(json) as unknown
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function parseAttachmentNames(json: string): string[] {
  try {
    const parsed = JSON.parse(json) as unknown
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

function normalizeImportance(value: string | null): MessageImportance {
  return value === 'high' || value === 'medium' || value === 'low' ? value : 'medium'
}

function endpointValues(
  incoming: AccountEndpointInput | null | undefined,
  existing: { host: string | null; port: number | null; security: string | null },
): { host: string | null; port: number | null; security: string | null } {
  if (incoming === undefined) return existing
  return {
    host: incoming?.host ?? null,
    port: incoming?.port ?? null,
    security: incoming?.security ?? null,
  }
}

export function createIpcHandlers(db: Database.Database, deps: IpcHandlerDeps = {}): IpcHandlers {
  const now = deps.now ?? Date.now
  const write = deps.write ?? new MailWriteServiceImpl(db)
  const outbox = deps.outbox ?? new OutboxServiceImpl(db, { now })
  const pendingOps = deps.pendingOps ?? new PendingOpsServiceImpl(db, write, { now })
  const usage = deps.usage ?? new UsageService(db, { now })
  const extractor = deps.attachmentExtractor ?? new AttachmentExtractService(db, { now })
  const backup = deps.appDataDir
    ? new BackupService(db, {
        userDataDir: deps.appDataDir,
        appVersion: deps.appVersion ?? '0.0.0',
        attachmentStagingDir: deps.attachmentStagingDir,
        now,
      })
    : undefined
  const dataClear = deps.appDataDir
    ? new DataClearService(db, {
        userDataDir: deps.appDataDir,
        now,
        extractor,
      })
    : undefined
  const diagnostics = deps.appDataDir
    ? new DiagnosticsService(db, {
        userDataDir: deps.appDataDir,
        logsDir: path.join(deps.appDataDir, 'logs'),
        appVersion: deps.appVersion ?? '0.0.0',
        now,
      })
    : undefined
  const feedback = new FeedbackService(db, {
    appVersion: deps.appVersion ?? '0.0.0',
    now,
  })
  const backupInspectTokens = new Map<string, { path: string; expiresAt: number }>()
  const ai =
    deps.ai ??
    (deps.vault
      ? new ProviderService(db, { vault: deps.vault, now, usage, privacyEnforced: true })
      : undefined)
  const searchService = deps.search ?? new SearchService(db)
  const semanticService =
    deps.semantic ??
    new SemanticSearchService(db, {
      providers: ai,
      search: searchService,
      now,
    })
  const requireAi = (): { ok: true; service: ProviderService } | { ok: false; failure: IpcFailure } =>
    ai
      ? { ok: true, service: ai }
      : { ok: false, failure: { ok: false, code: 'VAULT_UNAVAILABLE', message: '本地服务未初始化，无法管理 AI 配置' } }

  const query = deps.query ?? new QueryService(db, { now, semantic: semanticService })
  const mailOps = new MailOpsService(db, write, { pending: pendingOps, now })
  const ruleService = deps.rules ?? new RuleService(db, mailOps, { now })
  const labelService = ai ? new LabelService(db, { providers: ai, now }) : undefined
  const contactsService = deps.contacts ?? new ContactsService(db, { now })
  const calendarService = deps.calendar ?? new CalendarService(db, { now })
  if (deps.reminderScheduler && deps.notifyCalendarReminder) {
    const reminderScheduler = new CalendarReminderScheduler(
      {
        dueReminders: (nowMs) => calendarService.dueReminders(nowMs),
        onReminder: (reminder) => deps.notifyCalendarReminder?.(reminder),
        readDelivered: () => {
          const row = db
            .prepare('SELECT value_json FROM app_settings WHERE key = ?')
            .get('calendar.reminderDelivered') as { value_json: string } | undefined
          if (!row?.value_json) return {}
          try {
            const parsed = JSON.parse(row.value_json) as unknown
            return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
              ? (parsed as Record<string, number>)
              : {}
          } catch {
            return {}
          }
        },
        writeDelivered: (records) => {
          db.prepare(
            'INSERT INTO app_settings(key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json',
          ).run('calendar.reminderDelivered', JSON.stringify(records))
        },
        now,
      },
      deps.reminderScheduler,
    )
    reminderScheduler.start()
  }
  const activeRuleRuns = new Map<string, AbortController>()
  const actions = deps.actions ?? new AgentActionService(db, query, mailOps, { now })
  const draftService = ai ? new DraftService(db, { providers: ai, now }) : undefined
  const summaryService = ai ? new SummaryService(db, { providers: ai, now }) : undefined
  const insights =
    deps.insights ??
    new InsightService(db, query, {
      now,
      providers: ai,
      actions,
      rules: ruleService,
      ...(draftService
        ? {
            draft: {
              generateReply: async (input: { threadId: string }) =>
                (await draftService.generateReply({ threadId: input.threadId })) as unknown as Record<string, unknown>,
            },
          }
        : {}),
    })
  const aggregation =
    deps.aggregation ??
    new AggregationService(db, query, {
      now,
      providers: ai,
      insights,
    })
  const reports =
    deps.reports ??
    new ReportService(db, query, {
      now,
      providers: ai,
      insights,
    })
  const draftTool: DraftToolService | undefined = draftService
    ? {
        generateReply: async (input) => (await draftService.generateReply(input as never)) as unknown as Record<string, unknown>,
        writeFromScratch: async (input) =>
          (await draftService.writeFromScratch(input as never)) as unknown as Record<string, unknown>,
      }
    : undefined
  const reportTool: ReportToolService = {
    generate: async (input: ReportGenerateInput) =>
      (await reports.generate(input)) as unknown as Record<string, unknown>,
  }
  const summaryTool: SummaryToolService | undefined = summaryService
    ? {
        generateSingle: async (messageId, options) =>
          (await summaryService.generateSingle(messageId, options)) as unknown as Record<string, unknown>,
        generateThread: async (threadId, options) =>
          (await summaryService.generateThread(threadId, options)) as unknown as Record<string, unknown>,
      }
    : undefined
  const tools = new ToolRegistry(db, query, {
    now,
    ...(draftTool ? { draft: draftTool } : {}),
    reports: reportTool,
    ...(summaryTool ? { summary: summaryTool } : {}),
  })
  const runtime =
    deps.runtime ??
    new AgentRuntime(db, query, tools, actions, {
      providers: ai,
      emit: (event) => deps.emitAgentEvent?.(event),
      insights,
      now,
    })
  runtime.recoverInterrupted()

  const getAccountRow = (id: string): AccountRow | undefined =>
    db.prepare('SELECT * FROM accounts WHERE id = ?').get(id) as AccountRow | undefined

  const revealAccountSecret = (
    account: AccountRow,
  ): { ok: true; password: string } | { ok: false; failure: IpcFailure } => {
    if (!account.secret_ref) {
      return { ok: false, failure: { ok: false, code: 'VAULT_UNAVAILABLE', message: '账号未保存密码或授权码，请重新保存账号' } }
    }
    if (!deps.vault) {
      return { ok: false, failure: { ok: false, code: 'VAULT_UNAVAILABLE', message: '系统凭据保护不可用，无法读取账号密码' } }
    }
    try {
      const password = deps.vault.reveal(account.secret_ref)
      if (!password) {
        return { ok: false, failure: { ok: false, code: 'VAULT_UNAVAILABLE', message: '无法读取账号密码，请重新保存账号' } }
      }
      return { ok: true, password }
    } catch (error) {
      return {
        ok: false,
        failure: {
          ok: false,
          code: 'VAULT_UNAVAILABLE',
          message: error instanceof Error ? error.message : '无法读取账号密码',
        },
      }
    }
  }

  const normalizeSecurity = (value: string | null): 'ssl' | 'starttls' | 'none' =>
    value === 'starttls' ? 'starttls' : value === 'none' ? 'none' : 'ssl'

  // 目录远端操作需要一条独立的短连接；与后台回写/收信使用相同的凭据与安全配置。
  const runWithAccountImap = async <T>(
    accountId: string,
    action: (adapter: ImapSyncClientLike) => Promise<T>,
  ): Promise<{ ok: true; value: T } | { ok: false; failure: IpcFailure }> => {
    const account = getAccountRow(accountId)
    if (!account || account.type !== 'imap' || !account.imap_host || !account.imap_port) {
      return { ok: false, failure: { ok: false, code: 'NOT_AVAILABLE', message: '仅已配置 IMAP 的账号支持远端目录操作' } }
    }
    const secret = revealAccountSecret(account)
    if (!secret.ok) return { ok: false, failure: secret.failure }
    const adapter = createImapClient({
      host: account.imap_host,
      port: account.imap_port,
      security: normalizeSecurity(account.imap_security),
      username: account.username || account.email,
      password: secret.password,
      timeoutMs: 20_000,
    })
    try {
      return { ok: true, value: await action(adapter) }
    } catch (error) {
      return { ok: false, failure: domainFailure(error) }
    } finally {
      await adapter.logout().catch(() => undefined)
    }
  }

  // 附件只能从受控暂存目录按 UUID 解析，绝不接受渲染层传入的任意文件路径。
  const resolveStagedAttachmentPath = (stagedId: string): string | null => {
    if (!deps.attachmentStagingDir || !STAGED_ID_PATTERN.test(stagedId)) return null
    const root = path.resolve(deps.attachmentStagingDir)
    const candidate = path.resolve(root, stagedId)
    return path.dirname(candidate) === root ? candidate : null
  }

  const removeStagedAttachmentFiles = async (stagedIds: string[]): Promise<number> => {
    let removed = 0
    for (const stagedId of stagedIds) {
      const filePath = resolveStagedAttachmentPath(stagedId)
      if (!filePath) continue
      try {
        await fsPromises.unlink(filePath)
        removed += 1
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          logSync({ scope: 'sync', accountId: 'system', message: `清理暂存附件失败：${error instanceof Error ? error.message : String(error)}` })
        }
      }
    }
    return removed
  }

  const stagedIdsFromDraft = (draftJson: string): string[] => {
    try {
      const draft = JSON.parse(draftJson) as { attachments?: unknown }
      if (!Array.isArray(draft.attachments)) return []
      return draft.attachments.flatMap((item) => {
        if (!item || typeof item !== 'object') return []
        const stagedId = (item as Record<string, unknown>).stagedId
        return typeof stagedId === 'string' && STAGED_ID_PATTERN.test(stagedId) ? [stagedId] : []
      })
    } catch {
      return []
    }
  }

  const createImapClient = (config: ImapAdapterConfig): ImapSyncClientLike =>
    (deps.createImapAdapter ?? ((cfg) => new ImapAdapter(cfg)))(config)

  const createPop3 = (options: Pop3ClientOptions): Pop3ClientLike =>
    (deps.createPop3Client ?? ((opts) => new Pop3Client(opts)))(options)

  const logSync = (entry: SyncLogEntry): void => {
    if (deps.syncLog) deps.syncLog(entry)
    else console.warn(`[sync] account=${entry.accountId} ${entry.message}`)
  }

  const emitSyncWarning = (event: SyncWarningEvent): void => {
    deps.emitSyncWarning?.(event)
  }

  // 客户端操作后的回写调度：同一账号防抖合并，避免每次点击都建立连接
  const flushTrigger = deps.flushTrigger ?? new PendingOpsSyncTrigger({
    debounceMs: 1500,
    run: (accountId) => flushPendingOpsForAccount(accountId),
    onError: (accountId, error) => {
      logSync({ scope: 'flush', accountId, message: `后台回写异常：${error instanceof Error ? error.message : String(error)}` })
    },
  })

  const schedulePendingFlush = (accountId: string): void => {
    const account = getAccountRow(accountId)
    if (!account || account.type !== 'imap') return
    flushTrigger.schedule(accountId)
  }

  let labelDrain: Promise<void> | null = null
  const drainLabelQueue = (): void => {
    if (!labelService || labelDrain) return
    labelDrain = labelService
      .processQueue()
      .then(() => undefined)
      .catch((error) => {
        logSync({
          scope: 'sync',
          accountId: 'system',
          message: `AI 自动标签队列处理失败：${error instanceof Error ? error.message : String(error)}`,
        })
      })
      .finally(() => {
        labelDrain = null
      })
  }

  // 新邮件入库后统一执行：自动规则 →（未被停止处理跳过时）AI 自动标签队列。
  // RuleService 以 rule_hits 做消息级幂等；LabelService 以 message_ai_meta / ai_jobs 去重。
  const processNewMessages = (accountId: string, messageIds: string[]): void => {
    if (messageIds.length === 0) return
    try {
      contactsService.autoCollectFromMessageIds(messageIds)
    } catch (error) {
      logSync({
        scope: 'sync',
        accountId,
        message: `自动收集联系人失败：${error instanceof Error ? error.message : String(error)}`,
      })
    }
    const labelCandidateIds: string[] = []
    let queuedPendingOps = false
    for (const messageId of messageIds) {
      try {
        const ruleResult = ruleService.executeForMessage(messageId)
        if (ruleResult.actions.some((action) => action.ok)) queuedPendingOps = true
        if (!ruleResult.aiSkipped) labelCandidateIds.push(messageId)
      } catch (error) {
        // 单封规则失败不能阻断收信或其他邮件的自动标签。
        logSync({
          scope: 'sync',
          accountId,
          message: `自动规则执行失败：${error instanceof Error ? error.message : String(error)}`,
        })
        labelCandidateIds.push(messageId)
      }
    }
    if (queuedPendingOps) schedulePendingFlush(accountId)
    if (!labelService || labelCandidateIds.length === 0) return
    try {
      const enqueued = labelService.enqueue(labelCandidateIds)
      if (enqueued.jobIds.length > 0) drainLabelQueue()
    } catch (error) {
      logSync({
        scope: 'sync',
        accountId,
        message: `AI 自动标签入队失败：${error instanceof Error ? error.message : String(error)}`,
      })
    }
  }

  if (labelService) {
    // 进程崩溃可能遗留 running 的标签任务；启动时回收，并继续处理已有 queued 任务。
    labelService.recoverInterrupted()
    if (deps.outboxScheduler) {
      const pendingJobs = db
        .prepare("SELECT COUNT(*) AS c FROM ai_jobs WHERE type = 'label' AND status = 'queued'")
        .get() as { c: number }
      if (pendingJobs.c > 0) drainLabelQueue()
    }
  }

  // 把本地排队中的已读/星标/移动/删除操作回写服务端；失败保留队列并记录日志与告警
  const flushPendingOps = async (account: AccountRow, adapter: ImapSyncClientLike): Promise<void> => {
    const accountId = account.id
    if (!adapter.markSeen || !adapter.markFlagged || !adapter.moveMessage || !adapter.deleteMessage) {
      logSync({ scope: 'flush', accountId, message: '跳过回写：当前适配器不支持云端写回' })
      return
    }
    const retried = pendingOps.retryNetworkFailures(accountId)
    if (retried > 0) logSync({ scope: 'flush', accountId, message: `重新入队历史网络失败操作 ${retried} 条` })
    try {
      const result = await pendingOps.flush(accountId, {
        markSeen: (target, seen) => adapter.markSeen!(target, seen),
        markFlagged: (target, flagged) => adapter.markFlagged!(target, flagged),
        moveMessage: (target, destination) => adapter.moveMessage!(target, destination),
        deleteMessage: (target, trashFolder) => adapter.deleteMessage!(target, trashFolder),
        ...(adapter.resolveMovedUid
          ? { resolveMovedUid: (folderRemotePath: string, messageId: string) => adapter.resolveMovedUid!(folderRemotePath, messageId) }
          : {}),
        ...(adapter.purgeMessage ? { purgeMessage: (target: RemoteOpTarget) => adapter.purgeMessage!(target) } : {}),
      })
      logSync({
        scope: 'flush',
        accountId,
        message: `回写完成：成功 ${result.processed}，失败 ${result.failed}，待重试 ${result.remaining}，永久失败 ${result.failedTotal}`,
        detail: result.rejected.length > 0 ? { rejected: result.rejected } : undefined,
      })
      if (result.failedTotal > 0 || result.rejected.length > 0) {
        emitSyncWarning({
          accountId,
          email: account.email,
          kind: 'ops_failed',
          count: result.failedTotal,
          message: result.rejected[0]?.reason ?? '部分操作未能同步到服务器，将在下次同步重试',
          at: now(),
        })
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      logSync({ scope: 'flush', accountId, message: `回写失败：${message}` })
      // 认证失败或网络异常：队列保留，已通过告警通道提示用户
      emitSyncWarning({
        accountId,
        email: account.email,
        kind: 'flush_error',
        count: pendingOps.countFailed(accountId),
        message,
        at: now(),
      })
    }
  }

  // 后台回写：仅对 IMAP 账号建立连接执行 flush，不影响前台操作返回
  const flushPendingOpsForAccount = async (accountId: string): Promise<void> => {
    const account = getAccountRow(accountId)
    if (!account || account.type !== 'imap' || !account.imap_host || !account.imap_port) return
    if (pendingOps.countPending(accountId) === 0) return
    const secret = revealAccountSecret(account)
    if (!secret.ok) {
      logSync({ scope: 'flush', accountId, message: `无法读取账号密码：${secret.failure.message ?? '凭据不可用'}` })
      return
    }
    const adapter = createImapClient({
      host: account.imap_host,
      port: account.imap_port,
      security: normalizeSecurity(account.imap_security),
      username: account.username || account.email,
      password: secret.password,
      timeoutMs: 20_000,
    })
    try {
      await flushPendingOps(account, adapter)
    } finally {
      await adapter.logout().catch(() => undefined)
    }
  }

  const syncAccountRow = async (account: AccountRow): Promise<AccountSyncResultDto> => {
    const base = { accountId: account.id, email: account.email, protocol: account.type }
    const secret = revealAccountSecret(account)
    if (!secret.ok) return { ...base, status: 'error', added: 0, error: secret.failure.message ?? '凭据不可用' }
    const username = account.username || account.email
    const startedAt = now()
    db.prepare("UPDATE accounts SET status = 'syncing', syncing_progress = '同步中', updated_at = ? WHERE id = ?").run(startedAt, account.id)
    try {
      if (account.type === 'imap') {
        if (!account.imap_host || !account.imap_port) {
          return { ...base, status: 'error', added: 0, error: '未配置 IMAP 服务器地址或端口' }
        }
        const adapter = createImapClient({
          host: account.imap_host,
          port: account.imap_port,
          security: normalizeSecurity(account.imap_security),
          username,
          password: secret.password,
          timeoutMs: 20_000,
        })
        const sync = new SyncService(db, write, {
          now,
          sleep: async () => {},
          maxAttempts: 1,
          initialLimit: 500,
          onMessagesIngested: (ids) => processNewMessages(account.id, ids),
        })
        try {
          // 先回写本地排队的操作，再拉取服务端状态，避免刚标记的已读被云端旧状态覆盖
          await flushPendingOps(account, adapter)
          const folderResults = await sync.syncAccount(account.id, adapter)
          const added = folderResults.reduce((sum, item) => sum + item.added, 0)
          const failed = folderResults.find((item) => item.error)
          const okCount = folderResults.filter((item) => item.status === 'ok').length
          if (okCount === 0) {
            const current = getAccountRow(account.id)
            const status = current?.status === 'auth_failed' || folderResults.some((item) => item.status === 'auth_failed')
              ? 'auth_failed'
              : 'offline'
            return {
              ...base,
              status,
              added,
              error: failed?.error ?? current?.last_error ?? '无法连接 IMAP 服务器或未发现可用文件夹',
            }
          }
          return { ...base, status: failed ? 'offline' : 'ok', added, ...(failed ? { error: failed.error } : {}) }
        } finally {
          await adapter.logout().catch(() => undefined)
        }
      }
      if (account.type === 'pop3') {
        if (!account.pop3_host || !account.pop3_port) {
          return { ...base, status: 'error', added: 0, error: '未配置 POP3 服务器地址或端口' }
        }
        const client = createPop3({
          host: account.pop3_host,
          port: account.pop3_port,
          security: normalizeSecurity(account.pop3_security),
          timeoutMs: 20_000,
        })
        const service = new Pop3SyncService(
          db,
          write,
          (raw) => runParseInWorker(raw, { includeAttachmentContent: false }),
          {
            now,
            onMessagesIngested: (ids) => processNewMessages(account.id, ids),
          },
        )
        const result = await service.syncAccount(account.id, client, { username, password: secret.password })
        return { ...base, status: result.status, added: result.added, ...(result.error ? { error: result.error } : {}) }
      }
      return { ...base, status: 'error', added: 0, error: '当前账号类型暂不支持收信同步' }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      db.prepare("UPDATE accounts SET status = 'offline', last_error = ?, updated_at = ? WHERE id = ?").run(message, now(), account.id)
      return { ...base, status: 'offline', added: 0, error: message }
    } finally {
      db.prepare(
        "UPDATE accounts SET status = CASE WHEN status = 'syncing' THEN 'offline' ELSE status END, syncing_progress = NULL, updated_at = ? WHERE id = ?",
      ).run(now(), account.id)
    }
  }

  if (deps.backgroundSync) {
    const backgroundScheduler = new BackgroundSyncScheduler(
      {
        listEnabledAccountIds: () =>
          (
            db
              .prepare(
                "SELECT id FROM accounts WHERE enabled = 1 AND removed_at IS NULL AND type IN ('imap', 'pop3') ORDER BY is_default DESC, created_at ASC",
              )
              .all() as Array<{ id: string }>
          ).map((row) => row.id),
        syncAccount: async (accountId) => {
          const account = getAccountRow(accountId)
          if (!account) return { status: 'error', added: 0, error: '账号不存在' }
          return await syncAccountRow(account)
        },
        onNewMail: (accountId, result) => {
          const latest = db
            .prepare('SELECT subject, from_json FROM messages WHERE account_id = ? ORDER BY received_at DESC, rowid DESC LIMIT 1')
            .get(accountId) as { subject: string; from_json: string } | undefined
          const sender = latest ? parseAddressList(latest.from_json)[0] : undefined
          const from = sender ? sender.name || sender.email : ''
          deps.notify?.({
            count: result.added,
            ...(from ? { from } : {}),
            ...(latest?.subject ? { subject: latest.subject } : {}),
          })
        },
        listPendingOpsAccountIds: () =>
          (
            db
              .prepare(
                `SELECT DISTINCT p.account_id AS accountId
                 FROM pending_ops p JOIN accounts a ON a.id = p.account_id
                 WHERE p.status = 'pending'
                   AND (p.next_attempt_at IS NULL OR p.next_attempt_at <= ?)
                   AND a.type = 'imap' AND a.enabled = 1 AND a.removed_at IS NULL
                   AND a.imap_host IS NOT NULL AND a.imap_port IS NOT NULL`,
              )
              .all(now()) as Array<{ accountId: string }>
          ).map((row) => row.accountId),
        flushPendingOps: async (accountId) => {
          await flushPendingOpsForAccount(accountId)
        },
        onError: (scope, accountId, error) => {
          logSync({
            scope: scope === 'pending' ? 'flush' : 'sync',
            accountId: accountId ?? 'system',
            message: `后台${scope === 'pending' ? '回写重试' : '收信'}失败：${error instanceof Error ? error.message : String(error)}`,
          })
        },
      },
      deps.backgroundSync,
    )
    backgroundScheduler.start()
  }

  const ensureImapBodyLoaded = async (row: MessageRow): Promise<MessageRow> => {
    if (row.is_header_only !== 1 || row.uid == null) return row
    // 延迟抓取正文：仅 IMAP 头部邮件按需下载，失败时保留头部并返回原记录
    const detail = db
      .prepare('SELECT m.*, f.remote_path AS folder_remote_path FROM messages m LEFT JOIN folders f ON f.id = m.folder_id WHERE m.id = ?')
      .get(row.id) as (MessageRow & { folder_remote_path: string | null }) | undefined
    if (!detail || !detail.folder_remote_path || detail.uid == null) return row
    const account = getAccountRow(detail.account_id)
    if (!account || account.type !== 'imap' || !account.imap_host || !account.imap_port) return row
    const secret = revealAccountSecret(account)
    if (!secret.ok) return row
    const adapter = createImapClient({
      host: account.imap_host,
      port: account.imap_port,
      security: normalizeSecurity(account.imap_security),
      username: account.username || account.email,
      password: secret.password,
      timeoutMs: 20_000,
    })
    try {
      const { raw, oversized } = await adapter.fetchRawBody(detail.folder_remote_path, detail.uid)
      if (oversized) return row
      const parsed = await runParseInWorker(raw, { includeAttachmentContent: false })
      const oldFlags = parseFlags(detail.flags)
      const oldNames = parseAttachmentNames(detail.attachment_names)
      const oldFrom = parseAddressList(detail.from_json)
      const oldTo = parseAddressList(detail.to_json)
      const oldCc = parseAddressList(detail.cc_json)
      const attachmentNames = parsed.attachments.length > 0
        ? parsed.attachments.map((item) => item.filename)
        : oldNames
      write.upsertMessage({
        id: detail.id,
        accountId: detail.account_id,
        folderId: detail.folder_id,
        threadId: detail.thread_id,
        subject: parsed.subject || detail.subject,
        bodyText: parsed.text,
        bodyHtml: parsed.html || undefined,
        snippet: parsed.text.slice(0, 160),
        attachmentNames,
        sentAt: parsed.date ?? (detail.sent_at || now()),
        receivedAt: detail.received_at || now(),
        messageId: parsed.messageId ?? detail.message_id ?? undefined,
        uid: detail.uid,
        inReplyTo: parsed.inReplyTo ?? detail.in_reply_to ?? undefined,
        references: parsed.references ?? detail.references_json ?? undefined,
        from: parsed.from.length > 0 ? parsed.from : oldFrom,
        to: parsed.to.length > 0 ? parsed.to : oldTo,
        cc: parsed.cc.length > 0 ? parsed.cc : oldCc,
        flags: {
          seen: oldFlags.seen === true,
          flagged: oldFlags.flagged === true,
          answered: oldFlags.answered === true,
          draft: oldFlags.draft === true,
          deleted: oldFlags.deleted === true,
          forwarded: oldFlags.forwarded === true,
        },
        hasAttachments: attachmentNames.length > 0,
        isHeaderOnly: false,
        sizeBytes: raw.length,
        degradedFlags: parsed.degradedFlags,
      })
      write.upsertAttachments(detail.id, parsed.attachments.map(toAttachmentMetadata))
      db.prepare('UPDATE messages SET body_loaded = 1 WHERE id = ?').run(detail.id)
      // 正文到位后再次执行自动规则（命中记录保证幂等），并为尚未分类的邮件补入标签队列。
      processNewMessages(detail.account_id, [detail.id])
      return {
        ...row,
        subject: parsed.subject || row.subject,
        snippet: parsed.text.slice(0, 160),
        body_html: parsed.html || null,
        body_text: parsed.text,
        is_header_only: 0,
        body_loaded: 1,
        has_attachments: attachmentNames.length > 0 ? 1 : 0,
        attachment_names: JSON.stringify(attachmentNames),
      }
    } catch {
      return row
    } finally {
      await adapter.logout().catch(() => undefined)
    }
  }

  // 重算目录缓存计数（total_count / unread_count），避免本地操作后计数与邮件实际状态不一致。
  // 草稿目录的事实来源是 outbox.state='draft'（P2-1/O-5），与 mail:listFolders 的实时子查询保持同一口径。
  const recountFolderCounts = (folderIds: Array<string | null | undefined>): void => {
    const unique = Array.from(new Set(folderIds.filter((id): id is string => Boolean(id))))
    if (unique.length === 0) return
    const folderQuery = db.prepare('SELECT account_id, role FROM folders WHERE id = ?')
    const messageQuery = db.prepare(`SELECT COUNT(*) AS total,
        COALESCE(SUM(CASE WHEN json_extract(flags, '$.seen') = 0 OR json_extract(flags, '$.seen') IS NULL THEN 1 ELSE 0 END), 0) AS unread
      FROM messages WHERE folder_id = ?`)
    const draftQuery = db.prepare("SELECT COUNT(*) AS total FROM outbox WHERE account_id = ? AND state = 'draft'")
    const update = db.prepare('UPDATE folders SET total_count = ?, unread_count = ?, updated_at = ? WHERE id = ?')
    const updatedAt = now()
    for (const folderId of unique) {
      const folder = folderQuery.get(folderId) as { account_id: string; role: string } | undefined
      if (!folder) continue
      if (folder.role === 'drafts') {
        const counts = draftQuery.get(folder.account_id) as { total: number }
        update.run(counts.total, 0, updatedAt, folderId)
      } else {
        const counts = messageQuery.get(folderId) as { total: number; unread: number }
        update.run(counts.total, counts.unread, updatedAt, folderId)
      }
    }
  }

  const recountAccountFolders = (accountId: string): void => {
    const rows = db.prepare('SELECT id FROM folders WHERE account_id = ?').all(accountId) as Array<{ id: string }>
    recountFolderCounts(rows.map((row) => row.id))
  }

  const appendSentCopy = (
    account: AccountRow,
    outboxId: string,
    draft: OutboxDraft,
    sentAt: number,
    smtpMessageId: string | null = null,
    remotePath: string | null = null,
  ): void => {
    let folder = db
      .prepare(`SELECT id, remote_path FROM folders WHERE account_id = ? AND role = 'sent'
        ORDER BY CASE WHEN remote_path IS NOT NULL THEN 0 ELSE 1 END, created_at ASC LIMIT 1`)
      .get(account.id) as { id: string; remote_path: string | null } | undefined
    if (!folder) {
      const folderId = randomUUID()
      db.prepare(`INSERT INTO folders(id, account_id, remote_path, name, role, sync_state, created_at, updated_at)
        VALUES (?, ?, ?, '已发送', 'sent', 'idle', ?, ?)`)
        .run(folderId, account.id, remotePath, sentAt, sentAt)
      folder = { id: folderId, remote_path: remotePath }
    } else if (remotePath && !folder.remote_path) {
      db.prepare('UPDATE folders SET remote_path = ?, updated_at = ? WHERE id = ?').run(remotePath, sentAt, folder.id)
      folder = { ...folder, remote_path: remotePath }
    }
    const from = [{ name: account.display_name || account.email, email: account.email }]
    const to = draft.to.map((email) => ({ name: '', email }))
    const cc = draft.cc.map((email) => ({ name: '', email }))
    const bcc = (draft.bcc ?? []).map((email) => ({ name: '', email }))
    const attachmentNames = (draft.attachments ?? []).map((item) => item.filename)
    // 服务器副本可能已先同步（仅头信息）：直接补正文到该条，避免「已发送」出现两条
    if (smtpMessageId) {
      const synced = db
        .prepare('SELECT id FROM messages WHERE account_id = ? AND message_id = ? LIMIT 1')
        .get(account.id, smtpMessageId) as { id: string } | undefined
      if (synced) {
        write.fillLocalBody(synced.id, { bodyText: draft.bodyText, bodyHtml: draft.bodyHtml, attachmentNames })
        return
      }
    }
    const threadId = resolveThread(db, account.id, {
      subject: draft.subject,
      from,
      to,
      cc,
      sentAt,
      snippet: draft.bodyText.slice(0, 160),
    })
    write.upsertMessage({
      id: `sent:${account.id}:${outboxId}`,
      accountId: account.id,
      folderId: folder.id,
      threadId,
      subject: draft.subject,
      bodyText: draft.bodyText,
      bodyHtml: draft.bodyHtml,
      attachmentNames,
      sentAt,
      receivedAt: sentAt,
      from,
      to,
      cc,
      bcc,
      flags: { seen: true },
      hasAttachments: attachmentNames.length > 0,
      isHeaderOnly: false,
      source: 'send',
      ...(smtpMessageId ? { messageId: smtpMessageId } : {}),
    })
    refreshThread(db, threadId)
    recountFolderCounts([folder.id])
  }

  // 发送/追加服务器副本前解析附件与所选签名；结果只保存在当前进程内存，不写回 draft_json。
  const resolveOutboxDraftForDelivery = async (outboxRow: OutboxRow): Promise<OutboxDraft> => {
    const draft = parseOutboxDraft(outboxRow)
    if (draft.attachments && draft.attachments.length > 0) {
      let totalBytes = 0
      const resolvedAttachments: NonNullable<OutboxDraft['attachments']> = []
      for (const attachment of draft.attachments) {
        if (!attachment.stagedId) {
          throw new Error(`附件「${attachment.filename}」缺少本地暂存文件，请重新添加后再发送`)
        }
        const filePath = resolveStagedAttachmentPath(attachment.stagedId)
        if (!filePath) throw new Error(`附件「${attachment.filename}」暂存位置无效，请重新添加后再发送`)
        let stat
        try {
          stat = await fsPromises.stat(filePath)
        } catch {
          throw new Error(`附件「${attachment.filename}」已过期或不存在，请重新添加后再发送`)
        }
        if (!stat.isFile()) throw new Error(`附件「${attachment.filename}」不是有效文件，请重新添加后再发送`)
        totalBytes += stat.size
        if (totalBytes > MAX_SEND_ATTACHMENT_BYTES) {
          throw new Error('附件总大小超过 25MB 上限，请移除部分附件后重新发送')
        }
        resolvedAttachments.push({ ...attachment, size: stat.size, path: filePath })
      }
      draft.attachments = resolvedAttachments
    }
    const signatureId = draft.signatureId?.trim()
    if (signatureId) {
      const setting = db.prepare('SELECT value_json FROM app_settings WHERE key = ?').get(SIGNATURES_SETTING_KEY) as
        | { value_json: string }
        | undefined
      if (setting) {
        try {
          const signature = normalizeSignatures(JSON.parse(setting.value_json)).find((item) => item.id === signatureId)
          const content = signature?.content.trim() ?? ''
          if (content) {
            const signatureHtml = content
              .replace(/&/g, '&amp;')
              .replace(/</g, '&lt;')
              .replace(/>/g, '&gt;')
              .replace(/\n/g, '<br/>')
            if (draft.bodyHtml) {
              draft.bodyHtml = `${draft.bodyHtml}<div class="mailagent-signature" style="margin-top:16px">${signatureHtml}</div>`
            }
            draft.bodyText = draft.bodyText.trim()
              ? `${draft.bodyText}\n\n-- \n${content}`
              : `-- \n${content}`
          }
        } catch {
          // 签名数据损坏时保持无签名发送，不阻断已经明确触发的发信。
        }
      }
    }
    return draft
  }

  const remoteDraftMessageId = (draftId: string): string => `<draft-${draftId}@mail-agent.local>`

  const findRemoteDraftsFolder = async (
    adapter: ImapSyncClientLike,
    accountId: string,
  ): Promise<string | null> => {
    const local = db
      .prepare("SELECT remote_path FROM folders WHERE account_id = ? AND role = 'drafts' ORDER BY created_at ASC LIMIT 1")
      .get(accountId) as { remote_path: string | null } | undefined
    if (local?.remote_path) return local.remote_path
    const folders = await adapter.listFolders()
    const found = folders.find((folder) => folder.role === 'drafts')
    if (!found) return null
    if (local) {
      db.prepare("UPDATE folders SET remote_path = ?, delimiter = ?, updated_at = ? WHERE account_id = ? AND role = 'drafts'")
        .run(found.path, found.delimiter, now(), accountId)
    }
    return found.path
  }

  // 服务器草稿以本地 outbox id 派生的稳定 Message-ID 标识：每次保存先 APPEND 新副本，成功后删除同 Message-ID 的旧副本。
  // 这样无需额外数据库列，也能在重试/多副本情况下收敛到一份草稿；本地保存永远不依赖此网络步骤成功。
  const syncRemoteDraft = async (
    account: AccountRow,
    draftId: string,
    timestamp: number,
  ): Promise<{ synced: true } | { synced: false; error: string }> => {
    if (account.type !== 'imap' || !account.imap_host || !account.imap_port) return { synced: true }
    const run = await runWithAccountImap(account.id, async (adapter) => {
      const folderPath = await findRemoteDraftsFolder(adapter, account.id)
      if (!folderPath) throw new Error('服务器上没有草稿目录')
      if (!adapter.appendMessage) throw new Error('当前 IMAP 客户端不支持追加草稿')
      if (!adapter.searchMessageId) throw new Error('当前 IMAP 客户端不支持按 Message-ID 搜索草稿')
      if (!adapter.purgeMessage) throw new Error('当前 IMAP 客户端不支持清理旧草稿副本')
      const messageId = remoteDraftMessageId(draftId)
      const oldUids = await adapter.searchMessageId(folderPath, messageId)
      if (oldUids === null) throw new Error('服务器不支持按 Message-ID 搜索，无法安全同步草稿')
      const draft = await resolveOutboxDraftForDelivery(outbox.get(draftId))
      const raw = await buildRawMimeMessage({
        draft,
        from: { name: account.display_name || account.email, address: account.email },
        messageId,
        date: new Date(timestamp),
      })
      await adapter.appendMessage(folderPath, raw, ['\\Draft', '\\Seen'], new Date(timestamp))
      // 只有新副本确认写入后才清理旧副本，避免更新过程中短暂丢失服务器草稿。
      for (const uid of oldUids) {
        await adapter.purgeMessage({
          localMessageId: '',
          remoteId: null,
          uid,
          folderRemotePath: folderPath,
        })
      }
      return folderPath
    })
    return run.ok
      ? { synced: true }
      : { synced: false, error: run.failure.message ?? '服务器草稿同步失败' }
  }

  const removeRemoteDraftCopies = async (
    account: AccountRow,
    draftId: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    if (account.type !== 'imap' || !account.imap_host || !account.imap_port) return { ok: true }
    const run = await runWithAccountImap(account.id, async (adapter) => {
      const folderPath = await findRemoteDraftsFolder(adapter, account.id)
      if (!folderPath) return
      if (!adapter.searchMessageId) throw new Error('当前 IMAP 客户端不支持按 Message-ID 搜索草稿')
      if (!adapter.purgeMessage) throw new Error('当前 IMAP 客户端不支持清理旧草稿副本')
      const uids = await adapter.searchMessageId(folderPath, remoteDraftMessageId(draftId))
      if (uids === null) throw new Error('服务器不支持按 Message-ID 搜索，无法安全管理服务器草稿')
      for (const uid of uids) {
        await adapter.purgeMessage({
          localMessageId: '',
          remoteId: null,
          uid,
          folderRemotePath: folderPath,
        })
      }
    })
    return run.ok ? { ok: true } : { ok: false, error: run.failure.message ?? '服务器草稿清理失败' }
  }

  // 发信依赖按记录所属账号即时解析，供“立即发送/重试”与后台调度器共用同一套投递逻辑
  const outboxSendDeps: OutboxSendDeps = {
    send: async (outboxRow) => {
      const account = getAccountRow(outboxRow.account_id)
      if (!account) throw new Error('账号不存在')
      const secret = revealAccountSecret(account)
      if (!secret.ok) throw new Error(secret.failure.message ?? '无法读取账号密码')
      if (!account.smtp_host || !account.smtp_port) throw new Error('账号未配置发信服务器，请先在账号设置中完善配置')
      const config: SmtpSenderConfig = {
        host: account.smtp_host,
        port: account.smtp_port,
        security: normalizeSecurity(account.smtp_security),
        auth: { username: account.username || account.email, password: secret.password },
        timeoutMs: 20_000,
      }
      const sender = new SmtpSender({
        config,
        from: account.email,
        ...(deps.createSmtpTransport ? { createTransport: (cfg: SmtpSenderConfig) => deps.createSmtpTransport!(cfg) } : {}),
      })
      const draft = await resolveOutboxDraftForDelivery(outboxRow)
      const info = await sender.send(draft)
      return { messageId: info.messageId }
    },
    appendToSent: async (outboxRow) => {
      const account = getAccountRow(outboxRow.account_id)
      if (!account) return
      const saved = db.prepare('SELECT smtp_message_id FROM outbox WHERE id = ?').get(outboxRow.id) as
        | { smtp_message_id: string | null }
        | undefined
      const draft = await resolveOutboxDraftForDelivery(outboxRow)
      const sentAt = now()
      let remoteSentPath: string | null = null
      let remoteError: unknown = null

      // IMAP 账号额外写入服务器“已发送”目录；失败不回滚 SMTP 已投递事实，
      // 由 outbox.sent_append_failed 记录并在发件箱中提示用户。
      if (account.type === 'imap' && account.imap_host && account.imap_port) {
        const secret = revealAccountSecret(account)
        if (!secret.ok) {
          remoteError = new Error(secret.failure.message ?? '无法读取账号密码，无法写入服务器已发送副本')
        } else {
          const adapter = createImapClient({
            host: account.imap_host,
            port: account.imap_port,
            security: normalizeSecurity(account.imap_security),
            username: account.username || account.email,
            password: secret.password,
            timeoutMs: 20_000,
          })
          try {
            const localSent = db
              .prepare("SELECT remote_path FROM folders WHERE account_id = ? AND role = 'sent' ORDER BY created_at ASC LIMIT 1")
              .get(account.id) as { remote_path: string | null } | undefined
            remoteSentPath = localSent?.remote_path ?? null
            if (!remoteSentPath) {
              const remoteFolders = await adapter.listFolders()
              remoteSentPath = remoteFolders.find((folder) => folder.role === 'sent')?.path ?? null
            }
            if (!remoteSentPath) throw new Error('服务器上没有已发送目录，无法写入服务器副本')
            if (!adapter.appendMessage) throw new Error('当前 IMAP 客户端不支持追加已发送副本')
            const raw = await buildRawMimeMessage({
              draft,
              from: { name: account.display_name || account.email, address: account.email },
              messageId: saved?.smtp_message_id ?? null,
              date: new Date(sentAt),
            })
            await adapter.appendMessage(remoteSentPath, raw, ['\\Seen'], new Date(sentAt))
            logSync({
              scope: 'sync',
              accountId: account.id,
              message: `已向服务器目录追加已发送副本：${remoteSentPath}`,
            })
          } catch (error) {
            remoteError = error
            logSync({
              scope: 'sync',
              accountId: account.id,
              message: `追加服务器已发送副本失败：${error instanceof Error ? error.message : String(error)}`,
            })
          } finally {
            await adapter.logout().catch(() => undefined)
          }
        }
      }

      try {
        appendSentCopy(account, outboxRow.id, draft, sentAt, saved?.smtp_message_id ?? null, remoteSentPath)
      } finally {
        // SMTP 已成功，无论服务器副本追加是否成功都清理暂存附件，避免永久占用本地空间。
        await removeStagedAttachmentFiles(
          (draft.attachments ?? []).flatMap((attachment) => attachment.stagedId ? [attachment.stagedId] : []),
        )
      }
      if (remoteError) throw remoteError instanceof Error ? remoteError : new Error('追加服务器已发送副本失败')
    },
  }

  const processOutboxRow = async (id: string): Promise<OutboxRow> => {
    return await outbox.processById(id, outboxSendDeps)
  }

  // 队列驱动：主进程定时推进 scheduled/retry_wait（此前无任何调用方，队列状态永不前进）
  if (deps.outboxScheduler) {
    const scheduler = new OutboxScheduler(outbox, () => outboxSendDeps, deps.outboxScheduler)
    scheduler.start()
  }

  const loadLabels = (messageId: string): Array<{ name: string; source: string }> =>
    db
      .prepare('SELECT l.name AS name, ml.source AS source FROM message_labels ml JOIN labels l ON l.id = ml.label_id WHERE ml.message_id = ? ORDER BY l.name ASC')
      .all(messageId) as Array<{ name: string; source: string }>

  const loadAttachments = (messageId: string, namesJson: string): AttachmentDto[] => {
    const rows = db
      .prepare('SELECT id, filename, content_type, size_bytes, state, text_status FROM attachments WHERE message_id = ? ORDER BY rowid ASC')
      .all(messageId) as Array<{
      id: string
      filename: string
      content_type: string | null
      size_bytes: number
      state: string
      text_status: string
    }>
    if (rows.length > 0) {
      return rows.map((row) => ({
        id: row.id,
        name: row.filename,
        sizeBytes: row.size_bytes,
        contentType: row.content_type,
        state: row.state,
        textStatus: row.text_status,
      }))
    }
    return parseAttachmentNames(namesJson).map((name, index) => ({
      id: `${messageId}:attachment:${index}`,
      name,
      sizeBytes: 0,
      contentType: null,
      state: 'remote',
      textStatus: 'none',
    }))
  }

  const toMessageDto = (row: MessageRow, withBody: boolean): MessageDto => {
    const flags = parseFlags(row.flags)
    const fromList = parseAddressList(row.from_json)
    const aiSummary = row.ai_summary_json ?? null
    return {
      id: row.id,
      accountId: row.account_id,
      folderId: row.folder_id,
      threadId: row.thread_id,
      from: fromList[0] ?? { name: '', email: '' },
      to: parseAddressList(row.to_json),
      cc: parseAddressList(row.cc_json),
      subject: row.subject,
      snippet: row.snippet ?? '',
      bodyHtml: withBody ? row.body_html : null,
      bodyText: withBody ? row.body_text : null,
      sentAt: row.sent_at,
      receivedAt: row.received_at,
      unread: flags.seen !== true,
      starred: flags.flagged === true,
      answered: flags.answered === true,
      important: normalizeImportance(row.importance),
      labels: loadLabels(row.id),
      attachments: loadAttachments(row.id, row.attachment_names),
      hasAttachments: row.has_attachments === 1,
      threadCount: row.thread_count,
      aiCategory: row.ai_category_meta,
      aiSummaryJson: aiSummary,
    }
  }

  const messageSelect = `SELECT m.*,
      (SELECT COUNT(*) FROM messages m2 WHERE m2.thread_id = m.thread_id) AS thread_count,
      (SELECT am.category FROM message_ai_meta am WHERE am.message_id = m.id) AS ai_category_meta
    FROM messages m`

  // 账号管理服务：删除/批量删除/编辑/列表/导出/审计统一做参数与权限校验
  const accountManagement = new AccountManagementService(db, {
    now: () => now(),
    removeSecret: deps.vault ? (ref) => deps.vault!.remove(ref) : undefined,
  })

  const accountFailure = (error: unknown): IpcFailure => {
    if (error instanceof AccountManagementError) {
      return { ok: false, code: error.code, message: error.message }
    }
    return { ok: false, code: 'INTERNAL_ERROR', message: error instanceof Error ? error.message : '账号操作失败' }
  }

  const handlers: IpcHandlers = {
    'accounts:list': async () => {
      const rows = db.prepare('SELECT * FROM accounts WHERE removed_at IS NULL ORDER BY is_default DESC, created_at ASC').all() as AccountRow[]
      return ok({ accounts: rows.map(toAccountDto) })
    },

    'accounts:delete': async (payload) => {
      const parsed = parsePayload(accountDeleteSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        const result = accountManagement.remove(parsed.data.accountId, {
          confirmEmail: parsed.data.confirmEmail,
          purgeData: parsed.data.purgeData,
        })
        return ok(result)
      } catch (error) {
        return accountFailure(error)
      }
    },

    'accounts:batchDelete': async (payload) => {
      const parsed = parsePayload(accountBatchDeleteSchema, payload)
      if (!parsed.ok) return parsed.failure
      const { accountIds, confirmCount, purgeData } = parsed.data
      if (confirmCount !== accountIds.length) {
        return validationFailure('确认数量与待删除账号数量不一致，已阻止批量删除')
      }
      const result = accountManagement.batchRemove(accountIds, { purgeData })
      if (result.succeeded.length === 0 && result.failed.length > 0) {
        return { ok: false, code: 'FORBIDDEN', message: result.failed[0].message }
      }
      return ok(result)
    },

    'accounts:update': async (payload) => {
      const parsed = parsePayload(accountUpdateSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        const account = accountManagement.update(parsed.data.accountId, parsed.data.patch)
        return ok({ account })
      } catch (error) {
        return accountFailure(error)
      }
    },

    'accounts:batchUpdate': async (payload) => {
      const parsed = parsePayload(accountBatchUpdateSchema, payload)
      if (!parsed.ok) return parsed.failure
      return ok(accountManagement.batchUpdate(parsed.data.accountIds, parsed.data.patch))
    },

    'accounts:data': async (payload) => {
      const parsed = parsePayload(accountDataQuerySchema, payload ?? {})
      if (!parsed.ok) return parsed.failure
      try {
        return ok(accountManagement.listData(parsed.data))
      } catch (error) {
        return accountFailure(error)
      }
    },

    'accounts:export': async (payload) => {
      const parsed = parsePayload(accountExportSchema, payload ?? {})
      if (!parsed.ok) return parsed.failure
      try {
        return ok(accountManagement.exportCsv(parsed.data))
      } catch (error) {
        return accountFailure(error)
      }
    },

    'accounts:audit': async (payload) => {
      const parsed = parsePayload(accountAuditQuerySchema, payload ?? {})
      if (!parsed.ok) return parsed.failure
      try {
        return ok(accountManagement.listAudit(parsed.data))
      } catch (error) {
        return accountFailure(error)
      }
    },

    // 本地草稿：写入 outbox 的 draft 状态记录，可再次打开继续编辑
    'drafts:save': async (payload) => {
      const parsed = parsePayload(draftSaveSchema, payload)
      if (!parsed.ok) return parsed.failure
      const account = getAccountRow(parsed.data.accountId)
      if (!account) return notFoundFailure('账号不存在')
      const timestamp = now()
      const draftAttachments = parsed.data.draft.attachments ?? []
      const draftJson = JSON.stringify({
        subject: parsed.data.draft.subject ?? '',
        bodyText: parsed.data.draft.bodyText ?? '',
        bodyHtml: parsed.data.draft.bodyHtml,
        to: parsed.data.draft.to ?? [],
        cc: parsed.data.draft.cc ?? [],
        bcc: parsed.data.draft.bcc ?? [],
        signatureId: parsed.data.draft.signatureId ?? null,
        attachments: draftAttachments,
      })
      let id = parsed.data.id
      if (id) {
        // P2-1/O-5：带 id 保存必须命中既有 draft 行。旧实现在 UPDATE 0 行时静默新建，
        // 若 id 指向已发送/已取消等非草稿行，会造成草稿行重复堆积。这里显式区分缺失与状态冲突。
        const existing = db
          .prepare('SELECT account_id, state, draft_json FROM outbox WHERE id = ?')
          .get(id) as { account_id: string; state: string; draft_json: string } | undefined
        if (!existing) return notFoundFailure('草稿不存在或已被删除，请以新草稿保存')
        if (existing.account_id !== parsed.data.accountId) {
          return validationFailure('草稿所属账号与当前账号不一致')
        }
        if (existing.state !== 'draft') {
          return conflictFailure(`该记录当前状态为「${existing.state}」，不是可编辑草稿；请新建草稿保存，避免覆盖发送记录`)
        }
        const updated = db
          .prepare("UPDATE outbox SET account_id = ?, draft_json = ?, attachments_json = ?, state = 'draft', next_attempt_at = NULL, updated_at = ? WHERE id = ? AND state = 'draft'")
          .run(parsed.data.accountId, draftJson, JSON.stringify(draftAttachments), timestamp, id)
        if (updated.changes === 0) return conflictFailure('草稿状态刚发生变化，请刷新草稿箱后重试')
        const currentStagedIds = new Set(draftAttachments.flatMap((item) => item.stagedId ? [item.stagedId] : []))
        const staleIds = stagedIdsFromDraft(existing.draft_json).filter((stagedId) => !currentStagedIds.has(stagedId))
        if (staleIds.length > 0) await removeStagedAttachmentFiles(staleIds)
      } else {
        id = randomUUID()
        db.prepare(
          "INSERT INTO outbox(id, account_id, draft_json, attachments_json, state, created_at, updated_at) VALUES (?, ?, ?, ?, 'draft', ?, ?)",
        ).run(id, parsed.data.accountId, draftJson, JSON.stringify(draftAttachments), timestamp, timestamp)
      }
      const row = db.prepare('SELECT id, account_id, draft_json, updated_at FROM outbox WHERE id = ?').get(id) as DraftRow
      // 草稿增改后同步草稿目录缓存计数（listFolders 本身走实时口径，这里保持缓存列同口径）
      recountAccountFolders(parsed.data.accountId)
      let remoteSynced: boolean | undefined
      let remoteError: string | undefined
      if (account.type === 'imap' && account.imap_host && account.imap_port) {
        const remote = await syncRemoteDraft(account, id, timestamp)
        remoteSynced = remote.synced
        if (!remote.synced) {
          remoteError = remote.error
          logSync({ scope: 'sync', accountId: account.id, message: `草稿保存到本地成功，但服务器副本同步失败：${remote.error}` })
        }
      }
      return ok({
        draft: toDraftDto(row),
        ...(remoteSynced !== undefined ? { remoteSynced } : {}),
        ...(remoteError ? { remoteError } : {}),
      })
    },

    'drafts:list': async (payload) => {
      const parsed = parsePayload(draftListSchema, payload ?? {})
      if (!parsed.ok) return parsed.failure
      const accountId = parsed.data?.accountId
      const rows = (
        accountId
          ? db.prepare("SELECT id, account_id, draft_json, updated_at FROM outbox WHERE state = 'draft' AND account_id = ? ORDER BY updated_at DESC LIMIT 100").all(accountId)
          : db.prepare("SELECT id, account_id, draft_json, updated_at FROM outbox WHERE state = 'draft' ORDER BY updated_at DESC LIMIT 100").all()
      ) as DraftRow[]
      return ok({ drafts: rows.map(toDraftDto) })
    },

    'drafts:delete': async (payload) => {
      const parsed = parsePayload(sendIdSchema, payload)
      if (!parsed.ok) return parsed.failure
      const existing = db
        .prepare("SELECT account_id, draft_json FROM outbox WHERE id = ? AND state = 'draft'")
        .get(parsed.data.id) as { account_id: string; draft_json: string } | undefined
      const result = db.prepare("DELETE FROM outbox WHERE id = ? AND state = 'draft'").run(parsed.data.id)
      let remoteCleanupFailed = false
      let remoteCleanupError: string | undefined
      if (result.changes > 0 && existing) {
        recountAccountFolders(existing.account_id)
        await removeStagedAttachmentFiles(stagedIdsFromDraft(existing.draft_json))
        const account = getAccountRow(existing.account_id)
        if (account?.type === 'imap' && account.imap_host && account.imap_port) {
          const cleanup = await removeRemoteDraftCopies(account, parsed.data.id)
          if (!cleanup.ok) {
            remoteCleanupFailed = true
            remoteCleanupError = cleanup.error
            logSync({ scope: 'sync', accountId: account.id, message: `本地草稿已删除，但服务器副本清理失败：${cleanup.error}` })
          }
        }
      }
      return ok({
        deleted: result.changes > 0,
        ...(remoteCleanupFailed ? { remoteCleanupFailed, remoteCleanupError } : {}),
      })
    },

    // 本地存储统计（数据库/附件缓存/索引），供设置页与搜索页展示真实数值
    'app:storage:stats': async () => {
      const dbFile = (db.prepare('PRAGMA database_list').get() as { file?: string } | undefined)?.file ?? ''
      const sizeOf = (file: string): number => {
        try {
          return statSync(file).size
        } catch {
          return 0
        }
      }
      const stats = searchService.indexStats()
      const attachmentBytes = (db.prepare('SELECT COALESCE(SUM(size_bytes), 0) AS c FROM attachments WHERE local_path IS NOT NULL').get() as { c: number }).c
      const folderCount = (db.prepare('SELECT COUNT(*) AS c FROM folders').get() as { c: number }).c
      const indexBytes = (db
        .prepare("SELECT COALESCE(SUM(LENGTH(subject) + LENGTH(COALESCE(body_text, '')) + LENGTH(attachment_names)), 0) AS c FROM messages")
        .get() as { c: number }).c
      return ok({
        mailDbBytes: sizeOf(dbFile) + sizeOf(`${dbFile}-wal`) + sizeOf(`${dbFile}-shm`),
        attachmentsBytes: attachmentBytes,
        indexBytes,
        messageCount: stats.total,
        indexedCount: stats.indexed,
        folderCount,
      })
    },

    'accounts:save': async (payload) => {
      const parsed = parsePayload(accountSaveSchema, payload)
      if (!parsed.ok) return parsed.failure
      const input = parsed.data
      const duplicate = db
        .prepare('SELECT id, removed_at FROM accounts WHERE email = ? AND type = ? AND id != ?')
        .get(input.email, input.type, input.id ?? '') as { id: string; removed_at: number | null } | undefined
      if (duplicate && duplicate.removed_at === null) return validationFailure('该邮箱与协议组合已存在')
      // 以「保留本地数据」方式移除过的账号再次添加时复用原记录，恢复其历史邮件
      const existing = input.id ? getAccountRow(input.id) : duplicate ? getAccountRow(duplicate.id) : undefined
      if (input.id && !existing) return notFoundFailure('账号不存在')
      if (existing && (existing as unknown as { removed_at?: number | null }).removed_at) {
        db.prepare('UPDATE accounts SET removed_at = NULL WHERE id = ?').run(existing.id)
        ;(existing as unknown as { removed_at?: number | null }).removed_at = null
      }

      let secretRef = existing?.secret_ref ?? null
      if (input.password && input.password.length > 0) {
        if (!deps.vault) return { ok: false, code: 'VAULT_UNAVAILABLE', message: '系统凭据保护不可用，无法保存密码' }
        try {
          if (secretRef) deps.vault.replace(secretRef, input.password)
          else secretRef = deps.vault.store(input.password)
        } catch (error) {
          return {
            ok: false,
            code: 'VAULT_UNAVAILABLE',
            message: error instanceof Error ? error.message : '系统凭据保护不可用',
          }
        }
      } else if (!existing && input.authType === 'password') {
        return validationFailure('密码或授权码不能为空')
      }

      const id = existing?.id ?? randomUUID()
      const imap = endpointValues(input.imap, {
        host: existing?.imap_host ?? null,
        port: existing?.imap_port ?? null,
        security: existing?.imap_security ?? null,
      })
      const smtp = endpointValues(input.smtp, {
        host: existing?.smtp_host ?? null,
        port: existing?.smtp_port ?? null,
        security: existing?.smtp_security ?? null,
      })
      const pop3 = endpointValues(input.pop3, {
        host: existing?.pop3_host ?? null,
        port: existing?.pop3_port ?? null,
        security: existing?.pop3_security ?? null,
      })
      const timestamp = now()
      const values = {
        id,
        type: input.type,
        email: input.email,
        displayName: input.displayName ?? existing?.display_name ?? null,
        providerPreset: input.providerPreset ?? existing?.provider_preset ?? null,
        imapHost: imap.host,
        imapPort: imap.port,
        imapSecurity: imap.security,
        smtpHost: smtp.host,
        smtpPort: smtp.port,
        smtpSecurity: smtp.security,
        pop3Host: pop3.host,
        pop3Port: pop3.port,
        pop3Security: pop3.security,
        pop3Retention: input.pop3Retention ?? existing?.pop3_retention ?? null,
        pop3RetentionDays: input.pop3RetentionDays ?? existing?.pop3_retention_days ?? 7,
        authType: input.authType,
        username: input.username ?? existing?.username ?? input.email,
        secretRef,
        oauthProvider: input.oauthProvider ?? existing?.oauth_provider ?? null,
        oauthTenant: input.oauthTenant ?? existing?.oauth_tenant ?? null,
        status: existing?.status ?? 'offline',
        lastError: existing?.last_error ?? null,
        syncingProgress: existing?.syncing_progress ?? null,
        isDefault: input.isDefault ? 1 : existing?.is_default ?? 0,
        enabled: existing?.enabled ?? 1,
        color: input.color ?? existing?.color ?? null,
        createdAt: existing?.created_at ?? timestamp,
        updatedAt: timestamp,
      }

      db.transaction(() => {
        if (input.isDefault) db.prepare('UPDATE accounts SET is_default = 0 WHERE id != ?').run(id)
        if (existing) {
          db.prepare(`UPDATE accounts SET type=@type, email=@email, display_name=@displayName, provider_preset=@providerPreset,
              imap_host=@imapHost, imap_port=@imapPort, imap_security=@imapSecurity,
              smtp_host=@smtpHost, smtp_port=@smtpPort, smtp_security=@smtpSecurity,
              pop3_host=@pop3Host, pop3_port=@pop3Port, pop3_security=@pop3Security,
              pop3_retention=@pop3Retention, pop3_retention_days=@pop3RetentionDays,
              auth_type=@authType, username=@username, secret_ref=@secretRef,
              oauth_provider=@oauthProvider, oauth_tenant=@oauthTenant,
              is_default=@isDefault, enabled=@enabled, color=@color, updated_at=@updatedAt
            WHERE id=@id`).run(values)
        } else {
          db.prepare(`INSERT INTO accounts(id, type, email, display_name, provider_preset,
              imap_host, imap_port, imap_security, smtp_host, smtp_port, smtp_security,
              pop3_host, pop3_port, pop3_security, pop3_retention, pop3_retention_days,
              auth_type, username, secret_ref, oauth_provider, oauth_tenant, status, last_error,
              syncing_progress, is_default, enabled, color, created_at, updated_at)
            VALUES (@id, @type, @email, @displayName, @providerPreset,
              @imapHost, @imapPort, @imapSecurity, @smtpHost, @smtpPort, @smtpSecurity,
              @pop3Host, @pop3Port, @pop3Security, @pop3Retention, @pop3RetentionDays,
              @authType, @username, @secretRef, @oauthProvider, @oauthTenant, @status, @lastError,
              @syncingProgress, @isDefault, @enabled, @color, @createdAt, @updatedAt)`).run(values)
        }
      })()

      const saved = getAccountRow(id)
      if (!saved) return notFoundFailure('账号保存失败')
      return ok({ account: toAccountDto(saved) })
    },

    'accounts:test': async (payload) => {
      const parsed = parsePayload(accountTestSchema, payload)
      if (!parsed.ok) return parsed.failure
      if (!deps.connectivity) return notAvailable('连通性测试不可用')
      const input = parsed.data
      const creds: MailCredentials = {
        endpoint: { host: input.host, port: input.port, security: input.security },
        username: input.username,
        password: input.password,
      }
      const result =
        input.protocol === 'imap'
          ? await deps.connectivity.testImap(creds)
          : input.protocol === 'smtp'
            ? await deps.connectivity.testSmtp(creds)
            : await deps.connectivity.testPop3(creds)
      return ok({ result })
    },

    'accounts:sync': async (payload) => {
      const parsed = parsePayload(accountsSyncSchema, payload ?? {})
      if (!parsed.ok) return parsed.failure
      let rows: AccountRow[]
      if (parsed.data.accountId) {
        const row = getAccountRow(parsed.data.accountId)
        if (!row) return notFoundFailure('账号不存在')
        rows = [row]
      } else {
        rows = db
          .prepare('SELECT * FROM accounts WHERE enabled = 1 AND removed_at IS NULL ORDER BY is_default DESC, created_at ASC')
          .all() as AccountRow[]
      }
      if (rows.length === 0) return ok({ results: [], totalAdded: 0, succeeded: 0, failed: 0 })
      const results: AccountSyncResultDto[] = []
      for (const row of rows) {
        results.push(await syncAccountRow(row))
      }
      return ok({
        results,
        totalAdded: results.reduce((sum, item) => sum + item.added, 0),
        succeeded: results.filter((item) => item.status === 'ok').length,
        failed: results.filter((item) => item.status !== 'ok').length,
      })
    },

    'accounts:oauthStart': async () => notAvailable('Outlook OAuth 授权暂未接入，请使用应用密码或授权码'),

    'mail:listMessages': async (payload) => {
      const parsed = parsePayload(listMessagesSchema, payload ?? {})
      if (!parsed.ok) return parsed.failure
      const input = parsed.data
      const filters: string[] = []
      const params: Record<string, unknown> = {}
      if (input.accountId) {
        filters.push('m.account_id = @accountId')
        params.accountId = input.accountId
      }
      if (input.folderId) {
        filters.push('m.folder_id = @folderId')
        params.folderId = input.folderId
      }
      if (input.inboxOnly) {
        filters.push("m.folder_id IN (SELECT id FROM folders WHERE role = 'inbox')")
      }
      if (input.label) {
        filters.push(
          'EXISTS (SELECT 1 FROM message_labels ml JOIN labels l ON l.id = ml.label_id WHERE ml.message_id = m.id AND l.name = @label)',
        )
        params.label = input.label
      }
      if (input.query && input.query.trim().length > 0) {
        filters.push("(m.subject LIKE @like ESCAPE '\\' OR COALESCE(m.snippet, '') LIKE @like ESCAPE '\\')")
        params.like = `%${input.query.trim().replace(/[%_]/g, (c) => '\\' + c)}%`
      }
      const smartView = input.smartView ?? 'all'
      if (smartView === 'unread') filters.push("COALESCE(json_extract(m.flags, '$.seen'), 0) = 0")
      if (smartView === 'starred') filters.push("COALESCE(json_extract(m.flags, '$.flagged'), 0) = 1")
      if (smartView === 'attachment') filters.push('m.has_attachments = 1')
      if (smartView === 'important') {
        filters.push(
          "(m.importance = 'high' OR EXISTS (SELECT 1 FROM message_ai_meta am WHERE am.message_id = m.id AND am.importance = 'high'))",
        )
      }
      if (smartView === 'action') {
        filters.push(
          "(EXISTS (SELECT 1 FROM message_labels ml JOIN labels l ON l.id = ml.label_id WHERE ml.message_id = m.id AND l.name = '待处理') OR EXISTS (SELECT 1 FROM message_ai_meta am WHERE am.message_id = m.id AND am.category = '需回复'))",
        )
      }
      // 标签与智能视图是跨目录视图，已移入“已删除”的邮件不应继续出现在其中
      if (input.label || smartView !== 'all') {
        filters.push("m.folder_id NOT IN (SELECT id FROM folders WHERE role = 'trash')")
      }
      const where = filters.length > 0 ? `WHERE ${filters.join(' AND ')}` : ''

      const countRow = db.prepare(`SELECT COUNT(*) AS c FROM messages m ${where}`).get(params) as { c: number }
      const total = countRow.c

      const sortExpr = input.sort === 'sender'
        ? "COALESCE(json_extract(m.from_json, '$[0].email'), '')"
        : input.sort === 'subject'
          ? 'm.subject'
          : 'm.sent_at'
      const direction = input.order === 'asc' ? 'ASC' : 'DESC'
      const limit = input.limit ?? 50
      const offset = input.cursor ? Math.max(0, Number.parseInt(input.cursor, 10) || 0) : 0

      const rows = db
        .prepare(`${messageSelect} ${where} ORDER BY ${sortExpr} ${direction}, m.id ASC LIMIT @limit OFFSET @offset`)
        .all({ ...params, limit, offset }) as MessageRow[]
      const items = rows.map((row) => toMessageDto(row, false))
      const nextOffset = offset + items.length
      return ok({ items, total, nextCursor: nextOffset < total ? String(nextOffset) : null })
    },

    'mail:listFolders': async (payload) => {
      const parsed = parsePayload(listFoldersSchema, payload ?? {})
      if (!parsed.ok) return parsed.failure
      const params: Record<string, unknown> = {}
      let where = 'WHERE f.hidden = 0'
      if (parsed.data.accountId) {
        where += ' AND f.account_id = @accountId'
        params.accountId = parsed.data.accountId
      }
      const rows = db
        .prepare(
          `SELECT f.id, f.account_id, f.name, f.role, f.parent_id,
              CASE WHEN f.role = 'drafts'
                THEN (SELECT COUNT(*) FROM outbox o WHERE o.account_id = f.account_id AND o.state = 'draft')
                ELSE (SELECT COUNT(*) FROM messages m WHERE m.folder_id = f.id)
              END AS total_count,
              CASE WHEN f.role = 'drafts' THEN 0
                ELSE (SELECT COUNT(*) FROM messages m WHERE m.folder_id = f.id
                 AND COALESCE(json_extract(m.flags, '$.seen'), 0) = 0)
              END AS unread_count
            FROM folders f ${where}
            ORDER BY CASE f.role WHEN 'inbox' THEN 0 WHEN 'sent' THEN 1 WHEN 'drafts' THEN 2
              WHEN 'archive' THEN 3 WHEN 'trash' THEN 4 WHEN 'junk' THEN 5 ELSE 6 END,
              f.created_at ASC, f.id ASC`,
        )
        .all(params) as Array<{
        id: string
        account_id: string
        name: string
        role: string
        parent_id: string | null
        unread_count: number
        total_count: number
      }>
      return ok({
        folders: rows.map((row) => ({
          id: row.id,
          accountId: row.account_id,
          name: row.name,
          role: row.role,
          parentId: row.parent_id,
          unreadCount: row.unread_count,
          totalCount: row.total_count,
        })),
      })
    },

    'mail:folderAction': async (payload) => {
      const parsed = parsePayload(
        z.discriminatedUnion('action', [
          z.object({ action: z.literal('create'), accountId: z.string().min(1), parentFolderId: z.string().min(1), name: z.string().min(1).max(80) }),
          z.object({ action: z.literal('rename'), folderId: z.string().min(1), name: z.string().min(1).max(80) }),
          z.object({ action: z.enum(['delete', 'empty', 'markSeen']), folderId: z.string().min(1) }),
        ]),
        payload,
      )
      if (!parsed.ok) return parsed.failure
      const service = new MailContextMenuService(db, { now: deps.now })
      const accountOfFolder = (folderId: string): string | null => {
        const row = db.prepare('SELECT account_id FROM folders WHERE id = ?').get(folderId) as { account_id: string } | undefined
        return row?.account_id ?? null
      }
      const readFolder = (folderId: string) =>
        db
          .prepare('SELECT id, account_id, remote_path, role, delimiter, parent_id, name FROM folders WHERE id = ?')
          .get(folderId) as
          | {
              id: string
              account_id: string
              remote_path: string | null
              role: string
              delimiter: string | null
              parent_id: string | null
              name: string
            }
          | undefined
      const normalizeRemoteFolderName = (
        raw: string,
        delimiter: string,
      ): { name: string } | { failure: IpcFailure } => {
        const name = raw.trim()
        if (!name) return { failure: validationFailure('目录名称不能为空') }
        if (name.length > 80) return { failure: validationFailure('目录名称不能超过 80 个字符') }
        if (/[\u0000-\u001f\u007f]/.test(name)) return { failure: validationFailure('目录名称包含非法字符') }
        if (delimiter && name.includes(delimiter)) {
          return { failure: validationFailure(`目录名称不能包含服务器分隔符「${delimiter}」`) }
        }
        return { name }
      }
      try {
        switch (parsed.data.action) {
          case 'create': {
            const parent = readFolder(parsed.data.parentFolderId)
            if (!parent) return notFoundFailure('父目录不存在或已被删除')
            if (parent.account_id !== parsed.data.accountId) {
              return validationFailure('父目录不属于当前邮箱账号')
            }
            const account = getAccountRow(parsed.data.accountId)
            if (account?.type === 'imap' && parent.remote_path) {
              const delimiter = parent.delimiter || '/'
              const normalized = normalizeRemoteFolderName(parsed.data.name, delimiter)
              if ('failure' in normalized) return normalized.failure
              const remotePath = `${parent.remote_path}${delimiter}${normalized.name}`
              const createInput = {
                accountId: parsed.data.accountId,
                parentFolderId: parsed.data.parentFolderId,
                name: normalized.name,
              }
              const run = await runWithAccountImap(account.id, async (adapter) => {
                if (!adapter.createFolder) throw new Error('当前 IMAP 客户端不支持创建目录')
                await adapter.createFolder(remotePath)
                try {
                  return service.createFolder(createInput, { path: remotePath, delimiter })
                } catch (error) {
                  // 本地入库失败时回滚已创建的远端目录，避免留下用户看不到的空目录。
                  if (adapter.deleteFolder) await adapter.deleteFolder(remotePath).catch(() => undefined)
                  throw error
                }
              })
              if (!run.ok) return run.failure
              recountAccountFolders(run.value.accountId)
              logSync({ scope: 'sync', accountId: account.id, message: `已创建远端目录：${remotePath}` })
              return ok({ folder: run.value })
            }
            const folder = service.createFolder(parsed.data)
            recountAccountFolders(folder.accountId)
            return ok({ folder })
          }
          case 'rename': {
            const folderRow = readFolder(parsed.data.folderId)
            if (!folderRow) return notFoundFailure('目录不存在或已被删除')
            const account = getAccountRow(folderRow.account_id)
            if (account?.type === 'imap' && folderRow.remote_path) {
              if (folderRow.role !== 'custom') return validationFailure('系统目录不能重命名')
              const delimiter = folderRow.delimiter || '/'
              const normalized = normalizeRemoteFolderName(parsed.data.name, delimiter)
              if ('failure' in normalized) return normalized.failure
              const oldRemotePath = folderRow.remote_path
              const separatorIndex = oldRemotePath.lastIndexOf(delimiter)
              const newPath = separatorIndex >= 0
                ? oldRemotePath.slice(0, separatorIndex + delimiter.length) + normalized.name
                : normalized.name
              const run = await runWithAccountImap(account.id, async (adapter) => {
                if (!adapter.renameFolder) throw new Error('当前 IMAP 客户端不支持重命名目录')
                await adapter.renameFolder(oldRemotePath, newPath)
                try {
                  return service.renameFolder(folderRow.id, normalized.name, { remotePath: newPath })
                } catch (error) {
                  await adapter.renameFolder(newPath, oldRemotePath).catch(() => undefined)
                  throw error
                }
              })
              if (!run.ok) return run.failure
              recountAccountFolders(run.value.accountId)
              logSync({ scope: 'sync', accountId: account.id, message: `已重命名远端目录：${oldRemotePath} → ${newPath}` })
              return ok({ folder: run.value })
            }
            const folder = service.renameFolder(parsed.data.folderId, parsed.data.name)
            recountAccountFolders(folder.accountId)
            return ok({ folder })
          }
          case 'delete': {
            const folderRow = readFolder(parsed.data.folderId)
            if (!folderRow) return notFoundFailure('目录不存在或已被删除')
            const account = getAccountRow(folderRow.account_id)
            if (account?.type === 'imap' && folderRow.remote_path) {
              if (folderRow.role !== 'custom') return validationFailure('系统目录不能删除')
              const localFolderIds = service.descendantFolderIds(folderRow.id)
              const localPlaceholders = localFolderIds.map(() => '?').join(',')
              const threads = db
                .prepare(`SELECT DISTINCT thread_id FROM messages WHERE folder_id IN (${localPlaceholders})`)
                .all(...localFolderIds) as Array<{ thread_id: string }>
              const run = await runWithAccountImap(account.id, async (adapter) => {
                if (!adapter.deleteFolder) throw new Error('当前 IMAP 客户端不支持删除目录')
                const remoteFolders = await adapter.listFolders()
                const delimiter = folderRow.delimiter || '/'
                const prefix = folderRow.remote_path + delimiter
                const targets = remoteFolders
                  .filter((item) => item.path === folderRow.remote_path || item.path.startsWith(prefix))
                  .sort((a, b) => b.path.length - a.path.length)
                if (!targets.some((item) => item.path === folderRow.remote_path)) {
                  throw new Error('服务器上未找到该目录，可能已被其他客户端删除，请刷新目录')
                }
                // 先删最深的子目录，再删根目录；服务端 DELETE 会永久移除邮件。
                for (const target of targets) await adapter.deleteFolder(target.path)
                return targets.length
              })
              if (!run.ok) return run.failure
              // 服务端已删除，本地镜像必须同步清除，而不是把本地副本移入“已删除”假装可恢复。
              const result = service.deleteFolder(folderRow.id, { purgeMessages: true })
              for (const thread of threads) refreshThread(db, thread.thread_id)
              recountAccountFolders(account.id)
              logSync({
                scope: 'sync',
                accountId: account.id,
                message: `已删除远端目录 ${folderRow.remote_path}（含 ${run.value} 个子目录），本地移除 ${result.affectedMessages} 封邮件`,
              })
              return ok({ ...result, mode: 'purge' as const })
            }
            const result = service.deleteFolder(parsed.data.folderId)
            if (folderRow.account_id) recountAccountFolders(folderRow.account_id)
            return ok({ ...result, mode: 'trash' as const })
          }
          case 'empty': {
            const accountId = accountOfFolder(parsed.data.folderId)
            const folderRow = db
              .prepare('SELECT role, remote_path FROM folders WHERE id = ?')
              .get(parsed.data.folderId) as { role: string; remote_path: string | null } | undefined
            if (!accountId || !folderRow) {
              return { ok: false, code: 'NOT_FOUND', message: '目录不存在或不属于邮箱账号' }
            }
            // 清空已删除是永久删除：先把服务端定位信息入队，再删本地行
            if (folderRow.role === 'trash') {
              // 回收站里可能还有未回写的「删除/移动」操作：先回写刷新服务端 UID，
              // 否则会按源目录旧 UID 去 expunge，服务端找不到邮件而静默失败（BUG-09）
              if (pendingOps.countUnfinishedInFolder(accountId, parsed.data.folderId) > 0) {
                await flushPendingOpsForAccount(accountId)
                if (pendingOps.countUnfinishedInFolder(accountId, parsed.data.folderId) > 0) {
                  return {
                    ok: false,
                    code: 'CONFLICT',
                    message: '回收站中仍有未完成的服务端回写操作，已取消清空；请先同步或处理失败项后重试',
                  }
                }
              }
              const pendingPurge = db
                .prepare('SELECT uid FROM messages WHERE folder_id = ? AND uid IS NOT NULL')
                .all(parsed.data.folderId) as Array<{ uid: number }>
              for (const row of pendingPurge) {
                pendingOps.enqueuePurge(accountId, { uid: row.uid, folderRemotePath: folderRow.remote_path })
              }
              const result = service.emptyFolder(parsed.data.folderId)
              recountAccountFolders(accountId)
              schedulePendingFlush(accountId)
              return ok(result)
            }

            // 非回收站目录清空：逐封移入回收站并排队远端 MOVE，服务端状态与本地保持一致。
            const trash = db
              .prepare("SELECT id FROM folders WHERE account_id = ? AND role = 'trash' ORDER BY created_at ASC LIMIT 1")
              .get(accountId) as { id: string } | undefined
            if (!trash) {
              return { ok: false, code: 'VALIDATION_ERROR', message: '当前账号缺少已删除目录，无法安全清空' }
            }
            const rows = db
              .prepare(
                'SELECT m.id AS id, m.uid AS uid, f.remote_path AS remotePath FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.folder_id = ?',
              )
              .all(parsed.data.folderId) as Array<{ id: string; uid: number | null; remotePath: string | null }>
            let queued = 0
            for (const row of rows) {
              if (row.uid != null && row.remotePath) {
                pendingOps.remove(accountId, row.id, trash.id)
                queued += 1
              } else {
                write.updateFlags(row.id, { deleted: true })
                write.moveMessage(row.id, trash.id)
              }
            }
            recountAccountFolders(accountId)
            if (queued > 0) schedulePendingFlush(accountId)
            return ok({ affected: rows.length, mode: 'trash', queued })
          }
          case 'markSeen': {
            const accountId = accountOfFolder(parsed.data.folderId)
            const rows = db
              .prepare(
                'SELECT m.id AS id, m.uid AS uid, f.remote_path AS remotePath FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.folder_id = ?',
              )
              .all(parsed.data.folderId) as Array<{ id: string; uid: number | null; remotePath: string | null }>
            let queued = 0
            for (const row of rows) {
              if (accountId && row.uid != null && row.remotePath) {
                pendingOps.setSeen(accountId, row.id, true)
                queued += 1
              } else {
                write.updateFlags(row.id, { seen: true })
              }
            }
            if (accountId) {
              recountAccountFolders(accountId)
              if (queued > 0) schedulePendingFlush(accountId)
            }
            return ok({ affected: rows.length, queued })
          }
        }
      } catch (error) {
        return { ok: false, code: 'VALIDATION_ERROR', message: error instanceof Error ? error.message : '目录操作失败' }
      }
    },

    'mail:getThread': async (payload) => {
      const parsed = parsePayload(getThreadSchema, payload)
      if (!parsed.ok) return parsed.failure
      const anchor = db.prepare('SELECT thread_id FROM messages WHERE id = ?').get(parsed.data.messageId) as
        | { thread_id: string }
        | undefined
      if (!anchor) return notFoundFailure('邮件不存在')
      const rows = db
        .prepare(`${messageSelect} WHERE m.thread_id = ? ORDER BY m.sent_at ASC, m.id ASC`)
        .all(anchor.thread_id) as MessageRow[]
      const hydrated: MessageRow[] = []
      for (const row of rows) hydrated.push(await ensureImapBodyLoaded(row))
      return ok({ threadId: anchor.thread_id, messages: hydrated.map((row) => toMessageDto(row, true)) })
    },

    'mail:fetchBody': async (payload) => {
      const parsed = parsePayload(fetchBodySchema, payload)
      if (!parsed.ok) return parsed.failure
      const row = db
        .prepare(`${messageSelect} WHERE m.id = ?`)
        .get(parsed.data.messageId) as MessageRow | undefined
      if (!row) return notFoundFailure('邮件不存在')
      const hydrated = await ensureImapBodyLoaded(row)
      return ok({ bodyHtml: hydrated.body_html, bodyText: hydrated.body_text })
    },

    // 附件按需获取：只在用户点击下载时连接 IMAP 拉取原始邮件并解析，避免首次同步下载全部大附件。
    // 本地已存储附件/文本抽取仍由后续版本接入；这里不伪造本地缓存或附件状态。
    'mail:downloadAttachment': async (payload) => {
      const parsed = parsePayload(downloadAttachmentSchema, payload)
      if (!parsed.ok) return parsed.failure
      const { messageId, attachmentId } = parsed.data
      const row = db
        .prepare('SELECT id, account_id, folder_id, uid, attachment_names FROM messages WHERE id = ?')
        .get(messageId) as
        | Pick<MessageRow, 'id' | 'account_id' | 'folder_id' | 'uid' | 'attachment_names'>
        | undefined
      if (!row) return notFoundFailure('邮件不存在')

      // 头部占位附件 id 形如 messageId:attachment:index；已落库附件优先按行序定位，
      // 这样即使存在同名附件也能保持与解析结果的稳定对应。
      const prefix = `${row.id}:attachment:`
      const attachmentRows = db
        .prepare('SELECT id, filename FROM attachments WHERE message_id = ? ORDER BY rowid ASC')
        .all(row.id) as Array<{ id: string; filename: string }>
      let index = -1
      let wantedName: string | null = null
      if (attachmentId.startsWith(prefix)) {
        const parsedIndex = Number(attachmentId.slice(prefix.length))
        if (Number.isInteger(parsedIndex) && parsedIndex >= 0) index = parsedIndex
      } else {
        const storedIndex = attachmentRows.findIndex((item) => item.id === attachmentId)
        if (storedIndex >= 0) {
          index = storedIndex
        } else {
          const attachmentRow = db
            .prepare('SELECT filename FROM attachments WHERE id = ? AND message_id = ?')
            .get(attachmentId, row.id) as { filename: string } | undefined
          if (attachmentRow) wantedName = attachmentRow.filename
        }
      }
      if (index < 0 && !wantedName) return notFoundFailure('附件不存在')

      const account = getAccountRow(row.account_id)
      const pickAttachment = (
        attachments: Array<{
          filename: string
          contentType: string
          size: number
          content: Buffer
          contentId?: string
          isInline: boolean
        }>,
      ) =>
        index >= 0
          ? attachments[index]
          : attachments.find((item) => item.filename === wantedName)
      const attachmentResponse = (target: { filename: string; contentType: string; content: Buffer }) =>
        ok({
          attachment: {
            name: target.filename,
            contentType: target.contentType,
            size: target.content.length,
            contentBase64: target.content.toString('base64'),
          },
        })

      const persistAttachmentData = async (
        parsedAttachments: Array<{
          filename: string
          contentType: string
          size: number
          content: Buffer
          contentId?: string
          isInline: boolean
        }>,
        target: {
          filename: string
          contentType: string
          size: number
          content: Buffer
          contentId?: string
          isInline: boolean
        },
      ) => {
        try {
          write.upsertAttachments(row.id, parsedAttachments.map(toAttachmentMetadata))
          const storedRows = db
            .prepare('SELECT id, filename FROM attachments WHERE message_id = ? ORDER BY rowid ASC')
            .all(row.id) as Array<{ id: string; filename: string }>
          const targetIndex = parsedAttachments.indexOf(target)
          const stored =
            (targetIndex >= 0 ? storedRows[targetIndex] : undefined) ??
            storedRows.find((item) => item.id === attachmentId) ??
            storedRows.find((item) => item.filename === target.filename)
          if (stored) {
            await extractor.extractAttachment(stored.id, target.content)
          }
        } catch {
          // 文本提取是下载后的附加缓存；即使失败也保留原始附件下载能力。
        }
        return attachmentResponse(target)
      }

      // POP3 同步不落盘附件二进制；下载时用持久化的 UIDL 重新定位服务器副本并重取原邮件。
      // 若原邮件已按保留策略从服务器删除，则无法恢复附件，明确报错而不伪造本地缓存。
      if (account?.type === 'pop3') {
        if (!account.pop3_host || !account.pop3_port) {
          return { ok: false, code: 'NOT_AVAILABLE', message: 'POP3 账号未配置完整服务器信息，无法获取附件' }
        }
        const pop3Prefix = `pop3:${account.id}:`
        const remoteUid = row.id.startsWith(pop3Prefix) ? row.id.slice(pop3Prefix.length) : ''
        if (!remoteUid) {
          return { ok: false, code: 'NOT_AVAILABLE', message: '邮件缺少 POP3 UIDL 标识，无法安全获取附件' }
        }
        const secret = revealAccountSecret(account)
        if (!secret.ok) return secret.failure
        const client = createPop3({
          host: account.pop3_host,
          port: account.pop3_port,
          security: normalizeSecurity(account.pop3_security),
          timeoutMs: 60_000,
        })
        try {
          await client.connect()
          await client.login(account.username || account.email, secret.password)
          const uidl = await client.uidl()
          if (!uidl) {
            return { ok: false, code: 'NOT_AVAILABLE', message: '服务器不支持 UIDL，无法安全重新定位原邮件' }
          }
          const entry = uidl.find((item) => item.uid === remoteUid)
          if (!entry) {
            return {
              ok: false,
              code: 'NOT_FOUND',
              message: '服务器上已不存在原邮件（可能已按 POP3 保留策略删除），无法获取附件',
            }
          }
          const raw = await client.retr(entry.index)
          if (raw.length > MAX_RAW_MESSAGE_BYTES) {
            return { ok: false, code: 'INPUT_TOO_LARGE', message: '邮件体积超过安全上限，无法按需下载附件' }
          }
          const parsedMail = await runParseInWorker(raw)
          const target = pickAttachment(parsedMail.attachments)
          if (!target) {
            return { ok: false, code: 'NOT_FOUND', message: '附件不存在或服务器上的邮件内容已变化' }
          }
          return await persistAttachmentData(parsedMail.attachments, target)
        } catch (error) {
          return {
            ok: false,
            code: 'UNKNOWN',
            message: error instanceof Error ? `获取附件失败：${error.message}` : '获取附件失败',
          }
        } finally {
          await client.quit().catch(() => undefined)
        }
      }

      if (!account || account.type !== 'imap' || !account.imap_host || !account.imap_port) {
        return {
          ok: false,
          code: 'NOT_AVAILABLE',
          message: '仅 IMAP 或 POP3 账号支持附件按需获取',
        }
      }
      const folder = db
        .prepare('SELECT remote_path FROM folders WHERE id = ?')
        .get(row.folder_id) as { remote_path: string | null } | undefined
      if (!folder?.remote_path || row.uid == null) {
        return { ok: false, code: 'NOT_AVAILABLE', message: '邮件缺少服务端定位信息，无法获取附件' }
      }
      const secret = revealAccountSecret(account)
      if (!secret.ok) return secret.failure
      const adapter = createImapClient({
        host: account.imap_host,
        port: account.imap_port,
        security: normalizeSecurity(account.imap_security),
        username: account.username || account.email,
        password: secret.password,
        timeoutMs: 60_000,
      })
      try {
        const { raw, oversized } = await adapter.fetchRawBody(folder.remote_path, row.uid)
        if (oversized) {
          return { ok: false, code: 'INPUT_TOO_LARGE', message: '邮件体积超过安全上限，无法按需下载附件' }
        }
        const parsedMail = await runParseInWorker(raw)
        const target = pickAttachment(parsedMail.attachments)
        if (!target) {
          return { ok: false, code: 'NOT_FOUND', message: '附件不存在或服务器上的邮件内容已变化' }
        }
        return await persistAttachmentData(parsedMail.attachments, target)
      } catch (error) {
        return {
          ok: false,
          code: 'UNKNOWN',
          message: error instanceof Error ? `获取附件失败：${error.message}` : '获取附件失败',
        }
      } finally {
        await adapter.logout().catch(() => undefined)
      }
    },

    'mail:previewAttachmentText': async (payload) => {
      const parsed = parsePayload(attachmentPreviewTextSchema, payload)
      if (!parsed.ok) return parsed.failure
      const content = Buffer.from(parsed.data.contentBase64, 'base64')
      if (content.byteLength === 0) return validationFailure('附件内容为空，无法预览')
      if (content.byteLength > MAX_ATTACHMENT_INPUT_BYTES) {
        return { ok: false, code: 'INPUT_TOO_LARGE', message: '附件超过 10MB 解析上限，无法内联预览，请下载后打开' }
      }
      if (parsed.data.messageId && parsed.data.attachmentId) {
        const owned = db
          .prepare('SELECT id FROM attachments WHERE id = ? AND message_id = ?')
          .get(parsed.data.attachmentId, parsed.data.messageId) as { id: string } | undefined
        if (!owned) return notFoundFailure('附件不存在或不属于该邮件')
        const cached = extractor.getCachedText(owned.id, content)
        if (cached) {
          const text =
            cached.text.length > ATTACHMENT_PREVIEW_MAX_CHARS
              ? cached.text.slice(0, ATTACHMENT_PREVIEW_MAX_CHARS)
              : cached.text
          return ok({
            result: {
              ...cached,
              text,
              truncated: cached.truncated || text.length < cached.text.length,
            },
          })
        }
      }
      try {
        const extract = deps.previewAttachmentText ?? ((input, maxChars) => runExtractInWorker(input, maxChars))
        const result = await extract(
          {
            filename: parsed.data.filename,
            contentType: parsed.data.contentType ?? null,
            content,
          },
          ATTACHMENT_PREVIEW_MAX_CHARS,
        )
        return ok({ result })
      } catch (error) {
        return {
          ok: false,
          code: 'UNKNOWN',
          message: error instanceof Error ? `提取附件文本预览失败：${error.message}` : '提取附件文本预览失败',
        }
      }
    },

    'mail:applyAction': async (payload) => {
      const parsed = parsePayload(applyActionSchema, payload)
      if (!parsed.ok) return parsed.failure
      const input = parsed.data
      const message = db.prepare('SELECT account_id FROM messages WHERE id = ?').get(input.messageId) as
        | { account_id: string }
        | undefined
      if (!message) return notFoundFailure('邮件不存在')
      const accountId = message.account_id
      const contextService = new MailContextMenuService(db, { now: deps.now })

      if (input.action === 'purge') {
        // 永久删除：先入队服务端 expunge，再删本地行，避免同步把邮件重新拉回
        // 存在未回写的删除/移动操作时先回写；若仍失败则 fail-closed，不能用旧 UID 误删。
        if (pendingOps.hasUnfinishedForMessage(input.messageId)) {
          await flushPendingOpsForAccount(accountId)
          if (pendingOps.hasUnfinishedForMessage(input.messageId)) {
            return {
              ok: false,
              code: 'CONFLICT',
              message: '该邮件仍有未完成的服务端回写操作，已取消永久删除；请先同步或处理失败项后重试',
            }
          }
        }
        const remote = db
          .prepare('SELECT m.uid AS uid, f.remote_path AS remotePath FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.id = ?')
          .get(input.messageId) as { uid: number | null; remotePath: string | null } | undefined
        if (remote) pendingOps.enqueuePurge(accountId, { uid: remote.uid, folderRemotePath: remote.remotePath, localMessageId: input.messageId })
        const affected = contextService.purgeMessages([input.messageId])
        recountAccountFolders(accountId)
        schedulePendingFlush(accountId)
        return ok({ opId: 0, affected })
      }
      if (input.action === 'seen') {
        const opId = pendingOps.setSeen(accountId, input.messageId, input.value ?? true)
        recountAccountFolders(accountId)
        // 本地已生效，立即调度后台回写，避免必须手动同步才生效
        schedulePendingFlush(accountId)
        return ok({ opId })
      }
      if (input.action === 'flagged') {
        const opId = pendingOps.setFlagged(accountId, input.messageId, input.value ?? true)
        recountAccountFolders(accountId)
        schedulePendingFlush(accountId)
        return ok({ opId })
      }
      if (input.action === 'restore') {
        if (!input.folderId) return validationFailure('撤销删除需要指定原目录')
        const origin = db.prepare('SELECT id FROM folders WHERE id = ? AND account_id = ?').get(input.folderId, accountId)
        if (!origin) return notFoundFailure('原目录已不存在，无法撤销删除')
        try {
          // 撤销必须由 PendingOpsService 统一处理：删除未回写时取消删除并仅恢复本地；
          // 删除已回写时先记录当前垃圾箱 UID 再入队反向 MOVE，避免源位置/UID 错配。
          const result = pendingOps.restore(accountId, input.messageId, input.folderId)
          recountAccountFolders(accountId)
          if (result.opId > 0) schedulePendingFlush(accountId)
          return ok({ opId: result.opId, affected: 1, canceledDeleteOps: result.canceledDeleteOps })
        } catch (error) {
          return { ok: false, code: 'VALIDATION_ERROR', message: error instanceof Error ? error.message : '撤销删除失败' }
        }
      }

      let folderId = input.folderId
      if (input.action === 'delete' && !folderId) {
        const trash = db
          .prepare("SELECT id FROM folders WHERE account_id = ? AND role = 'trash' ORDER BY created_at ASC LIMIT 1")
          .get(accountId) as { id: string } | undefined
        if (!trash) return validationFailure('未找到已删除文件夹，无法删除邮件')
        folderId = trash.id
      }
      if (!folderId) return validationFailure('目标文件夹不能为空')
      const folder = db.prepare('SELECT id FROM folders WHERE id = ? AND account_id = ?').get(folderId, accountId)
      if (!folder) return notFoundFailure('目标文件夹不存在')

      if (input.action === 'copy') {
        try {
          const messageId = contextService.copyMessage(input.messageId, folderId)
          recountAccountFolders(accountId)
          return ok({ opId: 0, messageId })
        } catch (error) {
          return { ok: false, code: 'VALIDATION_ERROR', message: error instanceof Error ? error.message : '复制邮件失败' }
        }
      }
      const opId = input.action === 'move'
        ? pendingOps.move(accountId, input.messageId, folderId)
        : pendingOps.remove(accountId, input.messageId, folderId)
      recountAccountFolders(accountId)
      schedulePendingFlush(accountId)
      return ok({ opId })
    },

    'mail:label': async (payload) => {
      const parsed = parsePayload(labelSchema, payload)
      if (!parsed.ok) return parsed.failure
      const input = parsed.data
      const result =
        input.value === false
          ? mailOps.removeLabel(input.messageIds, input.labelName)
          : mailOps.applyLabel(input.messageIds, input.labelName)
      if (result.successCount === 0) {
        return notFoundFailure(result.failures[0]?.error ?? '未找到可操作的邮件')
      }
      return ok({ updated: result.successCount, failed: result.failedCount })
    },

    'mail:print': async (payload) => {
      const parsed = parsePayload(printEmailSchema, payload)
      if (!parsed.ok) return parsed.failure
      if (!deps.printEmail) return notAvailable('当前环境不支持打印，请在桌面端使用')
      try {
        return ok(await deps.printEmail(parsed.data))
      } catch (error) {
        return {
          ok: false,
          code: 'UNKNOWN',
          message: error instanceof Error ? error.message : '打印失败',
        }
      }
    },

    // 取走待展示的 .eml 内容（读取后清空，避免重复弹窗）
    'eml:current': async () => deps.takePendingEml?.() ?? null,

    // 通过桌面端原生文件选择器添加附件：主进程复制到受控暂存目录，渲染层只拿到 UUID。
    // 未注入选择器/暂存目录时明确返回不可用，避免在浏览器预览里假装“已添加附件”。
    'compose:pickAttachments': async () => {
      if (!deps.attachmentStagingDir || !deps.pickAttachmentFiles) {
        return notAvailable('仅 Windows 桌面端支持选择本地附件；请通过桌面端添加')
      }
      let sourcePaths: string[]
      try {
        sourcePaths = await deps.pickAttachmentFiles()
      } catch (error) {
        return {
          ok: false,
          code: 'UNKNOWN',
          message: error instanceof Error ? `无法打开文件选择器：${error.message}` : '无法打开文件选择器',
        }
      }
      if (!sourcePaths || sourcePaths.length === 0) return ok({ attachments: [] })
      if (sourcePaths.length > 50) return validationFailure('一次最多添加 50 个附件')
      const root = path.resolve(deps.attachmentStagingDir)
      const staged: Array<{ id: string; name: string; sizeBytes: number }> = []
      let totalBytes = 0
      try {
        await fsPromises.mkdir(root, { recursive: true })
        for (const sourcePath of sourcePaths) {
          const stat = await fsPromises.stat(sourcePath)
          if (!stat.isFile()) continue
          totalBytes += stat.size
          if (totalBytes > MAX_SEND_ATTACHMENT_BYTES) {
            throw new Error('附件总大小超过 25MB 上限，请移除部分附件或改用云盘链接')
          }
          const id = randomUUID()
          await fsPromises.copyFile(sourcePath, path.join(root, id))
          staged.push({
            id,
            name: path.basename(sourcePath).slice(0, 255) || '未命名附件',
            sizeBytes: stat.size,
          })
        }
      } catch (error) {
        await removeStagedAttachmentFiles(staged.map((item) => item.id))
        return validationFailure(error instanceof Error ? error.message : '添加附件失败')
      }
      return ok({ attachments: staged })
    },

    'compose:discardAttachments': async (payload) => {
      const parsed = parsePayload(discardAttachmentsSchema, payload)
      if (!parsed.ok) return parsed.failure
      const removed = await removeStagedAttachmentFiles(parsed.data.ids)
      return ok({ removed })
    },

    'send:queue': async (payload) => {
      const parsed = parsePayload(sendQueueSchema, payload)
      if (!parsed.ok) return parsed.failure
      const input = parsed.data
      const account = getAccountRow(input.accountId)
      if (!account) return notFoundFailure('账号不存在')
      if (!account.smtp_host || !account.smtp_port) {
        return validationFailure('账号未配置发信服务器，请先在账号设置中完善配置')
      }
      const secret = revealAccountSecret(account)
      if (!secret.ok) return secret.failure
      const draft: OutboxDraft = {
        subject: input.draft.subject,
        bodyText: input.draft.bodyText,
        bodyHtml: input.draft.bodyHtml,
        to: input.draft.to,
        cc: input.draft.cc,
        bcc: input.draft.bcc,
        ...(input.draft.signatureId ? { signatureId: input.draft.signatureId } : {}),
      }
      if (input.draft.attachments && input.draft.attachments.length > 0) {
        let totalBytes = 0
        const resolved: NonNullable<OutboxDraft['attachments']> = []
        for (const attachment of input.draft.attachments) {
          if (!attachment.stagedId) {
            return validationFailure(`附件「${attachment.filename}」缺少本地暂存文件，请重新添加后再发送`)
          }
          const filePath = resolveStagedAttachmentPath(attachment.stagedId)
          if (!filePath) return validationFailure(`附件「${attachment.filename}」暂存位置无效，请重新添加后再发送`)
          let stat
          try {
            stat = await fsPromises.stat(filePath)
          } catch {
            return validationFailure(`附件「${attachment.filename}」已过期或不存在，请重新添加后再发送`)
          }
          if (!stat.isFile()) return validationFailure(`附件「${attachment.filename}」不是有效文件，请重新添加后再发送`)
          totalBytes += stat.size
          if (totalBytes > MAX_SEND_ATTACHMENT_BYTES) {
            return validationFailure('附件总大小超过 25MB 上限，请移除部分附件后重新发送')
          }
          resolved.push({ filename: attachment.filename, size: stat.size, stagedId: attachment.stagedId })
        }
        draft.attachments = resolved
      }
      const id = outbox.enqueue(input.accountId, draft, { scheduledAt: input.scheduledAt, clientToken: input.clientToken })
      let row = outbox.get(id)
      if (row.state === 'queued') {
        row = await processOutboxRow(id)
      }
      if (row.state === 'sent' || row.state === 'scheduled') {
        try {
          contactsService.autoCollectFromAddresses(
            [
              ...new Set([
                ...input.draft.to,
                ...input.draft.cc,
                ...(input.draft.bcc ?? []),
              ]),
            ].map((email) => ({ email })),
          )
        } catch {
          // 联系人自动收集失败不能影响邮件投递结果。
        }
      }
      // 发送成功或转为定时发送后终结来源草稿，避免本地/服务器草稿箱残留同封邮件被再次发送。
      let remoteDraftCleanupFailed = false
      let remoteDraftCleanupError: string | undefined
      if ((row.state === 'sent' || row.state === 'scheduled') && input.draftId) {
        const sourceDraft = db.prepare('SELECT account_id FROM outbox WHERE id = ?').get(input.draftId) as
          | { account_id: string }
          | undefined
        const discarded = sourceDraft?.account_id === input.accountId ? outbox.discardDraft(input.draftId) : false
        if (discarded) {
          const draftAccount = getAccountRow(input.accountId)
          if (draftAccount?.type === 'imap' && draftAccount.imap_host && draftAccount.imap_port) {
            const cleanup = await removeRemoteDraftCopies(draftAccount, input.draftId)
            if (!cleanup.ok) {
              remoteDraftCleanupFailed = true
              remoteDraftCleanupError = cleanup.error
              logSync({
                scope: 'sync',
                accountId: input.accountId,
                message: `来源草稿已本地终结，但服务器副本清理失败：${cleanup.error}`,
              })
            }
          }
        }
      }
      return ok({
        id,
        state: row.state as SendState,
        ...(row.last_error ? { error: row.last_error } : {}),
        ...(row.smtp_message_id ? { messageId: row.smtp_message_id } : {}),
        ...(remoteDraftCleanupFailed
          ? { remoteDraftCleanupFailed, ...(remoteDraftCleanupError ? { remoteDraftCleanupError } : {}) }
          : {}),
      })
    },

    'send:retry': async (payload) => {
      const parsed = parsePayload(sendRetrySchema, payload)
      if (!parsed.ok) return parsed.failure
      const row = db.prepare('SELECT state FROM outbox WHERE id = ?').get(parsed.data.id) as { state: string } | undefined
      if (!row) return notFoundFailure('发件记录不存在')
      // 「可能已发出」只允许用户显式确认后重发，避免把已投递的邮件再发一次
      if (row.state === 'maybe_sent' && parsed.data.force !== true) {
        return validationFailure('该邮件可能已发出，请先确认状态后再处理')
      }
      if (row.state !== 'failed' && row.state !== 'retry_wait' && row.state !== 'maybe_sent') {
        return validationFailure('当前状态不可重试')
      }
      db.prepare("UPDATE outbox SET state = 'queued', attempts = 0, next_attempt_at = ?, last_error = NULL, error_category = NULL, updated_at = ? WHERE id = ?")
        .run(now(), now(), parsed.data.id)
      const processed = await processOutboxRow(parsed.data.id)
      return ok({
        state: processed.state as SendState,
        ...(processed.last_error ? { error: processed.last_error } : {}),
      })
    },

    // 人工确认「可能已发出」的邮件确实已送达：直接置为已发送，不再重发
    'send:confirm': async (payload) => {
      const parsed = parsePayload(sendIdSchema, payload)
      if (!parsed.ok) return parsed.failure
      const row = db.prepare('SELECT state, draft_json FROM outbox WHERE id = ?').get(parsed.data.id) as
        | { state: string; draft_json: string }
        | undefined
      if (!row) return notFoundFailure('发件记录不存在')
      if (row.state !== 'maybe_sent') return validationFailure('仅「可能已发出」的邮件需要确认')
      outbox.confirmMaybeSent(parsed.data.id)
      await removeStagedAttachmentFiles(stagedIdsFromDraft(row.draft_json))
      return ok({ state: 'sent' as SendState })
    },

    'send:cancel': async (payload) => {
      const parsed = parsePayload(sendIdSchema, payload)
      if (!parsed.ok) return parsed.failure
      const row = db.prepare('SELECT state FROM outbox WHERE id = ?').get(parsed.data.id) as { state: string } | undefined
      if (!row) return notFoundFailure('发件记录不存在')
      if (row.state === 'sent' || row.state === 'sending') return validationFailure('当前状态不可取消')
      db.prepare("UPDATE outbox SET state = 'draft', next_attempt_at = NULL, updated_at = ? WHERE id = ?").run(now(), parsed.data.id)
      return ok({ state: 'draft' as SendState })
    },

    // 发件箱列表：暴露排队/发送中/待重试/失败/可能已发出等未终结记录，供 UI 查看与重试、取消
    'outbox:list': async (payload) => {
      const parsed = parsePayload(
        z.object({ accountId: z.string().min(1).max(200).optional(), includeDone: z.boolean().optional() }),
        payload,
      )
      if (!parsed.ok) return parsed.failure
      const includeDone = parsed.data.includeDone === true
      const states = includeDone
        ? ['queued', 'scheduled', 'sending', 'retry_wait', 'failed', 'maybe_sent', 'sent']
        : ['queued', 'scheduled', 'sending', 'retry_wait', 'failed', 'maybe_sent']
      const rows = db.prepare(`SELECT o.id, o.account_id, o.draft_json, o.state, o.attempts, o.next_attempt_at, o.scheduled_at,
          o.last_error, o.error_category, o.sent_append_failed, o.created_at, o.updated_at, a.email AS account_email
        FROM outbox o LEFT JOIN accounts a ON a.id = o.account_id
        WHERE o.state IN (${states.map(() => '?').join(',')}) ${parsed.data.accountId ? 'AND o.account_id = ?' : ''}
        ORDER BY o.created_at DESC LIMIT 200`)
        .all(...states, ...(parsed.data.accountId ? [parsed.data.accountId] : [])) as Array<{
        id: string
        account_id: string
        draft_json: string
        state: SendState
        attempts: number
        next_attempt_at: number | null
        scheduled_at: number | null
        last_error: string | null
        error_category: string | null
        sent_append_failed: number
        created_at: number
        updated_at: number
        account_email: string | null
      }>
      const items = rows.map((row) => {
        let draft: OutboxDraft = { subject: '', bodyText: '', to: [], cc: [] }
        try {
          draft = JSON.parse(row.draft_json) as OutboxDraft
        } catch {
          // 历史脏数据仍返回占位信息，避免整张列表失败
        }
        return {
          id: row.id,
          accountId: row.account_id,
          accountEmail: row.account_email ?? '',
          subject: draft.subject ?? '',
          to: draft.to ?? [],
          state: row.state,
          attempts: row.attempts,
          nextAttemptAt: row.next_attempt_at,
          scheduledAt: row.scheduled_at,
          lastError: row.last_error,
          errorCategory: row.error_category,
          sentAppendFailed: row.sent_append_failed === 1,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        }
      })
      return ok({ items })
    },

    'search:query': async (payload) => {
      const parsed = parsePayload(searchQuerySchema, payload)
      if (!parsed.ok) return parsed.failure
      const input = parsed.data
      const query = input.query.trim()
      if (!query) return ok({ items: [], total: 0, fallback: false })
      if (input.mode === 'semantic') {
        const result = await semanticService.search({
          query,
          mode: 'semantic',
          accountId: input.accountId,
          folderId: input.folderId,
          label: input.label,
          unreadOnly: input.unreadOnly,
          attachmentOnly: input.attachmentOnly,
          starredOnly: input.starredOnly,
          from: input.from,
          to: input.to,
          limit: input.limit,
          rerank: input.rerank,
        })
        return ok(result)
      }
      const search = deps.search ?? new SearchService(db)
      return ok(
        search.search({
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
        }),
      )
    },

    'search:semantic': async (payload) => {
      const parsed = parsePayload(searchQuerySchema, payload)
      if (!parsed.ok) return parsed.failure
      const input = parsed.data
      const result = await semanticService.search({
        query: input.query.trim(),
        mode: 'semantic',
        accountId: input.accountId,
        folderId: input.folderId,
        label: input.label,
        unreadOnly: input.unreadOnly,
        attachmentOnly: input.attachmentOnly,
        starredOnly: input.starredOnly,
        from: input.from,
        to: input.to,
        limit: input.limit,
        rerank: input.rerank,
      })
      return ok(result)
    },

    'ai:test': async () => {
      if (!ai) return notAvailable('尚未配置 AI 服务，请在设置 → AI 服务中添加配置')
      const availability = ai.checkAiAvailable()
      if (!availability.configured) return notAvailable('尚未配置 AI 服务，请在设置 → AI 服务中添加配置')
      return ok(availability)
    },
    'ai:mail:summary': async (payload) => {
      const parsed = parsePayload(aiMailSummarySchema, payload ?? {})
      if (!parsed.ok) return parsed.failure
      if (!parsed.data.messageId && !parsed.data.threadId) {
        return validationFailure('生成摘要需要 messageId 或 threadId')
      }
      if (!summaryService) return notAvailable('当前无法生成邮件摘要，请检查本地 AI 服务初始化')
      if (!ai?.checkAiAvailable().configured) {
        return { ok: false, code: 'NO_AI_CONFIG', message: '尚未配置 AI 服务，请在设置 → AI 服务中添加配置' }
      }
      try {
        const result = parsed.data.threadId
          ? await summaryService.generateThread(parsed.data.threadId, { force: parsed.data.force === true })
          : await summaryService.generateSingle(parsed.data.messageId as string, { force: parsed.data.force === true })
        return ok({ result })
      } catch (error) {
        return aiFailure(error)
      }
    },
    'ai:mail:rewrite': async (payload) => {
      const parsed = parsePayload(aiMailRewriteSchema, payload)
      if (!parsed.ok) return parsed.failure
      if (!draftService) return notAvailable('当前无法进行 AI 改写，请检查本地 AI 服务初始化')
      if (!ai?.checkAiAvailable().configured) {
        return { ok: false, code: 'NO_AI_CONFIG', message: '尚未配置 AI 服务，请在设置 → AI 服务中添加配置' }
      }
      try {
        const result = await draftService.rewriteSelection({
          text: parsed.data.text,
          action: parsed.data.action,
          ...(parsed.data.includeQuotes !== undefined ? { includeQuotes: parsed.data.includeQuotes } : {}),
        })
        return ok({ result })
      } catch (error) {
        return aiFailure(error)
      }
    },
    'ai:mail:draftReply': async (payload) => {
      const parsed = parsePayload(aiMailDraftReplySchema, payload)
      if (!parsed.ok) return parsed.failure
      if (!draftService) return notAvailable('当前无法生成回复草稿，请检查本地 AI 服务初始化')
      if (!ai?.checkAiAvailable().configured) {
        return { ok: false, code: 'NO_AI_CONFIG', message: '尚未配置 AI 服务，请在设置 → AI 服务中添加配置' }
      }
      try {
        const result = await draftService.generateReply({
          threadId: parsed.data.threadId,
          ...(parsed.data.points ? { points: parsed.data.points } : {}),
          ...(parsed.data.tone ? { tone: parsed.data.tone } : {}),
          ...(parsed.data.length ? { length: parsed.data.length } : {}),
          ...(parsed.data.language ? { language: parsed.data.language } : {}),
          ...(parsed.data.includeOriginal !== undefined ? { includeOriginal: parsed.data.includeOriginal } : {}),
        })
        return ok({ result })
      } catch (error) {
        return aiFailure(error)
      }
    },
    'ai:usage': async (payload) => {
      const parsed = parsePayload(aiUsageSchema, payload ?? {})
      if (!parsed.ok) return parsed.failure
      try {
        return ok({ summary: usage.getUsageSummary(parsed.data.period ?? '7d') })
      } catch (error) {
        return aiFailure(error)
      }
    },

    'ai:usage:export': async (payload) => {
      const parsed = parsePayload(aiUsageSchema, payload ?? {})
      if (!parsed.ok) return parsed.failure
      try {
        return ok(usage.exportUsageCsv({ period: parsed.data.period ?? 'month', now: now() }))
      } catch (error) {
        return aiFailure(error)
      }
    },

    'ai:providers:list': async () => {
      const target = requireAi()
      if (!target.ok) return target.failure
      try {
        return ok({ providers: target.service.listProviders() })
      } catch (error) {
        return aiFailure(error)
      }
    },

    'ai:providers:save': async (payload) => {
      const target = requireAi()
      if (!target.ok) return target.failure
      const parsed = parsePayload(aiProviderSaveSchema, payload)
      if (!parsed.ok) return parsed.failure
      if (!target.service.isPrivacyAccepted()) {
        return validationFailure('首次启用 AI 前请阅读并确认数据与隐私说明')
      }
      try {
        return ok({ provider: target.service.saveProvider(parsed.data) })
      } catch (error) {
        return aiFailure(error)
      }
    },

    'ai:providers:delete': async (payload) => {
      const target = requireAi()
      if (!target.ok) return target.failure
      const parsed = parsePayload(aiProviderIdSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        return ok(target.service.deleteProvider(parsed.data.id))
      } catch (error) {
        return aiFailure(error)
      }
    },

    'ai:providers:test': async (payload) => {
      const target = requireAi()
      if (!target.ok) return target.failure
      const parsed = parsePayload(aiTestSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        const result = await target.service.testProviderConnection(parsed.data)
        const provider = parsed.data.providerId
          ? target.service.listProviders().find((item) => item.id === parsed.data.providerId)
          : undefined
        return ok({
          result,
          ...(result.supportsThinking ? { supportsThinking: result.supportsThinking } : {}),
          ...(provider ? { provider } : {}),
        })
      } catch (error) {
        return aiFailure(error)
      }
    },

    'ai:providers:models': async (payload) => {
      const target = requireAi()
      if (!target.ok) return target.failure
      const parsed = parsePayload(aiModelsSchema, payload ?? {})
      if (!parsed.ok) return parsed.failure
      try {
        return ok(await target.service.listProviderModels(parsed.data))
      } catch (error) {
        return aiFailure(error)
      }
    },

    'ai:routes:get': async () => {
      const target = requireAi()
      if (!target.ok) return target.failure
      try {
        return ok(target.service.getTaskRoutes())
      } catch (error) {
        return aiFailure(error)
      }
    },

    'ai:routes:set': async (payload) => {
      const target = requireAi()
      if (!target.ok) return target.failure
      const parsed = parsePayload(aiRouteSetSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        return ok({ route: target.service.setTaskRoute(parsed.data) })
      } catch (error) {
        return aiFailure(error)
      }
    },

    'ai:settings:get': async () => {
      const target = requireAi()
      if (!target.ok) return target.failure
      try {
        return ok({ settings: target.service.getAiSettings() })
      } catch (error) {
        return aiFailure(error)
      }
    },

    'ai:settings:set': async (payload) => {
      const target = requireAi()
      if (!target.ok) return target.failure
      const parsed = parsePayload(aiSettingSetSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        const key = parsed.data.key as AiSettingKey
        const settings = target.service.setAiSetting(key, parsed.data.value, {
          confirmRedactionOff: parsed.data.confirmRedactionOff,
        })
        if (key === 'attachmentAnalysis' && typeof parsed.data.value === 'boolean') {
          extractor.setAttachmentAnalysis(parsed.data.value)
        }
        return ok({ settings })
      } catch (error) {
        return aiFailure(error)
      }
    },
    'agent:sessions': async (payload) => {
      const parsed = parsePayload(agentSessionsSchema, payload ?? {})
      if (!parsed.ok) return parsed.failure
      try {
        return ok({ sessions: runtime.listSessions(parsed.data.search) })
      } catch (error) {
        return domainFailure(error)
      }
    },

    'agent:session:get': async (payload) => {
      const parsed = parsePayload(agentSessionGetSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        const detail = runtime.getSessionDetail(parsed.data.sessionId)
        return ok({
          session: detail.session,
          messages: detail.messages,
          actions: detail.actions,
          insights: detail.insights,
        })
      } catch (error) {
        return domainFailure(error)
      }
    },

    'agent:session:update': async (payload) => {
      const parsed = parsePayload(agentSessionUpdateSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        const patch: { title?: string; scope?: AgentScope; pinned?: boolean } = {}
        if (parsed.data.title !== undefined) patch.title = parsed.data.title
        if (parsed.data.scope !== undefined) patch.scope = parsed.data.scope as AgentScope
        if (parsed.data.pinned !== undefined) patch.pinned = parsed.data.pinned
        return ok({ session: runtime.updateSession(parsed.data.sessionId, patch) })
      } catch (error) {
        return domainFailure(error)
      }
    },

    'agent:session:delete': async (payload) => {
      const parsed = parsePayload(agentSessionIdSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        runtime.deleteSession(parsed.data.sessionId)
        return ok({ deleted: true })
      } catch (error) {
        return domainFailure(error)
      }
    },

    'agent:sessions:clear': async () => {
      try {
        return ok({ cleared: runtime.clearSessions() })
      } catch (error) {
        return domainFailure(error)
      }
    },

    'agent:send': async (payload) => {
      const parsed = parsePayload(agentSendSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        return ok(runtime.start(parsed.data as never))
      } catch (error) {
        return domainFailure(error)
      }
    },

    'agent:stop': async (payload) => {
      const parsed = parsePayload(agentSessionIdSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        return ok({ stopped: runtime.stop(parsed.data.sessionId) })
      } catch (error) {
        return domainFailure(error)
      }
    },

    'agent:confirmAction': async (payload) => {
      const parsed = parsePayload(agentConfirmSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        const action = await runtime.confirmAction(parsed.data.actionId, parsed.data.decision)
        return ok({ accepted: true, ...(action ? { action } : {}) })
      } catch (error) {
        return domainFailure(error)
      }
    },

    'agent:action:retry': async (payload) => {
      const parsed = parsePayload(agentActionIdSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        const action = actions.retryFailed(parsed.data.actionId)
        if (action.sessionId) {
          deps.emitAgentEvent?.({ type: 'actionResult', sessionId: action.sessionId, action })
          if (action.status === 'executed' || action.status === 'partial_failed') {
            deps.emitAgentEvent?.({
              type: 'dataUpdated',
              sessionId: action.sessionId,
              dataVersion: query.currentDataVersion(),
            })
          }
        }
        return ok({ action })
      } catch (error) {
        return domainFailure(error)
      }
    },

    'insights:list': async (payload) => {
      const parsed = parsePayload(insightsListSchema, payload ?? {})
      if (!parsed.ok) return parsed.failure
      try {
        return ok({
          insights: insights.list({
            sessionId: parsed.data.sessionId,
            reportId: parsed.data.reportId,
            scope: parsed.data.scope as AgentScope | undefined,
            status: parsed.data.status,
          }),
        })
      } catch (error) {
        return domainFailure(error)
      }
    },

    'insights:action': async (payload) => {
      const parsed = parsePayload(insightActionSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        const result = await insights.act(parsed.data as InsightActionInput)
        return ok(result)
      } catch (error) {
        return domainFailure(error)
      }
    },

    'aggregate:query': async (payload) => {
      const parsed = parsePayload(aggregateQuerySchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        const result = await aggregation.query(parsed.data as AggregationQueryInput)
        return ok(result)
      } catch (error) {
        return domainFailure(error)
      }
    },

    'aggregate:export': async (payload) => {
      const parsed = parsePayload(aggregateExportSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        return ok(aggregation.exportMarkdown(parsed.data.result as unknown as AggregationResult))
      } catch (error) {
        return domainFailure(error)
      }
    },

    'aggregate:topic:create': async (payload) => {
      const parsed = parsePayload(topicCreateSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        return ok({ topic: aggregation.createTopic(parsed.data) })
      } catch (error) {
        return domainFailure(error)
      }
    },

    'aggregate:topic:rename': async (payload) => {
      const parsed = parsePayload(topicRenameSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        return ok({ topic: aggregation.renameTopic(parsed.data.topicId, parsed.data.title) })
      } catch (error) {
        return domainFailure(error)
      }
    },

    'aggregate:topic:delete': async (payload) => {
      const parsed = parsePayload(topicIdSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        return ok({ deleted: aggregation.deleteTopic(parsed.data.topicId) })
      } catch (error) {
        return domainFailure(error)
      }
    },

    'aggregate:topic:merge': async (payload) => {
      const parsed = parsePayload(topicMergeSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        return ok({
          topic: aggregation.mergeTopics(parsed.data.targetTopicId, parsed.data.sourceTopicId),
        })
      } catch (error) {
        return domainFailure(error)
      }
    },

    'aggregate:topic:move': async (payload) => {
      const parsed = parsePayload(topicMoveSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        const topic =
          parsed.data.action === 'remove'
            ? aggregation.moveThreadOutOfTopic(parsed.data.topicId, parsed.data.threadId)
            : aggregation.moveThreadToTopic(parsed.data.topicId, parsed.data.threadId)
        return ok({ topic })
      } catch (error) {
        return domainFailure(error)
      }
    },

    'reports:list': async (payload) => {
      const parsed = parsePayload(reportsListSchema, payload ?? {})
      if (!parsed.ok) return parsed.failure
      try {
        return ok(
          reports.list({
            type: parsed.data.type as ReportType | undefined,
            limit: parsed.data.limit,
            cursor: parsed.data.cursor,
          }),
        )
      } catch (error) {
        return domainFailure(error)
      }
    },

    'reports:get': async (payload) => {
      const parsed = parsePayload(reportIdSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        return ok({ report: reports.get(parsed.data.id) })
      } catch (error) {
        return domainFailure(error)
      }
    },

    'reports:generate': async (payload) => {
      const parsed = parsePayload(reportGenerateSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        return ok({ report: await reports.generate(parsed.data as ReportGenerateInput) })
      } catch (error) {
        return domainFailure(error)
      }
    },

    'reports:delete': async (payload) => {
      const parsed = parsePayload(reportIdSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        return ok({ deleted: reports.delete(parsed.data.id) })
      } catch (error) {
        return domainFailure(error)
      }
    },

    'reports:export': async (payload) => {
      const parsed = parsePayload(reportIdSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        return ok(reports.exportMarkdown(parsed.data.id))
      } catch (error) {
        return domainFailure(error)
      }
    },

    'rules:list': async () => {
      const sampleCount = (db.prepare('SELECT COUNT(*) AS c FROM ai_correction_samples').get() as { c: number }).c
      return ok({ rules: ruleService.list(), sampleCount })
    },

    'rules:save': async (payload) => {
      const parsed = parsePayload(ruleSaveSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        const rule = parsed.data.id
          ? ruleService.update(parsed.data.id, parsed.data.rule)
          : ruleService.create(parsed.data.rule)
        return ok({ rule })
      } catch (error) {
        return ruleFailure(error)
      }
    },

    'rules:delete': async (payload) => {
      const parsed = parsePayload(ruleDeleteSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        return ok({ deleted: ruleService.delete(parsed.data.id) })
      } catch (error) {
        return ruleFailure(error)
      }
    },

    'rules:reorder': async (payload) => {
      const parsed = parsePayload(ruleReorderSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        return ok({ rules: ruleService.reorder(parsed.data.ruleIds) })
      } catch (error) {
        return ruleFailure(error)
      }
    },

    'rules:previewRun': async (payload) => {
      const parsed = parsePayload(ruleRunInputSchema, payload ?? {})
      if (!parsed.ok) return parsed.failure
      try {
        return ok(ruleService.previewExisting(parsed.data))
      } catch (error) {
        return ruleFailure(error)
      }
    },

    'rules:runExisting': async (payload) => {
      const parsed = parsePayload(ruleRunExistingSchema, payload ?? {})
      if (!parsed.ok) return parsed.failure
      const runId = parsed.data.runId ?? `run_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
      const controller = new AbortController()
      activeRuleRuns.set(runId, controller)
      try {
        const result = await ruleService.runExisting({
          ...(parsed.data.ruleIds ? { ruleIds: parsed.data.ruleIds } : {}),
          ...(parsed.data.accountId !== undefined ? { accountId: parsed.data.accountId } : {}),
          ...(parsed.data.messageIds ? { messageIds: parsed.data.messageIds } : {}),
          ...(parsed.data.batchSize ? { batchSize: parsed.data.batchSize } : {}),
          signal: controller.signal,
          onProgress: (progress) => deps.emitRulesEvent?.({ type: 'progress', runId, progress }),
        })
        deps.emitRulesEvent?.({ type: 'done', runId, result })
        return ok(result)
      } catch (error) {
        return ruleFailure(error)
      } finally {
        activeRuleRuns.delete(runId)
      }
    },

    'rules:runCancel': async (payload) => {
      const parsed = parsePayload(ruleRunCancelSchema, payload)
      if (!parsed.ok) return parsed.failure
      const controller = activeRuleRuns.get(parsed.data.runId)
      controller?.abort()
      return ok({ cancelled: Boolean(controller) })
    },

    'rules:hits': async (payload) => {
      const parsed = parsePayload(ruleHitsSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        return ok({ hits: ruleService.listHits(parsed.data) })
      } catch (error) {
        return ruleFailure(error)
      }
    },

    'rules:clearHits': async (payload) => {
      const parsed = parsePayload(ruleClearHitsSchema, payload ?? {})
      if (!parsed.ok) return parsed.failure
      try {
        return ok({ cleared: ruleService.clearHits(parsed.data.ruleId) })
      } catch (error) {
        return ruleFailure(error)
      }
    },

    'rules:clearSamples': async () => {
      const cleared = db.prepare('DELETE FROM ai_correction_samples').run().changes
      return ok({ cleared })
    },

    'contacts:list': async (payload) => {
      const parsed = parsePayload(contactListSchema, payload ?? {})
      if (!parsed.ok) return parsed.failure
      try {
        const contacts = contactsService.list(parsed.data)
        return ok({
          contacts,
          groups: contactsService.listGroups(),
          total: contactsService.list().length,
          ungroupedCount: contactsService.list({ groupId: 'ungrouped' }).length,
        })
      } catch (error) {
        return contactFailure(error)
      }
    },

    'contacts:save': async (payload) => {
      const parsed = parsePayload(contactSaveSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        const contact = parsed.data.id
          ? contactsService.update(parsed.data.id, parsed.data.contact)
          : contactsService.create(parsed.data.contact)
        return ok({ contact })
      } catch (error) {
        return contactFailure(error)
      }
    },

    'contacts:delete': async (payload) => {
      const parsed = parsePayload(contactIdSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        return ok({ deleted: contactsService.delete(parsed.data.id) })
      } catch (error) {
        return contactFailure(error)
      }
    },

    'contacts:groups:save': async (payload) => {
      const parsed = parsePayload(contactGroupSaveSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        const group = parsed.data.id
          ? contactsService.renameGroup(parsed.data.id, parsed.data.group)
          : contactsService.createGroup(parsed.data.group)
        return ok({ group, groups: contactsService.listGroups() })
      } catch (error) {
        return contactFailure(error)
      }
    },

    'contacts:groups:delete': async (payload) => {
      const parsed = parsePayload(contactIdSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        const deleted = contactsService.deleteGroup(parsed.data.id)
        return ok({ deleted, groups: contactsService.listGroups() })
      } catch (error) {
        return contactFailure(error)
      }
    },

    'contacts:importPreview': async (payload) => {
      const parsed = parsePayload(contactImportSchema, payload)
      if (!parsed.ok) return parsed.failure
      const decoded = decodeContactImportBase64(parsed.data.contentBase64)
      if (!decoded.ok) return decoded.failure
      try {
        return ok(
          contactsService.previewImport({
            fileName: parsed.data.fileName,
            buffer: decoded.buffer,
            encoding: parsed.data.encoding,
          }),
        )
      } catch (error) {
        return contactFailure(error)
      }
    },

    'contacts:import': async (payload) => {
      const parsed = parsePayload(contactImportSchema, payload)
      if (!parsed.ok) return parsed.failure
      if (!parsed.data.strategy) {
        return { ok: false, code: 'VALIDATION_ERROR', message: '缺少重复联系人处理策略' }
      }
      const decoded = decodeContactImportBase64(parsed.data.contentBase64)
      if (!decoded.ok) return decoded.failure
      try {
        const result = contactsService.importContacts({
          fileName: parsed.data.fileName,
          buffer: decoded.buffer,
          encoding: parsed.data.encoding,
          strategy: parsed.data.strategy,
        })
        return ok({ result })
      } catch (error) {
        return contactFailure(error)
      }
    },

    'contacts:export': async (payload) => {
      const parsed = parsePayload(contactExportSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        return ok({ export: contactsService.exportContacts(parsed.data) })
      } catch (error) {
        return contactFailure(error)
      }
    },

    'contacts:collect': async (payload) => {
      const parsed = parsePayload(contactCollectSchema, payload ?? {})
      if (!parsed.ok) return parsed.failure
      try {
        return ok({ result: contactsService.collectFromMail() })
      } catch (error) {
        return contactFailure(error)
      }
    },

    'calendar:list': async () => {
      try {
        return ok({ calendars: calendarService.listCalendars() })
      } catch (error) {
        return calendarFailure(error)
      }
    },

    'calendar:save': async (payload) => {
      const parsed = parsePayload(calendarSaveSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        const calendar = parsed.data.id
          ? calendarService.updateCalendar(parsed.data.id, parsed.data.calendar)
          : calendarService.createCalendar(parsed.data.calendar)
        return ok({ calendar, calendars: calendarService.listCalendars() })
      } catch (error) {
        return calendarFailure(error)
      }
    },

    'calendar:delete': async (payload) => {
      const parsed = parsePayload(calendarIdSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        const deleted = calendarService.deleteCalendar(parsed.data.id)
        return ok({ deleted, calendars: calendarService.listCalendars() })
      } catch (error) {
        return calendarFailure(error)
      }
    },

    'calendar:ranges': async (payload) => {
      const parsed = parsePayload(calendarRangeSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        return ok({ occurrences: calendarService.listRange(parsed.data) })
      } catch (error) {
        return calendarFailure(error)
      }
    },

    'calendar:events:save': async (payload) => {
      const parsed = parsePayload(calendarEventSaveSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        const event = parsed.data.id
          ? calendarService.updateEvent(parsed.data.id, parsed.data.event)
          : calendarService.createEvent(parsed.data.event)
        return ok({ event })
      } catch (error) {
        return calendarFailure(error)
      }
    },

    'calendar:events:delete': async (payload) => {
      const parsed = parsePayload(calendarIdSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        return ok({ deleted: calendarService.deleteEvent(parsed.data.id) })
      } catch (error) {
        return calendarFailure(error)
      }
    },

    'calendar:icsPreview': async (payload) => {
      const parsed = parsePayload(calendarIcsPreviewSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        return ok(calendarService.previewIcs(parsed.data.icsText))
      } catch (error) {
        return calendarFailure(error)
      }
    },

    'calendar:icsApply': async (payload) => {
      const parsed = parsePayload(calendarIcsApplySchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        return ok({ result: calendarService.applyIcs(parsed.data) })
      } catch (error) {
        return calendarFailure(error)
      }
    },

    'calendar:reminders': async (payload) => {
      const parsed = parsePayload(calendarRemindersSchema, payload ?? {})
      if (!parsed.ok) return parsed.failure
      try {
        return ok({ reminders: calendarService.dueReminders(parsed.data.now ?? now()) })
      } catch (error) {
        return calendarFailure(error)
      }
    },

    'todos:list': async (payload) => {
      const parsed = parsePayload(todoListSchema, payload ?? {})
      if (!parsed.ok) return parsed.failure
      const status = parsed.data.status ?? 'all'
      const rows = db
        .prepare(
          `SELECT t.id, t.title, t.due_at, t.priority, t.status, t.note, t.source_message_id, t.created_at, t.updated_at,
                  m.subject AS source_subject
             FROM todos t LEFT JOIN messages m ON m.id = t.source_message_id
            ${status === 'all' ? '' : 'WHERE t.status = @status'}
            ORDER BY CASE WHEN t.status = 'open' THEN 0 ELSE 1 END,
                     COALESCE(t.due_at, 9223372036854775807) ASC, t.created_at DESC
            LIMIT 500`,
        )
        .all(status === 'all' ? {} : { status }) as TodoRow[]
      return ok({ todos: rows.map(toTodoItemDto) })
    },

    'todos:create': async (payload) => {
      const parsed = parsePayload(todoCreateSchema, payload)
      if (!parsed.ok) return parsed.failure
      const sourceMessageId = parsed.data.sourceMessageId ?? null
      if (sourceMessageId) {
        const source = db.prepare('SELECT id FROM messages WHERE id = ?').get(sourceMessageId)
        if (!source) return notFoundFailure('来源邮件不存在')
      }
      const id = `todo_${randomUUID()}`
      const timestamp = now()
      db.prepare(
        `INSERT INTO todos(id, title, due_at, priority, status, source_message_id, note, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'open', ?, ?, 'user', ?, ?)`,
      ).run(
        id,
        parsed.data.title,
        parsed.data.dueAt ?? null,
        parsed.data.priority ?? 'medium',
        sourceMessageId,
        parsed.data.note ?? null,
        timestamp,
        timestamp,
      )
      const row = db
        .prepare(
          `SELECT t.id, t.title, t.due_at, t.priority, t.status, t.note, t.source_message_id, t.created_at, t.updated_at,
                  m.subject AS source_subject
             FROM todos t LEFT JOIN messages m ON m.id = t.source_message_id WHERE t.id = ?`,
        )
        .get(id) as TodoRow
      return ok({ todo: toTodoItemDto(row) })
    },

    'todos:update': async (payload) => {
      const parsed = parsePayload(todoUpdateSchema, payload)
      if (!parsed.ok) return parsed.failure
      const existing = db
        .prepare(
          `SELECT t.id, t.title, t.due_at, t.priority, t.status, t.note, t.source_message_id, t.created_at, t.updated_at,
                  m.subject AS source_subject
             FROM todos t LEFT JOIN messages m ON m.id = t.source_message_id WHERE t.id = ?`,
        )
        .get(parsed.data.id) as TodoRow | undefined
      if (!existing) return notFoundFailure('待办不存在')
      const timestamp = now()
      db.prepare(
        'UPDATE todos SET title = ?, due_at = ?, priority = ?, status = ?, note = ?, updated_at = ? WHERE id = ?',
      ).run(
        parsed.data.title ?? existing.title,
        parsed.data.dueAt !== undefined ? parsed.data.dueAt : existing.due_at,
        parsed.data.priority ?? existing.priority,
        parsed.data.status ?? existing.status,
        parsed.data.note !== undefined ? parsed.data.note : existing.note,
        timestamp,
        parsed.data.id,
      )
      const row = db
        .prepare(
          `SELECT t.id, t.title, t.due_at, t.priority, t.status, t.note, t.source_message_id, t.created_at, t.updated_at,
                  m.subject AS source_subject
             FROM todos t LEFT JOIN messages m ON m.id = t.source_message_id WHERE t.id = ?`,
        )
        .get(parsed.data.id) as TodoRow
      return ok({ todo: toTodoItemDto(row) })
    },

    'todos:delete': async (payload) => {
      const parsed = parsePayload(todoDeleteSchema, payload)
      if (!parsed.ok) return parsed.failure
      const deleted = db.prepare('DELETE FROM todos WHERE id = ?').run(parsed.data.id).changes > 0
      return ok({ deleted })
    },

    'settings:get': async (payload) => {
      const parsed = parsePayload(settingsGetSchema, payload)
      if (!parsed.ok) return parsed.failure
      if (!isGeneralSettingKeyAllowed(parsed.data.key)) {
        return { ok: false, code: 'FORBIDDEN_ACTION', message: '该设置项不允许通过通用设置接口访问' }
      }
      const row = db.prepare('SELECT value_json FROM app_settings WHERE key = ?').get(parsed.data.key) as
        | { value_json: string }
        | undefined
      return ok({ value: row ? (JSON.parse(row.value_json) as unknown) : null })
    },

    'settings:set': async (payload) => {
      const parsed = parsePayload(settingsSetSchema, payload)
      if (!parsed.ok) return parsed.failure
      if (!isGeneralSettingKeyAllowed(parsed.data.key)) {
        return { ok: false, code: 'FORBIDDEN_ACTION', message: '该设置项不允许通过通用设置接口修改' }
      }
      let serialized: string
      try {
        serialized = JSON.stringify(parsed.data.value ?? null)
      } catch {
        return { ok: false, code: 'VALIDATION_ERROR', message: '设置值无法序列化为 JSON' }
      }
      if (serialized.length > GENERAL_SETTINGS_MAX_VALUE_BYTES) {
        return { ok: false, code: 'INPUT_TOO_LARGE', message: '设置值超过大小限制' }
      }
      db.prepare('INSERT INTO app_settings(key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json')
        .run(parsed.data.key, serialized)
      try {
        deps.onSettingChanged?.(parsed.data.key, parsed.data.value)
      } catch {
        // 设置已持久化；桌面端即时应用失败不应回写数据库失败。
      }
      return ok({})
    },

    'feedback:submit': async (payload) => {
      const parsed = parsePayload(feedbackSubmitSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        return ok({ entry: feedback.submit(parsed.data) })
      } catch (error) {
        return validationFailure(error instanceof Error ? error.message : '提交反馈失败')
      }
    },

    'feedback:list': async (payload) => {
      const parsed = parsePayload(feedbackListSchema, payload ?? {})
      if (!parsed.ok) return parsed.failure
      try {
        return ok({ entries: feedback.list(parsed.data.limit) })
      } catch (error) {
        return {
          ok: false,
          code: 'UNKNOWN',
          message: error instanceof Error ? `读取反馈记录失败：${error.message}` : '读取反馈记录失败',
        }
      }
    },

    'feedback:delete': async (payload) => {
      const parsed = parsePayload(feedbackDeleteSchema, payload)
      if (!parsed.ok) return parsed.failure
      try {
        return ok({ deleted: feedback.delete(parsed.data.id) })
      } catch (error) {
        return {
          ok: false,
          code: 'UNKNOWN',
          message: error instanceof Error ? `删除反馈记录失败：${error.message}` : '删除反馈记录失败',
        }
      }
    },

    'feedback:export': async () => {
      try {
        return ok(feedback.exportMarkdown())
      } catch (error) {
        return {
          ok: false,
          code: 'UNKNOWN',
          message: error instanceof Error ? `导出反馈失败：${error.message}` : '导出反馈失败',
        }
      }
    },

    'backup:create': async () => {
      if (!backup || !deps.pickBackupSavePath) return notAvailable('本地备份不可用')
      try {
        const chosen = await deps.pickBackupSavePath(backup.defaultFileName())
        if (!chosen) return ok({ canceled: true })
        const target = chosen.toLowerCase().endsWith('.zip') ? chosen : `${chosen}.zip`
        const summary = await backup.createBackup(target)
        return ok({ canceled: false, path: target, summary })
      } catch (error) {
        return backupFailure(error)
      }
    },

    'backup:inspect': async () => {
      if (!backup || !deps.pickBackupOpenPath) return notAvailable('备份恢复不可用')
      try {
        const filePath = await deps.pickBackupOpenPath()
        if (!filePath) return ok({ canceled: true })
        const summary = await backup.inspectBackup(filePath)
        const current = now()
        for (const [token, entry] of backupInspectTokens) {
          if (entry.expiresAt <= current) backupInspectTokens.delete(token)
        }
        const token = randomUUID()
        backupInspectTokens.set(token, { path: filePath, expiresAt: current + BACKUP_INSPECT_TTL_MS })
        return ok({ canceled: false, token, fileName: path.basename(filePath), summary })
      } catch (error) {
        return backupFailure(error)
      }
    },

    'backup:restore': async (payload) => {
      if (!backup) return notAvailable('备份恢复不可用')
      const parsed = parsePayload(backupRestoreSchema, payload)
      if (!parsed.ok) return parsed.failure
      const inspected = backupInspectTokens.get(parsed.data.token)
      backupInspectTokens.delete(parsed.data.token)
      if (!inspected || inspected.expiresAt <= now()) {
        return { ok: false, code: 'ACTION_EXPIRED', message: '恢复预览已过期，请重新选择备份文件' }
      }
      try {
        const summary = await backup.stageRestore(inspected.path)
        return ok({ summary, restartRequired: true })
      } catch (error) {
        return backupFailure(error)
      }
    },

    'backup:restart': async () => {
      if (!backup || !deps.appDataDir || !deps.relaunchApp) return notAvailable('应用重启不可用')
      if (!(await hasPendingRestore(deps.appDataDir))) {
        return { ok: false, code: 'CONFLICT', message: '没有待应用的恢复，无法重启' }
      }
      try {
        await deps.relaunchApp()
        return ok({ restarting: true })
      } catch (error) {
        return backupFailure(error)
      }
    },

    'data:clearAttachmentCache': async () => {
      if (!dataClear) return notAvailable('附件缓存清理不可用')
      try {
        return ok({ clearedTexts: dataClear.clearAttachmentCache() })
      } catch (error) {
        return dataClearFailure(error)
      }
    },

    'data:clearCredentials': async () => {
      if (!dataClear) return notAvailable('凭据清除不可用')
      try {
        return ok(dataClear.clearAllCredentials())
      } catch (error) {
        return dataClearFailure(error)
      }
    },

    'data:clearAll': async () => {
      if (!dataClear) return notAvailable('全部数据清除不可用')
      try {
        const result = await dataClear.stageClearAll()
        return ok({ restartRequired: result.restartRequired })
      } catch (error) {
        return dataClearFailure(error)
      }
    },

    'diagnostics:openLogs': async () => {
      if (!deps.openLogDirectory) return notAvailable('日志目录不可用')
      try {
        await deps.openLogDirectory()
        return ok({ opened: true as const })
      } catch (error) {
        return diagnosticsFailure(error)
      }
    },

    'diagnostics:export': async () => {
      if (!diagnostics || !deps.pickDiagnosticsSavePath) return notAvailable('诊断包导出不可用')
      try {
        const chosen = await deps.pickDiagnosticsSavePath(diagnostics.defaultFileName())
        if (!chosen) return ok({ canceled: true as const })
        const target = chosen.toLowerCase().endsWith('.zip') ? chosen : `${chosen}.zip`
        const summary = await diagnostics.exportDiagnostics(target)
        return ok({ canceled: false as const, path: target, summary })
      } catch (error) {
        return diagnosticsFailure(error)
      }
    },

    'diagnostics:clearLogs': async () => {
      if (!diagnostics) return notAvailable('日志清理不可用')
      try {
        return ok(await diagnostics.clearLogs())
      } catch (error) {
        return diagnosticsFailure(error)
      }
    },

    'app:restart': async () => {
      if (!deps.relaunchApp || !deps.appDataDir) return notAvailable('应用重启不可用')
      const pending =
        (await hasPendingRestore(deps.appDataDir)) || (await hasPendingDataClear(deps.appDataDir))
      if (!pending) {
        return { ok: false, code: 'CONFLICT', message: '没有待应用的恢复或清除操作' }
      }
      try {
        await deps.relaunchApp()
        return ok({ restarting: true })
      } catch (error) {
        return dataClearFailure(error)
      }
    },

    'app:notify': async (payload) => {
      const parsed = parsePayload(
        z.object({
          count: z.number().int().min(1).optional(),
          from: z.string().max(500).optional(),
          subject: z.string().max(2000).optional(),
        }),
        payload ?? {},
      )
      if (!parsed.ok) return parsed.failure
      deps.notify?.(parsed.data)
      return ok({})
    },

    'app:openExternal': async (payload) => {
      const parsed = parsePayload(
        z.object({
          url: z.string().trim().min(1).max(4096),
        }),
        payload,
      )
      if (!parsed.ok) return parsed.failure
      const normalized = normalizeExternalHttpUrl(parsed.data.url)
      if (!normalized) {
        return { ok: false, code: 'VALIDATION_ERROR', message: '仅允许打开 http 或 https 外部链接' }
      }
      if (!deps.openExternal) {
        return { ok: false, code: 'NOT_AVAILABLE', message: '打开外部链接不可用' }
      }
      try {
        await deps.openExternal(normalized)
        return ok({})
      } catch (error) {
        return { ok: false, code: 'UNKNOWN', message: error instanceof Error ? error.message : '打开外部链接失败' }
      }
    },

    'app:thirdPartyNotices': async () => {
      if (!deps.readThirdPartyNotices) {
        return notAvailable('第三方许可清单读取不可用')
      }
      try {
        return ok({ content: await deps.readThirdPartyNotices() })
      } catch (error) {
        return {
          ok: false,
          code: 'UNKNOWN',
          message: error instanceof Error ? `读取第三方许可清单失败：${error.message}` : '读取第三方许可清单失败',
        }
      }
    },

    'app:update:check': async () => {
      if (!deps.checkForUpdates) return notAvailable('更新检测不可用')
      try {
        return ok({ result: await deps.checkForUpdates() })
      } catch (error) {
        return { ok: false, code: 'UNKNOWN', message: error instanceof Error ? error.message : '检查更新失败' }
      }
    },

    'app:update:download': async (payload) => {
      const parsed = parsePayload(
        z.object({
          version: z.string().trim().min(1).max(64),
          url: z.string().trim().min(1).max(4096),
          sha256: z.string().trim().regex(/^[a-fA-F0-9]{64}$/).nullable().optional(),
          fileName: z.string().trim().max(255).nullable().optional(),
        }),
        payload,
      )
      if (!parsed.ok) return parsed.failure
      if (!deps.downloadUpdate) return notAvailable('更新下载不可用')
      try {
        return ok({ result: await deps.downloadUpdate(parsed.data) })
      } catch (error) {
        return { ok: false, code: 'UNKNOWN', message: error instanceof Error ? error.message : '下载更新失败' }
      }
    },

    'app:update:openDownloaded': async (payload) => {
      const parsed = parsePayload(
        z.object({
          filePath: z.string().trim().min(1).max(4096),
        }),
        payload,
      )
      if (!parsed.ok) return parsed.failure
      if (!deps.openDownloadedUpdate) return notAvailable('打开更新包不可用')
      try {
        const result = await deps.openDownloadedUpdate(parsed.data.filePath)
        if (!result.ok) {
          return { ok: false, code: 'VALIDATION_ERROR', message: result.error ?? '无法打开更新包' }
        }
        return ok({ opened: true })
      } catch (error) {
        return { ok: false, code: 'UNKNOWN', message: error instanceof Error ? error.message : '打开更新包失败' }
      }
    },
  }

  return handlers
}

export function registerHandlers(
  db: Database.Database,
  deps: IpcHandlerDeps & { ipcMain: IpcMainLike },
): IpcHandlers {
  const handlers = createIpcHandlers(db, deps)
  const validateSender = deps.validateSender ?? (() => false)
  const senderRejected: IpcFailure = {
    ok: false,
    code: 'FORBIDDEN_ACTION',
    message: 'IPC 发送方未通过校验',
  }
  for (const channel of IPC_CHANNELS) {
    deps.ipcMain.handle(channel, (event: unknown, payload?: unknown) => {
      if (!validateSender(event)) return senderRejected
      return handlers[channel](payload)
    })
  }
  return handlers
}
