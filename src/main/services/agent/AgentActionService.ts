import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import type {
  AgentActionDto,
  AgentActionFailure,
  AgentActionStatus,
  AgentActionTarget,
  AgentActionType,
  AgentPreviewItem,
  AgentScope,
} from '../../../shared/agentContracts'
import { assertIdsInScope, normalizeScope } from '../data-access/ScopeGuard'
import type { QueryService } from '../data-access/QueryService'
import type { MailOpsResult, MailOpsService } from './MailOpsService'

export const ACTION_TTL_MS = 10 * 60 * 1000
export const MAX_ACTION_TARGETS = 200

export const ALLOWED_ACTION_TYPES: AgentActionType[] = [
  'apply_label',
  'remove_label',
  'move_messages',
  'mark_messages',
  'delete_to_trash',
  'create_todo',
]

const FORBIDDEN_ACTION_TYPES = new Set(['send_email', 'send_mail', 'send_reply', 'delete_permanently', 'permanent_delete'])

export type AgentActionErrorCode =
  | 'FORBIDDEN_ACTION'
  | 'TOO_MANY_TARGETS'
  | 'INVALID_STATE'
  | 'ACTION_EXPIRED'
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  | 'OUT_OF_SCOPE'
  | 'NOT_FOUND_TARGET'

export class AgentActionError extends Error {
  readonly code: AgentActionErrorCode

  constructor(code: AgentActionErrorCode, message: string) {
    super(message)
    this.name = 'AgentActionError'
    this.code = code
  }
}

export interface ProposeActionInput {
  sessionId?: string | null
  messageId?: string | null
  actionType: AgentActionType
  target: AgentActionTarget
  payload?: Record<string, unknown>
  scope?: AgentScope
}

export interface AgentActionServiceOptions {
  now?: () => number
}

interface ActionRow {
  id: string
  session_id: string | null
  message_id: string | null
  action_type: string
  target_json: string
  payload_json: string
  affected_count: number
  status: string
  result_json: string | null
  undo_payload_json: string | null
  expires_at: number | null
  confirmed_at: number | null
  executed_at: number | null
  created_at: number
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function uniqueIds(ids: string[] | undefined): string[] {
  const result: string[] = []
  for (const id of ids ?? []) {
    if (typeof id === 'string' && id.trim() && !result.includes(id)) result.push(id)
  }
  return result
}

export class AgentActionService {
  private readonly db: Database.Database
  private readonly query: QueryService
  private readonly ops: MailOpsService
  private readonly now: () => number

  constructor(db: Database.Database, query: QueryService, ops: MailOpsService, options: AgentActionServiceOptions = {}) {
    this.db = db
    this.query = query
    this.ops = ops
    this.now = options.now ?? Date.now
  }

