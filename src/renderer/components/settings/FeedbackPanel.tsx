import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { CopyIcon, DownloadIcon, Trash2Icon } from 'lucide-react'
import { toast } from 'sonner'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useDesktopInfo } from '@/lib/desktop'
import { isMockEnabled } from '@/lib/env'
import { hasDesktopBridge, invoke } from '@/lib/ipc'
import {
  FEEDBACK_CATEGORIES,
  FEEDBACK_DETAIL_MAX,
  FEEDBACK_MODULES,
  FEEDBACK_SEVERITIES,
  FEEDBACK_TITLE_MAX,
  type FeedbackCategory,
  type FeedbackEntryDto,
  type FeedbackModule,
  type FeedbackSeverity,
} from '../../../shared/feedbackContracts'

function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

export function FeedbackPanel() {
  const desktopInfo = useDesktopInfo()
  const demo = isMockEnabled || !hasDesktopBridge()
  const [entries, setEntries] = useState<FeedbackEntryDto[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [category, setCategory] = useState<FeedbackCategory>('功能反馈')
  const [module, setModule] = useState<FeedbackModule>('邮件')
  const [severity, setSeverity] = useState<FeedbackSeverity>('一般')
  const [title, setTitle] = useState('')
  const [detail, setDetail] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [exporting, setExporting] = useState(false)

  const loadEntries = useCallback(async () => {
    if (demo) return
    try {
      const result = await invoke('feedback:list', { limit: 200 })
      if (!result.ok) {
        setLoadError(result.message ?? '读取反馈记录失败')
        return
      }
      setLoadError(null)
      setEntries(result.entries)
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : '读取反馈记录失败')
    }
  }, [demo])

  useEffect(() => {
    void loadEntries()
  }, [loadEntries])

  async function submitFeedback(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (demo || submitting) return
    setSubmitting(true)
    try {
      const result = await invoke('feedback:submit', {
        category,
        module,
        severity,
        title,
        detail,
      })
      if (!result.ok) {
        toast.error(result.message ?? '提交反馈失败')
        return
      }
      setEntries((current) => [result.entry, ...current])
      setTitle('')
      setDetail('')
      toast.success('反馈已保存在本机，可随时复制或导出')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '提交反馈失败')
    } finally {
      setSubmitting(false)
    }
  }

  async function loadExport(): Promise<{ filename: string; content: string } | null> {
    if (demo || exporting) return null
    setExporting(true)
    try {
      const result = await invoke('feedback:export', {})
      if (!result.ok) {
        toast.error(result.message ?? '导出反馈失败')
        return null
      }
      return { filename: result.filename, content: result.content }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '导出反馈失败')
      return null
    } finally {
      setExporting(false)
    }
  }

  async function copyFeedback(): Promise<void> {
    const exported = await loadExport()
    if (!exported) return
    try {
      await navigator.clipboard.writeText(exported.content)
      toast.success('反馈记录已复制到剪贴板')
    } catch {
      toast.error('无法写入剪贴板，请改用导出 Markdown')
    }
  }

  async function exportFeedback(): Promise<void> {
    const exported = await loadExport()
    if (!exported) return
    downloadTextFile(exported.filename, exported.content)
    toast.success('反馈 Markdown 已导出')
  }

  async function deleteFeedback(id: string): Promise<void> {
    if (demo || exporting) return
    if (!window.confirm('删除这条本地反馈记录？此操作不可恢复。')) return
    try {
      const result = await invoke('feedback:delete', { id })
      if (!result.ok) {
        toast.error(result.message ?? '删除反馈失败')
        return
      }
      if (!result.deleted) {
        toast.error('反馈记录不存在或已删除')
        await loadEntries()
        return
      }
      setEntries((current) => current.filter((entry) => entry.id !== id))
      toast.success('反馈记录已删除')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '删除反馈失败')
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <Alert>
        <AlertTitle>反馈只保存在本机</AlertTitle>
        <AlertDescription>
          应用不会自动上传反馈记录。当前版本：{desktopInfo?.version ? `v${desktopInfo.version}` : '未知'}。
          需要提供给开发团队时，请使用“复制”或“导出 Markdown”。
        </AlertDescription>
      </Alert>

      <Card className="gap-3">
        <CardHeader>
          <CardTitle className="text-sm">提交本地反馈</CardTitle>
          <CardDescription className="text-xs">
            选择类型、所属模块与严重级别，填写标题和详情。请勿填写密码、授权码、API Key、真实邮件正文或客户隐私信息。
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={(event) => void submitFeedback(event)}>
            <FieldGroup>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field>
                  <FieldLabel>反馈类型</FieldLabel>
                  <Select value={category} onValueChange={(value) => setCategory(value as FeedbackCategory)} disabled={demo || submitting}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {FEEDBACK_CATEGORIES.map((item) => (
                          <SelectItem key={item} value={item}>
                            {item}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel>所属模块</FieldLabel>
                  <Select value={module} onValueChange={(value) => setModule(value as FeedbackModule)} disabled={demo || submitting}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {FEEDBACK_MODULES.map((item) => (
                          <SelectItem key={item} value={item}>
                            {item}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel>严重级别</FieldLabel>
                  <Select value={severity} onValueChange={(value) => setSeverity(value as FeedbackSeverity)} disabled={demo || submitting}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {FEEDBACK_SEVERITIES.map((item) => (
                          <SelectItem key={item} value={item}>
                            {item}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              </div>
              <Field>
                <FieldLabel htmlFor="feedback-title">标题</FieldLabel>
                <Input
                  id="feedback-title"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  maxLength={FEEDBACK_TITLE_MAX}
                  placeholder="用一句话说明问题或建议"
                  disabled={demo || submitting}
                />
                <FieldDescription>
                  {title.length}/{FEEDBACK_TITLE_MAX}
                </FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="feedback-detail">详情</FieldLabel>
                <Textarea
                  id="feedback-detail"
                  value={detail}
                  onChange={(event) => setDetail(event.target.value)}
                  maxLength={FEEDBACK_DETAIL_MAX}
                  rows={7}
                  placeholder="描述操作步骤、预期结果与实际结果；如为异常，可附上报错提示文本（请先脱敏）。"
                  disabled={demo || submitting}
                />
                <FieldDescription>
                  提交前会自动脱敏邮箱、手机号、证件号、银行卡号与常见令牌/凭据文本；仍需自行检查，勿提交密码或真实邮件正文。
                  {' '}
                  {detail.length}/{FEEDBACK_DETAIL_MAX}
                </FieldDescription>
              </Field>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" size="sm" disabled={demo || submitting || !title.trim() || !detail.trim()}>
                  {submitting ? '保存中…' : '保存到本机'}
                </Button>
                {demo && <span className="text-xs text-muted-foreground">演示模式或浏览器预览不会写入本地反馈。</span>}
              </div>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>

      <Card className="gap-3">
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex flex-col gap-1">
              <CardTitle className="text-sm">本地反馈记录（{entries.length}）</CardTitle>
              <CardDescription className="text-xs">
                仅保存在本机数据库；导出和复制内容只包含反馈字段与应用版本信息，不包含邮件正文、主题或凭据。
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={demo || exporting || entries.length === 0}
                onClick={() => void copyFeedback()}
              >
                <CopyIcon data-icon="inline-start" />
                复制全部
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={demo || exporting || entries.length === 0}
                onClick={() => void exportFeedback()}
              >
                <DownloadIcon data-icon="inline-start" />
                导出 Markdown
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {loadError && <p className="text-xs text-destructive">{loadError}</p>}
          {entries.length === 0 ? (
            <div className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">
              {demo ? '演示模式不加载本地反馈记录。' : '还没有反馈记录。提交后会显示在这里。'}
            </div>
          ) : (
            entries.map((entry) => (
              <article key={entry.id} className="rounded-lg border bg-muted/20 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="outline" className="text-[10px]">{entry.category}</Badge>
                    <Badge variant="outline" className="text-[10px]">{entry.module}</Badge>
                    <Badge variant="outline" className="text-[10px]">{entry.severity}</Badge>
                    <h3 className="text-sm font-semibold">{entry.title}</h3>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label="删除反馈记录"
                    disabled={demo || exporting}
                    onClick={() => void deleteFeedback(entry.id)}
                  >
                    <Trash2Icon />
                  </Button>
                </div>
                <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-relaxed text-muted-foreground">{entry.detail}</p>
                <p className="mt-2 text-[11px] text-muted-foreground">
                  {new Date(entry.createdAt).toLocaleString('zh-CN')} · v{entry.appVersion} · {entry.platform}
                </p>
              </article>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  )
}
