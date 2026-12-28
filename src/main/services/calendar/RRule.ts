export type RRuleFrequency = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'

export interface ParsedRRule {
  freq: RRuleFrequency | null
  interval: number
  count?: number
  until?: number
  byDay?: number[]
  raw: string
}

export interface RRuleExpansionInput {
  startAt: number
  endAt: number
  rrule: string
  windowFrom: number
  windowTo: number
  maxOccurrences?: number
}

export interface RRuleOccurrence {
  startAt: number
  endAt: number
}

const FREQUENCIES: RRuleFrequency[] = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']
const DAY_MAP: Record<string, number> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
}

function parseUntilTimestamp(raw: string): number {
  const value = raw.trim()
  const utc = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/i.exec(value)
  if (utc) {
    return Date.UTC(Number(utc[1]), Number(utc[2]) - 1, Number(utc[3]), Number(utc[4]), Number(utc[5]), Number(utc[6]))
  }
  const localDateTime = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/.exec(value)
  if (localDateTime) {
    return new Date(
      Number(localDateTime[1]),
      Number(localDateTime[2]) - 1,
      Number(localDateTime[3]),
      Number(localDateTime[4]),
      Number(localDateTime[5]),
      Number(localDateTime[6]),
    ).getTime()
  }
  const dateOnly = /^(\d{4})(\d{2})(\d{2})$/.exec(value)
  if (dateOnly) {
    return new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]), 23, 59, 59).getTime()
  }
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed)) throw new Error(`无效的 RRULE UNTIL 值：${raw}`)
  return parsed
}

export function parseRRule(raw: string | null | undefined): ParsedRRule {
  if (!raw || !raw.trim()) return { freq: null, interval: 1, raw: '' }
  let text = raw.trim().replace(/^RRULE:/i, '')
  if (!/FREQ=/i.test(text)) throw new Error('无效的重复规则：缺少 FREQ')
  const values = new Map<string, string>()
  for (const segment of text.split(';')) {
    const [key, ...rest] = segment.split('=')
    if (!key || rest.length === 0) continue
    values.set(key.trim().toUpperCase(), rest.join('=').trim())
  }
  const freqValue = (values.get('FREQ') ?? '').toUpperCase()
  const freq = FREQUENCIES.includes(freqValue as RRuleFrequency) ? (freqValue as RRuleFrequency) : null
  if (!freq) return { freq: null, interval: 1, raw: raw.trim() }

  let interval = 1
  if (values.has('INTERVAL')) {
    const parsed = Number(values.get('INTERVAL'))
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 999) throw new Error('无效的 RRULE INTERVAL')
    interval = parsed
  }
  let count: number | undefined
  if (values.has('COUNT')) {
    const parsed = Number(values.get('COUNT'))
    if (!Number.isInteger(parsed) || parsed < 1) throw new Error('无效的 RRULE COUNT')
    count = parsed
  }
  let until: number | undefined
  if (values.has('UNTIL')) {
    until = parseUntilTimestamp(values.get('UNTIL')!)
  }
  let byDay: number[] | undefined
  if (values.has('BYDAY')) {
    byDay = values
      .get('BYDAY')!
      .split(',')
      .map((item) => DAY_MAP[item.trim().slice(-2).toUpperCase()])
      .filter((day): day is number => day !== undefined)
  }
  return { freq, interval, ...(count !== undefined ? { count } : {}), ...(until !== undefined ? { until } : {}), ...(byDay ? { byDay } : {}), raw: raw.trim() }
}

function buildOccurrenceStart(base: Date, freq: RRuleFrequency, interval: number, index: number): Date {
  const step = index * interval
  if (freq === 'DAILY') {
    return new Date(
      base.getFullYear(),
      base.getMonth(),
      base.getDate() + step,
      base.getHours(),
      base.getMinutes(),
      base.getSeconds(),
      base.getMilliseconds(),
    )
  }
  if (freq === 'WEEKLY') {
    return new Date(
      base.getFullYear(),
      base.getMonth(),
      base.getDate() + step * 7,
      base.getHours(),
      base.getMinutes(),
      base.getSeconds(),
      base.getMilliseconds(),
    )
  }
  if (freq === 'MONTHLY') {
    const monthIndex = base.getMonth() + step
    const year = base.getFullYear() + Math.floor(monthIndex / 12)
    const month = ((monthIndex % 12) + 12) % 12
    const lastDay = new Date(year, month + 1, 0).getDate()
    const day = Math.min(base.getDate(), lastDay)
    return new Date(
      year,
      month,
      day,
      base.getHours(),
      base.getMinutes(),
      base.getSeconds(),
      base.getMilliseconds(),
    )
  }
  const year = base.getFullYear() + step
  const month = base.getMonth()
  const lastDay = new Date(year, month + 1, 0).getDate()
  const day = Math.min(base.getDate(), lastDay)
  return new Date(year, month, day, base.getHours(), base.getMinutes(), base.getSeconds(), base.getMilliseconds())
}

