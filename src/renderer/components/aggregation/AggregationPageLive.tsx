import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowUpRightIcon,
  BarChart3Icon,
  CalendarRangeIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClockIcon,
  FileBarChart2Icon,
  SparklesIcon,
  UsersIcon,
} from 'lucide-react'
import { toast } from 'sonner'

import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { PageHeader } from '@/components/shared/bits'
import type {
  AccountDto,
  AgentCitation,
  AgentScope,
  AggregationResult,
  FolderDto,
  ReportDto,
  ReportType,
} from '../../../shared/ipcContracts'
import { invoke } from '@/lib/ipc'
import {
  aggregationExportFilename,
  buildAggregationMarkdown,
  defaultRangeDays,
  formatRangeText,
  mapInsightCards,
  mapSenderRows,
  mapTimelineBuckets,
  mapTopicCards,
  parseDateRangeInput,
  reportTypeLabel,
  toggleTopicOpen,
  type TopicCardView,
} from '@/lib/aggregationView'
import {
  estimateScopeFromFolders,
  formatDate,
  formatDateTime,
  isLargeScope,
  largeScopeWarning,
  normalizeScopeForSave,
} from '@/lib/agentView'
import { cn } from '@/lib/utils'

const dimensions = [
  { id: 'time', name: '时间线', desc: '按天 / 周聚合事件', icon: ClockIcon },
  { id: 'sender', name: '发件人', desc: '发件人排行与未回复', icon: UsersIcon },
  { id: 'events', name: '事件', desc: '主题聚类与合并', icon: FileBarChart2Icon },
  { id: 'insights', name: '洞察', desc: '待跟进 / 风险 / 建议', icon: SparklesIcon },
] as const

type DimensionId = (typeof dimensions)[number]['id']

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

function AggregationCitationText({
  text,
  citations,
  onOpen,
}: {
  text: string
  citations: AgentCitation[]
  onOpen: (citation: AgentCitation) => void
}) {
  const byNumber = useMemo(() => new Map(citations.map((citation) => [citation.n, citation])), [citations])
  const parts = text.split(/(\[\d+\])/g)
  return (
    <span className="whitespace-pre-wrap">
      {parts.map((part, index) => {
        const match = /^\[(\d+)\]$/.exec(part)
        if (!match) return <span key={index}>{part}</span>
        const citation = byNumber.get(Number(match[1]))
        if (!citation) return <span key={index}>{part}</span>
        return (
          <button
            key={index}
            type="button"
            disabled={citation.missing}
            title={citation.missing ? '原邮件已删除' : `${citation.subject} · ${citation.from}`}
            onClick={() => onOpen(citation)}
            className={cn(
              'mx-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full border px-1.5 align-middle text-[11px] font-medium',
              citation.missing
                ? 'cursor-not-allowed border-muted text-muted-foreground line-through'
                : 'border-primary/30 bg-primary/10 text-primary hover:bg-primary/20',
            )}
          >
            {citation.n}
          </button>
        )
      })}
    </span>
  )
}

interface RangeApplyInput {
  scope: AgentScope
  granularity: 'day' | 'week' | 'month'
  reportType: ReportType
  generateReport: boolean
}

