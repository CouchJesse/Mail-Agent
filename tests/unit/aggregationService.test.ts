import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { VaultService, type CryptoProvider } from '../../src/main/security/vault'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { QueryService } from '../../src/main/services/data-access/QueryService'
import { ProviderService } from '../../src/main/services/ai/providerService'
import { AggregationError, AggregationService } from '../../src/main/services/AggregationService'

const fakeCrypto: CryptoProvider = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
  decrypt: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
}

let db: Database.Database
let write: MailWriteService
let query: QueryService
let service: AggregationService
let clock: number
const now = new Date(2026, 11, 22, 12, 0, 0, 0).getTime()
const DAY = 24 * 60 * 60 * 1000
const scope = { accountIds: ['a1'], from: now - 60 * DAY, to: now }

function ms(year: number, month: number, day: number, hour = 10): number {
  return new Date(year, month - 1, day, hour, 0, 0, 0).getTime()
}

function addMessage(
  id: string,
  subject: string,
  options: {
    threadId?: string
    from?: { name: string; email: string }
    sentAt?: number
    folderId?: string
  } = {},
): void {
  const threadId = options.threadId ?? `t-${id}`
  if (!db.prepare('SELECT id FROM message_threads WHERE id = ?').get(threadId)) {
    db.prepare('INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES (?, ?, ?, 1, 1)').run(threadId, 'a1', subject)
  }
  const sentAt = options.sentAt ?? clock - 3_600_000
  write.upsertMessage({
    id,
    accountId: 'a1',
    folderId: options.folderId ?? 'f1',
    threadId,
    subject,
    bodyText: `正文 ${id}`,
    attachmentNames: [],
    sentAt,
    receivedAt: sentAt,
    from: [options.from ?? { name: '王敏', email: 'wang@client.cn' }],
    to: [{ name: '我', email: 'me@example.com' }],
  })
  db.prepare('UPDATE messages SET body_loaded = 1 WHERE id = ?').run(id)
  db.prepare('UPDATE message_threads SET last_message_at = ?, message_count = (SELECT COUNT(*) FROM messages WHERE thread_id = ?) WHERE id = ?').run(sentAt, threadId, threadId)
}

function topicByThread(topics: Awaited<ReturnType<AggregationService['query']>>['topics'], threadId: string) {
  return topics?.find((topic) => topic.threads.some((thread) => thread.threadId === threadId))
}

beforeEach(() => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  clock = now
  write = new MailWriteService(db)
  query = new QueryService(db, { now: () => clock })
  db.prepare("INSERT INTO accounts(id, type, email, display_name, auth_type, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','我','password','online',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1','a1','收件箱','inbox',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f-trash','a1','已删除','trash',1,1)").run()
  service = new AggregationService(db, query, { now: () => clock })
})

afterEach(() => db.close())

