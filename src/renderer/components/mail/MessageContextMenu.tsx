import {
  ArchiveIcon,
  CheckCheckIcon,
  CopyIcon,
  DownloadIcon,
  FolderIcon,
  FolderInputIcon,
  ForwardIcon,
  MailOpenIcon,
  MailIcon,
  PrinterIcon,
  ReplyAllIcon,
  ReplyIcon,
  ShieldAlertIcon,
  StarIcon,
  TagIcon,
  Trash2Icon,
} from 'lucide-react'

import { AnchoredContextMenu, type ContextMenuPoint } from '@/components/shared/AnchoredContextMenu'
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu'
import { getMessageMenuState } from '@/lib/mailContextMenu'
import { resolveFolderRole } from '@/lib/mailView'
import type { Account, Email, LabelDef } from '@/lib/mock-data'

export type MessageMenuAction =
  | { type: 'view' | 'reply' | 'replyAll' | 'forward' | 'delete' | 'purge' | 'archive' | 'junk' | 'export' | 'print' }
  | { type: 'read' | 'star'; value: boolean }
  | { type: 'move' | 'copy'; folderId: string; folderName: string }
  | { type: 'label'; labelName: string }

interface MessageContextMenuProps {
  point: ContextMenuPoint | null
  targets: Email[]
  accounts: Account[]
  labels: Array<Pick<LabelDef, 'id' | 'name'>>
  onClose: () => void
  onAction: (action: MessageMenuAction, targets: Email[]) => void
}

export function MessageContextMenu({ point, targets, accounts, labels, onClose, onAction }: MessageContextMenuProps) {
  if (targets.length === 0) return null
  const folderRoles = Object.fromEntries(
    accounts.flatMap((account) => account.folders.map((folder) => [folder.id, resolveFolderRole(folder)])),
  )
  const state = getMessageMenuState(targets, folderRoles)
  const firstAccountId = targets[0].accountId
  const sameAccount = targets.every((email) => email.accountId === firstAccountId)
  const account = sameAccount ? accounts.find((item) => item.id === firstAccountId) : undefined
  const destinationFolders = account?.folders.filter((folder) => {
    const role = resolveFolderRole(folder)
    return role !== 'trash' && role !== 'drafts'
  }) ?? []
  const junkFolder = account?.folders.find((folder) => resolveFolderRole(folder) === 'junk')
  const action = (value: MessageMenuAction) => () => onAction(value, targets)
  const starredValue = state.starLabel === '标记为星标'

  const folderSubmenu = (type: 'move' | 'copy') => (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={!sameAccount || destinationFolders.length === 0}>
        {type === 'move' ? <FolderInputIcon data-icon="inline-start" /> : <CopyIcon data-icon="inline-start" />}
        {type === 'move' ? '移动到文件夹' : '复制到文件夹'}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-h-72 overflow-y-auto">
        {account && <DropdownMenuLabel>{account.name}</DropdownMenuLabel>}
        {destinationFolders.map((folder) => (
          <DropdownMenuItem
            key={`${type}-${folder.id}`}
            disabled={targets.every((email) => email.folderId === folder.id)}
            onSelect={action({ type, folderId: folder.id, folderName: folder.name })}
          >
            <FolderIcon data-icon="inline-start" />
            <span className="truncate">{folder.parentId ? `　${folder.name}` : folder.name}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )

  return (
    <AnchoredContextMenu point={point} label="邮件操作" className="w-56" onClose={onClose}>
      <DropdownMenuLabel>
        {targets.length > 1 ? `已选择 ${targets.length} 封邮件` : '邮件操作'}
      </DropdownMenuLabel>
      <DropdownMenuSeparator />
      <DropdownMenuItem disabled={!state.single} onSelect={action({ type: 'view' })}>
        <MailOpenIcon data-icon="inline-start" />
        查看
        <DropdownMenuShortcut>Enter</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem disabled={!state.canReply} onSelect={action({ type: 'reply' })}>
        <ReplyIcon data-icon="inline-start" />
        回复
        <DropdownMenuShortcut>R</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem disabled={!state.canReply} onSelect={action({ type: 'replyAll' })}>
        <ReplyAllIcon data-icon="inline-start" />
        全部回复
        <DropdownMenuShortcut>A</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem disabled={!state.canReply} onSelect={action({ type: 'forward' })}>
        <ForwardIcon data-icon="inline-start" />
        转发
        <DropdownMenuShortcut>F</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem disabled={!state.markRead} onSelect={action({ type: 'read', value: true })}>
        <CheckCheckIcon data-icon="inline-start" />
        标记为已读
        <DropdownMenuShortcut>U</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem disabled={!state.markUnread} onSelect={action({ type: 'read', value: false })}>
        <MailIcon data-icon="inline-start" />
        标记为未读
        <DropdownMenuShortcut>U</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={action({ type: 'star', value: starredValue })}>
        <StarIcon data-icon="inline-start" />
        {state.starLabel}
        <DropdownMenuShortcut>S</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger disabled={labels.length === 0}>
          <TagIcon data-icon="inline-start" />
          添加标签
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="max-h-72 w-48 overflow-y-auto">
          {labels.map((label) => (
            <DropdownMenuItem
              key={label.id}
              onSelect={action({ type: 'label', labelName: label.name })}
            >
              <TagIcon data-icon="inline-start" />
              <span className="truncate">{label.name}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      <DropdownMenuSeparator />
      {folderSubmenu('move')}
      {folderSubmenu('copy')}
      <DropdownMenuItem disabled={!state.canArchive || !sameAccount} onSelect={action({ type: 'archive' })}>
        <ArchiveIcon data-icon="inline-start" />
        归档
        <DropdownMenuShortcut>E</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={!sameAccount || !junkFolder || targets.every((email) => email.folderId === junkFolder.id)}
        onSelect={action({ type: 'junk' })}
      >
        <ShieldAlertIcon data-icon="inline-start" />
        移至垃圾邮件
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem disabled={!state.single} onSelect={action({ type: 'export' })}>
        <DownloadIcon data-icon="inline-start" />
        导出为 .eml
      </DropdownMenuItem>
      <DropdownMenuItem disabled={!state.single} onSelect={action({ type: 'print' })}>
        <PrinterIcon data-icon="inline-start" />
        打印
        <DropdownMenuShortcut>Ctrl+P</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem disabled={!state.canDelete} onSelect={action({ type: 'delete' })}>
        <Trash2Icon data-icon="inline-start" />
        删除
        <DropdownMenuShortcut>Delete</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={!state.canPurge}
        className="text-destructive focus:text-destructive"
        onSelect={action({ type: 'purge' })}
      >
        <Trash2Icon data-icon="inline-start" />
        永久删除
        <DropdownMenuShortcut>Shift+Delete</DropdownMenuShortcut>
      </DropdownMenuItem>
    </AnchoredContextMenu>
  )
}
