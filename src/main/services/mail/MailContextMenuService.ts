import crypto from 'node:crypto'
import type Database from 'better-sqlite3'

import type { FolderDto } from '../../../shared/ipcContracts'
import { MailWriteService } from '../data-access/MailWriteService'

interface MailContextMenuOptions {
  now?: () => number
  createId?: (prefix: string) => string
}

interface FolderRow {
  id: string
  account_id: string
  remote_path: string | null
  name: string
  role: string
  parent_id: string | null
  delimiter: string | null
  hidden: number
  created_at: number
  updated_at: number
}

export class MailContextMenuService {
  private readonly write: MailWriteService
  private readonly now: () => number
  private readonly createId: (prefix: string) => string

  constructor(private readonly db: Database.Database, options: MailContextMenuOptions = {}) {
    this.now = options.now ?? Date.now
    this.createId = options.createId ?? ((prefix) => `${prefix}:${crypto.randomUUID()}`)
    this.write = new MailWriteService(db)
  }

  private folder(folderId: string): FolderRow {
    const row = this.db.prepare('SELECT * FROM folders WHERE id = ?').get(folderId) as FolderRow | undefined
    if (!row) throw new Error('目录不存在或已被删除')
    return row
  }

  private toDto(row: FolderRow): FolderDto {
    const counts = this.db.prepare(
      `SELECT COUNT(*) AS total,
        SUM(CASE WHEN json_extract(flags, '$.seen') IS NOT 1 THEN 1 ELSE 0 END) AS unread
       FROM messages WHERE folder_id = ?`,
    ).get(row.id) as { total: number; unread: number | null }
    return {
      id: row.id,
      accountId: row.account_id,
      name: row.name,
      role: row.role,
      parentId: row.parent_id,
      unreadCount: counts.unread ?? 0,
      totalCount: counts.total,
    }
  }

  private requiredName(name: string | undefined): string {
    const value = name?.trim() ?? ''
    if (!value) throw new Error('目录名称不能为空')
    if (value.length > 80) throw new Error('目录名称不能超过 80 个字符')
    return value
  }

  createFolder(
    input: { accountId: string; parentFolderId: string; name: string },
    remote?: { path: string; delimiter: string },
  ): FolderDto {
    const name = this.requiredName(input.name)
    const parent = this.folder(input.parentFolderId)
    if (parent.account_id !== input.accountId) throw new Error('父目录不属于当前邮箱账号')
    const now = this.now()
    const id = this.createId('folder')
    this.db.prepare(
      `INSERT INTO folders(id, account_id, remote_path, name, role, parent_id, delimiter, hidden, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'custom', ?, ?, 0, ?, ?)`,
    ).run(id, input.accountId, remote?.path ?? null, name, input.parentFolderId, remote?.delimiter ?? null, now, now)
    return this.toDto(this.folder(id))
  }

  renameFolder(folderId: string, name: string, options: { remotePath?: string } = {}): FolderDto {
    const value = this.requiredName(name)
    return this.db.transaction(() => {
      const folder = this.folder(folderId)
      if (folder.role !== 'custom') throw new Error('系统目录不能重命名')
      const now = this.now()
      if (options.remotePath && folder.remote_path) {
        const oldPath = folder.remote_path
        const newPath = options.remotePath
        const delimiter = folder.delimiter || '/'
        const childPrefix = oldPath + delimiter
        const rows = this.db
          .prepare('SELECT id, remote_path FROM folders WHERE account_id = ? AND remote_path IS NOT NULL')
          .all(folder.account_id) as Array<{ id: string; remote_path: string }>
        const updateRemote = this.db.prepare('UPDATE folders SET remote_path = ?, updated_at = ? WHERE id = ?')
        for (const row of rows) {
          if (row.id === folderId || !row.remote_path.startsWith(childPrefix)) continue
          updateRemote.run(newPath + row.remote_path.slice(oldPath.length), now, row.id)
        }
        this.db
          .prepare('UPDATE folders SET name = ?, remote_path = ?, updated_at = ? WHERE id = ?')
          .run(value, newPath, now, folderId)
      } else {
        this.db.prepare('UPDATE folders SET name = ?, updated_at = ? WHERE id = ?').run(value, now, folderId)
      }
      return this.toDto(this.folder(folderId))
    })()
  }

