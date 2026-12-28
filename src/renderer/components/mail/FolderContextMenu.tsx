import {
  CheckCheckIcon,
  EraserIcon,
  FolderPlusIcon,
  PencilIcon,
  RefreshCwIcon,
  Trash2Icon,
} from 'lucide-react'

import { AnchoredContextMenu, type ContextMenuPoint } from '@/components/shared/AnchoredContextMenu'
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import { getFolderMenuPermissions } from '@/lib/mailContextMenu'
import { resolveFolderRole } from '@/lib/mailView'
import type { Folder } from '@/lib/mock-data'

export type FolderMenuAction = 'refresh' | 'create' | 'rename' | 'delete' | 'empty' | 'markSeen'

export interface FolderMenuTarget {
  accountId: string
  folder: Folder
}

const roleLabels = {
  inbox: '收件箱',
  sent: '已发送',
  drafts: '草稿箱',
  archive: '归档',
  trash: '已删除',
  junk: '垃圾邮件',
  custom: '自定义目录',
} as const

interface FolderContextMenuProps {
  point: ContextMenuPoint | null
  target: FolderMenuTarget | null
  onClose: () => void
  onAction: (action: FolderMenuAction, target: FolderMenuTarget) => void
}

export function FolderContextMenu({ point, target, onClose, onAction }: FolderContextMenuProps) {
  if (!target) return null
  const { folder } = target
  const role = resolveFolderRole(folder)
  const permissions = getFolderMenuPermissions(folder)
  const action = (name: FolderMenuAction) => () => onAction(name, target)

  return (
    <AnchoredContextMenu point={point} label={`${folder.name}目录操作`} className="w-56" onClose={onClose}>
      <DropdownMenuLabel className="flex flex-col gap-0.5">
        <span className="truncate">{folder.name}</span>
        <span className="text-[10px] font-normal text-muted-foreground">{roleLabels[role as keyof typeof roleLabels] ?? '自定义目录'}</span>
      </DropdownMenuLabel>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={action('refresh')}>
        <RefreshCwIcon data-icon="inline-start" />
        刷新目录
      </DropdownMenuItem>
      <DropdownMenuItem disabled={!permissions.create} onSelect={action('create')}>
        <FolderPlusIcon data-icon="inline-start" />
        新建子文件夹
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem disabled={!permissions.rename} onSelect={action('rename')}>
        <PencilIcon data-icon="inline-start" />
        重命名
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={!permissions.remove}
        className="text-destructive focus:text-destructive"
        onSelect={action('delete')}
      >
        <Trash2Icon data-icon="inline-start" />
        删除目录
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem disabled={!permissions.clear} onSelect={action('empty')}>
        <EraserIcon data-icon="inline-start" />
        清空文件夹
      </DropdownMenuItem>
      <DropdownMenuItem disabled={!permissions.markAllRead} onSelect={action('markSeen')}>
        <CheckCheckIcon data-icon="inline-start" />
        标记全部已读
      </DropdownMenuItem>
    </AnchoredContextMenu>
  )
}
