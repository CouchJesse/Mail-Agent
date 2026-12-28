import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useGroupRef } from 'react-resizable-panels'
import {
  ArrowRightIcon,
  ImportIcon,
  InboxIcon,
  MailIcon,
  PlusIcon,
  ShieldCheckIcon,
  SparklesIcon,
  TriangleAlertIcon,
  UsersIcon,
} from 'lucide-react'
import { toast } from 'sonner'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@/components/ui/resizable'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { Input } from '@/components/ui/input'
import type { FolderMenuAction, FolderMenuTarget } from '@/components/mail/FolderContextMenu'
import type { MessageMenuAction } from '@/components/mail/MessageContextMenu'
import { AddAccountDialog } from '@/components/shared/AddAccountDialog'
import { Citation } from '@/components/shared/bits'
import { DraftFolderPane } from '@/components/mail/DraftFolderPane'
import { MailListPane } from '@/components/mail/MailListPane'
import { MailSidebar } from '@/components/mail/MailSidebar'
import { OutboxDialog } from '@/components/mail/OutboxDialog'
import { ReadingPane } from '@/components/mail/ReadingPane'
import { isMockEnabled } from '@/lib/env'
import { invoke, hasDesktopBridge, subscribeSyncWarnings } from '@/lib/ipc'
import { recountMockFolders } from '@/lib/mailContextMenu'
import { prepareMailHtml } from '@/lib/sanitize'
import { buildAskAgentRoute } from '@/lib/agentView'
import { mapMessageDto, useMailStore } from '@/stores/mailStore'
import { useUiStore } from '@/stores/uiStore'
import {
  DEFAULT_MAIL_LAYOUT,
  MAIL_LAYOUT_MAX_PX,
  MAIL_LAYOUT_MIN_PX,
  MAIL_LAYOUT_SETTING_KEY,
  SMART_VIEW_DEFS,
  clampMailLayout,
  deserializeMailLayout,
  mailSortToIpc,
  mergeMailPage,
  parseFolderKey,
  resolveFolderRole,
  selectVisibleMessages,
  serializeMailLayout,
  type MailLayout,
  type MailSort,
} from '@/lib/mailView'
import type { Account, Email } from '@/lib/mock-data'
import type { FolderActionRequest, SyncWarningEvent } from '../../shared/ipcContracts'
import { prototypeMock } from '@/lib/prototypeMock'

function titleOf(key: string, accounts: Account[]): string {
  if (key === 'all') return '全部收件箱'
  const [kind, a, b] = key.split(':')
  if (kind === 'account') {
    const account = accounts.find((x) => x.id === a)
    return `${account?.name ?? '账号'} · 收件箱`
  }
  if (kind === 'folder') {
    const account = accounts.find((x) => x.id === a)
    const folder = account?.folders.find((f) => f.id === b)
    return `${account?.name ?? '账号'} / ${folder?.name ?? '文件夹'}`
  }
  if (kind === 'label') return `标签 · ${a}`
  if (kind === 'smart') {
    return `智能视图 · ${SMART_VIEW_DEFS.find((v) => v.id === a)?.name ?? a}`
  }
  return '全部收件箱'
}

function buildListRequest(key: string, sort: MailSort, cursor?: string | null) {
  const payload: Record<string, unknown> = {
    ...mailSortToIpc(sort),
    limit: 50,
  }
  if (cursor) payload.cursor = cursor
  const parsed = parseFolderKey(key)
  if (parsed.kind === 'all') payload.inboxOnly = true
  if (parsed.kind === 'account') {
    payload.accountId = parsed.accountId
    payload.inboxOnly = true
  }
  if (parsed.kind === 'folder') {
    payload.accountId = parsed.accountId
    payload.folderId = parsed.folderId
  }
  if (parsed.kind === 'label') payload.label = parsed.label
  if (parsed.kind === 'smart') payload.smartView = parsed.view
  return payload
}

function sanitizeFileName(name: string): string {
  return (name.trim() || '未命名邮件').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80)
}

