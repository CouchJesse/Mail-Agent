import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { CalendarError, CalendarService } from '../../src/main/services/calendar/CalendarService'

const local = (year: number, month: number, day: number, hour = 0, minute = 0) =>
  new Date(year, month - 1, day, hour, minute, 0, 0).getTime()
const now = local(2026, 12, 22, 12)
let db: Database.Database
let service: CalendarService

beforeEach(() => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  service = new CalendarService(db, { now: () => now })
})

afterEach(() => {
  db.close()
})

const ics = (lines: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'METHOD:REQUEST', ...lines, 'END:VCALENDAR'].join('\r\n')

describe('CalendarService 日历与日程', () => {
  it('默认日历、多日历 CRUD 与删除迁移', () => {
    const calendars = service.listCalendars()
    expect(calendars).toHaveLength(1)
    expect(calendars[0]).toMatchObject({ name: '我的日历', isDefault: true })
    const defaultId = calendars[0].id

    const work = service.createCalendar({ name: '工作', color: 'bg-chart-2' })
    expect(work).toMatchObject({ name: '工作', color: 'bg-chart-2', isDefault: false })
    expect(() => service.createCalendar({ name: '工作' })).toThrow(/已存在/)
    expect(() => service.createCalendar({ name: '' })).toThrow(CalendarError)
    expect(() => service.createCalendar({ name: '日'.repeat(21) })).toThrow(CalendarError)

    const renamed = service.updateCalendar(work.id, { name: '工作日历', color: 'bg-chart-3' })
    expect(renamed).toMatchObject({ name: '工作日历', color: 'bg-chart-3' })

    const event = service.createEvent({
      calendarId: work.id,
      title: '项目周会',
      startAt: local(2026, 12, 22, 14),
      endAt: local(2026, 12, 22, 15),
    })
    expect(service.deleteCalendar(work.id)).toBe(true)
    expect(service.listCalendars().map((calendar) => calendar.id)).toEqual([defaultId])
    expect(service.getEvent(event.id).calendarId).toBe(defaultId)
    expect(() => service.deleteCalendar(defaultId)).toThrow(/默认日历/)

    expect(() => service.updateCalendar('missing', { name: 'x' })).toThrow(CalendarError)
  })

  it('日程校验、CRUD、提醒枚举与窗口查询', () => {
    const defaultId = service.listCalendars()[0].id
    const base = {
      title: '报价评审',
      startAt: local(2026, 12, 23, 10),
      endAt: local(2026, 12, 23, 11),
    }
    expect(() => service.createEvent({ ...base, title: '' })).toThrow(/标题/)
    expect(() => service.createEvent({ ...base, title: '长'.repeat(101) })).toThrow(/100/)
    expect(() => service.createEvent({ ...base, endAt: base.startAt - 1 })).toThrow(/结束/)
    expect(() => service.createEvent({ ...base, reminderMinutes: 7 })).toThrow(/提醒/)
    expect(() => service.createEvent({ ...base, rrule: 'INTERVAL=2' })).toThrow(/重复/)

    const created = service.createEvent({
      ...base,
      location: '3 号会议室',
      attendees: ['王敏', '李强'],
      reminderMinutes: 15,
      sourceMessageId: 'm8',
    })
    expect(created).toMatchObject({
      calendarId: defaultId,
      title: '报价评审',
      attendees: ['王敏', '李强'],
      reminderMinutes: 15,
      sourceMessageId: 'm8',
      source: 'local',
    })
    const updated = service.updateEvent(created.id, {
      calendarId: defaultId,
      title: '报价评审改',
      startAt: base.startAt,
      endAt: base.endAt + 1_800_000,
      allDay: false,
      reminderMinutes: null,
    })
    expect(updated).toMatchObject({ title: '报价评审改', reminderMinutes: null })
    expect(updated.endAt).toBe(base.endAt + 1_800_000)

    const other = service.createEvent({
      title: '客户回访',
      startAt: local(2026, 12, 25, 14),
      endAt: local(2026, 12, 25, 15),
      reminderMinutes: 30,
    })
    service.createEvent({
      title: '下月会议',
      startAt: local(2027, 1, 5, 9),
      endAt: local(2027, 1, 5, 10),
    })

    const month = service.listRange({ from: local(2026, 12, 1), to: local(2026, 12, 31, 23, 59) })
    expect(month.map((item) => item.title)).toEqual(['报价评审改', '客户回访'])
    const day = service.listRange({ from: local(2026, 12, 23), to: local(2026, 12, 23, 23, 59) })
    expect(day.map((item) => item.eventId)).toEqual([created.id])
    expect(day[0]).toMatchObject({ calendarId: defaultId, color: 'bg-chart-1', isRecurring: false })
    const week = service.listRange({ from: local(2026, 12, 21), to: local(2026, 12, 27, 23, 59) })
    expect(week.map((item) => item.eventId)).toEqual([created.id, other.id])

    expect(service.deleteEvent(other.id)).toBe(true)
    expect(() => service.getEvent(other.id)).toThrow(CalendarError)
    expect(service.listRange({ from: local(2026, 12, 21), to: local(2026, 12, 27) })).toHaveLength(1)
  })

  it('重复日程按窗口展开且不落库展开实例', () => {
    const event = service.createEvent({
      title: '每日站会',
      startAt: local(2026, 12, 22, 9),
      endAt: local(2026, 12, 22, 9, 15),
      rrule: 'FREQ=DAILY;COUNT=4',
    })
    const occurrences = service.listRange({ from: local(2026, 12, 22), to: local(2026, 12, 26, 23) })
    expect(occurrences.map((item) => new Date(item.startAt).getDate())).toEqual([22, 23, 24, 25])
    expect(new Set(occurrences.map((item) => item.eventId))).toEqual(new Set([event.id]))
    expect(new Set(occurrences.map((item) => item.occurrenceKey)).size).toBe(4)
    expect(occurrences.every((item) => item.isRecurring)).toBe(true)
    expect((db.prepare('SELECT COUNT(*) AS c FROM calendar_events').get() as { c: number }).c).toBe(1)
    const narrowed = service.listRange({ from: local(2026, 12, 24), to: local(2026, 12, 24, 23) })
    expect(narrowed).toHaveLength(1)
    expect(service.deleteEvent(event.id)).toBe(true)
    expect(service.listRange({ from: local(2026, 12, 22), to: local(2026, 12, 26) })).toEqual([])
  })
})

