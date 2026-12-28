import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { PendingOpsService } from '../../src/main/services/sync/PendingOpsService'
import { MailOpsService } from '../../src/main/services/agent/MailOpsService'
import { RuleError, evaluateRule, validateRuleInput } from '../../src/main/services/rules/RuleEngine'
import { RuleService } from '../../src/main/services/rules/RuleService'
import type { RuleMessage, RuleSaveInput } from '../../src/shared/p6Contracts'

const now = new Date(2026, 11, 22, 12, 0, 0, 0).getTime()
let db: Database.Database
let write: MailWriteService
let service: RuleService
let seedUidCounter = 1

function seedMessage(
  id: string,
  input: {
    subject?: string
    body?: string
    from?: { name: string; email: string }
    to?: { name: string; email: string }[]
    folderId?: string
    receivedAt?: number
    attachmentNames?: string[]
    sizeBytes?: number
  } = {},
): void {
  const threadId = `t-${id}`
  const receivedAt = input.receivedAt ?? now - 3_600_000
  if (!db.prepare('SELECT id FROM message_threads WHERE id = ?').get(threadId)) {
    db.prepare('INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES (?, ?, ?, 1, 1)').run(
      threadId,
      'a1',
      input.subject ?? '主题',
    )
  }
  write.upsertMessage({
    id,
    accountId: 'a1',
    folderId: input.folderId ?? 'f1',
    threadId,
    subject: input.subject ?? '主题',
    bodyText: input.body ?? '正文',
    attachmentNames: input.attachmentNames ?? [],
    sentAt: receivedAt,
    receivedAt,
    from: [input.from ?? { name: '王敏', email: 'wang@client.cn' }],
    to: input.to ?? [{ name: '我', email: 'me@example.com' }],
    // 已同步邮件需要服务端身份，规则动作才会进入云端回写队列
    remoteId: String(500 + seedUidCounter),
    uid: 500 + seedUidCounter,
  })
  seedUidCounter += 1
  db.prepare('UPDATE messages SET body_loaded = 1 WHERE id = ?').run(id)
  if (input.sizeBytes != null) db.prepare('UPDATE messages SET size_bytes = ? WHERE id = ?').run(input.sizeBytes, id)
}

function baseRule(patch: Partial<RuleSaveInput> = {}): RuleSaveInput {
  return {
    name: '客户报价归类',
    accountId: 'a1',
    enabled: true,
    matchMode: 'all',
    conditions: [{ field: 'from', operator: 'contains', value: 'wang@' }],
    actions: [{ type: 'apply_label', value: '客户' }],
    stopProcessing: false,
    ...patch,
  }
}

beforeEach(() => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  write = new MailWriteService(db)
  db.prepare(
    "INSERT INTO accounts(id, type, email, display_name, auth_type, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','我','password','online',1,1)",
  ).run()
  db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f1','a1','INBOX','收件箱','inbox',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f-archive','a1','Archive','归档','archive',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f-bills','a1','Bills','账单','custom',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f-trash','a1','Trash','已删除','trash',1,1)").run()
  const pending = new PendingOpsService(db, write, { now: () => now })
  const ops = new MailOpsService(db, write, { pending, now: () => now })
  service = new RuleService(db, ops, {
    now: () => now,
    contactEmails: () => new Set(['wang@client.cn']),
  })
})

afterEach(() => {
  db.close()
})

