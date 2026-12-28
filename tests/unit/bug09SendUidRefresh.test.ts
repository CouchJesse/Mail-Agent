import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Database from 'better-sqlite3'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { PendingOpsService, type MailOpsAdapterLike } from '../../src/main/services/sync/PendingOpsService'
import { SyncService, type SyncAdapterLike } from '../../src/main/services/sync/SyncService'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'
import type { RemoteEnvelope } from '../../src/main/adapters/imap/ImapAdapter'

// BUG-09 回归：IMAP MOVE 后服务端会分配新 UID，本地必须刷新，否则「清空已删除」按旧 UID expunge 会失败、同步又把邮件拉回
const now = new Date(2026, 11, 25, 22, 30, 0, 0).getTime()

let db: Database.Database
let write: MailWriteService
let pendingOps: PendingOpsService

function envelope(uid: number, overrides: Partial<RemoteEnvelope> = {}): RemoteEnvelope {
  return {
    uid,
    messageId: `<m${uid}@example.com>`,
    subject: `邮件 ${uid}`,
    from: [{ name: '王敏', email: 'wang@example.com' }],
    to: [{ name: '我', email: 'me@example.com' }],
    cc: [],
    sentAt: now - 10_000,
    receivedAt: now - 10_000,
    size: 1024,
    flags: { seen: true, flagged: false, answered: false, draft: false, deleted: false, forwarded: false },
    attachmentNames: [],
    ...overrides,
  }
}

function adapter(overrides: Partial<MailOpsAdapterLike> = {}): MailOpsAdapterLike {
  return {
    markSeen: async () => {},
    markFlagged: async () => {},
    moveMessage: async () => {},
    deleteMessage: async () => {},
    ...overrides,
  }
}

function seed() {
  db.prepare("INSERT INTO accounts(id, type, email, auth_type, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','password','online',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f-in','a1','INBOX','收件箱','inbox',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f-trash','a1','Trash','已删除','trash',1,1)").run()
  db.prepare("INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t1','a1','x',1,1)").run()
  write.upsertMessage({
    id: 'm1', accountId: 'a1', folderId: 'f-in', threadId: 't1', subject: '待删除',
    bodyText: '正文', attachmentNames: [], sentAt: now, receivedAt: now,
    uid: 101, remoteId: '101', messageId: '<m1@example.com>',
  })
}

function messageRow(id: string) {
  return db.prepare('SELECT id, folder_id, uid, remote_id, message_id, flags FROM messages WHERE id = ?').get(id) as
    | { id: string; folder_id: string; uid: number | null; remote_id: string | null; message_id: string | null; flags: string }
    | undefined
}

beforeEach(() => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  write = new MailWriteService(db)
  pendingOps = new PendingOpsService(db, write, { now: () => now })
  seed()
})

afterEach(() => {
  db.close()
})

