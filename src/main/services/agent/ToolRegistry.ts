import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'
import type {
  AgentActionTarget,
  AgentActionType,
  AgentScope,
  AggregationDimension,
  AggregationGranularity,
  ReportGenerateInput,
} from '../../../shared/agentContracts'
import { ScopeError, assertIdsInScope, buildScopeSql } from '../data-access/ScopeGuard'
import type { QueryService } from '../data-access/QueryService'

export interface ToolParameterSchema {
  type: 'string' | 'number' | 'boolean' | 'array' | 'object'
  description?: string
  enum?: string[]
  items?: ToolParameterSchema
  properties?: Record<string, ToolParameterSchema>
  required?: string[]
  minItems?: number
  maxItems?: number
  minLength?: number
  maxLength?: number
  minimum?: number
  maximum?: number
}

export interface ToolInputSchema {
  type: 'object'
  properties: Record<string, ToolParameterSchema>
  required?: string[]
}

export interface ToolDefinition {
  name: string
  description: string
  inputSchema: ToolInputSchema
  readOnly: boolean
}

export const FORBIDDEN_TOOL_NAMES = [
  'send_email',
  'send_mail',
  'send_reply',
  'send_draft',
  'delete_permanently',
  'permanent_delete',
  'purge_messages',
  'modify_account',
  'delete_account',
]

