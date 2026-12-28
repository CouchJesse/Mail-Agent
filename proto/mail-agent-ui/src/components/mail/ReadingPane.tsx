import { useState } from 'react'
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
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { FileIconBadge, ImportantBadge, LabelChip } from '@/components/shared/bits'
import { DraftPreviewCard } from '@/components/mail/DraftPreviewCard'
import { SummaryCard } from '@/components/mail/SummaryCard'
import { labels as allLabels, type Email } from '@/lib/mock-data'
import { cn } from '@/lib/utils'

function JoinMeetingDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [calendar, setCalendar] = useState('work')
  const [reminder, setReminder] = useState('15')
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>加入日历</DialogTitle>
          <DialogDescription>
            会议邀请：12月报价评审 · 2026-12-23 10:00–11:00 · 3 号会议室 / 线上
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel>目标日历</FieldLabel>
            <Select value={calendar} onValueChange={setCalendar}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="work">工作</SelectItem>
                  <SelectItem value="mine">我的日历</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel>提醒时间</FieldLabel>
            <Select value={reminder} onValueChange={setReminder}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="0">不提醒</SelectItem>
                  <SelectItem value="5">提前 5 分钟</SelectItem>
                  <SelectItem value="15">提前 15 分钟</SelectItem>
                  <SelectItem value="30">提前 30 分钟</SelectItem>
                  <SelectItem value="60">提前 1 小时</SelectItem>
                  <SelectItem value="1440">提前 1 天</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            onClick={() => {
              onOpenChange(false)
              toast.success('已加入日历，并关联来源邮件')
            }}
          >
            确认加入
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
}: {
  email: Email
  summaryOpen: boolean
  draftOpen: boolean
  onToggleSummary: () => void
  onToggleDraft: () => void
}) {
  const navigate = useNavigate()
  const [meetingOpen, setMeetingOpen] = useState(false)
  const [imagesAllowed, setImagesAllowed] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [starred, setStarred] = useState(email.starred)
  const [selectedLabels, setSelectedLabels] = useState<string[]>(
    email.labels.map((l) => l.name)
  )

  const icsAttachment = email.attachments.find((a) => a.kind === 'calendar')

  function toggleLabel(name: string) {
    setSelectedLabels((prev) =>
      prev.includes(name) ? prev.filter((l) => l !== name) : [...prev, name]
    )
    toast.success('标签已更新（本地立即生效并排队同步）')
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
            onClick={() => setStarred((v) => !v)}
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
            onClick={() => toast.success('已移动到已删除（可在服务端回收站恢复）')}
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
                {['归档', '账单', '项目', '已删除', '垃圾邮件'].map((folder) => (
                  <DropdownMenuItem
                    key={folder}
                    onClick={() => toast.success(`已移动到「${folder}」`)}
                  >
                    {folder}
                  </DropdownMenuItem>
                ))}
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
                {allLabels.map((label) => (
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
              <DropdownMenuItem onClick={() => toast.info('已打开新建标签输入框')}>
                新建标签…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <Separator orientation="vertical" className="mx-1 h-4" />

          <Button
            variant={summaryOpen ? 'secondary' : 'ghost'}
            size="sm"
            onClick={onToggleSummary}
          >
            <SparklesIcon data-icon="inline-start" />
            AI 摘要
          </Button>
          <Button
            variant={draftOpen ? 'secondary' : 'ghost'}
            size="sm"
            onClick={onToggleDraft}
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
          {draftOpen && <DraftPreviewCard onClose={onToggleDraft} />}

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
                收件人：{email.to} · 发往 {email.accountId === 'work' ? '工作邮箱' : email.accountId === 'sales' ? '客户邮箱' : '个人邮箱'}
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

          <div
            className="mail-body text-sm leading-7"
            dangerouslySetInnerHTML={{
              __html: email.body
                .map((paragraph) =>
                  paragraph.trim().startsWith('<ul') ? paragraph : `<p>${paragraph}</p>`
                )
                .join(''),
            }}
          />

          {icsAttachment && (
            <Alert className="bg-accent/40">
              <CalendarDaysIcon />
              <AlertTitle>会议邀请：12月报价评审</AlertTitle>
              <AlertDescription>
                2026-12-23 10:00–11:00 · 3 号会议室 / 线上 · 参与人：王敏、李强、法务共享
              </AlertDescription>
              <AlertAction>
                <Button size="xs" onClick={() => setMeetingOpen(true)}>
                  加入日历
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
                  onClick={() => toast.success('已开始下载全部附件到「下载」目录')}
                >
                  <DownloadIcon data-icon="inline-start" />
                  全部下载
                </Button>
              </div>
              <div className="flex flex-col gap-1.5">
                {email.attachments.map((attachment) => (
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
                    {attachment.parsed === 'parsed' && (
                      <Badge variant="secondary" className="text-[10px]">
                        已解析文本
                      </Badge>
                    )}
                    {attachment.parsed === 'unparsed' && (
                      <Badge variant="outline" className="text-[10px] text-muted-foreground">
                        未解析
                      </Badge>
                    )}
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => toast.info(`正在预览 ${attachment.name}`)}
                    >
                      预览
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => toast.success(`已保存 ${attachment.name}`)}
                    >
                      下载
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {email.thread && email.thread.length > 1 && (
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
                      历史引用（{email.thread.length - 1} 封）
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
                    {email.thread.slice(1).map((item) => (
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
                        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                          {item.body}
                        </p>
                      </div>
                    ))}
                  </div>
                </CollapsibleContent>
              </Collapsible>
            </>
          )}
        </div>
      </div>

      <JoinMeetingDialog open={meetingOpen} onOpenChange={setMeetingOpen} />
    </div>
  )
}
