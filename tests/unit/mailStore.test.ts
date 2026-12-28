import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  applySmartView,
  buildSidebarLabels,
  buildSmartViews,
  countSmartViews,
  matchesQuery,
  parseFolderKey,
  selectVisibleMessages,
  shouldShowEmptyState,
  sortMessages,
  sortSidebarFolders,
  summarizeUnread,
} from '../../src/renderer/lib/mailView'
import { useMailStore } from '../../src/renderer/stores/mailStore'
import { useUiStore } from '../../src/renderer/stores/uiStore'
import { resolveDarkTheme, useSettingsStore } from '../../src/renderer/stores/settingsStore'
import {
  accounts as mockAccounts,
  emails as mockEmails,
  labels as mockLabels,
  type Email,
} from '../../src/renderer/lib/mock-data'

function makeEmail(overrides: Partial<Email> & { id: string }): Email {
  return {
    accountId: 'work',
    folderId: 'inbox',
    threadId: overrides.id,
    from: { name: '测试', email: 'test@example.com' },
    to: '我',
    subject: '主题',
    snippet: '摘要',
    body: ['正文'],
    time: '10:00',
    timeFull: '2026-12-22 10:00',
    unread: false,
    starred: false,
    important: 'medium',
    labels: [],
    attachments: [],
    threadCount: 1,
    ...overrides,
  }
}

const sample: Email[] = [
  makeEmail({ id: 'e1', accountId: 'work', subject: '报价确认', timeFull: '2026-12-22 10:00', unread: true, starred: true, from: { name: '王敏', email: 'wang@client.cn' }, attachments: [{ id: 'a1', name: 'quote.pdf', size: '1 MB', kind: 'pdf' }] }),
  makeEmail({ id: 'e2', accountId: 'work', subject: '项目周报', timeFull: '2026-12-21 09:00', unread: false, from: { name: '李四', email: 'lisi@example.com' }, labels: [{ name: '账单', source: 'AI' }] }),
  makeEmail({ id: 'e3', accountId: 'personal', subject: '账单通知', timeFull: '2026-12-20 08:00', unread: true, from: { name: '系统', email: 'noreply@bill.example.com' } }),
  makeEmail({ id: 'e4', accountId: 'work', folderId: 'sent', subject: '已发送报价', timeFull: '2026-12-19 08:00', unread: false }),
]

describe('mailView selectors', () => {
  it('parses folder keys', () => {
    expect(parseFolderKey('all')).toEqual({ kind: 'all' })
    expect(parseFolderKey('account:work')).toEqual({ kind: 'account', accountId: 'work' })
    expect(parseFolderKey('folder:work:inbox')).toEqual({ kind: 'folder', accountId: 'work', folderId: 'inbox' })
    expect(parseFolderKey('label:账单')).toEqual({ kind: 'label', label: '账单' })
    expect(parseFolderKey('smart:unread')).toEqual({ kind: 'smart', view: 'unread' })
  })

  it('filters by folder key, smart view, label and search query', () => {
    expect(selectVisibleMessages(sample, { folderKey: 'all' }).map((e) => e.id)).toEqual(['e1', 'e2', 'e3'])
    expect(selectVisibleMessages(sample, { folderKey: 'account:personal' }).map((e) => e.id)).toEqual(['e3'])
    expect(selectVisibleMessages(sample, { folderKey: 'folder:work:inbox' }).map((e) => e.id)).toEqual(['e1', 'e2'])
    expect(selectVisibleMessages(sample, { folderKey: 'label:账单' }).map((e) => e.id)).toEqual(['e2'])
    expect(selectVisibleMessages(sample, { folderKey: 'smart:unread' }).map((e) => e.id)).toEqual(['e1', 'e3'])
    expect(selectVisibleMessages(sample, { folderKey: 'smart:starred' }).map((e) => e.id)).toEqual(['e1'])
    expect(selectVisibleMessages(sample, { folderKey: 'smart:attachment' }).map((e) => e.id)).toEqual(['e1'])
    expect(selectVisibleMessages(sample, { folderKey: 'smart:all', query: '报价' }).map((e) => e.id)).toEqual(['e1', 'e4'])
    expect(selectVisibleMessages(sample, { folderKey: 'folder:work:inbox', smartView: 'unread' }).map((e) => e.id)).toEqual(['e1'])
  })

  it('matches query across subject, snippet and sender and ignores case', () => {
    expect(matchesQuery(sample[0], '报价')).toBe(true)
    expect(matchesQuery(sample[0], 'WANG@CLIENT.CN')).toBe(true)
    expect(matchesQuery(sample[0], '不存在')).toBe(false)
  })

  it('sorts by time, sender and subject in both directions', () => {
    expect(sortMessages(sample, { key: 'time', order: 'desc' }).map((e) => e.id)).toEqual(['e1', 'e2', 'e3', 'e4'])
    expect(sortMessages(sample, { key: 'time', order: 'asc' }).map((e) => e.id)).toEqual(['e4', 'e3', 'e2', 'e1'])
    expect(sortMessages(sample.slice(0, 3), { key: 'subject', order: 'asc' }).map((e) => e.id)).not.toEqual([])
    const bySender = sortMessages(sample.slice(0, 3), { key: 'sender', order: 'asc' })
    const expected = sample
      .slice(0, 3)
      .map((e) => ({ key: `${e.from.name} ${e.from.email}`, email: e.from.email }))
      .sort((a, b) => a.key.localeCompare(b.key, 'zh-CN'))
      .map((item) => item.email)
    expect(bySender.map((e) => e.from.email)).toEqual(expected)
  })
})

