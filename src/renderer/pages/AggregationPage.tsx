import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowUpRightIcon,
  BarChart3Icon,
  CalendarRangeIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClipboardCopyIcon,
  ClockIcon,
  DownloadIcon,
  FileBarChart2Icon,
  SparklesIcon,
  UsersIcon,
} from 'lucide-react'
import { toast } from 'sonner'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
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
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Citation, PageHeader } from '@/components/shared/bits'
import { AggregationPageLive } from '@/components/aggregation/AggregationPageLive'
import { isMockEnabled } from '@/lib/env'
import { cn } from '@/lib/utils'

const dimensions = [
  { id: 'time', name: '时间线', desc: '按天 / 周聚合事件', icon: ClockIcon },
  { id: 'sender', name: '发件人', desc: '发件人排行与未回复', icon: UsersIcon },
  { id: 'events', name: '事件', desc: '主题聚类与合并', icon: FileBarChart2Icon },
  { id: 'insights', name: '洞察', desc: '待跟进 / 风险 / 建议', icon: SparklesIcon },
]

const timeline = [
  { date: '12-15', count: 2, summary: '客户确认报价评审会议安排；内部同步合同初稿。', cites: [3] },
  { date: '12-17', count: 2, summary: '王敏发送报价评审会议邀请（ICS）；法务开始第二轮条款审阅。', cites: [3] },
  { date: '12-18', count: 2, summary: '财务共享发送 11 月数据报表，需核对王敏客户回款。', cites: [5] },
  { date: '12-20', count: 3, summary: '客户确认交付排期 1 月 10 日；发送报价明细等待确认。', cites: [2, 5] },
  { date: '12-21', count: 3, summary: '法务反馈账期条款建议；客户内部完成评审。', cites: [1, 4] },
  { date: '12-22', count: 2, summary: '王敏确认按上周价格执行并要求 12-23 前回传盖章版。', cites: [1] },
]

const senders = [
  { name: '王敏', email: 'wang@client.cn', count: 12, threads: 4, unreplied: 1, tone: 'bg-chart-1', topics: '报价、交付排期、会议' },
  { name: '法务共享', email: 'legal@corp.cn', count: 6, threads: 2, unreplied: 1, tone: 'bg-chart-4', topics: '合同条款、违约责任' },
  { name: '财务共享', email: 'finance@corp.cn', count: 4, threads: 1, unreplied: 0, tone: 'bg-chart-3', topics: '账单、回款核对' },
  { name: '李强', email: 'li@corp.cn', count: 3, threads: 1, unreplied: 0, tone: 'bg-chart-2', topics: '项目周会、周报' },
]

const events = [
  {
    id: 'e1',
    name: '报价与合同',
    count: 8,
    sessions: 3,
    deadline: '12-23',
    summary: '客户确认价格不变，账期调整为 45 天待财务确认；法务第二轮反馈已出。',
    open: true,
  },
  {
    id: 'e2',
    name: '交付排期',
    count: 2,
    sessions: 1,
    deadline: '01-10',
    summary: '客户确认首批交付 1 月 10 日，下周需对齐验收清单与联系人。',
    open: false,
  },
  {
    id: 'e3',
    name: '账单与对账',
    count: 4,
    sessions: 2,
    deadline: '12-24',
    summary: '11 月数据报表待核对；年度对账函待回寄原件。',
    open: false,
  },
]

const insights = [
  { priority: '高', title: '12-23 前回传盖章版报价单', detail: '客户以盖章版作为合同前置条件，逾期可能影响 1 月 10 日首批交付。', cites: [1, 2], confidence: 0.93 },
  { priority: '中', title: '账期 45 天需财务书面确认', detail: '客户已将账期调整写入合同诉求，建议同步财务并保留邮件确认。', cites: [3, 4], confidence: 0.88 },
  { priority: '低', title: '可创建规则：报价相关邮件自动打标', detail: '近 30 天 6 封邮件围绕报价与合同，可按发件人域名自动打「客户-王敏」。', cites: [1, 2, 3], confidence: 0.76 },
]

