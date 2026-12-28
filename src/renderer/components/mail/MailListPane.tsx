import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  ArrowDownWideNarrowIcon,
  ChevronDownIcon,
  FolderInputIcon,
  InboxIcon,
  MailCheckIcon,
  MailOpenIcon,
  PaperclipIcon,
  RefreshCwIcon,
  Rows3Icon,
  Rows4Icon,
  SparklesIcon,
  StarIcon,
  TagIcon,
  Trash2Icon,
} from 'lucide-react'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import {
  MailListContextMenu,
  type MailListMenuAction,
} from '@/components/mail/MailListContextMenu'
import { MessageContextMenu, type MessageMenuAction } from '@/components/mail/MessageContextMenu'
import type { ContextMenuPoint } from '@/components/shared/AnchoredContextMenu'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { LabelChip } from '@/components/shared/bits'
import type { Email } from '@/lib/mock-data'
import {
  buildBatchMoveTargets,
  buildSidebarLabels,
  toggleAllChecked,
  toggleChecked,
  toggleDensity,
  type MailSort,
  type MailSortKey,
} from '@/lib/mailView'
import { resolveMessageContextIds } from '@/lib/mailContextMenu'
import { useMailStore } from '@/stores/mailStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { cn } from '@/lib/utils'

const MOCK_MOVE_TARGETS: Array<{ id: string; name: string; accountId?: string; accountName?: string }> = [
  { id: 'archive', name: '归档' },
  { id: 'bills', name: '账单' },
  { id: 'project', name: '项目' },
  { id: 'deleted', name: '已删除' },
]

