import { describe, it, expect } from 'vitest'
import {
  ACCOUNT_PRESETS,
  buildAccountSaveInput,
  buildAccountTestRequest,
  connectivityErrorMessage,
  expandAddressHint,
  formatIpcFailure,
  incomingTestProtocol,
  validateAccountForm,
} from '../../src/renderer/lib/accountSetup'
import { PROVIDER_PRESETS } from '../../src/shared/providerPresets'

describe('account presets alignment', () => {
  it('exposes 11 dialog presets with 9 mail presets matching PROVIDER_PRESETS', () => {
    expect(ACCOUNT_PRESETS).toHaveLength(11)
    const mailPresets = ACCOUNT_PRESETS.filter((preset) => preset.kind === 'mail')
    expect(mailPresets.map((p) => p.id)).toEqual(
      PROVIDER_PRESETS.map((p) => p.id)
    )
    const qq = ACCOUNT_PRESETS.find((p) => p.id === 'qq')
    expect(qq).toMatchObject({
      name: 'QQ邮箱',
      imapHost: 'imap.qq.com',
      imapPort: '993',
      smtpHost: 'smtp.qq.com',
      smtpPort: '465',
      requiresAuthCode: true,
    })
    expect(ACCOUNT_PRESETS.some((p) => p.id === 'ms365' && p.kind === 'oauth')).toBe(true)
    expect(ACCOUNT_PRESETS.some((p) => p.id === 'dav' && p.kind === 'dav')).toBe(true)
    expect(new Set(ACCOUNT_PRESETS.map((p) => p.id)).size).toBe(11)
  })

  it('Outlook 预设的 587 端口使用 STARTTLS 而非隐式 SSL', () => {
    const outlook = ACCOUNT_PRESETS.find((p) => p.id === 'outlook')
    expect(outlook).toMatchObject({
      imapHost: 'outlook.office365.com',
      imapPort: '993',
      imapSecurity: 'ssl',
      smtpHost: 'smtp.office365.com',
      smtpPort: '587',
      smtpSecurity: 'starttls',
    })
  })

  it('expands the {user} address placeholder', () => {
    expect(expandAddressHint('{user}@qq.com', 'liqiang')).toBe('liqiang@qq.com')
    expect(expandAddressHint('{user}@163.com', '')).toBe('name@163.com')
    expect(expandAddressHint(undefined, 'liqiang')).toBe('')
  })
})

describe('connectivity error copy', () => {
  it('returns actionable messages for five categories', () => {
    expect(connectivityErrorMessage('auth_failed')).toContain('授权码')
    expect(connectivityErrorMessage('config_error')).toContain('端口')
    expect(connectivityErrorMessage('network_error')).toContain('网络')
    expect(connectivityErrorMessage('timeout')).toContain('超时')
    expect(connectivityErrorMessage('unexpected')).toContain('未知错误')
    expect(new Set(
      ['auth_failed', 'config_error', 'network_error', 'timeout', 'unexpected'].map(
        (category) => connectivityErrorMessage(category)
      )
    ).size).toBe(5)
  })

  it('透传错误类型、服务端详情与 IPC 错误码', () => {
    const message = connectivityErrorMessage('auth_failed', 'AUTHENTICATIONFAILED\n请检查授权码')
    expect(message).toContain('auth_failed')
    expect(message).toContain('AUTHENTICATIONFAILED 请检查授权码')
    expect(connectivityErrorMessage('config_error', 'x'.repeat(200)).length).toBeLessThan(260)
    expect(formatIpcFailure({ code: 'NOT_AVAILABLE', message: '连通性测试不可用' })).toBe(
      '本地服务调用失败（NOT_AVAILABLE）：连通性测试不可用'
    )
    expect(formatIpcFailure({ code: 'VALIDATION_ERROR' })).toBe(
      '本地服务调用失败（VALIDATION_ERROR）：本地服务调用失败'
    )
  })
})

