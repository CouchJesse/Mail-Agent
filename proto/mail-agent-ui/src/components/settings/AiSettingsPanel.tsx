import { useEffect, useState } from 'react'
import {
  ChartColumnBigIcon,
  DownloadIcon,
  EyeIcon,
  PlusIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  SparklesIcon,
  Trash2Icon,
} from 'lucide-react'
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts'
import { toast } from 'sonner'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart'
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
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group'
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
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { ProviderMark } from '@/components/shared/bits'
import {
  providers as initialProviders,
  taskRoutes as initialRoutes,
  usageByDay,
  usageByTask,
  type Provider,
  type TaskRoute,
} from '@/lib/mock-data'
import { cn } from '@/lib/utils'

const usageSummary: Record<string, { calls: string; input: string; output: string; cost: string }> = {
  today: { calls: '12 次', input: '59,280', output: '7,100', cost: '¥0.41' },
  '7d': { calls: '128 次', input: '312,480', output: '48,200', cost: '¥2.61' },
  month: { calls: '342 次', input: '864,200', output: '132,600', cost: '¥7.18' },
}

export function AiPrivacyDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const sections = [
    {
      title: '1. 数据存放位置与内容',
      body: '邮件、附件缓存、AI 摘要、标签与索引全部保存在本机 %APPDATA%/MailAgent 目录；邮箱密码、OAuth 令牌与 API Key 仅加密保存在 Windows 凭据（DPAPI）中，数据库只存引用标识。',
    },
    {
      title: '2. 调用 AI 时发送的内容与接收方',
      body: '发起摘要、起草、对话等任务时，仅将完成任务所需的邮件正文、摘要或附件可提取文本发送给你在「AI 服务与任务路由」中配置的模型服务方（如 DeepSeek、OpenAI、本地网关），不发送账号凭据与本地路径。',
    },
    {
      title: '3. 本地脱敏的作用与边界',
      body: '默认开启本地脱敏：发送前将正文与摘要中的手机号、身份证号、银行卡号与邮箱地址替换为占位标记，模型返回后在本地还原；脱敏只作用于发送内容，不修改本地邮件。关闭脱敏前会再次给出风险提示。',
    },
    {
      title: '4. 数据删除方式',
      body: '可在「隐私与安全」和「数据管理」中分别清除附件缓存、清除全部凭据或清除全部本地数据与凭据（需二次确认，不可恢复）；备份包与诊断包不包含任何凭据与 API Key。',
    },
  ]
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88vh] gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <DialogHeader className="border-b px-5 py-4">
          <DialogTitle className="flex items-center gap-2">
            <ShieldCheckIcon className="size-4 text-primary" />
            数据与隐私说明
          </DialogTitle>
          <DialogDescription>
            首次启用 AI 前需阅读并确认；之后可随时从「AI 服务」或「隐私与安全」回看。版本 2026.12。
          </DialogDescription>
        </DialogHeader>
        <div className="app-scroll flex max-h-[52vh] flex-col gap-4 overflow-y-auto px-5 py-4">
          {sections.map((s) => (
            <div key={s.title} className="flex flex-col gap-1">
              <p className="text-sm font-medium">{s.title}</p>
              <p className="text-xs leading-relaxed text-muted-foreground">{s.body}</p>
            </div>
          ))}
          <Alert>
            <ShieldCheckIcon />
            <AlertTitle>不同意也可以继续使用邮件功能</AlertTitle>
            <AlertDescription>
              AI 功能保持未启用，邮件收发、本地搜索与规则不受影响。修改脱敏开关时会展示与说明一致口径的风险提示。
            </AlertDescription>
          </Alert>
        </div>
        <DialogFooter className="flex-row items-center justify-between border-t px-5 py-3">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            暂不启用
          </Button>
          <Button
            onClick={() => {
              onOpenChange(false)
              toast.success('已确认并启用 AI 功能（已记录确认版本与时间）')
            }}
          >
            我已了解并启用
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function AddProviderDialog({
  open,
  onOpenChange,
  onAdd,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onAdd: (provider: Provider) => void
}) {
  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('https://api.example.com/v1')
  const [apiKey, setApiKey] = useState('')
  const [model, setModel] = useState('')
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>新增 AI 服务配置</DialogTitle>
          <DialogDescription>
            OpenAI 兼容接口；保存后 API Key 加密存入 Windows 凭据，仅显示后四位且不可查看明文。
          </DialogDescription>
        </DialogHeader>
        <FieldGroup className="gap-3">
          <Field>
            <FieldLabel htmlFor="prov-name">配置名称</FieldLabel>
            <Input
              id="prov-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="1–30 字且唯一"
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="prov-url">Base URL</FieldLabel>
            <Input
              id="prov-url"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://api.openai.com/v1"
            />
            <FieldDescription>必须以 http:// 或 https:// 开头，末尾斜杠自动归一化。</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="prov-key">API Key</FieldLabel>
            <Input
              id="prov-key"
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="1–512 字符"
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="prov-model">默认模型（可稍后获取模型列表）</FieldLabel>
            <Input
              id="prov-model"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="如 deepseek-chat"
            />
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            onClick={() => {
              if (!name.trim() || !apiKey.trim()) {
                toast.error('请填写配置名称与 API Key')
                return
              }
              const id = `p-${Date.now()}`
              onAdd({
                id,
                name,
                baseUrl,
                apiKeyMask: `••••••••••••${apiKey.slice(-4)}`,
                models: model ? [model] : ['未获取'],
                defaultModel: model || '未获取',
                enabled: true,
                verified: false,
                thinking: '自动探测',
              })
              setName('')
              setApiKey('')
              setModel('')
              onOpenChange(false)
            }}
          >
            保存配置
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function AiSettingsPanel() {
  const [providers, setProviders] = useState<Provider[]>(initialProviders)
  const [selectedProviderId, setSelectedProviderId] = useState('p1')
  const [providerName, setProviderName] = useState('DeepSeek')
  const [baseUrl, setBaseUrl] = useState('https://api.deepseek.com/v1')
  const [apiKeyEditing, setApiKeyEditing] = useState(false)
  const [apiKeyValue, setApiKeyValue] = useState('')
  const [model, setModel] = useState('deepseek-chat')
  const [inputPrice, setInputPrice] = useState('2')
  const [outputPrice, setOutputPrice] = useState('8')
  const [testState, setTestState] = useState<'idle' | 'testing' | 'success'>('idle')
  const [testingModels, setTestingModels] = useState(false)
  const [routes, setRoutes] = useState<TaskRoute[]>(initialRoutes)
  const [usageRange, setUsageRange] = useState('7d')
  const [redaction, setRedaction] = useState(true)
  const [attachmentAnalysis, setAttachmentAnalysis] = useState(true)
  const [privacyOpen, setPrivacyOpen] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [globalThinking, setGlobalThinking] = useState(false)
  const [defaultDepth, setDefaultDepth] = useState('中')

  const selected = providers.find((p) => p.id === selectedProviderId) ?? providers[0]

  useEffect(() => {
    if (!selected) return
    setProviderName(selected.name)
    setBaseUrl(selected.baseUrl)
    setModel(selected.defaultModel)
    setInputPrice(selected.inputPrice !== undefined ? String(selected.inputPrice) : '')
    setOutputPrice(selected.outputPrice !== undefined ? String(selected.outputPrice) : '')
    setTestState(selected.verified ? 'success' : 'idle')
    setApiKeyEditing(false)
    setApiKeyValue('')
  }, [selectedProviderId, selected?.verified])

  function runTest() {
    setTestState('testing')
    window.setTimeout(() => {
      setTestState('success')
      toast.success('连接成功：可用 · 320ms（测试请求不计入正式用量）')
    }, 900)
  }

  function fetchModels() {
    setTestingModels(true)
    window.setTimeout(() => {
      setTestingModels(false)
      const next = Array.from(
        new Set([...(selected?.models ?? []), 'deepseek-chat', 'deepseek-reasoner'])
      )
      setProviders((prev) =>
        prev.map((p) => (p.id === selectedProviderId ? { ...p, models: next } : p))
      )
      toast.success(`已获取 ${next.length} 个模型`)
    }, 800)
  }

  function saveProvider() {
    setProviders((prev) =>
      prev.map((p) =>
        p.id === selectedProviderId
          ? {
              ...p,
              name: providerName,
              baseUrl,
              defaultModel: model,
              inputPrice: inputPrice ? Number(inputPrice) : undefined,
              outputPrice: outputPrice ? Number(outputPrice) : undefined,
              verified: testState === 'success',
            }
          : p
      )
    )
    toast.success('配置已保存（API Key 仅加密保存，不显示明文）')
  }

  function updateRoute(id: string, patch: Partial<TaskRoute>) {
    setRoutes((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  }

  const summary = usageSummary[usageRange]

  return (
    <div className="flex flex-col gap-4">
      {/* A. 服务配置列表 */}
      <Card className="gap-3">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <SparklesIcon className="size-4 text-primary" />
            AI 服务配置
          </CardTitle>
          <CardDescription className="text-xs">
            多套 OpenAI 兼容配置，至少保留一套可用配置才能启用 AI 功能。
          </CardDescription>
          <CardAction>
            <Button size="sm" variant="outline" onClick={() => setAddOpen(true)}>
              <PlusIcon data-icon="inline-start" />
              新增配置
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="flex flex-col gap-1.5">
          {providers.map((provider) => {
            const active = provider.id === selectedProviderId
            return (
              <div
                key={provider.id}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedProviderId(provider.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') setSelectedProviderId(provider.id)
                }}
                className={cn(
                  'flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 transition-colors',
                  active ? 'border-primary/50 bg-accent/40' : 'hover:bg-muted/40'
                )}
              >
                <ProviderMark name={provider.name} />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-medium">{provider.name}</span>
                    {provider.isDefault && (
                      <Badge variant="secondary" className="text-[10px]">
                        默认配置
                      </Badge>
                    )}
                    {!provider.verified && (
                      <Badge variant="outline" className="text-[10px]">
                        未验证
                      </Badge>
                    )}
                    {!provider.enabled && (
                      <Badge variant="outline" className="text-[10px] text-muted-foreground">
                        已停用
                      </Badge>
                    )}
                  </div>
                  <span className="truncate font-mono text-[11px] text-muted-foreground">
                    {provider.baseUrl} · {provider.defaultModel}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="hidden text-[11px] text-muted-foreground sm:inline">
                    {provider.latency ? `${provider.latency}ms` : '—'}
                  </span>
                  <Switch
                    checked={provider.enabled}
                    onClick={(e) => e.stopPropagation()}
                    onCheckedChange={(v) => {
                      if (provider.isDefault && !v) {
                        toast.error('默认配置不可停用，请先切换默认配置')
                        return
                      }
                      setProviders((prev) =>
                        prev.map((p) => (p.id === provider.id ? { ...p, enabled: v } : p))
                      )
                      toast.success(v ? '配置已启用' : '配置已停用，相关任务将回退到默认配置')
                    }}
                    aria-label={`启用 ${provider.name}`}
                  />
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label="删除配置"
                    onClick={(e) => {
                      e.stopPropagation()
                      if (provider.isDefault) {
                        toast.error('默认配置被删除前需指定新的默认配置')
                        return
                      }
                      setProviders((prev) => prev.filter((p) => p.id !== provider.id))
                      if (selectedProviderId === provider.id) setSelectedProviderId('p1')
                      toast.success('配置已删除，引用它的任务路由将回退到默认配置')
                    }}
                  >
                    <Trash2Icon />
                  </Button>
                </div>
              </div>
            )
          })}
          <p className="flex items-center gap-1.5 pt-1 text-[11px] text-muted-foreground">
            <ShieldCheckIcon className="size-3.5" />
            API Key 加密保存在 Windows 凭据中，页面不显示明文；仅可替换或清除。
          </p>
        </CardContent>
      </Card>

      {/* B. 编辑配置 */}
      <Card className="gap-3">
        <CardHeader>
          <CardTitle className="text-sm">编辑配置 · {selected?.name}</CardTitle>
          <CardDescription className="text-xs">
            保存时未测试连接允许保存但标记「未验证」；测试请求不计入正式用量。
          </CardDescription>
          <CardAction>
            {testState === 'testing' && (
              <Badge variant="secondary" className="gap-1">
                <Spinner className="size-3" /> 测试中…
              </Badge>
            )}
            {testState === 'success' && (
              <Badge variant="secondary" className="text-success">
                ● 可用 {selected?.latency ?? 320}ms
              </Badge>
            )}
          </CardAction>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <FieldGroup className="gap-3">
            <div className="grid gap-3 md:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="ai-name">配置名称</FieldLabel>
                <Input
                  id="ai-name"
                  value={providerName}
                  onChange={(e) => setProviderName(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="ai-url">Base URL</FieldLabel>
                <InputGroup>
                  <InputGroupInput
                    id="ai-url"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                  />
                  <InputGroupAddon align="inline-end">
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={runTest}
                      disabled={testState === 'testing'}
                    >
                      {testState === 'testing' ? <Spinner /> : <RefreshCwIcon />}
                      测试连接
                    </Button>
                  </InputGroupAddon>
                </InputGroup>
                {baseUrl.startsWith('http://') && !baseUrl.includes('127.0.0.1') && (
                  <FieldDescription className="text-warning">
                    非加密连接仅建议用于本机网关。
                  </FieldDescription>
                )}
              </Field>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="ai-key">API Key</FieldLabel>
                <InputGroup>
                  {apiKeyEditing ? (
                    <InputGroupInput
                      id="ai-key"
                      type="password"
                      value={apiKeyValue}
                      onChange={(e) => setApiKeyValue(e.target.value)}
                      placeholder="输入新的 API Key（保存后仅显示后四位）"
                    />
                  ) : (
                    <InputGroupInput
                      id="ai-key"
                      value={selected?.apiKeyMask ?? ''}
                      disabled
                    />
                  )}
                  <InputGroupAddon align="inline-end">
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => {
                        if (apiKeyEditing && apiKeyValue) {
                          setProviders((prev) =>
                            prev.map((p) =>
                              p.id === selectedProviderId
                                ? { ...p, apiKeyMask: `••••••••••••${apiKeyValue.slice(-4)}` }
                                : p
                            )
                          )
                          toast.success('API Key 已替换并加密保存')
                        }
                        setApiKeyEditing((v) => !v)
                      }}
                    >
                      {apiKeyEditing ? '保存密钥' : '替换'}
                    </Button>
                  </InputGroupAddon>
                </InputGroup>
                <FieldDescription>密文显示，仅可替换不可查看明文。</FieldDescription>
              </Field>
              <Field>
                <FieldLabel>模型</FieldLabel>
                <div className="flex items-center gap-1.5">
                  <Select value={model} onValueChange={setModel}>
                    <SelectTrigger className="min-w-0 flex-1">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {(selected?.models ?? []).map((m) => (
                          <SelectItem key={m} value={m}>
                            {m}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={fetchModels}
                    disabled={testingModels}
                    className="shrink-0"
                  >
                    {testingModels && <Spinner data-icon="inline-start" />}
                    获取模型列表
                  </Button>
                </div>
                <FieldDescription>
                  获取失败时可手动输入模型名（1–100 字）。
                </FieldDescription>
              </Field>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <Field>
                <FieldLabel htmlFor="price-in">输入单价（元 / 百万 tokens）</FieldLabel>
                <Input
                  id="price-in"
                  type="number"
                  value={inputPrice}
                  onChange={(e) => setInputPrice(e.target.value)}
                  placeholder="选填"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="price-out">输出单价（元 / 百万 tokens）</FieldLabel>
                <Input
                  id="price-out"
                  type="number"
                  value={outputPrice}
                  onChange={(e) => setOutputPrice(e.target.value)}
                  placeholder="选填"
                />
              </Field>
              <Field>
                <FieldLabel>思考能力</FieldLabel>
                <Select defaultValue={selected?.thinking ?? '自动探测'}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="自动探测">自动探测</SelectItem>
                      <SelectItem value="支持">支持</SelectItem>
                      <SelectItem value="不支持">不支持</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <FieldDescription>用于判断是否发送思考参数与展示思考过程。</FieldDescription>
              </Field>
            </div>

            <Separator />

            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-xs">
                <Switch
                  checked={globalThinking}
                  onCheckedChange={setGlobalThinking}
                  aria-label="全局默认思考"
                />
                全局默认思考（默认关闭以控制成本与等待）
              </label>
              <div className="flex items-center gap-2 text-xs">
                <span className="text-muted-foreground">默认深度</span>
                <Select value={defaultDepth} onValueChange={setDefaultDepth}>
                  <SelectTrigger size="sm" className="w-20">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="浅">浅</SelectItem>
                      <SelectItem value="中">中</SelectItem>
                      <SelectItem value="深">深</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
              <label className="ml-auto flex items-center gap-1.5 text-xs">
                <Checkbox
                  checked={selected?.isDefault ?? false}
                  onCheckedChange={(v) => {
                    if (v !== true) return
                    setProviders((prev) =>
                      prev.map((p) => ({
                        ...p,
                        isDefault: p.id === selectedProviderId,
                        enabled: p.id === selectedProviderId ? true : p.enabled,
                      }))
                    )
                    toast.success(`已将 ${selected?.name} 设为默认配置`)
                  }}
                />
                设为默认配置
              </label>
            </div>
          </FieldGroup>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground">
              未填写单价的配置只统计 token 不估算费用。
            </span>
            <Button size="sm" onClick={saveProvider}>
              保存配置
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* C. 任务路由 */}
      <Card className="gap-3">
        <CardHeader>
          <CardTitle className="text-sm">任务路由（思考可逐项覆盖全局默认）</CardTitle>
          <CardDescription className="text-xs">
            四类任务固定枚举；解析顺序：单次请求临时设置 → 任务路由 → 全局默认。
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {routes.map((route) => {
            const provider = providers.find((p) => p.id === route.providerId)
            const disabledProvider = provider && !provider.enabled
            return (
              <div
                key={route.id}
                className="flex flex-col gap-2 rounded-lg border p-2.5 lg:flex-row lg:items-center"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-xs font-medium">{route.name}</span>
                  <span className="truncate text-[11px] text-muted-foreground">
                    {route.description}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Select
                    value={route.providerId}
                    onValueChange={(v) => {
                      const next = providers.find((p) => p.id === v)
                      updateRoute(route.id, {
                        providerId: v,
                        model: next?.defaultModel ?? route.model,
                      })
                    }}
                  >
                    <SelectTrigger size="sm" className="w-28 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {providers.map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.name}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  <Select
                    value={route.model}
                    onValueChange={(v) => updateRoute(route.id, { model: v })}
                  >
                    <SelectTrigger size="sm" className="w-40 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {(provider?.models ?? [route.model]).map((m) => (
                          <SelectItem key={m} value={m}>
                            {m}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  <label className="flex items-center gap-1.5 text-xs">
                    <Switch
                      checked={route.thinkingEnabled}
                      onCheckedChange={(v) =>
                        updateRoute(route.id, { thinkingEnabled: v })
                      }
                      aria-label={`${route.name} 思考`}
                    />
                    思考
                  </label>
                  <Select
                    value={route.thinkingDepth}
                    onValueChange={(v) =>
                      updateRoute(route.id, { thinkingDepth: v as '浅' | '中' | '深' })
                    }
                    disabled={!route.thinkingEnabled}
                  >
                    <SelectTrigger size="sm" className="w-16 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="浅">浅</SelectItem>
                        <SelectItem value="中">中</SelectItem>
                        <SelectItem value="深">深</SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>
                {disabledProvider && (
                  <div className="flex items-center gap-2 lg:ml-2">
                    <Badge variant="destructive" className="text-[10px]">
                      配置已停用
                    </Badge>
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() =>
                        updateRoute(route.id, {
                          providerId: 'p1',
                          model: 'deepseek-chat',
                        })
                      }
                    >
                      改回默认
                    </Button>
                  </div>
                )}
              </div>
            )
          })}
        </CardContent>
      </Card>

      {/* D. 用量与费用 */}
      <Card className="gap-3">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <ChartColumnBigIcon className="size-4 text-primary" />
            用量与费用统计
          </CardTitle>
          <CardDescription className="text-xs">
            本地记录每次调用的配置、模型、任务、token、状态与耗时；费用为估算值仅供参考。
          </CardDescription>
          <CardAction className="flex items-center gap-2">
            <ToggleGroup
              type="single"
              value={usageRange}
              onValueChange={(v) => v && setUsageRange(v)}
              size="sm"
            >
              <ToggleGroupItem value="today" className="px-2 text-xs">
                今日
              </ToggleGroupItem>
              <ToggleGroupItem value="7d" className="px-2 text-xs">
                近 7 天
              </ToggleGroupItem>
              <ToggleGroupItem value="month" className="px-2 text-xs">
                本月
              </ToggleGroupItem>
            </ToggleGroup>
            <Button
              variant="outline"
              size="sm"
              onClick={() => toast.success('已导出用量 CSV（含时间、配置、模型、任务、tokens、费用、状态、耗时）')}
            >
              <DownloadIcon data-icon="inline-start" />
              导出 CSV
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['调用次数', summary.calls],
              ['输入 tokens', summary.input],
              ['输出 tokens', summary.output],
              ['费用估算', summary.cost],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border p-3">
                <p className="text-lg font-semibold">{value}</p>
                <p className="text-[11px] text-muted-foreground">{label}</p>
              </div>
            ))}
          </div>

          <div className="grid gap-4 lg:grid-cols-[1fr_260px]">
            <div className="rounded-lg border p-2">
              <ChartContainer
                config={{
                  calls: { label: '调用次数', color: 'var(--chart-1)' },
                  input: { label: '输入 tokens（千）', color: 'var(--chart-2)' },
                }}
                className="h-44 w-full aspect-auto"
              >
                <BarChart data={usageByDay} margin={{ left: 0, right: 4, top: 8, bottom: 0 }}>
                  <CartesianGrid vertical={false} />
                  <XAxis dataKey="day" tickLine={false} axisLine={false} tickMargin={6} />
                  <YAxis tickLine={false} axisLine={false} width={28} />
                  <ChartTooltip content={<ChartTooltipContent />} />
                  <Bar dataKey="calls" fill="var(--color-calls)" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ChartContainer>
            </div>

            <div className="flex flex-col gap-2">
              <p className="text-xs font-medium text-muted-foreground">按任务类型分组（本月）</p>
              {usageByTask.map((row) => (
                <div key={row.task} className="flex flex-col gap-1 rounded-lg border p-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium">{row.task}</span>
                    <span className="text-muted-foreground">{row.calls} 次</span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>{row.tokens.toLocaleString()} tokens</span>
                    <span>约 ¥{row.cost.toFixed(2)}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
            <span>按配置：DeepSeek 96% · OpenAI 4%</span>
            <span>·</span>
            <span>费用估算 = 输入 tokens ÷ 1,000,000 × 输入单价 + 输出 tokens ÷ 1,000,000 × 输出单价</span>
            <span>·</span>
            <span>未填单价的配置只统计 token</span>
          </div>
        </CardContent>
      </Card>

      {/* E. 本地脱敏 */}
      <Card className="gap-3">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <ShieldCheckIcon className="size-4 text-primary" />
            本地脱敏与附件解析
          </CardTitle>
          <CardDescription className="text-xs">
            脱敏只作用于发送给模型的内容，不修改本地邮件；映射表仅在本次请求内存中存在，不落盘、不写日志。
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2 text-xs">
              <Switch
                checked={redaction}
                onCheckedChange={(v) => {
                  if (!v) {
                    toast.warning('关闭后，邮件原文将发送给你配置的模型服务方，请确认风险')
                  }
                  setRedaction(v)
                }}
                aria-label="本地脱敏开关"
              />
              发送前脱敏手机号 / 身份证 / 银行卡 / 邮箱（默认开启）
            </label>
            <label className="flex items-center gap-2 text-xs">
              <Switch
                checked={attachmentAnalysis}
                onCheckedChange={setAttachmentAnalysis}
                aria-label="分析附件内容"
              />
              分析附件内容（TXT / PDF / DOCX / XLSX 等可提取文本）
            </label>
            <Button variant="outline" size="xs" onClick={() => setPrivacyOpen(true)}>
              <EyeIcon data-icon="inline-start" />
              隐私说明与高级说明
            </Button>
          </div>
          {!redaction && (
            <Alert variant="destructive">
              <AlertTitle>本地脱敏已关闭</AlertTitle>
              <AlertDescription>
                手机号、身份证号、银行卡号与邮箱地址将不再替换为占位符，而是随邮件原文发送给所配置的模型服务方。可随时重新开启。
              </AlertDescription>
            </Alert>
          )}
          {!attachmentAnalysis && (
            <Alert>
              <AlertTitle>附件内容分析已关闭</AlertTitle>
              <AlertDescription>
                仅解析附件名与类型，并清理已缓存的提取文本；历史引用中的附件片段将标注「附件解析已关闭」。
              </AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>

      <AddProviderDialog open={addOpen} onOpenChange={setAddOpen} onAdd={(p) => {
        setProviders((prev) => [...prev, p])
        setSelectedProviderId(p.id)
        toast.success('已新增配置（未验证），保存前可测试连接')
      }} />
      <AiPrivacyDialog open={privacyOpen} onOpenChange={setPrivacyOpen} />
    </div>
  )
}
