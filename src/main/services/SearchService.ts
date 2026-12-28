import type Database from 'better-sqlite3'

export type SearchMatchField =
  | 'subject'
  | 'body_text'
  | 'attachment_names'
  | 'attachment_text'
  | 'ai_summary'
  | 'entity'
  | 'filter'
  | 'semantic'

export interface SearchQuery { query: string; mode: 'keyword' | 'semantic'; accountId?: string; folderId?: string; label?: string; unreadOnly?: boolean; attachmentOnly?: boolean; starredOnly?: boolean; from?: number; to?: number; limit?: number }

export interface SearchIntentTimeRange {
  from?: string
  to?: string
  label?: string
}

export interface SearchIntentAttachment {
  filenameKeywords: string[]
  types: string[]
  contentKeywords: string[]
}

export interface SearchIntentFilters {
  label?: string
  unreadOnly?: boolean
  starredOnly?: boolean
  attachmentOnly?: boolean
  importance?: 'high' | 'medium' | 'low'
}

export interface SearchIntentInfo {
  timeRange: SearchIntentTimeRange | null
  people: string[]
  topics: string[]
  attachment: SearchIntentAttachment | null
  actions: string[]
  keywords: string[]
  filters: SearchIntentFilters | null
  ignored: string[]
}

export interface SearchItem {
  id: string
  subject: string
  snippet: string
  matchedIn: SearchMatchField[]
  score?: number
  matchedAttachment?: string
}

export interface SearchResult {
  items: SearchItem[]
  total: number
  fallback: boolean
  fallbackReason?: string
  hint?: string
  intent?: SearchIntentInfo | null
  cacheHit?: boolean
  mode?: 'keyword' | 'semantic'
  candidatesConsidered?: number
  rerankApplied?: boolean
}

interface Row { id: string; subject: string; body_text: string; attachment_names: string }

export class SearchService {
  constructor(private readonly db: Database.Database) {}

  rebuildFts(): void {
    this.db.exec("INSERT INTO messages_fts(messages_fts) VALUES ('rebuild')")
  }

  // 索引覆盖情况：用于搜索页展示真实统计，避免界面写死示例数字
  indexStats(): { indexed: number; total: number } {
    const total = (this.db.prepare('SELECT COUNT(*) AS c FROM messages').get() as { c: number }).c
    try {
      const indexed = (this.db.prepare('SELECT COUNT(*) AS c FROM messages_fts').get() as { c: number }).c
      return { indexed, total }
    } catch {
      return { indexed: 0, total }
    }
  }

  search(q: SearchQuery): SearchResult {
    const limit = q.limit ?? 50
    const filters: string[] = []
    const params: Record<string, unknown> = { limit }
    if (q.accountId) { filters.push('m.account_id = @accountId'); params.accountId = q.accountId }
    if (q.folderId) { filters.push('m.folder_id = @folderId'); params.folderId = q.folderId }
    if (q.from) { filters.push('m.sent_at >= @from'); params.from = q.from }
    if (q.to) { filters.push('m.sent_at <= @to'); params.to = q.to }
    if (q.unreadOnly) filters.push("COALESCE(json_extract(m.flags, '$.seen'), 0) = 0")
    if (q.starredOnly) filters.push("COALESCE(json_extract(m.flags, '$.flagged'), 0) = 1")
    if (q.attachmentOnly) filters.push('m.has_attachments = 1')
    if (q.label) {
      filters.push("EXISTS (SELECT 1 FROM message_labels ml JOIN labels l ON l.id = ml.label_id WHERE ml.message_id = m.id AND l.name = @label)")
      params.label = q.label
    }
    const where = filters.length ? 'AND ' + filters.join(' AND ') : ''

    if (q.query.length >= 3) {
      const match = `"${q.query.replace(/"/g, '""')}"`
      const totalRow = this.db
        .prepare(`SELECT COUNT(*) AS c FROM messages_fts f JOIN messages m ON m.rowid = f.rowid
          WHERE messages_fts MATCH @match ${where}`)
        .get({ ...params, match }) as { c: number }
      const rows = this.db.prepare(`SELECT m.id, m.subject, m.body_text, m.attachment_names FROM messages_fts f JOIN messages m ON m.rowid = f.rowid
        WHERE messages_fts MATCH @match ${where} ORDER BY m.sent_at DESC LIMIT @limit`).all({ ...params, match }) as Row[]
      return { items: rows.map((r) => this.toItem(r, q.query)), total: totalRow.c, fallback: false }
    }
    params.like = `%${q.query.replace(/[%_]/g, (c) => '\\' + c)}%`
    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS c FROM messages m
        WHERE (m.subject LIKE @like ESCAPE '\\' OR m.body_text LIKE @like ESCAPE '\\' OR m.attachment_names LIKE @like ESCAPE '\\') ${where}`)
      .get(params) as { c: number }
    const rows = this.db.prepare(`SELECT m.id, m.subject, m.body_text, m.attachment_names FROM messages m
      WHERE (m.subject LIKE @like ESCAPE '\\' OR m.body_text LIKE @like ESCAPE '\\' OR m.attachment_names LIKE @like ESCAPE '\\') ${where}
      ORDER BY m.sent_at DESC LIMIT @limit`).all(params) as Row[]
    return { items: rows.map((r) => this.toItem(r, q.query)), total: totalRow.c, fallback: false }
  }

  private toItem(r: Row, query: string): SearchItem {
    const matchedIn: SearchItem['matchedIn'] = []
    if (r.subject.includes(query)) matchedIn.push('subject')
    if (r.body_text.includes(query)) matchedIn.push('body_text')
    if (r.attachment_names.includes(query)) matchedIn.push('attachment_names')
    return { id: r.id, subject: r.subject, snippet: r.body_text.slice(0, 160), matchedIn }
  }
}