  propose(input: ProposeActionInput): AgentActionDto {
    const actionType = input.actionType
    if (FORBIDDEN_ACTION_TYPES.has(actionType) || !ALLOWED_ACTION_TYPES.includes(actionType)) {
      throw new AgentActionError('FORBIDDEN_ACTION', '该动作不允许由 Agent 执行，发送与永久删除只能由用户手动完成')
    }
    const target = this.normalizeTarget(actionType, input.target)
    const messageIds = target.messageIds ?? []
    if (actionType !== 'create_todo' && messageIds.length === 0) {
      throw new AgentActionError('VALIDATION_ERROR', '该动作需要至少一封目标邮件')
    }
    if (actionType === 'create_todo' && (!target.todo || !target.todo.title.trim())) {
      throw new AgentActionError('VALIDATION_ERROR', '创建待办需要标题')
    }
    if (actionType === 'apply_label' || actionType === 'remove_label') {
      if (!target.labelName || target.labelName.trim().length === 0 || target.labelName.trim().length > 40) {
        throw new AgentActionError('VALIDATION_ERROR', '标签名称长度需为 1–40 个字符')
      }
    }
    const affectedCount = actionType === 'create_todo' ? 1 : messageIds.length
    if (affectedCount > MAX_ACTION_TARGETS) {
      throw new AgentActionError('TOO_MANY_TARGETS', `单次动作最多影响 ${MAX_ACTION_TARGETS} 封邮件，请缩小范围`)
    }
    const moveFolder = actionType === 'move_messages'
      ? (this.db.prepare('SELECT id, account_id FROM folders WHERE id = ?').get(target.folderId) as
          | { id: string; account_id: string }
          | undefined)
      : undefined
    if (actionType === 'move_messages' && !moveFolder) {
      throw new AgentActionError('VALIDATION_ERROR', '目标文件夹不存在')
    }
    if (messageIds.length > 0) {
      try {
        assertIdsInScope(this.db, input.scope, messageIds, { now: this.now() })
      } catch (error) {
        const code = error instanceof Error && 'code' in error ? String((error as { code: unknown }).code) : 'OUT_OF_SCOPE'
        throw new AgentActionError(code === 'NOT_FOUND' ? 'NOT_FOUND_TARGET' : 'OUT_OF_SCOPE', error instanceof Error ? error.message : '目标超出范围')
      }
    }
    if (actionType === 'move_messages' && moveFolder && messageIds.length > 0) {
      const accountRows = this.db
        .prepare(`SELECT DISTINCT account_id FROM messages WHERE id IN (${messageIds.map(() => '?').join(', ')})`)
        .all(...messageIds) as Array<{ account_id: string }>
      if (accountRows.some((row) => row.account_id !== moveFolder.account_id)) {
        throw new AgentActionError('VALIDATION_ERROR', '目标文件夹不属于目标邮件所在账号，无法跨账号移动')
      }
    }
    const preview = this.buildPreview(messageIds, input.scope)
    const accounts = this.accountsForMessages(messageIds)
    const riskHint = this.buildRiskHint(actionType, affectedCount)
    const id = `act_${randomUUID()}`
    const now = this.now()
    const expiresAt = now + ACTION_TTL_MS
    this.db
      .prepare(
        `INSERT INTO agent_actions(id, session_id, message_id, action_type, target_json, payload_json, affected_count, status, result_json, undo_payload_json, expires_at, confirmed_at, executed_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'proposed', NULL, NULL, ?, NULL, NULL, ?)`,
      )
      .run(
        id,
        input.sessionId ?? null,
        input.messageId ?? null,
        actionType,
        JSON.stringify(target),
        JSON.stringify(input.payload ?? {}),
        affectedCount,
        expiresAt,
        now,
      )
    return this.mapRow(this.getRow(id))
  }

  private normalizeTarget(actionType: AgentActionType, target: AgentActionTarget): AgentActionTarget {
    const messageIds = uniqueIds(target.messageIds)
    if (actionType === 'create_todo') {
      return {
        messageIds,
        todo: target.todo
          ? {
              title: target.todo.title.trim(),
              dueAt: target.todo.dueAt ?? null,
              priority: target.todo.priority ?? 'medium',
              note: target.todo.note,
            }
          : undefined,
      }
    }
    if (actionType === 'apply_label' || actionType === 'remove_label') {
      return { messageIds, labelName: (target.labelName ?? '').trim() }
    }
    if (actionType === 'move_messages') {
      return { messageIds, folderId: target.folderId }
    }
    if (actionType === 'mark_messages') {
      if (!target.flag || !['seen', 'unseen', 'flagged', 'unflagged'].includes(target.flag)) {
        throw new AgentActionError('VALIDATION_ERROR', '标记类型不合法')
      }
      return {
        messageIds,
        flag: target.flag,
        value: target.flag === 'seen' || target.flag === 'flagged',
      }
    }
    return { messageIds }
  }

  private buildPreview(messageIds: string[], scope?: AgentScope): AgentPreviewItem[] {
    if (messageIds.length === 0) return []
    const previewIds = messageIds.slice(0, 5)
    try {
      const cards = this.query.getMessageCards({ ids: previewIds, scope, limit: 5 }).data
      const byId = new Map(cards.map((card) => [card.id, card]))
      return previewIds
        .map((id) => byId.get(id))
        .filter((card): card is NonNullable<typeof card> => Boolean(card))
        .map((card) => ({
          id: card.id,
          subject: card.subject,
          from: card.from.name || card.from.email,
          sentAt: card.sentAt,
        }))
    } catch {
      const placeholders = previewIds.map(() => '?').join(', ')
      const rows = this.db
        .prepare(
          `SELECT m.id, m.subject, m.from_json, m.sent_at FROM messages m WHERE m.id IN (${placeholders}) ORDER BY m.sent_at DESC`,
        )
        .all(...previewIds) as Array<{ id: string; subject: string; from_json: string; sent_at: number }>
      return rows.map((row) => {
        const from = parseJson<Array<{ name?: string; email?: string }>>(row.from_json, [])[0]
        return {
          id: row.id,
          subject: row.subject,
          from: from?.name || from?.email || '未知发件人',
          sentAt: row.sent_at,
        }
      })
    }
  }

