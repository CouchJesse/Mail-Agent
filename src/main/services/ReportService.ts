import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import type {
  AgentCitation,
  AgentInsightDto,
  AgentScope,
  QueryEnvelope,
  ReportDto,
  ReportExportResult,
  ReportGenerateInput,
  ReportLine,
  ReportSection,
  ReportStatus,
  ReportType,
} from '../../shared/agentContracts'
import type { ChatMessage } from './ai/gateway'
import { ProviderServiceError, type ProviderService } from './ai/providerService'
import { createIncrementalRestorer, createOutboundRedaction } from './ai/outboundRedaction'
import { buildScopeSql, scopeTags } from './data-access/ScopeGuard'
import { dayKey, type QueryService } from './data-access/QueryService'
import {
  NO_BASIS_TEXT,
  buildCitationRegistry,
  validateCitations,
  type CitationRegistry,
  type CitationSource,
} from './agent/CitationValidator'
import type { InsightService } from './InsightService'

export class ReportError extends Error {
  readonly code: 'NOT_FOUND' | 'NO_SOURCE' | 'INPUT_TOO_LARGE' | 'NO_AI_CONFIG' | 'REPORT_LIMIT' | 'VALIDATION_ERROR'

  constructor(code: ReportError['code'], message: string) {
    super(message)
    this.name = 'ReportError'
    this.code = code
  }
}

export const REPORT_TYPE_LABELS: Record<ReportType, string> = {
  daily: '日报',
  weekly: '周报',
  event: '事件报告',
}

export const REPORT_HEADINGS: Record<ReportType, string[]> = {
  daily: ['当日概览', '重要邮件', '需回复', '待办与日期'],
  weekly: ['本周成果', '进行中事项', '风险与阻塞', '下周待跟进', '建议与洞察'],
  event: ['背景', '时间线', '关键决定', '未决事项', '风险', '建议与洞察', '建议下一步'],
}

const MAX_REPORTS = 500
const MAX_SOURCE_MESSAGES = 120
const MAX_REPORT_INPUT_CHARS = 60_000
const BODY_EXCERPT_CHARS = 1000
const NO_BASIS_SECTION_TEXT = '信息不足：邮件中未找到相关依据。'

export interface ReportProgressEvent {
  type: 'outline' | 'section_start' | 'section_delta' | 'section_done' | 'done'
  heading?: string
  delta?: string
  outline?: Array<{ heading: string; keyPoints: string[] }>
  report?: ReportDto
}

export interface ReportServiceOptions {
  now?: () => number
  providers?: ProviderService
  insights?: InsightService
  maxInputChars?: number
}

interface ReportRow {
  id: string
  type: string
  title: string
  scope_json: string
  content_markdown: string
  outline_json: string | null
  citations_json: string
  insight_ids_json: string
  model: string | null
  provider_name: string | null
  thinking_enabled: number
  thinking_depth: string | null
  source_count: number
  status: string
  created_at: number
  updated_at: number
}

interface SourceMessageRow {
  message_id: string
  subject: string
  from_json: string
  sent_at: number
  snippet: string | null
  body_text: string | null
  content_hash: string | null
  thread_id: string
}

interface OutlineSection {
  heading: string
  keyPoints: string[]
}

