import { describe, expect, it } from 'vitest'
import { DEFAULT_REDACTION_RULES, mergeRules, redact, restore } from '../../src/main/services/ai/redaction'

describe('RedactionService', () => {
  it('替换手机号、身份证、银行卡、邮箱并生成映射', () => {
    const input = '联系人手机 13800138000，身份证 110101199001011234，卡号 6222020202020202020，邮箱 wang@client.cn'
    const result = redact(input)
    expect(result.text).toContain('【手机号_1】')
    expect(result.text).toContain('【身份证_1】')
    expect(result.text).toContain('【银行卡_1】')
    expect(result.text).toContain('【邮箱_1】')
    expect(result.text).not.toContain('13800138000')
    expect(result.text).not.toContain('wang@client.cn')
    expect(result.mapping).toHaveLength(4)
  })

  it('同值复用占位，不同值递增编号', () => {
    const input = '甲 13800138000 乙 13900139000，再次 13800138000'
    const result = redact(input)
    expect(result.text.split('【手机号_1】')).toHaveLength(3)
    expect(result.text).toContain('【手机号_2】')
    expect(result.text).not.toContain('13800138000')
  })

  it('restore 还原全部占位并报告无法还原的占位符', () => {
    const original = '电话 13800138000，邮箱 a@b.com'
    const { text, mapping } = redact(original)
    const restored = restore(`${text}，另有幻觉占位【手机号_9】`, mapping)
    expect(restored.text).toBe(`${original}，另有幻觉占位【手机号_9】`)
    expect(restored.unresolvedPlaceholders).toEqual(['【手机号_9】'])
  })

  it('不误伤日期与普通数字', () => {
    const input = '报价日期 2026-12-22，数量 3，订单 12345，比例 99.5%'
    const result = redact(input)
    expect(result.text).toBe(input)
    expect(result.mapping).toHaveLength(0)
  })

  it('自定义规则生效，非法正则按字面量回退不抛错', () => {
    const rules = mergeRules([
      { id: 'project', label: '项目代号', pattern: 'X-[0-9]{4}' },
      { id: 'broken', label: '坏规则', pattern: '[' },
    ])
    expect(() => redact('X-1234 [ 内容', rules)).not.toThrow()
    const custom = redact('X-1234 与 [', rules)
    expect(custom.text).toContain('【项目代号_1】')
    expect(custom.text).toContain('【坏规则_1】')
    expect(custom.mapping.find((entry) => entry.type === 'project')?.original).toBe('X-1234')
  })

  it('默认规则表覆盖四类敏感信息', () => {
    expect(DEFAULT_REDACTION_RULES.map((rule) => rule.id)).toEqual(['id_card', 'bank_card', 'phone', 'email'])
  })
})
