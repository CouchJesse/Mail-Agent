import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  CalendarDaysIcon,
  CheckCircle2Icon,
  DatabaseIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FilePenIcon,
  FilterIcon,
  FolderOpenIcon,
  HardDriveIcon,
  InfoIcon,
  KeyRoundIcon,
  LayoutGridIcon,
  MailIcon,
  PaletteIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  Trash2Icon,
  TriangleAlertIcon,
  UploadIcon,
  UserCircleIcon,
  UsersIcon,
} from 'lucide-react'
import { toast } from 'sonner'

import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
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
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { AddAccountDialog } from '@/components/shared/AddAccountDialog'
import { StatusDot, statusMeta } from '@/components/shared/bits'
import { AiPrivacyDialog, AiSettingsPanel } from '@/components/settings/AiSettingsPanel'
import { RulesManager } from '@/components/rules/RulesManager'
import { accounts } from '@/lib/mock-data'
import { platformLabel, useDesktopInfo } from '@/lib/desktop'
import { cn } from '@/lib/utils'

const navGroups = [
  {
    label: '邮件',
    items: [
      { id: 'accounts', name: '账号与协议', icon: UserCircleIcon },
      { id: 'general', name: '通用', icon: SlidersHorizontalIcon },
      { id: 'compose', name: '写信', icon: FilePenIcon },
      { id: 'rules', name: '规则与过滤器', icon: FilterIcon },
      { id: 'contacts-calendar', name: '通讯录与日历', icon: UsersIcon },
    ],
  },
  {
    label: 'AI',
    items: [
      { id: 'ai', name: 'AI 服务与任务路由', icon: SparklesIcon },
      { id: 'privacy', name: '隐私与安全', icon: ShieldCheckIcon },
    ],
  },
  {
    label: '系统',
    items: [
      { id: 'data', name: '数据管理', icon: DatabaseIcon },
      { id: 'about', name: '关于', icon: InfoIcon },
    ],
  },
]

const sectionMeta: Record<string, { title: string; desc: string }> = {
  accounts: { title: '账号与协议', desc: '邮箱账号接入、协议配置、连接状态与 CalDAV / CardDAV 同步。' },
  general: { title: '通用', desc: '启动与后台、通知、托盘、外观与更新设置。' },
  compose: { title: '写信', desc: '默认发件账号、签名与模板管理、正文与附件行为。' },
  rules: { title: '规则与过滤器', desc: '自动处理新邮件、AI 自动标签与重要度判断。' },
  'contacts-calendar': { title: '通讯录与日历', desc: '联系人自动收集、通讯录导入、CalDAV / CardDAV 与默认提醒。' },
  ai: { title: 'AI 服务与任务路由', desc: 'AI 服务配置、模型、任务路由、用量与费用、本地脱敏与隐私说明。' },
  privacy: { title: '隐私与安全', desc: 'AI 数据边界、本地脱敏、凭据存储、日志与诊断。' },
  data: { title: '数据管理', desc: '本地存储占用、备份与恢复、导入导出与数据清除。' },
  about: { title: '关于', desc: '版本信息、更新、开源许可与诊断工具。' },
}

