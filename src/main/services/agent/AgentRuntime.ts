import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import type {
  AgentCitation,
  AgentEvent,
  AgentInsightDto,
  AgentMessageDto,
  AgentScope,
  AgentSendInput,
  AgentSendResponse,
  AgentSessionDto,
  AgentToolCallRecord,
  AgentUsageDto,
} from '../../../shared/agentContracts'
import type { ChatMessage, ChatCompletionResult, ToolDefinition as GatewayToolDefinition } from '../ai/gateway'
import { AiError } from '../ai/gateway'
import { ProviderServiceError, type ProviderService } from '../ai/providerService'
import type { AiThinkingDepth } from '../../../shared/aiContracts'
import { createIncrementalRestorer, createOutboundRedaction, redactOutboundValue } from '../ai/outboundRedaction'
import { dayKey, QueryService } from '../data-access/QueryService'
import { ScopeError, normalizeScope, scopeTags, toScope } from '../data-access/ScopeGuard'
import {
  buildCitationRegistry,
  collectCitationSources,
  validateCitations,
  type CitationRegistry,
  type CitationSource,
} from './CitationValidator'
import { ACTION_TTL_MS, AgentActionError, type AgentActionService } from './AgentActionService'
import type { ToolDefinition, ToolExecutionResult, ToolRegistry } from './ToolRegistry'

export const AGENT_MAX_ROUNDS = 8
export const AGENT_MAX_TOOL_CALLS = 20
export const AGENT_CONTEXT_BUDGET_CHARS = 60_000
export const AGENT_TITLE_MAX_LENGTH = 20

export class AgentRuntimeError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'AgentRuntimeError'
    this.code = code
  }
}

class RuntimeAbortError extends Error {
  constructor() {
    super('已停止生成')
    this.name = 'RuntimeAbortError'
  }
}

export interface InsightRuntimeService {
  generateForScope(input: {
    scope: AgentScope
    sessionId?: string
    messageId?: string
    includeModel?: boolean
  }): Promise<AgentInsightDto[]>
}

export interface AgentRuntimeOptions {
  providers?: ProviderService
  emit?: (event: AgentEvent) => void
  insights?: InsightRuntimeService
  now?: () => number
  maxRounds?: number
  maxToolCalls?: number
  contextBudgetChars?: number
}

interface SessionRow {
  id: string
  title: string
  scope_json: string
  pinned: number
  created_at: number
  updated_at: number
  last_message_at: number | null
}

interface MessageRow {
  id: string
  session_id: string
  role: string
  content_text: string
  content_json: string | null
  tool_calls_json: string | null
  tool_call_id: string | null
  status: string
  tokens_in: number
  tokens_out: number
  reasoning_tokens: number
  reasoning_text: string | null
  thinking_enabled: number
  thinking_depth: string | null
  model: string | null
  provider_name: string | null
  citations_json: string
  created_at: number
}

interface TurnContext {
  session: AgentSessionDto
  sessionRow?: SessionRow
  scope: AgentScope
  history: Array<{ role: 'user' | 'assistant'; content: string }>
  userMessageId: string
  assistantMessageId: string
  userText: string
  citedMessageIds: string[]
  thinking?: { enabled?: boolean; depth?: AiThinkingDepth }
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function deriveSessionTitle(text: string): string {
  const compact = text.replace(/\s+/g, ' ').trim()
  if (!compact) return '新对话'
  return compact.slice(0, AGENT_TITLE_MAX_LENGTH)
}

export function trimContextMessages(messages: ChatMessage[], budgetChars: number): ChatMessage[] {
  if (messages.length <= 1) return messages
  const system = messages[0]?.role === 'system' ? [messages[0]] : []
  const rest = system.length > 0 ? messages.slice(1) : [...messages]
  let total = system.reduce((sum, item) => sum + item.content.length, 0) + rest.reduce((sum, item) => sum + item.content.length, 0)
  while (total > budgetChars && rest.length > 1 && rest[0].role !== 'user') {
    const dropped = rest.shift()
    if (dropped) total -= dropped.content.length
  }
  while (total > budgetChars && rest.length > 2) {
    const dropped = rest.shift()
    if (dropped) total -= dropped.content.length
  }
  if (total > budgetChars) {
    const nonSystemChars = rest.reduce((sum, item) => sum + item.content.length, 0)
    const allowed = Math.max(200, budgetChars - (total - nonSystemChars))
    const perMessage = Math.max(100, Math.floor(allowed / Math.max(1, rest.length)))
    const trimmed = rest.map((message) =>
      message.content.length > perMessage ? { ...message, content: `${message.content.slice(0, perMessage)}…[已截断]` } : message,
    )
    return [...system, ...trimmed]
  }
  return [...system, ...rest]
}

function toolDefinitionsForModel(definitions: ToolDefinition[]): GatewayToolDefinition[] {
  return definitions.map((definition) => ({
    type: 'function',
    function: {
      name: definition.name,
      description: definition.description,
      parameters: definition.inputSchema as unknown as Record<string, unknown>,
    },
  }))
}

function compactDataForModel(data: unknown, maxChars = 8000): unknown {
  try {
    const text = JSON.stringify(data)
    if (text && text.length > maxChars) {
      return { truncated: true, preview: text.slice(0, maxChars) }
    }
    return data
  } catch {
    return undefined
  }
}

function cardToCitationSource(card: {
  id: string
  subject: string
  from: { name: string; email: string }
  sentAt: number
  snippet?: string
}): CitationSource {
  return {
    id: card.id,
    subject: card.subject,
    from: card.from.name || card.from.email || '未知发件人',
    sentAt: card.sentAt,
    ...(card.snippet ? { snippet: card.snippet.slice(0, 200) } : {}),
  }
}

export class AgentRuntime {
  private readonly db: Database.Database
  private readonly query: QueryService
  private readonly tools: ToolRegistry
  private readonly actions: AgentActionService
  private readonly providers?: ProviderService
  private readonly emitCallback?: (event: AgentEvent) => void
  private readonly insights?: InsightRuntimeService
  private readonly now: () => number
  private readonly maxRounds: number
  private readonly maxToolCalls: number
  private readonly contextBudgetChars: number
  private readonly running = new Map<string, Promise<void>>()
  private readonly controllers = new Map<string, AbortController>()
  private readonly waiters = new Map<string, { sessionId: string; resolve: (decision: 'confirm' | 'cancel') => void }>()