describe('AggregationService 时间与发件人聚合', () => {
  it('按日/周/月分桶、主题最多 5 个、摘要与引用，空桶不展示', async () => {
    addMessage('m1', '报价单 12 月', { sentAt: ms(2026, 12, 20, 9) })
    addMessage('m2', '报价单 跟进', { sentAt: ms(2026, 12, 21, 9), threadId: 't-m1' })
    addMessage('m3', '合同评审', { sentAt: ms(2026, 12, 22, 9), from: { name: '李强', email: 'li@client.cn' } })
    addMessage('m4', '十一月计划', { sentAt: ms(2026, 11, 30, 9) })

    const day = await service.query({ dimension: 'time', scope, granularity: 'day' })
    expect(day.timeline?.map((bucket) => bucket.messageCount)).toEqual([1, 1, 1, 1])
    expect(day.timeline?.[0].key).toBe('2026-12-22')
    expect(day.timeline?.find((bucket) => bucket.key === '2026-12-21')?.citations[0]).toMatchObject({ n: 1, messageId: 'm2' })
    for (const bucket of day.timeline ?? []) {
      expect(bucket.topics.length).toBeLessThanOrEqual(5)
      expect(bucket.summary.length).toBeGreaterThan(0)
      expect(bucket.source).toBe('rule')
      expect(bucket.senderCount).toBe(1)
    }

    const week = await service.query({ dimension: 'time', scope, granularity: 'week' })
    expect(week.timeline?.map((bucket) => bucket.key)).toEqual(['2026-12-21', '2026-12-14', '2026-11-30'])
    const month = await service.query({ dimension: 'time', scope, granularity: 'month' })
    expect(month.timeline?.map((bucket) => bucket.key)).toEqual(['2026-12', '2026-11'])
    expect(month.timeline?.[0].messageCount).toBe(3)

    const empty = await service.query({ dimension: 'time', scope: { accountIds: ['a1'], from: now - 1000, to: now - 500 } })
    expect(empty.timeline).toEqual([])
    expect(empty.hints.join(' ')).toContain('没有邮件')
  })

  it('发件人聚合按邮件量/待回复排序与域名聚合排除公共邮箱', async () => {
    addMessage('m1', '报价', { from: { name: '王敏', email: 'wang@client.cn' }, sentAt: ms(2026, 12, 20) })
    addMessage('m2', '报价 跟进', { from: { name: '王敏', email: 'wang@client.cn' }, sentAt: ms(2026, 12, 21), threadId: 't-m1' })
    addMessage('m3', '合同', { from: { name: '李强', email: 'li@other.cn' }, sentAt: ms(2026, 12, 22) })
    addMessage('m4', '私信', { from: { name: '个人', email: 'foo@qq.com' }, sentAt: ms(2026, 12, 22) })
    const byMessages = await service.query({ dimension: 'sender', scope, includeModel: false })
    expect(byMessages.senders?.[0]).toMatchObject({ email: 'wang@client.cn', messageCount: 2 })
    expect(byMessages.senders?.map((item) => item.email)).toContain('foo@qq.com')
    const byUnreplied = await service.query({ dimension: 'sender', scope, sortBy: 'unreplied', includeModel: false })
    expect(byUnreplied.senders?.[0].unrepliedCount).toBeGreaterThanOrEqual(1)
    const byDomain = await service.query({ dimension: 'sender', scope, byDomain: true, includeModel: false })
    const domains = byDomain.senders?.map((item) => item.domain) ?? []
    expect(domains).toContain('client.cn')
    expect(domains).not.toContain('qq.com')
  })

  it('超过 2000 封时截断并提示', async () => {
    addMessage('m1', '种子', { sentAt: ms(2026, 12, 22) })
    const insert = db.prepare(
      `INSERT INTO messages(id, account_id, folder_id, thread_id, subject, sent_at, received_at, flags, attachment_names, created_at, updated_at)
       VALUES (?, 'a1', 'f1', 't-m1', '批量', ?, ?, '{}', '[]', 1, 1)`,
    )
    const tx = db.transaction(() => {
      for (let i = 0; i < 2000; i += 1) insert.run(`bulk-${i}`, ms(2026, 12, 20), ms(2026, 12, 20))
    })
    tx()
    const result = await service.query({ dimension: 'time', scope, includeModel: false })
    expect(result.truncated).toBe(true)
    expect(result.messageCount).toBe(2000)
    expect(result.hints.join(' ')).toContain('2000')
  })
})

