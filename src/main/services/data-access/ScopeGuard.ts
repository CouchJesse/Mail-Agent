import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'
import type { AgentScope } from '../../../shared/agentContracts'

export const DEFAULT_SCOPE_DAYS = 30
export const LARGE_SCOPE_THRESHOLD = 5000
export const DEFAULT_MESSAGE_LIMIT = 50

export type ScopeErrorCode = 'OUT_OF_SCOPE' | 'NOT_FOUND' | 'FIELD_NOT_ALLOWED' | 'QUERY_TIMEOUT' | 'VALIDATION_ERROR'

export class ScopeError extends Error {
  readonly code: ScopeErrorCode
  readonly deniedIds: string[]
  readonly missingIds: string[]

  constructor(code: ScopeErrorCode, message: string, extra: { deniedIds?: string[]; missingIds?: string[] } = {}) {
    super(message)
    this.name = 'ScopeError'
    this.code = code
    this.deniedIds = extra.deniedIds ?? []
    this.missingIds = extra.missingIds ?? []
  }
}

export interface NormalizedScope {
  accountIds: string[]
  folderIds: string[]
  includeJunkTrash: boolean
  label: string | null
  from: number
  to: number
  messageIds: string[]
  threadIds: string[]
  maxResults: number | null
}

export interface NormalizeScopeOptions {
  defaultDays?: number
  now?: number
}

function uniqueStrings(values: Array<string | null | undefined> | null | undefined): string[] {
  const result: string[] = []
  for (const value of values ?? []) {
    if (typeof value !== 'string') continue
    const trimmed = value.trim()
    if (trimmed && !result.includes(trimmed)) result.push(trimmed)
  }
  return result
}

export function normalizeScope(scope: AgentScope | undefined, options: NormalizeScopeOptions = {}): NormalizedScope {
  const now = options.now ?? Date.now()
  const defaultDays = options.defaultDays ?? DEFAULT_SCOPE_DAYS
  const incoming = scope ?? {}
  const fromRaw = typeof incoming.from === 'number' && Number.isFinite(incoming.from) ? incoming.from : null
  const toRaw = typeof incoming.to === 'number' && Number.isFinite(incoming.to) ? incoming.to : null
  const to = toRaw ?? now
  const from = fromRaw ?? to - defaultDays * 24 * 60 * 60 * 1000
  const maxResults =
    typeof incoming.maxResults === 'number' && Number.isFinite(incoming.maxResults) && incoming.maxResults > 0
      ? Math.floor(incoming.maxResults)
      : null
  return {
    accountIds: uniqueStrings(incoming.accountIds),
    folderIds: uniqueStrings(incoming.folderIds),
    includeJunkTrash: incoming.includeJunkTrash === true,
    label: typeof incoming.label === 'string' && incoming.label.trim() ? incoming.label.trim() : null,
    from,
    to,
    messageIds: uniqueStrings(incoming.messageIds),
    threadIds: uniqueStrings(incoming.threadIds),
    maxResults,
  }
}

export function toScope(normalized: NormalizedScope): AgentScope {
  return {
    accountIds: normalized.accountIds,
    folderIds: normalized.folderIds,
    includeJunkTrash: normalized.includeJunkTrash,
    label: normalized.label,
    from: normalized.from,
    to: normalized.to,
    messageIds: normalized.messageIds,
    threadIds: normalized.threadIds,
    maxResults: normalized.maxResults,
  }
}

export interface ScopeSqlOptions {
  now?: number
  defaultDays?: number
  alias?: string
}

export interface ScopeSql {
  normalized: NormalizedScope
  where: string
  params: Record<string, unknown>
  kind: 'selected' | 'threads' | 'filtered'
}

