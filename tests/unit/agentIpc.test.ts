import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { VaultService, type CryptoProvider } from '../../src/main/security/vault'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'
import type { AgentEvent } from '../../src/shared/agentContracts'

const fakeCrypto: CryptoProvider = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
  decrypt: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
}

const clock = new Date(2026, 11, 22, 12, 0, 0, 0).getTime()
const DAY = 24 * 60 * 60 * 1000

let db: Database.Database
let write: MailWriteService
let events: AgentEvent[]
let handlers: ReturnType<typeof createIpcHandlers>

function addMessage(id: string, subject: string, body: string, options: { sentAt?: number; threadId?: string; from?: { name: string; email: string } } = {}): void {
  const threadId = options.threadId ?? `t-${id}`
  if (!db.prepare('SELECT id FROM message_threads WHERE id = ?').get(threadId)) {
    db.prepare('INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES (?, ?, ?, 1, 1)').run(threadId, 'a1', subject)
  }
  const sentAt = options.sentAt ?? clock - 3_600_000
  write.upsertMessage({
    id,
    accountId: 'a1',
    folderId: 'f1',
    threadId,
    subject,
    bodyText: body,
    attachmentNames: [],
    sentAt,
    receivedAt: sentAt,
    from: [options.from ?? { name: '王敏', email: 'wang@client.cn' }],
    to: [{ name: '我', email: 'me@example.com' }],
  })
  db.prepare('UPDATE messages SET body_loaded = 1 WHERE id = ?').run(id)
  db.prepare('UPDATE message_threads SET last_message_at = ?, message_count = (SELECT COUNT(*) FROM messages WHERE thread_id = ?) WHERE id = ?').run(
    sentAt,
    threadId,
    threadId,
  )
}

beforeEach(() => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  write = new MailWriteService(db)
  events = []
  db.prepare("INSERT INTO accounts(id, type, email, display_name, auth_type, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','我','password','online',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1','a1','收件箱','inbox',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('ftrash','a1','已删除','trash',1,1)").run()
  handlers = createIpcHandlers(db, {
    vault: new VaultService(db, fakeCrypto),
    write,
    now: () => clock,
    emitAgentEvent: (event) => events.push(event),
  })
})

afterEach(() => {
  db.close()
})

const scope = { accountIds: ['a1'], from: clock - 30 * DAY, to: clock }

