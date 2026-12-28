export interface Endpoint { host: string; port: number; security: 'ssl' | 'starttls' | 'none' }
export interface ProviderPreset {
  id: string
  label: string
  addressHint?: string
  imap?: Endpoint
  smtp?: Endpoint
  pop3?: Endpoint
  requiresAuthCode?: boolean
  guide?: string
}

const ssl = (host: string, port: number): Endpoint => ({ host, port, security: 'ssl' })

export const PROVIDER_PRESETS: ProviderPreset[] = [
  { id: 'qq', label: 'QQ邮箱', addressHint: '{user}@qq.com', imap: ssl('imap.qq.com', 993), smtp: ssl('smtp.qq.com', 465), requiresAuthCode: true, guide: '需在网页版设置中开启 IMAP/SMTP 并使用授权码登录' },
  { id: '163', label: '网易163邮箱', addressHint: '{user}@163.com', imap: ssl('imap.163.com', 993), smtp: ssl('smtp.163.com', 465), requiresAuthCode: true, guide: '需开启 IMAP/SMTP 并使用客户端授权码' },
  { id: '126', label: '网易126邮箱', addressHint: '{user}@126.com', imap: ssl('imap.126.com', 993), smtp: ssl('smtp.126.com', 465), requiresAuthCode: true, guide: '需开启 IMAP/SMTP 并使用客户端授权码' },
  { id: 'gmail', label: 'Gmail', addressHint: '{user}@gmail.com', imap: ssl('imap.gmail.com', 993), smtp: ssl('smtp.gmail.com', 465), requiresAuthCode: true, guide: 'V1.0 通过应用专用密码接入，需先开启两步验证' },
  { id: 'outlook', label: 'Outlook', addressHint: '{user}@outlook.com', imap: ssl('outlook.office365.com', 993), smtp: { host: 'smtp.office365.com', port: 587, security: 'starttls' }, requiresAuthCode: false },
  { id: 'exmail-tencent', label: '腾讯企业邮', imap: ssl('imap.exmail.qq.com', 993), smtp: ssl('smtp.exmail.qq.com', 465), requiresAuthCode: true },
  { id: 'exmail-netease', label: '网易企业邮', imap: ssl('imap.qiye.163.com', 993), smtp: ssl('smtp.qiye.163.com', 465), requiresAuthCode: true },
  { id: 'exmail-ali', label: '阿里企业邮', imap: ssl('imap.aliyun.com', 993), smtp: ssl('smtp.aliyun.com', 465), requiresAuthCode: true },
  { id: 'custom', label: '其他邮箱（手动配置）' },
]

export function getPreset(id: string): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find((p) => p.id === id)
}