export function MailListPane({
  title,
  emails,
  selectedId,
  onSelect,
  checkedIds,
  onCheckedChange,
  onBatchRead,
  onBatchMove,
  onBatchDelete,
  deleting,
  onToggleStar,
  onBatchBrief,
  onMessageAction,
  onAskAgent,
  onResetView,
  onRefresh,
  offline,
  newCount,
  sort,
  onSortChange,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  total,
  initialScrollTop = 0,
  onScrollTopChange,
}: {
  title: string
  emails: Email[]
  selectedId: string | null
  onSelect: (email: Email) => void
  checkedIds: string[]
  onCheckedChange: (ids: string[]) => void
  onBatchRead: (ids: string[]) => void
  onBatchMove: (ids: string[], folderId: string, folderName: string, accountId?: string) => void
  onBatchDelete: (ids: string[]) => void
  deleting?: boolean
  onToggleStar: (email: Email) => void
  onBatchBrief: () => void
  onMessageAction: (action: MessageMenuAction, targets: Email[]) => void
  onAskAgent?: (ids: string[]) => void
  onResetView: () => void
  onRefresh: () => void
  offline?: boolean
  newCount?: number
  sort: MailSort
  onSortChange: (sort: MailSort) => void
  hasMore?: boolean
  loadingMore?: boolean
  onLoadMore?: () => void
  total?: number
  initialScrollTop?: number
  onScrollTopChange?: (top: number) => void
}) {
  const accounts = useMailStore((state) => state.accounts)
  const storeLabels = useMailStore((state) => state.labels)
  const source = useMailStore((state) => state.source)
  const density = useSettingsStore((state) => state.density)
  const setDensity = useSettingsStore((state) => state.setDensity)
  const listRef = useRef<HTMLDivElement>(null)
  const [messageMenu, setMessageMenu] = useState<{ point: ContextMenuPoint; ids: string[] } | null>(null)
  const [panelMenu, setPanelMenu] = useState<ContextMenuPoint | null>(null)

  const sorted = emails
  const contextTargets = messageMenu ? sorted.filter((email) => messageMenu.ids.includes(email.id)) : []
  const isCompact = density === 'compact'
  const unreadCount = sorted.filter((email) => email.unread).length

  const labelOptions = useMemo(
    () => buildSidebarLabels(storeLabels, sorted),
    [storeLabels, sorted]
  )

  const moveTargets = useMemo(() => {
    if (source === 'mock') return MOCK_MOVE_TARGETS
    return buildBatchMoveTargets(accounts, emails, checkedIds)
  }, [accounts, checkedIds, emails, source])

  const virtualizer = useVirtualizer({
    count: sorted.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => (isCompact ? 72 : 120),
    overscan: 6,
  })

  useEffect(() => {
    if (!initialScrollTop || initialScrollTop <= 0) return
    const frame = window.requestAnimationFrame(() => {
      if (listRef.current) listRef.current.scrollTop = initialScrollTop
    })
    return () => window.cancelAnimationFrame(frame)
    // 仅在列表挂载时恢复一次滚动位置
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const allChecked = sorted.length > 0 && sorted.every((e) => checkedIds.includes(e.id))
  const someChecked = sorted.some((e) => checkedIds.includes(e.id)) && !allChecked

  function toggleAll() {
    onCheckedChange(
      toggleAllChecked(
        checkedIds,
        sorted.map((e) => e.id)
      )
    )
  }

  function toggleOne(id: string) {
    onCheckedChange(toggleChecked(checkedIds, id))
  }

  function openPanelMenu(event: ReactMouseEvent) {
    event.preventDefault()
    setPanelMenu({ x: event.clientX, y: event.clientY })
  }

  function handlePanelAction(action: MailListMenuAction) {
    switch (action.type) {
      case 'refresh':
        onRefresh()
        return
      case 'selectAll':
        onCheckedChange(sorted.map((email) => email.id))
        return
      case 'clearSelection':
        onCheckedChange([])
        return
      case 'markAllRead':
        onBatchRead(sorted.filter((email) => email.unread).map((email) => email.id))
        return
      case 'sort':
        onSortChange(action.sort)
        return
      case 'density':
        setDensity(action.density)
        return
    }
  }

  // 列表快捷键：行内 Enter/空格/方向键已处理并 preventDefault，这里只处理剩余的快捷键
  function handleListKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.defaultPrevented) return
    const target = event.target as HTMLElement | null
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return

    if (event.metaKey || event.ctrlKey) {
      const key = event.key.toLowerCase()
      if (key === 'a' && sorted.length > 0) {
        event.preventDefault()
        onCheckedChange(sorted.map((email) => email.id))
        return
      }
      if (key === 'p') {
        const anchorId = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-email-id]')?.dataset.emailId ?? selectedId
        const anchor = anchorId ? sorted.find((email) => email.id === anchorId) : undefined
        if (!anchor) return
        event.preventDefault()
        onMessageAction({ type: 'print' }, [anchor])
      }
      return
    }
    if (event.altKey) return

    if (event.key === 'Escape') {
      if (checkedIds.length > 0) {
        event.preventDefault()
        onCheckedChange([])
      }
      return
    }

    const anchorId = target?.closest<HTMLElement>('[data-email-id]')?.dataset.emailId ?? selectedId
    const anchor = anchorId ? sorted.find((email) => email.id === anchorId) : undefined
    if (!anchor) return

    const ids = resolveMessageContextIds(anchor.id, checkedIds)
    const targets = sorted.filter((email) => ids.includes(email.id))
    const single = targets.length === 1
    const run = (action: MessageMenuAction) => {
      event.preventDefault()
      onMessageAction(action, targets)
    }

    switch (event.key) {
      case 'r':
      case 'R':
        if (single) run({ type: 'reply' })
        return
      case 'a':
      case 'A':
        if (single) run({ type: 'replyAll' })
        return
      case 'f':
      case 'F':
        if (single) run({ type: 'forward' })
        return
      case 's':
      case 'S':
        run({ type: 'star', value: !targets.every((email) => email.starred) })
        return
      case 'u':
      case 'U':
        run({ type: 'read', value: targets.some((email) => email.unread) })
        return
      case 'e':
      case 'E':
        run({ type: 'archive' })
        return
      case 'Delete':
        run({ type: event.shiftKey ? 'purge' : 'delete' })
        return
      default:
        return
    }
  }

  return (
    <section className="flex h-full w-full min-w-0 flex-col bg-card">
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 pt-2.5 pb-1">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="truncate text-sm font-semibold">{title}</h2>
          <span className="shrink-0 text-[11px] text-muted-foreground">
            共 {total ?? emails.length} 封
          </span>
        </div>
        <div className="flex items-center gap-0.5">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label="排序">
                <ArrowDownWideNarrowIcon />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>排序方式</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={sort.key}
                onValueChange={(value) =>
                  onSortChange({ key: value as MailSortKey, order: sort.order })
                }
              >
                <DropdownMenuRadioItem value="time">时间（最新优先）</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="sender">发件人</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="subject">主题</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => toast.info('按邮件大小排序（原型）')}>
                邮件大小
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="切换列表密度"
                onClick={() => setDensity(toggleDensity(density))}
              >
                {density === 'comfortable' ? <Rows3Icon /> : <Rows4Icon />}
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              当前：{density === 'comfortable' ? '标准' : '紧凑'}（点击切换）
            </TooltipContent>
          </Tooltip>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b px-3 py-1.5">
        <label className="mr-1 flex items-center gap-1.5 text-xs text-muted-foreground">
          <Checkbox
            checked={allChecked ? true : someChecked ? 'indeterminate' : false}
            onCheckedChange={toggleAll}
            aria-label="全选当前列表"
          />
          {checkedIds.length > 0 ? `已选 ${checkedIds.length} 封` : '全选'}
        </label>
        {checkedIds.length > 0 ? (
          <>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => onBatchRead(checkedIds)}
            >
              <MailCheckIcon data-icon="inline-start" />
              全部已读
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="xs">
                  <FolderInputIcon data-icon="inline-start" />
                  移动到
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuGroup>
                  {moveTargets.map((folder) => (
                    <DropdownMenuItem
                      key={`${folder.id}-${folder.name}`}
                      onClick={() => onBatchMove(checkedIds, folder.id, folder.name, folder.accountId)}
                    >
                      <span className="flex w-full items-center justify-between gap-3">
                        <span>{folder.name}</span>
                        {folder.accountName && (
                          <span className="text-[10px] text-muted-foreground">{folder.accountName}</span>
                        )}
                      </span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="xs">
                  <TagIcon data-icon="inline-start" />
                  标签
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuGroup>
                  {labelOptions.map((label) => (
                    <DropdownMenuItem
                      key={label.id}
                      onClick={() =>
                        onMessageAction(
                          { type: 'label', labelName: label.name },
                          sorted.filter((email) => checkedIds.includes(email.id))
                        )
                      }
                    >
                      {label.name}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              variant="ghost"
              size="xs"
              disabled={deleting}
              title={deleting ? '正在删除选中的邮件…' : '删除选中的邮件'}
              onClick={() => onBatchDelete(checkedIds)}
            >
              <Trash2Icon data-icon="inline-start" />
              {deleting ? '删除中…' : '删除'}
            </Button>
            <Button
              variant="secondary"
              size="xs"
              disabled={checkedIds.length > 20}
              title={checkedIds.length > 20 ? '最多带 20 封邮件问 Agent' : '带选中邮件问 Agent'}
              onClick={() => onAskAgent?.(checkedIds.slice(0, 20))}
            >
              <SparklesIcon data-icon="inline-start" />
              问 Agent
            </Button>
            {checkedIds.length > 20 && (
              <span className="text-[10px] text-destructive">最多 20 封</span>
            )}
            {checkedIds.length >= 2 && (
              <Button variant="secondary" size="xs" onClick={onBatchBrief}>
                <SparklesIcon data-icon="inline-start" />
                批量简报
              </Button>
            )}
          </>
        ) : (
          <>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => onBatchRead(sorted.map((e) => e.id))}
            >
              <MailOpenIcon data-icon="inline-start" />
              全部已读
            </Button>
            <Button variant="ghost" size="xs" onClick={onRefresh}>
              <RefreshCwIcon data-icon="inline-start" />
              刷新
            </Button>
            <span className="ml-auto text-[10px] text-muted-foreground">
              {density === 'comfortable' ? '标准密度' : '紧凑密度'}
            </span>
          </>
        )}
      </div>

      {offline && (
        <div className="flex shrink-0 items-center gap-2 border-b bg-warning/10 px-3 py-1.5 text-[11px] text-warning">
          <RefreshCwIcon className="size-3" />
          离线数据，最近同步 10:25 · 写操作将进入待同步队列（3 项）
        </div>
      )}

      {newCount ? (
        <button
          type="button"
          className="flex shrink-0 items-center justify-center gap-1.5 border-b bg-accent/60 px-3 py-1.5 text-xs font-medium text-accent-foreground"
          onClick={() => {
            listRef.current?.scrollTo({ top: 0 })
            toast.info('已滚动到顶部并加载新邮件')
          }}
        >
          <ChevronDownIcon className="size-3.5 rotate-180" />
          有 {newCount} 封新邮件
        </button>
      ) : null}

      {sorted.length === 0 ? (
        <div
          className="flex flex-1 items-center justify-center p-4"
          onContextMenu={openPanelMenu}
        >
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <InboxIcon />
              </EmptyMedia>
              <EmptyTitle>此处暂无邮件</EmptyTitle>
              <EmptyDescription>
                当前筛选条件下没有邮件。可以调整筛选、返回全部收件箱，或写一封新邮件。
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button variant="outline" size="sm" onClick={onResetView}>
                返回全部收件箱
              </Button>
            </EmptyContent>
          </Empty>
        </div>
      ) : (
        <div
          ref={listRef}
          className="app-scroll min-h-0 flex-1 overflow-y-auto"
          onScroll={(event) => onScrollTopChange?.(event.currentTarget.scrollTop)}
          onContextMenu={openPanelMenu}
          onKeyDown={handleListKeyDown}
        >
          <div
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              position: 'relative',
              width: '100%',
            }}
          >
            {virtualizer.getVirtualItems().map((virtualRow) => {
              const email = sorted[virtualRow.index]
              const active = selectedId === email.id
              const checked = checkedIds.includes(email.id)
              return (
                <div
                  key={email.id}
                  data-index={virtualRow.index}
                  ref={virtualizer.measureElement}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                >
                  <div
                    role="button"
                    tabIndex={0}
                    data-email-id={email.id}
                    aria-selected={active}
                    onClick={() => onSelect(email)}
                    onContextMenu={(event) => {
                      event.preventDefault()
                      event.stopPropagation()
                      const ids = resolveMessageContextIds(email.id, checkedIds)
                      onCheckedChange(ids)
                      setMessageMenu({ point: { x: event.clientX, y: event.clientY }, ids })
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        onSelect(email)
                      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                        e.preventDefault()
                        const index = sorted.findIndex((item) => item.id === email.id)
                        const nextIndex =
                          e.key === 'ArrowDown'
                            ? Math.min(sorted.length - 1, index + 1)
                            : Math.max(0, index - 1)
                        const next = sorted[nextIndex]
                        if (next) {
                          onSelect(next)
                          const container = listRef.current
                          const target = container?.querySelector<HTMLElement>(
                            `[data-email-id="${CSS.escape(next.id)}"]`
                          )
                          target?.focus()
                        }
                      }
                    }}
                    className={cn(
                      'group flex cursor-pointer gap-2 border-b px-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60',
                      isCompact ? 'py-1.5' : 'py-2.5',
                      active
                        ? 'bg-accent/70'
                        : checked
                          ? 'bg-accent/35'
                          : 'hover:bg-muted/50'
                    )}
                  >
                    <div className="flex w-5 shrink-0 flex-col items-center gap-2 pt-0.5">
                      <Checkbox
                        checked={checked}
                        onCheckedChange={() => toggleOne(email.id)}
                        onClick={(e) => e.stopPropagation()}
                        aria-label={`选择 ${email.subject}`}
                      />
                      <button
                        type="button"
                        aria-label={email.starred ? '取消星标' : '加星标'}
                        onClick={(e) => {
                          e.stopPropagation()
                          onToggleStar(email)
                        }}
                        className="text-muted-foreground hover:text-warning"
                      >
                        <StarIcon
                          className={cn(
                            'size-3.5',
                            email.starred && 'fill-warning text-warning'
                          )}
                        />
                      </button>
                    </div>

                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          {email.unread && (
                            <span className="size-1.5 shrink-0 rounded-full bg-primary" />
                          )}
                          <span
                            className={cn(
                              'truncate text-[13px]',
                              email.unread ? 'font-semibold' : 'font-normal'
                            )}
                          >
                            {email.from.name}
                          </span>
                          <span className="truncate text-[11px] text-muted-foreground">
                            &lt;{email.from.email}&gt;
                          </span>
                        </div>
                        <span className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
                          {email.threadCount > 1 && (
                            <Badge variant="outline" className="h-4 px-1 text-[10px]">
                              {email.threadCount}
                            </Badge>
                          )}
                          {email.time}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <span
                          className={cn(
                            'truncate text-[13px]',
                            email.unread ? 'font-medium' : 'text-foreground/85'
                          )}
                        >
                          {email.subject}
                        </span>
                        {email.attachments.length > 0 && (
                          <PaperclipIcon className="size-3 shrink-0 text-muted-foreground" />
                        )}
                        {email.important === 'high' && (
                          <span className="shrink-0 rounded bg-destructive/10 px-1 text-[10px] font-medium text-destructive">
                            高
                          </span>
                        )}
                      </div>

                      {!isCompact && (
                        <>
                          <p className="line-clamp-1 text-xs text-muted-foreground">
                            {email.snippet}
                          </p>
                          <div className="flex flex-wrap items-center gap-1">
                            {email.labels.map((label) => (
                              <LabelChip key={label.name} label={label} className="py-0.5" />
                            ))}
                            {email.aiCategory && (
                              <Badge
                                variant="ghost"
                                className="h-4 px-1 text-[10px] text-muted-foreground"
                              >
                                AI · {email.aiCategory}
                              </Badge>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
          <div className="px-3 py-2 text-center text-[10px] text-muted-foreground">
            {hasMore ? (
              <Button
                variant="ghost"
                size="xs"
                onClick={onLoadMore}
                disabled={loadingMore}
              >
                {loadingMore ? '加载中…' : '加载更多'}
              </Button>
            ) : (
              <>已加载全部 {sorted.length} 封 · 列表使用虚拟滚动</>
            )}
          </div>
        </div>
      )}
      <MessageContextMenu
        point={messageMenu?.point ?? null}
        targets={contextTargets}
        accounts={accounts}
        labels={labelOptions}
        onClose={() => setMessageMenu(null)}
        onAction={(action, targets) => {
          setMessageMenu(null)
          onMessageAction(action, targets)
        }}
      />
      <MailListContextMenu
        point={panelMenu}
        total={total ?? sorted.length}
        unreadCount={unreadCount}
        checkedCount={checkedIds.length}
        sort={sort}
        density={density}
        onClose={() => setPanelMenu(null)}
        onAction={(action) => {
          setPanelMenu(null)
          handlePanelAction(action)
        }}
      />
    </section>
  )
}
