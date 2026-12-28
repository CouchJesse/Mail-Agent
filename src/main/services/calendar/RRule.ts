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
