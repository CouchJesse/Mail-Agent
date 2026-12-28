import { describe, it, expect } from 'vitest'
import { normalizeSubject } from '../../src/shared/subject'

describe('normalizeSubject', () => {
  it('strips repeated reply and forward prefixes in both languages', () => {
    expect(normalizeSubject('Re: 报价单')).toBe('报价单')
    expect(normalizeSubject('回复：Re: 报价单')).toBe('报价单')
    expect(normalizeSubject('Fwd: FW: 项目周报')).toBe('项目周报')
    expect(normalizeSubject('  RE :   Weekly  Report ')).toBe('weekly report')
  })
  it('keeps plain subjects and handles empty input', () => {
    expect(normalizeSubject('合同确认')).toBe('合同确认')
    expect(normalizeSubject('')).toBe('')
  })
})
