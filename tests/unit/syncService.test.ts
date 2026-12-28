import { describe, it, expect, beforeEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { SyncService } from '../../src/main/services/sync/SyncService'
import { backoffDelay, SYNC_BACKOFF_MS } from '../../src/main/services/sync/Backoff'
import type { RemoteEnvelope } from '../../src/main/adapters/imap/ImapAdapter'
import type { RemoteFolder, SyncAdapterLike } from '../../src/main/services/sync/SyncService'

function envelope(uid: number, overrides: Partial<RemoteEnvelope> = {}): RemoteEnvelope {
  return {
    uid,
    messageId: `<m${uid}@example.com>`,
    subject: `邮件 ${uid}`,
    from: [{ name: '王敏', email: 'wang@example.com' }],
    to: [{ name: '我', email: 'me@example.com' }],
    cc: [],
    sentAt: 1_700_000_000_000 + uid * 1000,
    receivedAt: 1_700_000_000_000 + uid * 1000,
    size: 1024,
    flags: { seen: false, flagged: false, answered: false, draft: false, deleted: false, forwarded: false },
    attachmentNames: [],
    ...overrides,
  }
}

const inbox: RemoteFolder = { path: 'INBOX', name: 'INBOX', role: 'inbox', delimiter: '/' }

interface AdapterState {
  folders: RemoteFolder[]
  openResult: { uidValidity: number; uidNext: number; exists: number; unseen?: number | null }
  recent: RemoteEnvelope[]
  since: RemoteEnvelope[]
  seenStates: Map<number, boolean>
  fetchRecentCalls: Array<{ folder: string; limit: number }>
  fetchSinceCalls: Array<{ folder: string; fromUid: number }>
  seenStateCalls: Array<{ folder: string; uids: number[] }>
}

function createAdapter(state: AdapterState): SyncAdapterLike {
  return {
    listFolders: async () => state.folders,
    openFolder: async () => state.openResult,
    fetchRecent: async (folder, limit) => {
      state.fetchRecentCalls.push({ folder, limit })
      return state.recent
    },
    fetchSinceUid: async (folder, fromUid) => {
      state.fetchSinceCalls.push({ folder, fromUid })
      return state.since
    },
    fetchSeenStates: async (folder, uids) => {
      state.seenStateCalls.push({ folder, uids })
      return new Map(uids.map((uid) => [uid, state.seenStates.get(uid) ?? false]))
    },
  }
}

function seedAccount(db: Database.Database) {
  db.prepare("INSERT INTO accounts(id, type, email, auth_type, status, created_at, updated_at) VALUES ('a1','imap','u@example.com','password','offline',1,1)").run()
}

function folderRow(db: Database.Database, path = 'INBOX') {
  return db.prepare('SELECT id, role, uidvalidity, uidnext, last_uid, sync_state, total_count, unread_count, last_synced_at FROM folders WHERE account_id = ? AND remote_path = ?').get('a1', path) as { id: string; role: string; uidvalidity: number; uidnext: number; last_uid: number; sync_state: string; total_count: number; unread_count: number; last_synced_at: number }
}

function msg(db: Database.Database, topic: string) {
  return db.prepare('SELECT id, folder_id, thread_id, flags, message_id FROM messages WHERE subject = ?').get(topic) as { id: string; folder_id: string; thread_id: string; flags: string; message_id: string }
}

function baseState(overrides: Partial<AdapterState> = {}): AdapterState {
  return {
    folders: [inbox],
    openResult: { uidValidity: 100, uidNext: 4, exists: 3 },
    recent: [
      envelope(1, { subject: '报价单', messageId: '<1@example.com>', flags: { seen: true, flagged: false, answered: false, draft: false, deleted: false, forwarded: false } }),
      envelope(2, { subject: 'Re: 报价单', messageId: '<2@example.com>', inReplyTo: '<1@example.com>' }),
      envelope(3, { subject: '项目周报', messageId: '<3@example.com>' }),
    ],
    since: [],
    fetchRecentCalls: [],
    fetchSinceCalls: [],
    seenStates: new Map(),
    seenStateCalls: [],
    ...overrides,
  }
}

describe('backoffDelay', () => {
  it('follows the five-step schedule and clamps at the last step', () => {
    expect(SYNC_BACKOFF_MS).toEqual([5_000, 30_000, 120_000, 300_000, 900_000])
    expect([1, 2, 3, 4, 5, 6].map((a) => backoffDelay(a))).toEqual([5_000, 30_000, 120_000, 300_000, 900_000, 900_000])
  })
})

describe('SyncService', () => {
  let db: Database.Database
  let write: MailWriteService
  const now = 1_800_000_000_000

  beforeEach(() => {
    db = new Database(':memory:'); db.pragma('foreign_keys = ON'); runMigrations(db, migrations); seedAccount(db)
    write = new MailWriteService(db)
  })

  it('performs initial sync: creates folders, downloads recent envelopes and merges threads', async () => {
    const state = baseState()
    const svc = new SyncService(db, write, { now: () => now, sleep: async () => {} })
    const results = await svc.syncAccount('a1', createAdapter(state))

    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({ status: 'ok', added: 3, resynced: false })
    expect(state.fetchRecentCalls).toEqual([{ folder: 'INBOX', limit: 500 }])

    const folder = folderRow(db)
    expect(folder).toMatchObject({ role: 'inbox', uidvalidity: 100, uidnext: 4, last_uid: 3, sync_state: 'idle', total_count: 3, unread_count: 2, last_synced_at: now })
    expect(db.prepare('SELECT COUNT(*) AS c FROM messages').get()).toEqual({ c: 3 })
    expect(db.prepare('SELECT COUNT(*) AS c FROM message_threads').get()).toEqual({ c: 2 })
    expect(db.prepare('SELECT message_count FROM message_threads WHERE subject_norm = ?').get('报价单')).toEqual({ message_count: 2 })
    expect(db.prepare('SELECT status, last_sync_at FROM accounts WHERE id = ?').get('a1')).toEqual({ status: 'online', last_sync_at: now })
  })

  it('syncs incrementally from last_uid + 1 and updates flags of existing messages', async () => {
    const svc = new SyncService(db, write, { now: () => now, sleep: async () => {} })
    await svc.syncAccount('a1', createAdapter(baseState()))

    const next = baseState({
      openResult: { uidValidity: 100, uidNext: 5, exists: 4 },
      since: [
        envelope(3, { subject: '项目周报', messageId: '<3@example.com>', flags: { seen: true, flagged: false, answered: false, draft: false, deleted: false, forwarded: false } }),
        envelope(4, { subject: '项目周报', messageId: '<4@example.com>' }),
      ],
    })
    const results = await svc.syncAccount('a1', createAdapter(next))
    expect(results[0]).toMatchObject({ status: 'ok', added: 2, resynced: false })
    expect(next.fetchSinceCalls).toEqual([{ folder: 'INBOX', fromUid: 4 }])
    expect(next.fetchRecentCalls).toHaveLength(0)
    expect(folderRow(db).last_uid).toBe(4)
    expect(JSON.parse(msg(db, '项目周报').flags).deleted).toBe(false)
    expect(db.prepare('SELECT message_count FROM message_threads WHERE subject_norm = ?').get('项目周报')).toEqual({ message_count: 2 })
    expect(folderRow(db).total_count).toBe(4)
  })

  it('resyncs when uidvalidity changes and marks unmatched old messages deleted', async () => {
    const svc = new SyncService(db, write, { now: () => now, sleep: async () => {} })
    await svc.syncAccount('a1', createAdapter(baseState()))

    const changed = baseState({
      openResult: { uidValidity: 200, uidNext: 3, exists: 2 },
      recent: [
        envelope(1, { subject: '报价单', messageId: '<1@example.com>' }),
        envelope(2, { subject: '新邮件', messageId: '<9@example.com>' }),
      ],
    })
    const results = await svc.syncAccount('a1', createAdapter(changed))
    expect(results[0]).toMatchObject({ status: 'ok', resynced: true, deleted: 2 })
    const folder = folderRow(db)
    expect(folder).toMatchObject({ uidvalidity: 200, last_uid: 2, sync_state: 'idle' })
    const oldReply = db.prepare("SELECT flags FROM messages WHERE message_id = '<2@example.com>'").get() as { flags: string }
    expect(JSON.parse(oldReply.flags).deleted).toBe(true)
    const keptRoots = db.prepare("SELECT flags FROM messages WHERE message_id = '<1@example.com>' AND json_extract(flags, '$.deleted') = 0").all() as { flags: string }[]
    expect(keptRoots.length).toBeGreaterThan(0)
  })

  it('retries network failures with five-step backoff then marks account offline', async () => {
    const sleep = vi.fn(async (_ms: number) => {})
    const state = baseState()
    const adapter = createAdapter(state)
    adapter.fetchRecent = vi.fn(async () => { throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) })
    const svc = new SyncService(db, write, { now: () => now, sleep })
    const results = await svc.syncAccount('a1', adapter)

    expect(results[0].status).toBe('offline')
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([5_000, 30_000, 120_000, 300_000])
    expect(adapter.fetchRecent).toHaveBeenCalledTimes(5)
    expect(db.prepare('SELECT status, last_error FROM accounts WHERE id = ?').get('a1')).toMatchObject({ status: 'offline' })
  })

  it('stops immediately on auth failure and marks account auth_failed', async () => {
    const sleep = vi.fn(async (_ms: number) => {})
    const state = baseState()
    const adapter = createAdapter(state)
    adapter.fetchRecent = vi.fn(async () => { throw Object.assign(new Error('AUTHENTICATIONFAILED'), { code: 'EAUTH' }) })
    const svc = new SyncService(db, write, { now: () => now, sleep })
    const results = await svc.syncAccount('a1', adapter)

    expect(results[0].status).toBe('auth_failed')
    expect(sleep).not.toHaveBeenCalled()
    expect(adapter.fetchRecent).toHaveBeenCalledTimes(1)
    expect(db.prepare('SELECT status FROM accounts WHERE id = ?').get('a1')).toEqual({ status: 'auth_failed' })
  })

  it('以服务端 UNSEEN 覆盖本地统计，并纠正本地陈旧的未读标记', async () => {
    // 本地入库 3 封（uid2、uid3 未读），服务端只有 1 封未读且 uid2 已被其它客户端读过
    const state = baseState({ openResult: { uidValidity: 100, uidNext: 4, exists: 3, unseen: 1 } })
    state.seenStates = new Map([[2, true], [3, false]])
    const svc = new SyncService(db, write, { now: () => now, sleep: async () => {} })
    const results = await svc.syncAccount('a1', createAdapter(state))

    expect(results[0]).toMatchObject({ status: 'ok', reconciled: 1 })
    expect(state.seenStateCalls).toEqual([{ folder: 'INBOX', uids: [2, 3] }])
    const folder = folderRow(db)
    expect(folder.unread_count).toBe(1)
    expect(folder.total_count).toBe(3)
    const seen = db.prepare('SELECT flags FROM messages WHERE message_id = ?').get('<2@example.com>') as { flags: string }
    expect(JSON.parse(seen.flags).seen).toBe(true)
    const stillUnread = db.prepare('SELECT flags FROM messages WHERE message_id = ?').get('<3@example.com>') as { flags: string }
    expect(JSON.parse(stillUnread.flags).seen).toBe(false)
  })

  it('服务端未读数大于本地缓存时以服务端为准，不凭空新增未读邮件', async () => {
    // 类似 163 全量同步只拉到最近 200 封：云端 15 封未读，本地只有 2 封未读
    const state = baseState({ openResult: { uidValidity: 100, uidNext: 4, exists: 3, unseen: 15 } })
    const svc = new SyncService(db, write, { now: () => now, sleep: async () => {} })
    const results = await svc.syncAccount('a1', createAdapter(state))

    expect(results[0]).toMatchObject({ status: 'ok', reconciled: 0 })
    expect(folderRow(db).unread_count).toBe(15)
    const unread = db.prepare("SELECT COUNT(*) AS c FROM messages WHERE json_extract(flags, '$.seen') = 0").get() as { c: number }
    expect(unread.c).toBe(2)
  })

  it('服务端不提供 UNSEEN 时回退本地统计，不误清未读数', async () => {
    const state = baseState({ openResult: { uidValidity: 100, uidNext: 4, exists: 3 } })
    const svc = new SyncService(db, write, { now: () => now, sleep: async () => {} })
    const results = await svc.syncAccount('a1', createAdapter(state))

    expect(results[0].reconciled).toBe(0)
    expect(state.seenStateCalls).toHaveLength(0)
    expect(folderRow(db).unread_count).toBe(2)
  })
})
