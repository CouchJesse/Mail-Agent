import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { QueryService } from '../../src/main/services/data-access/QueryService'
import { ScopeError } from '../../src/main/services/data-access/ScopeGuard'
import type { SemanticSearchService } from '../../src/main/services/ai/semanticSearch'

let db: Database.Database
let write: MailWriteService
let clock: number

function localMs(year: number, month: number, day: number, hour = 10): number {
  return new Date(year, month - 1, day, hour, 0, 0, 0).getTime()
}

function addMessage(
  id: string,
  subject: string,
  body: string,
  options: {
    accountId?: string
    folderId?: string
    threadId?: string
    from?: { name: string; email: string }
    to?: Array<{ name: string; email: string }>
    sentAt?: number
    attachmentNames?: string[]
    flags?: Record<string, boolean>
  } = {},
): void {
  const accountId = options.accountId ?? 'a1'
  const folderId = options.folderId ?? 'f1'
  const threadId = options.threadId ?? `t-${id}`
  if (!db.prepare('SELECT id FROM message_threads WHERE id = ?').get(threadId)) {
    db.prepare('INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES (?, ?, ?, 1, 1)').run(
      threadId,
      accountId,
      subject,
    )
  }
  const sentAt = options.sentAt ?? clock - 3_600_000
  write.upsertMessage({
    id,
    accountId,
    folderId,
    threadId,
    subject,
    bodyText: body,
    attachmentNames: options.attachmentNames ?? [],
    sentAt,
    receivedAt: sentAt,
    from: options.from ? [options.from] : [{ name: '王敏', email: 'wangmin@client.cn' }],
    to: options.to ? options.to : [{ name: '李强', email: 'me@example.com' }],
    ...(options.flags ? { flags: options.flags } : {}),
  })
  db.prepare('UPDATE messages SET body_loaded = 1 WHERE id = ?').run(id)
  db.prepare(
    "UPDATE message_threads SET participants = ?, last_message_at = ?, message_count = (SELECT COUNT(*) FROM messages WHERE thread_id = ?) WHERE id = ?",
  ).run(JSON.stringify([options.from?.name ?? '王敏']), sentAt, threadId, threadId)
}

function attachText(messageId: string, attachmentId: string, filename: string, text: string): void {
  db.prepare(
    `INSERT INTO attachments(id, message_id, filename, content_type, size_bytes, state, text_status, created_at, updated_at)
     VALUES (?, ?, ?, 'text/plain', 100, 'local', 'done', 1, 1)`,
  ).run(attachmentId, messageId, filename)
  db.prepare(
    `INSERT INTO attachment_texts(attachment_id, message_id, status, text, text_len, text_hash, extractor, extracted_at)
     VALUES (?, ?, 'done', ?, ?, 'hash', 'test', 1)`,
  ).run(attachmentId, messageId, text, text.length)
}

function setSummary(messageId: string, summary: Record<string, unknown>): void {
  db.prepare(
    'INSERT INTO message_ai_meta(message_id, summary_json, updated_at) VALUES (?, ?, 1) ON CONFLICT(message_id) DO UPDATE SET summary_json = excluded.summary_json',
  ).run(messageId, JSON.stringify(summary))
}

beforeEach(() => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  write = new MailWriteService(db)
  clock = localMs(2026, 12, 22, 12)
  db.prepare(
    "INSERT INTO accounts(id, type, email, display_name, auth_type, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','李强','password','online',1,1)",
  ).run()
  db.prepare(
    "INSERT INTO accounts(id, type, email, display_name, auth_type, status, created_at, updated_at) VALUES ('a2','imap','work@company.cn','工作邮箱','password','online',1,1)",
  ).run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1','a1','收件箱','inbox',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f-trash','a1','已删除','trash',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f2','a2','收件箱','inbox',1,1)").run()
})

afterEach(() => {
  db.close()
})