describe('RuleEngine 纯函数求值', () => {
  const message: RuleMessage = {
    id: 'm1',
    accountId: 'a1',
    folderId: 'f1',
    subject: '12月报价单确认',
    bodyText: '总价 120000 元，请确认账期与交付。',
    from: [{ name: '王敏', email: 'wang@client.cn' }],
    to: [{ name: '我', email: 'me@example.com' }],
    hasAttachments: true,
    sizeBytes: 250 * 1024,
    receivedAt: now,
  }

  it('支持全部/任一匹配与字段操作符', () => {
    const ctx = { accountId: 'a1', contactEmails: new Set(['wang@client.cn']), now }
    const check = (conditions: RuleSaveInput['conditions'], matchMode: 'all' | 'any' = 'all', accountId: string | null = 'a1') =>
      evaluateRule(
        {
          id: 'r1',
          name: '测试',
          accountId,
          enabled: true,
          sortOrder: 0,
          matchMode,
          conditions,
          actions: [{ type: 'apply_label', value: 'x' }],
          stopProcessing: false,
          mailActionOnStopAi: false,
          hitCount: 0,
          lastHitAt: null,
          createdAt: 1,
          updatedAt: 1,
        },
        message,
        ctx,
      ).matched

    expect(check([{ field: 'from', operator: 'contains', value: 'wang@' }])).toBe(true)
    expect(check([{ field: 'from', operator: 'equals', value: 'wang@client.cn' }])).toBe(true)
    expect(check([{ field: 'from', operator: 'starts_with', value: '王' }])).toBe(true)
    expect(check([{ field: 'to', operator: 'ends_with', value: 'me@example.com' }])).toBe(true)
    expect(check([{ field: 'subject', operator: 'contains', value: '报价单' }])).toBe(true)
    expect(check([{ field: 'subject', operator: 'not_contains', value: '退订' }])).toBe(true)
    expect(check([{ field: 'body', operator: 'contains', value: '120000' }])).toBe(true)
    expect(check([{ field: 'body', operator: 'not_contains', value: '退款' }])).toBe(true)
    expect(check([{ field: 'hasAttachment', operator: 'is', value: true }])).toBe(true)
    expect(check([{ field: 'hasAttachment', operator: 'is', value: false }])).toBe(false)
    expect(check([{ field: 'sizeKb', operator: 'greater_than', value: 200 }])).toBe(true)
    expect(check([{ field: 'sizeKb', operator: 'less_than', value: 100 }])).toBe(false)
    expect(check([{ field: 'receivedAt', operator: 'after', value: now - 86_400_000 }])).toBe(true)
    expect(check([{ field: 'receivedAt', operator: 'before', value: now - 86_400_000 }])).toBe(false)
    expect(check([{ field: 'receivedAt', operator: 'within_days', value: 3 }])).toBe(true)
    expect(check([{ field: 'receivedAt', operator: 'older_than_days', value: 10 }])).toBe(false)
    expect(check([{ field: 'fromContact', operator: 'is', value: true }])).toBe(true)
    expect(check([{ field: 'fromContact', operator: 'is', value: false }])).toBe(false)
    expect(
      check(
        [
          { field: 'subject', operator: 'contains', value: '不存在的主题' },
          { field: 'from', operator: 'contains', value: 'wang@' },
        ],
        'all',
      ),
    ).toBe(false)
    expect(
      check(
        [
          { field: 'subject', operator: 'contains', value: '不存在的主题' },
          { field: 'from', operator: 'contains', value: 'wang@' },
        ],
        'any',
      ),
    ).toBe(true)
    expect(check([{ field: 'from', operator: 'contains', value: 'wang@' }], 'all', 'a2')).toBe(false)
  })

  it('校验名称、数量上限、操作符与互斥条件', () => {
    expect(validateRuleInput(baseRule()).ok).toBe(true)
    expect(validateRuleInput(baseRule({ name: '' })).ok).toBe(false)
    expect(validateRuleInput(baseRule({ name: '一'.repeat(31) })).ok).toBe(false)
    expect(validateRuleInput(baseRule({ name: '一'.repeat(30) })).ok).toBe(true)
    expect(validateRuleInput(baseRule({ conditions: [] })).ok).toBe(false)
    expect(
      validateRuleInput(
        baseRule({
          conditions: Array.from({ length: 11 }, (_, index) => ({
            field: 'subject',
            operator: 'contains' as const,
            value: `x${index}`,
          })),
        }),
      ).ok,
    ).toBe(false)
    expect(
      validateRuleInput(
        baseRule({
          actions: Array.from({ length: 11 }, () => ({ type: 'mark_read' as const })),
        }),
      ).ok,
    ).toBe(false)
    expect(validateRuleInput(baseRule({ actions: [] })).ok).toBe(false)
    const conflict = validateRuleInput(
      baseRule({
        conditions: [
          { field: 'subject', operator: 'equals', value: '账单' },
          { field: 'subject', operator: 'equals', value: '项目' },
        ],
      }),
    )
    expect(conflict.ok).toBe(false)
    if (!conflict.ok) expect(conflict.message).toContain('不可能同时满足')
    expect(
      validateRuleInput(baseRule({ conditions: [{ field: 'unknown' as never, operator: 'contains', value: 'x' }] })).ok,
    ).toBe(false)
    expect(validateRuleInput(baseRule({ conditions: [{ field: 'sizeKb', operator: 'greater_than', value: -1 }] })).ok).toBe(false)
    expect(validateRuleInput(baseRule({ name: '已有规则' }), { existing: [{ id: 'r0', name: '已有规则' }] }).ok).toBe(false)
    expect(validateRuleInput(baseRule({ name: '已有规则' }), { existing: [{ id: 'r0', name: '已有规则' }], excludeId: 'r0' }).ok).toBe(true)
    expect(validateRuleInput(baseRule(), { ruleCount: 200 }).ok).toBe(false)
  })
})