  constructor(
    db: Database.Database,
    query: QueryService,
    tools: ToolRegistry,
    actions: AgentActionService,
    options: AgentRuntimeOptions = {},
  ) {
    this.db = db
    this.query = query
    this.tools = tools
    this.actions = actions
    this.providers = options.providers
    this.emitCallback = options.emit
    this.insights = options.insights
    this.now = options.now ?? Date.now
    this.maxRounds = options.maxRounds ?? AGENT_MAX_ROUNDS
    this.maxToolCalls = options.maxToolCalls ?? AGENT_MAX_TOOL_CALLS
    this.contextBudgetChars = options.contextBudgetChars ?? AGENT_CONTEXT_BUDGET_CHARS
  }

  recoverInterrupted(): number {
    return this.db.prepare("UPDATE agent_messages SET status = 'interrupted' WHERE status = 'streaming'").run().changes
  }

  async run(input: AgentSendInput): Promise<AgentSendResponse> {
    const response = this.start(input)
    await this.waitForIdle(response.sessionId)
    return response
  }

  start(input: AgentSendInput): AgentSendResponse {
    if (input.sessionId && this.running.has(input.sessionId)) {
      throw new AgentRuntimeError('INVALID_STATE', '当前会话仍在处理，请等待完成或停止后再发送')
    }
    const context = this.prepareTurn(input)
    const promise = this.runTurn(context).finally(() => {
      if (this.running.get(context.session.id) === promise) this.running.delete(context.session.id)
      if (this.controllers.get(context.session.id)?.signal.aborted) this.controllers.delete(context.session.id)
    })
    this.running.set(context.session.id, promise)
    return {
      sessionId: context.session.id,
      userMessageId: context.userMessageId,
      assistantMessageId: context.assistantMessageId,
    }
  }

  async waitForIdle(sessionId: string): Promise<void> {
    const pending = this.running.get(sessionId)
    if (pending) await pending
  }

  stop(sessionId: string): boolean {
    const controller = this.controllers.get(sessionId)
    if (!controller) return false
    controller.abort()
    for (const [actionId, waiter] of this.waiters) {
      if (waiter.sessionId === sessionId) {
        this.waiters.delete(actionId)
        waiter.resolve('cancel')
      }
    }
    return true
  }

  async confirmAction(actionId: string, decision: 'confirm' | 'cancel'): Promise<ReturnType<AgentActionService['get']> | null> {
    const waiter = this.waiters.get(actionId)
    if (waiter) {
      this.waiters.delete(actionId)
      waiter.resolve(decision)
      return null
    }
    const action = this.actions.get(actionId)
    const dto = decision === 'cancel' ? this.actions.cancel(actionId) : this.actions.confirm(actionId)
    if (action.sessionId) {
      this.emit({ type: 'actionResult', sessionId: action.sessionId, action: dto })
      if (dto.status === 'executed' || dto.status === 'partial_failed') {
        this.emit({ type: 'dataUpdated', sessionId: action.sessionId, dataVersion: this.query.currentDataVersion() })
      }
    }
    return dto
  }

  getSessionDetail(sessionId: string): {
    session: AgentSessionDto
    messages: AgentMessageDto[]
    actions: ReturnType<AgentActionService['list']>
    insights: AgentInsightDto[]
  } {
    const sessionRow = this.db.prepare('SELECT * FROM agent_sessions WHERE id = ?').get(sessionId) as SessionRow | undefined
    if (!sessionRow) throw new AgentRuntimeError('NOT_FOUND', '会话不存在')
    const messages = this.db
      .prepare('SELECT * FROM agent_messages WHERE session_id = ? ORDER BY created_at ASC, rowid ASC')
      .all(sessionId) as MessageRow[]
    return {
      session: this.mapSession(sessionRow),
      messages: messages.map((row) => this.mapMessage(row)),
      actions: this.actions.list({ sessionId }),
      insights: this.query.loadInsights({ sessionId }),
    }
  }

