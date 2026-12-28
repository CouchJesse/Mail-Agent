import type Database from 'better-sqlite3'
import type { Migration } from '../migrate'

// 账号移除支持「保留本地邮件」：不删除账号行，而是打上 removed_at 标记并从所有列表隐藏，
// 这样关联的邮件/文件夹/会话不会被 ON DELETE CASCADE 清空。
export const migration0016: Migration = {
  version: 16,
  name: 'account_retention',
  up(db: Database.Database) {
    db.exec(`
      ALTER TABLE accounts ADD COLUMN removed_at INTEGER;
      CREATE INDEX IF NOT EXISTS idx_accounts_removed ON accounts(removed_at);
    `)
  },
}