function startOfWeekMonday(base: Date): Date {
  const weekday = base.getDay() // 0=Sunday ... 6=Saturday
  const offset = (weekday + 6) % 7 // Monday=0 ... Sunday=6
  return new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate() - offset,
    base.getHours(),
    base.getMinutes(),
    base.getSeconds(),
    base.getMilliseconds(),
  )
}

function offsetFromMonday(weekday: number): number {
  return (weekday + 6) % 7
}

export function expandRRule(input: RRuleExpansionInput): RRuleOccurrence[] {
  let parsed: ParsedRRule
  try {
    parsed = parseRRule(input.rrule)
  } catch {
    return []
  }
  if (!parsed.freq) return []
  const max = Math.max(1, Math.min(input.maxOccurrences ?? 1000, 5000))
  const base = new Date(input.startAt)
  const duration = Math.max(0, input.endAt - input.startAt)
  const occurrences: RRuleOccurrence[] = []
  let generated = 0
  const consider = (current: Date): boolean => {
    const startAt = current.getTime()
    if (startAt > input.windowTo) return false
    if (parsed.until !== undefined && startAt > parsed.until) return false
    if (parsed.count !== undefined && generated >= parsed.count) return false
    generated += 1
    if (startAt >= input.windowFrom) occurrences.push({ startAt, endAt: startAt + duration })
    return occurrences.length < max && (parsed.count === undefined || generated < parsed.count)
  }

  // BYDAY：周重复按“周内候选日”展开；DTSTART 始终作为首个实例保留。
  if (parsed.byDay && parsed.byDay.length > 0 && parsed.freq === 'WEEKLY') {
    if (!consider(base)) return occurrences
    const offsets = Array.from(new Set(parsed.byDay.map(offsetFromMonday))).sort((a, b) => a - b)
    const weekStart = startOfWeekMonday(base)
    for (let week = 0; week < 10_000; week += 1) {
      const weekAnchor = new Date(
        weekStart.getFullYear(),
        weekStart.getMonth(),
        weekStart.getDate() + week * parsed.interval * 7,
        base.getHours(),
        base.getMinutes(),
        base.getSeconds(),
        base.getMilliseconds(),
      )
      if (weekAnchor.getTime() > input.windowTo + 7 * 86_400_000) break
      for (const offset of offsets) {
        const candidate = new Date(
          weekAnchor.getFullYear(),
          weekAnchor.getMonth(),
          weekAnchor.getDate() + offset,
          base.getHours(),
          base.getMinutes(),
          base.getSeconds(),
          base.getMilliseconds(),
        )
        if (candidate.getTime() <= base.getTime()) continue
        if (!consider(candidate)) return occurrences
      }
    }
    return occurrences
  }

  // DAILY + BYDAY 作为星期过滤；DTSTART 同样保留。
  if (parsed.byDay && parsed.byDay.length > 0 && parsed.freq === 'DAILY') {
    if (!consider(base)) return occurrences
    const allowed = new Set(parsed.byDay)
    for (let index = 1; index < 100_000; index += 1) {
      const candidate = new Date(
        base.getFullYear(),
        base.getMonth(),
        base.getDate() + index * parsed.interval,
        base.getHours(),
        base.getMinutes(),
        base.getSeconds(),
        base.getMilliseconds(),
      )
      if (candidate.getTime() > input.windowTo) break
      if (allowed.has(candidate.getDay()) && !consider(candidate)) return occurrences
    }
    return occurrences
  }

  let index = 0
  while (index < max) {
    if (parsed.count !== undefined && index >= parsed.count) break
    const current = index === 0 ? new Date(input.startAt) : buildOccurrenceStart(base, parsed.freq, parsed.interval, index)
    const startAt = current.getTime()
    if (parsed.until !== undefined && startAt > parsed.until) break
    if (startAt > input.windowTo) break
    if (startAt >= input.windowFrom) occurrences.push({ startAt, endAt: startAt + duration })
    index += 1
  }
  return occurrences
}
