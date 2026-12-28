import type { Account, Email, LabelDef } from './mock-data'
import type { SearchRequest, SmartView } from '../../shared/ipcContracts'
import { prototypeMock } from '@/lib/prototypeMock'

export type MailSortKey = 'time' | 'sender' | 'subject'
export type SortOrder = 'asc' | 'desc'

export interface MailSort {
  key: MailSortKey
  order: SortOrder
}

export const DEFAULT_MAIL_SORT: MailSort = { key: 'time', order: 'desc' }

export function mailSortToIpc(sort: MailSort): { sort: MailSortKey; order: SortOrder } {
  return { sort: sort.key, order: sort.order }
}

export interface MailPage {
  items: Email[]
  nextCursor: string | null
  total: number
}

export function emptyMailPage(): MailPage {
  return { items: [], nextCursor: null, total: 0 }
}

export function mergeMailPage(
  current: MailPage,
  page: { items: Email[]; nextCursor: string | null; total?: number },
): MailPage {
  const seen = new Set(current.items.map((item) => item.id))
  const appended = page.items.filter((item) => !seen.has(item.id))
  const items = [...current.items, ...appended]
  return {
    items,
    nextCursor: page.nextCursor,
    total: page.total ?? Math.max(current.total, items.length),
  }
}

export function toggleChecked(checked: string[], id: string): string[] {
  return checked.includes(id) ? checked.filter((item) => item !== id) : [...checked, id]
}

export function toggleAllChecked(checked: string[], visibleIds: string[]): string[] {
  const allChecked = visibleIds.length > 0 && visibleIds.every((id) => checked.includes(id))
  if (allChecked) {
    const visible = new Set(visibleIds)
    return checked.filter((id) => !visible.has(id))
  }
  const next = new Set(checked)
  for (const id of visibleIds) next.add(id)
  return Array.from(next)
}

export function pruneChecked(checked: string[], visibleIds: string[]): string[] {
  const visible = new Set(visibleIds)
  return checked.filter((id) => visible.has(id))
}

export type MailListDensity = 'comfortable' | 'compact'

export function toggleDensity(density: MailListDensity): MailListDensity {
  return density === 'compact' ? 'comfortable' : 'compact'
}

export interface MailViewFilter {
  folderKey?: string
  smartView?: SmartView
  label?: string
  query?: string
}

export type ParsedFolderKey =
  | { kind: 'all' }
  | { kind: 'account'; accountId: string }
  | { kind: 'folder'; accountId: string; folderId: string }
  | { kind: 'label'; label: string }
  | { kind: 'smart'; view: SmartView }

export function parseFolderKey(key: string): ParsedFolderKey {
  if (!key || key === 'all') return { kind: 'all' }
  const [kind, a, b] = key.split(':')
  if (kind === 'account' && a) return { kind: 'account', accountId: a }
  if (kind === 'folder' && a && b) return { kind: 'folder', accountId: a, folderId: b }
  if (kind === 'label' && a) return { kind: 'label', label: a }
  if (kind === 'smart' && a) return { kind: 'smart', view: a as SmartView }
  return { kind: 'all' }
}

export function applySmartView(email: Email, view: SmartView | string): boolean {
  if (view === 'unread') return email.unread
  if (view === 'starred') return email.starred
  if (view === 'important') return email.important === 'high'
  if (view === 'action') {
    return email.labels.some((l) => l.name === '待处理') || email.aiCategory === '需回复'
  }
  if (view === 'attachment') return email.attachments.length > 0
  return true
}

export function matchesFolderKey(email: Email, key: string): boolean {
  const parsed = parseFolderKey(key)
  // 标签与智能视图是跨目录视图，已移入“已删除”的邮件不应继续出现在其中
  const trashed = resolveFolderRole({ id: email.folderId }) === 'trash'
  if (parsed.kind === 'all') return email.folderId === 'inbox'
  if (parsed.kind === 'account') return email.accountId === parsed.accountId && email.folderId === 'inbox'
  if (parsed.kind === 'label') return !trashed && email.labels.some((l) => l.name === parsed.label)
  if (parsed.kind === 'smart') return !trashed && applySmartView(email, parsed.view)
  const { accountId, folderId } = parsed
  if (folderId === 'inbox') return email.accountId === accountId && email.folderId === 'inbox'
  if (email.accountId === accountId && email.folderId === folderId) return true
  // 原型 mock 文件夹以标签映射（bills/project/client-wang）
  if (folderId === 'bills') return !trashed && email.labels.some((l) => l.name === '账单')
  if (folderId === 'project') return !trashed && email.labels.some((l) => l.name === '项目')
  if (prototypeMock.clientFolder.id && folderId === prototypeMock.clientFolder.id) {
    return !trashed && email.labels.some((l) => l.name === prototypeMock.clientFolder.label)
  }
  return false
}

