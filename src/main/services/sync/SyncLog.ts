import fs from 'node:fs'
import path from 'node:path'

export interface SyncLogEntry {
  scope: 'flush' | 'sync' | 'pending-op'
  accountId: string
  message: string
  detail?: Record<string, unknown>
}

export type SyncLogWriter = (entry: SyncLogEntry) => void

const RETENTION_DAYS = 7
const SENSITIVE_KEYWORDS = ['password', 'secret', 'token', 'authorization', 'cookie']

function dayStamp(ms: number): string {
  const date = new Date(ms)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
}

// 日志只写排查所需字段，凭据类键统一脱敏，避免同步日志泄露密码/令牌
function sanitize(detail?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!detail) return undefined
  const output: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(detail)) {
    const sensitive = SENSITIVE_KEYWORDS.some((keyword) => key.toLowerCase().includes(keyword))
    output[key] = sensitive ? '[redacted]' : value
  }
  return output
}

function prune(dir: string, nowMs: number): void {
  const cutoff = nowMs - RETENTION_DAYS * 24 * 60 * 60 * 1000
  for (const name of fs.readdirSync(dir)) {
    if (!/^sync-\d{8}\.log$/.test(name)) continue
    const stamp = Number(name.slice(5, 13))
    const fileMs = new Date(Math.floor(stamp / 10000), Math.floor((stamp % 10000) / 100) - 1, stamp % 100).getTime()
    if (!Number.isFinite(fileMs) || fileMs >= cutoff) continue
    try {
      fs.unlinkSync(path.join(dir, name))
    } catch {
      // 单个文件清理失败不影响其它文件
    }
  }
}

export function createFileSyncLog(dir: string, options: { now?: () => number } = {}): SyncLogWriter {
  const now = options.now ?? Date.now
  let prepared = false
  const prepare = (): void => {
    if (prepared) return
    prepared = true
    try {
      fs.mkdirSync(dir, { recursive: true })
      prune(dir, now())
    } catch {
      // 日志目录不可用时静默降级，不影响同步主流程
    }
  }
  return (entry) => {
    prepare()
    try {
      const detail = sanitize(entry.detail)
      const suffix = detail ? ` detail=${JSON.stringify(detail)}` : ''
      const line = `${new Date(now()).toISOString()} [${entry.scope}] account=${entry.accountId} ${entry.message}${suffix}\n`
      fs.appendFileSync(path.join(dir, `sync-${dayStamp(now())}.log`), line, 'utf8')
    } catch {
      // 写日志失败不阻断同步
    }
  }
}
