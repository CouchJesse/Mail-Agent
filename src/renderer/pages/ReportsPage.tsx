import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeftIcon,
  CalendarIcon,
  ClipboardCopyIcon,
  DownloadIcon,
  FileBarChart2Icon,
  PlusIcon,
  RefreshCwIcon,
  SparklesIcon,
  Trash2Icon,
} from 'lucide-react'
import { toast } from 'sonner'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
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
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Citation, PageHeader } from '@/components/shared/bits'
import { ReportsPageLive } from '@/components/aggregation/ReportsPageLive'
import { isMockEnabled } from '@/lib/env'
import { references, reports } from '@/lib/mock-data'

function ReportsList() {
  const navigate = useNavigate()
  const [filter, setFilter] = useState('all')
  const list = filter === 'all' ? reports : reports.filter((r) => r.type === filter)

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        icon={<FileBarChart2Icon className="size-4" />}
        title="报告"
        description="日报、周报与事件报告保存在本地；报告内容由 AI 聚合生成，结论附引用可回溯"
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm">
                <PlusIcon data-icon="inline-start" />
                新建报告
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuGroup>
                <DropdownMenuItem onClick={() => toast.success('正在生成今日简报…')}>
                  今日简报
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => toast.success('正在生成本周周报…')}>
                  本周周报
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => navigate('/aggregation')}>
                  自定义统计范围…
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
      <div className="app-scroll min-h-0 flex-1 overflow-y-auto p-4">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
          <Tabs value={filter} onValueChange={setFilter}>
            <TabsList>
              <TabsTrigger value="all">全部 ({reports.length})</TabsTrigger>
              <TabsTrigger value="日报">日报</TabsTrigger>
              <TabsTrigger value="周报">周报</TabsTrigger>
              <TabsTrigger value="事件报告">事件报告</TabsTrigger>
            </TabsList>
          </Tabs>

          <div className="grid gap-3 md:grid-cols-2">
            {list.map((report) => (
              <Card key={report.id} className="gap-3 transition-colors hover:border-primary/40">
                <CardHeader>
                  <CardTitle className="flex flex-wrap items-center gap-2 text-sm">
                    <Badge variant="secondary" className="text-[10px]">
                      {report.type}
                    </Badge>
                    <Link to={`/reports/${report.id}`} className="hover:underline">
                      {report.title}
                    </Link>
                  </CardTitle>
                  <CardDescription className="text-xs">{report.range}</CardDescription>
                  <CardAction>
                    <Badge variant="outline" className="text-[10px]">
                      {report.citations} 条引用
                    </Badge>
                  </CardAction>
                </CardHeader>
                <CardContent className="flex flex-col gap-2.5">
                  <div className="flex flex-wrap gap-1.5">
                    {report.insights.map((insight) => (
                      <Badge
                        key={insight.id}
                        variant={
                          insight.priority === '高'
                            ? 'destructive'
                            : insight.priority === '中'
                              ? 'secondary'
                              : 'outline'
                        }
                        className="text-[10px]"
                      >
                        {insight.priority} · {insight.title.slice(0, 14)}
                      </Badge>
                    ))}
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>
                      {report.createdAt} · {report.model}
                    </span>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => toast.success('已导出 Markdown')}
                      >
                        <DownloadIcon data-icon="inline-start" />
                        导出
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => toast.success('报告已删除')}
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

function ReportDetail({ id }: { id: string }) {
  const navigate = useNavigate()
  const report = reports.find((r) => r.id === id) ?? reports[0]
  const [ignored, setIgnored] = useState<string[]>([])
  const [regenerating, setRegenerating] = useState(false)

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        icon={<FileBarChart2Icon className="size-4" />}
        title={report.title}
        description={`${report.range} · 生成于 ${report.createdAt} · 模型 ${report.model}`}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => navigate('/reports')}>
              <ArrowLeftIcon data-icon="inline-start" />
              返回列表
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={regenerating}
              onClick={() => {
                setRegenerating(true)
                window.setTimeout(() => {
                  setRegenerating(false)
                  toast.success('已基于当前邮件范围重新生成报告')
                }, 1000)
              }}
            >
              <RefreshCwIcon data-icon="inline-start" />
              重新生成
            </Button>
            <Button variant="outline" size="sm" onClick={() => toast.success('已复制为 Markdown')}>
              <ClipboardCopyIcon data-icon="inline-start" />
              复制
            </Button>
            <Button size="sm" onClick={() => toast.success('已导出为 Markdown 文件')}>
              <DownloadIcon data-icon="inline-start" />
              导出 Markdown
            </Button>
          </>
        }
      />

      <div className="app-scroll min-h-0 flex-1 overflow-y-auto p-4">
        <div className="mx-auto grid w-full max-w-6xl gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="flex min-w-0 flex-col gap-4">
            <Alert>
              <SparklesIcon />
              <AlertTitle>AI 聚合生成，结论请核对</AlertTitle>
              <AlertDescription>
                共引用 {report.citations} 处来源邮件；点击引用编号可查看来源卡片并跳转到原邮件。范围、结果数量与引用校验信息随报告保存。
              </AlertDescription>
            </Alert>

            {report.sections.map((section) => (
              <Card key={section.heading} className="gap-2.5">
                <CardHeader>
                  <CardTitle className="text-sm">{section.heading}</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-2">
                  {section.items.map((item, i) => (
                    <div key={i} className="flex gap-2 text-sm leading-relaxed">
                      <span className="mt-0.5 text-xs text-muted-foreground">·</span>
                      <p>
                        {item.text}
                        {item.cites?.map((c) => (
                          <Citation key={c} n={c} />
                        ))}
                      </p>
                    </div>
                  ))}
                </CardContent>
              </Card>
            ))}

            <Card className="gap-2.5">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm">
                  <CalendarIcon className="size-4 text-primary" />
                  引用邮件清单（{references.length}）
                </CardTitle>
                <CardDescription className="text-xs">
                  引用只来自本轮实际读取的邮件；已剔除模型返回的不存在或越权编号。
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-1.5">
                {references.map((ref) => (
                  <button
                    key={ref.id}
                    type="button"
                    onClick={() => navigate(`/mail?mail=${ref.emailId}`)}
                    className="flex items-center gap-2 rounded-lg border p-2 text-left text-xs transition-colors hover:bg-muted/50"
                  >
                    <span className="flex size-5 shrink-0 items-center justify-center rounded bg-accent text-[10px] font-medium text-accent-foreground">
                      {ref.id}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-medium">{ref.subject}</span>
                    <span className="shrink-0 text-[10px] text-muted-foreground">
                      {ref.from} · {ref.time}
                    </span>
                  </button>
                ))}
              </CardContent>
            </Card>
          </div>

          <aside className="flex flex-col gap-3">
            <Card className="gap-3">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm">
                  <SparklesIcon className="size-4 text-primary" />
                  建议与洞察
                </CardTitle>
                <CardDescription className="text-xs">
                  每条附引用与置信度；可创建待办、据此起草回复或忽略。
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-2.5">
                {report.insights
                  .filter((i) => !ignored.includes(i.id))
                  .map((insight) => (
                    <div key={insight.id} className="flex flex-col gap-1.5 rounded-lg border p-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge
                          variant={
                            insight.priority === '高'
                              ? 'destructive'
                              : insight.priority === '中'
                                ? 'secondary'
                                : 'outline'
                          }
                          className="text-[10px]"
                        >
                          {insight.priority}
                        </Badge>
                        <span className="text-xs font-medium">{insight.title}</span>
                      </div>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {insight.detail}{' '}
                        {insight.cites.map((c) => (
                          <Citation key={c} n={c} />
                        ))}
                      </p>
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-[10px] text-muted-foreground">
                          置信度 {Math.round(insight.confidence * 100)}%
                        </span>
                        <span className="flex-1" />
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => toast.success('已创建待办并关联来源邮件')}
                        >
                          创建待办
                        </Button>
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => navigate('/compose?mode=reply&ai=1')}
                        >
                          据此起草
                        </Button>
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => setIgnored((prev) => [...prev, insight.id])}
                        >
                          忽略
                        </Button>
                      </div>
                    </div>
                  ))}
                {ignored.length > 0 && (
                  <button
                    type="button"
                    className="w-fit text-left text-[11px] text-muted-foreground underline underline-offset-2"
                    onClick={() => setIgnored([])}
                  >
                    已忽略 {ignored.length} 条（点击恢复）
                  </button>
                )}
              </CardContent>
            </Card>

            <Card size="sm" className="gap-2">
              <CardHeader>
                <CardTitle className="text-xs">关联快捷入口</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-1.5">
                <Button variant="outline" size="sm" className="justify-start" asChild>
                  <Link to="/aggregation">在聚合分析中继续追问</Link>
                </Button>
                <Button variant="outline" size="sm" className="justify-start" asChild>
                  <Link to="/agent">把报告交给 Agent 继续处理</Link>
                </Button>
              </CardContent>
            </Card>
          </aside>
        </div>
      </div>
    </div>
  )
}

export function ReportsPage() {
  if (isMockEnabled) return <ReportsPageMock />
  return <ReportsPageLive />
}

function ReportsPageMock() {
  const { id } = useParams<{ id?: string }>()
  return id ? <ReportDetail id={id} /> : <ReportsList />
}
