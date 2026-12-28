import { describe, it, expect } from 'vitest'
import { openDatabase } from '../../src/main/db'

const REQUIRED = ['accounts', 'folders', 'message_threads', 'messages', 'attachments', 'labels', 'message_labels', 'message_ai_meta', 'secrets', 'data_change_log', 'agent_data_versions', 'app_settings']

describe('schema 0001', () => {
  it('creates core tables and enforces account email uniqueness per type', () => {
    const db = openDatabase(':memory:')
    const names = (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name)
    for (const t of REQUIRED) expect(names).toContain(t)

    const insert = db.prepare("INSERT INTO accounts(id, type, email, provider_preset, auth_type, status, is_default, enabled, created_at, updated_at) VALUES (?, 'imap', 'a@example.com', 'qq', 'password', 'online', 0, 1, 1, 1)")
    insert.run('acc1')
    expect(() => insert.run('acc2')).toThrow(/UNIQUE/)
  })

  it('enforces message foreign key on folders', () => {
    const db = openDatabase(':memory:')
    expect(() => db.prepare("INSERT INTO messages(id, account_id, folder_id, thread_id, subject, sent_at, received_at, flags, created_at, updated_at) VALUES ('m1', 'none', 'none', 'none', 's', 1, 1, '{}', 1, 1)").run()).toThrow(/FOREIGN KEY/)
  })
})
