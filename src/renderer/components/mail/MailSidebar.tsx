import { useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  ArchiveIcon,
  BarChart3Icon,
  CalendarDaysIcon,
  ChevronRightIcon,
  FileBarChart2Icon,
  FileTextIcon,
  FlagIcon,
  ImportIcon,
  InboxIcon,
  ListTodoIcon,
  MailIcon,
  MailWarningIcon,
  MoreHorizontalIcon,
  PaperclipIcon,
  PlusIcon,
  PowerIcon,
  RefreshCwIcon,
  SendHorizontalIcon,
  SendIcon,
  Settings2Icon,
  StarIcon,
  Trash2Icon,
  TriangleAlertIcon,
  UsersIcon,
} from 'lucide-react'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Progress } from '@/components/ui/progress'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { StatusDot, statusMeta } from '@/components/shared/bits'
import type { ContextMenuPoint } from '@/components/shared/AnchoredContextMenu'
import { FolderContextMenu, type FolderMenuAction, type FolderMenuTarget } from '@/components/mail/FolderContextMenu'
import { useOutboxSummary } from '@/components/mail/OutboxDialog'
import { smartViews as mockSmartViews, type Account } from '@/lib/mock-data'
import { invoke } from '@/lib/ipc'
import {
  buildSidebarLabels,
  buildSmartViews,
  resolveFolderRole,
  shouldShowEmptyState,
  sortSidebarFolders,
  summarizeUnread,
} from '@/lib/mailView'
import { useMailStore } from '@/stores/mailStore'
import type { SmartView } from '../../../shared/ipcContracts'
import { cn } from '@/lib/utils'

const folderIcons: Record<string, React.ComponentType<{ className?: string }>> = {
  inbox: InboxIcon,
  sent: SendIcon,
  drafts: FileTextIcon,
  archive: ArchiveIcon,
  deleted: Trash2Icon,
  spam: TriangleAlertIcon,
}

const smartIcons: Record<string, React.ComponentType<{ className?: string }>> = {
  unread: MailIcon,
  starred: StarIcon,
  important: FlagIcon,
  action: ListTodoIcon,
  attachment: PaperclipIcon,
}

const tools = [
  { to: '/contacts', label: '通讯录', icon: UsersIcon },
  { to: '/calendar', label: '日程与待办', icon: CalendarDaysIcon },
  { to: '/rules', label: '规则与过滤器', icon: Settings2Icon },
  { to: '/aggregation', label: '聚合分析', icon: BarChart3Icon },
  { to: '/reports', label: '报告列表', icon: FileBarChart2Icon },
  { to: '/migration', label: '迁移与备份', icon: ImportIcon },
]

function formatLastSyncTime(timestamp: number | null | undefined): string | null {
  if (!timestamp || !Number.isFinite(timestamp)) return null
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return null
  const pad = (value: number) => String(value).padStart(2, '0')
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  const today = new Date()
  if (date.toDateString() === today.toDateString()) return time
  return `${date.getMonth() + 1}-${date.getDate()} ${time}`
}

