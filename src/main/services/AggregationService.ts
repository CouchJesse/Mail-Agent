import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import type {
  AgentScope,
  AggregateExportResult,
  AggregationQueryInput,
  AggregationResult,
  AggregationTopicDto,
  AggregationTopicThread,
} from '../../shared/agentContracts'
import type { ChatMessage } from './ai/gateway'
import { ProviderServiceError, type ProviderService } from './ai/providerService'
import { createOutboundRedaction } from './ai/outboundRedaction'
import { buildScopeSql, scopeTags } from './data-access/ScopeGuard'
import { dayKey, topicCoreWords, type QueryService } from './data-access/QueryService'
import {
  buildCitationRegistry,
  validateCitations,
  type CitationRegistry,
  type CitationSource,
} from './agent/CitationValidator'
import type { InsightService } from './InsightService'

export class AggregationError extends Error {
  readonly code: 'NOT_FOUND' | 'VALIDATION_ERROR' | 'SAME_TOPIC'

  constructor(code: AggregationError['code'], message: string) {
    super(message)
    this.name = 'AggregationError'
    this.code = code
  }
}

export interface AggregationServiceOptions {
  now?: () => number
  providers?: ProviderService
  insights?: InsightService
}

interface ScopeMessageRow {
  message_id: string
  account_id: string
  folder_id: string
  thread_id: string
  subject: string
  from_json: string
  to_json: string
  sent_at: number
  content_hash: string | null
}

interface TopicRawRow {
  id: string
  title: string
  summary: string | null
  start_at: number | null
  end_at: number | null
  participants_json: string
  keywords_json: string
  user_renamed: number
  pinned: number
  created_at: number
}

interface MembershipRow {
  topic_id: string
  message_id: string
  added_by: string
  thread_id: string | null
}

interface ThreadUnit {
  threadId: string
  rows: ScopeMessageRow[]
  keywords: Set<string>
  participants: Set<string>
  minAt: number
  maxAt: number
  latestSubject: string
}

interface ClusterDraft {
  rows: ScopeMessageRow[]
  threads: ThreadUnit[]
  keywords: string[]
  title: string
  summary: string
  participants: string[]
  startAt: number
  endAt: number
}

const DAY = 24 * 60 * 60 * 1000
const MAX_CLUSTER_MESSAGES = 2000
const TITLE_MAX = 50

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function parseStringArray(raw: string | null | undefined): string[] {
  const parsed = parseJson<unknown>(raw, [])
  return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
}

