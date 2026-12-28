export type CalendarViewMode = 'month' | 'week' | 'day'

export const WEEKDAY_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const
export const CALENDAR_COLORS = ['bg-chart-1', 'bg-chart-2', 'bg-chart-3', 'bg-chart-4', 'bg-chart-5'] as const

export interface ReminderOption {
  value: string
  label: string
  minutes: number | null
}

export const REMINDER_OPTIONS: ReminderOption[] = [
  { value: 'none', label: '不提醒', minutes: null },
  { value: '0', label: '日程开始时', minutes: 0 },
  { value: '5', label: '提前 5 分钟', minutes: 5 },
  { value: '15', label: '提前 15 分钟', minutes: 15 },
  { value: '30', label: '提前 30 分钟', minutes: 30 },
  { value: '60', label: '提前 1 小时', minutes: 60 },
  { value: '1440', label: '提前 1 天', minutes: 1440 },
]

export const REPEAT_OPTIONS = [
  { value: 'none', label: '不重复' },
  { value: 'FREQ=DAILY', label: '每天' },
  { value: 'FREQ=WEEKLY', label: '每周' },
  { value: 'FREQ=MONTHLY', label: '每月' },
  { value: 'FREQ=YEARLY', label: '每年' },
] as const

export interface CalendarDayCell {
  key: string
  date: number
  timestamp: number
  inMonth: boolean
  isToday: boolean
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

export function startOfDay(timestamp: number): number {
  const date = new Date(timestamp)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

export function addDays(timestamp: number, days: number): number {
  const date = new Date(timestamp)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, date.getHours(), date.getMinutes()).getTime()
}

export function startOfWeek(timestamp: number): number {
  const date = new Date(startOfDay(timestamp))
  const offset = (date.getDay() + 6) % 7
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - offset).getTime()
}

export function dayKey(timestamp: number): string {
  const date = new Date(timestamp)
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

function cellFor(timestamp: number, today: number, month?: number): CalendarDayCell {
  const date = new Date(timestamp)
  return {
    key: dayKey(timestamp),
    date: date.getDate(),
    timestamp,
    inMonth: month === undefined ? true : date.getMonth() === month,
    isToday: dayKey(timestamp) === dayKey(today),
  }
}

export function buildMonthGrid(anchor: number, today = Date.now()): CalendarDayCell[] {
  const date = new Date(anchor)
  const year = date.getFullYear()
  const month = date.getMonth()
  const first = new Date(year, month, 1).getTime()
  const gridStart = startOfWeek(first)
  return Array.from({ length: 42 }, (_, index) => {
    const ts = startOfDay(addDays(gridStart, index))
    return cellFor(ts, today, month)
  })
}

export function buildWeekDays(anchor: number, today = Date.now()): CalendarDayCell[] {
  const weekStart = startOfWeek(anchor)
  return Array.from({ length: 7 }, (_, index) => cellFor(startOfDay(addDays(weekStart, index)), today))
}

export function rangeForView(view: CalendarViewMode, anchor: number): { from: number; to: number } {
  if (view === 'month') {
    const grid = buildMonthGrid(anchor)
    const from = grid[0].timestamp
    const last = grid[grid.length - 1].timestamp
    return { from, to: addDays(last, 1) - 1 }
  }
  if (view === 'week') {
    const start = startOfWeek(anchor)
    return { from: start, to: addDays(start, 7) - 1 }
  }
  const dayStart = startOfDay(anchor)
  return { from: dayStart, to: addDays(dayStart, 1) - 1 }
}

export function shiftAnchor(view: CalendarViewMode, anchor: number, delta: number): number {
  const date = new Date(anchor)
  if (view === 'month') {
    const day = date.getDate()
    const target = new Date(date.getFullYear(), date.getMonth() + delta, 1)
    const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate()
    target.setDate(Math.min(day, lastDay))
    return target.getTime()
  }
  if (view === 'week') return addDays(anchor, delta * 7)
  return addDays(anchor, delta)
}

export function formatAnchorLabel(view: CalendarViewMode, anchor: number): string {
  const date = new Date(anchor)
  if (view === 'month') return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月`
  if (view === 'week') {
    const start = new Date(startOfWeek(anchor))
    const end = new Date(addDays(startOfWeek(anchor), 6))
    if (start.getFullYear() === end.getFullYear()) {
      return `${start.getFullYear()} 年 ${start.getMonth() + 1} 月 ${start.getDate()} 日 – ${end.getMonth() + 1} 月 ${end.getDate()} 日`
    }
    return `${start.getFullYear()} 年 ${start.getMonth() + 1} 月 ${start.getDate()} 日 – ${end.getFullYear()} 年 ${end.getMonth() + 1} 月 ${end.getDate()} 日`
  }
  const weekday = WEEKDAY_LABELS[(date.getDay() + 6) % 7]
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日 · ${weekday}`
}

export function formatTimeRange(startAt: number, endAt: number, allDay: boolean): string {
  if (allDay) return '全天'
  const start = new Date(startAt)
  const end = new Date(endAt)
  return `${pad2(start.getHours())}:${pad2(start.getMinutes())}–${pad2(end.getHours())}:${pad2(end.getMinutes())}`
}

export function formatDateTimeLocal(timestamp: number): string {
  const date = new Date(timestamp)
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

export function parseDateTimeLocal(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value.trim())
  if (!match) return null
  const timestamp = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    0,
    0,
  ).getTime()
  return Number.isFinite(timestamp) ? timestamp : null
}

export function formatReminderLabel(minutes: number | null): string {
  if (minutes === null) return '不提醒'
  return REMINDER_OPTIONS.find((option) => option.minutes === minutes)?.label ?? `提前 ${minutes} 分钟`
}

export function calendarColorClass(color: string | undefined): string {
  return color && color.startsWith('bg-') ? color : CALENDAR_COLORS[0]
}

export function colorBorderClass(color: string | undefined): string {
  return calendarColorClass(color).replace('bg-', 'border-')
}

export function groupOccurrencesByDay<T extends { startAt: number }>(occurrences: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>()
  for (const occurrence of occurrences) {
    const key = dayKey(occurrence.startAt)
    const list = map.get(key)
    if (list) list.push(occurrence)
    else map.set(key, [occurrence])
  }
  for (const list of map.values()) list.sort((a, b) => a.startAt - b.startAt)
  return map
}
