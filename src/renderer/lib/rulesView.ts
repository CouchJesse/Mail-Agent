import type {
  RuleAction,
  RuleActionResult,
  RuleActionType,
  RuleCondition,
  RuleConditionField,
  RuleConditionOperator,
  RuleDto,
  RuleRunProgress,
  RuleRunResult,
  RuleSaveInput,
} from '../../shared/p6Contracts'

export const RULE_FIELD_LABELS: Record<RuleConditionField, string> = {
  from: '发件人',
  to: '收件人',
  subject: '主题',
  body: '正文',
  hasAttachment: '是否含附件',
  sizeKb: '邮件大小',
  receivedAt: '收件时间',
  fromContact: '是否来自通讯录',
}

export const RULE_OPERATOR_LABELS: Record<RuleConditionOperator, string> = {
  contains: '包含',
  not_contains: '不包含',
  equals: '等于',
  not_equals: '不等于',
  starts_with: '开头是',
  ends_with: '结尾是',
  is: '是',
  is_not: '不是',
  greater_than: '大于',
  less_than: '小于',
  before: '早于',
  after: '晚于',
  within_days: '天数内',
  older_than_days: '超过天数',
}

export const RULE_ACTION_LABELS: Record<RuleActionType, string> = {
  move_to: '移动到',
  copy_to: '复制到',
  apply_label: '打标签',
  remove_label: '移除标签',
  mark_read: '标记已读',
  mark_unread: '标记为未读',
  star: '加星标',
  unstar: '取消星标',
  mark_junk: '标记为垃圾邮件',
  mark_not_junk: '标记为非垃圾邮件',
  delete_to_trash: '移到已删除',
  stop_processing: '停止处理后续规则',
}

export const RULE_ACCOUNT_ALL = '全部账号'
export const DEFAULT_AI_THRESHOLD = 60

const OPERATORS_BY_FIELD: Record<RuleConditionField, RuleConditionOperator[]> = {
  from: ['contains', 'not_contains', 'equals', 'starts_with', 'ends_with'],
  to: ['contains', 'not_contains', 'equals', 'starts_with', 'ends_with'],
  subject: ['contains', 'not_contains', 'equals', 'starts_with', 'ends_with'],
  body: ['contains', 'not_contains', 'equals', 'starts_with', 'ends_with'],
  hasAttachment: ['is', 'is_not'],
  fromContact: ['is', 'is_not'],
  sizeKb: ['equals', 'greater_than', 'less_than'],
  receivedAt: ['before', 'after', 'within_days', 'older_than_days'],
}

export interface RuleConditionFormRow {
  key: string
  field: RuleConditionField
  operator: RuleConditionOperator
  value: string
}

export interface RuleActionFormRow {
  key: string
  type: RuleActionType
  value: string
}

export interface RuleFormState {
  id: string | null
  name: string
  accountId: string | null
  enabled: boolean
  matchMode: 'all' | 'any'
  conditions: RuleConditionFormRow[]
  actions: RuleActionFormRow[]
  stopProcessing: boolean
  mailActionOnStopAi: boolean
  hitCount: number
  lastHitAt: number | null
}

let keySeed = 0
function nextKey(prefix: string): string {
  keySeed += 1
  return `${prefix}-${keySeed}`
}

export function operatorOptionsForField(field: RuleConditionField): Array<{ value: RuleConditionOperator; label: string }> {
  return OPERATORS_BY_FIELD[field].map((value) => ({ value, label: RULE_OPERATOR_LABELS[value] }))
}

const DEFAULT_OPERATORS_BY_FIELD: Record<RuleConditionField, RuleConditionOperator> = {
  from: 'contains',
  to: 'contains',
  subject: 'contains',
  body: 'contains',
  hasAttachment: 'is',
  fromContact: 'is',
  sizeKb: 'greater_than',
  receivedAt: 'after',
}

export function defaultOperatorForField(field: RuleConditionField): RuleConditionOperator {
  return DEFAULT_OPERATORS_BY_FIELD[field]
}

export function clampThreshold(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_AI_THRESHOLD
  return Math.min(95, Math.max(30, Math.round(value)))
}

export function createEmptyRuleForm(accountId: string | null = null): RuleFormState {
  return {
    id: null,
    name: '',
    accountId,
    enabled: true,
    matchMode: 'all',
    conditions: [{ key: nextKey('c'), field: 'from', operator: 'contains', value: '' }],
    actions: [{ key: nextKey('a'), type: 'move_to', value: '' }],
    stopProcessing: false,
    mailActionOnStopAi: false,
    hitCount: 0,
    lastHitAt: null,
  }
}