export function matchesQuery(email: Email, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  const haystack = [
    email.subject,
    email.snippet,
    email.from.name,
    email.from.email,
    email.to,
    ...email.body,
    ...email.labels.map((l) => l.name),
  ]
    .join('\n')
    .toLowerCase()
  return haystack.includes(needle)
}

function compareMessages(key: MailSortKey, a: Email, b: Email): number {
  if (key === 'time') return a.timeFull.localeCompare(b.timeFull)
  if (key === 'sender') {
    return `${a.from.name} ${a.from.email}`.localeCompare(`${b.from.name} ${b.from.email}`, 'zh-CN')
  }
  return a.subject.localeCompare(b.subject, 'zh-CN')
}

export function sortMessages(emails: Email[], sort: MailSort = DEFAULT_MAIL_SORT): Email[] {
  const list = [...emails]
  list.sort((a, b) => {
    const diff = compareMessages(sort.key, a, b)
    if (diff !== 0) return sort.order === 'asc' ? diff : -diff
    return a.id.localeCompare(b.id)
  })
  return list
}

export function selectVisibleMessages(
  emails: Email[],
  filter: MailViewFilter = {},
  sort: MailSort = DEFAULT_MAIL_SORT,
): Email[] {
  const folderKey = filter.folderKey ?? 'all'
  const list = emails.filter((email) => {
    if (folderKey.startsWith('smart:')) {
      // 智能视图是跨目录视图，已移入“已删除”的邮件不再展示
      if (resolveFolderRole({ id: email.folderId }) === 'trash') return false
      if (!applySmartView(email, folderKey.slice('smart:'.length))) return false
    } else if (!matchesFolderKey(email, folderKey)) {
      return false
    }
    if (filter.smartView && !applySmartView(email, filter.smartView)) return false
    if (filter.label && !email.labels.some((l) => l.name === filter.label)) return false
    if (filter.query && !matchesQuery(email, filter.query)) return false
    return true
  })
  return sortMessages(list, sort)
}

export const FOLDER_ROLE_ORDER = ['inbox', 'sent', 'drafts', 'archive', 'trash', 'junk'] as const

const FOLDER_ID_ROLES: Record<string, string> = {
  inbox: 'inbox',
  drafts: 'drafts',
  sent: 'sent',
  archive: 'archive',
  spam: 'junk',
  junk: 'junk',
  deleted: 'trash',
  trash: 'trash',
}

export function resolveFolderRole(folder: { id: string; role?: string }): string {
  if (folder.role) return folder.role
  return FOLDER_ID_ROLES[folder.id.toLowerCase()] ?? 'custom'
}

export function sortSidebarFolders<T extends { id: string; role?: string }>(folders: T[]): T[] {
  const rank = (folder: T) => {
    const role = resolveFolderRole(folder)
    const index = FOLDER_ROLE_ORDER.indexOf(role as (typeof FOLDER_ROLE_ORDER)[number])
    return index === -1 ? FOLDER_ROLE_ORDER.length : index
  }
  return folders
    .map((folder, index) => ({ folder, index }))
    .sort((a, b) => {
      const diff = rank(a.folder) - rank(b.folder)
      return diff !== 0 ? diff : a.index - b.index
    })
    .map((item) => item.folder)
}

export interface BatchMoveTarget {
  id: string
  name: string
  accountId: string
  accountName: string
}

/**
 * 批量移动目标按账号分别列出，不能按目录名跨账号去重，
 * 否则同名目录（如多个账号都有“归档”）会选到错误账号的 folder id。
 * 仅展示包含当前选中邮件的账号，并在子菜单中显示账号名。
 */
export function buildBatchMoveTargets(accounts: Account[], emails: Email[], checkedIds: string[]): BatchMoveTarget[] {
  const checked = new Set(checkedIds)
  const selectedAccountIds = new Set(
    emails.filter((email) => checked.has(email.id)).map((email) => email.accountId),
  )
  const targets: BatchMoveTarget[] = []
  for (const account of accounts) {
    if (selectedAccountIds.size > 0 && !selectedAccountIds.has(account.id)) continue
    for (const folder of sortSidebarFolders(account.folders)) {
      const role = resolveFolderRole(folder)
      if (role === 'inbox' || role === 'sent' || role === 'drafts') continue
      targets.push({
        id: folder.id,
        name: folder.name,
        accountId: account.id,
        accountName: account.name,
      })
    }
  }
  return targets
}

