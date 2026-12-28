import { describe, it, expect, beforeEach } from 'vitest'
import Database from 'better-sqlite3'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { Pop3SyncService } from '../../src/main/services/sync/Pop3SyncService'
import type { Pop3ClientLike, Pop3UidlEntry } from '../../src/main/adapters/pop3/Pop3Client'
import type { ParseTaskResult } from '../../src/main/workers/parse/parseTask'

const NOW = 1_800_000_000_000

function parsed(overrides: Partial<ParseTaskResult> = {}): ParseTaskResult {
  return {
    subject: '报价单',
    text: '请查收报价',
    html: '<p>请查收报价</p>',
    messageId: '<pop1@example.com>',
    from: [{ name: '王敏', email: 'wang@example.com' }],
    to: [{ name: '我', email: 'me@example.com' }],
    cc: [],
    date: NOW - 1000,
    attachments: [],
    degradedFlags: [],
    depth: 0,
    ...overrides,
  }
}

function createFake(uidls: Pop3UidlEntry[] | null, messages: Record<number, string>) {
  const calls = { retr: [] as number[], dele: [] as number[] }
  const client: Pop3ClientLike = {
    connect: async () => {},
    login: async () => {},
    stat: async () => ({ count: Object.keys(messages).length, size: 100 }),
    uidl: async () => uidls,
    retr: async (index) => { calls.retr.push(index); return Buffer.from(messages[index] ?? '') },
    dele: async (index) => { calls.dele.push(index) },
    quit: async () => {},
  }
  return { client, calls }
}

const creds = { username: 'u@example.com', password: 'secret' }

describe('Pop3SyncService', () => {
  let db: Database.Database
  let write: MailWriteService

  function seed(retention: string, days = 7) {
    db.prepare("INSERT INTO accounts(id, type, email, auth_type, status, pop3_retention, pop3_retention_days, created_at, updated_at) VALUES ('a1','pop3','u@example.com','password','offline',?,?,1,1)").run(retention, days)
  }

  beforeEach(() => {
    db = new Database(':memory:'); db.pragma('foreign_keys = ON'); runMigrations(db, migrations)
    write = new MailWriteService(db)
  })

  it('downloads only unseen UIDL entries and records them', async () => {
    seed('keep_forever')
    const { client, calls } = createFake(
      [{ index: 1, uid: 'uid-1' }, { index: 2, uid: 'uid-2' }],
      { 1: 'raw one', 2: 'raw two' },
    )
    db.prepare("INSERT INTO pop3_uids(account_id, uid, message_id, seen_at) VALUES ('a1','uid-1','<pop1@example.com>', 1)").run()
    const svc = new Pop3SyncService(db, write, async () => parsed(), { now: () => NOW })
    const result = await svc.syncAccount('a1', client, creds)

    expect(result).toMatchObject({ status: 'ok', added: 1 })
    expect(calls.retr).toEqual([2])
    expect(calls.dele).toEqual([])
    expect(db.prepare('SELECT COUNT(*) AS c FROM messages').get()).toEqual({ c: 1 })
    expect(db.prepare("SELECT COUNT(*) AS c FROM pop3_uids WHERE account_id = 'a1'").get()).toEqual({ c: 2 })
    const folder = db.prepare("SELECT id, role, total_count, unread_count FROM folders WHERE account_id = 'a1'").get() as { id: string; role: string; total_count: number; unread_count: number }
    expect(folder).toMatchObject({ role: 'inbox', total_count: 1, unread_count: 1 })
    expect(db.prepare("SELECT status, last_sync_at FROM accounts WHERE id = 'a1'").get()).toEqual({ status: 'online', last_sync_at: NOW })
  })

  it('falls back to message-id + sent_at + size dedup when UIDL is unsupported', async () => {
    seed('keep_forever')
    const raw = 'Subject: 报价单\r\n\r\n请查收报价\r\n'
    const { client, calls } = createFake(null, { 1: raw, 2: raw })
    const svc = new Pop3SyncService(db, write, async () => parsed(), { now: () => NOW })
    await svc.syncAccount('a1', client, creds)
    expect(calls.retr).toEqual([1, 2])
    expect(db.prepare('SELECT COUNT(*) AS c FROM messages').get()).toEqual({ c: 1 })
  })

  it('deletes server copies after successful write when retention is delete_now', async () => {
    seed('delete_now')
    const { client, calls } = createFake([{ index: 1, uid: 'uid-1' }], { 1: 'raw' })
    const svc = new Pop3SyncService(db, write, async () => parsed(), { now: () => NOW })
    await svc.syncAccount('a1', client, creds)
    expect(calls.dele).toEqual([1])
  })

  it('deletes only expired server copies under keep_days', async () => {
    seed('keep_days', 7)
    const { client, calls } = createFake(
      [{ index: 1, uid: 'old' }, { index: 2, uid: 'recent' }, { index: 3, uid: 'fresh' }],
      { 1: 'a', 2: 'b', 3: 'c' },
    )
    const day = 86_400_000
    db.prepare("INSERT INTO pop3_uids(account_id, uid, message_id, seen_at) VALUES ('a1','old','<o@x>', ?)").run(NOW - 10 * day)
    db.prepare("INSERT INTO pop3_uids(account_id, uid, message_id, seen_at) VALUES ('a1','recent','<r@x>', ?)").run(NOW - 2 * day)
    const svc = new Pop3SyncService(db, write, async () => parsed(), { now: () => NOW })
    await svc.syncAccount('a1', client, creds)
    expect(calls.dele).toEqual([1])
  })

  it('does not delete when writing the downloaded message fails', async () => {
    seed('delete_now')
    const { client, calls } = createFake([{ index: 1, uid: 'uid-1' }], { 1: 'raw' })
    const failingParse = async (): Promise<ParseTaskResult> => { throw new Error('parse failed') }
    const svc = new Pop3SyncService(db, write, failingParse, { now: () => NOW })
    await expect(svc.syncAccount('a1', client, creds)).rejects.toThrow('parse failed')
    expect(calls.dele).toEqual([])
  })
})
