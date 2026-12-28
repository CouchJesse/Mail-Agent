import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import type {
  RuleActionResult,
  RuleActionType,
  RuleCondition,
  RuleDto,
  RuleExecutionResult,
  RuleHitDto,
  RuleMessage,
  RuleRunExistingInput,
  RuleRunPreview,
  RuleRunResult,
  RuleSaveInput,
} from '../../../shared/p6Contracts'
import type { MailOpsService } from '../agent/MailOpsService'
import { RULE_LIMITS, RuleError, evaluateRule, validateRuleInput } from './RuleEngine'

interface RuleRow {
  id: string
  account_id: string | null
  name: string
  enabled: number
  sort_order: number
  match_mode: string
  conditions_json: string
  actions_json: string
  stop_processing: number
  mail_action_on_stop_ai: number
  hit_count: number
  last_hit_at: number | null
  created_at: number
  updated_at: number
}

interface MessageRow {
  id: string
  account_id: string
  folder_id: string
  subject: string
  body_text: string | null
  snippet: string | null
  from_json: string
  to_json: string
  has_attachments: number
  size_bytes: number
  received_at: number
  sent_at: number
}

interface HitRow {
  id: string
  rule_id: string
  message_id: string
  actions_result_json: string
  hit_at: number
  created_at: number
  rule_name: string | null
  message_subject: string | null
}

