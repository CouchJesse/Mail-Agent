import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CalendarDaysIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  EyeIcon,
  EyeOffIcon,
  ExternalLinkIcon,
  RefreshCwIcon,
  TriangleAlertIcon,
} from 'lucide-react'
import { toast } from 'sonner'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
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
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group'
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
import { Spinner } from '@/components/ui/spinner'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { cn } from '@/lib/utils'

type Preset = {
  id: string
  name: string
  short: string
  tone: string
  kind: 'mail' | 'oauth' | 'dav'
  protocol?: 'IMAP' | 'POP3'
  imapHost?: string
  imapPort?: string
  smtpHost?: string
  smtpPort?: string
  hint?: string
}

const presets: Preset[] = [
  { id: 'qq', name: 'QQ邮箱', short: 'Q', tone: 'bg-chart-1', kind: 'mail', imapHost: 'imap.qq.com', imapPort: '993', smtpHost: 'smtp.qq.com', smtpPort: '465', hint: '需使用 QQ 邮箱「授权码」登录，而非 QQ 密码。' },
  { id: '163', name: '163 邮箱', short: '163', tone: 'bg-chart-5', kind: 'mail', imapHost: 'imap.163.com', imapPort: '993', smtpHost: 'smtp.163.com', smtpPort: '465', hint: '需在网页端开启 IMAP/SMTP 并获取客户端授权码。' },
  { id: '126', name: '126 邮箱', short: '126', tone: 'bg-chart-5', kind: 'mail', imapHost: 'imap.126.com', imapPort: '993', smtpHost: 'smtp.126.com', smtpPort: '465', hint: '需在网页端开启 IMAP/SMTP 并获取客户端授权码。' },
  { id: 'gmail', name: 'Gmail', short: 'G', tone: 'bg-destructive', kind: 'mail', imapHost: 'imap.gmail.com', imapPort: '993', smtpHost: 'smtp.gmail.com', smtpPort: '465', hint: '请使用「应用专用密码」，需先开启两步验证。' },
  { id: 'outlook', name: 'Outlook', short: 'O', tone: 'bg-info', kind: 'mail', imapHost: 'outlook.office365.com', imapPort: '993', smtpHost: 'smtp.office365.com', smtpPort: '587', hint: '推荐使用 Microsoft 365 授权接入以获得日历与联系人同步。' },
  { id: 'qq-ex', name: '腾讯企业邮', short: '企', tone: 'bg-chart-1', kind: 'mail', imapHost: 'imap.exmail.qq.com', imapPort: '993', smtpHost: 'smtp.exmail.qq.com', smtpPort: '465', hint: '企业邮箱可能要求开启「安全登录」并使用客户端专用密码。' },
  { id: 'netease-ex', name: '网易企业邮', short: '易', tone: 'bg-chart-5', kind: 'mail', imapHost: 'imap.qiye.163.com', imapPort: '993', smtpHost: 'smtp.qiye.163.com', smtpPort: '465' },
  { id: 'ali-ex', name: '阿里企业邮', short: '阿', tone: 'bg-warning', kind: 'mail', imapHost: 'imap.aliyun.com', imapPort: '993', smtpHost: 'smtp.aliyun.com', smtpPort: '465' },
  { id: 'ms365', name: 'Microsoft 365', short: 'M', tone: 'bg-info', kind: 'oauth', hint: '通过系统浏览器完成 OAuth 2.0 授权（PKCE），同步邮件、日历与联系人。' },
  { id: 'dav', name: 'CalDAV / CardDAV', short: 'DAV', tone: 'bg-chart-2', kind: 'dav', hint: '独立于邮箱账号，同步日历与通讯录集合。' },
  { id: 'other', name: '其他邮箱（手动配置）', short: '+', tone: 'bg-muted-foreground', kind: 'mail', hint: '仅支持具备标准 IMAP/POP3/SMTP 的邮箱，仅网页版邮箱暂不支持接入。' },
]

type VerifyState = 'idle' | 'testing' | 'pass' | 'partial' | 'fail'
type OAuthState = 'idle' | 'waiting' | 'success'

