import { describe, expect, it } from 'vitest'
import {
  RULE_ACTION_LABELS,
  RULE_FIELD_LABELS,
  clampThreshold,
  createEmptyRuleForm,
  defaultOperatorForField,
  formatHitActions,
  formatRuleLastHit,
  formToRuleInput,
  moveRuleIds,
  operatorOptionsForField,
  ruleDtoToForm,
  runProgressText,
  runResultText,
  runStatusLabel,
  summarizeRuleActions,
  summarizeRuleConditions,
} from '../../src/renderer/lib/rulesView'
import type { RuleDto, RuleRunResult } from '../../src/shared/p6Contracts'

const now = new Date(2026, 11, 22, 12, 0, 0, 0).getTime()

const rule: RuleDto = {
  id: 'r1',
  name: '客户报价归类',
  accountId: 'a1',
  enabled: true,
  sortOrder: 1,
  matchMode: 'all',
  conditions: [
    { field: 'from', operator: 'contains', value: 'wang@' },
    { field: 'hasAttachment', operator: 'is', value: true },
    { field: 'sizeKb', operator: 'greater_than', value: 200 },
  ],
  actions: [
    { type: 'move_to', value: '归档' },
    { type: 'apply_label', value: '客户' },
    { type: 'mark_read' },
  ],
  stopProcessing: true,
  mailActionOnStopAi: true,
  hitCount: 3,
  lastHitAt: now - 3_600_000,
  createdAt: 1,
  updatedAt: 1,
}

describe('rulesView 表单映射与展示', () => {
  it('DTO 与编辑表单互转并保留中文标签映射', () => {
    const form = ruleDtoToForm(rule)
    expect(form).toMatchObject({
      id: 'r1',
      name: '客户报价归类',
      accountId: 'a1',
      enabled: true,
      matchMode: 'all',
      stopProcessing: true,
      mailActionOnStopAi: true,
      hitCount: 3,
      lastHitAt: rule.lastHitAt,
    })
    expect(form.conditions).toHaveLength(3)
    expect(form.conditions[1]).toMatchObject({ field: 'hasAttachment', operator: 'is', value: 'true' })
    expect(form.actions[2]).toMatchObject({ type: 'mark_read', value: '' })
    const input = formToRuleInput(form)
    expect(input).toMatchObject({
      name: '客户报价归类',
      accountId: 'a1',
      enabled: true,
      matchMode: 'all',
      stopProcessing: true,
      mailActionOnStopAi: true,
    })
    expect(input.conditions).toEqual([
      { field: 'from', operator: 'contains', value: 'wang@' },
      { field: 'hasAttachment', operator: 'is', value: true },
      { field: 'sizeKb', operator: 'greater_than', value: 200 },
    ])
    expect(input.actions).toEqual(rule.actions)
    expect(RULE_FIELD_LABELS.receivedAt).toBe('收件时间')
    expect(RULE_ACTION_LABELS.delete_to_trash).toBe('移到已删除')

    const empty = createEmptyRuleForm('a1')
    expect(empty).toMatchObject({ id: null, name: '', accountId: 'a1', enabled: true, matchMode: 'all' })
    expect(empty.conditions).toHaveLength(1)
    expect(empty.actions).toHaveLength(1)
  })

  it('条件与动作摘要、时间与执行结果显示', () => {
    expect(summarizeRuleConditions(rule)).toBe('发件人包含「wang@」 且 是否含附件是 且 邮件大小大于「200」')
    expect(summarizeRuleActions(rule.actions)).toBe('移动到「归档」 + 打标签「客户」 + 标记已读')
    expect(formatRuleLastHit(null, now)).toBe('—')
    expect(formatRuleLastHit(now - 3_600_000, now)).toBe('今天 11:00')
    expect(formatRuleLastHit(now - 86_400_000 - 3_600_000, now)).toBe('昨天 11:00')
    expect(formatRuleLastHit(now - 3 * 86_400_000, now)).toMatch(/^12-19 /)
    expect(
      formatHitActions([
        { type: 'move_to', ok: true, summary: '已移动 1 封邮件' },
        { type: 'apply_label', ok: false, error: '标签不存在' },
      ]),
    ).toBe('已移动 1 封邮件 + 打标签失败：标签不存在')
    expect(formatHitActions([])).toBe('无动作')
  })

  it('字段操作符选项与排序、进度和阈值边界', () => {
    expect(operatorOptionsForField('from').map((item) => item.value)).toEqual([
      'contains',
      'not_contains',
      'equals',
      'starts_with',
      'ends_with',
    ])
    expect(operatorOptionsForField('hasAttachment').map((item) => item.value)).toEqual(['is', 'is_not'])
    expect(operatorOptionsForField('receivedAt').map((item) => item.value)).toEqual([
      'before',
      'after',
      'within_days',
      'older_than_days',
    ])
    expect(operatorOptionsForField('sizeKb').map((item) => item.value)).toEqual(['equals', 'greater_than', 'less_than'])
    expect(defaultOperatorForField('sizeKb')).toBe('greater_than')
    expect(defaultOperatorForField('from')).toBe('contains')

    const rules = [rule, { ...rule, id: 'r2' }, { ...rule, id: 'r3' }]
    expect(moveRuleIds(rules, 'r1', 1)).toEqual(['r2', 'r1', 'r3'])
    expect(moveRuleIds(rules, 'r3', 1)).toBeNull()
    expect(moveRuleIds(rules, 'r1', -1)).toBeNull()
    expect(moveRuleIds(rules, 'missing', 1)).toBeNull()

    expect(runProgressText(null)).toBe('尚未开始')
    expect(runProgressText({ processed: 20, total: 100, matched: 5, skipped: 2, failed: 1 })).toBe(
      '已处理 20/100 封，命中 5，跳过 2，失败 1',
    )
    const result: RuleRunResult = {
      processed: 4,
      total: 4,
      matched: 3,
      skipped: 0,
      failed: 0,
      cancelled: false,
      hits: 3,
      failures: [],
    }
    expect(runResultText(result)).toBe('共处理 4 封，命中 3 封，跳过 0 封，失败 0 封')
    expect(runResultText({ ...result, cancelled: true })).toContain('已取消')
    expect(runStatusLabel({ running: false, cancelRequested: false })).toBe('空闲')
    expect(runStatusLabel({ running: true, cancelRequested: false })).toBe('运行中…')
    expect(runStatusLabel({ running: true, cancelRequested: true })).toBe('正在取消…')
    expect(clampThreshold(10)).toBe(30)
    expect(clampThreshold(120)).toBe(95)
    expect(clampThreshold(62)).toBe(62)
  })
})
