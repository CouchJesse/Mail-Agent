import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { PendingOpsService, type MailOpsAdapterLike } from '../../src/main/services/sync/PendingOpsService'

const now = new Date(2026, 11, 28, 10, 0, 0, 0).getTime()

let db: Database.Database
let write: MailWriteService
let pendingOps: PendingOpsService
let handlers: ReturnType<typeof createIpcHandlers>

function adapter(overrides: Partial<MailOpsAdapterLike> = {}): MailOpsAdapterLike {
  return {
    markSeen: async () => {},
    markFlagged: async () => {},
    moveMessage: async () => {},
    deleteMessage: async () => {},
    ...overrides,
  }
}

function messageRow(id: string) {
  return db.prepare('SELECT folder_id, uid, flags FROM messages WHERE id = ?').get(id) as
    | { folder_id: string; uid: number | null; flags: string }
    | undefined
}

beforeEach(() => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  write = new MailWriteService(db)
  pendingOps = new PendingOpsService(db, write, { now: () => now })
  handlers = createIpcHandlers(db, {
    write,
    pendingOps,
    now: () => now,
    flushTrigger: { schedule: () => {} },
  })
  db.prepare(
    "INSERT INTO accounts(id, type, email, auth_type, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','password','online',1,1)",
  ).run()
  db.prepare(
    "INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f-in','a1','INBOX','收件箱','inbox',1,1)",
  ).run()
  db.prepare(
    "INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f-trash','a1','Trash','已删除','trash',1,1)",
  ).run()
  db.prepare(
    "INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t1','a1','待撤销',1,1)",
  ).run()
  write.upsertMessage({
    id: 'm1',
    accountId: 'a1',
    folderId: 'f-in',
    threadId: 't1',
    subject: '待撤销',
    bodyText: '正文',
    attachmentNames: [],
    sentAt: now,
    receivedAt: now,
    uid: 101,
    remoteId: '101',
    messageId: '<m1@example.com>',
  })
  db.prepare(
    "UPDATE messages SET flags = '{\"seen\":true,\"flagged\":false,\"answered\":false,\"draft\":false,\"deleted\":false,\"forwarded\":false}' WHERE id = 'm1'",
  ).run()
})

afterEach(() => {
  db.close()
})

describe('撤销删除的远端回写', () => {
  it('删除尚未回写时，撤销应取消删除队列并只恢复本地，不产生反向 MOVE', async () => {
    const deleted = await handlers['mail:applyAction']({ messageId: 'm1', action: 'delete' })
    expect(deleted.ok).toBe(true)
    expect(messageRow('m1')).toMatchObject({ folder_id: 'f-trash', uid: 101 })
    expect(JSON.parse(messageRow('m1')!.flags)).toMatchObject({ deleted: true })
    expect(db.prepare("SELECT COUNT(*) c FROM pending_ops WHERE op_type = 'deleted'").get()).toEqual({ c: 1 })

    const restored = await handlers['mail:applyAction']({ messageId: 'm1', action: 'restore', folderId: 'f-in' })
    expect(restored).toMatchObject({ ok: true, affected: 1, canceledDeleteOps: 1 })
    expect(db.prepare('SELECT COUNT(*) c FROM pending_ops').get()).toEqual({ c: 0 })
    expect(messageRow('m1')).toMatchObject({ folder_id: 'f-in', uid: 101 })
    expect(JSON.parse(messageRow('m1')!.flags)).toMatchObject({ deleted: false })

    const moveMessage = vi.fn(async () => ({ uid: 999 }))
    await pendingOps.flush('a1', adapter({ moveMessage }))
    expect(moveMessage).not.toHaveBeenCalled()
  })

  it('删除已回写后撤销，应按垃圾箱新 UID 反向 MOVE 回原目录', async () => {
    await handlers['mail:applyAction']({ messageId: 'm1', action: 'delete' })
    const deleteMessage = vi.fn(async () => ({ uid: 201 }))
    await pendingOps.flush('a1', adapter({ deleteMessage }))
    expect(deleteMessage).toHaveBeenCalledOnce()
    expect(messageRow('m1')).toMatchObject({ folder_id: 'f-trash', uid: 201 })
    expect(db.prepare('SELECT COUNT(*) c FROM pending_ops').get()).toEqual({ c: 0 })

    const restored = await handlers['mail:applyAction']({ messageId: 'm1', action: 'restore', folderId: 'f-in' })
    expect(restored).toMatchObject({ ok: true, affected: 1, canceledDeleteOps: 0 })
    expect(messageRow('m1')).toMatchObject({ folder_id: 'f-in', uid: 201 })
    const op = db.prepare("SELECT op_type, payload_json FROM pending_ops").get() as { op_type: string; payload_json: string } | undefined
    expect(op?.op_type).toBe('moved')
    expect(JSON.parse(op!.payload_json)).toMatchObject({
      folderId: 'f-in',
      sourceUid: 201,
      sourceFolderRemotePath: 'Trash',
    })

    const moveMessage = vi.fn(async () => ({ uid: 301 }))
    const result = await pendingOps.flush('a1', adapter({ moveMessage }))
    expect(result).toMatchObject({ processed: 1, failed: 0, remaining: 0 })
    expect(moveMessage).toHaveBeenCalledWith(
      expect.objectContaining({ uid: 201, folderRemotePath: 'Trash' }),
      'INBOX',
    )
    expect(messageRow('m1')).toMatchObject({ folder_id: 'f-in', uid: 301 })
  })
})