function parseAddresses(raw: string | null | undefined): Array<{ name: string; email: string }> {
  const parsed = parseJson<unknown>(raw, [])
  if (!Array.isArray(parsed)) return []
  return parsed
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map((item) => ({
      name: typeof item.name === 'string' ? item.name : '',
      email: typeof item.email === 'string' ? item.email.toLowerCase() : '',
    }))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function assertTitle(title: string): string {
  const trimmed = title.trim()
  if (trimmed.length < 1 || trimmed.length > TITLE_MAX) {
    throw new AggregationError('VALIDATION_ERROR', `事件标题长度需为 1–${TITLE_MAX} 个字符`)
  }
  return trimmed
}

function validateTopicModelPayload(raw: unknown): {
  topics: Array<{ index: number; title?: string; summary?: string }>
} {
  if (!isRecord(raw) || !Array.isArray(raw.topics)) throw new Error('缺少 topics 数组')
  const topics = raw.topics.map((item, index) => {
    if (!isRecord(item)) throw new Error(`topics[${index}] 不是对象`)
    const topicIndex = item.index
    if (typeof topicIndex !== 'number' || !Number.isInteger(topicIndex) || topicIndex < 0) {
      throw new Error(`topics[${index}].index 非法`)
    }
    const title = typeof item.title === 'string' ? item.title.trim() : undefined
    const summary = typeof item.summary === 'string' ? item.summary.trim() : undefined
    if (title !== undefined && (title.length < 1 || title.length > TITLE_MAX)) {
      throw new Error(`topics[${index}].title 长度非法`)
    }
    return { index: topicIndex, title, summary }
  })
  return { topics }
}

function validateBucketModelPayload(raw: unknown): { buckets: Array<{ key: string; summary: string }> } {
  if (!isRecord(raw) || !Array.isArray(raw.buckets)) throw new Error('缺少 buckets 数组')
  const buckets = raw.buckets.map((item, index) => {
    if (!isRecord(item)) throw new Error(`buckets[${index}] 不是对象`)
    const key = typeof item.key === 'string' ? item.key.trim() : ''
    const summary = typeof item.summary === 'string' ? item.summary.trim() : ''
    if (!key || !summary) throw new Error(`buckets[${index}] 缺少 key 或 summary`)
    return { key, summary }
  })
  return { buckets }
}

class UnionFind {
  private readonly parent = new Map<string, string>()

  find(id: string): string {
    if (!this.parent.has(id)) this.parent.set(id, id)
    const current = this.parent.get(id) as string
    if (current === id) return id
    const root = this.find(current)
    this.parent.set(id, root)
    return root
  }

  union(a: string, b: string): void {
    const ra = this.find(a)
    const rb = this.find(b)
    if (ra !== rb) this.parent.set(ra, rb)
  }
}

export class AggregationService {
  private readonly db: Database.Database
  private readonly queryService: QueryService
  private readonly now: () => number
  private readonly providers?: ProviderService
  private readonly insights?: InsightService

  constructor(db: Database.Database, query: QueryService, options: AggregationServiceOptions = {}) {
    this.db = db
    this.queryService = query
    this.now = options.now ?? Date.now
    this.providers = options.providers
    this.insights = options.insights
  }

  async query(input: AggregationQueryInput, options: { signal?: AbortSignal } = {}): Promise<AggregationResult> {
    const envelope = this.queryService.aggregate({
      dimension: input.dimension,
      scope: input.scope,
      range: input.range,
      granularity: input.granularity,
      sortBy: input.sortBy,
      byDomain: input.byDomain,
      includeModel: input.includeModel,
    })
    const base = envelope.data
    if (base.messageCount === 0) {
      const emptyResult: AggregationResult = {
        ...base,
        timeline: input.dimension === 'time' ? [] : base.timeline,
        senders: input.dimension === 'sender' ? [] : base.senders,
        topics: input.dimension === 'event' ? [] : base.topics,
        insights: input.dimension === 'insight' ? [] : base.insights,
        hints: [...new Set([...base.hints, '当前范围内没有邮件，请调整范围或同步邮件'])],
      }
      return emptyResult
    }
    if (input.dimension === 'event') {
      let topics = this.clusterAndPersist(base.scope)
      const allowedIds = this.loadScopeMessageRows(base.scope, MAX_CLUSTER_MESSAGES + 1)
      const allowedIdSet = new Set(allowedIds.rows.map((row) => row.message_id))
      topics = topics
        .map((topic) => this.filterTopicToAllowed(topic, allowedIdSet))
        .filter((topic): topic is AggregationTopicDto => Boolean(topic))
      let degraded = base.degraded
      const hints = [...base.hints]
      if (input.includeModel !== false && this.providers && topics.length > 0) {
        const enriched = await this.enrichTopicsWithModel(topics, base.scope, options.signal)
        topics = enriched.topics
        if (enriched.degraded) {
          degraded = true
          if (enriched.hint) hints.push(enriched.hint)
        }
      }
      return {
        ...base,
        topics,
        degraded,
        hints,
      }
    }
    if (input.dimension === 'time') {
      let timeline = base.timeline ?? []
      let degraded = base.degraded
      const hints = [...base.hints]
      if (input.includeModel !== false && this.providers && timeline.length > 0) {
        const enriched = await this.enrichTimelineWithModel(timeline, options.signal)
        timeline = enriched.timeline
        if (enriched.degraded) {
          degraded = true
          if (enriched.hint) hints.push(enriched.hint)
        }
      }
      return { ...base, timeline, degraded, hints }
    }
    if (input.dimension === 'insight') {
      if (this.insights) {
        const generated = await this.insights.generate({
          scope: base.scope,
          includeModel: input.includeModel,
          signal: options.signal,
        })
        return {
          ...base,
          insights: generated.insights,
          degraded: base.degraded || generated.degraded,
          hints: [...new Set([...base.hints, ...(generated.hint ? [generated.hint] : [])])],
        }
      }
      return base
    }
    return base
  }

  createTopic(input: { title: string; threadId?: string; messageId?: string }): AggregationTopicDto {
    const title = assertTitle(input.title)
    const id = `topic_${randomUUID()}`
    const now = this.now()
    this.db
      .prepare(
        `INSERT INTO topics(id, title, summary, start_at, end_at, participants_json, keywords_json, user_renamed, pinned, created_at)
         VALUES (?, ?, '', NULL, NULL, '[]', '[]', 1, 0, ?)`,
      )
      .run(id, title, now)
    if (input.threadId) this.addThreadMembership(id, input.threadId, 'user', true)
    if (input.messageId) this.addMessageMembership(id, input.messageId, 'user')
    this.refreshTopicAggregates(id)
    return this.queryService.loadTopics([id])[0]
  }

  renameTopic(topicId: string, title: string): AggregationTopicDto {
    const clean = assertTitle(title)
    this.requireTopic(topicId)
    this.db.prepare('UPDATE topics SET title = ?, user_renamed = 1 WHERE id = ?').run(clean, topicId)
    return this.queryService.loadTopics([topicId])[0]
  }

  deleteTopic(topicId: string): boolean {
    this.requireTopic(topicId)
    const threadRows = this.db
      .prepare('SELECT DISTINCT COALESCE(tm.thread_id, m.thread_id) AS thread_id FROM topic_messages tm LEFT JOIN messages m ON m.id = tm.message_id WHERE tm.topic_id = ?')
      .all(topicId) as Array<{ thread_id: string | null }>
    const now = this.now()
    const insertExclusion = this.db.prepare('INSERT INTO topic_thread_exclusions(thread_id, created_at) VALUES (?, ?) ON CONFLICT(thread_id) DO NOTHING')
    for (const row of threadRows) {
      if (row.thread_id) insertExclusion.run(row.thread_id, now)
    }
    const changes = this.db.prepare('DELETE FROM topics WHERE id = ?').run(topicId).changes
    return changes > 0
  }

  mergeTopics(targetTopicId: string, sourceTopicId: string): AggregationTopicDto {
    if (targetTopicId === sourceTopicId) throw new AggregationError('SAME_TOPIC', '不能合并同一个事件')
    const target = this.requireTopic(targetTopicId)
    const source = this.requireTopic(sourceTopicId)
    const memberships = this.db.prepare('SELECT * FROM topic_messages WHERE topic_id = ?').all(sourceTopicId) as MembershipRow[]
    const now = this.now()
    const insert = this.db.prepare(
      `INSERT INTO topic_messages(topic_id, message_id, added_by, thread_id, created_at)
       VALUES (?, ?, 'user', ?, ?) ON CONFLICT(topic_id, message_id) DO UPDATE SET added_by = 'user'`,
    )
    const threadIds = new Set<string>()
    for (const membership of memberships) {
      const message = this.db.prepare('SELECT thread_id FROM messages WHERE id = ?').get(membership.message_id) as
        | { thread_id: string }
        | undefined
      const threadId = membership.thread_id ?? message?.thread_id ?? null
      if (threadId) threadIds.add(threadId)
      insert.run(targetTopicId, membership.message_id, threadId, now)
    }
    for (const threadId of threadIds) {
      this.db.prepare('DELETE FROM topic_thread_exclusions WHERE thread_id = ?').run(threadId)
    }
    const title = target.title.trim() || source.title
    this.db
      .prepare("UPDATE topics SET title = ?, user_renamed = 1, summary = COALESCE(NULLIF(summary, ''), ?), start_at = COALESCE(start_at, ?), end_at = COALESCE(end_at, ?) WHERE id = ?")
      .run(title, source.summary ?? '', source.start_at, source.end_at, targetTopicId)
    this.db.prepare('DELETE FROM topics WHERE id = ?').run(sourceTopicId)
    this.refreshTopicAggregates(targetTopicId)
    return this.queryService.loadTopics([targetTopicId])[0]
  }

  moveThreadToTopic(topicId: string, threadId: string): AggregationTopicDto {
    this.requireTopic(topicId)
    this.db.prepare('DELETE FROM topic_thread_exclusions WHERE thread_id = ?').run(threadId)
    this.addThreadMembership(topicId, threadId, 'user', true)
    this.refreshTopicAggregates(topicId)
    return this.queryService.loadTopics([topicId])[0]
  }

  moveThreadOutOfTopic(topicId: string, threadId: string): AggregationTopicDto {
    this.requireTopic(topicId)
    const messageIds = (this.db.prepare('SELECT id FROM messages WHERE thread_id = ?').all(threadId) as Array<{ id: string }>).map(
      (row) => row.id,
    )
    const remove = this.db.prepare('DELETE FROM topic_messages WHERE topic_id = ? AND message_id = ?')
    for (const id of messageIds) remove.run(topicId, id)
    this.db
      .prepare('INSERT INTO topic_thread_exclusions(thread_id, created_at) VALUES (?, ?) ON CONFLICT(thread_id) DO NOTHING')
      .run(threadId, this.now())
    this.refreshTopicAggregates(topicId)
    return this.queryService.loadTopics([topicId])[0]
  }

  listTopics(): AggregationTopicDto[] {
    return this.queryService.loadTopics()
  }

  exportMarkdown(result: AggregationResult): AggregateExportResult {
    const lines: string[] = []
    const dimensionLabel =
      result.dimension === 'time'
        ? '时间聚合'
        : result.dimension === 'sender'
          ? '发件人聚合'
          : result.dimension === 'event'
            ? '事件聚合'
            : '洞察聚合'
    lines.push(`# ${dimensionLabel}`)
    lines.push('')
    lines.push(`- 统计范围：${result.scopeTags.join(' / ')}`)
    lines.push(`- 时间：${dayKey(result.range.from)} ~ ${dayKey(result.range.to)}`)
    lines.push(`- 邮件数：${result.messageCount}，会话数：${result.threadCount}`)
    if (result.hints.length > 0) {
      lines.push(`- 提示：${result.hints.join('；')}`)
    }
    lines.push('')
    if (result.timeline) {
      lines.push('## 时间线')
      lines.push('')
      for (const bucket of result.timeline) {
        lines.push(`### ${bucket.key}${bucket.label !== bucket.key ? `（${bucket.label}）` : ''}`)
        lines.push('')
        lines.push(`${bucket.messageCount} 封邮件 / ${bucket.threadCount} 个会话 / ${bucket.senderCount} 位发件人`)
        lines.push('')
        lines.push(bucket.summary)
        if (bucket.citations.length > 0) {
          lines.push('')
          lines.push(`引用：${bucket.citations.map((citation) => `[${citation.n}] ${citation.subject}`).join('；')}`)
        }
        lines.push('')
      }
    }
    if (result.senders) {
      lines.push(result.byDomain ? '## 发件人域名' : '## 发件人')
      lines.push('')
      lines.push('| 名称 | 邮件数 | 会话数 | 待回复 | 最近联系 | 主要主题 |')
      lines.push('|------|--------|--------|--------|----------|----------|')
      for (const sender of result.senders) {
        lines.push(
          `| ${sender.name || sender.email || sender.domain} | ${sender.messageCount} | ${sender.threadCount} | ${sender.unrepliedCount} | ${dayKey(sender.lastContactAt)} | ${sender.topics || '—'} |`,
        )
      }
      lines.push('')
    }
    if (result.topics) {
      lines.push('## 事件')
      lines.push('')
      for (const topic of result.topics) {
        lines.push(`### ${topic.title}`)
        lines.push('')
        lines.push(topic.summary || `${topic.messageCount} 封邮件 / ${topic.threadCount} 个会话`)
        lines.push('')
        for (const thread of topic.threads) {
          lines.push(`- ${thread.subject}（${thread.messageCount} 封${thread.unreplied ? '，待回复' : ''}）`)
        }
        lines.push('')
      }
    }
    if (result.insights) {
      lines.push('## 洞察')
      lines.push('')
      if (result.insights.length === 0) {
        lines.push('当前范围内暂无洞察。')
      } else {
        for (const insight of result.insights) {
          lines.push(`- **${insight.title}**：${insight.detail}${insight.citations.length > 0 ? `（引用：${insight.citations.map((c) => `[${c.n}] ${c.subject}`).join('；')}）` : ''}`)
        }
      }
      lines.push('')
    }
    return { markdown: lines.join('\n').trim(), filename: `聚合_${dayKey(result.generatedAt).replace(/-/g, '')}.md` }
  }

  private requireTopic(topicId: string): TopicRawRow {
    const row = this.db.prepare('SELECT * FROM topics WHERE id = ?').get(topicId) as TopicRawRow | undefined
    if (!row) throw new AggregationError('NOT_FOUND', '事件不存在')
    return row
  }

  private addThreadMembership(topicId: string, threadId: string, addedBy: 'auto' | 'user', removeOthers: boolean): void {
    const messages = this.db
      .prepare('SELECT id, thread_id FROM messages WHERE thread_id = ? ORDER BY sent_at ASC, id ASC')
      .all(threadId) as Array<{ id: string; thread_id: string }>
    if (messages.length === 0) throw new AggregationError('NOT_FOUND', '会话不存在或没有邮件')
    if (removeOthers) {
      const messageIds = messages.map((message) => message.id)
      const placeholders = messageIds.map(() => '?').join(', ')
      this.db.prepare(`DELETE FROM topic_messages WHERE message_id IN (${placeholders})`).run(...messageIds)
    }
    const insert = this.db.prepare(
      `INSERT INTO topic_messages(topic_id, message_id, added_by, thread_id, created_at)
       VALUES (?, ?, ?, ?, ?) ON CONFLICT(topic_id, message_id) DO UPDATE SET added_by = excluded.added_by`,
    )
    const now = this.now()
    for (const message of messages) insert.run(topicId, message.id, addedBy, message.thread_id, now)
  }

  private addMessageMembership(topicId: string, messageId: string, addedBy: 'auto' | 'user'): void {
    const message = this.db.prepare('SELECT id, thread_id FROM messages WHERE id = ?').get(messageId) as
      | { id: string; thread_id: string }
      | undefined
    if (!message) throw new AggregationError('NOT_FOUND', '邮件不存在')
    this.db.prepare('DELETE FROM topic_messages WHERE message_id = ?').run(messageId)
    this.db
      .prepare(
        `INSERT INTO topic_messages(topic_id, message_id, added_by, thread_id, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(topicId, messageId, addedBy, message.thread_id, this.now())
  }

  private refreshTopicAggregates(topicId: string): void {
    const members = this.db
      .prepare(
        `SELECT m.id, m.thread_id, m.subject, m.from_json, m.to_json, m.sent_at
           FROM topic_messages tm JOIN messages m ON m.id = tm.message_id WHERE tm.topic_id = ?`,
      )
      .all(topicId) as Array<{ id: string; thread_id: string; subject: string; from_json: string; to_json: string; sent_at: number }>
    const row = this.db.prepare('SELECT * FROM topics WHERE id = ?').get(topicId) as TopicRawRow | undefined
    if (!row) return
    if (members.length === 0) return
    const participants = new Set<string>()
    const keywordCounts = new Map<string, number>()
    for (const member of members) {
      for (const address of [...parseAddresses(member.from_json), ...parseAddresses(member.to_json)]) {
        if (address.name || address.email) participants.add(address.name || address.email)
      }
      for (const word of topicCoreWords(member.subject)) keywordCounts.set(word, (keywordCounts.get(word) ?? 0) + 1)
    }
    const keywords = [...keywordCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 5)
      .map(([word]) => word)
    const startAt = Math.min(...members.map((member) => member.sent_at))
    const endAt = Math.max(...members.map((member) => member.sent_at))
    this.db
      .prepare('UPDATE topics SET start_at = ?, end_at = ?, participants_json = ?, keywords_json = ? WHERE id = ?')
      .run(startAt, endAt, JSON.stringify([...participants]), JSON.stringify(keywords), topicId)
  }

  private loadScopeMessageRows(scope: AgentScope, limit: number): { rows: ScopeMessageRow[]; truncated: boolean } {
    const sql = buildScopeSql(scope, { now: this.now() })
    const rows = this.db
      .prepare(
        `SELECT vc.message_id, vc.account_id, vc.folder_id, vc.thread_id, vc.subject, vc.from_json, vc.to_json, vc.sent_at, vc.content_hash
           FROM messages m JOIN v_agent_message_card vc ON vc.message_id = m.id
          WHERE ${sql.where} ORDER BY vc.sent_at DESC, vc.message_id DESC LIMIT @limit`,
      )
      .all({ ...sql.params, limit }) as ScopeMessageRow[]
    return { rows, truncated: rows.length >= limit }
  }

  private filterTopicToAllowed(topic: AggregationTopicDto, allowedIds: Set<string>): AggregationTopicDto | null {
    const threads: AggregationTopicThread[] = []
    for (const thread of topic.threads) {
      const messageIds = thread.messageIds.filter((id) => allowedIds.has(id))
      if (messageIds.length === 0) continue
      threads.push({
        ...thread,
        messageIds,
        messageCount: messageIds.length,
        unreplied: thread.unreplied,
      })
    }
    if (threads.length === 0) return null
    return {
      ...topic,
      threads,
      threadCount: threads.length,
      messageCount: threads.reduce((sum, thread) => sum + thread.messageCount, 0),
      unrepliedCount: threads.filter((thread) => thread.unreplied).length,
    }
  }

  private clusterAndPersist(scope: AgentScope): AggregationTopicDto[] {
    const now = this.now()
    const existingTopics = this.db.prepare('SELECT * FROM topics').all() as TopicRawRow[]
    const memberships = this.db.prepare('SELECT * FROM topic_messages').all() as MembershipRow[]
    const membershipByTopic = new Map<string, MembershipRow[]>()
    for (const membership of memberships) {
      const list = membershipByTopic.get(membership.topic_id) ?? []
      list.push(membership)
      membershipByTopic.set(membership.topic_id, list)
    }
    const lockedTopics = existingTopics.filter((topic) => {
      if (topic.user_renamed === 1 || topic.pinned === 1) return true
      return (membershipByTopic.get(topic.id) ?? []).some((membership) => membership.added_by === 'user')
    })
    const lockedTopicIds = new Set(lockedTopics.map((topic) => topic.id))
    const lockedThreadIds = new Set<string>()
    for (const topic of lockedTopics) {
      for (const membership of membershipByTopic.get(topic.id) ?? []) {
        let threadId = membership.thread_id
        if (!threadId) {
          const message = this.db.prepare('SELECT thread_id FROM messages WHERE id = ?').get(membership.message_id) as
            | { thread_id: string }
            | undefined
          threadId = message?.thread_id ?? null
        }
        if (threadId) lockedThreadIds.add(threadId)
      }
    }
    const excludedRows = this.db.prepare('SELECT thread_id FROM topic_thread_exclusions').all() as Array<{ thread_id: string }>
    const excludedThreadIds = new Set(excludedRows.map((row) => row.thread_id))

    const { rows } = this.loadScopeMessageRows(scope, MAX_CLUSTER_MESSAGES + 1)
    const limitedRows = rows.slice(0, MAX_CLUSTER_MESSAGES)
    const threadMap = new Map<string, ScopeMessageRow[]>()
    for (const row of limitedRows) {
      if (lockedThreadIds.has(row.thread_id) || excludedThreadIds.has(row.thread_id)) continue
      const list = threadMap.get(row.thread_id) ?? []
      list.push(row)
      threadMap.set(row.thread_id, list)
    }
    const units: ThreadUnit[] = []
    for (const [threadId, threadRows] of threadMap.entries()) {
      const sorted = [...threadRows].sort((a, b) => a.sent_at - b.sent_at)
      const keywords = new Set<string>()
      const participants = new Set<string>()
      for (const row of sorted) {
        for (const word of topicCoreWords(row.subject)) keywords.add(word)
        for (const address of [...parseAddresses(row.from_json), ...parseAddresses(row.to_json)]) {
          if (address.email) participants.add(address.email)
          else if (address.name) participants.add(address.name)
        }
      }
      units.push({
        threadId,
        rows: sorted,
        keywords,
        participants,
        minAt: sorted[0].sent_at,
        maxAt: sorted[sorted.length - 1].sent_at,
        latestSubject: sorted[sorted.length - 1].subject,
      })
    }
    const uf = new UnionFind()
    for (const unit of units) uf.find(unit.threadId)
    for (let i = 0; i < units.length; i += 1) {
      for (let j = i + 1; j < units.length; j += 1) {
        const a = units[i]
        const b = units[j]
        const gap = Math.max(0, Math.max(a.minAt, b.minAt) - Math.min(a.maxAt, b.maxAt))
        if (gap > 14 * DAY) continue
        const sharedKeywords = [...a.keywords].filter((word) => b.keywords.has(word))
        const unionKeywords = new Set([...a.keywords, ...b.keywords])
        const jaccard = unionKeywords.size > 0 ? sharedKeywords.length / unionKeywords.size : 0
        const sharedParticipants = [...a.participants].filter((item) => b.participants.has(item))
        const keyA = [...a.keywords].sort().join('|')
        const keyB = [...b.keywords].sort().join('|')
        if (jaccard >= 0.34 || (keyA.length > 0 && keyA === keyB) || (sharedKeywords.length > 0 && sharedParticipants.length > 0)) {
          uf.union(a.threadId, b.threadId)
        }
      }
    }
    const components = new Map<string, ThreadUnit[]>()
    for (const unit of units) {
      const root = uf.find(unit.threadId)
      const list = components.get(root) ?? []
      list.push(unit)
      components.set(root, list)
    }
    const drafts: ClusterDraft[] = []
    for (const component of components.values()) {
      const allRows = component.flatMap((unit) => unit.rows)
      const keywordCounts = new Map<string, number>()
      for (const row of allRows) {
        for (const word of topicCoreWords(row.subject)) keywordCounts.set(word, (keywordCounts.get(word) ?? 0) + 1)
      }
      const sortedKeywords = [...keywordCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      const keywords = sortedKeywords.slice(0, 5).map(([word]) => word)
      const topKeywords = sortedKeywords.filter(([, count]) => count >= 2).slice(0, 2).map(([word]) => word)
      const latest = [...allRows].sort((a, b) => b.sent_at - a.sent_at)[0]
      const titleSource =
        topKeywords.length > 0
          ? topKeywords.join(' · ')
          : keywords.length > 0
            ? keywords[0]
            : topicCoreWords(latest.subject)[0] ?? '未命名事件'
      const title = titleSource.slice(0, TITLE_MAX)
      const participants = new Set<string>()
      for (const unit of component) {
        for (const participant of unit.participants) participants.add(participant)
      }
      const startAt = Math.min(...allRows.map((row) => row.sent_at))
      const endAt = Math.max(...allRows.map((row) => row.sent_at))
      const summary = `涵盖 ${component.length} 个会话、${allRows.length} 封邮件，主要关键词：${keywords.slice(0, 3).join('、') || '无'}；最近往来：${latest.subject}。`
      drafts.push({
        rows: allRows,
        threads: component,
        keywords,
        title,
        summary,
        participants: [...participants],
        startAt,
        endAt,
      })
    }
    const usedExisting = new Set<string>()
    const resultTopicIds: string[] = lockedTopics.map((topic) => topic.id)
    const autoTopics = existingTopics.filter((topic) => !lockedTopicIds.has(topic.id))
    const upsertMembership = this.db.prepare(
      `INSERT INTO topic_messages(topic_id, message_id, added_by, thread_id, created_at)
       VALUES (?, ?, 'auto', ?, ?) ON CONFLICT(topic_id, message_id) DO UPDATE SET added_by = 'auto'`,
    )
    for (const draft of drafts) {
      let matched = autoTopics.find((topic) => !usedExisting.has(topic.id) && topic.title === draft.title)
      if (!matched) {
        matched = autoTopics.find((topic) => {
          if (usedExisting.has(topic.id)) return false
          const keywords = parseStringArray(topic.keywords_json)
          return keywords.length > 0 && draft.keywords.slice(0, 2).some((word) => keywords.includes(word))
        })
      }
      let topicId: string
      if (matched) {
        usedExisting.add(matched.id)
        topicId = matched.id
        this.db
          .prepare('UPDATE topics SET title = ?, summary = ?, start_at = ?, end_at = ?, participants_json = ?, keywords_json = ? WHERE id = ?')
          .run(
            draft.title,
            draft.summary,
            draft.startAt,
            draft.endAt,
            JSON.stringify(draft.participants),
            JSON.stringify(draft.keywords),
            topicId,
          )
        this.db.prepare("DELETE FROM topic_messages WHERE topic_id = ? AND added_by = 'auto'").run(topicId)
      } else {
        topicId = `topic_${randomUUID()}`
        this.db
          .prepare(
            `INSERT INTO topics(id, title, summary, start_at, end_at, participants_json, keywords_json, user_renamed, pinned, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`,
          )
          .run(
            topicId,
            draft.title,
            draft.summary,
            draft.startAt,
            draft.endAt,
            JSON.stringify(draft.participants),
            JSON.stringify(draft.keywords),
            now,
          )
      }
      resultTopicIds.push(topicId)
      for (const row of draft.rows) {
        upsertMembership.run(topicId, row.message_id, row.thread_id, now)
      }
    }
    for (const topic of autoTopics) {
      if (!usedExisting.has(topic.id)) {
        this.db.prepare('DELETE FROM topics WHERE id = ?').run(topic.id)
      }
    }
    return this.queryService.loadTopics(resultTopicIds)
  }

  private async enrichTopicsWithModel(
    topics: AggregationTopicDto[],
    scope: AgentScope,
    signal?: AbortSignal,
  ): Promise<{ topics: AggregationTopicDto[]; degraded: boolean; hint?: string }> {
    if (!this.providers) return { topics, degraded: false }
    try {
      const target = this.providers.resolveChatTarget({ taskType: 'aggregate_report' })
      const redaction = createOutboundRedaction(this.db)
      const allowedRows = this.loadScopeMessageRows(scope, MAX_CLUSTER_MESSAGES).rows
      const rowById = new Map(allowedRows.map((row) => [row.message_id, row]))
      const promptLines = topics
        .map((topic, index) => {
          const subjects = topic.threads.map((thread) => thread.subject).join('；')
          return `${index} | 当前标题：${topic.title} | 关键词：${topic.keywords.join('、')} | 摘要：${topic.summary} | 会话：${subjects}`
        })
        .join('\n')
      const messages: ChatMessage[] = [
        {
          role: 'system',
          content: [
            '你是邮件事件聚类命名助手。为每个事件给出简洁中文标题（不超过 50 字）和摘要。',
            '只依据提供的信息，不得编造数字；摘要如引用邮件事实可使用 [n] 编号，但只用于输出说明。',
            '返回严格 JSON：{"topics":[{"index":0,"title":"...","summary":"..."}]}',
          ].join('\n'),
        },
        { role: 'user', content: redaction.redactText(`事件列表：\n${promptLines}`) },
      ]
      const response = await this.providers.gateway.chatJson({
        baseUrl: target.baseUrl,
        allowLocalGateway: target.allowLocalGateway,
        apiKey: target.apiKey,
        model: target.model,
        messages,
        responseFormat: 'json_object',
        signal,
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
        validate: validateTopicModelPayload,
      })
      const updated = [...topics]
      for (const item of response.value.topics) {
        const current = updated[item.index]
        if (!current || current.userRenamed) continue
        let title = redaction.restore(item.title ?? current.title)
        title = title.slice(0, TITLE_MAX)
        let summary = redaction.restore(item.summary ?? current.summary)
        const messageIds = current.threads.flatMap((thread) => thread.messageIds)
        const sources: CitationSource[] = []
        for (const id of messageIds) {
          const row = rowById.get(id)
          if (!row) continue
          const from = parseAddresses(row.from_json)[0]
          sources.push({
            id,
            subject: row.subject,
            from: from?.name || from?.email || '未知发件人',
            sentAt: row.sent_at,
            ...(row.content_hash ? { contentHash: row.content_hash } : {}),
          })
        }
        const registry = buildCitationRegistry(sources)
        const validated = validateCitations(summary, registry)
        summary = validated.text || current.summary
        this.db.prepare('UPDATE topics SET title = ?, summary = ? WHERE id = ? AND user_renamed = 0').run(title, summary, current.id)
        updated[item.index] = { ...current, title, summary }
      }
      return { topics: updated, degraded: false }
    } catch (error) {
      const hint =
        error instanceof ProviderServiceError
          ? '模型命名不可用，已使用规则聚类名称'
          : '模型命名不可用，已使用规则聚类名称'
      return { topics, degraded: true, hint }
    }
  }

  private async enrichTimelineWithModel(
    timeline: NonNullable<AggregationResult['timeline']>,
    signal?: AbortSignal,
  ): Promise<{ timeline: NonNullable<AggregationResult['timeline']>; degraded: boolean; hint?: string }> {
    if (!this.providers || timeline.length === 0) {
      return { timeline, degraded: false }
    }
    try {
      const target = this.providers.resolveChatTarget({ taskType: 'aggregate_report' })
      const redaction = createOutboundRedaction(this.db)
      const promptLines = timeline
        .map((bucket) => `${bucket.key} | ${bucket.label} | ${bucket.messageCount} 封 | 主题：${bucket.topics.join('、')} | 规则摘要：${bucket.summary}`)
        .join('\n')
      const messages: ChatMessage[] = [
        {
          role: 'system',
          content: [
            '你是邮件时间聚合助手。为每个时间桶给出一句中文总结，不得编造统计数字。',
            '返回严格 JSON：{"buckets":[{"key":"...","summary":"..."}]}',
          ].join('\n'),
        },
        { role: 'user', content: redaction.redactText(`时间桶：\n${promptLines}`) },
      ]
      const response = await this.providers.gateway.chatJson({
        baseUrl: target.baseUrl,
        allowLocalGateway: target.allowLocalGateway,
        apiKey: target.apiKey,
        model: target.model,
        messages,
        responseFormat: 'json_object',
        signal,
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
        validate: validateBucketModelPayload,
      })
      const byKey = new Map(
        response.value.buckets.map((item) => [item.key, redaction.restore(item.summary)]),
      )
      const updated = timeline.map((bucket) => {
        const summary = byKey.get(bucket.key)
        if (!summary) return bucket
        const registry = buildCitationRegistry(
          bucket.citations.map((citation) => ({
            id: citation.messageId,
            subject: citation.subject,
            from: citation.from,
            sentAt: citation.sentAt,
          })),
        )
        const validated = validateCitations(summary, registry)
        return {
          ...bucket,
          summary: validated.text || bucket.summary,
          citations: validated.citations.length > 0 ? validated.citations : bucket.citations,
          source: 'model' as const,
        }
      })
      return { timeline: updated, degraded: false }
    } catch {
      return { timeline, degraded: true, hint: '模型总结不可用，已使用规则统计摘要' }
    }
  }
}
