import { useMemo, useState } from 'react'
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
import { FileIconBadge, LabelChip } from '@/components/shared/bits'
import { emails, type Email } from '@/lib/mock-data'
import { cn } from '@/lib/utils'

function Highlight({ text, q }: { text: string; q: string }) {
  const needle = q.trim()
  if (!needle) return <>{text}</>
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const parts = text.split(new RegExp(`(${escaped})`, 'gi'))
  return (
    <>
      {parts.map((part, index) =>
        part.toLowerCase() === needle.toLowerCase() ? (
          <mark key={index} className="rounded bg-warning/30 px-0.5 text-foreground">
            {part}
          </mark>
        ) : (
          <span key={index}>{part}</span>
        )
      )}
    </>
  )
}

const savedSearches = [
  { id: 's1', name: '王敏的报价邮件', q: '报价', tag: '客户' },
  { id: 's2', name: '本月未读账单', q: '账单', tag: '账单' },
  { id: 's3', name: '带附件的合同邮件', q: '合同', tag: '项目' },
]

export function SearchPage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const initialQ = params.get('q') ?? '报价'
  const modeParam = params.get('mode') ?? 'local'
  const semanticParam = params.get('semantic') !== '0'
  const noResults = params.get('empty') === '1'

  const [query, setQuery] = useState(initialQ)
  const [scope, setScope] = useState<'local' | 'server'>(modeParam === 'server' ? 'server' : 'local')
  const [semantic, setSemantic] = useState(semanticParam)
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

  const results = useMemo(() => {
    if (noResults) return []
    const q = query.trim().toLowerCase()
    return emails.filter((email) => {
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
    accountFilter,
    folderFilter,
    labelFilter,
    unreadOnly,
    attachmentOnly,
    starredOnly,
  ])

  const selected =
    results.find((e) => e.id === selectedId) ?? results[0] ?? null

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
              placeholder="搜索邮件，或输入自然语言（如：上周王敏发来提到账期的邮件和附件）"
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
          <Select value={scope} onValueChange={(v) => setScope(v as 'local' | 'server')}>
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
          <Button variant="outline" size="sm" onClick={() => setScope('server')}>
            <ServerIcon data-icon="inline-start" />
            搜索服务器
          </Button>
          <label className="flex items-center gap-1.5 text-xs">
            <SparklesIcon className="size-3.5 text-primary" />
            语义
            <Switch checked={semantic} onCheckedChange={setSemantic} aria-label="语义搜索开关" />
          </label>
          <Button
            variant={advancedOpen ? 'secondary' : 'outline'}
            size="sm"
            onClick={() => setAdvancedOpen((v) => !v)}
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
                <SelectItem value="work">工作邮箱</SelectItem>
                <SelectItem value="sales">客户邮箱</SelectItem>
                <SelectItem value="personal">个人邮箱</SelectItem>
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
                <SelectItem value="待处理">待处理</SelectItem>
                <SelectItem value="账单">账单</SelectItem>
                <SelectItem value="项目">项目</SelectItem>
                <SelectItem value="客户-王敏">客户-王敏</SelectItem>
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

        <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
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
                {[
                  { field: '发件人', op: '包含', value: 'wang@client.cn' },
                  { field: '时间范围', op: '晚于', value: '2026-12-15' },
                  { field: '是否含附件', op: '是', value: '' },
                ].map((row, i) => (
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
          {savedSearches.map((s) => (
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
          {scope === 'server' && (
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

          {semantic && (
            <Alert className="mx-3 mt-3">
              <SparklesIcon />
              <AlertTitle className="flex flex-wrap items-center gap-2">
                语义结果 · 已理解意图
                <Badge variant="secondary" className="text-[10px]">
                  时间：近 30 天
                </Badge>
                <Badge variant="secondary" className="text-[10px]">
                  人物：王敏（发件人 / 正文提及）
                </Badge>
                <Badge variant="secondary" className="text-[10px]">
                  附件：报价单 / 合同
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

          <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 py-2.5 text-xs text-muted-foreground">
            <span>
              共 <strong className="text-foreground">{results.length}</strong> 封结果（
              {new Set(results.map((r) => r.threadId)).size} 个会话）· 用时 86ms
            </span>
            {semantic && <span>· 语义结果</span>}
            <span className="flex-1" />
            <Button
              variant="outline"
              size="xs"
              onClick={() => toast.success('已保存为常用搜索「报价 确认」')}
            >
              <SaveIcon data-icon="inline-start" />
              保存为常用搜索
            </Button>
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
                      <Button variant="outline" size="sm" onClick={() => setScope('server')}>
                        <ServerIcon data-icon="inline-start" />
                        搜索服务器
                      </Button>
                    </div>
                  </EmptyContent>
                </Empty>
              </div>
            ) : (
              results.map((email) => {
                const active = selected?.id === email.id
                const reasons = hitReasons(email)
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
                <div
                  className="mail-body text-sm leading-7"
                  dangerouslySetInnerHTML={{
                    __html: selected.body
                      .map((p) => (p.trim().startsWith('<ul') ? p : `<p>${p}</p>`))
                      .join(''),
                  }}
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
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => toast.success('已生成摘要并缓存')}
                >
                  <WandSparklesIcon data-icon="inline-start" />
                  生成摘要
                </Button>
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
            索引状态：已覆盖 12,480 封 · 正文未同步的信封邮件仅匹配主题与发件人
          </div>
        </aside>
      </div>
    </div>
  )
}