export function ruleDtoToForm(rule: RuleDto): RuleFormState {
  return {
    id: rule.id,
    name: rule.name,
    accountId: rule.accountId,
    enabled: rule.enabled,
    matchMode: rule.matchMode,
    conditions: rule.conditions.map((condition) => ({
      key: nextKey('c'),
      field: condition.field,
      operator: condition.operator,
      value: String(condition.value ?? ''),
    })),
    actions: rule.actions.map((action) => ({
      key: nextKey('a'),
      type: action.type,
      value: action.value ?? '',
    })),
    stopProcessing: rule.stopProcessing,
    mailActionOnStopAi: rule.mailActionOnStopAi,
    hitCount: rule.hitCount,
    lastHitAt: rule.lastHitAt,
  }
}

function formValueToConditionValue(field: RuleConditionField, raw: string): string | number | boolean {
  if (field === 'hasAttachment' || field === 'fromContact') return raw === 'true'
  if (field === 'sizeKb' || field === 'receivedAt') {
    const numeric = Number(raw)
    return raw.trim() !== '' && Number.isFinite(numeric) ? numeric : raw.trim()
  }
  return raw
}

export function formToRuleInput(form: RuleFormState): RuleSaveInput {
  const conditions: RuleCondition[] = form.conditions.map((row) => ({
    field: row.field,
    operator: row.operator,
    value: formValueToConditionValue(row.field, row.value),
  }))
  const actions: RuleAction[] = form.actions.map((row) => ({
    type: row.type,
    ...(row.value.trim() ? { value: row.value.trim() } : {}),
  }))
  return {
    name: form.name.trim(),
    accountId: form.accountId,
    enabled: form.enabled,
    matchMode: form.matchMode,
    conditions,
    actions,
    stopProcessing: form.stopProcessing,
    mailActionOnStopAi: form.mailActionOnStopAi,
  }
}

function formatConditionValue(condition: RuleCondition): string {
  if (typeof condition.value === 'boolean') return condition.value ? '是' : '否'
  return String(condition.value)
}

export function summarizeRuleConditions(rule: Pick<RuleDto, 'conditions' | 'matchMode'>): string {
  return rule.conditions
    .map((condition) => {
      const fieldLabel = RULE_FIELD_LABELS[condition.field] ?? condition.field
      const operatorLabel = RULE_OPERATOR_LABELS[condition.operator] ?? condition.operator
      if (typeof condition.value === 'boolean') return `${fieldLabel}${operatorLabel}`
      const value = formatConditionValue(condition)
      return `${fieldLabel}${operatorLabel}${value ? `「${value}」` : ''}`
    })
    .join(rule.matchMode === 'all' ? ' 且 ' : ' 或 ')
}

export function summarizeRuleActions(actions: RuleAction[]): string {
  return actions
    .map((action) => `${RULE_ACTION_LABELS[action.type] ?? action.type}${action.value ? `「${action.value}」` : ''}`)
    .join(' + ')
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

export function formatRuleLastHit(timestamp: number | null, now: number): string {
  if (timestamp == null) return '—'
  const date = new Date(timestamp)
  const current = new Date(now)
  const sameDay =
    date.getFullYear() === current.getFullYear() &&
    date.getMonth() === current.getMonth() &&
    date.getDate() === current.getDate()
  const yesterday = new Date(current.getFullYear(), current.getMonth(), current.getDate() - 1)
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate()
  const time = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
  if (sameDay) return `今天 ${time}`
  if (isYesterday) return `昨天 ${time}`
  return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${time}`
}

export function formatHitActions(results: RuleActionResult[]): string {
  if (results.length === 0) return '无动作'
  return results
    .map((result) => {
      if (result.ok) return result.summary ?? RULE_ACTION_LABELS[result.type] ?? result.type
      return `${RULE_ACTION_LABELS[result.type] ?? result.type}失败：${result.error ?? '未知错误'}`
    })
    .join(' + ')
}

export function moveRuleIds(rules: Array<{ id: string }>, ruleId: string, direction: -1 | 1): string[] | null {
  const index = rules.findIndex((rule) => rule.id === ruleId)
  const target = index + direction
  if (index < 0 || target < 0 || target >= rules.length) return null
  const ids = rules.map((rule) => rule.id)
  const [item] = ids.splice(index, 1)
  ids.splice(target, 0, item)
  return ids
}

export function runProgressText(progress: RuleRunProgress | null): string {
  if (!progress) return '尚未开始'
  return `已处理 ${progress.processed}/${progress.total} 封，命中 ${progress.matched}，跳过 ${progress.skipped}，失败 ${progress.failed}`
}

export function runResultText(result: RuleRunResult): string {
  const suffix = result.cancelled ? '（已取消）' : ''
  return `共处理 ${result.processed} 封，命中 ${result.matched} 封，跳过 ${result.skipped} 封，失败 ${result.failed} 封${suffix}`
}

export function runStatusLabel(input: { running: boolean; cancelRequested: boolean }): string {
  if (input.cancelRequested) return '正在取消…'
  if (input.running) return '运行中…'
  return '空闲'
}

export function parseAiThreshold(value: unknown): number {
  const numeric = typeof value === 'number' ? value : Number(value)
  return clampThreshold(Number.isFinite(numeric) ? numeric : DEFAULT_AI_THRESHOLD)
}
