export const APP_SCHEME = 'mailagent'
export const APP_HOST = 'bundle'
export const DEFAULT_CLOSE_TO_TRAY = true
export const TRAY_CONFIRMED_SETTING_KEY = 'shell.closeToTrayConfirmed'

export interface WindowOptionsLike {
  width: number; height: number; minWidth: number; minHeight: number
  show: boolean; title: string; backgroundColor: string; autoHideMenuBar: boolean
  webPreferences: {
    preload: string; sandbox: boolean; contextIsolation: boolean; nodeIntegration: boolean
    webSecurity: boolean; spellcheck: boolean; backgroundThrottling: boolean
  }
}

export function buildWindowOptions(preload: string): WindowOptionsLike {
  return {
    width: 1440, height: 900, minWidth: 1024, minHeight: 640,
    show: false, title: 'Mail Agent 实测版', backgroundColor: '#fbfbfd', autoHideMenuBar: true,
    webPreferences: {
      preload, sandbox: true, contextIsolation: true, nodeIntegration: false,
      webSecurity: true, spellcheck: false, backgroundThrottling: false,
    },
  }
}

export type CloseAction = 'minimize-to-tray' | 'confirm-close-to-tray' | 'quit'

export function resolveCloseAction(
  input: { quitting?: boolean; closeToTray?: boolean; confirmed?: boolean } = {},
): CloseAction {
  if (input.quitting) return 'quit'
  if (input.closeToTray === false) return 'quit'
  return input.confirmed ? 'minimize-to-tray' : 'confirm-close-to-tray'
}

export function trayConfirmedFromSetting(value: unknown): boolean {
  return value === true || value === 1 || value === 'true' || value === '1'
}

export interface MailtoDraft {
  to: string
  cc: string
  bcc: string
  subject: string
  body: string
}

function normalizeAddressList(value: string | null): string {
  if (!value) return ''
  return value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .join(',')
}

export function parseMailtoUrl(url: string): MailtoDraft | null {
  if (!/^mailto:/i.test(url)) return null
  const raw = url.slice('mailto:'.length)
  const queryIndex = raw.indexOf('?')
  const addressPart = queryIndex === -1 ? raw : raw.slice(0, queryIndex)
  const query = queryIndex === -1 ? '' : raw.slice(queryIndex + 1)
  const params = new URLSearchParams(query)
  let to = ''
  try {
    to = normalizeAddressList(decodeURIComponent(addressPart))
  } catch {
    to = normalizeAddressList(addressPart)
  }
  return {
    to: to || normalizeAddressList(params.get('to')),
    cc: normalizeAddressList(params.get('cc')),
    bcc: normalizeAddressList(params.get('bcc')),
    subject: params.get('subject') ?? '',
    body: params.get('body') ?? '',
  }
}

export function mailtoToComposeHash(url: string): string | null {
  const draft = parseMailtoUrl(url)
  if (!draft) return null
  const params = new URLSearchParams()
  if (draft.to) params.set('to', draft.to)
  if (draft.cc) params.set('cc', draft.cc)
  if (draft.bcc) params.set('bcc', draft.bcc)
  if (draft.subject) params.set('subject', draft.subject)
  if (draft.body) params.set('body', draft.body)
  const query = params.toString()
  return query ? `#/compose?${query}` : '#/compose'
}

export interface NewMailNotificationCopy {
  title: string
  body: string
}

function parseClockMinutes(value: string): number | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value.trim())
  if (!match) return null
  return Number(match[1]) * 60 + Number(match[2])
}

/** 勿扰时段：支持跨午夜（如 22:00 至 08:00）；无效或起止相同的时间视为未启用。 */
export function isWithinQuietHours(now: Date, start: string, end: string): boolean {
  const startMinutes = parseClockMinutes(start)
  const endMinutes = parseClockMinutes(end)
  if (startMinutes == null || endMinutes == null || startMinutes === endMinutes) return false
  const current = now.getHours() * 60 + now.getMinutes()
  if (startMinutes < endMinutes) return current >= startMinutes && current < endMinutes
  return current >= startMinutes || current < endMinutes
}

export function formatNewMailNotification(input: {
  count?: number
  from?: string
  subject?: string
}): NewMailNotificationCopy {
  const count = typeof input.count === 'number' && input.count > 0 ? Math.floor(input.count) : 1
  if (count > 1) {
    return { title: `${count} 封新邮件`, body: `收到 ${count} 封新邮件` }
  }
  const from = input.from?.trim() ?? ''
  const subject = input.subject?.trim() ?? ''
  let body = ''
  if (from && subject) body = `${from}：${subject}`
  else if (from) body = from
  else if (subject) body = subject
  else body = '收到 1 封新邮件'
  return { title: '新邮件', body }
}