export function MailSidebar({
  activeKey,
  onSelect,
  onAddAccount,
  onFolderAction,
  onOpenOutbox,
}: {
  activeKey: string
  onSelect: (key: string) => void
  onAddAccount: () => void
  onFolderAction: (action: FolderMenuAction, target: FolderMenuTarget) => void
  onOpenOutbox: () => void
}) {
  const location = useLocation()
  const accounts = useMailStore((state) => state.accounts)
  const emails = useMailStore((state) => state.emails)
  const storeLabels = useMailStore((state) => state.labels)
  const source = useMailStore((state) => state.source)
  const loadMailbox = useMailStore((state) => state.loadMailbox)
  const syncMailboxes = useMailStore((state) => state.syncMailboxes)
  const outbox = useOutboxSummary(source === 'live')
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [folderMenu, setFolderMenu] = useState<{ point: ContextMenuPoint; target: FolderMenuTarget } | null>(null)
  const [syncingAccountId, setSyncingAccountId] = useState<string | null>(null)

  async function syncAccountNow(account: Account) {
    if (syncingAccountId) return
    if (account.enabled === false) {
      toast.info('账号已停用，请先启用账号')
      return
    }
    setSyncingAccountId(account.id)
    try {
      const res = await syncMailboxes(account.id)
      if (!res) {
        if (source === 'mock') {
          toast.success(`${account.name} 已同步（演示）`)
        } else {
          toast.error('收信失败，请检查桌面服务连接')
        }
        return
      }
      if (!res.ok) {
        toast.error(res.message ?? '收信失败')
        return
      }
      const result = res.results[0]
      if (result && result.status !== 'ok') {
        toast.error(result.error ?? `${account.name} 收信失败`)
        return
      }
      toast.success(`${account.name} 已同步，新增 ${result?.added ?? res.totalAdded} 封邮件`)
    } finally {
      setSyncingAccountId(null)
    }
  }

  async function toggleAccountEnabled(account: Account) {
    if (source === 'mock') {
      toast.info('演示模式不修改账号启停状态')
      return
    }
    const enabled = account.enabled === false
    try {
      const res = await invoke('accounts:update', {
        accountId: account.id,
        patch: { enabled },
      })
      if (!res.ok) {
        toast.error(res.message ?? '更新账号状态失败')
        return
      }
      toast.success(enabled ? `已启用 ${account.name}` : `已停用 ${account.name}`)
      await loadMailbox()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '更新账号状态失败')
    }
  }

  const unread = useMemo(() => summarizeUnread(accounts), [accounts])
  const sidebarLabels = useMemo(
    () => buildSidebarLabels(storeLabels, emails),
    [storeLabels, emails]
  )
  const smartViews = useMemo(() => {
    const provided =
      source === 'mock'
        ? (Object.fromEntries(mockSmartViews.map((view) => [view.id, view.count])) as Partial<
            Record<SmartView, number>
          >)
        : undefined
    return buildSmartViews(emails, provided)
  }, [emails, source])

  function select(key: string) {
    onSelect(key)
  }

  return (
    <aside className="flex h-full w-full min-w-0 flex-col bg-sidebar text-sidebar-foreground">
      {shouldShowEmptyState(accounts) ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-4 text-center">
          <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <InboxIcon className="size-5" />
          </div>
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium">还没有邮箱账号</p>
            <p className="text-xs text-muted-foreground">
              添加第一个邮箱账号，开始本地优先的邮件管理。
            </p>
          </div>
          <Button size="sm" onClick={onAddAccount}>
            <PlusIcon data-icon="inline-start" />
            添加账号
          </Button>
        </div>
      ) : (
      <ScrollArea className="app-scroll min-h-0 flex-1">
        <div className="flex flex-col gap-3 p-2.5">
          <button
            type="button"
            onClick={() => select('all')}
            className={cn(
              'flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] transition-colors',
              activeKey === 'all'
                ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
                : 'hover:bg-sidebar-accent/60'
            )}
          >
            <InboxIcon className="size-4 shrink-0" />
            <span className="flex-1">全部收件箱</span>
            <span className="text-[11px] text-muted-foreground">{unread.total}</span>
          </button>

          {source === 'live' && (
            <button
              type="button"
              onClick={onOpenOutbox}
              title={
                outbox.appendWarnings > 0
                  ? `${outbox.appendWarnings} 封已发出但归档「已发送」失败；点击查看`
                  : '查看待发送、重试与失败邮件'
              }
              className={cn(
                'flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] transition-colors',
                outbox.failed > 0 ? 'text-destructive hover:bg-destructive/10' : 'hover:bg-sidebar-accent/60'
              )}
            >
              <SendHorizontalIcon className="size-4 shrink-0" />
              <span className="flex-1">发件箱</span>
              {outbox.appendWarnings > 0 && (
                <MailWarningIcon className="size-3.5 shrink-0 text-warning" />
              )}
              {outbox.failed > 0 ? (
                <Badge variant="destructive" className="h-4 min-w-4 justify-center px-1 text-[10px]">
                  {outbox.failed}
                </Badge>
              ) : outbox.active > 0 ? (
                <span className="text-[11px] text-muted-foreground">{outbox.active}</span>
              ) : null}
            </button>
          )}

          <div className="flex flex-col gap-0.5">
            {accounts.map((account, accountIndex) => {
              const isOpen = expanded[account.id] ?? accountIndex === 0
              const lastSyncText = formatLastSyncTime(account.lastSyncAt)
              const meta = statusMeta[account.status]
              return (
                <div key={account.id} className="flex flex-col">
                  <div
                    className={cn(
                      'group flex items-center gap-1 rounded-lg px-1.5 py-1.5 text-[13px] transition-colors hover:bg-sidebar-accent/60',
                      activeKey === `account:${account.id}` && 'bg-sidebar-accent font-medium'
                    )}
                  >
                    <button
                      type="button"
                      className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted"
                      aria-label={isOpen ? '收起账号' : '展开账号'}
                      onClick={() =>
                        setExpanded((prev) => ({ ...prev, [account.id]: !isOpen }))
                      }
                    >
                      <ChevronRightIcon
                        className={cn('size-3.5 transition-transform', isOpen && 'rotate-90')}
                      />
                    </button>
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      onClick={() => select(`account:${account.id}`)}
                      onContextMenu={(event) => {
                        event.preventDefault()
                        event.stopPropagation()
                        const folder = account.folders.find((item) => item.id === 'inbox') ?? account.folders[0]
                        if (!folder) return
                        setFolderMenu({
                          point: { x: event.clientX, y: event.clientY },
                          target: { accountId: account.id, folder },
                        })
                      }}
                    >
                      <span className={cn('size-2 shrink-0 rounded-full', account.color)} />
                      <span className="truncate">{account.name}</span>
                      <StatusDot status={account.status} className="ml-auto" />
                    </button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          className="opacity-60 group-hover:opacity-100"
                          aria-label="账号操作"
                        >
                          <MoreHorizontalIcon />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start">
                        <DropdownMenuGroup>
                          <DropdownMenuItem
                            disabled={syncingAccountId === account.id || account.status === 'syncing'}
                            onClick={() => void syncAccountNow(account)}
                          >
                            <RefreshCwIcon data-icon="inline-start" />
                            {syncingAccountId === account.id || account.status === 'syncing'
                              ? '收信中…'
                              : '立即收信'}
                          </DropdownMenuItem>
                          <DropdownMenuItem asChild>
                            <Link to="/settings/accounts">
                              <Settings2Icon data-icon="inline-start" />
                              编辑账号与协议
                            </Link>
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => void toggleAccountEnabled(account)}
                          >
                            <PowerIcon data-icon="inline-start" />
                            {account.enabled === false ? '启用账号' : '停用账号'}
                          </DropdownMenuItem>
                        </DropdownMenuGroup>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>

                  {account.status === 'syncing' && account.progress !== undefined && (
                    <div className="flex flex-col gap-1 px-7 pb-1.5">
                      <Progress value={account.progress} className="h-1" />
                      <span className="text-[10px] text-muted-foreground">
                        同步中 {account.progress}%
                      </span>
                    </div>
                  )}

                  {isOpen && (
                    <div className="mt-0.5 mb-1 ml-4 flex flex-col gap-0.5 border-l pl-2">
                      {sortSidebarFolders(account.folders).map((folder) => {
                        const folderRole = resolveFolderRole(folder)
                        const Icon = folderIcons[folderRole] ?? ArchiveIcon
                        const key = `folder:${account.id}:${folder.id}`
                        return (
                          <button
                            key={folder.id}
                            type="button"
                            onClick={() => select(key)}
                            onContextMenu={(event) => {
                              event.preventDefault()
                              event.stopPropagation()
                              setFolderMenu({
                                point: { x: event.clientX, y: event.clientY },
                                target: { accountId: account.id, folder },
                              })
                            }}
                            className={cn(
                              'flex items-center gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors',
                              activeKey === key
                                ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
                                : 'text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground'
                            )}
                          >
                            <Icon className="size-3.5 shrink-0" />
                            <span className="flex-1 truncate" title={folder.name}>
                              {folder.parentId ? `└ ${folder.name}` : folder.name}
                            </span>
                            {folder.unread ? (
                              <span className="text-[11px] font-medium text-primary">
                                {folder.unread}
                              </span>
                            ) : folder.total ? (
                              <span className="text-[11px]">{folder.total}</span>
                            ) : null}
                          </button>
                        )
                      })}
                      <div className="flex items-center gap-1 px-2 py-1 text-[10px] text-muted-foreground">
                        <StatusDot status={account.status} />
                        {account.statusNote ?? meta.label}
                        {account.status === 'online' && lastSyncText && ` · 最近收信 ${lastSyncText}`}
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
            <Button
              variant="ghost"
              size="sm"
              className="mt-0.5 justify-start gap-2 text-xs text-muted-foreground"
              onClick={onAddAccount}
            >
              <PlusIcon data-icon="inline-start" />
              添加账号
            </Button>
          </div>

          <Separator />

          <div className="flex flex-col gap-0.5">
            <div className="flex items-center justify-between px-2 py-0.5">
              <span className="text-[11px] font-medium text-muted-foreground">标签</span>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="新建标签"
                onClick={() => toast.info('新建标签：请输入名称（1–20 字符）并选择颜色')}
              >
                <PlusIcon />
              </Button>
            </div>
            {sidebarLabels.map((label) => {
              const key = `label:${label.name}`
              return (
                <button
                  key={label.id}
                  type="button"
                  onClick={() => select(key)}
                  className={cn(
                    'flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] transition-colors',
                    activeKey === key
                      ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
                      : 'hover:bg-sidebar-accent/60'
                  )}
                >
                  <span className={cn('size-2 shrink-0 rounded-full', label.color)} />
                  <span className="flex-1 truncate">{label.name}</span>
                  {label.count && (
                    <span className="text-[11px] text-muted-foreground">{label.count}</span>
                  )}
                </button>
              )
            })}
          </div>

          <Separator />

          <div className="flex flex-col gap-0.5">
            <span className="px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              智能视图
            </span>
            {smartViews.map((view) => {
              const Icon = smartIcons[view.id] ?? MailIcon
              const key = `smart:${view.id}`
              return (
                <button
                  key={view.id}
                  type="button"
                  onClick={() => select(key)}
                  className={cn(
                    'flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] transition-colors',
                    activeKey === key
                      ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
                      : 'hover:bg-sidebar-accent/60'
                  )}
                >
                  <Icon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="flex-1 truncate">{view.name}</span>
                  <span className="text-[11px] text-muted-foreground">{view.count}</span>
                </button>
              )
            })}
          </div>

          <Separator />

          <div className="flex flex-col gap-0.5">
            <span className="px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              效率工具
            </span>
            {tools.map((tool) => {
              const Icon = tool.icon
              const active = location.pathname === tool.to
              return (
                <Link
                  key={tool.to}
                  to={tool.to}
                  className={cn(
                    'flex items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] transition-colors',
                    active
                      ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
                      : 'hover:bg-sidebar-accent/60'
                  )}
                >
                  <Icon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="flex-1 truncate">{tool.label}</span>
                </Link>
              )
            })}
          </div>
        </div>
      </ScrollArea>
      )}

      <div className="shrink-0 border-t p-2.5">
        <div className="flex items-center justify-between text-[10px] text-muted-foreground">
          <span>数据库 v3 · 本地模式</span>
          <Badge variant="outline" className="px-1.5 text-[10px]">
            离线可用
          </Badge>
        </div>
      </div>
      <FolderContextMenu
        point={folderMenu?.point ?? null}
        target={folderMenu?.target ?? null}
        onClose={() => setFolderMenu(null)}
        onAction={onFolderAction}
      />
    </aside>
  )
}
