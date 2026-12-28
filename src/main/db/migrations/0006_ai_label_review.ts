import type Database from 'better-sqlite3'
import type { Migration } from '../migrate'

export const migration0006: Migration = {
  version: 6,
  name: 'ai_label_review',
  up(db: Database.Database) {
    db.exec(`
      ALTER TABLE message_ai_meta ADD COLUMN needs_review INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE message_ai_meta ADD COLUMN suggested_category TEXT;
      ALTER TABLE message_ai_meta ADD COLUMN suggested_importance TEXT;
      ALTER TABLE message_ai_meta ADD COLUMN label_source TEXT;
    `)
  },
}