describe('v_agent_* 视图与 DTO', () => {
  it('七个视图可查询且不暴露 body_html', () => {
    addMessage('m1', '报价单 12 月', '请查收报价', { attachmentNames: ['报价单.xlsx'] })
    attachText('m1', 'att1', '报价单.xlsx', '总价 120000 元')
    setSummary('m1', { conclusion: '客户接受 45 天账期' })
    db.prepare("INSERT INTO labels(id, name, color, source, created_at) VALUES ('l1','客户','#f00','ai',1)").run()
    db.prepare("INSERT INTO message_labels(message_id, label_id, source, created_at) VALUES ('m1','l1','ai',1)").run()
    db.prepare("INSERT INTO topics(id, title, summary, start_at, end_at, participants_json, keywords_json, user_renamed, pinned, created_at) VALUES ('tp1','报价事件','摘要',?,?, '[]', '[]', 0, 0, 1)").run(
      clock - 86_400_000,
      clock,
    )
    db.prepare("INSERT INTO topic_messages(topic_id, message_id, added_by, thread_id, created_at) VALUES ('tp1','m1','auto','t-m1',1)").run()
    db.prepare("INSERT INTO todos(id, title, due_at, priority, status, source_message_id, created_by, created_at, updated_at) VALUES ('td1','回复报价',?, 'high', 'open', 'm1', 'user', 1, 1)").run(
      clock + 86_400_000,
    )
    db.prepare(
      "INSERT INTO reports(id, type, title, scope_json, content_markdown, citations_json, insight_ids_json, source_count, status, created_at, updated_at) VALUES ('r1','weekly','周报','{}','# 周报','[{\"n\":1}]','[]', 1, 'done', 1, 1)",
    ).run()

    const views = [
      'v_agent_message_card',
      'v_agent_thread',
      'v_agent_sender_stats',
      'v_agent_topic',
      'v_agent_todo',
      'v_agent_report',
      'v_agent_attachment',
    ]
    for (const view of views) {
      const rows = db.prepare(`SELECT * FROM ${view}`).all() as Array<Record<string, unknown>>
      expect(rows.length).toBeGreaterThan(0)
      if (rows[0]) expect(rows[0]).not.toHaveProperty('body_html')
    }
    const card = db.prepare('SELECT * FROM v_agent_message_card WHERE message_id = ?').get('m1') as Record<string, unknown>
    expect(card.labels).toContain('客户')
    expect(card.attachment_count).toBe(1)
    const attachment = db.prepare('SELECT * FROM v_agent_attachment WHERE attachment_id = ?').get('att1') as Record<string, unknown>
    expect(attachment.text_len).toBe(11)
    expect(attachment.extraction_status).toBe('done')
    const report = db.prepare('SELECT * FROM v_agent_report WHERE report_id = ?').get('r1') as Record<string, unknown>
    expect(report.citation_count).toBe(1)
  })

  it('getMessageCards 映射 DTO 并拒绝 bodyHtml 与未知字段', () => {
    addMessage('m1', '报价单 12 月', '请查收报价', { attachmentNames: ['报价单.xlsx'] })
    setSummary('m1', { conclusion: '客户接受 45 天账期' })
    db.prepare("INSERT INTO labels(id, name, color, source, created_at) VALUES ('l1','客户','#f00','ai',1)").run()
    db.prepare("INSERT INTO message_labels(message_id, label_id, source, created_at) VALUES ('m1','l1','ai',1)").run()
    const query = new QueryService(db, { now: () => clock })
    const res = query.getMessageCards({ scope: { accountIds: ['a1'] } })
    expect(res.data).toHaveLength(1)
    expect(res.data[0]).toMatchObject({
      id: 'm1',
      subject: '报价单 12 月',
      from: { name: '王敏', email: 'wangmin@client.cn' },
      labels: ['客户'],
      summary: '客户接受 45 天账期',
      hasAttachments: true,
      attachmentNames: ['报价单.xlsx'],
      bodyLoaded: true,
    })
    expect(res.dataVersion).toBeGreaterThan(0)
    expect(res.data[0]).not.toHaveProperty('bodyText')
    expect(() => query.getMessageCards({ fields: ['bodyHtml'] })).toThrowError(ScopeError)
    expect(() => query.getMessageCards({ fields: ['unknownField'] })).toThrow(/FIELD_NOT_ALLOWED|未授权|白名单/)
  })

  it('游标分页稳定且不重复', () => {
    for (let i = 0; i < 5; i += 1) {
      addMessage(`m${i}`, `主题 ${i}`, `正文 ${i}`, { sentAt: clock - (i + 1) * 60_000 })
    }
    const query = new QueryService(db, { now: () => clock })
    const first = query.getMessageCards({ limit: 2, scope: { accountIds: ['a1'] } })
    const second = query.getMessageCards({ limit: 2, cursor: '2', scope: { accountIds: ['a1'] } })
    const third = query.getMessageCards({ limit: 2, cursor: '4', scope: { accountIds: ['a1'] } })
    expect(first.data.map((item) => item.id)).toEqual(['m0', 'm1'])
    expect(second.data.map((item) => item.id)).toEqual(['m2', 'm3'])
    expect(third.data.map((item) => item.id)).toEqual(['m4'])
    expect(third.truncated).toBe(false)
    expect(new Set([...first.data, ...second.data, ...third.data].map((item) => item.id)).size).toBe(5)
  })
})

