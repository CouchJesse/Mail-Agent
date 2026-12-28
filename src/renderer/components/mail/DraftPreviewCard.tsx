import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ClipboardCopyIcon,
  PenLineIcon,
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
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { invoke } from '@/lib/ipc'
import { prototypeMock } from '@/lib/prototypeMock'
import { useMailStore } from '@/stores/mailStore'
import { useSettingsStore } from '@/stores/settingsStore'
import type { Email } from '@/lib/mock-data'

interface ReplyDraftResult {
  subject: string
  bodyText: string
  bodyHtml: string
  to: Array<{ name: string; email: string }>
  model: string
  lengthWarning?: boolean
  lengthWarningMessage?: string
}

interface DraftParams {
  tone: string
  length: string
  language: string
  quote: boolean
}

function LiveDraftPreview({ email, onClose }: { email: Email; onClose: () => void }) {
  const navigate = useNavigate()
  const aiConfigured = useSettingsStore((state) => state.aiConfigured)
  const [draft, setDraft] = useState<ReplyDraftResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [tone, setTone] = useState('formal')
  const [length, setLength] = useState('medium')
  const [language, setLanguage] = useState('auto')
  const [quote, setQuote] = useState(true)
  const [saving, setSaving] = useState<'insert' | 'save' | null>(null)

  const generate = useCallback(
    async (params: DraftParams) => {
      setLoading(true)
      setError(null)
      try {
        const res = await invoke('ai:mail:draftReply', {
          threadId: email.threadId,
          tone: params.tone,
          length: params.length,
          language: params.language,
          includeOriginal: params.quote,
        })
        if (!res.ok) {
          setError(res.message ?? '生成回复草稿失败')
          return
        }
        setDraft(res.result)
      } catch {
        setError('无法连接本地服务，生成回复草稿失败')
      } finally {
        setLoading(false)
      }
    },
    [email.threadId],
  )

  useEffect(() => {
    if (!aiConfigured) return
    void generate({ tone: 'formal', length: 'medium', language: 'auto', quote: true })
  }, [email.threadId, aiConfigured, generate])

  function regenerateWith(overrides: Partial<DraftParams> = {}) {
    void generate({ tone, length, language, quote, ...overrides })
  }

  async function saveDraft(openCompose: boolean) {
    if (!draft || saving) return
    setSaving(openCompose ? 'insert' : 'save')
    try {
      const res = await invoke('drafts:save', {
        draft: {
          accountId: email.accountId,
          subject: draft.subject,
          bodyText: draft.bodyText,
          bodyHtml: draft.bodyHtml,
          to: draft.to.map((item) => item.email),
          cc: [],
          bcc: [],
        },
      })
      if (!res.ok) {
        toast.error(res.message ?? '保存草稿失败')
        return
      }
      window.dispatchEvent(new Event('mailagent:drafts-changed'))
      window.dispatchEvent(new Event('mailagent:outbox-changed'))
      if (openCompose) navigate(`/compose?draft=${encodeURIComponent(res.draft.id)}`)
      else toast.success('已保存为本地草稿（标记：包含 AI 生成内容）')
    } catch {
      toast.error('无法连接本地服务，保存草稿失败')
    } finally {
      setSaving(null)
    }
  }

  async function copyDraft() {
    if (!draft) return
    try {
      await navigator.clipboard.writeText(draft.bodyText)
      toast.success('已复制草稿正文')
    } catch {
      toast.error('复制失败，请手动选择文本后复制')
    }
  }

  if (!draft) {
    return (
      <Card className="gap-3 border-dashed bg-card py-3">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <SparklesIcon className="size-4 text-muted-foreground" />
            AI 回复草稿
            {!aiConfigured && (
              <Badge variant="outline" className="text-[10px]">
                未配置 AI 服务
              </Badge>
            )}
          </CardTitle>
          <CardAction>
            <Button variant="ghost" size="icon-xs" onClick={onClose} aria-label="关闭起草预览">
              <XIcon />
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {loading ? (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <Spinner data-icon="inline-start" />
              正在读取会话上下文并生成回复草稿…
            </p>
          ) : error ? (
            <>
              <p className="text-xs text-destructive">{error}</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => regenerateWith()}>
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
                尚未配置 AI 服务，无法生成回复草稿；系统不会伪造 AI 结果。请在设置中配置后重试。
              </p>
              <Button size="sm" variant="outline" className="w-fit" onClick={() => navigate('/settings/ai')}>
                <Settings2Icon data-icon="inline-start" />
                前往设置 · AI 服务
              </Button>
            </>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">
                配置已就绪，可以基于当前会话生成回复草稿。AI 只生成草稿，不会自动发送。
              </p>
              <Button size="sm" className="w-fit" onClick={() => regenerateWith()}>
                <SparklesIcon data-icon="inline-start" />
                生成回复草稿
              </Button>
            </>
          )}
        </CardContent>
      </Card>
    )
  }

  return (
    <Card className="gap-3 border-primary/25 bg-accent/25 py-3">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-sm">
          <SparklesIcon className="size-4 text-primary" />
          {draft.subject || 'AI 回复草稿'}
          <Badge variant="secondary" className="text-[10px]">
            包含 AI 生成内容 · 请核对后发送
          </Badge>
        </CardTitle>
        <CardAction className="flex items-center gap-1">
          <Button variant="ghost" size="sm" disabled={loading} onClick={() => regenerateWith()}>
            {loading ? <Spinner data-icon="inline-start" /> : <RefreshCwIcon data-icon="inline-start" />}
            重新生成
          </Button>
          <Button variant="ghost" size="icon-xs" onClick={onClose} aria-label="关闭起草预览">
            <XIcon />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>来源会话：{email.threadCount} 封邮件 · 模型 {draft.model || '未知'}</span>
          <label className="flex items-center gap-1.5">
            <Checkbox checked={quote} onCheckedChange={(value) => setQuote(value === true)} />
            引用原文
          </label>
        </div>

        <FieldGroup className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field>
            <FieldLabel>语气</FieldLabel>
            <Select value={tone} onValueChange={setTone}>
              <SelectTrigger className="w-full" size="sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="formal">正式</SelectItem>
                  <SelectItem value="friendly">友好</SelectItem>
                  <SelectItem value="concise">简洁</SelectItem>
                  <SelectItem value="assertive">坚定</SelectItem>
                  <SelectItem value="diplomatic">委婉</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel>长度</FieldLabel>
            <Select value={length} onValueChange={setLength}>
              <SelectTrigger className="w-full" size="sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="short">短（≤80 字）</SelectItem>
                  <SelectItem value="medium">中（80–200 字）</SelectItem>
                  <SelectItem value="long">长（200 字以上）</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel>语言</FieldLabel>
            <Select value={language} onValueChange={setLanguage}>
              <SelectTrigger className="w-full" size="sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="auto">跟随原邮件</SelectItem>
                  <SelectItem value="zh">中文</SelectItem>
                  <SelectItem value="en">英文</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel>快捷调整</FieldLabel>
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              className="w-full"
              onValueChange={(value) => {
                if (!value) return
                if (value === '更简洁') {
                  setLength('short')
                  regenerateWith({ length: 'short' })
                } else if (value === '更委婉') {
                  setTone('diplomatic')
                  regenerateWith({ tone: 'diplomatic' })
                } else if (value === '英文') {
                  setLanguage('en')
                  regenerateWith({ language: 'en' })
                }
              }}
            >
              <ToggleGroupItem value="更简洁" className="px-2 text-xs">
                更简洁
              </ToggleGroupItem>
              <ToggleGroupItem value="更委婉" className="px-2 text-xs">
                更委婉
              </ToggleGroupItem>
              <ToggleGroupItem value="英文" className="px-2 text-xs">
                英文
              </ToggleGroupItem>
            </ToggleGroup>
          </Field>
        </FieldGroup>

        {draft.lengthWarning && (
          <p className="text-[11px] text-warning">{draft.lengthWarningMessage ?? '草稿长度超出所选范围，请核对。'}</p>
        )}

        <div className="max-h-80 overflow-y-auto rounded-lg border bg-muted/25 p-3">
          <pre className="font-sans text-sm leading-relaxed whitespace-pre-wrap">{draft.bodyText}</pre>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={saving !== null} onClick={() => void saveDraft(true)}>
            {saving === 'insert' ? <Spinner data-icon="inline-start" /> : <PenLineIcon data-icon="inline-start" />}
            插入编辑器
          </Button>
          <Button variant="outline" size="sm" onClick={() => void copyDraft()}>
            <ClipboardCopyIcon data-icon="inline-start" />
            复制
          </Button>
          <Button variant="outline" size="sm" disabled={saving !== null} onClick={() => void saveDraft(false)}>
            {saving === 'save' ? <Spinner data-icon="inline-start" /> : null}
            保存为草稿
          </Button>
          <span className="ml-auto text-[11px] text-muted-foreground">AI 不会自动发送任何邮件</span>
        </div>
      </CardContent>
    </Card>
  )
}