  descendantFolderIds(folderId: string): string[] {
    const root = this.folder(folderId)
    const ids = [folderId]
    for (let index = 0; index < ids.length; index += 1) {
      const children = this.db.prepare('SELECT id FROM folders WHERE parent_id = ?').all(ids[index]) as Array<{ id: string }>
      for (const child of children) {
        if (!ids.includes(child.id)) ids.push(child.id)
      }
    }
    // 远端层级不一定已映射为 parent_id（历史数据）；按远端路径前缀补全目录树。
    if (root.remote_path) {
      const prefix = root.remote_path + (root.delimiter || '/')
      const remoteRows = this.db
        .prepare('SELECT id, remote_path FROM folders WHERE account_id = ? AND remote_path IS NOT NULL')
        .all(root.account_id) as Array<{ id: string; remote_path: string }>
      for (const row of remoteRows) {
        if (row.remote_path.startsWith(prefix) && !ids.includes(row.id)) ids.push(row.id)
      }
    }
    return ids
  }

  private trashFolder(accountId: string): FolderRow {
    const row = this.db.prepare("SELECT * FROM folders WHERE account_id = ? AND role = 'trash' LIMIT 1").get(accountId) as FolderRow | undefined
    if (!row) throw new Error('当前账号缺少已删除目录，无法安全执行该操作')
    return row
  }

  deleteFolder(
    folderId: string,
    options: { purgeMessages?: boolean } = {},
  ): { deletedFolderIds: string[]; affectedMessages: number } {
    return this.db.transaction(() => {
      const folder = this.folder(folderId)
      if (folder.role !== 'custom') throw new Error('系统目录不能删除')
      const deletedFolderIds = this.descendantFolderIds(folderId)
      const placeholders = deletedFolderIds.map(() => '?').join(',')
      let affectedMessages = 0
      if (options.purgeMessages) {
        // 远端 DELETE 已让服务端邮件不可恢复，本地镜像同步清理，不能假装它们仍在已删除中可恢复。
        affectedMessages = this.db.prepare(
          `DELETE FROM messages WHERE folder_id IN (${placeholders})`,
        ).run(...deletedFolderIds).changes
        if (affectedMessages > 0) this.write.nextVersion()
      } else {
        const trash = this.trashFolder(folder.account_id)
        affectedMessages = this.db.prepare(
          `UPDATE messages SET folder_id = ?, updated_at = ?, data_version = ? WHERE folder_id IN (${placeholders})`,
        ).run(trash.id, this.now(), this.write.nextVersion(), ...deletedFolderIds).changes
      }
      this.db.prepare(`DELETE FROM folders WHERE id IN (${placeholders})`).run(...deletedFolderIds)
      return { deletedFolderIds, affectedMessages }
    })()
  }

  markAllSeen(folderId: string): number {
    return this.db.transaction(() => {
      this.folder(folderId)
      const rows = this.db.prepare('SELECT id, flags FROM messages WHERE folder_id = ?').all(folderId) as Array<{ id: string; flags: string }>
      const update = this.db.prepare('UPDATE messages SET flags = ?, data_version = ?, updated_at = ? WHERE id = ?')
      const version = this.write.nextVersion()
      let affected = 0
      for (const row of rows) {
        const flags = { ...JSON.parse(row.flags || '{}'), seen: true } as Record<string, boolean>
        affected += update.run(JSON.stringify(flags), version, this.now(), row.id).changes
      }
      return affected
    })()
  }

