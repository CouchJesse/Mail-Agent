import type Database from 'better-sqlite3'
import type { Migration } from '../migrate'

export const migration0010: Migration = {
  version: 10,
  name: 'p6_rules',
  up(db: Database.Database) {
    db.exec(`
      CREATE TABLE rules (
        id TEXT PRIMARY KEY,
        account_id TEXT,
        name TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 0,
        match_mode TEXT NOT NULL DEFAULT 'all',
        conditions_json TEXT NOT NULL DEFAULT '[]',
        actions_json TEXT NOT NULL DEFAULT '[]',
        stop_processing INTEGER NOT NULL DEFAULT 0,
        mail_action_on_stop_ai INTEGER NOT NULL DEFAULT 0,
        hit_count INTEGER NOT NULL DEFAULT 0,
        last_hit_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX idx_rules_order ON rules(sort_order ASC, created_at ASC);
      CREATE INDEX idx_rules_account ON rules(account_id);

      CREATE TABLE rule_hits (
        id TEXT PRIMARY KEY,
        rule_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        actions_result_json TEXT NOT NULL DEFAULT '[]',
        hit_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX idx_rule_hits_rule_message ON rule_hits(rule_id, message_id);
      CREATE INDEX idx_rule_hits_rule_time ON rule_hits(rule_id, hit_at DESC);
      CREATE INDEX idx_rule_hits_time ON rule_hits(hit_at DESC);
    `)
  },
}