function RangeDialogLive({
  open,
  onOpenChange,
  scope,
  accounts,
  folders,
  granularity,
  busy,
  onApply,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  scope: AgentScope
  accounts: AccountDto[]
  folders: FolderDto[]
  granularity: 'day' | 'week' | 'month'
  busy: boolean
  onApply: (input: RangeApplyInput) => Promise<void> | void
}) {
  const [selectedAccounts, setSelectedAccounts] = useState<string[]>([])
  const [fromInput, setFromInput] = useState('')
  const [toInput, setToInput] = useState('')
  const [groupBy, setGroupBy] = useState<'day' | 'week' | 'month'>(granularity)
  const [reportType, setReportType] = useState<ReportType>('weekly')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    const now = Date.now()
    const range = { from: scope.from ?? defaultRangeDays('aggregation', now).from, to: scope.to ?? now }
    setSelectedAccounts(scope.accountIds ?? [])
    setFromInput(formatDate(range.from))
    setToInput(formatDate(range.to))
    setGroupBy(granularity)
    setReportType('weekly')
    setError(null)
  }, [open, granularity, JSON.stringify(scope)])

  const previewScope = useMemo(() => {
    const parsed = parseDateRangeInput(fromInput, toInput)
    const now = Date.now()
    if (!parsed.ok) return normalizeScopeForSave({ accountIds: selectedAccounts.length ? selectedAccounts : null }, now)
    return normalizeScopeForSave(
      {
        accountIds: selectedAccounts.length ? selectedAccounts : null,
        from: parsed.from,
        to: parsed.to,
      },
      now,
    )
  }, [fromInput, toInput, selectedAccounts])

  const estimate = useMemo(
    () =>
      estimateScopeFromFolders(
        folders.map((folder) => ({
          id: folder.id,
          accountId: folder.accountId,
          role: folder.role,
          totalCount: folder.totalCount,
        })),
        previewScope,
      ),
    [folders, previewScope],
  )

  function toggleAccount(id: string): void {
    setSelectedAccounts((prev) => {
      const allIds = accounts.map((account) => account.id)
      if (prev.length === 0) {
        const next = allIds.filter((item) => item !== id)
        return next.length === allIds.length ? [] : next
      }
      const next = prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
      if (next.length === 0 || next.length === allIds.length) return []
      return next
    })
  }

  async function apply(generateReport: boolean): Promise<void> {
    const parsed = parseDateRangeInput(fromInput, toInput)
    if (!parsed.ok) {
      setError(parsed.error)
      return
    }
    if (parsed.to - parsed.from > 366 * 24 * 60 * 60 * 1000) {
      setError('统计范围不能超过 366 天，请缩小日期范围')
      return
    }
    const nextScope = normalizeScopeForSave(
      {
        accountIds: selectedAccounts.length > 0 ? selectedAccounts : null,
        from: parsed.from,
        to: parsed.to,
      },
      Date.now(),
    )
    setError(null)
    await onApply({ scope: nextScope, granularity: groupBy, reportType, generateReport })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>编辑统计范围</DialogTitle>
          <DialogDescription>
            聚合分析只读取所选范围内的本地邮件与 AI 摘要；变更后重新计算并提示预计范围。
          </DialogDescription>
        </DialogHeader>
        <FieldGroup className="gap-4">
          <Field>
            <FieldLabel>账号（可多选）</FieldLabel>
            <div className="flex flex-col gap-2 pt-1">
              {accounts.map((account) => (
                <label key={account.id} className="flex items-center gap-2 text-xs">
                  <Checkbox
                    checked={selectedAccounts.length === 0 || selectedAccounts.includes(account.id)}
                    onCheckedChange={() => toggleAccount(account.id)}
                  />
                  {account.displayName || account.email}
                  <span className="text-muted-foreground">· {account.email}</span>
                </label>
              ))}
              {accounts.length === 0 && <p className="text-xs text-muted-foreground">暂无已保存账号，将使用全部账号</p>}
            </div>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel htmlFor="agg-from">开始日期</FieldLabel>
              <Input id="agg-from" type="date" value={fromInput} onChange={(event) => setFromInput(event.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor="agg-to">结束日期</FieldLabel>
              <Input id="agg-to" type="date" value={toInput} onChange={(event) => setToInput(event.target.value)} />
            </Field>
          </div>
          <Field>
            <FieldLabel>分组依据</FieldLabel>
            <ToggleGroup
              type="single"
              value={groupBy}
              onValueChange={(value) => value && setGroupBy(value as 'day' | 'week' | 'month')}
              size="sm"
            >
              <ToggleGroupItem value="day" className="px-3 text-xs">按天</ToggleGroupItem>
              <ToggleGroupItem value="week" className="px-3 text-xs">按周</ToggleGroupItem>
              <ToggleGroupItem value="month" className="px-3 text-xs">按月</ToggleGroupItem>
            </ToggleGroup>
          </Field>
          <Field>
            <FieldLabel>生成报告类型</FieldLabel>
            <Select value={reportType} onValueChange={(value) => setReportType(value as ReportType)}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="daily">日报</SelectItem>
                  <SelectItem value="weekly">周报</SelectItem>
                  <SelectItem value="event">事件报告</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          {error && (
            <Alert variant="destructive">
              <AlertTitle>无法应用范围</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {isLargeScope(estimate) && (
            <Alert>
              <AlertTitle>{largeScopeWarning(estimate)}</AlertTitle>
              <AlertDescription>范围较大时聚合可能较慢；聚合最多读取最近 2000 封邮件。</AlertDescription>
            </Alert>
          )}
          <p className="text-xs text-muted-foreground">预计范围：{estimate.toLocaleString('en-US')} 封邮件</p>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button variant="secondary" disabled={busy} onClick={() => void apply(false)}>
            应用
          </Button>
          <Button disabled={busy} onClick={() => void apply(true)}>
            {busy ? '处理中…' : `应用并生成${reportTypeLabel(reportType)}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ReportPreviewDialog({
  report,
  onOpenChange,
  onOpenCitation,
}: {
  report: ReportDto | null
  onOpenChange: (open: boolean) => void
  onOpenCitation: (citation: AgentCitation) => void
}) {
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  if (!report) return null
  const markdown = report.contentMarkdown

  async function handleCopy(): Promise<void> {
    try {
      const res = await invoke('reports:export', { id: report!.id })
      await navigator.clipboard.writeText(res.ok ? res.markdown : markdown)
      toast.success('已复制报告 Markdown')
    } catch {
      toast.error('复制失败')
    }
  }

  async function handleExport(): Promise<void> {
    setBusy(true)
    try {
      const res = await invoke('reports:export', { id: report!.id })
      if (res.ok) downloadTextFile(res.filename, res.markdown)
      else {
        const fallbackName = `${report!.typeLabel}_${formatDate(report!.createdAt).replace(/-/g, '')}.md`
        downloadTextFile(fallbackName, markdown)
      }
      toast.success('已导出报告 Markdown')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={Boolean(report)} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">{report.typeLabel}</Badge>
            {report.title}
          </DialogTitle>
          <DialogDescription>
            {formatRangeText(report.range.from, report.range.to)} · {report.sourceCount} 封邮件 · 生成于{' '}
            {formatDateTime(report.createdAt)} · 模型 {report.model ?? '未记录'}
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[55vh] space-y-3 overflow-y-auto rounded-md border bg-card p-4 text-sm">
          {report.status === 'partial' && (
            <Alert>
              <AlertTitle>部分完成</AlertTitle>
              <AlertDescription>部分章节生成失败，已保留已完成章节；可打开完整报告后重新生成。</AlertDescription>
            </Alert>
          )}
          {report.citationsStale && (
            <Alert>
              <AlertTitle>引用可能过期</AlertTitle>
              <AlertDescription>部分邮件内容已更新，建议重新生成报告。</AlertDescription>
            </Alert>
          )}
          {report.sections.map((section) => (
            <section key={section.heading} className="space-y-1.5">
              <h3 className="text-sm font-semibold">{section.heading}</h3>
              {section.items.map((item, index) => (
                <p key={index} className="text-sm leading-relaxed text-muted-foreground">
                  <AggregationCitationText text={item.text} citations={item.citations} onOpen={onOpenCitation} />
                </p>
              ))}
            </section>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => void handleCopy()}>
            复制 Markdown
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => void handleExport()}>
            导出 Markdown
          </Button>
          <Button onClick={() => navigate(`/reports/${report.id}`)}>打开完整报告</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function AggregationPageLive() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const initialTab = dimensions.some((item) => item.id === params.get('tab')) ? (params.get('tab') as DimensionId) : 'time'
  const [tab, setTab] = useState<DimensionId>(initialTab)
  const [groupBy, setGroupBy] = useState<'day' | 'week' | 'month'>('day')
  const [sortBy, setSortBy] = useState<'messages' | 'unreplied'>('messages')
  const [byDomain, setByDomain] = useState(false)
  const [scope, setScope] = useState<AgentScope>(() => defaultRangeDays('aggregation', Date.now()))
  const [rangeOpen, setRangeOpen] = useState(params.get('dialog') === 'range')
  const [result, setResult] = useState<AggregationResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [refreshTick, setRefreshTick] = useState(0)
  const [accounts, setAccounts] = useState<AccountDto[]>([])
  const [folders, setFolders] = useState<FolderDto[]>([])
  const [expandedTopics, setExpandedTopics] = useState<Record<string, boolean>>({})
  const [mergeSource, setMergeSource] = useState<TopicCardView | null>(null)
  const [previewReport, setPreviewReport] = useState<ReportDto | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [insightBusy, setInsightBusy] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    void Promise.all([invoke('accounts:list').catch(() => null), invoke('mail:listFolders', {}).catch(() => null)]).then(
      ([accountsRes, foldersRes]) => {
        if (!alive) return
        if (accountsRes && accountsRes.ok) setAccounts(accountsRes.accounts)
        if (foldersRes && foldersRes.ok) setFolders(foldersRes.folders)
      },
    )
    return () => {
      alive = false
    }
  }, [])

  const scopeKey = JSON.stringify(scope)

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError(null)
    const dimension = tab === 'events' ? 'event' : tab === 'insights' ? 'insight' : tab
    void invoke('aggregate:query', {
      dimension,
      scope,
      granularity: groupBy,
      sortBy,
      byDomain,
      includeModel: true,
    })
      .then((res) => {
        if (!alive) return
        if (res.ok) setResult(res)
        else setError(res.message || '聚合查询失败')
      })
      .catch((cause: unknown) => {
        if (!alive) return
        setError(cause instanceof Error ? cause.message : '聚合查询失败')
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [tab, scopeKey, groupBy, sortBy, byDomain, refreshTick])

  const timeline = useMemo(() => mapTimelineBuckets(result?.timeline ?? []), [result])
  const senderRows = useMemo(() => mapSenderRows(result?.senders ?? []), [result])
  const topicCards = useMemo(() => mapTopicCards(result?.topics ?? [], expandedTopics), [result, expandedTopics])
  const insightCards = useMemo(() => mapInsightCards(result?.insights ?? []), [result])

  const scopeTags = useMemo(() => {
    if (result?.scopeTags?.length) return result.scopeTags
    return [
      scope.accountIds?.length ? `已选 ${scope.accountIds.length} 个账号` : '全部账号',
      formatRangeText(scope.from ?? Date.now() - 7 * 24 * 60 * 60 * 1000, scope.to ?? Date.now()),
    ]
  }, [result, scope])

  function openCitation(citation: AgentCitation): void {
    if (citation.missing) {
      toast.error('原邮件已删除，无法打开引用')
      return
    }
    navigate(`/mail?mail=${citation.messageId}`)
  }

  async function handleExport(): Promise<void> {
    if (!result) {
      toast.info('暂无聚合结果可导出')
      return
    }
    const res = await invoke('aggregate:export', { result })
    if (res.ok) {
      downloadTextFile(res.filename, res.markdown)
      toast.success(`已导出 ${res.filename}`)
      return
    }
    const filename = aggregationExportFilename(result)
    downloadTextFile(filename, buildAggregationMarkdown(result))
    toast.success(`已导出 ${filename}`)
  }

  async function handleCopy(): Promise<void> {
    if (!result) {
      toast.info('暂无聚合结果可复制')
      return
    }
    const res = await invoke('aggregate:export', { result })
    const markdown = res.ok ? res.markdown : buildAggregationMarkdown(result)
    try {
      await navigator.clipboard.writeText(markdown)
      toast.success('已复制聚合结果 Markdown')
    } catch {
      toast.error('复制失败，请使用导出')
    }
  }

  async function generateReport(
    type: ReportType,
    options: { scopeOverride?: AgentScope; topicIds?: string[]; title?: string } = {},
  ): Promise<ReportDto | null> {
    const targetScope = options.scopeOverride ?? scope
    setBusy(`report:${type}`)
    try {
      const res = await invoke('reports:generate', {
        type,
        scope: targetScope,
        range: { from: targetScope.from ?? undefined, to: targetScope.to ?? undefined },
        ...(options.topicIds ? { topicIds: options.topicIds } : {}),
        ...(options.title ? { title: options.title } : {}),
      })
      if (!res.ok) {
        toast.error(res.message || '报告生成失败')
        return null
      }
      setPreviewReport(res.report)
      return res.report
    } finally {
      setBusy(null)
    }
  }

  async function handleApplyRange(input: RangeApplyInput): Promise<void> {
    setScope(input.scope)
    setGroupBy(input.granularity)
    setRangeOpen(false)
    setRefreshTick((tick) => tick + 1)
    if (input.generateReport) {
      await generateReport(input.reportType, { scopeOverride: input.scope })
    }
  }

  async function handleRenameTopic(topic: TopicCardView): Promise<void> {
    const title = window.prompt('重命名事件（1–50 字）', topic.title)?.trim()
    if (!title) return
    if (title.length > 50) {
      toast.error('事件名称不能超过 50 字')
      return
    }
    setBusy(`rename:${topic.id}`)
    const res = await invoke('aggregate:topic:rename', { topicId: topic.id, title })
    setBusy(null)
    if (!res.ok) {
      toast.error(res.message || '重命名失败')
      return
    }
    toast.success('事件已重命名')
    setRefreshTick((tick) => tick + 1)
  }

  async function handleCreateTopic(): Promise<void> {
    const title = window.prompt('新建事件名称（1–50 字）')?.trim()
    if (!title) return
    if (title.length > 50) {
      toast.error('事件名称不能超过 50 字')
      return
    }
    setBusy('create')
    const res = await invoke('aggregate:topic:create', { title })
    setBusy(null)
    if (!res.ok) {
      toast.error(res.message || '创建事件失败')
      return
    }
    toast.success('事件已创建')
    setRefreshTick((tick) => tick + 1)
  }

  async function handleDeleteTopic(topic: TopicCardView): Promise<void> {
    if (!window.confirm(`删除事件「${topic.title}」？其中的会话会回到未分组，且不再自动归入该事件。`)) return
    setBusy(`delete:${topic.id}`)
    const res = await invoke('aggregate:topic:delete', { topicId: topic.id })
    setBusy(null)
    if (!res.ok) {
      toast.error(res.message || '删除事件失败')
      return
    }
    toast.success('事件已删除')
    setRefreshTick((tick) => tick + 1)
  }

  async function handleMerge(source: TopicCardView, target: TopicCardView): Promise<void> {
    setBusy(`merge:${source.id}`)
    const res = await invoke('aggregate:topic:merge', { targetTopicId: target.id, sourceTopicId: source.id })
    setBusy(null)
    if (!res.ok) {
      toast.error(res.message || '合并事件失败')
      return
    }
    setMergeSource(null)
    toast.success(`已合并到「${target.title}」`)
    setRefreshTick((tick) => tick + 1)
  }

  async function handleMoveThread(topic: TopicCardView, threadId: string, targetTopic: TopicCardView | null): Promise<void> {
    setBusy(`move:${threadId}`)
    const res = await invoke('aggregate:topic:move', {
      topicId: targetTopic ? targetTopic.id : topic.id,
      threadId,
      action: targetTopic ? 'add' : 'remove',
    })
    setBusy(null)
    if (!res.ok) {
      toast.error(res.message || '移动会话失败')
      return
    }
    toast.success(targetTopic ? `已移入「${targetTopic.title}」` : '已移出事件')
    setRefreshTick((tick) => tick + 1)
  }

  async function handleInsightAction(
    insightId: string,
    action: 'create_todo' | 'draft' | 'rule_draft' | 'ignore' | 'useful' | 'useless',
  ): Promise<void> {
    setInsightBusy(`${insightId}:${action}`)
    const res = await invoke('insights:action', {
      insightId,
      action,
      ...(action === 'create_todo' ? { confirm: true } : {}),
    })
    setInsightBusy(null)
    if (!res.ok) {
      toast.error(res.message || '洞察操作失败')
      return
    }
    setResult((prev) =>
      prev
        ? {
            ...prev,
            insights: (prev.insights ?? []).map((insight) => (insight.id === insightId ? res.insight : insight)),
          }
        : prev,
    )
    if (action === 'ignore') toast.success('已忽略此洞察')
    if (action === 'useful') toast.success('已记录为有用')
    if (action === 'useless') toast.info('已记录为无用')
    if (action === 'rule_draft') toast.success(`已生成规则草稿「${res.ruleDraft?.name ?? ''}」（未启用）`)
    if (action === 'draft') toast.success(`已生成回复草稿预览（未发送）：${res.draftPreview?.subject ?? ''}`)
    if (action === 'create_todo') {
      if (res.todo) toast.success(`已创建待办「${res.todo.title}」`)
      else toast.info('已生成待办动作提案，请在 Agent 动作面板确认')
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        icon={<BarChart3Icon className="size-4" />}
        title="聚合分析"
        description="时间线 / 发件人 / 事件 / 洞察四维聚合，可一键生成带引用的日报、周报与事件报告"
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => void handleCopy()}>
              复制
            </Button>
            <Button variant="outline" size="sm" onClick={() => void handleExport()}>
              导出
            </Button>
            <Button variant="outline" size="sm" onClick={() => setRefreshTick((tick) => tick + 1)}>
              重新计算
            </Button>
            <Button size="sm" disabled={busy !== null} onClick={() => setRangeOpen(true)}>
              <FileBarChart2Icon className="size-3.5" />
              {busy?.startsWith('report:') ? '生成中…' : '生成报告'}
            </Button>
          </>
        }
      />

      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-card px-4 py-2 text-xs">
        <CalendarRangeIcon className="size-3.5 text-muted-foreground" />
        {scopeTags.map((tag, index) => (
          <span key={tag} className="flex items-center gap-2">
            {index > 0 && <span className="text-muted-foreground">·</span>}
            <span>{tag}</span>
          </span>
        ))}
        <Button variant="ghost" size="xs" onClick={() => setRangeOpen(true)}>
          编辑范围
        </Button>
        <span className="ml-auto flex items-center gap-2">
          <span className="text-muted-foreground">分组：</span>
          <ToggleGroup
            type="single"
            value={groupBy}
            onValueChange={(value) => value && setGroupBy(value as 'day' | 'week' | 'month')}
            size="sm"
          >
            <ToggleGroupItem value="day" className="px-2 text-xs">按天</ToggleGroupItem>
            <ToggleGroupItem value="week" className="px-2 text-xs">按周</ToggleGroupItem>
            <ToggleGroupItem value="month" className="px-2 text-xs">按月</ToggleGroupItem>
          </ToggleGroup>
        </span>
      </div>

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-52 shrink-0 flex-col gap-1 border-r bg-sidebar p-2">
          <span className="px-2 py-1 text-[10px] font-medium text-muted-foreground">聚合维度</span>
          {dimensions.map((dim) => {
            const Icon = dim.icon
            return (
              <button
                key={dim.id}
                type="button"
                onClick={() => setTab(dim.id)}
                className={cn(
                  'flex flex-col gap-0.5 rounded-lg px-2 py-2 text-left transition-colors',
                  tab === dim.id ? 'bg-sidebar-accent text-sidebar-accent-foreground' : 'hover:bg-sidebar-accent/60',
                )}
              >
                <span className="flex items-center gap-2 text-[13px] font-medium">
                  <Icon className="size-3.5" />
                  {dim.name}
                </span>
                <span className="pl-5 text-[10px] text-muted-foreground">{dim.desc}</span>
              </button>
            )
          })}
          <div className="mt-auto rounded-lg border bg-card p-2.5">
            <p className="text-[11px] font-medium">复用同一统计范围</p>
            <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">
              时间线与报告共享范围、结果数量与引用校验信息。
            </p>
          </div>
        </aside>

        <div className="app-scroll min-w-0 flex-1 overflow-y-auto p-4">
          {error && (
            <Alert variant="destructive" className="mb-3">
              <AlertTitle>聚合查询失败</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
              <AlertAction>
                <Button size="sm" variant="outline" onClick={() => setRefreshTick((tick) => tick + 1)}>
                  重试
                </Button>
              </AlertAction>
            </Alert>
          )}
          {result && (result.degraded || (result.hints?.length ?? 0) > 0) && (
            <Alert className="mb-3">
              <AlertTitle>{result.degraded ? '已降级使用规则结果' : '范围提示'}</AlertTitle>
              <AlertDescription>
                {(result.hints ?? []).join('；') || '模型不可用时已使用规则统计与聚类，结果不会包含伪造内容。'}
              </AlertDescription>
            </Alert>
          )}
          {result?.truncated && (
            <Alert className="mb-3">
              <AlertTitle>结果已截断</AlertTitle>
              <AlertDescription>范围内邮件超过 2000 封，仅使用最近 2000 封；可缩小范围提高覆盖度。</AlertDescription>
            </Alert>
          )}
          {loading && !result && (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
              <Spinner className="size-4" />
              正在聚合…
            </div>
          )}

          {tab === 'time' && result && (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">
                  时间线 · {groupBy === 'day' ? '按天' : groupBy === 'week' ? '按周' : '按月'}（{result.messageCount} 封 / {timeline.length} 个时间点）
                </h2>
                <div className="flex items-center gap-2">
                  {loading && <Spinner className="size-3.5" />}
                  <Badge variant="secondary" className="text-[10px]">
                    范围：{formatRangeText(result.range.from, result.range.to)}
                  </Badge>
                </div>
              </div>
              {timeline.length === 0 ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia variant="icon"><ClockIcon /></EmptyMedia>
                    <EmptyTitle>当前范围内没有邮件</EmptyTitle>
                    <EmptyDescription>可扩大时间范围或调整账号/文件夹筛选后重新计算。</EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : (
                <div className="relative ml-1 flex flex-col gap-3 border-l pl-4">
                  {timeline.map((item) => (
                    <div key={item.key} className="relative flex flex-col gap-1">
                      <span className="absolute top-1.5 -left-[21px] size-2.5 rounded-full border-2 border-background bg-primary" />
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold">{item.date}</span>
                        <Badge variant="outline" className="text-[10px]">{item.count} 封</Badge>
                        <Badge variant="secondary" className="text-[10px]">{item.sourceLabel}</Badge>
                      </div>
                      <Card size="sm" className="gap-1 py-2">
                        <CardContent className="text-xs leading-relaxed">
                          <AggregationCitationText text={item.summary} citations={item.citations} onOpen={openCitation} />
                        </CardContent>
                      </Card>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'sender' && result && (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">
                  发件人排行（按{sortBy === 'messages' ? '邮件数' : '未回复数'} · {result.byDomain ? '按域名聚合' : '按地址'}）
                </h2>
                <div className="flex flex-wrap items-center gap-2">
                  <ToggleGroup
                    type="single"
                    value={sortBy}
                    onValueChange={(value) => value && setSortBy(value as 'messages' | 'unreplied')}
                    size="sm"
                  >
                    <ToggleGroupItem value="messages" className="px-2 text-xs">按邮件数</ToggleGroupItem>
                    <ToggleGroupItem value="unreplied" className="px-2 text-xs">按未回复</ToggleGroupItem>
                  </ToggleGroup>
                  <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Checkbox checked={byDomain} onCheckedChange={(value) => setByDomain(value === true)} />
                    按域名聚合（排除公共邮箱）
                  </label>
                </div>
              </div>
              {senderRows.length === 0 ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia variant="icon"><UsersIcon /></EmptyMedia>
                    <EmptyTitle>当前范围内没有发件人数据</EmptyTitle>
                    <EmptyDescription>调整统计范围后重新计算。</EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : (
                <div className="overflow-hidden rounded-xl border bg-card">
                  <div className="grid grid-cols-[minmax(0,1.5fr)_70px_60px_70px_minmax(0,1fr)] gap-2 border-b bg-muted/40 px-3 py-2 text-[11px] font-medium text-muted-foreground">
                    <span>发件人</span>
                    <span className="text-right">邮件</span>
                    <span className="text-right">会话</span>
                    <span className="text-right">未回复</span>
                    <span>主要话题 / 摘要</span>
                  </div>
                  {senderRows.map((sender) => (
                    <div
                      key={`${sender.email}-${sender.rank}`}
                      className="grid grid-cols-[minmax(0,1.5fr)_70px_60px_70px_minmax(0,1fr)] items-center gap-2 border-b px-3 py-2.5 text-xs last:border-b-0"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="w-4 text-[10px] text-muted-foreground">{sender.rank}</span>
                        <Avatar className="size-6">
                          <AvatarFallback className="bg-chart-1 text-[10px] text-white">
                            {(sender.name || sender.email).slice(0, 1)}
                          </AvatarFallback>
                        </Avatar>
                        <div className="flex min-w-0 flex-col">
                          <span className="flex items-center gap-1 truncate font-medium">
                            {sender.name}
                            {sender.publicDomain && <Badge variant="outline" className="px-1 text-[9px]">公共邮箱</Badge>}
                          </span>
                          <span className="truncate text-[10px] text-muted-foreground">{sender.email}</span>
                        </div>
                      </div>
                      <span className="text-right font-medium">{sender.count}</span>
                      <span className="text-right text-muted-foreground">{sender.threads}</span>
                      <span className="text-right">
                        {sender.unreplied > 0 ? (
                          <Badge variant="destructive" className="text-[10px]">{sender.unreplied}</Badge>
                        ) : (
                          <span className="text-muted-foreground">0</span>
                        )}
                      </span>
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate">{sender.topics || sender.lastSubject || '—'}</span>
                        {sender.summary && <span className="truncate text-[10px] text-muted-foreground">{sender.summary}</span>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'events' && result && (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">事件聚类（{topicCards.length} 个事件）</h2>
                <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void handleCreateTopic()}>
                  新建事件
                </Button>
              </div>
              {topicCards.length === 0 ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia variant="icon"><FileBarChart2Icon /></EmptyMedia>
                    <EmptyTitle>当前范围内没有可聚类的事件</EmptyTitle>
                    <EmptyDescription>需要至少一封邮件；可调整范围后重新计算，或手动新建事件。</EmptyDescription>
                  </EmptyHeader>
                  <EmptyContent>
                    <Button size="sm" variant="outline" onClick={() => void handleCreateTopic()}>新建事件</Button>
                  </EmptyContent>
                </Empty>
              ) : (
                <div className="flex flex-col gap-2.5">
                  {topicCards.map((topic) => (
                    <Collapsible
                      key={topic.id}
                      open={topic.open}
                      onOpenChange={() =>
                        setExpandedTopics((prev) => toggleTopicOpen(prev, topic.id, topicCards))
                      }
                    >
                      <Card className="gap-2 py-3">
                        <div className="flex items-start gap-2 px-4">
                          <CollapsibleTrigger asChild>
                            <Button variant="ghost" size="icon" className="mt-0.5 size-7 shrink-0">
                              {topic.open ? <ChevronDownIcon className="size-4" /> : <ChevronRightIcon className="size-4" />}
                            </Button>
                          </CollapsibleTrigger>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold">{topic.title}</span>
                              <Badge variant="secondary" className="text-[10px]">{topic.count} 封</Badge>
                              <Badge variant="outline" className="text-[10px]">{topic.sessions} 个会话</Badge>
                              {topic.deadline && <Badge variant="destructive" className="text-[10px]">截止 {topic.deadline}</Badge>}
                              {topic.userRenamed && <Badge variant="outline" className="text-[10px]">已手动调整</Badge>}
                              {topic.unrepliedCount > 0 && (
                                <Badge variant="destructive" className="text-[10px]">未回复 {topic.unrepliedCount}</Badge>
                              )}
                            </div>
                            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{topic.summary}</p>
                          </div>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="sm">操作</Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuGroup>
                                <DropdownMenuItem onClick={() => void handleRenameTopic(topic)}>重命名</DropdownMenuItem>
                                <DropdownMenuItem
                                  disabled={topicCards.length < 2}
                                  onClick={() => setMergeSource(topic)}
                                >
                                  合并到其他事件…
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  disabled={busy !== null}
                                  onClick={() =>
                                    void generateReport('event', {
                                      scopeOverride: scope,
                                      topicIds: [topic.id],
                                      title: `${topic.title} 事件报告`,
                                    })
                                  }
                                >
                                  生成事件报告
                                </DropdownMenuItem>
                                <DropdownMenuItem variant="destructive" onClick={() => void handleDeleteTopic(topic)}>
                                  删除事件
                                </DropdownMenuItem>
                              </DropdownMenuGroup>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                        {topic.keywords.length > 0 && (
                          <div className="flex flex-wrap gap-1 px-4 pl-12">
                            {topic.keywords.map((keyword) => (
                              <Badge key={keyword} variant="outline" className="text-[10px]">#{keyword}</Badge>
                            ))}
                            <span className="ml-1 text-[10px] text-muted-foreground">{topic.startDate} ~ {topic.endDate}</span>
                          </div>
                        )}
                        <CollapsibleContent>
                          <div className="mt-1 space-y-1.5 px-4 pl-12">
                            {topic.threads.length === 0 && (
                              <p className="text-xs text-muted-foreground">该事件暂无从属会话。</p>
                            )}
                            {topic.threads.map((thread) => (
                              <div key={thread.threadId} className="flex flex-wrap items-center gap-2 rounded-md border bg-background px-2.5 py-2 text-xs">
                                <div className="min-w-0 flex-1">
                                  <span className="block truncate font-medium">{thread.subject}</span>
                                  <span className="text-[10px] text-muted-foreground">
                                    {thread.messageCount} 封 · {formatDateTime(thread.lastAt)}
                                    {thread.unreplied ? ' · 待回复' : ''}
                                    {thread.unreadCount > 0 ? ` · 未读 ${thread.unreadCount}` : ''}
                                  </span>
                                </div>
                                <DropdownMenu>
                                  <DropdownMenuTrigger asChild>
                                    <Button variant="outline" size="xs" disabled={busy !== null}>移到…</Button>
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent align="end">
                                    <DropdownMenuGroup>
                                      {topicCards
                                        .filter((other) => other.id !== topic.id)
                                        .map((other) => (
                                          <DropdownMenuItem
                                            key={other.id}
                                            onClick={() => void handleMoveThread(topic, thread.threadId, other)}
                                          >
                                            移入「{other.title}」
                                          </DropdownMenuItem>
                                        ))}
                                      <DropdownMenuItem onClick={() => void handleMoveThread(topic, thread.threadId, null)}>
                                        移出事件（不再自动归组）
                                      </DropdownMenuItem>
                                    </DropdownMenuGroup>
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              </div>
                            ))}
                          </div>
                        </CollapsibleContent>
                      </Card>
                    </Collapsible>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'insights' && result && (
            <div className="flex flex-col gap-3">
              <h2 className="text-sm font-semibold">洞察（{insightCards.length}）</h2>
              {insightCards.length === 0 ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia variant="icon"><SparklesIcon /></EmptyMedia>
                    <EmptyTitle>当前范围内暂无洞察</EmptyTitle>
                    <EmptyDescription>没有待回复、临近截止或金额承诺等需要跟进的事项。</EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : (
                <div className="flex flex-col gap-2.5">
                  {insightCards.map((card) => {
                    const open = card.raw.status === 'open'
                    const busyCard = insightBusy?.startsWith(`${card.id}:`) === true
                    return (
                      <Card key={card.id} className="gap-2 border-sky-200 bg-sky-50/40 py-3 dark:border-sky-900/60 dark:bg-sky-950/20">
                        <CardHeader className="pb-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant="outline" className="bg-background">{card.sourceLabel}</Badge>
                            <Badge variant={card.priority === '高' ? 'destructive' : 'secondary'}>{card.priority}优先级</Badge>
                            <Badge variant="outline">{card.statusLabel}</Badge>
                            {card.confidence !== null && (
                              <span className="text-[11px] text-muted-foreground">置信度 {card.confidence}%</span>
                            )}
                          </div>
                          <CardTitle className="text-sm">{card.title}</CardTitle>
                          <p className="text-xs leading-relaxed text-muted-foreground">{card.detail}</p>
                        </CardHeader>
                        <CardContent className="space-y-2 text-xs">
                          {card.citations.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {card.citations.map((citation) => (
                                <button
                                  key={citation.messageId}
                                  type="button"
                                  disabled={citation.missing}
                                  onClick={() => openCitation(citation)}
                                  className={cn(
                                    'inline-flex max-w-full items-center gap-1 truncate rounded-md border bg-background px-2 py-1 text-[11px]',
                                    citation.missing ? 'cursor-not-allowed text-muted-foreground line-through' : 'hover:bg-accent',
                                  )}
                                >
                                  <span className="font-medium">[{citation.n}]</span>
                                  <span className="truncate">{citation.subject}</span>
                                </button>
                              ))}
                            </div>
                          )}
                          <div className="flex flex-wrap gap-1.5">
                            <Button size="sm" variant="outline" disabled={busyCard || !open} onClick={() => void handleInsightAction(card.id, 'create_todo')}>
                              创建待办
                            </Button>
                            <Button size="sm" variant="outline" disabled={busyCard || !open} onClick={() => void handleInsightAction(card.id, 'draft')}>
                              据此起草回复
                            </Button>
                            <Button size="sm" variant="outline" disabled={busyCard || !open} onClick={() => void handleInsightAction(card.id, 'rule_draft')}>
                              生成规则草稿
                            </Button>
                            <Button size="sm" variant="ghost" disabled={busyCard || !open} onClick={() => void handleInsightAction(card.id, 'ignore')}>
                              忽略
                            </Button>
                            <Button size="sm" variant="ghost" disabled={busyCard || !open} onClick={() => void handleInsightAction(card.id, 'useful')}>
                              有用
                            </Button>
                            <Button size="sm" variant="ghost" disabled={busyCard || !open} onClick={() => void handleInsightAction(card.id, 'useless')}>
                              无用
                            </Button>
                          </div>
                        </CardContent>
                      </Card>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        <aside className="hidden w-64 shrink-0 flex-col gap-3 border-l p-3 xl:flex">
          <div className="rounded-lg border bg-card p-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-medium">聚合覆盖率</span>
              <span>{result ? `${result.messageCount} 封` : '—'}</span>
            </div>
            <Progress value={result ? (result.truncated ? 65 : 100) : 0} className="mt-2 h-1.5" />
            <p className="mt-1.5 text-[10px] leading-relaxed text-muted-foreground">
              {result
                ? `会话 ${result.threadCount} 个 · 数据版本 ${result.dataVersion}${result.degraded ? ' · 模型降级' : ''}`
                : '等待聚合结果'}
            </p>
          </div>
          <div className="rounded-lg border bg-card p-3 text-xs">
            <p className="font-medium">报告产物</p>
            <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">
              可将当前统计范围生成日报、周报或事件报告；报告中的每条结论都带引用校验。
            </p>
            <div className="mt-2 flex flex-col gap-1.5">
              <Button size="sm" variant="outline" onClick={() => void generateReport('daily')} disabled={busy !== null}>
                生成今日简报
              </Button>
              <Button size="sm" variant="outline" onClick={() => void generateReport('weekly')} disabled={busy !== null}>
                生成本周周报
              </Button>
              <Button size="sm" variant="ghost" onClick={() => navigate('/reports')}>
                查看全部报告
                <ArrowUpRightIcon className="size-3.5" />
              </Button>
            </div>
          </div>
        </aside>
      </div>

      <RangeDialogLive
        open={rangeOpen}
        onOpenChange={setRangeOpen}
        scope={scope}
        accounts={accounts}
        folders={folders}
        granularity={groupBy}
        busy={busy !== null}
        onApply={handleApplyRange}
      />

      <Dialog open={Boolean(mergeSource)} onOpenChange={(open) => !open && setMergeSource(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>合并事件</DialogTitle>
            <DialogDescription>
              将「{mergeSource?.title}」中的会话合并到目标事件？合并后源事件会被删除，目标事件标记为手动调整。
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            {topicCards
              .filter((topic) => topic.id !== mergeSource?.id)
              .map((target) => (
                <Button
                  key={target.id}
                  variant="outline"
                  className="justify-start"
                  disabled={busy !== null}
                  onClick={() => mergeSource && void handleMerge(mergeSource, target)}
                >
                  合并到「{target.title}」
                </Button>
              ))}
            {topicCards.length < 2 && <p className="text-xs text-muted-foreground">至少需要两个事件才能合并。</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setMergeSource(null)}>取消</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ReportPreviewDialog report={previewReport} onOpenChange={(open) => !open && setPreviewReport(null)} onOpenCitation={openCitation} />
    </div>
  )
}