describe('readMessages / getThread / searchMessages', () => {
  it('readMessages 截断单封正文、遵循总预算并附带附件文本', () => {
    addMessage('m1', '长邮件', 'A'.repeat(500))
    addMessage('m2', '第二封', 'B'.repeat(500), { sentAt: clock - 4_000_000 })
    attachText('m1', 'att1', '说明.txt', '附件内容原文'.repeat(100))
    const query = new QueryService(db, { now: () => clock })
    const res = query.readMessages({
      ids: ['m1', 'm2'],
      scope: { accountIds: ['a1'] },
      maxCharsPerMessage: 120,
      totalBudget: 200,
    })
    expect(res.data[0].bodyTruncated).toBe(true)
    expect(res.data[0].bodyText.length).toBeLessThanOrEqual(120)
    expect(res.data[0].attachments[0].filename).toBe('说明.txt')
    expect(res.data[0].attachments[0].text).toContain('附件内容原文')
    const totalChars = res.data.reduce((sum, item) => sum + item.bodyText.length, 0)
    expect(totalChars).toBeLessThanOrEqual(200)
    expect(res.truncated).toBe(true)
    expect(() => query.readMessages({ ids: Array.from({ length: 51 }, (_, i) => `x${i}`) })).toThrow(/最多读取 50/)
  })

  it('getThread 计算方向、未回复与会话范围', () => {
    addMessage('m1', '项目进度', '请确认排期', { threadId: 't-proj', sentAt: clock - 7_200_000 })
    addMessage('m2', '项目进度', '收到，我稍后确认', {
      threadId: 't-proj',
      sentAt: clock - 3_600_000,
      from: { name: '王敏', email: 'wangmin@client.cn' },
    })
    const query = new QueryService(db, { now: () => clock })
    const res = query.getThread({ threadId: 't-proj', scope: { accountIds: ['a1'] } })
    expect(res.data.messages).toHaveLength(2)
    expect(res.data.messages[0].direction).toBe('them')
    expect(res.data.unreplied).toBe(true)
    expect(res.data.lastFromEmail).toBe('wangmin@client.cn')
    expect(() => query.getThread({ threadId: 'missing', scope: { accountIds: ['a1'] } })).toThrow(/不存在/)
  })

  it('searchMessages 关键词命中原因与语义服务降级', async () => {
    addMessage('m1', '报价单 12 月', '总价 120000 元')
    addMessage('m2', '会议纪要', '讨论预算')
    const query = new QueryService(db, { now: () => clock })
    const res = await query.searchMessages({ query: '报价', scope: { accountIds: ['a1'] } })
    expect(res.data.map((item) => item.id)).toEqual(['m1'])
    expect(res.data[0].matchedIn).toContain('subject')
    expect(res.mode).toBe('keyword')

    const fakeSemantic = {
      search: async () => ({
        items: [
          { id: 'm2', score: 8, matchedIn: ['semantic'], reason: '语义相关' },
          { id: 'm1', score: 4, matchedIn: ['semantic'] },
        ],
        fallback: true,
        hint: '已回退关键词',
        parsedIntent: null,
        cacheHit: false,
        fallbackReason: 'ai_unavailable',
        mode: 'semantic',
      }),
    } as unknown as SemanticSearchService
    const semanticQuery = new QueryService(db, { now: () => clock, semantic: fakeSemantic })
    const semanticRes = await semanticQuery.searchMessages({ query: '预算相关讨论', mode: 'semantic', scope: { accountIds: ['a1'] } })
    expect(semanticRes.fallback).toBe(true)
    expect(semanticRes.hint).toContain('回退')
    expect(semanticRes.data.map((item) => item.id)).toEqual(['m2', 'm1'])
  })

  it('查询耗时超过 3 秒抛出 QUERY_TIMEOUT', () => {
    addMessage('m1', '超时', '正文')
    let calls = 0
    const now = () => {
      calls += 1
      return clock + (calls > 1 ? 4000 : 0)
    }
    const query = new QueryService(db, { now })
    expect(() => query.getMessageCards({ scope: { accountIds: ['a1'] } })).toThrow(/3 秒|QUERY_TIMEOUT|超过/)
  })
})