export function buildScopeSql(scope: AgentScope | undefined, options: ScopeSqlOptions = {}): ScopeSql {
  const alias = options.alias ?? 'm'
  const normalized = normalizeScope(scope, { now: options.now, defaultDays: options.defaultDays })
  const conditions: string[] = []
  const params: Record<string, unknown> = {}
  let kind: ScopeSql['kind'] = 'filtered'

  if (normalized.messageIds.length > 0) {
    kind = 'selected'
    const names = normalized.messageIds.map((id, index) => {
      const key = `scopeMsg${index}`
      params[key] = id
      return `@${key}`
    })
    conditions.push(`${alias}.id IN (${names.join(', ')})`)
    return { normalized, where: conditions.join(' AND '), params, kind }
  }

  if (normalized.accountIds.length > 0) {
    const names = normalized.accountIds.map((id, index) => {
      const key = `scopeAccount${index}`
      params[key] = id
      return `@${key}`
    })
    conditions.push(`${alias}.account_id IN (${names.join(', ')})`)
  }
  if (normalized.folderIds.length > 0) {
    const names = normalized.folderIds.map((id, index) => {
      const key = `scopeFolder${index}`
      params[key] = id
      return `@${key}`
    })
    conditions.push(`${alias}.folder_id IN (${names.join(', ')})`)
  }
  if (!normalized.includeJunkTrash) {
    conditions.push(
      `NOT EXISTS (SELECT 1 FROM folders scope_f WHERE scope_f.id = ${alias}.folder_id AND scope_f.role IN ('junk', 'trash'))`,
    )
    conditions.push(`COALESCE(json_extract(${alias}.flags, '$.deleted'), 0) = 0`)
  }
  if (normalized.threadIds.length > 0) {
    kind = 'threads'
    const names = normalized.threadIds.map((id, index) => {
      const key = `scopeThread${index}`
      params[key] = id
      return `@${key}`
    })
    conditions.push(`${alias}.thread_id IN (${names.join(', ')})`)
  }
  params.scopeFrom = normalized.from
  params.scopeTo = normalized.to
  conditions.push(`${alias}.sent_at >= @scopeFrom`)
  conditions.push(`${alias}.sent_at <= @scopeTo`)
  if (normalized.label) {
    conditions.push(
      `EXISTS (SELECT 1 FROM message_labels scope_ml JOIN labels scope_l ON scope_l.id = scope_ml.label_id WHERE scope_ml.message_id = ${alias}.id AND scope_l.name = @scopeLabel)`,
    )
    params.scopeLabel = normalized.label
  }
  return { normalized, where: conditions.join(' AND '), params, kind }
}

export function scopeFingerprint(scope: AgentScope | undefined, options: NormalizeScopeOptions = {}): string {
  const normalized = normalizeScope(scope, options)
  const canonical = {
    accountIds: [...normalized.accountIds].sort(),
    folderIds: [...normalized.folderIds].sort(),
    includeJunkTrash: normalized.includeJunkTrash,
    label: normalized.label,
    from: normalized.from,
    to: normalized.to,
    messageIds: [...normalized.messageIds].sort(),
    threadIds: [...normalized.threadIds].sort(),
    maxResults: normalized.maxResults,
  }
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex')
}