const MESSAGE_IDS_SCHEMA: ToolParameterSchema = {
  type: 'array',
  description: '邮件 ID 列表，必须在当前上下文范围内',
  items: { type: 'string' },
  minItems: 1,
  maxItems: 200,
}

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'search_messages',
    description: '按关键词与筛选条件在当前上下文范围内搜索邮件',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '关键词，可为空以按筛选列出' },
        sender: { type: 'string' },
        folderId: { type: 'string' },
        label: { type: 'string' },
        unreadOnly: { type: 'boolean' },
        starredOnly: { type: 'boolean' },
        hasAttachment: { type: 'boolean' },
        from: { type: 'number' },
        to: { type: 'number' },
        limit: { type: 'number', minimum: 1, maximum: 50 },
      },
    },
  },
  {
    name: 'read_messages',
    description: '按邮件 ID 读取正文与附件文本，单次最多 50 封',
    readOnly: true,
    inputSchema: {
      type: 'object',
      required: ['ids'],
      properties: {
        ids: { ...MESSAGE_IDS_SCHEMA, maxItems: 50 },
        maxCharsPerMessage: { type: 'number', minimum: 100, maximum: 8000 },
      },
    },
  },
  {
    name: 'get_thread',
    description: '读取一个会话内当前范围内的邮件、参与人与是否待回复',
    readOnly: true,
    inputSchema: {
      type: 'object',
      required: ['threadId'],
      properties: { threadId: { type: 'string', minLength: 1 } },
    },
  },
  {
    name: 'aggregate_messages',
    description: '按时间、发件人、事件或洞察聚合当前范围内的邮件',
    readOnly: true,
    inputSchema: {
      type: 'object',
      required: ['dimension'],
      properties: {
        dimension: { type: 'string', enum: ['time', 'sender', 'event', 'insight'] },
        granularity: { type: 'string', enum: ['day', 'week', 'month'] },
        from: { type: 'number' },
        to: { type: 'number' },
        sortBy: { type: 'string', enum: ['messages', 'unreplied'] },
        byDomain: { type: 'boolean' },
      },
    },
  },
  {
    name: 'list_folders',
    description: '列出当前范围内的邮箱文件夹',
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_labels',
    description: '列出标签',
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'semantic_search',
    description: '使用自然语言语义检索当前范围内的邮件',
    readOnly: true,
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: {
        query: { type: 'string', minLength: 1, maxLength: 500 },
        limit: { type: 'number', minimum: 1, maximum: 50 },
      },
    },
  },
  {
    name: 'read_attachment_text',
    description: '读取已解析附件的文本，单次最多 10 个附件',
    readOnly: true,
    inputSchema: {
      type: 'object',
      required: ['attachmentIds'],
      properties: {
        attachmentIds: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          maxItems: 10,
        },
        maxChars: { type: 'number', minimum: 100, maximum: 8000 },
      },
    },
  },
  {
    name: 'get_entity_overview',
    description: '获取发件人、标签、事件、报告、待办或会话的概览',
    readOnly: true,
    inputSchema: {
      type: 'object',
      required: ['type', 'idOrName'],
      properties: {
        type: { type: 'string', enum: ['sender', 'topic', 'label', 'report', 'todo', 'thread'] },
        idOrName: { type: 'string', minLength: 1, maxLength: 200 },
      },
    },
  },
  {
    name: 'create_draft',
    description: '生成回复草稿或新邮件草稿预览，不发送、不写入邮箱',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['reply', 'scratch'] },
        threadId: { type: 'string' },
        messageIds: { ...MESSAGE_IDS_SCHEMA, maxItems: 10 },
        instruction: { type: 'string', maxLength: 2000 },
        purpose: { type: 'string', maxLength: 1000 },
        tone: { type: 'string' },
        length: { type: 'string' },
      },
    },
  },
  {
    name: 'create_report',
    description: '生成日报、周报或事件报告',
    readOnly: true,
    inputSchema: {
      type: 'object',
      required: ['type'],
      properties: {
        type: { type: 'string', enum: ['daily', 'weekly', 'event'] },
        title: { type: 'string', maxLength: 100 },
        topicIds: { type: 'array', items: { type: 'string' } },
        from: { type: 'number' },
        to: { type: 'number' },
        includeModel: { type: 'boolean' },
      },
    },
  },
  {
    name: 'summarize_messages',
    description: '对指定邮件或会话生成摘要',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: {
        messageIds: { ...MESSAGE_IDS_SCHEMA, maxItems: 5 },
        threadId: { type: 'string' },
        force: { type: 'boolean' },
      },
    },
  },
  {
    name: 'apply_label',
    description: '为邮件添加标签（需要用户确认）',
    readOnly: false,
    inputSchema: {
      type: 'object',
      required: ['messageIds', 'labelName'],
      properties: {
        messageIds: MESSAGE_IDS_SCHEMA,
        labelName: { type: 'string', minLength: 1, maxLength: 40 },
      },
    },
  },
  {
    name: 'remove_label',
    description: '移除邮件标签（需要用户确认）',
    readOnly: false,
    inputSchema: {
      type: 'object',
      required: ['messageIds', 'labelName'],
      properties: {
        messageIds: MESSAGE_IDS_SCHEMA,
        labelName: { type: 'string', minLength: 1, maxLength: 40 },
      },
    },
  },
  {
    name: 'move_messages',
    description: '将邮件移动到指定文件夹（需要用户确认）',
    readOnly: false,
    inputSchema: {
      type: 'object',
      required: ['messageIds', 'folderId'],
      properties: {
        messageIds: MESSAGE_IDS_SCHEMA,
        folderId: { type: 'string', minLength: 1 },
      },
    },
  },
  {
    name: 'mark_messages',
    description: '批量标记已读、未读、星标或取消星标（需要用户确认）',
    readOnly: false,
    inputSchema: {
      type: 'object',
      required: ['messageIds', 'flag'],
      properties: {
        messageIds: MESSAGE_IDS_SCHEMA,
        flag: { type: 'string', enum: ['seen', 'unseen', 'flagged', 'unflagged'] },
      },
    },
  },
  {
    name: 'delete_to_trash',
    description: '将邮件移到已删除文件夹，非永久删除（需要用户确认）',
    readOnly: false,
    inputSchema: {
      type: 'object',
      required: ['messageIds'],
      properties: { messageIds: MESSAGE_IDS_SCHEMA },
    },
  },
  {
    name: 'create_todo',
    description: '创建本地待办（需要用户确认）',
    readOnly: false,
    inputSchema: {
      type: 'object',
      required: ['title'],
      properties: {
        title: { type: 'string', minLength: 1, maxLength: 200 },
        dueAt: { type: 'number' },
        priority: { type: 'string', enum: ['high', 'medium', 'low'] },
        note: { type: 'string', maxLength: 2000 },
        sourceMessageId: { type: 'string' },
      },
    },
  },
]

