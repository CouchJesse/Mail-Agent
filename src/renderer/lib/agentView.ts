import type {
  AgentActionDto,
  AgentActionStatus,
  AgentEvent,
  AgentInsightDto,
  AgentMessageDto,
  AgentScope,
  AgentSessionDto,
  AgentToolCallRecord,
  AgentUsageDto,
  InsightActionInput,
  InsightPriority,
  InsightStatus,
} from '../../shared/agentContracts'

export const LARGE_SCOPE_THRESHOLD = 5000
export const DEFAULT_SCOPE_DAYS = 30
export const MAX_CITED_MESSAGES = 20
export const TITLE_MAX_LENGTH = 20

const DAY_MS = 24 * 60 * 60 * 1000

export interface SessionGroup {
  group: '今天' | '昨天' | '更早'
  items: AgentSessionDto[]
}

function startOfDay(ms: number): number {
  const date = new Date(ms)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

export function formatDate(ms: number): string {
  const date = new Date(ms)
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

export function formatClock(ms: number): string {
  const date = new Date(ms)
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

export function formatDateTime(ms: number): string {
  return `${formatDate(ms)} ${formatClock(ms)}`
}

export function formatSessionTime(updatedAt: number, now: number): string {
  const dayDiff = Math.round((startOfDay(now) - startOfDay(updatedAt)) / DAY_MS)
  if (dayDiff <= 0) return formatClock(updatedAt)
  if (dayDiff === 1) return `昨天 ${formatClock(updatedAt)}`
  const date = new Date(updatedAt)
  return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

export function sessionTitleFromText(text: string): string {
  const compact = text.replace(/\s+/g, ' ').trim()
  if (!compact) return '新对话'
  return compact.slice(0, TITLE_MAX_LENGTH)
}

export function groupSessionsByDate(
  sessions: AgentSessionDto[],
  options: { search?: string } = {},
  now: number = Date.now(),
): SessionGroup[] {
  const needle = (options.search ?? '').trim().toLowerCase()
  const filtered = needle
    ? sessions.filter((session) => session.title.toLowerCase().includes(needle))
    : [...sessions]
  filtered.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    return b.updatedAt - a.updatedAt
  })
  const todayStart = startOfDay(now)
  const yesterdayStart = todayStart - DAY_MS
  const groups: SessionGroup[] = [
    { group: '今天', items: [] },
    { group: '昨天', items: [] },
    { group: '更早', items: [] },
  ]
  for (const session of filtered) {
    const start = startOfDay(session.updatedAt)
    if (start >= todayStart) groups[0].items.push(session)
    else if (start >= yesterdayStart) groups[1].items.push(session)
    else groups[2].items.push(session)
  }
  return groups.filter((item) => item.items.length > 0)
}

export interface ScopeDescriptionOptions {
  now?: number
  accounts?: Array<{ id: string; name?: string; email?: string }>
  folders?: Array<{ id: string; name: string; role?: string }>
}

export function describeScopeTags(scope: AgentScope, options: ScopeDescriptionOptions = {}): string[] {
  const now = options.now ?? Date.now()
  const accounts = options.accounts ?? []
  const folders = options.folders ?? []
  const tags: string[] = []

  if (scope.accountIds && scope.accountIds.length > 0) {
    for (const id of scope.accountIds) {
      const account = accounts.find((item) => item.id === id)
      tags.push(account ? account.name || account.email || id : id)
    }
  } else {
    tags.push('全部账号')
  }

  const from = typeof scope.from === 'number' ? scope.from : null
  const to = typeof scope.to === 'number' ? scope.to : null
  if (from === null && to === null) {
    tags.push('近 30 天')
  } else {
    const effectiveTo = to ?? now
    const effectiveFrom = from ?? effectiveTo - DEFAULT_SCOPE_DAYS * DAY_MS
    const days = Math.round((effectiveTo - effectiveFrom) / DAY_MS)
    if (days === 7 || days === 30 || days === 90 || days === 180) tags.push(`近 ${days} 天`)
    else tags.push(`${formatDate(effectiveFrom)} ~ ${formatDate(effectiveTo)}`)
  }

  if (scope.folderIds && scope.folderIds.length > 0) {
    if (scope.folderIds.length === 1) {
      const folder = folders.find((item) => item.id === scope.folderIds![0])
      tags.push(folder?.name ?? scope.folderIds[0])
    } else {
      tags.push(
        `文件夹：${scope.folderIds
          .map((id) => folders.find((folder) => folder.id === id)?.name ?? id)
          .join('、')}`,
      )
    }
  } else {
    tags.push('全部文件夹')
  }

  tags.push(scope.label ? `标签：${scope.label}` : '标签：无')
  tags.push(scope.includeJunkTrash ? '含垃圾邮件与已删除' : '不含垃圾邮件与已删除')
  if (scope.messageIds && scope.messageIds.length > 0) {
    tags.push(`仅选中 ${scope.messageIds.length} 封邮件`)
  }
  return tags
}

export function estimateScopeFromFolders(
  folders: Array<{ id: string; accountId: string; role: string; totalCount?: number | null }>,
  scope: AgentScope,
): number {
  if (scope.messageIds && scope.messageIds.length > 0) return scope.messageIds.length
  return folders
    .filter((folder) => {
      if (scope.accountIds && scope.accountIds.length > 0 && !scope.accountIds.includes(folder.accountId)) return false
      if (scope.folderIds && scope.folderIds.length > 0 && !scope.folderIds.includes(folder.id)) return false
      if (!scope.includeJunkTrash && (folder.role === 'junk' || folder.role === 'trash')) return false
      return true
    })
    .reduce((total, folder) => total + (folder.totalCount ?? 0), 0)
}

export function isLargeScope(count: number): boolean {
  return count > LARGE_SCOPE_THRESHOLD
}

export function largeScopeWarning(count: number): string {
  return `预计范围：${count.toLocaleString('en-US')} 封邮件（超过 ${LARGE_SCOPE_THRESHOLD.toLocaleString('en-US')} 封）`
}

export function shouldShowScopeWarning(count: number): boolean {
  return isLargeScope(count)
}

export function delayMs(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`
  const seconds = ms / 1000
  return `${Number.isInteger(seconds) ? seconds.toFixed(0) : seconds.toFixed(1)}s`
}

export interface AgentStreamState {
  sessionId: string | null
  status: 'idle' | 'streaming' | 'done' | 'error' | 'interrupted'
  liveContent: string
  liveReasoning: string
  liveTools: AgentToolCallRecord[]
  liveAction: AgentActionDto | null
  actions: AgentActionDto[]
  liveInsights: AgentInsightDto[]
  usage: AgentUsageDto | null
  thinkingMs: number | null
  thinkingTokens: number | null
  error: { code: string; message: string; retryable: boolean } | null
  doneMessage: AgentMessageDto | null
  dataVersion: number | null
  sessionPatch: AgentSessionDto | null
}

export function initialAgentStreamState(): AgentStreamState {
  return {
    sessionId: null,
    status: 'idle',
    liveContent: '',
    liveReasoning: '',
    liveTools: [],
    liveAction: null,
    actions: [],
    liveInsights: [],
    usage: null,
    thinkingMs: null,
    thinkingTokens: null,
    error: null,
    doneMessage: null,
    dataVersion: null,
    sessionPatch: null,
  }
}

function upsertAction(list: AgentActionDto[], action: AgentActionDto): AgentActionDto[] {
  const exists = list.some((item) => item.id === action.id)
  if (exists) return list.map((item) => (item.id === action.id ? action : item))
  return [action, ...list]
}

function upsertTool(list: AgentToolCallRecord[], tool: AgentToolCallRecord): AgentToolCallRecord[] {
  const exists = list.some((item) => item.id === tool.id)
  if (exists) return list.map((item) => (item.id === tool.id ? tool : item))
  return [...list, tool]
}

function mergeInsights(current: AgentInsightDto[], incoming: AgentInsightDto[]): AgentInsightDto[] {
  const map = new Map(current.map((item) => [item.id, item]))
  for (const item of incoming) map.set(item.id, item)
  return [...map.values()]
}

export function reduceAgentEvent(previous: AgentStreamState, event: AgentEvent): AgentStreamState {
  let state = previous
  if (event.type === 'user_message' && previous.sessionId !== event.sessionId) {
    state = initialAgentStreamState()
  }
  switch (event.type) {
    case 'session':
      return { ...state, sessionPatch: event.session }
    case 'user_message':
      return { ...state, sessionId: event.sessionId, status: 'streaming', error: null }
    case 'thinking_delta':
      return { ...state, sessionId: event.sessionId, status: 'streaming', liveReasoning: state.liveReasoning + event.delta }
    case 'thinking_done':
      return {
        ...state,
        thinkingMs: event.durationMs,
        thinkingTokens: event.reasoningTokens,
        ...(event.reasoningText && !state.liveReasoning ? { liveReasoning: event.reasoningText } : {}),
      }
    case 'delta':
      return { ...state, sessionId: event.sessionId, status: 'streaming', liveContent: state.liveContent + event.delta }
    case 'tool':
      return { ...state, sessionId: event.sessionId, liveTools: upsertTool(state.liveTools, event.tool) }
    case 'actionCard':
      return {
        ...state,
        sessionId: event.sessionId,
        actions: upsertAction(state.actions, event.action),
        liveAction: event.action,
      }
    case 'actionResult':
      return {
        ...state,
        actions: upsertAction(state.actions, event.action),
        liveAction: state.liveAction?.id === event.action.id ? event.action : state.liveAction,
      }
    case 'insight':
      return { ...state, liveInsights: mergeInsights(state.liveInsights, event.insights) }
    case 'usage':
      return { ...state, usage: event.usage }
    case 'dataUpdated':
      return { ...state, dataVersion: event.dataVersion }
    case 'done':
      return {
        ...state,
        sessionId: event.sessionId,
        status: 'done',
        error: null,
        doneMessage: event.message,
        sessionPatch: event.session ?? state.sessionPatch,
      }
    case 'error':
      return {
        ...state,
        sessionId: event.sessionId,
        status: 'error',
        error: { code: event.code, message: event.message, retryable: event.retryable === true },
      }
    case 'interrupted':
      return { ...state, sessionId: event.sessionId, status: 'interrupted', error: null }
    default:
      return state
  }
}

export interface AgentUrlParams {
  state?: string | null
  dialog?: string | null
  cite?: string | null
  cites?: string | null
}

export interface AgentInitialState {
  mode: 'normal' | 'empty' | 'no-ai' | 'error' | 'interrupted'
  noAi: boolean
  scopeDialogOpen: boolean
  citedMessageIds: string[]
}

export function buildAskAgentRoute(
  ids: string[],
): { ok: true; to: string } | { ok: false; error: string } {
  const cleaned = [...new Set(ids.map((id) => id.trim()).filter(Boolean))]
  if (cleaned.length === 0) return { ok: false, error: '请先选择至少一封邮件再问 Agent' }
  if (cleaned.length > MAX_CITED_MESSAGES) {
    return { ok: false, error: `最多带 ${MAX_CITED_MESSAGES} 封邮件问 Agent，请减少选择` }
  }
  if (cleaned.length === 1) return { ok: true, to: `/agent?cite=${encodeURIComponent(cleaned[0])}` }
  return { ok: true, to: `/agent?cites=${cleaned.map((id) => encodeURIComponent(id)).join(',')}` }
}

export function shouldShowAgentCompleteDot(input: { mock: boolean; unreadCount: number }): boolean {
  if (input.mock) return true
  return input.unreadCount > 0
}

export function shouldMarkAgentCompletionUnread(currentMode: 'mail' | 'agent'): boolean {
  return currentMode !== 'agent'
}

export function parseCitedIds(params: { cite?: string | null; cites?: string | null }): string[] {
  const raw = [params.cite ?? '', params.cites ?? ''].join(',')
  const ids = raw
    .split(/[,，\s]+/)
    .map((item) => item.trim())
    .filter(Boolean)
  const unique: string[] = []
  for (const id of ids) {
    if (!unique.includes(id)) unique.push(id)
    if (unique.length >= MAX_CITED_MESSAGES) break
  }
  return unique
}

export function resolveAgentInitialState(
  params: AgentUrlParams,
  options: { hasAi?: boolean } = {},
): AgentInitialState {
  const raw = params.state
  const explicitMode: AgentInitialState['mode'] =
    raw === 'empty' || raw === 'no-ai' || raw === 'error' || raw === 'interrupted' ? raw : 'normal'
  const mode = options.hasAi === false && explicitMode === 'normal' ? 'no-ai' : explicitMode
  const noAi = mode === 'no-ai' || options.hasAi === false
  return {
    mode,
    noAi,
    scopeDialogOpen: params.dialog === 'scope',
    citedMessageIds: parseCitedIds(params),
  }
}

export function actionStatusLabel(status: AgentActionStatus): string {
  switch (status) {
    case 'proposed':
      return '等待确认'
    case 'confirmed':
    case 'executing':
      return '执行中'
    case 'executed':
      return '已执行'
    case 'partial_failed':
      return '部分失败'
    case 'failed':
      return '执行失败'
    case 'cancelled':
      return '已取消'
    case 'expired':
      return '已过期'
    case 'undone':
      return '已撤销'
    default:
      return status
  }
}

export function actionTypeLabel(action: AgentActionDto): string {
  const count = action.target.messageIds?.length ?? action.affectedCount
  switch (action.actionType) {
    case 'apply_label':
      return `给 ${count} 封邮件打标签「${action.target.labelName ?? ''}」`
    case 'remove_label':
      return `移除 ${count} 封邮件的标签「${action.target.labelName ?? ''}」`
    case 'move_messages':
      return `将 ${count} 封邮件移动到「${action.target.folderId ?? '指定文件夹'}」`
    case 'mark_messages': {
      const flag =
        action.target.flag === 'seen'
          ? '标记为已读'
          : action.target.flag === 'unseen'
            ? '标记为未读'
            : action.target.flag === 'flagged'
              ? '加星标'
              : action.target.flag === 'unflagged'
                ? '取消星标'
                : '更新标记'
      return `将 ${count} 封邮件${flag}`
    }
    case 'delete_to_trash':
      return `将 ${count} 封邮件移到已删除（可恢复）`
    case 'create_todo':
      return `创建待办「${action.target.todo?.title ?? ''}」`
    default:
      return '邮件写操作'
  }
}

export function canConfirmAction(status: AgentActionStatus): boolean {
  return status === 'proposed'
}

export function canRetryAction(status: AgentActionStatus): boolean {
  return status === 'partial_failed' || status === 'failed'
}

export function priorityLabel(priority: InsightPriority): '高' | '中' | '低' {
  if (priority === 'high') return '高'
  if (priority === 'medium') return '中'
  return '低'
}

export function confidencePercent(confidence: number | null): number | null {
  if (confidence === null || !Number.isFinite(confidence)) return null
  return Math.round(Math.min(1, Math.max(0, confidence)) * 100)
}

export function insightStatusLabel(status: InsightStatus): string {
  switch (status) {
    case 'open':
      return '待处理'
    case 'accepted':
      return '已采纳'
    case 'dismissed':
      return '已忽略'
    case 'ignored':
      return '已忽略'
    case 'useful':
      return '有用'
    case 'useless':
      return '无用'
    default:
      return status
  }
}

export function insightStatusAfterAction(
  action: InsightActionInput['action'],
  current: InsightStatus,
): InsightStatus {
  switch (action) {
    case 'ignore':
      return 'ignored'
    case 'useful':
      return 'useful'
    case 'useless':
      return 'useless'
    case 'create_todo':
    case 'confirm_todo':
      return 'accepted'
    default:
      return current
  }
}

export function citedIdsFromMessage(message: AgentMessageDto): string[] {
  if (!message.contentJson) return []
  try {
    const parsed = JSON.parse(message.contentJson) as { citedMessageIds?: unknown }
    if (!Array.isArray(parsed.citedMessageIds)) return []
    return parsed.citedMessageIds.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
  } catch {
    return []
  }
}

export interface SessionExportInput {
  session: AgentSessionDto
  messages: AgentMessageDto[]
  actions?: AgentActionDto[]
  insights?: AgentInsightDto[]
}

export function buildSessionMarkdown(input: SessionExportInput): string {
  const lines: string[] = []
  lines.push(`# ${input.session.title}`)
  lines.push('')
  lines.push(`- 会话 ID：${input.session.id}`)
  lines.push(`- 模型：${input.session.model ?? '未记录'}`)
  lines.push(`- 更新时间：${formatDateTime(input.session.updatedAt)}`)
  lines.push('')
  lines.push('## 对话')
  lines.push('')
  for (const message of input.messages) {
    if (message.role === 'tool' || message.role === 'system') continue
    if (message.role === 'user') {
      lines.push('### 用户')
      lines.push('')
      lines.push(message.content)
      const cited = citedIdsFromMessage(message)
      if (cited.length > 0) {
        lines.push('')
        lines.push(`引用邮件：${cited.join('、')}`)
      }
      lines.push('')
      continue
    }
    lines.push('### Agent')
    lines.push('')
    lines.push(message.content || '（无文本内容）')
    if (message.toolCalls.length > 0) {
      lines.push('')
      lines.push('工具调用：')
      for (const tool of message.toolCalls) {
        lines.push(`- ${tool.name}：${tool.resultSummary}`)
      }
    }
    if (message.citations.length > 0) {
      lines.push('')
      lines.push('引用：')
      for (const citation of message.citations) {
        lines.push(
          `- [${citation.n}] ${citation.subject} — ${citation.from}${citation.missing ? '（原邮件已删除）' : ''}`,
        )
      }
    }
    lines.push('')
  }
  if (input.actions && input.actions.length > 0) {
    lines.push('## 动作确认')
    lines.push('')
    for (const action of input.actions) {
      lines.push(`- ${actionTypeLabel(action)} · ${actionStatusLabel(action.status)}`)
    }
    lines.push('')
  }
  if (input.insights && input.insights.length > 0) {
    lines.push('## 建议与洞察')
    lines.push('')
    for (const insight of input.insights) {
      lines.push(`- [${priorityLabel(insight.priority)}] ${insight.title}：${insight.detail}（${insightStatusLabel(insight.status)}）`)
    }
    lines.push('')
  }
  return lines.join('\n').trim()
}

export const SCOPE_PRESET_DAYS: Array<{ value: string; days: number; label: string }> = [
  { value: '7d', days: 7, label: '近 7 天' },
  { value: '30d', days: 30, label: '近 30 天（默认）' },
  { value: '90d', days: 90, label: '近 90 天' },
  { value: '180d', days: 180, label: '近 180 天' },
]

export function normalizeScopeForSave(scope: AgentScope, now: number): AgentScope {
  const from = typeof scope.from === 'number' ? scope.from : now - DEFAULT_SCOPE_DAYS * DAY_MS
  const to = typeof scope.to === 'number' ? scope.to : now
  return {
    ...scope,
    from,
    to,
    accountIds: scope.accountIds && scope.accountIds.length > 0 ? scope.accountIds : null,
    folderIds: scope.folderIds && scope.folderIds.length > 0 ? scope.folderIds : null,
    label: scope.label?.trim() ? scope.label.trim() : null,
    messageIds: scope.messageIds && scope.messageIds.length > 0 ? scope.messageIds : null,
    includeJunkTrash: scope.includeJunkTrash === true,
  }
}