export function AddAccountDialog({
  open,
  onOpenChange,
  initialPreset = 'qq',
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialPreset?: string
}) {
  const [presetId, setPresetId] = useState(initialPreset)
  const [email, setEmail] = useState('liqiang@corp.cn')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [remember, setRemember] = useState(true)
  const [manual, setManual] = useState(false)
  const [protocol, setProtocol] = useState<'IMAP' | 'POP3'>('IMAP')
  const [imapHost, setImapHost] = useState('imap.qq.com')
  const [imapPort, setImapPort] = useState('993')
  const [imapEnc, setImapEnc] = useState('SSL/TLS')
  const [smtpHost, setSmtpHost] = useState('smtp.qq.com')
  const [smtpPort, setSmtpPort] = useState('465')
  const [smtpEnc, setSmtpEnc] = useState('SSL/TLS')
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [verify, setVerify] = useState<VerifyState>('idle')
  const [oauth, setOauth] = useState<OAuthState>('idle')

  const [davUrl, setDavUrl] = useState('https://dav.example.com')
  const [davUser, setDavUser] = useState('liqiang@corp.cn')
  const [davPass, setDavPass] = useState('')
  const [davDiscovered, setDavDiscovered] = useState(false)
  const [davLoading, setDavLoading] = useState(false)
  const timerRef = useRef<number | null>(null)

  const preset = useMemo(
    () => presets.find((p) => p.id === presetId) ?? presets[0],
    [presetId]
  )

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current)
    }
  }, [])

  function selectPreset(id: string) {
    setPresetId(id)
    const next = presets.find((p) => p.id === id) ?? presets[0]
    setVerify('idle')
    setOauth('idle')
    setDavDiscovered(false)
    setManual(next.id === 'other')
    if (next.kind === 'mail') {
      setImapHost(next.imapHost ?? '')
      setImapPort(next.imapPort ?? '993')
      setImapEnc((next.imapPort ?? '993') === '143' ? 'STARTTLS' : 'SSL/TLS')
      setSmtpHost(next.smtpHost ?? '')
      setSmtpPort(next.smtpPort ?? '465')
      setSmtpEnc((next.smtpPort ?? '465') === '587' ? 'STARTTLS' : 'SSL/TLS')
      setProtocol(next.id === 'qq' ? 'IMAP' : 'IMAP')
    }
  }

  function runTest() {
    setVerify('testing')
    if (timerRef.current) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      setVerify(presetId === 'gmail' ? 'partial' : 'pass')
    }, 1100)
  }

  function startOAuth() {
    setOauth('waiting')
    if (timerRef.current) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      setOauth('success')
    }, 1600)
  }

  function discoverDav() {
    setDavLoading(true)
    if (timerRef.current) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      setDavLoading(false)
      setDavDiscovered(true)
    }, 900)
  }

  function save() {
    toast.success(`已添加账号 ${email || preset.name}，开始首次同步`)
    onOpenChange(false)
  }

  const canSave =
    preset.kind === 'oauth'
      ? oauth === 'success'
      : preset.kind === 'dav'
        ? davDiscovered
        : verify === 'pass' || verify === 'partial'

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] gap-0 overflow-hidden p-0 sm:max-w-3xl">
        <DialogHeader className="border-b px-5 py-4">
          <DialogTitle>添加账号</DialogTitle>
          <DialogDescription>
            选择邮箱服务商或手动配置，保存前会校验收信与发信连接。
          </DialogDescription>
        </DialogHeader>

        <div className="app-scroll max-h-[calc(92vh-140px)] overflow-y-auto px-5 py-4">
          <FieldSet className="gap-3">
            <FieldLegend variant="label">选择邮箱服务</FieldLegend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {presets.map((item) => {
                const active = item.id === presetId
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectPreset(item.id)}
                    className={cn(
                      'flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors',
                      active
                        ? 'border-primary bg-accent text-accent-foreground'
                        : 'bg-card hover:bg-muted/60'
                    )}
                  >
                    <span
                      className={cn(
                        'flex size-6 shrink-0 items-center justify-center rounded-md text-[10px] font-semibold text-white',
                        item.tone
                      )}
                    >
                      {item.short}
                    </span>
                    <span className="truncate">{item.name}</span>
                  </button>
                )
              })}
            </div>
          </FieldSet>

          {preset.hint && (
            <Alert className="mt-3">
              <TriangleAlertIcon />
              <AlertTitle>{preset.name} 接入说明</AlertTitle>
              <AlertDescription>
                {preset.hint}
                {(presetId === 'qq' || presetId === '163' || presetId === 'gmail') && (
                  <button
                    type="button"
                    className="ml-1 inline-flex items-center gap-0.5 font-medium text-primary underline underline-offset-2"
                    onClick={() => toast.info('已在浏览器打开授权码获取指引')}
                  >
                    获取指引
                    <ExternalLinkIcon className="size-3" />
                  </button>
                )}
              </AlertDescription>
            </Alert>
          )}

          {preset.kind === 'mail' && (
            <div className="mt-4 grid gap-5 md:grid-cols-2">
              <FieldGroup className="gap-4">
                <div className="text-xs font-medium text-muted-foreground">账号信息</div>
                <Field>
                  <FieldLabel htmlFor="acc-email">邮箱地址</FieldLabel>
                  <Input
                    id="acc-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@example.com"
                    aria-invalid={email.length > 0 && !email.includes('@')}
                  />
                  {email.length > 0 && !email.includes('@') && (
                    <FieldDescription className="text-destructive">
                      请输入合法的邮箱地址（local@domain）。
                    </FieldDescription>
                  )}
                </Field>
                <Field>
                  <FieldLabel htmlFor="acc-password">密码 / 授权码</FieldLabel>
                  <InputGroup>
                    <InputGroupInput
                      id="acc-password"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="输入密码或客户端授权码"
                    />
                    <InputGroupAddon align="inline-end">
                      <InputGroupButton
                        size="icon-xs"
                        aria-label={showPassword ? '隐藏密码' : '显示密码'}
                        onClick={() => setShowPassword((v) => !v)}
                      >
                        {showPassword ? <EyeOffIcon /> : <EyeIcon />}
                      </InputGroupButton>
                    </InputGroupAddon>
                  </InputGroup>
                  <FieldDescription>
                    {!manual
                      ? '已按预设自动填充服务器设置，可展开高级设置改为手动配置。'
                      : '手动配置：请填写下方收信与发信服务器。'}
                  </FieldDescription>
                </Field>
                <Field orientation="horizontal">
                  <Checkbox
                    id="acc-remember"
                    checked={remember}
                    onCheckedChange={(v) => setRemember(v === true)}
                  />
                  <FieldLabel htmlFor="acc-remember">
                    记住密码（加密保存在 Windows 凭据中）
                  </FieldLabel>
                </Field>
              </FieldGroup>

              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">
                    服务器设置
                  </span>
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => setManual((v) => !v)}
                  >
                    {manual ? '使用预设配置' : '改为手动配置'}
                  </Button>
                </div>
                <Field>
                  <FieldLabel>收信协议</FieldLabel>
                  <ToggleGroup
                    type="single"
                    value={protocol}
                    onValueChange={(v) => {
                      if (v === 'IMAP' || v === 'POP3') setProtocol(v)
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
                </Field>
                <Field>
                  <FieldLabel htmlFor="imap-host">收信服务器</FieldLabel>
                  <Input
                    id="imap-host"
                    value={imapHost}
                    disabled={!manual}
                    onChange={(e) => setImapHost(e.target.value)}
                  />
                </Field>
                <div className="grid grid-cols-2 gap-2">
                  <Field>
                    <FieldLabel htmlFor="imap-port">端口</FieldLabel>
                    <Input
                      id="imap-port"
                      value={imapPort}
                      disabled={!manual}
                      onChange={(e) => setImapPort(e.target.value)}
                    />
                  </Field>
                  <Field>
                    <FieldLabel>加密方式</FieldLabel>
                    <Select value={imapEnc} onValueChange={setImapEnc} disabled={!manual}>
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectItem value="SSL/TLS">SSL/TLS</SelectItem>
                          <SelectItem value="STARTTLS">STARTTLS</SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Field>
                    <FieldLabel htmlFor="smtp-host">发信服务器</FieldLabel>
                    <Input
                      id="smtp-host"
                      value={smtpHost}
                      disabled={!manual}
                      onChange={(e) => setSmtpHost(e.target.value)}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="smtp-port">端口</FieldLabel>
                    <Input
                      id="smtp-port"
                      value={smtpPort}
                      disabled={!manual}
                      onChange={(e) => setSmtpPort(e.target.value)}
                    />
                  </Field>
                </div>
                <Field>
                  <FieldLabel>发信加密</FieldLabel>
                  <Select value={smtpEnc} onValueChange={setSmtpEnc} disabled={!manual}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="SSL/TLS">SSL/TLS</SelectItem>
                        <SelectItem value="STARTTLS">STARTTLS</SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              </div>
            </div>
          )}

          {preset.kind === 'mail' && (
            <Collapsible
              open={advancedOpen}
              onOpenChange={setAdvancedOpen}
              className="mt-4 rounded-lg border bg-muted/30 px-3 py-2"
            >
              <CollapsibleTrigger asChild>
                <button
                  type="button"
                  className="flex w-full items-center justify-between text-xs font-medium"
                >
                  <span>POP3 保留策略与高级选项</span>
                  <ChevronDownIcon
                    className={cn(
                      'size-3.5 text-muted-foreground transition-transform',
                      advancedOpen && 'rotate-180'
                    )}
                  />
                </button>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-3">
                <FieldGroup className="gap-3">
                  <Field orientation="horizontal">
                    <Checkbox id="pop3-only" defaultChecked />
                    <FieldLabel htmlFor="pop3-only">
                      仅同步收件箱（POP3 不映射服务端文件夹）
                    </FieldLabel>
                  </Field>
                  <Field>
                    <FieldLabel>服务器副本保留</FieldLabel>
                    <Select defaultValue="7">
                      <SelectTrigger className="w-full max-w-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectItem value="7">保留副本 7 天（默认）</SelectItem>
                          <SelectItem value="30">保留副本 30 天</SelectItem>
                          <SelectItem value="0">下载成功后立即删除</SelectItem>
                          <SelectItem value="keep">永久保留</SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                    <FieldDescription>
                      POP3 多设备同时收信可能重复，推荐优先使用 IMAP。
                    </FieldDescription>
                  </Field>
                </FieldGroup>
              </CollapsibleContent>
            </Collapsible>
          )}

          {preset.kind === 'oauth' && (
            <div className="mt-4 flex flex-col gap-4 rounded-lg border bg-muted/30 p-4">
              <div className="flex items-start gap-3">
                <div className="flex size-9 items-center justify-center rounded-lg bg-info/12 text-info">
                  <ExternalLinkIcon className="size-4" />
                </div>
                <div className="flex flex-col gap-1">
                  <p className="text-sm font-medium">使用系统浏览器授权 Microsoft 365</p>
                  <p className="text-xs text-muted-foreground">
                    权限范围：读写邮件、发送邮件、读写日历与联系人、离线访问。不会请求管理员同意。
                  </p>
                </div>
              </div>
              {oauth === 'idle' && (
                <Button className="w-fit" onClick={startOAuth}>
                  使用系统浏览器授权
                </Button>
              )}
              {oauth === 'waiting' && (
                <Alert>
                  <Spinner />
                  <AlertTitle>等待浏览器完成授权…</AlertTitle>
                  <AlertDescription className="flex items-center justify-between gap-3">
                    <span>请在打开的浏览器窗口中登录并同意授权，完成后自动继续。</span>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => toast.info('已重新打开系统浏览器授权页')}
                    >
                      <RefreshCwIcon data-icon="inline-start" />
                      重新打开浏览器
                    </Button>
                  </AlertDescription>
                </Alert>
              )}
              {oauth === 'success' && (
                <Alert>
                  <CheckCircle2Icon />
                  <AlertTitle>授权成功</AlertTitle>
                  <AlertDescription>
                    已保存令牌到 Windows 凭据，将同步邮件、日历与联系人。
                  </AlertDescription>
                </Alert>
              )}
            </div>
          )}

          {preset.kind === 'dav' && (
            <div className="mt-4 flex flex-col gap-4">
              <FieldGroup className="gap-3">
                <Field>
                  <FieldLabel htmlFor="dav-url">服务地址</FieldLabel>
                  <Input
                    id="dav-url"
                    value={davUrl}
                    onChange={(e) => setDavUrl(e.target.value)}
                    placeholder="https://dav.example.com"
                  />
                </Field>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="dav-user">用户名</FieldLabel>
                    <Input
                      id="dav-user"
                      value={davUser}
                      onChange={(e) => setDavUser(e.target.value)}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="dav-pass">密码</FieldLabel>
                    <Input
                      id="dav-pass"
                      type="password"
                      value={davPass}
                      onChange={(e) => setDavPass(e.target.value)}
                      placeholder="输入 CalDAV/CardDAV 密码"
                    />
                  </Field>
                </div>
                <Button
                  variant="outline"
                  onClick={discoverDav}
                  disabled={davLoading}
                  className="w-fit"
                >
                  {davLoading && <Spinner data-icon="inline-start" />}
                  发现日历与通讯录集合
                </Button>
              </FieldGroup>

              {davDiscovered && (
                <div className="flex flex-col gap-3 rounded-lg border p-3">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-medium">发现的集合</p>
                    <Badge variant="secondary">共 3 个</Badge>
                  </div>
                  {[
                    { id: 'c1', name: '工作日历', type: '日历', tone: 'bg-chart-1', readOnly: false },
                    { id: 'c2', name: '个人日历', type: '日历', tone: 'bg-chart-2', readOnly: false },
                    { id: 'c3', name: '团队通讯录', type: '通讯录', tone: 'bg-chart-4', readOnly: true },
                  ].map((col) => (
                    <Field key={col.id} orientation="horizontal">
                      <Checkbox id={col.id} defaultChecked={col.id !== 'c2'} />
                      <FieldLabel htmlFor={col.id} className="flex-1">
                        <CalendarDaysIcon />
                        <span>{col.name}</span>
                        <Badge variant="outline" className="text-[10px]">
                          {col.type}
                        </Badge>
                        {col.readOnly && (
                          <Badge variant="secondary" className="text-[10px]">
                            只读
                          </Badge>
                        )}
                        <span className={cn('ml-auto size-2 rounded-full', col.tone)} />
                      </FieldLabel>
                    </Field>
                  ))}
                  <Separator />
                  <FieldSet>
                    <FieldLegend variant="label">双向同步冲突策略</FieldLegend>
                    <RadioGroup defaultValue="keep-both" className="gap-2">
                      <Field orientation="horizontal">
                        <RadioGroupItem value="keep-both" id="dav-keep" />
                        <FieldLabel htmlFor="dav-keep">保留两者（默认）</FieldLabel>
                      </Field>
                      <Field orientation="horizontal">
                        <RadioGroupItem value="local" id="dav-local" />
                        <FieldLabel htmlFor="dav-local">以客户端修改为准</FieldLabel>
                      </Field>
                      <Field orientation="horizontal">
                        <RadioGroupItem value="server" id="dav-server" />
                        <FieldLabel htmlFor="dav-server">以服务端为准</FieldLabel>
                      </Field>
                    </RadioGroup>
                  </FieldSet>
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="flex-row items-center justify-between gap-2 border-t px-5 py-3">
          <div className="flex min-w-0 items-center gap-2 text-xs">
            {preset.kind === 'mail' && (
              <>
                {verify === 'idle' && (
                  <span className="flex items-center gap-1.5 text-muted-foreground">
                    <span className="size-2 rounded-full border bg-background" />
                    未校验
                  </span>
                )}
                {verify === 'testing' && (
                  <span className="flex items-center gap-1.5 text-info">
                    <Spinner className="size-3.5" />
                    校验中…
                  </span>
                )}
                {verify === 'pass' && (
                  <span className="flex items-center gap-1.5 text-success">
                    <CheckCircle2Icon className="size-3.5" />
                    校验通过：收信与发信均正常
                  </span>
                )}
                {verify === 'partial' && (
                  <span className="flex items-center gap-1.5 text-warning">
                    <TriangleAlertIcon className="size-3.5" />
                    仅收信通过，SMTP 认证失败（可保存为「仅收信」）
                  </span>
                )}
                {verify === 'fail' && (
                  <span className="flex items-center gap-1.5 text-destructive">
                    <TriangleAlertIcon className="size-3.5" />
                    校验失败
                  </span>
                )}
              </>
            )}
            {preset.kind === 'oauth' && (
              <span className="text-muted-foreground">
                授权成功后自动执行首次同步，历史邮件与本地数据保留。
              </span>
            )}
            {preset.kind === 'dav' && (
              <span className="text-muted-foreground">
                凭据错误时提示认证失败；失败保留本地数据不删除。
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            {preset.kind === 'mail' && (
              <Button
                variant="outline"
                onClick={runTest}
                disabled={verify === 'testing'}
              >
                {verify === 'testing' && <Spinner data-icon="inline-start" />}
                测试连接
              </Button>
            )}
            <Button onClick={save} disabled={!canSave}>
              保存并收信
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
