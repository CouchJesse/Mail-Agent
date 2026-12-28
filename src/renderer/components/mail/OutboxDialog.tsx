import { useCallback, useEffect, useState } from 'react'
import { AlertTriangleIcon, MailWarningIcon } from 'lucide-react'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { invoke } from '@/lib/ipc'
import type { OutboxItemDto } from '../../../shared/ipcContracts'

const outboxStateMeta: Record<
  string,
  { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }
> = {
  scheduled: { label: '定时待发', variant: 'secondary' },
  queued: { label: '排队中', variant: 'secondary' },
  sending: { label: '发送中', variant: 'default' },
  retry_wait: { label: '等待重试', variant: 'secondary' },
  failed: { label: '发送失败', variant: 'destructive' },
  maybe_sent: { label: '可能已发出', variant: 'destructive' },
  sent: { label: '已发送', variant: 'outline' },
  canceled: { label: '已取消', variant: 'outline' },
  draft: { label: '草稿', variant: 'outline' },
}

export function formatOutboxStamp(ts: number | null): string {
  if (!ts) return ''
  const date = new Date(ts)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

// 通知侧边栏角标等监听方：发件箱状态已变化，立即重新拉取摘要
export function notifyOutboxChanged(): void {
  window.dispatchEvent(new Event('mailagent:outbox-changed'))
}

export interface OutboxSummary {
  // 未终结的待处理项（排队/定时/发送中/等待重试/失败/可能已发出）
  active: number
  // 需要用户处理的失败类项（失败 + 可能已发出）
  failed: number
  // SMTP 已发出但回写「已发送」失败的已发送记录
  appendWarnings: number
  refresh: () => Promise<void>
}

// 侧边栏发件箱角标数据源：15s 轮询 + 关键事件/窗口聚焦时立即刷新
export function useOutboxSummary(enabled = true): OutboxSummary {
  const [active, setActive] = useState(0)
  const [failed, setFailed] = useState(0)
  const [appendWarnings, setAppendWarnings] = useState(0)

  const refresh = useCallback(async () => {
    if (!enabled) return
    const res = await invoke('outbox:list', { includeDone: true })
    if (!res.ok) return
    const items = res.items
    setActive(items.filter((item) => item.state !== 'sent').length)
    setFailed(items.filter((item) => item.state === 'failed' || item.state === 'maybe_sent').length)
    setAppendWarnings(items.filter((item) => item.state === 'sent' && item.sentAppendFailed).length)
  }, [enabled])

  useEffect(() => {
    if (!enabled) return
    void refresh()
    const timer = window.setInterval(() => void refresh(), 15_000)
    const onChange = () => void refresh()
    window.addEventListener('mailagent:outbox-changed', onChange)
    window.addEventListener('mailagent:refresh', onChange)
    window.addEventListener('focus', onChange)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('mailagent:outbox-changed', onChange)
      window.removeEventListener('mailagent:refresh', onChange)
      window.removeEventListener('focus', onChange)
    }
  }, [enabled, refresh])

  return { active, failed, appendWarnings, refresh }
}

