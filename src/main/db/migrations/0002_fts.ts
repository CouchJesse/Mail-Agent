import type Database from 'better-sqlite3'
import type { Migration } from '../migrate'

export const migration0002: Migration = {
  version: 2,
  name: 'fts_messages',
  up(db: Database.Database) {
    db.exec(`CREATE VIRTUAL TABLE messages_fts USING fts5(subject, body_text, attachment_names, content='', tokenize='trigram')`)
  },
}
