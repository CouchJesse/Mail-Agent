import { describe, expect, it } from 'vitest'

import {
  getFolderMenuPermissions,
  getMessageMenuState,
  recountMockFolders,
  resolveMessageContextIds,
} from '../../src/renderer/lib/mailContextMenu'
import type { Account, Email } from '../../src/renderer/lib/mock-data'

function email(overrides: Partial<Email> & Pick<Email, 'id'>): Email {
  return {
    accountId: 'a1',
    folderId: 'inbox',
    threadId: overrides.id,
    from: { name: '发件人', email: 'sender@example.com' },
    to: 'me@example.com',
    subject: overrides.id,
    snippet: '',
    body: [],
    time: '10:00',
    timeFull: '2026-12-24 10:00',
    unread: false,
    starred: false,
    important: 'medium',
    labels: [],
    attachments: [],
    threadCount: 1,
    ...overrides,
  }
}

describe('邮件右键目标与菜单状态', () => {
  it('右键未勾选的邮件时只操作该邮件，右键已勾选邮件时保留多选', () => {
    expect(resolveMessageContextIds('m3', ['m1', 'm2'])).toEqual(['m3'])
    expect(resolveMessageContextIds('m2', ['m1', 'm2'])).toEqual(['m1', 'm2'])
    expect(resolveMessageContextIds('m1', [])).toEqual(['m1'])
  })

  it('单封邮件开放查看/回复/转发，多封邮件禁用这些单封操作', () => {
    const single = getMessageMenuState([email({ id: 'm1', unread: true })], { inbox: 'inbox' })
    expect(single).toMatchObject({ single: true, canReply: true, markRead: true, markUnread: false })

    const multiple = getMessageMenuState(
      [email({ id: 'm1', unread: true }), email({ id: 'm2', starred: true })],
      { inbox: 'inbox' },
    )
    expect(multiple.single).toBe(false)
    expect(multiple.canReply).toBe(false)
    expect(multiple.markRead).toBe(true)
    expect(multiple.markUnread).toBe(true)
    expect(multiple.starLabel).toBe('标记为星标')
  })

  it('全部已加星时显示取消星标；已删除目录只允许永久删除，归档目录禁用重复归档', () => {
    const deleted = getMessageMenuState(
      [email({ id: 'm1', folderId: 'trash', starred: true })],
      { trash: 'trash' },
    )
    expect(deleted.starLabel).toBe('取消星标')
    expect(deleted.canDelete).toBe(false)
    expect(deleted.canPurge).toBe(true)

    const archived = getMessageMenuState(
      [email({ id: 'm2', folderId: 'archive' })],
      { archive: 'archive' },
    )
    expect(archived.canArchive).toBe(false)
    expect(archived.canPurge).toBe(false)
    expect(archived.canDelete).toBe(true)
  })
})

describe('目录右键菜单权限', () => {
  it('自定义目录允许新建、重命名、删除、清空与全部已读', () => {
    expect(getFolderMenuPermissions({ id: 'custom-1', role: 'custom', unread: 2, total: 5 })).toEqual({
      refresh: true,
      create: true,
      rename: true,
      remove: true,
      clear: true,
      markAllRead: true,
    })
  })

  it('系统目录禁止重命名和删除，仅收件箱可新建子目录', () => {
    expect(getFolderMenuPermissions({ id: 'inbox', role: 'inbox', unread: 0, total: 0 })).toMatchObject({
      create: true,
      rename: false,
      remove: false,
      clear: false,
      markAllRead: false,
    })
    expect(getFolderMenuPermissions({ id: 'sent', role: 'sent', unread: 0, total: 3 })).toMatchObject({
      create: false,
      rename: false,
      remove: false,
      clear: true,
    })
  })
})

describe('演示数据目录计数', () => {
  it('移动、复制或删除后重新计算每个目录的总数和未读数', () => {
    const accounts: Account[] = [
      {
        id: 'a1',
        name: '工作邮箱',
        email: 'work@example.com',
        color: 'bg-chart-1',
        status: 'online',
        protocol: 'IMAP/SMTP',
        unread: 99,
        folders: [
          { id: 'inbox', name: '收件箱', role: 'inbox', total: 99, unread: 99 },
          { id: 'archive', name: '归档', role: 'archive', total: 0, unread: 0 },
        ],
      },
    ]
    const next = recountMockFolders(accounts, [
      email({ id: 'm1', folderId: 'inbox', unread: true }),
      email({ id: 'm2', folderId: 'archive', unread: false }),
    ])
    expect(next[0].folders).toEqual([
      expect.objectContaining({ id: 'inbox', total: 1, unread: 1 }),
      expect.objectContaining({ id: 'archive', total: 1, unread: 0 }),
    ])
    expect(next[0].unread).toBe(1)
  })
})