const TOOL_BY_NAME = new Map(TOOL_DEFINITIONS.map((tool) => [tool.name, tool]))

const WRITE_TOOLS = new Set([
  'apply_label',
  'remove_label',
  'move_messages',
  'mark_messages',
  'delete_to_trash',
  'create_todo',
])

export interface ToolExecutionContext {
  sessionId: string
  scope: AgentScope
  signal?: AbortSignal
}

export interface ToolErrorInfo {
  code: string
  message: string
  deniedIds?: string[]
}

export interface ToolProposal {
  kind: 'proposal_required'
  actionType: AgentActionType
  target: AgentActionTarget
  payload: Record<string, unknown>
}

export interface ToolExecutionResult {
  ok: boolean
  tool: string
  summary: string
  data?: unknown
  error?: ToolErrorInfo
  resultCount: number
  degraded: boolean
  proposal?: ToolProposal
}

export interface DraftToolService {
  generateReply(input: {
    threadId: string
    points?: string
    tone?: string
    length?: string
    signal?: AbortSignal
  }): Promise<Record<string, unknown>>
  writeFromScratch(input: {
    purpose: string
    points?: string[]
    signal?: AbortSignal
  }): Promise<Record<string, unknown>>
}

export interface ReportToolService {
  generate(input: ReportGenerateInput): Promise<Record<string, unknown>>
}

export interface SummaryToolService {
  generateSingle(messageId: string, options?: { force?: boolean; signal?: AbortSignal }): Promise<Record<string, unknown>>
  generateThread(threadId: string, options?: { force?: boolean; signal?: AbortSignal }): Promise<Record<string, unknown>>
}

export interface ToolRegistryOptions {
  now?: () => number
  draft?: DraftToolService
  reports?: ReportToolService
  summary?: SummaryToolService
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function validateValue(value: unknown, schema: ToolParameterSchema, path: string): string | null {
  if (schema.enum && (typeof value !== 'string' || !schema.enum.includes(value))) {
    return `${path} 必须为 ${schema.enum.join('/')} 之一`
  }
  switch (schema.type) {
    case 'string': {
      if (typeof value !== 'string') return `${path} 必须为字符串`
      if (schema.minLength != null && value.trim().length < schema.minLength) return `${path} 不能为空且至少 ${schema.minLength} 个字符`
      if (schema.maxLength != null && value.length > schema.maxLength) return `${path} 超过最大长度 ${schema.maxLength}`
      return null
    }
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return `${path} 必须为数字`
      if (schema.minimum != null && value < schema.minimum) return `${path} 不能小于 ${schema.minimum}`
      if (schema.maximum != null && value > schema.maximum) return `${path} 不能大于 ${schema.maximum}`
      return null
    }
    case 'boolean':
      return typeof value === 'boolean' ? null : `${path} 必须为布尔值`
    case 'array': {
      if (!Array.isArray(value)) return `${path} 必须为数组`
      if (schema.minItems != null && value.length < schema.minItems) return `${path} 至少需要 ${schema.minItems} 项`
      if (schema.maxItems != null && value.length > schema.maxItems) return `${path} 最多允许 ${schema.maxItems} 项`
      if (schema.items) {
        for (let index = 0; index < value.length; index += 1) {
          const error = validateValue(value[index], schema.items, `${path}[${index}]`)
          if (error) return error
        }
      }
      return null
    }
    case 'object': {
      if (!isPlainObject(value)) return `${path} 必须为对象`
      if (schema.properties) {
        for (const [key, child] of Object.entries(schema.properties)) {
          if (value[key] !== undefined && value[key] !== null) {
            const error = validateValue(value[key], child, `${path}.${key}`)
            if (error) return error
          }
        }
      }
      return null
    }
    default:
      return `${path} 类型不受支持`
  }
}