// 发件箱列表：排队/发送中/待重试/失败/可能已发出都可在此查看并重试、取消、确认；
// 已发送但回写「已发送」失败的记录在此给出显式警示（O-4）。
export function OutboxDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [items, setItems] = useState<OutboxItemDto[]>([])
  const [busyId, setBusyId] = useState<string | null>(null)
  const [showDone, setShowDone] = useState(false)

  const load = useCallback(async () => {
    const res = await invoke('outbox:list', { includeDone: true })
    setItems(res.ok ? res.items : [])
  }, [])

  useEffect(() => {
    if (!open) return
    void load()
    const timer = window.setInterval(() => void load(), 5000)
    return () => window.clearInterval(timer)
  }, [open, load])

  const act = async (id: string, action: 'retry' | 'cancel' | 'confirm') => {
    setBusyId(id)
    try {
      const res =
        action === 'retry'
          ? await invoke('send:retry', { id, force: true })
          : action === 'confirm'
            ? await invoke('send:confirm', { id })
            : await invoke('send:cancel', { id })
      if (!res.ok) {
        toast.error(res.message ?? '操作失败')
      } else if (action === 'retry') {
        const state = 'state' in res ? res.state : undefined
        const error = 'error' in res ? res.error : undefined
        if (state === 'sent') {
          toast.success('已重新发送')
        } else if (state === 'maybe_sent') {
          toast.warning('发送结果待确认，请核对已发送后再决定是否重发')
        } else {
          toast.error(`重试未成功：${error ?? `当前状态 ${state ?? '未知'}`}`)
        }
      } else {
        toast.success(action === 'cancel' ? '已取消，转为草稿' : '已确认发出')
      }
      await load()
      notifyOutboxChanged()
    } finally {
      setBusyId(null)
    }
  }

  const activeItems = items.filter((item) => item.state !== 'sent')
  const appendWarningItems = items.filter((item) => item.state === 'sent' && item.sentAppendFailed)
  const doneItems = items.filter((item) => item.state === 'sent')

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>发件箱</DialogTitle>
          <DialogDescription>
            待发送、发送中、等待重试与失败的邮件都在这里；每 5 秒自动刷新。
          </DialogDescription>
        </DialogHeader>
        <div className="app-scroll flex max-h-[24rem] flex-col gap-2 overflow-y-auto">
          {appendWarningItems.length > 0 && (
            <div className="flex flex-col gap-1.5 rounded-lg border border-warning/50 bg-warning/10 p-2.5">
              <div className="flex items-center gap-2 text-sm font-medium text-warning">
                <MailWarningIcon className="size-4 shrink-0" />
                <span>
                  {appendWarningItems.length} 封邮件已通过 SMTP 发出，但保存到「已发送」失败
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground">
                收件人通常已收到邮件；若「已发送」文件夹中缺少该邮件，可先在邮箱网页端确认，或等待同步补齐后删除本地残留。
              </p>
              {appendWarningItems.map((item) => (
                <div key={`warn-${item.id}`} className="flex items-center gap-2 text-[11px]">
                  <AlertTriangleIcon className="size-3 shrink-0 text-warning" />
                  <span className="truncate font-medium">{item.subject || '(无主题)'}</span>
                  <span className="ml-auto shrink-0 text-muted-foreground">
                    {formatOutboxStamp(item.updatedAt)}
                  </span>
                </div>
              ))}
            </div>
          )}

          {activeItems.length === 0 && appendWarningItems.length === 0 && (
            <p className="py-6 text-center text-xs text-muted-foreground">发件箱没有待处理邮件</p>
          )}
          {activeItems.map((item) => {
            const meta = outboxStateMeta[item.state] ?? {
              label: item.state,
              variant: 'secondary' as const,
            }
            return (
              <div key={item.id} className="flex flex-col gap-1.5 rounded-lg border p-2.5">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-medium">{item.subject || '(无主题)'}</span>
                  <Badge variant={meta.variant} className="text-[10px]">
                    {meta.label}
                  </Badge>
                  <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
                    {formatOutboxStamp(item.updatedAt)}
                  </span>
                </div>
                <span className="truncate text-[11px] text-muted-foreground">
                  收件人：{item.to.join('、') || '-'} · {item.accountEmail || '未知账号'}
                  {item.attempts > 0 ? ` · 已尝试 ${item.attempts} 次` : ''}
                </span>
                {item.state === 'retry_wait' && item.nextAttemptAt ? (
                  <span className="text-[11px] text-muted-foreground">
                    下次重试：{formatOutboxStamp(item.nextAttemptAt)}
                  </span>
                ) : null}
                {item.state === 'scheduled' && item.scheduledAt ? (
                  <span className="text-[11px] text-muted-foreground">
                    定时发送：{formatOutboxStamp(item.scheduledAt)}
                  </span>
                ) : null}
                {item.lastError ? (
                  <span className="text-[11px] text-destructive">最近错误：{item.lastError}</span>
                ) : null}
                <div className="flex items-center gap-2">
                  {item.state === 'maybe_sent' && (
                    <Button
                      variant="outline"
                      size="xs"
                      disabled={busyId === item.id}
                      onClick={() => void act(item.id, 'confirm')}
                    >
                      确认已发出
                    </Button>
                  )}
                  {(item.state === 'failed' ||
                    item.state === 'retry_wait' ||
                    item.state === 'maybe_sent') && (
                    <Button
                      variant={item.state === 'maybe_sent' ? 'destructive' : 'secondary'}
                      size="xs"
                      disabled={busyId === item.id}
                      onClick={() => void act(item.id, 'retry')}
                    >
                      {item.state === 'maybe_sent' ? '仍要重发' : '立即重试'}
                    </Button>
                  )}
                  {item.state !== 'sending' && item.state !== 'sent' && (
                    <Button
                      variant="ghost"
                      size="xs"
                      disabled={busyId === item.id}
                      onClick={() => void act(item.id, 'cancel')}
                    >
                      取消
                    </Button>
                  )}
                  {item.state === 'sending' && (
                    <span className="text-[11px] text-muted-foreground">发送中…</span>
                  )}
                </div>
              </div>
            )
          })}

          {doneItems.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <Button
                variant="ghost"
                size="xs"
                className="w-fit text-muted-foreground"
                onClick={() => setShowDone((value) => !value)}
              >
                {showDone ? '隐藏' : '查看'}已发送记录（{doneItems.length}）
              </Button>
              {showDone &&
                doneItems.map((item) => (
                  <div
                    key={`done-${item.id}`}
                    className="flex items-center gap-2 rounded-lg border border-dashed p-2"
                  >
                    <span className="truncate text-xs font-medium">
                      {item.subject || '(无主题)'}
                    </span>
                    {item.sentAppendFailed && (
                      <Badge variant="outline" className="shrink-0 gap-1 text-[10px] text-warning">
                        <MailWarningIcon className="size-3" />
                        已发送未归档
                      </Badge>
                    )}
                    <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
                      {formatOutboxStamp(item.updatedAt)}
                    </span>
                  </div>
                ))}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => void load()}>
            刷新
          </Button>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