describe('CalendarService ICS 邀请与提醒', () => {
  const eventLines = [
    'BEGIN:VEVENT',
    'UID:quote-review-001@client.cn',
    'SEQUENCE:1',
    'SUMMARY:报价评审',
    'DESCRIPTION:确认报价\\, 账期与交付',
    'LOCATION:3 号会议室',
    'ORGANIZER;CN=王敏:mailto:wang@client.cn',
    'ATTENDEE;CN=李强:mailto:li@corp.cn',
    'ATTENDEE;CN=我:mailto:me@example.com',
    'DTSTART;TZID=Asia/Shanghai:20261223T100000',
    'DTEND;TZID=Asia/Shanghai:20261223T110000',
    'RRULE:FREQ=WEEKLY;COUNT=2',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'TRIGGER:-PT15M',
    'END:VALARM',
    'END:VEVENT',
  ]

  it('解析 VEVENT：TZID、全天、组织者/参与人、提醒与重复', () => {
    const parsed = service.previewIcs(ics(eventLines))
    expect(parsed.method).toBe('REQUEST')
    expect(parsed.events).toHaveLength(1)
    const event = parsed.events[0]
    expect(event).toMatchObject({
      uid: 'quote-review-001@client.cn',
      sequence: 1,
      summary: '报价评审',
      description: '确认报价, 账期与交付',
      location: '3 号会议室',
      organizer: 'wang@client.cn',
      attendees: ['li@corp.cn', 'me@example.com'],
      allDay: false,
      reminderMinutes: 15,
      rrule: 'FREQ=WEEKLY;COUNT=2',
      cancelled: false,
    })
    expect(event.startAt).toBe(Date.UTC(2026, 11, 23, 2, 0, 0))
    expect(event.endAt).toBe(Date.UTC(2026, 11, 23, 3, 0, 0))

    const allDay = service.previewIcs(
      ics([
        'BEGIN:VEVENT',
        'UID:holiday-001',
        'SUMMARY:客户答谢日',
        'DTSTART;VALUE=DATE:20261224',
        'DTEND;VALUE=DATE:20261225',
        'END:VEVENT',
      ]),
    )
    expect(allDay.events[0]).toMatchObject({ allDay: true, cancelled: false })
    expect(allDay.events[0].startAt).toBe(local(2026, 12, 24, 0))
    expect(allDay.events[0].endAt).toBe(local(2026, 12, 25, 0))
  })

  it('ICS 应用：REQUEST 加入、同 UID 按 SEQUENCE 更新/跳过、CANCEL 移除提示', () => {
    const added = service.applyIcs({ icsText: ics(eventLines), sourceMessageId: 'm8' })
    expect(added).toMatchObject({ added: 1, updated: 0, cancelled: 0, skipped: 0 })
    expect(added.events[0]).toMatchObject({
      title: '报价评审',
      uid: 'quote-review-001@client.cn',
      icsSequence: 1,
      source: 'ics',
      sourceMessageId: 'm8',
    })
    const eventId = added.events[0].id

    const stale = service.applyIcs({ icsText: ics(eventLines) })
    expect(stale).toMatchObject({ added: 0, updated: 0, skipped: 1 })

    const updatedLines = eventLines.map((line) =>
      line === 'SEQUENCE:1' ? 'SEQUENCE:2' : line === 'SUMMARY:报价评审' ? 'SUMMARY:报价评审（改期）' : line,
    )
    const updated = service.applyIcs({ icsText: ics(updatedLines) })
    expect(updated).toMatchObject({ added: 0, updated: 1, skipped: 0 })
    expect(updated.events[0]).toMatchObject({ id: eventId, title: '报价评审（改期）', icsSequence: 2 })

    const cancelText = ics([
      'BEGIN:VEVENT',
      'UID:quote-review-001@client.cn',
      'SEQUENCE:3',
      'STATUS:CANCELLED',
      'SUMMARY:报价评审',
      'DTSTART;TZID=Asia/Shanghai:20261223T100000',
      'DTEND;TZID=Asia/Shanghai:20261223T110000',
      'END:VEVENT',
    ]).replace('METHOD:REQUEST', 'METHOD:CANCEL')
    const staleCancelText = cancelText.replace('SEQUENCE:3', 'SEQUENCE:1')
    expect(service.applyIcs({ icsText: staleCancelText })).toMatchObject({
      added: 0,
      updated: 0,
      cancelled: 0,
      skipped: 1,
    })
    expect(service.listRange({ from: local(2026, 12, 23), to: local(2026, 12, 23, 23) })).toHaveLength(1)

    const cancelled = service.applyIcs({ icsText: cancelText })
    expect(cancelled).toMatchObject({ added: 0, updated: 0, cancelled: 1, skipped: 0 })
    expect(cancelled.message).toContain('取消')
    expect(cancelled.message).toContain('移除')
    expect(service.listRange({ from: local(2026, 12, 23), to: local(2026, 12, 23, 23) })).toEqual([])
  })

  it('提醒到期查询仅返回已到提醒点的日程', () => {
    service.createEvent({
      title: '提前 15 分钟',
      startAt: now + 15 * 60_000,
      endAt: now + 75 * 60_000,
      reminderMinutes: 15,
    })
    service.createEvent({
      title: '提前 30 分钟尚未到点',
      startAt: now + 15 * 60_000,
      endAt: now + 75 * 60_000,
      reminderMinutes: 30,
    })
    service.createEvent({
      title: '不提醒',
      startAt: now + 15 * 60_000,
      endAt: now + 75 * 60_000,
      reminderMinutes: null,
    })
    const due = service.dueReminders(now)
    expect(due.map((item) => item.title)).toEqual(['提前 15 分钟'])
    expect(due[0].remindAt).toBe(now)
    expect(due[0].occurrenceKey).toBeTruthy()
  })
})
