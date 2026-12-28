import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Link from '@tiptap/extension-link'
import Placeholder from '@tiptap/extension-placeholder'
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
  RefreshCwIcon,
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
import {
  buildComposeSubject,
  buildOutboxRequest,
  buildQuotedReplyHtml,
  buildReplyRecipients,
  canSendCompose,
  htmlToPlainText,
  serializeComposeBody,
  isValidEmail,
  preserveDraftOnFailure,
  validateAttachments,
  validateSendAt,
  type ComposeReplyMode,
  type ComposeDraft,
} from '@/lib/compose'
import { invoke } from '@/lib/ipc'
import { notifyOutboxChanged, OutboxDialog } from '@/components/mail/OutboxDialog'
import { contacts as mockContacts, type Attachment } from '@/lib/mock-data'
import { composeMockDefaults, composeTemplates } from '@/lib/composeMock'
import { prototypeMock } from '@/lib/prototypeMock'
import { useMailStore } from '@/stores/mailStore'
import { useSettingsStore } from '@/stores/settingsStore'
import {
  COMPOSE_PREFERENCES_SETTING_KEY,
  DEFAULT_COMPOSE_PREFERENCES,
  normalizeComposePreferences,
  normalizeSignatures,
  normalizeTemplates,
  SIGNATURES_SETTING_KEY,
  TEMPLATES_SETTING_KEY,
  type MailSignature,
  type MailTemplate,
  type ComposePreferences,
} from '../../shared/composeLibrary'

type Recipient = { name: string; email: string }

const polishActions = ['润色', '更正式', '更简洁', '扩写', '优化结构', '翻译为英文', '翻译为中文']

type LivePolishAction =
  | 'polish'
  | 'more_formal'
  | 'more_concise'
  | 'expand'
  | 'restructure'
  | 'translate_en'
  | 'translate_zh'

const LIVE_POLISH_OPTIONS: Array<{ value: LivePolishAction; label: string }> = [
  { value: 'polish', label: '润色' },
  { value: 'more_formal', label: '更正式' },
  { value: 'more_concise', label: '更简洁' },
  { value: 'expand', label: '扩写' },
  { value: 'restructure', label: '优化结构' },
  { value: 'translate_en', label: '翻译为英文' },
  { value: 'translate_zh', label: '翻译为中文' },
]

interface LivePolishResult {
  text: string
  changed: boolean
  skipped: boolean
  skipReason?: 'quote_block'
  warning?: string
  model?: string
}

