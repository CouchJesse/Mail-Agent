import { useMemo, useState } from 'react'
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
import { labels as allLabels, type Email } from '@/lib/mock-data'
import { cn } from '@/lib/utils'

export type SortKey = 'time' | 'from' | 'subject'

export function MailListPane({
  title,
  emails,
  selectedId,
  onSelect,
  checkedIds,
  onCheckedChange,
  onBatchBrief,
  onResetView,
  offline,
  newCount,
}: {
  title: string
  emails: Email[]
  selectedId: string | null
  onSelect: (email: Email) => void
  checkedIds: string[]
  onCheckedChange: (ids: string[]) => void
  onBatchBrief: () => void
  onResetView: () => void
  offline?: boolean
  newCount?: number
}) {
  const [density, setDensity] = useState<'standard' | 'compact'>('standard')
  const [sort, setSort] = useState<SortKey>('time')

  const sorted = useMemo(() => {
    const list = [...emails]
    if (sort === 'from') list.sort((a, b) => a.from.name.localeCompare(b.from.name, 'zh'))
    if (sort === 'subject') list.sort((a, b) => a.subject.localeCompare(b.subject, 'zh'))
    return list
  }, [emails, sort])

  const allChecked = sorted.length > 0 && checkedIds.length === sorted.length
  const someChecked = checkedIds.length > 0 && !allChecked

  function toggleAll() {
    onCheckedChange(allChecked ? [] : sorted.map((e) => e.id))
  }

  function toggleOne(id: string) {
    onCheckedChange(
      checkedIds.includes(id) ? checkedIds.filter((x) => x !== id) : [...checkedIds, id]
    )
  }

  return (
    <section className="flex h-full w-[360px] min-w-[320px] shrink-0 flex-col border-r bg-card">
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 pt-2.5 pb-1">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="truncate text-sm font-semibold">{title}</h2>
          <span className="shrink-0 text-[11px] text-muted-foreground">
            共 {emails.length} 封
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
                value={sort}
                onValueChange={(v) => setSort(v as SortKey)}
              >
                <DropdownMenuRadioItem value="time">时间（最新优先）</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="from">发件人</DropdownMenuRadioItem>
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
                onClick={() =>
                  setDensity((d) => (d === 'standard' ? 'compact' : 'standard'))
                }
              >
                {density === 'standard' ? <Rows3Icon /> : <Rows4Icon />}
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              当前：{density === 'standard' ? '标准' : '紧凑'}（点击切换）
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
              onClick={() => toast.success(`已标记 ${checkedIds.length} 封为已读`)}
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
                  {['归档', '账单', '项目', '已删除'].map((f) => (
                    <DropdownMenuItem
                      key={f}
                      onClick={() => toast.success(`已移动 ${checkedIds.length} 封到「${f}」`)}
                    >
                      {f}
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
                  {allLabels.map((l) => (
                    <DropdownMenuItem
                      key={l.id}
                      onClick={() => toast.success(`已为 ${checkedIds.length} 封打标签「${l.name}」`)}
                    >
                      {l.name}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                toast.success(`已移动 ${checkedIds.length} 封到已删除`)
                onCheckedChange([])
              }}
            >
              <Trash2Icon data-icon="inline-start" />
              删除
            </Button>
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
              onClick={() => toast.success('已标记当前列表全部为已读')}
            >
              <MailOpenIcon data-icon="inline-start" />
              全部已读
            </Button>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => toast.success('已刷新当前文件夹')}
            >
              <RefreshCwIcon data-icon="inline-start" />
              刷新
            </Button>
            <span className="ml-auto text-[10px] text-muted-foreground">
              {density === 'standard' ? '标准密度' : '紧凑密度'}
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
          onClick={() => toast.info('已滚动到顶部并加载新邮件')}
        >
          <ChevronDownIcon className="size-3.5 rotate-180" />
          有 {newCount} 封新邮件
        </button>
      ) : null}

      {sorted.length === 0 ? (
        <div className="flex flex-1 items-center justify-center p-4">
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
        <div className="app-scroll min-h-0 flex-1 overflow-y-auto">
          {sorted.map((email) => {
            const active = selectedId === email.id
            const checked = checkedIds.includes(email.id)
            const isCompact = density === 'compact'
            return (
              <div
                key={email.id}
                role="button"
                tabIndex={0}
                onClick={() => onSelect(email)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    onSelect(email)
                  }
                }}
                className={cn(
                  'group flex cursor-pointer gap-2 border-b px-2.5 transition-colors',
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
                      toast.success(email.starred ? '已取消星标' : '已加星标')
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
            )
          })}
          <div className="px-3 py-2 text-center text-[10px] text-muted-foreground">
            已加载全部 {sorted.length} 封 · 列表使用虚拟滚动
          </div>
        </div>
      )}
    </section>
  )
}
