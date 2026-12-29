import os from 'node:os'
import { describe, expect, it } from 'vitest'
import { redactSensitiveText } from '../../src/main/services/security/textRedaction'

describe('日志与诊断文本脱敏', () => {
  it('移除邮箱、手机号、证件号、银行卡、Bearer/JWT/API Key 与凭据赋值', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.signature'
    const raw = [
      '同步失败 user@example.com 手机 13800138000',
      '身份证 110101199001011234，银行卡 6222020200112233445',
      `Authorization: Bearer topsecret.value=`,
      `jwt=${jwt} key=sk-abcdefgh12345678`,
      'password=super-secret-password token="token-value-123"',
      `local path ${os.homedir()}\\mail\\data.db`,
    ].join('\n')
    const redacted = redactSensitiveText(raw)
    for (const sensitive of [
      'user@example.com',
      '13800138000',
      '110101199001011234',
      '6222020200112233445',
      'topsecret.value',
      jwt,
      'sk-abcdefgh12345678',
      'super-secret-password',
      'token-value-123',
      `${os.homedir()}\\mail`,
    ]) {
      expect(redacted).not.toContain(sensitive)
    }
    expect(redacted).toContain('[邮箱]')
    expect(redacted).toContain('[手机号]')
    expect(redacted).toContain('[身份证]')
    expect(redacted).toContain('[银行卡]')
    expect(redacted).toContain('Bearer [redacted]')
    expect(redacted).toContain('[redacted-jwt]')
    expect(redacted).toContain('[redacted-key]')
    expect(redacted).toContain('password=[redacted]')
    expect(redacted).toContain('%USERPROFILE%')
  })

  it('空文本原样返回', () => {
    expect(redactSensitiveText('')).toBe('')
  })
})
