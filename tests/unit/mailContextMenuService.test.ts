import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'
import { MailContextMenuService } from '../../src/main/services/mail/MailContextMenuService'
import { IPC_CHANNELS } from '../../src/shared/ipcChannels'
import type { PrintEmailRequest } from '../../src/shared/ipcContracts'

describe('目录与邮件右键操作服务', () => {
  let db: Database.Database
  let service: MailContextMenuService

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(db, migrations)
    service = new MailContextMenuService(db, { now: () => 1000, createId: (() => {
      let index = 0
      return (prefix: string) => `${prefix}-${++index}`
    })() })
    db.prepare("INSERT INTO accounts(id, type, email, auth_type, created_at, updated_at) VALUES ('a1', 'imap', 'a@example.com', 'password', 1, 1)").run()
    for (const [id, name, role] of [
      ['inbox-a1', '收件箱', 'inbox'],
      ['custom-1', '项目', 'custom'],
      ['trash-a1', '已删除', 'trash'],
      ['archive-a1', '归档', 'archive'],
    ] as const) {
      db.prepare('INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)').run(id, 'a1', name, role)
    }
    for (const [id, folderId, flags] of [
      ['m1', 'custom-1', '{}'],
      ['m2', 'trash-a1', '{"seen":true}'],
    ] as const) {
      db.prepare('INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES (?, ?, ?, 1, 1)').run(`t-${id}`, 'a1', id)
      db.prepare(`INSERT INTO messages(id, account_id, folder_id, thread_id, subject, from_json, to_json, flags, sent_at, received_at, created_at, updated_at)
        VALUES (?, 'a1', ?, ?, ?, '[]', '[]', ?, 1, 1, 1, 1)`).run(id, folderId, `t-${id}`, id, flags)
    }
  })

  afterEach(() => db.close())

  it('创建子目录、重命名自定义目录并拒绝重命名系统目录', () => {
    const created = service.createFolder({ accountId: 'a1', parentFolderId: 'custom-1', name: '子目录' })
    expect(created).toMatchObject({ accountId: 'a1', name: '子目录', role: 'custom', parentId: 'custom-1' })
    expect(db.prepare('SELECT parent_id FROM folders WHERE id = ?').get(created.id)).toEqual({ parent_id: 'custom-1' })

    const renamed = service.renameFolder(created.id, '重命名目录')
    expect(renamed.name).toBe('重命名目录')
    expect(() => service.renameFolder('inbox-a1', '非法')).toThrow('系统目录不能重命名')
  })

  it('删除自定义目录时递归删除子目录，并将邮件移入已删除以便恢复', () => {
    const child = service.createFolder({ accountId: 'a1', parentFolderId: 'custom-1', name: '子目录' })
    const result = service.deleteFolder('custom-1')
    expect(result.deletedFolderIds).toEqual(expect.arrayContaining(['custom-1', child.id]))
    expect(db.prepare("SELECT folder_id FROM messages WHERE id = 'm1'").get()).toEqual({ folder_id: 'trash-a1' })
    expect(db.prepare("SELECT COUNT(*) AS c FROM folders WHERE id IN ('custom-1', ?)").get(child.id)).toEqual({ c: 0 })
  })

  it('目录全部已读只修改该目录邮件', () => {
    expect(service.markAllSeen('custom-1')).toBe(1)
    expect(JSON.parse((db.prepare("SELECT flags FROM messages WHERE id = 'm1'").get() as { flags: string }).flags).seen).toBe(true)
    expect(JSON.parse((db.prepare("SELECT flags FROM messages WHERE id = 'm2'").get() as { flags: string }).flags).seen).toBe(true)
  })

  it('普通目录清空移入已删除，清空已删除目录才永久移除', () => {
    expect(service.emptyFolder('custom-1')).toEqual({ affected: 1, mode: 'trash' })
    expect(db.prepare("SELECT folder_id FROM messages WHERE id = 'm1'").get()).toEqual({ folder_id: 'trash-a1' })
    expect(service.emptyFolder('trash-a1')).toEqual({ affected: 2, mode: 'purge' })
    expect(db.prepare("SELECT COUNT(*) AS c FROM messages WHERE folder_id = 'trash-a1'").get()).toEqual({ c: 0 })
  })

  it('复制邮件保留原件，永久删除只移除目标邮件', () => {
    const copiedId = service.copyMessage('m1', 'archive-a1')
    expect(copiedId).not.toBe('m1')
    expect(db.prepare("SELECT folder_id, subject FROM messages WHERE id = ?").get(copiedId)).toEqual({ folder_id: 'archive-a1', subject: 'm1' })
    expect(db.prepare("SELECT folder_id FROM messages WHERE id = 'm1'").get()).toEqual({ folder_id: 'custom-1' })
    expect(service.purgeMessages([copiedId])).toBe(1)
    expect(db.prepare("SELECT COUNT(*) AS c FROM messages WHERE id = 'm1'").get()).toEqual({ c: 1 })
  })

  it('撤销删除清除删除标记并恢复到原目录，拒绝跨账号恢复', async () => {
    const handlers = createIpcHandlers(db, { now: () => 1000 })
    const deleted = await handlers['mail:applyAction']({ messageId: 'm1', action: 'delete' })
    expect(deleted).toMatchObject({ ok: true })
    expect(db.prepare("SELECT folder_id FROM messages WHERE id = 'm1'").get()).toEqual({ folder_id: 'trash-a1' })
    expect(JSON.parse((db.prepare("SELECT flags FROM messages WHERE id = 'm1'").get() as { flags: string }).flags).deleted).toBe(true)

    service.restoreMessage('m1', 'custom-1')
    expect(db.prepare("SELECT folder_id FROM messages WHERE id = 'm1'").get()).toEqual({ folder_id: 'custom-1' })
    expect(JSON.parse((db.prepare("SELECT flags FROM messages WHERE id = 'm1'").get() as { flags: string }).flags).deleted).toBe(false)

    db.prepare("INSERT INTO accounts(id, type, email, auth_type, created_at, updated_at) VALUES ('a2', 'imap', 'b@example.com', 'password', 1, 1)").run()
    db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('inbox-a2', 'a2', '收件箱', 'inbox', 1, 1)").run()
    expect(() => service.restoreMessage('m1', 'inbox-a2')).toThrow('不能跨邮箱账号恢复邮件')
  })

  it('撤销删除通过 IPC 恢复邮件到原目录', async () => {
    const handlers = createIpcHandlers(db, { now: () => 1000 })
    await handlers['mail:applyAction']({ messageId: 'm1', action: 'delete' })
    const restored = await handlers['mail:applyAction']({ messageId: 'm1', action: 'restore', folderId: 'custom-1' })
    expect(restored).toMatchObject({ ok: true })
    expect(db.prepare("SELECT folder_id FROM messages WHERE id = 'm1'").get()).toEqual({ folder_id: 'custom-1' })

    const missingFolder = await handlers['mail:applyAction']({ messageId: 'm1', action: 'restore' })
    expect(missingFolder).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
  })

  it('缺少已删除目录时删除操作返回可读错误，不影响邮件数据', async () => {
    const handlers = createIpcHandlers(db, { now: () => 1000 })
    db.prepare("INSERT INTO accounts(id, type, email, auth_type, created_at, updated_at) VALUES ('a3', 'imap', 'c@example.com', 'password', 1, 1)").run()
    db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('inbox-a3', 'a3', '收件箱', 'inbox', 1, 1)").run()
    db.prepare("INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t-m3', 'a3', 'm3', 1, 1)").run()
    db.prepare(`INSERT INTO messages(id, account_id, folder_id, thread_id, subject, from_json, to_json, flags, sent_at, received_at, created_at, updated_at)
      VALUES ('m3', 'a3', 'inbox-a3', 't-m3', 'm3', '[]', '[]', '{}', 1, 1, 1, 1)`).run()

    const result = await handlers['mail:applyAction']({ messageId: 'm3', action: 'delete' })
    expect(result).toMatchObject({ ok: false, message: '未找到已删除文件夹，无法删除邮件' })
    expect(db.prepare("SELECT folder_id FROM messages WHERE id = 'm3'").get()).toEqual({ folder_id: 'inbox-a3' })
  })

  it('通过 IPC 为邮件添加与移除标签', async () => {
    expect(IPC_CHANNELS).toContain('mail:label')
    const handlers = createIpcHandlers(db, { now: () => 1000 })

    const added = await handlers['mail:label']({ messageIds: ['m1'], labelName: '待跟进' })
    expect(added).toMatchObject({ ok: true, updated: 1, failed: 0 })
    expect(
      db
        .prepare("SELECT l.name AS name FROM message_labels ml JOIN labels l ON l.id = ml.label_id WHERE ml.message_id = 'm1'")
        .get(),
    ).toEqual({ name: '待跟进' })

    const removed = await handlers['mail:label']({ messageIds: ['m1'], labelName: '待跟进', value: false })
    expect(removed).toMatchObject({ ok: true, updated: 1 })
    expect(db.prepare("SELECT COUNT(*) AS c FROM message_labels WHERE message_id = 'm1'").get()).toEqual({ c: 0 })

    const missing = await handlers['mail:label']({ messageIds: ['missing-id'], labelName: '待跟进' })
    expect(missing).toMatchObject({ ok: false })
  })

  it('打印通过 IPC 转交主进程打印实现，空内容与缺少实现时返回可读错误', async () => {
    expect(IPC_CHANNELS).toContain('mail:print')
    const received: PrintEmailRequest[] = []
    const handlers = createIpcHandlers(db, {
      now: () => 1000,
      printEmail: async (request) => {
        received.push(request)
        return { printed: true }
      },
    })

    const printed = await handlers['mail:print']({ subject: '报价单', text: '正文', from: 'a@example.com' })
    expect(printed).toMatchObject({ ok: true, printed: true })
    expect(received[0]).toMatchObject({ subject: '报价单', text: '正文', from: 'a@example.com' })

    const empty = await handlers['mail:print']({ subject: '空邮件' })
    expect(empty).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })

    const unavailable = await createIpcHandlers(db, { now: () => 1000 })['mail:print']({
      subject: '报价单',
      text: '正文',
    })
    expect(unavailable).toMatchObject({ ok: false, code: 'NOT_AVAILABLE' })
  })

  it('已删除邮件不再出现在标签视图的列表结果中', async () => {
    const handlers = createIpcHandlers(db, { now: () => 1000 })
    await handlers['mail:label']({ messageIds: ['m1', 'm2'], labelName: '待跟进' })
    const list = await handlers['mail:listMessages']({ label: '待跟进' })
    expect(list).toMatchObject({ ok: true })
    const ids = (list as { items: Array<{ id: string }> }).items.map((item) => item.id)
    expect(ids).toEqual(['m1'])
  })

  it('IPC 注册目录动作，并支持复制和永久删除邮件', async () => {
    expect(IPC_CHANNELS).toContain('mail:folderAction')
    const handlers = createIpcHandlers(db, { now: () => 1000 })
    const created = await handlers['mail:folderAction']({ action: 'create', accountId: 'a1', parentFolderId: 'custom-1', name: 'IPC 子目录' })
    expect(created).toMatchObject({ ok: true, folder: { name: 'IPC 子目录', parentId: 'custom-1' } })

    const copied = await handlers['mail:applyAction']({ messageId: 'm1', action: 'copy', folderId: 'archive-a1' })
    expect(copied).toMatchObject({ ok: true })
    const copiedId = (copied as { messageId?: string }).messageId
    expect(copiedId).toBeTruthy()
    expect(db.prepare('SELECT folder_id FROM messages WHERE id = ?').get(copiedId)).toEqual({ folder_id: 'archive-a1' })

    const purged = await handlers['mail:applyAction']({ messageId: copiedId, action: 'purge' })
    expect(purged).toMatchObject({ ok: true })
    expect(db.prepare('SELECT COUNT(*) AS c FROM messages WHERE id = ?').get(copiedId)).toEqual({ c: 0 })
  })
})
