import type Database from 'better-sqlite3'
import type { Migration } from '../migrate'

export const migration0009: Migration = {
  version: 9,
  name: 'p5_feedback_topics',
  up(db: Database.Database) {
    db.exec(`
      CREATE TABLE insight_feedback_samples (
        id TEXT PRIMARY KEY,
        insight_id TEXT NOT NULL,
        verdict TEXT NOT NULL,
        insight_type TEXT,
        title TEXT,
        detail TEXT,
        citations_json TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL
      );
      CREATE INDEX idx_insight_feedback_created ON insight_feedback_samples(created_at DESC);

      CREATE TABLE topic_thread_exclusions (
        thread_id TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL
      );
    `)
  },
}