function SettingRow({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children: React.ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-[13px] font-medium">{title}</span>
        {description && (
          <span className="text-[11px] leading-relaxed text-muted-foreground">{description}</span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  )
}

function RestoreDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [file, setFile] = useState('mailagent-backup-20261215-2130.zip')
  const [confirmed, setConfirmed] = useState(false)
  const [restoring, setRestoring] = useState(false)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>从备份恢复</DialogTitle>
          <DialogDescription>
            选择备份文件后先展示备份概览，再确认覆盖本地数据。恢复前会自动创建当前数据快照。
          </DialogDescription>
        </DialogHeader>
        <FieldGroup className="gap-3">
          <Field>
            <FieldLabel htmlFor="restore-file">备份文件</FieldLabel>
            <Input
              id="restore-file"
              value={file}
              onChange={(e) => setFile(e.target.value)}
            />
          </Field>
          <div className="rounded-lg border bg-muted/30 p-3 text-xs">
            <p className="mb-1.5 font-medium">备份概览</p>
            <div className="grid grid-cols-2 gap-y-1 text-muted-foreground">
              <span>备份时间</span>
              <span className="text-foreground">2026-12-15 21:30</span>
              <span>账号数</span>
              <span className="text-foreground">3 个</span>
              <span>邮件数</span>
              <span className="text-foreground">11,920 封</span>
              <span>文件大小</span>
              <span className="text-foreground">2.8 GB</span>
            </div>
          </div>
          <Alert variant="destructive">
            <TriangleAlertIcon />
            <AlertTitle>恢复将覆盖当前本地数据</AlertTitle>
            <AlertDescription>
              备份之后新增或修改的邮件、标签、规则和设置会被替换（凭据不在备份内，无需重新配置账号）。
            </AlertDescription>
          </Alert>
          <Field orientation="horizontal">
            <Checkbox
              id="restore-confirm"
              checked={confirmed}
              onCheckedChange={(v) => setConfirmed(v === true)}
            />
            <FieldLabel htmlFor="restore-confirm">我已了解，确认覆盖当前本地数据</FieldLabel>
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            disabled={!confirmed || restoring}
            onClick={() => {
              setRestoring(true)
              window.setTimeout(() => {
                setRestoring(false)
                onOpenChange(false)
                setConfirmed(false)
                toast.success('恢复完成，应用将重新载入数据')
              }, 1200)
            }}
          >
            {restoring && <Spinner data-icon="inline-start" />}
            开始恢复
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ClearDataDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [text, setText] = useState('')
  const [scope, setScope] = useState<string[]>([
    '邮件与索引',
    '联系人、日历与待办',
    '规则、签名与模板',
    'AI 配置、摘要与标签',
    '凭据（密码 / 令牌 / API Key）',
  ])
  const allScope = [
    '邮件与索引',
    '联系人、日历与待办',
    '规则、签名与模板',
    'AI 配置、摘要与标签',
    '凭据（密码 / 令牌 / API Key）',
  ]
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        onOpenChange(v)
        if (!v) setText('')
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive">
            <TriangleAlertIcon className="size-4" />
            清除全部本地数据与凭据
          </DialogTitle>
          <DialogDescription>
            操作不可恢复；清除后需重新添加账号、导入或重新同步邮件，AI 配置也需重新填写。建议先备份。
          </DialogDescription>
        </DialogHeader>
        <FieldGroup className="gap-3">
          <Field>
            <FieldLabel>删除范围</FieldLabel>
            <div className="flex flex-col gap-2 pt-1">
              {allScope.map((item) => (
                <label key={item} className="flex items-center gap-2 text-xs">
                  <Checkbox
                    checked={scope.includes(item)}
                    onCheckedChange={(v) =>
                      setScope((prev) =>
                        v === true ? [...prev, item] : prev.filter((x) => x !== item)
                      )
                    }
                  />
                  {item}
                </label>
              ))}
            </div>
          </Field>
          <Alert variant="destructive">
            <AlertTitle>此操作不可撤销</AlertTitle>
            <AlertDescription>
              为防止误操作，请输入「清除」两个字后确认。邮箱服务端的数据不会被删除。
            </AlertDescription>
          </Alert>
          <Field>
            <FieldLabel htmlFor="clear-confirm">输入「清除」确认</FieldLabel>
            <Input
              id="clear-confirm"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="清除"
            />
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            variant="destructive"
            disabled={text !== '清除' || scope.length === 0}
            onClick={() => {
              onOpenChange(false)
              setText('')
              toast.success('已清除所选本地数据与凭据（原型演示）')
            }}
          >
            确认清除
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function SettingsPage() {
  const navigate = useNavigate()
  const { section = 'accounts' } = useParams<{ section?: string }>()
  const currentSection = sectionMeta[section] ? section : 'accounts'
  const meta = sectionMeta[currentSection]
  const desktopInfo = useDesktopInfo()

  const [addOpen, setAddOpen] = useState(false)
  const [privacyOpen, setPrivacyOpen] = useState(false)
  const [restoreOpen, setRestoreOpen] = useState(false)
  const [clearOpen, setClearOpen] = useState(false)
  const [removeAccount, setRemoveAccount] = useState<string | null>(null)
  const [clearCredsOpen, setClearCredsOpen] = useState(false)
  const [editAccountId, setEditAccountId] = useState<string | null>(null)
  const [accountName, setAccountName] = useState('')
  const [accountProtocol, setAccountProtocol] = useState<'IMAP' | 'POP3'>('IMAP')
  const [popRetention, setPopRetention] = useState('7')
  const [editAccountOpen, setEditAccountOpen] = useState(false)

  // 通用
  const [autoLaunch, setAutoLaunch] = useState(false)
  const [closeToTray, setCloseToTray] = useState('tray')
  const [notify, setNotify] = useState(true)
  const [preview, setPreview] = useState(false)
  const [dnd, setDnd] = useState(true)
  const [theme, setTheme] = useState('light')
  const [checkingUpdate, setCheckingUpdate] = useState(false)

  // 写信
  const [signatures, setSignatures] = useState([
    { id: 'sg1', name: '默认签名', account: '工作邮箱', scene: '新邮件 / 回复', content: '李强\n销售经理 · 本公司\n138-0000-2048' },
    { id: 'sg2', name: '简洁签名', account: '全部账号', scene: '回复 / 转发', content: '李强' },
  ])
  const [templates, setTemplates] = useState([
    { id: 't1', name: '报价发送模板', category: '销售', scope: '全部账号', subject: '12月报价确认' },
    { id: 't2', name: '会议邀请跟进', category: '客户', scope: '工作邮箱', subject: '会议纪要跟进' },
    { id: 't3', name: '周报提交提醒', category: '内部', scope: '工作邮箱', subject: '本周周报提交提醒' },
  ])
  const [signatureOpen, setSignatureOpen] = useState(false)
  const [signatureDraft, setSignatureDraft] = useState({ name: '', account: '工作邮箱', scene: '新邮件 / 回复', content: '' })
  const [templateOpen, setTemplateOpen] = useState(false)
  const [templateDraft, setTemplateDraft] = useState({ name: '', category: '销售', scope: '全部账号', subject: '' })

  // 通讯录与日历
  const [autoCollect, setAutoCollect] = useState(false)
  const [collect90, setCollect90] = useState(false)

  // 隐私
  const [redaction, setRedaction] = useState(true)
  const [attachmentAnalysis, setAttachmentAnalysis] = useState(true)

  // 数据
  const [backupProgress, setBackupProgress] = useState<number | null>(null)
  const [lastBackup, setLastBackup] = useState('2026-12-15 21:30')
  const [restoreAfter, setRestoreAfter] = useState(false)

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
    return () => {
      document.documentElement.classList.remove('dark')
    }
  }, [theme])

  useEffect(() => {
    if (backupProgress === null) return
    if (backupProgress >= 100) {
      const timer = window.setTimeout(() => {
        setBackupProgress(null)
        setLastBackup('2026-12-22 10:45')
        setRestoreAfter(true)
        toast.success('备份完成：mailagent-backup-20261222-1045.zip（约 3.2 GB）')
      }, 300)
      return () => window.clearTimeout(timer)
    }
    const timer = window.setInterval(() => {
      setBackupProgress((p) => (p === null ? null : Math.min(100, p + 8)))
    }, 250)
    return () => window.clearInterval(timer)
  }, [backupProgress])

  function checkUpdate() {
    setCheckingUpdate(true)
    window.setTimeout(() => {
      setCheckingUpdate(false)
      toast.success('已是最新版本 v1.0.0')
    }, 900)
  }

  const editAccount = accounts.find((a) => a.id === editAccountId)

  return (
    <div className="flex h-full min-h-0">
      <aside className="flex w-52 shrink-0 flex-col border-r bg-sidebar">
        <div className="flex h-11 shrink-0 items-center gap-2 border-b px-3">
          <span className="text-sm font-semibold">设置</span>
          <Badge variant="outline" className="text-[10px]">
            本地优先
          </Badge>
        </div>
        <div className="app-scroll min-h-0 flex-1 overflow-y-auto p-2">
          {navGroups.map((group) => (
            <div key={group.label} className="mb-2 flex flex-col gap-0.5">
              <span className="px-2 py-1 text-[10px] font-medium text-muted-foreground">
                {group.label}
              </span>
              {group.items.map((item) => {
                const Icon = item.icon
                const active = currentSection === item.id
                return (
                  <Link
                    key={item.id}
                    to={`/settings/${item.id}`}
                    className={cn(
                      'flex items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] transition-colors',
                      active
                        ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
                        : 'hover:bg-sidebar-accent/60'
                    )}
                  >
                    <Icon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="truncate">{item.name}</span>
                  </Link>
                )
              })}
            </div>
          ))}
        </div>
        <div className="shrink-0 border-t p-2">
          <Button variant="ghost" size="sm" className="w-full justify-start gap-2 text-xs" asChild>
            <Link to="/screens">
              <LayoutGridIcon className="size-3.5" />
              界面目录
            </Link>
          </Button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b bg-card px-4">
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="text-sm font-semibold">{meta.title}</h1>
            <span className="hidden truncate text-xs text-muted-foreground md:inline">
              {meta.desc}
            </span>
          </div>
          <Button variant="outline" size="sm" onClick={() => navigate('/mail')}>
            返回邮件
          </Button>
        </div>

        {currentSection === 'rules' ? (
          <div className="min-h-0 flex-1">
            <RulesManager />
          </div>
        ) : (
          <div className="app-scroll min-h-0 flex-1 overflow-y-auto bg-background p-4">
            <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 pb-6">
              {currentSection === 'accounts' && (
                <>
                  <Alert>
                    <ShieldCheckIcon />
                    <AlertTitle>账号连接状态</AlertTitle>
                    <AlertDescription>
                      密码与令牌仅加密保存在 Windows 凭据中。认证失败时保留本地邮件数据、不自动删除；修正后恢复同步与发信。
                    </AlertDescription>
                  </Alert>

                  <Card className="gap-3">
                    <CardHeader>
                      <CardTitle className="text-sm">邮箱账号（{accounts.length}）</CardTitle>
                      <CardDescription className="text-xs">
                        支持 IMAP、POP3、Microsoft 365（OAuth 2.0）与 CalDAV / CardDAV。
                      </CardDescription>
                      <CardAction>
                        <Button size="sm" onClick={() => setAddOpen(true)}>
                          <PlusIcon data-icon="inline-start" />
                          添加账号
                        </Button>
                      </CardAction>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-2">
                      {accounts.map((account) => {
                        const sm = statusMeta[account.status]
                        return (
                          <div key={account.id} className="flex flex-col gap-2 rounded-lg border p-3">
                            <div className="flex flex-wrap items-center gap-3">
                              <span className={cn('flex size-8 items-center justify-center rounded-lg text-xs font-semibold text-white', account.color)}>
                                {account.name.slice(0, 1)}
                              </span>
                              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-sm font-medium">{account.name}</span>
                                  <StatusDot status={account.status} />
                                  <span className={cn('text-[11px]', sm.text)}>{sm.label}</span>
                                  <Badge variant="outline" className="text-[10px]">
                                    {account.protocol}
                                  </Badge>
                                </div>
                                <span className="truncate text-xs text-muted-foreground">
                                  {account.email} · {account.folders.length} 个文件夹 · 未读 {account.unread}
                                </span>
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                <Button
                                  variant="outline"
                                  size="xs"
                                  onClick={() => toast.success(`${account.name} 开始收信`)}
                                >
                                  <RefreshCwIcon data-icon="inline-start" />
                                  立即收信
                                </Button>
                                <Button
                                  variant="outline"
                                  size="xs"
                                  onClick={() => {
                                    setEditAccountId(account.id)
                                    setAccountName(account.name)
                                    setAccountProtocol(account.protocol === 'POP3/SMTP' ? 'POP3' : 'IMAP')
                                    setEditAccountOpen(true)
                                  }}
                                >
                                  编辑配置
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="xs"
                                  className="text-destructive"
                                  onClick={() => setRemoveAccount(account.name)}
                                >
                                  移除
                                </Button>
                              </div>
                            </div>
                            {account.status === 'syncing' && account.progress !== undefined && (
                              <div className="flex items-center gap-2 pl-11">
                                <Progress value={account.progress} className="h-1.5 flex-1" />
                                <span className="text-[10px] text-muted-foreground">
                                  首次同步中 {account.progress}% · 保留历史 30 天
                                </span>
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </CardContent>
                  </Card>

                  <Card className="gap-3">
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2 text-sm">
                        <CalendarDaysIcon className="size-4 text-primary" />
                        CalDAV / CardDAV 同步
                      </CardTitle>
                      <CardDescription className="text-xs">
                        独立于邮箱账号的日历与通讯录集合；双向同步冲突默认保留两者。
                      </CardDescription>
                      <CardAction>
                        <Badge variant="secondary" className="text-success">
                          ● 已连接
                        </Badge>
                      </CardAction>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-3">
                      <div className="grid gap-1.5 text-xs sm:grid-cols-2">
                        <span className="text-muted-foreground">服务地址</span>
                        <span className="font-mono">https://dav.example.com</span>
                        <span className="text-muted-foreground">最近同步</span>
                        <span>今天 10:20 · 成功</span>
                        <span className="text-muted-foreground">发现的集合</span>
                        <span className="flex flex-wrap gap-1">
                          <Badge variant="secondary">工作日历</Badge>
                          <Badge variant="secondary">个人日历</Badge>
                          <Badge variant="outline">团队通讯录（只读）</Badge>
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button variant="outline" size="xs" onClick={() => toast.success('已重新发现 3 个集合并刷新同步')}>
                          重新发现集合
                        </Button>
                        <span className="text-[11px] text-muted-foreground">
                          失败时展示原因，不影响已有本地日历与通讯录。
                        </span>
                      </div>
                    </CardContent>
                  </Card>
                </>
              )}

              {currentSection === 'general' && (
                <>
                  <Card className="gap-1">
                    <CardHeader>
                      <CardTitle className="text-sm">启动与后台</CardTitle>
                    </CardHeader>
                    <CardContent className="divide-y">
                      <SettingRow title="开机自动启动" description="登录 Windows 后在后台静默启动">
                        <Switch checked={autoLaunch} onCheckedChange={setAutoLaunch} />
                      </SettingRow>
                      <SettingRow title="启动后最小化到托盘" description="只运行后台同步与提醒">
                        <Switch defaultChecked />
                      </SettingRow>
                      <SettingRow title="关闭主窗口时" description="托盘常驻时继续收信与提醒">
                        <Select value={closeToTray} onValueChange={setCloseToTray}>
                          <SelectTrigger size="sm" className="w-36">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              <SelectItem value="tray">最小化到托盘（默认）</SelectItem>
                              <SelectItem value="quit">退出应用</SelectItem>
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </SettingRow>
                      <SettingRow title="后台运行" description="V1.0 为单实例应用，不注册常驻后台服务">
                        <Badge variant="outline" className="text-[10px]">
                          单实例
                        </Badge>
                      </SettingRow>
                    </CardContent>
                  </Card>

                  <Card className="gap-1">
                    <CardHeader>
                      <CardTitle className="text-sm">通知与托盘</CardTitle>
                    </CardHeader>
                    <CardContent className="divide-y">
                      <SettingRow title="新邮件系统通知" description="使用 Windows 系统通知，点击跳转到对应会话">
                        <Switch checked={notify} onCheckedChange={setNotify} />
                      </SettingRow>
                      <SettingRow title="通知显示发件人与正文预览" description="关闭后仅显示「收到新邮件」">
                        <Switch checked={preview} onCheckedChange={setPreview} />
                      </SettingRow>
                      <SettingRow title="勿扰时段" description="时段内不弹出通知，摘要仍会生成">
                        <Switch checked={dnd} onCheckedChange={setDnd} />
                        <Input type="time" defaultValue="22:00" className="h-7 w-24 text-xs" disabled={!dnd} />
                        <span className="text-xs text-muted-foreground">至</span>
                        <Input type="time" defaultValue="08:00" className="h-7 w-24 text-xs" disabled={!dnd} />
                      </SettingRow>
                      <SettingRow title="托盘未读角标" description="在托盘图标上叠加未读数量">
                        <Switch defaultChecked />
                      </SettingRow>
                      <SettingRow title="通知声音" description="新邮件提示音">
                        <Select defaultValue="soft">
                          <SelectTrigger size="sm" className="w-28">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              <SelectItem value="soft">轻柔</SelectItem>
                              <SelectItem value="none">静音</SelectItem>
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </SettingRow>
                      <Alert>
                        <CheckCircle2Icon />
                        <AlertTitle>Windows 通知权限正常</AlertTitle>
                        <AlertDescription>
                          系统通知已开启；若未收到提醒，请检查 Windows「专注助手」。
                        </AlertDescription>
                        <AlertAction>
                          <Button variant="outline" size="xs" onClick={() => toast.info('已打开系统通知设置（原型）')}>
                            打开系统设置
                          </Button>
                        </AlertAction>
                      </Alert>
                    </CardContent>
                  </Card>

                  <Card className="gap-1">
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2 text-sm">
                        <PaletteIcon className="size-4 text-primary" />
                        外观与语言
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="divide-y">
                      <SettingRow title="界面主题" description="浅色为默认；深色与跟随系统可用于夜间使用">
                        <Select value={theme} onValueChange={setTheme}>
                          <SelectTrigger size="sm" className="w-28">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              <SelectItem value="light">浅色</SelectItem>
                              <SelectItem value="dark">深色</SelectItem>
                              <SelectItem value="system">跟随系统</SelectItem>
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </SettingRow>
                      <SettingRow title="列表密度" description="邮件列表与表格的行高">
                        <Select defaultValue="standard">
                          <SelectTrigger size="sm" className="w-24">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              <SelectItem value="standard">标准</SelectItem>
                              <SelectItem value="compact">紧凑</SelectItem>
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </SettingRow>
                      <SettingRow title="界面语言" description="V1.0 仅提供简体中文">
                        <Select defaultValue="zh-CN">
                          <SelectTrigger size="sm" className="w-32">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              <SelectItem value="zh-CN">简体中文</SelectItem>
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </SettingRow>
                    </CardContent>
                  </Card>

                  <Card className="gap-2">
                    <CardHeader>
                      <CardTitle className="text-sm">更新</CardTitle>
                    </CardHeader>
                    <CardContent className="flex flex-wrap items-center gap-3 text-xs">
                      <span className="text-muted-foreground">当前版本 1.0.0（2026-12-22）</span>
                      <Button variant="outline" size="sm" onClick={checkUpdate} disabled={checkingUpdate}>
                        {checkingUpdate && <Spinner data-icon="inline-start" />}
                        检查更新
                      </Button>
                      <span className="text-muted-foreground">
                        V1.0 不内置自动更新，需手动下载安装包覆盖安装。
                      </span>
                    </CardContent>
                  </Card>
                </>
              )}

              {currentSection === 'compose' && (
                <>
                  <Card className="gap-1">
                    <CardHeader>
                      <CardTitle className="text-sm">默认写信设置</CardTitle>
                    </CardHeader>
                    <CardContent className="divide-y">
                      <SettingRow title="默认发件账号" description="新建邮件时默认使用的账号">
                        <Select defaultValue="work">
                          <SelectTrigger size="sm" className="w-44">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              <SelectItem value="work">工作邮箱 · liqiang@corp.cn</SelectItem>
                              <SelectItem value="personal">个人邮箱 · liqiang.home@example.com</SelectItem>
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </SettingRow>
                      <SettingRow title="默认正文格式" description="切换到纯文本会丢失已有格式，并给出确认提示">
                        <Select defaultValue="html">
                          <SelectTrigger size="sm" className="w-28">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              <SelectItem value="html">富文本 HTML</SelectItem>
                              <SelectItem value="plain">纯文本</SelectItem>
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </SettingRow>
                      <SettingRow title="回复与转发时引用原文" description="默认开启，可在写信时临时取消">
                        <Switch defaultChecked />
                      </SettingRow>
                      <SettingRow title="发送成功后" description="发送成功写入已发送文件夹">
                        <Select defaultValue="list">
                          <SelectTrigger size="sm" className="w-32">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              <SelectItem value="list">返回邮件列表</SelectItem>
                              <SelectItem value="stay">留在写信页</SelectItem>
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </SettingRow>
                      <SettingRow title="附件单封上限" description="超过上限阻止发送并提示；普通发信上限 25MB">
                        <Input defaultValue="25" className="h-7 w-20 text-xs" />
                        <span className="text-xs text-muted-foreground">MB</span>
                      </SettingRow>
                    </CardContent>
                  </Card>

                  <Card className="gap-3">
                    <CardHeader>
                      <CardTitle className="text-sm">签名管理（{signatures.length}）</CardTitle>
                      <CardDescription className="text-xs">
                        签名内容支持富文本与图片；在写信页可按发件账号选择默认签名。
                      </CardDescription>
                      <CardAction>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setSignatureDraft({ name: '', account: '工作邮箱', scene: '新邮件 / 回复', content: '' })
                            setSignatureOpen(true)
                          }}
                        >
                          <PlusIcon data-icon="inline-start" />
                          新建签名
                        </Button>
                      </CardAction>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-2">
                      {signatures.map((sig, index) => (
                        <div key={sig.id} className="flex items-start gap-3 rounded-lg border p-3">
                          <div className="flex min-w-0 flex-1 flex-col gap-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-medium">{sig.name}</span>
                              {index === 0 && (
                                <Badge variant="secondary" className="text-[10px]">
                                  默认
                                </Badge>
                              )}
                              <span className="text-[11px] text-muted-foreground">
                                {sig.account} · {sig.scene}
                              </span>
                            </div>
                            <p className="whitespace-pre-wrap text-xs text-muted-foreground">
                              {sig.content}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-0.5">
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => {
                                setSignatureDraft({
                                  name: sig.name,
                                  account: sig.account,
                                  scene: sig.scene,
                                  content: sig.content,
                                })
                                setSignatureOpen(true)
                              }}
                            >
                              <PencilIcon data-icon="inline-start" />
                              编辑
                            </Button>
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => {
                                setSignatures((prev) => prev.filter((s) => s.id !== sig.id))
                                toast.success('签名已删除')
                              }}
                            >
                              删除
                            </Button>
                          </div>
                        </div>
                      ))}
                    </CardContent>
                  </Card>

                  <Card className="gap-3">
                    <CardHeader>
                      <CardTitle className="text-sm">模板管理（{templates.length}）</CardTitle>
                      <CardDescription className="text-xs">
                        模板包含名称、分类、适用范围、主题与正文（支持变量）；写信页可搜索并插入。
                      </CardDescription>
                      <CardAction>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setTemplateDraft({ name: '', category: '销售', scope: '全部账号', subject: '' })
                            setTemplateOpen(true)
                          }}
                        >
                          <PlusIcon data-icon="inline-start" />
                          新建模板
                        </Button>
                      </CardAction>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-2">
                      {templates.map((tpl) => (
                        <div key={tpl.id} className="flex items-center gap-3 rounded-lg border p-3">
                          <FilePenIcon className="size-4 shrink-0 text-muted-foreground" />
                          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-medium">{tpl.name}</span>
                              <Badge variant="secondary" className="text-[10px]">
                                {tpl.category}
                              </Badge>
                              <Badge variant="outline" className="text-[10px]">
                                {tpl.scope}
                              </Badge>
                            </div>
                            <span className="text-xs text-muted-foreground">主题：{tpl.subject}</span>
                          </div>
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => {
                              setTemplates((prev) => prev.filter((t) => t.id !== tpl.id))
                              toast.success('模板已删除')
                            }}
                          >
                            删除
                          </Button>
                        </div>
                      ))}
                    </CardContent>
                  </Card>
                </>
              )}

              {currentSection === 'contacts-calendar' && (
                <>
                  <Card className="gap-1">
                    <CardHeader>
                      <CardTitle className="text-sm">联系人</CardTitle>
                    </CardHeader>
                    <CardContent className="divide-y">
                      <SettingRow
                        title="自动收集陌生联系人"
                        description="仅保存在本机；发件人或收件人不在通讯录时，将邮箱与显示名加入「陌生联系人」分组"
                      >
                        <Switch checked={autoCollect} onCheckedChange={setAutoCollect} />
                      </SettingRow>
                      <SettingRow title="仅收集最近 90 天有往来的地址" description="更早的地址不自动收集">
                        <Switch checked={collect90} onCheckedChange={setCollect90} disabled={!autoCollect} />
                      </SettingRow>
                      <SettingRow title="不自动收集 noreply / no-reply 地址" description="系统通知类地址自动排除">
                        <Switch defaultChecked disabled={!autoCollect} />
                      </SettingRow>
                    </CardContent>
                  </Card>

                  <Card className="gap-3">
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2 text-sm">
                        <CalendarDaysIcon className="size-4 text-primary" />
                        日历与 CardDAV
                      </CardTitle>
                      <CardDescription className="text-xs">
                        CalDAV / CardDAV 集合在账号页配置；此处设置冲突策略与默认提醒。
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-4">
                      <FieldGroup className="gap-3">
                        <div className="grid gap-3 sm:grid-cols-2">
                          <Field>
                            <FieldLabel>双向同步冲突策略</FieldLabel>
                            <Select defaultValue="keep-both">
                              <SelectTrigger className="w-full">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectGroup>
                                  <SelectItem value="keep-both">保留两者（默认）</SelectItem>
                                  <SelectItem value="local">以客户端修改为准</SelectItem>
                                  <SelectItem value="server">以服务端为准</SelectItem>
                                </SelectGroup>
                              </SelectContent>
                            </Select>
                            <FieldDescription>同步在同一集合内是事务性的。</FieldDescription>
                          </Field>
                          <Field>
                            <FieldLabel>默认日历</FieldLabel>
                            <Select defaultValue="mine">
                              <SelectTrigger className="w-full">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectGroup>
                                  <SelectItem value="mine">我的日历</SelectItem>
                                  <SelectItem value="work">工作</SelectItem>
                                </SelectGroup>
                              </SelectContent>
                            </Select>
                          </Field>
                          <Field>
                            <FieldLabel>默认提醒时间</FieldLabel>
                            <Select defaultValue="15">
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
                        </div>
                        <div className="flex flex-col gap-2 rounded-lg border p-3">
                          <p className="text-xs font-medium">会议邀请处理</p>
                          <label className="flex items-center gap-2 text-xs">
                            <Checkbox />
                            收到 ICS 会议邀请时自动添加到日历（默认关闭，由用户在邮件中手动「加入日历」）
                          </label>
                          <label className="flex items-center gap-2 text-xs text-muted-foreground">
                            <Checkbox disabled />
                            自动回复会议邀请（V1.0 不提供，避免未经确认发送邮件）
                          </label>
                          <p className="text-[11px] text-muted-foreground">
                            无法解析的 ICS 仍按原文展示并支持手动加入；会议取消或更新时关联原日历事件。
                          </p>
                        </div>
                      </FieldGroup>
                      <div className="flex items-center gap-2">
                        <Button size="sm" onClick={() => toast.success('通讯录与日历设置已保存')}>
                          保存设置
                        </Button>
                        <Button variant="outline" size="sm" asChild>
                          <Link to="/contacts?dialog=import">打开通讯录导入</Link>
                        </Button>
                        <Button variant="ghost" size="sm" asChild>
                          <Link to="/calendar">打开日历与待办</Link>
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                </>
              )}

              {currentSection === 'ai' && <AiSettingsPanel />}

              {currentSection === 'privacy' && (
                <>
                  <Card className="gap-3">
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2 text-sm">
                        <ShieldCheckIcon className="size-4 text-primary" />
                        AI 内容隐私与脱敏
                      </CardTitle>
                      <CardDescription className="text-xs">
                        发送给模型的邮件正文与摘要默认脱敏；映射表仅在本次请求内存中存在，不落盘、不写日志。
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-3">
                      <div className="divide-y">
                        <SettingRow
                          title="发送前脱敏手机号 / 身份证 / 银行卡 / 邮箱"
                          description="仅替换发送内容中的敏感串，本地邮件保持原样；模型返回后在本地还原"
                        >
                          <Switch
                            checked={redaction}
                            onCheckedChange={(v) => {
                              if (!v) toast.warning('关闭后，邮件原文将发送给所配置的模型服务方')
                              setRedaction(v)
                            }}
                          />
                        </SettingRow>
                        <SettingRow
                          title="分析附件内容（可提取文本）"
                          description="TXT / PDF / DOCX / XLSX 等提取文本后可被摘要、搜索与问答引用"
                        >
                          <Switch checked={attachmentAnalysis} onCheckedChange={setAttachmentAnalysis} />
                        </SettingRow>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button variant="outline" size="sm" onClick={() => setPrivacyOpen(true)}>
                          <ExternalLinkIcon data-icon="inline-start" />
                          查看隐私说明
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => toast.success('已清理已缓存的附件提取文本')}
                        >
                          清理附件提取缓存
                        </Button>
                        <Button variant="ghost" size="sm" asChild>
                          <Link to="/settings/ai">前往 AI 服务与任务路由</Link>
                        </Button>
                      </div>
                    </CardContent>
                  </Card>

                  <Card className="gap-3">
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2 text-sm">
                        <KeyRoundIcon className="size-4 text-primary" />
                        凭据与安全
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-3">
                      <Alert>
                        <CheckCircle2Icon />
                        <AlertTitle>凭据加密存储正常</AlertTitle>
                        <AlertDescription>
                          邮箱密码、OAuth 令牌与 API Key 仅存储在 Windows 凭据（DPAPI）中，数据库只保存引用标识；页面仅显示后四位且不可查看明文。
                        </AlertDescription>
                      </Alert>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          className="text-destructive"
                          onClick={() => setClearCredsOpen(true)}
                        >
                          <Trash2Icon data-icon="inline-start" />
                          清除全部凭据
                        </Button>
                        <span className="text-[11px] text-muted-foreground">
                          清除后账号需重新授权或输入密码，本地邮件数据保留。
                        </span>
                      </div>
                      <Separator />
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        本地数据访问由 Windows 账户权限与磁盘权限控制，不另设应用级加密口令；建议为系统账户设置强密码并启用 BitLocker 磁盘加密。
                      </p>
                    </CardContent>
                  </Card>

                  <Card className="gap-3">
                    <CardHeader>
                      <CardTitle className="text-sm">日志与诊断</CardTitle>
                      <CardDescription className="text-xs">
                        日志用于排查同步、发信与 AI 调用问题；诊断包不包含任何凭据与 API Key。
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-3">
                      <div className="divide-y">
                        <SettingRow title="日志保留时长" description="超期日志自动清理">
                          <Select defaultValue="7">
                            <SelectTrigger size="sm" className="w-24">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectGroup>
                                <SelectItem value="7">7 天</SelectItem>
                                <SelectItem value="30">30 天</SelectItem>
                                <SelectItem value="90">90 天</SelectItem>
                              </SelectGroup>
                            </SelectContent>
                          </Select>
                        </SettingRow>
                        <SettingRow title="日志内容" description="同步与发信错误、AI 调用耗时与状态；不记录密码等凭据，但可能包含邮箱地址与主题">
                          <Badge variant="outline" className="text-[10px]">
                            本地文件
                          </Badge>
                        </SettingRow>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button variant="outline" size="sm" onClick={() => toast.info('已打开日志目录')}>
                          <FolderOpenIcon data-icon="inline-start" />
                          打开日志目录
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => toast.success('已导出诊断包 mailagent-diagnostics-20261222.zip')}>
                          <DownloadIcon data-icon="inline-start" />
                          导出诊断包
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => toast.success('已清空日志')}>
                          清除日志
                        </Button>
                      </div>
                      <Alert>
                        <TriangleAlertIcon />
                        <AlertTitle>分享诊断包前请检查</AlertTitle>
                        <AlertDescription>
                          诊断包不含密码、令牌、API Key 与邮件正文，但日志可能包含邮箱地址、主题与错误堆栈。
                        </AlertDescription>
                      </Alert>
                    </CardContent>
                  </Card>
                </>
              )}

              {currentSection === 'data' && (
                <>
                  <div className="grid gap-3 sm:grid-cols-3">
                    {[
                      { label: '本地数据库', value: '1.8 GB', desc: '邮件信封、正文、标签、摘要', pct: 62, icon: DatabaseIcon },
                      { label: '附件缓存', value: '2.4 GB', desc: '原始附件与提取文本缓存', pct: 48, icon: HardDriveIcon },
                      { label: '全文与向量索引', value: '420 MB', desc: '12,480 封邮件索引', pct: 24, icon: LayoutGridIcon },
                    ].map((item) => (
                      <Card key={item.label} size="sm" className="gap-2">
                        <CardHeader>
                          <CardTitle className="flex items-center gap-2 text-xs text-muted-foreground">
                            <item.icon className="size-3.5" />
                            {item.label}
                          </CardTitle>
                          <CardDescription className="text-xl font-semibold text-foreground">
                            {item.value}
                          </CardDescription>
                        </CardHeader>
                        <CardContent className="flex flex-col gap-1.5">
                          <Progress value={item.pct} className="h-1.5" />
                          <span className="text-[11px] text-muted-foreground">{item.desc}</span>
                        </CardContent>
                      </Card>
                    ))}
                  </div>

                  <Card className="gap-3">
                    <CardHeader>
                      <CardTitle className="text-sm">备份与恢复</CardTitle>
                      <CardDescription className="text-xs">
                        备份包含邮件、联系人、日历、待办、规则、AI 摘要与非敏感设置；不包含任何凭据与 API Key。
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-4">
                      <div className="grid gap-3 sm:grid-cols-2">
                        <Field>
                          <FieldLabel htmlFor="backup-path">备份保存位置</FieldLabel>
                          <div className="flex items-center gap-1.5">
                            <Input id="backup-path" defaultValue="D:\\Backup\\MailAgent\\" className="h-8 flex-1 text-xs" />
                            <Button variant="outline" size="sm" onClick={() => toast.info('选择备份文件夹（原型）')}>
                              更改…
                            </Button>
                          </div>
                          <FieldDescription>文件名格式 mailagent-backup-YYYYMMDD-HHmm.zip。</FieldDescription>
                        </Field>
                        <Field>
                          <FieldLabel>备份内容</FieldLabel>
                          <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-xs text-muted-foreground">
                            <span>邮件与标签</span>
                            <span>联系人 / 日历 / 待办</span>
                            <span>规则与模板</span>
                            <span>AI 摘要与设置</span>
                          </div>
                          <FieldDescription>恢复前会先自动快照当前数据。</FieldDescription>
                        </Field>
                      </div>

                      {backupProgress !== null && (
                        <div className="flex flex-col gap-1.5 rounded-lg border p-3">
                          <div className="flex items-center justify-between text-xs">
                            <span className="flex items-center gap-1.5">
                              <Spinner className="size-3.5" />
                              正在备份：打包数据库与附件缓存…
                            </span>
                            <span>{backupProgress}%</span>
                          </div>
                          <Progress value={backupProgress} className="h-1.5" />
                        </div>
                      )}

                      {restoreAfter && backupProgress === null && (
                        <Alert>
                          <CheckCircle2Icon />
                          <AlertTitle>最近备份成功：今天 10:45 · 3.2 GB</AlertTitle>
                          <AlertDescription>
                            文件名 mailagent-backup-20261222-1045.zip，保存在 D:\Backup\MailAgent\。上次备份：{lastBackup}。
                          </AlertDescription>
                        </Alert>
                      )}

                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          size="sm"
                          disabled={backupProgress !== null}
                          onClick={() => setBackupProgress(8)}
                        >
                          {backupProgress !== null ? <Spinner data-icon="inline-start" /> : <DownloadIcon data-icon="inline-start" />}
                          立即备份
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => setRestoreOpen(true)}>
                          <UploadIcon data-icon="inline-start" />
                          从备份恢复
                        </Button>
                        <span className="text-[11px] text-muted-foreground">
                          上次备份：{lastBackup}
                        </span>
                      </div>
                    </CardContent>
                  </Card>

                  <Card className="gap-3">
                    <CardHeader>
                      <CardTitle className="text-sm">导入与导出</CardTitle>
                      <CardDescription className="text-xs">
                        支持从其他邮件客户端迁移，也支持把本地邮件导出为通用格式。
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-wrap items-center gap-2">
                      <Button variant="outline" size="sm" asChild>
                        <Link to="/migration">
                          <UploadIcon data-icon="inline-start" />
                          打开迁移向导
                        </Link>
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => toast.success('已开始导出为 MBOX')}>
                        导出为 MBOX
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => toast.success('已开始导出为 EML 文件夹')}>
                        导出为 EML 文件夹
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => toast.success('已导出 AI 对话为 Markdown')}>
                        导出 AI 对话 Markdown
                      </Button>
                    </CardContent>
                  </Card>

                  <Card className="gap-3 border-destructive/40">
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2 text-sm text-destructive">
                        <TriangleAlertIcon className="size-4" />
                        数据清除
                      </CardTitle>
                      <CardDescription className="text-xs">
                        清除本地数据与凭据，或仅清理附件缓存。操作不可恢复，建议先完成备份。
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => toast.success('已清理附件缓存（释放约 2.4 GB）')}
                      >
                        清理附件缓存
                      </Button>
                      <Button variant="destructive" size="sm" onClick={() => setClearOpen(true)}>
                        <Trash2Icon data-icon="inline-start" />
                        清除全部本地数据与凭据
                      </Button>
                    </CardContent>
                  </Card>
                </>
              )}

              {currentSection === 'about' && (
                <>
                  <Card className="gap-4">
                    <CardContent className="flex flex-col items-center gap-3 py-6 text-center">
                      <div className="flex size-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground">
                        <MailIcon className="size-7" />
                      </div>
                      <div>
                        <p className="text-lg font-semibold">Mail Agent</p>
                        <p className="text-xs text-muted-foreground">
                          版本 {desktopInfo?.version ?? '1.0.0'} · 2026-12-22 · 本地优先的桌面邮件与 AI 助手
                        </p>
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          {desktopInfo
                            ? `桌面端运行环境：Electron ${desktopInfo.electron} · ${platformLabel(desktopInfo.platform)} · 单机本地模式`
                            : '未在 Electron 桌面壳中运行（浏览器预览模式）'}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <Button size="sm" onClick={checkUpdate} disabled={checkingUpdate}>
                          {checkingUpdate && <Spinner data-icon="inline-start" />}
                          <RefreshCwIcon data-icon="inline-start" />
                          检查更新
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => toast.info('已打开日志目录')}>
                          <FolderOpenIcon data-icon="inline-start" />
                          打开日志目录
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => toast.success('已导出诊断包')}>
                          <DownloadIcon data-icon="inline-start" />
                          导出诊断包
                        </Button>
                      </div>
                    </CardContent>
                  </Card>

                  <Card className="gap-3">
                    <CardHeader>
                      <CardTitle className="text-sm">隐私与更新说明</CardTitle>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-3 text-xs text-muted-foreground">
                      <div className="flex items-start gap-2">
                        <ShieldCheckIcon className="mt-0.5 size-4 shrink-0 text-primary" />
                        <p>
                          不接入遥测与崩溃上报，不自动上传日志。邮件与附件保存在本机，仅在你主动调用 AI 时向所配置的模型服务方发送完成任务所需的内容，并默认脱敏。
                        </p>
                      </div>
                      <div className="flex items-start gap-2">
                        <RotateCcwIcon className="mt-0.5 size-4 shrink-0 text-primary" />
                        <p>V1.0 不内置自动更新，需手动下载安装包覆盖安装；安装包使用代码签名。</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <Button variant="outline" size="sm" onClick={() => setPrivacyOpen(true)}>
                          查看数据与隐私说明
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            toast.success('已恢复默认界面与通知设置；账号、邮件与 AI 配置保留')
                          }
                        >
                          恢复默认设置
                        </Button>
                      </div>
                    </CardContent>
                  </Card>

                  <Card className="gap-2">
                    <CardHeader>
                      <CardTitle className="text-sm">开源许可与存储位置</CardTitle>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-2 text-xs text-muted-foreground">
                      <p>Mail Agent 1.0.0 采用 MIT 许可；第三方组件许可见 THIRD_PARTY_NOTICES。</p>
                      <p className="font-mono">本地数据目录：%APPDATA%\MailAgent\</p>
                      <p>日志目录：%APPDATA%\MailAgent\logs\（默认保留 7 天）</p>
                      <Button
                        variant="outline"
                        size="sm"
                        className="w-fit"
                        onClick={() => toast.info('已打开开源许可清单')}
                      >
                        <ExternalLinkIcon data-icon="inline-start" />
                        查看第三方许可
                      </Button>
                    </CardContent>
                  </Card>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      <AddAccountDialog open={addOpen} onOpenChange={setAddOpen} />
      <AiPrivacyDialog open={privacyOpen} onOpenChange={setPrivacyOpen} />
      <RestoreDialog open={restoreOpen} onOpenChange={setRestoreOpen} />
      <ClearDataDialog open={clearOpen} onOpenChange={setClearOpen} />

      <Dialog open={clearCredsOpen} onOpenChange={setClearCredsOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>清除全部凭据</DialogTitle>
            <DialogDescription>
              将删除 Windows 凭据中的邮箱密码、OAuth 令牌与 API Key；本地邮件与 AI 配置保留，但相关账号需重新授权，AI 调用需重新填写密钥。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setClearCredsOpen(false)}>
              取消
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setClearCredsOpen(false)
                toast.success('已清除全部凭据')
              }}
            >
              确认清除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={removeAccount !== null} onOpenChange={(v) => !v && setRemoveAccount(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>移除账号「{removeAccount}」</DialogTitle>
            <DialogDescription>
              请选择本地数据保留策略；保留时变为离线本地账号，仍可搜索与查看历史邮件。
            </DialogDescription>
          </DialogHeader>
          <RadioGroup defaultValue="keep" className="gap-2">
            <Field orientation="horizontal">
              <RadioGroupItem value="keep" id="rm-keep" />
              <FieldLabel htmlFor="rm-keep">保留本地邮件（离线，仅不再收信）</FieldLabel>
            </Field>
            <Field orientation="horizontal">
              <RadioGroupItem value="delete" id="rm-delete" />
              <FieldLabel htmlFor="rm-delete">删除该账号本地邮件与缓存</FieldLabel>
            </Field>
          </RadioGroup>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoveAccount(null)}>
              取消
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setRemoveAccount(null)
                toast.success('账号已移除；凭据已从 Windows 凭据中删除')
              }}
            >
              确认移除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Sheet open={editAccountOpen} onOpenChange={setEditAccountOpen}>
        <SheetContent className="sm:max-w-md">
          <SheetHeader>
            <SheetTitle>编辑账号 · {editAccount?.email}</SheetTitle>
            <SheetDescription>
              修改显示名称、协议与同步范围；凭据仅在需要时替换。
            </SheetDescription>
          </SheetHeader>
          <div className="app-scroll flex-1 overflow-y-auto px-4">
            <FieldGroup className="gap-3">
              <Field>
                <FieldLabel htmlFor="acc-edit-name">显示名称</FieldLabel>
                <Input
                  id="acc-edit-name"
                  value={accountName}
                  onChange={(e) => setAccountName(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel>收信协议</FieldLabel>
                <ToggleGroup
                  type="single"
                  value={accountProtocol}
                  onValueChange={(v) => {
                    if (v === 'IMAP' || v === 'POP3') setAccountProtocol(v)
                  }}
                  variant="outline"
                  size="sm"
                  className="w-full"
                >
                  <ToggleGroupItem value="IMAP" className="flex-1">
                    IMAP
                  </ToggleGroupItem>
                  <ToggleGroupItem value="POP3" className="flex-1">
                    POP3
                  </ToggleGroupItem>
                </ToggleGroup>
                {accountProtocol === 'POP3' && (
                  <Alert className="mt-2">
                    <TriangleAlertIcon />
                    <AlertTitle>POP3 不映射服务端文件夹</AlertTitle>
                    <AlertDescription>
                      仅收件箱可同步，移动与删除行为取决于服务端保留策略。
                    </AlertDescription>
                  </Alert>
                )}
              </Field>
              <Field>
                <FieldLabel>服务器副本保留（POP3）</FieldLabel>
                <Select value={popRetention} onValueChange={setPopRetention}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="7">保留 7 天（默认）</SelectItem>
                      <SelectItem value="30">保留 30 天</SelectItem>
                      <SelectItem value="0">下载成功后删除服务端副本</SelectItem>
                      <SelectItem value="keep">永久保留</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel>首次同步范围</FieldLabel>
                <Select defaultValue="30">
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="30">最近 30 天（默认）</SelectItem>
                      <SelectItem value="90">最近 90 天</SelectItem>
                      <SelectItem value="all">全部历史邮件</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel>自动收信间隔</FieldLabel>
                <Select defaultValue="5">
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="1">每 1 分钟</SelectItem>
                      <SelectItem value="5">每 5 分钟（默认）</SelectItem>
                      <SelectItem value="15">每 15 分钟</SelectItem>
                      <SelectItem value="manual">仅手动收信</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
            </FieldGroup>
          </div>
          <SheetFooter>
            <Button variant="outline" onClick={() => setEditAccountOpen(false)}>
              取消
            </Button>
            <Button
              onClick={() => {
                setEditAccountOpen(false)
                toast.success('账号设置已保存')
              }}
            >
              保存设置
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <Dialog open={signatureOpen} onOpenChange={setSignatureOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>签名</DialogTitle>
            <DialogDescription>
              可设置名称、适用账号、默认场景与内容；内容支持富文本与图片。
            </DialogDescription>
          </DialogHeader>
          <FieldGroup className="gap-3">
            <Field>
              <FieldLabel htmlFor="sig-name">签名名称</FieldLabel>
              <Input
                id="sig-name"
                value={signatureDraft.name}
                onChange={(e) => setSignatureDraft((p) => ({ ...p, name: e.target.value }))}
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field>
                <FieldLabel>适用账号</FieldLabel>
                <Select
                  value={signatureDraft.account}
                  onValueChange={(v) => setSignatureDraft((p) => ({ ...p, account: v }))}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="工作邮箱">工作邮箱</SelectItem>
                      <SelectItem value="全部账号">全部账号</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel>默认场景</FieldLabel>
                <Select
                  value={signatureDraft.scene}
                  onValueChange={(v) => setSignatureDraft((p) => ({ ...p, scene: v }))}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="新邮件 / 回复">新邮件 / 回复</SelectItem>
                      <SelectItem value="回复 / 转发">回复 / 转发</SelectItem>
                      <SelectItem value="仅新邮件">仅新邮件</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <Field>
              <FieldLabel htmlFor="sig-content">签名内容</FieldLabel>
              <Textarea
                id="sig-content"
                value={signatureDraft.content}
                onChange={(e) => setSignatureDraft((p) => ({ ...p, content: e.target.value }))}
                rows={4}
              />
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSignatureOpen(false)}>
              取消
            </Button>
            <Button
              onClick={() => {
                if (!signatureDraft.name.trim()) {
                  toast.error('请填写签名名称')
                  return
                }
                setSignatures((prev) => [
                  ...prev,
                  { id: `sg-${Date.now()}`, ...signatureDraft },
                ])
                setSignatureOpen(false)
                toast.success('签名已保存')
              }}
            >
              保存签名
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={templateOpen} onOpenChange={setTemplateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建模板</DialogTitle>
            <DialogDescription>模板包含名称、分类、适用范围与主题；正文可在写信页插入。</DialogDescription>
          </DialogHeader>
          <FieldGroup className="gap-3">
            <Field>
              <FieldLabel htmlFor="tpl-name">模板名称</FieldLabel>
              <Input
                id="tpl-name"
                value={templateDraft.name}
                onChange={(e) => setTemplateDraft((p) => ({ ...p, name: e.target.value }))}
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field>
                <FieldLabel>分类</FieldLabel>
                <Select
                  value={templateDraft.category}
                  onValueChange={(v) => setTemplateDraft((p) => ({ ...p, category: v }))}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="销售">销售</SelectItem>
                      <SelectItem value="客户">客户</SelectItem>
                      <SelectItem value="内部">内部</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel>适用范围</FieldLabel>
                <Select
                  value={templateDraft.scope}
                  onValueChange={(v) => setTemplateDraft((p) => ({ ...p, scope: v }))}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="全部账号">全部账号</SelectItem>
                      <SelectItem value="工作邮箱">工作邮箱</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <Field>
              <FieldLabel htmlFor="tpl-subject">主题</FieldLabel>
              <Input
                id="tpl-subject"
                value={templateDraft.subject}
                onChange={(e) => setTemplateDraft((p) => ({ ...p, subject: e.target.value }))}
              />
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTemplateOpen(false)}>
              取消
            </Button>
            <Button
              onClick={() => {
                if (!templateDraft.name.trim()) {
                  toast.error('请填写模板名称')
                  return
                }
                setTemplates((prev) => [
                  ...prev,
                  { id: `tpl-${Date.now()}`, ...templateDraft },
                ])
                setTemplateOpen(false)
                toast.success('模板已保存')
              }}
            >
              保存模板
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  )
}
