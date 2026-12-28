import type Database from 'better-sqlite3'
import type { Migration } from '../migrate'

// 发信幂等：渲染层每次写信会话携带固定 clientToken（草稿 id 或会话级 UUID），
// 同一 token 的未终结发送记录直接复用，避免重复点击/重复提交造成二次投递。
export const migration0017: Migration = {
  version: 17,
  name: 'outbox_client_token',
  up(db: Database.Database) {
    db.exec(`
      ALTER TABLE outbox ADD COLUMN client_token TEXT;
      CREATE INDEX IF NOT EXISTS idx_outbox_client_token ON outbox(account_id, client_token);
    `)
  },
}
