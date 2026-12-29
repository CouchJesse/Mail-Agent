import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArchiveIcon,
  CalendarDaysIcon,
  ChevronDownIcon,
  DownloadIcon,
  EyeOffIcon,
  ForwardIcon,
  ImageIcon,
  MailOpenIcon,
  MessageSquareIcon,
  ReplyAllIcon,
  ReplyIcon,
  SparklesIcon,
  StarIcon,
  TagIcon,
  Trash2Icon,
  WandSparklesIcon,
} from 'lucide-react'
import { toast } from 'sonner'

import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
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
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Spinner } from '@/components/ui/spinner'
import { FileIconBadge, ImportantBadge, LabelChip } from '@/components/shared/bits'
import { DraftPreviewCard } from '@/components/mail/DraftPreviewCard'
import { MailHtmlView } from '@/components/mail/MailHtmlView'
import { SummaryCard } from '@/components/mail/SummaryCard'
import { invoke } from '@/lib/ipc'
import {
  attachmentPreviewKind,
  imageMimeForPreview,
  MAX_DOCUMENT_PREVIEW_BYTES,
  MAX_IMAGE_PREVIEW_BYTES,
  MAX_TEXT_PREVIEW_BYTES,
  truncateTextPreview,
} from '@/lib/attachmentPreview'
import {
  attachmentStateMeta,
  isQuoteCollapsed,
  prepareMailHtml,
  resolveAttachmentState,
  splitQuotedHtml,
} from '@/lib/sanitize'
import { buildSidebarLabels, resolveFolderRole, sortSidebarFolders } from '@/lib/mailView'
import type { Email } from '@/lib/mock-data'
import { mapMessageDto, useMailStore } from '@/stores/mailStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { cn } from '@/lib/utils'
import type { CalendarDto, IcsEventInfo, IcsParseResult } from '../../../shared/p6Contracts'

type ReadingAttachment = Email['attachments'][number]

type AttachmentPreviewState =
  | { attachment: ReadingAttachment; status: 'loading' }
  | { attachment: ReadingAttachment; status: 'error'; error: string }
  | { attachment: ReadingAttachment; status: 'image'; dataUrl: string }
  | { attachment: ReadingAttachment; status: 'text'; text: string; truncated: boolean; extracted?: boolean }

