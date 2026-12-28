import type Database from 'better-sqlite3'
import type { Migration } from '../migrate'

// 修复全文索引长期为空的问题：改为与 messages 同步的外部内容表 + 触发器，
// 并在迁移时对存量邮件做一次重建索引。
export const migration0015: Migration = {
  version: 15,
  name: 'fts_external_content',
  up(db: Database.Database) {
    db.exec(`
      DROP TABLE IF EXISTS messages_fts;
      CREATE VIRTUAL TABLE messages_fts USING fts5(
        subject, body_text, attachment_names,
        content='messages', content_rowid='rowid', tokenize='trigram'
      );
      CREATE TRIGGER IF NOT EXISTS messages_fts_ai AFTER INSERT ON messages BEGIN
        INSERT INTO messages_fts(rowid, subject, body_text, attachment_names)
        VALUES (new.rowid, new.subject, new.body_text, new.attachment_names);
      END;
      CREATE TRIGGER IF NOT EXISTS messages_fts_ad AFTER DELETE ON messages BEGIN
        INSERT INTO messages_fts(messages_fts, rowid, subject, body_text, attachment_names)
        VALUES ('delete', old.rowid, old.subject, old.body_text, old.attachment_names);
      END;
      CREATE TRIGGER IF NOT EXISTS messages_fts_au AFTER UPDATE ON messages BEGIN
        INSERT INTO messages_fts(messages_fts, rowid, subject, body_text, attachment_names)
        VALUES ('delete', old.rowid, old.subject, old.body_text, old.attachment_names);
        INSERT INTO messages_fts(rowid, subject, body_text, attachment_names)
        VALUES (new.rowid, new.subject, new.body_text, new.attachment_names);
      END;
      INSERT INTO messages_fts(messages_fts) VALUES ('rebuild');
    `)
  },
}
