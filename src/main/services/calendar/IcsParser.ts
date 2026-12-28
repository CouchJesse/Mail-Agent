import type { IcsEventInfo, IcsParseResult } from '../../../shared/p6Contracts'

interface IcsProperty {
  name: string
  params: Record<string, string>
  value: string
}

function parseParams(raw: string): Record<string, string> {
  const result: Record<string, string> = {}
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=')
    if (eq < 0) continue
    result[part.slice(0, eq).trim().toUpperCase()] = part.slice(eq + 1).trim().replace(/^"|"$/g, '')
  }
  return result
}

function unescapeIcsText(raw: string): string {
  return raw.replace(/\\n/gi, '\n').replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\\\/g, '\\')
}

function extractAddress(property: IcsProperty): string {
  const value = property.value.replace(/^mailto:/i, '').trim()
  return value
}

function getTimeZoneOffset(timestamp: number, timeZone: string): number {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
  const parts = formatter.formatToParts(new Date(timestamp))
  const values: Record<string, number> = {}
  for (const part of parts) {
    if (part.type !== 'literal') values[part.type] = Number(part.value)
  }
  const asUtc = Date.UTC(
    values.year ?? 1970,
    (values.month ?? 1) - 1,
    values.day ?? 1,
    values.hour ?? 0,
    values.minute ?? 0,
    values.second ?? 0,
  )
  return asUtc - timestamp
}

function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timeZone: string,
): number {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second)
  try {
    let timestamp = guess - getTimeZoneOffset(guess, timeZone)
    timestamp = guess - getTimeZoneOffset(timestamp, timeZone)
    return timestamp
  } catch {
    return new Date(year, month - 1, day, hour, minute, second).getTime()
  }
}

function parseDateTime(value: string, params: Record<string, string>): { at: number; isDate: boolean } {
  const raw = value.trim()
  if (params.VALUE?.toUpperCase() === 'DATE' || /^\d{8}$/.test(raw)) {
    const match = /^(\d{4})(\d{2})(\d{2})$/.exec(raw)
    if (!match) throw new Error(`无效的 ICS 日期：${raw}`)
    const at = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 0, 0, 0, 0).getTime()
    return { at, isDate: true }
  }
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/i.exec(raw)
  if (!match) {
    const parsed = Date.parse(raw)
    if (!Number.isFinite(parsed)) throw new Error(`无效的 ICS 时间：${raw}`)
    return { at: parsed, isDate: false }
  }
  const [, y, mo, d, h, mi, s, z] = match
  const year = Number(y)
  const month = Number(mo)
  const day = Number(d)
  const hour = Number(h)
  const minute = Number(mi)
  const second = Number(s)
  if (z) return { at: Date.UTC(year, month - 1, day, hour, minute, second), isDate: false }
  const tzid = params.TZID
  if (tzid) return { at: zonedTimeToUtc(year, month, day, hour, minute, second, tzid), isDate: false }
  return { at: new Date(year, month - 1, day, hour, minute, second, 0).getTime(), isDate: false }
}

function parseTriggerMinutes(value: string): number | null {
  const raw = value.trim().toUpperCase()
  if (!raw || raw.startsWith('+')) return null
  let total = 0
  const week = /(\d+)W/.exec(raw)
  const day = /(\d+)D/.exec(raw)
  const hour = /(\d+)H/.exec(raw)
  const minute = /(\d+)M/.exec(raw)
  if (!week && !day && !hour && !minute) return null
  if (week) total += Number(week[1]) * 7 * 24 * 60
  if (day) total += Number(day[1]) * 24 * 60
  if (hour) total += Number(hour[1]) * 60
  if (minute) total += Number(minute[1])
  return total > 0 ? total : null
}

