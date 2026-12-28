import { useMemo, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { toast } from 'sonner'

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
import { classifyMailBodyLink } from '@/lib/mailBodyLinks'
import { prepareMailHtml } from '@/lib/sanitize'

export interface MailHtmlViewProps {
  html: string
  allowRemote?: boolean
  className?: string
  onMailto?: (address: string) => void
}

/**
 * 邮件正文统一渲染组件：负责 HTML 清洗、远程图片拦截与外部链接二次确认。
 */
export function MailHtmlView({ html, allowRemote = false, className, onMailto }: MailHtmlViewProps) {
  const prepared = useMemo(() => prepareMailHtml(html, allowRemote), [html, allowRemote])
  const [linkPrompt, setLinkPrompt] = useState<string | null>(null)

  function handleClick(event: ReactMouseEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement | null
    const anchor = target?.closest('a')
    if (!anchor) return
    event.preventDefault()
    const action = classifyMailBodyLink(anchor.getAttribute('href') ?? '')
    if (action.kind === 'external') {
      setLinkPrompt(action.url)
    } else if (action.kind === 'mailto') {
      if (onMailto) onMailto(action.address)
      else toast.info('当前视图不支持直接写邮件')
    } else {
      toast.info('已忽略不支持的链接协议')
    }
  }

  async function confirmOpenLink() {
    if (!linkPrompt) return
    const url = linkPrompt
    setLinkPrompt(null)
    try {
      const result = await invoke('app:openExternal', { url })
      if (!result.ok) toast.error(result.message ?? '打开外部链接失败')
    } catch {
      toast.error('打开外部链接失败')
    }
  }

  return (
    <>
      <div
        className={className}
        onClick={handleClick}
        dangerouslySetInnerHTML={{ __html: prepared.html }}
      />
      <Dialog
        open={linkPrompt !== null}
        onOpenChange={(open) => {
          if (!open) setLinkPrompt(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>打开外部链接</DialogTitle>
            <DialogDescription>
              即将在系统默认浏览器中打开以下地址，请确认链接来源可信。
            </DialogDescription>
          </DialogHeader>
          <p className="break-all rounded-md bg-muted px-2.5 py-2 text-xs">{linkPrompt}</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLinkPrompt(null)}>
              取消
            </Button>
            <Button onClick={() => void confirmOpenLink()}>打开链接</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
