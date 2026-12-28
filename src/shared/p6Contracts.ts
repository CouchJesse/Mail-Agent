export interface RuleAddressLike {
  name: string
  email: string
}

export type RuleConditionField =
  | 'from'
  | 'to'
  | 'subject'
  | 'body'
  | 'hasAttachment'
  | 'sizeKb'
  | 'receivedAt'
  | 'fromContact'

export type RuleConditionOperator =
  | 'contains'
  | 'not_contains'
  | 'equals'
  | 'not_equals'
  | 'starts_with'
  | 'ends_with'
  | 'is'
  | 'is_not'
  | 'greater_than'
  | 'less_than'
  | 'before'
  | 'after'
  | 'within_days'
  | 'older_than_days'

export interface RuleCondition {
  field: RuleConditionField
  operator: RuleConditionOperator
  value: string | number | boolean
}

export type RuleMatchMode = 'all' | 'any'

export type RuleActionType =
  | 'move_to'
  | 'copy_to'
  | 'apply_label'
  | 'remove_label'
  | 'mark_read'
  | 'mark_unread'
  | 'star'
  | 'unstar'
  | 'mark_junk'
  | 'mark_not_junk'
  | 'delete_to_trash'
  | 'stop_processing'

export interface RuleAction {
  type: RuleActionType
  value?: string
}

export interface RuleSaveInput {
  name: string
  accountId?: string | null
  enabled?: boolean
  matchMode?: RuleMatchMode
  conditions: RuleCondition[]
  actions: RuleAction[]
  stopProcessing?: boolean
  mailActionOnStopAi?: boolean
}

export interface RuleDto {
  id: string
  name: string
  accountId: string | null
  enabled: boolean
  sortOrder: number
  matchMode: RuleMatchMode
  conditions: RuleCondition[]
  actions: RuleAction[]
  stopProcessing: boolean
  mailActionOnStopAi: boolean
  hitCount: number
  lastHitAt: number | null
  createdAt: number
  updatedAt: number
}

export interface RuleActionResult {
  type: RuleActionType
  ok: boolean
  summary?: string
  error?: string
  affected?: number
}

export interface RuleHitDto {
  id: string
  ruleId: string
  ruleName: string | null
  ruleDeleted: boolean
  messageId: string
  messageSubject: string | null
  actionsResult: RuleActionResult[]
  hitAt: number
}

export interface RuleMessage {
  id: string
  accountId: string
  folderId: string
  subject: string
  bodyText: string
  snippet?: string
  from: RuleAddressLike[]
  to: RuleAddressLike[]
  hasAttachments: boolean
  sizeBytes: number
  receivedAt: number
}

export interface RuleEvaluationContext {
  accountId: string
  contactEmails: Set<string>
  now: number
}

export interface RuleEvaluationResult {
  matched: boolean
  conditionResults: boolean[]
}

export interface RuleExecutionResult {
  matchedRuleIds: string[]
  skippedRuleIds: string[]
  actions: RuleActionResult[]
  hitIds: string[]
  stopped: boolean
  aiSkipped: boolean
}

export interface RuleRunExistingInput {
  ruleIds?: string[]
  accountId?: string | null
  messageIds?: string[]
  batchSize?: number
  signal?: AbortSignal
  onProgress?: (event: RuleRunProgress) => void
}

export interface RuleRunProgress {
  processed: number
  total: number
  matched: number
  skipped: number
  failed: number
}

export interface RuleRunResult extends RuleRunProgress {
  cancelled: boolean
  hits: number
  failures: Array<{ messageId: string; ruleId?: string; error: string }>
}

export interface RuleRunPreview {
  total: number
  matched: number
}

export type RuleRunEvent =
  | { type: 'progress'; runId: string; progress: RuleRunProgress }
  | { type: 'done'; runId: string; result: RuleRunResult }

export interface ContactGroupDto {
  id: string
  name: string
  count: number
  sortOrder: number
}

