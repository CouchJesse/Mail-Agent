import type Database from 'better-sqlite3'
import type { Migration } from '../migrate'

export const migration0019: Migration = {
  version: 19,
  name: 'ai_local_gateway',
  up(db: Database.Database) {
    db.exec(`
      ALTER TABLE ai_providers ADD COLUMN allow_local_gateway INTEGER NOT NULL DEFAULT 0;
    `)
  },
}
