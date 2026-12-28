import { useEffect, useMemo, useState } from 'react'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { invoke, subscribeEmlOpen } from '@/lib/ipc'
import { sanitizeMailHtml } from '@/lib/sanitize'
import type { EmlOpenPayload } from '../../../shared/ipcContracts'

function toPayload(value: unknown): EmlOpenPayload | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  if (typeof record.filePath !== 'string' || typeof record.subject !== 'string') return null
  return {
    filePath: record.filePath,
    subject: record.subject,
    from: typeof record.from === 'string' ? record.from : '',
    to: typeof record.to === 'string' ? record.to : '',
    dateText: typeof record.dateText === 'string' ? record.dateText : '',
    text: typeof record.text === 'string' ? record.text : '',
    html: typeof record.html === 'string' ? record.html : '',
    truncated: record.truncated === true,
  }
}

/**
 * 展示通过系统文件关联双击打开的 .eml。
 * 既接收主进程推送，也在挂载时主动拉取一次，避免推送早于订阅导致丢失。
 */
export function EmlPreviewDialog() {
  const [payload, setPayload] = useState<EmlOpenPayload | null>(null)

  useEffect(() => {
    const unsubscribe = subscribeEmlOpen((value) => {
      const next = toPayload(value)
      if (next) setPayload(next)
    })
    let cancelled = false
    void invoke('eml:current')
      .then((value) => {
        const next = toPayload(value)
        if (!cancelled && next) setPayload((prev) => prev ?? next)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  const safeHtml = useMemo(() => (payload?.html ? sanitizeMailHtml(payload.html) : ''), [payload])
  const meta = [payload?.from ? `发件人：${payload.from}` : '', payload?.to ? `收件人：${payload.to}` : '', payload?.dateText ?? '']
    .filter(Boolean)
    .join(' · ')

  return (
    <Dialog open={payload !== null} onOpenChange={(open) => { if (!open) setPayload(null) }}>
      <DialogContent className="max-h-[86vh] sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="pr-6 break-words">{payload?.subject ?? '外部邮件'}</DialogTitle>
          <DialogDescription className="break-all">{meta || '已通过文件关联打开'}</DialogDescription>
        </DialogHeader>
        <div className="app-scroll flex max-h-[58vh] flex-col gap-2 overflow-y-auto rounded-lg border bg-muted/20 p-3">
          {payload?.truncated && (
            <p className="text-xs text-warning">内容较长，已截断展示；完整内容请用其它邮件客户端打开。</p>
          )}
          {safeHtml ? (
            <div
              className="mail-body text-sm leading-relaxed [&_img]:max-w-full [&_table]:max-w-full"
              // 已通过 sanitizeMailHtml 清理脚本、iframe、事件属性与外链协议
              dangerouslySetInnerHTML={{ __html: safeHtml }}
            />
          ) : (
            <pre className="text-sm whitespace-pre-wrap break-words font-[inherit]">{payload?.text || '（此邮件没有可展示的正文）'}</pre>
          )}
        </div>
        <DialogFooter>
          <span className="mr-auto truncate text-[11px] text-muted-foreground">{payload?.filePath}</span>
          <Button variant="outline" onClick={() => setPayload(null)}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
