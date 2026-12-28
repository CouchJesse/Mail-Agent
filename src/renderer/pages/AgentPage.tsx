import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowUpRightIcon,
  BrainIcon,
  CheckCircle2Icon,
  ChevronRightIcon,
  ClipboardCopyIcon,
  DownloadIcon,
  FileBarChart2Icon,
  FilePenIcon,
  MessageSquarePlusIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PinIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SearchIcon,
  SendIcon,
  Settings2Icon,
  SparklesIcon,
  SquareIcon,
  Trash2Icon,
  WandSparklesIcon,
  WrenchIcon,
} from 'lucide-react'
import { toast } from 'sonner'

import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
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
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group'
import { Progress } from '@/components/ui/progress'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { Citation, ProviderMark } from '@/components/shared/bits'
import { ContextScopeDialog } from '@/components/agent/ContextScopeDialog'
import { emails, quickCommands, references, sessions as initialSessions } from '@/lib/mock-data'
import { isMockEnabled } from '@/lib/env'
import { AgentPageLive } from '@/components/agent/AgentPageLive'
import { parseCitedIds } from '@/lib/agentView'
import { useUiStore } from '@/stores/uiStore'
import { cn } from '@/lib/utils'

type ChatMsg = {
  id: string
  role: 'user' | 'assistant'
  content: string
  cited?: string[]
}

type ActionState = 'pending' | 'executing' | 'done' | 'cancelled'

const insights = [
  {
    id: 'in1',
    priority: '高' as const,
    title: '12-23 前回传盖章版报价单',
    detail: '客户以盖章版作为合同前置条件，逾期可能影响 1 月 10 日首批交付。',
    cites: [1, 2],
    confidence: 0.93,
  },
  {
    id: 'in2',
    priority: '中' as const,
    title: '账期 45 天需财务书面确认',
    detail: '客户已将账期调整写入合同诉求，建议同步财务并保留邮件确认。',
    cites: [3, 4],
    confidence: 0.88,
  },
  {
    id: 'in3',
    priority: '低' as const,
    title: '建议创建规则：报价相关邮件自动打标',
    detail: '近 30 天有 6 封客户邮件围绕报价与合同，可按发件人域名自动打「客户-王敏」标签。',
    cites: [1, 2, 3],
    confidence: 0.76,
  },
]

const actionPreview = ['Re: 12月报价确认', '合同条款反馈（第二轮）', '交付排期确认']

function ToolRow({
  name,
  args,
  result,
}: {
  name: string
  args: string
  result: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div className="rounded-lg border bg-card">
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs"
          >
            <ChevronRightIcon
              className={cn(
                'size-3.5 shrink-0 text-muted-foreground transition-transform',
                open && 'rotate-90'
              )}
            />
            <WrenchIcon className="size-3.5 shrink-0 text-info" />
            <span className="font-mono font-medium">{name}</span>
            <span className="truncate font-mono text-muted-foreground">({args})</span>
            <Badge variant="secondary" className="ml-auto shrink-0 text-[10px]">
              {result}
            </Badge>
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="border-t px-3 py-2 font-mono text-[11px] leading-relaxed text-muted-foreground">
            参数：{args}
            <br />
            结果：{result} · 已登记到本轮引用清单，仅返回脱敏后的结构化字段。
          </div>
        </CollapsibleContent>
      </div>
    </Collapsible>
  )
}

export function AgentPage() {
  if (isMockEnabled) return <AgentPageMock />
  return <AgentPageLive />
}

