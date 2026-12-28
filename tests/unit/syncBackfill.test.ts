import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { SyncService } from '../../src/main/services/sync/SyncService'
import type { RemoteEnvelope, RemoteFolder } from '../../src/main/adapters/imap/ImapAdapter'
import type { SyncAdapterLike } from '../../src/main/services/sync/SyncService'

const now = new Date(2026, 11, 28, 12, 0, 0).getTime()
const folder: RemoteFolder = { path: 'INBOX', name: '收件箱', role: 'inbox', delimiter: '/' }

function envelope(uid: number): RemoteEnvelope {
  return {
    uid,
    messageId: `<backfill-${uid}@example.com>`,
    subject: `历史邮件 ${uid}`,
    from: [{ name: '发件人', email: 'sender@example.com' }],
    to: [{ name: '我', email: 'me@example.com' }],
    cc: [],
    sentAt: now - (1000 - uid) * 60_000,
    receivedAt: now - (1000 - uid) * 60_000,
    size: 1024,
    flags: { seen: true, flagged: false, answered: false, draft: false, deleted: false, forwarded: false },
    attachmentNames: [],
  }
}

describe('历史邮件回填', () => {
  let db: Database.Database
  let write: MailWriteService
  let fetchOlderCalls: Array<{ beforeUid: number; limit: number }>
  let adapter: SyncAdapterLike

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(db, migrations)
    write = new MailWriteService(db)
    db.prepare(
      "INSERT INTO accounts(id, type, email, auth_type, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','password','online',1,1)",
    ).run()
    fetchOlderCalls = []
    const all = Array.from({ length: 600 }, (_, index) => envelope(index + 1))
    adapter = {
      listFolders: async () => [folder],
      openFolder: async () => ({ uidValidity: 100, uidNext: 601, exists: 600 }),
      fetchRecent: async (_folder, limit) => all.slice(-limit),
      fetchSinceUid: async (_folder, fromUid) => all.filter((item) => item.uid >= fromUid),
      fetchOlder: async (_folder, beforeUid, limit) => {
        fetchOlderCalls.push({ beforeUid, limit })
        return all.filter((item) => item.uid < beforeUid).slice(-limit)
      },
    }
  })

  afterEach(() => {
    db.close()
  })

  it('首次同步取最近 500 封，后续同步分批补齐更早邮件，且回填不触发新邮件回调', async () => {
    const onMessagesIngested = vi.fn()
    const sync = new SyncService(db, write, {
      now: () => now,
      sleep: async () => {},
      maxAttempts: 1,
      initialLimit: 500,
      onMessagesIngested,
    })
    const first = await sync.syncAccount('a1', adapter)
    expect(first[0]).toMatchObject({ status: 'ok', added: 500 })
    expect(onMessagesIngested).toHaveBeenCalledTimes(1)
    expect(onMessagesIngested.mock.calls[0][0]).toHaveLength(500)
    expect(fetchOlderCalls).toHaveLength(0)

    const second = await sync.syncAccount('a1', adapter)
    expect(second[0]).toMatchObject({ status: 'ok', added: 100 })
    expect(fetchOlderCalls).toEqual([{ beforeUid: 101, limit: 200 }])
    expect(onMessagesIngested).toHaveBeenCalledTimes(1)

    const count = db.prepare('SELECT COUNT(*) AS c, MIN(uid) AS minUid, MAX(uid) AS maxUid FROM messages').get() as {
      c: number
      minUid: number
      maxUid: number
    }
    expect(count).toEqual({ c: 600, minUid: 1, maxUid: 600 })

    const third = await sync.syncAccount('a1', adapter)
    expect(third[0]).toMatchObject({ status: 'ok', added: 0 })
  })
})
