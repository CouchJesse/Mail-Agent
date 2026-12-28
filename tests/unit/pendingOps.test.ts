import { describe, it, expect, beforeEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { PendingOpsService, type MailOpsAdapterLike, type RemoteOpTarget } from '../../src/main/services/sync/PendingOpsService'
import { AuthExpiredError } from '../../src/shared/errors'

function err(message: string, extra: Record<string, unknown> = {}): Error & Record<string, unknown> {
  return Object.assign(new Error(message), extra)
}

function fakeAdapter(overrides: Partial<MailOpsAdapterLike> = {}): MailOpsAdapterLike & { markSeen: ReturnType<typeof vi.fn>; markFlagged: ReturnType<typeof vi.fn>; moveMessage: ReturnType<typeof vi.fn>; deleteMessage: ReturnType<typeof vi.fn> } {
  return {
    markSeen: vi.fn(async () => {}),
    markFlagged: vi.fn(async () => {}),
    moveMessage: vi.fn(async () => {}),
    deleteMessage: vi.fn(async () => {}),
    ...overrides,
  } as never
}

describe('PendingOpsService', () => {
  let db: Database.Database
  let write: MailWriteService
  let clock: number
  let svc: PendingOpsService

  beforeEach(() => {
    db = new Database(':memory:'); db.pragma('foreign_keys = ON'); runMigrations(db, migrations)
    db.prepare("INSERT INTO accounts(id, type, email, auth_type, status, created_at, updated_at) VALUES ('a1','imap','u@example.com','password','online',1,1)").run()
    db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f1','a1','INBOX','收件箱','inbox',1,1)").run()
    db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('ftrash','a1','Trash','已删除','trash',1,1)").run()
    db.prepare("INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t1','a1','报价单',1,1)").run()
    write = new MailWriteService(db)
    write.upsertMessage({ id: 'm1', accountId: 'a1', folderId: 'f1', threadId: 't1', subject: '报价单', bodyText: '正文', attachmentNames: [], sentAt: 100, receivedAt: 100, remoteId: '101', uid: 101, messageId: '<m1@example.com>' })
    write.upsertMessage({ id: 'm2', accountId: 'a1', folderId: 'f1', threadId: 't1', subject: '报价单', bodyText: '正文2', attachmentNames: [], sentAt: 200, receivedAt: 200, remoteId: '102', uid: 102, messageId: '<m2@example.com>' })
    clock = 1_800_000_000_000
    svc = new PendingOpsService(db, write, { now: () => clock })
  })

  it('updates local flags immediately and enqueues a server op', () => {
    const opId = svc.setSeen('a1', 'm1', true)
    expect(JSON.parse((db.prepare('SELECT flags FROM messages WHERE id = ?').get('m1') as { flags: string }).flags).seen).toBe(true)
    const op = db.prepare('SELECT op_type, payload_json, status, attempts FROM pending_ops WHERE id = ?').get(opId)
    // 入队时同时记录源目录位置，供回写时定位（移动/删除会改变本地目录与 UID）
    expect(op).toEqual({
      op_type: 'seen',
      payload_json: JSON.stringify({ seen: true, sourceUid: 101, sourceFolderRemotePath: 'INBOX' }),
      status: 'pending',
      attempts: 0,
    })
  })

  it('moves locally, deletes locally into trash and records matching ops', () => {
    svc.move('a1', 'm1', 'ftrash')
    expect((db.prepare('SELECT folder_id FROM messages WHERE id = ?').get('m1') as { folder_id: string }).folder_id).toBe('ftrash')

    svc.remove('a1', 'm2', 'ftrash')
    const deleted = db.prepare('SELECT folder_id, flags FROM messages WHERE id = ?').get('m2') as { folder_id: string; flags: string }
    expect(deleted.folder_id).toBe('ftrash')
    expect(JSON.parse(deleted.flags).deleted).toBe(true)
    expect((db.prepare('SELECT COUNT(*) AS c FROM pending_ops').get() as { c: number }).c).toBe(2)
  })

  it('deletes succeeded ops and reports counts', async () => {
    svc.setSeen('a1', 'm1', true)
    svc.setFlagged('a1', 'm1', true)
    const adapter = fakeAdapter()
    const result = await svc.flush('a1', adapter)
    expect(result).toMatchObject({ processed: 2, failed: 0, remaining: 0, failedTotal: 0, rejected: [] })
    const target = adapter.markSeen.mock.calls[0][0] as RemoteOpTarget
    expect(target).toMatchObject({ localMessageId: 'm1', remoteId: '101', uid: 101, folderRemotePath: 'INBOX' })
    expect(adapter.markSeen).toHaveBeenCalledWith(expect.anything(), true)
    expect(adapter.markFlagged).toHaveBeenCalledWith(expect.anything(), true)
    expect(db.prepare('SELECT COUNT(*) AS c FROM pending_ops').get()).toEqual({ c: 0 })
  })

  it('skips enqueue for messages without server identity and still applies locally', () => {
    db.prepare("INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t2','a1','本地草稿',1,1)").run()
    write.upsertMessage({ id: 'local1', accountId: 'a1', folderId: 'f1', threadId: 't2', subject: '本地草稿', bodyText: '正文', attachmentNames: [], sentAt: 300, receivedAt: 300 })

    const opId = svc.setSeen('a1', 'local1', true)
    expect(opId).toBe(0)
    expect(db.prepare('SELECT COUNT(*) AS c FROM pending_ops').get()).toEqual({ c: 0 })
    expect(JSON.parse((db.prepare('SELECT flags FROM messages WHERE id = ?').get('local1') as { flags: string }).flags).seen).toBe(true)
  })

  it('marks server-side missing messages as permanent failures with reason', async () => {
    svc.setSeen('a1', 'm1', true)
    const adapter = fakeAdapter({ markSeen: vi.fn(async () => { throw err('UID 101 not found') }) })
    const result = await svc.flush('a1', adapter)

    expect(result).toMatchObject({ processed: 0, failed: 1, remaining: 0, failedTotal: 1 })
    expect(result.rejected).toEqual([
      { opId: expect.any(Number), opType: 'seen', messageId: 'm1', reason: 'UID 101 not found' },
    ])
    const row = db.prepare('SELECT status, attempts, error_category, last_error FROM pending_ops').get() as { status: string; attempts: number; error_category: string; last_error: string }
    expect(row).toMatchObject({ status: 'failed', attempts: 5, error_category: 'invalid_target' })
    expect(row.last_error).toContain('not found')
    // 永久失败不再被自动重试
    expect((await svc.flush('a1', adapter)).failed).toBe(0)
    expect(adapter.markSeen).toHaveBeenCalledTimes(1)
  })

  it('retries only network failures when reconnecting', async () => {
    svc = new PendingOpsService(db, write, { now: () => clock, maxAttempts: 1 })
    svc.setSeen('a1', 'm1', true)
    svc.setFlagged('a1', 'm2', true)
    const adapter = fakeAdapter({
      markSeen: vi.fn(async () => { throw err('UID 101 not found') }),
      markFlagged: vi.fn(async () => { throw err('read ECONNRESET', { code: 'ECONNRESET' }) }),
    })
    await svc.flush('a1', adapter)
    expect(db.prepare("SELECT COUNT(*) AS c FROM pending_ops WHERE status = 'failed'").get()).toEqual({ c: 2 })

    expect(svc.retryNetworkFailures('a1')).toBe(1)
    const rows = db.prepare('SELECT op_type, status FROM pending_ops ORDER BY id ASC').all()
    expect(rows).toEqual([
      { op_type: 'seen', status: 'failed' },
      { op_type: 'flagged', status: 'pending' },
    ])
  })

  it('keeps failed op, increments attempts/next_attempt_at and reschedules the rest when offline', async () => {
    svc.setSeen('a1', 'm1', true)
    svc.setFlagged('a1', 'm2', true)
    const adapter = fakeAdapter({ markSeen: vi.fn(async () => { throw err('read ECONNRESET', { code: 'ECONNRESET' }) }) })
    const result = await svc.flush('a1', adapter)
    expect(result).toMatchObject({ processed: 0, failed: 1, remaining: 2 })
    expect(adapter.markSeen).toHaveBeenCalledTimes(1)
    expect(adapter.markFlagged).not.toHaveBeenCalled()

    const rows = db.prepare('SELECT op_type, attempts, next_attempt_at, last_error FROM pending_ops ORDER BY id ASC').all() as Array<{ op_type: string; attempts: number; next_attempt_at: number; last_error: string }>
    expect(rows[0]).toMatchObject({ op_type: 'seen', attempts: 1, next_attempt_at: clock + 5_000 })
    expect(rows[1]).toMatchObject({ op_type: 'flagged', attempts: 0, next_attempt_at: clock + 5_000 })
    expect(rows[0].last_error).toContain('ECONNRESET')
    expect((await svc.flush('a1', adapter)).processed).toBe(0)
  })

  it('marks op failed after max attempts and stops retrying it', async () => {
    svc = new PendingOpsService(db, write, { now: () => clock, maxAttempts: 2 })
    svc.setSeen('a1', 'm1', true)
    const adapter = fakeAdapter({ markSeen: vi.fn(async () => { throw err('read ECONNRESET', { code: 'ECONNRESET' }) }) })
    await svc.flush('a1', adapter)
    clock += 5_000
    await svc.flush('a1', adapter)
    const row = db.prepare('SELECT status, attempts, last_error FROM pending_ops').get() as { status: string; attempts: number; last_error: string }
    expect(row).toMatchObject({ status: 'failed', attempts: 2 })
    expect(row.last_error).toContain('ECONNRESET')
    expect((await svc.flush('a1', adapter)).processed).toBe(0)
    expect(adapter.markSeen).toHaveBeenCalledTimes(2)
  })

  it('throws AuthExpiredError after three auth failures', async () => {
    svc.setSeen('a1', 'm1', true)
    svc.setFlagged('a1', 'm1', true)
    svc.setSeen('a1', 'm2', true)
    const adapter = fakeAdapter({ markSeen: vi.fn(async () => { throw err('AUTHENTICATIONFAILED', { code: 'EAUTH' }) }), markFlagged: vi.fn(async () => { throw err('AUTHENTICATIONFAILED', { code: 'EAUTH' }) }) })
    await expect(svc.flush('a1', adapter)).rejects.toBeInstanceOf(AuthExpiredError)
    const row = db.prepare("SELECT COUNT(*) AS c FROM pending_ops WHERE error_category = 'auth_failed'").get() as { c: number }
    expect(row.c).toBe(3)
  })
})
