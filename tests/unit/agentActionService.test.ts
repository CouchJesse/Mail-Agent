import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { QueryService } from '../../src/main/services/data-access/QueryService'
import { PendingOpsService } from '../../src/main/services/sync/PendingOpsService'
import { MailOpsService } from '../../src/main/services/agent/MailOpsService'
import { AgentActionError, AgentActionService } from '../../src/main/services/agent/AgentActionService'

let db: Database.Database
let write: MailWriteService
let pending: PendingOpsService
let ops: MailOpsService
let actions: AgentActionService
const now = new Date(2026, 11, 22, 12, 0, 0, 0).getTime()
let clock = now
const scope = { accountIds: ['a1'] }
const SEED_UID_BASE = 900
let seedCounter = 1

function addMessage(id: string, subject: string, options: { accountId?: string; folderId?: string } = {}): void {
  const accountId = options.accountId ?? 'a1'
  const threadId = `t-${id}`
  if (!db.prepare('SELECT id FROM message_threads WHERE id = ?').get(threadId)) {
    db.prepare('INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES (?, ?, ?, 1, 1)').run(threadId, accountId, subject)
  }
  const sentAt = clock - 3_600_000
  write.upsertMessage({
    id,
    accountId,
    folderId: options.folderId ?? 'f1',
    threadId,
    subject,
    bodyText: '正文',
    attachmentNames: [],
    sentAt,
    receivedAt: sentAt,
    from: [{ name: '王敏', email: 'wang@client.cn' }],
    to: [{ name: '我', email: 'me@example.com' }],
    // 已同步的 IMAP 邮件具备服务端身份，才能产生云端回写队列
    remoteId: String(SEED_UID_BASE + seedCounter),
    uid: SEED_UID_BASE + seedCounter,
  })
  seedCounter += 1
  db.prepare('UPDATE messages SET body_loaded = 1 WHERE id = ?').run(id)
}

beforeEach(() => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  clock = now
  write = new MailWriteService(db)
  pending = new PendingOpsService(db, write, { now: () => clock })
  ops = new MailOpsService(db, write, { pending, now: () => clock })
  const query = new QueryService(db, { now: () => clock })
  actions = new AgentActionService(db, query, ops, { now: () => clock })
  db.prepare("INSERT INTO accounts(id, type, email, display_name, auth_type, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','我','password','online',1,1)").run()
  db.prepare("INSERT INTO accounts(id, type, email, display_name, auth_type, status, created_at, updated_at) VALUES ('a2','imap','work@company.cn','工作','password','online',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f1','a1','INBOX','收件箱','inbox',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f-archive','a1','Archive','归档','archive',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f-trash','a1','Trash','已删除','trash',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f2','a2','INBOX','收件箱','inbox',1,1)").run()
  db.prepare("INSERT INTO labels(id, name, color, source, created_at) VALUES ('l1','客户','#f00','user',1)").run()
})

afterEach(() => db.close())

