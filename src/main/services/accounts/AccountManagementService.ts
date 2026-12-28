import type Database from 'better-sqlite3'

export type AccountAuditAction = 'delete' | 'batch_delete' | 'update' | 'batch_update' | 'export'

export type AccountManagementErrorCode = 'NOT_FOUND' | 'FORBIDDEN' | 'VALIDATION_ERROR' | 'CONFLICT'

// 面向界面的可读错误，registerHandlers 会映射为 IPC 失败响应
export class AccountManagementError extends Error {
  constructor(
    readonly code: AccountManagementErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'AccountManagementError'
  }
}

export interface AccountPatch {
  displayName?: string | null
  color?: string
  enabled?: boolean
  isDefault?: boolean
}

export interface RemoveAccountOptions {
  confirmEmail: string
  purgeData?: boolean
  actor?: string
}

export interface AccountPurgeSummary {
  accountId: string
  email: string
  purged: Record<string, number>
}

export interface BatchRemoveResult {
  succeeded: AccountPurgeSummary[]
  failed: Array<{ accountId: string; code: AccountManagementErrorCode; message: string }>
}

export interface AccountDataQuery {
  page?: number
  pageSize?: number
  keyword?: string
  type?: 'imap' | 'pop3' | 'graph'
  status?: string
  enabled?: boolean
  sort?: 'email' | 'created_at' | 'message_count' | 'unread_count' | 'last_sync_at'
  order?: 'asc' | 'desc'
}

export interface AccountDataRow {
  id: string
  email: string
  displayName: string | null
  type: string
  status: string
  enabled: boolean
  isDefault: boolean
  color: string | null
  lastSyncAt: number | null
  lastError: string | null
  createdAt: number
  messageCount: number
  unreadCount: number
  threadCount: number
  folderCount: number
  sizeBytes: number
}

export interface AccountDataPage {
  items: AccountDataRow[]
  total: number
  page: number
  pageSize: number
}

export interface AccountAuditQuery {
  accountId?: string
  action?: AccountAuditAction
  page?: number
  pageSize?: number
}

export interface AccountAuditRow {
  id: number
  accountId: string | null
  accountEmail: string | null
  action: AccountAuditAction
  detail: Record<string, unknown>
  actor: string
  result: 'success' | 'failed'
  errorMessage: string | null
  createdAt: number
}

export interface AccountAuditPage {
  items: AccountAuditRow[]
  total: number
  page: number
  pageSize: number
}

interface AccountRow {
  id: string
  email: string
  display_name: string | null
  type: string
  status: string
  enabled: number
  is_default: number
  color: string | null
  secret_ref: string | null
  last_sync_at: number | null
  last_error: string | null
  removed_at: number | null
  created_at: number
}

const MAX_PAGE_SIZE = 100
const EXPORT_LIMIT = 5000
// 按账号清理时可能存在的关联表；实际执行前会检查表与 account_id 列是否存在
const CASCADE_TABLES = [
  'messages',
  'message_threads',
  'folders',
  'outbox',
  'pop3_uids',
  'pending_ops',
  'labels',
  'rules',
  'attachments',
  'message_labels',
  'agent_data_versions',
]

const SORT_COLUMNS: Record<NonNullable<AccountDataQuery['sort']>, string> = {
  email: 'a.email',
  created_at: 'a.created_at',
  message_count: 'messageCount',
  unread_count: 'unreadCount',
  last_sync_at: 'a.last_sync_at',
}

const AUDIT_ACTIONS: AccountAuditAction[] = ['delete', 'batch_delete', 'update', 'batch_update', 'export']

function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return ''
  const raw = String(value)
  const text = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

function toIso(ms: number | null): string {
  if (!ms) return ''
  const date = new Date(ms)
  return Number.isNaN(date.getTime()) ? '' : date.toISOString()
}

export interface AccountManagementServiceOptions {
  now?: () => number
  // 删除账号时清理加密凭据；未注入时跳过（测试环境）
  removeSecret?: (ref: string) => void
}

