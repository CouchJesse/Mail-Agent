import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowUpRightIcon,
  ChevronDownIcon,
  ClockIcon,
  FileSearchIcon,
  MessageSquareIcon,
  PaperclipIcon,
  PlusIcon,
  SaveIcon,
  SearchIcon,
  SearchXIcon,
  ServerIcon,
  SparklesIcon,
  StarIcon,
  WandSparklesIcon,
  XIcon,
} from 'lucide-react'
import { toast } from 'sonner'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Collapsible, CollapsibleContent } from '@/components/ui/collapsible'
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
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { MailHtmlView } from '@/components/mail/MailHtmlView'
import { FileIconBadge, LabelChip } from '@/components/shared/bits'
import { isMockEnabled } from '@/lib/env'
import { invoke } from '@/lib/ipc'
import { buildSearchRequest, buildSidebarLabels, hitReasonLabels, splitHighlight } from '@/lib/mailView'
import {
  DEGRADED_SEMANTIC_MESSAGE,
  initialSemanticEnabled,
  resolveSemanticView,
} from '@/lib/searchView'
import { emails, type Email } from '@/lib/mock-data'
import { prototypeMock } from '@/lib/prototypeMock'
import { mapMessageDto, useMailStore } from '@/stores/mailStore'
import type { SearchItem, SearchResult } from '../../shared/ipcContracts'
import { cn } from '@/lib/utils'

function Highlight({ text, q }: { text: string; q: string }) {
  const segments = splitHighlight(text, q)
  if (segments.length === 0) return <>{text}</>
  return (
    <>
      {segments.map((segment, index) =>
        segment.match ? (
          <mark key={index} className="rounded bg-warning/30 px-0.5 text-foreground">
            {segment.text}
          </mark>
        ) : (
          <span key={index}>{segment.text}</span>
        )
      )}
    </>
  )
}

interface DisplayResult {
  email: Email
  matchedIn: SearchItem['matchedIn']
}