  private accountsForMessages(messageIds: string[]): AgentActionDto['accounts'] {
    if (messageIds.length === 0) return []
    const placeholders = messageIds.map(() => '?').join(', ')
    const rows = this.db
      .prepare(
        `SELECT DISTINCT a.id AS id, a.email AS email, COALESCE(a.display_name, a.email) AS displayName
           FROM messages m JOIN accounts a ON a.id = m.account_id
          WHERE m.id IN (${placeholders}) ORDER BY a.id ASC`,
      )
      .all(...messageIds) as Array<{ id: string; email: string; displayName: string }>
    return rows
  }

  private buildRiskHint(actionType: AgentActionType, count: number): string {
    switch (actionType) {
      case 'apply_label':
        return `将修改 ${count} 封邮件的标签，可在同步前撤销`
      case 'remove_label':
        return `将移除 ${count} 封邮件的指定标签`
      case 'move_messages':
        return `将把 ${count} 封邮件移动到目标文件夹，需要同步`
      case 'mark_messages':
        return `将修改 ${count} 封邮件的已读/星标状态`
      case 'delete_to_trash':
        return `将把 ${count} 封邮件移到已删除文件夹，不会永久删除`
      case 'create_todo':
        return '将在本机创建待办，不修改邮箱内容'
      default:
        return '该操作需要确认'
    }
  }

  private getRow(id: string): ActionRow {
    const row = this.db.prepare('SELECT * FROM agent_actions WHERE id = ?').get(id) as ActionRow | undefined
    if (!row) throw new AgentActionError('NOT_FOUND', '动作提案不存在')
    return row
  }

  private mapRow(row: ActionRow): AgentActionDto {
    const target = parseJson<AgentActionTarget>(row.target_json, {})
    const payload = parseJson<Record<string, unknown>>(row.payload_json, {})
    const result = parseJson<MailOpsResult | null>(row.result_json, null)
    const messageIds = target.messageIds ?? []
    return {
      id: row.id,
      sessionId: row.session_id,
      messageId: row.message_id,
      actionType: row.action_type as AgentActionType,
      target,
      payload,
      affectedCount: row.affected_count,
      status: row.status as AgentActionStatus,
      result,
      preview: this.buildPreview(messageIds, { messageIds }),
      accounts: this.accountsForMessages(messageIds),
      riskHint: this.buildRiskHint(row.action_type as AgentActionType, row.affected_count),
      expiresAt: row.expires_at ?? row.created_at + ACTION_TTL_MS,
      confirmedAt: row.confirmed_at,
      executedAt: row.executed_at,
      createdAt: row.created_at,
    }
  }

  get(actionId: string): AgentActionDto {
    return this.mapRow(this.getRow(actionId))
  }

  list(input: { sessionId?: string | null; limit?: number } = {}): AgentActionDto[] {
    const limit = Math.max(1, Math.min(input.limit ?? 100, 200))
    const rows = input.sessionId
      ? (this.db.prepare('SELECT * FROM agent_actions WHERE session_id = ? ORDER BY created_at DESC LIMIT ?').all(input.sessionId, limit) as ActionRow[])
      : (this.db.prepare('SELECT * FROM agent_actions ORDER BY created_at DESC LIMIT ?').all(limit) as ActionRow[])
    return rows.map((row) => this.mapRow(row))
  }

  cancel(actionId: string): AgentActionDto {
    const row = this.getRow(actionId)
    if (row.status !== 'proposed') {
      throw new AgentActionError('INVALID_STATE', `动作当前状态为 ${row.status}，无法取消`)
    }
    this.db.prepare("UPDATE agent_actions SET status = 'cancelled', confirmed_at = ? WHERE id = ?").run(this.now(), actionId)
    return this.get(actionId)
  }

