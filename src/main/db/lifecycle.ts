import type Database from 'better-sqlite3'

export type ClosableDatabase = Pick<Database.Database, 'open' | 'pragma' | 'close'>

/**
 * 优雅关闭本地 SQLite：先 checkpoint WAL 以合并并截断日志，再关闭连接。
 * 重复调用安全；checkpoint 失败时仍保证尝试关闭数据库。
 */
export function closeDatabase(db: ClosableDatabase): void {
  if (!db.open) return
  try {
    db.pragma('wal_checkpoint(TRUNCATE)')
  } catch {
    // checkpoint 失败不阻塞关闭流程
  }
  if (db.open) db.close()
}