describe('RuleService 持久化、执行与命中记录', () => {
  it('规则 CRUD、排序、启停与上限校验', () => {
    const first = service.create(baseRule({ name: '规则一' }))
    const second = service.create(baseRule({ name: '规则二', actions: [{ type: 'mark_read' }], conditions: [{ field: 'subject', operator: 'contains', value: '通知' }] }))
    expect(service.list().map((rule) => rule.name)).toEqual(['规则一', '规则二'])
    expect(first.sortOrder).toBeLessThan(second.sortOrder)
    expect(() => service.create(baseRule({ name: '规则一' }))).toThrow(RuleError)
    const updated = service.update(second.id, {
      name: '规则二改',
      accountId: 'a1',
      enabled: false,
      matchMode: 'any',
      conditions: [{ field: 'subject', operator: 'contains', value: '通知' }],
      actions: [{ type: 'star' }],
      stopProcessing: true,
    })
    expect(updated).toMatchObject({ name: '规则二改', enabled: false, matchMode: 'any', stopProcessing: true })
    const reordered = service.reorder([second.id, first.id])
    expect(reordered.map((rule) => rule.id)).toEqual([second.id, first.id])
    expect(() => service.reorder([second.id, 'missing'])).toThrow(RuleError)
    expect(service.delete(first.id)).toBe(true)
    expect(service.list()).toHaveLength(1)
    expect(() => service.get(first.id)).toThrow(RuleError)
  })

  it('按顺序执行动作，停止处理跳过后续规则与 AI，并写入命中记录', () => {
    seedMessage('m1', { subject: '12月报价单确认', body: '总价 120000 元', sizeBytes: 200_000 })
    const first = service.create(
      baseRule({
        name: '加标签并已读',
        conditions: [{ field: 'body', operator: 'contains', value: '120000' }],
        actions: [
          { type: 'apply_label', value: '客户' },
          { type: 'mark_read' },
        ],
      }),
    )
    const second = service.create(
      baseRule({
        name: '归档并停止',
        conditions: [{ field: 'from', operator: 'contains', value: 'wang@' }],
        actions: [
          { type: 'move_to', value: '归档' },
          { type: 'stop_processing' },
        ],
        stopProcessing: true,
      }),
    )
    const third = service.create(
      baseRule({
        name: '不应执行',
        conditions: [{ field: 'subject', operator: 'contains', value: '报价' }],
        actions: [{ type: 'apply_label', value: '后续' }],
      }),
    )
    const result = service.executeForMessage('m1')
    expect(result.matchedRuleIds).toEqual([first.id, second.id])
    expect(result.stopped).toBe(true)
    expect(result.aiSkipped).toBe(true)
    expect(result.hitIds).toHaveLength(2)
    expect(result.actions.map((action) => action.ok)).toEqual([true, true, true, true])
    const labels = (
      db.prepare('SELECT l.name FROM message_labels ml JOIN labels l ON l.id = ml.label_id ORDER BY l.name').all() as Array<{ name: string }>
    ).map((row) => row.name)
    expect(labels).toEqual(['客户'])
    expect(labels).not.toContain('后续')
    expect((db.prepare('SELECT folder_id FROM messages WHERE id = ?').get('m1') as { folder_id: string }).folder_id).toBe('f-archive')
    expect(JSON.parse((db.prepare('SELECT flags FROM messages WHERE id = ?').get('m1') as { flags: string }).flags).seen).toBe(true)
    expect((db.prepare('SELECT COUNT(*) AS c FROM pending_ops').get() as { c: number }).c).toBe(2)
    expect(service.get(first.id).hitCount).toBe(1)
    expect(service.get(first.id).lastHitAt).toBe(now)
    expect(service.get(second.id).hitCount).toBe(1)
    expect(service.get(third.id).hitCount).toBe(0)
    expect(service.listHits({ ruleId: first.id })).toHaveLength(1)

    const repeated = service.executeForMessage('m1')
    expect(repeated.matchedRuleIds).toEqual([])
    expect(repeated.skippedRuleIds).toEqual([first.id, second.id, third.id].filter((id) => id !== third.id))
    expect(service.get(first.id).hitCount).toBe(1)
    expect((db.prepare('SELECT COUNT(*) AS c FROM rule_hits').get() as { c: number }).c).toBe(2)
  })

  it('停止处理时允许 AI 继续执行（mailActionOnStopAi）', () => {
    seedMessage('m1')
    service.create(
      baseRule({
        name: '停止但保留 AI',
        actions: [{ type: 'stop_processing' }],
        stopProcessing: true,
        mailActionOnStopAi: true,
      }),
    )
    const result = service.executeForMessage('m1')
    expect(result.stopped).toBe(true)
    expect(result.aiSkipped).toBe(false)
  })

  it('单个动作失败时记录错误并继续执行其他动作', () => {
    seedMessage('m1')
    service.create(
      baseRule({
        name: '容错规则',
        actions: [
          { type: 'move_to', value: '不存在的文件夹' },
          { type: 'apply_label', value: '仍执行' },
        ],
      }),
    )
    const result = service.executeForMessage('m1')
    expect(result.actions[0]).toMatchObject({ type: 'move_to', ok: false })
    expect(result.actions[0].error).toContain('目标文件夹不存在')
    expect(result.actions[1]).toMatchObject({ type: 'apply_label', ok: true })
    const labels = db.prepare('SELECT name FROM labels').all() as Array<{ name: string }>
    expect(labels.map((row) => row.name)).toContain('仍执行')
    const hit = service.listHits({ ruleId: result.matchedRuleIds[0] })[0]
    expect(hit.actionsResult[0].ok).toBe(false)
    expect(hit.actionsResult[1].ok).toBe(true)
  })

  it('命中记录保留最近 1000 条并清理 90 天前记录', () => {
    seedMessage('m1')
    const rule = service.create(baseRule())
    const insert = db.prepare(
      `INSERT INTO rule_hits(id, rule_id, message_id, actions_result_json, hit_at, created_at)
       VALUES (?, ?, ?, '[]', ?, ?)`,
    )
    db.transaction(() => {
      for (let index = 0; index < 1005; index += 1) {
        insert.run(`hit-${index}`, rule.id, `m-${index}`, now - index * 1000, now - index * 1000)
      }
      insert.run('hit-old', rule.id, 'm-old', now - 91 * 86_400_000, now - 91 * 86_400_000)
    })()
    expect(service.pruneHits()).toBeGreaterThan(0)
    expect((db.prepare('SELECT COUNT(*) AS c FROM rule_hits').get() as { c: number }).c).toBe(1000)
    expect(db.prepare("SELECT id FROM rule_hits WHERE id = 'hit-old'").get()).toBeUndefined()
    expect(db.prepare("SELECT id FROM rule_hits WHERE id = 'hit-0'").get()).toBeTruthy()
  })

  it('对现有邮件运行一次：分批、进度、不重复命中并支持取消', async () => {
    seedMessage('m1', { subject: '报价 1' })
    seedMessage('m2', { subject: '报价 2' })
    seedMessage('m3', { subject: '报价 3' })
    seedMessage('m4', { subject: '通知', from: { name: '李雷', email: 'lilei@example.com' } })
    service.create(baseRule({ name: '归档报价', actions: [{ type: 'move_to', value: '归档' }] }))
    const preview = service.previewExisting({ accountId: 'a1' })
    expect(preview).toMatchObject({ total: 4, matched: 3 })

    const progress: Array<{ processed: number; total: number }> = []
    const result = await service.runExisting({
      accountId: 'a1',
      batchSize: 2,
      onProgress: (event) => progress.push({ processed: event.processed, total: event.total }),
    })
    expect(result).toMatchObject({ total: 4, processed: 4, matched: 3, skipped: 0, failed: 0, cancelled: false, hits: 3 })
    expect(progress.length).toBeGreaterThanOrEqual(1)
    expect(progress[progress.length - 1]).toEqual({ processed: 4, total: 4 })
    const archived = db.prepare("SELECT id, folder_id FROM messages WHERE id IN ('m1','m2','m3') ORDER BY id").all() as Array<{
      id: string
      folder_id: string
    }>
    expect(archived.every((row) => row.folder_id === 'f-archive')).toBe(true)
    expect((db.prepare("SELECT folder_id FROM messages WHERE id = 'm4'").get() as { folder_id: string }).folder_id).toBe('f1')

    const second = await service.runExisting({ accountId: 'a1', batchSize: 2 })
    expect(second).toMatchObject({ total: 4, processed: 4, matched: 0, skipped: 3, hits: 0 })
    expect((db.prepare('SELECT COUNT(*) AS c FROM rule_hits').get() as { c: number }).c).toBe(3)

    seedMessage('m5', { subject: '报价 5' })
    seedMessage('m6', { subject: '报价 6' })
    const controller = new AbortController()
    const cancelled = await service.runExisting({
      accountId: 'a1',
      batchSize: 1,
      signal: controller.signal,
      onProgress: (event) => {
        if (event.processed >= 1) controller.abort()
      },
    })
    expect(cancelled.cancelled).toBe(true)
    expect(cancelled.processed).toBeLessThan(cancelled.total)
  })
})
