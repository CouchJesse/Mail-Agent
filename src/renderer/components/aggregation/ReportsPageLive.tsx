import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeftIcon,
  ClipboardCopyIcon,
  DownloadIcon,
  FileBarChart2Icon,
  PlusIcon,
  RefreshCwIcon,
  SparklesIcon,
  Trash2Icon,
} from 'lucide-react'
import { toast } from 'sonner'

import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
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
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { PageHeader } from '@/components/shared/bits'
import type { AgentCitation, ReportDto, ReportType } from '../../../shared/ipcContracts'
import { invoke } from '@/lib/ipc'
import {
  MISSING_REPORT_NOTICE,
  defaultReportFilename,
  filterReportList,
  formatRangeText,
  mapReportDetail,
  reportTypeLabel,
  selectReportForRoute,
} from '@/lib/aggregationView'
import { confidencePercent, formatDateTime, priorityLabel } from '@/lib/agentView'
import { cn } from '@/lib/utils'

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

function ReportCitationText({
  text,
  citations,
  missingIds,
  onOpen,
}: {
  text: string
  citations: AgentCitation[]
  missingIds: string[]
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
        const missing = Boolean(citation.missing) || missingIds.includes(citation.messageId)
        return (
          <button
            key={index}
            type="button"
            disabled={missing}
            title={missing ? '原邮件已删除' : `${citation.subject} · ${citation.from}`}
            onClick={() => onOpen(citation)}
            className={cn(
              'mx-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full border px-1.5 align-middle text-[11px] font-medium',
              missing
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

const FILTER_TABS: Array<{ id: string; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'daily', label: '日报' },
  { id: 'weekly', label: '周报' },
  { id: 'event', label: '事件报告' },
]

export function ReportsPageLive() {
  const { id } = useParams<{ id?: string }>()
  const navigate = useNavigate()
  const [filter, setFilter] = useState('all')
  const [reports, setReports] = useState<ReportDto[]>([])
  const [listLoading, setListLoading] = useState(true)
  const [listError, setListError] = useState<string | null>(null)
  const [generating, setGenerating] = useState<ReportType | null>(null)
  const [listBusy, setListBusy] = useState<string | null>(null)
  const [detail, setDetail] = useState<ReportDto | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [fallbackNotice, setFallbackNotice] = useState(false)
  const [detailBusy, setDetailBusy] = useState<string | null>(null)
  const [insightBusy, setInsightBusy] = useState<string | null>(null)
  const [refreshTick, setRefreshTick] = useState(0)

  async function loadList(): Promise<void> {
    setListLoading(true)
    setListError(null)
    try {
      const res = await invoke('reports:list', { limit: 50 })
      if (res.ok) setReports(res.data)
      else setListError(res.message || '报告列表加载失败')
    } catch (cause) {
      setListError(cause instanceof Error ? cause.message : '报告列表加载失败')
    } finally {
      setListLoading(false)
    }
  }

  useEffect(() => {
    if (id) return
    void loadList()
  }, [id, refreshTick])

  useEffect(() => {
    if (!id) {
      setDetail(null)
      setFallbackNotice(false)
      setDetailError(null)
      return
    }
    let alive = true
    setDetailLoading(true)
    setDetailError(null)
    setFallbackNotice(false)
    void (async () => {
      try {
        const res = await invoke('reports:get', { id })
        if (!alive) return
        if (res.ok) {
          setDetail(res.report)
          return
        }
        if (res.code === 'NOT_FOUND') {
          const listRes = await invoke('reports:list', { limit: 50 })
          if (!alive) return
          const data = listRes.ok ? listRes.data : []
          const selected = selectReportForRoute(id, data)
          if (selected.fallback && selected.report) {
            setDetail(selected.report)
            setFallbackNotice(true)
          } else {
            setDetail(null)
            setDetailError('报告不存在或已删除')
          }
          return
        }
        setDetail(null)
        setDetailError(res.message || '报告加载失败')
      } catch (cause) {
        if (!alive) return
        setDetail(null)
        setDetailError(cause instanceof Error ? cause.message : '报告加载失败')
      } finally {
        if (alive) setDetailLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [id, refreshTick])

  const detailView = useMemo(() => (detail ? mapReportDetail(detail) : null), [detail])
  const filteredReports = useMemo(() => filterReportList(reports, filter), [reports, filter])

  async function quickGenerate(type: ReportType): Promise<void> {
    setGenerating(type)
    try {
      const res = await invoke('reports:generate', { type })
      if (!res.ok) {
        toast.error(res.message || '报告生成失败')
        return
      }
      toast.success(`${res.report.typeLabel}已生成`)
      navigate(`/reports/${res.report.id}`)
    } finally {
      setGenerating(null)
    }
  }

  async function handleListExport(reportId: string): Promise<void> {
    setListBusy(`export:${reportId}`)
    try {
      const res = await invoke('reports:export', { id: reportId })
      if (!res.ok) {
        toast.error(res.message || '导出失败')
        return
      }
      downloadTextFile(res.filename, res.markdown)
      toast.success(`已导出 ${res.filename}`)
    } finally {
      setListBusy(null)
    }
  }

  async function handleListDelete(reportId: string): Promise<void> {
    if (!window.confirm('删除这份报告？删除后不可恢复（不会影响邮件数据）。')) return
    setListBusy(`delete:${reportId}`)
    try {
      const res = await invoke('reports:delete', { id: reportId })
      if (!res.ok) {
        toast.error(res.message || '删除失败')
        return
      }
      toast.success('报告已删除')
      setRefreshTick((tick) => tick + 1)
    } finally {
      setListBusy(null)
    }
  }

  async function handleRegenerate(): Promise<void> {
    if (!detail) return
    setDetailBusy('regenerate')
    try {
      const res = await invoke('reports:generate', {
        type: detail.type,
        scope: detail.scope,
        range: detail.range,
        title: detail.title,
      })
      if (!res.ok) {
        toast.error(res.message || '重新生成失败')
        return
      }
      toast.success('报告已重新生成')
      navigate(`/reports/${res.report.id}`)
    } finally {
      setDetailBusy(null)
    }
  }

  async function handleCopy(): Promise<void> {
    if (!detail) return
    setDetailBusy('copy')
    try {
      const res = await invoke('reports:export', { id: detail.id })
      const markdown = res.ok ? res.markdown : detail.contentMarkdown
      await navigator.clipboard.writeText(markdown)
      toast.success('已复制报告 Markdown')
    } catch {
      toast.error('复制失败')
    } finally {
      setDetailBusy(null)
    }
  }

  async function handleExport(): Promise<void> {
    if (!detail) return
    setDetailBusy('export')
    try {
      const res = await invoke('reports:export', { id: detail.id })
      if (res.ok) downloadTextFile(res.filename, res.markdown)
      else downloadTextFile(defaultReportFilename(detail), detail.contentMarkdown)
      toast.success('已导出报告 Markdown')
    } finally {
      setDetailBusy(null)
    }
  }

  async function handleDelete(): Promise<void> {
    if (!detail) return
    if (!window.confirm(`删除报告「${detail.title}」？删除后不可恢复。`)) return
    setDetailBusy('delete')
    try {
      const res = await invoke('reports:delete', { id: detail.id })
      if (!res.ok) {
        toast.error(res.message || '删除失败')
        return
      }
      toast.success('报告已删除')
      navigate('/reports')
    } finally {
      setDetailBusy(null)
    }
  }

  function openCitation(citation: AgentCitation, report: ReportDto): void {
    if (citation.missing || report.missingCitationIds.includes(citation.messageId)) {
      toast.error('原邮件已删除，无法定位引用')
      return
    }
    navigate(`/mail?mail=${citation.messageId}`)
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
    setDetail((prev) =>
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

  if (id) {
    const view = detailView
    return (
      <div className="flex h-full min-h-0 flex-col">
        <PageHeader
          icon={<FileBarChart2Icon className="size-4" />}
          title={detail?.title ?? '报告详情'}
          description={
            detail
              ? `${detail.typeLabel} · ${formatRangeText(detail.range.from, detail.range.to)} · 生成于 ${formatDateTime(detail.createdAt)} · 模型 ${detail.model ?? '未记录'}`
              : '报告内容由 AI 聚合生成，结论附引用可回溯'
          }
          actions={
            <>
              <Button variant="outline" size="sm" onClick={() => navigate('/reports')}>
                <ArrowLeftIcon className="size-3.5" />
                返回列表
              </Button>
              {detail && (
                <>
                  <Button variant="outline" size="sm" disabled={detailBusy !== null} onClick={() => void handleCopy()}>
                    <ClipboardCopyIcon className="size-3.5" />
                    复制
                  </Button>
                  <Button variant="outline" size="sm" disabled={detailBusy !== null} onClick={() => void handleExport()}>
                    <DownloadIcon className="size-3.5" />
                    导出
                  </Button>
                  <Button variant="outline" size="sm" disabled={detailBusy !== null} onClick={() => void handleRegenerate()}>
                    <RefreshCwIcon className={cn('size-3.5', detailBusy === 'regenerate' && 'animate-spin')} />
                    重新生成
                  </Button>
                  <Button variant="ghost" size="sm" disabled={detailBusy !== null} onClick={() => void handleDelete()}>
                    <Trash2Icon className="size-3.5" />
                    删除
                  </Button>
                </>
              )}
            </>
          }
        />

        <div className="app-scroll min-h-0 flex-1 overflow-y-auto p-4">
          <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
            {detailLoading && (
              <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
                <Spinner className="size-4" />
                正在加载报告…
              </div>
            )}
            {!detailLoading && detailError && !view && (
              <Alert variant="destructive">
                <AlertTitle>报告无法打开</AlertTitle>
                <AlertDescription>{detailError}</AlertDescription>
                <AlertAction>
                  <Button size="sm" variant="outline" onClick={() => navigate('/reports')}>
                    返回报告列表
                  </Button>
                </AlertAction>
              </Alert>
            )}
            {!detailLoading && fallbackNotice && view && (
              <Alert>
                <AlertTitle>{MISSING_REPORT_NOTICE}</AlertTitle>
                <AlertDescription>当前显示的是最近生成的一份报告；可返回列表选择其他报告。</AlertDescription>
                <AlertAction>
                  <Button size="sm" variant="outline" onClick={() => navigate('/reports')}>
                    查看全部报告
                  </Button>
                </AlertAction>
              </Alert>
            )}
            {view && detail && (
              <>
                {view.partial && (
                  <Alert>
                    <AlertTitle>报告为部分完成</AlertTitle>
                    <AlertDescription>部分章节生成失败，已保留已完成章节；可点击「重新生成」补齐。</AlertDescription>
                  </Alert>
                )}
                {view.staleNotice && (
                  <Alert>
                    <AlertTitle>引用可能已过期</AlertTitle>
                    <AlertDescription>{view.staleNotice}</AlertDescription>
                  </Alert>
                )}
                {view.missingNotice && (
                  <Alert>
                    <AlertTitle>部分引用邮件已删除</AlertTitle>
                    <AlertDescription>{view.missingNotice}</AlertDescription>
                  </Alert>
                )}
                {view.warnings.length > 0 && (
                  <Alert>
                    <AlertTitle>生成提示</AlertTitle>
                    <AlertDescription>{view.warnings.join('；')}</AlertDescription>
                  </Alert>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary">{view.typeLabel}</Badge>
                  <Badge variant={view.status === 'partial' || view.status === 'failed' ? 'destructive' : 'outline'}>
                    {view.statusLabel}
                  </Badge>
                  <Badge variant="outline">{view.sourceCount} 封源邮件</Badge>
                  {view.stale && <Badge variant="outline">引用可能过期</Badge>}
                  {view.missingCount > 0 && <Badge variant="destructive">{view.missingCount} 条引用缺失</Badge>}
                  <span className="text-xs text-muted-foreground">{view.scopeDescription || view.rangeLabel}</span>
                </div>

                <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
                  <div className="flex min-w-0 flex-col gap-3">
                    {view.sections.map((section) => (
                      <Card key={section.heading} className="gap-2">
                        <CardHeader className="pb-1">
                          <CardTitle className="text-sm">{section.heading}</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-2">
                          {section.lines.map((line, index) => (
                            <p key={index} className="text-sm leading-relaxed">
                              <ReportCitationText
                                text={line.text}
                                citations={line.citations}
                                missingIds={detail.missingCitationIds}
                                onOpen={(citation) => openCitation(citation, detail)}
                              />
                            </p>
                          ))}
                        </CardContent>
                      </Card>
                    ))}
                  </div>

                  <aside className="flex min-w-0 flex-col gap-3">
                    <Card className="gap-2">
                      <CardHeader className="pb-1">
                        <CardTitle className="text-sm">报告信息</CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-1.5 text-xs">
                        <div className="flex justify-between gap-2">
                          <span className="text-muted-foreground">类型</span>
                          <span>{view.typeLabel}</span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-muted-foreground">时间范围</span>
                          <span>{view.rangeLabel}</span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-muted-foreground">来源邮件</span>
                          <span>{view.sourceCount} 封</span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-muted-foreground">思考</span>
                          <span>
                            {detail.thinkingEnabled ? `开启${detail.thinkingDepth ? `（${detail.thinkingDepth}）` : ''}` : '关闭'}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-muted-foreground">服务 / 模型</span>
                          <span className="text-right">{view.providerName} / {view.model}</span>
                        </div>
                      </CardContent>
                    </Card>

                    <Card className="gap-2">
                      <CardHeader className="pb-1">
                        <CardTitle className="text-sm">引用清单（{view.references.length}）</CardTitle>
                        <CardDescription className="text-[11px]">点击引用可定位原邮件</CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-1.5">
                        {view.references.length === 0 && (
                          <p className="py-4 text-center text-xs text-muted-foreground">本报告暂无引用邮件</p>
                        )}
                        {view.references.map((reference) => (
                          <button
                            key={reference.messageId}
                            type="button"
                            disabled={reference.missingResolved}
                            onClick={() => openCitation(reference, detail)}
                            className={cn(
                              'w-full rounded-md border bg-background p-2 text-left text-xs',
                              reference.missingResolved ? 'cursor-not-allowed opacity-60' : 'hover:bg-accent',
                            )}
                          >
                            <span className="flex items-center gap-1.5">
                              <Badge variant="outline" className="h-5 px-1.5 text-[10px]">[{reference.n}]</Badge>
                              <span className={cn('truncate font-medium', reference.missingResolved && 'line-through')}>
                                {reference.subject}
                              </span>
                            </span>
                            <span className="mt-1 block truncate text-[11px] text-muted-foreground">
                              {reference.from} · {formatDateTime(reference.sentAt)}
                            </span>
                            <span
                              className={cn(
                                'mt-0.5 block text-[10px]',
                                reference.missingResolved
                                  ? 'text-destructive'
                                  : reference.statusText === '可回溯'
                                    ? 'text-emerald-600'
                                    : 'text-amber-600',
                              )}
                            >
                              {reference.statusText}
                            </span>
                          </button>
                        ))}
                      </CardContent>
                    </Card>

                    <Card className="gap-2">
                      <CardHeader className="pb-1">
                        <CardTitle className="text-sm">洞察（{view.insights.length}）</CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-2.5">
                        {view.insights.length === 0 && (
                          <p className="py-4 text-center text-xs text-muted-foreground">本报告暂无洞察</p>
                        )}
                        {view.insights.map((insight) => {
                          const open = insight.status === 'open'
                          const busyCard = insightBusy?.startsWith(`${insight.id}:`) === true
                          const confidence = confidencePercent(insight.confidence)
                          return (
                            <div key={insight.id} className="space-y-1.5 rounded-md border bg-background p-2.5 text-xs">
                              <div className="flex flex-wrap items-center gap-1">
                                <Badge variant={insight.priority === 'high' ? 'destructive' : 'secondary'}>
                                  {priorityLabel(insight.priority)}
                                </Badge>
                                <Badge variant="outline" className="text-[10px]">
                                  {insight.source === 'model' ? '模型洞察' : '规则洞察'}
                                </Badge>
                                {confidence !== null && <span className="text-[10px] text-muted-foreground">{confidence}%</span>}
                              </div>
                              <p className="font-medium">{insight.title}</p>
                              <p className="text-[11px] leading-relaxed text-muted-foreground">{insight.detail}</p>
                              <div className="flex flex-wrap gap-1">
                                <Button size="xs" variant="outline" disabled={busyCard || !open} onClick={() => void handleInsightAction(insight.id, 'create_todo')}>
                                  创建待办
                                </Button>
                                <Button size="xs" variant="outline" disabled={busyCard || !open} onClick={() => void handleInsightAction(insight.id, 'draft')}>
                                  起草
                                </Button>
                                <Button size="xs" variant="ghost" disabled={busyCard || !open} onClick={() => void handleInsightAction(insight.id, 'ignore')}>
                                  忽略
                                </Button>
                                <Button size="xs" variant="ghost" disabled={busyCard || !open} onClick={() => void handleInsightAction(insight.id, 'useful')}>
                                  有用
                                </Button>
                                <Button size="xs" variant="ghost" disabled={busyCard || !open} onClick={() => void handleInsightAction(insight.id, 'useless')}>
                                  无用
                                </Button>
                              </div>
                            </div>
                          )
                        })}
                      </CardContent>
                    </Card>
                  </aside>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        icon={<FileBarChart2Icon className="size-4" />}
        title="报告"
        description="日报、周报与事件报告保存在本地；报告内容由 AI 聚合生成，结论附引用可回溯"
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" disabled={generating !== null}>
                <PlusIcon data-icon="inline-start" />
                新建报告
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuGroup>
                <DropdownMenuItem disabled={generating !== null} onClick={() => void quickGenerate('daily')}>
                  今日简报
                </DropdownMenuItem>
                <DropdownMenuItem disabled={generating !== null} onClick={() => void quickGenerate('weekly')}>
                  本周周报
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => navigate('/aggregation?dialog=range')}>
                  自定义统计范围…
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
      <div className="app-scroll min-h-0 flex-1 overflow-y-auto p-4">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
          {generating && (
            <Alert>
              <AlertTitle>正在生成{reportTypeLabel(generating)}</AlertTitle>
              <AlertDescription>正在读取范围内邮件、生成大纲并逐节撰写，稍后会打开报告详情；不会伪造引用。</AlertDescription>
            </Alert>
          )}
          {listError && (
            <Alert variant="destructive">
              <AlertTitle>报告列表加载失败</AlertTitle>
              <AlertDescription>{listError}</AlertDescription>
              <AlertAction>
                <Button size="sm" variant="outline" onClick={() => void loadList()}>重试</Button>
              </AlertAction>
            </Alert>
          )}
          <Tabs value={filter} onValueChange={setFilter}>
            <TabsList>
              {FILTER_TABS.map((tab) => (
                <TabsTrigger key={tab.id} value={tab.id}>
                  {tab.label}
                  {tab.id === 'all' ? ` (${reports.length})` : ''}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>

          {listLoading && reports.length === 0 && (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
              <Spinner className="size-4" />
              正在加载报告…
            </div>
          )}

          {!listLoading && filteredReports.length === 0 && !listError && (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon"><FileBarChart2Icon /></EmptyMedia>
                <EmptyTitle>{reports.length === 0 ? '还没有报告' : '该类型下暂无报告'}</EmptyTitle>
                <EmptyDescription>
                  可从聚合分析或 Agent 生成日报、周报与事件报告；报告包含固定章节与引用校验。
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <div className="flex flex-wrap justify-center gap-2">
                  <Button size="sm" disabled={generating !== null} onClick={() => void quickGenerate('daily')}>
                    生成今日简报
                  </Button>
                  <Button size="sm" variant="outline" disabled={generating !== null} onClick={() => void quickGenerate('weekly')}>
                    生成本周周报
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => navigate('/aggregation')}>
                    去聚合分析
                  </Button>
                </div>
              </EmptyContent>
            </Empty>
          )}

          <div className="grid gap-3 md:grid-cols-2">
            {filteredReports.map((report) => (
              <Card key={report.id} className="gap-3 transition-colors hover:border-primary/40">
                <CardHeader>
                  <CardTitle className="flex flex-wrap items-center gap-2 text-sm">
                    <Badge variant="secondary" className="text-[10px]">{report.typeLabel || reportTypeLabel(report.type)}</Badge>
                    <Link to={`/reports/${report.id}`} className="hover:underline">{report.title}</Link>
                  </CardTitle>
                  <CardDescription className="text-xs">
                    {formatRangeText(report.range.from, report.range.to)} · {report.sourceCount} 封源邮件
                  </CardDescription>
                  <CardAction>
                    <div className="flex flex-col items-end gap-1">
                      <Badge variant="outline" className="text-[10px]">{report.citations.length} 条引用</Badge>
                      {(report.status === 'partial' || report.status === 'failed') && (
                        <Badge variant="destructive" className="text-[10px]">部分完成</Badge>
                      )}
                      {report.citationsStale && <Badge variant="outline" className="text-[10px]">引用可能过期</Badge>}
                    </div>
                  </CardAction>
                </CardHeader>
                <CardContent className="flex flex-col gap-2.5">
                  {report.insights.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {report.insights.slice(0, 3).map((insight) => (
                        <Badge
                          key={insight.id}
                          variant={
                            insight.priority === 'high'
                              ? 'destructive'
                              : insight.priority === 'medium'
                                ? 'secondary'
                                : 'outline'
                          }
                          className="text-[10px]"
                        >
                          {priorityLabel(insight.priority)} · {insight.title.slice(0, 14)}
                        </Badge>
                      ))}
                    </div>
                  )}
                  {report.warnings.length > 0 && (
                    <p className="text-[11px] text-amber-600">
                      提示：{report.warnings.length} 项（源邮件不足/部分章节生成等），详情请打开报告
                    </p>
                  )}
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>{formatDateTime(report.createdAt)} · {report.model ?? '未记录'}</span>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="xs"
                        disabled={listBusy !== null}
                        onClick={() => void handleListExport(report.id)}
                      >
                        <DownloadIcon data-icon="inline-start" />
                        导出
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        disabled={listBusy !== null}
                        onClick={() => void handleListDelete(report.id)}
                      >
                        <Trash2Icon data-icon="inline-start" />
                        删除
                      </Button>
                      <Button size="xs" onClick={() => navigate(`/reports/${report.id}`)}>
                        打开
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