interface ReportWrapper {
  outline?: OutlineSection[]
  sections?: ReportSection[]
  warnings?: string[]
  typeLabel?: string
  range?: { from: number; to: number }
  scopeDescription?: string
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function fromJson(raw: string | null | undefined): string {
  const parsed = parseJson<unknown>(raw, [])
  if (!Array.isArray(parsed)) return '未知发件人'
  const first = parsed[0]
  if (!isRecord(first)) return '未知发件人'
  const name = typeof first.name === 'string' ? first.name.trim() : ''
  const email = typeof first.email === 'string' ? first.email.trim() : ''
  return name || email || '未知发件人'
}

function validateOutlinePayload(raw: unknown): { sections: OutlineSection[] } {
  if (!isRecord(raw) || !Array.isArray(raw.sections)) throw new Error('缺少 sections 数组')
  const sections = raw.sections.map((item, index) => {
    if (!isRecord(item)) throw new Error(`sections[${index}] 不是对象`)
    const heading = typeof item.heading === 'string' ? item.heading.trim() : ''
    if (!heading) throw new Error(`sections[${index}].heading 缺失`)
    if (!Array.isArray(item.keyPoints)) throw new Error(`sections[${index}].keyPoints 不是数组`)
    const keyPoints = item.keyPoints.map((point) => {
      if (typeof point !== 'string') throw new Error(`sections[${index}].keyPoints 含非字符串`)
      return point.trim()
    }).filter(Boolean)
    return { heading, keyPoints }
  })
  if (sections.length === 0) throw new Error('sections 不能为空')
  return { sections }
}

function defaultRange(type: ReportType, now: number): { from: number; to: number } {
  if (type === 'daily') {
    const date = new Date(now)
    const start = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
    return { from: start, to: now }
  }
  if (type === 'weekly') return { from: now - 7 * 24 * 60 * 60 * 1000, to: now }
  return { from: now - 30 * 24 * 60 * 60 * 1000, to: now }
}

export class ReportService {
  private readonly db: Database.Database
  private readonly query: QueryService
  private readonly now: () => number
  private readonly providers?: ProviderService
  private readonly insights?: InsightService
  private readonly maxInputChars: number

  constructor(db: Database.Database, query: QueryService, options: ReportServiceOptions = {}) {
    this.db = db
    this.query = query
    this.now = options.now ?? Date.now
    this.providers = options.providers
    this.insights = options.insights
    this.maxInputChars = options.maxInputChars ?? MAX_REPORT_INPUT_CHARS
  }

