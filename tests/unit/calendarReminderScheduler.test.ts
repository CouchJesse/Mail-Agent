import { describe, expect, it, vi } from 'vitest'
import { CalendarReminderScheduler } from '../../src/main/services/calendar/CalendarReminderScheduler'
import type { CalendarReminder } from '../../src/shared/p6Contracts'

const now = new Date(2026, 11, 28, 10, 0, 0).getTime()
const reminder: CalendarReminder = {
  occurrenceKey: 'evt-1|202612281000',
  eventId: 'evt-1',
  calendarId: 'cal-1',
  title: '项目周会',
  location: '会议室',
  startAt: now + 15 * 60_000,
  remindAt: now,
}

describe('CalendarReminderScheduler', () => {
  it('同一条 occurrenceKey+remindAt 只通知一次，并持久化去重记录', () => {
    let delivered: Record<string, number> = {}
    const onReminder = vi.fn()
    const dueReminders = vi.fn(() => [reminder])
    const scheduler = new CalendarReminderScheduler({
      dueReminders,
      onReminder,
      readDelivered: () => delivered,
      writeDelivered: (records) => {
        delivered = records
      },
      now: () => now,
    })
    expect(scheduler.tick(now)).toBe(1)
    expect(onReminder).toHaveBeenCalledOnce()
    expect(delivered[`${reminder.occurrenceKey}|${reminder.remindAt}`]).toBe(now)

    // 模拟重启：从持久化记录读取后，同一提醒不再重复通知。
    const restarted = new CalendarReminderScheduler({
      dueReminders,
      onReminder,
      readDelivered: () => delivered,
      writeDelivered: (records) => {
        delivered = records
      },
      now: () => now,
    })
    expect(restarted.tick(now)).toBe(0)
    expect(onReminder).toHaveBeenCalledOnce()
  })

  it('清理超过保留期的去重记录，并通知新提醒', () => {
    let delivered: Record<string, number> = {
      old: now - 8 * 24 * 60 * 60 * 1000,
    }
    const onReminder = vi.fn()
    const scheduler = new CalendarReminderScheduler({
      dueReminders: () => [reminder],
      onReminder,
      readDelivered: () => delivered,
      writeDelivered: (records) => {
        delivered = records
      },
      now: () => now,
    })
    expect(scheduler.tick(now)).toBe(1)
    expect(delivered.old).toBeUndefined()
    expect(delivered[`${reminder.occurrenceKey}|${reminder.remindAt}`]).toBe(now)
    expect(onReminder).toHaveBeenCalledWith(reminder)
  })
})
