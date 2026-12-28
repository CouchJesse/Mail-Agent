import { useState } from 'react'
import {
  InboxIcon,
  KeyboardIcon,
  RefreshCwIcon,
  WifiOffIcon,
} from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Separator } from '@/components/ui/separator'
import { Kbd } from '@/components/shared/bits'
import { useDesktopInfo } from '@/lib/desktop'
import { useMailStore } from '@/stores/mailStore'

const shortcuts = [
  { keys: ['C'], label: '新建邮件' },
  { keys: ['R'], label: '回复' },
  { keys: ['A'], label: '全部回复' },
  { keys: ['F'], label: '转发' },
  { keys: ['Delete'], label: '删除' },
  { keys: ['M'], label: '标记已读 / 未读' },
  { keys: ['S'], label: '星标' },
  { keys: ['/'], label: '搜索' },
  { keys: ['Ctrl', '1'], label: '切换到邮件界面' },
  { keys: ['Ctrl', '2'], label: '切换到 Agent 界面' },
  { keys: ['J', 'K'], label: '上下移动选中邮件' },
  { keys: ['Enter'], label: '打开会话' },
  { keys: ['Space'], label: '勾选邮件' },
  { keys: ['?'], label: '查看快捷键' },
]

export function StatusBar() {
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [queueOpen, setQueueOpen] = useState(false)
  const desktopInfo = useDesktopInfo()

  return (
    <footer className="flex h-6 shrink-0 items-center justify-between gap-3 border-t bg-card px-3 text-[11px] text-muted-foreground">
      <div className="flex min-w-0 items-center gap-1.5 truncate">
        <span className="size-1.5 shrink-0 rounded-full bg-success" />
        {desktopInfo && (
          <span
            className="shrink-0 rounded bg-accent px-1 py-0.5 text-[10px] font-medium text-accent-foreground"
            title={`Electron ${desktopInfo.electron} · ${desktopInfo.platform}`}
          >
            桌面端
          </span>
        )}
        <span className="truncate">
          {desktopInfo
            ? `Mail Agent v${desktopInfo.version} · 实测专用版 · 本地模式`
            : 'Mail Agent 实测版 · 本地模式'}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        <Button
          variant="ghost"
          size="xs"
          className="h-5 gap-1 px-1.5 text-[11px] text-muted-foreground"
          disabled
          title="同步队列展示尚未开放"
          onClick={() => setQueueOpen(true)}
        >
          <WifiOffIcon className="size-3" />
          待同步（开发中）
        </Button>
        <Separator orientation="vertical" className="mx-1 h-3" />
        <Button
          variant="ghost"
          size="xs"
          className="h-5 gap-1 px-1.5 text-[11px] text-muted-foreground"
          onClick={() => {
            void (async () => {
              const res = await useMailStore.getState().syncMailboxes()
              if (!res || !res.ok) {
                toast.error(`同步失败：${res && !res.ok ? (res.message ?? '本地服务异常') : '无法连接本地服务'}`)
                return
              }
              if (res.failed > 0) {
                const firstError = res.results.find((item) => item.status !== 'ok')?.error
                toast.warning(`同步完成：${res.succeeded} 个成功，${res.failed} 个失败${firstError ? `（${firstError}）` : ''}`)
              } else {
                toast.success(`同步完成，新增 ${res.totalAdded} 封邮件`)
              }
            })()
          }}
        >
          <RefreshCwIcon className="size-3" />
          同步邮件
        </Button>
        <Separator orientation="vertical" className="mx-1 h-3" />
        <Button
          variant="ghost"
          size="xs"
          className="h-5 gap-1 px-1.5 text-[11px] text-muted-foreground"
          onClick={() => setShortcutsOpen(true)}
        >
          <KeyboardIcon className="size-3" />
          快捷键 <Kbd>?</Kbd>
        </Button>
      </div>

      <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>快捷键</DialogTitle>
            <DialogDescription>
              应用内除输入框聚焦时生效；当前实测版暂不支持自定义快捷键。
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-x-6 gap-y-2">
            {shortcuts.map((item) => (
              <div
                key={item.label}
                className="flex items-center justify-between gap-3 py-0.5 text-sm"
              >
                <span className="text-muted-foreground">{item.label}</span>
                <span className="flex shrink-0 items-center gap-1">
                  {item.keys.map((key) => (
                    <Kbd key={key}>{key}</Kbd>
                  ))}
                </span>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <Sheet open={queueOpen} onOpenChange={setQueueOpen}>
        <SheetContent className="sm:max-w-md">
          <SheetHeader>
            <SheetTitle>待同步队列</SheetTitle>
            <SheetDescription>
              离线时的写操作与发信会在这里排队，网络恢复后按顺序补发。
            </SheetDescription>
          </SheetHeader>
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
            <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <InboxIcon className="size-5" />
            </div>
            <p className="text-sm font-medium">当前没有待同步操作</p>
            <p className="text-xs text-muted-foreground">
              当前实测版尚未开放同步队列展示；收信同步与后台队列将在后续版本接入。
            </p>
          </div>
        </SheetContent>
      </Sheet>
    </footer>
  )
}
