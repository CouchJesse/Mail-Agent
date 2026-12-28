export interface BackgroundSyncAccountResult {
  status: string
  added: number
  error?: string
}

export interface BackgroundSyncSchedulerDeps {
  listEnabledAccountIds: () => string[]
  syncAccount: (accountId: string) => Promise<BackgroundSyncAccountResult>
  onNewMail?: (accountId: string, result: BackgroundSyncAccountResult) => void
  listPendingOpsAccountIds?: () => string[]
  flushPendingOps?: (accountId: string) => Promise<void>
  onError?: (scope: 'sync' | 'pending', accountId: string | null, error: unknown) => void
}

export interface BackgroundSyncSchedulerOptions {
  syncIntervalMs?: number
  pendingOpsIntervalMs?: number
  initialDelayMs?: number
}

/**
 * 主进程后台任务：
 * - 周期拉取已启用账号的新邮件（不含 IMAP IDLE，按固定间隔单飞执行）；
 * - 周期推进已到期（含网络失败退避到点）的 PendingOps。
 */
export class BackgroundSyncScheduler {
  private readonly syncIntervalMs: number
  private readonly pendingOpsIntervalMs: number
  private readonly initialDelayMs: number
  private syncTimer: ReturnType<typeof setInterval> | null = null
  private pendingTimer: ReturnType<typeof setInterval> | null = null
  private initialTimer: ReturnType<typeof setTimeout> | null = null
  private syncRunning = false
  private pendingRunning = false

  constructor(
    private readonly deps: BackgroundSyncSchedulerDeps,
    options: BackgroundSyncSchedulerOptions = {},
  ) {
    this.syncIntervalMs = Math.max(15_000, options.syncIntervalMs ?? 5 * 60_000)
    this.pendingOpsIntervalMs = Math.max(10_000, options.pendingOpsIntervalMs ?? 60_000)
    this.initialDelayMs = Math.max(0, options.initialDelayMs ?? 10_000)
  }

  start(): void {
    if (this.initialTimer || this.syncTimer) return
    this.initialTimer = setTimeout(() => {
      this.initialTimer = null
      void this.tickSync()
      void this.tickPendingOps()
    }, this.initialDelayMs)
    this.initialTimer.unref?.()
    this.syncTimer = setInterval(() => void this.tickSync(), this.syncIntervalMs)
    this.syncTimer.unref?.()
    this.pendingTimer = setInterval(() => void this.tickPendingOps(), this.pendingOpsIntervalMs)
    this.pendingTimer.unref?.()
  }

  stop(): void {
    if (this.initialTimer) clearTimeout(this.initialTimer)
    if (this.syncTimer) clearInterval(this.syncTimer)
    if (this.pendingTimer) clearInterval(this.pendingTimer)
    this.initialTimer = null
    this.syncTimer = null
    this.pendingTimer = null
  }

  async tickSync(): Promise<number> {
    if (this.syncRunning) return 0
    this.syncRunning = true
    let completed = 0
    try {
      for (const accountId of this.deps.listEnabledAccountIds()) {
        try {
          const result = await this.deps.syncAccount(accountId)
          completed += 1
          if (result.added > 0) this.deps.onNewMail?.(accountId, result)
        } catch (error) {
          this.deps.onError?.('sync', accountId, error)
        }
      }
    } finally {
      this.syncRunning = false
    }
    return completed
  }

  async tickPendingOps(): Promise<number> {
    if (this.pendingRunning || !this.deps.flushPendingOps) return 0
    this.pendingRunning = true
    let processedAccounts = 0
    try {
      for (const accountId of this.deps.listPendingOpsAccountIds?.() ?? []) {
        try {
          await this.deps.flushPendingOps(accountId)
          processedAccounts += 1
        } catch (error) {
          this.deps.onError?.('pending', accountId, error)
        }
      }
    } finally {
      this.pendingRunning = false
    }
    return processedAccounts
  }
}