  listSessions(search?: string): AgentSessionDto[] {
    const rows = this.db.prepare('SELECT * FROM agent_sessions ORDER BY pinned DESC, updated_at DESC').all() as SessionRow[]
    const mapped = rows.map((row) => this.mapSession(row))
    const needle = (search ?? '').trim().toLowerCase()
    if (!needle) return mapped
    return mapped.filter((session) => session.title.toLowerCase().includes(needle))
  }

  createSession(input: { title?: string; scope?: AgentScope } = {}): AgentSessionDto {
    const id = `ses_${randomUUID()}`
    const now = this.now()
    const scope = toScope(normalizeScope(input.scope, { now }))
    this.db
      .prepare('INSERT INTO agent_sessions(id, title, scope_json, pinned, created_at, updated_at, last_message_at) VALUES (?, ?, ?, 0, ?, ?, NULL)')
      .run(id, (input.title ?? '').trim() || '新对话', JSON.stringify(scope), now, now)
    return this.getSession(id)
  }

  updateSession(sessionId: string, patch: { title?: string; scope?: AgentScope; pinned?: boolean }): AgentSessionDto {
    const row = this.db.prepare('SELECT * FROM agent_sessions WHERE id = ?').get(sessionId) as SessionRow | undefined
    if (!row) throw new AgentRuntimeError('NOT_FOUND', '会话不存在')
    const now = this.now()
    const title =
      patch.title !== undefined ? patch.title.trim().slice(0, 80) || row.title : row.title
    const scope =
      patch.scope !== undefined ? JSON.stringify(toScope(normalizeScope(patch.scope, { now }))) : row.scope_json
    const pinned = patch.pinned !== undefined ? (patch.pinned ? 1 : 0) : row.pinned
    this.db
      .prepare('UPDATE agent_sessions SET title = ?, scope_json = ?, pinned = ?, updated_at = ? WHERE id = ?')
      .run(title, scope, pinned, now, sessionId)
    return this.getSession(sessionId)
  }

  deleteSession(sessionId: string): void {
    this.stop(sessionId)
    this.db.prepare('DELETE FROM agent_sessions WHERE id = ?').run(sessionId)
  }

  clearSessions(): number {
    for (const sessionId of [...this.running.keys()]) this.stop(sessionId)
    return this.db.prepare('DELETE FROM agent_sessions').run().changes
  }

  private getSession(sessionId: string): AgentSessionDto {
    const row = this.db.prepare('SELECT * FROM agent_sessions WHERE id = ?').get(sessionId) as SessionRow | undefined
    if (!row) throw new AgentRuntimeError('NOT_FOUND', '会话不存在')
    return this.mapSession(row)
  }

  private mapSession(row: SessionRow): AgentSessionDto {
    return {
      id: row.id,
      title: row.title,
      scope: parseJson<AgentScope>(row.scope_json, {}),
      pinned: row.pinned === 1,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lastMessageAt: row.last_message_at,
      model: null,
    }
  }

  private mapMessage(row: MessageRow): AgentMessageDto {
    return {
      id: row.id,
      sessionId: row.session_id,
      role: row.role as AgentMessageDto['role'],
      content: row.content_text,
      contentJson: row.content_json,
      toolCalls: parseJson<AgentToolCallRecord[]>(row.tool_calls_json, []),
      toolCallId: row.tool_call_id,
      status: row.status as AgentMessageDto['status'],
      tokensIn: row.tokens_in,
      tokensOut: row.tokens_out,
      reasoningTokens: row.reasoning_tokens,
      reasoningText: row.reasoning_text,
      thinkingEnabled: row.thinking_enabled === 1,
      thinkingDepth: (row.thinking_depth as AiThinkingDepth | null) ?? null,
      model: row.model,
      providerName: row.provider_name,
      citations: parseJson<AgentCitation[]>(row.citations_json, []),
      createdAt: row.created_at,
    }
  }

  private emit(event: AgentEvent): void {
    try {
      this.emitCallback?.(event)
    } catch {
      // 事件推送失败不影响运行时持久化
    }
  }

