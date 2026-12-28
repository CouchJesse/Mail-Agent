import type Database from 'better-sqlite3'
import type { Migration } from '../migrate'

export const migration0003: Migration = {
  version: 3,
  name: 'p2_outbox_sync',
  up(db: Database.Database) {
    db.exec(`
      ALTER TABLE folders ADD COLUMN last_uid INTEGER NOT NULL DEFAULT 0;
      CREATE TABLE outbox (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        draft_json TEXT NOT NULL,
        attachments_json TEXT NOT NULL DEFAULT '[]',
        state TEXT NOT NULL DEFAULT 'draft',
        attempts INTEGER NOT NULL DEFAULT 0,
        next_attempt_at INTEGER,
        last_error TEXT,
        error_category TEXT,
        smtp_message_id TEXT,
        sent_append_failed INTEGER NOT NULL DEFAULT 0,
        scheduled_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX idx_outbox_state_next ON outbox(state, next_attempt_at);
      CREATE TABLE pop3_uids (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        uid TEXT NOT NULL,
        message_id TEXT,
        seen_at INTEGER NOT NULL,
        PRIMARY KEY(account_id, uid)
      );
      CREATE TABLE pending_ops (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        message_id TEXT NOT NULL,
        op_type TEXT NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        attempts INTEGER NOT NULL DEFAULT 0,
        next_attempt_at INTEGER,
        last_error TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX idx_pending_ops_account_status ON pending_ops(account_id, status, next_attempt_at);
    `)
  },
}