describe('mail sidebar selectors', () => {
  it('shows empty state only when no accounts exist', () => {
    expect(shouldShowEmptyState([])).toBe(true)
    expect(shouldShowEmptyState(null)).toBe(true)
    expect(shouldShowEmptyState(undefined)).toBe(true)
    expect(shouldShowEmptyState(mockAccounts)).toBe(false)
  })

  it('sorts mock system folders by role and keeps custom folders after them', () => {
    const work = mockAccounts[0]
    const sorted = sortSidebarFolders(work.folders)
    expect(sorted.map((f) => f.id)).toEqual([
      'inbox',
      'sent',
      'drafts',
      'archive',
      'deleted',
      'spam',
      'bills',
      'project',
    ])
  })

  it('sorts live folders by explicit role regardless of input order', () => {
    const folders = [
      { id: 'c1', role: 'custom' },
      { id: 'trash', role: 'trash' },
      { id: 'inbox', role: 'inbox' },
      { id: 'junk', role: 'junk' },
      { id: 'sent', role: 'sent' },
    ]
    expect(sortSidebarFolders(folders).map((f) => f.id)).toEqual([
      'inbox',
      'sent',
      'trash',
      'junk',
      'c1',
    ])
  })

  it('summarizes unread totals per account', () => {
    expect(summarizeUnread(mockAccounts)).toEqual({
      total: 20,
      byAccount: { work: 12, personal: 3, sales: 5 },
    })
  })

  it('counts smart views from loaded emails', () => {
    const counts = countSmartViews(mockEmails)
    expect(counts.unread).toBe(mockEmails.filter((e) => e.unread).length)
    expect(counts.starred).toBe(mockEmails.filter((e) => e.starred).length)
    expect(counts.attachment).toBe(mockEmails.filter((e) => e.attachments.length > 0).length)
    expect(counts.action).toBe(
      mockEmails.filter((e) => applySmartView(e, 'action')).length
    )
  })

  it('builds labels from store labels with fallback counts and derives live labels', () => {
    const built = buildSidebarLabels(mockLabels, mockEmails)
    expect(built.map((l) => [l.name, l.count])).toEqual(
      mockLabels.map((l) => [l.name, l.count])
    )
    const derived = buildSidebarLabels([], mockEmails)
    expect(derived.length).toBeGreaterThan(0)
    expect(derived.every((l) => typeof l.count === 'number' && l.color.startsWith('bg-'))).toBe(
      true
    )
  })

  it('uses provided view counts when present and computes otherwise', () => {
    const mockCounts = buildSmartViews(mockEmails, { unread: 20 })
    expect(mockCounts.map((v) => v.id)).toEqual([
      'unread',
      'starred',
      'important',
      'action',
      'attachment',
    ])
    expect(mockCounts[0]).toEqual({ id: 'unread', name: '未读', count: 20 })
    expect(buildSmartViews(mockEmails)[0].count).toBe(countSmartViews(mockEmails).unread)
  })
})

