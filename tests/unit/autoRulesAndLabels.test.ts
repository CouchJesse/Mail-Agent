import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { createIpcHandlers, type ImapSyncClientLike } from '../../src/main/ipc/registerHandlers'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { VaultService } from '../../src/main/security/vault'
import type { RemoteEnvelope, RemoteFolder } from '../../src/main/adapters/imap/ImapAdapter'
import { CONTACT_AUTO_COLLECT_SETTING_KEY } from '../../src/shared/contactSettings'

const now = Date.now()
const rawMail = [
  'From: 王敏 <wang@example.com>',
  'To: me@example.com',
  'Subject: 自动标签测试邮件',
  'Date: Tue, 28 Dec 2026 10:00:00 +0800',
  'Message-ID: <auto-rule-1@example.com>',
  'Content-Type: text/plain; charset=utf-8',
  '',
  '这是一封用于验证自动规则与自动标签的邮件。',
].join('\r\n')

const inboxFolder: RemoteFolder = { path: 'INBOX', name: '收件箱', role: 'inbox', delimiter: '/' }

function envelope(uid: number, subject: string): RemoteEnvelope {
  return {
    uid,
    messageId: `<auto-rule-${uid}@example.com>`,
    subject,
    from: [{ name: '王敏', email: 'wang@example.com' }],
    to: [{ name: '我', email: 'me@example.com' }],
    cc: [],
    sentAt: now - 60_000,
    receivedAt: now - 60_000,
    size: rawMail.length,
    flags: { seen: false, flagged: false, answered: false, draft: false, deleted: false, forwarded: false },
    attachmentNames: [],
  }
}

async function waitFor<T>(probe: () => T | undefined | null, timeoutMs = 2000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = probe()
    if (value) return value
    if (Date.now() >= deadline) throw new Error('等待自动标签处理超时')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

describe('新邮件自动规则与自动标签接线', () => {
  let db: Database.Database
  let write: MailWriteService
  let handlers: ReturnType<typeof createIpcHandlers>

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(db, migrations)
    write = new MailWriteService(db)
    const vault = new VaultService(db, {
      isAvailable: () => true,
      encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
      decrypt: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
    })
    const createImapAdapter = (): ImapSyncClientLike => ({
      listFolders: async () => [inboxFolder],
      openFolder: async () => ({ uidValidity: 1, uidNext: 2, exists: 1 }),
      fetchRecent: async () => [envelope(1, '自动标签测试邮件')],
      fetchSinceUid: async () => [],
      fetchRawBody: async () => ({ raw: Buffer.from(rawMail), oversized: false }),
      logout: async () => undefined,
    })
    handlers = createIpcHandlers(db, {
      vault,
      write,
      createImapAdapter,
      flushTrigger: { schedule: () => {} },
    })
  })

  afterEach(() => {
    db.close()
  })

  async function saveAccount() {
    const saved = await handlers['accounts:save']({
      type: 'imap',
      email: 'auto@example.com',
      providerPreset: 'custom',
      imap: { host: 'imap.example.com', port: 993, security: 'ssl' },
      smtp: { host: 'smtp.example.com', port: 465, security: 'ssl' },
      authType: 'password',
      username: 'auto@example.com',
      password: 'auth-code',
    })
    expect(saved.ok).toBe(true)
    if (!saved.ok) throw new Error('账号保存失败')
    return saved.account.id
  }

  it('同步新邮件后自动执行规则并异步完成标签分类', async () => {
    const accountId = await saveAccount()
    const savedRule = await handlers['rules:save']({
      rule: {
        name: '王敏邮件自动打标',
        accountId,
        enabled: true,
        matchMode: 'all',
        conditions: [{ field: 'from', operator: 'contains', value: 'wang@' }],
        actions: [{ type: 'apply_label', value: '自动规则标签' }],
        stopProcessing: false,
      },
    })
    expect(savedRule.ok).toBe(true)

    const synced = await handlers['accounts:sync']({ accountId })
    expect(synced.ok).toBe(true)
    const message = db.prepare('SELECT id, subject FROM messages WHERE account_id = ?').get(accountId) as
      | { id: string; subject: string }
      | undefined
    expect(message).toBeTruthy()
    if (!message) return

    const hits = db.prepare('SELECT COUNT(*) AS c FROM rule_hits WHERE message_id = ?').get(message.id) as { c: number }
    expect(hits.c).toBe(1)
    const linked = db
      .prepare(
        `SELECT COUNT(*) AS c FROM message_labels ml JOIN labels l ON l.id = ml.label_id
         WHERE ml.message_id = ? AND l.name = '自动规则标签'`,
      )
      .get(message.id) as { c: number }
    expect(linked.c).toBe(1)

    const meta = await waitFor(() =>
      db
        .prepare('SELECT label_source, category FROM message_ai_meta WHERE message_id = ? AND label_source IS NOT NULL')
        .get(message.id) as { label_source: string; category: string } | undefined,
    )
    expect(['ai', 'fallback']).toContain(meta.label_source)
    expect(meta.category).toBeTruthy()
    const job = db.prepare("SELECT status FROM ai_jobs WHERE type = 'label' ORDER BY created_at DESC LIMIT 1").get() as
      | { status: string }
      | undefined
    expect(job?.status).toBe('done')
  })

  it('同步新邮件后自动收集陌生发件人', async () => {
    const accountId = await saveAccount()
    db.prepare('INSERT INTO app_settings(key, value_json) VALUES (?, ?)').run(
      CONTACT_AUTO_COLLECT_SETTING_KEY,
      'true',
    )

    const synced = await handlers['accounts:sync']({ accountId })
    expect(synced.ok).toBe(true)
    const contactRows = db.prepare('SELECT emails_json, source FROM contacts').all() as Array<{
      emails_json: string
      source: string
    }>
    expect(contactRows.some((row) => row.emails_json.includes('wang@example.com') && row.source === 'mail')).toBe(true)
  })

  it('规则 stopProcessing 且不允许 AI 时跳过自动标签', async () => {
    const accountId = await saveAccount()
    await handlers['rules:save']({
      rule: {
        name: '命中后停止',
        accountId,
        enabled: true,
        matchMode: 'all',
        conditions: [{ field: 'from', operator: 'contains', value: 'wang@' }],
        actions: [{ type: 'stop_processing', value: '' }],
        stopProcessing: true,
        mailActionOnStopAi: false,
      },
    })
    await handlers['accounts:sync']({ accountId })
    const message = db.prepare('SELECT id FROM messages WHERE account_id = ?').get(accountId) as { id: string }
    await new Promise((resolve) => setTimeout(resolve, 50))
    const meta = db.prepare('SELECT label_source FROM message_ai_meta WHERE message_id = ?').get(message.id) as
      | { label_source: string | null }
      | undefined
    expect(meta?.label_source ?? null).toBeNull()
    const jobs = db.prepare("SELECT COUNT(*) AS c FROM ai_jobs WHERE type = 'label'").get() as { c: number }
    expect(jobs.c).toBe(0)
  })
})
