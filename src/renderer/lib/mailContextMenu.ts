import { resolveFolderRole } from '@/lib/mailView'
import type { Account, Email, Folder } from '@/lib/mock-data'

export interface FolderMenuPermissions {
  refresh: boolean
  create: boolean
  rename: boolean
  remove: boolean
  clear: boolean
  markAllRead: boolean
}

export function getFolderMenuPermissions(
  folder: Pick<Folder, 'id' | 'role' | 'unread' | 'total'>,
): FolderMenuPermissions {
  const role = resolveFolderRole(folder)
  return {
    refresh: true,
    create: role === 'inbox' || role === 'custom',
    rename: role === 'custom',
    remove: role === 'custom',
    clear: (folder.total ?? 0) > 0,
    markAllRead: (folder.unread ?? 0) > 0,
  }
}

export function resolveMessageContextIds(messageId: string, checkedIds: string[]): string[] {
  return checkedIds.includes(messageId) ? [...checkedIds] : [messageId]
}

export interface MessageMenuState {
  single: boolean
  canReply: boolean
  markRead: boolean
  markUnread: boolean
  starLabel: '标记为星标' | '取消星标'
  canDelete: boolean
  canPurge: boolean
  canArchive: boolean
}

export function getMessageMenuState(
  emails: Email[],
  folderRoles: Record<string, string | undefined>,
): MessageMenuState {
  const roleOf = (email: Email) =>
    resolveFolderRole({ id: email.folderId, role: folderRoles[email.folderId] })
  return {
    single: emails.length === 1,
    canReply: emails.length === 1,
    markRead: emails.some((email) => email.unread),
    markUnread: emails.some((email) => !email.unread),
    starLabel: emails.length > 0 && emails.every((email) => email.starred) ? '取消星标' : '标记为星标',
    canDelete: !emails.every((email) => roleOf(email) === 'trash'),
    canPurge: emails.length > 0 && emails.every((email) => roleOf(email) === 'trash'),
    canArchive: !emails.every((email) => roleOf(email) === 'archive'),
  }
}

// 演示模式下也保持目录计数与邮件列表一致，便于右键操作后立即反馈结果
export function recountMockFolders(accounts: Account[], emails: Email[]): Account[] {
  return accounts.map((account) => {
    const accountEmails = emails.filter((email) => email.accountId === account.id)
    const folders = account.folders.map((folder) => {
      const folderEmails = accountEmails.filter((email) => email.folderId === folder.id)
      return {
        ...folder,
        total: folderEmails.length,
        unread: folderEmails.filter((email) => email.unread).length,
      }
    })
    return {
      ...account,
      folders,
      unread: folders
        .filter((folder) => resolveFolderRole(folder) === 'inbox')
        .reduce((total, folder) => total + (folder.unread ?? 0), 0),
    }
  })
}