  async generate(
    input: ReportGenerateInput,
    options: { signal?: AbortSignal; onProgress?: (event: ReportProgressEvent) => void } = {},
  ): Promise<ReportDto> {
    const type = input.type
    if (!REPORT_HEADINGS[type]) throw new ReportError('VALIDATION_ERROR', '报告类型不合法')
    const now = this.now()
    const rangeDefaults = defaultRange(type, now)
    const scope: AgentScope = {
      ...(input.scope ?? {}),
      from: input.range?.from ?? input.scope?.from ?? rangeDefaults.from,
      to: input.range?.to ?? input.scope?.to ?? rangeDefaults.to,
    }
    const scopeSql = buildScopeSql(scope, { now })
    const topicContext = input.topicIds?.length ? this.query.loadTopics(input.topicIds) : []
    const topicMessageIds = Array.from(
      new Set(topicContext.flatMap((topic) => topic.threads.flatMap((thread) => thread.messageIds))),
    )
    let topicFilter = ''
    const topicParams: Record<string, string> = {}
    if (input.topicIds?.length) {
      if (topicMessageIds.length === 0) {
        throw new ReportError('NO_SOURCE', '所选事件没有可用邮件，无法生成事件报告')
      }
      topicMessageIds.forEach((messageId, index) => {
        topicParams[`topicMsg${index}`] = messageId
      })
      topicFilter = ` AND m.id IN (${topicMessageIds.map((_, index) => `@topicMsg${index}`).join(', ')})`
    }
    const sourceParams = { ...scopeSql.params, ...topicParams }
    const sourceWhere = `${scopeSql.where}${topicFilter}`
    const total = (
      this.db.prepare(`SELECT COUNT(*) AS c FROM messages m WHERE ${sourceWhere}`).get(sourceParams) as { c: number }
    ).c
    if (total === 0) throw new ReportError('NO_SOURCE', input.topicIds?.length ? '所选事件在当前范围内没有邮件，无法生成报告' : '当前范围内没有邮件，无法生成报告')
    const sourceRows = this.db
      .prepare(
        `SELECT vc.message_id, vc.subject, vc.from_json, vc.sent_at, vc.snippet, vc.body_text, vc.content_hash, vc.thread_id
           FROM messages m JOIN v_agent_message_card vc ON vc.message_id = m.id
          WHERE ${sourceWhere} ORDER BY vc.sent_at DESC, vc.message_id DESC LIMIT ${MAX_SOURCE_MESSAGES}`,
      )
      .all(sourceParams) as SourceMessageRow[]
    const sources: CitationSource[] = sourceRows.map((row) => ({
      id: row.message_id,
      subject: row.subject,
      from: fromJson(row.from_json),
      sentAt: row.sent_at,
      snippet: (row.snippet || row.body_text || '').replace(/\s+/g, ' ').trim().slice(0, 200),
      ...(row.content_hash ? { contentHash: row.content_hash } : {}),
    }))
    const registry = buildCitationRegistry(sources)
    const briefs = sourceRows.map((row, index) => {
      const body = (row.body_text || row.snippet || '').replace(/\s+/g, ' ').trim().slice(0, BODY_EXCERPT_CHARS)
      return `[${index + 1}] id=${row.message_id} 主题：${row.subject} 发件人：${fromJson(row.from_json)} 时间：${dayKey(row.sent_at)} 内容：${body}`
    })
    const headings = REPORT_HEADINGS[type]
    const estimatedChars = briefs.join('\n').length + headings.join('').length + 4000
    if (estimatedChars > this.maxInputChars) {
      throw new ReportError('INPUT_TOO_LARGE', `输入约 ${estimatedChars} 字符，超过 ${this.maxInputChars} 字符上限，请缩小范围或缩短时间区间`)
    }
    if (!this.providers) throw new ReportError('NO_AI_CONFIG', '尚未配置可用的 AI 服务，请先在设置中配置')
    let target: ReturnType<ProviderService['resolveChatTarget']>
    try {
      target = this.providers.resolveChatTarget({ taskType: 'aggregate_report', thinking: input.thinking })
    } catch (error) {
      if (error instanceof ProviderServiceError) {
        throw new ReportError(error.code === 'no_provider' ? 'NO_AI_CONFIG' : 'VALIDATION_ERROR', error.message)
      }
      throw error
    }
    const redaction = createOutboundRedaction(this.db)

    const reportId = `rep_${randomUUID()}`
    const warnings: string[] = []
    if (total < 3) warnings.push('LOW_SOURCE_WARNING')
    if (total > sourceRows.length) warnings.push('SOURCE_TRUNCATED')
    const title =
      input.title?.trim() ||
      (type === 'daily'
        ? `日报 ${dayKey(now)}`
        : type === 'weekly'
          ? `周报 ${dayKey(scope.from as number)} ~ ${dayKey(scope.to as number)}`
          : topicContext[0]?.title
            ? `${topicContext[0].title} 事件报告`
            : `事件报告 ${dayKey(now)}`)
    const typeLabel = REPORT_TYPE_LABELS[type]
    const accounts = this.db.prepare('SELECT id, COALESCE(display_name, email) AS name, email FROM accounts ORDER BY id ASC').all() as Array<{
      id: string
      name: string
      email: string
    }>
    const scopeDescription = scopeTags(scope, { now, accounts }).join(' / ')

    let insightList: AgentInsightDto[] = []
    if (this.insights) {
      try {
        insightList = await this.insights.generateForScope({ scope, reportId, includeModel: false })
      } catch {
        insightList = []
      }
    }

    const modelCall = async (messages: ChatMessage[], signal?: AbortSignal) => {
      return this.providers!.gateway.run({
        baseUrl: target.baseUrl,
        allowLocalGateway: target.allowLocalGateway,
        apiKey: target.apiKey,
        model: target.model,
        messages,
        signal,
        includeUsage: true,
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
        thinkingFallbackNotice: target.thinking.notice,
      })
    }

    const systemPrompt = [
      `你是邮件报告撰写助手，正在生成${typeLabel}。`,
      '只能依据提供的邮件来源撰写事实与结论，不得编造邮件、数字、承诺或引用。',
      '引用邮件时使用 [n]，编号只能来自来源列表中的编号；没有依据的章节必须写“邮件中未找到相关依据”。',
      '章节结构固定，不得省略章节；每节输出简洁中文 Markdown 正文，不要重复章节标题。',
      '不得声称代表用户发送邮件或永久删除邮件。',
    ].join('\n')
    const sourcesBlock = briefs.join('\n')
    const outlinePrompt = [
      `请为以下固定章节给出要点大纲：${headings.join('、')}。`,
      '返回严格 JSON：{"sections":[{"heading":"章节名","keyPoints":["要点"]}]}，每个固定章节都必须包含。',
      topicContext.length > 0 ? `关联事件：${topicContext.map((topic) => `${topic.title}（${topic.summary}）`).join('；')}` : '',
      `邮件来源：\n${sourcesBlock}`,
    ]
      .filter(Boolean)
      .join('\n')

    let outline: OutlineSection[] = headings.map((heading) => ({ heading, keyPoints: [] }))
    try {
      const outlineResponse = await this.providers.gateway.chatJson({
        baseUrl: target.baseUrl,
        allowLocalGateway: target.allowLocalGateway,
        apiKey: target.apiKey,
        model: target.model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: redaction.redactText(outlinePrompt) },
        ],
        responseFormat: 'json_object',
        signal: options.signal,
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
        validate: validateOutlinePayload,
      })
      const byHeading = new Map(
        outlineResponse.value.sections.map((section) => [
          redaction.restore(section.heading),
          section.keyPoints.map((point) => redaction.restore(point)),
        ]),
      )
      outline = headings.map((heading) => ({
        heading,
        keyPoints: byHeading.get(heading) ?? [],
      }))
    } catch {
      warnings.push('OUTLINE_FALLBACK')
    }
    options.onProgress?.({ type: 'outline', outline })