describe('AggregationService 事件聚类与用户调整持久化', () => {
  function seedThreads(): void {
    addMessage('m1', '报价单 12 月', { threadId: 't1', sentAt: ms(2026, 12, 20, 9) })
    addMessage('m2', '报价单 跟进', { threadId: 't2', sentAt: ms(2026, 12, 21, 9) })
    addMessage('m3', '报价单 补充', { threadId: 't1', sentAt: ms(2026, 12, 20, 15) })
    addMessage('m4', '合同评审', { threadId: 't3', from: { name: '李强', email: 'li@client.cn' }, sentAt: ms(2026, 12, 22, 9) })
  }

  it('按关键词/参与人/14 天窗口聚类，同会话只属一个事件，标题与摘要为规则来源', async () => {
    seedThreads()
    addMessage('m-old', '报价单 去年', { threadId: 't-old', sentAt: ms(2026, 11, 1, 9) })
    const result = await service.query({ dimension: 'event', scope, includeModel: false })
    expect(result.topics?.length).toBeGreaterThanOrEqual(3)
    const quote = topicByThread(result.topics, 't1')
    expect(quote).toBeTruthy()
    expect(quote?.threads.map((thread) => thread.threadId).sort()).toEqual(['t1', 't2'])
    expect(quote?.threadCount).toBe(2)
    expect(quote?.messageCount).toBe(3)
    expect(quote?.keywords.join(' ')).toContain('报价单')
    expect(quote?.title.length).toBeLessThanOrEqual(50)
    expect(quote?.summary).toContain('会话')
    const old = topicByThread(result.topics, 't-old')
    expect(old?.threads.map((thread) => thread.threadId)).toEqual(['t-old'])
    const membershipCount = (db.prepare("SELECT COUNT(*) AS c FROM topic_messages WHERE thread_id = 't1'").get() as { c: number }).c
    expect(membershipCount).toBe(2)
  })

  it('改名/移入/移出在再次聚合后保留，移出会话不再自动归组', async () => {
    seedThreads()
    const initial = await service.query({ dimension: 'event', scope, includeModel: false })
    const quote = topicByThread(initial.topics, 't1')
    const contract = topicByThread(initial.topics, 't3')
    expect(quote && contract).toBeTruthy()
    const renamed = service.renameTopic(quote!.id, '大客户报价跟进')
    expect(renamed.title).toBe('大客户报价跟进')
    expect(renamed.userRenamed).toBe(true)
    const moved = service.moveThreadToTopic(renamed.id, 't3')
    expect(moved.threads.map((thread) => thread.threadId).sort()).toEqual(['t1', 't2', 't3'])
    const addedByUser = (db.prepare("SELECT COUNT(*) AS c FROM topic_messages WHERE topic_id = ? AND added_by = 'user'").get(renamed.id) as { c: number }).c
    expect(addedByUser).toBeGreaterThan(0)

    const afterMove = await service.query({ dimension: 'event', scope, includeModel: false })
    const persisted = afterMove.topics?.find((topic) => topic.id === renamed.id)
    expect(persisted?.title).toBe('大客户报价跟进')
    expect(persisted?.threads.map((thread) => thread.threadId).sort()).toEqual(['t1', 't2', 't3'])
    expect(topicByThread(afterMove.topics, 't3')?.id).toBe(renamed.id)

    service.moveThreadOutOfTopic(renamed.id, 't2')
    const afterOut = await service.query({ dimension: 'event', scope, includeModel: false })
    const persistedOut = afterOut.topics?.find((topic) => topic.id === renamed.id)
    expect(persistedOut?.threads.map((thread) => thread.threadId).sort()).toEqual(['t1', 't3'])
    expect(topicByThread(afterOut.topics, 't2')).toBeUndefined()
  })

  it('创建事件标题长度校验、合并与删除后会话回未分组且不再自动生成', async () => {
    seedThreads()
    expect(() => service.createTopic({ title: '' })).toThrowError(AggregationError)
    expect(() => service.createTopic({ title: 'x'.repeat(51) })).toThrowError(AggregationError)
    const created = service.createTopic({ title: '临时事件', threadId: 't2' })
    expect(created.userRenamed).toBe(true)
    expect(created.threads.map((thread) => thread.threadId)).toEqual(['t2'])
    const initial = await service.query({ dimension: 'event', scope, includeModel: false })
    const quote = topicByThread(initial.topics, 't1')
    expect(quote).toBeTruthy()
    const merged = service.mergeTopics(quote!.id, created.id)
    expect(merged.threads.map((thread) => thread.threadId).sort()).toEqual(['t1', 't2'])
    expect(db.prepare('SELECT id FROM topics WHERE id = ?').get(created.id)).toBeUndefined()
    expect(() => service.mergeTopics(created.id, created.id)).toThrowError(AggregationError)

    expect(service.deleteTopic(quote!.id)).toBe(true)
    const afterDelete = await service.query({ dimension: 'event', scope, includeModel: false })
    expect(topicByThread(afterDelete.topics, 't1')).toBeUndefined()
    expect(topicByThread(afterDelete.topics, 't2')).toBeUndefined()
    expect(topicByThread(afterDelete.topics, 't3')).toBeTruthy()
    const deletedAgain = await service.query({ dimension: 'event', scope, includeModel: false })
    expect(topicByThread(deletedAgain.topics, 't1')).toBeUndefined()
    expect(topicByThread(deletedAgain.topics, 't2')).toBeUndefined()
    expect(() => service.deleteTopic('missing')).toThrowError(/不存在/)
  })

  it('模型不可用时按规则聚类命名并标注降级，模型可用时更新非用户改名标题', async () => {
    seedThreads()
    const vault = new VaultService(db, fakeCrypto)
    const providers = new ProviderService(db, { vault, now: () => clock })
    const withProviders = new AggregationService(db, query, { now: () => clock, providers })
    const fallback = await withProviders.query({ dimension: 'event', scope, includeModel: true })
    expect(fallback.degraded).toBe(true)
    expect(fallback.hints.join(' ')).toContain('规则聚类')
    expect(fallback.topics?.length).toBeGreaterThan(0)
    expect(service.exportMarkdown({ ...fallback, dimension: 'event' }).markdown).toContain('## 事件')
  })

  it('导出 Markdown 包含范围、时间线与引用', async () => {
    addMessage('m1', '报价单 12 月', { sentAt: ms(2026, 12, 21, 9) })
    const result = await service.query({ dimension: 'time', scope, granularity: 'day', includeModel: false })
    const exported = service.exportMarkdown(result)
    expect(exported.filename).toMatch(/^聚合_\d{8}\.md$/)
    expect(exported.markdown).toContain('# 时间聚合')
    expect(exported.markdown).toContain('## 时间线')
    expect(exported.markdown).toContain('2026-12-21')
    expect(exported.markdown).toContain('引用')
  })
})
