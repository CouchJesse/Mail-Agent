import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { SyncService, type SyncAdapterLike } from '../../src/main/services/sync/SyncService'
import type { RemoteFolder } from '../../src/main/adapters/imap/ImapAdapter'

const drafts: RemoteFolder = { path: 'Drafts', name: '草稿箱', role: 'drafts', delimiter: '/' }

describe('服务器草稿目录不进入 messages 同步', () => {
  let db: Database.Database

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(db, migrations)
    db.prepare(
      "INSERT INTO accounts(id, type, email, auth_type, status, created_at, updated_at) VALUES ('a1','imap','u@example.com','password','offline',1,1)",
    ).run()
  })

  afterEach(() => {
    db.close()
  })

  it('保留 Drafts 目录记录但跳过拉取与本地消息入库', async () => {
    const calls = { list: 0, open: 0, recent: 0, since: 0 }
    const adapter: SyncAdapterLike = {
      listFolders: async () => {
        calls.list += 1
        return [drafts]
      },
      openFolder: async () => {
        calls.open += 1
        return { uidValidity: 1, uidNext: 10, exists: 3 }
      },
      fetchRecent: async () => {
        calls.recent += 1
        return []
      },
      fetchSinceUid: async () => {
        calls.since += 1
        return []
      },
    }
    const service = new SyncService(db, new MailWriteService(db), { now: () => 1000, sleep: async () => {} })
    const results = await service.syncAccount('a1', adapter)
    expect(results).toEqual([])
    expect(calls).toEqual({ list: 1, open: 0, recent: 0, since: 0 })
    const folder = db.prepare("SELECT remote_path, role FROM folders WHERE account_id = 'a1'").get() as
      | { remote_path: string | null; role: string }
      | undefined
    expect(folder).toEqual({ remote_path: 'Drafts', role: 'drafts' })
    expect((db.prepare('SELECT COUNT(*) AS c FROM messages').get() as { c: number }).c).toBe(0)
  })
})
