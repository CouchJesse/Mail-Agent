import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'
import type { RuleRunEvent } from '../../src/shared/p6Contracts'

const now = new Date(2026, 11, 22, 12, 0, 0, 0).getTime()
let db: Database.Database
let write: MailWriteService
let events: RuleRunEvent[]
let handlers: ReturnType<typeof createIpcHandlers>

function addMessage(id: string, subject: string, fromEmail = 'wang@client.cn'): void {
  const threadId = `t-${id}`
  db.prepare('INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES (?, ?, ?, 1, 1)').run(
    threadId,
    'a1',
    subject,
  )
  write.upsertMessage({
    id,
    accountId: 'a1',
    folderId: 'f1',
    threadId,
    subject,
    bodyText: '正文',
    attachmentNames: [],
    sentAt: now - 3_600_000,
    receivedAt: now - 3_600_000,
    from: [{ name: '王敏', email: fromEmail }],
    to: [{ name: '我', email: 'me@example.com' }],
  })
  db.prepare('UPDATE messages SET body_loaded = 1 WHERE id = ?').run(id)
}

beforeEach(() => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  write = new MailWriteService(db)
  events = []
  db.prepare("INSERT INTO accounts(id, type, email, display_name, auth_type, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','我','password','online',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1','a1','收件箱','inbox',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f-archive','a1','归档','archive',1,1)").run()
  handlers = createIpcHandlers(db, {
    vault: undefined,
    write,
    now: () => now,
    emitRulesEvent: (event) => events.push(event),
  })
})

afterEach(() => {
  db.close()
})

const baseRule = {
  name: '归档报价',
  accountId: 'a1',
  enabled: true,
  matchMode: 'all' as const,
  conditions: [{ field: 'from' as const, operator: 'contains' as const, value: 'wang@' }],
  actions: [{ type: 'move_to' as const, value: '归档' }],
  stopProcessing: false,
}

describe('规则 IPC', () => {
  it('规则列表、保存校验、重排与删除', async () => {
    const empty = await handlers['rules:list']({})
    expect(empty.ok && empty.rules).toEqual([])
    expect(empty.ok && empty.sampleCount).toBe(0)

    const invalid = await handlers['rules:save']({ rule: { ...baseRule, name: '' } })
    expect(invalid).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })

    const saved = await handlers['rules:save']({ rule: baseRule })
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    expect(saved.rule.name).toBe('归档报价')
    expect(saved.rule.sortOrder).toBe(1)

    const second = await handlers['rules:save']({ rule: { ...baseRule, name: '第二规则', actions: [{ type: 'mark_read' }] } })
    expect(second.ok).toBe(true)
    if (!second.ok) return

    const duplicate = await handlers['rules:save']({ rule: { ...baseRule, name: '归档报价' } })
    expect(duplicate).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })

    const reordered = await handlers['rules:reorder']({ ruleIds: [second.rule.id, saved.rule.id] })
    expect(reordered.ok).toBe(true)
    if (reordered.ok) expect(reordered.rules.map((rule) => rule.id)).toEqual([second.rule.id, saved.rule.id])

    const badReorder = await handlers['rules:reorder']({ ruleIds: [saved.rule.id] })
    expect(badReorder).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })

    const updated = await handlers['rules:save']({
      id: saved.rule.id,
      rule: { ...baseRule, name: '归档报价改', enabled: false },
    })
    expect(updated.ok && updated.rule.enabled).toBe(false)
    expect(updated.ok && updated.rule.name).toBe('归档报价改')

    const deleted = await handlers['rules:delete']({ id: saved.rule.id })
    expect(deleted.ok && deleted.deleted).toBe(true)
    const missing = await handlers['rules:delete']({ id: saved.rule.id })
    expect(missing).toMatchObject({ ok: false, code: 'NOT_FOUND' })
  })

  it('预览、对现有邮件运行进度事件、命中记录与清空样例', async () => {
    addMessage('m1', '报价一')
    addMessage('m2', '报价二')
    addMessage('m3', '通知', 'lilei@example.com')
    const saved = await handlers['rules:save']({ rule: baseRule })
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    const ruleId = saved.rule.id

    const preview = await handlers['rules:previewRun']({ ruleIds: [ruleId], accountId: 'a1' })
    expect(preview).toMatchObject({ ok: true, total: 3, matched: 2 })

    const run = await handlers['rules:runExisting']({ runId: 'run-test-1', ruleIds: [ruleId], accountId: 'a1', batchSize: 1 })
    expect(run).toMatchObject({ ok: true, total: 3, processed: 3, matched: 2, skipped: 0, failed: 0, hits: 2 })
    expect(events.some((event) => event.type === 'progress' && event.runId === 'run-test-1')).toBe(true)
    const doneEvent = events.find((event) => event.type === 'done' && event.runId === 'run-test-1')
    expect(doneEvent?.type === 'done' ? doneEvent.result.hits : 0).toBe(2)

    const hitIds = db.prepare("SELECT folder_id FROM messages WHERE id IN ('m1','m2')").all() as Array<{ folder_id: string }>
    expect(hitIds.every((row) => row.folder_id === 'f-archive')).toBe(true)

    const list = await handlers['rules:list']({})
    expect(list.ok && list.rules[0].hitCount).toBe(2)

    const hits = await handlers['rules:hits']({ ruleId, limit: 100 })
    expect(hits.ok && hits.hits).toHaveLength(2)
    if (hits.ok) {
      expect(hits.hits[0].ruleDeleted).toBe(false)
      expect(hits.hits[0].messageSubject).toBeTruthy()
      expect(hits.hits[0].actionsResult[0]).toMatchObject({ type: 'move_to', ok: true })
    }

    const cleared = await handlers['rules:clearHits']({ ruleId })
    expect(cleared.ok && cleared.cleared).toBe(2)
    const after = await handlers['rules:hits']({ ruleId })
    expect(after.ok && after.hits).toEqual([])

    db.prepare(
      `INSERT INTO ai_correction_samples(id, message_id, original_category, corrected_category, original_importance, corrected_importance, snippet, created_at)
       VALUES ('s1', NULL, '通知', '待处理', '中', '高', '摘要', 1)`,
    ).run()
    const samples = await handlers['rules:clearSamples']({})
    expect(samples.ok && samples.cleared).toBe(1)
    const listAfter = await handlers['rules:list']({})
    expect(listAfter.ok && listAfter.sampleCount).toBe(0)

    const cancelMissing = await handlers['rules:runCancel']({ runId: 'not-running' })
    expect(cancelMissing).toMatchObject({ ok: true, cancelled: false })
  })

  it('IPC 参数校验拒绝非法载荷', async () => {
    const bad = await handlers['rules:save']({ rule: { ...baseRule, conditions: [] } })
    expect(bad).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
    const badHits = await handlers['rules:hits']({ ruleId: '' })
    expect(badHits).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
    const badRun = await handlers['rules:runExisting']({ batchSize: 0 })
    expect(badRun).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
  })
})
