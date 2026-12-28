import {
  ArrowDownWideNarrowIcon,
  CheckCheckIcon,
  ListChecksIcon,
  RefreshCwIcon,
  Rows3Icon,
  SquareDashedIcon,
} from 'lucide-react'

import { AnchoredContextMenu, type ContextMenuPoint } from '@/components/shared/AnchoredContextMenu'
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu'
import type { MailSort, SortOrder } from '@/lib/mailView'
import type { MailDensity } from '@/stores/settingsStore'

export type MailListMenuAction =
  | { type: 'refresh' }
  | { type: 'selectAll' }
  | { type: 'clearSelection' }
  | { type: 'markAllRead' }
  | { type: 'sort'; sort: MailSort }
  | { type: 'density'; density: MailDensity }

const SORT_OPTIONS: Array<{ id: string; label: string; key: MailSort['key']; order: SortOrder }> = [
  { id: 'time-desc', label: '时间（最新优先）', key: 'time', order: 'desc' },
  { id: 'time-asc', label: '时间（最早优先）', key: 'time', order: 'asc' },
  { id: 'sender-asc', label: '发件人（A → Z）', key: 'sender', order: 'asc' },
  { id: 'sender-desc', label: '发件人（Z → A）', key: 'sender', order: 'desc' },
  { id: 'subject-asc', label: '主题（A → Z）', key: 'subject', order: 'asc' },
  { id: 'subject-desc', label: '主题（Z → A）', key: 'subject', order: 'desc' },
]

interface MailListContextMenuProps {
  point: ContextMenuPoint | null
  total: number
  unreadCount: number
  checkedCount: number
  sort: MailSort
  density: MailDensity
  onClose: () => void
  onAction: (action: MailListMenuAction) => void
}

export function MailListContextMenu({
  point,
  total,
  unreadCount,
  checkedCount,
  sort,
  density,
  onClose,
  onAction,
}: MailListContextMenuProps) {
  const action = (value: MailListMenuAction) => () => onAction(value)
  const activeSort = `${sort.key}-${sort.order}`

  return (
    <AnchoredContextMenu point={point} label="邮件列表操作" className="w-56" onClose={onClose}>
      <DropdownMenuLabel className="flex flex-col gap-0.5">
        <span>列表操作</span>
        <span className="text-[10px] font-normal text-muted-foreground">
          共 {total} 封{unreadCount > 0 ? ` · ${unreadCount} 封未读` : ''}
        </span>
      </DropdownMenuLabel>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={action({ type: 'refresh' })}>
        <RefreshCwIcon data-icon="inline-start" />
        刷新列表
      </DropdownMenuItem>
      <DropdownMenuItem disabled={total === 0} onSelect={action({ type: 'selectAll' })}>
        <ListChecksIcon data-icon="inline-start" />
        全选当前列表
        <DropdownMenuShortcut>Ctrl+A</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem disabled={checkedCount === 0} onSelect={action({ type: 'clearSelection' })}>
        <SquareDashedIcon data-icon="inline-start" />
        取消全选
        <DropdownMenuShortcut>Esc</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem disabled={unreadCount === 0} onSelect={action({ type: 'markAllRead' })}>
        <CheckCheckIcon data-icon="inline-start" />
        全部标记为已读
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuSub>
        <DropdownMenuSubTrigger disabled={total === 0}>
          <ArrowDownWideNarrowIcon data-icon="inline-start" />
          排序方式
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="w-52">
          <DropdownMenuRadioGroup
            value={activeSort}
            onValueChange={(value) => {
              const next = SORT_OPTIONS.find((option) => option.id === value)
              if (next) onAction({ type: 'sort', sort: { key: next.key, order: next.order } })
            }}
          >
            {SORT_OPTIONS.map((option) => (
              <DropdownMenuRadioItem key={option.id} value={option.id}>
                {option.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <Rows3Icon data-icon="inline-start" />
          显示密度
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="w-40">
          <DropdownMenuRadioGroup
            value={density}
            onValueChange={(value) => onAction({ type: 'density', density: value as MailDensity })}
          >
            <DropdownMenuRadioItem value="comfortable">标准</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="compact">紧凑</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </AnchoredContextMenu>
  )
}