function formatDate(ms: number): string {
  const date = new Date(ms)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function scopeTags(
  scope: AgentScope | undefined,
  options: NormalizeScopeOptions & { accounts?: Array<{ id: string; name?: string | null; email?: string | null }> } = {},
): string[] {
  const normalized = normalizeScope(scope, options)
  const tags: string[] = []
  if (normalized.messageIds.length > 0) {
    tags.push(`选中邮件 ${normalized.messageIds.length} 封`)
    return tags
  }
  if (normalized.accountIds.length === 0) {
    tags.push('全部账号')
  } else {
    const byId = new Map((options.accounts ?? []).map((item) => [item.id, item]))
    const names = normalized.accountIds.map((id) => {
      const found = byId.get(id)
      return found ? found.name || found.email || id : id
    })
    tags.push(names.length <= 2 ? names.join(' + ') : `${names.slice(0, 2).join(' + ')} 等 ${names.length} 个账号`)
  }
  const days = Math.round((normalized.to - normalized.from) / (24 * 60 * 60 * 1000))
  if (days >= 6 && days <= 8) tags.push('近 7 天')
  else if (days >= 29 && days <= 31) tags.push('近 30 天')
  else if (days >= 89 && days <= 91) tags.push('近 90 天')
  else if (days >= 179 && days <= 182) tags.push('近 180 天')
  else tags.push(`${formatDate(normalized.from)} ~ ${formatDate(normalized.to)}`)
  if (normalized.threadIds.length > 0) tags.push(`指定会话 ${normalized.threadIds.length} 个`)
  if (normalized.folderIds.length > 0) tags.push(`指定文件夹 ${normalized.folderIds.length} 个`)
  else tags.push('全部文件夹')
  if (normalized.label) tags.push(`标签：${normalized.label}`)
  else tags.push('标签：无')
  tags.push(normalized.includeJunkTrash ? '包含垃圾箱与已删除' : '不含垃圾邮件与已删除')
  return tags
}

export function estimateScopeCount(
  db: Database.Database,
  scope: AgentScope | undefined,
  options: ScopeSqlOptions = {},
): { count: number; tooLarge: boolean; kind: ScopeSql['kind'] } {
  const sql = buildScopeSql(scope, options)
  const row = db.prepare(`SELECT COUNT(*) AS c FROM messages m WHERE ${sql.where}`).get(sql.params) as { c: number }
  return { count: row.c, tooLarge: row.c > LARGE_SCOPE_THRESHOLD, kind: sql.kind }
}

export interface IdScopeCheck {
  ok: boolean
  code?: 'OUT_OF_SCOPE' | 'NOT_FOUND'
  allowedIds: string[]
  deniedIds: string[]
  missingIds: string[]
}

export function checkIdsInScope(
  db: Database.Database,
  scope: AgentScope | undefined,
  ids: string[],
  options: ScopeSqlOptions = {},
): IdScopeCheck {
  const unique = uniqueStrings(ids)
  if (unique.length === 0) return { ok: true, allowedIds: [], deniedIds: [], missingIds: [] }
  const placeholders = unique.map((_, index) => `@id${index}`).join(', ')
  const idParams: Record<string, unknown> = {}
  unique.forEach((id, index) => {
    idParams[`id${index}`] = id
  })
  const foundRows = db.prepare(`SELECT id FROM messages WHERE id IN (${placeholders})`).all(idParams) as Array<{ id: string }>
  const found = new Set(foundRows.map((row) => row.id))
  const sql = buildScopeSql(scope, options)
  const scopedRows = db
    .prepare(`SELECT m.id AS id FROM messages m WHERE m.id IN (${placeholders}) AND (${sql.where})`)
    .all({ ...idParams, ...sql.params }) as Array<{ id: string }>
  const scoped = new Set(scopedRows.map((row) => row.id))
  const allowedIds = unique.filter((id) => scoped.has(id))
  const missingIds = unique.filter((id) => !found.has(id))
  const deniedIds = unique.filter((id) => found.has(id) && !scoped.has(id))
  if (missingIds.length > 0) {
    return { ok: false, code: 'NOT_FOUND', allowedIds, deniedIds, missingIds }
  }
  if (deniedIds.length > 0) {
    return { ok: false, code: 'OUT_OF_SCOPE', allowedIds, deniedIds, missingIds }
  }
  return { ok: true, allowedIds, deniedIds, missingIds }
}

export function assertIdsInScope(
  db: Database.Database,
  scope: AgentScope | undefined,
  ids: string[],
  options: ScopeSqlOptions = {},
): string[] {
  const result = checkIdsInScope(db, scope, ids, options)
  if (!result.ok) {
    if (result.code === 'NOT_FOUND') {
      throw new ScopeError('NOT_FOUND', `以下邮件不存在：${result.missingIds.slice(0, 5).join(', ')}`, {
        deniedIds: result.deniedIds,
        missingIds: result.missingIds,
      })
    }
    throw new ScopeError('OUT_OF_SCOPE', `存在 ${result.deniedIds.length} 封邮件超出当前上下文范围，已拒绝访问`, {
      deniedIds: result.deniedIds,
      missingIds: result.missingIds,
    })
  }
  return result.allowedIds
}

export function assertRowInScope(
  db: Database.Database,
  scope: AgentScope | undefined,
  messageId: string,
  options: ScopeSqlOptions = {},
): void {
  assertIdsInScope(db, scope, [messageId], options)
}

export function scopeKindLabel(kind: ScopeSql['kind']): string {
  if (kind === 'selected') return 'selected'
  if (kind === 'threads') return 'threads'
  return 'filtered'
}
