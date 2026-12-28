import type Database from 'better-sqlite3'
import type { Migration } from '../migrate'

export const migration0007: Migration = {
  version: 7,
  name: 'search_entities',
  up(db: Database.Database) {
    db.exec(`
      CREATE TABLE message_entities (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        value TEXT NOT NULL,
        normalized TEXT NOT NULL,
        aliases_json TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL
      );
      CREATE INDEX idx_message_entities_message ON message_entities(message_id);
      CREATE INDEX idx_message_entities_normalized ON message_entities(normalized);
      CREATE TABLE entity_aliases (
        alias TEXT PRIMARY KEY,
        canonical TEXT NOT NULL,
        kind TEXT,
        created_at INTEGER NOT NULL
      );
    `)
  },
}
