import type Database from 'better-sqlite3'
import type { Migration } from '../migrate'

export const migration0004: Migration = {
  version: 4,
  name: 'pending_ops_error_category',
  up(db: Database.Database) {
    db.exec('ALTER TABLE pending_ops ADD COLUMN error_category TEXT')
  },
}