function AgentPageMock() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const stateParam = params.get('state')
  const citeParam = params.get('cite')
  const citesParam = params.get('cites')
  const sessionItems = initialSessions

  const [activeId, setActiveId] = useState(
    () => useUiStore.getState().slots.agent.agentSessionId || 's1'
  )
  const [input, setInput] = useState(
    () => useUiStore.getState().slots.agent.composeDraft || ''
  )
  const [thinking, setThinking] = useState(true)
  const [depth, setDepth] = useState('中')
  const [scopeOpen, setScopeOpen] = useState(params.get('dialog') === 'scope')
  const [sessionQuery, setSessionQuery] = useState('')
  const [followUps, setFollowUps] = useState<ChatMsg[]>([])
  const [generating, setGenerating] = useState(false)
  const [actionState, setActionState] = useState<ActionState>('pending')
  const [skipConfirm, setSkipConfirm] = useState(false)
  const [ignored, setIgnored] = useState<string[]>([])
  const [citedIds, setCitedIds] = useState<string[]>(
    () => parseCitedIds({ cite: citeParam, cites: citesParam })
  )
  const [thinkingOpen, setThinkingOpen] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  const noAi = stateParam === 'no-ai'
  const isEmpty = stateParam === 'empty'
  const isError = stateParam === 'error'
  const isInterrupted = stateParam === 'interrupted'
  const activeSession = sessionItems.find((s) => s.id === activeId) ?? sessionItems[0]

  const grouped = useMemo(() => {
    const q = sessionQuery.trim()
    const list = q ? sessionItems.filter((s) => s.title.includes(q)) : sessionItems
    return (['今天', '昨天', '更早'] as const)
      .map((group) => ({ group, items: list.filter((s) => s.group === group) }))
      .filter((g) => g.items.length > 0)
  }, [sessionItems, sessionQuery])

  const citedEmails = useMemo(
    () => citedIds.map((id) => emails.find((e) => e.id === id)).filter(Boolean),
    [citedIds]
  )

  useEffect(() => {
    const incoming = parseCitedIds({ cite: citeParam, cites: citesParam })
    if (incoming.length > 0) {
      setCitedIds((prev) => [...new Set([...incoming, ...prev])].slice(0, 20))
    }
  }, [citeParam, citesParam])

  useEffect(() => {
    useUiStore.getState().setAgentDraft(input)
  }, [input])

  useEffect(() => {
    useUiStore.getState().setAgentSessionId(activeId || null)
  }, [activeId])

  useEffect(() => {
    if (params.get('dialog') === 'scope') setScopeOpen(true)
  }, [params])

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [followUps.length, generating])

  function send(override?: string) {
    const text = (override ?? input).trim()
    if (!text || noAi) return
    setFollowUps((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: 'user', content: text, cited: [...citedIds] },
    ])
    setInput('')
    setCitedIds([])
    setGenerating(true)
    window.setTimeout(() => {
      setGenerating(false)
      setFollowUps((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content:
            '已基于当前上下文完成检索：本周与王敏相关的未回复会话 1 个（报价确认，对方 12-20 来信），另有 2 个事件仍在推进中。建议在 12-23 前回传盖章版报价单，并同步财务确认 45 天账期。',
        },
      ])
    }, 1100)
  }

  function confirmAction() {
    setActionState('executing')
    window.setTimeout(() => {
      setActionState('done')
      toast.success('动作已执行：3 封邮件打标签成功，失败 0 封')
    }, 800)
  }

  const visibleInsights = insights.filter((i) => !ignored.includes(i.id))

  return (
    <div className="flex h-full min-h-0">
      {/* 左栏：会话 + 上下文 + 快捷指令 */}
      <aside className="flex w-60 shrink-0 flex-col border-r bg-sidebar">
        <div className="flex shrink-0 flex-col gap-2 border-b p-2.5">
          <Button
            size="sm"
            className="w-full justify-center"
            onClick={() => {
              setActiveId('')
              setFollowUps([])
              setActionState('pending')
              setInput('')
              toast.success('已新建对话（默认范围：全部账号近 30 天）')
            }}
          >
            <PlusIcon data-icon="inline-start" />
            新建对话
          </Button>
          <InputGroup className="h-7">
            <InputGroupAddon>
              <SearchIcon />
            </InputGroupAddon>
            <InputGroupInput
              value={sessionQuery}
              onChange={(e) => setSessionQuery(e.target.value)}
              placeholder="搜索历史会话"
              className="text-xs"
            />
          </InputGroup>
        </div>

        <ScrollArea className="app-scroll min-h-0 flex-1">
          <div className="flex flex-col gap-1 p-2">
            {grouped.map(({ group, items }) => (
              <div key={group} className="flex flex-col gap-0.5">
                <span className="px-2 py-1 text-[10px] font-medium text-muted-foreground">
                  {group}
                </span>
                {items.map((session) => (
                  <div
                    key={session.id}
                    className={cn(
                      'group flex items-center gap-1 rounded-lg pr-1 transition-colors',
                      activeId === session.id
                        ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                        : 'hover:bg-sidebar-accent/60'
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => setActiveId(session.id)}
                      className="flex min-w-0 flex-1 flex-col gap-0.5 px-2 py-1.5 text-left"
                    >
                      <span className="flex items-center gap-1 truncate text-[13px]">
                        {session.pinned && <PinIcon className="size-3 shrink-0 text-warning" />}
                        <span className="truncate">{session.title}</span>
                      </span>
                      <span className="text-[10px] text-muted-foreground">
                        {session.updatedAt} · {session.model}
                      </span>
                    </button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          className="opacity-0 group-hover:opacity-100"
                          aria-label="会话操作"
                        >
                          <MoreHorizontalIcon />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start">
                        <DropdownMenuGroup>
                          <DropdownMenuItem onClick={() => toast.info('重命名会话：输入新标题')}>
                            <PencilIcon data-icon="inline-start" />
                            重命名
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => toast.success('已置顶会话')}>
                            <PinIcon data-icon="inline-start" />
                            置顶
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => toast.success('已导出会话为 Markdown')}
                          >
                            <DownloadIcon data-icon="inline-start" />
                            导出 Markdown
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            variant="destructive"
                            onClick={() => toast.success('已删除会话，不影响邮件数据')}
                          >
                            <Trash2Icon data-icon="inline-start" />
                            删除会话
                          </DropdownMenuItem>
                        </DropdownMenuGroup>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                ))}
              </div>
            ))}
            {grouped.length === 0 && (
              <p className="px-2 py-4 text-center text-xs text-muted-foreground">
                未找到匹配的会话
              </p>
            )}
          </div>

          <Separator className="mx-3 my-1" />

          <div className="flex flex-col gap-2 p-3">
            <span className="text-[10px] font-medium text-muted-foreground">上下文范围</span>
            <div className="flex flex-wrap gap-1">
              {['全部账号', '近 30 天', '全部文件夹', '标签：无'].map((tag) => (
                <Badge key={tag} variant="secondary" className="px-1.5 text-[10px] font-normal">
                  {tag}
                </Badge>
              ))}
            </div>
            <Button
              variant="outline"
              size="sm"
              className="w-full text-xs"
              onClick={() => setScopeOpen(true)}
            >
              编辑范围
            </Button>
          </div>

          <Separator className="mx-3 my-1" />

          <div className="flex flex-col gap-1 p-3">
            <span className="text-[10px] font-medium text-muted-foreground">快捷指令</span>
            {quickCommands.map((cmd) => (
              <button
                key={cmd.id}
                type="button"
                onClick={() => {
                  setInput(cmd.prompt)
                  inputRef.current?.focus()
                }}
                className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
              >
                <SparklesIcon className="size-3 shrink-0" />
                {cmd.label}
              </button>
            ))}
            <p className="px-2 pt-1 text-[10px] leading-relaxed text-muted-foreground">
              点击后填充输入框，可修改后发送；不会绕过上下文范围与动作确认。
            </p>
          </div>
        </ScrollArea>

        <div className="shrink-0 border-t p-2.5">
          <Button
            variant="ghost"
            size="sm"
            className="w-full justify-start gap-2 text-xs text-muted-foreground"
            onClick={() => toast.info('已打开 AI 服务与任务路由设置')}
          >
            <Settings2Icon className="size-3.5" />
            AI 任务路由：4 类任务已配置
          </Button>
        </div>
      </aside>

      {/* 中栏：消息流与输入区 */}
      <section className="flex min-w-0 flex-1 flex-col bg-background">
        <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b px-4">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="truncate text-sm font-semibold">
              {activeSession?.title ?? '新对话'}
            </h2>
            <Badge variant="secondary" className="shrink-0 gap-1 text-[10px]">
              <SparklesIcon className="size-2.5" />
              {activeSession?.model ?? 'deepseek-chat'}
            </Badge>
            <Badge variant="outline" className="hidden shrink-0 text-[10px] md:inline-flex">
              数据截至 10:45
            </Badge>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => toast.success('会话已导出为 Markdown（含引用清单与工具摘要）')}
            >
              <DownloadIcon data-icon="inline-start" />
              导出
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => toast.success('已清空当前对话记录，不影响邮件')}
            >
              清空
            </Button>
          </div>
        </div>

        {noAi && (
          <Alert className="m-3 mb-0">
            <SparklesIcon />
            <AlertTitle>尚未配置可用的 AI 服务</AlertTitle>
            <AlertDescription>
              仍可查看历史会话，但无法发起新任务。邮件收发与本地搜索不受影响。
            </AlertDescription>
            <AlertAction>
              <Button size="xs" onClick={() => navigate('/settings/ai')}>
                去配置
              </Button>
            </AlertAction>
          </Alert>
        )}

        <div ref={scrollRef} className="app-scroll min-h-0 flex-1 overflow-y-auto">
          {isEmpty ? (
            <div className="flex h-full items-center justify-center p-6">
              <Empty className="max-w-xl">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <MessageSquarePlusIcon />
                  </EmptyMedia>
                  <EmptyTitle>开始一段新对话</EmptyTitle>
                  <EmptyDescription>
                    用自然语言描述任务，或选择下方快捷指令。Agent 只能读取当前上下文范围内的邮件，写操作会先请求确认。
                  </EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <div className="grid w-full grid-cols-2 gap-2">
                    {quickCommands.slice(0, 4).map((cmd) => (
                      <Button
                        key={cmd.id}
                        variant="outline"
                        size="sm"
                        className="justify-start text-xs"
                        onClick={() => {
                          setInput(cmd.prompt)
                          inputRef.current?.focus()
                        }}
                      >
                        <SparklesIcon data-icon="inline-start" />
                        {cmd.label}
                      </Button>
                    ))}
                  </div>
                </EmptyContent>
              </Empty>
            </div>
          ) : (
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-4">
              {/* 用户消息 */}
              <div className="flex flex-col items-end gap-1.5">
                <div className="max-w-[85%] rounded-xl rounded-tr-sm bg-primary px-3.5 py-2.5 text-sm text-primary-foreground">
                  把本周和王敏有关的邮件按事件整理一下，列出还没回复的，并给回复建议。
                </div>
                <span className="text-[10px] text-muted-foreground">10:41 · 上下文：全部账号近 30 天</span>
              </div>

              {/* 助手消息 */}
              <div className="flex gap-2.5">
                <Avatar className="mt-0.5 size-7 shrink-0">
                  <AvatarFallback className="bg-accent text-accent-foreground">
                    <SparklesIcon className="size-3.5" />
                  </AvatarFallback>
                </Avatar>
                <div className="flex min-w-0 flex-1 flex-col gap-2.5">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-medium">Agent</span>
                    <span className="text-muted-foreground">正在检索 → 已读取 6 封 → 汇总完成</span>
                  </div>

                  <Collapsible open={thinkingOpen} onOpenChange={setThinkingOpen}>
                    <div className="rounded-lg border bg-muted/30">
                      <CollapsibleTrigger asChild>
                        <button
                          type="button"
                          className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-xs text-muted-foreground"
                        >
                          <ChevronRightIcon
                            className={cn(
                              'size-3.5 transition-transform',
                              thinkingOpen && 'rotate-90'
                            )}
                          />
                          <BrainIcon className="size-3.5 text-chart-4" />
                          思考过程 · 6s · 142 tokens · 默认收起
                        </button>
                      </CollapsibleTrigger>
                      <CollapsibleContent>
                        <div className="border-t px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                          先按发件人=王敏、时间=近 7 天检索候选会话，再读取正文确认事件归属；检查每个会话最后一封是否来自对方且我方未回复；为结论映射引用编号并校验。
                        </div>
                      </CollapsibleContent>
                    </div>
                  </Collapsible>

                  <Collapsible open={toolsOpen} onOpenChange={setToolsOpen}>
                    <div className="flex flex-col gap-1.5">
                      <button
                        type="button"
                        onClick={() => setToolsOpen((v) => !v)}
                        className="flex w-fit items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                      >
                        <ChevronRightIcon
                          className={cn('size-3.5 transition-transform', toolsOpen && 'rotate-90')}
                        />
                        <WrenchIcon className="size-3.5" />
                        已调用 2 个只读工具（自动执行）
                      </button>
                      {(toolsOpen || true) && (
                        <div className="flex flex-col gap-1.5">
                          <ToolRow
                            name="search_messages"
                            args="发件人=王敏, after=2026-12-15, limit=20"
                            result="6 封 / 3 个会话"
                          />
                          <ToolRow
                            name="read_messages"
                            args="ids=[m1, m4, m5, …]（6 封）"
                            result="已读取 6 封 · 1 封长正文截断"
                          />
                        </div>
                      )}
                    </div>
                  </Collapsible>

                  <div className="flex flex-col gap-2 text-sm leading-relaxed">
                    <p>本周与王敏共有 3 个事件：</p>
                    <ol className="flex flex-col gap-1.5 pl-1">
                      <li className="flex gap-2">
                        <span className="font-medium">1. 报价确认</span>
                        <span>
                          <Citation n={1} />
                          <Citation n={2} /> — 待你确认最终价格并回传盖章版报价单。
                        </span>
                      </li>
                      <li className="flex gap-2">
                        <span className="font-medium">2. 合同条款</span>
                        <span>
                          <Citation n={3} />
                          <Citation n={4} /> — 法务已反馈第二轮意见，账期待财务确认。
                        </span>
                      </li>
                      <li className="flex gap-2">
                        <span className="font-medium">3. 交付排期</span>
                        <span>
                          <Citation n={5} />
                          <Citation n={6} /> — 首批交付已确认 1 月 10 日。
                        </span>
                      </li>
                    </ol>
                    <Alert>
                      <CheckCircle2Icon />
                      <AlertTitle>未回复：报价确认（对方 12-20 来信）</AlertTitle>
                      <AlertDescription>
                        建议回复：确认按上周价格执行、承诺 12-23 前回传盖章版，并说明账期 45 天待财务确认后另行告知。可在右侧打开草稿预览。
                      </AlertDescription>
                    </Alert>
                  </div>

                  {/* 动作确认卡片 */}
                  <Card className="gap-2.5 border-warning/40 bg-warning/5 py-3">
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2 text-sm">
                        <WandSparklesIcon className="size-4 text-warning" />
                        动作确认 · 写操作
                      </CardTitle>
                      <Badge
                        variant={
                          actionState === 'done'
                            ? 'default'
                            : actionState === 'cancelled'
                              ? 'outline'
                              : 'secondary'
                        }
                        className="ml-auto text-[10px]"
                      >
                        {actionState === 'pending' && '等待确认'}
                        {actionState === 'executing' && '执行中…'}
                        {actionState === 'done' && '已执行'}
                        {actionState === 'cancelled' && '已取消'}
                      </Badge>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-2 text-xs">
                      <div className="grid grid-cols-2 gap-x-4 gap-y-1">
                        <span className="text-muted-foreground">操作类型</span>
                        <span>给 3 封邮件打标签「客户-王敏」</span>
                        <span className="text-muted-foreground">目标账号</span>
                        <span>工作邮箱 + 客户邮箱</span>
                        <span className="text-muted-foreground">影响邮件数</span>
                        <span>3 封（在上下文范围内）</span>
                      </div>
                      <div className="rounded-md border bg-background/80 p-2">
                        <p className="mb-1 font-medium text-muted-foreground">前 3 封预览</p>
                        <ul className="flex flex-col gap-1">
                          {actionPreview.map((item, i) => (
                            <li key={item} className="flex gap-2">
                              <span className="text-muted-foreground">{i + 1}.</span>
                              {item}
                            </li>
                          ))}
                        </ul>
                      </div>
                      {actionState === 'pending' && (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <label className="flex items-center gap-1.5 text-muted-foreground">
                            <Checkbox
                              checked={skipConfirm}
                              onCheckedChange={(v) => setSkipConfirm(v === true)}
                            />
                            本次对话不再确认同类「打标签」操作
                          </label>
                          <div className="flex items-center gap-1.5">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setActionState('cancelled')
                                toast.info('已取消动作，Agent 将继续对话')
                              }}
                            >
                              取消
                            </Button>
                            <Button size="sm" onClick={confirmAction}>
                              确认执行
                            </Button>
                          </div>
                        </div>
                      )}
                      {actionState === 'executing' && (
                        <div className="flex items-center gap-2 text-muted-foreground">
                          <Spinner className="size-3.5" /> 正在执行并排队同步到邮箱服务端…
                        </div>
                      )}
                      {actionState === 'done' && (
                        <Alert>
                          <CheckCircle2Icon />
                          <AlertTitle>执行完成：成功 3 封，失败 0 封</AlertTitle>
                          <AlertDescription>
                            动作日志已记录（提议 / 确认 / 执行状态与目标 ID）。
                            {skipConfirm && ' 本次对话后续同类「打标签」操作将免确认。'}
                          </AlertDescription>
                        </Alert>
                      )}
                      {actionState === 'cancelled' && (
                        <p className="text-muted-foreground">
                          已取消，未对邮箱产生任何修改。需要调整标签或影响范围吗？
                        </p>
                      )}
                    </CardContent>
                  </Card>

                  {/* 建议与洞察 */}
                  {visibleInsights.length > 0 && (
                    <div className="flex flex-col gap-2">
                      <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                        <SparklesIcon className="size-3.5 text-primary" />
                        建议与洞察（每条附引用与置信度）
                      </p>
                      {visibleInsights.map((insight) => (
                        <Card key={insight.id} size="sm" className="gap-2 py-2.5">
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
                            <div className="flex flex-wrap items-center gap-1.5">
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
                                onClick={() =>
                                  toast.info('已生成规则草稿，前往规则页确认后启用')
                                }
                              >
                                生成规则草稿
                              </Button>
                              <Button
                                variant="ghost"
                                size="xs"
                                onClick={() => setIgnored((prev) => [...prev, insight.id])}
                              >
                                忽略
                              </Button>
                              <span className="ml-auto flex items-center gap-1">
                                <Button
                                  variant="ghost"
                                  size="xs"
                                  onClick={() => toast.success('已标记为有用，将用于后续排序')}
                                >
                                  有用
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="xs"
                                  onClick={() => toast.info('已标记为无用')}
                                >
                                  无用
                                </Button>
                              </span>
                            </div>
                          </CardContent>
                        </Card>
                      ))}
                    </div>
                  )}
                  {ignored.length > 0 && (
                    <button
                      type="button"
                      className="w-fit text-left text-[11px] text-muted-foreground underline underline-offset-2"
                      onClick={() => setIgnored([])}
                    >
                      已忽略 {ignored.length} 条洞察（点击展开）
                    </button>
                  )}

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t pt-2 text-[11px] text-muted-foreground">
                    <span>模型 deepseek-chat</span>
                    <span>·</span>
                    <span>输入 3,280 tokens · 输出 840 · 思考 142</span>
                    <span>·</span>
                    <span>数据截至 10:45 · 账号同步正常</span>
                    <div className="ml-auto flex items-center gap-0.5">
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => toast.success('已复制回复')}
                      >
                        <ClipboardCopyIcon data-icon="inline-start" />
                        复制
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => toast.success('已重新生成上一条回复')}
                      >
                        <RotateCcwIcon data-icon="inline-start" />
                        重新生成
                      </Button>
                    </div>
                  </div>
                </div>
              </div>

              {isInterrupted && (
                <div className="flex gap-2.5">
                  <Avatar className="mt-0.5 size-7 shrink-0">
                    <AvatarFallback className="bg-muted text-muted-foreground">
                      <SparklesIcon className="size-3.5" />
                    </AvatarFallback>
                  </Avatar>
                  <div className="flex flex-1 flex-col gap-1.5 rounded-lg border border-dashed p-3 text-xs">
                    <Badge variant="outline" className="w-fit text-[10px]">
                      已中断 · 上次任务未完成
                    </Badge>
                    <p className="text-muted-foreground">
                      应用关闭时任务执行到「正在读取邮件」，已生成部分已保存在本地。
                    </p>
                    <Button
                      variant="outline"
                      size="xs"
                      className="w-fit"
                      onClick={() => toast.success('已沿用原上下文与工具结果重新生成')}
                    >
                      <RotateCcwIcon data-icon="inline-start" />
                      重新生成
                    </Button>
                  </div>
                </div>
              )}

              {isError && (
                <Alert variant="destructive">
                  <RefreshCwIcon />
                  <AlertTitle>请求失败：连接超时（首字 30 秒）</AlertTitle>
                  <AlertDescription>
                    已保留用户输入与已有消息；未自动切换其他服务商配置，避免意外费用。
                  </AlertDescription>
                  <AlertAction className="flex gap-1">
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => toast.success('正在重试（沿用原思考设置）')}
                    >
                      重试
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => navigate('/settings/ai')}>
                      去设置
                    </Button>
                  </AlertAction>
                </Alert>
              )}

              {/* 动态追问 */}
              {followUps.map((msg) =>
                msg.role === 'user' ? (
                  <div key={msg.id} className="flex flex-col items-end gap-1.5">
                    {msg.cited && msg.cited.length > 0 && (
                      <div className="flex max-w-[85%] flex-wrap justify-end gap-1">
                        {msg.cited.map((id) => {
                          const email = emails.find((e) => e.id === id)
                          return email ? (
                            <Badge key={id} variant="outline" className="gap-1 text-[10px]">
                              <FilePenIcon className="size-3" />
                              {email.subject}
                            </Badge>
                          ) : null
                        })}
                      </div>
                    )}
                    <div className="max-w-[85%] rounded-xl rounded-tr-sm bg-primary px-3.5 py-2.5 text-sm text-primary-foreground">
                      {msg.content}
                    </div>
                  </div>
                ) : (
                  <div key={msg.id} className="flex gap-2.5">
                    <Avatar className="mt-0.5 size-7 shrink-0">
                      <AvatarFallback className="bg-accent text-accent-foreground">
                        <SparklesIcon className="size-3.5" />
                      </AvatarFallback>
                    </Avatar>
                    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                      <span className="text-xs font-medium">Agent</span>
                      <p className="text-sm leading-relaxed">
                        {msg.content} <Citation n={1} />
                      </p>
                      <span className="text-[11px] text-muted-foreground">
                        模型 deepseek-chat · 思考 {thinking ? `已开启（${depth}）` : '关闭'} · 数据截至 10:45
                      </span>
                    </div>
                  </div>
                )
              )}

              {generating && (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Spinner className="size-3.5" />
                  正在检索邮件… 正在读取 6 封… 正在汇总
                </div>
              )}
            </div>
          )}
        </div>

        {/* 输入区 */}
        <div className="shrink-0 border-t bg-card px-4 py-3">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-2">
            {citedIds.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-muted-foreground">引用邮件</span>
                {citedEmails.map((email) => (
                  <span
                    key={email!.id}
                    className="inline-flex items-center gap-1 rounded-md border bg-accent/50 px-1.5 py-1 text-[11px]"
                  >
                    <FilePenIcon className="size-3" />
                    {email!.from.name} · {email!.subject}
                    <button
                      type="button"
                      aria-label="移除引用"
                      onClick={() => setCitedIds((prev) => prev.filter((id) => id !== email!.id))}
                    >
                      <ChevronClose />
                    </button>
                  </span>
                ))}
                {citedIds
                  .filter((id) => !emails.some((email) => email.id === id))
                  .map((id) => (
                    <span
                      key={id}
                      className="inline-flex items-center gap-1 rounded-md border border-dashed px-1.5 py-1 text-[11px] text-muted-foreground line-through"
                      title="引用的邮件不存在或已删除，无法打开"
                    >
                      邮件不可打开：{id}
                      <button
                        type="button"
                        aria-label="移除引用"
                        onClick={() => setCitedIds((prev) => prev.filter((item) => item !== id))}
                      >
                        <ChevronClose />
                      </button>
                    </span>
                  ))}
              </div>
            )}
            <Textarea
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  send()
                }
              }}
              disabled={noAi}
              placeholder={
                noAi
                  ? '未配置可用 AI 服务，请先前往设置配置'
                  : '输入消息… Enter 发送，Shift+Enter 换行'
              }
              className="min-h-[64px] resize-none bg-background"
              aria-label="消息输入"
            />
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Switch
                  checked={thinking}
                  onCheckedChange={setThinking}
                  disabled={noAi}
                  aria-label="思考开关"
                />
                <BrainIcon className="size-3.5" />
                思考
              </label>
              <Select value={depth} onValueChange={setDepth} disabled={!thinking || noAi}>
                <SelectTrigger size="sm" className="w-20 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="浅">浅</SelectItem>
                    <SelectItem value="中">中</SelectItem>
                    <SelectItem value="深">深</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
              <span className="text-[10px] text-muted-foreground">仅本次请求生效</span>

              <div className="ml-auto flex items-center gap-1.5">
                {generating && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setGenerating(false)
                      toast.info('已停止生成，已生成部分保留并标注「已中断」')
                    }}
                  >
                    <SquareIcon data-icon="inline-start" />
                    停止生成
                  </Button>
                )}
                <Button
                  size="sm"
                  disabled={noAi || input.trim().length === 0}
                  onClick={() => send()}
                >
                  <SendIcon data-icon="inline-start" />
                  发送
                </Button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {quickCommands.slice(0, 4).map((cmd) => (
                <Button
                  key={cmd.id}
                  variant="outline"
                  size="xs"
                  className="text-[11px]"
                  onClick={() => {
                    setInput(cmd.prompt)
                    inputRef.current?.focus()
                  }}
                >
                  {cmd.label}
                </Button>
              ))}
              <Button
                variant="ghost"
                size="xs"
                className="text-[11px] text-muted-foreground"
                onClick={() => toast.info('更多快捷指令见左侧栏')}
              >
                +
              </Button>
              <span className="ml-auto text-[10px] text-muted-foreground">
                Agent 不会自动发送邮件或永久删除邮件
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* 右栏：上下文与产物 */}
      <aside className="hidden w-[320px] shrink-0 flex-col border-l bg-card xl:flex">
        <div className="flex h-11 shrink-0 items-center gap-2 border-b px-3">
          <span className="text-sm font-semibold">上下文 / 产物</span>
          <Badge variant="outline" className="text-[10px]">
            本轮
          </Badge>
        </div>
        <Tabs defaultValue="refs" className="flex min-h-0 flex-1 flex-col gap-0">
          <div className="border-b p-2">
            <TabsList className="grid w-full grid-cols-3">
              <TabsTrigger value="refs" className="text-xs">
                引用 6
              </TabsTrigger>
              <TabsTrigger value="action" className="text-xs">
                动作
              </TabsTrigger>
              <TabsTrigger value="outputs" className="text-xs">
                产物
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="refs" className="app-scroll min-h-0 flex-1 overflow-y-auto p-3">
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted-foreground">引用邮件 6 封</span>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => toast.info('已展开全部引用')}
                >
                  展开全部
                </Button>
              </div>
              {references.map((ref) => (
                <button
                  key={ref.id}
                  type="button"
                  className="flex items-start gap-2 rounded-lg border p-2 text-left transition-colors hover:bg-muted/50"
                  onClick={() => navigate(`/mail?mail=${ref.emailId}`)}
                >
                  <span className="flex size-5 shrink-0 items-center justify-center rounded bg-accent text-[10px] font-medium text-accent-foreground">
                    {ref.id}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-xs font-medium">{ref.subject}</span>
                    <span className="text-[10px] text-muted-foreground">
                      {ref.from} · {ref.time}
                    </span>
                  </span>
                  <ArrowUpRightIcon className="mt-0.5 size-3 shrink-0 text-muted-foreground" />
                </button>
              ))}
              <p className="text-[10px] leading-relaxed text-muted-foreground">
                引用仅来自本轮实际检索或读取的邮件；模型返回不存在或越权的编号已被剔除并修正。
              </p>
            </div>
          </TabsContent>

          <TabsContent value="action" className="app-scroll min-h-0 flex-1 overflow-y-auto p-3">
            <Card size="sm" className="gap-2">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-xs">
                  动作确认预览
                  <Badge
                    variant={
                      actionState === 'done'
                        ? 'default'
                        : actionState === 'cancelled'
                          ? 'outline'
                          : 'secondary'
                    }
                    className="ml-auto text-[10px]"
                  >
                    {actionState === 'pending' && '等待确认'}
                    {actionState === 'executing' && '执行中'}
                    {actionState === 'done' && '已执行'}
                    {actionState === 'cancelled' && '已取消'}
                  </Badge>
                </CardTitle>
                <CardDescription className="text-xs">
                  给 3 封邮件打标签「客户-王敏」
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">影响范围</span>
                  <span>3 封 · 工作邮箱 + 客户邮箱</span>
                </div>
                {actionPreview.map((item, i) => (
                  <div key={item} className="rounded-md bg-muted/40 px-2 py-1">
                    {i + 1}. {item}
                  </div>
                ))}
                <p className="text-[10px] text-muted-foreground">
                  写操作只在用户确认后执行；单次确认最多影响 200 封，且必须位于上下文范围内。
                </p>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="outputs" className="app-scroll min-h-0 flex-1 overflow-y-auto p-3">
            <div className="flex flex-col gap-2.5">
              <Card size="sm" className="gap-2">
                <CardHeader>
                  <CardTitle className="flex items-center gap-1.5 text-xs">
                    <FilePenIcon className="size-3.5 text-primary" />
                    回复草稿（预览）
                    <Badge variant="outline" className="ml-auto text-[10px]">
                      未写入草稿箱
                    </Badge>
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-2">
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    王敏，你好：感谢确认。关于 12 月报价，我们同意按上周讨论的价格执行，盖章版报价单将于 12 月 23 日前回传……
                  </p>
                  <Button
                    variant="outline"
                    size="xs"
                    className="w-fit"
                    onClick={() => navigate('/compose?mode=reply&ai=1')}
                  >
                    打开为草稿
                  </Button>
                </CardContent>
              </Card>

              <Card size="sm" className="gap-2">
                <CardHeader>
                  <CardTitle className="flex items-center gap-1.5 text-xs">
                    <FileBarChart2Icon className="size-3.5 text-primary" />
                    本周客户跟进周报
                    <Badge variant="secondary" className="ml-auto text-[10px]">
                      8 条引用
                    </Badge>
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-2">
                  <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
                    <li>· 本周成果：报价确认、合同条款、交付排期</li>
                    <li>· 风险与阻塞：账期 45 天待财务确认</li>
                    <li>· 下周待跟进：12-23 前回传盖章报价单</li>
                  </ul>
                  <Button
                    variant="outline"
                    size="xs"
                    className="w-fit"
                    onClick={() => navigate('/reports/rep1')}
                  >
                    打开完整报告
                    <ArrowUpRightIcon data-icon="inline-end" />
                  </Button>
                </CardContent>
              </Card>
            </div>
          </TabsContent>
        </Tabs>

        <div className="shrink-0 border-t p-3">
          <div className="flex flex-col gap-1.5 rounded-lg border bg-muted/20 p-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium">本轮用量</span>
              <span className="font-semibold">4,120 tokens</span>
            </div>
            <Progress value={68} className="h-1.5" />
            <div className="flex justify-between text-[10px] text-muted-foreground">
              <span>输入 3,280</span>
              <span>输出 840</span>
              <span>思考 142</span>
            </div>
            <div className="flex items-center gap-1.5 pt-0.5 text-[10px] text-muted-foreground">
              <ProviderMark name="DeepSeek" className="size-4 text-[9px]" />
              deepseek-chat · 思考深度 中
            </div>
          </div>
        </div>
      </aside>

      <ContextScopeDialog open={scopeOpen} onOpenChange={setScopeOpen} />
    </div>
  )
}

function ChevronClose() {
  return <span className="text-[10px] leading-none text-muted-foreground">✕</span>
}
