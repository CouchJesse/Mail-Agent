import type { OutboxSendDeps, OutboxService } from './OutboxService'

export interface OutboxSchedulerOptions {
  intervalMs?: number
  maxPerTick?: number
  stuckTimeoutMs?: number
}

/**
 * 发件箱调度器：此前 processNext / promoteScheduled 无任何调用方，
 * 导致 retry_wait 永不重试、scheduled 永不发送、崩溃后 sending 永久滞留。
 * 这里由主进程定时驱动，保证队列状态能自行推进。
 */
export class OutboxScheduler {
  private timer: ReturnType<typeof setInterval> | null = null
  private running = false
  private readonly intervalMs: number
  private readonly maxPerTick: number
  private readonly stuckTimeoutMs: number

  constructor(
    private readonly outbox: OutboxService,
    private readonly deps: () => OutboxSendDeps,
    options: OutboxSchedulerOptions = {},
  ) {
    this.intervalMs = options.intervalMs ?? 30_000
    this.maxPerTick = options.maxPerTick ?? 5
    this.stuckTimeoutMs = options.stuckTimeoutMs ?? 5 * 60_000
  }

  start(): void {
    if (this.timer) return
    this.recoverStuck()
    this.timer = setInterval(() => {
      void this.tick()
    }, this.intervalMs)
    this.timer.unref?.()
    void this.tick()
  }

  stop(): void {
    if (!this.timer) return
    clearInterval(this.timer)
    this.timer = null
  }

  /** 启动/巡检时把长时间停留在 sending 的记录复位为 retry_wait */
  recoverStuck(now: number = Date.now()): number {
    return this.outbox.releaseStuckSending(now - this.stuckTimeoutMs)
  }

  /** 执行一轮：到点的定时邮件转队列 → 依次投递到期记录；返回本轮处理条数 */
  async tick(): Promise<number> {
    if (this.running) return 0
    this.running = true
    let processed = 0
    try {
      // 每轮先复位异常滞留的 sending（进程崩溃/断网时没有回调把状态推回来）
      this.recoverStuck()
      this.outbox.promoteScheduled()
      for (let i = 0; i < this.maxPerTick; i += 1) {
        const row = await this.outbox.processNext(this.deps())
        if (!row) break
        processed += 1
      }
    } catch {
      // 单轮失败（如网络抖动）不终止调度，下一轮继续
    } finally {
      this.running = false
    }
    return processed
  }
}
