import { useState } from 'react'
import {
  ClipboardCopyIcon,
  RefreshCwIcon,
  SparklesIcon,
  XIcon,
} from 'lucide-react'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Separator } from '@/components/ui/separator'
import { Citation } from '@/components/shared/bits'
import type { Email } from '@/lib/mock-data'

export function SummaryCard({
  email,
  onClose,
}: {
  email: Email
  onClose: () => void
}) {
  const [regenerating, setRegenerating] = useState(false)
  const [created, setCreated] = useState<string[]>([])
  const summary = email.summary

  function regenerate() {
    setRegenerating(true)
    window.setTimeout(() => {
      setRegenerating(false)
      toast.success('摘要已重新生成（原文未变化时复用缓存）')
    }, 900)
  }

  if (!summary) {
    return (
      <Card className="gap-3 border-primary/20 bg-accent/30 py-3">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <SparklesIcon className="size-4 text-primary" />
            AI 摘要
          </CardTitle>
          <CardAction>
            <Button variant="ghost" size="icon-xs" onClick={onClose} aria-label="关闭摘要">
              <XIcon />
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          <p className="text-xs text-muted-foreground">
            尚未为这封邮件生成摘要。点击下方按钮调用「摘要与标签」任务路由。
          </p>
          <Button size="sm" variant="outline" className="w-fit" onClick={regenerate} disabled={regenerating}>
            <SparklesIcon data-icon="inline-start" />
            {regenerating ? '正在生成摘要…' : '生成单封摘要'}
          </Button>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card className="gap-3 border-primary/25 bg-accent/25 py-3">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <SparklesIcon className="size-4 text-primary" />
          AI 摘要 · 会话 {email.threadCount} 封
          <Badge variant="secondary" className="text-[10px]">
            已缓存 · 原文未变化
          </Badge>
        </CardTitle>
        <CardAction className="flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={regenerate} disabled={regenerating}>
            <RefreshCwIcon data-icon="inline-start" />
            刷新
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => toast.success('已复制为 Markdown')}
          >
            <ClipboardCopyIcon data-icon="inline-start" />
            复制
          </Button>
          <Button variant="ghost" size="icon-xs" onClick={onClose} aria-label="关闭摘要">
            <XIcon />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="rounded-lg bg-background/80 p-3 text-sm font-medium leading-relaxed ring-1 ring-primary/15">
          {summary.conclusion}
        </div>

        <div className="flex flex-col gap-1.5">
          <p className="text-xs font-medium text-muted-foreground">关键要点</p>
          <ol className="flex flex-col gap-1.5">
            {summary.points.map((point, index) => (
              <li key={point.text} className="flex items-start gap-2 text-sm">
                <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded bg-muted text-[10px] font-medium text-muted-foreground">
                  {index + 1}
                </span>
                <span>
                  {point.text}
                  {point.cite && <Citation n={point.cite} />}
                </span>
              </li>
            ))}
          </ol>
        </div>

        <Separator />

        <div className="flex flex-col gap-2">
          <p className="text-xs font-medium text-muted-foreground">需要我做的事</p>
          {summary.todos.map((todo) => {
            const isCreated = created.includes(todo.text)
            return (
              <div key={todo.text} className="flex items-center gap-2 text-sm">
                <Checkbox defaultChecked={todo.done} aria-label={todo.text} />
                <span className="flex-1 truncate">{todo.text}</span>
                {todo.due && (
                  <span className="shrink-0 text-[11px] text-muted-foreground">
                    截止 {todo.due}
                  </span>
                )}
                <Button
                  variant={isCreated ? 'secondary' : 'outline'}
                  size="xs"
                  disabled={isCreated}
                  onClick={() => {
                    setCreated((prev) => [...prev, todo.text])
                    toast.success(`已创建待办：${todo.text}`)
                  }}
                >
                  {isCreated ? '已创建' : '创建待办'}
                </Button>
              </div>
            )
          })}
        </div>

        <Separator />

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          {summary.keyInfo.map((info) => (
            <span key={info.label} className="flex items-center gap-1.5">
              <span className="text-muted-foreground">{info.label}</span>
              <span className="font-medium">{info.value}</span>
            </span>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
          <span>来源：{summary.meta.sources} 封邮件</span>
          <span>·</span>
          <span>模型 {summary.meta.model}</span>
          <span>·</span>
          <span>生成于 {summary.meta.generatedAt}</span>
          {summary.meta.attachmentNote && (
            <>
              <span>·</span>
              <span>{summary.meta.attachmentNote}</span>
            </>
          )}
          <Badge variant="outline" className="ml-auto text-[10px]">
            引用已校验
          </Badge>
        </div>
      </CardContent>
    </Card>
  )
}