describe('aggregate / listResources / getEntityOverview', () => {
  it('时间聚合按日分桶且带主题、摘要与引用', () => {
    addMessage('m1', '报价单 12 月', 'A', { sentAt: localMs(2026, 12, 20, 9) })
    addMessage('m2', '报价单 12 月 跟进', 'B', { sentAt: localMs(2026, 12, 20, 11) })
    addMessage('m3', '合同评审', 'C', { sentAt: localMs(2026, 12, 21, 10) })
    const query = new QueryService(db, { now: () => clock })
    const res = query.aggregate({ dimension: 'time', scope: { accountIds: ['a1'] }, granularity: 'day' })
    expect(res.data.timeline?.map((bucket) => bucket.messageCount)).toEqual([1, 2])
    expect(res.data.timeline?.[0].key).toBe('2026-12-21')
    expect(res.data.timeline?.[1].topics.join(' ')).toContain('报价单')
    expect(res.data.timeline?.[0].citations[0]).toMatchObject({ n: 1, messageId: 'm3' })
  })

  it('发件人聚合区分地址与域名且排除公共域名', () => {
    addMessage('m1', '报价', 'A', { from: { name: '王敏', email: 'wang@client.cn' }, sentAt: clock - 1000 })
    addMessage('m2', '报价 跟进', 'B', { from: { name: '王敏', email: 'wang@client.cn' }, sentAt: clock - 2000, threadId: 't-m1' })
    addMessage('m3', '私信', 'C', { from: { name: '个人', email: 'foo@qq.com' }, sentAt: clock - 3000 })
    const query = new QueryService(db, { now: () => clock })
    const byEmail = query.aggregate({ dimension: 'sender', scope: { accountIds: ['a1'] } })
    expect(byEmail.data.senders?.[0]).toMatchObject({ email: 'wang@client.cn', messageCount: 2, unrepliedCount: 1 })
    const byDomain = query.aggregate({ dimension: 'sender', scope: { accountIds: ['a1'] }, byDomain: true })
    expect(byDomain.data.senders?.map((item) => item.domain)).toEqual(['client.cn'])
  })

  it('listResources 分页与 getEntityOverview 汇总发件人', () => {
    addMessage('m1', '报价', 'A', { from: { name: '王敏', email: 'wang@client.cn' } })
    db.prepare("INSERT INTO todos(id, title, due_at, priority, status, source_message_id, created_by, created_at, updated_at) VALUES ('td1','跟进报价',NULL,'high','open','m1','agent',1,1)").run()
    const query = new QueryService(db, { now: () => clock })
    const resources = query.listResources({ type: 'todos', limit: 1 })
    expect(resources.data).toHaveLength(1)
    expect(resources.total).toBe(1)
    const overview = query.getEntityOverview({ type: 'sender', idOrName: 'wang@client.cn', scope: { accountIds: ['a1'] } })
    expect(overview.data.messageCount).toBe(1)
    expect(overview.data.todos[0].title).toBe('跟进报价')
    expect(() => query.getAttachmentTexts({ ids: ['missing'], scope: { accountIds: ['a1'] } })).toThrow(/范围|OUT_OF_SCOPE/)
  })
})

