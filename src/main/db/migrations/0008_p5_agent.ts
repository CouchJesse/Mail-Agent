import type Database from 'better-sqlite3'
import type { Migration } from '../migrate'

export const migration0008: Migration = {
  version: 8,
  name: 'p5_agent',
  up(db: Database.Database) {
    db.exec(`
      CREATE TABLE agent_sessions (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        scope_json TEXT NOT NULL DEFAULT '{}',
        pinned INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        last_message_at INTEGER
      );
      CREATE INDEX idx_agent_sessions_updated ON agent_sessions(updated_at DESC);

      CREATE TABLE agent_messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content_text TEXT NOT NULL DEFAULT '',
        content_json TEXT,
        tool_calls_json TEXT,
        tool_call_id TEXT,
        status TEXT NOT NULL DEFAULT 'done',
        tokens_in INTEGER NOT NULL DEFAULT 0,
        tokens_out INTEGER NOT NULL DEFAULT 0,
        reasoning_tokens INTEGER NOT NULL DEFAULT 0,
        reasoning_text TEXT,
        thinking_enabled INTEGER NOT NULL DEFAULT 0,
        thinking_depth TEXT,
        model TEXT,
        provider_name TEXT,
        citations_json TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL
      );
      CREATE INDEX idx_agent_messages_session_created ON agent_messages(session_id, created_at);

      CREATE TABLE agent_actions (
        id TEXT PRIMARY KEY,
        session_id TEXT,
        message_id TEXT,
        action_type TEXT NOT NULL,
        target_json TEXT NOT NULL DEFAULT '{}',
        payload_json TEXT NOT NULL DEFAULT '{}',
        affected_count INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'proposed',
        result_json TEXT,
        undo_payload_json TEXT,
        expires_at INTEGER,
        confirmed_at INTEGER,
        executed_at INTEGER,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX idx_agent_actions_session ON agent_actions(session_id, created_at);

      CREATE TABLE insights (
        id TEXT PRIMARY KEY,
        session_id TEXT,
        message_id TEXT,
        report_id TEXT,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        detail TEXT NOT NULL,
        priority TEXT NOT NULL,
        citations_json TEXT NOT NULL DEFAULT '[]',
        confidence REAL,
        source TEXT NOT NULL DEFAULT 'rule',
        status TEXT NOT NULL DEFAULT 'open',
        created_at INTEGER NOT NULL
      );
      CREATE INDEX idx_insights_session ON insights(session_id, created_at);

      CREATE TABLE reports (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        scope_json TEXT NOT NULL DEFAULT '{}',
        content_markdown TEXT NOT NULL DEFAULT '',
        outline_json TEXT,
        citations_json TEXT NOT NULL DEFAULT '[]',
        insight_ids_json TEXT NOT NULL DEFAULT '[]',
        model TEXT,
        provider_name TEXT,
        thinking_enabled INTEGER NOT NULL DEFAULT 0,
        thinking_depth TEXT,
        source_count INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'done',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX idx_reports_type_created ON reports(type, created_at DESC);

      CREATE TABLE topics (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        summary TEXT,
        start_at INTEGER,
        end_at INTEGER,
        participants_json TEXT NOT NULL DEFAULT '[]',
        keywords_json TEXT NOT NULL DEFAULT '[]',
        user_renamed INTEGER NOT NULL DEFAULT 0,
        pinned INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE topic_messages (
        topic_id TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
        message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        added_by TEXT NOT NULL DEFAULT 'auto',
        thread_id TEXT,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (topic_id, message_id)
      );
      CREATE INDEX idx_topic_messages_message ON topic_messages(message_id);
      CREATE INDEX idx_topic_messages_thread ON topic_messages(thread_id);

      CREATE TABLE todos (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        due_at INTEGER,
        priority TEXT NOT NULL DEFAULT 'medium',
        status TEXT NOT NULL DEFAULT 'open',
        source_message_id TEXT,
        note TEXT,
        created_by TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE tool_audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tool_name TEXT NOT NULL,
        params_digest TEXT,
        result_count INTEGER NOT NULL DEFAULT 0,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        scope_kind TEXT,
        degraded INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX idx_tool_audit_created ON tool_audit_log(created_at DESC);

      CREATE VIEW v_agent_message_card AS
      SELECT
        m.id AS message_id,
        m.account_id,
        a.email AS account_email,
        m.folder_id,
        f.name AS folder_name,
        f.role AS folder_role,
        m.thread_id,
        m.subject,
        m.from_json,
        m.to_json,
        m.cc_json,
        m.sent_at,
        m.received_at,
        m.snippet,
        m.body_text,
        m.body_loaded,
        m.has_attachments,
        m.attachment_names,
        m.content_hash,
        m.data_version,
        m.flags,
        COALESCE(am.summary_json, m.ai_summary_json) AS summary_json,
        am.category AS ai_category,
        COALESCE(am.importance, m.importance) AS importance,
        CASE WHEN am.content_hash IS NOT NULL AND m.content_hash IS NOT NULL AND am.content_hash != m.content_hash THEN 1 ELSE 0 END AS stale,
        (SELECT group_concat(l.name, ',') FROM message_labels ml JOIN labels l ON l.id = ml.label_id WHERE ml.message_id = m.id) AS labels,
        (SELECT COUNT(*) FROM attachments att WHERE att.message_id = m.id) AS attachment_count
      FROM messages m
      JOIN accounts a ON a.id = m.account_id
      JOIN folders f ON f.id = m.folder_id
      LEFT JOIN message_ai_meta am ON am.message_id = m.id;

      CREATE VIEW v_agent_thread AS
      SELECT
        t.id AS thread_id,
        t.account_id,
        t.subject_norm,
        t.participants,
        t.last_message_at,
        t.message_count,
        t.unread_count,
        (SELECT COUNT(*) FROM messages m WHERE m.thread_id = t.id) AS actual_message_count,
        (SELECT m.sent_at FROM messages m WHERE m.thread_id = t.id ORDER BY m.sent_at DESC, m.id DESC LIMIT 1) AS last_sent_at,
        (SELECT m.from_json FROM messages m WHERE m.thread_id = t.id ORDER BY m.sent_at DESC, m.id DESC LIMIT 1) AS last_from_json,
        (SELECT json_extract(m.from_json, '$[0].email') FROM messages m WHERE m.thread_id = t.id ORDER BY m.sent_at DESC, m.id DESC LIMIT 1) AS last_from_email,
        (SELECT m.to_json FROM messages m WHERE m.thread_id = t.id ORDER BY m.sent_at DESC, m.id DESC LIMIT 1) AS last_to_json,
        (SELECT m.subject FROM messages m WHERE m.thread_id = t.id ORDER BY m.sent_at DESC, m.id DESC LIMIT 1) AS last_subject,
        (SELECT account.email FROM accounts account WHERE account.id = t.account_id) AS account_email,
        (SELECT tm.topic_id FROM topic_messages tm JOIN messages m ON m.id = tm.message_id WHERE m.thread_id = t.id ORDER BY tm.created_at DESC LIMIT 1) AS topic_id,
        CASE
          WHEN (SELECT COUNT(*) FROM messages m WHERE m.thread_id = t.id) = 0 THEN 0
          WHEN lower(COALESCE((SELECT json_extract(m.from_json, '$[0].email') FROM messages m WHERE m.thread_id = t.id ORDER BY m.sent_at DESC, m.id DESC LIMIT 1), ''))
            = lower(COALESCE((SELECT account.email FROM accounts account WHERE account.id = t.account_id), '')) THEN 0
          ELSE 1
        END AS has_unreplied
      FROM message_threads t;

      CREATE VIEW v_agent_sender_stats AS
      SELECT
        s.account_id,
        s.sender_email,
        s.sender_name,
        s.domain,
        s.message_count,
        s.thread_count,
        s.last_contact_at,
        s.last_subject,
        (SELECT COUNT(*) FROM v_agent_thread t
          WHERE t.account_id = s.account_id
            AND lower(COALESCE(t.last_from_email, '')) = s.sender_email
            AND t.has_unreplied = 1) AS unreplied_count
      FROM (
        SELECT
          m.account_id AS account_id,
          lower(COALESCE(json_extract(m.from_json, '$[0].email'), '')) AS sender_email,
          COALESCE(json_extract(m.from_json, '$[0].name'), '') AS sender_name,
          lower(substr(COALESCE(json_extract(m.from_json, '$[0].email'), ''), instr(COALESCE(json_extract(m.from_json, '$[0].email'), ''), '@') + 1)) AS domain,
          COUNT(*) AS message_count,
          COUNT(DISTINCT m.thread_id) AS thread_count,
          MAX(m.sent_at) AS last_contact_at,
          (SELECT m2.subject FROM messages m2
            WHERE lower(COALESCE(json_extract(m2.from_json, '$[0].email'), '')) = lower(COALESCE(json_extract(m.from_json, '$[0].email'), ''))
            ORDER BY m2.sent_at DESC, m2.id DESC LIMIT 1) AS last_subject
        FROM messages m
        WHERE COALESCE(json_extract(m.from_json, '$[0].email'), '') != ''
        GROUP BY m.account_id, lower(COALESCE(json_extract(m.from_json, '$[0].email'), ''))
      ) s;

      CREATE VIEW v_agent_topic AS
      SELECT
        t.id AS topic_id,
        t.title,
        t.summary,
        t.start_at,
        t.end_at,
        t.participants_json,
        t.keywords_json,
        t.user_renamed,
        t.pinned,
        t.created_at,
        COUNT(DISTINCT tm.message_id) AS message_count,
        COUNT(DISTINCT m.thread_id) AS thread_count,
        MAX(m.sent_at) AS last_at
      FROM topics t
      LEFT JOIN topic_messages tm ON tm.topic_id = t.id
      LEFT JOIN messages m ON m.id = tm.message_id
      GROUP BY t.id;

      CREATE VIEW v_agent_todo AS
      SELECT
        td.id AS todo_id,
        td.title,
        td.due_at,
        td.priority,
        td.status,
        td.source_message_id,
        td.note,
        td.created_by,
        td.created_at,
        td.updated_at,
        m.subject AS source_subject
      FROM todos td
      LEFT JOIN messages m ON m.id = td.source_message_id;

      CREATE VIEW v_agent_report AS
      SELECT
        r.id AS report_id,
        r.type,
        r.title,
        r.scope_json,
        r.content_markdown,
        r.outline_json,
        r.citations_json,
        r.insight_ids_json,
        r.model,
        r.provider_name,
        r.thinking_enabled,
        r.thinking_depth,
        r.source_count,
        r.status,
        r.created_at,
        r.updated_at,
        CASE WHEN json_valid(r.citations_json) THEN json_array_length(r.citations_json) ELSE 0 END AS citation_count,
        CASE WHEN json_valid(r.insight_ids_json) THEN json_array_length(r.insight_ids_json) ELSE 0 END AS insight_count
      FROM reports r;

      CREATE VIEW v_agent_attachment AS
      SELECT
        a.id AS attachment_id,
        a.message_id,
        a.filename,
        a.content_type,
        a.size_bytes,
        a.state,
        a.text_status,
        COALESCE(atx.text_len, 0) AS text_len,
        atx.status AS extraction_status,
        atx.error AS extraction_error
      FROM attachments a
      LEFT JOIN attachment_texts atx ON atx.attachment_id = a.id;
    `)
  },
}
