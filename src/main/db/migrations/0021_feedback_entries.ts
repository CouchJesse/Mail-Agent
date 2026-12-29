import type Database from 'better-sqlite3'
import type { Migration } from '../migrate'

export const migration0021: Migration = {
  version: 21,
  name: 'feedback_entries',
  up(db: Database.Database) {
    db.exec(`
      CREATE TABLE feedback_entries (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL,
        module TEXT NOT NULL,
        severity TEXT NOT NULL,
        title TEXT NOT NULL,
        detail TEXT NOT NULL,
        app_version TEXT NOT NULL,
        platform TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX idx_feedback_entries_created_at ON feedback_entries(created_at DESC);
    `)
  },
}