export function validateToolArgs(schema: ToolInputSchema, args: unknown): string | null {
  if (!isPlainObject(args)) return '参数必须为对象'
  for (const required of schema.required ?? []) {
    if (args[required] === undefined || args[required] === null) return `缺少必填参数 ${required}`
    if (typeof args[required] === 'string' && (args[required] as string).trim() === '') return `缺少必填参数 ${required}`
  }
  for (const [key, propertySchema] of Object.entries(schema.properties)) {
    const value = args[key]
    if (value === undefined || value === null) continue
    const error = validateValue(value, propertySchema, key)
    if (error) return error
  }
  return null
}

function shortSummary(text: string, max = 160): string {
  const compact = text.replace(/\s+/g, ' ').trim()
  return compact.length > max ? `${compact.slice(0, max)}…` : compact
}

export class ToolRegistry {
  private readonly db: Database.Database
  private readonly query: QueryService
  private readonly now: () => number
  private readonly draft?: DraftToolService
  private readonly reports?: ReportToolService
  private readonly summary?: SummaryToolService

  constructor(db: Database.Database, query: QueryService, options: ToolRegistryOptions = {}) {
    this.db = db
    this.query = query
    this.now = options.now ?? Date.now
    this.draft = options.draft
    this.reports = options.reports
    this.summary = options.summary
  }

  listDefinitions(): ToolDefinition[] {
    return TOOL_DEFINITIONS.map((tool) => ({ ...tool }))
  }

  async execute(name: string, rawArgs: unknown, context: ToolExecutionContext): Promise<ToolExecutionResult> {
    const started = this.now()
    const args = isPlainObject(rawArgs) ? rawArgs : {}
    let result: ToolExecutionResult
    try {
      result = await this.run(name, args, context)
    } catch (error) {
      result = this.mapError(name, error)
    }
    this.writeAudit(name, args, result, started, context)
    return result
  }

  private async run(name: string, args: Record<string, unknown>, context: ToolExecutionContext): Promise<ToolExecutionResult> {
    if (FORBIDDEN_TOOL_NAMES.includes(name)) {
      return this.failure(
        name,
        'FORBIDDEN_TOOL',
        '发送邮件与永久删除邮件只能由用户在传统界面手动完成，Agent 不能执行该操作',
      )
    }
    const definition = TOOL_BY_NAME.get(name)
    if (!definition) {
      return this.failure(name, 'UNKNOWN_TOOL', `未知工具：${name}`)
    }
    const validationError = validateToolArgs(definition.inputSchema, args)
    if (validationError) return this.failure(name, 'VALIDATION_ERROR', validationError)

    if (WRITE_TOOLS.has(name)) return this.proposeWriteTool(name, args, context)

    switch (name) {
      case 'search_messages':
        return this.searchMessages(args, context, 'keyword')
      case 'semantic_search':
        return this.searchMessages(args, context, 'semantic')
      case 'read_messages':
        return this.readMessages(args, context)
      case 'get_thread':
        return this.getThread(args, context)
      case 'aggregate_messages':
        return this.aggregate(args, context)
      case 'list_folders': {
        const envelope = this.query.listFolders(context.scope)
        return this.success(name, `共 ${envelope.data.length} 个文件夹`, envelope.data, envelope.data.length, envelope.degraded)
      }
      case 'list_labels': {
        const envelope = this.query.listLabels()
        return this.success(name, `共 ${envelope.data.length} 个标签`, envelope.data, envelope.data.length)
      }
      case 'read_attachment_text':
        return this.readAttachmentText(args, context)
      case 'get_entity_overview':
        return this.entityOverview(args, context)
      case 'create_draft':
        return this.createDraft(args, context)
      case 'create_report':
        return this.createReport(args, context)
      case 'summarize_messages':
        return this.summarize(args, context)
      default:
        return this.failure(name, 'UNKNOWN_TOOL', `未知工具：${name}`)
    }
  }

