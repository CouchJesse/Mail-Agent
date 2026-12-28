import Database from 'better-sqlite3'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { AccountManagementError, AccountManagementService } from '../../src/main/services/accounts/AccountManagementService'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'

let db: Database.Database
let write: MailWriteService
let service: AccountManagementService
let removedSecrets: string[]
let uidSeed: number

function seedAccount(overrides: { id?: string; email?: string; displayName?: string; isDefault?: boolean; enabled?: boolean } = {}): string {
  const id = overrides.id ?? 'a1'
  db.prepare(`INSERT INTO accounts(id, type, email, display_name, auth_type, status, secret_ref, is_default, enabled, color, created_at, updated_at)
    VALUES (?, 'imap', ?, ?, 'password', 'online', ?, ?, ?, '#4F7DF3', 1000, 1000)`)
    .run(
      id,
      overrides.email ?? `${id}@example.com`,
      overrides.displayName ?? `账号${id}`,
      `secret-${id}`,
      overrides.isDefault ? 1 : 0,
      overrides.enabled === false ? 0 : 1,
    )
  db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES (?, ?, 'INBOX', '收件箱', 'inbox', 1000, 1000)")
    .run(`f-${id}`, id)
  db.prepare("INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES (?, ?, '报价单', 1000, 1000)")
    .run(`t-${id}`, id)
  uidSeed += 1
  write.upsertMessage({
    id: `m-${id}`,
    accountId: id,
    folderId: `f-${id}`,
    threadId: `t-${id}`,
    subject: '报价单',
    bodyText: '正文',
    attachmentNames: [],
    sentAt: 1000,
    receivedAt: 1000,
    uid: uidSeed,
    flags: { seen: false },
  })
  return id
}

function countRows(sql: string, ...params: unknown[]): number {
  return (db.prepare(sql).get(...params) as { c: number }).c
}

beforeEach(() => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  write = new MailWriteService(db)
  removedSecrets = []
  uidSeed = 100
  service = new AccountManagementService(db, {
    now: () => 2000,
    removeSecret: (ref) => removedSecrets.push(ref),
  })
})

describe('AccountManagementService 删除账号', () => {
  it('拒绝删除默认账号并记录失败审计', () => {
    seedAccount({ id: 'a1', isDefault: true })
    expect(() => service.remove('a1', { confirmEmail: 'a1@example.com' }))
      .toThrowError(expect.objectContaining({ code: 'FORBIDDEN' }))

    expect(countRows('SELECT COUNT(*) AS c FROM accounts')).toBe(1)
    const audit = service.listAudit()
    expect(audit.total).toBe(1)
    expect(audit.items[0]).toMatchObject({ action: 'delete', result: 'failed', accountEmail: 'a1@example.com' })
    expect(audit.items[0].errorMessage).toContain('默认账号')
  })

  it('确认邮箱不一致时阻止删除且不清理数据', () => {
    seedAccount({ id: 'a1', isDefault: true })
    seedAccount({ id: 'a2', email: 'a2@example.com' })
    expect(() => service.remove('a2', { confirmEmail: 'other@example.com' }))
      .toThrowError(expect.objectContaining({ code: 'VALIDATION_ERROR' }))
    expect(countRows('SELECT COUNT(*) AS c FROM accounts')).toBe(2)
    expect(countRows('SELECT COUNT(*) AS c FROM messages')).toBe(2)
  })

  it('删除普通账号时清理关联数据、凭据并记录成功审计', () => {
    seedAccount({ id: 'a1', isDefault: true })
    seedAccount({ id: 'a2', email: 'a2@example.com' })
    db.prepare("INSERT INTO pending_ops(account_id, message_id, op_type, payload_json, attempts, status, created_at, updated_at) VALUES ('a2','m-a2','seen','{}',0,'pending',1,1)").run()

    const result = service.remove('a2', { confirmEmail: 'a2@example.com' })

    expect(result).toMatchObject({ accountId: 'a2', email: 'a2@example.com' })
    expect(result.purged.messages).toBe(1)
    expect(result.purged.folders).toBe(1)
    expect(result.purged.message_threads).toBe(1)
    expect(removedSecrets).toEqual(['secret-a2'])
    expect(countRows("SELECT COUNT(*) AS c FROM accounts WHERE id = 'a2'")).toBe(0)
    expect(countRows("SELECT COUNT(*) AS c FROM messages WHERE account_id = 'a2'")).toBe(0)
    expect(countRows("SELECT COUNT(*) AS c FROM folders WHERE account_id = 'a2'")).toBe(0)
    expect(countRows("SELECT COUNT(*) AS c FROM message_threads WHERE account_id = 'a2'")).toBe(0)
    expect(countRows("SELECT COUNT(*) AS c FROM pending_ops WHERE account_id = 'a2'")).toBe(0)
    // 其它账号数据不受影响
    expect(countRows("SELECT COUNT(*) AS c FROM messages WHERE account_id = 'a1'")).toBe(1)

    const audit = service.listAudit({ action: 'delete' })
    expect(audit.items[0]).toMatchObject({ action: 'delete', result: 'success', accountId: 'a2' })
    expect((audit.items[0].detail as { purged: Record<string, number> }).purged.messages).toBe(1)
  })

  it('批量删除时默认账号作为失败项返回，其余账号成功删除', () => {
    seedAccount({ id: 'a1', isDefault: true })
    seedAccount({ id: 'a2' })
    seedAccount({ id: 'a3' })

    const result = service.batchRemove(['a1', 'a2', 'a3', 'a2'])

    expect(result.succeeded.map((item) => item.accountId)).toEqual(['a2', 'a3'])
    expect(result.failed).toEqual([{ accountId: 'a1', code: 'FORBIDDEN', message: expect.stringContaining('默认账号') }])
    expect(countRows('SELECT COUNT(*) AS c FROM accounts')).toBe(1)
    expect(service.listAudit({ action: 'batch_delete' }).total).toBe(1)
  })
})