function RangeDialog({
  open,
  onOpenChange,
  onApply,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onApply: () => void
}) {
  const [accounts, setAccounts] = useState(['work', 'sales'])
  const [groupBy, setGroupBy] = useState('day')
  const [type, setType] = useState('week')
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
              {[
                ['work', '工作邮箱 · liqiang@corp.cn'],
                ['sales', '客户邮箱 · sales@partner.cn'],
                ['personal', '个人邮箱 · liqiang.home@example.com'],
              ].map(([id, label]) => (
                <label key={id} className="flex items-center gap-2 text-xs">
                  <Checkbox
                    checked={accounts.includes(id)}
                    onCheckedChange={(v) =>
                      setAccounts((prev) =>
                        v === true ? [...prev, id] : prev.filter((x) => x !== id)
                      )
                    }
                  />
                  {label}
                </label>
              ))}
            </div>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel htmlFor="agg-from">开始日期</FieldLabel>
              <Input id="agg-from" type="date" defaultValue="2026-12-15" />
            </Field>
            <Field>
              <FieldLabel htmlFor="agg-to">结束日期</FieldLabel>
              <Input id="agg-to" type="date" defaultValue="2026-12-21" />
            </Field>
          </div>
          <Field>
            <FieldLabel>分组依据</FieldLabel>
            <ToggleGroup
              type="single"
              value={groupBy}
              onValueChange={(v) => v && setGroupBy(v)}
              variant="outline"
              size="sm"
            >
              <ToggleGroupItem value="day" className="text-xs">
                按天
              </ToggleGroupItem>
              <ToggleGroupItem value="week" className="text-xs">
                按周
              </ToggleGroupItem>
            </ToggleGroup>
          </Field>
          <Field>
            <FieldLabel>报告类型</FieldLabel>
            <ToggleGroup
              type="single"
              value={type}
              onValueChange={(v) => v && setType(v)}
              variant="outline"
              size="sm"
            >
              <ToggleGroupItem value="daily" className="text-xs">
                日报
              </ToggleGroupItem>
              <ToggleGroupItem value="week" className="text-xs">
                周报
              </ToggleGroupItem>
              <ToggleGroupItem value="event" className="text-xs">
                事件报告
              </ToggleGroupItem>
            </ToggleGroup>
          </Field>
          <Alert>
            <AlertTitle>预计范围：2 个账号 · 36 封邮件 · 14 个会话</AlertTitle>
            <AlertDescription>
              聚合结果与报告仅保存在本地，不自动发送。超过 5,000 封时会提示缩小范围或只按相关性取前 50 封。
            </AlertDescription>
          </Alert>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            onClick={() => {
              onOpenChange(false)
              onApply()
            }}
          >
            应用并重新聚合
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function AggregationPage() {
  if (isMockEnabled) return <AggregationPageMock />
  return <AggregationPageLive />
}

function AggregationPageMock() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const initialTab = params.get('tab') ?? 'time'
  const [tab, setTab] = useState(
    dimensions.some((d) => d.id === initialTab) ? initialTab : 'time'
  )
  const [groupBy, setGroupBy] = useState<'day' | 'week'>('day')
  const [rangeOpen, setRangeOpen] = useState(params.get('dialog') === 'range')
  const [openEvents, setOpenEvents] = useState<Record<string, boolean>>({
    e1: true,
    e2: false,
    e3: false,
  })

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        icon={<BarChart3Icon className="size-4" />}
        title="聚合分析"
        description="时间线 / 发件人 / 事件 / 洞察四维聚合，可一键生成带引用的日报、周报与事件报告"
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => toast.success('已导出聚合结果 Markdown')}>
              <DownloadIcon data-icon="inline-start" />
              导出
            </Button>
            <Button variant="outline" size="sm" onClick={() => toast.success('已重新计算聚合结果')}>
              重新计算
            </Button>
          </>
        }
      />

      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-card px-4 py-2 text-xs">
        <CalendarRangeIcon className="size-3.5 text-muted-foreground" />
        <span>工作邮箱 + 客户邮箱 · 全部文件夹</span>
        <span className="text-muted-foreground">·</span>
        <span>2026-12-15 ~ 2026-12-21</span>
        <Button variant="ghost" size="xs" onClick={() => setRangeOpen(true)}>
          编辑范围
        </Button>
        <span className="ml-auto flex items-center gap-2">
          <span className="text-muted-foreground">分组：</span>
          <ToggleGroup
            type="single"
            value={groupBy}
            onValueChange={(v) => v && setGroupBy(v as 'day' | 'week')}
            size="sm"
          >
            <ToggleGroupItem value="day" className="px-2 text-xs">
              按天
            </ToggleGroupItem>
            <ToggleGroupItem value="week" className="px-2 text-xs">
              按周
            </ToggleGroupItem>
          </ToggleGroup>
        </span>
      </div>

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-52 shrink-0 flex-col gap-1 border-r bg-sidebar p-2">
          <span className="px-2 py-1 text-[10px] font-medium text-muted-foreground">
            聚合维度
          </span>
          {dimensions.map((dim) => {
            const Icon = dim.icon
            return (
              <button
                key={dim.id}
                type="button"
                onClick={() => setTab(dim.id)}
                className={cn(
                  'flex flex-col gap-0.5 rounded-lg px-2 py-2 text-left transition-colors',
                  tab === dim.id
                    ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                    : 'hover:bg-sidebar-accent/60'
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
          {tab === 'time' && (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">
                  时间线 · {groupBy === 'day' ? '按天' : '按周'}（14 封 / 6 天）
                </h2>
                <Badge variant="secondary" className="text-[10px]">
                  范围：12-15 ~ 12-21
                </Badge>
              </div>
              <div className="relative ml-1 flex flex-col gap-3 border-l pl-4">
                {timeline.map((item) => (
                  <div key={item.date} className="relative flex flex-col gap-1">
                    <span className="absolute top-1.5 -left-[21px] size-2.5 rounded-full border-2 border-background bg-primary" />
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold">{item.date}</span>
                      <Badge variant="outline" className="text-[10px]">
                        {item.count} 封
                      </Badge>
                    </div>
                    <Card size="sm" className="gap-1 py-2">
                      <CardContent className="text-xs leading-relaxed">
                        {item.summary}{' '}
                        {item.cites.map((c) => (
                          <Citation key={c} n={c} />
                        ))}
                      </CardContent>
                    </Card>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'sender' && (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">发件人排行（近 7 天 · 按邮件数）</h2>
                <Badge variant="secondary" className="text-[10px]">
                  共 14 个发件人，展示前 4
                </Badge>
              </div>
              <div className="overflow-hidden rounded-xl border bg-card">
                <div className="grid grid-cols-[minmax(0,1.4fr)_60px_60px_80px_minmax(0,1fr)] gap-2 border-b bg-muted/40 px-3 py-2 text-[11px] font-medium text-muted-foreground">
                  <span>发件人</span>
                  <span className="text-right">邮件</span>
                  <span className="text-right">会话</span>
                  <span className="text-right">未回复</span>
                  <span>主要话题</span>
                </div>
                {senders.map((sender, index) => (
                  <div
                    key={sender.email}
                    className="grid grid-cols-[minmax(0,1.4fr)_60px_60px_80px_minmax(0,1fr)] items-center gap-2 border-b px-3 py-2.5 text-xs last:border-b-0"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="w-3 text-[10px] text-muted-foreground">{index + 1}</span>
                      <Avatar className="size-6">
                        <AvatarFallback className={cn('text-[10px] text-white', sender.tone)}>
                          {sender.name.slice(0, 1)}
                        </AvatarFallback>
                      </Avatar>
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate font-medium">{sender.name}</span>
                        <span className="truncate text-[10px] text-muted-foreground">
                          {sender.email}
                        </span>
                      </div>
                    </div>
                    <span className="text-right font-medium">{sender.count}</span>
                    <span className="text-right text-muted-foreground">{sender.threads}</span>
                    <span className="flex items-center justify-end gap-1">
                      {sender.unreplied > 0 ? (
                        <Badge variant="destructive" className="text-[10px]">
                          {sender.unreplied}
                        </Badge>
                      ) : (
                        <span className="text-muted-foreground">0</span>
                      )}
                    </span>
                    <span className="truncate text-muted-foreground">{sender.topics}</span>
                  </div>
                ))}
              </div>
              <Card size="sm">
                <CardContent className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-muted-foreground">
                    王敏贡献 34% 的邮件量，且是唯一存在未回复会话的客户联系人。
                  </span>
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => navigate('/search?q=王敏')}
                  >
                    查看相关邮件
                    <ArrowUpRightIcon data-icon="inline-end" />
                  </Button>
                </CardContent>
              </Card>
            </div>
          )}

          {tab === 'events' && (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">事件树（14 封邮件 → 3 个事件）</h2>
                <Badge variant="secondary" className="text-[10px]">
                  合并阈值 0.85 · 12-17 评审会关联报价与交付
                </Badge>
              </div>
              <div className="flex flex-col gap-2">
                {events.map((event) => (
                  <Collapsible
                    key={event.id}
                    open={openEvents[event.id]}
                    onOpenChange={(v) =>
                      setOpenEvents((prev) => ({ ...prev, [event.id]: v }))
                    }
                  >
                    <Card className="gap-0 overflow-hidden py-0">
                      <CollapsibleTrigger asChild>
                        <button
                          type="button"
                          className="flex w-full items-center gap-2 px-3 py-2.5 text-left"
                        >
                          {openEvents[event.id] ? (
                            <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" />
                          ) : (
                            <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
                          )}
                          <span className="text-sm font-medium">{event.name}</span>
                          <Badge variant="secondary" className="text-[10px]">
                            {event.count} 封 · {event.sessions} 会话
                          </Badge>
                          <Badge variant="outline" className="text-[10px]">
                            截止 {event.deadline}
                          </Badge>
                          <span className="ml-auto">
                            <Button
                              variant="outline"
                              size="xs"
                              onClick={(e) => {
                                e.stopPropagation()
                                toast.success(`正在生成「${event.name}」事件报告`)
                                navigate('/reports/rep2')
                              }}
                            >
                              生成事件报告
                            </Button>
                          </span>
                        </button>
                      </CollapsibleTrigger>
                      <CollapsibleContent>
                        <div className="flex flex-col gap-2 border-t bg-muted/20 px-3 py-2.5 text-xs">
                          <p className="text-muted-foreground">{event.summary}</p>
                          <div className="grid gap-1.5 sm:grid-cols-2">
                            <div className="rounded-md border bg-card p-2">
                              <p className="font-medium">会话 1 · Re: 12月报价确认</p>
                              <p className="mt-0.5 text-[11px] text-muted-foreground">
                                王敏 · 3 封 · 12-19 ~ 12-22 · 待我方回复
                              </p>
                            </div>
                            <div className="rounded-md border bg-card p-2">
                              <p className="font-medium">会话 2 · 合同条款反馈（第二轮）</p>
                              <p className="mt-0.5 text-[11px] text-muted-foreground">
                                法务共享 · 2 封 · 12-21 · 需回传修改版
                              </p>
                            </div>
                          </div>
                        </div>
                      </CollapsibleContent>
                    </Card>
                  </Collapsible>
                ))}
              </div>
            </div>
          )}

          {tab === 'insights' && (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">洞察与建议（3 条）</h2>
                <Badge variant="secondary" className="text-[10px]">
                  生成于 10:40 · deepseek-reasoner
                </Badge>
              </div>
              {insights.map((insight) => (
                <Card key={insight.title} size="sm" className="gap-2 py-3">
                  <CardHeader>
                    <CardTitle className="flex flex-wrap items-center gap-2 text-xs">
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
                        优先级 {insight.priority}
                      </Badge>
                      <span className="text-sm">{insight.title}</span>
                      <span className="text-[10px] font-normal text-muted-foreground">
                        置信度 {Math.round(insight.confidence * 100)}%
                      </span>
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-2">
                    <p className="text-xs text-muted-foreground">
                      {insight.detail}{' '}
                      {insight.cites.map((c) => (
                        <Citation key={c} n={c} />
                      ))}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => toast.success('已创建待办并关联来源邮件')}
                      >
                        创建待办
                      </Button>
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => navigate('/compose?mode=reply&ai=1')}
                      >
                        据此起草回复
                      </Button>
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => toast.info('已生成规则草稿，前往规则页确认后启用')}
                      >
                        生成规则草稿
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        className="ml-auto"
                        onClick={() => toast.success('已忽略该条洞察')}
                      >
                        忽略
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>

        <aside className="hidden w-[340px] shrink-0 flex-col border-l bg-card xl:flex">
          <div className="flex h-11 shrink-0 items-center justify-between border-b px-3">
            <span className="flex items-center gap-2 text-sm font-semibold">
              <FileBarChart2Icon className="size-4 text-primary" />
              报告预览
            </span>
            <Badge variant="outline" className="text-[10px]">
              Markdown
            </Badge>
          </div>
          <div className="app-scroll min-h-0 flex-1 overflow-y-auto p-3">
            <div className="flex flex-col gap-3">
              <div className="rounded-lg border bg-muted/20 p-3">
                <p className="text-sm font-semibold">本周客户跟进周报</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  工作邮箱 + 客户邮箱 · 12-15 ~ 12-21 · 8 条引用
                </p>
                <div className="markdown-body mt-2 text-xs leading-relaxed">
                  <h2>本周成果</h2>
                  <ul>
                    <li>
                      报价确认：单价不变，待回传盖章版报价单，客户要求 12-23 前完成。
                      <Citation n={1} />
                      <Citation n={2} />
                    </li>
                    <li>
                      合同条款：法务完成第二轮反馈，账期与违约责任基本达成一致。
                      <Citation n={3} />
                      <Citation n={4} />
                    </li>
                    <li>
                      交付排期：客户确认首批交付日期为 1 月 10 日。
                      <Citation n={5} />
                      <Citation n={6} />
                    </li>
                  </ul>
                  <h2>风险与阻塞</h2>
                  <ul>
                    <li>
                      账期由 30 天调整为 45 天，尚待财务确认，可能影响合同签署节奏。
                      <Citation n={4} />
                    </li>
                  </ul>
                  <h2>下周待跟进</h2>
                  <ul>
                    <li>
                      12-23 前回传盖章报价单并参加报价评审会议。
                      <Citation n={1} />
                      <Citation n={2} />
                    </li>
                    <li>
                      12-24 前向财务确认账期并反馈客户。
                      <Citation n={4} />
                    </li>
                  </ul>
                </div>
              </div>
              <Alert>
                <SparklesIcon />
                <AlertTitle>AI 生成，请核对结论</AlertTitle>
                <AlertDescription>
                  生成模型 deepseek-reasoner · 已校验 8 条引用；重算后邮件无变化则复用缓存。
                </AlertDescription>
              </Alert>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button size="sm" onClick={() => navigate('/reports/rep1')}>
                  打开完整报告
                  <ArrowUpRightIcon data-icon="inline-end" />
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => toast.success('已复制 Markdown')}
                >
                  <ClipboardCopyIcon data-icon="inline-start" />
                  复制
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => toast.success('已导出 Markdown 文件')}
                >
                  <DownloadIcon data-icon="inline-start" />
                  导出
                </Button>
              </div>
            </div>
          </div>
          <div className="shrink-0 border-t p-3">
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium">聚合覆盖率</span>
                <span>36 / 36 封</span>
              </div>
              <Progress value={100} className="h-1.5" />
              <span className="text-[10px] text-muted-foreground">
                读取范围外邮件 0 封 · 结果数量与引用校验信息随报告保存
              </span>
            </div>
          </div>
        </aside>
      </div>

      <RangeDialog open={rangeOpen} onOpenChange={setRangeOpen} onApply={() => toast.success('统计范围已更新，重新聚合完成')} />
    </div>
  )
}
