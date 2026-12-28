import { create } from 'zustand'
import {
  accounts as mockAccounts,
  emails as mockEmails,
  labels as mockLabels,
  type Account,
  type AccountStatus,
  type Attachment,
  type Email,
  type LabelDef,
  type MailLabel,
  type MailSummary,
} from '@/lib/mock-data'
import { invoke } from '@/lib/ipc'
import { isMockEnabled } from '@/lib/env'
import { recountMockFolders } from '@/lib/mailContextMenu'
import { DEFAULT_MAIL_SORT, type MailSort } from '@/lib/mailView'
import type { AccountDto, AccountSyncResponse, FolderDto, IpcResult, MessageDto } from '../../shared/ipcContracts'

export interface MockDataInput {
  accounts?: Account[]
  emails?: Email[]
  labels?: LabelDef[]
}

export interface MailStoreState {
  accounts: Account[]
  emails: Email[]
  labels: LabelDef[]
  activeKey: string
  sort: MailSort
  selectedMessageId: string | null
  loading: boolean
  mailboxError: string | null
  source: 'mock' | 'live'
  injectMockData: (data?: MockDataInput) => void
  setAccounts: (accounts: Account[]) => void
  setEmails: (emails: Email[]) => void
  setActiveKey: (key: string) => void
  setSort: (sort: MailSort) => void
  setSelectedMessageId: (id: string | null) => void
  markSeenLocal: (id: string, seen?: boolean) => void
  setStarredLocal: (id: string, starred: boolean) => void
  patchEmailLocal: (id: string, patch: Partial<Email>) => void
  setLoading: (loading: boolean) => void
  // 仅刷新目录计数（不触发整页加载态），用于已读/星标等轻量操作后同步侧边栏数字
  refreshFolderCounts: () => Promise<void>
  loadMailbox: () => Promise<void>
  syncMailboxes: (accountId?: string) => Promise<IpcResult<AccountSyncResponse> | null>
}

function mapAccountStatus(status: string): AccountStatus {
  if (status === 'online') return 'online'
  if (status === 'syncing') return 'syncing'
  if (status === 'auth_failed') return 'auth-error'
  if (status === 'config_error') return 'config-error'
  return 'offline'
}

function mapProtocol(type: string): Account['protocol'] {
  if (type === 'pop3') return 'POP3/SMTP'
  if (type === 'graph') return 'Microsoft 365'
  return 'IMAP/SMTP'
}

