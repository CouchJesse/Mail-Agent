import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import type {
  AgentActionDto,
  AgentCitation,
  AgentInsightDto,
  AgentScope,
  InsightActionInput,
  InsightActionResult,
  InsightPriority,
  InsightSource,
  InsightStatus,
  InsightType,
} from '../../shared/agentContracts'
import type { ChatMessage } from './ai/gateway'
import { AiError } from './ai/gateway'
import { ProviderServiceError, type ProviderService } from './ai/providerService'
import { createOutboundRedaction } from './ai/outboundRedaction'
import { buildScopeSql, checkIdsInScope } from './data-access/ScopeGuard'
import type { QueryService } from './data-access/QueryService'
import type { AgentActionService } from './agent/AgentActionService'
import type { RuleService } from './rules/RuleService'

export class InsightError extends Error {
  readonly code: 'NOT_FOUND' | 'NOT_AVAILABLE' | 'VALIDATION_ERROR'

  constructor(code: InsightError['code'], message: string) {
    super(message)
    this.name = 'InsightError'
    this.code = code
  }
}

export interface InsightServiceOptions {
  now?: () => number
  providers?: ProviderService
  actions?: AgentActionService
  rules?: RuleService
  draft?: {
    generateReply(input: { threadId: string }): Promise<Record<string, unknown>>
  }
}

export interface InsightGenerationInput {
  scope?: AgentScope
  sessionId?: string | null
  messageId?: string | null
  reportId?: string | null
  includeModel?: boolean
  signal?: AbortSignal
}

export interface InsightGenerationResult {
  insights: AgentInsightDto[]
  degraded: boolean
  hint?: string
  modelUsed: boolean
}

interface InsightDraft {
  type: InsightType
  title: string
  detail: string
  priority: InsightPriority
  citations: AgentCitation[]
  confidence: number | null
  source: InsightSource
}

interface InsightRow {
  id: string
  session_id: string | null
  message_id: string | null
  report_id: string | null
  type: string
  title: string
  detail: string
  priority: string
  citations_json: string
  confidence: number | null
  source: string
  status: string
  created_at: number
}

interface CardShape {
  id: string
  subject: string
  from: { name: string; email: string }
  sentAt: number
  snippet: string
  threadId: string
}

