import { PROVIDER_PRESETS, getPreset } from '../../shared/providerPresets'
import type { AccountSaveInput, AccountTestRequest } from '../../shared/ipcContracts'

export type AccountPresetKind = 'mail' | 'oauth' | 'dav'

export interface AccountPresetOption {
  id: string
  name: string
  short: string
  tone: string
  kind: AccountPresetKind
  addressHint?: string
  guide?: string
  requiresAuthCode?: boolean
  imapHost?: string
  imapPort?: string
  imapSecurity?: 'ssl' | 'starttls' | 'none'
  smtpHost?: string
  smtpPort?: string
  smtpSecurity?: 'ssl' | 'starttls' | 'none'
}

const PRESET_META: Record<string, { short: string; tone: string }> = {
  qq: { short: 'Q', tone: 'bg-chart-1' },
  '163': { short: '163', tone: 'bg-chart-5' },
  '126': { short: '126', tone: 'bg-chart-5' },
  gmail: { short: 'G', tone: 'bg-destructive' },
  outlook: { short: 'O', tone: 'bg-info' },
  'exmail-tencent': { short: '企', tone: 'bg-chart-1' },
  'exmail-netease': { short: '易', tone: 'bg-chart-5' },
  'exmail-ali': { short: '阿', tone: 'bg-warning' },
  custom: { short: '+', tone: 'bg-muted-foreground' },
}

function toMailPresetOption(preset: (typeof PROVIDER_PRESETS)[number]): AccountPresetOption {
  const meta = PRESET_META[preset.id] ?? { short: preset.label.slice(0, 1), tone: 'bg-chart-2' }
  return {
    id: preset.id,
    name: preset.label,
    short: meta.short,
    tone: meta.tone,
    kind: 'mail',
    addressHint: preset.addressHint,
    guide: preset.guide,
    requiresAuthCode: preset.requiresAuthCode,
    imapHost: preset.imap?.host,
    imapPort: preset.imap ? String(preset.imap.port) : undefined,
    imapSecurity: preset.imap?.security,
    smtpHost: preset.smtp?.host,
    smtpPort: preset.smtp ? String(preset.smtp.port) : undefined,
    smtpSecurity: preset.smtp?.security,
  }
}

const mailPresets = PROVIDER_PRESETS.filter((preset) => preset.id !== 'custom')
const customPreset = getPreset('custom')

export const ACCOUNT_PRESETS: AccountPresetOption[] = [
  ...mailPresets.map(toMailPresetOption),
  {
    id: 'ms365',
    name: 'Microsoft 365',
    short: 'M',
    tone: 'bg-info',
    kind: 'oauth',
    guide: '通过系统浏览器完成 OAuth 2.0 授权（PKCE），同步邮件、日历与联系人。',
  },
  {
    id: 'dav',
    name: 'CalDAV / CardDAV',
    short: 'DAV',
    tone: 'bg-chart-2',
    kind: 'dav',
    guide: '独立于邮箱账号，同步日历与通讯录集合。',
  },
  ...(customPreset ? [toMailPresetOption(customPreset)] : []),
]

export function expandAddressHint(hint: string | undefined, username: string): string {
  if (!hint) return ''
  return hint.replace(/\{user\}/g, username.trim() || 'name')
}

function compactDetail(detail?: string): string {
  if (!detail) return ''
  const normalized = detail.replace(/\s+/g, ' ').trim()
  if (!normalized) return ''
  return normalized.length > 160 ? `${normalized.slice(0, 160)}…` : normalized
}

export function connectivityErrorMessage(category: string, detail?: string): string {
  let base: string
  switch (category) {
    case 'auth_failed':
      base = '认证失败：请检查邮箱地址与授权码/应用专用密码是否正确，必要时重新生成授权码。'
      break
    case 'config_error':
      base = '服务器配置错误：请检查服务器地址、端口与加密方式。'
      break
    case 'network_error':
      base = '网络连接失败：请检查网络或代理设置后重试。'
      break
    case 'timeout':
      base = '连接超时：服务器长时间未响应，请稍后重试。'
      break
    default:
      base = '连接失败：未知错误，请检查配置后重试。'
      break
  }
  const safeDetail = compactDetail(detail)
  return safeDetail ? `${base}（错误类型：${category}；详情：${safeDetail}）` : `${base}（错误类型：${category}）`
}

