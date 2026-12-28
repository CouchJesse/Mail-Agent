export interface PendingOpsSyncTriggerOptions {
  // 实际执行回写的函数（通常是 flush pending_ops）
  run: (accountId: string) => Promise<void>
  // 防抖窗口，用于合并连续的客户端操作
  debounceMs?: number
  onError?: (accountId: string, error: unknown) => void
  setTimer?: (handler: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimer?: (handle: ReturnType<typeof setTimeout>) => void
}

const DEFAULT_DEBOUNCE_MS = 1500

// 客户端操作后的回写调度器：同一账号在防抖窗口内只触发一次，避免每次点击都建立连接
export class PendingOpsSyncTrigger {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly run: (accountId: string) => Promise<void>
  private readonly debounceMs: number
  private readonly onError?: (accountId: string, error: unknown) => void
  private readonly setTimer: (handler: () => void, ms: number) => ReturnType<typeof setTimeout>
  private readonly clearTimer: (handle: ReturnType<typeof setTimeout>) => void

  constructor(options: PendingOpsSyncTriggerOptions) {
    this.run = options.run
    this.debounceMs = Math.max(0, options.debounceMs ?? DEFAULT_DEBOUNCE_MS)
    this.onError = options.onError
    this.setTimer = options.setTimer ?? ((handler, ms) => setTimeout(handler, ms))
    this.clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle))
  }

  schedule(accountId: string): void {
    if (this.timers.has(accountId)) return
    const handler = () => {
      this.timers.delete(accountId)
      void this.runNow(accountId)
    }
    this.timers.set(accountId, this.setTimer(handler, this.debounceMs))
  }

  async runNow(accountId: string): Promise<void> {
    const pending = this.timers.get(accountId)
    if (pending) {
      this.clearTimer(pending)
      this.timers.delete(accountId)
    }
    try {
      await this.run(accountId)
    } catch (error) {
      this.onError?.(accountId, error)
    }
  }

  hasPending(accountId: string): boolean {
    return this.timers.has(accountId)
  }

  dispose(): void {
    for (const handle of this.timers.values()) this.clearTimer(handle)
    this.timers.clear()
  }
}