describe('mailStore', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    useMailStore.setState({ accounts: [], emails: [], labels: [], selectedMessageId: null, sort: { key: 'time', order: 'desc' } })
  })

  it('injects mock accounts, folders and emails', () => {
    useMailStore.getState().injectMockData()
    const state = useMailStore.getState()
    expect(state.accounts).toHaveLength(3)
    expect(state.accounts[0].folders.length).toBeGreaterThan(0)
    expect(state.emails.length).toBeGreaterThanOrEqual(11)
    expect(state.labels.length).toBeGreaterThan(0)
  })

  it('selectVisibleMessages filters store emails by active key', () => {
    useMailStore.getState().injectMockData()
    const state = useMailStore.getState()
    const unread = selectVisibleMessages(state.emails, { folderKey: 'smart:unread' }, state.sort)
    expect(unread.length).toBeGreaterThan(0)
    expect(unread.every((e) => e.unread)).toBe(true)
    const work = selectVisibleMessages(state.emails, { folderKey: 'account:work' }, state.sort)
    expect(work.length).toBeGreaterThan(0)
    expect(work.every((e) => e.accountId === 'work' && e.folderId === 'inbox')).toBe(true)
  })

  it('markSeenLocal only updates local store state without ipc calls', () => {
    const invoke = vi.fn()
    vi.stubGlobal('window', { mailAgent: { invoke } })
    useMailStore.getState().injectMockData()
    const firstUnread = useMailStore.getState().emails.find((e) => e.unread)
    expect(firstUnread).toBeDefined()
    const original = firstUnread as Email
    useMailStore.getState().markSeenLocal(original.id, true)
    const updated = useMailStore.getState().emails.find((e) => e.id === original.id)
    expect(updated?.unread).toBe(false)
    expect(original.unread).toBe(true)
    expect(invoke).not.toHaveBeenCalled()
  })

  it('演示模式目录未读数由邮件状态推导，标记已读后计数同步下降', () => {
    useMailStore.getState().injectMockData()
    const inboxUnread = () => {
      const account = useMailStore.getState().accounts.find((item) => item.id === 'work')
      return {
        folder: account?.folders.find((folder) => folder.id === 'inbox')?.unread ?? 0,
        account: account?.unread ?? 0,
      }
    }
    const unreadInbox = useMailStore
      .getState()
      .emails.filter((email) => email.accountId === 'work' && email.folderId === 'inbox' && email.unread)
    // 初始计数必须等于真实未读邮件数，避免出现与列表不一致的固定数字
    expect(inboxUnread()).toEqual({ folder: unreadInbox.length, account: unreadInbox.length })

    useMailStore.getState().markSeenLocal(unreadInbox[0].id, true)
    expect(inboxUnread()).toEqual({ folder: unreadInbox.length - 1, account: unreadInbox.length - 1 })
  })

  it('演示模式同步后按邮件实际状态重算目录计数', async () => {
    useMailStore.getState().injectMockData()
    // 模拟界面计数被旧值污染（例如同步前的缓存数字）
    const inflated = useMailStore.getState().accounts.map((account) => ({
      ...account,
      unread: 99,
      folders: account.folders.map((folder) => ({ ...folder, unread: 99 })),
    }))
    useMailStore.setState({ accounts: inflated })

    await useMailStore.getState().syncMailboxes()

    const expected = useMailStore.getState().emails.filter((email) => email.unread).length
    const total = useMailStore
      .getState()
      .accounts.reduce((sum, account) => sum + account.unread, 0)
    expect(total).toBe(expected)
    expect(useMailStore.getState().accounts.every((account) => account.unread !== 99)).toBe(true)
  })
})

describe('uiStore dual-mode state', () => {
  beforeEach(() => {
    useUiStore.setState({
      mode: 'mail',
      slots: {
        mail: { selectedMailId: null, scrollTop: 0, composeDraft: '' },
        agent: { selectedMailId: null, scrollTop: 0, composeDraft: '' },
      },
    })
  })

  it('keeps selection, scroll position and compose draft per mode', () => {
    const ui = useUiStore.getState()
    expect(ui.mode).toBe('mail')
    ui.setSelectedMailId('m1')
    ui.setScrollTop(120)
    ui.setComposeDraft('邮件模式草稿')

    ui.setMode('agent')
    expect(useUiStore.getState().mode).toBe('agent')
    expect(useUiStore.getState().slots.agent).toEqual({ selectedMailId: null, scrollTop: 0, composeDraft: '' })
    useUiStore.getState().setSelectedMailId('mail-ref-9')
    useUiStore.getState().setScrollTop(64)
    useUiStore.getState().setComposeDraft('Agent 模式草稿')

    useUiStore.getState().setMode('mail')
    expect(useUiStore.getState().slots.mail).toEqual({ selectedMailId: 'm1', scrollTop: 120, composeDraft: '邮件模式草稿' })

    useUiStore.getState().setMode('agent')
    expect(useUiStore.getState().slots.agent).toEqual({ selectedMailId: 'mail-ref-9', scrollTop: 64, composeDraft: 'Agent 模式草稿' })
  })
})

describe('settingsStore', () => {
  it('updates density and theme preferences', () => {
    useSettingsStore.getState().setDensity('compact')
    expect(useSettingsStore.getState().density).toBe('compact')
    useSettingsStore.getState().setTheme('dark')
    expect(useSettingsStore.getState().theme).toBe('dark')
    useSettingsStore.getState().hydrate({ 'ui.density': 'comfortable', 'ui.theme': 'light' })
    expect(useSettingsStore.getState().density).toBe('comfortable')
    expect(useSettingsStore.getState().theme).toBe('light')
  })

  it('resolves light, dark and system theme preferences', () => {
    expect(resolveDarkTheme('light', true)).toBe(false)
    expect(resolveDarkTheme('dark', false)).toBe(true)
    expect(resolveDarkTheme('system', true)).toBe(true)
    expect(resolveDarkTheme('system', false)).toBe(false)
  })
})
