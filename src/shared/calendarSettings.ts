export const CALENDAR_DEFAULT_ID_SETTING_KEY = 'ui.calendar.defaultId'
export const CALENDAR_DEFAULT_REMINDER_SETTING_KEY = 'ui.calendar.defaultReminderMinutes'

export const CALENDAR_REMINDER_MINUTES = [0, 5, 15, 30, 60, 1440] as const

export function normalizeDefaultReminderMinutes(value: unknown): number | null {
  const numeric =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : null
  if (numeric === null || !CALENDAR_REMINDER_MINUTES.includes(numeric as (typeof CALENDAR_REMINDER_MINUTES)[number])) {
    return null
  }
  return numeric
}

export function reminderSelectValue(value: unknown): string {
  const minutes = normalizeDefaultReminderMinutes(value)
  return minutes === null ? 'none' : String(minutes)
}

export function parseReminderSelectValue(value: string): number | null {
  if (value === 'none') return null
  return normalizeDefaultReminderMinutes(value)
}

export function resolveDefaultCalendarId(
  preferredId: string,
  calendars: Array<{ id: string; isDefault: boolean }>,
): string {
  if (preferredId && calendars.some((calendar) => calendar.id === preferredId)) return preferredId
  return calendars.find((calendar) => calendar.isDefault)?.id ?? calendars[0]?.id ?? ''
}