describe('Agent scope isolation (P0-04)', () => {
  it('sender 条件不能借助 OR 优先级绕过 scope', async () => {
    addMessage('m-a1', 'A1', 'A1 body', {
      accountId: 'a1',
      folderId: 'f1',
      from: { name: 'Alice', email: 'alice@example.com' },
      sentAt: clock - 1000,
    })
    addMessage('m-a2', 'A2', 'A2 body', {
      accountId: 'a2',
      folderId: 'f2',
      from: { name: '王敏', email: 'wang@example.com' },
      sentAt: clock - 1000,
    })
    const query = new QueryService(db, { now: () => clock })

    const scoped = await query.searchMessages({
      query: '',
      scope: { accountIds: ['a1'] },
      filters: { sender: '王敏' },
    })
    expect(scoped.data).toHaveLength(0)

    const allAccounts = await query.searchMessages({
      query: '',
      scope: { accountIds: ['a1', 'a2'] },
      filters: { sender: '王敏' },
    })
    expect(allAccounts.data.map((item) => item.id)).toEqual(['m-a2'])
  })

  it('event/insight 聚合与 topic/report 概览只返回 scope 内完整资源', () => {
    addMessage('m1', 'A1', 'A1 body', { accountId: 'a1', folderId: 'f1', sentAt: clock - 2000 })
    addMessage('m2', 'A2', 'A2 body', { accountId: 'a2', folderId: 'f2', sentAt: clock - 1000 })
    const insertTopic = db.prepare(
      "INSERT INTO topics(id, title, summary, start_at, end_at, participants_json, keywords_json, user_renamed, pinned, created_at) VALUES (?, ?, ?, ?, ?, '[]', '[]', 0, 0, 1)",
    )
    insertTopic.run('tp1', '事件一', '仅 A1', clock - 7_200_000, clock - 2000)
    insertTopic.run('tp2', '事件二', '仅 A2', clock - 7_200_000, clock - 1000)
    insertTopic.run('tp3', '跨账号事件', 'A1+A2', clock - 7_200_000, clock - 1000)
    const insertTopicMessage = db.prepare(
      'INSERT INTO topic_messages(topic_id, message_id, added_by, thread_id, created_at) VALUES (?, ?, ?, ?, 1)',
    )
    insertTopicMessage.run('tp1', 'm1', 'auto', 't-m1')
    insertTopicMessage.run('tp2', 'm2', 'auto', 't-m2')
    insertTopicMessage.run('tp3', 'm1', 'auto', 't-m1')
    insertTopicMessage.run('tp3', 'm2', 'auto', 't-m2')

    const citation = (messageId: string) =>
      JSON.stringify([{ n: 1, messageId, subject: messageId, from: 'sender', sentAt: clock - 1000 }])
    const insertReport = db.prepare(
      "INSERT INTO reports(id, type, title, scope_json, content_markdown, citations_json, insight_ids_json, source_count, status, created_at, updated_at) VALUES (?, 'event', ?, '{}', '', ?, '[]', 1, 'done', 1, 1)",
    )
    insertReport.run('r1', 'A1 报告', citation('m1'))
    insertReport.run('r2', 'A2 报告', citation('m2'))
    insertReport.run('r3', '跨账号报告', JSON.stringify([
      { n: 1, messageId: 'm1', subject: 'm1', from: 'sender', sentAt: clock - 2000 },
      { n: 2, messageId: 'm2', subject: 'm2', from: 'sender', sentAt: clock - 1000 },
    ]))
    const insertInsight = db.prepare(
      "INSERT INTO insights(id, type, title, detail, priority, citations_json, source, status, created_at) VALUES (?, 'risk', ?, 'detail', 'high', ?, 'rule', 'open', 1)",
    )
    insertInsight.run('i1', 'A1 洞察', citation('m1'))
    insertInsight.run('i2', 'A2 洞察', citation('m2'))
    insertInsight.run('i3', '跨账号洞察', JSON.stringify([
      { n: 1, messageId: 'm1', subject: 'm1', from: 'sender', sentAt: clock - 2000 },
      { n: 2, messageId: 'm2', subject: 'm2', from: 'sender', sentAt: clock - 1000 },
    ]))

    const query = new QueryService(db, { now: () => clock })
    const event = query.aggregate({ dimension: 'event', scope: { accountIds: ['a1'] } })
    expect(event.data.topics?.map((topic) => topic.id)).toEqual(['tp1'])
    const insight = query.aggregate({ dimension: 'insight', scope: { accountIds: ['a1'] } })
    expect(insight.data.insights?.map((item) => item.id)).toEqual(['i1'])

    const topicOverview = query.getEntityOverview({
      type: 'topic',
      idOrName: '事件',
      scope: { accountIds: ['a1'] },
    })
    expect(topicOverview.data.topics.map((topic) => topic.id)).toEqual(['tp1'])
    expect(topicOverview.data.reports.map((report) => report.id)).toEqual(['r1'])

    const reportOverview = query.getEntityOverview({
      type: 'report',
      idOrName: '报告',
      scope: { accountIds: ['a1'] },
    })
    expect(reportOverview.data.reports.map((report) => report.id)).toEqual(['r1'])
  })
})
