import type {
  RuleAction,
  RuleActionType,
  RuleCondition,
  RuleConditionField,
  RuleConditionOperator,
  RuleDto,
  RuleEvaluationContext,
  RuleEvaluationResult,
  RuleMatchMode,
  RuleMessage,
  RuleSaveInput,
} from '../../../shared/p6Contracts'

export type RuleErrorCode = 'VALIDATION_ERROR' | 'NOT_FOUND' | 'LIMIT_EXCEEDED' | 'DUPLICATE_NAME'

export class RuleError extends Error {
  readonly code: RuleErrorCode

  constructor(code: RuleErrorCode, message: string) {
    super(message)
    this.name = 'RuleError'
    this.code = code
  }
}

export const RULE_LIMITS = {
  nameMin: 1,
  nameMax: 30,
  maxConditions: 10,
  maxActions: 10,
  maxRules: 200,
  maxHits: 1000,
  hitRetentionMs: 90 * 24 * 60 * 60 * 1000,
} as const

const STRING_FIELDS: RuleConditionField[] = ['from', 'to', 'subject', 'body']
const BOOLEAN_FIELDS: RuleConditionField[] = ['hasAttachment', 'fromContact']
const NUMBER_FIELDS: RuleConditionField[] = ['sizeKb']
const TIME_FIELDS: RuleConditionField[] = ['receivedAt']

const FIELD_OPERATORS: Record<RuleConditionField, RuleConditionOperator[]> = {
  from: ['contains', 'not_contains', 'equals', 'starts_with', 'ends_with'],
  to: ['contains', 'not_contains', 'equals', 'starts_with', 'ends_with'],
  subject: ['contains', 'not_contains', 'equals', 'starts_with', 'ends_with'],
  body: ['contains', 'not_contains', 'equals', 'starts_with', 'ends_with'],
  hasAttachment: ['is', 'is_not', 'equals', 'not_equals'],
  fromContact: ['is', 'is_not', 'equals', 'not_equals'],
  sizeKb: ['equals', 'greater_than', 'less_than', 'not_equals'],
  receivedAt: ['before', 'after', 'within_days', 'older_than_days'],
}

export const RULE_ACTION_TYPES: RuleActionType[] = [
  'move_to',
  'copy_to',
  'apply_label',
  'remove_label',
  'mark_read',
  'mark_unread',
  'star',
  'unstar',
  'mark_junk',
  'mark_not_junk',
  'delete_to_trash',
  'stop_processing',
]

const ACTIONS_REQUIRING_VALUE: RuleActionType[] = ['move_to', 'copy_to', 'apply_label', 'remove_label']

export interface ValidateRuleOptions {
  existing?: Array<{ id: string; name: string }>
  excludeId?: string
  ruleCount?: number
}

export type RuleValidationResult =
  | { ok: true; value: RuleSaveInput }
  | { ok: false; code: 'VALIDATION_ERROR' | 'DUPLICATE_NAME' | 'LIMIT_EXCEEDED'; message: string }

function isBooleanField(field: RuleConditionField): boolean {
  return BOOLEAN_FIELDS.includes(field)
}

function parseBoolean(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase()
    if (['true', '1', 'yes', '是'].includes(lower)) return true
    if (['false', '0', 'no', '否'].includes(lower)) return false
  }
  if (typeof value === 'number') return value !== 0
  return null
}

function parseNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.trim())
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function parseTimeValue(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const trimmed = value.trim()
    const date = Date.parse(trimmed)
    if (Number.isFinite(date)) return date
    const numeric = Number(trimmed)
    if (Number.isFinite(numeric)) return numeric
  }
  return null
}

