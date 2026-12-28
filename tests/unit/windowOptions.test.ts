import { describe, it, expect } from 'vitest'
import {
  buildWindowOptions,
  APP_SCHEME,
  APP_HOST,
  DEFAULT_CLOSE_TO_TRAY,
  TRAY_CONFIRMED_SETTING_KEY,
  formatNewMailNotification,
  isWithinQuietHours,
  mailtoToComposeHash,
  parseMailtoUrl,
  resolveCloseAction,
  trayConfirmedFromSetting,
} from '../../src/main/windowOptions'
import { IPC_CHANNELS } from '../../src/shared/ipcChannels'

describe('window security', () => {
  it('keeps prototype window size and PRD minimum bounds', () => {
    const opts = buildWindowOptions('/preload.cjs')
    expect(opts).toMatchObject({ width: 1440, height: 900, minWidth: 1024, minHeight: 640, show: false })
  })

  it('enables sandbox and context isolation and disables node integration', () => {
    const opts = buildWindowOptions('/preload.cjs')
    expect(opts.webPreferences).toMatchObject({
      sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true,
      spellcheck: false, backgroundThrottling: false, preload: '/preload.cjs',
    })
  })

  it('uses the prototype custom protocol for bundled assets', () => {
    expect(APP_SCHEME).toBe('mailagent')
    expect(APP_HOST).toBe('bundle')
  })

  it('whitelists domains with action naming and no wildcard', () => {
    expect(IPC_CHANNELS).toContain('accounts:list')
    expect(IPC_CHANNELS).toContain('mail:listMessages')
    expect(IPC_CHANNELS).toContain('agent:send')
    expect(IPC_CHANNELS).toContain('ai:providers:list')
    for (const c of IPC_CHANNELS) expect(c).toMatch(/^[a-z]+(:[a-zA-Z]+)+$/)
    expect(IPC_CHANNELS).not.toContain('*')
  })
})

describe('tray close behavior', () => {
  it('enables close-to-tray by default and asks for confirmation first', () => {
    expect(DEFAULT_CLOSE_TO_TRAY).toBe(true)
    expect(TRAY_CONFIRMED_SETTING_KEY).toBe('shell.closeToTrayConfirmed')
    expect(resolveCloseAction()).toBe('confirm-close-to-tray')
    expect(resolveCloseAction({ confirmed: true })).toBe('minimize-to-tray')
    expect(resolveCloseAction({ confirmed: false })).toBe('confirm-close-to-tray')
  })

  it('quits when quitting or close-to-tray is disabled', () => {
    expect(resolveCloseAction({ quitting: true, confirmed: true })).toBe('quit')
    expect(resolveCloseAction({ closeToTray: false, confirmed: true })).toBe('quit')
  })

  it('parses persisted confirmation flag from settings', () => {
    expect(trayConfirmedFromSetting(true)).toBe(true)
    expect(trayConfirmedFromSetting('true')).toBe(true)
    expect(trayConfirmedFromSetting(1)).toBe(true)
    expect(trayConfirmedFromSetting(false)).toBe(false)
    expect(trayConfirmedFromSetting(null)).toBe(false)
    expect(trayConfirmedFromSetting('false')).toBe(false)
  })
})

describe('mailto handling', () => {
  it('parses recipients, subject and body from mailto urls', () => {
    const draft = parseMailtoUrl(
      'mailto:wang@client.cn?cc=li@corp.cn,zhang@corp.cn&bcc=secret@corp.cn&subject=%E6%8A%A5%E4%BB%B7%E7%A1%AE%E8%AE%A4&body=%E4%BD%A0%E5%A5%BD%0A%E8%AF%B7%E6%9F%A5%E6%94%B6'
    )
    expect(draft).toEqual({
      to: 'wang@client.cn',
      cc: 'li@corp.cn,zhang@corp.cn',
      bcc: 'secret@corp.cn',
      subject: '报价确认',
      body: '你好\n请查收',
    })
    expect(parseMailtoUrl('https://example.com')).toBeNull()
    expect(parseMailtoUrl('mailto:only@example.com')).toEqual({
      to: 'only@example.com',
      cc: '',
      bcc: '',
      subject: '',
      body: '',
    })
  })

  it('builds the compose hash route for mailto drafts', () => {
    const hash = mailtoToComposeHash('mailto:wang@client.cn?subject=Re&body=hello%20world')
    expect(hash?.startsWith('#/compose?')).toBe(true)
    const query = new URLSearchParams(hash!.split('?')[1])
    expect(query.get('to')).toBe('wang@client.cn')
    expect(query.get('subject')).toBe('Re')
    expect(query.get('body')).toBe('hello world')
    expect(mailtoToComposeHash('not-mailto')).toBeNull()
  })
})

describe('new mail notification copy', () => {
  it('formats single and multiple new mail notifications', () => {
    expect(formatNewMailNotification({ count: 1, from: '王敏', subject: '报价确认' })).toEqual({
      title: '新邮件',
      body: '王敏：报价确认',
    })
    expect(formatNewMailNotification({ count: 3 })).toEqual({
      title: '3 封新邮件',
      body: '收到 3 封新邮件',
    })
    expect(formatNewMailNotification({ count: 1, from: '王敏' }).body).toBe('王敏')
  })

  it('detects quiet hours including ranges that cross midnight', () => {
    const at = (hour: number, minute: number) => new Date(2026, 11, 28, hour, minute, 0, 0)
    expect(isWithinQuietHours(at(23, 0), '22:00', '08:00')).toBe(true)
    expect(isWithinQuietHours(at(7, 59), '22:00', '08:00')).toBe(true)
    expect(isWithinQuietHours(at(8, 0), '22:00', '08:00')).toBe(false)
    expect(isWithinQuietHours(at(21, 59), '22:00', '08:00')).toBe(false)
    expect(isWithinQuietHours(at(12, 0), '08:00', '22:00')).toBe(true)
    expect(isWithinQuietHours(at(12, 0), '22:00', '22:00')).toBe(false)
    expect(isWithinQuietHours(at(12, 0), 'invalid', '22:00')).toBe(false)
  })
})