export function shouldShowEmptyState(accounts: readonly unknown[] | null | undefined): boolean {
  return !accounts || accounts.length === 0
}

export function summarizeUnread(accounts: Account[]): {
  total: number
  byAccount: Record<string, number>
} {
  const byAccount: Record<string, number> = {}
  let total = 0
  for (const account of accounts) {
    const unread = account.unread ?? 0
    byAccount[account.id] = unread
    total += unread
  }
  return { total, byAccount }
}

export const SMART_VIEW_DEFS: Array<{ id: SmartView; name: string }> = [
  { id: 'unread', name: '未读' },
  { id: 'starred', name: '星标' },
  { id: 'important', name: '重要' },
  { id: 'action', name: '待处理' },
  { id: 'attachment', name: '附件' },
]

export function countSmartViews(emails: Email[]): Record<SmartView, number> {
  const counts: Record<SmartView, number> = {
    all: emails.length,
    unread: 0,
    starred: 0,
    important: 0,
    action: 0,
    attachment: 0,
  }
  for (const email of emails) {
    for (const def of SMART_VIEW_DEFS) {
      if (applySmartView(email, def.id)) counts[def.id] += 1
    }
  }
  return counts
}

export interface SidebarSmartView {
  id: SmartView
  name: string
  count: number
}

export function buildSmartViews(
  emails: Email[],
  providedCounts?: Partial<Record<SmartView, number>>,
): SidebarSmartView[] {
  const computed = countSmartViews(emails)
  return SMART_VIEW_DEFS.map((def) => ({
    id: def.id,
    name: def.name,
    count: providedCounts?.[def.id] ?? computed[def.id],
  }))
}

export function deriveLabelCounts(emails: Email[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const email of emails) {
    for (const label of email.labels) {
      counts[label.name] = (counts[label.name] ?? 0) + 1
    }
  }
  return counts
}

export interface SidebarLabel {
  id: string
  name: string
  color: string
  count: number
}

const LABEL_PALETTE = ['bg-chart-5', 'bg-chart-3', 'bg-chart-1', 'bg-chart-2', 'bg-chart-4']

export function buildSidebarLabels(labels: LabelDef[], emails: Email[]): SidebarLabel[] {
  const derived = deriveLabelCounts(emails)
  if (labels.length > 0) {
    return labels.map((label) => ({
      id: label.id,
      name: label.name,
      color: label.color,
      count: label.count ?? derived[label.name] ?? 0,
    }))
  }
  return Object.entries(derived).map(([name, count], index) => ({
    id: `derived-${name}`,
    name,
    color: LABEL_PALETTE[index % LABEL_PALETTE.length],
    count,
  }))
}

export interface HighlightSegment {
  text: string
  match: boolean
}

export function splitHighlight(text: string, query: string): HighlightSegment[] {
  const needle = query.trim()
  if (!needle) return text ? [{ text, match: false }] : []
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const parts = text.split(new RegExp(`(${escaped})`, 'gi'))
  return parts
    .filter((part) => part.length > 0)
    .map((part) => ({ text: part, match: part.toLowerCase() === needle.toLowerCase() }))
}

export const MATCH_FIELD_LABELS = {
  subject: '主题',
  body_text: '正文',
  attachment_names: '附件名',
  attachment_text: '附件文本',
  ai_summary: 'AI 摘要',
  entity: '实体匹配',
  filter: '筛选条件',
  semantic: '语义扩展',
} as const

export type MatchField = keyof typeof MATCH_FIELD_LABELS

export function hitReasonLabels(matchedIn: MatchField[]): string[] {
  const labels = new Set<string>()
  for (const field of matchedIn) {
    const label = MATCH_FIELD_LABELS[field]
    if (label) labels.add(label)
  }
  return Array.from(labels)
}

export interface SearchFilters {
  query: string
  semantic?: boolean
  accountFilter?: string
  folderFilter?: string
  timeFilter?: string
  labelFilter?: string
  unreadOnly?: boolean
  attachmentOnly?: boolean
  starredOnly?: boolean
  limit?: number
}

const TIME_FILTER_DAYS: Record<string, number> = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
}