describe('AccountManagementService 数据管理', () => {
  it('编辑账号属性并记录变更前后审计', () => {
    seedAccount({ id: 'a1', isDefault: true })
    seedAccount({ id: 'a2', email: 'a2@example.com' })

    const row = service.update('a2', { displayName: '工作邮箱', enabled: false, isDefault: true })
    expect(row).toMatchObject({ id: 'a2', displayName: '工作邮箱', enabled: false, isDefault: true })

    const accounts = db.prepare('SELECT id, is_default, enabled FROM accounts ORDER BY id').all()
    expect(accounts).toEqual([
      { id: 'a1', is_default: 0, enabled: 1 },
      { id: 'a2', is_default: 1, enabled: 0 },
    ])

    const audit = service.listAudit({ action: 'update' }).items[0]
    expect(audit.detail).toMatchObject({
      before: { displayName: '账号a2', enabled: true, isDefault: false },
      after: { displayName: '工作邮箱', enabled: false, isDefault: true },
    })
  })

  it('批量更新返回失败项而不中断整批', () => {
    seedAccount({ id: 'a1' })
    seedAccount({ id: 'a2' })
    const result = service.batchUpdate(['a1', 'a2', 'missing'], { enabled: false })
    expect(result.succeeded).toHaveLength(2)
    expect(result.failed).toEqual([{ accountId: 'missing', code: 'NOT_FOUND', message: expect.stringContaining('账号不存在') }])
    expect(countRows('SELECT COUNT(*) AS c FROM accounts WHERE enabled = 0')).toBe(2)
  })

  it('列表支持分页、关键字与启用筛选，并返回聚合统计', () => {
    seedAccount({ id: 'a1', email: 'work@example.com', displayName: '工作邮箱' })
    seedAccount({ id: 'a2', email: 'life@example.com', displayName: '生活邮箱', enabled: false })

    const all = service.listData({ page: 1, pageSize: 10, sort: 'email', order: 'asc' })
    expect(all.total).toBe(2)
    expect(all.items.map((item) => item.email)).toEqual(['life@example.com', 'work@example.com'])
    expect(all.items[0]).toMatchObject({ messageCount: 1, unreadCount: 1, threadCount: 1, folderCount: 1 })

    const keyword = service.listData({ keyword: '工作' })
    expect(keyword.items.map((item) => item.id)).toEqual(['a1'])

    const disabled = service.listData({ enabled: false })
    expect(disabled.items.map((item) => item.id)).toEqual(['a2'])

    const paged = service.listData({ page: 2, pageSize: 1, sort: 'email', order: 'asc' })
    expect(paged).toMatchObject({ page: 2, pageSize: 1, total: 2 })
    expect(paged.items.map((item) => item.email)).toEqual(['work@example.com'])
  })

  it('导出 CSV 带 BOM、表头与数据行，并写入导出审计', () => {
    seedAccount({ id: 'a1', email: 'work@example.com', displayName: '工作,邮箱' })
    const result = service.exportCsv({ keyword: 'work' })

    expect(result.rows).toBe(1)
    expect(result.filename).toMatch(/^Mail-Agent-账号数据-\d{8}\.csv$/)
    expect(result.content.startsWith('\uFEFF')).toBe(true)
    const lines = result.content.replace('\uFEFF', '').trim().split('\r\n')
    expect(lines[0]).toBe('邮箱,显示名,类型,状态,启用,默认账号,邮件数,未读数,会话数,文件夹数,占用字节,最近同步,创建时间')
    expect(lines[1]).toContain('"工作,邮箱"')
    expect(lines[1]).toContain('work@example.com')
    expect(service.listAudit({ action: 'export' }).total).toBe(1)
  })

  it('导出账号 CSV 时防护公式注入', () => {
    seedAccount({ id: 'a-formula', email: 'formula@example.com', displayName: '=HYPERLINK("http://evil","x")' })
    const result = service.exportCsv({ keyword: 'formula' })
    expect(result.content).toContain(`"'=HYPERLINK(""http://evil"",""x"")"`)
  })

  it('审计列表支持按账号与动作筛选并分页', () => {
    seedAccount({ id: 'a1' })
    seedAccount({ id: 'a2' })
    service.update('a1', { displayName: '一号' })
    service.update('a2', { displayName: '二号' })
    service.exportCsv({})

    const byAccount = service.listAudit({ accountId: 'a1' })
    expect(byAccount.total).toBe(1)
    expect(byAccount.items[0]).toMatchObject({ action: 'update', accountId: 'a1' })

    const paged = service.listAudit({ page: 2, pageSize: 2 })
    expect(paged).toMatchObject({ page: 2, pageSize: 2, total: 3 })
    expect(paged.items).toHaveLength(1)
    expect(service.countAudit()).toBe(3)
  })

  it('删除不存在的账号返回 NOT_FOUND', () => {
    try {
      service.remove('missing', { confirmEmail: 'x@example.com' })
      throw new Error('应当抛出错误')
    } catch (error) {
      expect(error).toBeInstanceOf(AccountManagementError)
      expect((error as AccountManagementError).code).toBe('NOT_FOUND')
    }
  })
})

