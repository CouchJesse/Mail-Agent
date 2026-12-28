// 同步任务退避阶梯：5s、30s、2m、5m、15m（技术方案 §5.2）
export const SYNC_BACKOFF_MS = [5_000, 30_000, 120_000, 300_000, 900_000]

export function backoffDelay(attempt: number, schedule: number[] = SYNC_BACKOFF_MS): number {
  const index = Math.min(Math.max(attempt - 1, 0), schedule.length - 1)
  return schedule[index]
}