  private async searchMessages(
    args: Record<string, unknown>,
    context: ToolExecutionContext,
    mode: 'keyword' | 'semantic',
  ): Promise<ToolExecutionResult> {
    const name = mode === 'semantic' ? 'semantic_search' : 'search_messages'
    const response = await this.query.searchMessages({
      query: typeof args.query === 'string' ? args.query : '',
      mode,
      scope: context.scope,
      filters: {
        sender: typeof args.sender === 'string' ? args.sender : undefined,
        folderId: typeof args.folderId === 'string' ? args.folderId : undefined,
        label: typeof args.label === 'string' ? args.label : undefined,
        unreadOnly: args.unreadOnly === true,
        starredOnly: args.starredOnly === true,
        hasAttachment: args.hasAttachment === true,
        from: typeof args.from === 'number' ? args.from : undefined,
        to: typeof args.to === 'number' ? args.to : undefined,
      },
      limit: typeof args.limit === 'number' ? args.limit : 20,
      signal: context.signal,
    })
    const summary =
      response.data.length === 0
        ? '在当前上下文范围内没有找到匹配邮件'
        : `找到 ${response.total} 封匹配邮件，当前返回 ${response.data.length} 封` +
          (response.hint ? `（${response.hint}）` : '')
    return this.success(name, summary, response, response.data.length, response.degraded || response.fallback)
  }

  private readMessages(args: Record<string, unknown>, context: ToolExecutionContext): ToolExecutionResult {
    const ids = args.ids as string[]
    const envelope = this.query.readMessages({
      ids,
      scope: context.scope,
      maxCharsPerMessage: typeof args.maxCharsPerMessage === 'number' ? args.maxCharsPerMessage : undefined,
    })
    const summary = `读取 ${envelope.data.length} 封邮件${envelope.truncated ? '（正文已按预算截断）' : ''}`
    return this.success('read_messages', summary, envelope, envelope.data.length, envelope.degraded)
  }

  private getThread(args: Record<string, unknown>, context: ToolExecutionContext): ToolExecutionResult {
    const envelope = this.query.getThread({ threadId: args.threadId as string, scope: context.scope })
    const dto = envelope.data
    const summary = `会话「${dto.subject}」共 ${dto.messages.length} 封邮件${dto.unreplied ? '，当前待回复' : ''}`
    return this.success('get_thread', summary, dto, dto.messages.length, envelope.truncated)
  }

  private aggregate(args: Record<string, unknown>, context: ToolExecutionContext): ToolExecutionResult {
    const envelope = this.query.aggregate({
      dimension: args.dimension as AggregationDimension,
      scope: context.scope,
      granularity: args.granularity as AggregationGranularity | undefined,
      range: {
        from: typeof args.from === 'number' ? args.from : null,
        to: typeof args.to === 'number' ? args.to : null,
      },
      sortBy: args.sortBy as 'messages' | 'unreplied' | undefined,
      byDomain: args.byDomain === true,
    })
    const data = envelope.data
    const count = data.timeline?.length ?? data.senders?.length ?? data.topics?.length ?? data.insights?.length ?? 0
    const label =
      data.dimension === 'time' ? '时间分桶' : data.dimension === 'sender' ? '发件人' : data.dimension === 'event' ? '事件' : '洞察'
    return this.success(
      'aggregate_messages',
      `已按${label}聚合 ${data.messageCount} 封邮件，得到 ${count} 条结果${data.truncated ? '（超出 2000 封已截断）' : ''}`,
      data,
      count,
      data.degraded,
    )
  }

  private readAttachmentText(args: Record<string, unknown>, context: ToolExecutionContext): ToolExecutionResult {
    const envelope = this.query.getAttachmentTexts({
      ids: args.attachmentIds as string[],
      scope: context.scope,
      maxChars: typeof args.maxChars === 'number' ? args.maxChars : undefined,
    })
    const summary = `读取 ${envelope.data.length} 个附件文本${envelope.truncated ? '（已截断）' : ''}`
    return this.success('read_attachment_text', summary, envelope, envelope.data.length, envelope.truncated)
  }

  private entityOverview(args: Record<string, unknown>, context: ToolExecutionContext): ToolExecutionResult {
    const type = args.type as string
    const idOrName = args.idOrName as string
    if (type === 'thread') {
      const thread = this.query.getThread({ threadId: idOrName, scope: context.scope })
      return this.success('get_entity_overview', `会话「${thread.data.subject}」`, thread.data, thread.data.messages.length)
    }
    const envelope = this.query.getEntityOverview({ type, idOrName, scope: context.scope })
    return this.success(
      'get_entity_overview',
      `${type} 概览：${envelope.data.messageCount} 封邮件 / ${envelope.data.threadCount} 个会话`,
      envelope.data,
      envelope.data.messageCount,
      envelope.truncated,
    )
  }

