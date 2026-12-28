import Database from 'better-sqlite3'
import { beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { SyncService } from '../../src/main/services/sync/SyncService'
import type { MessageFlags, RemoteEnvelope, RemoteFolder } from '../../src/main/adapters/imap/ImapAdapter'
import type { SyncAdapterLike } from '../../src/main/services/sync/SyncService'

const now = 1_800_000_000_000
const inbox: RemoteFolder = { path: 'INBOX', name: '收件箱', role: 'inbox', delimiter: '/' }
const archive: RemoteFolder = { path: 'Archive', name: '归档', role: 'archive', delimiter: '/' }

function flags(patch: Partial<MessageFlags> = {}): MessageFlags {
  return { seen: false, flagged: false, answered: false, draft: false, deleted: false, forwarded: false, ...patch }
}

function envelope(uid: number, subject: string, messageId: string, patch: Partial<RemoteEnvelope> = {}): RemoteEnvelope {
  return {
    uid,
    messageId,
    subject,
    from: [{ name: '王敏', email: 'wang@example.com' }],
    to: [{ name: '我', email: 'me@example.com' }],
    cc: [],
    sentAt: now - 3_600_000 + uid * 1000,
    receivedAt: now - 3_600_000 + uid * 1000,
    size: 1024,
    flags: flags(),
    attachmentNames: [],
    ...patch,
  }
}

interface FolderState {
  folder: RemoteFolder
  uidValidity: number
  envelopes: RemoteEnvelope[]
}

interface AdapterState {
  inbox: FolderState
  archive: FolderState
  fetchFlagCalls: Array<{ folder: string; uids: number[] }>
  searchCalls: Array<{ folder: string; messageId: string }>
  searchOverrides: Record<string, number[]>
}

function createAdapter(state: AdapterState): SyncAdapterLike {
  const folderState = (path: string): FolderState => {
    if (path === inbox.path) return state.inbox
    if (path === archive.path) return state.archive
    throw new Error(`未知目录：${path}`)
  }
  return {
    listFolders: async () => [state.inbox.folder, state.archive.folder],
    openFolder: async (path) => {
      const target = folderState(path)
      const maxUid = target.envelopes.reduce((max, item) => Math.max(max, item.uid), 0)
      return {
        uidValidity: target.uidValidity,
        uidNext: maxUid + 1,
        exists: target.envelopes.length,
        unseen: target.envelopes.filter((item) => !item.flags.seen).length,
      }
    },
    fetchRecent: async (path, limit) => folderState(path).envelopes.slice(-limit),
    fetchSinceUid: async (path, fromUid) => folderState(path).envelopes.filter((item) => item.uid >= fromUid),
    fetchFlagStates: async (path, uids) => {
      state.fetchFlagCalls.push({ folder: path, uids: [...uids] })
      const target = new Set(uids)
      const result = new Map<number, MessageFlags>()
      for (const item of folderState(path).envelopes) {
        if (target.has(item.uid)) result.set(item.uid, item.flags)
      }
      return result
    },
    searchMessageId: async (path, messageId) => {
      state.searchCalls.push({ folder: path, messageId })
      const overrideKey = `${path}|${messageId}`
      if (Object.prototype.hasOwnProperty.call(state.searchOverrides, overrideKey)) {
        return state.searchOverrides[overrideKey]
      }
      return folderState(path).envelopes.filter((item) => item.messageId === messageId).map((item) => item.uid)
    },
  }
}

function baseState(): AdapterState {
  return {
    inbox: {
      folder: inbox,
      uidValidity: 100,
      envelopes: [
        envelope(1, '报价单', '<m1@example.com>'),
        envelope(2, '交付计划', '<m2@example.com>'),
        envelope(3, '项目周报', '<m3@example.com>'),
        envelope(4, '合同评审', '<m4@example.com>', { flags: flags({ flagged: true }) }),
      ],
    },
    archive: { folder: archive, uidValidity: 50, envelopes: [] },
    fetchFlagCalls: [],
    searchCalls: [],
    searchOverrides: {},
  }
}

describe('远端增量对账', () => {
  let db: Database.Database
  let write: MailWriteService

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(db, migrations)
    db.prepare("INSERT INTO accounts(id, type, email, auth_type, status, created_at, updated_at) VALUES ('a1','imap','u@example.com','password','offline',1,1)").run()
    write = new MailWriteService(db)
  })

  const service = () => new SyncService(db, write, { now: () => now, sleep: async () => {} })
  const message = (messageId: string) =>
    db.prepare('SELECT id, folder_id, uid, flags, thread_id FROM messages WHERE message_id = ?').get(messageId) as
      | { id: string; folder_id: string; uid: number; flags: string; thread_id: string }
      | undefined
  const folderByPath = (path: string) =>
    db.prepare('SELECT id, total_count, unread_count, last_uid FROM folders WHERE account_id = ? AND remote_path = ?').get('a1', path) as
      | { id: string; total_count: number; unread_count: number; last_uid: number }
      | undefined

  it('同步远端 flags 变更，按 Message-ID 迁移被移动邮件，并移除已不存在的邮件', async () => {
    const state = baseState()
    await service().syncAccount('a1', createAdapter(state))
    const originalMoveId = message('<m2@example.com>')?.id
    expect(originalMoveId).toBeTruthy()

    // 第二次同步：m1 在其它客户端被标为已读并加星；m2 被移动到 Archive；m3 被永久删除；m4 的星标在远端被取消。
    state.inbox.envelopes = [
      envelope(1, '报价单', '<m1@example.com>', { flags: flags({ seen: true, flagged: true }) }),
      envelope(4, '合同评审', '<m4@example.com>'),
    ]
    state.archive.envelopes = [envelope(9, '交付计划', '<m2@example.com>')]

    const results = await service().syncAccount('a1', createAdapter(state))
    const inboxResult = results.find((item) => item.path === 'INBOX')
    expect(inboxResult).toMatchObject({ remoteMoved: 1, remoteRemoved: 1, reconciled: 2 })

    const root = message('<m1@example.com>')
    expect(root?.flags && JSON.parse(root.flags)).toMatchObject({ seen: true, flagged: true })
    const moved = message('<m2@example.com>')
    expect(moved).toMatchObject({ id: originalMoveId, uid: 9, folder_id: folderByPath('Archive')?.id })
    expect(JSON.parse(moved?.flags ?? '{}').flagged).toBe(false)
    expect(message('<m3@example.com>')).toBeUndefined()
    expect(JSON.parse(message('<m4@example.com>')?.flags ?? '{}').flagged).toBe(false)
    expect(folderByPath('INBOX')).toMatchObject({ total_count: 2 })
    expect(folderByPath('Archive')).toMatchObject({ total_count: 1 })
    expect((db.prepare('SELECT COUNT(*) AS c FROM messages').get() as { c: number }).c).toBe(3)
  })

  it('存在待回写操作时保留本地意图，不用远端旧状态覆盖或删除邮件', async () => {
    const state = baseState()
    state.inbox.envelopes = state.inbox.envelopes.slice(0, 2)
    state.inbox.envelopes[1] = envelope(2, '交付计划', '<m2@example.com>')
    await service().syncAccount('a1', createAdapter(state))
    const first = message('<m1@example.com>')
    const second = message('<m2@example.com>')
    if (!first || !second) throw new Error('seed failed')
    write.updateFlags(first.id, { seen: true })
    db.prepare(
      "INSERT INTO pending_ops(account_id, message_id, op_type, payload_json, status, created_at, updated_at) VALUES ('a1', ?, 'seen', '{\"seen\":true}', 'pending', 1, 1)",
    ).run(first.id)
    db.prepare(
      "INSERT INTO pending_ops(account_id, message_id, op_type, payload_json, status, created_at, updated_at) VALUES ('a1', ?, 'moved', '{\"folderId\":\"other\"}', 'pending', 1, 1)",
    ).run(second.id)
    // 远端删除第二封（本地待移动回写尚未完成），第一封远端仍为未读。
    state.inbox.envelopes = [envelope(1, '报价单', '<m1@example.com>')]
    state.fetchFlagCalls = []
    state.searchCalls = []

    await service().syncAccount('a1', createAdapter(state))

    expect(message('<m1@example.com>')?.flags && JSON.parse(message('<m1@example.com>')!.flags).seen).toBe(true)
    expect(message('<m2@example.com>')).toMatchObject({ id: second.id, folder_id: first.folder_id })
    // 仅非 pending 的行进入 flag 对账；pending 邮件既不覆盖 flags 也不触发删除/移动搜索。
    expect(state.fetchFlagCalls.flatMap((call) => call.uids)).toEqual([])
    expect(state.searchCalls).toEqual([])
  })

  it('UIDVALIDITY 变化时跳过快照对账，交由 resync 路径处理旧 UID', async () => {
    const state = baseState()
    state.inbox.envelopes = state.inbox.envelopes.slice(0, 1)
    await service().syncAccount('a1', createAdapter(state))
    state.inbox.uidValidity = 200
    state.inbox.envelopes = []
    state.fetchFlagCalls = []
    state.searchCalls = []

    const results = await service().syncAccount('a1', createAdapter(state))

    const inboxResult = results.find((item) => item.path === 'INBOX')
    expect(inboxResult).toMatchObject({ resynced: true, deleted: 1 })
    expect(inboxResult?.remoteMoved).toBeUndefined()
    expect(inboxResult?.remoteRemoved).toBeUndefined()
    expect(state.fetchFlagCalls).toEqual([])
    expect(state.searchCalls).toEqual([{ folder: 'INBOX', messageId: '<m1@example.com>' }])
    const row = db.prepare("SELECT flags, uid FROM messages WHERE message_id = '<m1@example.com>'").get() as {
      flags: string
      uid: number | null
    }
    expect(JSON.parse(row.flags).deleted).toBe(true)
    expect(row.uid).toBeNull()
  })

  it('UIDVALIDITY 变化时按 Message-ID 迁移旧 UID，仅对服务器上找不到的邮件解除绑定', async () => {
    const state = baseState()
    await service().syncAccount('a1', createAdapter(state))
    state.inbox.uidValidity = 200
    state.inbox.envelopes = [
      envelope(10, '报价单', '<m1@example.com>'),
      envelope(11, '新邮件', '<new@example.com>'),
    ]
    // m2 不在最近窗口里，但在服务器同一目录中仍存在；m3/m4 已不存在。
    state.searchOverrides = { 'INBOX|<m2@example.com>': [9] }
    state.fetchFlagCalls = []
    state.searchCalls = []

    const results = await service().syncAccount('a1', createAdapter(state))

    expect(results.find((item) => item.path === 'INBOX')).toMatchObject({ resynced: true, deleted: 2 })
    expect(state.fetchFlagCalls).toEqual([])
    expect(state.searchCalls.map((call) => call.messageId).sort()).toEqual([
      '<m2@example.com>',
      '<m3@example.com>',
      '<m4@example.com>',
    ])
    expect(message('<m1@example.com>')?.uid).toBe(10)
    expect(message('<m2@example.com>')?.uid).toBe(9)
    expect(message('<new@example.com>')?.uid).toBe(11)
    expect((db.prepare("SELECT COUNT(*) AS c FROM messages WHERE message_id = '<m1@example.com>'").get() as { c: number }).c).toBe(1)
    for (const messageId of ['<m3@example.com>', '<m4@example.com>']) {
      const row = message(messageId)
      expect(row?.uid).toBeNull()
      expect(JSON.parse(row?.flags ?? '{}').deleted).toBe(true)
    }
    expect((db.prepare('SELECT COUNT(*) AS c FROM messages').get() as { c: number }).c).toBe(5)
  })
})
