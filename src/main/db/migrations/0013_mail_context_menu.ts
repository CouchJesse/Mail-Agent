import type { Migration } from '../migrate'

export const migration0013: Migration = {
  version: 13,
  name: 'mail_context_menu',
  up: (db) => {
    db.exec('ALTER TABLE folders ADD COLUMN parent_id TEXT')
    db.exec('CREATE INDEX idx_folders_parent ON folders(parent_id)')
  },
}