  private async createDraft(args: Record<string, unknown>, context: ToolExecutionContext): Promise<ToolExecutionResult> {
    if (!this.draft) return this.failure('create_draft', 'NOT_AVAILABLE', '当前未启用 AI 草稿服务')
    const mode = (args.mode as string | undefined) ?? 'scratch'
    if (mode === 'reply') {
      let threadId = typeof args.threadId === 'string' ? args.threadId : ''
      const messageIds = (args.messageIds as string[] | undefined) ?? []
      if (messageIds.length > 0) {
        assertIdsInScope(this.db, context.scope, messageIds, { now: this.now() })
        if (!threadId) {
          const card = this.query.getMessageCards({ ids: messageIds.slice(0, 1), scope: context.scope }).data[0]
          threadId = card?.threadId ?? ''
        }
      }
      if (!threadId) return this.failure('create_draft', 'VALIDATION_ERROR', '生成回复草稿需要 threadId 或 messageIds')
      this.query.getThread({ threadId, scope: context.scope })
      const result = await this.draft.generateReply({
        threadId,
        points: typeof args.instruction === 'string' ? args.instruction : undefined,
        tone: typeof args.tone === 'string' ? args.tone : undefined,
        length: typeof args.length === 'string' ? args.length : undefined,
        signal: context.signal,
      })
      return this.success('create_draft', '已生成回复草稿预览（未写入邮箱、未发送）', result, 1)
    }
    const purpose = (typeof args.purpose === 'string' && args.purpose.trim()) || (typeof args.instruction === 'string' ? args.instruction.trim() : '')
    if (!purpose) return this.failure('create_draft', 'VALIDATION_ERROR', '生成新邮件草稿需要 purpose 或 instruction')
    const result = await this.draft.writeFromScratch({ purpose, signal: context.signal })
    return this.success('create_draft', '已生成新邮件草稿预览（未发送）', result, 1)
  }

  private async createReport(args: Record<string, unknown>, context: ToolExecutionContext): Promise<ToolExecutionResult> {
    if (!this.reports) return this.failure('create_report', 'NOT_AVAILABLE', '当前未启用报告生成服务')
    const report = await this.reports.generate({
      type: args.type as ReportGenerateInput['type'],
      scope: context.scope,
      title: typeof args.title === 'string' ? args.title : undefined,
      topicIds: Array.isArray(args.topicIds) ? (args.topicIds as string[]) : undefined,
      range: {
        from: typeof args.from === 'number' ? args.from : null,
        to: typeof args.to === 'number' ? args.to : null,
      },
      includeModel: args.includeModel !== false,
    })
    return this.success('create_report', `已生成报告「${String(report.title ?? '报告')}」`, report, 1, report.status === 'partial')
  }

  private async summarize(args: Record<string, unknown>, context: ToolExecutionContext): Promise<ToolExecutionResult> {
    if (!this.summary) return this.failure('summarize_messages', 'NOT_AVAILABLE', '当前未启用 AI 摘要服务')
    if (typeof args.threadId === 'string' && args.threadId) {
      this.query.getThread({ threadId: args.threadId, scope: context.scope })
      const result = await this.summary.generateThread(args.threadId, {
        force: args.force === true,
        signal: context.signal,
      })
      return this.success('summarize_messages', '已生成会话摘要', result, 1)
    }
    const messageIds = (args.messageIds as string[] | undefined) ?? []
    if (messageIds.length === 0) return this.failure('summarize_messages', 'VALIDATION_ERROR', '需要 messageIds 或 threadId')
    assertIdsInScope(this.db, context.scope, messageIds, { now: this.now() })
    const results: Record<string, unknown>[] = []
    for (const messageId of messageIds) {
      results.push(await this.summary.generateSingle(messageId, { force: args.force === true, signal: context.signal }))
    }
    return this.success('summarize_messages', `已生成 ${results.length} 封邮件摘要`, { results }, results.length)
  }

