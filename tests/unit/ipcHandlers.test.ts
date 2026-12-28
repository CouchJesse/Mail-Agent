import { describe, it, expect, beforeEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { SearchService } from '../../src/main/services/SearchService'
import { VaultService, type CryptoProvider } from '../../src/main/security/vault'
import { createIpcHandlers, type IpcHandlerDeps } from '../../src/main/ipc/registerHandlers'

const fakeCrypto: CryptoProvider = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
  decrypt: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
}

function fakeConnectivity(): NonNullable<IpcHandlerDeps['connectivity']> {
  const ok = { ok: true, category: 'ok' as const, latencyMs: 3 }
  return {
    testImap: vi.fn(async () => ok),
    testSmtp: vi.fn(async () => ok),
    testPop3: vi.fn(async () => ok),
  }
}

describe('ipc handlers', () => {
  let db: Database.Database
  let write: MailWriteService
  let search: SearchService
  let vault: VaultService
  let connectivity: ReturnType<typeof fakeConnectivity>
  let handlers: ReturnType<typeof createIpcHandlers>
  let sentMessages: Array<Record<string, unknown>>

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(db, migrations)
    write = new MailWriteService(db)
    search = new SearchService(db)
    vault = new VaultService(db, fakeCrypto)
    connectivity = fakeConnectivity()
    sentMessages = []
    const secretRef = vault.store('mail-password')
    db.prepare("INSERT INTO accounts(id, type, email, display_name, imap_host, imap_port, imap_security, smtp_host, smtp_port, smtp_security, auth_type, username, secret_ref, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','工作邮箱','imap.example.com',993,'ssl','smtp.example.com',465,'ssl','password','me@example.com',?,'online',1,1)").run(secretRef)
    db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f1','a1','INBOX','收件箱','inbox',1,1)").run()
    db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f2','a1','Archive','归档','archive',1,1)").run()
    db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('ftrash','a1','Trash','已删除','trash',1,1)").run()
    db.prepare("INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t1','a1','报价单',1,1)").run()
    db.prepare("INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t2','a1','项目周报',1,1)").run()
    write.upsertMessage({
      id: 'm1', accountId: 'a1', folderId: 'f1', threadId: 't1', subject: '2026年度报价单',
      bodyText: '请查收附件中的报价明细', attachmentNames: ['quote.pdf'], sentAt: 100, receivedAt: 100,
      from: [{ name: '王敏', email: 'wang@partner.cn' }], to: [{ name: '我', email: 'me@example.com' }],
      messageId: '<m1@example.com>', remoteId: '101', uid: 101, flags: { seen: false },
    })
    write.upsertMessage({
      id: 'm2', accountId: 'a1', folderId: 'f1', threadId: 't2', subject: '项目周报',
      bodyText: '本周完成联调', attachmentNames: [], sentAt: 200, receivedAt: 200,
      from: [{ name: '李四', email: 'lisi@example.com' }], to: [{ name: '我', email: 'me@example.com' }],
      messageId: '<m2@example.com>', remoteId: '102', uid: 102, flags: { seen: true, flagged: true },
    })
    write.upsertMessage({
      id: 'm1b', accountId: 'a1', folderId: 'f1', threadId: 't1', subject: 'Re: 2026年度报价单',
      bodyText: '已收到，稍后回复', attachmentNames: [], sentAt: 300, receivedAt: 300,
      from: [{ name: '我', email: 'me@example.com' }], to: [{ name: '王敏', email: 'wang@partner.cn' }],
      messageId: '<m1b@example.com>', remoteId: '103', uid: 103, flags: { seen: true },
    })
    handlers = createIpcHandlers(db, {
      vault,
      write,
      search,
      connectivity,
      // 单元测试不启动真实后台回写定时器
      flushTrigger: { schedule: () => undefined },
      createSmtpTransport: () => ({
        sendMail: async (message) => {
          sentMessages.push(message)
          return { messageId: '<sent-1@example.com>' }
        },
        close: () => undefined,
      }),
    })
  })

  it('accounts:list returns accounts without any credential fields', async () => {
    const res = await handlers['accounts:list']()
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.accounts).toHaveLength(1)
    expect(res.accounts[0]).toMatchObject({ id: 'a1', email: 'me@example.com', displayName: '工作邮箱' })
    expect(JSON.stringify(res.accounts)).not.toContain('secret')
  })

  it('accounts:save stores password in vault and never writes plaintext', async () => {
    const res = await handlers['accounts:save']({
      type: 'imap',
      email: 'new@qq.com',
      displayName: 'QQ 邮箱',
      providerPreset: 'qq',
      imap: { host: 'imap.qq.com', port: 993, security: 'ssl' },
      smtp: { host: 'smtp.qq.com', port: 465, security: 'ssl' },
      authType: 'password',
      username: 'new@qq.com',
      password: 's3cret-auth-code',
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    const row = db.prepare('SELECT * FROM accounts WHERE id = ?').get(res.account.id) as Record<string, unknown>
    expect(String(row.secret_ref)).not.toBe('')
    expect(JSON.stringify(row)).not.toContain('s3cret-auth-code')
    const secret = db.prepare('SELECT cipher FROM secrets WHERE ref = ?').get(row.secret_ref as string) as { cipher: string }
    expect(secret.cipher).not.toBe('s3cret-auth-code')
    expect(vault.reveal(row.secret_ref as string)).toBe('s3cret-auth-code')
    expect(JSON.stringify(res.account)).not.toContain('s3cret-auth-code')

    const list = await handlers['accounts:list']()
    expect(list.ok && JSON.stringify(list)).not.toContain('s3cret-auth-code')
  })

  it('accounts:save keeps existing secret when updating without password', async () => {
    const created = await handlers['accounts:save']({
      type: 'imap', email: 'keep@qq.com', authType: 'password', username: 'keep@qq.com', password: 'keep-pass',
    })
    expect(created.ok).toBe(true)
    if (!created.ok) return
    const before = db.prepare('SELECT secret_ref FROM accounts WHERE id = ?').get(created.account.id) as { secret_ref: string }
    const updated = await handlers['accounts:save']({
      id: created.account.id, type: 'imap', email: 'keep@qq.com', displayName: '改名', authType: 'password', username: 'keep@qq.com',
    })
    expect(updated.ok).toBe(true)
    const after = db.prepare('SELECT secret_ref, display_name FROM accounts WHERE id = ?').get(created.account.id) as { secret_ref: string; display_name: string }
    expect(after.secret_ref).toBe(before.secret_ref)
    expect(after.display_name).toBe('改名')
    expect(vault.reveal(after.secret_ref)).toBe('keep-pass')
  })

  it('mail:listMessages filters by folder and smart view, sorts and paginates with cursor', async () => {
    const all = await handlers['mail:listMessages']({ folderId: 'f1', sort: 'time', order: 'desc' })
    expect(all.ok).toBe(true)
    if (!all.ok) return
    expect(all.total).toBe(3)
    expect(all.items.map((m) => m.id)).toEqual(['m1b', 'm2', 'm1'])
    expect(all.items.find((m) => m.id === 'm1')).toMatchObject({ unread: true, starred: false, threadCount: 2 })

    const unread = await handlers['mail:listMessages']({ folderId: 'f1', smartView: 'unread' })
    expect(unread.ok && unread.items.map((m) => m.id)).toEqual(['m1'])

    const starred = await handlers['mail:listMessages']({ smartView: 'starred' })
    expect(starred.ok && starred.items.map((m) => m.id)).toEqual(['m2'])

    const withAttachments = await handlers['mail:listMessages']({ smartView: 'attachment' })
    expect(withAttachments.ok && withAttachments.items.map((m) => m.id)).toEqual(['m1'])

    const bySender = await handlers['mail:listMessages']({ folderId: 'f1', sort: 'sender', order: 'asc' })
    expect(bySender.ok && bySender.items.map((m) => m.id)).toEqual(['m2', 'm1b', 'm1'])

    const page1 = await handlers['mail:listMessages']({ folderId: 'f1', limit: 2 })
    expect(page1.ok).toBe(true)
    if (!page1.ok) return
    expect(page1.items).toHaveLength(2)
    expect(page1.total).toBe(3)
    expect(page1.nextCursor).toBe('2')
    const page2 = await handlers['mail:listMessages']({ folderId: 'f1', limit: 2, cursor: page1.nextCursor })
    expect(page2.ok).toBe(true)
    if (!page2.ok) return
    expect(page2.items.map((m) => m.id)).toEqual(['m1'])
    expect(page2.nextCursor).toBeNull()
  })

  it('mail:getThread returns full messages in ascending time order', async () => {
    const res = await handlers['mail:getThread']({ messageId: 'm1' })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.threadId).toBe('t1')
    expect(res.messages.map((m) => m.id)).toEqual(['m1', 'm1b'])
    expect(res.messages[0].bodyText).toContain('报价明细')
  })

  it('mail:applyAction updates local state and writes pending_ops', async () => {
    const seen = await handlers['mail:applyAction']({ messageId: 'm1', action: 'seen', value: true })
    expect(seen.ok).toBe(true)
    const flagged = await handlers['mail:applyAction']({ messageId: 'm1', action: 'flagged', value: true })
    expect(flagged.ok).toBe(true)
    const moved = await handlers['mail:applyAction']({ messageId: 'm1', action: 'move', folderId: 'f2' })
    expect(moved.ok).toBe(true)
    const removed = await handlers['mail:applyAction']({ messageId: 'm2', action: 'delete' })
    expect(removed.ok).toBe(true)

    const m1 = db.prepare('SELECT folder_id, flags FROM messages WHERE id = ?').get('m1') as { folder_id: string; flags: string }
    expect(m1.folder_id).toBe('f2')
    expect(JSON.parse(m1.flags)).toMatchObject({ seen: true, flagged: true })

    const m2 = db.prepare('SELECT folder_id, flags FROM messages WHERE id = ?').get('m2') as { folder_id: string; flags: string }
    expect(m2.folder_id).toBe('ftrash')
    expect(JSON.parse(m2.flags).deleted).toBe(true)

    const ops = db.prepare('SELECT op_type, status FROM pending_ops ORDER BY id ASC').all() as Array<{ op_type: string; status: string }>
    expect(ops.map((o) => o.op_type)).toEqual(['seen', 'flagged', 'moved', 'deleted'])
    expect(ops.every((o) => o.status === 'pending')).toBe(true)
  })

  it('mail:applyAction 后目录缓存计数随已读/删除/移动同步更新', async () => {
    const counts = (folderId: string) =>
      db.prepare('SELECT total_count, unread_count FROM folders WHERE id = ?').get(folderId)

    // 初始：f1 三封中只有 m1 未读
    expect(counts('f1')).toEqual({ total_count: 0, unread_count: 0 })
    await handlers['mail:applyAction']({ messageId: 'm1', action: 'seen', value: true })
    expect(counts('f1')).toEqual({ total_count: 3, unread_count: 0 })

    // 标记未读后未读数应回升
    await handlers['mail:applyAction']({ messageId: 'm1', action: 'seen', value: false })
    expect(counts('f1')).toEqual({ total_count: 3, unread_count: 1 })

    // 删除 m2：源目录总数减少，目标目录（已删除）新增一封已读邮件
    await handlers['mail:applyAction']({ messageId: 'm2', action: 'delete' })
    expect(counts('f1')).toEqual({ total_count: 2, unread_count: 1 })
    expect(counts('ftrash')).toEqual({ total_count: 1, unread_count: 0 })

    // 目录级“全部标记已读”同样要重算计数
    await handlers['mail:folderAction']({ action: 'markSeen', folderId: 'f1' })
    expect(counts('f1')).toEqual({ total_count: 2, unread_count: 0 })
  })

  it('mail:applyAction 移动与撤销删除后源/目标目录计数保持准确', async () => {
    const counts = (folderId: string) =>
      db.prepare('SELECT total_count, unread_count FROM folders WHERE id = ?').get(folderId)

    await handlers['mail:applyAction']({ messageId: 'm1', action: 'move', folderId: 'f2' })
    expect(counts('f1')).toEqual({ total_count: 2, unread_count: 0 })
    expect(counts('f2')).toEqual({ total_count: 1, unread_count: 1 })

    await handlers['mail:applyAction']({ messageId: 'm1', action: 'restore', folderId: 'f1' })
    expect(counts('f1')).toEqual({ total_count: 3, unread_count: 1 })
    expect(counts('f2')).toEqual({ total_count: 0, unread_count: 0 })
  })

  it('send:queue 立即通过 SMTP 投递并写入已发送，定时邮件保持 scheduled', async () => {
    const now = Date.now()
    const immediate = await handlers['send:queue']({
      accountId: 'a1',
      draft: { subject: '报价确认', bodyText: '见附件', to: ['wang@partner.cn'], cc: [] },
    })
    expect(immediate.ok).toBe(true)
    if (!immediate.ok) return
    expect(immediate.state).toBe('sent')
    expect(immediate.messageId).toBe('<sent-1@example.com>')
    expect(sentMessages).toHaveLength(1)
    expect(sentMessages[0]).toMatchObject({ to: ['wang@partner.cn'], subject: '报价确认' })
    const row = db.prepare('SELECT * FROM outbox WHERE id = ?').get(immediate.id) as Record<string, string>
    expect(row.account_id).toBe('a1')
    expect(row.state).toBe('sent')
    expect(JSON.parse(row.draft_json).subject).toBe('报价确认')
    const sentFolder = db.prepare("SELECT id FROM folders WHERE account_id = 'a1' AND role = 'sent'").get() as { id: string } | undefined
    expect(sentFolder).toBeTruthy()
    const sentCopy = db.prepare('SELECT subject, folder_id FROM messages WHERE source = ?').get('send') as { subject: string; folder_id: string } | undefined
    expect(sentCopy).toMatchObject({ subject: '报价确认', folder_id: sentFolder?.id })

    const scheduled = await handlers['send:queue']({
      accountId: 'a1',
      draft: { subject: '定时发送', bodyText: '稍后发', to: ['wang@partner.cn'], cc: [] },
      scheduledAt: now + 3_600_000,
    })
    expect(scheduled.ok).toBe(true)
    if (!scheduled.ok) return
    expect(scheduled.state).toBe('scheduled')
    expect(sentMessages).toHaveLength(1)
  })

  it('search:query hits the FTS index', async () => {
    search.rebuildFts()
    const res = await handlers['search:query']({ query: '报价单', mode: 'keyword' })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.items.map((i) => i.id)).toContain('m1')
    expect(res.items[0].matchedIn).toContain('subject')
  })

  it('settings:get and settings:set round-trip JSON values', async () => {
    const absent = await handlers['settings:get']({ key: 'ui.mailLayout' })
    expect(absent).toEqual({ ok: true, value: null })
    const set = await handlers['settings:set']({ key: 'ui.mailLayout', value: { left: 240, center: 380 } })
    expect(set).toEqual({ ok: true })
    const got = await handlers['settings:get']({ key: 'ui.mailLayout' })
    expect(got).toEqual({ ok: true, value: { left: 240, center: 380 } })
  })

  it('accounts:test maps connectivity results and rejects invalid payload', async () => {
    const res = await handlers['accounts:test']({
      protocol: 'imap', host: 'imap.qq.com', port: 993, security: 'ssl', username: 'u', password: 'p',
    })
    expect(res).toMatchObject({ ok: true, result: { ok: true, category: 'ok' } })
    expect(connectivity.testImap).toHaveBeenCalledWith({
      endpoint: { host: 'imap.qq.com', port: 993, security: 'ssl' }, username: 'u', password: 'p',
    })
    const bad = await handlers['accounts:test']({ protocol: 'ftp' })
    expect(bad).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
  })

  it('mail:listFolders returns visible folders ordered by role', async () => {
    db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, hidden, created_at, updated_at) VALUES ('fhidden','a1','Hidden','隐藏','custom',1,1,1)").run()
    db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('fcustom','a1','Custom','自定义','custom',1,1)").run()
    const res = await handlers['mail:listFolders']({ accountId: 'a1' })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.folders.map((f) => f.id)).toEqual(['f1', 'f2', 'ftrash', 'fcustom'])
    expect(res.folders[0]).toMatchObject({
      accountId: 'a1',
      name: '收件箱',
      role: 'inbox',
      unreadCount: 1,
      totalCount: 3,
    })
    const bad = await handlers['mail:listFolders']({ accountId: '' })
    expect(bad).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
  })

  it('returns NOT_AVAILABLE for ai:test without provider and validates agent channels', async () => {
    await expect(handlers['ai:test']({})).resolves.toMatchObject({ ok: false, code: 'NOT_AVAILABLE' })
    await expect(handlers['agent:send']({})).resolves.toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
    await expect(handlers['agent:stop']({})).resolves.toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
    await expect(handlers['agent:confirmAction']({})).resolves.toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
  })

  it('search:semantic falls back to keyword search when AI is not configured', async () => {
    search.rebuildFts()
    const res = await handlers['search:semantic']({ query: '2026年度报价单' })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.fallback).toBe(true)
    expect(res.fallbackReason).toBe('ai_unavailable')
    expect(res.hint).toContain('关键词')
    expect(res.items.map((item) => item.id)).toContain('m1')
  })
})