export function SearchPage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const initialQ = params.get('q') ?? (isMockEnabled ? '报价' : '')
  const modeParam = params.get('mode') ?? 'local'
  const noResults = params.get('empty') === '1'

  const [query, setQuery] = useState(initialQ)
  const [debouncedQuery, setDebouncedQuery] = useState(initialQ)
  const [selectedDetail, setSelectedDetail] = useState<Email | null>(null)
  const [scope, setScope] = useState<'local' | 'server'>(modeParam === 'server' ? 'server' : 'local')
  const [semantic, setSemantic] = useState(() =>
    initialSemanticEnabled(params.get('semantic'), isMockEnabled),
  )
  const [advancedOpen, setAdvancedOpen] = useState(params.get('advanced') === '1')
  const [accountFilter, setAccountFilter] = useState('all')
  const [folderFilter, setFolderFilter] = useState('all')
  const [timeFilter, setTimeFilter] = useState('30d')
  const [labelFilter, setLabelFilter] = useState('all')
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [attachmentOnly, setAttachmentOnly] = useState(false)
  const [starredOnly, setStarredOnly] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>('m1')
  const [semanticOpen, setSemanticOpen] = useState(false)
  const source = useMailStore((state) => state.source)
  const storeEmails = useMailStore((state) => state.emails)
  const storeLabels = useMailStore((state) => state.labels)
  const accounts = useMailStore((state) => state.accounts)
  const isMock = source === 'mock'
  const semanticActive = semantic
  const [liveItems, setLiveItems] = useState<SearchItem[]>([])
  const [liveLoading, setLiveLoading] = useState(false)
  const [liveTotal, setLiveTotal] = useState(0)
  const [indexStats, setIndexStats] = useState<{ indexed: number; total: number } | null>(null)

  // 搜索输入防抖：停止输入约 300ms 后再请求，避免每个按键都触发模型意图解析。
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query), 300)
    return () => window.clearTimeout(timer)
  }, [query])

  useEffect(() => {
    if (isMock) return
    let cancelled = false
    const timer = setTimeout(() => {
      void invoke('app:storage:stats', {}).then((res) => {
        if (cancelled || !res.ok) return
        setIndexStats({ indexed: res.indexedCount, total: res.messageCount })
      })
    }, 0)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [isMock])
  const [liveElapsed, setLiveElapsed] = useState<number | null>(null)
  const [liveError, setLiveError] = useState<string | null>(null)
  const [liveMeta, setLiveMeta] = useState<
    Pick<
      SearchResult,
      | 'fallback'
      | 'fallbackReason'
      | 'hint'
      | 'intent'
      | 'cacheHit'
      | 'mode'
      | 'candidatesConsidered'
      | 'rerankApplied'
    > | null
  >(null)
  const requestSeq = useRef(0)

  const baseEmails = storeEmails.length > 0 ? storeEmails : emails

  const mockResults = useMemo(() => {
    if (noResults) return []
    const q = query.trim().toLowerCase()
    return baseEmails.filter((email) => {
      if (accountFilter !== 'all' && email.accountId !== accountFilter) return false
      if (folderFilter !== 'all' && email.folderId !== folderFilter) return false
      if (labelFilter !== 'all' && !email.labels.some((l) => l.name === labelFilter)) return false
      if (unreadOnly && !email.unread) return false
      if (attachmentOnly && email.attachments.length === 0) return false
      if (starredOnly && !email.starred) return false
      if (!q) return true
      const haystack = [
        email.subject,
        email.snippet,
        email.from.name,
        email.from.email,
        ...email.body,
        ...email.attachments.map((a) => a.name),
        ...(email.summary
          ? [email.summary.conclusion, ...email.summary.points.map((p) => p.text)]
          : []),
      ]
        .join(' ')
        .toLowerCase()
      return haystack.includes(q)
    })
  }, [
    query,
    noResults,
    baseEmails,
    accountFilter,
    folderFilter,
    labelFilter,
    unreadOnly,
    attachmentOnly,
    starredOnly,
  ])

  useEffect(() => {
    if (source !== 'live') return
    const q = debouncedQuery.trim()
    if (!q) {
      setLiveItems([])
      setLiveTotal(0)
      setLiveElapsed(null)
      setLiveError(null)
      setLiveMeta(null)
      return
    }
    const seq = ++requestSeq.current
    setLiveLoading(true)
    const started = performance.now()
    const filters = {
      query: q,
      accountFilter,
      folderFilter,
      timeFilter,
      labelFilter,
      unreadOnly,
      attachmentOnly,
      starredOnly,
    }
    void (async () => {
      try {
        let res = await invoke(
          'search:query',
          buildSearchRequest({ ...filters, semantic }),
        )
        if (requestSeq.current !== seq) return
        if (!res.ok && semantic) {
          const fallbackRes = await invoke(
            'search:query',
            buildSearchRequest({ ...filters, semantic: false }),
          )
          if (requestSeq.current !== seq) return
          if (fallbackRes.ok) {
            setLiveItems(fallbackRes.items)
            setLiveTotal(fallbackRes.total)
            setLiveError(null)
            setLiveMeta({
              fallback: true,
              fallbackReason: 'ai_failed',
              hint: res.message ?? DEGRADED_SEMANTIC_MESSAGE,
              intent: null,
              cacheHit: false,
              mode: 'keyword',
              rerankApplied: false,
            })
            return
          }
          res = fallbackRes
        }
        if (res.ok) {
          setLiveItems(res.items)
          setLiveTotal(res.total)
          setLiveError(null)
          setLiveMeta({
            fallback: res.fallback,
            fallbackReason: res.fallbackReason ?? undefined,
            hint: res.hint ?? undefined,
            intent: res.intent ?? null,
            cacheHit: res.cacheHit ?? false,
            mode: res.mode ?? (semantic ? 'semantic' : 'keyword'),
            candidatesConsidered: res.candidatesConsidered,
            rerankApplied: res.rerankApplied ?? false,
          })
        } else {
          setLiveItems([])
          setLiveTotal(0)
          setLiveError(res.message ?? '搜索失败')
          setLiveMeta(null)
        }
      } catch {
        if (requestSeq.current === seq) {
          try {
            if (semantic) {
              const fallbackRes = await invoke(
                'search:query',
                buildSearchRequest({ ...filters, semantic: false }),
              )
              if (requestSeq.current === seq && fallbackRes.ok) {
                setLiveItems(fallbackRes.items)
                setLiveTotal(fallbackRes.total)
                setLiveError(null)
                setLiveMeta({
                  fallback: true,
                  fallbackReason: 'ai_failed',
                  hint: DEGRADED_SEMANTIC_MESSAGE,
                  intent: null,
                  cacheHit: false,
                  mode: 'keyword',
                  rerankApplied: false,
                })
                return
              }
            }
          } catch {
            /* 关键词回退也失败时沿用下方错误状态 */
          }
          if (requestSeq.current === seq) {
            setLiveItems([])
            setLiveTotal(0)
            setLiveError('无法连接本地搜索服务')
            setLiveMeta(null)
          }
        }
      } finally {
        if (requestSeq.current === seq) {
          setLiveLoading(false)
          setLiveElapsed(Math.round(performance.now() - started))
        }
      }
    })()
  }, [
    source,
    debouncedQuery,
    semantic,
    accountFilter,
    folderFilter,
    timeFilter,
    labelFilter,
    unreadOnly,
    attachmentOnly,
    starredOnly,
  ])

  const results: DisplayResult[] = useMemo(() => {
    if (isMock) {
      const q = query.trim().toLowerCase()
      return mockResults.map((email) => {
        const matchedIn: SearchItem['matchedIn'] = []
        if (q && email.subject.toLowerCase().includes(q)) matchedIn.push('subject')
        if (
          q &&
          (email.body.join(' ').toLowerCase().includes(q) ||
            email.snippet.toLowerCase().includes(q))
        ) {
          matchedIn.push('body_text')
        }
        if (q && email.attachments.some((a) => a.name.toLowerCase().includes(q))) {
          matchedIn.push('attachment_names')
        }
        return { email, matchedIn }
      })
    }
    return liveItems.map((item) => {
      const cached = storeEmails.find((email) => email.id === item.id)
      const email: Email =
        cached ?? {
          id: item.id,
          accountId: 'live',
          folderId: 'inbox',
          threadId: item.id,
          from: { name: '本地邮件', email: '' },
          to: '我',
          subject: item.subject,
          snippet: item.snippet,
          body: [item.snippet],
          time: '',
          timeFull: '',
          unread: false,
          starred: false,
          important: 'medium',
          labels: [],
          attachments: [],
          threadCount: 1,
        }
      return { email, matchedIn: item.matchedIn }
    })
  }, [isMock, mockResults, liveItems, storeEmails, query])

  const selected =
    (selectedDetail?.id === selectedId ? selectedDetail : null) ??
    results.find((result) => result.email.id === selectedId)?.email ??
    results[0]?.email ??
    null

  // 结果不在当前邮件列表缓存时，按 id 拉取完整邮件（发件人/时间/正文/附件），避免预览只剩 snippet。
  useEffect(() => {
    if (isMock || !selectedId) {
      setSelectedDetail(null)
      return
    }
    if (storeEmails.some((email) => email.id === selectedId)) {
      setSelectedDetail(null)
      return
    }
    let cancelled = false
    setSelectedDetail(null)
    void invoke('mail:getThread', { messageId: selectedId })
      .then((res) => {
        if (cancelled || !res.ok) return
        const dto = res.messages.find((item) => item.id === selectedId)
        if (dto) setSelectedDetail(mapMessageDto(dto))
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [isMock, selectedId, storeEmails])

  const previewHtml = useMemo(() => {
    if (!selected) return ''
    if (selected.bodyHtml) return selected.bodyHtml
    return selected.body
      .map((paragraph) =>
        paragraph.trim().startsWith('<ul') ? paragraph : `<p>${paragraph}</p>`
      )
      .join('')
  }, [selected])

  const labelOptions = useMemo(
    () => buildSidebarLabels(storeLabels, storeEmails),
    [storeLabels, storeEmails]
  )

  function changeScope(next: 'local' | 'server') {
    if (next === 'server' && !isMock) {
      toast.info('服务端搜索将在后续版本提供')
      return
    }
    setScope(next)
  }

  function toggleAdvanced() {
    if (!isMock) {
      toast.info('高级搜索构造器将在后续版本提供')
      return
    }
    setAdvancedOpen((v) => !v)
  }

  function changeSemantic(checked: boolean) {
    setSemantic(checked)
  }

  function resetFilters() {
    setAccountFilter('all')
    setFolderFilter('all')
    setTimeFilter('30d')
    setLabelFilter('all')
    setUnreadOnly(false)
    setAttachmentOnly(false)
    setStarredOnly(false)
  }

  function hitReasons(email: Email) {
    const q = query.trim().toLowerCase()
    if (!q) return []
    const reasons: string[] = []
    if (email.subject.toLowerCase().includes(q)) reasons.push('主题')
    if (email.body.join(' ').toLowerCase().includes(q) || email.snippet.toLowerCase().includes(q)) reasons.push('正文')
    if (email.summary?.conclusion.toLowerCase().includes(q)) reasons.push('AI 摘要')
    if (email.attachments.some((a) => a.name.toLowerCase().includes(q))) reasons.push('附件名')
    if (email.attachments.some((a) => a.parsed === 'parsed')) reasons.push('附件文本')
    if (email.labels.some((l) => l.name.includes(q))) reasons.push('标签')
    return [...new Set(reasons)].slice(0, 3)
  }

  const liveSemanticView =
    !isMock && semanticActive && query.trim().length > 0
      ? resolveSemanticView({
          semantic: true,
          loading: liveLoading,
          error: liveError,
          result:
            liveLoading || !liveMeta
              ? null
              : { ...liveMeta, items: liveItems },
        })
      : null

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex shrink-0 flex-col gap-2 border-b bg-card px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <InputGroup className="h-9 min-w-64 flex-1">
            <InputGroupAddon>
              <SearchIcon />
            </InputGroupAddon>
            <InputGroupInput
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索邮件，或输入自然语言（如：上周客户发来提到账期的邮件和附件）"
              aria-label="搜索邮件"
            />
            {query && (
              <InputGroupAddon align="inline-end">
                <button
                  type="button"
                  aria-label="清空搜索"
                  onClick={() => setQuery('')}
                >
                  <XIcon className="size-3.5" />
                </button>
              </InputGroupAddon>
            )}
          </InputGroup>
          <Select value={scope} onValueChange={(v) => changeScope(v as 'local' | 'server')}>
            <SelectTrigger className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="local">仅本地</SelectItem>
                <SelectItem value="server">本地优先 + 服务器</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
          <Button variant="outline" size="sm" onClick={() => changeScope('server')}>
            <ServerIcon data-icon="inline-start" />
            搜索服务器
          </Button>
          <label className="flex items-center gap-1.5 text-xs">
            <SparklesIcon className="size-3.5 text-primary" />
            语义
            <Switch
              checked={semanticActive}
              onCheckedChange={changeSemantic}
              aria-label="语义搜索开关"
            />
          </label>
          <Button
            variant={advancedOpen && isMock ? 'secondary' : 'outline'}
            size="sm"
            onClick={toggleAdvanced}
          >
            高级
            <ChevronDownIcon data-icon="inline-end" />
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">筛选</span>
          <Select value={accountFilter} onValueChange={setAccountFilter}>
            <SelectTrigger size="sm" className="w-28 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="all">全部账号</SelectItem>
                {isMock ? (
                  <>
                    <SelectItem value="work">工作邮箱</SelectItem>
                    <SelectItem value="sales">客户邮箱</SelectItem>
                    <SelectItem value="personal">个人邮箱</SelectItem>
                  </>
                ) : (
                  accounts.map((account) => (
                    <SelectItem key={account.id} value={account.id}>
                      {account.name}
                    </SelectItem>
                  ))
                )}
              </SelectGroup>
            </SelectContent>
          </Select>
          <Select value={folderFilter} onValueChange={setFolderFilter}>
            <SelectTrigger size="sm" className="w-28 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="all">全部文件夹</SelectItem>
                <SelectItem value="inbox">收件箱</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
          <Select value={timeFilter} onValueChange={setTimeFilter}>
            <SelectTrigger size="sm" className="w-28 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="7d">近 7 天</SelectItem>
                <SelectItem value="30d">近 30 天</SelectItem>
                <SelectItem value="90d">近 90 天</SelectItem>
                <SelectItem value="all">不限时间</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
          <Select value={labelFilter} onValueChange={setLabelFilter}>
            <SelectTrigger size="sm" className="w-28 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="all">全部标签</SelectItem>
                {isMock ? (
                  prototypeMock.searchLabelValues.map((labelValue) => (
                    <SelectItem key={labelValue} value={labelValue}>
                      {labelValue}
                    </SelectItem>
                  ))
                ) : (
                  labelOptions.map((label) => (
                    <SelectItem key={label.id} value={label.name}>
                      {label.name}
                    </SelectItem>
                  ))
                )}
              </SelectGroup>
            </SelectContent>
          </Select>
          <label className="flex items-center gap-1 text-xs">
            <Checkbox checked={unreadOnly} onCheckedChange={(v) => setUnreadOnly(v === true)} />
            未读
          </label>
          <label className="flex items-center gap-1 text-xs">
            <Checkbox
              checked={attachmentOnly}
              onCheckedChange={(v) => setAttachmentOnly(v === true)}
            />
            有附件
          </label>
          <label className="flex items-center gap-1 text-xs">
            <Checkbox checked={starredOnly} onCheckedChange={(v) => setStarredOnly(v === true)} />
            星标
          </label>
          <Button variant="ghost" size="xs" onClick={resetFilters}>
            重置筛选
          </Button>
        </div>

        <Collapsible open={advancedOpen && isMock} onOpenChange={setAdvancedOpen}>
          <CollapsibleContent>
            <Card size="sm" className="mt-1 gap-3 py-3">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-xs">
                  高级搜索条件构造器
                  <Badge variant="outline" className="text-[10px]">
                    与搜索语法共用执行器
                  </Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                {prototypeMock.searchAdvancedRows.map((row, i) => (
                  <div key={i} className="flex flex-wrap items-center gap-1.5">
                    <ToggleGroup type="single" value="all" variant="outline" size="sm" className="shrink-0">
                      <ToggleGroupItem value="all" className="px-2 text-[11px]">
                        全部满足
                      </ToggleGroupItem>
                      <ToggleGroupItem value="any" className="px-2 text-[11px]">
                        任一满足
                      </ToggleGroupItem>
                    </ToggleGroup>
                    <Select value={row.field}>
                      <SelectTrigger size="sm" className="w-28 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {['发件人', '收件人', '主题', '正文', '时间范围', '大小', '附件', '文件夹', '标签', '星标', '未读', '是否含附件'].map((f) => (
                            <SelectItem key={f} value={f}>
                              {f}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                    <Select value={row.op}>
                      <SelectTrigger size="sm" className="w-24 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {['包含', '不包含', '等于', '开头是', '结尾是', '晚于', '早于', '是'].map((o) => (
                            <SelectItem key={o} value={o}>
                              {o}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                    <Input
                      defaultValue={row.value}
                      placeholder="条件值"
                      className="h-7 w-44 text-xs"
                    />
                  </div>
                ))}
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="ghost" size="xs" onClick={() => toast.info('已添加一行搜索条件')}>
                    <PlusIcon data-icon="inline-start" />
                    添加条件
                  </Button>
                  <Separator orientation="vertical" className="h-4" />
                  <span className="text-[11px] text-muted-foreground">支持语法：</span>
                  {['from:', 'to:', 'subject:', 'has:attachment', 'after:', 'is:unread', 'label:'].map((token) => (
                    <code key={token} className="rounded bg-muted px-1 py-0.5 font-mono text-[10px]">
                      {token}
                    </code>
                  ))}
                </div>
              </CardContent>
            </Card>
          </CollapsibleContent>
        </Collapsible>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-muted-foreground">常用搜索</span>
          {prototypeMock.savedSearches.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => {
                setQuery(s.q)
                toast.info(`已应用常用搜索「${s.name}」`)
              }}
              className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] transition-colors hover:bg-muted"
            >
              <SaveIcon className="size-3 text-muted-foreground" />
              {s.name}
            </button>
          ))}
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          {isMock && scope === 'server' && (
            <Card size="sm" className="mx-3 mt-3 gap-2 py-2.5">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-xs">
                  <ServerIcon className="size-3.5 text-info" />
                  服务端搜索（IMAP UID SEARCH / Graph）
                  <Badge variant="secondary" className="ml-auto text-[10px]">
                    最多返回最近 1000 封
                  </Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>工作邮箱：已检索 620 / 1000 封</span>
                  <span>客户邮箱：排队中</span>
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => {
                      setScope('local')
                      toast.info('已取消服务端搜索')
                    }}
                  >
                    取消
                  </Button>
                </div>
                <Progress value={62} className="h-1.5" />
                <p className="text-[10px] text-muted-foreground">
                  离线账号将跳过并标注；服务端不支持中文编码搜索时降级为发件人与主题英文关键词。
                </p>
              </CardContent>
            </Card>
          )}

          {semanticActive && isMock && (
            <Alert className="mx-3 mt-3">
              <SparklesIcon />
              <AlertTitle className="flex flex-wrap items-center gap-2">
                语义结果 · 已理解意图
                <Badge variant="secondary" className="text-[10px]">
                  时间：{prototypeMock.searchSemantic.time}
                </Badge>
                <Badge variant="secondary" className="text-[10px]">
                  人物：{prototypeMock.searchSemantic.people}
                </Badge>
                <Badge variant="secondary" className="text-[10px]">
                  附件：{prototypeMock.searchSemantic.attachments}
                </Badge>
                <button
                  type="button"
                  className="text-[11px] font-normal text-primary underline-offset-2 hover:underline"
                  onClick={() => setSemanticOpen((v) => !v)}
                >
                  {semanticOpen ? '收起解析详情' : '展开解析详情'}
                </button>
              </AlertTitle>
              <AlertDescription>
                {semanticOpen
                  ? '模型仅负责意图解析、同义扩展与结果重排；候选集来自本地全文索引、AI 摘要与附件文本，按 BM25 与字段权重排序，最多展示前 50 封。'
                  : '先展示关键词结果，语义结果返回后替换并标注命中原因。模型未配置或解析失败时自动回退关键词检索。'}
              </AlertDescription>
            </Alert>
          )}

          {liveSemanticView && (
            <Alert className="mx-3 mt-3">
              <SparklesIcon />
              <AlertTitle className="flex flex-wrap items-center gap-2">
                {liveSemanticView.headline}
                {liveSemanticView.cacheHit && !liveSemanticView.fallback && (
                  <Badge variant="secondary" className="text-[10px]">
                    缓存命中
                  </Badge>
                )}
                {liveSemanticView.tags.map((tag) => (
                  <Badge
                    key={`${tag.kind}-${tag.label}`}
                    variant="secondary"
                    className="text-[10px]"
                  >
                    {tag.label}
                  </Badge>
                ))}
                {!liveSemanticView.fallback && liveSemanticView.intent && (
                  <button
                    type="button"
                    className="text-[11px] font-normal text-primary underline-offset-2 hover:underline"
                    onClick={() => setSemanticOpen((v) => !v)}
                  >
                    {semanticOpen ? '收起解析详情' : '展开解析详情'}
                  </button>
                )}
              </AlertTitle>
              <AlertDescription>
                {liveSemanticView.fallback ? (
                  <span>{liveSemanticView.hint ?? DEGRADED_SEMANTIC_MESSAGE}</span>
                ) : liveSemanticView.loading ? (
                  '正在解析查询意图，本地关键词结果将先展示，语义结果返回后更新。'
                ) : semanticOpen ? (
                  <span className="flex flex-col gap-1">
                    <span>{liveSemanticView.sortExplanation}</span>
                    {liveSemanticView.details.length > 0 && (
                      <span>{liveSemanticView.details.join('；')}</span>
                    )}
                    <span className="text-[11px] text-muted-foreground">
                      命中原因见每条结果下方标签；解析结果来自所配置的模型服务。
                    </span>
                  </span>
                ) : (
                  '先展示关键词结果，语义结果返回后替换并标注命中原因。模型未配置或解析失败时自动回退关键词检索。'
                )}
              </AlertDescription>
            </Alert>
          )}

          <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 py-2.5 text-xs text-muted-foreground">
            <span>
              共{' '}
              <strong className="text-foreground">
                {isMock ? results.length : liveTotal}
              </strong>{' '}
              封结果（{new Set(results.map((r) => r.email.threadId)).size} 个会话）· 用时{' '}
              {isMock ? 86 : (liveElapsed ?? 0)}ms
            </span>
            {isMock
              ? semanticActive && <span>· 语义结果</span>
              : semanticActive &&
                liveMeta && (
                  <span>
                    ·{' '}
                    {liveMeta.fallback
                      ? '关键词回退结果'
                      : liveMeta.cacheHit
                        ? '语义结果（缓存命中）'
                        : '语义结果'}
                  </span>
                )}
            {!isMock && liveLoading && <span>· 正在搜索…</span>}
            {!isMock && liveError && <span className="text-destructive">· {liveError}</span>}
            <span className="flex-1" />
            {isMock && (
              <Button
                variant="outline"
                size="xs"
                onClick={() => toast.success('已保存为常用搜索「报价 确认」')}
              >
                <SaveIcon data-icon="inline-start" />
                保存为常用搜索
              </Button>
            )}
          </div>

          <div className="app-scroll min-h-0 flex-1 overflow-y-auto border-t">
            {results.length === 0 ? (
              <div className="flex h-full items-center justify-center p-6">
                <Empty className="max-w-md">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <SearchXIcon />
                    </EmptyMedia>
                    <EmptyTitle>没有找到匹配的邮件</EmptyTitle>
                    <EmptyDescription>
                      可以尝试放宽筛选条件、换一个关键词，或开启「搜索服务器」检索本地索引未覆盖的邮件。
                    </EmptyDescription>
                  </EmptyHeader>
                  <EmptyContent>
                    <div className="flex flex-wrap justify-center gap-2">
                      <Button variant="outline" size="sm" onClick={resetFilters}>
                        重置筛选
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => changeScope('server')}>
                        <ServerIcon data-icon="inline-start" />
                        搜索服务器
                      </Button>
                    </div>
                  </EmptyContent>
                </Empty>
              </div>
            ) : (
              results.map((result) => {
                const email = result.email
                const active = selected?.id === email.id
                const reasons = isMock ? hitReasons(email) : hitReasonLabels(result.matchedIn)
                return (
                  <div
                    key={email.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedId(email.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') setSelectedId(email.id)
                    }}
                    className={cn(
                      'flex cursor-pointer gap-3 border-b px-4 py-3 transition-colors',
                      active ? 'bg-accent/60' : 'hover:bg-muted/40'
                    )}
                  >
                    <button
                      type="button"
                      aria-label="星标"
                      onClick={(e) => e.stopPropagation()}
                      className="mt-0.5 text-muted-foreground hover:text-warning"
                    >
                      <StarIcon
                        className={cn('size-4', email.starred && 'fill-warning text-warning')}
                      />
                    </button>
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span
                          className={cn(
                            'truncate text-[13px]',
                            email.unread ? 'font-semibold' : 'font-medium'
                          )}
                        >
                          {email.from.name}{' '}
                          <span className="text-[11px] font-normal text-muted-foreground">
                            &lt;{email.from.email}&gt;
                          </span>
                        </span>
                        <span className="shrink-0 text-[11px] text-muted-foreground">
                          {email.time}
                        </span>
                      </div>
                      <p className="truncate text-sm">
                        <Highlight text={email.subject} q={query} />
                      </p>
                      <p className="line-clamp-2 text-xs text-muted-foreground">
                        <span className="mr-1 text-[10px] text-muted-foreground">命中摘要</span>
                        <Highlight text={email.snippet} q={query} />
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {reasons.map((reason) => (
                          <Badge key={reason} variant="secondary" className="text-[10px]">
                            命中：{reason}
                          </Badge>
                        ))}
                        {email.attachments.length > 0 && (
                          <Badge variant="outline" className="gap-1 text-[10px]">
                            <PaperclipIcon className="size-2.5" />
                            {email.attachments[0].name}
                          </Badge>
                        )}
                        {email.labels.map((label) => (
                          <LabelChip key={label.name} label={label} className="py-0.5" />
                        ))}
                      </div>
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </div>

        <aside className="hidden w-[380px] shrink-0 flex-col border-l bg-card lg:flex">
          {selected ? (
            <>
              <div className="flex shrink-0 items-start justify-between gap-2 border-b px-4 py-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="text-sm font-semibold leading-snug">{selected.subject}</p>
                  <p className="text-xs text-muted-foreground">
                    {selected.from.name} &lt;{selected.from.email}&gt; · {selected.timeFull}
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {selected.labels.map((l) => (
                      <LabelChip key={l.name} label={l} showSource />
                    ))}
                  </div>
                </div>
                <Button variant="ghost" size="icon-sm" aria-label="关闭预览" onClick={() => setSelectedId(null)}>
                  <XIcon />
                </Button>
              </div>
              <div className="app-scroll min-h-0 flex-1 overflow-y-auto p-4">
                <MailHtmlView
                  html={previewHtml}
                  allowRemote={false}
                  className="mail-body text-sm leading-7"
                  onMailto={(address) => navigate(`/compose?to=${encodeURIComponent(address)}`)}
                />
                {selected.attachments.length > 0 && (
                  <div className="mt-4 flex flex-col gap-1.5">
                    <p className="text-xs font-medium text-muted-foreground">附件与文本提取</p>
                    {selected.attachments.map((a) => (
                      <div key={a.id} className="flex items-center gap-2 rounded-lg border p-2">
                        <FileIconBadge kind={a.kind} />
                        <div className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate text-xs font-medium">{a.name}</span>
                          <span className="text-[10px] text-muted-foreground">
                            {a.size} · {a.parsed === 'parsed' ? '已提取文本' : '未解析'}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-t p-3">
                <Button size="sm" onClick={() => navigate(`/mail?mail=${selected.id}`)}>
                  在邮件中打开
                  <ArrowUpRightIcon data-icon="inline-end" />
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => navigate(`/agent?cite=${selected.id}`)}
                >
                  <MessageSquareIcon data-icon="inline-start" />
                  问 Agent
                </Button>
                {isMock && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => toast.success('已生成摘要并缓存')}
                  >
                    <WandSparklesIcon data-icon="inline-start" />
                    生成摘要
                  </Button>
                )}
              </div>
            </>
          ) : (
            <div className="flex h-full items-center justify-center p-6">
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <FileSearchIcon />
                  </EmptyMedia>
                  <EmptyTitle>选择一条结果预览</EmptyTitle>
                  <EmptyDescription>
                    支持查看正文、附件提取文本，并可直接发起摘要或交给 Agent 追问。
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            </div>
          )}
          <div className="flex shrink-0 items-center gap-2 border-t px-3 py-1.5 text-[10px] text-muted-foreground">
            <ClockIcon className="size-3" />
            索引状态：已覆盖 {indexStats ? indexStats.indexed.toLocaleString('zh-CN') : '—'} 封
            {indexStats ? ` / 共 ${indexStats.total.toLocaleString('zh-CN')} 封` : ''} ·
            正文未同步的信封邮件仅匹配主题与发件人
          </div>
        </aside>
      </div>
    </div>
  )
}
