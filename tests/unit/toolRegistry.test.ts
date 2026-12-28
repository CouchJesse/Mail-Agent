import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { QueryService } from '../../src/main/services/data-access/QueryService'
import {
  FORBIDDEN_TOOL_NAMES,
  TOOL_DEFINITIONS,
  ToolRegistry,
} from '../../src/main/services/agent/ToolRegistry'
import type { SemanticSearchService } from '../../src/main/services/ai/semanticSearch'

let db: Database.Database
let write: MailWriteService
let query: QueryService
let registry: ToolRegistry
const now = new Date(2026, 11, 22, 12, 0, 0, 0).getTime()
const scope = { accountIds: ['a1'] }

function addMessage(id: string, subject: string, body: string, options: { folderId?: string; threadId?: string; sentAt?: number; from?: { name: string; email: string } } = {}): void {
  const threadId = options.threadId ?? `t-${id}`
  if (!db.prepare('SELECT id FROM message_threads WHERE id = ?').get(threadId)) {
    db.prepare('INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES (?, ?, ?, 1, 1)').run(threadId, 'a1', subject)
  }
  const sentAt = options.sentAt ?? now - 3_600_000
  write.upsertMessage({
    id,
    accountId: 'a1',
    folderId: options.folderId ?? 'f1',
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
  db.prepare('UPDATE message_threads SET last_message_at = ?, message_count = (SELECT COUNT(*) FROM messages WHERE thread_id = ?) WHERE id = ?').run(sentAt, threadId, threadId)
}

function auditCount(): number {
  return (db.prepare('SELECT COUNT(*) AS c FROM tool_audit_log').get() as { c: number }).c
}

beforeEach(() => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  write = new MailWriteService(db)
  db.prepare("INSERT INTO accounts(id, type, email, display_name, auth_type, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','我','password','online',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1','a1','收件箱','inbox',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f-trash','a1','已删除','trash',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f-archive','a1','归档','archive',1,1)").run()
  db.prepare("INSERT INTO labels(id, name, color, source, created_at) VALUES ('l1','客户','#f00','user',1)").run()
  query = new QueryService(db, { now: () => now })
  registry = new ToolRegistry(db, query, { now: () => now })
})

afterEach(() => db.close())

describe('ToolRegistry 清单与校验', () => {
  it('注册只读与写工具，禁止发送/永久删除工具', () => {
    const names = TOOL_DEFINITIONS.map((tool) => tool.name)
    for (const required of [
      'search_messages',
      'read_messages',
      'get_thread',
      'aggregate_messages',
      'list_folders',
      'list_labels',
      'semantic_search',
      'read_attachment_text',
      'get_entity_overview',
      'create_draft',
      'create_report',
      'summarize_messages',
      'apply_label',
      'remove_label',
      'move_messages',
      'mark_messages',
      'delete_to_trash',
      'create_todo',
    ]) {
      expect(names).toContain(required)
    }
    expect(FORBIDDEN_TOOL_NAMES).toContain('send_email')
    expect(FORBIDDEN_TOOL_NAMES).toContain('delete_permanently')
    expect(names).not.toContain('send_email')
    expect(names).not.toContain('delete_permanently')
    const definitions = new Map(TOOL_DEFINITIONS.map((tool) => [tool.name, tool]))
    expect(definitions.get('read_messages')?.inputSchema.required).toContain('ids')
    expect((definitions.get('read_messages')?.inputSchema.properties.ids as { maxItems: number }).maxItems).toBe(50)
    expect(definitions.get('apply_label')?.readOnly).toBe(false)
  })

  it('参数校验：缺少必填、类型错误与数量上限被拒绝', async () => {
    const missing = await registry.execute('read_messages', {}, { sessionId: 's1', scope })
    expect(missing.ok).toBe(false)
    expect(missing.error?.code).toBe('VALIDATION_ERROR')
    const wrongType = await registry.execute('read_messages', { ids: 'm1' }, { sessionId: 's1', scope })
    expect(wrongType.ok).toBe(false)
    expect(wrongType.error?.code).toBe('VALIDATION_ERROR')
    const tooMany = await registry.execute('read_messages', { ids: Array.from({ length: 51 }, (_, i) => `m${i}`) }, { sessionId: 's1', scope })
    expect(tooMany.ok).toBe(false)
    expect(tooMany.error?.code).toBe('VALIDATION_ERROR')
    const badDimension = await registry.execute('aggregate_messages', { dimension: 'nope' }, { sessionId: 's1', scope })
    expect(badDimension.ok).toBe(false)
    expect(badDimension.error?.code).toBe('VALIDATION_ERROR')
  })
})

describe('只读工具与范围校验', () => {
  it('search_messages 与 read_messages 正常返回', async () => {
    addMessage('m1', '报价单 12 月', '总价 120000 元')
    const search = await registry.execute('search_messages', { query: '报价', limit: 10 }, { sessionId: 's1', scope })
    expect(search.ok).toBe(true)
    expect(search.resultCount).toBe(1)
    expect((search.data as { data: Array<{ id: string }> }).data[0].id).toBe('m1')
    const read = await registry.execute('read_messages', { ids: ['m1'] }, { sessionId: 's1', scope })
    expect(read.ok).toBe(true)
    const data = (read.data as { data: Array<{ id: string; bodyText: string }> }).data
    expect(data[0].bodyText).toContain('总价 120000 元')
  })

  it('get_thread / aggregate_messages / list_folders / list_labels / semantic_search / get_entity_overview', async () => {
    addMessage('m1', '报价单 12 月', '总价 120000 元')
    addMessage('m2', '合同评审', '请确认条款', { sentAt: now - 7_200_000 })
    const thread = await registry.execute('get_thread', { threadId: 't-m1' }, { sessionId: 's1', scope })
    expect(thread.ok).toBe(true)
    expect((thread.data as { messages: unknown[] }).messages).toHaveLength(1)
    const agg = await registry.execute('aggregate_messages', { dimension: 'time', granularity: 'day' }, { sessionId: 's1', scope })
    expect(agg.ok).toBe(true)
    expect((agg.data as { timeline: unknown[] }).timeline.length).toBeGreaterThan(0)
    const folders = await registry.execute('list_folders', {}, { sessionId: 's1', scope })
    expect(folders.resultCount).toBe(3)
    const labels = await registry.execute('list_labels', {}, { sessionId: 's1', scope })
    expect(labels.ok).toBe(true)
    const semantic = await registry.execute('semantic_search', { query: '报价' }, { sessionId: 's1', scope })
    expect(semantic.ok).toBe(true)
    const overview = await registry.execute('get_entity_overview', { type: 'sender', idOrName: 'wang@client.cn' }, { sessionId: 's1', scope })
    expect(overview.ok).toBe(true)
    expect((overview.data as { messageCount: number }).messageCount).toBe(2)
  })

  it('semantic_search 使用注入的语义服务', async () => {
    addMessage('m1', '报价单 12 月', '总价 120000 元')
    const fakeSemantic = {
      search: async () => ({
        items: [{ id: 'm1', score: 9, matchedIn: ['semantic'] }],
        fallback: false,
        parsedIntent: null,
        cacheHit: false,
        mode: 'semantic',
      }),
    } as unknown as SemanticSearchService
    const semanticQuery = new QueryService(db, { now: () => now, semantic: fakeSemantic })
    const semanticRegistry = new ToolRegistry(db, semanticQuery, { now: () => now })
    const res = await semanticRegistry.execute('semantic_search', { query: '客户报价相关内容' }, { sessionId: 's1', scope })
    expect(res.ok).toBe(true)
    expect((res.data as { data: Array<{ id: string; score: number }> }).data[0]).toMatchObject({ id: 'm1', score: 9 })
  })

  it('附件文本、草稿预览、报告与摘要可选注入', async () => {
    addMessage('m1', '报价单', '请查附件')
    db.prepare(
      "INSERT INTO attachments(id, message_id, filename, content_type, size_bytes, state, text_status, created_at, updated_at) VALUES ('att1','m1','报价.txt','text/plain',10,'local','done',1,1)",
    ).run()
    db.prepare(
      "INSERT INTO attachment_texts(attachment_id, message_id, status, text, text_len, text_hash, extractor, extracted_at) VALUES ('att1','m1','done','附件原文内容',6,'h','test',1)",
    ).run()
    const attachment = await registry.execute('read_attachment_text', { attachmentIds: ['att1'] }, { sessionId: 's1', scope })
    expect(attachment.ok).toBe(true)
    expect((attachment.data as { data: Array<{ text: string }> }).data[0].text).toBe('附件原文内容')

    const draftRegistry = new ToolRegistry(db, query, {
      now: () => now,
      draft: {
        generateReply: async (input: { threadId: string }) => ({
          kind: 'reply',
          threadId: input.threadId,
          subject: 'Re: 报价单',
          bodyText: '您好，报价已收到。',
          bodyHtml: '<p>您好</p>',
          to: [],
          tone: 'professional',
          length: 'medium',
          language: 'zh',
          containsAi: true,
          lengthWarning: false,
          contextCount: 1,
          truncatedContext: false,
          model: 'mock',
          retries: 0,
        }),
        writeFromScratch: async (input: { purpose: string }) => ({
          kind: 'from_scratch',
          subject: '会议安排',
          bodyText: input.purpose,
          bodyHtml: '<p>x</p>',
          tone: 'professional',
          length: 'medium',
          language: 'zh',
          containsAi: true,
          lengthWarning: false,
          model: 'mock',
          retries: 0,
        }),
      } as never,
      reports: {
        generate: async (input: { type: string }) => ({ id: 'r1', type: input.type, title: '周报', contentMarkdown: '# 周报' }),
      } as never,
      summary: {
        generateSingle: async () => ({ kind: 'single', summary: { conclusion: '摘要' } }),
        generateThread: async () => ({ kind: 'thread', summary: { conclusion: '会话摘要' } }),
      } as never,
    })
    const draft = await draftRegistry.execute('create_draft', { mode: 'reply', threadId: 't-m1' }, { sessionId: 's1', scope })
    expect(draft.ok).toBe(true)
    expect((draft.data as { bodyText: string }).bodyText).toContain('报价已收到')
    const scratch = await draftRegistry.execute('create_draft', { mode: 'scratch', purpose: '约客户下周开会' }, { sessionId: 's1', scope })
    expect(scratch.ok).toBe(true)
    const report = await draftRegistry.execute('create_report', { type: 'weekly' }, { sessionId: 's1', scope })
    expect(report.ok).toBe(true)
    expect((report.data as { id: string }).id).toBe('r1')
    const summary = await draftRegistry.execute('summarize_messages', { messageIds: ['m1'] }, { sessionId: 's1', scope })
    expect(summary.ok).toBe(true)
    const noService = await registry.execute('create_report', { type: 'weekly' }, { sessionId: 's1', scope })
    expect(noService.ok).toBe(false)
    expect(noService.error?.code).toBe('NOT_AVAILABLE')
  })
})

describe('越权拒绝、禁用工具与审计日志', () => {
  it('所有含 ID 的工具对范围外目标返回 OUT_OF_SCOPE 且不泄露内容', async () => {
    addMessage('m-in', '范围内', '范围内机密正文')
    addMessage('m-trash', '垃圾邮件', '垃圾邮件机密正文', { folderId: 'f-trash' })
    db.prepare("INSERT INTO attachments(id, message_id, filename, content_type, size_bytes, state, text_status, created_at, updated_at) VALUES ('att-trash','m-trash','机密.txt','text/plain',10,'local','done',1,1)").run()
    db.prepare("INSERT INTO attachment_texts(attachment_id, message_id, status, text, text_len, text_hash, extractor, extracted_at) VALUES ('att-trash','m-trash','done','机密附件正文',6,'h','test',1)").run()
    const cases: Array<[string, Record<string, unknown>]> = [
      ['read_messages', { ids: ['m-in', 'm-trash'] }],
      ['read_attachment_text', { attachmentIds: ['att-trash'] }],
      ['get_thread', { threadId: 't-m-trash' }],
      ['apply_label', { messageIds: ['m-trash'], labelName: '客户' }],
      ['remove_label', { messageIds: ['m-trash'], labelName: '客户' }],
      ['move_messages', { messageIds: ['m-trash'], folderId: 'f-archive' }],
      ['mark_messages', { messageIds: ['m-trash'], flag: 'seen' }],
      ['delete_to_trash', { messageIds: ['m-trash'] }],
      ['create_todo', { title: '跟进', sourceMessageId: 'm-trash' }],
    ]
    for (const [name, args] of cases) {
      const res = await registry.execute(name, args, { sessionId: 's1', scope })
      expect(res.ok, name).toBe(false)
      expect(res.error?.code, name).toBe('OUT_OF_SCOPE')
      expect(JSON.stringify(res), name).not.toContain('机密')
      expect(res.data, name).toBeUndefined()
    }
  })

  it('写工具只返回提案，不直接修改数据库', async () => {
    addMessage('m1', '需要打标签', '正文')
    const before = db.prepare('SELECT folder_id FROM messages WHERE id = ?').get('m1') as { folder_id: string }
    const res = await registry.execute('apply_label', { messageIds: ['m1'], labelName: '客户' }, { sessionId: 's1', scope })
    expect(res.ok).toBe(true)
    expect(res.proposal).toMatchObject({ actionType: 'apply_label', target: { messageIds: ['m1'], labelName: '客户' } })
    expect((db.prepare('SELECT folder_id FROM messages WHERE id = ?').get('m1') as { folder_id: string }).folder_id).toBe(before.folder_id)
    expect(db.prepare('SELECT COUNT(*) AS c FROM message_labels').get()).toEqual({ c: 0 })
    const move = await registry.execute('move_messages', { messageIds: ['m1'], folderId: 'f-archive' }, { sessionId: 's1', scope })
    expect(move.proposal?.actionType).toBe('move_messages')
    expect((db.prepare('SELECT folder_id FROM messages WHERE id = ?').get('m1') as { folder_id: string }).folder_id).toBe('f1')
    const todo = await registry.execute('create_todo', { title: '下周跟进', priority: 'high' }, { sessionId: 's1', scope })
    expect(todo.proposal?.actionType).toBe('create_todo')
    expect(db.prepare('SELECT COUNT(*) AS c FROM todos').get()).toEqual({ c: 0 })
  })

  it('禁用工具直接拒绝并提示只能由用户在界面手动完成', async () => {
    addMessage('m1', '敏感', '正文')
    for (const name of ['send_email', 'delete_permanently', 'send_reply']) {
      const res = await registry.execute(name, { messageId: 'm1' }, { sessionId: 's1', scope })
      expect(res.ok).toBe(false)
      expect(res.error?.code).toBe('FORBIDDEN_TOOL')
      expect(res.summary).toContain('用户')
    }
  })

  it('每次调用写 tool_audit_log 且只记录参数摘要与数量', async () => {
    addMessage('m1', '报价单', '机密正文内容')
    const before = auditCount()
    await registry.execute('search_messages', { query: '报价' }, { sessionId: 's1', scope })
    await registry.execute('read_messages', { ids: ['m1'] }, { sessionId: 's1', scope })
    await registry.execute('send_email', { body: '机密邮件正文' }, { sessionId: 's1', scope })
    const rows = db.prepare('SELECT * FROM tool_audit_log ORDER BY id ASC').all() as Array<Record<string, unknown>>
    expect(rows.length).toBe(before + 3)
    for (const row of rows.slice(before)) {
      expect(row.params_digest).toMatch(/^[a-f0-9]{64}$/)
      expect(JSON.stringify(row)).not.toContain('机密')
    }
    expect(rows[before].result_count).toBe(1)
  })
})