describe('提案生成与校验', () => {
  it('apply_label 生成 proposed 提案、预览前 5 封、账号、风险提示与 10 分钟过期', () => {
    for (let i = 0; i < 6; i += 1) addMessage(`m${i}`, `邮件 ${i}`)
    const action = actions.propose({
      sessionId: 's1',
      messageId: 'am1',
      actionType: 'apply_label',
      target: { messageIds: ['m0', 'm1', 'm2', 'm3', 'm4', 'm5'], labelName: '新客户' },
      scope,
    })
    expect(action.status).toBe('proposed')
    expect(action.affectedCount).toBe(6)
    expect(action.preview).toHaveLength(5)
    expect(action.accounts).toEqual([{ id: 'a1', email: 'me@example.com', displayName: '我' }])
    expect(action.expiresAt).toBe(clock + 10 * 60 * 1000)
    expect(action.riskHint).toContain('标签')
    expect(actions.list({ sessionId: 's1' })).toHaveLength(1)
    expect(actions.get(action.id).id).toBe(action.id)
  })

  it('拒绝禁用动作、未允许动作、超过 200 封与范围外目标', () => {
    for (let i = 0; i < 201; i += 1) addMessage(`m${i}`, `邮件 ${i}`)
    expect(() =>
      actions.propose({ actionType: 'send_email' as never, target: { messageIds: ['m0'] }, scope }),
    ).toThrowError(AgentActionError)
    try {
      actions.propose({ actionType: 'send_email' as never, target: { messageIds: ['m0'] }, scope })
    } catch (error) {
      expect((error as AgentActionError).code).toBe('FORBIDDEN_ACTION')
    }
    try {
      actions.propose({
        actionType: 'apply_label',
        target: { messageIds: Array.from({ length: 201 }, (_, i) => `m${i}`), labelName: '客户' },
        scope,
      })
    } catch (error) {
      expect((error as AgentActionError).code).toBe('TOO_MANY_TARGETS')
    }
    addMessage('m-other', '另一个账号', { accountId: 'a2', folderId: 'f2' })
    try {
      actions.propose({ actionType: 'move_messages', target: { messageIds: ['m-other'], folderId: 'f-archive' }, scope })
    } catch (error) {
      expect((error as AgentActionError).code).toBe('OUT_OF_SCOPE')
    }
    expect(db.prepare('SELECT COUNT(*) AS c FROM agent_actions').get()).toEqual({ c: 0 })
  })

  it('取消不产生任何邮件修改，过期后确认被拒绝并置 expired', () => {
    addMessage('m1', '需要处理')
    const cancelled = actions.propose({ actionType: 'move_messages', target: { messageIds: ['m1'], folderId: 'f-archive' }, scope })
    actions.cancel(cancelled.id)
    expect(actions.get(cancelled.id).status).toBe('cancelled')
    expect((db.prepare('SELECT folder_id FROM messages WHERE id = ?').get('m1') as { folder_id: string }).folder_id).toBe('f1')
    const expired = actions.propose({ actionType: 'move_messages', target: { messageIds: ['m1'], folderId: 'f-archive' }, scope })
    clock += 10 * 60 * 1000 + 1
    try {
      actions.confirm(expired.id)
      throw new Error('should fail')
    } catch (error) {
      expect(error).toBeInstanceOf(AgentActionError)
      expect((error as AgentActionError).code).toBe('ACTION_EXPIRED')
    }
    expect(actions.get(expired.id).status).toBe('expired')
    expect((db.prepare('SELECT folder_id FROM messages WHERE id = ?').get('m1') as { folder_id: string }).folder_id).toBe('f1')
  })
})