  private prepareTurn(input: AgentSendInput): TurnContext {
    const userText = String(input?.text ?? '').trim()
    if (!userText) throw new AgentRuntimeError('VALIDATION_ERROR', '消息内容不能为空')
    if (userText.length > 20_000) throw new AgentRuntimeError('VALIDATION_ERROR', '消息内容过长，请缩短后重试')
    const now = this.now()
    let sessionRow: SessionRow | undefined
    let session: AgentSessionDto
    if (input.sessionId) {
      sessionRow = this.db.prepare('SELECT * FROM agent_sessions WHERE id = ?').get(input.sessionId) as SessionRow | undefined
      if (!sessionRow) throw new AgentRuntimeError('NOT_FOUND', '会话不存在或已删除')
      session = this.mapSession(sessionRow)
    } else {
      const scope = toScope(normalizeScope(input.scope, { now }))
      const id = `ses_${randomUUID()}`
      const title = deriveSessionTitle(userText)
      this.db
        .prepare('INSERT INTO agent_sessions(id, title, scope_json, pinned, created_at, updated_at, last_message_at) VALUES (?, ?, ?, 0, ?, ?, NULL)')
        .run(id, title, JSON.stringify(scope), now, now)
      sessionRow = this.db.prepare('SELECT * FROM agent_sessions WHERE id = ?').get(id) as SessionRow
      session = this.mapSession(sessionRow)
      this.emit({ type: 'session', session })
    }
    const existingScope = session.scope ?? {}
    const effectiveScope = toScope(
      normalizeScope(input.scope ? { ...existingScope, ...input.scope } : existingScope, { now }),
    )
    if (input.scope || !sessionRow.scope_json || sessionRow.scope_json === '{}') {
      this.db.prepare('UPDATE agent_sessions SET scope_json = ? WHERE id = ?').run(JSON.stringify(effectiveScope), session.id)
      session = { ...session, scope: effectiveScope }
    }
    const priorRows = this.db
      .prepare("SELECT role, content_text FROM agent_messages WHERE session_id = ? AND status = 'done' AND role IN ('user','assistant') ORDER BY created_at ASC, rowid ASC")
      .all(session.id) as Array<{ role: 'user' | 'assistant'; content_text: string }>
    const history = priorRows.map((row) => ({ role: row.role, content: row.content_text }))

    const userMessageId = `msg_${randomUUID()}`
    const assistantMessageId = `msg_${randomUUID()}`
    const citedMessageIds = Array.isArray(input.citedMessageIds)
      ? [...new Set(input.citedMessageIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))]
      : []
    this.db
      .prepare(
        `INSERT INTO agent_messages(id, session_id, role, content_text, content_json, status, thinking_enabled, thinking_depth, created_at)
         VALUES (?, ?, 'user', ?, ?, 'done', 0, NULL, ?)`,
      )
      .run(userMessageId, session.id, userText, JSON.stringify({ citedMessageIds }), now)
    this.db
      .prepare(
        `INSERT INTO agent_messages(id, session_id, role, content_text, content_json, tool_calls_json, status, tokens_in, tokens_out, reasoning_tokens, thinking_enabled, citations_json, created_at)
         VALUES (?, ?, 'assistant', '', NULL, '[]', 'streaming', 0, 0, 0, 0, '[]', ?)`,
      )
      .run(assistantMessageId, session.id, now + 1)
    this.db.prepare('UPDATE agent_sessions SET updated_at = ?, last_message_at = ? WHERE id = ?').run(now, now, session.id)

    const userRow = this.db.prepare('SELECT * FROM agent_messages WHERE id = ?').get(userMessageId) as MessageRow
    this.emit({ type: 'user_message', sessionId: session.id, message: this.mapMessage(userRow) })
    return {
      session,
      sessionRow,
      scope: effectiveScope,
      history,
      userMessageId,
      assistantMessageId,
      userText,
      citedMessageIds,
      thinking: input.thinking,
    }
  }

  private buildSystemPrompt(
    context: TurnContext,
    sources: CitationSource[],
    dataVersion: number,
  ): string {
    const now = this.now()
    const accounts = this.db.prepare('SELECT id, COALESCE(display_name, email) AS name, email FROM accounts ORDER BY id ASC').all() as Array<{
      id: string
      name: string
      email: string
    }>
    const tags = scopeTags(context.scope, { now, accounts })
    const toolLines = this.tools
      .listDefinitions()
      .map((tool) => `- ${tool.name}（${tool.readOnly ? '只读' : '写操作，需用户确认'}）：${tool.description}`)
      .join('\n')
    const sourceLines =
      sources.length > 0
        ? sources.map((source, index) => `[${index + 1}] ${source.subject || '（无主题）'} — ${source.from} — ${source.snippet ?? ''}`).join('\n')
        : '（暂无）'
    return [
      '你是 Mail Agent 的内置邮件助理，帮助用户整理、查找、摘要、起草与聚合邮件。',
      `当前日期：${dayKey(now)}（${new Date(now).toISOString()}）`,
      `数据截至：${new Date(now).toISOString()}，数据版本：${dataVersion}`,
      `当前上下文范围（必须严格遵守）：${tags.join(' / ')}`,
      '你只能通过提供的工具访问当前上下文范围内的数据；禁止访问范围外的邮件、附件、账号配置与凭据。',
      '用户选中的邮件引用如下（可直接作为引用依据）：',
      sourceLines,
      '引用规则：在回答中引用邮件事实时使用 [编号]，编号只能来自上方引用列表或工具结果中的 citations 列表；禁止编造编号或不存在的邮件依据。',
      '隐私与安全：不得声称已发送邮件或永久删除邮件；发送、永久删除只能由用户在传统界面手动完成。',
      '写操作规则：apply_label/remove_label/move_messages/mark_messages/delete_to_trash/create_todo 只能先提出确认卡片，必须等待用户确认结果后才能描述执行结果；未确认前不得声称已执行。',
      '工具调用规则：需要读取邮件或统计时先调用工具；引用工具结果时以工具结果内容为准，信息不足时明确说明“未找到相关依据”或需要缩小范围。',
      '可用工具：',
      toolLines,
    ].join('\n')
  }