export function validateRuleInput(input: RuleSaveInput, options: ValidateRuleOptions = {}): RuleValidationResult {
  const name = typeof input?.name === 'string' ? input.name.trim() : ''
  if (name.length < RULE_LIMITS.nameMin || name.length > RULE_LIMITS.nameMax) {
    return { ok: false, code: 'VALIDATION_ERROR', message: '规则名称长度需为 1–30 个字符' }
  }
  if ((options.ruleCount ?? 0) >= RULE_LIMITS.maxRules) {
    return { ok: false, code: 'LIMIT_EXCEEDED', message: `规则数量已达上限 ${RULE_LIMITS.maxRules} 条` }
  }
  const duplicate = (options.existing ?? []).find(
    (rule) => rule.id !== options.excludeId && rule.name.trim().toLowerCase() === name.toLowerCase(),
  )
  if (duplicate) return { ok: false, code: 'DUPLICATE_NAME', message: `规则名称「${name}」已存在` }

  const matchMode: RuleMatchMode = input.matchMode === 'any' ? 'any' : 'all'
  const conditions = Array.isArray(input.conditions) ? input.conditions : []
  if (conditions.length < 1 || conditions.length > RULE_LIMITS.maxConditions) {
    return { ok: false, code: 'VALIDATION_ERROR', message: `单条规则条件数量需为 1–${RULE_LIMITS.maxConditions} 个` }
  }
  const normalizedConditions: RuleCondition[] = []
  for (let index = 0; index < conditions.length; index += 1) {
    const condition = conditions[index]
    const field = condition?.field as RuleConditionField
    if (!FIELD_OPERATORS[field]) {
      return { ok: false, code: 'VALIDATION_ERROR', message: `第 ${index + 1} 个条件字段不合法` }
    }
    const operator = condition?.operator as RuleConditionOperator
    if (!FIELD_OPERATORS[field].includes(operator)) {
      return { ok: false, code: 'VALIDATION_ERROR', message: `第 ${index + 1} 个条件操作符不适用于该字段` }
    }
    if (STRING_FIELDS.includes(field)) {
      const value = typeof condition.value === 'string' ? condition.value.trim() : String(condition.value ?? '').trim()
      if (!value) return { ok: false, code: 'VALIDATION_ERROR', message: `第 ${index + 1} 个条件缺少比较值` }
      normalizedConditions.push({ field, operator, value })
    } else if (isBooleanField(field)) {
      const value = parseBoolean(condition.value)
      if (value == null) return { ok: false, code: 'VALIDATION_ERROR', message: `第 ${index + 1} 个条件需要“是/否”值` }
      normalizedConditions.push({ field, operator, value })
    } else if (NUMBER_FIELDS.includes(field)) {
      const value = parseNumber(condition.value)
      if (value == null || value < 0) {
        return { ok: false, code: 'VALIDATION_ERROR', message: `第 ${index + 1} 个条件需要非负数字` }
      }
      normalizedConditions.push({ field, operator, value })
    } else if (TIME_FIELDS.includes(field)) {
      if (operator === 'within_days' || operator === 'older_than_days') {
        const value = parseNumber(condition.value)
        if (value == null || value <= 0) {
          return { ok: false, code: 'VALIDATION_ERROR', message: `第 ${index + 1} 个条件需要大于 0 的天数` }
        }
        normalizedConditions.push({ field, operator, value })
      } else {
        const value = parseTimeValue(condition.value)
        if (value == null) {
          return { ok: false, code: 'VALIDATION_ERROR', message: `第 ${index + 1} 个条件时间格式不合法` }
        }
        normalizedConditions.push({ field, operator, value })
      }
    }
  }

  if (matchMode === 'all') {
    const equalityByField = new Map<string, Set<string>>()
    for (const condition of normalizedConditions) {
      if (condition.operator !== 'equals' && condition.operator !== 'is') continue
      const key = condition.field
      const valueKey = String(condition.value).trim().toLowerCase()
      const values = equalityByField.get(key) ?? new Set<string>()
      values.add(valueKey)
      equalityByField.set(key, values)
      if (values.size > 1) {
        return { ok: false, code: 'VALIDATION_ERROR', message: '同一字段存在互斥的等于条件，条件不可能同时满足' }
      }
    }
    for (const condition of normalizedConditions) {
      if (condition.operator !== 'contains') continue
      const conflicting = normalizedConditions.some(
        (other) =>
          other.field === condition.field &&
          other.operator === 'not_contains' &&
          String(other.value).trim().toLowerCase() === String(condition.value).trim().toLowerCase(),
      )
      if (conflicting) {
        return { ok: false, code: 'VALIDATION_ERROR', message: '同一条件同时要求包含与不包含，条件不可能同时满足' }
      }
    }
  }

  const actions = Array.isArray(input.actions) ? input.actions : []
  if (actions.length < 1 || actions.length > RULE_LIMITS.maxActions) {
    return { ok: false, code: 'VALIDATION_ERROR', message: `单条规则动作数量需为 1–${RULE_LIMITS.maxActions} 个` }
  }
  const normalizedActions: RuleAction[] = []
  for (let index = 0; index < actions.length; index += 1) {
    const action = actions[index]
    if (!RULE_ACTION_TYPES.includes(action?.type)) {
      return { ok: false, code: 'VALIDATION_ERROR', message: `第 ${index + 1} 个动作类型不合法` }
    }
    const value = typeof action.value === 'string' ? action.value.trim() : action.value == null ? undefined : String(action.value)
    if (ACTIONS_REQUIRING_VALUE.includes(action.type) && !value) {
      return { ok: false, code: 'VALIDATION_ERROR', message: `第 ${index + 1} 个动作缺少目标文件夹或标签` }
    }
    normalizedActions.push({ type: action.type, ...(value ? { value } : {}) })
  }

  return {
    ok: true,
    value: {
      name,
      accountId: input.accountId?.trim() || null,
      enabled: input.enabled !== false,
      matchMode,
      conditions: normalizedConditions,
      actions: normalizedActions,
      stopProcessing: input.stopProcessing === true || normalizedActions.some((action) => action.type === 'stop_processing'),
      mailActionOnStopAi: input.mailActionOnStopAi === true,
    },
  }
}