  private proposeWriteTool(
    name: string,
    args: Record<string, unknown>,
    context: ToolExecutionContext,
  ): ToolExecutionResult {
    const messageIds = (args.messageIds as string[] | undefined) ?? []
    if (messageIds.length > 0) {
      assertIdsInScope(this.db, context.scope, messageIds, { now: this.now() })
    }
    if (name === 'create_todo') {
      const sourceMessageId = typeof args.sourceMessageId === 'string' ? args.sourceMessageId : null
      if (sourceMessageId) assertIdsInScope(this.db, context.scope, [sourceMessageId], { now: this.now() })
      const target: AgentActionTarget = {
        messageIds: sourceMessageId ? [sourceMessageId] : [],
        todo: {
          title: args.title as string,
          dueAt: typeof args.dueAt === 'number' ? args.dueAt : null,
          priority: (args.priority as 'high' | 'medium' | 'low' | undefined) ?? 'medium',
          note: typeof args.note === 'string' ? args.note : undefined,
        },
      }
      return {
        ok: true,
        tool: name,
        summary: `已准备创建待办「${shortSummary(args.title as string, 40)}」，等待用户确认`,
        resultCount: 1,
        degraded: false,
        proposal: { kind: 'proposal_required', actionType: 'create_todo', target, payload: {} },
      }
    }
    let target: AgentActionTarget
    if (name === 'apply_label' || name === 'remove_label') {
      target = { messageIds, labelName: args.labelName as string }
    } else if (name === 'move_messages') {
      target = { messageIds, folderId: args.folderId as string }
    } else if (name === 'mark_messages') {
      target = {
        messageIds,
        flag: args.flag as 'seen' | 'unseen' | 'flagged' | 'unflagged',
        value: args.flag === 'seen' || args.flag === 'flagged',
      }
    } else {
      target = { messageIds }
    }
    const actionType = name as AgentActionType
    const summary = `已准备对 ${messageIds.length} 封邮件执行 ${actionType}，等待用户确认`
    return {
      ok: true,
      tool: name,
      summary,
      resultCount: messageIds.length,
      degraded: false,
      proposal: { kind: 'proposal_required', actionType, target, payload: {} },
    }
  }

  private success(
    tool: string,
    summary: string,
    data: unknown,
    resultCount: number,
    degraded = false,
  ): ToolExecutionResult {
    return { ok: true, tool, summary, data, resultCount, degraded }
  }

  private failure(tool: string, code: string, message: string): ToolExecutionResult {
    return { ok: false, tool, summary: message, error: { code, message }, resultCount: 0, degraded: false }
  }

  private mapError(tool: string, error: unknown): ToolExecutionResult {
    if (error instanceof ScopeError) {
      return {
        ok: false,
        tool,
        summary: error.message,
        error: {
          code: error.code,
          message: error.message,
          ...(error.deniedIds.length > 0 ? { deniedIds: error.deniedIds } : {}),
        },
        resultCount: 0,
        degraded: false,
      }
    }
    const message = error instanceof Error ? error.message : '工具执行失败'
    return {
      ok: false,
      tool,
      summary: message,
      error: { code: 'TOOL_ERROR', message },
      resultCount: 0,
      degraded: false,
    }
  }

  private writeAudit(
    tool: string,
    args: Record<string, unknown>,
    result: ToolExecutionResult,
    started: number,
    context: ToolExecutionContext,
  ): void {
    try {
      const digest = createHash('sha256').update(JSON.stringify(args)).digest('hex')
      let scopeKind = 'filtered'
      try {
        scopeKind = buildScopeSql(context.scope, { now: this.now() }).kind
      } catch {
        scopeKind = 'unknown'
      }
      const duration = Math.max(0, this.now() - started)
      this.db
        .prepare(
          `INSERT INTO tool_audit_log(tool_name, params_digest, result_count, duration_ms, scope_kind, degraded, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(tool, digest, result.resultCount, duration, scopeKind, result.degraded ? 1 : 0, this.now())
    } catch {
      // 审计写入失败不阻断工具结果
    }
  }
}