const VALID_TYPES: InsightType[] = ['risk', 'follow_up', 'next_action', 'rule_suggestion']
const VALID_PRIORITIES: InsightPriority[] = ['high', 'medium', 'low']
const DAY = 24 * 60 * 60 * 1000
const MAX_INSIGHTS = 10

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function priorityRank(priority: InsightPriority): number {
  return priority === 'high' ? 0 : priority === 'medium' ? 1 : 2
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function validateModelInsightsPayload(raw: unknown): {
  insights: Array<{
    type: InsightType
    title: string
    detail: string
    priority: InsightPriority
    confidence: number | null
    messageIds: string[]
  }>
} {
  if (!isRecord(raw) || !Array.isArray(raw.insights)) {
    throw new Error('缺少 insights 数组')
  }
  const insights = raw.insights.map((item, index) => {
    if (!isRecord(item)) throw new Error(`insights[${index}] 不是对象`)
    const type = item.type
    if (typeof type !== 'string' || !VALID_TYPES.includes(type as InsightType)) {
      throw new Error(`insights[${index}].type 非法`)
    }
    const title = typeof item.title === 'string' ? item.title.trim() : ''
    const detail = typeof item.detail === 'string' ? item.detail.trim() : ''
    if (!title || title.length > 120) throw new Error(`insights[${index}].title 缺失或过长`)
    if (!detail || detail.length > 600) throw new Error(`insights[${index}].detail 缺失或过长`)
    const priority = item.priority
    if (typeof priority !== 'string' || !VALID_PRIORITIES.includes(priority as InsightPriority)) {
      throw new Error(`insights[${index}].priority 非法`)
    }
    const confidence =
      typeof item.confidence === 'number' && Number.isFinite(item.confidence)
        ? Math.max(0, Math.min(1, item.confidence))
        : null
    const messageIds = Array.isArray(item.messageIds)
      ? item.messageIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : []
    if (messageIds.length === 0) throw new Error(`insights[${index}].messageIds 不能为空`)
    return {
      type: type as InsightType,
      title,
      detail,
      priority: priority as InsightPriority,
      confidence,
      messageIds,
    }
  })
  return { insights }
}

export class InsightService {
  private readonly db: Database.Database
  private readonly query: QueryService
  private readonly now: () => number
  private readonly providers?: ProviderService
  private readonly actions?: AgentActionService
  private readonly rules?: RuleService
  private readonly draft?: InsightServiceOptions['draft']

  constructor(db: Database.Database, query: QueryService, options: InsightServiceOptions = {}) {
    this.db = db
    this.query = query
    this.now = options.now ?? Date.now
    this.providers = options.providers
    this.actions = options.actions
    this.rules = options.rules
    this.draft = options.draft
  }

  async generateForScope(input: InsightGenerationInput): Promise<AgentInsightDto[]> {
    const result = await this.generate(input)
    return result.insights
  }

  async generate(input: InsightGenerationInput): Promise<InsightGenerationResult> {
    const scope = input.scope ?? {}
    const scopeSql = buildScopeSql(scope, { now: this.now() })
    const total = (
      this.db.prepare(`SELECT COUNT(*) AS c FROM messages m WHERE ${scopeSql.where}`).get(scopeSql.params) as { c: number }
    ).c
    if (total === 0) {
      return { insights: [], degraded: false, hint: '当前范围内没有可分析的邮件', modelUsed: false }
    }
    const ruleDrafts = this.buildRuleDrafts(scope)
    let modelDrafts: InsightDraft[] = []
    let degraded = false
    let modelUsed = false
    let hint: string | undefined

    if (input.includeModel !== false) {
      if (!this.providers) {
        degraded = true
        hint = '未配置 AI 服务，仅展示规则洞察'
      } else {
        try {
          const target = this.providers.resolveChatTarget({ taskType: 'aggregate_report' })
          modelUsed = true
          const redaction = createOutboundRedaction(this.db)
          const sources = this.query.getMessageCards({ scope, limit: 30 }).data
          const sourceLines = sources
            .map(
              (card) =>
                `${card.id} | ${redaction.redactText(card.subject)} | ${redaction.redactText(card.from.name || card.from.email)} | ${new Date(card.sentAt).toISOString().slice(0, 10)}`,
            )
            .join('\n')
          const ruleLines = ruleDrafts
            .map(
              (draft) =>
                `${draft.type} | ${redaction.redactText(draft.title)} | ${redaction.redactText(draft.detail)}`,
            )
            .join('\n')
          const messages: ChatMessage[] = [
            {
              role: 'system',
              content: [
                '你是邮件洞察分析助手。只根据提供的范围内邮件信息归纳 1–3 条补充洞察。',
                '只允许引用 sources 列表中出现的邮件 ID；不得编造邮件、发件人或统计数字。',
                '返回严格 JSON：{"insights":[{"type":"risk|follow_up|next_action|rule_suggestion","title":"...","detail":"...","priority":"high|medium|low","confidence":0.0,"messageIds":["..."]}]}',
              ].join('\n'),
            },
            {
              role: 'user',
              content: `当前时间：${new Date(this.now()).toISOString()}\n规则洞察：\n${ruleLines || '（无）'}\n范围内邮件 sources：\n${sourceLines}`,
            },
          ]
          const response = await this.providers.gateway.chatJson({
            baseUrl: target.baseUrl,
            allowLocalGateway: target.allowLocalGateway,
            apiKey: target.apiKey,
            model: target.model,
            messages,
            responseFormat: 'json_object',
            signal: input.signal,
            taskType: 'aggregate_report',
            usageMeta: {
              providerId: target.providerId,
              providerName: target.providerName,
              taskType: 'aggregate_report',
              thinkingEnabled: target.thinking.enabled,
              thinkingDepth: target.thinking.depth,
            },
            thinkingParams: target.thinking.params,
            thinkingPromptHint: target.thinking.promptHint,
            validate: validateModelInsightsPayload,
          })
          for (const raw of response.value.insights.slice(0, 5)) {
            const cards = this.safeCards(raw.messageIds, scope)
            if (cards.length === 0) continue
            modelDrafts.push({
              type: raw.type,
              title: redaction.restore(raw.title),
              detail: redaction.restore(raw.detail),
              priority: raw.priority,
              citations: this.cardsToCitations(cards),
              confidence: raw.confidence,
              source: 'model',
            })
          }
          if (modelDrafts.length === 0) {
            degraded = true
            hint = '模型未返回有效引用洞察，已展示规则洞察'
          }
        } catch (error) {
          degraded = true
          modelUsed = false
          if (error instanceof ProviderServiceError) {
            hint = '未配置 AI 服务，仅展示规则洞察'
          } else if (error instanceof AiError) {
            hint = `模型洞察不可用（${error.message}），已展示规则洞察`
          } else {
            hint = '模型洞察不可用，已展示规则洞察'
          }
        }
      }
    }

    const seenKeys = new Set<string>()
    const combinedRaw = [...ruleDrafts, ...modelDrafts].filter((draft) => {
      if (draft.citations.length === 0) return false
      const key = `${draft.type}|${draft.title}|${draft.citations[0].messageId}`
      if (seenKeys.has(key)) return false
      seenKeys.add(key)
      return true
    })
    combinedRaw.sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority))

    const persisted = this.persistDrafts(combinedRaw.slice(0, MAX_INSIGHTS), {
      sessionId: input.sessionId ?? null,
      messageId: input.messageId ?? null,
      reportId: input.reportId ?? null,
    })
    return {
      insights: persisted,
      degraded,
      ...(hint ? { hint } : {}),
      modelUsed,
    }
  }

  list(filter: { sessionId?: string | null; reportId?: string | null; scope?: AgentScope; status?: InsightStatus } = {}): AgentInsightDto[] {
    let items = this.query.loadInsights({ sessionId: filter.sessionId ?? undefined, reportId: filter.reportId ?? undefined, limit: 200 })
    if (filter.status) items = items.filter((item) => item.status === filter.status)
    if (filter.scope) {
      items = items.filter((item) => {
        if (item.citations.length === 0) return true
        const ids = item.citations.map((citation) => citation.messageId)
        try {
          const check = checkIdsInScope(this.db, filter.scope, ids, { now: this.now() })
          return check.allowedIds.length > 0
        } catch {
          return false
        }
      })
    }
    return items
  }

  get(insightId: string): AgentInsightDto {
    const dto = this.query.loadInsights({ limit: 1000 }).find((item) => item.id === insightId)
    if (!dto) throw new InsightError('NOT_FOUND', '洞察不存在')
    return dto
  }

  async act(input: InsightActionInput): Promise<InsightActionResult> {
    const insight = this.get(input.insightId)
    const payload = input.payload ?? {}
    switch (input.action) {
      case 'ignore': {
        const updated = this.updateStatus(insight.id, 'ignored')
        return { insight: updated, action: 'ignore' }
      }
      case 'useful':
      case 'useless': {
        const updated = this.updateStatus(insight.id, input.action === 'useful' ? 'useful' : 'useless')
        this.saveFeedbackSample(updated, input.action)
        return { insight: updated, action: input.action }
      }
      case 'rule_draft': {
        if (!this.rules) throw new InsightError('NOT_AVAILABLE', '当前未启用规则服务')
        const messageId = insight.citations[0]?.messageId ?? null
        let sender = insight.citations[0]?.from ?? insight.title
        if (messageId) {
          const card = this.safeCards([messageId], { messageIds: [messageId] })[0]
          if (card) sender = card.from.email || card.from.name || sender
        }
        let created
        try {
          created = this.rules.create({
            name: `跟进：${insight.title.slice(0, 20)}`,
            accountId: null,
            enabled: false,
            matchMode: 'all',
            conditions: [{ field: 'from', operator: 'contains', value: sender }],
            actions: [{ type: 'apply_label', value: '待跟进' }],
            stopProcessing: false,
          })
        } catch (error) {
          throw new InsightError('VALIDATION_ERROR', error instanceof Error ? error.message : '创建规则草稿失败')
        }
        const updated = this.updateStatus(insight.id, 'accepted')
        return {
          insight: updated,
          action: 'rule_draft',
          ruleDraft: {
            name: created.name,
            conditions: created.conditions.map((condition) => ({
              field: condition.field,
              operator: condition.operator,
              value: String(condition.value),
            })),
            actions: created.actions.map((action) => ({ type: action.type, value: action.value ?? '' })),
            enabled: false,
          },
        }
      }
      case 'draft': {
        if (!this.draft) throw new InsightError('NOT_AVAILABLE', '当前未启用 AI 草稿服务')
        const messageId = insight.citations[0]?.messageId
        if (!messageId) throw new InsightError('VALIDATION_ERROR', '该洞察没有可用于起草的邮件引用')
        const card = this.safeCards([messageId], { messageIds: [messageId] })[0]
        if (!card) throw new InsightError('NOT_FOUND', '引用的邮件不存在')
        const reply = await this.draft.generateReply({ threadId: card.threadId })
        const updated = this.updateStatus(insight.id, 'accepted')
        return {
          insight: updated,
          action: 'draft',
          draftPreview: {
            subject: String(reply.subject ?? ''),
            bodyText: String(reply.bodyText ?? ''),
            threadId: card.threadId,
          },
        }
      }
      case 'create_todo': {
        if (!this.actions) throw new InsightError('NOT_AVAILABLE', '当前未启用动作提案服务')
        const messageId = insight.citations[0]?.messageId ?? null
        const proposed = this.actions.propose({
          sessionId: insight.sessionId,
          actionType: 'create_todo',
          target: {
            messageIds: messageId ? [messageId] : [],
            todo: {
              title: typeof payload.title === 'string' && payload.title.trim() ? payload.title.trim() : insight.title.slice(0, 120),
              dueAt: typeof payload.dueAt === 'number' ? payload.dueAt : null,
              priority: insight.priority,
              note: insight.detail,
            },
          },
          scope: messageId ? { messageIds: [messageId] } : { messageIds: [] },
        })
        let actionProposal: AgentActionDto = proposed
        let todo: { id: string; title: string } | undefined
        if (input.confirm === true) {
          actionProposal = this.actions.confirm(proposed.id)
          const title = proposed.target.todo?.title ?? ''
          const createdTodo = title
            ? this.db
                .prepare(
                  `SELECT id, title FROM todos
                    WHERE title = ? AND COALESCE(source_message_id, '') = ?
                    ORDER BY created_at DESC, rowid DESC LIMIT 1`,
                )
                .get(title, messageId ?? '') as { id: string; title: string } | undefined
            : undefined
          if (createdTodo) todo = createdTodo
        }
        const updated = this.updateStatus(insight.id, 'accepted')
        return { insight: updated, action: 'create_todo', actionProposal, ...(todo ? { todo } : {}) }
      }
      case 'confirm_todo': {
        if (!this.actions) throw new InsightError('NOT_AVAILABLE', '当前未启用动作提案服务')
        const actionId = typeof payload.actionId === 'string' ? payload.actionId : ''
        if (!actionId) throw new InsightError('VALIDATION_ERROR', '缺少待确认的动作 ID')
        const confirmed = this.actions.confirm(actionId)
        const updated = this.updateStatus(insight.id, 'accepted')
        return { insight: updated, action: 'confirm_todo', actionProposal: confirmed }
      }
      default:
        throw new InsightError('VALIDATION_ERROR', '不支持的采纳动作')
    }
  }

  private updateStatus(insightId: string, status: InsightStatus): AgentInsightDto {
    this.db.prepare('UPDATE insights SET status = ? WHERE id = ?').run(status, insightId)
    return this.get(insightId)
  }

  private saveFeedbackSample(insight: AgentInsightDto, verdict: 'useful' | 'useless'): void {
    this.db
      .prepare(
        `INSERT INTO insight_feedback_samples(id, insight_id, verdict, insight_type, title, detail, citations_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        `ifs_${randomUUID()}`,
        insight.id,
        verdict,
        insight.type,
        insight.title,
        insight.detail,
        JSON.stringify(insight.citations),
        this.now(),
      )
  }

  private safeCards(ids: string[], scope: AgentScope): CardShape[] {
    const cards: CardShape[] = []
    const seen = new Set<string>()
    for (const id of ids) {
      if (!id || seen.has(id)) continue
      seen.add(id)
      try {
        const card = this.query.getMessageCards({ ids: [id], scope, limit: 1 }).data[0]
        if (card) cards.push(card)
      } catch {
        // 范围外或不存在的引用直接忽略
      }
    }
    return cards
  }

  private cardsToCitations(cards: CardShape[]): AgentCitation[] {
    return cards.map((card, index) => ({
      n: index + 1,
      messageId: card.id,
      subject: card.subject,
      from: card.from.name || card.from.email || '未知发件人',
      sentAt: card.sentAt,
      ...(card.snippet ? { snippet: card.snippet.slice(0, 200) } : {}),
    }))
  }

  private latestMessageId(threadId: string): string | null {
    const row = this.db
      .prepare('SELECT id FROM messages WHERE thread_id = ? ORDER BY sent_at DESC, id DESC LIMIT 1')
      .get(threadId) as { id: string } | undefined
    return row?.id ?? null
  }

  private buildRuleDrafts(scope: AgentScope): InsightDraft[] {
    const drafts: InsightDraft[] = []
    const now = this.now()

    const unreplied = this.query.getUnrepliedThreads(scope)
    if (unreplied.length > 0) {
      const sorted = [...unreplied].sort((a, b) => b.lastAt - a.lastAt)
      const latestIds = sorted
        .map((thread) => this.latestMessageId(thread.threadId))
        .filter((id): id is string => Boolean(id))
      const cards = this.safeCards(latestIds, scope)
      if (cards.length > 0) {
        const oldest = sorted.reduce((min, item) => Math.min(min, item.lastAt), Number.POSITIVE_INFINITY)
        const priority: InsightPriority = now - oldest >= 2 * DAY ? 'high' : 'medium'
        const cardByThread = new Map(cards.map((card) => [card.threadId, card]))
        const top = sorted.slice(0, 3).map((item) => {
          const card = cardByThread.get(item.threadId)
          const sender = card?.from.name || item.lastFromEmail || '未知发件人'
          return `「${item.subject}」（${sender}）`
        })
        drafts.push({
          type: 'follow_up',
          title: `${unreplied.length} 个会话待回复`,
          detail: `有 ${unreplied.length} 个会话最后一条来自对方且尚未回复，例如 ${top.join('、')}。`,
          priority,
          citations: this.cardsToCitations(cards.slice(0, 5)),
          confidence: 1,
          source: 'rule',
        })
      }
    }

    const deadlines = this.query.getDeadlines(scope)
    const upcoming = deadlines
      .map((item) => {
        const parsed = item.date ? Date.parse(item.date) : Number.NaN
        return { ...item, dueAt: Number.isFinite(parsed) ? parsed : null }
      })
      .filter((item) => item.dueAt == null || item.dueAt <= now + 7 * DAY)
      .filter((item) => item.dueAt == null || item.dueAt >= now - 30 * DAY)
      .sort((a, b) => (a.dueAt ?? Number.MAX_SAFE_INTEGER) - (b.dueAt ?? Number.MAX_SAFE_INTEGER))
    if (upcoming.length > 0) {
      const messageIds = [...new Set(upcoming.map((item) => item.messageId))]
      const cards = this.safeCards(messageIds, scope)
      if (cards.length > 0) {
        const nearest = upcoming[0].dueAt
        const priority: InsightPriority =
          nearest != null && nearest <= now + DAY ? 'high' : 'medium'
        drafts.push({
          type: 'next_action',
          title: `临近截止事项 ${upcoming.length} 项`,
          detail: upcoming
            .slice(0, 5)
            .map((item) => `${item.text}${item.date ? `（${item.date}）` : ''}`)
            .join('；'),
          priority,
          citations: this.cardsToCitations(cards.slice(0, 5)),
          confidence: 0.9,
          source: 'rule',
        })
      }
    }

    const cutoff = now - 14 * DAY
    const staleSenders = this.query.getStaleSenders(scope, 14).filter((sender) => sender.lastContactAt < cutoff)
    if (staleSenders.length > 0) {
      const top = [...staleSenders].sort((a, b) => b.messageCount - a.messageCount).slice(0, 3)
      const cards: CardShape[] = []
      for (const sender of top) {
        if (!sender.email) continue
        const latestRow = this.db
          .prepare(
            `SELECT vc.* FROM messages m JOIN v_agent_message_card vc ON vc.message_id = m.id
              WHERE lower(COALESCE(json_extract(m.from_json, '$[0].email'), '')) = ?
              ORDER BY m.sent_at DESC, m.id DESC LIMIT 1`,
          )
          .get(sender.email.toLowerCase()) as { message_id: string } | undefined
        if (!latestRow) continue
        const card = this.safeCards([latestRow.message_id], scope)[0]
        if (card) cards.push(card)
      }
      if (cards.length > 0) {
        drafts.push({
          type: 'follow_up',
          title: `长期未联系的发件人 ${top.length} 位`,
          detail: `以下发件人超过 14 天未往来：${top.map((sender) => `${sender.name || sender.email}（${Math.floor((now - sender.lastContactAt) / DAY)} 天前）`).join('、')}，可考虑跟进或归档。`,
          priority: 'medium',
          citations: this.cardsToCitations(cards.slice(0, 5)),
          confidence: 0.8,
          source: 'rule',
        })
      }
    }

    const scopeSql = buildScopeSql(scope, { now })
    const amountConditions = ['vc.subject LIKE ?', 'COALESCE(vc.snippet, \'\') LIKE ?', 'COALESCE(vc.body_text, \'\') LIKE ?', 'COALESCE(vc.summary_json, \'\') LIKE ?']
    const keywords = ['报价', '金额', '预算', '付款', '账期', '承诺', '总价', '合同金额']
    const ors: string[] = []
    const params: Record<string, unknown> = { ...scopeSql.params }
    for (const keyword of keywords) {
      for (const condition of amountConditions) {
        const key = `kw${Object.keys(params).length}`
        params[key] = `%${keyword}%`
        ors.push(condition.replace('?', `@${key}`))
      }
    }
    const amountRows = this.db
      .prepare(
        `SELECT vc.* FROM messages m JOIN v_agent_message_card vc ON vc.message_id = m.id
          WHERE ${scopeSql.where} AND (${ors.join(' OR ')})
          ORDER BY vc.sent_at DESC, vc.message_id DESC LIMIT 3`,
      )
      .all(params) as Array<{ message_id: string; subject: string; from_json: string; sent_at: number; snippet: string | null }>
    if (amountRows.length > 0) {
      const cards = this.safeCards(
        amountRows.map((row) => row.message_id),
        scope,
      )
      if (cards.length > 0) {
        drafts.push({
          type: 'risk',
          title: `金额/承诺待确认 ${cards.length} 封`,
          detail: `以下邮件提及报价、付款或承诺事项，建议确认金额与时间：${cards.map((card) => `「${card.subject}」`).join('、')}。`,
          priority: 'medium',
          citations: this.cardsToCitations(cards.slice(0, 5)),
          confidence: 0.7,
          source: 'rule',
        })
      }
    }
    return drafts
  }

  private persistDrafts(
    drafts: InsightDraft[],
    context: { sessionId: string | null; messageId: string | null; reportId: string | null },
  ): AgentInsightDto[] {
    const existingRows = this.db
      .prepare('SELECT * FROM insights WHERE COALESCE(session_id, \'\') = ? AND COALESCE(report_id, \'\') = ? ORDER BY created_at ASC')
      .all(context.sessionId ?? '', context.reportId ?? '') as InsightRow[]
    const existingByKey = new Map<string, InsightRow>()
    for (const row of existingRows) {
      const citations = parseJson<AgentCitation[]>(row.citations_json, [])
      const key = `${row.type}|${row.title}|${citations[0]?.messageId ?? ''}`
      if (!existingByKey.has(key)) existingByKey.set(key, row)
    }
    const resultIds: string[] = []
    for (const draft of drafts) {
      const key = `${draft.type}|${draft.title}|${draft.citations[0]?.messageId ?? ''}`
      const existing = existingByKey.get(key)
      if (existing) {
        resultIds.push(existing.id)
        continue
      }
      const id = `ins_${randomUUID()}`
      this.db
        .prepare(
          `INSERT INTO insights(id, session_id, message_id, report_id, type, title, detail, priority, citations_json, confidence, source, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
        )
        .run(
          id,
          context.sessionId,
          context.messageId,
          context.reportId,
          draft.type,
          draft.title,
          draft.detail,
          draft.priority,
          JSON.stringify(draft.citations),
          draft.confidence,
          draft.source,
          this.now(),
        )
      resultIds.push(id)
    }
    const all = this.query.loadInsights({ limit: 1000 })
    const byId = new Map(all.map((item) => [item.id, item]))
    return resultIds.map((id) => byId.get(id)).filter((item): item is AgentInsightDto => Boolean(item))
  }
}
