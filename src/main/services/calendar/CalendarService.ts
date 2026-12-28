import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import type {
  CalendarDto,
  CalendarEventDto,
  CalendarEventInput,
  CalendarOccurrence,
  CalendarReminder,
  IcsApplyResult,
  IcsParseResult,
} from '../../../shared/p6Contracts'
import { parseIcs } from './IcsParser'
import { expandRRule, parseRRule } from './RRule'

export type CalendarErrorCode = 'VALIDATION_ERROR' | 'NOT_FOUND'

export class CalendarError extends Error {
  readonly code: CalendarErrorCode

  constructor(code: CalendarErrorCode, message: string) {
    super(message)
    this.name = 'CalendarError'
    this.code = code
  }
}

interface CalendarRow {
  id: string
  name: string
  color: string
  sort_order: number
  is_default: number
  created_at: number
  updated_at: number
}

interface EventRow {
  id: string
  calendar_id: string
  uid: string | null
  title: string
  description: string
  location: string
  organizer: string
  attendees_json: string
  start_at: number
  end_at: number
  all_day: number
  reminder_minutes: number | null
  rrule: string | null
  source: string
  source_message_id: string | null
  ics_sequence: number
  cancelled: number
  created_at: number
  updated_at: number
}

export interface CalendarServiceOptions {
  now?: () => number
}

const ALLOWED_REMINDERS = new Set([0, 5, 15, 30, 60, 1440])
const DEFAULT_CALENDAR_COLOR = 'bg-chart-1'
const DEFAULT_CALENDAR_ID = 'cal_default'