function formatInviteTime(event: IcsEventInfo): string {
  const start = new Date(event.startAt)
  const end = new Date(event.endAt)
  if (event.allDay) return `${start.toLocaleDateString('zh-CN')} 全天`
  const format = (date: Date) =>
    date.toLocaleString('zh-CN', {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
  return `${format(start)} – ${format(end)}`
}

function JoinMeetingDialog({
  open,
  onOpenChange,
  preview,
  icsText,
  sourceMessageId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  preview: IcsParseResult | null
  icsText: string
  sourceMessageId: string | null
}) {
  const [calendars, setCalendars] = useState<CalendarDto[]>([])
  const [calendarId, setCalendarId] = useState('')
  const [busy, setBusy] = useState(false)
  const primary = preview?.events.find((event) => !event.cancelled) ?? preview?.events[0]
  const attendees = primary?.attendees ?? []

  useEffect(() => {
    if (!open) return
    let cancelled = false
    void invoke('calendar:list', {})
      .then((response) => {
        if (cancelled || !response.ok) {
          if (!cancelled && !response.ok) toast.error(response.message ?? '加载日历失败')
          return
        }
        setCalendars(response.calendars)
        setCalendarId((previous) => {
          if (response.calendars.some((calendar) => calendar.id === previous)) return previous
          return (
            response.calendars.find((calendar) => calendar.isDefault)?.id ??
            response.calendars[0]?.id ??
            ''
          )
        })
      })
      .catch(() => {
        if (!cancelled) toast.error('加载日历失败')
      })
    return () => {
      cancelled = true
    }
  }, [open])

  async function applyInvite() {
    if (!icsText || !calendarId) {
      toast.error('请选择目标日历')
      return
    }
    setBusy(true)
    try {
      const response = await invoke('calendar:icsApply', {
        icsText,
        calendarId,
        ...(sourceMessageId ? { sourceMessageId } : {}),
      })
      if (!response.ok) {
        toast.error(response.message ?? '加入日历失败')
        return
      }
      toast.success(response.result.message)
      onOpenChange(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '加入日历失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>加入日历</DialogTitle>
          <DialogDescription>
            {primary
              ? `${primary.summary} · ${formatInviteTime(primary)}${attendees.length > 0 ? ` · 参与人：${attendees.slice(0, 3).join('、')}${attendees.length > 3 ? ' 等' : ''}` : ''}`
              : '将来源邮件的日历邀请加入本地日历'}
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel>目标日历</FieldLabel>
            <Select value={calendarId} onValueChange={setCalendarId} disabled={calendars.length === 0}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {calendars.map((calendar) => (
                    <SelectItem key={calendar.id} value={calendar.id}>
                      {calendar.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            {calendars.length === 0 && (
              <p className="text-xs text-muted-foreground">请先在日历页创建或加载日历。</p>
            )}
          </Field>
          <p className="text-xs text-muted-foreground">提醒时间沿用 ICS 邀请中的设置；加入前请核对日程详情。</p>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button onClick={() => void applyInvite()} disabled={busy || !calendarId}>
            {busy ? '加入中…' : '确认加入'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ReadingPane({
  email,
  summaryOpen,
  draftOpen,
  onToggleSummary,
  onToggleDraft,
  onDelete,
}: {
  email: Email
  summaryOpen: boolean
  draftOpen: boolean
  onToggleSummary: () => void
  onToggleDraft: () => void
  onDelete: (email: Email) => void
}) {
  const navigate = useNavigate()
  const source = useMailStore((state) => state.source)
  const accounts = useMailStore((state) => state.accounts)
  const storeEmails = useMailStore((state) => state.emails)
  const storeLabels = useMailStore((state) => state.labels)
  const patchEmailLocal = useMailStore((state) => state.patchEmailLocal)
  const aiConfigured = useSettingsStore((state) => state.aiConfigured)
  const [meetingOpen, setMeetingOpen] = useState(false)
  const [icsPreview, setIcsPreview] = useState<IcsParseResult | null>(null)
  const [icsText, setIcsText] = useState('')
  const [icsLoading, setIcsLoading] = useState(false)
  const [imagesAllowed, setImagesAllowed] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [quoteOpen, setQuoteOpen] = useState(false)
  const [starred, setStarred] = useState(email.starred)

  useEffect(() => {
    setMeetingOpen(false)
    setIcsPreview(null)
    setIcsText('')
  }, [email.id])
  const [selectedLabels, setSelectedLabels] = useState<string[]>(
    email.labels.map((l) => l.name)
  )
  const [newLabelOpen, setNewLabelOpen] = useState(false)
  const [newLabelName, setNewLabelName] = useState('')
  const [newLabelBusy, setNewLabelBusy] = useState(false)
  const [threadMessages, setThreadMessages] = useState<Email[] | null>(null)
  const [downloadingAttachmentId, setDownloadingAttachmentId] = useState<string | null>(null)
  const [downloadingAll, setDownloadingAll] = useState(false)
  const [previewState, setPreviewState] = useState<AttachmentPreviewState | null>(null)
  const previewRequestRef = useRef(0)

  useEffect(() => {
    if (source !== 'live') return
    let cancelled = false
    void (async () => {
      try {
        const res = await invoke('mail:getThread', { messageId: email.id })
        if (!cancelled && res.ok) setThreadMessages(res.messages.map(mapMessageDto))
      } catch {
        // 阅读区降级为列表摘要正文
      }
    })()
    return () => {
      cancelled = true
    }
  }, [email.id, source])

  const labelOptions = useMemo(
    () => buildSidebarLabels(storeLabels, storeEmails),
    [storeLabels, storeEmails]
  )
  const moveTargets = useMemo(() => {
    const account = accounts.find((item) => item.id === email.accountId)
    if (!account) return []
    return sortSidebarFolders(account.folders).filter((folder) => {
      const role = resolveFolderRole(folder)
      return (
        folder.id !== email.folderId &&
        role !== 'inbox' &&
        role !== 'sent' &&
        role !== 'drafts'
      )
    })
  }, [accounts, email.accountId, email.folderId])
  const accountName =
    accounts.find((account) => account.id === email.accountId)?.name ?? email.accountId

  const rawHtml = useMemo(() => {
    const liveMessage = threadMessages?.find((item) => item.id === email.id)
    if (liveMessage?.bodyHtml) return liveMessage.bodyHtml
    const sourceEmail = liveMessage ?? email
    if (sourceEmail.bodyHtml) return sourceEmail.bodyHtml
    return sourceEmail.body
      .map((paragraph) =>
        paragraph.trim().startsWith('<ul') ? paragraph : `<p>${paragraph}</p>`
      )
      .join('')
  }, [threadMessages, email])

  const remoteImageCount = useMemo(
    () => prepareMailHtml(rawHtml, false).remoteImages.length,
    [rawHtml]
  )

  const quoteSplit = useMemo(() => splitQuotedHtml(rawHtml), [rawHtml])

  const historyMessages = useMemo(() => {
    if (source === 'live' && threadMessages) {
      return threadMessages
        .filter((item) => item.id !== email.id)
        .map((item) => ({
          id: item.id,
          from: item.from,
          time: item.timeFull || item.time,
          body: item.bodyHtml ? item.bodyHtml : item.body.join('\n'),
          html: Boolean(item.bodyHtml),
        }))
    }
    return (email.thread ?? []).slice(1).map((item) => ({
      id: item.id,
      from: item.from,
      time: item.time,
      body: item.body,
      html: false,
    }))
  }, [source, threadMessages, email])

  const icsAttachment = email.attachments.find((a) => a.kind === 'calendar')
  const quoteCollapsed = isQuoteCollapsed(quoteOpen, quoteSplit.hasQuote)

  function base64ToBytes(contentBase64: string): Uint8Array<ArrayBuffer> {
    const binary = atob(contentBase64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
    return bytes
  }

  function saveAttachmentToDisk(name: string, contentType: string, contentBase64: string) {
    const bytes = base64ToBytes(contentBase64)
    const url = URL.createObjectURL(new Blob([bytes], { type: contentType || 'application/octet-stream' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = name
    anchor.rel = 'noopener'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }

  async function fetchAttachment(
    attachment: ReadingAttachment,
  ): Promise<
    | { ok: true; attachment: { name: string; contentType: string; size: number; contentBase64: string } }
    | { ok: false; message: string }
  > {
    if (source !== 'live') {
      return { ok: false, message: '演示模式不提供真实附件下载或预览' }
    }
    try {
      const res = await invoke('mail:downloadAttachment', {
        messageId: email.id,
        attachmentId: attachment.id,
      })
      if (!res.ok) {
        return { ok: false, message: res.message ?? `无法获取 ${attachment.name}` }
      }
      return { ok: true, attachment: res.attachment }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? `获取附件失败：${error.message}` : '获取附件失败，请稍后重试' }
    }
  }

  async function openIcsInvite() {
    if (!icsAttachment || icsLoading) return
    setIcsLoading(true)
    try {
      const fetched = await fetchAttachment(icsAttachment)
      if (!fetched.ok) {
        toast.error(fetched.message)
        return
      }
      const bytes = base64ToBytes(fetched.attachment.contentBase64)
      if (bytes.length > 1_000_000) {
        toast.error('日历邀请文件超过 1MB，无法解析，请下载后查看')
        return
      }
      const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
      const preview = await invoke('calendar:icsPreview', { icsText: text })
      if (!preview.ok) {
        toast.error(preview.message ?? '解析日历邀请失败')
        return
      }
      if (preview.events.length === 0) {
        toast.info('未在日历邀请中找到日程')
        return
      }
      setIcsText(text)
      setIcsPreview(preview)
      setMeetingOpen(true)
    } catch (error) {
      toast.error(error instanceof Error ? `解析日历邀请失败：${error.message}` : '解析日历邀请失败')
    } finally {
      setIcsLoading(false)
    }
  }

  async function downloadAttachment(attachment: ReadingAttachment): Promise<boolean> {
    const fetched = await fetchAttachment(attachment)
    if (!fetched.ok) {
      toast.error(fetched.message)
      return false
    }
    saveAttachmentToDisk(
      fetched.attachment.name,
      fetched.attachment.contentType,
      fetched.attachment.contentBase64,
    )
    toast.success(`已开始下载 ${fetched.attachment.name}`)
    return true
  }

  async function previewAttachment(attachment: ReadingAttachment) {
    const kind = attachmentPreviewKind(attachment.name)
    if (kind === 'unsupported') {
      toast.info('此类型暂不支持内联预览，请下载后在本地打开')
      return
    }
    const requestId = previewRequestRef.current + 1
    previewRequestRef.current = requestId
    setPreviewState({ attachment, status: 'loading' })
    const fetched = await fetchAttachment(attachment)
    if (previewRequestRef.current !== requestId) return
    if (!fetched.ok) {
      setPreviewState({ attachment, status: 'error', error: fetched.message })
      return
    }
    const bytes = base64ToBytes(fetched.attachment.contentBase64)
    if (kind === 'image') {
      if (bytes.length > MAX_IMAGE_PREVIEW_BYTES) {
        setPreviewState({ attachment, status: 'error', error: '图片超过 10MB，无法内联预览，请下载后查看' })
        return
      }
      const mime = imageMimeForPreview(attachment.name) ?? 'image/png'
      setPreviewState({
        attachment,
        status: 'image',
        dataUrl: `data:${mime};base64,${fetched.attachment.contentBase64}`,
      })
      return
    }
    if (kind === 'document') {
      if (bytes.length > MAX_DOCUMENT_PREVIEW_BYTES) {
        setPreviewState({
          attachment,
          status: 'error',
          error: '文档超过 10MB，无法提取文本预览，请下载后查看',
        })
        return
      }
      const extracted = await invoke('mail:previewAttachmentText', {
        messageId: email.id,
        attachmentId: attachment.id,
        filename: fetched.attachment.name,
        contentType: fetched.attachment.contentType,
        contentBase64: fetched.attachment.contentBase64,
      })
      if (previewRequestRef.current !== requestId) return
      if (!extracted.ok) {
        setPreviewState({ attachment, status: 'error', error: extracted.message ?? '提取文档文本失败' })
        return
      }
      if (extracted.result.status !== 'done') {
        setPreviewState({
          attachment,
          status: 'error',
          error: extracted.result.message ?? '未提取到可读文本，请下载后查看',
        })
        return
      }
      setPreviewState({
        attachment,
        status: 'text',
        text: extracted.result.text,
        truncated: extracted.result.truncated,
        extracted: true,
      })
      return
    }
    const sample = bytes.length > MAX_TEXT_PREVIEW_BYTES ? bytes.subarray(0, MAX_TEXT_PREVIEW_BYTES) : bytes
    const decoded = new TextDecoder('utf-8', { fatal: false }).decode(sample)
    const preview = truncateTextPreview(decoded)
    setPreviewState({
      attachment,
      status: 'text',
      text: preview.text,
      truncated: bytes.length > MAX_TEXT_PREVIEW_BYTES || preview.truncated,
      extracted: false,
    })
  }

  async function downloadOne(attachment: ReadingAttachment) {
    if (downloadingAttachmentId || downloadingAll) return
    setDownloadingAttachmentId(attachment.id)
    try {
      await downloadAttachment(attachment)
    } finally {
      setDownloadingAttachmentId(null)
    }
  }

  async function downloadAllAttachments() {
    if (source !== 'live' || downloadingAll || downloadingAttachmentId) return
    setDownloadingAll(true)
    let succeeded = 0
    try {
      for (const attachment of email.attachments) {
        if (await downloadAttachment(attachment)) succeeded += 1
      }
    } finally {
      setDownloadingAll(false)
    }
    if (succeeded === email.attachments.length) {
      toast.success(`已开始下载全部 ${succeeded} 个附件`)
    } else if (succeeded > 0) {
      toast.error(`已下载 ${succeeded}/${email.attachments.length} 个附件，其余下载失败`)
    }
  }

  async function applyLabel(name: string, value: boolean) {
    const labelName = name.trim()
    if (!labelName) {
      toast.error('请输入标签名称')
      return false
    }
    if (source !== 'live') {
      setSelectedLabels((prev) => (value ? Array.from(new Set([...prev, labelName])) : prev.filter((l) => l !== labelName)))
      toast.success(value ? `已添加标签「${labelName}」` : `已移除标签「${labelName}」`)
      return true
    }
    try {
      const res = await invoke('mail:label', { messageIds: [email.id], labelName, value })
      if (!res.ok) {
        toast.error(res.message ?? '标签更新失败')
        return false
      }
      setSelectedLabels((prev) => (value ? Array.from(new Set([...prev, labelName])) : prev.filter((l) => l !== labelName)))
      window.dispatchEvent(new Event('mailagent:refresh'))
      toast.success(value ? `已添加标签「${labelName}」` : `已移除标签「${labelName}」`)
      return true
    } catch {
      toast.error('无法连接本地服务，标签未更新')
      return false
    }
  }

  async function toggleLabel(name: string) {
    await applyLabel(name, !selectedLabels.includes(name))
  }

  async function createLabel() {
    if (newLabelBusy) return
    setNewLabelBusy(true)
    try {
      const ok = await applyLabel(newLabelName, true)
      if (ok) {
        setNewLabelOpen(false)
        setNewLabelName('')
      }
    } finally {
      setNewLabelBusy(false)
    }
  }

  async function moveToFolder(folderId: string, folderName: string) {
    if (source !== 'live') {
      toast.success(`已移动到「${folderName}」`)
      return
    }
    try {
      const res = await invoke('mail:applyAction', { messageId: email.id, action: 'move', folderId })
      if (!res.ok) {
        toast.error(res.message ?? '移动失败')
        return
      }
      toast.success(`已移动到「${folderName}」`)
      window.dispatchEvent(new Event('mailagent:refresh'))
    } catch {
      toast.error('无法连接本地服务，移动失败')
    }
  }

  function toggleStar() {
    const next = !starred
    setStarred(next)
    patchEmailLocal(email.id, { starred: next })
    if (source === 'live') {
      void (async () => {
        try {
          const res = await invoke('mail:applyAction', {
            messageId: email.id,
            action: 'flagged',
            value: next,
          })
          if (!res.ok) throw new Error(res.message ?? '星标更新失败')
        } catch {
          setStarred(!next)
          patchEmailLocal(email.id, { starred: !next })
          toast.error('星标更新失败，已恢复原状态')
        }
      })()
    }
  }

  function handleToggleSummary() {
    if (!aiConfigured) {
      toast.info('尚未配置 AI 服务，已打开摘要占位；可在设置 → AI 服务中配置')
    }
    onToggleSummary()
  }

  function handleToggleDraft() {
    if (!aiConfigured) {
      toast.info('尚未配置 AI 服务，已打开 AI 回复占位；可在设置 → AI 服务中配置')
    }
    onToggleDraft()
  }

  function handleMailto(address: string) {
    navigate(`/compose?to=${encodeURIComponent(address)}`)
  }

  return (
    <div className="flex h-full min-w-0 flex-col bg-background">
      <div className="flex shrink-0 flex-col gap-2 border-b px-4 py-2.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-base font-semibold">{email.subject}</h2>
              <Badge variant="secondary" className="shrink-0 text-[10px]">
                会话 {email.threadCount} 封
              </Badge>
              {email.unread && (
                <Badge variant="outline" className="shrink-0 text-[10px]">
                  未读
                </Badge>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {email.labels.map((label) => (
                <LabelChip key={label.name} label={label} showSource />
              ))}
              <ImportantBadge level={email.important} />
              {email.aiCategory && (
                <Badge variant="secondary" className="text-[10px]">
                  AI 分类：{email.aiCategory} · 置信度{" "}
                  {email.aiConfidence ? Math.round(email.aiConfidence * 100) + '%' : '—'}
                </Badge>
              )}
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="星标"
            onClick={toggleStar}
          >
            <StarIcon className={cn(starred && 'fill-warning text-warning')} />
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <Button
            variant="outline"
            size="sm"
            onClick={() => navigate(`/compose?mode=reply&mail=${email.id}`)}
          >
            <ReplyIcon data-icon="inline-start" />
            回复
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => navigate(`/compose?mode=reply-all&mail=${email.id}`)}
          >
            <ReplyAllIcon data-icon="inline-start" />
            全部回复
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => navigate(`/compose?mode=forward&mail=${email.id}`)}
          >
            <ForwardIcon data-icon="inline-start" />
            转发
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onDelete(email)}
          >
            <Trash2Icon data-icon="inline-start" />
            删除
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm">
                <ArchiveIcon data-icon="inline-start" />
                移动到
                <ChevronDownIcon data-icon="inline-end" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuLabel>移动到文件夹</DropdownMenuLabel>
              <DropdownMenuGroup>
                {moveTargets.length === 0 ? (
                  <DropdownMenuItem disabled>当前账号没有可移动目录</DropdownMenuItem>
                ) : (
                  moveTargets.map((folder) => (
                    <DropdownMenuItem key={folder.id} onClick={() => void moveToFolder(folder.id, folder.name)}>
                      {folder.name}
                    </DropdownMenuItem>
                  ))
                )}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm">
                <TagIcon data-icon="inline-start" />
                标签
                <ChevronDownIcon data-icon="inline-end" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuLabel>打标签</DropdownMenuLabel>
              <DropdownMenuGroup>
                {labelOptions.map((label) => (
                  <DropdownMenuCheckboxItem
                    key={label.id}
                    checked={selectedLabels.includes(label.name)}
                    onCheckedChange={() => toggleLabel(label.name)}
                    onSelect={(e) => e.preventDefault()}
                  >
                    <span className={cn('size-2 rounded-full', label.color)} />
                    {label.name}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setNewLabelOpen(true)}>
                新建标签…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <Separator orientation="vertical" className="mx-1 h-4" />

          <Button
            variant={summaryOpen ? 'secondary' : 'ghost'}
            size="sm"
            onClick={handleToggleSummary}
          >
            <SparklesIcon data-icon="inline-start" />
            AI 摘要
          </Button>
          <Button
            variant={draftOpen ? 'secondary' : 'ghost'}
            size="sm"
            onClick={handleToggleDraft}
          >
            <WandSparklesIcon data-icon="inline-start" />
            AI 回复
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => navigate(`/agent?cite=${email.id}`)}
          >
            <MessageSquareIcon data-icon="inline-start" />
            问 Agent
          </Button>
        </div>
      </div>

      <div className="app-scroll flex-1 overflow-y-auto">
        <div className="flex flex-col gap-4 p-4">
          {summaryOpen && <SummaryCard email={email} onClose={onToggleSummary} />}
          {draftOpen && <DraftPreviewCard email={email} onClose={onToggleDraft} />}

          <div className="flex items-start gap-3">
            <Avatar className="size-9">
              <AvatarFallback className="bg-chart-1/15 text-xs font-medium text-chart-1">
                {email.from.name.slice(0, 1)}
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-sm font-medium">
                  {email.from.name}{' '}
                  <span className="text-xs font-normal text-muted-foreground">
                    &lt;{email.from.email}&gt;
                  </span>
                </p>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {email.timeFull}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                收件人：{email.to} · 发往 {accountName}
              </p>
              {email.aiReason && (
                <p className="mt-1 text-[11px] text-muted-foreground">
                  AI 判定依据：{email.aiReason}
                </p>
              )}
            </div>
          </div>

          {!imagesAllowed ? (
            <Alert>
              <EyeOffIcon />
              <AlertTitle>已阻止远程图片加载</AlertTitle>
              <AlertDescription>
                为保护隐私默认不加载外部图片，图片仅在本地渲染。
                {remoteImageCount > 0 && ` 已拦截 ${remoteImageCount} 张远程图片。`}
              </AlertDescription>
              <AlertAction className="flex items-center gap-1">
                <Button size="xs" variant="outline" onClick={() => setImagesAllowed(true)}>
                  <ImageIcon data-icon="inline-start" />
                  显示图片
                </Button>
              </AlertAction>
            </Alert>
          ) : (
            <Alert>
              <ImageIcon />
              <AlertTitle>已加载本次会话的远程图片</AlertTitle>
              <AlertDescription>已记住该发件人的选择（可随时在设置中清除）。</AlertDescription>
            </Alert>
          )}

          <MailHtmlView
            html={quoteSplit.mainHtml}
            allowRemote={imagesAllowed}
            className="mail-body text-sm leading-7"
            onMailto={handleMailto}
          />

          {quoteSplit.hasQuote && (
            <Collapsible open={quoteOpen} onOpenChange={setQuoteOpen}>
              <CollapsibleTrigger asChild>
                <button
                  type="button"
                  className="flex w-full items-center justify-between rounded-lg border bg-muted/30 px-3 py-2 text-left text-xs font-medium text-muted-foreground hover:bg-muted/60"
                >
                  <span className="flex items-center gap-1.5">
                    <MailOpenIcon className="size-3.5" />
                    引用内容（{quoteCollapsed ? '已折叠' : '已展开'}）
                  </span>
                  <ChevronDownIcon
                    className={cn('size-3.5 transition-transform', quoteOpen && 'rotate-180')}
                  />
                </button>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-2">
                <MailHtmlView
                  html={quoteSplit.quoteHtml}
                  allowRemote={imagesAllowed}
                  className="mail-body rounded-lg border bg-muted/20 p-3 text-sm leading-7"
                  onMailto={handleMailto}
                />
              </CollapsibleContent>
            </Collapsible>
          )}

          {icsAttachment && source === 'live' && (
            <Alert className="bg-accent/40">
              <CalendarDaysIcon />
              <AlertTitle>检测到日历邀请</AlertTitle>
              <AlertDescription>
                {icsAttachment.name} · 点击“解析邀请”后核对日程并选择目标日历
              </AlertDescription>
              <AlertAction>
                <Button
                  size="xs"
                  disabled={icsLoading}
                  onClick={() => void openIcsInvite()}
                >
                  {icsLoading ? '解析中…' : '解析邀请'}
                </Button>
              </AlertAction>
            </Alert>
          )}

          {email.attachments.length > 0 && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-muted-foreground">
                  附件 {email.attachments.length} 个
                </p>
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={source !== 'live' || downloadingAll || downloadingAttachmentId !== null}
                  title={source === 'live' ? '按需从服务器获取并下载全部附件' : '演示模式不提供真实附件下载'}
                  onClick={() => void downloadAllAttachments()}
                >
                  <DownloadIcon data-icon="inline-start" />
                  {downloadingAll ? '下载中…' : '全部下载'}
                </Button>
              </div>
              <div className="flex flex-col gap-1.5">
                {email.attachments.map((attachment) => {
                  const state = resolveAttachmentState({
                    parsed: attachment.parsed,
                    sizeBytes: attachment.sizeBytes,
                  })
                  const meta = attachmentStateMeta(state)
                  const previewKind = attachmentPreviewKind(attachment.name)
                  return (
                    <div
                      key={attachment.id}
                      className="flex items-center gap-2.5 rounded-lg border bg-card px-2.5 py-2"
                    >
                      <FileIconBadge kind={attachment.kind} />
                      <div className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-sm">{attachment.name}</span>
                        <span className="text-[11px] text-muted-foreground">
                          {attachment.size}
                          {attachment.note ? ` · ${attachment.note}` : ''}
                        </span>
                      </div>
                      <Badge
                        variant={meta.tone === 'secondary' ? 'secondary' : 'outline'}
                        className={cn(
                          'text-[10px]',
                          meta.tone === 'muted' && 'text-muted-foreground'
                        )}
                      >
                        {meta.label}
                      </Badge>
                      <Button
                        variant="ghost"
                        size="xs"
                        disabled={source !== 'live' || previewKind === 'unsupported'}
                        title={
                          previewKind === 'unsupported'
                            ? '此类型暂不支持内联预览，请下载后在本地打开'
                            : source === 'live'
                              ? '从服务器获取附件并内联预览'
                              : '演示模式不提供真实附件预览'
                        }
                        onClick={() => void previewAttachment(attachment)}
                      >
                        预览
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        disabled={source !== 'live' || downloadingAll || downloadingAttachmentId !== null}
                        title={source === 'live' ? '按需从服务器获取并下载附件' : '演示模式不提供真实附件下载'}
                        onClick={() => void downloadOne(attachment)}
                      >
                        {downloadingAttachmentId === attachment.id ? '下载中…' : '下载'}
                      </Button>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {historyMessages.length > 0 && (
            <>
              <Separator />
              <Collapsible open={historyOpen} onOpenChange={setHistoryOpen}>
                <CollapsibleTrigger asChild>
                  <button
                    type="button"
                    className="flex w-full items-center justify-between rounded-lg border bg-muted/30 px-3 py-2 text-left text-xs font-medium text-muted-foreground hover:bg-muted/60"
                  >
                    <span className="flex items-center gap-1.5">
                      <MailOpenIcon className="size-3.5" />
                      历史引用（{historyMessages.length} 封）
                    </span>
                    <ChevronDownIcon
                      className={cn(
                        'size-3.5 transition-transform',
                        historyOpen && 'rotate-180'
                      )}
                    />
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent className="pt-2">
                  <div className="flex flex-col gap-2">
                    {historyMessages.map((item) => (
                      <div key={item.id} className="rounded-lg border bg-muted/20 p-3">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-medium">
                            {item.from.name}{' '}
                            <span className="font-normal text-muted-foreground">
                              &lt;{item.from.email}&gt;
                            </span>
                          </p>
                          <span className="text-[11px] text-muted-foreground">{item.time}</span>
                        </div>
                        {item.html ? (
                          <MailHtmlView
                            html={item.body}
                            allowRemote={false}
                            className="mail-body mt-1 text-xs leading-relaxed text-muted-foreground"
                            onMailto={handleMailto}
                          />
                        ) : (
                          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                            {item.body}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </CollapsibleContent>
              </Collapsible>
            </>
          )}
        </div>
      </div>

      <Dialog open={newLabelOpen} onOpenChange={(open) => !newLabelBusy && setNewLabelOpen(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建标签并应用到当前邮件</DialogTitle>
            <DialogDescription>标签仅保存在本机，最多 50 个字符。</DialogDescription>
          </DialogHeader>
          <Input
            value={newLabelName}
            onChange={(event) => setNewLabelName(event.target.value)}
            placeholder="例如：待处理"
            maxLength={50}
            autoFocus
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                void createLabel()
              }
            }}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setNewLabelOpen(false)} disabled={newLabelBusy}>
              取消
            </Button>
            <Button onClick={() => void createLabel()} disabled={newLabelBusy || !newLabelName.trim()}>
              {newLabelBusy ? <Spinner data-icon="inline-start" /> : null}
              创建并应用
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={previewState !== null}
        onOpenChange={(open) => {
          if (open) return
          previewRequestRef.current += 1
          setPreviewState(null)
        }}
      >
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>附件预览</DialogTitle>
            <DialogDescription>
              {previewState?.attachment.name}
              {previewState ? ` · ${previewState.attachment.size}` : ''}
            </DialogDescription>
          </DialogHeader>
          {previewState?.status === 'loading' && (
            <div className="flex min-h-40 items-center justify-center gap-2 text-sm text-muted-foreground">
              <Spinner />
              正在从服务器获取附件…
            </div>
          )}
          {previewState?.status === 'error' && (
            <Alert variant="destructive">
              <AlertTitle>预览不可用</AlertTitle>
              <AlertDescription>{previewState.error}</AlertDescription>
            </Alert>
          )}
          {previewState?.status === 'image' && (
            <div className="flex max-h-[65vh] items-center justify-center overflow-auto rounded-lg border bg-muted/20 p-2">
              <img
                src={previewState.dataUrl}
                alt={previewState.attachment.name}
                className="max-h-[62vh] max-w-full object-contain"
              />
            </div>
          )}
          {previewState?.status === 'text' && (
            <>
              {previewState.extracted && (
                <p className="text-[11px] text-muted-foreground">
                  已通过受控解析提取文档文本；原始版式、图片与样式不保留。
                </p>
              )}
              <pre className="max-h-[62vh] overflow-auto whitespace-pre-wrap break-words rounded-lg border bg-muted/20 p-3 font-mono text-xs">
                {previewState.text}
              </pre>
              {previewState.truncated && (
                <p className="text-[11px] text-muted-foreground">预览已截断，完整内容请下载后查看。</p>
              )}
            </>
          )}
          <DialogFooter>
            {previewState && previewState.status !== 'loading' && (
              <Button
                variant="outline"
                onClick={() => void downloadAttachment(previewState.attachment)}
              >
                下载附件
              </Button>
            )}
            <Button
              onClick={() => {
                previewRequestRef.current += 1
                setPreviewState(null)
              }}
            >
              关闭
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <JoinMeetingDialog
        open={meetingOpen}
        onOpenChange={setMeetingOpen}
        preview={icsPreview}
        icsText={icsText}
        sourceMessageId={source === 'live' ? email.id : null}
      />
    </div>
  )
}
