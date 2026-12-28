import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'

const local = (year: number, month: number, day: number, hour = 10) => new Date(year, month - 1, day, hour, 0, 0, 0).getTime()
const now = local(2026, 12, 22, 12)
let db: Database.Database
let handlers: ReturnType<typeof createIpcHandlers>

beforeEach(() => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  handlers = createIpcHandlers(db, { vault: undefined, write: new MailWriteService(db), now: () => now })
})

afterEach(() => {
  db.close()
})

describe('日历 IPC', () => {
  it('日历/日程保存、范围查询、删除与参数校验', async () => {
    const initial = await handlers['calendar:list']({})
    expect(initial.ok).toBe(true)
    if (!initial.ok) return
    expect(initial.calendars[0]).toMatchObject({ name: '我的日历', isDefault: true })
    const defaultId = initial.calendars[0].id

    const savedCalendar = await handlers['calendar:save']({ calendar: { name: '工作', color: 'bg-chart-2' } })
    expect(savedCalendar.ok && savedCalendar.calendar.name).toBe('工作')
    if (!savedCalendar.ok) return
    const duplicate = await handlers['calendar:save']({ calendar: { name: '工作' } })
    expect(duplicate).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })

    const invalid = await handlers['calendar:events:save']({
      event: { title: '', startAt: local(2026, 12, 22, 14), endAt: local(2026, 12, 22, 15) },
    })
    expect(invalid).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })

    const savedEvent = await handlers['calendar:events:save']({
      event: {
        calendarId: savedCalendar.calendar.id,
        title: '项目周会',
        startAt: local(2026, 12, 22, 14),
        endAt: local(2026, 12, 22, 15),
        reminderMinutes: 15,
      },
    })
    expect(savedEvent.ok).toBe(true)
    if (!savedEvent.ok) return

    const range = await handlers['calendar:ranges']({
      from: local(2026, 12, 21),
      to: local(2026, 12, 27, 23),
    })
    expect(range.ok && range.occurrences).toHaveLength(1)
    expect(range.ok && range.occurrences[0]).toMatchObject({ eventId: savedEvent.event.id, title: '项目周会' })

    const deleted = await handlers['calendar:events:delete']({ id: savedEvent.event.id })
    expect(deleted.ok && deleted.deleted).toBe(true)
    const missing = await handlers['calendar:events:delete']({ id: savedEvent.event.id })
    expect(missing).toMatchObject({ ok: false, code: 'NOT_FOUND' })

    const badRange = await handlers['calendar:ranges']({ from: 'x', to: 2 })
    expect(badRange).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })

    const deletedCalendar = await handlers['calendar:delete']({ id: savedCalendar.calendar.id })
    expect(deletedCalendar.ok && deletedCalendar.deleted).toBe(true)
    const defaultDelete = await handlers['calendar:delete']({ id: defaultId })
    expect(defaultDelete).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
  })

  it('ICS 预览/应用与提醒 IPC', async () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'METHOD:REQUEST',
      'BEGIN:VEVENT',
      'UID:ipc-001',
      'SUMMARY:IPC 评审',
      'DTSTART;TZID=Asia/Shanghai:20261223T100000',
      'DTEND;TZID=Asia/Shanghai:20261223T110000',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')
    const preview = await handlers['calendar:icsPreview']({ icsText: ics })
    expect(preview.ok && preview.events[0].summary).toBe('IPC 评审')
    expect(preview.ok && preview.method).toBe('REQUEST')

    const applied = await handlers['calendar:icsApply']({ icsText: ics })
    expect(applied.ok && applied.result).toMatchObject({ added: 1, updated: 0, cancelled: 0 })

    const bad = await handlers['calendar:icsPreview']({ icsText: '' })
    expect(bad).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })

    const saved = await handlers['calendar:events:save']({
      event: {
        title: '立即提醒',
        startAt: now + 5 * 60_000,
        endAt: now + 30 * 60_000,
        reminderMinutes: 5,
      },
    })
    expect(saved.ok).toBe(true)
    const reminders = await handlers['calendar:reminders']({ now })
    expect(reminders.ok && reminders.reminders.map((item) => item.title)).toContain('立即提醒')
  })
})