function parseEventBlock(lines: string[], method: string): IcsEventInfo | null {
  const properties: IcsProperty[] = []
  let inAlarm = false
  let alarmTrigger: string | null = null
  for (const line of lines) {
    const colon = line.indexOf(':')
    if (colon < 0) continue
    const left = line.slice(0, colon)
    const parts = left.split(';')
    const property: IcsProperty = {
      name: parts[0].trim().toUpperCase(),
      params: parseParams(parts.slice(1).join(';')),
      value: line.slice(colon + 1),
    }
    if (property.name === 'BEGIN' && property.value.trim().toUpperCase() === 'VALARM') {
      inAlarm = true
      continue
    }
    if (property.name === 'END' && property.value.trim().toUpperCase() === 'VALARM') {
      inAlarm = false
      continue
    }
    if (inAlarm) {
      if (property.name === 'TRIGGER') alarmTrigger = property.value.trim()
      continue
    }
    properties.push(property)
  }
  const get = (name: string) => properties.find((property) => property.name === name)
  const getAll = (name: string) => properties.filter((property) => property.name === name)
  const summary = get('SUMMARY') ? unescapeIcsText(get('SUMMARY')!.value.trim()) : ''
  if (!summary && !get('DTSTART')) return null
  const dtStartProperty = get('DTSTART')
  if (!dtStartProperty) return null
  const start = parseDateTime(dtStartProperty.value, dtStartProperty.params)
  const dtEndProperty = get('DTEND')
  const end = dtEndProperty ? parseDateTime(dtEndProperty.value, dtEndProperty.params) : null
  const allDay = start.isDate || dtStartProperty.params.VALUE?.toUpperCase() === 'DATE'
  let startAt = start.at
  let endAt = end?.at ?? (allDay ? startAt + 86_400_000 : startAt + 3_600_000)
  if (endAt < startAt) endAt = allDay ? startAt + 86_400_000 : startAt
  if (allDay && endAt === startAt) endAt = startAt + 86_400_000
  const rruleProperty = get('RRULE')
  const trigger = alarmTrigger ? parseTriggerMinutes(alarmTrigger) : null
  const status = get('STATUS')?.value.trim().toUpperCase()
  const cancelled = status === 'CANCELLED' || method.toUpperCase() === 'CANCEL'
  const uidValue = get('UID')?.value.trim()
  const sequenceRaw = Number(get('SEQUENCE')?.value.trim() ?? '0')
  return {
    uid: uidValue || null,
    sequence: Number.isFinite(sequenceRaw) && sequenceRaw >= 0 ? Math.floor(sequenceRaw) : 0,
    method: method.toUpperCase(),
    summary: summary || '未命名日程',
    description: get('DESCRIPTION') ? unescapeIcsText(get('DESCRIPTION')!.value.trim()) : '',
    location: get('LOCATION') ? unescapeIcsText(get('LOCATION')!.value.trim()) : '',
    organizer: get('ORGANIZER') ? extractAddress(get('ORGANIZER')!) : '',
    attendees: getAll('ATTENDEE').map(extractAddress).filter(Boolean),
    startAt,
    endAt,
    allDay,
    rrule: rruleProperty?.value.trim() || null,
    reminderMinutes: trigger,
    cancelled,
  }
}

export function parseIcs(icsText: string): IcsParseResult {
  if (!icsText || !/BEGIN:VCALENDAR/i.test(icsText)) {
    throw new Error('不是有效的 ICS 文件：缺少 BEGIN:VCALENDAR')
  }
  const unfolded: string[] = []
  for (const line of icsText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')) {
    if (/^[ \t]/.test(line) && unfolded.length > 0) unfolded[unfolded.length - 1] += line.slice(1)
    else unfolded.push(line)
  }
  let method = 'REQUEST'
  const blocks: string[][] = []
  let current: string[] | null = null
  for (const raw of unfolded) {
    const line = raw.trim()
    if (!line) continue
    if (/^BEGIN:VEVENT$/i.test(line)) {
      current = []
      continue
    }
    if (/^END:VEVENT$/i.test(line)) {
      if (current) blocks.push(current)
      current = null
      continue
    }
    if (current) {
      current.push(line)
    } else if (/^METHOD:/i.test(line)) {
      method = line.slice(line.indexOf(':') + 1).trim().toUpperCase() || 'REQUEST'
    }
  }
  const warnings: string[] = []
  const events: IcsEventInfo[] = []
  blocks.forEach((block, index) => {
    try {
      const parsed = parseEventBlock(block, method)
      if (parsed) events.push(parsed)
      else warnings.push(`第 ${index + 1} 个 VEVENT 缺少开始时间，已跳过`)
    } catch (error) {
      warnings.push(`第 ${index + 1} 个 VEVENT 解析失败：${error instanceof Error ? error.message : '未知错误'}`)
    }
  })
  return { method, events, warnings }
}