function downloadTextFile(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

// 生成最小可用的 .eml（RFC 822 头 + 纯文本正文），便于在其它邮件客户端中打开
function buildEml(email: Email, bodyText: string): string {
  const sentAt = new Date(email.timeFull.replace(' ', 'T'))
  const headers = [
    `From: ${email.from.name} <${email.from.email}>`,
    `To: ${email.to}`,
    `Subject: ${email.subject.replace(/[\r\n]+/g, ' ')}`,
    `Date: ${Number.isNaN(sentAt.getTime()) ? new Date().toUTCString() : sentAt.toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    'X-Mailer: Mail Agent',
  ]
  const body = (bodyText || email.snippet || '').replace(/\r?\n/g, '\r\n')
  return `${headers.join('\r\n')}\r\n\r\n${body}`
}

function BatchBriefDialog({
  open,
  onOpenChange,
  selected,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  selected: Email[]
}) {
  const isMock = useMailStore((state) => state.source) === 'mock'
  const brief = prototypeMock.batchBrief
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-hidden sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <SparklesIcon className="size-4 text-primary" />
            批量简报 · {selected.length} 封邮件
          </DialogTitle>
          <DialogDescription>
            按主题分组给出每封结论与需处理事项；每个结论保留引用编号。AI 提取，请核对。
          </DialogDescription>
        </DialogHeader>
        <div className="app-scroll flex max-h-[55vh] flex-col gap-3 overflow-y-auto">
          {!isMock || !brief.firstTitle ? (
            <Alert>
              <TriangleAlertIcon />
              <AlertTitle>批量简报生成尚未接入真实模型</AlertTitle>
              <AlertDescription>
                当前版本不会生成或保存示例结论，也不会向模型发送未确认的邮件内容。
              </AlertDescription>
            </Alert>
          ) : (
            <>
              <Card size="sm">
                <CardHeader>
                  <CardTitle className="text-sm">{brief.firstTitle}（{Math.max(1, Math.ceil(selected.length / 2))} 封）</CardTitle>
                  <CardDescription>{brief.firstDescription}</CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-2">
                  {selected.slice(0, 2).map((email, index) => (
                    <div key={email.id} className="flex flex-col gap-0.5 rounded-md bg-muted/40 p-2">
                      <p className="text-xs font-medium">
                        {email.subject} <Citation n={1} />
                      </p>
                      <p className="text-xs text-muted-foreground">
                        一句话结论：{email.snippet.slice(0, 60)}…
                      </p>
                      {index === 0 && brief.firstPending && (
                        <p className="text-xs text-warning">{brief.firstPending}</p>
                      )}
                    </div>
                  ))}
                </CardContent>
              </Card>
              {selected.length > 2 && (
                <Card size="sm">
                  <CardHeader>
                    <CardTitle className="text-sm">{brief.secondTitle}（{selected.length - 2} 封）</CardTitle>
                    <CardDescription>{brief.secondDescription}</CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-2">
                    {selected.slice(2).map((email) => (
                      <div key={email.id} className="flex flex-col gap-0.5 rounded-md bg-muted/40 p-2">
                        <p className="text-xs font-medium">{email.subject}</p>
                        <p className="text-xs text-muted-foreground">{email.snippet}</p>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              )}
            </>
          )}
          <p className="text-[11px] text-muted-foreground">
            单次批量最多 50 封，每批 10 封调用模型；失败批次可重试。
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
          <Button
            disabled={!isMock}
            onClick={() => {
              onOpenChange(false)
              if (!isMock) return
              toast.success('已将批量简报保存到报告列表')
            }}
          >
            保存到报告列表
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Onboarding() {
  const navigate = useNavigate()
  const [addOpen, setAddOpen] = useState(false)
  const features = [
    { icon: InboxIcon, title: '多账号统一收件箱', desc: 'IMAP / POP3 / Microsoft 365 统一管理，规则与 AI 自动分类。' },
    { icon: ShieldCheckIcon, title: '本地优先与隐私', desc: '邮件与索引保存在本机，AI 调用前默认脱敏敏感信息。' },
    { icon: SparklesIcon, title: '双主界面 Agent', desc: '传统邮件界面与 Agent 对话界面随时切换，引用可溯源。' },
  ]
  return (
    <div className="app-scroll flex h-full items-center justify-center overflow-y-auto p-6">
      <div className="flex w-full max-w-3xl flex-col items-center gap-6 py-8 text-center">
        <div className="flex size-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-sm">
          <MailIcon className="size-7" />
        </div>
        <div className="flex flex-col gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">欢迎使用 Mail Agent</h1>
          <p className="mx-auto max-w-lg text-sm text-muted-foreground">
            还没有接入邮箱账号。添加你的第一个邮箱，或者导入已有邮件文件，开始使用本地优先的邮件与 AI 助手。
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button onClick={() => setAddOpen(true)}>
            <PlusIcon data-icon="inline-start" />
            添加账号
          </Button>
          <Button variant="outline" onClick={() => navigate('/migration')}>
            <ImportIcon data-icon="inline-start" />
            导入已有邮件
          </Button>
        </div>
        <div className="grid w-full gap-3 sm:grid-cols-3">
          {features.map((f) => (
            <Card key={f.title} size="sm" className="text-left">
              <CardHeader>
                <div className="mb-1 flex size-8 items-center justify-center rounded-lg bg-accent text-accent-foreground">
                  <f.icon className="size-4" />
                </div>
                <CardTitle className="text-sm">{f.title}</CardTitle>
                <CardDescription className="text-xs">{f.desc}</CardDescription>
              </CardHeader>
            </Card>
          ))}
        </div>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <ShieldCheckIcon className="size-3.5" />
          所有邮件数据保存在本机 · 不接入遥测 · API Key 加密保存在 Windows 凭据
        </p>
      </div>
      <AddAccountDialog open={addOpen} onOpenChange={setAddOpen} />
    </div>
  )
}

function LoadingListPane() {
  return (
    <section className="app-scroll flex h-full w-full min-w-0 flex-col gap-3 overflow-y-auto bg-card p-3">
      <div className="flex items-center justify-between">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-4 w-16" />
      </div>
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="flex flex-col gap-1.5 border-b pb-3">
          <div className="flex items-center justify-between gap-2">
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className="h-3 w-10" />
          </div>
          <Skeleton className="h-3.5 w-48" />
          <Skeleton className="h-3 w-full" />
          <div className="flex gap-1">
            <Skeleton className="h-4 w-12 rounded-md" />
            <Skeleton className="h-4 w-16 rounded-md" />
          </div>
        </div>
      ))}
      <p className="text-center text-[11px] text-muted-foreground">
        首次同步中：正在拉取各文件夹最近 500 封邮件信封…
      </p>
    </section>
  )
}

function LoadingReadingPane() {
  return (
    <section className="app-scroll flex h-full w-full min-w-0 flex-col gap-4 overflow-y-auto bg-background p-5">
      <Skeleton className="h-6 w-72 max-w-full" />
      <div className="flex flex-wrap gap-2">
        <Skeleton className="h-8 w-16" />
        <Skeleton className="h-8 w-20" />
        <Skeleton className="h-8 w-16" />
        <Skeleton className="h-8 w-20" />
      </div>
      <Separator />
      <div className="flex items-center gap-3">
        <Skeleton className="size-9 rounded-full" />
        <div className="flex flex-col gap-1.5">
          <Skeleton className="h-3.5 w-40" />
          <Skeleton className="h-3 w-56" />
        </div>
      </div>
      <div className="flex flex-col gap-2.5 pt-2">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-11/12" />
        <Skeleton className="h-4 w-4/5" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <Skeleton className="h-12 w-52 rounded-lg" />
        <Skeleton className="h-12 w-52 rounded-lg" />
      </div>
    </section>
  )
}

function toLayoutRecord(layout: MailLayout): Record<string, number> {
  return { sidebar: layout.sidebar, list: layout.list, reading: layout.reading }
}

export function MailPage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const view = params.get('view')
  const mailParam = params.get('mail')
  const panel = params.get('panel')
  const dialog = params.get('dialog')

  const savedMailSlotRef = useRef(useUiStore.getState().slots.mail)
  const [activeKey, setActiveKey] = useState('all')
  const [selectedId, setSelectedId] = useState<string | null>(
    mailParam ?? savedMailSlotRef.current.selectedMailId ?? 'm1'
  )
  const [checkedIds, setCheckedIds] = useState<string[]>(
    savedMailSlotRef.current.checkedMailIds ?? []
  )
  const [summaryOpen, setSummaryOpen] = useState(panel === 'summary')
  const [draftOpen, setDraftOpen] = useState(panel === 'draft')
  const [addOpen, setAddOpen] = useState(dialog === 'add-account')
  const [outboxOpen, setOutboxOpen] = useState(false)
  const [batchOpen, setBatchOpen] = useState(false)
  const [folderDialog, setFolderDialog] = useState<{ mode: 'create' | 'rename'; target: FolderMenuTarget } | null>(null)
  const [folderName, setFolderName] = useState('')
  const [folderBusy, setFolderBusy] = useState(false)
  const [confirmAction, setConfirmAction] = useState<{
    title: string
    description: string
    confirmLabel: string
    run: () => Promise<boolean>
  } | null>(null)
  const [confirmBusy, setConfirmBusy] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [cursor, setCursor] = useState<string | null>(null)
  const [listTotal, setListTotal] = useState<number | undefined>(undefined)
  const [listLoading, setListLoading] = useState(false)
  const [refreshTick, setRefreshTick] = useState(0)
  const requestSeq = useRef(0)
  const offline = params.get('offline') === '1'
  const newCount = Number(params.get('new') ?? 0)
  const groupRef = useGroupRef()
  const [restoredLayout, setRestoredLayout] = useState<MailLayout | null>(null)
  const shellRef = useRef<HTMLDivElement>(null)
  const [viewportWidth, setViewportWidth] = useState(
    typeof window !== 'undefined' ? window.innerWidth : 1440
  )

  useEffect(() => {
    const element = shellRef.current
    if (!element) return
    setViewportWidth(element.clientWidth)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width
      if (typeof width === 'number' && width > 0) setViewportWidth(width)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const accounts = useMailStore((state) => state.accounts)
  const storeEmails = useMailStore((state) => state.emails)
  const sort = useMailStore((state) => state.sort)
  const setSort = useMailStore((state) => state.setSort)
  const source = useMailStore((state) => state.source)
  const setEmails = useMailStore((state) => state.setEmails)
  const setAccounts = useMailStore((state) => state.setAccounts)
  const markSeenLocal = useMailStore((state) => state.markSeenLocal)
  const patchEmailLocal = useMailStore((state) => state.patchEmailLocal)
  const refreshFolderCounts = useMailStore((state) => state.refreshFolderCounts)
  const loadMailbox = useMailStore((state) => state.loadMailbox)

  useEffect(() => {
    void loadMailbox()
  }, [loadMailbox])

  // 订阅后台回写告警：失败时提示用户并刷新账号状态，避免“本地已生效但云端未同步”无感知
  useEffect(() => {
    if (source !== 'live') return
    return subscribeSyncWarnings((payload) => {
      const event = payload as SyncWarningEvent | null
      if (!event || typeof event.message !== 'string') return
      const label = event.email || event.accountId
      const detail = event.kind === 'flush_error'
        ? event.message
        : `${event.count} 项操作无法同步到服务器：${event.message}`
      toast.warning(`账号 ${label} 同步未完成：${detail}`)
      void loadMailbox()
    })
  }, [source, loadMailbox])

  useEffect(() => {
    if (source === 'mock') return
    const seq = ++requestSeq.current
    setListLoading(true)
    void (async () => {
      try {
        const res = await invoke('mail:listMessages', buildListRequest(activeKey, sort))
        if (requestSeq.current !== seq) return
        if (res.ok) {
          setEmails(res.items.map(mapMessageDto))
          setCursor(res.nextCursor)
          setListTotal(res.total)
        } else {
          toast.error(res.message ?? '加载邮件失败')
        }
      } catch {
        if (requestSeq.current === seq) {
          setEmails([])
          setCursor(null)
          setListTotal(undefined)
        }
      } finally {
        if (requestSeq.current === seq) setListLoading(false)
      }
    })()
  }, [activeKey, sort, source, setEmails, refreshTick])

  useEffect(() => {
    if (isMockEnabled) return
    let cancelled = false
    void (async () => {
      try {
        const res = await invoke('settings:get', { key: MAIL_LAYOUT_SETTING_KEY })
        if (!cancelled && res.ok) {
          const parsed = deserializeMailLayout(res.value)
          if (serializeMailLayout(parsed) !== serializeMailLayout(DEFAULT_MAIL_LAYOUT)) {
            setRestoredLayout(parsed)
          }
        }
      } catch {
        // 无桌面桥时使用默认布局
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!restoredLayout) return
    const width = typeof window !== 'undefined' ? window.innerWidth : 1440
    groupRef.current?.setLayout(toLayoutRecord(clampMailLayout(restoredLayout, width)))
  }, [restoredLayout, groupRef])

  function handleLayoutChanged(
    next: Record<string, number>,
    meta: { isUserInteraction: boolean }
  ) {
    if (!meta?.isUserInteraction || isMockEnabled) return
    const payload = serializeMailLayout(deserializeMailLayout(next))
    void (async () => {
      try {
        await invoke('settings:set', { key: MAIL_LAYOUT_SETTING_KEY, value: payload })
      } catch {
        // 持久化失败不影响当前布局
      }
    })()
  }

  const locatedMailRef = useRef('')
  useEffect(() => {
    if (!mailParam) return
    setSelectedId(mailParam)
    if (source !== 'live') return
    if (storeEmails.some((email) => email.id === mailParam)) return
    const attemptKey = `${mailParam}|${activeKey}`
    if (locatedMailRef.current === attemptKey) return
    locatedMailRef.current = attemptKey
    let cancelled = false
    void invoke('mail:getThread', { messageId: mailParam })
      .then((res) => {
        if (cancelled || !res.ok) return
        const target = res.messages.find((message) => message.id === mailParam)
        if (!target) return
        // 搜索结果/引用跳转时，先定位到目标邮件所在账号与目录，再刷新列表。
        setActiveKey(`folder:${target.accountId}:${target.folderId}`)
        setSelectedId(target.id)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [mailParam, source, storeEmails, activeKey])

  useEffect(() => {
    useUiStore.getState().setMailSelected(selectedId)
  }, [selectedId])

  useEffect(() => {
    useUiStore.getState().setMailCheckedIds(checkedIds)
  }, [checkedIds])

  useEffect(() => {
    if (panel === 'summary') setSummaryOpen(true)
    if (panel === 'draft') setDraftOpen(true)
  }, [panel])

  useEffect(() => {
    if (dialog === 'add-account') setAddOpen(true)
  }, [dialog])

  const list = useMemo(
    () =>
      source === 'mock'
        ? selectVisibleMessages(storeEmails, { folderKey: activeKey }, sort)
        : storeEmails,
    [source, storeEmails, activeKey, sort]
  )
  const title = useMemo(() => titleOf(activeKey, accounts), [activeKey, accounts])
  // P2-1/O-5：草稿箱目录改由本地 outbox draft 行渲染，而不是 messages 表（服务端草稿目录恒为空）
  const activeFolder = useMemo(() => {
    const parsed = parseFolderKey(activeKey)
    if (parsed.kind !== 'folder') return null
    const account = accounts.find((item) => item.id === parsed.accountId)
    return account?.folders.find((folder) => folder.id === parsed.folderId) ?? null
  }, [activeKey, accounts])
  const activeAccountId = useMemo(() => {
    const parsed = parseFolderKey(activeKey)
    return parsed.kind === 'folder' ? parsed.accountId : null
  }, [activeKey])
  const isDraftsView = source === 'live' && activeFolder?.role === 'drafts' && Boolean(activeAccountId)
  const selected = useMemo(
    () =>
      list.find((e) => e.id === selectedId) ??
      storeEmails.find((e) => e.id === selectedId) ??
      null,
    [list, storeEmails, selectedId]
  )
  const checkedEmails = useMemo(
    () => storeEmails.filter((e) => checkedIds.includes(e.id)),
    [storeEmails, checkedIds]
  )

  useEffect(() => {
    if (source !== 'live' || listLoading || list.length === 0) return
    if (!selectedId || !list.some((e) => e.id === selectedId)) {
      setSelectedId(list[0].id)
    }
  }, [source, listLoading, list, selectedId])

  async function applyMailAction(
    messageId: string,
    action: 'seen' | 'flagged' | 'move' | 'copy' | 'delete' | 'purge' | 'restore',
    options: { value?: boolean; folderId?: string } = {},
    silent = false
  ): Promise<{ ok: boolean; message?: string }> {
    if (source === 'mock') return { ok: true }
    try {
      const res = await invoke('mail:applyAction', {
        messageId,
        action,
        ...options,
      })
      if (!res.ok) {
        const message = res.message ?? '操作失败'
        if (!silent) toast.error(message)
        return { ok: false, message }
      }
      return { ok: true }
    } catch {
      const message = '无法连接本地服务，操作失败'
      if (!silent) toast.error(message)
      return { ok: false, message }
    }
  }

  function selectEmail(email: Email) {
    setSelectedId(email.id)
    if (email.unread) {
      markSeenLocal(email.id, true)
      // 已读状态落地后刷新目录计数，避免侧边栏未读数滞后于列表
      void applyMailAction(email.id, 'seen', { value: true }).then((res) => {
        if (res.ok) void refreshFolderCounts()
      })
    }
  }

  function toggleStar(email: Email) {
    const next = !email.starred
    patchEmailLocal(email.id, { starred: next })
    if (source === 'live') void applyMailAction(email.id, 'flagged', { value: next })
    toast.success(next ? '已加星标' : '已取消星标')
  }

  function trashFolderId(accountId: string): string {
    const account = accounts.find((item) => item.id === accountId)
    return account?.folders.find((folder) => resolveFolderRole(folder) === 'trash')?.id ?? 'deleted'
  }

  function archiveFolderId(accountId: string): string {
    const account = accounts.find((item) => item.id === accountId)
    return account?.folders.find((folder) => resolveFolderRole(folder) === 'archive')?.id ?? 'archive'
  }

  function junkFolderId(accountId: string): string {
    const account = accounts.find((item) => item.id === accountId)
    return account?.folders.find((folder) => resolveFolderRole(folder) === 'junk')?.id ?? 'spam'
  }

  function isTrashEmail(email: Email): boolean {
    const account = accounts.find((item) => item.id === email.accountId)
    const folder = account?.folders.find((item) => item.id === email.folderId)
    return folder ? resolveFolderRole(folder) === 'trash' : email.folderId === 'deleted'
  }

  // 当前列表是否就是“已删除”目录，决定删除应走移入回收站还是永久删除
  function isTrashView(): boolean {
    const parsed = parseFolderKey(activeKey)
    if (parsed.kind !== 'folder') return false
    const account = accounts.find((item) => item.id === parsed.accountId)
    const folder = account?.folders.find((item) => item.id === parsed.folderId)
    return Boolean(folder && resolveFolderRole(folder) === 'trash')
  }

  function requestDelete(ids: string[]) {
    if (deleting || ids.length === 0) return
    if (isTrashView()) {
      setConfirmAction({
        title: `永久删除 ${ids.length} 封邮件？`,
        description: '这些邮件已在“已删除”中，永久删除会移除本地邮件、附件与关联索引，无法撤销。',
        confirmLabel: '永久删除',
        run: () => runMessageBatch(ids, 'purge', {}, `已永久删除 ${ids.length} 封邮件`),
      })
      return
    }
    setConfirmAction({
      title: `删除 ${ids.length} 封邮件？`,
      description: '邮件将移入“已删除”，之后仍可恢复；删除完成后提示条中也可直接撤销。',
      confirmLabel: '移入已删除',
      run: () =>
        runMessageBatch(ids, 'delete', {}, `已删除 ${ids.length} 封邮件，可在“已删除”中找回`, {
          loadingText: `正在删除 ${ids.length} 封邮件…`,
          undoable: true,
        }),
    })
  }

  async function runMessageBatch(
    ids: string[],
    action: 'seen' | 'flagged' | 'move' | 'copy' | 'delete' | 'purge' | 'restore',
    options: { value?: boolean; folderId?: string },
    successText: string,
    feedback: { loadingText?: string; undoable?: boolean } = {},
  ): Promise<boolean> {
    if (ids.length === 0) return true
    // 记录删除前的原目录，用于撤销删除时精确恢复
    const originals = feedback.undoable
      ? useMailStore
          .getState()
          .emails.filter((email) => ids.includes(email.id))
          .map((email) => ({ id: email.id, folderId: email.folderId }))
      : []
    const undoAction = feedback.undoable && originals.length > 0
      ? { label: '撤销', onClick: () => void undoDelete(originals) }
      : undefined
    const loadingId = source === 'live' && feedback.loadingText ? toast.loading(feedback.loadingText) : undefined

    if (source === 'mock') {
      let nextEmails = storeEmails
      if (action === 'purge') {
        nextEmails = storeEmails.filter((email) => !ids.includes(email.id))
      } else if (action === 'copy') {
        const copies = ids.flatMap((id, index) => {
          const original = storeEmails.find((email) => email.id === id)
          if (!original || !options.folderId) return []
          return [{
            ...original,
            id: `${id}:copy:${Date.now()}:${index}`,
            folderId: options.folderId,
          }]
        })
        nextEmails = [...storeEmails, ...copies]
      } else {
        nextEmails = storeEmails.map((email) => {
          if (!ids.includes(email.id)) return email
          if (action === 'seen') return { ...email, unread: options.value === false }
          if (action === 'flagged') return { ...email, starred: options.value === true }
          if (action === 'move' && options.folderId) return { ...email, folderId: options.folderId }
          if (action === 'delete') return { ...email, folderId: trashFolderId(email.accountId) }
          return email
        })
      }
      setAccounts(recountMockFolders(accounts, nextEmails))
      setEmails(nextEmails)
      // 邮件被移出当前目录后同步清空阅读区，避免继续展示已删除内容
      if (selectedId && ids.includes(selectedId) && ['delete', 'purge', 'move'].includes(action)) {
        setSelectedId(null)
      }
      setCheckedIds([])
      toast.success(successText, undoAction ? { action: undoAction, duration: 8000 } : {})
      return true
    }

    // 仅删除类操作占用删除按钮的加载态，避免其它批量操作误显示“删除中”
    const deleteFlow = action === 'delete' || action === 'purge'
    if (deleteFlow) setDeleting(true)
    let succeeded = 0
    const succeededIds: string[] = []
    let firstError: string | undefined
    try {
      for (const id of ids) {
        const result = await applyMailAction(id, action, options, true)
        if (result.ok) {
          succeeded += 1
          succeededIds.push(id)
        } else if (!firstError) {
          firstError = result.message
        }
      }
      await loadMailbox()
      setRefreshTick((value) => value + 1)
      if (selectedId && ids.includes(selectedId) && ['delete', 'purge', 'move'].includes(action)) {
        setSelectedId(null)
      }
      // 已移出当前列表的邮件不应继续留在勾选状态
      if (deleteFlow && succeededIds.length > 0) {
        setCheckedIds((prev) => prev.filter((id) => !succeededIds.includes(id)))
      }
    } finally {
      if (deleteFlow) setDeleting(false)
    }

    if (succeeded === ids.length) {
      setCheckedIds([])
      toast.success(successText, {
        ...(loadingId ? { id: loadingId } : {}),
        ...(undoAction ? { action: undoAction, duration: 8000 } : {}),
      })
      return true
    }
    if (loadingId) toast.dismiss(loadingId)
    if (succeeded === 0) {
      toast.error(firstError ?? '操作失败，请检查网络或本地服务后重试')
      return false
    }
    // 部分失败时，仍为已删除的邮件提供撤销入口
    const partialUndo = feedback.undoable
      ? {
          label: '撤销已删除项',
          onClick: () => void undoDelete(originals.filter((item) => succeededIds.includes(item.id))),
        }
      : undefined
    toast.warning(
      `已完成 ${succeeded}/${ids.length} 项操作，失败项仍保留在当前列表${firstError ? `（${firstError}）` : ''}`,
      partialUndo ? { action: partialUndo } : {}
    )
    return false
  }

  // 撤销删除：把邮件恢复到删除前的原目录
  async function undoDelete(originals: Array<{ id: string; folderId: string }>) {
    if (originals.length === 0) return
    if (source === 'mock') {
      const state = useMailStore.getState()
      const restored = state.emails.map((email) => {
        const original = originals.find((item) => item.id === email.id)
        return original ? { ...email, folderId: original.folderId } : email
      })
      setAccounts(recountMockFolders(state.accounts, restored))
      setEmails(restored)
      toast.success(`已撤销删除，${originals.length} 封邮件已恢复到原目录`)
      return
    }
    const loadingId = toast.loading('正在撤销删除…')
    let restored = 0
    let firstError: string | undefined
    for (const item of originals) {
      const result = await applyMailAction(item.id, 'restore', { folderId: item.folderId }, true)
      if (result.ok) restored += 1
      else if (!firstError) firstError = result.message
    }
    await loadMailbox()
    setRefreshTick((value) => value + 1)
    if (restored === originals.length) {
      toast.success(`已撤销删除，${restored} 封邮件已恢复到原目录`, { id: loadingId })
      return
    }
    toast.error(`仅恢复 ${restored}/${originals.length} 封邮件${firstError ? `（${firstError}）` : ''}`, { id: loadingId })
  }

  function batchRead(ids: string[]) {
    void runMessageBatch(ids, 'seen', { value: true }, `已标记 ${ids.length} 封为已读`)
  }

  function batchMove(ids: string[], folderId: string, folderName: string, accountId?: string) {
    const matching = accountId
      ? ids.filter((id) => useMailStore.getState().emails.find((email) => email.id === id)?.accountId === accountId)
      : ids
    if (matching.length === 0) {
      toast.warning('当前选择中没有属于目标账号的邮件，未执行移动')
      return
    }
    const account = accountId ? accounts.find((item) => item.id === accountId) : undefined
    const label = account ? `${account.name} · ${folderName}` : folderName
    void runMessageBatch(
      matching,
      'move',
      { folderId },
      `已移动 ${matching.length} 封到「${label}」`,
    ).then((ok) => {
      if (ok && matching.length < ids.length) {
        toast.info(`其余 ${ids.length - matching.length} 封属于其他账号，未移动`)
      }
    })
  }

  function batchDelete(ids: string[]) {
    requestDelete(ids)
  }

  async function applyLabel(ids: string[], labelName: string) {
    if (ids.length === 0) return
    if (source === 'mock') {
      const nextEmails = storeEmails.map((email) =>
        ids.includes(email.id) && !email.labels.some((label) => label.name === labelName)
          ? { ...email, labels: [...email.labels, { name: labelName, source: '用户' as const }] }
          : email
      )
      setEmails(nextEmails)
      toast.success(`已为 ${ids.length} 封邮件打标签「${labelName}」`)
      return
    }
    const loadingId = toast.loading(`正在添加标签「${labelName}」…`)
    try {
      const res = await invoke('mail:label', { messageIds: ids, labelName, value: true })
      if (!res.ok) {
        toast.error(res.message ?? '添加标签失败', { id: loadingId })
        return
      }
      await loadMailbox()
      setRefreshTick((value) => value + 1)
      if (res.updated === ids.length) {
        toast.success(`已为 ${ids.length} 封邮件打标签「${labelName}」`, { id: loadingId })
      } else {
        toast.warning(`已完成 ${res.updated}/${ids.length} 封，失败项未变更`, { id: loadingId })
      }
    } catch {
      toast.error('无法连接本地服务，添加标签失败', { id: loadingId })
    }
  }

  async function exportMessage(email: Email) {
    const loadingId = source === 'live' ? toast.loading('正在导出邮件…') : undefined
    let bodyText = email.body.join('\n\n')
    if (source === 'live' && !bodyText) {
      try {
        const res = await invoke('mail:fetchBody', { messageId: email.id })
        if (res.ok) bodyText = res.bodyText ?? ''
      } catch {
        // 正文获取失败时按已有摘要导出
      }
    }
    downloadTextFile(`${sanitizeFileName(email.subject)}.eml`, buildEml(email, bodyText), 'message/rfc822')
    if (loadingId) toast.success('邮件已导出为 .eml', { id: loadingId })
    else toast.success('邮件已导出为 .eml')
  }

  async function printMessage(email: Email) {
    if (!hasDesktopBridge()) {
      toast.info('打印仅在桌面端可用，请使用桌面应用打开')
      return
    }
    const loadingId = toast.loading('正在准备打印…')
    // 打印同样遵守阅读区的远程图片阻断策略，避免打印时偷偷请求追踪像素。
    let html = email.bodyHtml ? prepareMailHtml(email.bodyHtml, false).html : ''
    let text = email.body.join('\n\n')
    if (source === 'live' && !html && !text) {
      try {
        const res = await invoke('mail:fetchBody', { messageId: email.id })
        if (res.ok) {
          html = res.bodyHtml ? prepareMailHtml(res.bodyHtml, false).html : ''
          text = res.bodyText ?? ''
        }
      } catch {
        // 正文获取失败时退回列表摘要
      }
    }
    try {
      const res = await invoke('mail:print', {
        subject: email.subject,
        from: `${email.from.name} <${email.from.email}>`,
        to: email.to,
        dateText: email.timeFull,
        ...(html ? { html } : { text: text || email.snippet }),
      })
      if (!res.ok) {
        toast.error(res.message ?? '打印失败', { id: loadingId })
        return
      }
      if (res.printed) toast.success('已加入打印队列', { id: loadingId })
      else toast.info('打印已取消', { id: loadingId })
    } catch {
      toast.error('无法连接本地服务，打印失败', { id: loadingId })
    }
  }

  function handleMessageAction(action: MessageMenuAction, targets: Email[]) {
    const ids = targets.map((email) => email.id)
    const first = targets[0]
    switch (action.type) {
      case 'view':
        if (first) selectEmail(first)
        return
      case 'reply':
        if (first) navigate(`/compose?mode=reply&mail=${first.id}`)
        return
      case 'replyAll':
        if (first) navigate(`/compose?mode=reply-all&mail=${first.id}`)
        return
      case 'forward':
        if (first) navigate(`/compose?mode=forward&mail=${first.id}`)
        return
      case 'read':
        void runMessageBatch(ids, 'seen', { value: action.value }, `已将 ${ids.length} 封标记为${action.value ? '已读' : '未读'}`)
        return
      case 'star':
        void runMessageBatch(ids, 'flagged', { value: action.value }, action.value ? '已标记星标' : '已取消星标')
        return
      case 'move':
        void runMessageBatch(ids, 'move', { folderId: action.folderId }, `已移动 ${ids.length} 封到「${action.folderName}」`)
        return
      case 'copy':
        void runMessageBatch(ids, 'copy', { folderId: action.folderId }, `已复制 ${ids.length} 封到「${action.folderName}」`)
        return
      case 'archive':
        if (!first) return
        void runMessageBatch(ids, 'move', { folderId: archiveFolderId(first.accountId) }, `已归档 ${ids.length} 封邮件`)
        return
      case 'junk':
        if (!first) return
        void runMessageBatch(
          ids,
          'move',
          { folderId: junkFolderId(first.accountId) },
          `已将 ${ids.length} 封邮件移至垃圾邮件`
        )
        return
      case 'label':
        void applyLabel(ids, action.labelName)
        return
      case 'export':
        if (first) void exportMessage(first)
        return
      case 'print':
        if (first) void printMessage(first)
        return
      case 'delete':
        requestDelete(ids)
        return
      case 'purge':
        // 只有已删除目录中的邮件才允许永久删除，其它目录按普通删除处理
        if (!targets.every(isTrashEmail)) {
          requestDelete(ids)
          return
        }
        setConfirmAction({
          title: `永久删除 ${ids.length} 封邮件？`,
          description: '永久删除会移除本地邮件、附件与关联索引，无法撤销。若只需暂时移除，请使用“删除”移入已删除目录。',
          confirmLabel: '永久删除',
          run: () => runMessageBatch(ids, 'purge', {}, `已永久删除 ${ids.length} 封邮件`),
        })
    }
  }

  function applyMockFolderAction(action: Exclude<FolderMenuAction, 'refresh'>, target: FolderMenuTarget, name?: string): boolean {
    const { accountId, folder } = target
    let nextAccounts = accounts
    let nextEmails = storeEmails
    const folderIds = new Set<string>([folder.id])
    if (action === 'delete') {
      let changed = true
      while (changed) {
        changed = false
        for (const account of accounts) {
          for (const candidate of account.folders) {
            if (candidate.parentId && folderIds.has(candidate.parentId) && !folderIds.has(candidate.id)) {
              folderIds.add(candidate.id)
              changed = true
            }
          }
        }
      }
    }

    if (action === 'create') {
      nextAccounts = accounts.map((account) => account.id === accountId
        ? {
            ...account,
            folders: [...account.folders, {
              id: `custom-${Date.now()}`,
              name: name?.trim() || '新建文件夹',
              role: 'custom',
              parentId: folder.id,
              unread: 0,
              total: 0,
            }],
          }
        : account)
    } else if (action === 'rename') {
      nextAccounts = accounts.map((account) => ({
        ...account,
        folders: account.folders.map((item) => item.id === folder.id ? { ...item, name: name?.trim() || item.name } : item),
      }))
    } else if (action === 'markSeen') {
      nextEmails = storeEmails.map((email) => email.folderId === folder.id ? { ...email, unread: false } : email)
    } else if (action === 'empty') {
      if (resolveFolderRole(folder) === 'trash') {
        nextEmails = storeEmails.filter((email) => email.folderId !== folder.id)
      } else {
        nextEmails = storeEmails.map((email) => email.folderId === folder.id
          ? { ...email, folderId: trashFolderId(accountId) }
          : email)
      }
    } else if (action === 'delete') {
      nextAccounts = accounts.map((account) => ({
        ...account,
        folders: account.folders.filter((item) => !folderIds.has(item.id)),
      }))
      nextEmails = storeEmails.map((email) => folderIds.has(email.folderId)
        ? { ...email, folderId: trashFolderId(accountId) }
        : email)
      if ([...folderIds].some((id) => activeKey.endsWith(`:${id}`))) setActiveKey(`account:${accountId}`)
    }

    setAccounts(recountMockFolders(nextAccounts, nextEmails))
    setEmails(nextEmails)
    const messages: Partial<Record<FolderMenuAction, string>> = {
      create: `已创建子文件夹「${name?.trim()}」`,
      rename: `已重命名为「${name?.trim()}」`,
      delete: '目录已删除，其中邮件已移入已删除',
      empty: resolveFolderRole(folder) === 'trash' ? '已永久清空已删除目录' : '目录已清空，邮件已移入已删除',
      markSeen: '目录内邮件已全部标记为已读',
    }
    if (messages[action]) toast.success(messages[action])
    return true
  }

  async function performFolderAction(action: Exclude<FolderMenuAction, 'refresh'>, target: FolderMenuTarget, name?: string): Promise<boolean> {
    if (source === 'mock') return applyMockFolderAction(action, target, name)
    const payload: FolderActionRequest = action === 'create'
      ? { action, accountId: target.accountId, parentFolderId: target.folder.id, name: name?.trim() ?? '' }
      : action === 'rename'
        ? { action, folderId: target.folder.id, name: name?.trim() ?? '' }
        : { action, folderId: target.folder.id }
    try {
      const res = await invoke('mail:folderAction', payload)
      if (!res.ok) {
        toast.error(res.message ?? '目录操作失败')
        return false
      }
      if (res.deletedFolderIds?.some((id) => activeKey.endsWith(`:${id}`))) {
        setActiveKey(`account:${target.accountId}`)
      }
      await loadMailbox()
      setRefreshTick((value) => value + 1)
      const messages: Partial<Record<FolderMenuAction, string>> = {
        create: `已创建子文件夹「${name?.trim()}」`,
        rename: `已重命名为「${name?.trim()}」`,
        delete: res.mode === 'purge'
          ? `目录已删除，${res.affectedMessages ?? 0} 封邮件已永久移除`
          : `目录已删除，${res.affectedMessages ?? 0} 封邮件已移入已删除`,
        empty: res.mode === 'purge' ? `已永久删除 ${res.affected ?? 0} 封邮件` : `目录已清空，${res.affected ?? 0} 封邮件已移入已删除`,
        markSeen: `已将 ${res.affected ?? 0} 封邮件标记为已读`,
      }
      if (messages[action]) toast.success(messages[action])
      return true
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '目录操作失败')
      return false
    }
  }

  async function refreshFolder(accountId: string) {
    if (source === 'mock') {
      toast.success('目录已刷新')
      return
    }
    const res = await useMailStore.getState().syncMailboxes(accountId)
    if (!res || !res.ok) {
      toast.error(res && !res.ok ? (res.message ?? '目录刷新失败') : '无法连接本地服务')
      return
    }
    setRefreshTick((value) => value + 1)
    if (res.failed > 0) toast.warning(`目录刷新完成，${res.failed} 个账号同步失败`)
    else toast.success(`目录已刷新，新增 ${res.totalAdded} 封邮件`)
  }

  function handleFolderAction(action: FolderMenuAction, target: FolderMenuTarget) {
    if (action === 'refresh') {
      void refreshFolder(target.accountId)
      return
    }
    if (action === 'create' || action === 'rename') {
      setFolderName(action === 'rename' ? target.folder.name : '')
      setFolderDialog({ mode: action, target })
      return
    }
    if (action === 'markSeen') {
      void performFolderAction(action, target)
      return
    }
    if (action === 'delete') {
      setConfirmAction({
        title: `删除目录「${target.folder.name}」？`,
        description: '该目录及其子目录将被删除。已同步到服务器的目录会在服务器上永久删除，其中邮件无法恢复；仅本地目录中的邮件会移入“已删除”。系统目录不可删除。',
        confirmLabel: '删除目录（远端不可恢复）',
        run: () => performFolderAction(action, target),
      })
      return
    }
    const purging = resolveFolderRole(target.folder) === 'trash'
    setConfirmAction({
      title: `清空目录「${target.folder.name}」？`,
      description: purging
        ? '这是“已删除”目录，清空将永久移除其中的全部邮件和附件，无法撤销。'
        : '目录中的邮件将移入“已删除”，目录本身保留，之后仍可从已删除目录恢复。',
      confirmLabel: purging ? '永久清空' : '清空目录',
      run: () => performFolderAction('empty', target),
    })
  }

  async function submitFolderDialog() {
    if (!folderDialog || !folderName.trim() || folderBusy) return
    setFolderBusy(true)
    try {
      const success = await performFolderAction(folderDialog.mode, folderDialog.target, folderName)
      if (success) setFolderDialog(null)
    } finally {
      setFolderBusy(false)
    }
  }

  async function runConfirmedAction() {
    if (!confirmAction || confirmBusy) return
    setConfirmBusy(true)
    try {
      const success = await confirmAction.run()
      if (success) setConfirmAction(null)
    } finally {
      setConfirmBusy(false)
    }
  }

  async function loadMore() {
    if (source === 'mock' || !cursor || listLoading) return
    setListLoading(true)
    try {
      const res = await invoke('mail:listMessages', buildListRequest(activeKey, sort, cursor))
      if (res.ok) {
        const current = useMailStore.getState().emails
        const merged = mergeMailPage(
          { items: current, nextCursor: cursor, total: listTotal ?? current.length },
          {
            items: res.items.map(mapMessageDto),
            nextCursor: res.nextCursor,
            total: res.total,
          }
        )
        setEmails(merged.items)
        setCursor(res.nextCursor)
        setListTotal(merged.total)
      } else {
        toast.error(res.message ?? '加载更多失败')
      }
    } catch {
      toast.error('网络异常，加载更多失败')
    } finally {
      setListLoading(false)
    }
  }

  function askAgent(ids: string[]) {
    const route = buildAskAgentRoute(ids)
    if (!route.ok) {
      toast.error(route.error)
      return
    }
    navigate(route.to)
  }

  async function refreshList() {
    if (source === 'mock') {
      toast.success('已刷新当前文件夹')
      return
    }
    const res = await useMailStore.getState().syncMailboxes()
    if (!res || !res.ok) {
      toast.error(`同步失败：${res && !res.ok ? (res.message ?? '本地服务异常') : '无法连接本地服务'}`)
      return
    }
    if (res.failed > 0) {
      const firstError = res.results.find((item) => item.status !== 'ok')?.error
      toast.warning(`同步完成：${res.succeeded} 个成功，${res.failed} 个失败${firstError ? `（${firstError}）` : ''}`)
    } else {
      toast.success(`同步完成，新增 ${res.totalAdded} 封邮件`)
    }
  }

  useEffect(() => {
    function onRefresh() {
      if (source === 'mock') {
        toast.success('已刷新当前文件夹')
        return
      }
      setRefreshTick((value) => value + 1)
    }
    window.addEventListener('mailagent:refresh', onRefresh)
    return () => window.removeEventListener('mailagent:refresh', onRefresh)
  }, [source])

  function selectKey(key: string) {
    setActiveKey(key)
    setCheckedIds([])
    if (source === 'mock') {
      const next = selectVisibleMessages(storeEmails, { folderKey: key }, sort)
      if (next.length > 0 && !next.some((e) => e.id === selectedId)) {
        setSelectedId(next[0].id)
      }
    }
  }

  if (view === 'empty') {
    return (
      <div className="flex h-full flex-col">
        <Onboarding />
      </div>
    )
  }

  const narrowViewport = viewportWidth > 0 && viewportWidth < 920
  const panelMin = narrowViewport
    ? { sidebar: 150, list: 240, reading: 300 }
    : MAIL_LAYOUT_MIN_PX
  const panelMax = narrowViewport
    ? { sidebar: 260, list: 380 }
    : MAIL_LAYOUT_MAX_PX
  const initialLayout = narrowViewport
    ? clampMailLayout(DEFAULT_MAIL_LAYOUT, viewportWidth)
    : DEFAULT_MAIL_LAYOUT

  return (
    <div ref={shellRef} className="flex h-full min-h-0 flex-col">
      {view === 'offline' && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b bg-warning/10 px-3 py-1.5 text-xs text-warning">
          <span className="flex items-center gap-1.5">
            <Badge variant="outline" className="border-warning/40 text-[10px] text-warning">
              离线
            </Badge>
            网络不可用，正在展示最后一次同步的缓存数据（最近同步 10:25）。
          </span>
          <Button variant="ghost" size="xs" onClick={() => navigate('/mail')}>
            恢复在线演示
          </Button>
        </div>
      )}
      <ResizablePanelGroup
        id="mail-layout"
        groupRef={groupRef}
        defaultLayout={toLayoutRecord(initialLayout)}
        onLayoutChanged={handleLayoutChanged}
        className="min-h-0 flex-1"
      >
        <ResizablePanel
          id="sidebar"
          minSize={panelMin.sidebar}
          maxSize={panelMax.sidebar}
          className="min-w-0"
        >
          <MailSidebar
            activeKey={activeKey}
            onSelect={selectKey}
            onAddAccount={() => setAddOpen(true)}
            onFolderAction={handleFolderAction}
            onOpenOutbox={() => setOutboxOpen(true)}
          />
        </ResizablePanel>
        <ResizableHandle />
        <ResizablePanel
          id="list"
          minSize={panelMin.list}
          maxSize={panelMax.list}
          className="min-w-0"
        >
          {view === 'loading' ? (
            <LoadingListPane />
          ) : isDraftsView && activeAccountId ? (
            <DraftFolderPane accountId={activeAccountId} folderName={activeFolder?.name ?? title} />
          ) : (
            <MailListPane
              title={title}
              emails={list}
              selectedId={selectedId}
              onSelect={selectEmail}
              checkedIds={checkedIds}
              onCheckedChange={setCheckedIds}
              onBatchRead={batchRead}
              onBatchMove={batchMove}
              onBatchDelete={batchDelete}
              deleting={deleting}
              onToggleStar={toggleStar}
              onBatchBrief={() => setBatchOpen(true)}
              onMessageAction={handleMessageAction}
              onAskAgent={askAgent}
              onResetView={() => selectKey('all')}
              onRefresh={refreshList}
              offline={offline}
              newCount={newCount}
              sort={sort}
              onSortChange={setSort}
              hasMore={source === 'live' && Boolean(cursor)}
              loadingMore={listLoading}
              onLoadMore={() => void loadMore()}
              total={source === 'live' ? listTotal : undefined}
              initialScrollTop={savedMailSlotRef.current.scrollTop ?? 0}
              onScrollTopChange={(top) => {
                if (useUiStore.getState().mode === 'mail') {
                  useUiStore.getState().setMailScrollTop(top)
                }
              }}
            />
          )}
        </ResizablePanel>
        <ResizableHandle />
        <ResizablePanel
          id="reading"
          minSize={panelMin.reading}
          className="min-w-0"
        >
          {view === 'loading' ? (
            <LoadingReadingPane />
          ) : selected ? (
            <ReadingPane
              key={selected.id}
              email={selected}
              summaryOpen={summaryOpen}
              draftOpen={draftOpen}
              onToggleSummary={() => setSummaryOpen((v) => !v)}
              onToggleDraft={() => setDraftOpen((v) => !v)}
              onDelete={(email) => handleMessageAction({ type: 'delete' }, [email])}
            />
          ) : isDraftsView ? (
            <div className="flex h-full min-w-0 items-center justify-center p-6 text-center">
              <div className="flex max-w-sm flex-col items-center gap-2">
                <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                  <MailIcon className="size-5" />
                </div>
                <p className="text-sm font-medium">草稿保存在本机</p>
                <p className="text-xs text-muted-foreground">
                  在中间列表点击任意草稿即可继续编辑；草稿不会自动同步到网页邮箱的草稿箱。
                </p>
                <Button variant="outline" size="sm" onClick={() => navigate('/compose?mode=new')}>
                  <PlusIcon data-icon="inline-start" />
                  写新邮件
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex h-full min-w-0 items-center justify-center p-6 text-center">
              <div className="flex flex-col items-center gap-2">
                <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                  <UsersIcon className="size-5" />
                </div>
                <p className="text-sm font-medium">选择一封邮件查看内容</p>
                <p className="text-xs text-muted-foreground">
                  或从左侧切换文件夹与智能视图。按 <kbd className="rounded border px-1">?</kbd> 查看快捷键。
                </p>
                <Button variant="outline" size="sm" onClick={() => selectKey('all')}>
                  返回全部收件箱
                  <ArrowRightIcon data-icon="inline-end" />
                </Button>
              </div>
            </div>
          )}
        </ResizablePanel>
      </ResizablePanelGroup>

      <Dialog
        open={folderDialog !== null}
        onOpenChange={(open) => {
          if (!open && !folderBusy) setFolderDialog(null)
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{folderDialog?.mode === 'create' ? '新建子文件夹' : '重命名目录'}</DialogTitle>
            <DialogDescription>
              {folderDialog?.mode === 'create'
                ? `在「${folderDialog.target.folder.name}」下创建自定义子目录。`
                : '仅自定义目录支持重命名，系统目录名称保持不变。'}
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              void submitFolderDialog()
            }}
          >
            <Input
              autoFocus
              value={folderName}
              onChange={(event) => setFolderName(event.target.value)}
              maxLength={80}
              placeholder="请输入目录名称"
              aria-label="目录名称"
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setFolderDialog(null)} disabled={folderBusy}>
                取消
              </Button>
              <Button type="submit" disabled={!folderName.trim() || folderBusy}>
                {folderBusy ? '保存中…' : '保存'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={confirmAction !== null}
        onOpenChange={(open) => {
          if (!open && !confirmBusy) setConfirmAction(null)
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{confirmAction?.title}</DialogTitle>
            <DialogDescription>{confirmAction?.description}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmAction(null)} disabled={confirmBusy}>
              取消
            </Button>
            <Button variant="destructive" onClick={() => void runConfirmedAction()} disabled={confirmBusy}>
              {confirmBusy ? '处理中…' : confirmAction?.confirmLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AddAccountDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        initialPreset={params.get('preset') ?? undefined}
      />
      <BatchBriefDialog open={batchOpen} onOpenChange={setBatchOpen} selected={checkedEmails} />
      <OutboxDialog open={outboxOpen} onOpenChange={setOutboxOpen} />
      {addOpen && <span className="sr-only">添加账号对话框已打开</span>}
    </div>
  )
}
