import { useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  AlignCenterIcon,
  AlignLeftIcon,
  AlignRightIcon,
  BoldIcon,
  CalendarClockIcon,
  FileTextIcon,
  ImageIcon,
  ItalicIcon,
  LinkIcon,
  ListIcon,
  ListOrderedIcon,
  Maximize2Icon,
  MinusIcon,
  PaperclipIcon,
  PenLineIcon,
  QuoteIcon,
  SendIcon,
  SparklesIcon,
  StrikethroughIcon,
  UnderlineIcon,
  UsersIcon,
  WandSparklesIcon,
  XIcon,
} from 'lucide-react'
import { toast } from 'sonner'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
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
import { Input } from '@/components/ui/input'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group'
import { Separator } from '@/components/ui/separator'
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
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { FileIconBadge } from '@/components/shared/bits'
import { contacts } from '@/lib/mock-data'

type Recipient = { name: string; email: string }

const templates = [
  { id: 't1', name: '报价发送模板', category: '销售', subject: '12月报价确认', scope: '全部账号', preview: '您好，附件为最新报价单，请查收并确认…' },
  { id: 't2', name: '会议邀请跟进', category: '客户', subject: '会议纪要跟进', scope: '工作邮箱', preview: '感谢参加今天的会议，以下为确认的待办事项…' },
  { id: 't3', name: '周报提交提醒', category: '内部', subject: '本周周报提交提醒', scope: '工作邮箱', preview: '各位同事好，请于周五 17:00 前提交本周周报…' },
]

const polishActions = ['润色', '更正式', '更简洁', '扩写', '优化结构', '翻译为英文', '翻译为中文']

function PolishDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [action, setAction] = useState('润色')
  const original =
    '王敏，你好：关于 12 月报价，我们确认按上周讨论的价格执行，盖章版报价单 12 月 23 日前回传。'
  const rewritten =
    action === '翻译为英文'
      ? 'Hi Wang Min, regarding the December quotation, we will proceed at the price discussed last week and return the stamped quotation by December 23.'
      : action === '更简洁'
        ? '王敏，你好：12 月报价按上周价格执行，盖章版报价单将于 12 月 23 日前回传。'
        : '王敏，你好：\n\n关于 12 月报价，我们确认按上周讨论的价格执行，并将于 12 月 23 日前回传盖章版报价单，请查收。\n\n顺颂商祺\n李强'
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <WandSparklesIcon className="size-4 text-primary" />
            AI 润色与改写
          </DialogTitle>
          <DialogDescription>
            作用于编辑器选中文本；未选中时作用于全文。替换后可 Ctrl+Z 撤销。
          </DialogDescription>
        </DialogHeader>
        <ToggleGroup
          type="single"
          value={action}
          onValueChange={(v) => v && setAction(v)}
          variant="outline"
          size="sm"
          className="flex-wrap"
        >
          {polishActions.map((item) => (
            <ToggleGroupItem key={item} value={item} className="text-xs">
              {item}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">原文</span>
            <div className="rounded-lg border bg-muted/30 p-3 text-sm leading-relaxed">
              {original}
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              改写结果
              <Badge variant="secondary" className="text-[10px]">
                deepseek-chat
              </Badge>
            </span>
            <div className="rounded-lg border border-primary/25 bg-accent/30 p-3 text-sm leading-relaxed whitespace-pre-wrap">
              {rewritten}
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => toast.success('已重新生成改写结果')}>
            重试
          </Button>
          <Button
            onClick={() => {
              onOpenChange(false)
              toast.success(`已将「${action}」结果替换到编辑器（可 Ctrl+Z 撤销）`)
            }}
          >
            替换选中文本
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function TemplateDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [query, setQuery] = useState('')
  const filtered = templates.filter((t) => t.name.includes(query) || t.category.includes(query))
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>插入模板</DialogTitle>
          <DialogDescription>
            可搜索模板名称；主题为空时填入模板主题，正文插入到光标位置（或替换当前正文）。
          </DialogDescription>
        </DialogHeader>
        <InputGroup>
          <InputGroupAddon>
            <FileTextIcon />
          </InputGroupAddon>
          <InputGroupInput
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索模板名称或分类"
          />
        </InputGroup>
        <div className="app-scroll flex max-h-64 flex-col gap-2 overflow-y-auto">
          {filtered.map((t) => (
            <button
              key={t.id}
              type="button"
              className="flex flex-col gap-1 rounded-lg border p-2.5 text-left transition-colors hover:bg-muted/60"
              onClick={() => {
                onOpenChange(false)
                toast.success(`已插入模板「${t.name}」`)
              }}
            >
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium">{t.name}</span>
                <Badge variant="secondary" className="text-[10px]">
                  {t.category}
                </Badge>
                <span className="ml-auto text-[11px] text-muted-foreground">{t.scope}</span>
              </div>
              <span className="text-xs text-muted-foreground">
                {t.subject} · {t.preview}
              </span>
            </button>
          ))}
          {filtered.length === 0 && (
            <p className="py-4 text-center text-xs text-muted-foreground">未找到匹配的模板</p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => toast.info('已打开模板管理（设置 → 写信）')}>
            管理模板
          </Button>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ContactPickerDialog({
  open,
  onOpenChange,
  onPick,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onPick: (contact: { name: string; email: string }) => void
}) {
  const [picked, setPicked] = useState<string[]>([])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>从通讯录选择</DialogTitle>
          <DialogDescription>可多选联系人，添加到收件人。</DialogDescription>
        </DialogHeader>
        <div className="app-scroll flex max-h-72 flex-col gap-1 overflow-y-auto">
          {contacts.map((c) => (
            <label
              key={c.id}
              className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-muted/60"
            >
              <Checkbox
                checked={picked.includes(c.email)}
                onCheckedChange={(v) =>
                  setPicked((prev) =>
                    v === true ? [...prev, c.email] : prev.filter((e) => e !== c.email)
                  )
                }
              />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="text-sm">{c.name}</span>
                <span className="truncate text-[11px] text-muted-foreground">
                  {c.email} · {c.company}
                </span>
              </div>
              <Badge variant="outline" className="text-[10px]">
                {c.groups[0]}
              </Badge>
            </label>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            disabled={picked.length === 0}
            onClick={() => {
              picked.forEach((email) => {
                const contact = contacts.find((c) => c.email === email)
                if (contact) onPick({ name: contact.name, email: contact.email })
              })
              onOpenChange(false)
            }}
          >
            添加 {picked.length > 0 ? `(${picked.length})` : ''}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ComposePage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const mode = params.get('mode') ?? 'new'
  const ai = params.get('ai') === '1'
  const dialog = params.get('dialog')
  const failed = params.get('state') === 'send-failed'

  const [to, setTo] = useState<Recipient[]>([{ name: '王敏', email: 'wang@client.cn' }])
  const [cc, setCc] = useState<Recipient[]>([])
  const [bcc, setBcc] = useState<Recipient[]>([])
  const [showCc, setShowCc] = useState(mode === 'reply-all')
  const [showBcc, setShowBcc] = useState(false)
  const [toInput, setToInput] = useState('')
  const [toInvalid, setToInvalid] = useState(false)
  const [subject, setSubject] = useState(
    mode === 'forward' ? 'Fwd: 12月报价确认' : mode === 'new' ? '' : 'Re: 12月报价确认'
  )
  const [attachments, setAttachments] = useState([
    { id: 'ca1', name: '报价单_12月.xlsx', size: '48 KB', kind: 'sheet' },
  ])
  const [signature, setSignature] = useState('default')
  const [scheduled, setScheduled] = useState(false)
  const [sendAt, setSendAt] = useState('2026-12-23T09:00')
  const [sending, setSending] = useState(false)
  const [templateOpen, setTemplateOpen] = useState(dialog === 'template')
  const [contactOpen, setContactOpen] = useState(dialog === 'contact')
  const [polishOpen, setPolishOpen] = useState(dialog === 'polish')
  const editorRef = useRef<HTMLDivElement>(null)

  const title = useMemo(() => {
    if (mode === 'reply' || mode === 'reply-all') return '回复：王敏 — Re: 12月报价确认'
    if (mode === 'forward') return '转发：12月报价确认'
    return '写邮件'
  }, [mode])

  function exec(command: string, label?: string) {
    editorRef.current?.focus()
    try {
      document.execCommand(command)
    } catch {
      // 原型环境不支持时忽略
    }
    if (label) toast.success(`已应用：${label}`)
  }

  function addRecipient() {
    const raw = toInput.trim()
    if (!raw) return
    if (!raw.includes('@') || raw.startsWith('@') || raw.endsWith('@')) {
      setToInvalid(true)
      return
    }
    if (to.some((r) => r.email === raw)) {
      toast.info('地址已存在，已自动去重')
      setToInput('')
      return
    }
    setTo((prev) => [...prev, { name: raw.split('@')[0], email: raw }])
    setToInput('')
    setToInvalid(false)
  }

  function send() {
    if (to.length === 0) {
      setToInvalid(true)
      toast.error('请至少填写一个收件人')
      return
    }
    setSending(true)
    window.setTimeout(() => {
      setSending(false)
      toast.success(
        scheduled ? '定时邮件已保存到本地发件箱' : '邮件已加入发送队列，发送成功后写入已发送'
      )
      navigate('/mail')
    }, 900)
  }

  const draftHtml = ai
    ? `
      <p>王敏，你好：</p>
      <p>感谢确认。关于 12 月报价，我们同意按上周讨论的价格执行，<strong>盖章版报价单将于 12 月 23 日前回传</strong>。</p>
      <p>账期调整为 45 天的事项，我已同步财务，确认后另行告知。</p>
      <p>顺颂商祺<br/>李强</p>
    `
    : mode === 'new'
      ? `<p>你好：</p><p><br/></p>`
      : `
        <p>王敏，你好：</p>
        <p>关于 12 月报价，我们确认按上周讨论的价格执行，盖章版报价单将于 12 月 23 日前回传。</p>
        <p>顺颂商祺<br/>李强</p>
      `

  return (
    <div className="flex h-full flex-col bg-muted/40 p-2">
      <div className="mx-auto flex h-full w-full max-w-[1120px] flex-col overflow-hidden rounded-xl border bg-card shadow-sm">
        <div className="flex h-10 shrink-0 items-center justify-between border-b bg-muted/30 px-3">
          <div className="flex items-center gap-2">
            <PenLineIcon className="size-4 text-primary" />
            <span className="text-sm font-medium">{title}</span>
            <Badge variant="outline" className="text-[10px]">
              草稿已自动保存 10:24
            </Badge>
          </div>
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon-xs" aria-label="最小化" onClick={() => toast.info('已最小化到托盘（原型）')}>
              <MinusIcon />
            </Button>
            <Button variant="ghost" size="icon-xs" aria-label="最大化" onClick={() => toast.info('已最大化写信窗口（原型）')}>
              <Maximize2Icon />
            </Button>
            <Button variant="ghost" size="icon-xs" aria-label="关闭写信窗口" onClick={() => navigate('/mail')}>
              <XIcon />
            </Button>
          </div>
        </div>

        <div className="app-scroll flex-1 overflow-y-auto">
          {failed && (
            <Alert variant="destructive" className="m-3 mb-0">
              <AlertTitle>上次发送失败：收件人被拒收（SMTP 550）</AlertTitle>
              <AlertDescription>
                邮件保留在本地发件箱。请检查收件人地址后重新发送；已发送成功部分不会重复发送。
              </AlertDescription>
            </Alert>
          )}

          <div className="flex flex-col gap-2 border-b px-4 py-3">
            <div className="flex items-center gap-2 text-sm">
              <span className="w-14 shrink-0 text-xs text-muted-foreground">发件人</span>
              <Select defaultValue="work">
                <SelectTrigger size="sm" className="min-w-64">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="work">工作邮箱 &lt;liqiang@corp.cn&gt;</SelectItem>
                    <SelectItem value="personal">个人邮箱 &lt;liqiang.home@example.com&gt;</SelectItem>
                    <SelectItem value="sales" disabled>
                      客户邮箱（仅收信 · 去账号设置修正）
                    </SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
              <span className="ml-auto text-[11px] text-muted-foreground">
                回复 / 转发将自动引用原文
              </span>
            </div>

            <div className="flex items-start gap-2 text-sm">
              <span className="flex h-7 w-14 shrink-0 items-center text-xs text-muted-foreground">收件人</span>
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                {to.map((r) => (
                  <span
                    key={r.email}
                    className="inline-flex items-center gap-1 rounded-md bg-accent px-1.5 py-1 text-xs text-accent-foreground"
                  >
                    {r.name} &lt;{r.email}&gt;
                    <button
                      type="button"
                      aria-label={`移除 ${r.name}`}
                      onClick={() => setTo((prev) => prev.filter((x) => x.email !== r.email))}
                      className="rounded hover:bg-background/60"
                    >
                      <XIcon className="size-3" />
                    </button>
                  </span>
                ))}
                <Input
                  value={toInput}
                  onChange={(e) => {
                    setToInput(e.target.value)
                    if (toInvalid) setToInvalid(false)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',' || e.key === ';') {
                      e.preventDefault()
                      addRecipient()
                    }
                  }}
                  aria-invalid={toInvalid}
                  placeholder="输入姓名或邮箱，Enter 确认"
                  className="h-7 min-w-40 flex-1 border-0 bg-transparent px-1 shadow-none focus-visible:ring-0"
                />
                <div className="flex shrink-0 items-center gap-0.5">
                  <Button variant="ghost" size="xs" onClick={() => setShowCc((v) => !v)}>
                    抄送
                  </Button>
                  <Button variant="ghost" size="xs" onClick={() => setShowBcc((v) => !v)}>
                    密送
                  </Button>
                  <Button variant="ghost" size="xs" onClick={() => setContactOpen(true)}>
                    <UsersIcon data-icon="inline-start" />
                    通讯录
                  </Button>
                </div>
              </div>
            </div>
            {toInvalid && (
              <p className="pl-16 text-xs text-destructive">
                地址格式不正确：请检查是否包含 @ 与域名，非法地址会阻止发送。
              </p>
            )}
            {showCc && (
              <div className="flex items-center gap-2 text-sm">
                <span className="w-14 shrink-0 text-xs text-muted-foreground">抄送</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {cc.map((r) => (
                    <span key={r.email} className="inline-flex items-center gap-1 rounded-md bg-accent px-1.5 py-1 text-xs">
                      {r.name} &lt;{r.email}&gt;
                      <button type="button" onClick={() => setCc((p) => p.filter((x) => x.email !== r.email))}>
                        <XIcon className="size-3" />
                      </button>
                    </span>
                  ))}
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() =>
                      setCc((p) =>
                        p.some((x) => x.email === 'li@corp.cn')
                          ? p
                          : [...p, { name: '李强', email: 'li@corp.cn' }]
                      )
                    }
                  >
                    + 添加抄送人
                  </Button>
                </div>
              </div>
            )}
            {showBcc && (
              <div className="flex items-center gap-2 text-sm">
                <span className="w-14 shrink-0 text-xs text-muted-foreground">密送</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {bcc.map((r) => (
                    <span key={r.email} className="inline-flex items-center gap-1 rounded-md bg-accent px-1.5 py-1 text-xs">
                      {r.name} &lt;{r.email}&gt;
                      <button type="button" onClick={() => setBcc((p) => p.filter((x) => x.email !== r.email))}>
                        <XIcon className="size-3" />
                      </button>
                    </span>
                  ))}
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() =>
                      setBcc((p) =>
                        p.some((x) => x.email === 'legal@corp.cn')
                          ? p
                          : [...p, { name: '法务共享', email: 'legal@corp.cn' }]
                      )
                    }
                  >
                    + 添加密送人
                  </Button>
                </div>
              </div>
            )}

            <div className="flex items-center gap-2 text-sm">
              <span className="w-14 shrink-0 text-xs text-muted-foreground">主题</span>
              <Input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="(无主题)"
                className="h-8 flex-1"
              />
            </div>
          </div>

          {ai && (
            <div className="flex flex-wrap items-center gap-2 border-b bg-accent/40 px-4 py-1.5 text-xs">
              <SparklesIcon className="size-3.5 text-primary" />
              <span className="font-medium">AI 草稿已插入</span>
              <span className="text-muted-foreground">语气 正式 · 长度 中 · 模型 deepseek-chat</span>
              <Badge variant="secondary" className="text-[10px]">
                包含 AI 生成内容，发送前请核对
              </Badge>
              <div className="ml-auto flex items-center gap-1">
                <Button variant="ghost" size="xs" onClick={() => toast.success('已重新生成 AI 草稿')}>
                  重试
                </Button>
                <Button variant="ghost" size="xs" onClick={() => setPolishOpen(true)}>
                  润色
                </Button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-0.5 border-b bg-muted/20 px-3 py-1.5">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label="加粗" onClick={() => exec('bold', '加粗')}>
                  <BoldIcon />
                </Button>
              </TooltipTrigger>
              <TooltipContent>加粗</TooltipContent>
            </Tooltip>
            <Button variant="ghost" size="icon-sm" aria-label="斜体" onClick={() => exec('italic', '斜体')}>
              <ItalicIcon />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="下划线" onClick={() => exec('underline', '下划线')}>
              <UnderlineIcon />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="删除线" onClick={() => exec('strikeThrough', '删除线')}>
              <StrikethroughIcon />
            </Button>
            <Separator orientation="vertical" className="mx-1 h-4" />
            <Select defaultValue="14">
              <SelectTrigger size="sm" className="h-7 w-[72px] text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {['12', '14', '16', '18', '24'].map((s) => (
                    <SelectItem key={s} value={s}>
                      {s}px
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="text-xs">
                  文字颜色
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuGroup>
                  {['默认', '主题色', '警示红', '成功绿'].map((c) => (
                    <DropdownMenuItem key={c} onClick={() => toast.success(`已设置文字颜色：${c}`)}>
                      {c}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="text-xs">
                  背景色
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuGroup>
                  {['无', '浅黄', '浅蓝', '浅灰'].map((c) => (
                    <DropdownMenuItem key={c} onClick={() => toast.success(`已设置背景色：${c}`)}>
                      {c}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <Separator orientation="vertical" className="mx-1 h-4" />
            <Button variant="ghost" size="icon-sm" aria-label="无序列表" onClick={() => exec('insertUnorderedList', '无序列表')}>
              <ListIcon />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="有序列表" onClick={() => exec('insertOrderedList', '有序列表')}>
              <ListOrderedIcon />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="减少缩进" onClick={() => exec('outdent')}>
              <AlignLeftIcon />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="居中对齐" onClick={() => exec('justifyCenter')}>
              <AlignCenterIcon />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="右对齐" onClick={() => exec('justifyRight')}>
              <AlignRightIcon />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="引用" onClick={() => exec('formatBlock', '引用')}>
              <QuoteIcon />
            </Button>
            <Separator orientation="vertical" className="mx-1 h-4" />
            <Button variant="ghost" size="icon-sm" aria-label="插入链接" onClick={() => toast.info('插入链接：请输入 http/https/mailto 地址')}>
              <LinkIcon />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="插入图片" onClick={() => toast.info('从本地选择图片，默认作为附件或勾选嵌入正文')}>
              <ImageIcon />
            </Button>
            <Button variant="ghost" size="sm" className="text-xs" onClick={() => toast.success('已清除选区格式')}>
              清除格式
            </Button>
            <Separator orientation="vertical" className="mx-1 h-4" />
            <Button variant="ghost" size="sm" className="text-xs" onClick={() => setTemplateOpen(true)}>
              <FileTextIcon data-icon="inline-start" />
              模板
            </Button>
            <Button variant="ghost" size="sm" className="text-xs" onClick={() => setPolishOpen(true)}>
              <WandSparklesIcon data-icon="inline-start" />
              AI 润色
            </Button>
            <Button variant="ghost" size="sm" className="ml-auto text-xs" onClick={() => toast.info('已切换为纯文本模式（将丢失格式）')}>
              纯文本
            </Button>
          </div>

          <div className="px-4 py-3">
            <div
              ref={editorRef}
              contentEditable
              suppressContentEditableWarning
              className="mail-body min-h-56 rounded-lg border bg-background p-4 text-sm leading-7 outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              dangerouslySetInnerHTML={{ __html: draftHtml }}
            />
            {mode !== 'new' && (
              <div className="mt-2 rounded-lg border-l-2 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                <span className="font-medium">引用原文（可折叠）</span>
                <p className="mt-1">
                  发件人：王敏 &lt;wang@client.cn&gt; · 2026-12-22 10:24
                  <br />
                  关于 12 月报价，我们内部评审后确认按上周讨论的价格执行……
                </p>
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-col gap-2 border-t px-4 py-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="flex items-center gap-1.5 font-medium text-muted-foreground">
              <PaperclipIcon className="size-3.5" />
              附件
            </span>
            {attachments.map((a) => (
              <span key={a.id} className="inline-flex items-center gap-1.5 rounded-md border bg-muted/30 px-1.5 py-1">
                <FileIconBadge kind={a.kind} className="size-5 text-[8px]" />
                {a.name} <span className="text-muted-foreground">{a.size}</span>
                <button
                  type="button"
                  aria-label={`移除 ${a.name}`}
                  onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== a.id))}
                >
                  <XIcon className="size-3" />
                </button>
              </span>
            ))}
            <Button
              variant="outline"
              size="xs"
              onClick={() => {
                setAttachments((prev) =>
                  prev.some((x) => x.id === 'ca2')
                    ? prev
                    : [...prev, { id: 'ca2', name: '合同条款反馈.pdf', size: '1.2 MB', kind: 'pdf' }]
                )
                toast.success('已添加附件（单封总大小上限 25MB）')
              }}
            >
              + 添加附件
            </Button>
            <span className="text-muted-foreground">总大小 1.2 MB / 25 MB</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground">签名</span>
            <Select value={signature} onValueChange={setSignature}>
              <SelectTrigger size="sm" className="w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="default">默认签名</SelectItem>
                  <SelectItem value="brief">简洁签名</SelectItem>
                  <SelectItem value="none">无签名</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
            <Separator orientation="vertical" className="mx-1 h-4" />
            <label className="flex items-center gap-1.5 text-xs">
              <Checkbox checked={scheduled} onCheckedChange={(v) => setScheduled(v === true)} />
              <CalendarClockIcon className="size-3.5 text-muted-foreground" />
              定时发送
            </label>
            <Input
              type="datetime-local"
              value={sendAt}
              disabled={!scheduled}
              onChange={(e) => setSendAt(e.target.value)}
              className="h-7 w-44 text-xs"
            />
            <span className="text-[11px] text-muted-foreground">最小提前 5 分钟</span>

            <div className="ml-auto flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => toast.success('草稿已保存到本地草稿箱')}>
                保存草稿
              </Button>
              <Button size="sm" onClick={send} disabled={sending}>
                {sending ? <Spinner data-icon="inline-start" /> : <SendIcon data-icon="inline-start" />}
                发送
              </Button>
            </div>
          </div>
          {ai && (
            <p className="text-right text-[11px] text-warning">发送前请核对 AI 生成内容</p>
          )}
        </div>
      </div>

      <TemplateDialog open={templateOpen} onOpenChange={setTemplateOpen} />
      <ContactPickerDialog
        open={contactOpen}
        onOpenChange={setContactOpen}
        onPick={(c) =>
          setTo((prev) => (prev.some((x) => x.email === c.email) ? prev : [...prev, c]))
        }
      />
      <PolishDialog open={polishOpen} onOpenChange={setPolishOpen} />
    </div>
  )
}
