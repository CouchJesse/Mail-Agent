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
import {
  ACCOUNT_PRESETS,
  buildAccountSaveInput,
  buildAccountTestRequest,
  connectivityErrorMessage,
  expandAddressHint,
  formatIpcFailure,
  incomingTestProtocol,
  securityToEncryption,
  validateAccountForm,
} from '@/lib/accountSetup'
import { invoke } from '@/lib/ipc'
import { useMailStore } from '@/stores/mailStore'
import { cn } from '@/lib/utils'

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
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [manual, setManual] = useState(false)
  const [protocol, setProtocol] = useState<'IMAP' | 'POP3'>('IMAP')
  const [imapHost, setImapHost] = useState('imap.qq.com')
  const [imapPort, setImapPort] = useState('993')
  const [imapEnc, setImapEnc] = useState('SSL/TLS')
  const [smtpHost, setSmtpHost] = useState('smtp.qq.com')
  const [smtpPort, setSmtpPort] = useState('465')
  const [smtpEnc, setSmtpEnc] = useState('SSL/TLS')
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [pop3Retention, setPop3Retention] = useState<'7' | '30' | '0' | 'keep'>('7')
  const [verify, setVerify] = useState<VerifyState>('idle')
  const [verifyError, setVerifyError] = useState<string | null>(null)
  const [oauth, setOauth] = useState<OAuthState>('idle')
  const [oauthNotice, setOauthNotice] = useState<string | null>(null)
  const source = useMailStore((state) => state.source)
  const isLive = source === 'live'

  const [davUrl, setDavUrl] = useState('')
  const [davUser, setDavUser] = useState('')
  const [davPass, setDavPass] = useState('')
  const [davDiscovered, setDavDiscovered] = useState(false)

  // 任何邮箱/密码/服务器/协议/加密方式变化都必须重新测试连接，避免用旧验证结果保存错误配置。
  const invalidateVerification = () => setVerify('idle')
  const [davLoading, setDavLoading] = useState(false)
  const timerRef = useRef<number | null>(null)

  const preset = useMemo(
    () => ACCOUNT_PRESETS.find((p) => p.id === presetId) ?? ACCOUNT_PRESETS[0],
    [presetId]
  )

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current)
    }
  }, [])

  function selectPreset(id: string) {
    setPresetId(id)
    const next = ACCOUNT_PRESETS.find((p) => p.id === id) ?? ACCOUNT_PRESETS[0]
    setVerify('idle')
    setVerifyError(null)
    setOauth('idle')
    setOauthNotice(null)
    setDavDiscovered(false)
    setManual(next.id === 'custom')
    if (next.kind === 'mail') {
      setImapHost(next.imapHost ?? '')
      setImapPort(next.imapPort ?? '993')
      setImapEnc(
        next.imapSecurity
          ? securityToEncryption(next.imapSecurity)
          : next.imapPort === '143'
            ? 'STARTTLS'
            : 'SSL/TLS'
      )
      setSmtpHost(next.smtpHost ?? '')
      setSmtpPort(next.smtpPort ?? '465')
      setSmtpEnc(
        next.smtpSecurity
          ? securityToEncryption(next.smtpSecurity)
          : next.smtpPort === '587'
            ? 'STARTTLS'
            : 'SSL/TLS'
      )
      setProtocol('IMAP')
    }
  }

  async function runTest() {
    setVerify('testing')
    setVerifyError(null)
    if (!isLive) {
      if (timerRef.current) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => {
        setVerify(presetId === 'gmail' ? 'partial' : 'pass')
      }, 1100)
      return
    }
    const formError = validateAccountForm({
      email,
      password,
      imapHost,
      imapPort,
      smtpHost,
      smtpPort,
    })
    if (formError) {
      setVerify('fail')
      setVerifyError(formError)
      return
    }
    try {
      const incomingProtocol = incomingTestProtocol(protocol)
      const [incomingRes, smtpRes] = await Promise.all([
        invoke(
          'accounts:test',
          buildAccountTestRequest({
            protocol: incomingProtocol,
            host: imapHost,
            port: imapPort,
            encryption: imapEnc,
            username: email,
            password,
          })
        ),
        invoke(
          'accounts:test',
          buildAccountTestRequest({
            protocol: 'smtp',
            host: smtpHost,
            port: smtpPort,
            encryption: smtpEnc,
            username: email,
            password,
          })
        ),
      ])
      if (!incomingRes.ok) {
        setVerify('fail')
        setVerifyError(formatIpcFailure(incomingRes))
        return
      }
      if (!smtpRes.ok) {
        setVerify('fail')
        setVerifyError(formatIpcFailure(smtpRes))
        return
      }
      const imap = incomingRes.result
      const smtp = smtpRes.result
      if (imap.ok && smtp.ok) {
        setVerify('pass')
        return
      }
      if (imap.ok && !smtp.ok && smtp.category === 'auth_failed') {
        setVerify('partial')
        setVerifyError(connectivityErrorMessage(smtp.category, smtp.detail))
        return
      }
      const failed = !imap.ok ? imap : smtp
      setVerify('fail')
      setVerifyError(connectivityErrorMessage(failed.category, failed.detail))
    } catch (error) {
      setVerify('fail')
      setVerifyError(
        connectivityErrorMessage('network_error', error instanceof Error ? error.message : undefined)
      )
    }
  }

  async function startOAuth() {
    setOauthNotice(null)
    if (!isLive) {
      setOauth('waiting')
      if (timerRef.current) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => {
        setOauth('success')
      }, 1600)
      return
    }
    setOauth('waiting')
    try {
      const res = await invoke('accounts:oauthStart', { provider: 'microsoft' })
      if (res.ok && res.authUrl) {
        const opened = await invoke('app:openExternal', { url: res.authUrl })
        if (!opened.ok) {
          setOauth('idle')
          setOauthNotice(opened.message ?? '无法在系统浏览器中打开授权页面，请稍后重试')
        }
      } else {
        setOauth('idle')
        setOauthNotice(
          !res.ok && res.code === 'NOT_AVAILABLE'
            ? 'Microsoft 365 OAuth 授权将在后续版本提供，请先使用其他邮箱类型或手动配置。'
            : !res.ok
              ? (res.message ?? '无法启动 OAuth 授权，请稍后重试')
              : '未返回授权地址，请稍后重试'
        )
      }
    } catch {
      setOauth('idle')
      setOauthNotice('无法连接本地服务，OAuth 授权暂不可用。')
    }
  }

  function discoverDav() {
    if (isLive) {
      toast.info('CalDAV / CardDAV 集合发现将在后续版本提供')
      return
    }
    setDavLoading(true)
    if (timerRef.current) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      setDavLoading(false)
      setDavDiscovered(true)
    }, 900)
  }

  async function save() {
    if (!isLive) {
      toast.success(`已添加账号 ${email || preset.name}，开始首次同步`)
      onOpenChange(false)
      return
    }
    if (preset.kind !== 'mail') {
      toast.info('该账号类型的保存将在后续版本支持')
      return
    }
    try {
      const accountsCount = useMailStore.getState().accounts.length
      const input = buildAccountSaveInput({
        presetId,
        email,
        displayName: '',
        password,
        protocol,
        imapHost,
        imapPort,
        imapEnc,
        smtpHost,
        smtpPort,
        smtpEnc,
        isDefault: accountsCount === 0,
        pop3Retention,
      })
      const res = await invoke('accounts:save', input)
      if (res.ok) {
        onOpenChange(false)
        const syncRes = await useMailStore.getState().syncMailboxes(res.account.id)
        const syncResult = syncRes && syncRes.ok ? syncRes.results[0] : null
        if (syncResult?.status === 'ok') {
          toast.success(`账号 ${res.account.email} 已保存，收信同步完成，新增 ${syncResult.added} 封邮件`)
        } else {
          const reason = syncResult?.error ?? (syncRes && !syncRes.ok ? syncRes.message : null) ?? '本地服务异常'
          toast.warning(`账号 ${res.account.email} 已保存，但收信同步未成功：${reason}`)
        }
      } else {
        toast.error(res.message ?? '保存账号失败')
      }
    } catch {
      toast.error('无法连接本地服务，保存账号失败')
    }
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
              {ACCOUNT_PRESETS.map((item) => {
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

          {preset.guide && (
            <Alert className="mt-3">
              <TriangleAlertIcon />
              <AlertTitle>{preset.name} 接入说明</AlertTitle>
              <AlertDescription>
                {preset.guide}
                {preset.requiresAuthCode && (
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
                    onChange={(e) => {
                      setEmail(e.target.value)
                      invalidateVerification()
                    }}
                    placeholder={expandAddressHint(preset.addressHint, 'name') || 'name@example.com'}
                    aria-invalid={email.length > 0 && !email.includes('@')}
                  />
                  {email.length > 0 && !email.includes('@') && (
                    <FieldDescription className="text-destructive">
                      请输入合法的邮箱地址（local@domain）。
                    </FieldDescription>
                  )}
                </Field>
                <Field>
                  <FieldLabel htmlFor="acc-password">
                    {preset.requiresAuthCode ? '授权码 / 应用专用密码' : '密码 / 授权码'}
                  </FieldLabel>
                  <InputGroup>
                    <InputGroupInput
                      id="acc-password"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value)
                        invalidateVerification()
                      }}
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
                <FieldDescription>
                  密码 / 授权码将使用 Windows 系统凭据加密保存（DPAPI），不会以明文写入邮件数据库。
                </FieldDescription>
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
                      if (v === 'IMAP' || v === 'POP3') {
                        setProtocol(v)
                        invalidateVerification()
                      }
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
                    onChange={(e) => {
                      setImapHost(e.target.value)
                      invalidateVerification()
                    }}
                  />
                </Field>
                <div className="grid grid-cols-2 gap-2">
                  <Field>
                    <FieldLabel htmlFor="imap-port">端口</FieldLabel>
                    <Input
                      id="imap-port"
                      value={imapPort}
                      disabled={!manual}
                      onChange={(e) => {
                        setImapPort(e.target.value)
                        invalidateVerification()
                      }}
                    />
                  </Field>
                  <Field>
                    <FieldLabel>加密方式</FieldLabel>
                    <Select
                      value={imapEnc}
                      onValueChange={(value) => {
                        setImapEnc(value)
                        invalidateVerification()
                      }}
                      disabled={!manual}
                    >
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
                      onChange={(e) => {
                        setSmtpHost(e.target.value)
                        invalidateVerification()
                      }}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="smtp-port">端口</FieldLabel>
                    <Input
                      id="smtp-port"
                      value={smtpPort}
                      disabled={!manual}
                      onChange={(e) => {
                        setSmtpPort(e.target.value)
                        invalidateVerification()
                      }}
                    />
                  </Field>
                </div>
                <Field>
                  <FieldLabel>发信加密</FieldLabel>
                  <Select
                    value={smtpEnc}
                    onValueChange={(value) => {
                      setSmtpEnc(value)
                      invalidateVerification()
                    }}
                    disabled={!manual}
                  >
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
                  <FieldDescription>POP3 仅同步收件箱，不映射服务端文件夹。</FieldDescription>
                  <Field>
                    <FieldLabel>服务器副本保留</FieldLabel>
                    <Select
                      value={pop3Retention}
                      onValueChange={(value) => {
                        if (value === '7' || value === '30' || value === '0' || value === 'keep') {
                          setPop3Retention(value)
                        }
                      }}
                    >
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
              {oauthNotice && (
                <Alert>
                  <TriangleAlertIcon />
                  <AlertTitle>OAuth 授权暂不可用</AlertTitle>
                  <AlertDescription>{oauthNotice}</AlertDescription>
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
                    {verifyError ? `：${verifyError}` : ''}
                  </span>
                )}
                {verify === 'fail' && (
                  <span className="flex items-center gap-1.5 text-destructive">
                    <TriangleAlertIcon className="size-3.5" />
                    {verifyError ?? connectivityErrorMessage('unknown')}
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
                onClick={() => void runTest()}
                disabled={verify === 'testing'}
              >
                {verify === 'testing' && <Spinner data-icon="inline-start" />}
                测试连接
              </Button>
            )}
            <Button onClick={() => void save()} disabled={!canSave}>
              保存并收信
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
