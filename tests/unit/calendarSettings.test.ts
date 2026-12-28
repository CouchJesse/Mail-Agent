import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  normalizeDefaultReminderMinutes,
  parseReminderSelectValue,
  reminderSelectValue,
  resolveDefaultCalendarId,
} from '../../src/shared/calendarSettings'

const root = path.resolve(__dirname, '../..')

function read(relativePath: string): string {
  return readFileSync(path.join(root, relativePath), 'utf8')
}

describe('日历默认偏好', () => {
  it('校验提醒分钟数并在下拉值与存储值之间转换', () => {
    expect(normalizeDefaultReminderMinutes(15)).toBe(15)
    expect(normalizeDefaultReminderMinutes('30')).toBe(30)
    expect(normalizeDefaultReminderMinutes(0)).toBe(0)
    expect(normalizeDefaultReminderMinutes(null)).toBeNull()
    expect(normalizeDefaultReminderMinutes('bad')).toBeNull()
    expect(normalizeDefaultReminderMinutes(7)).toBeNull()
    expect(reminderSelectValue(null)).toBe('none')
    expect(reminderSelectValue(60)).toBe('60')
    expect(parseReminderSelectValue('none')).toBeNull()
    expect(parseReminderSelectValue('1440')).toBe(1440)
  })

  it('优先使用仍存在的指定日历，否则回退到默认日历或第一个日历', () => {
    const calendars = [
      { id: 'work', isDefault: false },
      { id: 'mine', isDefault: true },
    ]
    expect(resolveDefaultCalendarId('work', calendars)).toBe('work')
    expect(resolveDefaultCalendarId('deleted', calendars)).toBe('mine')
    expect(resolveDefaultCalendarId('', calendars)).toBe('mine')
    expect(resolveDefaultCalendarId('', [{ id: 'only', isDefault: false }])).toBe('only')
    expect(resolveDefaultCalendarId('', [])).toBe('')
  })

  it('设置页与新建日程对话框均接入默认日历、默认提醒偏好', () => {
    const settings = read('src/renderer/pages/SettingsPage.tsx')
    const calendar = read('src/renderer/components/calendar/CalendarPageLive.tsx')
    expect(settings).toContain("invoke('calendar:list'")
    expect(settings).toContain('CALENDAR_DEFAULT_ID_SETTING_KEY')
    expect(settings).toContain('CALENDAR_DEFAULT_REMINDER_SETTING_KEY')
    expect(settings).not.toContain('默认日历与提醒时间尚未接入')
    expect(calendar).toContain('preferredCalendarId={preferredCalendarId}')
    expect(calendar).toContain('preferredReminderMinutes={preferredReminderMinutes}')
    expect(calendar).toContain('resolveDefaultCalendarId(preferredCalendarId, calendars)')
    expect(calendar).toContain('reminderSelectValue(preferredReminderMinutes)')
  })
})
