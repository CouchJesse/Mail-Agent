import type { Migration } from '../migrate'

export const migration0014: Migration = {
  version: 14,
  name: 'account_management',
  up: (db) => {
    // 账号管理审计日志：记录删除/批量删除/编辑/批量更新/导出等操作，保留账号邮箱快照以便账号删除后仍可追溯
    db.exec(`CREATE TABLE IF NOT EXISTS account_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id TEXT,
      account_email TEXT,
      action TEXT NOT NULL,
      detail_json TEXT NOT NULL,
      actor TEXT NOT NULL DEFAULT 'local-user',
      result TEXT NOT NULL,
      error_message TEXT,
      created_at INTEGER NOT NULL
    )`)
    db.exec('CREATE INDEX IF NOT EXISTS idx_account_audit_created ON account_audit_logs(created_at DESC)')
    db.exec('CREATE INDEX IF NOT EXISTS idx_account_audit_action ON account_audit_logs(action, created_at DESC)')
  },
}
