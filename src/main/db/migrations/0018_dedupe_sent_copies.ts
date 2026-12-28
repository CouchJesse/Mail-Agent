import type Database from 'better-sqlite3'
import type { Migration } from '../migrate'

// 已发送去重（P1-3）：历史上本地发件副本（id 前缀 sent:、无 UID）与 IMAP 同步副本会同时存在。
// 启动时把副本正文/附件名并回服务器副本，再删除副本行，避免「已发送」重复展示与"删了又被同步回来"。
// 早期副本没有 Message-ID，只能按「同目录 + 同主题 + 5 分钟窗口」保守匹配。
export const migration0018: Migration = {
  version: 18,
  name: 'dedupe_sent_copies',
  up(db: Database.Database) {
    const orphans = db
      .prepare(`SELECT s.id AS local_id, s.body_text, s.body_html, s.attachment_names, s.message_id,
          (SELECT i.id FROM messages i
            WHERE i.account_id = s.account_id AND i.folder_id = s.folder_id AND i.id <> s.id AND i.uid IS NOT NULL
              AND ((s.message_id IS NOT NULL AND i.message_id = s.message_id)
                OR (s.message_id IS NULL AND i.subject = s.subject AND i.sent_at BETWEEN s.sent_at - 300000 AND s.sent_at + 300000))
            LIMIT 1) AS remote_id
        FROM messages s JOIN folders f ON f.id = s.folder_id
        WHERE s.id LIKE 'sent:%' AND s.uid IS NULL AND f.role = 'sent'`)
      .all() as Array<{
      local_id: string
      body_text: string | null
      body_html: string | null
      attachment_names: string | null
      message_id: string | null
      remote_id: string | null
    }>

    const fill = db.prepare(`UPDATE messages SET
        body_text = CASE WHEN body_text IS NULL OR body_text = '' THEN ? ELSE body_text END,
        body_html = CASE WHEN body_html IS NULL OR body_html = '' THEN ? ELSE body_html END,
        attachment_names = CASE WHEN attachment_names IS NULL OR attachment_names IN ('', '[]') THEN ? ELSE attachment_names END,
        has_attachments = CASE WHEN has_attachments = 0 AND ? <> '[]' THEN 1 ELSE has_attachments END,
        message_id = COALESCE(message_id, ?),
        is_header_only = 0,
        body_loaded = 1
      WHERE id = ?`)
    const drop = db.prepare('DELETE FROM messages WHERE id = ?')

    db.transaction(() => {
      for (const row of orphans) {
        if (!row.remote_id) continue
        const names = row.attachment_names && row.attachment_names !== '' ? row.attachment_names : '[]'
        fill.run(row.body_text, row.body_html, names, names, row.message_id, row.remote_id)
        drop.run(row.local_id)
      }
    })()
  },
}
