import type Database from 'better-sqlite3'
import type { Migration } from '../migrate'

export const migration0011: Migration = {
  version: 11,
  name: 'p6_contacts',
  up(db: Database.Database) {
    db.exec(`
      CREATE TABLE contacts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        nickname TEXT NOT NULL DEFAULT '',
        company TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '',
        emails_json TEXT NOT NULL DEFAULT '[]',
        phones_json TEXT NOT NULL DEFAULT '[]',
        note TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT 'manual',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX idx_contacts_name ON contacts(name COLLATE NOCASE);

      CREATE TABLE contact_groups (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE contact_group_members (
        contact_id TEXT NOT NULL,
        group_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (contact_id, group_id)
      );
      CREATE INDEX idx_contact_group_members_group ON contact_group_members(group_id);
    `)
    const insert = db.prepare(
      'INSERT INTO contact_groups(id, name, sort_order, created_at, updated_at) VALUES (?, ?, ?, 1, 1)',
    )
    insert.run('g-colleague', '同事', 1)
    insert.run('g-client', '客户', 2)
    insert.run('g-supplier', '供应商', 3)
    insert.run('g-family', '家人', 4)
  },
}
