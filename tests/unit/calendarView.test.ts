import { describe, expect, it } from 'vitest'
import {
  buildMonthGrid,
  buildWeekDays,
  formatAnchorLabel,
  formatDateTimeLocal,
  formatTimeRange,
  groupOccurrencesByDay,
  parseDateTimeLocal,
  rangeForView,
  shiftAnchor,
} from '../../src/renderer/lib/calendarView'

const local = (year: number, month: number, day: number, hour = 0, minute = 0) =>
  new Date(year, month - 1, day, hour, minute, 0, 0).getTime()

describe('calendarView 日期与视图工具', () => {
  it('月视图网格从周一开始并覆盖整月，标记今天与跨月日期', () => {
    const anchor = local(2026, 12, 22)
    const today = local(2026, 12, 22)
    const grid = buildMonthGrid(anchor, today)
    expect(grid).toHaveLength(42)
    const first = new Date(grid[0].timestamp)
    expect(first.getDay()).toBe(1)
    expect(grid[0]).toMatchObject({ date: 30, inMonth: false })
    expect(grid.find((cell) => cell.key === '2026-12-22')).toMatchObject({ date: 22, inMonth: true, isToday: true })
    expect(grid.filter((cell) => cell.inMonth)).toHaveLength(31)
    expect(grid[41].inMonth).toBe(false)
  })

  it('周视图与月/周/日窗口范围、前后导航', () => {
    const anchor = local(2026, 12, 24, 15)
    const week = buildWeekDays(anchor, anchor)
    expect(week.map((cell) => cell.date)).toEqual([21, 22, 23, 24, 25, 26, 27])
    expect(new Date(rangeForView('week', anchor).from).getDate()).toBe(21)
    expect(new Date(rangeForView('day', anchor).from).getHours()).toBe(0)
    expect(new Date(rangeForView('month', anchor).from).getDate()).toBe(30)

    expect(new Date(shiftAnchor('month', local(2027, 1, 31), 1)).getMonth()).toBe(1)
    expect(new Date(shiftAnchor('month', local(2027, 1, 31), 1)).getDate()).toBe(28)
    expect(new Date(shiftAnchor('week', anchor, -1)).getDate()).toBe(17)
    expect(new Date(shiftAnchor('day', anchor, 1)).getDate()).toBe(25)
    expect(formatAnchorLabel('month', anchor)).toBe('2026 年 12 月')
    expect(formatAnchorLabel('day', anchor)).toBe('2026 年 12 月 24 日 · 周四')
  })

  it('格式化时间/日期输入并按天分组日程', () => {
    const startAt = local(2026, 12, 22, 9, 30)
    expect(formatTimeRange(startAt, startAt + 3_600_000, false)).toBe('09:30–10:30')
    expect(formatTimeRange(startAt, startAt + 3_600_000, true)).toBe('全天')
    const localValue = formatDateTimeLocal(startAt)
    expect(localValue).toBe('2026-12-22T09:30')
    expect(parseDateTimeLocal(localValue)).toBe(startAt)
    expect(parseDateTimeLocal('bad')).toBeNull()
    const grouped = groupOccurrencesByDay([
      { id: 'b', startAt: local(2026, 12, 22, 14) },
      { id: 'a', startAt: local(2026, 12, 22, 9) },
      { id: 'c', startAt: local(2026, 12, 23, 10) },
    ])
    expect(grouped.get('2026-12-22')?.map((item) => item.id)).toEqual(['a', 'b'])
    expect(grouped.get('2026-12-23')).toHaveLength(1)
  })
})