export class AccountManagementService {
  private readonly now: () => number
  private readonly removeSecret?: (ref: string) => void

  constructor(
    private readonly db: Database.Database,
    options: AccountManagementServiceOptions = {},
  ) {
    this.now = options.now ?? Date.now
    this.removeSecret = options.removeSecret
  }

  getAccount(accountId: string): AccountRow {
    const row = this.db.prepare('SELECT * FROM accounts WHERE id = ?').get(accountId) as AccountRow | undefined
    if (!row || row.removed_at) throw new AccountManagementError('NOT_FOUND', '账号不存在或已被移除')
    return row
  }

  // 删除单个账号：默认账号不可删、确认邮箱必须一致
  // purgeData=true 物理删除并清理关联数据；purgeData=false 仅隐藏账号并保留本地邮件（不再级联删除）
  remove(accountId: string, options: RemoveAccountOptions): AccountPurgeSummary {
    const actor = options.actor ?? 'local-user'
    let account: AccountRow | null = null
    try {
      account = this.getAccount(accountId)
      this.assertRemovable(account, options.confirmEmail)
      const purgeData = options.purgeData !== false
      const purged = this.db.transaction(() => {
        if (purgeData) {
          const summary = this.purgeAccountData(accountId)
          this.db.prepare('DELETE FROM accounts WHERE id = ?').run(accountId)
          return summary
        }
        // 保留本地邮件：标记账号已移除，清空凭据引用与默认标记，关联数据保持原样
        const retained = this.countAccountData(accountId)
        this.db
          .prepare('UPDATE accounts SET removed_at = ?, enabled = 0, is_default = 0, secret_ref = NULL, status = ?, last_error = ?, updated_at = ? WHERE id = ?')
          .run(this.now(), 'offline', null, this.now(), accountId)
        return retained
      })()
      if (account.secret_ref && this.removeSecret) {
        try {
          this.removeSecret(account.secret_ref)
        } catch {
          // 凭据文件已被移除时视为已清理，不影响账号删除结果
        }
      }
      this.writeAudit({
        accountId,
        accountEmail: account.email,
        action: 'delete',
        detail: { purgeData, retained: !purgeData, purged },
        actor,
        result: 'success',
      })
      return { accountId, email: account.email, purged }
    } catch (error) {
      if (account) {
        this.writeAudit({
          accountId,
          accountEmail: account.email,
          action: 'delete',
          detail: { purgeData: options.purgeData !== false },
          actor,
          result: 'failed',
          errorMessage: error instanceof Error ? error.message : String(error),
        })
      }
      if (error instanceof AccountManagementError) throw error
      throw new AccountManagementError('CONFLICT', error instanceof Error ? error.message : '账号删除失败')
    }
  }

  // 批量删除：逐条校验并汇总失败项，默认账号会作为失败项返回而不是中断整批
  batchRemove(accountIds: string[], options: { purgeData?: boolean; actor?: string } = {}): BatchRemoveResult {
    const succeeded: AccountPurgeSummary[] = []
    const failed: BatchRemoveResult['failed'] = []
    const seen = new Set<string>()
    for (const accountId of accountIds) {
      if (seen.has(accountId)) continue
      seen.add(accountId)
      const account = this.db.prepare('SELECT email FROM accounts WHERE id = ?').get(accountId) as { email: string } | undefined
      try {
        if (!account) throw new AccountManagementError('NOT_FOUND', '账号不存在或已被移除')
        const summary = this.remove(accountId, {
          confirmEmail: account.email,
          purgeData: options.purgeData,
          actor: options.actor,
        })
        succeeded.push(summary)
      } catch (error) {
        const code = error instanceof AccountManagementError ? error.code : 'CONFLICT'
        const message = error instanceof Error ? error.message : '账号删除失败'
        failed.push({ accountId, code, message })
        this.writeAudit({
          accountId,
          accountEmail: account?.email ?? null,
          action: 'batch_delete',
          detail: { purgeData: options.purgeData !== false },
          actor: options.actor ?? 'local-user',
          result: 'failed',
          errorMessage: message,
        })
      }
    }
    return { succeeded, failed }
  }

