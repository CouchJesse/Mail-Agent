import type Database from 'better-sqlite3'
import type { Migration } from '../migrate'

export const migration0020: Migration = {
  version: 20,
  name: 'attachment_source_hash',
  up(db: Database.Database) {
    db.exec(`
      ALTER TABLE attachment_texts ADD COLUMN source_hash TEXT;
    `)
  },
}