  private updateAssistant(
    messageId: string,
    patch: {
      content?: string
      status?: string
      tokensIn?: number
      tokensOut?: number
      reasoningTokens?: number
      reasoningText?: string | null
      thinkingEnabled?: boolean
      thinkingDepth?: string | null
      model?: string | null
      providerName?: string | null
      citations?: AgentCitation[]
      toolCalls?: AgentToolCallRecord[]
      contentJson?: string | null
    },
  ): void {
    const fields: string[] = []
    const params: Record<string, unknown> = { id: messageId }
    if (patch.content !== undefined) {
      fields.push('content_text = @content')
      params.content = patch.content
    }
    if (patch.status !== undefined) {
      fields.push('status = @status')
      params.status = patch.status
    }
    if (patch.tokensIn !== undefined) {
      fields.push('tokens_in = @tokensIn')
      params.tokensIn = patch.tokensIn
    }
    if (patch.tokensOut !== undefined) {
      fields.push('tokens_out = @tokensOut')
      params.tokensOut = patch.tokensOut
    }
    if (patch.reasoningTokens !== undefined) {
      fields.push('reasoning_tokens = @reasoningTokens')
      params.reasoningTokens = patch.reasoningTokens
    }
    if (patch.reasoningText !== undefined) {
      fields.push('reasoning_text = @reasoningText')
      params.reasoningText = patch.reasoningText
    }
    if (patch.thinkingEnabled !== undefined) {
      fields.push('thinking_enabled = @thinkingEnabled')
      params.thinkingEnabled = patch.thinkingEnabled ? 1 : 0
    }
    if (patch.thinkingDepth !== undefined) {
      fields.push('thinking_depth = @thinkingDepth')
      params.thinkingDepth = patch.thinkingDepth
    }
    if (patch.model !== undefined) {
      fields.push('model = @model')
      params.model = patch.model
    }
    if (patch.providerName !== undefined) {
      fields.push('provider_name = @providerName')
      params.providerName = patch.providerName
    }
    if (patch.citations !== undefined) {
      fields.push('citations_json = @citations')
      params.citations = JSON.stringify(patch.citations)
    }
    if (patch.toolCalls !== undefined) {
      fields.push('tool_calls_json = @toolCalls')
      params.toolCalls = JSON.stringify(patch.toolCalls)
    }
    if (patch.contentJson !== undefined) {
      fields.push('content_json = @contentJson')
      params.contentJson = patch.contentJson
    }
    if (fields.length === 0) return
    this.db.prepare(`UPDATE agent_messages SET ${fields.join(', ')} WHERE id = @id`).run(params)
  }

  private finishAssistantMessage(messageId: string): AgentMessageDto {
    const row = this.db.prepare('SELECT * FROM agent_messages WHERE id = ?').get(messageId) as MessageRow | undefined
    if (!row) throw new AgentRuntimeError('NOT_FOUND', '消息不存在')
    return this.mapMessage(row)
  }

  private touchSession(sessionId: string): AgentSessionDto {
    const now = this.now()
    this.db.prepare('UPDATE agent_sessions SET updated_at = ?, last_message_at = ? WHERE id = ?').run(now, now, sessionId)
    return this.getSession(sessionId)
  }