  // 编辑账号的非敏感属性；默认账号切换保持全局唯一
  update(accountId: string, patch: AccountPatch, actor = 'local-user'): AccountDataRow {
    const before = this.getAccount(accountId)
    const after = {
      display_name: patch.displayName === undefined ? before.display_name : patch.displayName,
      color: patch.color === undefined ? before.color : patch.color,
      enabled: patch.enabled === undefined ? before.enabled : patch.enabled ? 1 : 0,
      is_default: patch.isDefault === undefined ? before.is_default : patch.isDefault ? 1 : 0,
    }
    this.db.transaction(() => {
      if (after.is_default === 1 && before.is_default !== 1) {
        this.db.prepare('UPDATE accounts SET is_default = 0, updated_at = ? WHERE is_default = 1').run(this.now())
      }
      this.db.prepare('UPDATE accounts SET display_name = ?, color = ?, enabled = ?, is_default = ?, updated_at = ? WHERE id = ?')
        .run(after.display_name, after.color, after.enabled, after.is_default, this.now(), accountId)
    })()
    this.writeAudit({
      accountId,
      accountEmail: before.email,
      action: 'update',
      detail: {
        before: { displayName: before.display_name, color: before.color, enabled: before.enabled === 1, isDefault: before.is_default === 1 },
        after: { displayName: after.display_name, color: after.color, enabled: after.enabled === 1, isDefault: after.is_default === 1 },
      },
      actor,
      result: 'success',
    })
    return this.getDataRow(accountId)
  }

  batchUpdate(accountIds: string[], patch: AccountPatch, actor = 'local-user'): {
    succeeded: AccountDataRow[]
    failed: Array<{ accountId: string; code: AccountManagementErrorCode; message: string }>
  } {
    const succeeded: AccountDataRow[] = []
    const failed: Array<{ accountId: string; code: AccountManagementErrorCode; message: string }> = []
    for (const accountId of new Set(accountIds)) {
      try {
        const row = this.update(accountId, patch, actor)
        this.writeAudit({
          accountId,
          accountEmail: row.email,
          action: 'batch_update',
          detail: { patch },
          actor,
          result: 'success',
        })
        succeeded.push(row)
      } catch (error) {
        const code = error instanceof AccountManagementError ? error.code : 'CONFLICT'
        const message = error instanceof Error ? error.message : '账号更新失败'
        failed.push({ accountId, code, message })
        this.writeAudit({
          accountId,
          accountEmail: null,
          action: 'batch_update',
          detail: { patch },
          actor,
          result: 'failed',
          errorMessage: message,
        })
      }
    }
    return { succeeded, failed }
  }