function MockDraftPreview({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate()
  const [tone, setTone] = useState('formal')
  const [length, setLength] = useState('medium')
  const [language, setLanguage] = useState('follow')
  const [quote, setQuote] = useState(true)
  const [loading, setLoading] = useState(false)

  function regenerate(message: string) {
    setLoading(true)
    window.setTimeout(() => {
      setLoading(false)
      toast.success(message)
    }, 800)
  }

  return (
    <Card className="gap-3 border-primary/25 bg-accent/25 py-3">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <SparklesIcon className="size-4 text-primary" />
          {prototypeMock.draftPreview.title || 'AI 起草预览'}
          <Badge variant="secondary" className="text-[10px]">
            未发送 · 需确认
          </Badge>
        </CardTitle>
        <CardAction className="flex items-center gap-1">
          <Button variant="ghost" size="sm" disabled={loading} onClick={() => regenerate('已重新生成回复草稿')}>
            {loading ? <Spinner data-icon="inline-start" /> : <RefreshCwIcon data-icon="inline-start" />}
            重新生成
          </Button>
          <Button variant="ghost" size="icon-xs" onClick={onClose} aria-label="关闭起草预览">
            <XIcon />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{prototypeMock.draftPreview.context}</span>
          <label className="flex items-center gap-1.5">
            <Checkbox checked={quote} onCheckedChange={(value) => setQuote(value === true)} />
            引用原文
          </label>
        </div>
        <FieldGroup className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field>
            <FieldLabel>语气</FieldLabel>
            <Select value={tone} onValueChange={setTone}>
              <SelectTrigger className="w-full" size="sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="formal">正式</SelectItem>
                  <SelectItem value="friendly">友好</SelectItem>
                  <SelectItem value="concise">简洁</SelectItem>
                  <SelectItem value="firm">坚定</SelectItem>
                  <SelectItem value="tactful">委婉</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel>长度</FieldLabel>
            <Select value={length} onValueChange={setLength}>
              <SelectTrigger className="w-full" size="sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="short">短（≤80 字）</SelectItem>
                  <SelectItem value="medium">中（80–200 字）</SelectItem>
                  <SelectItem value="long">长（200 字以上）</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel>语言</FieldLabel>
            <Select value={language} onValueChange={setLanguage}>
              <SelectTrigger className="w-full" size="sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="follow">跟随原邮件</SelectItem>
                  <SelectItem value="zh">中文</SelectItem>
                  <SelectItem value="en">英文</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel>快捷调整</FieldLabel>
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              className="w-full"
              onValueChange={(value) => {
                if (value) regenerate(`已按「${value}」调整并重新生成`)
              }}
            >
              <ToggleGroupItem value="更简洁" className="px-2 text-xs">
                更简洁
              </ToggleGroupItem>
              <ToggleGroupItem value="更委婉" className="px-2 text-xs">
                更委婉
              </ToggleGroupItem>
              <ToggleGroupItem value="英文" className="px-2 text-xs">
                英文
              </ToggleGroupItem>
            </ToggleGroup>
          </Field>
        </FieldGroup>
        <div className="rounded-lg border bg-muted/25 p-3">
          <pre className="font-sans text-sm leading-relaxed whitespace-pre-wrap">{prototypeMock.draftPreview.text}</pre>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => navigate('/compose?mode=reply&ai=1')}>
            <PenLineIcon data-icon="inline-start" />
            插入编辑器
          </Button>
          <Button variant="outline" size="sm" onClick={() => toast.success('已复制草稿正文')}>
            <ClipboardCopyIcon data-icon="inline-start" />
            复制
          </Button>
          <Button variant="outline" size="sm" onClick={() => toast.success('已保存为草稿（标记：包含 AI 生成内容）')}>
            保存为草稿
          </Button>
          <span className="ml-auto text-[11px] text-muted-foreground">AI 不会自动发送任何邮件</span>
        </div>
      </CardContent>
    </Card>
  )
}

export function DraftPreviewCard({ email, onClose }: { email: Email; onClose: () => void }) {
  const source = useMailStore((state) => state.source)
  return source === 'live' ? <LiveDraftPreview email={email} onClose={onClose} /> : <MockDraftPreview onClose={onClose} />
}