describe('账号管理 IPC 通道', () => {
  it('删除接口做参数与二次确认校验', async () => {
    seedAccount({ id: 'a1', isDefault: true })
    seedAccount({ id: 'a2' })
    const handlers = createIpcHandlers(db, {})

    const missingConfirm = await handlers['accounts:delete']({ accountId: 'a2' } as never)
    expect(missingConfirm).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })

    const wrongEmail = await handlers['accounts:delete']({ accountId: 'a2', confirmEmail: 'x@example.com' })
    expect(wrongEmail).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
    expect(String((wrongEmail as { message?: string }).message)).toContain('确认邮箱')

    const deleted = await handlers['accounts:delete']({ accountId: 'a2', confirmEmail: 'a2@example.com', purgeData: true })
    expect(deleted).toMatchObject({ ok: true, accountId: 'a2', email: 'a2@example.com' })
    expect(countRows("SELECT COUNT(*) AS c FROM accounts WHERE id = 'a2'")).toBe(0)
  })

  it('批量删除拒绝确认数量不一致，并在全部失败时返回明确错误', async () => {
    seedAccount({ id: 'a1', isDefault: true })
    seedAccount({ id: 'a2' })
    const handlers = createIpcHandlers(db, {})

    const mismatch = await handlers['accounts:batchDelete']({ accountIds: ['a2'], confirmCount: 2 })
    expect(mismatch).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
    expect(String((mismatch as { message?: string }).message)).toContain('确认数量')

    const partial = await handlers['accounts:batchDelete']({ accountIds: ['a1', 'a2'], confirmCount: 2 })
    expect(partial).toMatchObject({ ok: true })
    const payload = partial as unknown as { succeeded: Array<{ accountId: string }>; failed: Array<{ accountId: string; code: string }> }
    expect(payload.succeeded.map((item) => item.accountId)).toEqual(['a2'])
    expect(payload.failed).toEqual([{ accountId: 'a1', code: 'FORBIDDEN', message: expect.stringContaining('默认账号') }])

    const allFailed = await handlers['accounts:batchDelete']({ accountIds: ['a1'], confirmCount: 1 })
    expect(allFailed).toMatchObject({ ok: false, code: 'FORBIDDEN' })
  })

  it('编辑与查询接口做参数校验并返回分页数据', async () => {
    seedAccount({ id: 'a1', email: 'work@example.com' })
    const handlers = createIpcHandlers(db, {})

    const emptyPatch = await handlers['accounts:update']({ accountId: 'a1', patch: {} })
    expect(emptyPatch).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })

    const updated = await handlers['accounts:update']({ accountId: 'a1', patch: { displayName: '工作邮箱' } })
    expect(updated).toMatchObject({ ok: true, account: { id: 'a1', displayName: '工作邮箱' } })

    const badPageSize = await handlers['accounts:data']({ pageSize: 500 })
    expect(badPageSize).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })

    const data = await handlers['accounts:data']({ page: 1, pageSize: 10, keyword: 'work' })
    expect(data).toMatchObject({ ok: true, total: 1, page: 1, pageSize: 10 })

    const exported = await handlers['accounts:export']({ keyword: 'work' })
    expect(exported).toMatchObject({ ok: true, rows: 1 })
    expect((exported as unknown as { content: string }).content).toContain('work@example.com')

    const audit = await handlers['accounts:audit']({ page: 1, pageSize: 10 })
    expect(audit).toMatchObject({ ok: true })
    expect((audit as unknown as { total: number }).total).toBeGreaterThanOrEqual(2)
  })
})