function addressStrings(addresses: RuleMessage['from']): string[] {
  const result: string[] = []
  for (const address of addresses ?? []) {
    if (address.name) result.push(address.name)
    if (address.email) result.push(address.email)
  }
  return result
}

function matchString(candidates: string[], operator: RuleConditionOperator, target: string): boolean {
  const needle = target.trim().toLowerCase()
  const values = candidates.map((item) => item.toLowerCase())
  switch (operator) {
    case 'contains':
      return values.some((item) => item.includes(needle))
    case 'not_contains':
      return values.every((item) => !item.includes(needle))
    case 'equals':
      return values.some((item) => item === needle || item.trim() === needle)
    case 'not_equals':
      return values.every((item) => item !== needle)
    case 'starts_with':
      return values.some((item) => item.startsWith(needle))
    case 'ends_with':
      return values.some((item) => item.endsWith(needle))
    default:
      return false
  }
}

function evaluateCondition(condition: RuleCondition, message: RuleMessage, context: RuleEvaluationContext): boolean {
  switch (condition.field) {
    case 'from':
    case 'to':
    case 'subject':
    case 'body': {
      const candidates =
        condition.field === 'from'
          ? addressStrings(message.from)
          : condition.field === 'to'
            ? addressStrings(message.to)
            : condition.field === 'subject'
              ? [message.subject ?? '']
              : [message.bodyText ?? message.snippet ?? '']
      return matchString(candidates, condition.operator, String(condition.value ?? ''))
    }
    case 'hasAttachment': {
      const expected = parseBoolean(condition.value) ?? false
      const actual = message.hasAttachments
      return condition.operator === 'is_not' || condition.operator === 'not_equals' ? actual !== expected : actual === expected
    }
    case 'fromContact': {
      const expected = parseBoolean(condition.value) ?? false
      const actual = message.from.some((address) => context.contactEmails.has((address.email ?? '').trim().toLowerCase()))
      return condition.operator === 'is_not' || condition.operator === 'not_equals' ? actual !== expected : actual === expected
    }
    case 'sizeKb': {
      const actual = (message.sizeBytes ?? 0) / 1024
      const target = Number(condition.value)
      switch (condition.operator) {
        case 'greater_than':
          return actual > target
        case 'less_than':
          return actual < target
        case 'equals':
          return actual === target
        case 'not_equals':
          return actual !== target
        default:
          return false
      }
    }
    case 'receivedAt': {
      const receivedAt = message.receivedAt
      const target = Number(condition.value)
      switch (condition.operator) {
        case 'before':
          return receivedAt < target
        case 'after':
          return receivedAt > target
        case 'within_days':
          return context.now - receivedAt <= target * 24 * 60 * 60 * 1000
        case 'older_than_days':
          return context.now - receivedAt > target * 24 * 60 * 60 * 1000
        default:
          return false
      }
    }
    default:
      return false
  }
}

export function evaluateRule(rule: RuleDto, message: RuleMessage, context: RuleEvaluationContext): RuleEvaluationResult {
  if (rule.accountId && rule.accountId !== message.accountId) {
    return { matched: false, conditionResults: rule.conditions.map(() => false) }
  }
  const conditionResults = rule.conditions.map((condition) => evaluateCondition(condition, message, context))
  const matched =
    conditionResults.length > 0 &&
    (rule.matchMode === 'any' ? conditionResults.some(Boolean) : conditionResults.every(Boolean))
  return { matched, conditionResults }
}