describe('确认执行与重试', () => {
  it('apply_label 新建标签并写 message_labels，不覆盖其他来源标签', () => {
    addMessage('m1', '邮件一')
    addMessage('m2', '邮件二')
    const action = actions.propose({ actionType: 'apply_label', target: { messageIds: ['m1', 'm2'], labelName: '重点客户' }, scope })
    const done = actions.confirm(action.id)
    expect(done.status).toBe('executed')
    expect(done.result).toEqual({ successCount: 2, failedCount: 0, failures: [] })
    const label = db.prepare("SELECT id, source FROM labels WHERE name = '重点客户'").get() as { id: string; source: string }
    expect(label).toBeTruthy()
    const rows = db.prepare('SELECT message_id, source FROM message_labels WHERE label_id = ? ORDER BY message_id').all(label.id) as Array<{ message_id: string; source: string }>
    expect(rows).toEqual([
      { message_id: 'm1', source: 'user' },
      { message_id: 'm2', source: 'user' },
    ])
    const remove = actions.propose({ actionType: 'remove_label', target: { messageIds: ['m1'], labelName: '重点客户' }, scope })
    expect(actions.confirm(remove.id).status).toBe('executed')
    expect(db.prepare('SELECT COUNT(*) AS c FROM message_labels WHERE label_id = ?').get(label.id)).toEqual({ c: 1 })
  })

  it('move / mark / delete_to_trash 走 MailWriteService 与 PendingOpsService 并记录变更日志', () => {
    addMessage('m1', '移动')
    addMessage('m2', '星标')
    const move = actions.propose({ actionType: 'move_messages', target: { messageIds: ['m1'], folderId: 'f-archive' }, scope })
    actions.confirm(move.id)
    expect((db.prepare('SELECT folder_id FROM messages WHERE id = ?').get('m1') as { folder_id: string }).folder_id).toBe('f-archive')
    const mark = actions.propose({ actionType: 'mark_messages', target: { messageIds: ['m2'], flag: 'flagged' }, scope })
    actions.confirm(mark.id)
    const flags = JSON.parse((db.prepare('SELECT flags FROM messages WHERE id = ?').get('m2') as { flags: string }).flags) as Record<string, boolean>
    expect(flags.flagged).toBe(true)
    const remove = actions.propose({ actionType: 'delete_to_trash', target: { messageIds: ['m2'] }, scope })
    const done = actions.confirm(remove.id)
    expect(done.status).toBe('executed')
    const row = db.prepare('SELECT folder_id, flags FROM messages WHERE id = ?').get('m2') as { folder_id: string; flags: string }
    expect(row.folder_id).toBe('f-trash')
    expect(JSON.parse(row.flags).deleted).toBe(true)
    const opsRows = db.prepare('SELECT op_type, message_id FROM pending_ops ORDER BY id ASC').all() as Array<{ op_type: string; message_id: string }>
    expect(opsRows.map((item) => item.op_type)).toEqual(['moved', 'flagged', 'deleted'])
    const logCount = (db.prepare("SELECT COUNT(*) AS c FROM data_change_log WHERE change_type IN ('move','flags','upsert')").get() as { c: number }).c
    expect(logCount).toBeGreaterThanOrEqual(6)
  })

  it('create_todo 写本地 todos 且不修改邮件', () => {
    addMessage('m1', '待办来源')
    const action = actions.propose({
      actionType: 'create_todo',
      target: { messageIds: ['m1'], todo: { title: '回复报价', dueAt: clock + 86_400_000, priority: 'high', note: '客户等回复' } },
      scope,
    })
    const done = actions.confirm(action.id)
    expect(done.status).toBe('executed')
    const todo = db.prepare("SELECT title, due_at, priority, status, source_message_id, created_by FROM todos WHERE title = '回复报价'").get() as Record<string, unknown>
    expect(todo).toMatchObject({ title: '回复报价', due_at: clock + 86_400_000, priority: 'high', status: 'open', source_message_id: 'm1', created_by: 'agent' })
  })

  it('部分失败返回 partial_failed 与失败明细，retryFailed 仅重试失败目标', () => {
    addMessage('m1', '正常邮件')
    addMessage('m2', '已删除邮件')
    // m2 预先不存在于数据库中：通过直接伪造 action 目标制造部分失败
    const action = actions.propose({ actionType: 'move_messages', target: { messageIds: ['m1', 'm2'], folderId: 'f-archive' }, scope })
    db.prepare('DELETE FROM pending_ops WHERE message_id = ?').run('m2')
    db.prepare('DELETE FROM messages WHERE id = ?').run('m2')
    const partial = actions.confirm(action.id)
    expect(partial.status).toBe('partial_failed')
    expect(partial.result?.successCount).toBe(1)
    expect(partial.result?.failedCount).toBe(1)
    expect(partial.result?.failures[0].messageId).toBe('m2')
    // 重新补回邮件后重试
    addMessage('m2', '补回邮件')
    const retried = actions.retryFailed(action.id)
    expect(retried.status).toBe('executed')
    expect(retried.result?.successCount).toBe(2)
    expect(retried.result?.failedCount).toBe(0)
  })
})