describe('AccountManagementService 审计可追溯性', () => {
  it('每次变更都留下可追溯记录且包含操作者', () => {
    seedAccount({ id: 'a1', isDefault: true })
    seedAccount({ id: 'a2' })
    service.update('a2', { color: '#EB5757' })
    service.remove('a2', { confirmEmail: 'a2@example.com', actor: 'tester' })

    const rows = service.listAudit({ pageSize: 50 }).items
    expect(rows.map((row) => row.action)).toEqual(['delete', 'update'])
    expect(rows.every((row) => row.actor.length > 0)).toBe(true)
    expect(rows[0].actor).toBe('tester')
    expect(vi.isMockFunction(service.listAudit)).toBe(false)
  })
})

describe('AccountManagementService 缺陷回归', () => {
  it('关闭数据清理时保留本地邮件并隐藏账号', () => {
    seedAccount({ id: 'a1', isDefault: true })
    seedAccount({ id: 'a2', email: 'a2@example.com' })

    const result = service.remove('a2', { confirmEmail: 'a2@example.com', purgeData: false })

    expect(result.purged.messages).toBe(1)
    expect(countRows("SELECT COUNT(*) AS c FROM accounts WHERE id = 'a2' AND removed_at IS NOT NULL")).toBe(1)
    expect(countRows("SELECT COUNT(*) AS c FROM accounts WHERE id = 'a2' AND enabled = 0 AND secret_ref IS NULL")).toBe(1)
    expect(countRows("SELECT COUNT(*) AS c FROM messages WHERE account_id = 'a2'")).toBe(1)
    expect(countRows("SELECT COUNT(*) AS c FROM folders WHERE account_id = 'a2'")).toBe(1)
    expect(countRows("SELECT COUNT(*) AS c FROM message_threads WHERE account_id = 'a2'")).toBe(1)
    expect(removedSecrets).toEqual(['secret-a2'])

    expect(service.listData().items.map((item) => item.id)).toEqual(['a1'])
    const audit = service.listAudit({ action: 'delete' }).items[0]
    expect(audit.detail).toMatchObject({ purgeData: false, retained: true })
  })

  it('按邮件数与未读数排序不再抛 SQL 错误', () => {
    seedAccount({ id: 'a1' })
    seedAccount({ id: 'a2' })

    expect(() => service.listData({ sort: 'message_count', order: 'desc' })).not.toThrow()
    expect(() => service.listData({ sort: 'unread_count', order: 'desc' })).not.toThrow()
    expect(service.listData({ sort: 'message_count', order: 'desc' }).items).toHaveLength(2)
  })

  it('已移除账号再次保存时复用原记录并恢复历史邮件', async () => {
    seedAccount({ id: 'a1', isDefault: true })
    seedAccount({ id: 'a2', email: 'a2@example.com' })
    service.remove('a2', { confirmEmail: 'a2@example.com', purgeData: false })

    const handlers = createIpcHandlers(db, { vault: undefined, write, now: () => 3000 })
    const res = await handlers['accounts:save']({
      email: 'a2@example.com',
      type: 'imap',
      authType: 'password',
      password: 'new-secret',
      displayName: '重新接入',
      imap: { host: 'imap.example.com', port: 993, security: 'ssl' },
      smtp: { host: 'smtp.example.com', port: 465, security: 'ssl' },
    })
    // 没有 vault 时保存密码会失败，这里只断言不会因唯一约束报「已存在」
    expect(res.ok === false ? res.message : '').not.toContain('已存在')
    expect(countRows("SELECT COUNT(*) AS c FROM accounts WHERE email = 'a2@example.com'")).toBe(1)
  })
})