export function mapAccountDto(dto: AccountDto, folderDtos: FolderDto[] = []): Account {
  const folders = folderDtos.filter((folder) => folder.accountId === dto.id).map(mapFolderDto)
  const unread = folders.reduce(
    (total, folder) => total + (folder.role === 'inbox' ? folder.unread ?? 0 : 0),
    0,
  )
  const progress = parseProgress(dto.syncingProgress)
  return {
    id: dto.id,
    name: dto.displayName || dto.email,
    email: dto.email,
    color: dto.color ?? 'bg-chart-1',
    status: mapAccountStatus(dto.status),
    enabled: dto.enabled,
    protocol: mapProtocol(dto.type),
    unread,
    folders,
    lastSyncAt: dto.lastSyncAt,
    ...(dto.lastError ? { statusNote: dto.lastError } : {}),
    ...(progress !== undefined ? { progress } : {}),
  }
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function formatTimes(ms: number): { time: string; timeFull: string } {
  const date = new Date(ms || Date.now())
  return {
    time: `${pad(date.getHours())}:${pad(date.getMinutes())}`,
    timeFull: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`,
  }
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function guessAttachmentKind(name: string): Attachment['kind'] {
  const ext = name.toLowerCase().split('.').pop() ?? ''
  if (['xlsx', 'xls', 'csv'].includes(ext)) return 'sheet'
  if (ext === 'pdf') return 'pdf'
  if (['doc', 'docx', 'txt', 'md'].includes(ext)) return ext === 'doc' || ext === 'docx' ? 'doc' : 'text'
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'].includes(ext)) return 'image'
  if (ext === 'ics') return 'calendar'
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return 'archive'
  return 'text'
}

function mapLabelSource(source: string): MailLabel['source'] {
  if (source === 'AI' || source === 'ai') return 'AI'
  if (source === '规则' || source === 'rule') return '规则'
  return '用户'
}

function parseSummary(json: string | null): MailSummary | undefined {
  if (!json) return undefined
  try {
    const parsed = JSON.parse(json) as MailSummary | null
    return parsed && typeof parsed === 'object' ? parsed : undefined
  } catch {
    return undefined
  }
}

export function mapMessageDto(dto: MessageDto): Email {
  const { time, timeFull } = formatTimes(dto.sentAt || dto.receivedAt)
  return {
    id: dto.id,
    accountId: dto.accountId,
    folderId: dto.folderId,
    threadId: dto.threadId,
    from: dto.from,
    to: dto.to.map((item) => item.name || item.email).join(', ') || '我',
    subject: dto.subject,
    snippet: dto.snippet,
    body: dto.bodyText ? dto.bodyText.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean) : [],
    ...(dto.bodyHtml ? { bodyHtml: dto.bodyHtml } : {}),
    time,
    timeFull,
    unread: dto.unread,
    starred: dto.starred,
    important: dto.important,
    labels: dto.labels.map((label) => ({ name: label.name, source: mapLabelSource(label.source) })),
    attachments: dto.attachments.map((attachment) => ({
      id: attachment.id,
      name: attachment.name,
      size: formatBytes(attachment.sizeBytes),
      sizeBytes: attachment.sizeBytes,
      kind: guessAttachmentKind(attachment.name),
      parsed: attachment.state === 'extracting' ? 'extracting' : attachment.textStatus === 'done' || attachment.textStatus === 'parsed' ? 'parsed' : 'unparsed',
    })),
    threadCount: dto.threadCount > 0 ? dto.threadCount : 1,
    aiCategory: dto.aiCategory ?? undefined,
    summary: parseSummary(dto.aiSummaryJson),
  }
}

function mapFolderDto(dto: FolderDto): Account['folders'][number] {
  return {
    id: dto.id,
    name: dto.name,
    unread: dto.unreadCount,
    total: dto.totalCount,
    system: dto.role !== 'custom',
    role: dto.role,
    parentId: dto.parentId ?? null,
  }
}

function parseProgress(value: string | null): number | undefined {
  if (!value) return undefined
  const match = /(\d{1,3})/.exec(value)
  if (!match) return undefined
  const progress = Number(match[1])
  return Number.isFinite(progress) ? Math.min(100, Math.max(0, progress)) : undefined
}

export function mapMailboxAccounts(accountDtos: AccountDto[], folderDtos: FolderDto[] = []): Account[] {
  return accountDtos.map((dto) => mapAccountDto(dto, folderDtos))
}

// 用最新的目录 DTO 覆盖已有账号的目录计数，保持账号总未读同步更新
export function applyFolderCounts(accounts: Account[], folderDtos: FolderDto[]): Account[] {
  return accounts.map((account) => {
    const folders = folderDtos.filter((folder) => folder.accountId === account.id).map(mapFolderDto)
    if (folders.length === 0) return account
    const unread = folders.reduce(
      (total, folder) => total + (folder.role === 'inbox' ? folder.unread ?? 0 : 0),
      0,
    )
    return { ...account, folders, unread }
  })
}

export const useMailStore = create<MailStoreState>((set, get) => ({
  accounts: [],
  emails: [],
  labels: [],
  activeKey: 'all',
  sort: DEFAULT_MAIL_SORT,
  selectedMessageId: null,
  loading: false,
  mailboxError: null,
  source: isMockEnabled ? 'mock' : 'live',

  injectMockData: (data) => {
    const accounts = data?.accounts ?? mockAccounts
    const emails = data?.emails ?? mockEmails
    // 演示模式下目录计数由邮件状态推导，避免侧边栏出现与列表不一致的固定未读数
    set({
      accounts: recountMockFolders(accounts, emails),
      emails,
      labels: data?.labels ?? mockLabels,
      source: 'mock',
      loading: false,
    })
  },

  setAccounts: (accounts) => set({ accounts }),
  setEmails: (emails) => set({ emails }),
  setActiveKey: (activeKey) => set({ activeKey }),
  setSort: (sort) => set({ sort }),
  setSelectedMessageId: (selectedMessageId) => set({ selectedMessageId }),
  setLoading: (loading) => set({ loading }),

  markSeenLocal: (id, seen = true) =>
    set((state) => {
      const emails = state.emails.map((email) =>
        email.id === id && email.unread === seen ? { ...email, unread: !seen } : email,
      )
      // 演示模式同步重算目录计数，避免标记已读后侧边栏未读数不变化
      return state.source === 'mock'
        ? { emails, accounts: recountMockFolders(state.accounts, emails) }
        : { emails }
    }),

  setStarredLocal: (id, starred) =>
    set((state) => ({
      emails: state.emails.map((email) => (email.id === id ? { ...email, starred } : email)),
    })),

  patchEmailLocal: (id, patch) =>
    set((state) => ({
      emails: state.emails.map((email) =>
        email.id === id ? { ...email, ...patch } : email,
      ),
    })),

  refreshFolderCounts: async () => {
    const state = get()
    if (state.source === 'mock') {
      set({ accounts: recountMockFolders(state.accounts, state.emails) })
      return
    }
    try {
      const res = await invoke('mail:listFolders', {})
      if (res.ok) set((current) => ({ accounts: applyFolderCounts(current.accounts, res.folders) }))
    } catch {
      // 刷新失败时保留旧计数，避免界面数字闪烁
    }
  },

  loadMailbox: async () => {
    if (isMockEnabled) {
      if (get().emails.length === 0) get().injectMockData()
      set({ mailboxError: null })
      return
    }
    set({ loading: true, mailboxError: null, source: 'live' })
    try {
      const [accountsRes, foldersRes] = await Promise.all([
        invoke('accounts:list'),
        invoke('mail:listFolders', {}),
      ])
      if (!accountsRes.ok) {
        set({
          loading: false,
          mailboxError: accountsRes.message ?? '加载邮箱账号失败',
        })
        return
      }
      const folderDtos = foldersRes.ok ? foldersRes.folders : []
      set({
        accounts: mapMailboxAccounts(accountsRes.accounts, folderDtos),
        loading: false,
        mailboxError: null,
      })
    } catch {
      set({
        loading: false,
        mailboxError: '加载邮箱账号失败，请检查桌面服务连接',
      })
    }
  },

  syncMailboxes: async (accountId) => {
    if (isMockEnabled) {
      if (get().emails.length === 0) get().injectMockData()
      // 演示模式：同步完成后按邮件实际状态重算目录计数，避免未读数停留在初始值
      set((state) => ({ accounts: recountMockFolders(state.accounts, state.emails) }))
      return null
    }
    try {
      const res = await invoke('accounts:sync', accountId ? { accountId } : {})
      await get().loadMailbox()
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('mailagent:refresh'))
      return res
    } catch {
      return null
    }
  },
}))