function defaultSendAt(): string {
  const date = new Date(Date.now() + 60 * 60 * 1000)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function PolishDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [action, setAction] = useState('润色')
  const original = composeMockDefaults.polishOriginal
  const rewritten =
    action === '翻译为英文'
      ? composeMockDefaults.polishEnglish
      : action === '更简洁'
        ? composeMockDefaults.polishConcise
        : composeMockDefaults.polishRewritten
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

function LivePolishDialog({
  open,
  onOpenChange,
  text,
  action,
  result,
  loading,
  error,
  onActionChange,
  onRetry,
  onApply,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  text: string
  action: LivePolishAction
  result: LivePolishResult | null
  loading: boolean
  error: string | null
  onActionChange: (action: LivePolishAction) => void
  onRetry: () => void
  onApply: () => void
}) {
  const canApply = Boolean(result && !result.skipped && !loading && !error)
  return (
    <Dialog open={open} onOpenChange={(next) => !loading && onOpenChange(next)}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <WandSparklesIcon className="size-4 text-primary" />
            AI 润色与改写
          </DialogTitle>
          <DialogDescription>
            作用于编辑器选中文本；未选中时作用于全文。替换后可 Ctrl+Z 撤销，发送前请核对内容。
          </DialogDescription>
        </DialogHeader>
        <ToggleGroup
          type="single"
          value={action}
          onValueChange={(value) => value && onActionChange(value as LivePolishAction)}
          variant="outline"
          size="sm"
          className="flex-wrap"
        >
          {LIVE_POLISH_OPTIONS.map((item) => (
            <ToggleGroupItem key={item.value} value={item.value} className="text-xs" disabled={loading}>
              {item.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">原文</span>
            <div className="app-scroll max-h-64 overflow-y-auto rounded-lg border bg-muted/30 p-3 text-sm leading-relaxed whitespace-pre-wrap">
              {text}
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              改写结果
              {loading ? <Spinner data-icon="inline-start" /> : null}
              {result?.model ? (
                <Badge variant="secondary" className="text-[10px]">
                  {result.model}
                </Badge>
              ) : null}
            </span>
            <div className="app-scroll max-h-64 overflow-y-auto rounded-lg border border-primary/25 bg-accent/30 p-3 text-sm leading-relaxed whitespace-pre-wrap">
              {loading
                ? '正在请求模型改写，请稍候…'
                : error
                  ? <span className="text-destructive">{error}</span>
                  : result?.skipped
                    ? (result.warning ?? '当前选区包含引用内容，已跳过改写；请仅选择需要润色的正文。')
                    : (result?.text ?? '尚未生成改写结果')}
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onRetry} disabled={loading}>
            <RefreshCwIcon data-icon="inline-start" />
            重试
          </Button>
          <Button onClick={onApply} disabled={!canApply}>
            替换到编辑器
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function TemplateDialog({
  open,
  onOpenChange,
  templates,
  onApply,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  templates: MailTemplate[]
  onApply: (template: MailTemplate) => void
}) {
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const keyword = query.trim().toLowerCase()
  const filtered = templates.filter(
    (t) =>
      !keyword ||
      t.name.toLowerCase().includes(keyword) ||
      t.category.toLowerCase().includes(keyword) ||
      t.subject.toLowerCase().includes(keyword),
  )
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
                onApply(t)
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
                {t.subject || '（无主题）'} · {t.body ? t.body.slice(0, 60) : '（无正文）'}
              </span>
            </button>
          ))}
          {filtered.length === 0 && (
            <p className="py-4 text-center text-xs text-muted-foreground">
              {templates.length === 0 ? '还没有模板，可在“设置 → 写信”中创建。' : '未找到匹配的模板'}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              onOpenChange(false)
              navigate('/settings/compose')
            }}
          >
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
  contacts,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onPick: (contact: { name: string; email: string }) => void
  contacts: Array<{ id: string; name: string; email: string; company: string; groups: string[] }>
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
          {contacts.length === 0 && (
            <p className="py-6 text-center text-xs text-muted-foreground">通讯录中还没有可用联系人</p>
          )}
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
                {c.groups[0] ?? '未分组'}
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

function recipientsFromParam(value: string | null): Recipient[] {
  if (!value) return []
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .map((email) => ({ name: email.split('@')[0], email }))
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function plainTextToHtml(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, '<br/>')}</p>`)
    .join('')
}

interface MailDraft {
  id: string
  accountId: string
  subject: string
  to: string[]
  cc: string[]
  bcc: string[]
  bodyText: string
  bodyHtml: string | null
  signatureId: string | null
  attachments: Array<{ id: string; name: string; sizeBytes: number }>
  updatedAt: number
}

type ComposeAttachment = {
  id: string
  name: string
  size: string
  kind: Attachment['kind']
  sizeBytes?: number
  stagedId?: string
}

function guessComposeAttachmentKind(name: string): Attachment['kind'] {
  const ext = name.toLowerCase().split('.').pop() ?? ''
  if (['xlsx', 'xls', 'csv'].includes(ext)) return 'sheet'
  if (ext === 'pdf') return 'pdf'
  if (ext === 'doc' || ext === 'docx') return 'doc'
  if (['txt', 'md'].includes(ext)) return 'text'
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'].includes(ext)) return 'image'
  if (ext === 'ics') return 'calendar'
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return 'archive'
  return 'text'
}

function formatComposeAttachmentSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatClock(timestamp: number): string {
  const date = new Date(timestamp)
  return Number.isNaN(date.getTime())
    ? '--:--'
    : `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

export function ComposePage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const mode = params.get('mode') ?? 'new'
  const mailParam = params.get('mail')
  const replyMode: ComposeReplyMode | null =
    mode === 'reply' || mode === 'reply-all' || mode === 'forward' ? mode : null
  const ai = params.get('ai') === '1'
  const dialog = params.get('dialog')
  const failed = params.get('state') === 'send-failed'

  const source = useMailStore((state) => state.source)
  const accounts = useMailStore((state) => state.accounts)
  const aiConfigured = useSettingsStore((state) => state.aiConfigured)
  const [accountId, setAccountId] = useState('')
  const effectiveAccountId = accountId || accounts[0]?.id || 'work'
  const paramTo = recipientsFromParam(params.get('to'))
  const paramCc = recipientsFromParam(params.get('cc'))
  const paramBcc = recipientsFromParam(params.get('bcc'))
  const paramSubject = params.get('subject')
  const paramBody = params.get('body')
  const mock = composeMockDefaults
  const isMockSource = source === 'mock'
  const [to, setTo] = useState<Recipient[]>(
    paramTo.length > 0 ? paramTo : isMockSource && mock.recipient ? [mock.recipient] : []
  )
  const [cc, setCc] = useState<Recipient[]>(paramCc)
  const [bcc, setBcc] = useState<Recipient[]>(paramBcc)
  const [showCc, setShowCc] = useState(mode === 'reply-all' || paramCc.length > 0)
  const [showBcc, setShowBcc] = useState(paramBcc.length > 0)
  const [toInput, setToInput] = useState('')
  const [ccInput, setCcInput] = useState('')
  const [bccInput, setBccInput] = useState('')
  const [toInvalid, setToInvalid] = useState(false)
  const [pickerContacts, setPickerContacts] = useState<
    Array<{ id: string; name: string; email: string; company: string; groups: string[] }>
  >(() =>
    isMockSource
      ? mockContacts
          .filter((contact) => Boolean(contact.email))
          .map((contact) => ({
            id: contact.id,
            name: contact.name,
            email: contact.email,
            company: contact.company,
            groups: contact.groups,
          }))
      : [],
  )
  const [subject, setSubject] = useState(
    paramSubject ??
      (mode === 'forward' ? mock.forwardSubject : mode === 'new' ? '' : mock.replySubject)
  )
  const [attachments, setAttachments] = useState<ComposeAttachment[]>(() =>
    isMockSource ? mock.attachments.map((item) => ({ ...item })) : []
  )
  const [pickingAttachments, setPickingAttachments] = useState(false)
  const [signature, setSignature] = useState('')
  const [mailSignatures, setMailSignatures] = useState<MailSignature[]>([])
  const [mailTemplates, setMailTemplates] = useState<MailTemplate[]>([])
  const signatureTouchedRef = useRef(false)
  const [composePreferences, setComposePreferences] = useState<ComposePreferences>({
    ...DEFAULT_COMPOSE_PREFERENCES,
  })
  const [composePreferencesLoaded, setComposePreferencesLoaded] = useState(isMockSource)
  const defaultAccountAppliedRef = useRef(false)
  const bodyModeAppliedRef = useRef(false)
  const [plainTextMode, setPlainTextMode] = useState(false)
  const [scheduled, setScheduled] = useState(false)
  const [sendAt, setSendAt] = useState(defaultSendAt)
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(
    failed ? '收件人被拒收（SMTP 550）' : null
  )
  // 「可能已发出」的发件记录：只允许用户确认或显式重发，不自动重试
  const [maybeSentId, setMaybeSentId] = useState<string | null>(null)
  const [outboxOpen, setOutboxOpen] = useState(false)
  const [templateOpen, setTemplateOpen] = useState(dialog === 'template')
  const [contactOpen, setContactOpen] = useState(dialog === 'contact')
  const [polishOpen, setPolishOpen] = useState(dialog === 'polish' && isMockSource)
  const [polishText, setPolishText] = useState('')
  const [polishAction, setPolishAction] = useState<LivePolishAction>('polish')
  const [polishResult, setPolishResult] = useState<LivePolishResult | null>(null)
  const [polishLoading, setPolishLoading] = useState(false)
  const [polishError, setPolishError] = useState<string | null>(null)
  const [polishRange, setPolishRange] = useState<{ from: number; to: number } | null>(null)

  // 本地草稿：真实落库（outbox.draft），可再次打开继续编辑
  const paramDraftId = params.get('draft')
  const [draftId, setDraftId] = useState<string | null>(paramDraftId)
  // 本次写信会话的幂等基准：重复点击发送不会产生第二封真实投递
  const sendTokenRef = useRef<string>(typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `compose-${Date.now()}`)
  const [draftSavedAt, setDraftSavedAt] = useState<number | null>(null)
  const [draftSaving, setDraftSaving] = useState(false)
  const [drafts, setDrafts] = useState<MailDraft[]>([])
  const [draftsOpen, setDraftsOpen] = useState(false)
  const needsOriginal = !isMockSource && Boolean(mailParam) && replyMode !== null && !paramDraftId
  const [originalLoading, setOriginalLoading] = useState(needsOriginal)
  const [originalError, setOriginalError] = useState<string | null>(null)
  const [originalReady, setOriginalReady] = useState(!needsOriginal)
  const [originalReloadToken, setOriginalReloadToken] = useState(0)

  useEffect(() => {
    if (isMockSource) {
      setMailSignatures(prototypeMock.settingsSignatures.map((item) => ({ ...item })))
      setMailTemplates(
        composeTemplates.map((item) => ({
          id: item.id,
          name: item.name,
          category: item.category,
          scope: item.scope,
          subject: item.subject,
          body: item.preview,
        })),
      )
      return
    }
    let cancelled = false
    void (async () => {
      try {
        const [signatureResult, templateResult, preferencesResult] = await Promise.all([
          invoke('settings:get', { key: SIGNATURES_SETTING_KEY }),
          invoke('settings:get', { key: TEMPLATES_SETTING_KEY }),
          invoke('settings:get', { key: COMPOSE_PREFERENCES_SETTING_KEY }),
        ])
        if (cancelled) return
        if (signatureResult.ok) setMailSignatures(normalizeSignatures(signatureResult.value))
        if (templateResult.ok) setMailTemplates(normalizeTemplates(templateResult.value))
        if (preferencesResult.ok) setComposePreferences(normalizeComposePreferences(preferencesResult.value))
      } catch {
        // 签名/模板读取失败时保持无签名、无模板，不阻断写信
      } finally {
        if (!cancelled) setComposePreferencesLoaded(true)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [isMockSource])

  useEffect(() => {
    if (signatureTouchedRef.current || mailSignatures.length === 0) return
    const account = accounts.find((item) => item.id === effectiveAccountId)
    const exact = account
      ? mailSignatures.find((item) => item.account === account.name || item.account === account.email)
      : undefined
    const fallback = mailSignatures.find((item) => item.account === '全部账号') ?? mailSignatures[0]
    setSignature((exact ?? fallback)?.id ?? '')
  }, [mailSignatures, accounts, effectiveAccountId])

  useEffect(() => {
    if (!composePreferencesLoaded || defaultAccountAppliedRef.current) return
    if (mode !== 'new' || paramDraftId || mailParam) {
      defaultAccountAppliedRef.current = true
      return
    }
    if (!composePreferences.defaultAccountId) {
      defaultAccountAppliedRef.current = true
      return
    }
    if (accounts.length === 0) return
    if (accountId !== '') {
      defaultAccountAppliedRef.current = true
      return
    }
    if (!accounts.some((account) => account.id === composePreferences.defaultAccountId)) return
    setAccountId(composePreferences.defaultAccountId)
    defaultAccountAppliedRef.current = true
  }, [
    accountId,
    accounts,
    composePreferences.defaultAccountId,
    composePreferencesLoaded,
    mailParam,
    mode,
    paramDraftId,
  ])

  const visibleTemplates = useMemo(() => {
    const account = accounts.find((item) => item.id === effectiveAccountId)
    const names = new Set<string>(['全部账号'])
    if (account?.name) names.add(account.name)
    if (account?.email) names.add(account.email)
    return mailTemplates.filter((template) => !template.scope || names.has(template.scope))
  }, [mailTemplates, accounts, effectiveAccountId])

  const title = useMemo(() => {
    if (mode === 'reply' || mode === 'reply-all') return mock.replyTitle || '回复'
    if (mode === 'forward') return mock.forwardTitle || '转发'
    return '写邮件'
  }, [mode, mock])

  // 仅 mock 模式展示演示草稿；真实模式未接入生成服务时不伪造 AI 结果
  const useAiFixture = ai && isMockSource && Boolean(mock.aiDraftHtml)
  const draftHtml = paramBody
    ? plainTextToHtml(paramBody)
    : useAiFixture
      ? mock.aiDraftHtml
      : mode === 'new' || !mock.replyDraftHtml
        ? `<p>你好：</p><p><br/></p>`
        : mock.replyDraftHtml

  const editor = useEditor({
    extensions: [
      StarterKit,
      Link.configure({ openOnClick: false, autolink: true }),
      Placeholder.configure({ placeholder: '输入正文…' }),
    ],
    content: draftHtml,
    editorProps: {
      attributes: {
        class:
          'mail-body min-h-56 rounded-lg border bg-background p-4 text-sm leading-7 outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
      },
    },
  })

  function applyBodyMode(nextPlain: boolean, notify = true): void {
    bodyModeAppliedRef.current = true
    if (nextPlain === plainTextMode) return
    if (nextPlain && editor) {
      editor.commands.setContent(plainTextToHtml(editor.getText()))
    }
    setPlainTextMode(nextPlain)
    if (notify) {
      toast.info(
        nextPlain
          ? '已切换为纯文本模式，保存草稿和发送时仅使用纯文本正文'
          : '已切换为富文本模式',
      )
    }
  }

  useEffect(() => {
    if (!composePreferencesLoaded || bodyModeAppliedRef.current || paramDraftId) return
    bodyModeAppliedRef.current = true
    if (composePreferences.defaultBodyMode !== 'plain') return
    if (editor) editor.commands.setContent(plainTextToHtml(editor.getText()))
    setPlainTextMode(true)
  }, [
    composePreferences.defaultBodyMode,
    composePreferencesLoaded,
    editor,
    paramDraftId,
  ])

  const mapDraftAttachments = (items: MailDraft['attachments']): ComposeAttachment[] =>
    (items ?? []).map((item) => ({
      id: item.id,
      stagedId: item.id,
      name: item.name,
      size: formatComposeAttachmentSize(item.sizeBytes),
      sizeBytes: item.sizeBytes,
      kind: guessComposeAttachmentKind(item.name),
    }))

  // 草稿持久化：写入本地 outbox（state=draft），并支持从草稿列表恢复
  const persistDraft = async (silent: boolean) => {
    if (isMockSource) {
      if (!silent) toast.info('演示模式不写入本地草稿')
      return
    }
    if (needsOriginal && !originalReady) {
      if (!silent) toast.info(originalError ?? '原邮件仍在加载，完成后才能保存回复草稿')
      return
    }
    if (!accounts.length) {
      if (!silent) toast.error('请先添加邮箱账号后再保存草稿')
      return
    }
    const html = editor?.getHTML() ?? ''
    const { bodyText: text, bodyHtml } = serializeComposeBody(html, plainTextMode)
    if (!subject.trim() && !text.trim()) {
      if (!silent) toast.info('草稿内容为空，未保存')
      return
    }
    setDraftSaving(true)
    try {
      const draftPayload = {
        accountId: effectiveAccountId,
        draft: {
          subject,
          bodyText: text,
          bodyHtml,
          to: to.map((recipient) => recipient.email),
          cc: cc.map((recipient) => recipient.email),
          bcc: bcc.map((recipient) => recipient.email),
          signatureId: signature || undefined,
          attachments: attachments.map((attachment) => ({
            filename: attachment.name,
            size: attachment.sizeBytes,
            ...(attachment.stagedId ? { stagedId: attachment.stagedId } : {}),
          })),
        },
      }
      const res = await invoke('drafts:save', { id: draftId ?? undefined, ...draftPayload })
      if (res.ok) {
        setDraftId(res.draft.id)
        setDraftSavedAt(res.draft.updatedAt)
        if (!silent) {
          if (res.remoteSynced === false) {
            toast.warning(`草稿已保存到本地，但未同步到服务器：${res.remoteError ?? '请稍后重试'}`)
          } else {
            toast.success(`草稿已保存 ${formatClock(res.draft.updatedAt)}`)
          }
        }
        window.dispatchEvent(new Event('mailagent:drafts-changed'))
        window.dispatchEvent(new Event('mailagent:outbox-changed'))
      } else if (draftId && (res.code === 'CONFLICT' || res.code === 'NOT_FOUND')) {
        // P2-1：旧 id 指向已发送/已取消/已删除的记录。主进程已拒绝覆盖，这里显式另存为新草稿，
        // 既不静默制造重复行，也不丢失用户正在编辑的内容。
        const retry = await invoke('drafts:save', draftPayload)
        if (retry.ok) {
          setDraftId(retry.draft.id)
          setDraftSavedAt(retry.draft.updatedAt)
          if (!silent) {
            if (retry.remoteSynced === false) {
              toast.warning(`已另存为本地草稿，但未同步到服务器：${retry.remoteError ?? '请稍后重试'}`)
            } else {
              toast.info('原草稿已随发送终结，已另存为一篇新草稿')
            }
          }
          window.dispatchEvent(new Event('mailagent:drafts-changed'))
          window.dispatchEvent(new Event('mailagent:outbox-changed'))
        } else if (!silent) {
          toast.error(retry.message)
        }
      } else if (!silent) {
        toast.error(res.message)
      }
    } finally {
      setDraftSaving(false)
    }
  }

  const loadDrafts = async () => {
    const res = await invoke('drafts:list', {})
    setDrafts(res.ok ? res.drafts : [])
  }

  function restoreDraftBody(draft: MailDraft): void {
    bodyModeAppliedRef.current = true
    if (draft.bodyHtml) {
      editor?.commands.setContent(draft.bodyHtml)
      setPlainTextMode(false)
      return
    }
    if (draft.bodyText) {
      editor?.commands.setContent(plainTextToHtml(draft.bodyText))
      setPlainTextMode(true)
      return
    }
    setPlainTextMode(composePreferences.defaultBodyMode === 'plain')
  }

  const applyDraft = (draft: MailDraft) => {
    setDraftId(draft.id)
    setDraftSavedAt(draft.updatedAt)
    setAccountId(draft.accountId)
    setSubject(draft.subject)
    setTo(draft.to.map((email) => ({ name: email.split('@')[0], email })))
    setCc(draft.cc.map((email) => ({ name: email.split('@')[0], email })))
    setBcc(draft.bcc.map((email) => ({ name: email.split('@')[0], email })))
    signatureTouchedRef.current = true
    setSignature(draft.signatureId ?? '')
    setAttachments(mapDraftAttachments(draft.attachments))
    restoreDraftBody(draft)
    setDraftsOpen(false)
    toast.success(`已打开草稿 ${formatClock(draft.updatedAt)}`)
  }

  const deleteDraft = async (id: string) => {
    const res = await invoke('drafts:delete', { id })
    if (res.ok && res.deleted) {
      if (draftId === id) {
        setDraftId(null)
        setDraftSavedAt(null)
      }
      if (res.remoteCleanupFailed) {
        toast.warning(`本地草稿已删除，但服务器副本清理失败：${res.remoteCleanupError ?? '请稍后重试'}`)
      } else {
        toast.success('草稿已删除')
      }
      await loadDrafts()
      window.dispatchEvent(new Event('mailagent:drafts-changed'))
      window.dispatchEvent(new Event('mailagent:outbox-changed'))
    } else {
      toast.error('草稿删除失败')
    }
  }

  // 通过 ?draft=<id> 恢复草稿内容
  useEffect(() => {
    if (!editor || !paramDraftId || isMockSource) return
    let cancelled = false
    const timer = setTimeout(() => {
      void invoke('drafts:list', {}).then((res) => {
        if (cancelled || !res.ok) return
        const hit = res.drafts.find((item) => item.id === paramDraftId)
        if (!hit) return
        setDraftId(hit.id)
        setDraftSavedAt(hit.updatedAt)
        setAccountId(hit.accountId)
        if (useMailStore.getState().accounts.length === 0) void useMailStore.getState().loadMailbox()
        setSubject(hit.subject)
        setTo(hit.to.map((email) => ({ name: email.split('@')[0], email })))
        setCc(hit.cc.map((email) => ({ name: email.split('@')[0], email })))
        setBcc(hit.bcc.map((email) => ({ name: email.split('@')[0], email })))
        signatureTouchedRef.current = true
        setSignature(hit.signatureId ?? '')
        setAttachments(mapDraftAttachments(hit.attachments))
        restoreDraftBody(hit)
        toast.success(`已恢复草稿 ${formatClock(hit.updatedAt)}`)
      })
    }, 0)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [editor, paramDraftId, isMockSource])

  // 真实模式回复/回复全部/转发：从原邮件加载收件人、主题、正文引用并回填编辑器。
  // 加载完成前禁止编辑与发送，避免把空白模板误当成回复发出。
  useEffect(() => {
    if (!editor || !needsOriginal || !mailParam || !replyMode) return
    let cancelled = false
    setOriginalLoading(true)
    setOriginalError(null)
    setOriginalReady(false)
    void (async () => {
      try {
        const [threadRes, accountsRes] = await Promise.all([
          invoke('mail:getThread', { messageId: mailParam }),
          invoke('accounts:list'),
        ])
        if (cancelled) return
        if (!threadRes.ok) throw new Error(threadRes.message ?? '无法加载原邮件')
        const original = threadRes.messages.find((item) => item.id === mailParam)
        if (!original) throw new Error('原邮件不存在或已被删除')
        const accountDtos = accountsRes.ok ? accountsRes.accounts : []
        const storeAccounts = useMailStore.getState().accounts
        const ownEmails = Array.from(
          new Set(
            [
              ...accountDtos.map((item) => item.email),
              ...storeAccounts.map((item) => item.email),
            ].filter((value): value is string => Boolean(value)),
          ),
        )
        if (storeAccounts.length === 0 && accountDtos.length > 0) {
          void useMailStore.getState().loadMailbox()
        }
        const recipients = buildReplyRecipients(original, replyMode, ownEmails)
        setAccountId(original.accountId)
        setTo(recipients.to.map((item) => ({ name: item.name || item.email.split('@')[0], email: item.email })))
        setCc(recipients.cc.map((item) => ({ name: item.name || item.email.split('@')[0], email: item.email })))
        setBcc([])
        setShowCc(recipients.cc.length > 0)
        setSubject(buildComposeSubject(original.subject, replyMode))
        if (composePreferences.quoteOriginal) {
          editor.commands.setContent(buildQuotedReplyHtml(original, replyMode))
        } else {
          editor.commands.clearContent()
        }
        setOriginalReady(true)
        setOriginalLoading(false)
      } catch (error) {
        if (cancelled) return
        setOriginalError(error instanceof Error ? error.message : '无法加载原邮件')
        setOriginalLoading(false)
        setOriginalReady(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [composePreferences.quoteOriginal, editor, needsOriginal, mailParam, replyMode, originalReloadToken])

  useEffect(() => {
    if (!editor) return
    editor.setEditable(!needsOriginal || originalReady)
  }, [editor, needsOriginal, originalReady])

  const maxAttachmentBytes = composePreferences.attachmentLimitMb * 1024 * 1024
  const attachmentCheck = validateAttachments(attachments, maxAttachmentBytes)
  const selectedSignature = mailSignatures.find((item) => item.id === signature) ?? null
  const scheduleCheck = scheduled ? validateSendAt(sendAt) : { ok: true }
  const validation = canSendCompose({
    to: to.map((recipient) => recipient.email),
    attachments,
    scheduled,
    sendAt,
    sending,
    maxAttachmentBytes,
  })

  function applyTemplate(template: MailTemplate) {
    if (!editor) return
    if (!subject.trim() && template.subject.trim()) setSubject(template.subject)
    const body = template.body.trim()
    if (body) editor.chain().focus().insertContent(plainTextToHtml(body)).run()
    toast.success(`已插入模板「${template.name}」`)
  }

  function exec(command: string, label?: string) {
    if (!editor) return
    const chain = editor.chain().focus()
    switch (command) {
      case 'bold':
        chain.toggleBold().run()
        break
      case 'italic':
        chain.toggleItalic().run()
        break
      case 'strikeThrough':
        chain.toggleStrike().run()
        break
      case 'insertUnorderedList':
        chain.toggleBulletList().run()
        break
      case 'insertOrderedList':
        chain.toggleOrderedList().run()
        break
      case 'formatBlock':
        chain.toggleBlockquote().run()
        break
      case 'outdent':
        chain.liftListItem('listItem').run()
        break
      default:
        toast.info(`「${label ?? command}」将在后续版本支持`)
        return
    }
    if (label) toast.success(`已应用：${label}`)
  }

  function clearFormatting() {
    editor?.chain().focus().unsetAllMarks().clearNodes().run()
    toast.success('已清除选区格式')
  }

  async function runPolish(action: LivePolishAction, text: string) {
    setPolishAction(action)
    setPolishLoading(true)
    setPolishError(null)
    try {
      const res = await invoke('ai:mail:rewrite', { text, action })
      if (!res.ok) {
        setPolishResult(null)
        setPolishError(res.message ?? 'AI 改写失败')
        return
      }
      setPolishResult(res.result as LivePolishResult)
    } catch {
      setPolishResult(null)
      setPolishError('无法连接本地服务，AI 改写失败')
    } finally {
      setPolishLoading(false)
    }
  }

  function openPolish() {
    if (source === 'mock') {
      setPolishOpen(true)
      return
    }
    if (!aiConfigured) {
      toast.error('尚未配置 AI 服务，无法进行 AI 润色；可在设置 → AI 服务中配置')
      return
    }
    if (!editor) return
    const { from, to } = editor.state.selection
    const selected = from !== to ? editor.state.doc.textBetween(from, to, '\n').trim() : ''
    const text = selected || htmlToPlainText(editor.getHTML()).trim()
    if (!text) {
      toast.error('当前正文为空，无法进行 AI 润色')
      return
    }
    setPolishText(text)
    setPolishRange(selected ? { from, to } : null)
    setPolishAction('polish')
    setPolishResult(null)
    setPolishError(null)
    setPolishOpen(true)
    void runPolish('polish', text)
  }

  function applyPolish() {
    if (!editor || !polishResult || polishResult.skipped || polishLoading) return
    const html = plainTextToHtml(polishResult.text)
    if (polishRange) {
      editor.chain().focus().deleteRange(polishRange).insertContent(html).run()
    } else {
      editor.commands.setContent(html)
    }
    setPolishOpen(false)
    toast.success('已替换到编辑器，可 Ctrl+Z 撤销')
  }

  function addRecipient() {
    const raw = toInput.trim()
    if (!raw) return
    if (!isValidEmail(raw)) {
      setToInvalid(true)
      toast.error('收件人邮箱格式不正确')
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

  function addCcRecipient() {
    const raw = ccInput.trim()
    if (!raw) return
    if (!isValidEmail(raw)) {
      toast.error('抄送邮箱格式不正确')
      return
    }
    setCc((prev) => (prev.some((item) => item.email === raw) ? prev : [...prev, { name: raw.split('@')[0], email: raw }]))
    setCcInput('')
  }

  function addBccRecipient() {
    const raw = bccInput.trim()
    if (!raw) return
    if (!isValidEmail(raw)) {
      toast.error('密送邮箱格式不正确')
      return
    }
    setBcc((prev) => (prev.some((item) => item.email === raw) ? prev : [...prev, { name: raw.split('@')[0], email: raw }]))
    setBccInput('')
  }

  async function openContactPicker() {
    if (source === 'live') {
      try {
        const res = await invoke('contacts:list', {})
        if (res.ok) {
          setPickerContacts(
            res.contacts
              .filter((contact) => contact.emails.length > 0)
              .map((contact) => ({
                id: contact.id,
                name: contact.name || contact.emails[0],
                email: contact.emails[0],
                company: contact.company,
                groups: contact.groups.map((group) => group.name),
              })),
          )
        }
      } catch {
        toast.error('无法读取通讯录')
      }
    }
    setContactOpen(true)
  }

  async function addAttachment() {
    if (isMockSource) {
      if (!mock.extraAttachment) return
      if (attachments.some((item) => item.id === mock.extraAttachment?.id)) return
      const incoming = mock.extraAttachment
      const next = [...attachments, incoming]
      const check = validateAttachments(next, maxAttachmentBytes)
      if (!check.ok) {
        toast.error(check.error ?? '附件超过 25MB 上限')
        return
      }
      setAttachments(next)
      toast.success('已添加附件（单封总大小上限 25MB）')
      return
    }
    if (pickingAttachments) return
    setPickingAttachments(true)
    try {
      const res = await invoke('compose:pickAttachments', {})
      if (!res.ok) {
        toast.error(res.message ?? '无法选择附件')
        return
      }
      if (res.attachments.length === 0) return
      const incoming: ComposeAttachment[] = res.attachments.map((item) => ({
        id: item.id,
        stagedId: item.id,
        name: item.name,
        size: formatComposeAttachmentSize(item.sizeBytes),
        sizeBytes: item.sizeBytes,
        kind: guessComposeAttachmentKind(item.name),
      }))
      const next = [...attachments, ...incoming]
      const check = validateAttachments(next, maxAttachmentBytes)
      if (!check.ok) {
        await invoke('compose:discardAttachments', { ids: incoming.map((item) => item.id) })
        toast.error(check.error ?? '附件超过 25MB 上限')
        return
      }
      setAttachments(next)
      toast.success(`已添加 ${incoming.length} 个附件（单封总大小上限 25MB）`)
    } catch (error) {
      toast.error(error instanceof Error ? `添加附件失败：${error.message}` : '添加附件失败')
    } finally {
      setPickingAttachments(false)
    }
  }

  async function removeAttachment(id: string) {
    const target = attachments.find((item) => item.id === id)
    setAttachments((prev) => prev.filter((item) => item.id !== id))
    // 已保存的草稿仍引用暂存文件，等下次保存草稿时由主进程做差异清理；未保存会话可直接删除。
    if (!isMockSource && !draftId && target?.stagedId) {
      try {
        await invoke('compose:discardAttachments', { ids: [target.stagedId] })
      } catch {
        // 清理失败不影响写信；暂存目录中的孤立文件不会发送
      }
    }
  }

  function resetComposeAfterSend() {
    sendTokenRef.current =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `compose-${Date.now()}`
    setDraftId(null)
    setDraftSavedAt(null)
    setSubject('')
    setTo([])
    setCc([])
    setBcc([])
    setShowCc(false)
    setShowBcc(false)
    setToInput('')
    setCcInput('')
    setBccInput('')
    setToInvalid(false)
    setAttachments([])
    setScheduled(false)
    setSendAt(defaultSendAt)
    setSendError(null)
    setMaybeSentId(null)
    setOriginalError(null)
    setOriginalLoading(false)
    setOriginalReady(true)
    bodyModeAppliedRef.current = true
    setPlainTextMode(composePreferences.defaultBodyMode === 'plain')
    editor?.commands.clearContent()
    navigate('/compose?mode=new', { replace: true })
  }

  async function send() {
    if (needsOriginal && !originalReady) {
      toast.error(originalError ?? '正在加载原邮件，请稍候再发送')
      return
    }
    if (!validation.canSend) {
      const firstReason = validation.reasons[0] ?? '请检查邮件内容'
      if (firstReason.includes('收件人')) setToInvalid(true)
      toast.error(firstReason)
      return
    }
    setSending(true)
    const html = editor?.getHTML() ?? ''
    const { bodyText, bodyHtml } = serializeComposeBody(html, plainTextMode)
    const draft: ComposeDraft = {
      accountId: effectiveAccountId,
      to: to.map((recipient) => recipient.email),
      cc: cc.map((recipient) => recipient.email),
      bcc: bcc.map((recipient) => recipient.email),
      subject,
      bodyHtml,
      bodyText,
      signatureId: signature || undefined,
      attachments: attachments.map((attachment) => ({
        id: attachment.id,
        name: attachment.name,
        sizeBytes: attachment.sizeBytes,
        ...(attachment.stagedId ? { stagedId: attachment.stagedId } : {}),
      })),
      scheduled,
      sendAt,
    }
    if (source === 'mock') {
      window.setTimeout(() => {
        setSending(false)
        toast.success(
          scheduled ? '定时邮件已保存到本地发件箱' : '邮件已加入发送队列，发送成功后写入已发送'
        )
        navigate('/mail')
      }, 900)
      return
    }
    try {
      const payload = buildOutboxRequest(draft, draftId ?? sendTokenRef.current)
      if (draftId) payload.draftId = draftId
      const res = await invoke('send:queue', payload)
      if (res.ok) {
        notifyOutboxChanged()
        if (res.state === 'sent') {
          setSendError(null)
          if (res.remoteDraftCleanupFailed) {
            toast.warning(`邮件已发送，但服务器草稿副本清理失败：${res.remoteDraftCleanupError ?? '请稍后重试'}`)
          } else {
            toast.success('邮件已发送')
          }
          if (composePreferences.afterSend === 'stay') resetComposeAfterSend()
          else navigate('/mail')
          return
        }
        if (res.state === 'scheduled') {
          setSendError(null)
          if (res.remoteDraftCleanupFailed) {
            toast.warning(`定时邮件已保存，但服务器草稿副本清理失败：${res.remoteDraftCleanupError ?? '请稍后重试'}`)
          } else {
            toast.success('定时邮件已保存到本地发件箱')
          }
          if (composePreferences.afterSend === 'stay') resetComposeAfterSend()
          else navigate('/mail')
          return
        }
        if (res.state === 'maybe_sent') {
          // 连接在 DATA 之后中断：服务端可能已收下，禁止自动重试，交用户确认
          setSendError(null)
          setMaybeSentId(res.id)
          toast.warning('发送结果待确认：邮件可能已发出')
          return
        }
        const kept = preserveDraftOnFailure(
          draft,
          res.error ?? `邮件尚未发送（状态：${res.state}），已保留草稿`
        )
        setSendError(kept.error)
        toast.error(`发送未完成：${kept.error}`)
      } else {
        const kept = preserveDraftOnFailure(draft, res.message ?? '发送失败')
        setSendError(kept.error)
        toast.error(`已保留草稿：${kept.error}`)
      }
    } catch {
      const kept = preserveDraftOnFailure(draft, '无法连接本地服务，草稿已保留')
      setSendError(kept.error)
      toast.error(kept.error)
    } finally {
      setSending(false)
    }
  }

  // 确认「可能已发出」的邮件确实送达：置为已发送，不再重发
  const confirmMaybeSent = async () => {
    if (!maybeSentId) return
    const res = await invoke('send:confirm', { id: maybeSentId })
    if (res.ok) {
      setMaybeSentId(null)
      notifyOutboxChanged()
      toast.success('已确认发出，不再重发')
      navigate('/mail')
      return
    }
    toast.error(res.message ?? '确认失败')
  }

  // 用户显式选择「仍要重新发送」：需要二次确认，避免误触发重复投递
  const resendMaybeSent = async () => {
    if (!maybeSentId) return
    if (!window.confirm('这封邮件可能已经发出。确认要再发送一次吗？收件人可能会收到两封。')) return
    setSending(true)
    try {
      const res = await invoke('send:retry', { id: maybeSentId, force: true })
      if (res.ok && res.state === 'sent') {
        setMaybeSentId(null)
        notifyOutboxChanged()
        toast.success('邮件已重新发送')
        navigate('/mail')
        return
      }
      toast.error(res.ok ? `发送未完成（${res.state}），请稍后确认` : res.message ?? '重发失败')
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="flex h-full flex-col bg-muted/40 p-2">
      <div className="mx-auto flex h-full w-full max-w-[1120px] flex-col overflow-hidden rounded-xl border bg-card shadow-sm">
        <div className="flex h-10 shrink-0 items-center justify-between border-b bg-muted/30 px-3">
          <div className="flex items-center gap-2">
            <PenLineIcon className="size-4 text-primary" />
            <span className="text-sm font-medium">{title}</span>
            <Badge variant="outline" className="text-[10px]">
              {draftSaving
                ? '草稿保存中…'
                : draftSavedAt
                  ? `草稿已保存 ${formatClock(draftSavedAt)}`
                  : '未保存草稿'}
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
          {maybeSentId && (
            <Alert className="m-3 mb-0 border-amber-500/50 bg-amber-50/60">
              <AlertTitle>这封邮件可能已经发出</AlertTitle>
              <AlertDescription className="flex flex-wrap items-center gap-2">
                <span>
                  发送过程中连接中断或超时，服务端可能已接收。请先到「已发送」或收件人处确认，再决定是否重发。
                </span>
                <Button variant="outline" size="xs" onClick={() => void confirmMaybeSent()}>
                  确认已发出
                </Button>
                <Button variant="destructive" size="xs" disabled={sending} onClick={() => void resendMaybeSent()}>
                  仍要重新发送
                </Button>
              </AlertDescription>
            </Alert>
          )}
          {sendError && (
            <Alert variant="destructive" className="m-3 mb-0">
              <AlertTitle>上次发送失败：{sendError}</AlertTitle>
              <AlertDescription className="flex flex-wrap items-center gap-2">
                <span>
                  邮件保留在本地发件箱。请检查收件人地址后重新发送；已发送成功部分不会重复发送。
                </span>
                <Button variant="outline" size="xs" onClick={() => void send()}>
                  重试发送
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => document.getElementById('compose-to-input')?.focus()}
                >
                  修改收件人
                </Button>
              </AlertDescription>
            </Alert>
          )}
          {originalLoading && (
            <Alert className="m-3 mb-0">
              <Spinner data-icon="inline-start" />
              <AlertTitle>正在加载原邮件…</AlertTitle>
              <AlertDescription>
                正在读取原邮件的收件人、主题与正文引用，加载完成前无法编辑或发送。
              </AlertDescription>
            </Alert>
          )}
          {originalError && (
            <Alert variant="destructive" className="m-3 mb-0">
              <AlertTitle>无法加载原邮件</AlertTitle>
              <AlertDescription className="flex flex-wrap items-center gap-2">
                <span>{originalError}。为避免误发空白回复，当前已暂停编辑与发送。</span>
                <Button variant="outline" size="xs" onClick={() => setOriginalReloadToken((value) => value + 1)}>
                  重试
                </Button>
                <Button variant="ghost" size="xs" onClick={() => navigate('/mail')}>
                  返回邮件
                </Button>
              </AlertDescription>
            </Alert>
          )}

          <div className="flex flex-col gap-2 border-b px-4 py-3">
            <div className="flex items-center gap-2 text-sm">
              <span className="w-14 shrink-0 text-xs text-muted-foreground">发件人</span>
              <Select value={effectiveAccountId} onValueChange={setAccountId}>
                <SelectTrigger size="sm" className="min-w-64">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {accounts.length === 0 ? (
                      <SelectItem value="work" disabled>
                        暂无可用发件账号（请先添加账号）
                      </SelectItem>
                    ) : (
                      accounts.map((account) => (
                        <SelectItem
                          key={account.id}
                          value={account.id}
                          disabled={account.protocol === 'POP3/SMTP'}
                        >
                          {account.name} &lt;{account.email}&gt;
                          {account.protocol === 'POP3/SMTP' ? '（仅收信）' : ''}
                        </SelectItem>
                      ))
                    )}
                  </SelectGroup>
                </SelectContent>
              </Select>
              {replyMode && mailParam && (
                <span className="ml-auto text-[11px] text-muted-foreground">
                  回复 / 转发将自动引用原文
                </span>
              )}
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
                  id="compose-to-input"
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
                  <Button variant="ghost" size="xs" onClick={() => void openContactPicker()}>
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
                  <Input
                    value={ccInput}
                    onChange={(event) => setCcInput(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ',' || event.key === ';') {
                        event.preventDefault()
                        addCcRecipient()
                      }
                    }}
                    placeholder="输入抄送邮箱，Enter 确认"
                    className="h-7 min-w-44 flex-1 border-0 bg-transparent px-1 shadow-none focus-visible:ring-0"
                  />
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
                  <Input
                    value={bccInput}
                    onChange={(event) => setBccInput(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ',' || event.key === ';') {
                        event.preventDefault()
                        addBccRecipient()
                      }
                    }}
                    placeholder="输入密送邮箱，Enter 确认"
                    className="h-7 min-w-44 flex-1 border-0 bg-transparent px-1 shadow-none focus-visible:ring-0"
                  />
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

          {ai && source === 'live' && !aiConfigured && (
            <div className="flex flex-wrap items-center gap-2 border-b bg-warning/10 px-4 py-1.5 text-xs">
              <SparklesIcon className="size-3.5 text-muted-foreground" />
              <span className="font-medium">未配置 AI 服务</span>
              <span className="text-muted-foreground">
                无法生成 AI 草稿；可在设置 → AI 服务中配置后重试，系统不会伪造 AI 内容。
              </span>
            </div>
          )}
          {ai && source === 'live' && aiConfigured && !useAiFixture && (
            <div className="flex flex-wrap items-center gap-2 border-b bg-warning/10 px-4 py-1.5 text-xs">
              <SparklesIcon className="size-3.5 text-muted-foreground" />
              <span className="font-medium">AI 草稿可从邮件阅读区「AI 回复」生成</span>
              <span className="text-muted-foreground">
                生成后点「插入编辑器」会作为本地草稿打开；当前写信页不提供一键生成，也不会用示例内容冒充 AI 结果。
              </span>
            </div>
          )}
          {useAiFixture && (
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
                <Button variant="ghost" size="xs" onClick={openPolish}>
                  润色
                </Button>
              </div>
            </div>
          )}

          <div
            className={
              plainTextMode
                ? 'hidden'
                : 'flex flex-wrap items-center gap-0.5 border-b bg-muted/20 px-3 py-1.5'
            }
          >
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
            <Button variant="ghost" size="sm" className="text-xs" onClick={clearFormatting}>
              清除格式
            </Button>
            <Separator orientation="vertical" className="mx-1 h-4" />
            <Button variant="ghost" size="sm" className="text-xs" onClick={() => setTemplateOpen(true)}>
              <FileTextIcon data-icon="inline-start" />
              模板
            </Button>
            <Button variant="ghost" size="sm" className="text-xs" onClick={openPolish}>
              <WandSparklesIcon data-icon="inline-start" />
              AI 润色
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto text-xs"
              onClick={() => applyBodyMode(true)}
            >
              纯文本
            </Button>
          </div>

          {plainTextMode && (
            <div className="flex flex-wrap items-center gap-2 border-b bg-muted/20 px-3 py-1.5 text-xs">
              <Badge variant="outline" className="text-[10px]">
                纯文本模式
              </Badge>
              <span className="text-muted-foreground">
                格式工具栏已隐藏；保存草稿和发送时仅使用纯文本正文，不再包含 HTML。
              </span>
              <div className="ml-auto flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-xs"
                  onClick={() => setTemplateOpen(true)}
                >
                  <FileTextIcon data-icon="inline-start" />
                  模板
                </Button>
                <Button variant="ghost" size="sm" className="text-xs" onClick={openPolish}>
                  <WandSparklesIcon data-icon="inline-start" />
                  AI 润色
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="text-xs"
                  onClick={() => applyBodyMode(false)}
                >
                  切换到富文本
                </Button>
              </div>
            </div>
          )}

          <div className="px-4 py-3">
            <EditorContent editor={editor} />
            {mode !== 'new' && mock.replyQuoteText && (
              <div className="mt-2 rounded-lg border-l-2 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                <span className="font-medium">引用原文（可折叠）</span>
                <p className="mt-1">
                  {mock.replyQuoteFrom}
                  <br />
                  {mock.replyQuoteText}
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
                  onClick={() => void removeAttachment(a.id)}
                >
                  <XIcon className="size-3" />
                </button>
              </span>
            ))}
            <Button
              variant="outline"
              size="xs"
              disabled={pickingAttachments}
              onClick={() => void addAttachment()}
            >
              {pickingAttachments ? '选择中…' : '+ 添加附件'}
            </Button>
            <span
              className={
                attachmentCheck.ok ? 'text-muted-foreground' : 'text-destructive'
              }
            >
              总大小{' '}
              {attachmentCheck.totalBytes >= 1024 * 1024
                ? `${(attachmentCheck.totalBytes / (1024 * 1024)).toFixed(1)} MB`
                : `${Math.max(1, Math.round(attachmentCheck.totalBytes / 1024))} KB`}{' '}
              / {composePreferences.attachmentLimitMb} MB
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground">签名</span>
            <Select
              value={signature || '__none__'}
              onValueChange={(value) => {
                signatureTouchedRef.current = true
                setSignature(value === '__none__' ? '' : value)
              }}
            >
              <SelectTrigger size="sm" className="w-36">
                <SelectValue placeholder="选择签名" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {mailSignatures.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.name}
                    </SelectItem>
                  ))}
                  <SelectItem value="__none__">无签名</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
            {selectedSignature && (
              <span
                className="max-w-[18rem] truncate text-[11px] text-muted-foreground"
                title={selectedSignature.content}
              >
                {selectedSignature.content.replace(/\n/g, ' ')}
              </span>
            )}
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
            <span
              className={
                scheduleCheck.ok ? 'text-[11px] text-muted-foreground' : 'text-[11px] text-destructive'
              }
            >
              {scheduleCheck.ok ? '最小提前 5 分钟' : scheduleCheck.error}
            </span>

            <div className="ml-auto flex items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setOutboxOpen(true)}
              >
                发件箱
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  void loadDrafts()
                  setDraftsOpen(true)
                }}
              >
                草稿箱
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void persistDraft(false)}
                disabled={draftSaving || (needsOriginal && !originalReady)}
              >
                {draftSaving ? <Spinner data-icon="inline-start" /> : null}
                保存草稿
              </Button>
              <Button size="sm" onClick={send} disabled={sending || (needsOriginal && !originalReady)}>
                {sending ? <Spinner data-icon="inline-start" /> : <SendIcon data-icon="inline-start" />}
                发送
              </Button>
            </div>
          </div>
          {useAiFixture && (
            <p className="text-right text-[11px] text-warning">发送前请核对 AI 生成内容</p>
          )}
        </div>
      </div>

      <TemplateDialog
        open={templateOpen}
        onOpenChange={setTemplateOpen}
        templates={visibleTemplates}
        onApply={applyTemplate}
      />
      <OutboxDialog open={outboxOpen} onOpenChange={setOutboxOpen} />
      <ContactPickerDialog
        open={contactOpen}
        onOpenChange={setContactOpen}
        contacts={pickerContacts}
        onPick={(c) =>
          setTo((prev) => (prev.some((x) => x.email === c.email) ? prev : [...prev, c]))
        }
      />
      {isMockSource ? (
        <PolishDialog open={polishOpen} onOpenChange={setPolishOpen} />
      ) : (
        <LivePolishDialog
          open={polishOpen}
          onOpenChange={setPolishOpen}
          text={polishText}
          action={polishAction}
          result={polishResult}
          loading={polishLoading}
          error={polishError}
          onActionChange={(action) => void runPolish(action, polishText)}
          onRetry={() => void runPolish(polishAction, polishText)}
          onApply={applyPolish}
        />
      )}
      <Dialog open={draftsOpen} onOpenChange={setDraftsOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>本地草稿</DialogTitle>
            <DialogDescription>
              草稿保存在本机，可随时打开继续编辑；不会自动发送。
            </DialogDescription>
          </DialogHeader>
          {drafts.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">暂无草稿</p>
          ) : (
            <div className="app-scroll flex max-h-80 flex-col gap-2 overflow-y-auto">
              {drafts.map((draft) => (
                <div key={draft.id} className="flex items-center justify-between gap-2 rounded-lg border p-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{draft.subject || '（无主题）'}</p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {formatClock(draft.updatedAt)} · {draft.to.join(', ') || '未填写收件人'}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button variant="outline" size="xs" onClick={() => applyDraft(draft)}>
                      打开
                    </Button>
                    <Button variant="ghost" size="xs" onClick={() => void deleteDraft(draft.id)}>
                      删除
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
