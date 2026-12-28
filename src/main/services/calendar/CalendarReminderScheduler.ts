import type { CalendarReminder } from '../../../shared/p6Contracts'

export interface CalendarReminderSchedulerDeps {
  dueReminders: (now: number) => CalendarReminder[]
  onReminder: (reminder: CalendarReminder) => void
  readDelivered: () => Record<string, number>
  writeDelivered: (records: Record<string, number>) => void
  now?: () => number
}

export interface CalendarReminderSchedulerOptions {
  pollIntervalMs?: number
  retentionMs?: number
}

/**
 * 日历提醒调度器：每 30 秒检查临近到点的提醒，按 occurrenceKey+remindAt 持久化去重。
 * 应用休眠/重启后，60 秒窗口内尚未送达的提醒仍会补发一次。
 */
export class CalendarReminderScheduler {
  private readonly now: () => number
  private readonly pollIntervalMs: number
  private readonly retentionMs: number
  private timer: ReturnType<typeof setInterval> | null = null
  private running = false

  constructor(
    private readonly deps: CalendarReminderSchedulerDeps,
    options: CalendarReminderSchedulerOptions = {},
  ) {
    this.now = deps.now ?? Date.now
    this.pollIntervalMs = Math.max(5_000, options.pollIntervalMs ?? 30_000)
    this.retentionMs = Math.max(60_000, options.retentionMs ?? 7 * 24 * 60 * 60 * 1000)
  }

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => this.tick(), this.pollIntervalMs)
    this.timer.unref?.()
    this.tick()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  tick(nowMs: number = this.now()): number {
    if (this.running) return 0
    this.running = true
    try {
      const delivered = { ...this.deps.readDelivered() }
      let dirty = false
      for (const [key, remindAt] of Object.entries(delivered)) {
        if (!Number.isFinite(remindAt) || remindAt < nowMs - this.retentionMs) {
          delete delivered[key]
          dirty = true
        }
      }
      let deliveredNow = 0
      for (const reminder of this.deps.dueReminders(nowMs)) {
        const key = `${reminder.occurrenceKey}|${reminder.remindAt}`
        if (delivered[key] !== undefined) continue
        this.deps.onReminder(reminder)
        delivered[key] = reminder.remindAt
        dirty = true
        deliveredNow += 1
      }
      if (dirty) this.deps.writeDelivered(delivered)
      return deliveredNow
    } finally {
      this.running = false
    }
  }
}