function parseAttendees(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

export class CalendarService {
  private readonly db: Database.Database
  private readonly now: () => number

  constructor(db: Database.Database, options: CalendarServiceOptions = {}) {
    this.db = db
    this.now = options.now ?? Date.now
    this.ensureDefaultCalendar()
  }

  private ensureDefaultCalendar(): string {
    const existing = this.db.prepare('SELECT id FROM calendars WHERE is_default = 1 ORDER BY sort_order ASC LIMIT 1').get() as
      | { id: string }
      | undefined
    if (existing) return existing.id
    const any = this.db.prepare('SELECT id FROM calendars ORDER BY created_at ASC LIMIT 1').get() as { id: string } | undefined
    if (any) {
      this.db.prepare('UPDATE calendars SET is_default = 1 WHERE id = ?').run(any.id)
      return any.id
    }
    const now = this.now()
    this.db
      .prepare(
        `INSERT INTO calendars(id, name, color, sort_order, is_default, created_at, updated_at)
         VALUES (?, '我的日历', ?, 1, 1, ?, ?)`,
      )
      .run(DEFAULT_CALENDAR_ID, DEFAULT_CALENDAR_COLOR, now, now)
    return DEFAULT_CALENDAR_ID
  }

  private mapCalendar(row: CalendarRow): CalendarDto {
    return {
      id: row.id,
      name: row.name,
      color: row.color,
      sortOrder: row.sort_order,
      isDefault: row.is_default === 1,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  listCalendars(): CalendarDto[] {
    const rows = this.db.prepare('SELECT * FROM calendars ORDER BY sort_order ASC, created_at ASC, rowid ASC').all() as CalendarRow[]
    return rows.map((row) => this.mapCalendar(row))
  }

  private requireCalendar(id: string): CalendarRow {
    const row = this.db.prepare('SELECT * FROM calendars WHERE id = ?').get(id) as CalendarRow | undefined
    if (!row) throw new CalendarError('NOT_FOUND', '日历不存在或已删除')
    return row
  }

  private validateCalendarName(name: string, excludeId?: string): string {
    const trimmed = (name ?? '').trim()
    if (trimmed.length < 1 || trimmed.length > 20) throw new CalendarError('VALIDATION_ERROR', '日历名称需为 1–20 个字')
    const duplicate = this.db
      .prepare('SELECT id FROM calendars WHERE name = ? COLLATE NOCASE AND id != ?')
      .get(trimmed, excludeId ?? '')
    if (duplicate) throw new CalendarError('VALIDATION_ERROR', `日历「${trimmed}」已存在`)
    return trimmed
  }

  createCalendar(input: { name: string; color?: string }): CalendarDto {
    const name = this.validateCalendarName(input?.name ?? '')
    const color = (input.color ?? DEFAULT_CALENDAR_COLOR).trim() || DEFAULT_CALENDAR_COLOR
    const id = `cal_${randomUUID()}`
    const now = this.now()
    const maxOrder = (this.db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM calendars').get() as { m: number }).m
    this.db
      .prepare(
        'INSERT INTO calendars(id, name, color, sort_order, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)',
      )
      .run(id, name, color, maxOrder + 1, now, now)
    return this.mapCalendar(this.requireCalendar(id))
  }

  updateCalendar(id: string, input: { name?: string; color?: string }): CalendarDto {
    const row = this.requireCalendar(id)
    const name = input.name !== undefined ? this.validateCalendarName(input.name, id) : row.name
    const color = input.color !== undefined ? input.color.trim() || row.color : row.color
    this.db.prepare('UPDATE calendars SET name = ?, color = ?, updated_at = ? WHERE id = ?').run(name, color, this.now(), id)
    return this.mapCalendar(this.requireCalendar(id))
  }

  deleteCalendar(id: string): boolean {
    const row = this.requireCalendar(id)
    if (row.is_default === 1) throw new CalendarError('VALIDATION_ERROR', '默认日历不可删除')
    const defaultId = this.ensureDefaultCalendar()
    const now = this.now()
    this.db.transaction(() => {
      this.db.prepare('UPDATE calendar_events SET calendar_id = ?, updated_at = ? WHERE calendar_id = ?').run(defaultId, now, id)
      this.db.prepare('DELETE FROM calendars WHERE id = ?').run(id)
    })()
    return true
  }

  private mapEvent(row: EventRow): CalendarEventDto {
    return {
      id: row.id,
      calendarId: row.calendar_id,
      uid: row.uid,
      title: row.title,
      description: row.description ?? '',
      location: row.location ?? '',
      organizer: row.organizer ?? '',
      attendees: parseAttendees(row.attendees_json),
      startAt: row.start_at,
      endAt: row.end_at,
      allDay: row.all_day === 1,
      reminderMinutes: row.reminder_minutes,
      rrule: row.rrule,
      source: row.source === 'ics' || row.source === 'mail' || row.source === 'ai' ? row.source : 'local',
      sourceMessageId: row.source_message_id,
      icsSequence: row.ics_sequence,
      cancelled: row.cancelled === 1,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  private requireEventRow(id: string): EventRow {
    const row = this.db.prepare('SELECT * FROM calendar_events WHERE id = ?').get(id) as EventRow | undefined
    if (!row) throw new CalendarError('NOT_FOUND', '日程不存在或已删除')
    return row
  }

  getEvent(id: string): CalendarEventDto {
    return this.mapEvent(this.requireEventRow(id))
  }

  private normalizeReminder(value: number | null | undefined, fallback: number | null): number | null {
    const resolved = value === undefined ? fallback : value
    if (resolved === null) return null
    if (!Number.isFinite(resolved) || !ALLOWED_REMINDERS.has(resolved)) {
      throw new CalendarError('VALIDATION_ERROR', '提醒时间不在允许范围内')
    }
    return resolved
  }

  private normalizeRRule(value: string | null | undefined, fallback: string | null): string | null {
    const resolved = value === undefined ? fallback : value
    if (resolved === null || resolved === '') return null
    try {
      const parsed = parseRRule(resolved)
      if (!parsed.freq) throw new Error('unknown frequency')
    } catch {
      throw new CalendarError('VALIDATION_ERROR', '重复规则格式无效')
    }
    return resolved.trim().replace(/^RRULE:/i, '')
  }

  private validateTimes(startAt: number, endAt: number): void {
    if (!Number.isFinite(startAt) || !Number.isFinite(endAt)) {
      throw new CalendarError('VALIDATION_ERROR', '日程开始与结束时间不能为空')
    }
    if (endAt < startAt) throw new CalendarError('VALIDATION_ERROR', '日程结束时间不得早于开始时间')
  }

  private normalizeAtendees(list: string[] | undefined): string[] {
    return [...new Set((list ?? []).map((item) => item.trim()).filter(Boolean))]
  }

  createEvent(input: CalendarEventInput): CalendarEventDto {
    const title = (input?.title ?? '').trim()
    if (title.length < 1 || title.length > 100) throw new CalendarError('VALIDATION_ERROR', '日程标题需为 1–100 个字')
    const startAt = Number(input.startAt)
    const endAt = Number(input.endAt)
    this.validateTimes(startAt, endAt)
    const calendarId = input.calendarId ?? this.ensureDefaultCalendar()
    this.requireCalendar(calendarId)
    const reminderMinutes = this.normalizeReminder(input.reminderMinutes, null)
    const rrule = this.normalizeRRule(input.rrule, null)
    const id = `evt_${randomUUID()}`
    const now = this.now()
    this.db
      .prepare(
        `INSERT INTO calendar_events(id, calendar_id, uid, title, description, location, organizer, attendees_json,
          start_at, end_at, all_day, reminder_minutes, rrule, source, source_message_id, ics_sequence, cancelled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      )
      .run(
        id,
        calendarId,
        input.uid?.trim() || null,
        title,
        (input.description ?? '').trim(),
        (input.location ?? '').trim(),
        (input.organizer ?? '').trim(),
        JSON.stringify(this.normalizeAtendees(input.attendees)),
        startAt,
        endAt,
        input.allDay ? 1 : 0,
        reminderMinutes,
        rrule,
        input.source && ['ics', 'mail', 'ai', 'local'].includes(input.source) ? input.source : 'local',
        input.sourceMessageId?.trim() || null,
        input.icsSequence && input.icsSequence > 0 ? Math.floor(input.icsSequence) : 0,
        now,
        now,
      )
    return this.getEvent(id)
  }

  updateEvent(id: string, input: CalendarEventInput): CalendarEventDto {
    const existing = this.requireEventRow(id)
    const title = (input.title ?? existing.title).trim()
    if (title.length < 1 || title.length > 100) throw new CalendarError('VALIDATION_ERROR', '日程标题需为 1–100 个字')
    const startAt = input.startAt ?? existing.start_at
    const endAt = input.endAt ?? existing.end_at
    this.validateTimes(startAt, endAt)
    const calendarId = input.calendarId ?? existing.calendar_id
    this.requireCalendar(calendarId)
    const reminderMinutes = this.normalizeReminder(input.reminderMinutes, existing.reminder_minutes)
    const rrule = this.normalizeRRule(input.rrule, existing.rrule)
    this.db
      .prepare(
        `UPDATE calendar_events SET calendar_id = ?, uid = ?, title = ?, description = ?, location = ?, organizer = ?,
          attendees_json = ?, start_at = ?, end_at = ?, all_day = ?, reminder_minutes = ?, rrule = ?, source = ?,
          source_message_id = ?, ics_sequence = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        calendarId,
        input.uid !== undefined ? input.uid?.trim() || null : existing.uid,
        title,
        input.description !== undefined ? input.description.trim() : existing.description,
        input.location !== undefined ? input.location.trim() : existing.location,
        input.organizer !== undefined ? input.organizer.trim() : existing.organizer,
        JSON.stringify(input.attendees !== undefined ? this.normalizeAtendees(input.attendees) : parseAttendees(existing.attendees_json)),
        startAt,
        endAt,
        input.allDay !== undefined ? (input.allDay ? 1 : 0) : existing.all_day,
        reminderMinutes,
        rrule,
        input.source && ['ics', 'mail', 'ai', 'local'].includes(input.source) ? input.source : existing.source,
        input.sourceMessageId !== undefined ? input.sourceMessageId?.trim() || null : existing.source_message_id,
        input.icsSequence !== undefined ? Math.max(0, Math.floor(input.icsSequence)) : existing.ics_sequence,
        this.now(),
        id,
      )
    return this.getEvent(id)
  }

  deleteEvent(id: string): boolean {
    this.requireEventRow(id)
    return this.db.prepare('DELETE FROM calendar_events WHERE id = ?').run(id).changes > 0
  }

  listRange(input: {
    from: number
    to: number
    calendarIds?: string[]
  }): CalendarOccurrence[] {
    if (!Number.isFinite(input.from) || !Number.isFinite(input.to) || input.to < input.from) {
      throw new CalendarError('VALIDATION_ERROR', '查询时间范围无效')
    }
    const calendarRows = this.listCalendars()
    const calendarMap = new Map(calendarRows.map((calendar) => [calendar.id, calendar]))
    const allowed = input.calendarIds && input.calendarIds.length > 0 ? new Set(input.calendarIds) : null
    const rows = this.db.prepare('SELECT * FROM calendar_events WHERE cancelled = 0 ORDER BY start_at ASC').all() as EventRow[]
    const occurrences: CalendarOccurrence[] = []
    for (const row of rows) {
      if (allowed && !allowed.has(row.calendar_id)) continue
      const calendar = calendarMap.get(row.calendar_id)
      const event = this.mapEvent(row)
      const baseOccurrence = {
        eventId: event.id,
        calendarId: event.calendarId,
        calendarName: calendar?.name ?? '我的日历',
        color: calendar?.color ?? DEFAULT_CALENDAR_COLOR,
        title: event.title,
        description: event.description,
        location: event.location,
        organizer: event.organizer,
        attendees: event.attendees,
        allDay: event.allDay,
        reminderMinutes: event.reminderMinutes,
        rrule: event.rrule,
        source: event.source,
        sourceMessageId: event.sourceMessageId,
        isRecurring: Boolean(event.rrule),
      }
      if (event.rrule) {
        for (const occurrence of expandRRule({
          startAt: event.startAt,
          endAt: event.endAt,
          rrule: event.rrule,
          windowFrom: input.from,
          windowTo: input.to,
        })) {
          occurrences.push({
            ...baseOccurrence,
            occurrenceKey: `${event.id}:${occurrence.startAt}`,
            startAt: occurrence.startAt,
            endAt: occurrence.endAt,
          })
        }
      } else if (event.startAt <= input.to && Math.max(event.endAt, event.startAt) >= input.from) {
        occurrences.push({
          ...baseOccurrence,
          occurrenceKey: `${event.id}:${event.startAt}`,
          startAt: event.startAt,
          endAt: event.endAt,
        })
      }
    }
    return occurrences.sort((a, b) => a.startAt - b.startAt || a.title.localeCompare(b.title))
  }

  previewIcs(icsText: string): IcsParseResult {
    if (!icsText?.trim()) throw new CalendarError('VALIDATION_ERROR', 'ICS 内容不能为空')
    try {
      return parseIcs(icsText)
    } catch (error) {
      throw new CalendarError('VALIDATION_ERROR', error instanceof Error ? error.message : 'ICS 解析失败')
    }
  }

  applyIcs(input: { icsText: string; calendarId?: string; sourceMessageId?: string }): IcsApplyResult {
    const parsed = this.previewIcs(input.icsText)
    const calendarId = input.calendarId ?? this.ensureDefaultCalendar()
    this.requireCalendar(calendarId)
    let added = 0
    let updated = 0
    let cancelled = 0
    let skipped = 0
    const touched: CalendarEventDto[] = []
    const method = parsed.method.toUpperCase()
    for (const event of parsed.events) {
      const existing = event.uid
        ? (this.db
            .prepare('SELECT * FROM calendar_events WHERE calendar_id = ? AND uid = ?')
            .get(calendarId, event.uid) as EventRow | undefined)
        : undefined
      if (method === 'CANCEL' || event.cancelled) {
        if (existing) {
          if (event.sequence <= existing.ics_sequence) {
            skipped += 1
            continue
          }
          this.db.prepare('DELETE FROM calendar_events WHERE id = ?').run(existing.id)
          cancelled += 1
        } else {
          skipped += 1
        }
        continue
      }
      if (existing) {
        if (event.sequence <= existing.ics_sequence) {
          skipped += 1
          continue
        }
        try {
          const next = this.updateEvent(existing.id, {
            calendarId,
            title: event.summary.slice(0, 100),
            description: event.description,
            location: event.location,
            organizer: event.organizer,
            attendees: event.attendees,
            startAt: event.startAt,
            endAt: event.endAt,
            allDay: event.allDay,
            reminderMinutes: event.reminderMinutes,
            rrule: event.rrule,
            source: 'ics',
            sourceMessageId: input.sourceMessageId ?? existing.source_message_id,
            uid: event.uid,
            icsSequence: event.sequence,
          })
          updated += 1
          touched.push(next)
        } catch {
          skipped += 1
        }
        continue
      }
      try {
        const created = this.createEvent({
          calendarId,
          title: event.summary.slice(0, 100),
          description: event.description,
          location: event.location,
          organizer: event.organizer,
          attendees: event.attendees,
          startAt: event.startAt,
          endAt: event.endAt,
          allDay: event.allDay,
          reminderMinutes: event.reminderMinutes,
          rrule: event.rrule,
          source: 'ics',
          sourceMessageId: input.sourceMessageId ?? null,
          uid: event.uid,
          icsSequence: event.sequence,
        })
        added += 1
        touched.push(created)
      } catch {
        skipped += 1
      }
    }
    const message =
      cancelled > 0
        ? `已处理会议取消通知：已从日历移除 ${cancelled} 个日程${skipped > 0 ? `，跳过 ${skipped} 个` : ''}`
        : `已处理会议邀请：新增 ${added} 个，更新 ${updated} 个${skipped > 0 ? `，跳过 ${skipped} 个` : ''}`
    return { added, updated, cancelled, skipped, events: touched, message }
  }

  dueReminders(now: number): CalendarReminder[] {
    const horizon = 86_400_000
    const occurrences = this.listRange({ from: now, to: now + horizon })
    const reminders: CalendarReminder[] = []
    for (const occurrence of occurrences) {
      if (occurrence.reminderMinutes == null) continue
      const remindAt = occurrence.startAt - occurrence.reminderMinutes * 60_000
      if (remindAt >= now - 60_000 && remindAt <= now + 60_000) {
        reminders.push({
          occurrenceKey: occurrence.occurrenceKey,
          eventId: occurrence.eventId,
          calendarId: occurrence.calendarId,
          title: occurrence.title,
          location: occurrence.location,
          startAt: occurrence.startAt,
          remindAt,
        })
      }
    }
    return reminders.sort((a, b) => a.remindAt - b.remindAt)
  }
}