describe('BUG-09 删除/移动回写后刷新本地 UID', () => {
  it('删除操作入队时记录源目录路径与 UID，回写按源位置定位（而非已落位的回收站）', async () => {
    pendingOps.remove('a1', 'm1', 'f-trash')
    const op = db.prepare("SELECT payload_json FROM pending_ops WHERE op_type = 'deleted'").get() as { payload_json: string }
    expect(JSON.parse(op.payload_json)).toMatchObject({ folderId: 'f-trash', sourceUid: 101, sourceFolderRemotePath: 'INBOX' })

    let seenTarget: { uid: number | null; folderRemotePath: string | null } | null = null
    await pendingOps.flush('a1', adapter({
      deleteMessage: async (target) => {
        seenTarget = { uid: target.uid, folderRemotePath: target.folderRemotePath }
        return { uid: 301 }
      },
    }))
    expect(seenTarget).toEqual({ uid: 101, folderRemotePath: 'INBOX' })
    expect(messageRow('m1')).toMatchObject({ folder_id: 'f-trash', uid: 301, remote_id: '301' })
  })

  it('删除回写返回 COPYUID 时把新 UID 写入本地行', async () => {
    pendingOps.remove('a1', 'm1', 'f-trash')
    expect(messageRow('m1')).toMatchObject({ folder_id: 'f-trash', uid: 101 })

    const deleteMessage = vi.fn(async () => ({ uid: 201 }))
    const result = await pendingOps.flush('a1', adapter({ deleteMessage }))
    expect(result).toMatchObject({ processed: 1, failed: 0, remaining: 0 })
    expect(deleteMessage).toHaveBeenCalledOnce()
    expect(messageRow('m1')).toMatchObject({ folder_id: 'f-trash', uid: 201, remote_id: '201' })
  })

  it('移动回写返回 COPYUID 时同样刷新 UID', async () => {
    db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f-custom','a1','Archive','归档','custom',1,1)").run()
    pendingOps.move('a1', 'm1', 'f-custom')
    await pendingOps.flush('a1', adapter({ moveMessage: async () => ({ uid: 501 }) }))
    expect(messageRow('m1')).toMatchObject({ folder_id: 'f-custom', uid: 501, remote_id: '501' })
  })

  it('适配器未提供映射时保留原 UID（不误改）', async () => {
    pendingOps.remove('a1', 'm1', 'f-trash')
    await pendingOps.flush('a1', adapter())
    expect(messageRow('m1')).toMatchObject({ folder_id: 'f-trash', uid: 101 })
  })

  it('服务端无 COPYUID 时按 Message-ID 在目标目录反查新 UID 并落库', async () => {
    pendingOps.remove('a1', 'm1', 'f-trash')
    const resolveMovedUid = vi.fn(async (folderPath: string, messageId: string) => {
      expect(folderPath).toBe('Trash')
      expect(messageId).toBe('<m1@example.com>')
      return 401
    })
    await pendingOps.flush('a1', adapter({ resolveMovedUid }))
    expect(resolveMovedUid).toHaveBeenCalledOnce()
    expect(messageRow('m1')).toMatchObject({ folder_id: 'f-trash', uid: 401, remote_id: '401' })
  })

  it('移动失败（服务端返回 false）不会被当作成功，操作保留待重试', async () => {
    pendingOps.remove('a1', 'm1', 'f-trash')
    const result = await pendingOps.flush('a1', adapter({
      deleteMessage: async () => {
        throw new Error('服务端未确认移动邮件（MOVE 失败）')
      },
    }))
    expect(result).toMatchObject({ processed: 0, failed: 1, remaining: 1 })
    expect(messageRow('m1')).toMatchObject({ uid: 101 })
  })

  it('清空已删除入队的 purged 使用刷新后的 UID（而非源目录旧 UID）', async () => {
    pendingOps.remove('a1', 'm1', 'f-trash')
    await pendingOps.flush('a1', adapter({ deleteMessage: async () => ({ uid: 202 }) }))
    expect(messageRow('m1')?.uid).toBe(202)

    const handlers = createIpcHandlers(db, { write, pendingOps, now: () => now })
    const res = await handlers['mail:folderAction']({ action: 'empty', folderId: 'f-trash' })
    expect(res).toMatchObject({ ok: true, affected: 1 })

    const ops = db.prepare("SELECT payload_json FROM pending_ops WHERE op_type = 'purged'").all() as Array<{ payload_json: string }>
    expect(ops).toHaveLength(1)
    expect(JSON.parse(ops[0].payload_json)).toMatchObject({ uid: 202, folderRemotePath: 'Trash' })
  })
})

describe('BUG-09 同步不再为已刷新 UID 的本地行插入重复副本', () => {
  function seedTrashFolder() {
    db.prepare(`UPDATE folders SET uidvalidity = 100, last_uid = 200, last_synced_at = ?, sync_state = 'idle'
      WHERE id = 'f-trash'`).run(now)
    // 模拟「删除回写」已把 uid 刷新为 201 的本地行
    db.prepare(`UPDATE messages SET folder_id = 'f-trash', uid = 201, remote_id = '201' WHERE id = 'm1'`).run()
    db.prepare("UPDATE messages SET message_id = '<m201@example.com>' WHERE id = 'm1'").run()
  }

  function syncAdapter(envelopes: RemoteEnvelope[]): SyncAdapterLike {
    return {
      listFolders: async () => [{ path: 'Trash', name: 'Trash', role: 'trash', delimiter: '/' }],
      openFolder: async () => ({ uidValidity: 100, uidNext: 300, exists: 1 }),
      fetchRecent: async () => envelopes,
      fetchSinceUid: async () => envelopes,
    }
  }

  it('同目录同 UID 同 messageId 时复用本地行，不产生重复邮件', async () => {
    seedTrashFolder()
    const sync = new SyncService(db, write, { now: () => now, sleep: async () => {}, maxAttempts: 1 })
    await sync.syncFolder('a1', 'f-trash', syncAdapter([envelope(201, { messageId: '<m201@example.com>' })]))

    const rows = db.prepare("SELECT id, uid FROM messages WHERE folder_id = 'f-trash'").all() as Array<{ id: string; uid: number }>
    expect(rows).toEqual([{ id: 'm1', uid: 201 }])
  })

  it('同 UID 但 messageId 不同（UIDVALIDITY 变更）时仍按新邮件入库', async () => {
    seedTrashFolder()
    const sync = new SyncService(db, write, { now: () => now, sleep: async () => {}, maxAttempts: 1 })
    await sync.syncFolder('a1', 'f-trash', syncAdapter([envelope(201, { messageId: '<other-201@example.com>' })]))

    const rows = db.prepare("SELECT id, uid, message_id FROM messages WHERE folder_id = 'f-trash' ORDER BY id").all()
    expect(rows).toHaveLength(2)
  })
})
