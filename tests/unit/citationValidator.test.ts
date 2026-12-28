import { describe, expect, it } from 'vitest'
import {
  NO_BASIS_TEXT,
  buildCitationRegistry,
  collectCitationSources,
  formatCitationList,
  mergeCitationRegistries,
  stripInvalidCitations,
  validateCitations,
  validateStructuredText,
  type CitationSource,
} from '../../src/main/services/agent/CitationValidator'

const source = (id: string, subject: string, from = '王敏'): CitationSource => ({
  id,
  subject,
  from,
  sentAt: 1_700_000_000_000,
})

describe('CitationValidator 注册表与来源收集', () => {
  it('从嵌套工具结果收集邮件来源并按首次出现稳定编号去重', () => {
    const toolResult = {
      ok: true,
      data: {
        data: [
          { id: 'm1', subject: '报价单', from: { name: '王敏', email: 'wang@client.cn' }, sentAt: 3, snippet: '总价' },
          { id: 'm2', subject: '合同', from: { name: '李强', email: 'li@client.cn' }, sentAt: 2 },
        ],
        citations: [{ n: 1, messageId: 'm1', subject: '报价单', from: '王敏', sentAt: 3 }],
      },
    }
    const collected = collectCitationSources(toolResult)
    expect(collected.map((item) => item.id)).toContain('m1')
    expect(collected.map((item) => item.id)).toContain('m2')
    const registry = buildCitationRegistry([toolResult])
    expect(registry.sources.map((item) => item.id)).toEqual(['m1', 'm2'])
    expect(registry.byId.get('m1')?.n).toBe(1)
    expect(registry.byId.get('m2')?.n).toBe(2)
    expect(registry.byId.get('m1')?.subject).toBe('报价单')
    expect(registry.numberById.get('m2')).toBe(2)
  })

  it('同 ID 重复来源不重复编号，附件对象不产生虚假来源', () => {
    const registry = buildCitationRegistry([
      source('m1', '报价单'),
      { attachmentId: 'att1', messageId: 'm2', filename: 'a.txt', textStatus: 'done' },
      source('m1', '报价单 12 月'),
      { id: 'm2', subject: '合同', from: { name: '李强', email: 'li@client.cn' }, sentAt: 2 },
    ])
    expect(registry.sources).toHaveLength(2)
    expect(registry.sources[0].subject).toBe('报价单 12 月')
    expect(registry.byId.get('m2')?.from).toBe('李强')
    expect(registry.byId.has('m1')).toBe(true)
    const merged = mergeCitationRegistries([buildCitationRegistry([source('m1', 'A')]), buildCitationRegistry([source('m2', 'B')])])
    expect(merged.sources.map((item) => item.id)).toEqual(['m1', 'm2'])
  })
})

describe('CitationValidator 文本校验', () => {
  const registry = buildCitationRegistry([source('m1', '报价单'), source('m2', '合同')])

  it('合法编号保留并映射，同一邮件重复引用保持同一编号', () => {
    const res = validateCitations('根据 [1]，报价有效。\n再次确认 [1] 与 [2]。', registry)
    expect(res.text).toBe('根据 [1]，报价有效。\n再次确认 [1] 与 [2]。')
    expect(res.citations.map((item) => item.n)).toEqual([1, 2])
    expect(res.citations.map((item) => item.messageId)).toEqual(['m1', 'm2'])
    expect(res.removed).toEqual([])
  })

  it('不存在的编号被剔除，仅含非法引用的段落改写为未找到相关依据', () => {
    const res = validateCitations('报价为 100 元 [99]。', registry)
    expect(res.text).toBe(NO_BASIS_TEXT)
    expect(res.citations).toEqual([])
    expect(res.removed).toEqual([99])
    const mixed = validateCitations('根据 [1]，报价 100 元 [99]。', registry)
    expect(mixed.text).toContain('[1]')
    expect(mixed.text).not.toContain('[99]')
    expect(mixed.citations.map((item) => item.n)).toEqual([1])
    expect(mixed.removed).toEqual([99])
    const multiLine = validateCitations('第一段 [7]\n第二段 [2]', registry)
    expect(multiLine.text.split('\n')[0]).toBe(NO_BASIS_TEXT)
    expect(multiLine.text.split('\n')[1]).toBe('第二段 [2]')
  })

  it('兼容全角括号与空格编号并归一化为 [n]', () => {
    const res = validateCitations('【1】 与 ［2］ 与 [ 1 ] 与 [1，2]', registry)
    expect(res.text).toBe('[1] 与 [2] 与 [1] 与 [1][2]')
    expect(res.citations.map((item) => item.n)).toEqual([1, 2])
    expect(res.removed).toEqual([])
  })

  it('无引用标记的普通对话文本不被改写', () => {
    const res = validateCitations('好的，我来帮你整理。', registry)
    expect(res.text).toBe('好的，我来帮你整理。')
    expect(res.citations).toEqual([])
    expect(res.removed).toEqual([])
  })

  it('重复校验幂等，strip/structured/formatCitationList 正常工作', () => {
    const first = validateStructuredText('第一段 [1]\n无依据 [88]', registry)
    expect(first.text).toContain('[1]')
    expect(first.text).toContain(NO_BASIS_TEXT)
    const second = validateCitations(first.text, registry)
    expect(second.text).toBe(first.text)
    expect(second.citations.map((item) => item.n)).toEqual([1])
    expect(second.removed).toEqual([])
    expect(stripInvalidCitations('内容 [42]', registry)).toBe(NO_BASIS_TEXT)
    const formatted = formatCitationList(first.citations)
    expect(formatted).toBe('[1] 王敏 · 报价单')
  })
})
