import type Database from 'better-sqlite3'
import type { Migration } from '../migrate'

export const migration0001: Migration = {
  version: 1,
  name: 'init_core',
  up(db: Database.Database) {
    db.exec(`
      CREATE TABLE accounts (
        id TEXT PRIMARY KEY, type TEXT NOT NULL, email TEXT NOT NULL, display_name TEXT,
        provider_preset TEXT, imap_host TEXT, imap_port INTEGER, imap_security TEXT,
        smtp_host TEXT, smtp_port INTEGER, smtp_security TEXT,
        pop3_host TEXT, pop3_port INTEGER, pop3_security TEXT,
        pop3_retention TEXT, pop3_retention_days INTEGER DEFAULT 7,
        auth_type TEXT NOT NULL, username TEXT, secret_ref TEXT,
        oauth_provider TEXT, oauth_tenant TEXT,
        status TEXT NOT NULL DEFAULT 'offline', last_sync_at INTEGER, last_error TEXT,
        syncing_progress TEXT, is_default INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1,
        color TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        UNIQUE(email, type)
      );
      CREATE TABLE folders (
        id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        remote_path TEXT, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'custom', delimiter TEXT,
        uidvalidity INTEGER, uidnext INTEGER, unread_count INTEGER NOT NULL DEFAULT 0,
        total_count INTEGER NOT NULL DEFAULT 0, sync_state TEXT NOT NULL DEFAULT 'idle',
        last_synced_at INTEGER, hidden INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE message_threads (
        id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        subject_norm TEXT NOT NULL, participants TEXT NOT NULL DEFAULT '[]', last_message_at INTEGER NOT NULL DEFAULT 0,
        message_count INTEGER NOT NULL DEFAULT 0, unread_count INTEGER NOT NULL DEFAULT 0,
        last_snippet TEXT, merged_manually_disabled INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE messages (
        id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
        thread_id TEXT NOT NULL REFERENCES message_threads(id) ON DELETE CASCADE,
        uid INTEGER, remote_id TEXT, message_id TEXT, in_reply_to TEXT, references_json TEXT,
        subject TEXT NOT NULL DEFAULT '', from_json TEXT NOT NULL DEFAULT '[]', to_json TEXT NOT NULL DEFAULT '[]',
        cc_json TEXT NOT NULL DEFAULT '[]', bcc_json TEXT NOT NULL DEFAULT '[]',
        sent_at INTEGER NOT NULL DEFAULT 0, received_at INTEGER NOT NULL DEFAULT 0, size_bytes INTEGER NOT NULL DEFAULT 0,
        snippet TEXT, body_text TEXT, body_html TEXT, has_attachments INTEGER NOT NULL DEFAULT 0,
        attachment_names TEXT NOT NULL DEFAULT '[]', flags TEXT NOT NULL DEFAULT '{}',
        importance TEXT, ai_status TEXT NOT NULL DEFAULT 'none', ai_summary_json TEXT,
        ai_summary_stale INTEGER NOT NULL DEFAULT 0, body_loaded INTEGER NOT NULL DEFAULT 0,
        is_header_only INTEGER NOT NULL DEFAULT 0, source TEXT NOT NULL DEFAULT 'sync', raw_path TEXT,
        content_hash TEXT, ai_version INTEGER NOT NULL DEFAULT 0, degraded_flags TEXT NOT NULL DEFAULT '[]',
        data_version INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE INDEX idx_messages_folder_sent ON messages(folder_id, sent_at DESC);
      CREATE INDEX idx_messages_account_msgid ON messages(account_id, message_id);
      CREATE INDEX idx_messages_thread ON messages(thread_id, sent_at);
      CREATE INDEX idx_messages_content_hash ON messages(content_hash);
      CREATE INDEX idx_messages_data_version ON messages(data_version);
      CREATE TABLE attachments (
        id TEXT PRIMARY KEY, message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        filename TEXT NOT NULL, content_type TEXT, size_bytes INTEGER NOT NULL DEFAULT 0, content_id TEXT,
        is_inline INTEGER NOT NULL DEFAULT 0, local_path TEXT, state TEXT NOT NULL DEFAULT 'remote',
        text_status TEXT NOT NULL DEFAULT 'none', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE labels (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT, source TEXT NOT NULL DEFAULT 'user',
        account_id TEXT, created_at INTEGER NOT NULL
      );
      CREATE TABLE message_labels (
        message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        label_id TEXT NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
        source TEXT NOT NULL DEFAULT 'user', created_at INTEGER NOT NULL, PRIMARY KEY(message_id, label_id)
      );
      CREATE TABLE message_ai_meta (
        message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
        category TEXT, importance TEXT, confidence REAL, reason TEXT, summary_json TEXT,
        key_info_json TEXT, entities_json TEXT, content_hash TEXT, ai_version INTEGER NOT NULL DEFAULT 0,
        stale INTEGER NOT NULL DEFAULT 0, sampled INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL
      );
      CREATE TABLE secrets (
        ref TEXT PRIMARY KEY, cipher TEXT NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE data_change_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL,
        change_type TEXT NOT NULL, version INTEGER NOT NULL, created_at INTEGER NOT NULL
      );
      CREATE TABLE agent_data_versions (
        key TEXT PRIMARY KEY, version INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL
      );
      CREATE TABLE app_settings (
        key TEXT PRIMARY KEY, value_json TEXT NOT NULL
      );
    `)
  },
}