export function buildSearchRequest(
  input: SearchFilters,
  now: number = Date.now(),
): SearchRequest {
  const request: SearchRequest = {
    query: input.query.trim(),
    mode: input.semantic ? 'semantic' : 'keyword',
    limit: input.limit ?? 50,
  }
  if (input.accountFilter && input.accountFilter !== 'all') {
    request.accountId = input.accountFilter
  }
  if (input.folderFilter && input.folderFilter !== 'all') {
    request.folderId = input.folderFilter
  }
  if (input.labelFilter && input.labelFilter !== 'all') {
    request.label = input.labelFilter
  }
  const days = input.timeFilter ? TIME_FILTER_DAYS[input.timeFilter] : undefined
  if (days) request.from = now - days * 24 * 60 * 60 * 1000
  if (input.unreadOnly) request.unreadOnly = true
  if (input.attachmentOnly) request.attachmentOnly = true
  if (input.starredOnly) request.starredOnly = true
  return request
}

export interface MailLayout {
  sidebar: number
  list: number
  reading: number
}

export const MAIL_LAYOUT_SETTING_KEY = 'ui.mailLayout'
export const MAIL_MIN_WINDOW_WIDTH = 1024
export const MAIL_LAYOUT_MIN_PX = { sidebar: 200, list: 300, reading: 420 } as const
export const MAIL_LAYOUT_MAX_PX = { sidebar: 320, list: 560 } as const
// 1440 宽下对齐原型比例：侧栏 224px（w-56）、列表 360px、阅读区剩余
export const DEFAULT_MAIL_LAYOUT: MailLayout = { sidebar: 15.56, list: 25, reading: 59.44 }

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function isPositiveNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function isMailLayoutShape(value: unknown): value is MailLayout {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<MailLayout>
  return (
    isPositiveNumber(candidate.sidebar) &&
    isPositiveNumber(candidate.list) &&
    isPositiveNumber(candidate.reading)
  )
}

export function clampMailLayout(layout: MailLayout, containerWidth: number): MailLayout {
  const source = isMailLayoutShape(layout) ? layout : DEFAULT_MAIL_LAYOUT
  const width =
    Number.isFinite(containerWidth) && containerWidth > 0 ? containerWidth : MAIL_MIN_WINDOW_WIDTH
  const mins = MAIL_LAYOUT_MIN_PX
  const totalMin = mins.sidebar + mins.list + mins.reading
  if (width <= totalMin) {
    const sidebar = round2((mins.sidebar / totalMin) * 100)
    const list = round2((mins.list / totalMin) * 100)
    return { sidebar, list, reading: round2(100 - sidebar - list) }
  }

  let sidebar = (width * source.sidebar) / 100
  let list = (width * source.list) / 100
  sidebar = Math.min(
    Math.max(sidebar, mins.sidebar),
    Math.min(MAIL_LAYOUT_MAX_PX.sidebar, width - mins.list - mins.reading),
  )
  list = Math.min(
    Math.max(list, mins.list),
    Math.min(MAIL_LAYOUT_MAX_PX.list, width - sidebar - mins.reading),
  )

  const maxOccupied = width - mins.reading
  if (sidebar + list > maxOccupied) {
    let excess = sidebar + list - maxOccupied
    const cutList = Math.min(excess, list - mins.list)
    list -= cutList
    excess -= cutList
    sidebar = Math.max(mins.sidebar, sidebar - excess)
  }

  const sidebarPercent = round2((sidebar / width) * 100)
  const listPercent = round2((list / width) * 100)
  return {
    sidebar: sidebarPercent,
    list: listPercent,
    reading: round2(100 - sidebarPercent - listPercent),
  }
}

export function serializeMailLayout(layout: MailLayout): string {
  const safe = isMailLayoutShape(layout) ? layout : DEFAULT_MAIL_LAYOUT
  return JSON.stringify({
    sidebar: round2(safe.sidebar),
    list: round2(safe.list),
    reading: round2(safe.reading),
  })
}

export function deserializeMailLayout(raw: unknown): MailLayout {
  let value: unknown = raw
  if (typeof raw === 'string') {
    if (!raw.trim()) return { ...DEFAULT_MAIL_LAYOUT }
    try {
      value = JSON.parse(raw)
    } catch {
      return { ...DEFAULT_MAIL_LAYOUT }
    }
  }
  if (!isMailLayoutShape(value)) return { ...DEFAULT_MAIL_LAYOUT }
  const sum = value.sidebar + value.list + value.reading
  if (sum < 98 || sum > 102) return { ...DEFAULT_MAIL_LAYOUT }
  const sidebar = round2((value.sidebar / sum) * 100)
  const list = round2((value.list / sum) * 100)
  return { sidebar, list, reading: round2(100 - sidebar - list) }
}