export interface RuleServiceOptions {
  now?: () => number
  contactEmails?: () => Set<string>
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export class RuleService {
  private readonly db: Database.Database
  private readonly ops: MailOpsService
  private readonly now: () => number
  private readonly contactEmailsProvider?: () => Set<string>

  constructor(db: Database.Database, ops: MailOpsService, options: RuleServiceOptions = {}) {
    this.db = db
    this.ops = ops
    this.now = options.now ?? Date.now
    this.contactEmailsProvider = options.contactEmails
  }

  private mapRow(row: RuleRow): RuleDto {
    return {
      id: row.id,
      name: row.name,
      accountId: row.account_id,
      enabled: row.enabled === 1,
      sortOrder: row.sort_order,
      matchMode: row.match_mode === 'any' ? 'any' : 'all',
      conditions: parseJson<RuleCondition[]>(row.conditions_json, []),
      actions: parseJson<RuleDto['actions']>(row.actions_json, []),
      stopProcessing: row.stop_processing === 1,
      mailActionOnStopAi: row.mail_action_on_stop_ai === 1,
      hitCount: row.hit_count,
      lastHitAt: row.last_hit_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  private requireRow(ruleId: string): RuleRow {
    const row = this.db.prepare('SELECT * FROM rules WHERE id = ?').get(ruleId) as RuleRow | undefined
    if (!row) throw new RuleError('NOT_FOUND', '规则不存在或已删除')
    return row
  }

  private validate(input: RuleSaveInput, excludeId?: string): RuleSaveInput {
    const existing = this.db.prepare('SELECT id, name FROM rules').all() as Array<{ id: string; name: string }>
    const ruleCount = (this.db.prepare('SELECT COUNT(*) AS c FROM rules').get() as { c: number }).c
    const result = validateRuleInput(input, { existing, excludeId, ruleCount })
    if (!result.ok) throw new RuleError(result.code, result.message)
    if (result.value.accountId) {
      const account = this.db.prepare('SELECT id FROM accounts WHERE id = ?').get(result.value.accountId)
      if (!account) throw new RuleError('VALIDATION_ERROR', '规则指定的账号不存在')
    }
    return result.value
  }

  list(): RuleDto[] {
    const rows = this.db.prepare('SELECT * FROM rules ORDER BY sort_order ASC, created_at ASC, rowid ASC').all() as RuleRow[]
    return rows.map((row) => this.mapRow(row))
  }

  get(ruleId: string): RuleDto {
    return this.mapRow(this.requireRow(ruleId))
  }

  create(input: RuleSaveInput): RuleDto {
    const value = this.validate(input)
    const id = `rule_${randomUUID()}`
    const now = this.now()
    const maxOrder = (this.db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM rules').get() as { m: number }).m
    this.db
      .prepare(
        `INSERT INTO rules(id, account_id, name, enabled, sort_order, match_mode, conditions_json, actions_json,
          stop_processing, mail_action_on_stop_ai, hit_count, last_hit_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)`,
      )
      .run(
        id,
        value.accountId ?? null,
        value.name,
        value.enabled === false ? 0 : 1,
        maxOrder + 1,
        value.matchMode ?? 'all',
        JSON.stringify(value.conditions),
        JSON.stringify(value.actions),
        value.stopProcessing ? 1 : 0,
        value.mailActionOnStopAi ? 1 : 0,
        now,
        now,
      )
    return this.get(id)
  }

  update(ruleId: string, input: RuleSaveInput): RuleDto {
    this.requireRow(ruleId)
    const value = this.validate(input, ruleId)
    this.db
      .prepare(
        `UPDATE rules SET account_id = ?, name = ?, enabled = ?, match_mode = ?, conditions_json = ?, actions_json = ?,
          stop_processing = ?, mail_action_on_stop_ai = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        value.accountId ?? null,
        value.name,
        value.enabled === false ? 0 : 1,
        value.matchMode ?? 'all',
        JSON.stringify(value.conditions),
        JSON.stringify(value.actions),
        value.stopProcessing ? 1 : 0,
        value.mailActionOnStopAi ? 1 : 0,
        this.now(),
        ruleId,
      )
    return this.get(ruleId)
  }

  delete(ruleId: string): boolean {
    this.requireRow(ruleId)
    return this.db.prepare('DELETE FROM rules WHERE id = ?').run(ruleId).changes > 0
  }

  reorder(ruleIds: string[]): RuleDto[] {
    const existing = this.list()
    const existingIds = new Set(existing.map((rule) => rule.id))
    const unique = [...new Set(ruleIds)]
    if (unique.length !== existing.length || unique.some((id) => !existingIds.has(id))) {
      throw new RuleError('VALIDATION_ERROR', '规则排序列表与现有规则不一致')
    }
    const now = this.now()
    const update = this.db.prepare('UPDATE rules SET sort_order = ?, updated_at = ? WHERE id = ?')
    this.db.transaction(() => {
      unique.forEach((id, index) => update.run(index + 1, now, id))
    })()
    return this.list()
  }

  pruneHits(): number {
    const now = this.now()
    const cutoff = now - RULE_LIMITS.hitRetentionMs
    this.db.prepare('DELETE FROM rule_hits WHERE hit_at < ?').run(cutoff)
    const overflow = this.db
      .prepare(
        `DELETE FROM rule_hits WHERE id NOT IN (
           SELECT id FROM rule_hits ORDER BY hit_at DESC, rowid DESC LIMIT ?
         )`,
      )
      .run(RULE_LIMITS.maxHits)
    return overflow.changes
  }

  listHits(input: { ruleId: string; limit?: number }): RuleHitDto[] {
    const limit = Math.max(1, Math.min(input.limit ?? 100, 100))
    const rows = this.db
      .prepare(
        `SELECT h.*, r.name AS rule_name, m.subject AS message_subject
           FROM rule_hits h
           LEFT JOIN rules r ON r.id = h.rule_id
           LEFT JOIN messages m ON m.id = h.message_id
          WHERE h.rule_id = ?
          ORDER BY h.hit_at DESC, h.rowid DESC
          LIMIT ?`,
      )
      .all(input.ruleId, limit) as HitRow[]
    return rows.map((row) => ({
      id: row.id,
      ruleId: row.rule_id,
      ruleName: row.rule_name,
      ruleDeleted: row.rule_name === null,
      messageId: row.message_id,
      messageSubject: row.message_subject,
      actionsResult: parseJson<RuleActionResult[]>(row.actions_result_json, []),
      hitAt: row.hit_at,
    }))
  }

  clearHits(ruleId?: string): number {
    if (ruleId) return this.db.prepare('DELETE FROM rule_hits WHERE rule_id = ?').run(ruleId).changes
    return this.db.prepare('DELETE FROM rule_hits').run().changes
  }

  private loadMessage(messageId: string): RuleMessage | null {
    const row = this.db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId) as MessageRow | undefined
    if (!row) return null
    return {
      id: row.id,
      accountId: row.account_id,
      folderId: row.folder_id,
      subject: row.subject ?? '',
      bodyText: row.body_text ?? '',
      snippet: row.snippet ?? '',
      from: parseJson<RuleMessage['from']>(row.from_json, []),
      to: parseJson<RuleMessage['to']>(row.to_json, []),
      hasAttachments: row.has_attachments === 1,
      sizeBytes: row.size_bytes ?? 0,
      receivedAt: row.received_at || row.sent_at || 0,
    }
  }

  private loadContactEmails(): Set<string> {
    if (this.contactEmailsProvider) return this.contactEmailsProvider()
    try {
      const rows = this.db.prepare('SELECT emails_json FROM contacts').all() as Array<{ emails_json: string }>
      const emails = new Set<string>()
      for (const row of rows) {
        for (const item of parseJson<Array<{ email?: string } | string>>(row.emails_json, [])) {
          const email = typeof item === 'string' ? item : item?.email
          if (email) emails.add(email.trim().toLowerCase())
        }
      }
      return emails
    } catch {
      return new Set()
    }
  }

  private resolveFolderId(accountId: string, value: string, role?: string): string | null {
    const target = value.trim()
    const row = this.db
      .prepare(
        `SELECT id FROM folders
          WHERE account_id = ? AND (id = ? OR name = ? OR role = ?)
          ORDER BY CASE WHEN id = ? THEN 0 WHEN name = ? THEN 1 ELSE 2 END, created_at ASC
          LIMIT 1`,
      )
      .get(accountId, target, target, role ?? target, target, target) as { id: string } | undefined
    return row?.id ?? null
  }

  private executeAction(message: RuleMessage, action: { type: RuleActionType; value?: string }): RuleActionResult {
    const value = action.value?.trim() ?? ''
    switch (action.type) {
      case 'apply_label': {
        const result = this.ops.applyLabel([message.id], value)
        return {
          type: action.type,
          ok: result.successCount > 0 && result.failedCount === 0,
          affected: result.successCount,
          summary: `已添加标签「${value}」`,
          ...(result.failedCount > 0 ? { error: result.failures[0]?.error ?? '添加标签失败' } : {}),
        }
      }
      case 'remove_label': {
        const result = this.ops.removeLabel([message.id], value)
        return {
          type: action.type,
          ok: result.successCount > 0 && result.failedCount === 0,
          affected: result.successCount,
          summary: `已移除标签「${value}」`,
          ...(result.failedCount > 0 ? { error: result.failures[0]?.error ?? '移除标签失败' } : {}),
        }
      }
      case 'move_to':
      case 'copy_to':
      case 'mark_junk':
      case 'mark_not_junk': {
        const role = action.type === 'mark_junk' ? 'junk' : action.type === 'mark_not_junk' ? 'inbox' : undefined
        const targetValue = action.type === 'mark_junk' || action.type === 'mark_not_junk' ? role! : value
        const folderId = this.resolveFolderId(message.accountId, targetValue, role)
        if (!folderId) {
          return { type: action.type, ok: false, error: '目标文件夹不存在' }
        }
        if (action.type === 'copy_to') {
          return { type: action.type, ok: false, error: '复制到文件夹动作暂未启用' }
        }
        const result = this.ops.moveMessages([message.id], folderId)
        return {
          type: action.type,
          ok: result.successCount > 0 && result.failedCount === 0,
          affected: result.successCount,
          summary: `已移动 ${result.successCount} 封邮件`,
          ...(result.failedCount > 0 ? { error: result.failures[0]?.error ?? '移动失败' } : {}),
        }
      }
      case 'mark_read':
      case 'mark_unread': {
        const flag = action.type === 'mark_read' ? 'seen' : 'unseen'
        const result = this.ops.markMessages([message.id], flag)
        return {
          type: action.type,
          ok: result.successCount > 0 && result.failedCount === 0,
          affected: result.successCount,
          summary: action.type === 'mark_read' ? '已标记为已读' : '已标记为未读',
          ...(result.failedCount > 0 ? { error: result.failures[0]?.error ?? '标记失败' } : {}),
        }
      }
      case 'star':
      case 'unstar': {
        const flag = action.type === 'star' ? 'flagged' : 'unflagged'
        const result = this.ops.markMessages([message.id], flag)
        return {
          type: action.type,
          ok: result.successCount > 0 && result.failedCount === 0,
          affected: result.successCount,
          summary: action.type === 'star' ? '已加星标' : '已取消星标',
          ...(result.failedCount > 0 ? { error: result.failures[0]?.error ?? '标记失败' } : {}),
        }
      }
      case 'delete_to_trash': {
        const result = this.ops.deleteToTrash([message.id])
        return {
          type: action.type,
          ok: result.successCount > 0 && result.failedCount === 0,
          affected: result.successCount,
          summary: '已移到已删除文件夹',
          ...(result.failedCount > 0 ? { error: result.failures[0]?.error ?? '删除失败' } : {}),
        }
      }
      case 'stop_processing':
        return { type: action.type, ok: true, summary: '停止处理后续规则' }
      default:
        return { type: action.type, ok: false, error: '不支持的规则动作' }
    }
  }

  private hasHit(ruleId: string, messageId: string): boolean {
    return Boolean(this.db.prepare('SELECT 1 AS x FROM rule_hits WHERE rule_id = ? AND message_id = ?').get(ruleId, messageId))
  }

  private executeWithRules(message: RuleMessage, rules: RuleDto[], pruneAfter: boolean): RuleExecutionResult {
    const context = {
      accountId: message.accountId,
      contactEmails: this.loadContactEmails(),
      now: this.now(),
    }
    const matchedRuleIds: string[] = []
    const skippedRuleIds: string[] = []
    const actions: RuleActionResult[] = []
    const hitIds: string[] = []
    let stopped = false
    let aiSkipped = false
    const now = this.now()
    const insertHit = this.db.prepare(
      `INSERT INTO rule_hits(id, rule_id, message_id, actions_result_json, hit_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    const updateRuleHit = this.db.prepare(
      'UPDATE rules SET hit_count = hit_count + 1, last_hit_at = ?, updated_at = ? WHERE id = ?',
    )
    for (const rule of rules) {
      if (!rule.enabled) continue
      if (this.hasHit(rule.id, message.id)) {
        skippedRuleIds.push(rule.id)
        if (rule.stopProcessing) {
          stopped = true
          aiSkipped = !rule.mailActionOnStopAi
          break
        }
        continue
      }
      const evaluation = evaluateRule(rule, message, context)
      if (!evaluation.matched) continue
      matchedRuleIds.push(rule.id)
      const ruleActions: RuleActionResult[] = []
      for (const action of rule.actions) {
        const result = this.executeAction(message, action)
        ruleActions.push(result)
        actions.push(result)
        if (action.type === 'stop_processing') {
          stopped = true
          aiSkipped = !rule.mailActionOnStopAi
          break
        }
      }
      if (rule.stopProcessing) {
        stopped = true
        aiSkipped = !rule.mailActionOnStopAi
      }
      const hitId = `hit_${randomUUID()}`
      insertHit.run(hitId, rule.id, message.id, JSON.stringify(ruleActions), now, now)
      updateRuleHit.run(now, now, rule.id)
      hitIds.push(hitId)
      if (stopped) break
    }
    if (hitIds.length > 0) this.pruneHits()
    return { matchedRuleIds, skippedRuleIds, actions, hitIds, stopped, aiSkipped }
  }

  executeForMessage(messageId: string): RuleExecutionResult {
    const message = this.loadMessage(messageId)
    if (!message) {
      return { matchedRuleIds: [], skippedRuleIds: [], actions: [], hitIds: [], stopped: false, aiSkipped: false }
    }
    return this.executeWithRules(message, this.list(), true)
  }

  private loadCandidates(input: { accountId?: string | null; messageIds?: string[] }): RuleMessage[] {
    let rows: MessageRow[]
    if (input.messageIds && input.messageIds.length > 0) {
      const placeholders = input.messageIds.map(() => '?').join(', ')
      rows = this.db
        .prepare(`SELECT * FROM messages WHERE id IN (${placeholders}) ORDER BY received_at DESC, id ASC`)
        .all(...input.messageIds) as MessageRow[]
    } else if (input.accountId) {
      rows = this.db
        .prepare('SELECT * FROM messages WHERE account_id = ? ORDER BY received_at DESC, id ASC')
        .all(input.accountId) as MessageRow[]
    } else {
      rows = this.db.prepare('SELECT * FROM messages ORDER BY received_at DESC, id ASC').all() as MessageRow[]
    }
    return rows.map((row) => this.loadMessage(row.id)).filter((item): item is RuleMessage => Boolean(item))
  }

  private rulesForRun(input: { ruleIds?: string[] }): RuleDto[] {
    const all = this.list()
    if (input.ruleIds && input.ruleIds.length > 0) {
      const wanted = new Set(input.ruleIds)
      return all.filter((rule) => wanted.has(rule.id))
    }
    return all
  }

  previewExisting(input: { ruleIds?: string[]; accountId?: string | null; messageIds?: string[] }): RuleRunPreview {
    const messages = this.loadCandidates(input)
    const rules = this.rulesForRun(input)
    const context = { accountId: '', contactEmails: this.loadContactEmails(), now: this.now() }
    let matched = 0
    for (const message of messages) {
      const hit = rules.some(
        (rule) =>
          rule.enabled &&
          !this.hasHit(rule.id, message.id) &&
          evaluateRule(rule, message, context).matched,
      )
      if (hit) matched += 1
    }
    return { total: messages.length, matched }
  }

  async runExisting(input: RuleRunExistingInput): Promise<RuleRunResult> {
    const messages = this.loadCandidates(input)
    const rules = this.rulesForRun(input)
    const batchSize = Math.max(1, Math.min(input.batchSize ?? 100, 500))
    const total = messages.length
    let processed = 0
    let matched = 0
    let skipped = 0
    let failed = 0
    let hits = 0
    let cancelled = false
    const failures: RuleRunResult['failures'] = []
    const report = () => {
      input.onProgress?.({ processed, total, matched, skipped, failed })
    }
    for (let index = 0; index < messages.length; index += 1) {
      if (input.signal?.aborted) {
        cancelled = true
        break
      }
      const message = messages[index]
      try {
        const result = this.executeWithRules(message, rules, false)
        if (result.matchedRuleIds.length > 0) matched += 1
        else if (result.skippedRuleIds.length > 0) skipped += 1
        hits += result.hitIds.length
        const failedActions = result.actions.filter((action) => !action.ok)
        if (failedActions.length > 0) {
          failed += 1
          failures.push({
            messageId: message.id,
            ruleId: result.matchedRuleIds[0],
            error: failedActions.map((action) => action.error ?? action.type).join('；'),
          })
        }
      } catch (error) {
        failed += 1
        failures.push({ messageId: message.id, error: error instanceof Error ? error.message : '规则执行失败' })
      }
      processed += 1
      report()
      if ((index + 1) % batchSize === 0) {
        await new Promise<void>((resolve) => setImmediate(resolve))
      }
    }
    if (hits > 0) this.pruneHits()
    if (cancelled) report()
    return { processed, total, matched, skipped, failed, cancelled, hits, failures }
  }
}
