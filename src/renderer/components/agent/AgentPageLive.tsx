import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowUpRightIcon,
  BrainIcon,
  CheckCircle2Icon,
  ChevronRightIcon,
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
  WrenchIcon,
} from 'lucide-react'
import { toast } from 'sonner'

import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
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
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Progress } from '@/components/ui/progress'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { ContextScopeDialog } from '@/components/agent/ContextScopeDialog'
import type {
  AccountDto,
  AgentActionDto,
  AgentCitation,
  AgentEvent,
  AgentInsightDto,
  AgentMessageDto,
  AgentSessionDto,
  FolderDto,
} from '../../../shared/ipcContracts'
import { invoke, subscribeAgentEvents } from '@/lib/ipc'
import { quickCommands } from '@/lib/mock-data'
import { useAgentStore } from '@/stores/agentStore'
import { useUiStore } from '@/stores/uiStore'
import {
  actionStatusLabel,
  actionTypeLabel,
  buildSessionMarkdown,
  canConfirmAction,
  canRetryAction,
  citedIdsFromMessage,
  confidencePercent,
  delayMs,
  describeScopeTags,
  formatClock,
  formatDateTime,
  formatSessionTime,
  groupSessionsByDate,
  insightStatusLabel,
  parseCitedIds,
  priorityLabel,
  resolveAgentInitialState,
} from '@/lib/agentView'
import { cn } from '@/lib/utils'

const DEPTH_OPTIONS = [
  { value: '浅', api: 'shallow' as const },
  { value: '中', api: 'medium' as const },
  { value: '深', api: 'deep' as const },
]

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

function roleLabel(role: AgentMessageDto['role']): string {
  if (role === 'user') return '我'
  if (role === 'assistant') return 'Agent'
  return role
}