  // 账号数据列表：分页 + 关键字/类型/状态/启用筛选 + 白名单排序
  listData(query: AccountDataQuery = {}): AccountDataPage {
    const page = Math.max(1, Math.trunc(query.page ?? 1))
    const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.trunc(query.pageSize ?? 20)))
    const where: string[] = ['a.removed_at IS NULL']
    const params: unknown[] = []
    if (query.keyword) {
      where.push('(a.email LIKE ? OR COALESCE(a.display_name, \'\') LIKE ?)')
      const like = `%${query.keyword.trim()}%`
      params.push(like, like)
    }
    if (query.type) {
      where.push('a.type = ?')
      params.push(query.type)
    }
    if (query.status) {
      where.push('a.status = ?')
      params.push(query.status)
    }
    if (query.enabled !== undefined) {
      where.push('a.enabled = ?')
      params.push(query.enabled ? 1 : 0)
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
    const sortColumn = SORT_COLUMNS[query.sort ?? 'created_at']
    const order = query.order === 'asc' ? 'ASC' : 'DESC'

    const totalRow = this.db.prepare(`SELECT COUNT(*) AS c FROM accounts a ${whereSql}`).get(...params) as { c: number }
    const rows = this.db
      .prepare(`${this.dataSelectSql()} ${whereSql} ORDER BY ${sortColumn} ${order}, a.email ASC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize) as AccountDataRow[]
    return { items: rows.map(mapDataRow), total: totalRow.c, page, pageSize }
  }

  // 导出 CSV（带 BOM，便于 Excel 直接打开），并写入导出审计
  exportCsv(query: AccountDataQuery = {}, actor = 'local-user'): { filename: string; content: string; rows: number } {
    const page = this.listData({ ...query, page: 1, pageSize: Math.min(EXPORT_LIMIT, Math.max(1, query.pageSize ?? EXPORT_LIMIT)) })
    const header = ['邮箱', '显示名', '类型', '状态', '启用', '默认账号', '邮件数', '未读数', '会话数', '文件夹数', '占用字节', '最近同步', '创建时间']
    const lines = [header.join(',')]
    for (const row of page.items) {
      lines.push([
        csvCell(row.email),
        csvCell(row.displayName),
        csvCell(row.type),
        csvCell(row.status),
        csvCell(row.enabled ? '是' : '否'),
        csvCell(row.isDefault ? '是' : '否'),
        csvCell(row.messageCount),
        csvCell(row.unreadCount),
        csvCell(row.threadCount),
        csvCell(row.folderCount),
        csvCell(row.sizeBytes),
        csvCell(toIso(row.lastSyncAt)),
        csvCell(toIso(row.createdAt)),
      ].join(','))
    }
    const stamp = new Date(this.now()).toISOString().slice(0, 10).replace(/-/g, '')
    this.writeAudit({
      accountId: null,
      accountEmail: null,
      action: 'export',
      detail: { rows: page.items.length, filters: { keyword: query.keyword ?? null, type: query.type ?? null, status: query.status ?? null, enabled: query.enabled ?? null } },
      actor,
      result: 'success',
    })
    return {
      filename: `Mail-Agent-账号数据-${stamp}.csv`,
      content: `\uFEFF${lines.join('\r\n')}\r\n`,
      rows: page.items.length,
    }
  }

  listAudit(query: AccountAuditQuery = {}): AccountAuditPage {
    const page = Math.max(1, Math.trunc(query.page ?? 1))
    const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.trunc(query.pageSize ?? 20)))
    const where: string[] = []
    const params: unknown[] = []
    if (query.accountId) {
      where.push('account_id = ?')
      params.push(query.accountId)
    }
    if (query.action) {
      if (!AUDIT_ACTIONS.includes(query.action)) throw new AccountManagementError('VALIDATION_ERROR', '不支持的审计动作')
      where.push('action = ?')
      params.push(query.action)
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
    const totalRow = this.db.prepare(`SELECT COUNT(*) AS c FROM account_audit_logs ${whereSql}`).get(...params) as { c: number }
    const rows = this.db
      .prepare(`SELECT * FROM account_audit_logs ${whereSql} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize) as Array<{
        id: number
        account_id: string | null
        account_email: string | null
        action: AccountAuditAction
        detail_json: string
        actor: string
        result: 'success' | 'failed'
        error_message: string | null
        created_at: number
      }>
    return {
      items: rows.map((row) => ({
        id: row.id,
        accountId: row.account_id,
        accountEmail: row.account_email,
        action: row.action,
        detail: safeParseJson(row.detail_json),
        actor: row.actor,
        result: row.result,
        errorMessage: row.error_message,
        createdAt: row.created_at,
      })),
      total: totalRow.c,
      page,
      pageSize,
    }
  }

  countAudit(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS c FROM account_audit_logs').get() as { c: number }
    return row.c
  }

  private assertRemovable(account: AccountRow, confirmEmail: string): void {
    // 本地客户端无登录/管理员体系，默认账号即“当前使用账号”，不允许直接删除
    if (account.is_default === 1) {
      throw new AccountManagementError('FORBIDDEN', '默认账号不允许删除，请先将其它账号设为默认账号')
    }
    const expected = account.email.trim().toLowerCase()
    const actual = (confirmEmail ?? '').trim().toLowerCase()
    if (!actual || actual !== expected) {
      throw new AccountManagementError('VALIDATION_ERROR', '确认邮箱与待删除账号不一致，已阻止删除')
    }
  }

  private countAccountData(accountId: string): Record<string, number> {
    const retained: Record<string, number> = {}
    for (const table of CASCADE_TABLES) {
      if (!this.tableHasAccountColumn(table)) continue
      const row = this.db.prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE account_id = ?`).get(accountId) as { c: number }
      retained[table] = row.c
    }
    return retained
  }

  private purgeAccountData(accountId: string): Record<string, number> {
    const purged: Record<string, number> = {}
    for (const table of CASCADE_TABLES) {
      if (!this.tableHasAccountColumn(table)) continue
      const result = this.db.prepare(`DELETE FROM ${table} WHERE account_id = ?`).run(accountId)
      if (result.changes > 0) purged[table] = result.changes
    }
    return purged
  }

  private tableHasAccountColumn(table: string): boolean {
    const exists = this.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)
    if (!exists) return false
    const columns = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
    return columns.some((column) => column.name === 'account_id')
  }

  private dataSelectSql(): string {
    return `SELECT a.id, a.email, a.display_name AS displayName, a.type, a.status, a.enabled, a.is_default AS isDefault,
        a.color, a.last_sync_at AS lastSyncAt, a.last_error AS lastError, a.created_at AS createdAt,
        (SELECT COUNT(*) FROM messages m WHERE m.account_id = a.id) AS messageCount,
        (SELECT COUNT(*) FROM messages m WHERE m.account_id = a.id
          AND (json_extract(m.flags, '$.seen') = 0 OR json_extract(m.flags, '$.seen') IS NULL)) AS unreadCount,
        (SELECT COUNT(*) FROM message_threads t WHERE t.account_id = a.id) AS threadCount,
        (SELECT COUNT(*) FROM folders f WHERE f.account_id = a.id) AS folderCount,
        (SELECT COALESCE(SUM(m.size_bytes), 0) FROM messages m WHERE m.account_id = a.id) AS sizeBytes
      FROM accounts a`
  }

  private getDataRow(accountId: string): AccountDataRow {
    const row = this.db.prepare(`${this.dataSelectSql()} WHERE a.id = ?`).get(accountId) as AccountDataRow | undefined
    if (!row) throw new AccountManagementError('NOT_FOUND', '账号不存在或已被移除')
    return mapDataRow(row)
  }

  private writeAudit(entry: {
    accountId: string | null
    accountEmail: string | null
    action: AccountAuditAction
    detail: Record<string, unknown>
    actor: string
    result: 'success' | 'failed'
    errorMessage?: string
  }): void {
    try {
      this.db
        .prepare(`INSERT INTO account_audit_logs(account_id, account_email, action, detail_json, actor, result, error_message, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(
          entry.accountId,
          entry.accountEmail,
          entry.action,
          JSON.stringify(entry.detail),
          entry.actor,
          entry.result,
          entry.errorMessage ?? null,
          this.now(),
        )
    } catch {
      // 审计写入失败不应回滚已完成的账号操作
    }
  }
}

function mapDataRow(row: AccountDataRow & { enabled: number | boolean; isDefault: number | boolean }): AccountDataRow {
  return {
    ...row,
    enabled: Boolean(row.enabled),
    isDefault: Boolean(row.isDefault),
    messageCount: Number(row.messageCount),
    unreadCount: Number(row.unreadCount),
    threadCount: Number(row.threadCount),
    folderCount: Number(row.folderCount),
    sizeBytes: Number(row.sizeBytes),
  }
}

function safeParseJson(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}