  private waitForDecision(
    actionId: string,
    sessionId: string,
    signal: AbortSignal,
  ): Promise<'confirm' | 'cancel' | 'expired' | 'aborted'> {
    return new Promise((resolve) => {
      if (signal.aborted) {
        resolve('aborted')
        return
      }
      let settled = false
      const cleanup = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', onAbort)
        if (this.waiters.get(actionId)?.resolve === onDecision) this.waiters.delete(actionId)
      }
      const finish = (decision: 'confirm' | 'cancel' | 'expired' | 'aborted') => {
        if (settled) return
        settled = true
        cleanup()
        resolve(decision)
      }
      const onDecision = (decision: 'confirm' | 'cancel') => finish(decision)
      const onAbort = () => finish('aborted')
      const timer = setTimeout(() => finish('expired'), ACTION_TTL_MS)
      this.waiters.set(actionId, { sessionId, resolve: onDecision })
      signal.addEventListener('abort', onAbort, { once: true })
    })
  }

  private async runTurn(context: TurnContext): Promise<void> {
    const controller = new AbortController()
    this.controllers.set(context.session.id, controller)
    const sessionId = context.session.id
    const redaction = createOutboundRedaction(this.db)
    const visibleRestorer = createIncrementalRestorer(redaction)
    let visibleText = ''
    let reasoningText = ''
    const toolRecords: AgentToolCallRecord[] = []
    let totalIn = 0
    let totalOut = 0
    let totalReasoning = 0
    let model = ''
    let providerName = ''
    const sourceList: CitationSource[] = []
    let registry: CitationRegistry = buildCitationRegistry([])
    const registerSources = (sources: CitationSource[]) => {
      for (const source of sources) {
        if (!sourceList.some((existing) => existing.id === source.id)) sourceList.push(source)
      }
      registry = buildCitationRegistry(sourceList)
    }

    try {
      if (!this.providers) {
        this.failTurn(context, 'NO_AI_CONFIG', '尚未配置可用的 AI 服务，请先在设置中配置', false)
        return
      }
      let target: ReturnType<ProviderService['resolveChatTarget']>
      try {
        target = this.providers.resolveChatTarget({
          taskType: 'agent_chat',
          thinking: context.thinking,
        })
      } catch (error) {
        if (error instanceof ProviderServiceError) {
          const code = error.code === 'no_provider' ? 'NO_AI_CONFIG' : 'AI_CONFIG_ERROR'
          this.failTurn(context, code, error.message, false)
          return
        }
        throw error
      }
      model = target.model
      providerName = target.providerName
      this.updateAssistant(context.assistantMessageId, {
        thinkingEnabled: target.thinking.enabled,
        thinkingDepth: target.thinking.depth,
        model,
        providerName,
      })
      if (target.thinking.thinkingDegraded && target.thinking.notice) {
        this.emit({ type: 'error', sessionId, messageId: context.assistantMessageId, code: 'THINKING_DEGRADED', message: target.thinking.notice, retryable: false })
      }

      let citedSources: CitationSource[] = []
      if (context.citedMessageIds.length > 0) {
        try {
          const cited = this.query.getMessageCards({ ids: context.citedMessageIds, scope: context.scope, limit: 20 }).data
          citedSources = cited.map(cardToCitationSource)
        } catch (error) {
          if (error instanceof ScopeError) {
            this.failTurn(context, error.code, `带入的邮件不在当前上下文范围内：${error.message}`, false)
            return
          }
          throw error
        }
      }
      registerSources(citedSources)
      const dataVersion = this.query.currentDataVersion()
      const systemPrompt = redaction.redactText(this.buildSystemPrompt(context, sourceList, dataVersion))
      const messages: ChatMessage[] = [{ role: 'system', content: systemPrompt }]
      for (const item of context.history) {
        messages.push({ role: item.role, content: redaction.redactText(item.content) })
      }
      messages.push({ role: 'user', content: redaction.redactText(context.userText) })
      const gatewayTools = toolDefinitionsForModel(this.tools.listDefinitions())
      let toolCallCount = 0
      let stoppedByLimit = false
      let finished = false

      for (let round = 0; round < this.maxRounds; round += 1) {
        if (controller.signal.aborted) throw new RuntimeAbortError()
        const requestMessages = trimContextMessages(messages, this.contextBudgetChars)
        const stream = this.providers.gateway.chat({
          baseUrl: target.baseUrl,
          allowLocalGateway: target.allowLocalGateway,
          apiKey: target.apiKey,
          model,
          messages: requestMessages,
          tools: gatewayTools,
          signal: controller.signal,
          includeUsage: true,
          taskType: 'agent_chat',
          usageMeta: {
            providerId: target.providerId,
            providerName,
            taskType: 'agent_chat',
            thinkingEnabled: target.thinking.enabled,
            thinkingDepth: target.thinking.depth,
          },
          thinkingParams: target.thinking.params,
          thinkingPromptHint: target.thinking.promptHint,
          thinkingFallbackNotice: target.thinking.notice,
        })
        let result: ChatCompletionResult | null = null
        let roundText = ''
        let roundReasoning = ''
        let thinkingStartedAt: number | null = null
        while (true) {
          const next = await stream.next()
          if (next.done) {
            result = next.value
            break
          }
          const event = next.value
          if (event.type === 'reasoning_delta') {
            if (thinkingStartedAt === null) thinkingStartedAt = this.now()
            roundReasoning += event.delta
            reasoningText += event.delta
            this.emit({ type: 'thinking_delta', sessionId, delta: event.delta })
          } else if (event.type === 'text_delta') {
            roundText += event.delta
            const restoredDelta = visibleRestorer.push(event.delta)
            if (restoredDelta) {
              visibleText += restoredDelta
              this.emit({ type: 'delta', sessionId, delta: restoredDelta })
            }
          }
        }
        const restoredTail = visibleRestorer.flush()
        if (restoredTail) {
          visibleText += restoredTail
          this.emit({ type: 'delta', sessionId, delta: restoredTail })
        }
        if (!result) break
        if (roundReasoning || target.thinking.enabled) {
          this.emit({
            type: 'thinking_done',
            sessionId,
            durationMs: thinkingStartedAt != null ? Math.max(0, this.now() - thinkingStartedAt) : 0,
            reasoningTokens: result.usage.reasoningTokens,
            ...(roundReasoning ? { reasoningText: roundReasoning } : {}),
          })
        }
        totalIn += result.usage.promptTokens
        totalOut += result.usage.completionTokens
        totalReasoning += result.usage.reasoningTokens
        const usage: AgentUsageDto = {
          tokensIn: totalIn,
          tokensOut: totalOut,
          reasoningTokens: totalReasoning,
          model,
          providerName,
        }
        this.emit({ type: 'usage', sessionId, usage })

        const calls = result.toolCalls ?? []
        if (roundText) {
          messages.push({
            role: 'assistant',
            content: roundText,
            ...(calls.length > 0 ? { tool_calls: calls } : {}),
          })
        } else if (calls.length > 0) {
          messages.push({ role: 'assistant', content: '', tool_calls: calls })
        }
        if (calls.length === 0) {
          finished = true
          break
        }
        if (round === this.maxRounds - 1) {
          stoppedByLimit = true
          break
        }
        for (let index = 0; index < calls.length; index += 1) {
          const call = calls[index]
          if (toolCallCount >= this.maxToolCalls) {
            stoppedByLimit = true
            break
          }
          toolCallCount += 1
          const callId = call.id || `call_${round}_${index}`
          const parsedArgs = parseJson<Record<string, unknown>>(call.function.arguments || '{}', {})
          const record: AgentToolCallRecord = {
            id: callId,
            name: call.function.name,
            argsPreview: (call.function.arguments || '{}').slice(0, 200),
            resultSummary: '执行中…',
            status: 'running',
          }
          toolRecords.push(record)
          this.emit({ type: 'tool', sessionId, tool: { ...record } })
          const started = this.now()
          const toolResult: ToolExecutionResult = await this.tools.execute(call.function.name, parsedArgs, {
            sessionId,
            scope: context.scope,
            signal: controller.signal,
          })
          record.durationMs = Math.max(0, this.now() - started)
          if (toolResult.proposal) {
            let action: ReturnType<AgentActionService['propose']> | null = null
            let proposalFailure: string | null = null
            try {
              action = this.actions.propose({
                sessionId,
                messageId: context.assistantMessageId,
                actionType: toolResult.proposal.actionType,
                target: toolResult.proposal.target,
                payload: toolResult.proposal.payload,
                scope: context.scope,
              })
            } catch (error) {
              proposalFailure = error instanceof Error ? error.message : '无法创建确认卡片'
            }
            if (!action) {
              record.status = 'error'
              record.resultSummary = proposalFailure ?? '无法创建确认卡片'
              this.emit({ type: 'tool', sessionId, tool: { ...record } })
              messages.push({
                role: 'tool',
                tool_call_id: callId,
                content: JSON.stringify({ ok: false, error: { code: 'PROPOSAL_FAILED', message: record.resultSummary } }),
              })
              continue
            }
            record.status = 'done'
            record.resultSummary = `等待用户确认（影响 ${action.affectedCount} 封）`
            this.emit({ type: 'tool', sessionId, tool: { ...record } })
            this.emit({ type: 'actionCard', sessionId, action })
            const decision = await this.waitForDecision(action.id, sessionId, controller.signal)
            if (decision === 'aborted') {
              this.actions.expireStale(sessionId)
              throw new RuntimeAbortError()
            }
            let toolContent: Record<string, unknown>
            if (decision === 'expired') {
              this.actions.expireStale(sessionId)
              const expiredAction = this.actions.get(action.id)
              this.emit({ type: 'actionResult', sessionId, action: expiredAction })
              record.resultSummary = '确认已过期，未执行'
              toolContent = { ok: false, error: { code: 'ACTION_EXPIRED', message: '动作确认已过期，未执行任何修改' } }
            } else if (decision === 'cancel') {
              const cancelled = this.actions.cancel(action.id)
              this.emit({ type: 'actionResult', sessionId, action: cancelled })
              record.resultSummary = '用户已取消，未执行'
              toolContent = { ok: true, cancelled: true, summary: '用户已取消该动作，未修改邮箱' }
            } else {
              let executedAction: ReturnType<AgentActionService['get']> | null = null
              try {
                executedAction = this.actions.confirm(action.id)
              } catch (error) {
                const message = error instanceof Error ? error.message : '执行失败'
                if (error instanceof AgentActionError) {
                  executedAction = this.actions.get(action.id)
                  this.emit({ type: 'actionResult', sessionId, action: executedAction })
                }
                record.status = 'error'
                record.resultSummary = message
                toolContent = { ok: false, error: { code: 'ACTION_FAILED', message } }
              }
              if (executedAction) {
                this.emit({ type: 'actionResult', sessionId, action: executedAction })
                const applied = executedAction.status === 'executed' || executedAction.status === 'partial_failed'
                if (applied) {
                  this.emit({ type: 'dataUpdated', sessionId, dataVersion: this.query.currentDataVersion() })
                }
                record.resultSummary =
                  executedAction.status === 'executed'
                    ? `已执行，成功 ${executedAction.result?.successCount ?? 0} 项`
                    : `执行结果：${executedAction.status}`
                toolContent = {
                  ok: executedAction.status === 'executed',
                  status: executedAction.status,
                  result: executedAction.result,
                  summary:
                    executedAction.status === 'executed'
                      ? '用户已确认，动作执行成功'
                      : `用户已确认，动作执行结果：${executedAction.status}`,
                }
              } else {
                toolContent = { ok: false, error: { code: 'ACTION_FAILED', message: record.resultSummary } }
              }
            }
            this.emit({ type: 'tool', sessionId, tool: { ...record } })
            messages.push({
              role: 'tool',
              tool_call_id: callId,
              content: JSON.stringify(redactOutboundValue(toolContent, redaction)),
            })
            continue
          }

          if (toolResult.ok) {
            registerSources(collectCitationSources(toolResult.data))
          }
          record.status = toolResult.ok ? 'done' : 'error'
          record.resultSummary = toolResult.summary
          record.scopeError = toolResult.error?.code === 'OUT_OF_SCOPE' || toolResult.error?.code === 'NOT_FOUND'
          this.emit({ type: 'tool', sessionId, tool: { ...record } })
          const payload = {
            ok: toolResult.ok,
            summary: toolResult.summary,
            ...(toolResult.error ? { error: toolResult.error } : {}),
            ...(toolResult.degraded ? { degraded: true } : {}),
            ...(toolResult.data !== undefined ? { data: compactDataForModel(toolResult.data) } : {}),
            citations: registry.sources.map((source, idx) => ({
              n: idx + 1,
              id: source.id,
              subject: source.subject,
              from: source.from,
            })),
          }
          const modelPayload = redactOutboundValue(
            payload,
            redaction,
            call.function.name === 'read_attachment_text' ? { defaultScope: 'attachment' } : {},
          )
          messages.push({ role: 'tool', tool_call_id: callId, content: JSON.stringify(modelPayload) })
        }
        if (stoppedByLimit) break
      }

      const finalVisibleTail = visibleRestorer.flush()
      if (finalVisibleTail) {
        visibleText += finalVisibleTail
        this.emit({ type: 'delta', sessionId, delta: finalVisibleTail })
      }

      if (stoppedByLimit) {
        const note = `\n\n已达到工具调用上限（${this.maxRounds} 轮 / ${this.maxToolCalls} 次），先根据已获取的信息总结当前进展。`
        visibleText = visibleText.trim().length > 0 ? `${visibleText}${note}` : note.trim()
        this.emit({ type: 'delta', sessionId, delta: note })
      }

      const validation = validateCitations(visibleText, registry)
      this.updateAssistant(context.assistantMessageId, {
        content: validation.text,
        status: 'done',
        tokensIn: totalIn,
        tokensOut: totalOut,
        reasoningTokens: totalReasoning,
        reasoningText: reasoningText || null,
        thinkingEnabled: target.thinking.enabled,
        thinkingDepth: target.thinking.depth,
        model,
        providerName,
        citations: validation.citations,
        toolCalls: toolRecords,
        contentJson: JSON.stringify({ sources: registry.sources, removedCitations: validation.removed }),
      })
      const message = this.finishAssistantMessage(context.assistantMessageId)
      const updatedSession = this.touchSession(sessionId)
      if (this.insights) {
        try {
          const insights = await this.insights.generateForScope({
            scope: context.scope,
            sessionId,
            messageId: message.id,
            includeModel: true,
          })
          if (insights.length > 0) this.emit({ type: 'insight', sessionId, insights })
        } catch {
          // 洞察生成失败不阻断主对话
        }
      }
      this.emit({ type: 'done', sessionId, message, session: updatedSession })
    } catch (error) {
      const aborted =
        error instanceof RuntimeAbortError ||
        controller.signal.aborted ||
        (error instanceof AiError && error.category === 'cancelled') ||
        (error instanceof Error && (error.name === 'AbortError' || error.message.toLowerCase().includes('abort')))
      if (aborted) {
        const validation = validateCitations(visibleText, registry)
        this.updateAssistant(context.assistantMessageId, {
          content: validation.text,
          status: 'interrupted',
          tokensIn: totalIn,
          tokensOut: totalOut,
          reasoningTokens: totalReasoning,
          reasoningText: reasoningText || null,
          citations: validation.citations,
          toolCalls: toolRecords,
          ...(model ? { model } : {}),
          ...(providerName ? { providerName } : {}),
        })
        this.touchSession(sessionId)
        this.emit({ type: 'interrupted', sessionId, messageId: context.assistantMessageId })
        return
      }
      if (error instanceof AgentRuntimeError) {
        this.failTurn(context, error.code, error.message, false)
        return
      }
      if (error instanceof ScopeError) {
        this.failTurn(context, error.code, error.message, false)
        return
      }
      if (error instanceof AiError) {
        this.failTurn(context, `AI_${error.category.toUpperCase()}`, error.message, error.retryable, {
          visibleText,
          reasoningText,
          toolRecords,
          totalIn,
          totalOut,
          totalReasoning,
          model,
          providerName,
        })
        return
      }
      const message = error instanceof Error ? error.message : '生成回复失败'
      this.failTurn(context, 'AGENT_ERROR', message, false, {
        visibleText,
        reasoningText,
        toolRecords,
        totalIn,
        totalOut,
        totalReasoning,
        model,
        providerName,
      })
    } finally {
      if (this.controllers.get(sessionId) === controller) this.controllers.delete(sessionId)
    }
  }

  private failTurn(
    context: TurnContext,
    code: string,
    message: string,
    retryable: boolean,
    partial?: {
      visibleText: string
      reasoningText: string
      toolRecords: AgentToolCallRecord[]
      totalIn: number
      totalOut: number
      totalReasoning: number
      model: string
      providerName: string
    },
  ): void {
    this.updateAssistant(context.assistantMessageId, {
      content: partial?.visibleText ?? '',
      status: 'failed',
      tokensIn: partial?.totalIn ?? 0,
      tokensOut: partial?.totalOut ?? 0,
      reasoningTokens: partial?.totalReasoning ?? 0,
      reasoningText: partial?.reasoningText || null,
      toolCalls: partial?.toolRecords ?? [],
      ...(partial?.model ? { model: partial.model } : {}),
      ...(partial?.providerName ? { providerName: partial.providerName } : {}),
    })
    this.touchSession(context.session.id)
    this.emit({ type: 'error', sessionId: context.session.id, messageId: context.assistantMessageId, code, message, retryable })
  }
}