export function formatIpcFailure(res: { code: string; message?: string }): string {
  const message = res.message?.trim() || '本地服务调用失败'
  return `本地服务调用失败（${res.code}）：${message}`
}

export function incomingTestProtocol(protocol: 'IMAP' | 'POP3'): 'imap' | 'pop3' {
  return protocol === 'POP3' ? 'pop3' : 'imap'
}

export interface AccountFormValidationInput {
  email: string
  password: string
  imapHost: string
  imapPort: string
  smtpHost: string
  smtpPort: string
}

function isValidPort(value: string): boolean {
  const text = value.trim()
  if (!/^\d+$/.test(text)) return false
  const port = Number(text)
  return Number.isInteger(port) && port >= 1 && port <= 65535
}

export function validateAccountForm(input: AccountFormValidationInput): string | null {
  const email = input.email.trim()
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return '请输入合法的邮箱地址（local@domain）。'
  }
  if (!input.password) return '请输入密码或客户端授权码。'
  if (!input.imapHost.trim()) return '请填写收信服务器地址。'
  if (!isValidPort(input.imapPort)) return '收信端口必须是 1–65535 之间的整数。'
  if (!input.smtpHost.trim()) return '请填写发信服务器地址。'
  if (!isValidPort(input.smtpPort)) return '发信端口必须是 1–65535 之间的整数。'
  return null
}

export function encryptionToSecurity(encryption: string): 'ssl' | 'starttls' | 'none' {
  if (encryption === 'STARTTLS') return 'starttls'
  if (encryption === 'NONE') return 'none'
  return 'ssl'
}

export function securityToEncryption(security: 'ssl' | 'starttls' | 'none'): string {
  if (security === 'starttls') return 'STARTTLS'
  if (security === 'none') return 'NONE'
  return 'SSL/TLS'
}

export function buildAccountTestRequest(input: {
  protocol: 'imap' | 'smtp' | 'pop3'
  host: string
  port: string
  encryption: string
  username: string
  password: string
}): AccountTestRequest {
  return {
    protocol: input.protocol,
    host: input.host.trim(),
    port: Number(input.port),
    security: encryptionToSecurity(input.encryption),
    username: input.username.trim(),
    password: input.password,
  }
}

export interface AccountFormInput {
  presetId: string
  email: string
  displayName: string
  password: string
  protocol: 'IMAP' | 'POP3'
  imapHost: string
  imapPort: string
  imapEnc: string
  smtpHost: string
  smtpPort: string
  smtpEnc: string
  isDefault: boolean
  pop3Retention?: '7' | '30' | '0' | 'keep'
}

export function buildAccountSaveInput(form: AccountFormInput): AccountSaveInput {
  const username = form.email.trim()
  const password = form.password
  const smtpEndpoint = {
    host: form.smtpHost.trim(),
    port: Number(form.smtpPort),
    security: encryptionToSecurity(form.smtpEnc),
    username,
    password,
  }
  const incomingEndpoint = {
    host: form.imapHost.trim(),
    port: Number(form.imapPort),
    security: encryptionToSecurity(form.imapEnc),
    username,
    password,
  }
  const isPop3 = form.protocol === 'POP3'
  const retention = form.pop3Retention ?? '7'
  return {
    type: isPop3 ? 'pop3' : 'imap',
    email: username,
    displayName: form.displayName.trim() || username,
    providerPreset: form.presetId,
    imap: isPop3 ? null : incomingEndpoint,
    pop3: isPop3 ? incomingEndpoint : null,
    smtp: smtpEndpoint,
    ...(isPop3
      ? {
          pop3Retention: retention === 'keep' ? 'keep' : retention === '0' ? 'delete_now' : 'keep_days',
          pop3RetentionDays: retention === '7' ? 7 : retention === '30' ? 30 : undefined,
        }
      : {}),
    authType: 'password',
    username,
    password,
    isDefault: form.isDefault,
  }
}