describe('account form validation', () => {
  const valid = {
    email: 'user@qq.com',
    password: 'auth-code',
    imapHost: 'imap.qq.com',
    imapPort: '993',
    smtpHost: 'smtp.qq.com',
    smtpPort: '465',
  }

  it('accepts complete configuration and maps POP3 protocol', () => {
    expect(validateAccountForm(valid)).toBeNull()
    expect(incomingTestProtocol('IMAP')).toBe('imap')
    expect(incomingTestProtocol('POP3')).toBe('pop3')
  })

  it('rejects invalid email, empty credentials and bad ports with clear messages', () => {
    expect(validateAccountForm({ ...valid, email: 'not-an-email' })).toContain('邮箱地址')
    expect(validateAccountForm({ ...valid, password: '' })).toContain('授权码')
    expect(validateAccountForm({ ...valid, imapHost: '  ' })).toContain('收信服务器')
    expect(validateAccountForm({ ...valid, smtpHost: '' })).toContain('发信服务器')
    expect(validateAccountForm({ ...valid, imapPort: '0' })).toContain('收信端口')
    expect(validateAccountForm({ ...valid, smtpPort: '65536' })).toContain('发信端口')
    expect(validateAccountForm({ ...valid, smtpPort: 'abc' })).toContain('发信端口')
  })
})

describe('account request builders', () => {
  it('builds connection test request with security mapping', () => {
    expect(
      buildAccountTestRequest({
        protocol: 'imap',
        host: 'imap.qq.com',
        port: '993',
        encryption: 'SSL/TLS',
        username: ' liqiang@qq.com ',
        password: 'auth-code',
      })
    ).toEqual({
      protocol: 'imap',
      host: 'imap.qq.com',
      port: 993,
      security: 'ssl',
      username: 'liqiang@qq.com',
      password: 'auth-code',
    })
    expect(
      buildAccountTestRequest({
        protocol: 'smtp',
        host: 'smtp.office365.com',
        port: '587',
        encryption: 'STARTTLS',
        username: 'li@outlook.com',
        password: 'secret',
      }).security
    ).toBe('starttls')
  })

  it('builds accounts:save input from the dialog form', () => {
    const input = buildAccountSaveInput({
      presetId: 'qq',
      email: 'liqiang@qq.com',
      displayName: '李强',
      password: 'auth-code',
      protocol: 'IMAP',
      imapHost: 'imap.qq.com',
      imapPort: '993',
      imapEnc: 'SSL/TLS',
      smtpHost: 'smtp.qq.com',
      smtpPort: '465',
      smtpEnc: 'SSL/TLS',
      isDefault: true,
    })
    expect(input).toMatchObject({
      type: 'imap',
      email: 'liqiang@qq.com',
      displayName: '李强',
      providerPreset: 'qq',
      authType: 'password',
      username: 'liqiang@qq.com',
      password: 'auth-code',
      isDefault: true,
      imap: { host: 'imap.qq.com', port: 993, security: 'ssl', username: 'liqiang@qq.com', password: 'auth-code' },
      smtp: { host: 'smtp.qq.com', port: 465, security: 'ssl', username: 'liqiang@qq.com', password: 'auth-code' },
    })
    const pop3 = buildAccountSaveInput({
      presetId: 'custom',
      email: 'u@example.com',
      displayName: '',
      password: 'pwd',
      protocol: 'POP3',
      imapHost: 'pop.example.com',
      imapPort: '995',
      imapEnc: 'SSL/TLS',
      smtpHost: 'smtp.example.com',
      smtpPort: '587',
      smtpEnc: 'STARTTLS',
      isDefault: false,
    })
    expect(pop3.type).toBe('pop3')
    expect(pop3.imap).toBeNull()
    expect(pop3.pop3).toMatchObject({ host: 'pop.example.com', port: 995, security: 'ssl' })
    expect(pop3.smtp).toMatchObject({ host: 'smtp.example.com', port: 587, security: 'starttls' })
    expect(pop3.username).toBe('u@example.com')
    expect(pop3.isDefault).toBe(false)
    expect(pop3.pop3Retention).toBe('keep_days')
    expect(pop3.pop3RetentionDays).toBe(7)
  })

  it('maps POP3 retention options into save payload', () => {
    const base = {
      presetId: 'custom',
      email: 'pop@example.com',
      displayName: '',
      password: 'auth-code',
      protocol: 'POP3' as const,
      imapHost: 'pop.example.com',
      imapPort: '995',
      imapEnc: 'SSL/TLS',
      smtpHost: 'smtp.example.com',
      smtpPort: '587',
      smtpEnc: 'STARTTLS',
      isDefault: false,
    }
    expect(buildAccountSaveInput({ ...base, pop3Retention: '30' })).toMatchObject({
      pop3Retention: 'keep_days',
      pop3RetentionDays: 30,
    })
    expect(buildAccountSaveInput({ ...base, pop3Retention: '0' })).toMatchObject({ pop3Retention: 'delete_now' })
    expect(buildAccountSaveInput({ ...base, pop3Retention: 'keep' })).toMatchObject({ pop3Retention: 'keep' })
  })
})