  emptyFolder(folderId: string): { affected: number; mode: 'trash' | 'purge' } {
    return this.db.transaction((): { affected: number; mode: 'trash' | 'purge' } => {
      const folder = this.folder(folderId)
      const ids = (this.db.prepare('SELECT id FROM messages WHERE folder_id = ?').all(folderId) as Array<{ id: string }>).map((row) => row.id)
      if (ids.length === 0) return { affected: 0, mode: folder.role === 'trash' ? ('purge' as const) : ('trash' as const) }
      const placeholders = ids.map(() => '?').join(',')
      if (folder.role === 'trash') {
        const affected = this.db.prepare(`DELETE FROM messages WHERE id IN (${placeholders})`).run(...ids).changes
        this.write.nextVersion()
        return { affected, mode: 'purge' }
      }
      const trash = this.trashFolder(folder.account_id)
      const affected = this.db.prepare(
        `UPDATE messages SET folder_id = ?, updated_at = ?, data_version = ? WHERE id IN (${placeholders})`,
      ).run(trash.id, this.now(), this.write.nextVersion(), ...ids).changes
      return { affected, mode: 'trash' }
    })()
  }

  // 撤销删除：清除删除标记并将邮件放回原目录
  restoreMessage(messageId: string, destinationFolderId: string): void {
    this.db.transaction(() => {
      const row = this.db.prepare('SELECT account_id, flags FROM messages WHERE id = ?').get(messageId) as
        | { account_id: string; flags: string | null }
        | undefined
      if (!row) throw new Error('邮件不存在或已被永久删除，无法撤销')
      const destination = this.folder(destinationFolderId)
      if (destination.account_id !== row.account_id) throw new Error('不能跨邮箱账号恢复邮件')
      const flags = { ...(JSON.parse(row.flags || '{}') as Record<string, unknown>), deleted: false }
      this.db.prepare('UPDATE messages SET folder_id = ?, flags = ?, data_version = ?, updated_at = ? WHERE id = ?')
        .run(destinationFolderId, JSON.stringify(flags), this.write.nextVersion(), this.now(), messageId)
    })()
  }

  copyMessage(messageId: string, destinationFolderId: string): string {
    return this.db.transaction(() => {
      const row = this.db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId) as Record<string, unknown> | undefined
      if (!row) throw new Error('邮件不存在或已被删除')
      const destination = this.folder(destinationFolderId)
      if (destination.account_id !== row.account_id) throw new Error('不能跨邮箱账号复制邮件')
      const copiedId = this.createId('copy')
      const now = this.now()
      const copiedRow = {
        ...row,
        id: copiedId,
        folder_id: destinationFolderId,
        data_version: this.write.nextVersion(),
        created_at: now,
        updated_at: now,
      }
      const columns = Object.keys(copiedRow)
      this.db.prepare(
        `INSERT INTO messages (${columns.join(',')}) VALUES (${columns.map((column) => `@${column}`).join(',')})`,
      ).run(copiedRow)

      const attachments = this.db.prepare('SELECT * FROM attachments WHERE message_id = ?').all(messageId) as Array<Record<string, unknown>>
      for (const attachment of attachments) {
        const copied = { ...attachment, id: this.createId('attachment'), message_id: copiedId }
        const columns = Object.keys(copied)
        this.db.prepare(
          `INSERT INTO attachments (${columns.join(',')}) VALUES (${columns.map((column) => `@${column}`).join(',')})`,
        ).run(copied)
      }
      this.db.prepare('INSERT INTO message_labels(message_id, label_id, source, created_at) SELECT ?, label_id, source, ? FROM message_labels WHERE message_id = ?').run(copiedId, now, messageId)
      const aiMeta = this.db.prepare('SELECT * FROM message_ai_meta WHERE message_id = ?').get(messageId) as Record<string, unknown> | undefined
      if (aiMeta) {
        const copied = { ...aiMeta, message_id: copiedId, updated_at: now }
        const columns = Object.keys(copied)
        this.db.prepare(
          `INSERT INTO message_ai_meta (${columns.join(',')}) VALUES (${columns.map((column) => `@${column}`).join(',')})`,
        ).run(copied)
      }
      return copiedId
    })()
  }

  purgeMessages(messageIds: string[]): number {
    if (messageIds.length === 0) return 0
    return this.db.transaction(() => {
      const placeholders = messageIds.map(() => '?').join(',')
      const affected = this.db.prepare(`DELETE FROM messages WHERE id IN (${placeholders})`).run(...messageIds).changes
      this.write.nextVersion()
      return affected
    })()
  }
}
