import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ClipboardCopyIcon,
  RefreshCwIcon,
  Settings2Icon,
  SparklesIcon,
  XIcon,
} from 'lucide-react'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Separator } from '@/components/ui/separator'
import { Spinner } from '@/components/ui/spinner'
import { Citation } from '@/components/shared/bits'
import { confidenceLabel, sampleBadge, summaryFreshness } from '@/lib/aiCards'
import { invoke } from '@/lib/ipc'
import { useMailStore } from '@/stores/mailStore'
import { useSettingsStore } from '@/stores/settingsStore'
import type { Email, MailSummary } from '@/lib/mock-data'

export function SummaryCard({
  email,
  onClose,
}: {
  email: Email
  onClose: () => void
}) {
  const navigate = useNavigate()
  const source = useMailStore((state) => state.source)
  const aiConfigured = useSettingsStore((state) => state.aiConfigured)
  const [summary, setSummary] = useState<MailSummary | undefined>(email.summary)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<string[]>([])
  const [todoBusy, setTodoBusy] = useState<string | null>(null)

  useEffect(() => {
    setSummary(email.summary)
    setError(null)
    setCreated([])
  }, [email.id, email.summary])

  const loadSummary = useCallback(
    async (force: boolean) => {
      if (source !== 'live') return
      setLoading(true)
      setError(null)
      try {
        const res = await invoke('ai:mail:summary', { messageId: email.id, force })
        if (!res.ok) {
          setError(res.message ?? '生成摘要失败')
          return
        }
        setSummary(res.result.summary)
      } catch {
        setError('无法连接本地服务，生成摘要失败')
      } finally {
        setLoading(false)
      }
    },
    [email.id, source],
  )

  useEffect(() => {
    if (source === 'live' && aiConfigured) void loadSummary(false)
  }, [source, aiConfigured, loadSummary])

  async function regenerate() {
    if (source === 'mock') {
      toast.success('摘要已重新生成（演示模式）')
      return
    }
    await loadSummary(true)
  }

  async function copyMarkdown() {
    if (!summary) return
    const lines = [
      summary.conclusion,
      '',
      ...summary.points.map((point, index) => `${index + 1}. ${point.text}`),
      ...(summary.todos.length > 0
        ? ['', '待办：', ...summary.todos.map((todo) => `- ${todo.text}${todo.due ? `（${todo.due}）` : ''}`)]
        : []),
      ...(summary.keyInfo.length > 0
        ? ['', ...summary.keyInfo.map((info) => `${info.label}：${info.value}`)]
        : []),
    ]
    try {
      await navigator.clipboard.writeText(lines.join('\n'))
      toast.success('已复制为 Markdown')
    } catch {
      toast.error('复制失败，请手动选择文本后复制')
    }
  }

  async function createTodo(todoText: string) {
    if (created.includes(todoText) || todoBusy) return
    if (source === 'mock') {
      setCreated((prev) => [...prev, todoText])
      toast.success(`已创建待办：${todoText}`)
      return
    }
    setTodoBusy(todoText)
    try {
      const res = await invoke('todos:create', {
        title: todoText,
        sourceMessageId: email.id,
        priority: 'medium',
      })
      if (!res.ok) {
        toast.error(res.message ?? '创建待办失败')
        return
      }
      setCreated((prev) => [...prev, todoText])
      toast.success(`已创建待办：${todoText}`)
    } catch {
      toast.error('无法连接本地服务，创建待办失败')
    } finally {
      setTodoBusy(null)
    }
  }

  if (!summary) {
    return (
      <Card className="gap-3 border-dashed bg-card py-3">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <SparklesIcon className="size-4 text-muted-foreground" />
            AI 摘要
            {!aiConfigured && (
              <Badge variant="outline" className="text-[10px]">
                未配置 AI 服务
              </Badge>
            )}
          </CardTitle>
          <CardAction>
            <Button variant="ghost" size="icon-xs" onClick={onClose} aria-label="关闭摘要">
              <XIcon />
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {loading ? (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <Spinner data-icon="inline-start" />
              正在读取邮件内容并生成摘要…
            </p>
          ) : error ? (
            <>
              <p className="text-xs text-destructive">{error}</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => void loadSummary(true)}>
                  <RefreshCwIcon data-icon="inline-start" />
                  重试生成
                </Button>
                <Button size="sm" variant="ghost" onClick={() => navigate('/settings/ai')}>
                  <Settings2Icon data-icon="inline-start" />
                  前往 AI 设置
                </Button>
              </div>
            </>
          ) : !aiConfigured ? (
            <>
              <p className="text-xs text-muted-foreground">
                尚未配置 AI 服务，无法生成摘要；系统不会伪造 AI 结果。请在设置中完成 AI 服务配置后重试。
              </p>
              <Button size="sm" variant="outline" className="w-fit" onClick={() => navigate('/settings/ai')}>
                <Settings2Icon data-icon="inline-start" />
                前往设置 · AI 服务
              </Button>
            </>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">
                尚未为这封邮件生成摘要。配置已就绪，可以立即生成单封摘要，或使用 Agent 生成会话级摘要。
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => void loadSummary(true)}>
                  <SparklesIcon data-icon="inline-start" />
                  生成摘要
                </Button>
                <Button size="sm" variant="ghost" onClick={() => navigate('/settings/ai')}>
                  <Settings2Icon data-icon="inline-start" />
                  查看 AI 设置
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    )
  }

  const freshness = summaryFreshness({
    stale: summary.meta.stale,
    generatedAt: summary.meta.generatedAtMs ?? null,
  })
  const sampled = sampleBadge(summary.meta.sampled)

  return (
    <Card className="gap-3 border-primary/25 bg-accent/25 py-3">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <SparklesIcon className="size-4 text-primary" />
          AI 摘要 · 会话 {email.threadCount} 封
          <Badge variant={freshness.stale ? 'outline' : 'secondary'} className="text-[10px]">
            {freshness.label}
          </Badge>
          {sampled.visible && (
            <Badge variant="outline" className="text-[10px]">
              {sampled.label}
            </Badge>
          )}
          {typeof summary.meta.confidence === 'number' && (
            <Badge variant="outline" className="text-[10px]">
              {confidenceLabel(summary.meta.confidence).label}
            </Badge>
          )}
        </CardTitle>
        <CardAction className="flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={() => void regenerate()} disabled={loading}>
            {loading ? <Spinner data-icon="inline-start" /> : <RefreshCwIcon data-icon="inline-start" />}
            刷新
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void copyMarkdown()}>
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

        {summary.points.length > 0 && (
          <>
            <Separator />
            <div className="flex flex-col gap-1.5">
              <p className="text-xs font-medium text-muted-foreground">关键要点</p>
              <ol className="flex flex-col gap-1.5">
                {summary.points.map((point, index) => (
                  <li key={`${index}-${point.text}`} className="flex items-start gap-2 text-sm">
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
          </>
        )}

        {summary.todos.length > 0 && (
          <>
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
                      disabled={isCreated || todoBusy === todo.text}
                      onClick={() => void createTodo(todo.text)}
                    >
                      {todoBusy === todo.text ? <Spinner data-icon="inline-start" /> : null}
                      {isCreated ? '已创建' : '创建待办'}
                    </Button>
                  </div>
                )
              })}
            </div>
          </>
        )}

        {summary.keyInfo.length > 0 && (
          <>
            <Separator />
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              {summary.keyInfo.map((info) => (
                <span key={`${info.label}-${info.value}`} className="flex items-center gap-1.5">
                  <span className="text-muted-foreground">{info.label}</span>
                  <span className="font-medium">{info.value}</span>
                </span>
              ))}
            </div>
          </>
        )}

        <Separator />
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
          <span>来源：{summary.meta.sources} 封邮件</span>
          <span>·</span>
          <span>模型 {summary.meta.model || '未知'}</span>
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
