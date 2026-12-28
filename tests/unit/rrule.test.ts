import { describe, expect, it } from 'vitest'
import { expandRRule, parseRRule } from '../../src/main/services/calendar/RRule'

const local = (year: number, month: number, day: number, hour = 10, minute = 0) =>
  new Date(year, month - 1, day, hour, minute, 0, 0).getTime()

describe('RRule 解析与窗口展开', () => {
  it('解析 FREQ/INTERVAL/COUNT/UNTIL/BYDAY 与 RRULE 前缀', () => {
    expect(parseRRule('FREQ=WEEKLY;INTERVAL=2;COUNT=3;BYDAY=MO,WE')).toMatchObject({
      freq: 'WEEKLY',
      interval: 2,
      count: 3,
      byDay: [1, 3],
    })
    const until = parseRRule('RRULE:FREQ=DAILY;UNTIL=20261225T000000Z')
    expect(until.freq).toBe('DAILY')
    expect(until.until).toBe(Date.UTC(2026, 11, 25, 0, 0, 0))
    expect(parseRRule(null)).toMatchObject({ freq: null, interval: 1 })
    expect(parseRRule('FREQ=HOURLY')).toMatchObject({ freq: null })
    expect(() => parseRRule('INTERVAL=2')).toThrow()
  })

  it('每天/自定义间隔/COUNT/UNTIL 展开', () => {
    const startAt = local(2026, 12, 22, 10)
    const endAt = startAt + 3_600_000
    const result = expandRRule({
      startAt,
      endAt,
      rrule: 'FREQ=DAILY;INTERVAL=2;COUNT=5',
      windowFrom: local(2026, 12, 1),
      windowTo: local(2026, 12, 31),
    })
    expect(result.map((item) => new Date(item.startAt).getDate())).toEqual([22, 24, 26, 28, 30])
    expect(result.every((item) => item.endAt - item.startAt === 3_600_000)).toBe(true)
    expect(result[0].startAt).toBe(startAt)

    const limited = expandRRule({
      startAt,
      endAt,
      rrule: 'FREQ=DAILY;UNTIL=20261224T100000Z',
      windowFrom: local(2026, 12, 1),
      windowTo: local(2026, 12, 31),
    })
    // UNTIL 为 UTC 时间，本地时区按对应 UTC 截断
    expect(limited.length).toBeGreaterThanOrEqual(3)
    expect(limited.length).toBeLessThanOrEqual(4)

    const narrow = expandRRule({
      startAt,
      endAt,
      rrule: 'FREQ=DAILY',
      windowFrom: local(2026, 12, 24),
      windowTo: local(2026, 12, 26, 23),
    })
    expect(narrow.map((item) => new Date(item.startAt).getDate())).toEqual([24, 25, 26])

    const capped = expandRRule({
      startAt,
      endAt,
      rrule: 'FREQ=DAILY',
      windowFrom: local(2026, 12, 1),
      windowTo: local(2027, 12, 31),
      maxOccurrences: 4,
    })
    expect(capped).toHaveLength(4)
  })

  it('每周间隔、每月月末与每年闰日按窗口展开', () => {
    const weekly = expandRRule({
      startAt: local(2026, 12, 22),
      endAt: local(2026, 12, 22, 11),
      rrule: 'FREQ=WEEKLY;INTERVAL=2;COUNT=3',
      windowFrom: local(2026, 12, 1),
      windowTo: local(2027, 2, 1),
    })
    expect(weekly.map((item) => new Date(item.startAt).getDate())).toEqual([22, 5, 19])

    const monthly = expandRRule({
      startAt: local(2027, 1, 31),
      endAt: local(2027, 1, 31, 11),
      rrule: 'FREQ=MONTHLY;COUNT=4',
      windowFrom: local(2027, 1, 1),
      windowTo: local(2027, 6, 1),
    })
    expect(monthly.map((item) => `${new Date(item.startAt).getMonth() + 1}-${new Date(item.startAt).getDate()}`)).toEqual([
      '1-31',
      '2-28',
      '3-31',
      '4-30',
    ])

    const yearly = expandRRule({
      startAt: local(2024, 2, 29, 9),
      endAt: local(2024, 2, 29, 10),
      rrule: 'FREQ=YEARLY;COUNT=5',
      windowFrom: local(2024, 1, 1),
      windowTo: local(2028, 12, 31),
    })
    expect(yearly.map((item) => new Date(item.startAt).getFullYear())).toEqual([2024, 2025, 2026, 2027, 2028])
    expect(yearly.map((item) => new Date(item.startAt).getDate())).toEqual([29, 28, 28, 28, 29])
  })

  it('WEEKLY 的 BYDAY 会展开同一周内多个候选日并按 COUNT 截断', () => {
    const startAt = local(2026, 12, 22, 10) // 周二
    const result = expandRRule({
      startAt,
      endAt: startAt + 3_600_000,
      rrule: 'FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6',
      windowFrom: local(2026, 12, 1),
      windowTo: local(2027, 2, 1),
    })
    expect(
      result.map((item) => {
        const date = new Date(item.startAt)
        return `${date.getMonth() + 1}-${date.getDate()}`
      }),
    ).toEqual(['12-22', '12-23', '12-28', '12-30', '1-4', '1-6'])
    expect(result.every((item) => new Date(item.startAt).getHours() === 10)).toBe(true)
    expect(result.every((item) => item.endAt - item.startAt === 3_600_000)).toBe(true)
  })

  it('WEEKLY BYDAY 在窄窗口内仍按完整序列计算 COUNT 与窗口', () => {
    const startAt = local(2026, 12, 22, 10)
    const result = expandRRule({
      startAt,
      endAt: startAt + 3_600_000,
      rrule: 'FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6',
      windowFrom: local(2026, 12, 28),
      windowTo: local(2027, 1, 1),
    })
    expect(result.map((item) => new Date(item.startAt).getDate())).toEqual([28, 30])
  })

  it('DAILY BYDAY 作为星期过滤，且不重复输出 DTSTART', () => {
    const startAt = local(2026, 12, 22, 10) // 周二
    const result = expandRRule({
      startAt,
      endAt: startAt + 3_600_000,
      rrule: 'FREQ=DAILY;BYDAY=MO,WE,FR;COUNT=5',
      windowFrom: local(2026, 12, 1),
      windowTo: local(2027, 1, 1),
    })
    expect(
      result.map((item) => {
        const date = new Date(item.startAt)
        return `${date.getMonth() + 1}-${date.getDate()}`
      }),
    ).toEqual(['12-22', '12-23', '12-25', '12-28', '12-30'])
  })
})