    const sections: ReportSection[] = []
    let partial = false
    const insightByHeading = (heading: string): string[] => {
      if (!heading.includes('洞察') || insightList.length === 0) return []
      const lines: string[] = []
      for (const insight of insightList) {
        const refs: string[] = []
        for (const citation of insight.citations) {
          const n = registry.numberById.get(citation.messageId)
          if (n) refs.push(`[${n}]`)
        }
        if (refs.length > 0) {
          lines.push(`- ${insight.title}：${insight.detail} ${refs.join('')}`)
        }
      }
      return lines
    }

    for (let index = 0; index < outline.length; index += 1) {
      const outlineSection = outline[index]
      if (options.signal?.aborted) {
        partial = true
        warnings.push('SECTION_GENERATION_FAILED')
        for (let rest = index; rest < outline.length; rest += 1) {
          sections.push({
            heading: outline[rest].heading,
            items: [{ text: NO_BASIS_SECTION_TEXT, citations: [] }],
            contentMarkdown: NO_BASIS_SECTION_TEXT,
          })
        }
        break
      }
      options.onProgress?.({ type: 'section_start', heading: outlineSection.heading })
      const sectionPrompt = [
        `请撰写「${outlineSection.heading}」章节。`,
        outlineSection.keyPoints.length > 0 ? `大纲要点：${outlineSection.keyPoints.join('；')}` : '大纲要点：无，请直接根据来源归纳。',
        '要求：只输出该章节正文；引用邮件事实必须使用来源编号 [n]；若来源中没有相关信息，只输出“邮件中未找到相关依据”。',
        `邮件来源：\n${sourcesBlock}`,
      ].join('\n')
      let sectionText = ''
      const sectionRestorer = createIncrementalRestorer(redaction)
      try {
        const stream = this.providers.gateway.chat({
          baseUrl: target.baseUrl,
          allowLocalGateway: target.allowLocalGateway,
          apiKey: target.apiKey,
          model: target.model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: redaction.redactText(sectionPrompt) },
          ],
          signal: options.signal,
          includeUsage: true,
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
          thinkingFallbackNotice: target.thinking.notice,
        })
        while (true) {
          const next = await stream.next()
          if (next.done) break
          if (next.value.type === 'text_delta') {
            const delta = sectionRestorer.push(next.value.delta)
            if (delta) {
              options.onProgress?.({ type: 'section_delta', heading: outlineSection.heading, delta })
            }
          }
        }
        const tail = sectionRestorer.flush()
        if (tail) {
          options.onProgress?.({ type: 'section_delta', heading: outlineSection.heading, delta: tail })
        }
        sectionText = sectionRestorer.text
      } catch {
        partial = true
        warnings.push('SECTION_GENERATION_FAILED')
        for (let rest = index; rest < outline.length; rest += 1) {
          sections.push({
            heading: outline[rest].heading,
            items: [{ text: NO_BASIS_SECTION_TEXT, citations: [] }],
            contentMarkdown: NO_BASIS_SECTION_TEXT,
          })
        }
        break
      }
      const validated = validateCitations(sectionText.trim(), registry)
      let sectionContent = validated.text
      if (!sectionContent || sectionContent === NO_BASIS_TEXT) {
        sectionContent = NO_BASIS_SECTION_TEXT
      }
      const insightLines = insightByHeading(outlineSection.heading)
      if (insightLines.length > 0) {
        sectionContent = `${sectionContent}\n${insightLines.join('\n')}`
      }
      const lineItems: ReportLine[] = []
      for (const rawLine of sectionContent.split('\n')) {
        const line = rawLine.trim()
        if (!line) continue
        const lineValidation = validateCitations(line, registry)
        lineItems.push({ text: lineValidation.text, citations: lineValidation.citations })
      }
      if (lineItems.length === 0) {
        lineItems.push({ text: NO_BASIS_SECTION_TEXT, citations: [] })
      }
      sections.push({
        heading: outlineSection.heading,
        items: lineItems,
        contentMarkdown: sectionContent,
      })
      options.onProgress?.({ type: 'section_done', heading: outlineSection.heading })
    }

    const status: ReportStatus = partial ? 'partial' : 'done'
    const allCitationsMap = new Map<string, AgentCitation>()
    for (const section of sections) {
      for (const item of section.items) {
        for (const citation of item.citations) {
          if (!allCitationsMap.has(citation.messageId)) allCitationsMap.set(citation.messageId, citation)
        }
      }
    }
    const citations = [...allCitationsMap.values()].sort((a, b) => a.n - b.n)
    const contentMarkdown = [
      `# ${title}`,
      '',
      `> 统计范围：${scopeDescription}；时间：${dayKey(scope.from as number)} ~ ${dayKey(scope.to as number)}；邮件数：${sourceRows.length}`,
      ...(warnings.length > 0 ? [`> 提示：${warnings.join('、')}`] : []),
      '',
      ...sections.flatMap((section) => [`## ${section.heading}`, '', section.contentMarkdown, '']),
    ]
      .join('\n')
      .trim()

    const existingCount = (this.db.prepare('SELECT COUNT(*) AS c FROM reports').get() as { c: number }).c
    if (existingCount >= MAX_REPORTS) {
      throw new ReportError('REPORT_LIMIT', `报告数量已达上限 ${MAX_REPORTS}，请先删除旧报告`)
    }
    const wrapper: ReportWrapper = {
      outline,
      sections,
      warnings: [...new Set(warnings)],
      typeLabel,
      range: { from: scope.from as number, to: scope.to as number },
      scopeDescription,
    }
    const createdAt = this.now()
    this.db
      .prepare(
        `INSERT INTO reports(id, type, title, scope_json, content_markdown, outline_json, citations_json, insight_ids_json, model, provider_name, thinking_enabled, thinking_depth, source_count, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        reportId,
        type,
        title,
        JSON.stringify(scope),
        contentMarkdown,
        JSON.stringify(wrapper),
        JSON.stringify(citations),
        JSON.stringify(insightList.map((insight) => insight.id)),
        target.model,
        target.providerName,
        target.thinking.enabled ? 1 : 0,
        target.thinking.depth,
        sourceRows.length,
        status,
        createdAt,
        createdAt,
      )
    const report = this.get(reportId)
    options.onProgress?.({ type: 'done', report })
    return report
  }

  async regenerate(reportId: string, options: { signal?: AbortSignal; onProgress?: (event: ReportProgressEvent) => void } = {}): Promise<ReportDto> {
    const existing = this.get(reportId)
    return this.generate(
      {
        type: existing.type,
        scope: existing.scope,
        range: { from: existing.range.from, to: existing.range.to },
        title: existing.title,
      },
      options,
    )
  }

  list(input: { type?: ReportType; limit?: number; cursor?: string | null } = {}): QueryEnvelope<ReportDto[]> {
    const limit = typeof input.limit === 'number' && input.limit > 0 ? Math.min(Math.floor(input.limit), 100) : 50
    const offset = input.cursor ? Math.max(0, Number.parseInt(input.cursor, 10) || 0) : 0
    const params: Record<string, unknown> = { limit, offset }
    let where = ''
    if (input.type) {
      where = 'WHERE type = @type'
      params.type = input.type
    }
    const rows = this.db
      .prepare(`SELECT * FROM reports ${where} ORDER BY created_at DESC, rowid DESC LIMIT @limit OFFSET @offset`)
      .all(params) as ReportRow[]
    const totalRow = this.db.prepare(`SELECT COUNT(*) AS c FROM reports ${where}`).get(params) as { c: number }
    const data = rows.map((row) => this.mapRow(row, true))
    return {
      data,
      total: totalRow.c,
      truncated: offset + data.length < totalRow.c,
      dataAsOf: this.now(),
      dataVersion: this.query.currentDataVersion(),
      degraded: false,
      missingFields: [],
    }
  }

  get(reportId: string): ReportDto {
    const row = this.db.prepare('SELECT * FROM reports WHERE id = ?').get(reportId) as ReportRow | undefined
    if (!row) throw new ReportError('NOT_FOUND', '报告不存在或已删除')
    return this.mapRow(row, true)
  }

  delete(reportId: string): boolean {
    const changes = this.db.prepare('DELETE FROM reports WHERE id = ?').run(reportId).changes
    if (changes > 0) {
      this.db.prepare('UPDATE insights SET report_id = NULL WHERE report_id = ?').run(reportId)
    }
    return changes > 0
  }

  exportMarkdown(reportId: string): ReportExportResult {
    const report = this.get(reportId)
    const date = dayKey(report.createdAt).replace(/-/g, '')
    return {
      markdown: report.contentMarkdown,
      filename: `${report.typeLabel}_${date}.md`,
      reportId: report.id,
    }
  }

  private mapRow(row: ReportRow, enrich: boolean): ReportDto {
    const wrapper = parseJson<ReportWrapper>(row.outline_json, {})
    const scope = parseJson<AgentScope>(row.scope_json, {})
    const outline = wrapper.outline ?? (wrapper.sections ?? []).map((section) => ({ heading: section.heading, keyPoints: [] }))
    const sections: ReportSection[] =
      wrapper.sections ??
      (wrapper.outline ?? []).map((item) => ({
        heading: item.heading,
        items: [{ text: NO_BASIS_SECTION_TEXT, citations: [] }],
        contentMarkdown: NO_BASIS_SECTION_TEXT,
      }))
    let citations = parseJson<AgentCitation[]>(row.citations_json, [])
    let citationsStale = false
    const missing = new Set<string>()
    if (enrich && citations.length > 0) {
      citations = citations.map((citation) => {
        const current = this.db.prepare('SELECT id, content_hash FROM messages WHERE id = ?').get(citation.messageId) as
          | { id: string; content_hash: string | null }
          | undefined
        if (!current) {
          missing.add(citation.messageId)
          return { ...citation, missing: true }
        }
        if (citation.contentHash && current.content_hash && citation.contentHash !== current.content_hash) {
          citationsStale = true
        }
        return citation
      })
    }
    const insightIds = parseJson<string[]>(row.insight_ids_json, [])
    const insightMap = new Map(this.query.loadInsights({ limit: 1000 }).map((insight) => [insight.id, insight]))
    const insights = insightIds.map((id) => insightMap.get(id)).filter((item): item is AgentInsightDto => Boolean(item))
    return {
      id: row.id,
      type: row.type as ReportType,
      typeLabel: wrapper.typeLabel ?? REPORT_TYPE_LABELS[row.type as ReportType] ?? '报告',
      title: row.title,
      scope,
      range: wrapper.range ?? {
        from: typeof scope.from === 'number' ? scope.from : row.created_at,
        to: typeof scope.to === 'number' ? scope.to : row.created_at,
      },
      scopeDescription: wrapper.scopeDescription ?? '',
      sections,
      contentMarkdown: row.content_markdown,
      outline,
      citations,
      insights,
      insightIds,
      model: row.model,
      providerName: row.provider_name,
      thinkingEnabled: row.thinking_enabled === 1,
      thinkingDepth: row.thinking_depth,
      sourceCount: row.source_count,
      status: row.status as ReportStatus,
      citationsStale,
      missingCitationIds: [...missing],
      warnings: wrapper.warnings ?? [],
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }
}
