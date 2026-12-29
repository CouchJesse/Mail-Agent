import type Database from 'better-sqlite3'

/**
 * 从主数据重建可再生的全文索引。
 * messages_fts 为 external-content 表；attachment_texts_fts 为 contentless 表，文本源在 attachment_texts 中。
 */
export function rebuildSearchIndexes(db: Database.Database): void {
  db.transaction(() => {
    const hasMessagesFts = Boolean(
      db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'messages_fts'").get(),
    )
    if (hasMessagesFts) {
      db.exec("INSERT INTO messages_fts(messages_fts) VALUES('rebuild')")
    }

    const hasAttachmentTexts = Boolean(
      db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'attachment_texts'").get(),
    )
    if (hasAttachmentTexts) {
      db.exec('DROP TABLE IF EXISTS attachment_texts_fts')
      db.exec("CREATE VIRTUAL TABLE attachment_texts_fts USING fts5(text, content='', tokenize='trigram')")
      const rows = db
        .prepare("SELECT rowid, text FROM attachment_texts WHERE status = 'done' AND text IS NOT NULL AND text <> ''")
        .all() as Array<{ rowid: number; text: string }>
      const insert = db.prepare('INSERT INTO attachment_texts_fts(rowid, text) VALUES (?, ?)')
      for (const row of rows) insert.run(row.rowid, row.text)
    }
  })()
}