describe('Agent / 洞察 / 聚合 / 报告 IPC', () => {
  it('会话创建、列表、更新、读取、清空与删除走真实运行时', async () => {
    const initial = await handlers['agent:sessions']({})
    expect(initial.ok).toBe(true)
    if (!initial.ok) return
    expect(initial.sessions).toEqual([])

    const sent = await handlers['agent:send']({ text: '你好，请总结今天的邮件', scope })
    expect(sent.ok).toBe(true)
    if (!sent.ok) return
    expect(sent.sessionId).toMatch(/^ses_/)
    expect(sent.assistantMessageId).toMatch(/^msg_/)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(events.some((event) => event.type === 'error' && event.code === 'NO_AI_CONFIG')).toBe(true)

    const list = await handlers['agent:sessions']({})
    expect(list.ok && list.sessions.map((session) => session.id)).toContain(sent.sessionId)

    const renamed = await handlers['agent:session:update']({ sessionId: sent.sessionId, title: '今日邮件总结', pinned: true })
    expect(renamed.ok).toBe(true)
    if (renamed.ok) {
      expect(renamed.session.title).toBe('今日邮件总结')
      expect(renamed.session.pinned).toBe(true)
    }

    const detail = await handlers['agent:session:get']({ sessionId: sent.sessionId })
    expect(detail.ok).toBe(true)
    if (detail.ok) {
      expect(detail.session.id).toBe(sent.sessionId)
      expect(detail.messages.length).toBeGreaterThanOrEqual(2)
      expect(Array.isArray(detail.actions)).toBe(true)
      expect(Array.isArray(detail.insights)).toBe(true)
    }

    const missing = await handlers['agent:session:get']({ sessionId: 'missing' })
    expect(missing).toMatchObject({ ok: false, code: 'NOT_FOUND' })

    const cleared = await handlers['agent:sessions:clear']({})
    expect(cleared.ok && cleared.cleared).toBe(1)
    const after = await handlers['agent:sessions']({})
    expect(after.ok && after.sessions).toEqual([])
  })

  it('洞察列表与动作通过 IPC 返回规则洞察和反馈结果', async () => {
    addMessage('m1', '报价单 12 月', '总价 120000 元，待确认付款方式。', { sentAt: clock - 3_600_000 })
    addMessage('m2', '待回复客户', '请尽快回复是否接受报价。', { sentAt: clock - 2 * 3_600_000 })
    const generated = await handlers['aggregate:query']({ dimension: 'insight', scope, includeModel: false })
    expect(generated.ok).toBe(true)
    const listed = await handlers['insights:list']({ scope })
    expect(listed.ok).toBe(true)
    if (!listed.ok) return
    expect(listed.insights.length).toBeGreaterThan(0)
    const target = listed.insights[0]
    const action = await handlers['insights:action']({ insightId: target.id, action: 'rule_draft' })
    expect(action.ok).toBe(true)
    if (action.ok) {
      expect(action.action).toBe('rule_draft')
      expect(action.ruleDraft?.enabled).toBe(false)
    }
    const ignored = await handlers['insights:action']({ insightId: target.id, action: 'ignore' })
    expect(ignored.ok).toBe(true)
    if (ignored.ok) expect(ignored.insight.status).toBe('ignored')
    const missing = await handlers['insights:action']({ insightId: 'missing', action: 'useful' })
    expect(missing).toMatchObject({ ok: false, code: 'NOT_FOUND' })
  })

  it('聚合查询、导出与事件改名/移入移出/合并/删除通过 IPC 生效', async () => {
    addMessage('m1', '报价单 12 月', '报价明细请查收。', { sentAt: clock - 3_600_000 })
    addMessage('m2', '报价单 补充', '补充报价有效期。', { threadId: 't-m1', sentAt: clock - 4 * 3_600_000 })
    addMessage('m3', '合同评审', '合同条款待确认。', { sentAt: clock - 5 * 3_600_000 })

    const query = await handlers['aggregate:query']({ dimension: 'event', scope, includeModel: false })
    expect(query.ok).toBe(true)
    if (!query.ok) return
    expect(query.topics?.length).toBeGreaterThanOrEqual(2)
    const quote = query.topics!.find((topic) => topic.threads.some((thread) => thread.threadId === 't-m1'))!
    const other = query.topics!.find((topic) => topic.threads.some((thread) => thread.threadId === 't-m3'))!

    const exportResult = await handlers['aggregate:export']({ result: query })
    expect(exportResult.ok).toBe(true)
    if (exportResult.ok) {
      expect(exportResult.filename).toMatch(/^聚合_\d{8}\.md$/)
      expect(exportResult.markdown).toContain('# 事件聚合')
    }

    const renamed = await handlers['aggregate:topic:rename']({ topicId: quote.id, title: '年度报价事件' })
    expect(renamed.ok && renamed.topic.title).toBe('年度报价事件')

    const moved = await handlers['aggregate:topic:move']({ topicId: quote.id, threadId: 't-m3', action: 'add' })
    expect(moved.ok).toBe(true)
    if (moved.ok) {
      expect(moved.topic.threads.map((thread) => thread.threadId)).toEqual(expect.arrayContaining(['t-m1', 't-m3']))
    }
    const movedOut = await handlers['aggregate:topic:move']({ topicId: quote.id, threadId: 't-m3', action: 'remove' })
    expect(movedOut.ok).toBe(true)
    if (movedOut.ok) {
      expect(movedOut.topic.threads.map((thread) => thread.threadId)).not.toContain('t-m3')
    }

    const created = await handlers['aggregate:topic:create']({ title: '独立事件', threadId: 't-m3' })
    expect(created.ok).toBe(true)
    if (!created.ok) return
    expect(created.topic.userRenamed).toBe(true)
    const merged = await handlers['aggregate:topic:merge']({ targetTopicId: quote.id, sourceTopicId: created.topic.id })
    expect(merged.ok).toBe(true)
    if (merged.ok) {
      expect(merged.topic.threads.map((thread) => thread.threadId)).toEqual(expect.arrayContaining(['t-m1', 't-m3']))
    }
    const same = await handlers['aggregate:topic:merge']({ targetTopicId: quote.id, sourceTopicId: quote.id })
    expect(same).toMatchObject({ ok: false, code: 'SAME_TOPIC' })
    const deleted = await handlers['aggregate:topic:delete']({ topicId: quote.id })
    expect(deleted.ok && deleted.deleted).toBe(true)
    expect(other).toBeTruthy()
  })

  it('报告列表/生成/删除/导出通过 IPC 返回结构化错误且不伪造内容', async () => {
    addMessage('m1', '报价单 12 月', '报价明细请查收。', { sentAt: clock - 3_600_000 })
    const empty = await handlers['reports:list']({})
    expect(empty.ok).toBe(true)
    if (empty.ok) expect(empty.data).toEqual([])

    const noAi = await handlers['reports:generate']({ type: 'daily', scope })
    expect(noAi).toMatchObject({ ok: false, code: 'NO_AI_CONFIG' })

    const missing = await handlers['reports:get']({ id: 'missing' })
    expect(missing).toMatchObject({ ok: false, code: 'NOT_FOUND' })
    const deleteMissing = await handlers['reports:delete']({ id: 'missing' })
    expect(deleteMissing.ok && deleteMissing.deleted).toBe(false)
    const badType = await handlers['reports:list']({ type: 'monthly' })
    expect(badType).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
  })
})
