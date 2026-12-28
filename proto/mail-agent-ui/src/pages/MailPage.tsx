import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowRightIcon,
  ImportIcon,
  InboxIcon,
  MailIcon,
  PlusIcon,
  ShieldCheckIcon,
  SparklesIcon,
  UsersIcon,
} from 'lucide-react'
import { toast } from 'sonner'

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
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { AddAccountDialog } from '@/components/shared/AddAccountDialog'
import { Citation } from '@/components/shared/bits'
import { MailListPane } from '@/components/mail/MailListPane'
import { MailSidebar } from '@/components/mail/MailSidebar'
import { ReadingPane } from '@/components/mail/ReadingPane'
import { accounts, emails, smartViews, type Email } from '@/lib/mock-data'

function titleOf(key: string): string {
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
  if (kind === 'smart') return `智能视图 · ${smartViews.find((v) => v.id === a)?.name ?? a}`
  return '全部收件箱'
}

function filterEmails(key: string): Email[] {
  if (key === 'all') return emails.filter((e) => e.folderId === 'inbox')
  const [kind, a, b] = key.split(':')
  if (kind === 'account') {
    return emails.filter((e) => e.accountId === a && e.folderId === 'inbox')
  }
  if (kind === 'folder') {
    if (b === 'inbox') return emails.filter((e) => e.accountId === a && e.folderId === 'inbox')
    if (b === 'bills') return emails.filter((e) => e.labels.some((l) => l.name === '账单'))
    if (b === 'project') return emails.filter((e) => e.labels.some((l) => l.name === '项目'))
    if (b === 'client-wang') {
      return emails.filter((e) => e.labels.some((l) => l.name === '客户-王敏'))
    }
    return []
  }
  if (kind === 'label') return emails.filter((e) => e.labels.some((l) => l.name === a))
  if (kind === 'smart') {
    if (a === 'unread') return emails.filter((e) => e.unread)
    if (a === 'starred') return emails.filter((e) => e.starred)
    if (a === 'important') return emails.filter((e) => e.important === 'high')
    if (a === 'action') {
      return emails.filter(
        (e) =>
          e.labels.some((l) => l.name === '待处理') || e.aiCategory === '需回复'
      )
    }
    if (a === 'attachment') return emails.filter((e) => e.attachments.length > 0)
  }
  return []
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
          <Card size="sm">
            <CardHeader>
              <CardTitle className="text-sm">报价与合同（{Math.max(1, Math.ceil(selected.length / 2))} 封）</CardTitle>
              <CardDescription>
                客户确认按上周价格执行，待回传盖章版；账期待财务确认。
              </CardDescription>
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
                  {index === 0 && (
                    <p className="text-xs text-warning">待处理：12-23 前回传盖章报价单</p>
                  )}
                </div>
              ))}
            </CardContent>
          </Card>
          {selected.length > 2 && (
            <Card size="sm">
              <CardHeader>
                <CardTitle className="text-sm">账单与财务（{selected.length - 2} 封）</CardTitle>
                <CardDescription>账单金额与待核对事项已汇总，需在截止日期前处理。</CardDescription>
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
          <p className="text-[11px] text-muted-foreground">
            单次批量最多 50 封，每批 10 封调用模型；失败批次可重试。
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
          <Button
            onClick={() => {
              onOpenChange(false)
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

function LoadingView() {
  return (
    <div className="flex h-full min-w-0 flex-1">
      <section className="flex w-[360px] shrink-0 flex-col gap-3 border-r p-3">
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
      <section className="flex min-w-0 flex-1 flex-col gap-4 p-5">
        <Skeleton className="h-6 w-72" />
        <div className="flex gap-2">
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
        <div className="mt-2 flex gap-2">
          <Skeleton className="h-12 w-52 rounded-lg" />
          <Skeleton className="h-12 w-52 rounded-lg" />
        </div>
      </section>
    </div>
  )
}

export function MailPage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const view = params.get('view')
  const mailParam = params.get('mail')
  const panel = params.get('panel')
  const dialog = params.get('dialog')

  const [activeKey, setActiveKey] = useState('all')
  const [selectedId, setSelectedId] = useState<string | null>(
    mailParam ?? 'm1'
  )
  const [checkedIds, setCheckedIds] = useState<string[]>([])
  const [summaryOpen, setSummaryOpen] = useState(panel === 'summary')
  const [draftOpen, setDraftOpen] = useState(panel === 'draft')
  const [addOpen, setAddOpen] = useState(dialog === 'add-account')
  const [batchOpen, setBatchOpen] = useState(false)
  const offline = params.get('offline') === '1'
  const newCount = Number(params.get('new') ?? 0)

  useEffect(() => {
    if (mailParam) setSelectedId(mailParam)
  }, [mailParam])

  useEffect(() => {
    if (panel === 'summary') setSummaryOpen(true)
    if (panel === 'draft') setDraftOpen(true)
  }, [panel])

  useEffect(() => {
    if (dialog === 'add-account') setAddOpen(true)
  }, [dialog])

  const list = useMemo(() => filterEmails(activeKey), [activeKey])
  const title = useMemo(() => titleOf(activeKey), [activeKey])
  const selected = useMemo(
    () => list.find((e) => e.id === selectedId) ?? emails.find((e) => e.id === selectedId) ?? null,
    [list, selectedId]
  )
  const checkedEmails = useMemo(
    () => emails.filter((e) => checkedIds.includes(e.id)),
    [checkedIds]
  )

  function selectKey(key: string) {
    setActiveKey(key)
    setCheckedIds([])
    const next = filterEmails(key)
    if (next.length > 0 && !next.some((e) => e.id === selectedId)) {
      setSelectedId(next[0].id)
    }
  }

  if (view === 'empty') {
    return (
      <div className="flex h-full flex-col">
        <Onboarding />
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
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
      <div className="flex min-h-0 flex-1">
        <MailSidebar
          activeKey={activeKey}
          onSelect={selectKey}
          onAddAccount={() => setAddOpen(true)}
        />
        {view === 'loading' ? (
          <LoadingView />
        ) : (
          <>
            <MailListPane
              title={title}
              emails={list}
              selectedId={selectedId}
              onSelect={(email) => setSelectedId(email.id)}
              checkedIds={checkedIds}
              onCheckedChange={setCheckedIds}
              onBatchBrief={() => setBatchOpen(true)}
              onResetView={() => selectKey('all')}
              offline={offline}
              newCount={newCount}
            />
            {selected ? (
              <div className="min-w-0 flex-1">
                <ReadingPane
                  key={selected.id}
                  email={selected}
                  summaryOpen={summaryOpen}
                  draftOpen={draftOpen}
                  onToggleSummary={() => setSummaryOpen((v) => !v)}
                  onToggleDraft={() => setDraftOpen((v) => !v)}
                />
              </div>
            ) : (
              <div className="flex min-w-0 flex-1 items-center justify-center p-6 text-center">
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
          </>
        )}
      </div>

      <AddAccountDialog open={addOpen} onOpenChange={setAddOpen} />
      <BatchBriefDialog open={batchOpen} onOpenChange={setBatchOpen} selected={checkedEmails} />
      {addOpen && <span className="sr-only">添加账号对话框已打开</span>}
    </div>
  )
}
