import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { PendingOpsService } from '../../src/main/services/sync/PendingOpsService'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'

const now = new Date(2026, 11, 25, 22, 0, 0, 0).getTime()
let db: Database.Database
let write: MailWriteService
let pendingOps: PendingOpsService
let handlers: ReturnType<typeof createIpcHandlers>
let purged: Array<{ uid: number; path: string | null }>

function seed() {
  db.prepare("INSERT INTO accounts(id, type, email, display_name, auth_type, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','我','password','online',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f-in','a1','INBOX','收件箱','inbox',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f-trash','a1','已删除','已删除','trash',1,1)").run()
  db.prepare("INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t1','a1','x',1,1)").run()
  const ins = db.prepare(`INSERT INTO messages(id, account_id, folder_id, thread_id, subject, from_json, to_json, cc_json, bcc_json, uid, sent_at, received_at, size_bytes, snippet, flags, created_at, updated_at)
    VALUES (?, 'a1', ?, 't1', '清空验证', '[]', '[]', '[]', '[]', ?, 1, 1, 100, 'x', '{"seen":true}', 1, 1)`)
  ins.run('m-in', 'f-in', 101)
  ins.run('m-tr1', 'f-trash', 201)
  ins.run('m-tr2', 'f-trash', 202)
}

beforeEach(() => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  write = new MailWriteService(db)
  pendingOps = new PendingOpsService(db, write, { now: () => now })
  handlers = createIpcHandlers(db, { vault: undefined, write, pendingOps, now: () => now })
  purged = []
  seed()
})

afterEach(() => {
  db.close()
})

const adapter = {
  markSeen: async () => {},
  markFlagged: async () => {},
  moveMessage: async () => {},
  deleteMessage: async () => {},
  purgeMessage: async (target: { uid: number | null; folderRemotePath: string | null }) => {
    purged.push({ uid: target.uid as number, path: target.folderRemotePath })
  },
}

describe('清空已删除与永久删除的服务端回写', () => {
  it('清空回收站会为每封邮件入队 purged 操作并在 flush 后 expunge 云端', async () => {
    const res = await handlers['mail:folderAction']({ action: 'empty', folderId: 'f-trash' })
    expect(res).toMatchObject({ ok: true, affected: 2 })

    const queued = db.prepare("SELECT op_type, payload_json FROM pending_ops WHERE op_type = 'purged'").all() as Array<{ op_type: string; payload_json: string }>
    expect(queued).toHaveLength(2)
    const payloads = queued.map((q) => JSON.parse(q.payload_json) as { uid: number; folderRemotePath: string })
    expect(payloads.map((p) => p.uid).sort()).toEqual([201, 202])
    expect(payloads.every((p) => p.folderRemotePath === '已删除')).toBe(true)

    const result = await pendingOps.flush('a1', adapter)
    expect(result.processed).toBe(2)
    expect(result.remaining).toBe(0)
    expect(purged.map((p) => p.uid).sort()).toEqual([201, 202])
    expect(db.prepare('SELECT COUNT(*) c FROM pending_ops').get()).toEqual({ c: 0 })
  })

  it('邮件本地行已删除时 flush 仍能从 payload 还原目标并清理回填副本', async () => {
    await handlers['mail:folderAction']({ action: 'empty', folderId: 'f-trash' })
    // 模拟同步把已清空的邮件重新拉回本地
    db.prepare(`INSERT INTO messages(id, account_id, folder_id, thread_id, subject, from_json, to_json, cc_json, bcc_json, uid, sent_at, received_at, size_bytes, snippet, flags, created_at, updated_at)
      VALUES ('m-back', 'a1', 'f-trash', 't1', '回填副本', '[]', '[]', '[]', '[]', 201, 1, 1, 100, 'x', '{"seen":true}', 1, 1)`).run()
    expect(db.prepare("SELECT COUNT(*) c FROM messages WHERE id = 'm-back'").get()).toEqual({ c: 1 })

    const result = await pendingOps.flush('a1', adapter)
    expect(result.processed).toBe(2)
    expect(db.prepare('SELECT COUNT(*) c FROM messages WHERE uid = 201').get()).toEqual({ c: 0 })
  })

  it('单封永久删除同样入队 purged，且不影响普通删除（仅移入回收站）', async () => {
    const purgeRes = await handlers['mail:applyAction']({ messageId: 'm-tr1', action: 'purge' })
    expect(purgeRes).toMatchObject({ ok: true, affected: 1 })
    const ops = db.prepare("SELECT payload_json FROM pending_ops WHERE op_type = 'purged'").all() as Array<{ payload_json: string }>
    expect(ops).toHaveLength(1)
    expect(JSON.parse(ops[0].payload_json)).toMatchObject({ uid: 201, folderRemotePath: '已删除' })

    const delRes = await handlers['mail:applyAction']({ messageId: 'm-in', action: 'delete' })
    expect(delRes.ok).toBe(true)
    const types = db.prepare('SELECT op_type FROM pending_ops ORDER BY id').all() as Array<{ op_type: string }>
    expect(types.map((t) => t.op_type)).toEqual(['purged', 'deleted'])
  })

  it('非回收站目录的「清空」只移入回收站，不入队 purged', async () => {
    const res = await handlers['mail:folderAction']({ action: 'empty', folderId: 'f-in' })
    expect(res).toMatchObject({ ok: true, mode: 'trash' })
    expect(db.prepare("SELECT COUNT(*) c FROM pending_ops WHERE op_type = 'purged'").get()).toEqual({ c: 0 })
    expect(db.prepare("SELECT folder_id FROM messages WHERE id = 'm-in'").get()).toEqual({ folder_id: 'f-trash' })
  })

  it('适配器不支持永久删除时操作标记为失败而非静默丢弃', async () => {
    await handlers['mail:folderAction']({ action: 'empty', folderId: 'f-trash' })
    const result = await pendingOps.flush('a1', {
      markSeen: async () => {},
      markFlagged: async () => {},
      moveMessage: async () => {},
      deleteMessage: async () => {},
    })
    expect(result.failed).toBeGreaterThan(0)
    const left = db.prepare("SELECT COUNT(*) c FROM pending_ops WHERE status IN ('pending','failed')").get() as { c: number }
    expect(left.c).toBe(2)
  })
})