  confirm(actionId: string): AgentActionDto {
    const row = this.getRow(actionId)
    if (row.status === 'proposed' && row.expires_at != null && row.expires_at <= this.now()) {
      this.db.prepare("UPDATE agent_actions SET status = 'expired' WHERE id = ?").run(actionId)
      throw new AgentActionError('ACTION_EXPIRED', '动作确认已过期，请重新发起')
    }
    if (row.status !== 'proposed') {
      throw new AgentActionError('INVALID_STATE', `动作当前状态为 ${row.status}，无法确认执行`)
    }
    const confirmedAt = this.now()
    this.db.prepare("UPDATE agent_actions SET status = 'confirmed', confirmed_at = ? WHERE id = ?").run(confirmedAt, actionId)
    const target = parseJson<AgentActionTarget>(row.target_json, {})
    let opsResult: MailOpsResult
    try {
      opsResult = this.executeAction(row.action_type as AgentActionType, target)
    } catch (error) {
      const message = error instanceof Error ? error.message : '执行失败'
      const failure: AgentActionFailure = { messageId: target.messageIds?.[0] ?? 'action', error: message }
      opsResult = { successCount: 0, failedCount: 1, failures: [failure] }
    }
    const status: AgentActionStatus =
      opsResult.failedCount === 0 ? 'executed' : opsResult.successCount > 0 ? 'partial_failed' : 'failed'
    const executedAt = this.now()
    this.db
      .prepare('UPDATE agent_actions SET status = ?, result_json = ?, executed_at = ? WHERE id = ?')
      .run(status, JSON.stringify(opsResult), executedAt, actionId)
    return this.get(actionId)
  }

  private executeAction(actionType: AgentActionType, target: AgentActionTarget): MailOpsResult {
    const messageIds = target.messageIds ?? []
    switch (actionType) {
      case 'apply_label':
        return this.ops.applyLabel(messageIds, target.labelName ?? '')
      case 'remove_label':
        return this.ops.removeLabel(messageIds, target.labelName ?? '')
      case 'move_messages':
        return this.ops.moveMessages(messageIds, target.folderId ?? '')
      case 'mark_messages':
        return this.ops.markMessages(messageIds, target.flag ?? 'seen')
      case 'delete_to_trash':
        return this.ops.deleteToTrash(messageIds)
      case 'create_todo':
        this.ops.createTodo(target)
        return { successCount: 1, failedCount: 0, failures: [] }
      default:
        throw new AgentActionError('FORBIDDEN_ACTION', '不允许的动作类型')
    }
  }

  retryFailed(actionId: string): AgentActionDto {
    const row = this.getRow(actionId)
    if (row.status !== 'partial_failed' && row.status !== 'failed') {
      throw new AgentActionError('INVALID_STATE', `动作当前状态为 ${row.status}，无需重试`)
    }
    const target = parseJson<AgentActionTarget>(row.target_json, {})
    const previous = parseJson<MailOpsResult | null>(row.result_json, null) ?? { successCount: 0, failedCount: 0, failures: [] }
    const failedIds = previous.failures.map((failure) => failure.messageId)
    let retried: MailOpsResult
    if (row.action_type === 'create_todo') {
      try {
        this.ops.createTodo(target)
        retried = { successCount: 1, failedCount: 0, failures: [] }
      } catch (error) {
        retried = {
          successCount: 0,
          failedCount: 1,
          failures: [{ messageId: target.messageIds?.[0] ?? 'action', error: error instanceof Error ? error.message : '执行失败' }],
        }
      }
    } else {
      const retryTarget: AgentActionTarget = { ...target, messageIds: failedIds }
      try {
        retried = this.executeAction(row.action_type as AgentActionType, retryTarget)
      } catch (error) {
        retried = {
          successCount: 0,
          failedCount: failedIds.length,
          failures: failedIds.map((messageId) => ({ messageId, error: error instanceof Error ? error.message : '执行失败' })),
        }
      }
    }
    const merged: MailOpsResult = {
      successCount: previous.successCount + retried.successCount,
      failedCount: retried.failedCount,
      failures: retried.failures,
    }
    const status: AgentActionStatus = merged.failedCount === 0 ? 'executed' : merged.successCount > 0 ? 'partial_failed' : 'failed'
    this.db
      .prepare('UPDATE agent_actions SET status = ?, result_json = ?, executed_at = ? WHERE id = ?')
      .run(status, JSON.stringify(merged), this.now(), actionId)
    return this.get(actionId)
  }

  expireStale(sessionId?: string | null): number {
    const now = this.now()
    if (sessionId) {
      return this.db
        .prepare("UPDATE agent_actions SET status = 'expired' WHERE status = 'proposed' AND expires_at IS NOT NULL AND expires_at <= ? AND session_id = ?")
        .run(now, sessionId).changes
    }
    return this.db
      .prepare("UPDATE agent_actions SET status = 'expired' WHERE status = 'proposed' AND expires_at IS NOT NULL AND expires_at <= ?")
      .run(now).changes
  }

  defaultScope(scope?: AgentScope): AgentScope {
    return scope ?? normalizeScope(undefined, { now: this.now() })
  }
}