export interface ContactDto {
  id: string
  name: string
  nickname: string
  company: string
  title: string
  emails: string[]
  phones: string[]
  groups: ContactGroupDto[]
  note: string
  source: 'manual' | 'import' | 'mail'
  mailCount: number
  lastContactAt: number | null
  createdAt: number
  updatedAt: number
}

export interface ContactSaveInput {
  name: string
  nickname?: string
  company?: string
  title?: string
  emails?: string[]
  phones?: string[]
  groupIds?: string[]
  note?: string
}

export type ContactImportFormat = 'vcf' | 'csv'
export type ContactImportEncoding = 'utf-8' | 'gbk'
export type ContactImportStrategy = 'add' | 'merge' | 'skip'

export interface ParsedContactRow {
  index: number
  line: number
  name: string
  nickname: string
  company: string
  title: string
  emails: string[]
  phones: string[]
  groups: string[]
  note: string
  valid: boolean
  error?: string
  duplicate: boolean
}

export interface ContactImportPreview {
  fileName: string
  format: ContactImportFormat
  encoding: ContactImportEncoding
  total: number
  duplicates: number
  invalid: number
  preview: ParsedContactRow[]
  rows: ParsedContactRow[]
}

export interface ContactImportFailure {
  index: number
  line: number
  name: string
  error: string
}

export interface ContactImportResult {
  total: number
  added: number
  updated: number
  skipped: number
  failed: number
  failures: ContactImportFailure[]
  failureCsv: string
}

export type ContactExportFormat = 'vcf' | 'csv'

export interface ContactExportResult {
  filename: string
  content: string
  mimeType: string
  count: number
}

export interface ContactsListResult {
  contacts: ContactDto[]
  groups: ContactGroupDto[]
  total: number
  ungroupedCount: number
}

export interface ContactAutoCollectResult {
  scanned: number
  added: number
  skipped: number
}

export interface CalendarDto {
  id: string
  name: string
  color: string
  sortOrder: number
  isDefault: boolean
  createdAt: number
  updatedAt: number
}

export interface CalendarEventDto {
  id: string
  calendarId: string
  uid: string | null
  title: string
  description: string
  location: string
  organizer: string
  attendees: string[]
  startAt: number
  endAt: number
  allDay: boolean
  reminderMinutes: number | null
  rrule: string | null
  source: 'local' | 'ics' | 'mail' | 'ai'
  sourceMessageId: string | null
  icsSequence: number
  cancelled: boolean
  createdAt: number
  updatedAt: number
}

export interface CalendarEventInput {
  calendarId?: string
  title: string
  description?: string
  location?: string
  organizer?: string
  attendees?: string[]
  startAt: number
  endAt: number
  allDay?: boolean
  reminderMinutes?: number | null
  rrule?: string | null
  source?: 'local' | 'ics' | 'mail' | 'ai'
  sourceMessageId?: string | null
  uid?: string | null
  icsSequence?: number
}

export interface CalendarOccurrence {
  occurrenceKey: string
  eventId: string
  calendarId: string
  calendarName: string
  color: string
  title: string
  description: string
  location: string
  organizer: string
  attendees: string[]
  startAt: number
  endAt: number
  allDay: boolean
  reminderMinutes: number | null
  rrule: string | null
  source: CalendarEventDto['source']
  sourceMessageId: string | null
  isRecurring: boolean
}

export interface IcsEventInfo {
  uid: string | null
  sequence: number
  method: string
  summary: string
  description: string
  location: string
  organizer: string
  attendees: string[]
  startAt: number
  endAt: number
  allDay: boolean
  rrule: string | null
  reminderMinutes: number | null
  cancelled: boolean
}

export interface IcsParseResult {
  method: string
  events: IcsEventInfo[]
  warnings: string[]
}

export interface IcsApplyResult {
  added: number
  updated: number
  cancelled: number
  skipped: number
  events: CalendarEventDto[]
  message: string
}

export interface CalendarReminder {
  occurrenceKey: string
  eventId: string
  calendarId: string
  title: string
  location: string
  startAt: number
  remindAt: number
}