function CitationText({
  text,
  citations,
  onOpen,
  className,
}: {
  text: string
  citations: AgentCitation[]
  onOpen: (citation: AgentCitation) => void
  className?: string
}) {
  const byNumber = useMemo(() => new Map(citations.map((citation) => [citation.n, citation])), [citations])
  const parts = text.split(/(\[\d+\])/g)
  return (
    <div className={cn('whitespace-pre-wrap text-sm leading-relaxed', className)}>
      {parts.map((part, index) => {
        const match = /^\[(\d+)\]$/.exec(part)
        if (!match) return <span key={index}>{part}</span>
        const citation = byNumber.get(Number(match[1]))
        if (!citation) return <span key={index}>{part}</span>
        return (
          <button
            key={index}
            type="button"
            onClick={() => onOpen(citation)}
            title={citation.missing ? '原邮件已删除' : `${citation.subject} · ${citation.from}`}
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
    </div>
  )
}

function ActionCard({
  action,
  busy,
  onDecision,
  onRetry,
}: {
  action: AgentActionDto
  busy: boolean
  onDecision: (actionId: string, decision: 'confirm' | 'cancel') => Promise<void>
  onRetry: (actionId: string) => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  return (
    <Card className="border-amber-200 bg-amber-50/40 dark:border-amber-900/60 dark:bg-amber-950/20">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="bg-background">
            <WrenchIcon className="size-3" />
            动作确认
          </Badge>
          <CardTitle className="text-sm">{actionTypeLabel(action)}</CardTitle>
          <Badge
            variant={
              action.status === 'executed'
                ? 'default'
                : action.status === 'failed' || action.status === 'partial_failed'
                  ? 'destructive'
                  : 'secondary'
            }
          >
            {actionStatusLabel(action.status)}
          </Badge>
        </div>
        <CardDescription className="text-xs">
          影响 {action.affectedCount} 封邮件 · 确认后由主进程执行 · 过期时间 {formatDateTime(action.expiresAt)}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-xs">
        <div className="rounded-md border bg-background/70 p-2.5">
          <div className="flex items-center justify-between text-muted-foreground">
            <span>影响预览（前 5 封）</span>
            <span>{action.accounts.map((account) => account.displayName || account.email).join('、')}</span>
          </div>
          <ul className="mt-1.5 space-y-1">
            {action.preview.slice(0, 5).map((item) => (
              <li key={item.id} className="truncate">
                <span className="font-medium">{item.from}</span> · {item.subject}
              </li>
            ))}
            {action.preview.length === 0 && <li className="text-muted-foreground">无可预览邮件</li>}
          </ul>
        </div>
        {action.riskHint && <p className="text-muted-foreground">{action.riskHint}</p>}
        {action.result && (
          <div className="flex flex-wrap items-center gap-2">
            <CheckCircle2Icon className="size-3.5 text-emerald-600" />
            <span>
              成功 {action.result.successCount} 封，失败 {action.result.failedCount} 封
            </span>
            {action.result.failures?.length > 0 && (
              <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => setOpen((value) => !value)}>
                {open ? '收起失败原因' : '查看失败原因'}
              </Button>
            )}
          </div>
        )}
        {open && action.result && action.result.failures.length > 0 && (
          <ul className="space-y-1 rounded-md border bg-background p-2 text-[11px] text-destructive">
            {action.result.failures.map((failure) => (
              <li key={failure.messageId}>
                {failure.messageId}：{failure.error}
              </li>
            ))}
          </ul>
        )}
        {(canConfirmAction(action.status) || canRetryAction(action.status)) && (
          <div className="flex flex-wrap gap-2">
            {canConfirmAction(action.status) && (
              <>
                <Button size="sm" disabled={busy} onClick={() => void onDecision(action.id, 'confirm')}>
                  确认执行
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void onDecision(action.id, 'cancel')}>
                  取消
                </Button>
              </>
            )}
            {canRetryAction(action.status) && (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void onRetry(action.id)}>
                <RotateCcwIcon className="size-3.5" />
                重试失败项
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function InsightCard({
  insight,
  busy,
  onAction,
  onOpenCitation,
}: {
  insight: AgentInsightDto
  busy: boolean
  onAction: (insight: AgentInsightDto, action: 'create_todo' | 'draft' | 'rule_draft' | 'ignore' | 'useful' | 'useless') => Promise<void>
  onOpenCitation: (citation: AgentCitation) => void
}) {
  const percent = confidencePercent(insight.confidence)
  const open = insight.status === 'open'
  return (
    <Card className="border-sky-200 bg-sky-50/40 dark:border-sky-900/60 dark:bg-sky-950/20">
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="bg-background">
            <SparklesIcon className="size-3" />
            {insight.source === 'model' ? '模型洞察' : '规则洞察'}
          </Badge>
          <Badge variant={insight.priority === 'high' ? 'destructive' : 'secondary'}>
            {priorityLabel(insight.priority)}优先级
          </Badge>
          <Badge variant="outline">{insightStatusLabel(insight.status)}</Badge>
          {percent !== null && <span className="text-[11px] text-muted-foreground">置信度 {percent}%</span>}
        </div>
        <CardTitle className="text-sm">{insight.title}</CardTitle>
        <CardDescription className="text-xs leading-relaxed">{insight.detail}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2.5 text-xs">
        {insight.citations.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {insight.citations.map((citation) => (
              <button
                key={citation.messageId}
                type="button"
                onClick={() => onOpenCitation(citation)}
                disabled={citation.missing}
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
          <Button size="sm" variant="outline" disabled={busy || !open} onClick={() => void onAction(insight, 'create_todo')}>
            创建待办
          </Button>
          <Button size="sm" variant="outline" disabled={busy || !open} onClick={() => void onAction(insight, 'draft')}>
            据此起草回复
          </Button>
          <Button size="sm" variant="outline" disabled={busy || !open} onClick={() => void onAction(insight, 'rule_draft')}>
            生成规则草稿
          </Button>
          <Button size="sm" variant="ghost" disabled={busy || !open} onClick={() => void onAction(insight, 'ignore')}>
            忽略
          </Button>
          <Button size="sm" variant="ghost" disabled={busy || !open} onClick={() => void onAction(insight, 'useful')}>
            有用
          </Button>
          <Button size="sm" variant="ghost" disabled={busy || !open} onClick={() => void onAction(insight, 'useless')}>
            无用
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

export function AgentPageLive() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const store = useAgentStore()
  const stateMode = params.get('state')
  const urlNoAi = params.get('state') === 'no-ai'
  const pageNoAi = store.noAi || urlNoAi
  const [sessionQuery, setSessionQuery] = useState('')
  const [scopeOpen, setScopeOpen] = useState(params.get('dialog') === 'scope')
  const [thinkingEnabled, setThinkingEnabled] = useState(true)
  const [depth, setDepth] = useState('中')
  const [rightTab, setRightTab] = useState('references')
  const [actionBusy, setActionBusy] = useState<string | null>(null)
  const [insightBusy, setInsightBusy] = useState<string | null>(null)
  const [draftPreview, setDraftPreview] = useState<{ subject: string; bodyText: string } | null>(null)
  const [accounts, setAccounts] = useState<AccountDto[]>([])
  const [folders, setFolders] = useState<FolderDto[]>([])
  const [expandedThinking, setExpandedThinking] = useState<Record<string, boolean>>({})
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({})
  const scrollRef = useRef<HTMLDivElement>(null)
  const lastParamKey = useRef('')

  useEffect(() => {
    const current = useAgentStore.getState()
    if (!current.initialized) {
      void current.initialize({
        skipAutoSelect: stateMode === 'empty',
        preferredSessionId: useUiStore.getState().slots.agent.agentSessionId ?? null,
      })
    }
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

  useEffect(() => {
    return subscribeAgentEvents((event) => {
      useAgentStore.getState().applyEvent(event as AgentEvent)
    })
  }, [])

  const citeParamKey = `${params.get('cite') ?? ''}|${params.get('cites') ?? ''}|${params.get('dialog') ?? ''}`
  useEffect(() => {
    if (lastParamKey.current === citeParamKey) return
    lastParamKey.current = citeParamKey
    const cited = parseCitedIds({ cite: params.get('cite'), cites: params.get('cites') })
    if (cited.length > 0) useAgentStore.getState().setCitedMessageIds(cited)
    if (params.get('dialog') === 'scope') setScopeOpen(true)
  }, [citeParamKey])

  useEffect(() => {
    if (store.activeSessionId) useUiStore.getState().setAgentSessionId(store.activeSessionId)
  }, [store.activeSessionId])

  useEffect(() => {
    const saved = useUiStore.getState().slots.agent.composeDraft
    if (saved && !useAgentStore.getState().inputDraft) {
      useAgentStore.getState().setInputDraft(saved)
    }
  }, [])

  useEffect(() => {
    useUiStore.getState().setAgentDraft(store.inputDraft)
  }, [store.inputDraft])

  useEffect(() => {
    const element = scrollRef.current
    if (!element) return
    const saved = useUiStore.getState().slots.agent.scrollTop
    if (saved > 0) element.scrollTop = saved
  }, [])

  useEffect(() => {
    const element = scrollRef.current
    if (!element) return
    if (store.sending || store.stream.status === 'streaming' || store.stream.status === 'done') {
      element.scrollTop = element.scrollHeight
    }
  }, [store.messages.length, store.stream.liveContent, store.sending, store.stream.status])

  const activeScope = store.activeSession?.scope ?? store.draftScope
  const scopeTagList = useMemo(
    () =>
      describeScopeTags(activeScope, {
        now: Date.now(),
        accounts: accounts.map((account) => ({
          id: account.id,
          name: account.displayName ?? account.email,
          email: account.email,
        })),
        folders: folders.map((folder) => ({ id: folder.id, name: folder.name, role: folder.role })),
      }),
    [activeScope, accounts, folders],
  )

  const groupedSessions = useMemo(
    () => groupSessionsByDate(store.sessions, { search: sessionQuery }, Date.now()),
    [store.sessions, sessionQuery],
  )

  const visibleMessages = useMemo(
    () => store.messages.filter((message) => !(message.role === 'assistant' && message.status === 'streaming')),
    [store.messages],
  )

  const references = useMemo(() => {
    const map = new Map<string, AgentCitation>()
    for (const message of store.messages) {
      for (const citation of message.citations) {
        if (!map.has(citation.messageId)) map.set(citation.messageId, citation)
      }
    }
    return [...map.values()].sort((a, b) => a.n - b.n)
  }, [store.messages])

  const displayError =
    store.stream.error ??
    (stateMode === 'error' && !pageNoAi
      ? { code: 'SIMULATED_ERROR', message: '请求失败：连接超时（首字 30 秒）', retryable: true }
      : null)
  const interrupted =
    store.stream.status === 'interrupted' || (stateMode === 'interrupted' && store.sending === false)

  const lastAssistant = [...store.messages].reverse().find((message) => message.role === 'assistant') ?? null
  const usage =
    store.stream.usage ??
    (lastAssistant
      ? {
          tokensIn: lastAssistant.tokensIn,
          tokensOut: lastAssistant.tokensOut,
          reasoningTokens: lastAssistant.reasoningTokens,
          model: lastAssistant.model ?? store.activeSession?.model ?? store.aiAvailability?.model ?? '未记录',
          providerName: lastAssistant.providerName ?? store.aiAvailability?.providerName ?? '未记录',
        }
      : null)
  const usageTotal = usage ? usage.tokensIn + usage.tokensOut + (usage.reasoningTokens ?? 0) : 0
  const usagePercent = usage && usageTotal > 0 ? Math.min(100, Math.round((usage.tokensOut / usageTotal) * 100)) : 0
  const modelLabel = store.activeSession?.model ?? store.aiAvailability?.model ?? lastAssistant?.model ?? '未配置模型'

  const isEmpty = (stateMode === 'empty' && visibleMessages.length === 0) || (!store.activeSessionId && visibleMessages.length === 0 && !store.sending)

  function openCitation(citation: AgentCitation): void {
    if (citation.missing) {
      toast.error('原邮件已删除，无法打开引用')
      return
    }
    navigate(`/mail?mail=${citation.messageId}`)
  }

  async function handleSend(textOverride?: string): Promise<void> {
    const text = (textOverride ?? store.inputDraft).trim()
    if (!text || pageNoAi || store.sending) return
    const depthApi = DEPTH_OPTIONS.find((item) => item.value === depth)?.api ?? 'medium'
    const ok = await store.send(text, { enabled: thinkingEnabled, depth: depthApi })
    if (!ok) {
      const message = useAgentStore.getState().error
      if (message) toast.error(message)
    }
  }

  async function retryLast(): Promise<void> {
    const lastUser = [...store.messages].reverse().find((message) => message.role === 'user')
    const text = lastUser?.content ?? store.lastSend?.text ?? store.inputDraft
    if (!text.trim()) {
      toast.info('没有可重新生成的上一条消息')
      return
    }
    const thinking = store.lastSend?.thinking ?? {
      enabled: thinkingEnabled,
      depth: DEPTH_OPTIONS.find((item) => item.value === depth)?.api ?? 'medium',
    }
    await store.send(text, thinking)
  }

  async function handleStop(): Promise<void> {
    const stopped = await store.stop()
    if (stopped) toast.info('已停止生成，已保留当前内容')
  }

  async function handleDecision(actionId: string, decision: 'confirm' | 'cancel'): Promise<void> {
    setActionBusy(actionId)
    const ok = await store.confirmAction(actionId, decision)
    setActionBusy(null)
    if (!ok) {
      toast.error(useAgentStore.getState().error ?? '动作确认失败')
      return
    }
    toast.success(decision === 'confirm' ? '已确认执行，正在处理…' : '已取消本次动作')
  }

  async function handleRetryAction(actionId: string): Promise<void> {
    setActionBusy(actionId)
    const ok = await store.retryAction(actionId)
    setActionBusy(null)
    if (!ok) toast.error(useAgentStore.getState().error ?? '重试失败')
    else toast.success('已重试失败项')
  }

  async function handleInsightAction(
    insight: AgentInsightDto,
    action: 'create_todo' | 'draft' | 'rule_draft' | 'ignore' | 'useful' | 'useless',
  ): Promise<void> {
    setInsightBusy(`${insight.id}:${action}`)
    const result = await store.insightAction(insight.id, action, {
      ...(action === 'create_todo' ? { confirm: true } : {}),
    })
    setInsightBusy(null)
    if (!result) {
      toast.error(useAgentStore.getState().error ?? '洞察操作失败')
      return
    }
    if (action === 'ignore') toast.success('已忽略此洞察')
    if (action === 'useful') toast.success('已记录为有用')
    if (action === 'useless') toast.info('已记录为无用，后续会降低类似建议')
    if (action === 'rule_draft') {
      toast.success(`已生成规则草稿「${result.ruleDraft?.name ?? ''}」（未启用，请到规则页确认）`)
    }
    if (action === 'draft') {
      if (result.draftPreview) {
        setDraftPreview({ subject: result.draftPreview.subject, bodyText: result.draftPreview.bodyText })
        setRightTab('outputs')
        toast.success('已生成回复草稿预览（未发送）')
      } else if (result.actionProposal) {
        setRightTab('actions')
        toast.info('已生成起草动作提案，请在动作面板确认')
      }
    }
    if (action === 'create_todo') {
      if (result.todo) toast.success(`已创建待办「${result.todo.title}」`)
      else if (result.actionProposal) {
        setRightTab('actions')
        toast.info('已生成待办动作提案，请在动作面板确认')
      }
    }
  }

  async function handleRename(session: AgentSessionDto): Promise<void> {
    const title = window.prompt('重命名会话', session.title)?.trim()
    if (!title) return
    const updated = await store.updateSession(session.id, { title })
    if (updated) toast.success('会话已重命名')
  }

  async function handlePin(session: AgentSessionDto): Promise<void> {
    const updated = await store.updateSession(session.id, { pinned: !session.pinned })
    if (updated) toast.success(updated.pinned ? '已置顶会话' : '已取消置顶')
  }

  async function handleDelete(session: AgentSessionDto): Promise<void> {
    const ok = await store.deleteSession(session.id)
    if (ok) toast.success('会话已删除')
  }

  async function handleExport(session: AgentSessionDto): Promise<void> {
    let detail: {
      session: AgentSessionDto
      messages: AgentMessageDto[]
      actions: AgentActionDto[]
      insights: AgentInsightDto[]
    } | null = null
    if (store.activeSessionId === session.id) {
      detail = {
        session: store.activeSession ?? session,
        messages: store.messages,
        actions: store.actions,
        insights: store.insights,
      }
    } else {
      const res = await invoke('agent:session:get', { sessionId: session.id })
      if (res.ok) detail = res
    }
    if (!detail) {
      toast.error('会话导出失败')
      return
    }
    const markdown = buildSessionMarkdown(detail)
    downloadTextFile(`${session.title || 'agent-session'}.md`, markdown)
    toast.success('已导出会话 Markdown')
  }

  async function handleClearAll(): Promise<void> {
    if (!window.confirm('清空全部 Agent 会话记录？此操作不会删除或修改任何邮件。')) return
    const count = await store.clearSessions()
    if (count === null) {
      toast.error(useAgentStore.getState().error ?? '清空会话失败')
      return
    }
    toast.success(`已清空 ${count} 个会话记录`)
  }

  async function handleScopeSave(scope: Parameters<NonNullable<React.ComponentProps<typeof ContextScopeDialog>['onSave']>>[0]): Promise<void> {
    if (store.activeSessionId) {
      const ok = await store.updateActiveSession({ scope })
      if (!ok) throw new Error(useAgentStore.getState().error ?? '范围保存失败')
      return
    }
    store.setDraftScope(scope)
  }

  return (
    <div className="flex h-full min-h-0 bg-background">
      <aside className="flex w-64 shrink-0 flex-col border-r">
        <div className="flex items-center justify-between gap-2 border-b px-3 py-2.5">
          <div className="flex items-center gap-2">
            <SparklesIcon className="size-4 text-primary" />
            <span className="text-sm font-semibold">Agent 会话</span>
            {store.completedUnreadSessionIds.length > 0 && (
              <Badge variant="destructive" className="h-5 px-1.5 text-[10px]">
                {store.completedUnreadSessionIds.length} 完成
              </Badge>
            )}
          </div>
          <Button size="sm" variant="outline" onClick={() => store.newConversation()}>
            <PlusIcon className="size-3.5" />
            新对话
          </Button>
        </div>
        <div className="p-2">
          <InputGroup>
            <InputGroupAddon>
              <SearchIcon />
            </InputGroupAddon>
            <InputGroupInput
              placeholder="搜索会话…"
              value={sessionQuery}
              onChange={(event) => setSessionQuery(event.target.value)}
            />
          </InputGroup>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {groupedSessions.length === 0 && (
            <p className="px-2 py-6 text-center text-xs text-muted-foreground">
              {store.sessions.length === 0 ? '还没有会话，发送第一条消息开始' : '没有匹配的会话'}
            </p>
          )}
          {groupedSessions.map((group) => (
            <div key={group.group} className="mb-3">
              <p className="px-2 py-1 text-[11px] font-medium text-muted-foreground">{group.group}</p>
              <div className="space-y-0.5">
                {group.items.map((session) => {
                  const active = session.id === store.activeSessionId
                  const unread = store.completedUnreadSessionIds.includes(session.id)
                  return (
                    <div
                      key={session.id}
                      className={cn(
                        'group flex items-center gap-1 rounded-md px-2 py-1.5 text-xs hover:bg-muted',
                        active && 'bg-muted font-medium',
                      )}
                    >
                      <button
                        type="button"
                        className="min-w-0 flex-1 text-left"
                        onClick={() => void store.selectSession(session.id)}
                      >
                        <span className="flex items-center gap-1">
                          {session.pinned && <PinIcon className="size-3 shrink-0 text-amber-600" />}
                          <span className="truncate">{session.title}</span>
                          {unread && <span className="size-1.5 shrink-0 rounded-full bg-red-500" />}
                        </span>
                        <span className="mt-0.5 block text-[10px] text-muted-foreground">
                          {formatSessionTime(session.updatedAt, Date.now())}
                        </span>
                      </button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="size-6 opacity-0 group-hover:opacity-100">
                            <MoreHorizontalIcon className="size-3.5" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuGroup>
                            <DropdownMenuItem onClick={() => void handleRename(session)}>
                              <PencilIcon className="size-3.5" />
                              重命名
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => void handlePin(session)}>
                              <PinIcon className="size-3.5" />
                              {session.pinned ? '取消置顶' : '置顶'}
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => void handleExport(session)}>
                              <DownloadIcon className="size-3.5" />
                              导出 Markdown
                            </DropdownMenuItem>
                            <DropdownMenuItem variant="destructive" onClick={() => void handleDelete(session)}>
                              <Trash2Icon className="size-3.5" />
                              删除会话
                            </DropdownMenuItem>
                          </DropdownMenuGroup>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
        <Separator />
        <div className="space-y-2 p-2">
          <Button variant="outline" size="sm" className="w-full justify-start" onClick={() => navigate('/settings/ai')}>
            <Settings2Icon className="size-3.5" />
            AI 任务路由：{store.aiAvailability?.configured ? store.aiAvailability.providerName ?? '已配置' : '未配置'}
          </Button>
          <Button variant="ghost" size="sm" className="w-full justify-start text-muted-foreground" onClick={() => void handleClearAll()}>
            <Trash2Icon className="size-3.5" />
            清空全部会话
          </Button>
        </div>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center gap-2 border-b px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <Avatar className="size-6">
              <AvatarFallback className="bg-primary/10 text-[10px] font-semibold text-primary">AI</AvatarFallback>
            </Avatar>
            <span className="truncate text-sm font-semibold">{store.activeSession?.title ?? '新对话'}</span>
            <Badge variant="secondary" className="text-[11px]">{modelLabel}</Badge>
            <span className="text-xs text-muted-foreground">数据截至 {formatClock(store.activeSession?.lastMessageAt ?? Date.now())}</span>
          </div>
          <div className="ml-auto flex items-center gap-1.5">
            <Button variant="outline" size="sm" onClick={() => setScopeOpen(true)}>
              上下文范围
            </Button>
            <Button variant="ghost" size="sm" disabled={!store.activeSessionId} onClick={() => store.activeSession && void handleExport(store.activeSession)}>
              <DownloadIcon className="size-3.5" />
              导出
            </Button>
          </div>
          <div className="flex w-full flex-wrap items-center gap-1.5">
            {scopeTagList.map((tag) => (
              <Badge key={tag} variant="outline" className="text-[11px]">
                {tag}
              </Badge>
            ))}
            <button type="button" className="text-[11px] text-primary hover:underline" onClick={() => setScopeOpen(true)}>
              编辑范围
            </button>
          </div>
        </header>

        <div
          ref={scrollRef}
          className="min-h-0 flex-1 overflow-y-auto px-4 py-4"
          onScroll={(event) => {
            if (useUiStore.getState().mode === 'agent') {
              useUiStore.getState().setAgentScrollTop(event.currentTarget.scrollTop)
            }
          }}
        >
          {pageNoAi && (
            <Alert className="mb-4">
              <BrainIcon />
              <AlertTitle>尚未配置可用 AI 服务</AlertTitle>
              <AlertDescription>
                历史会话仍可查看；配置至少一个 AI 服务并设置默认路由后即可继续对话。Agent 不会伪造回答。
              </AlertDescription>
              <AlertAction>
                <Button size="sm" onClick={() => navigate('/settings/ai')}>
                  去设置 AI
                </Button>
              </AlertAction>
            </Alert>
          )}

          {isEmpty ? (
            <Empty className="mx-auto max-w-2xl py-10">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <SparklesIcon />
                </EmptyMedia>
                <EmptyTitle>你的邮箱 Agent</EmptyTitle>
                <EmptyDescription>
                  检索、聚合、总结与起草都在当前上下文范围内完成；调用工具前会先给出结果预览，写邮件动作必须由你确认后才会执行。
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <div className="grid w-full gap-2 sm:grid-cols-2">
                  {quickCommands.slice(0, 4).map((command) => (
                    <button
                      key={command.label}
                      type="button"
                      disabled={pageNoAi}
                      className="rounded-lg border bg-card p-3 text-left text-xs transition hover:border-primary/40 disabled:opacity-50"
                      onClick={() => {
                        if (pageNoAi) return
                        void handleSend(command.prompt)
                      }}
                    >
                      <span className="font-medium">{command.label}</span>
                      <span className="mt-1 block truncate text-muted-foreground">{command.prompt}</span>
                    </button>
                  ))}
                </div>
              </EmptyContent>
            </Empty>
          ) : (
            <div className="mx-auto max-w-3xl space-y-4">
              {visibleMessages.map((message) => {
                if (message.role === 'tool' || message.role === 'system') return null
                const citedIds = citedIdsFromMessage(message)
                if (message.role === 'user') {
                  return (
                    <div key={message.id} className="flex justify-end">
                      <div className="max-w-[85%] space-y-1.5">
                        <div className="rounded-2xl rounded-br-sm bg-primary px-3.5 py-2.5 text-sm text-primary-foreground whitespace-pre-wrap">
                          {message.content}
                        </div>
                        {citedIds.length > 0 && (
                          <div className="flex flex-wrap justify-end gap-1.5">
                            {citedIds.map((id) => {
                              const card = store.citedCards[id]
                              return (
                                <button
                                  key={id}
                                  type="button"
                                  disabled={!card}
                                  title={card ? card.subject : '引用的邮件不可用'}
                                  onClick={() => card && navigate(`/mail?mail=${id}`)}
                                  className={cn(
                                    'inline-flex max-w-full items-center gap-1 truncate rounded-full border px-2 py-0.5 text-[11px]',
                                    card ? 'bg-background hover:bg-accent' : 'cursor-not-allowed text-muted-foreground line-through',
                                  )}
                                >
                                  <span>引用</span>
                                  <span className="truncate">
                                    {card ? card.subject : card === null ? '邮件不可打开' : id}
                                  </span>
                                </button>
                              )
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  )
                }
                return (
                  <div key={message.id} className="flex gap-2.5">
                    <Avatar className="mt-0.5 size-7 shrink-0">
                      <AvatarFallback className="bg-primary/10 text-[10px] font-semibold text-primary">AI</AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span>{roleLabel(message.role)}</span>
                        {message.model && <span>{message.model}</span>}
                        {message.status === 'interrupted' && <Badge variant="destructive">已中断</Badge>}
                        {message.status === 'failed' && <Badge variant="destructive">失败</Badge>}
                      </div>
                      {message.reasoningText && (
                        <Collapsible
                          open={expandedThinking[message.id] === true}
                          onOpenChange={(open) => setExpandedThinking((prev) => ({ ...prev, [message.id]: open }))}
                        >
                          <CollapsibleTrigger asChild>
                            <button type="button" className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                              <ChevronRightIcon className={cn('size-3.5 transition', expandedThinking[message.id] && 'rotate-90')} />
                              <BrainIcon className="size-3.5" />
                              思考过程{message.reasoningTokens > 0 ? ` · ${message.reasoningTokens} tokens` : ''}
                            </button>
                          </CollapsibleTrigger>
                          <CollapsibleContent>
                            <div className="mt-1.5 whitespace-pre-wrap rounded-md border bg-muted/40 p-2.5 text-xs text-muted-foreground">
                              {message.reasoningText}
                            </div>
                          </CollapsibleContent>
                        </Collapsible>
                      )}
                      {message.toolCalls.length > 0 && (
                        <Collapsible
                          open={expandedTools[message.id] === true}
                          onOpenChange={(open) => setExpandedTools((prev) => ({ ...prev, [message.id]: open }))}
                        >
                          <CollapsibleTrigger asChild>
                            <button type="button" className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                              <ChevronRightIcon className={cn('size-3.5 transition', expandedTools[message.id] && 'rotate-90')} />
                              <WrenchIcon className="size-3.5" />
                              工具调用 {message.toolCalls.length} 次
                            </button>
                          </CollapsibleTrigger>
                          <CollapsibleContent>
                            <ul className="mt-1.5 space-y-1 rounded-md border bg-muted/30 p-2.5 text-[11px]">
                              {message.toolCalls.map((tool) => (
                                <li key={tool.id} className="flex flex-wrap items-center gap-2">
                                  <Badge variant="outline" className="font-mono text-[10px]">{tool.name}</Badge>
                                  <span className="truncate text-muted-foreground">{tool.argsPreview}</span>
                                  <span className="ml-auto">{tool.resultSummary}</span>
                                </li>
                              ))}
                            </ul>
                          </CollapsibleContent>
                        </Collapsible>
                      )}
                      <CitationText text={message.content || '（无文本内容）'} citations={message.citations} onOpen={openCitation} />
                      {message.citations.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {message.citations.map((citation) => (
                            <button
                              key={citation.n}
                              type="button"
                              disabled={citation.missing}
                              onClick={() => openCitation(citation)}
                              className={cn(
                                'inline-flex items-center gap-1 rounded-md border bg-card px-2 py-0.5 text-[11px]',
                                citation.missing ? 'cursor-not-allowed text-muted-foreground line-through' : 'hover:bg-accent',
                              )}
                            >
                              <span className="font-medium">[{citation.n}]</span>
                              <span className="max-w-[220px] truncate">{citation.subject}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )
              })}

              {store.stream.status === 'streaming' && (
                <div className="flex gap-2.5">
                  <Avatar className="mt-0.5 size-7 shrink-0">
                    <AvatarFallback className="bg-primary/10 text-[10px] font-semibold text-primary">AI</AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Spinner className="size-3.5" />
                      {store.stream.liveContent ? '正在生成…' : store.stream.liveReasoning ? '正在思考…' : '正在准备…'}
                      {store.stream.thinkingMs !== null && (
                        <span>
                          已思考 {delayMs(store.stream.thinkingMs)}
                          {store.stream.thinkingTokens ? ` · ${store.stream.thinkingTokens} tokens` : ''}
                        </span>
                      )}
                    </div>
                    {store.stream.liveReasoning && (
                      <Collapsible>
                        <CollapsibleTrigger asChild>
                          <button type="button" className="flex items-center gap-1 text-xs text-muted-foreground">
                            <BrainIcon className="size-3.5" />
                            思考过程
                          </button>
                        </CollapsibleTrigger>
                        <CollapsibleContent>
                          <div className="mt-1.5 whitespace-pre-wrap rounded-md border bg-muted/30 p-2.5 text-xs text-muted-foreground">
                            {store.stream.liveReasoning}
                          </div>
                        </CollapsibleContent>
                      </Collapsible>
                    )}
                    {store.stream.liveTools.length > 0 && (
                      <ul className="space-y-1 rounded-md border bg-muted/30 p-2 text-[11px]">
                        {store.stream.liveTools.map((tool) => (
                          <li key={tool.id} className="flex items-center gap-2">
                            <Badge variant="outline" className="font-mono text-[10px]">{tool.name}</Badge>
                            <span className="truncate text-muted-foreground">{tool.argsPreview}</span>
                            <span className="ml-auto">{tool.resultSummary || (tool.status === 'running' ? '执行中…' : tool.status)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {store.stream.liveContent && (
                      <div className="whitespace-pre-wrap text-sm leading-relaxed">{store.stream.liveContent}</div>
                    )}
                  </div>
                </div>
              )}

              {displayError && !pageNoAi && (
                <Alert variant="destructive">
                  <RefreshCwIcon />
                  <AlertTitle>
                    {displayError.code === 'NO_AI_CONFIG' ? '尚未配置可用 AI 服务' : `请求失败：${displayError.code === 'SIMULATED_ERROR' ? '连接超时（首字 30 秒）' : displayError.message}`}
                  </AlertTitle>
                  <AlertDescription>
                    {displayError.code === 'NO_AI_CONFIG'
                      ? '请先前往设置配置 AI 服务，Agent 不会伪造回答。'
                      : '已保留输入内容，可重试或稍后再试；不会伪造回答。'}
                    {displayError.code !== 'SIMULATED_ERROR' && `（${displayError.message}）`}
                  </AlertDescription>
                  <AlertAction>
                    <Button size="sm" variant="outline" onClick={() => void retryLast()}>
                      重试
                    </Button>
                    {displayError.code === 'NO_AI_CONFIG' && (
                      <Button size="sm" onClick={() => navigate('/settings/ai')}>
                        去设置
                      </Button>
                    )}
                  </AlertAction>
                </Alert>
              )}

              {(interrupted || (stateMode === 'interrupted' && !store.sending)) && (
                <Alert>
                  <SquareIcon />
                  <AlertTitle>已中断 · 上次任务未完成</AlertTitle>
                  <AlertDescription>已保留已生成的内容；重新生成会再次调用模型并消耗用量。</AlertDescription>
                  <AlertAction>
                    <Button size="sm" variant="outline" onClick={() => void retryLast()}>
                      <RotateCcwIcon className="size-3.5" />
                      重新生成
                    </Button>
                  </AlertAction>
                </Alert>
              )}

              {store.actions.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <WrenchIcon className="size-3.5" />
                    待确认动作 / 执行结果
                  </div>
                  {store.actions.map((action) => (
                    <ActionCard
                      key={action.id}
                      action={action}
                      busy={actionBusy === action.id}
                      onDecision={handleDecision}
                      onRetry={handleRetryAction}
                    />
                  ))}
                </div>
              )}

              {store.insights.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <SparklesIcon className="size-3.5" />
                    建议与洞察
                  </div>
                  {store.insights.map((insight) => (
                    <InsightCard
                      key={insight.id}
                      insight={insight}
                      busy={insightBusy?.startsWith(`${insight.id}:`) === true}
                      onAction={handleInsightAction}
                      onOpenCitation={openCitation}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="border-t bg-card/60 px-4 py-3">
          <div className="mx-auto max-w-3xl space-y-2">
            {store.citedMessageIds.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 rounded-md border bg-background px-2 py-1.5">
                <span className="text-[11px] text-muted-foreground">将引用：</span>
                {store.citedMessageIds.map((id) => {
                  const card = store.citedCards[id]
                  return (
                    <Badge key={id} variant="secondary" className="max-w-[240px] gap-1">
                      <button
                        type="button"
                        disabled={!card}
                        title={card ? `${card.from} · ${card.subject}` : '引用邮件不可用'}
                        onClick={() => card && navigate(`/mail?mail=${id}`)}
                        className="max-w-[180px] truncate"
                      >
                        {card ? card.subject : card === null ? '邮件不可用' : id}
                      </button>
                      <button type="button" aria-label="移除引用" onClick={() => store.removeCited(id)}>
                        ×
                      </button>
                    </Badge>
                  )
                })}
              </div>
            )}
            <Textarea
              value={store.inputDraft}
              onChange={(event) => store.setInputDraft(event.target.value)}
              placeholder={pageNoAi ? '未配置可用 AI 服务，请先前往设置配置' : '问 Agent 任何关于当前范围邮件的问题… Enter 发送，Shift+Enter 换行'}
              disabled={pageNoAi}
              rows={3}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  void handleSend()
                }
              }}
            />
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Switch checked={thinkingEnabled} onCheckedChange={setThinkingEnabled} />
                深度思考
              </label>
              <Select value={depth} onValueChange={setDepth}>
                <SelectTrigger size="sm" className="h-8 w-[92px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {DEPTH_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.value}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <div className="ml-auto flex items-center gap-2">
                {store.sending ? (
                  <Button variant="outline" onClick={() => void handleStop()}>
                    <SquareIcon className="size-3.5" />
                    停止
                  </Button>
                ) : (
                  <Button disabled={pageNoAi || !store.inputDraft.trim()} onClick={() => void handleSend()}>
                    <SendIcon className="size-3.5" />
                    发送
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      <aside className="flex w-80 shrink-0 flex-col border-l">
        <Tabs value={rightTab} onValueChange={setRightTab} className="flex min-h-0 flex-1 flex-col gap-0">
          <div className="border-b px-3 py-2.5">
            <TabsList className="w-full">
              <TabsTrigger value="references">引用 {references.length}</TabsTrigger>
              <TabsTrigger value="actions">动作 {store.actions.length}</TabsTrigger>
              <TabsTrigger value="outputs">产物 {store.reports.length + (draftPreview ? 1 : 0)}</TabsTrigger>
            </TabsList>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            <TabsContent value="references" className="mt-0 space-y-2">
              {references.length === 0 && (
                <p className="py-8 text-center text-xs text-muted-foreground">本轮对话暂无引用邮件</p>
              )}
              {references.map((citation) => (
                <button
                  key={citation.messageId}
                  type="button"
                  disabled={citation.missing}
                  onClick={() => openCitation(citation)}
                  className={cn(
                    'w-full rounded-md border bg-card p-2.5 text-left text-xs',
                    citation.missing ? 'cursor-not-allowed opacity-60' : 'hover:bg-accent',
                  )}
                >
                  <span className="flex items-center gap-1.5">
                    <Badge variant="outline" className="h-5 px-1.5 text-[10px]">[{citation.n}]</Badge>
                    <span className={cn('truncate font-medium', citation.missing && 'line-through')}>{citation.subject}</span>
                  </span>
                  <span className="mt-1 block truncate text-[11px] text-muted-foreground">
                    {citation.from} · {formatDateTime(citation.sentAt)}
                    {citation.missing ? ' · 原邮件已删除' : ''}
                  </span>
                </button>
              ))}
            </TabsContent>
            <TabsContent value="actions" className="mt-0 space-y-2">
              {store.actions.length === 0 && (
                <p className="py-8 text-center text-xs text-muted-foreground">暂无动作，写操作会先生成确认卡片</p>
              )}
              {store.actions.map((action) => (
                <div key={action.id} className="rounded-md border bg-card p-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{actionTypeLabel(action)}</span>
                    <Badge variant="secondary">{actionStatusLabel(action.status)}</Badge>
                  </div>
                  <p className="mt-1 text-[11px] text-muted-foreground">影响 {action.affectedCount} 封邮件</p>
                </div>
              ))}
            </TabsContent>
            <TabsContent value="outputs" className="mt-0 space-y-2">
              {draftPreview && (
                <div className="rounded-md border bg-card p-2.5 text-xs">
                  <div className="flex items-center gap-1.5 font-medium">
                    <FilePenIcon className="size-3.5 text-primary" />
                    回复草稿预览
                  </div>
                  <p className="mt-1 text-[11px] text-muted-foreground">主题：{draftPreview.subject}</p>
                  <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-[11px]">{draftPreview.bodyText}</p>
                  <Button size="sm" variant="outline" className="mt-2" onClick={() => navigate('/compose?mode=reply&ai=1')}>
                    去撰写页打开
                  </Button>
                </div>
              )}
              {store.reports.map((report) => (
                <button
                  key={report.id}
                  type="button"
                  onClick={() => navigate(`/reports/${report.id}`)}
                  className="flex w-full items-center gap-2 rounded-md border bg-card p-2.5 text-left text-xs hover:bg-accent"
                >
                  <FileBarChart2Icon className="size-4 shrink-0 text-primary" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{report.title}</span>
                    <span className="block text-[11px] text-muted-foreground">
                      {report.typeLabel} · {formatDateTime(report.createdAt)}
                    </span>
                  </span>
                  <ArrowUpRightIcon className="size-3.5 text-muted-foreground" />
                </button>
              ))}
              {store.reports.length === 0 && !draftPreview && (
                <p className="py-8 text-center text-xs text-muted-foreground">暂无产物，可让 Agent 生成日报、周报或报告</p>
              )}
            </TabsContent>
          </div>
        </Tabs>
        <div className="border-t p-3">
          <div className="rounded-lg border bg-card p-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-medium">本轮用量</span>
              <span className="text-muted-foreground">{usageTotal > 0 ? `${usageTotal.toLocaleString()} tokens` : '暂无'}</span>
            </div>
            <Progress value={usagePercent} className="mt-2 h-1.5" />
            <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
              <span>{usage?.providerName ?? '未记录'} · {usage?.model ?? modelLabel}</span>
              <span>{usagePercent}%</span>
            </div>
            {usage && (
              <div className="mt-1 flex flex-wrap gap-2 text-[10px] text-muted-foreground">
                <span>输入 {usage.tokensIn}</span>
                <span>输出 {usage.tokensOut}</span>
                <span>思考 {usage.reasoningTokens ?? 0}</span>
              </div>
            )}
          </div>
        </div>
      </aside>

      <ContextScopeDialog
        open={scopeOpen}
        onOpenChange={setScopeOpen}
        mode="live"
        value={activeScope}
        accounts={accounts.map((account) => ({
          id: account.id,
          name: account.displayName ?? account.email,
          email: account.email,
        }))}
        folders={folders.map((folder) => ({
          id: folder.id,
          accountId: folder.accountId,
          name: folder.name,
          role: folder.role,
          totalCount: folder.totalCount,
        }))}
        selectedMessageIds={store.citedMessageIds}
        onSave={handleScopeSave}
      />
    </div>
  )
}
