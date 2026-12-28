import type Database from 'better-sqlite3'
import type { Migration } from '../migrate'

export const migration0005: Migration = {
  version: 5,
  name: 'p4_ai',
  up(db: Database.Database) {
    db.exec(`
      CREATE TABLE ai_providers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        base_url TEXT NOT NULL,
        secret_ref TEXT,
        key_last4 TEXT,
        models_json TEXT NOT NULL DEFAULT '[]',
        default_model TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        is_default INTEGER NOT NULL DEFAULT 0,
        input_price_per_m REAL,
        output_price_per_m REAL,
        supports_thinking TEXT NOT NULL DEFAULT 'unknown',
        thinking_profile_json TEXT NOT NULL DEFAULT '{}',
        verified INTEGER NOT NULL DEFAULT 0,
        last_test_at INTEGER,
        last_test_result TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE task_routes (
        task_type TEXT PRIMARY KEY,
        provider_id TEXT,
        model TEXT,
        thinking_enabled INTEGER,
        thinking_depth TEXT,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE ai_usage (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        provider_id TEXT,
        provider_name_snapshot TEXT,
        model TEXT,
        task_type TEXT,
        thinking_enabled INTEGER NOT NULL DEFAULT 0,
        thinking_depth TEXT,
        tokens_in INTEGER NOT NULL DEFAULT 0,
        tokens_out INTEGER NOT NULL DEFAULT 0,
        reasoning_tokens INTEGER NOT NULL DEFAULT 0,
        tokens_estimated INTEGER NOT NULL DEFAULT 0,
        cost_estimate REAL,
        status TEXT NOT NULL,
        error_type TEXT,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX idx_ai_usage_created_at ON ai_usage(created_at);
      CREATE TABLE attachment_texts (
        attachment_id TEXT PRIMARY KEY REFERENCES attachments(id) ON DELETE CASCADE,
        message_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'none',
        text TEXT,
        text_len INTEGER NOT NULL DEFAULT 0,
        text_hash TEXT,
        extractor TEXT,
        error TEXT,
        extracted_at INTEGER
      );
      CREATE INDEX idx_attachment_texts_message ON attachment_texts(message_id);
      CREATE VIRTUAL TABLE attachment_texts_fts USING fts5(text, content='', tokenize='trigram');
      CREATE TABLE ai_jobs (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        target_ids_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'queued',
        attempts INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX idx_ai_jobs_type_status ON ai_jobs(type, status, created_at);
      CREATE TABLE ai_correction_samples (
        id TEXT PRIMARY KEY,
        message_id TEXT,
        original_category TEXT,
        corrected_category TEXT,
        original_importance TEXT,
        corrected_importance TEXT,
        snippet TEXT,
        created_at INTEGER NOT NULL
      );
    `)
  },
}
