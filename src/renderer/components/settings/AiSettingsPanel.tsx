import { useEffect, useRef, useState } from 'react'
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
import { AI_PRIVACY_NOTICE } from '../../../shared/aiPrivacy'
import type {
  AiSettingKey,
  AiSettingsDto,
  AiTaskRoutesResponse,
  AiTaskType,
  AiThinkingDepth,
  AiUsageSummary,
} from '../../../shared/aiContracts'
import { isMockEnabled } from '@/lib/env'
import { invoke } from '@/lib/ipc'
import {
  applyModelFetchResult,
  buildProviderSaveInput,
  depthFromLabel,
  depthToLabel,
  formatProviderBreakdown,
  formatTaskUsage,
  formatUsageCards,
  getDeleteProviderPrompt,
  mapProviderDto,
  mapTaskRoutes,
  mapUsageByDay,
  planRedactionToggle,
  privacyAcceptanceStatus,
  REDACTION_OFF_RISK_MESSAGE,
  thinkingFromLabel,
  thinkingToLabel,
  validateProviderForm,
} from '@/lib/aiSettings'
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
  onAccepted,
  alreadyAccepted = false,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onAccepted?: () => void
  alreadyAccepted?: boolean
}) {
  const [submitting, setSubmitting] = useState(false)

  async function accept() {
    if (alreadyAccepted) {
      onOpenChange(false)
      return
    }
    if (isMockEnabled) {
      onOpenChange(false)
      toast.success('已确认并启用 AI 功能（已记录确认版本与时间）')
      onAccepted?.()
      return
    }
    setSubmitting(true)
    try {
      const res = await invoke('ai:settings:set', { key: 'privacyAccepted', value: true })
      if (!res.ok) {
        toast.error(res.message)
        return
      }
      toast.success(`已确认并启用 AI 功能（版本 ${res.settings.privacyNoticeVersion ?? AI_PRIVACY_NOTICE.version}）`)
      onOpenChange(false)
      onAccepted?.()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '确认隐私说明失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88vh] gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <DialogHeader className="border-b px-5 py-4">
          <DialogTitle className="flex items-center gap-2">
            <ShieldCheckIcon className="size-4 text-primary" />
            {AI_PRIVACY_NOTICE.title}
          </DialogTitle>
          <DialogDescription>
            {AI_PRIVACY_NOTICE.summary} 版本 {AI_PRIVACY_NOTICE.version}。
          </DialogDescription>
        </DialogHeader>
        <div className="app-scroll flex max-h-[52vh] flex-col gap-4 overflow-y-auto px-5 py-4">
          {AI_PRIVACY_NOTICE.sections.map((section) => (
            <div key={section.id} className="flex flex-col gap-1">
              <p className="text-sm font-medium">{section.title}</p>
              <p className="text-xs leading-relaxed text-muted-foreground">{section.body}</p>
              {section.id === 'outbound' && (
                <p className="rounded-md bg-muted/60 px-3 py-2 text-xs leading-relaxed text-foreground/80">
                  出站地址范围：{AI_PRIVACY_NOTICE.outboundScope}
                </p>
              )}
              {section.id === 'redaction' && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {AI_PRIVACY_NOTICE.redactionExamples.map((example) => (
                    <Badge key={example.label} variant="secondary" className="font-normal">
                      {example.label}：{example.raw} → {example.placeholder}
                    </Badge>
                  ))}
                </div>
              )}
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
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={submitting}>
            {alreadyAccepted ? '关闭' : '暂不启用'}
          </Button>
          <Button onClick={() => void accept()} disabled={submitting}>
            {submitting ? '正在记录…' : alreadyAccepted ? '关闭' : '我已了解并启用'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

interface NormalizedProviderForm {
  name: string
  baseUrl: string
  apiKey?: string
  model: string | null
  inputPricePerM: number | null
  outputPricePerM: number | null
  allowLocalGateway: boolean
}

function AddProviderDialog({
  open,
  onOpenChange,
  existingProviders,
  onSubmit,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  existingProviders: Array<{ id: string; name: string }>
  onSubmit: (normalized: NormalizedProviderForm) => Promise<{ ok: boolean; error?: string }>
}) {
  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('https://api.example.com/v1')
  const [apiKey, setApiKey] = useState('')
  const [model, setModel] = useState('')
  const [allowLocalGateway, setAllowLocalGateway] = useState(false)
  const [submitting, setSubmitting] = useState(false)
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
            <label className="flex items-start gap-2 text-xs">
              <Checkbox
                checked={allowLocalGateway}
                onCheckedChange={(value) => setAllowLocalGateway(value === true)}
              />
              <span>
                <span className="font-medium">允许访问本机/私网地址</span>
                <span className="mt-1 block text-muted-foreground">
                  仅在明确使用 Ollama 等本地或局域网网关时开启；关闭时主进程会拒绝回环、私网、链路本地地址以及跨源重定向。
                </span>
              </span>
            </label>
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
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
            取消
          </Button>
          <Button
            disabled={submitting}
            onClick={async () => {
              const validation = validateProviderForm(
                { name, baseUrl, apiKey, model, inputPrice: '', outputPrice: '' },
                { existingProviders },
              )
              if (!validation.ok || !validation.normalized) {
                const firstError = Object.values(validation.errors).find(Boolean)
                toast.error(firstError ?? '请检查配置信息')
                return
              }
              setSubmitting(true)
              try {
                const result = await onSubmit({ ...validation.normalized, allowLocalGateway })
                if (!result.ok) {
                  toast.error(result.error ?? '保存配置失败')
                  return
                }
                setName('')
                setApiKey('')
                setModel('')
                setAllowLocalGateway(false)
                onOpenChange(false)
              } finally {
                setSubmitting(false)
              }
            }}
          >
            {submitting ? '保存中…' : '保存配置'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function AiSettingsPanel() {
  const isMock = isMockEnabled
  const [providers, setProviders] = useState<Provider[]>(isMock ? initialProviders : [])
  const [selectedProviderId, setSelectedProviderId] = useState(isMock ? 'p1' : '')
  const [providerName, setProviderName] = useState(isMock ? 'DeepSeek' : '')
  const [baseUrl, setBaseUrl] = useState(isMock ? 'https://api.deepseek.com/v1' : '')
  const [apiKeyEditing, setApiKeyEditing] = useState(false)
  const [apiKeyValue, setApiKeyValue] = useState('')
  const [model, setModel] = useState(isMock ? 'deepseek-chat' : '')
  const [allowLocalGateway, setAllowLocalGateway] = useState(false)
  const [inputPrice, setInputPrice] = useState(isMock ? '2' : '')
  const [outputPrice, setOutputPrice] = useState(isMock ? '8' : '')
  const [testState, setTestState] = useState<'idle' | 'testing' | 'success' | 'error'>('idle')
  const [modelsLoading, setModelsLoading] = useState(false)
  const [modelsError, setModelsError] = useState<string | null>(null)
  const modelsRequestRef = useRef(0)
  const modelsLoadedKeyRef = useRef('')
  const modelsAttemptKeyRef = useRef('')
  const modelSaveSeqRef = useRef(0)
  const skipModelHydrateRef = useRef(false)
  const [routes, setRoutes] = useState<TaskRoute[]>(isMock ? initialRoutes : [])
  const [usageRange, setUsageRange] = useState<'today' | '7d' | 'month'>('7d')
  const [redaction, setRedaction] = useState(true)
  const [attachmentAnalysis, setAttachmentAnalysis] = useState(true)
  const [privacyOpen, setPrivacyOpen] = useState(false)
  const [redactionConfirmOpen, setRedactionConfirmOpen] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [globalThinking, setGlobalThinking] = useState(false)
  const [defaultDepth, setDefaultDepth] = useState('中')
  const [supportsThinking, setSupportsThinking] = useState<'自动探测' | '支持' | '不支持'>(
    isMock ? '支持' : '自动探测',
  )
  const [aiSettings, setAiSettings] = useState<AiSettingsDto | null>(null)
  const [routesResponse, setRoutesResponse] = useState<AiTaskRoutesResponse | null>(null)
  const [liveUsage, setLiveUsage] = useState<AiUsageSummary | null>(null)
  const [liveLoading, setLiveLoading] = useState(!isMock)
  const [liveError, setLiveError] = useState<string | null>(null)
  const [providerSaving, setProviderSaving] = useState(false)
  const [redactionSaving, setRedactionSaving] = useState(false)

  const selected = providers.find((p) => p.id === selectedProviderId) ?? providers[0]

  function errorText(error: unknown, fallback: string): string {
    return error instanceof Error && error.message ? error.message : fallback
  }

  async function refreshSettingsOnly() {
    if (isMock) return
    try {
      const res = await invoke('ai:settings:get')
      if (!res.ok) return
      setAiSettings(res.settings)
      setRedaction(res.settings.redactionEnabled)
      setAttachmentAnalysis(res.settings.attachmentAnalysis)
    } catch {
      /* 设置刷新失败时保留当前状态 */
    }
  }

  async function refreshProvidersAndRoutes(preferredId?: string) {
    if (isMock) return
    try {
      const [provRes, routeRes] = await Promise.all([
        invoke('ai:providers:list'),
        invoke('ai:routes:get'),
      ])
      if (!provRes.ok) {
        setLiveError(provRes.message ?? '加载 AI 配置失败')
        return
      }
      const dtos = provRes.providers
      setProviders(dtos.map(mapProviderDto))
      const validPreferred = preferredId && dtos.some((p) => p.id === preferredId)
      setSelectedProviderId((prev) => {
        if (validPreferred) return preferredId!
        if (dtos.some((p) => p.id === prev)) return prev
        return dtos.find((p) => p.isDefault)?.id ?? dtos[0]?.id ?? ''
      })
      if (routeRes.ok) {
        setRoutesResponse(routeRes)
        setRoutes(mapTaskRoutes(routeRes, dtos))
        setGlobalThinking(routeRes.global.thinkingEnabled)
        setDefaultDepth(depthToLabel(routeRes.global.thinkingDepth))
      }
      setLiveError(null)
      await refreshSettingsOnly()
    } catch (error) {
      setLiveError(errorText(error, '加载 AI 配置失败'))
    }
  }

  useEffect(() => {
    if (isMock) return
    let cancelled = false
    async function load() {
      setLiveLoading(true)
      try {
        const [provRes, routeRes, settingRes] = await Promise.all([
          invoke('ai:providers:list'),
          invoke('ai:routes:get'),
          invoke('ai:settings:get'),
        ])
        if (cancelled) return
        if (!provRes.ok) {
          setLiveError(provRes.message ?? '加载 AI 配置失败')
          return
        }
        const dtos = provRes.providers
        setProviders(dtos.map(mapProviderDto))
        setSelectedProviderId(dtos.find((p) => p.isDefault)?.id ?? dtos[0]?.id ?? '')
        if (routeRes.ok) {
          setRoutesResponse(routeRes)
          setRoutes(mapTaskRoutes(routeRes, dtos))
          setGlobalThinking(routeRes.global.thinkingEnabled)
          setDefaultDepth(depthToLabel(routeRes.global.thinkingDepth))
        }
        if (settingRes.ok) {
          setAiSettings(settingRes.settings)
          setRedaction(settingRes.settings.redactionEnabled)
          setAttachmentAnalysis(settingRes.settings.attachmentAnalysis)
        }
        setLiveError(null)
      } catch (error) {
        if (!cancelled) setLiveError(errorText(error, '加载 AI 配置失败'))
      } finally {
        if (!cancelled) setLiveLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [isMock])

  useEffect(() => {
    if (isMock) return
    let cancelled = false
    void invoke('ai:usage', { period: usageRange })
      .then((res) => {
        if (!cancelled && res.ok) setLiveUsage(res.summary)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [isMock, usageRange, providers.length])

  useEffect(() => {
    if (!selected) return
    if (skipModelHydrateRef.current) {
      skipModelHydrateRef.current = false
      return
    }
    setProviderName(selected.name)
    setBaseUrl(selected.baseUrl)
    setModel(selected.defaultModel)
    setInputPrice(selected.inputPrice !== undefined ? String(selected.inputPrice) : '')
    setOutputPrice(selected.outputPrice !== undefined ? String(selected.outputPrice) : '')
    setSupportsThinking(selected.thinking)
    setAllowLocalGateway(selected.allowLocalGateway)
    setTestState(selected.verified ? 'success' : 'idle')
    setApiKeyEditing(false)
    setApiKeyValue('')
  }, [
    selectedProviderId,
    selected?.verified,
    selected?.thinking,
    selected?.name,
    selected?.baseUrl,
    selected?.defaultModel,
    selected?.inputPrice,
    selected?.outputPrice,
    selected?.allowLocalGateway,
  ])

  function modelOptionsFor(provider: Provider | undefined, currentModel: string): string[] {
    const options = [...(provider?.models ?? []), currentModel]
      .map((item) => item.trim())
      .filter(Boolean)
    return Array.from(new Set(options))
  }

  function modelsKey(provider: Provider | undefined, url: string, apiKeyMask: string, hasInputKey: boolean): string {
    return `${provider?.id ?? 'new'}|${url.trim()}|${hasInputKey ? 'input-key' : apiKeyMask}`
  }

  async function loadProviderModels(options: {
    provider?: Provider
    url?: string
    apiKey?: string
    currentModel?: string
    silent?: boolean
    allowLocalGateway?: boolean
  } = {}) {
    if (isMock) return
    const provider = options.provider ?? selected
    if (!provider) return
    const targetUrl = (options.url ?? provider.baseUrl ?? '').trim()
    const targetAllowsLocal = options.allowLocalGateway ?? provider.allowLocalGateway
    const currentModel = ((options.currentModel ?? model).trim() || (provider.defaultModel ?? '').trim())
    const requestId = ++modelsRequestRef.current
    setModelsLoading(true)
    setModelsError(null)
    try {
      const res = await invoke('ai:providers:models', {
        ...(provider.id ? { providerId: provider.id } : {}),
        baseUrl: targetUrl,
        ...(options.apiKey?.trim() ? { apiKey: options.apiKey.trim() } : {}),
        ...(currentModel ? { model: currentModel } : {}),
        allowLocalGateway: targetAllowsLocal,
      })
      if (requestId !== modelsRequestRef.current) return
      if (!res.ok) {
        setModelsError(res.message ?? '加载模型列表失败')
        return
      }
      const next = applyModelFetchResult({
        models: provider.models ?? [],
        currentModel,
        fetched: res.models,
        ok: !res.fallback,
      })
      const merged = Array.from(
        new Set([...(next.models ?? []), ...(next.currentModel ? [next.currentModel] : [])].map((item) => item.trim()).filter(Boolean)),
      )
      setProviders((prev) =>
        prev.map((p) => (p.id === provider.id ? { ...p, models: merged } : p)),
      )
      if (next.currentModel && next.currentModel !== currentModel) {
        setModel(next.currentModel)
      }
      modelsLoadedKeyRef.current = modelsKey(provider, targetUrl, provider.apiKeyMask, Boolean(options.apiKey?.trim()))
      if (res.fallback) {
        setModelsError(res.message || next.message)
      }
    } catch (error) {
      if (requestId !== modelsRequestRef.current) return
      setModelsError(errorText(error, '加载模型列表失败'))
    } finally {
      if (requestId === modelsRequestRef.current) setModelsLoading(false)
    }
  }

  // 进入编辑或切换服务配置时自动加载当前配置下的可用模型，无需手动点击刷新
  useEffect(() => {
    if (isMock || !selected?.id) return
    const key = modelsKey(selected, selected.baseUrl, selected.apiKeyMask, false)
    if (modelsAttemptKeyRef.current === key) return
    modelsAttemptKeyRef.current = key
    void loadProviderModels({
      provider: selected,
      url: selected.baseUrl,
      currentModel: selected.defaultModel,
      silent: true,
      allowLocalGateway: selected.allowLocalGateway,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMock, selected])

  async function handleModelSelect(value: string) {
    if (!value || value === '__empty__') return
    const nextModel = value.trim()
    const previousModel = model
    setModel(nextModel)
    if (!selected) return
    const nextModels = modelOptionsFor(selected, nextModel)
    if (isMock) {
      skipModelHydrateRef.current = true
      setProviders((prev) =>
        prev.map((p) =>
          p.id === selected.id ? { ...p, models: nextModels, defaultModel: nextModel } : p,
        ),
      )
      return
    }
    const seq = ++modelSaveSeqRef.current
    try {
      const res = await invoke('ai:providers:save', {
        id: selected.id,
        name: selected.name,
        baseUrl: selected.baseUrl,
        models: nextModels,
        defaultModel: nextModel,
        enabled: selected.enabled,
        isDefault: selected.isDefault,
        inputPricePerM: selected.inputPrice ?? null,
        outputPricePerM: selected.outputPrice ?? null,
        supportsThinking: thinkingFromLabel(selected.thinking),
        allowLocalGateway: selected.allowLocalGateway,
      })
      if (seq !== modelSaveSeqRef.current) return
      if (!res.ok) {
        setModel(previousModel)
        toast.error(res.message ?? '更新模型配置失败')
        return
      }
      skipModelHydrateRef.current = true
      setProviders((prev) =>
        prev.map((p) =>
          p.id === selected.id ? { ...p, models: nextModels, defaultModel: nextModel } : p,
        ),
      )
    } catch (error) {
      if (seq !== modelSaveSeqRef.current) return
      setModel(previousModel)
      toast.error(errorText(error, '更新模型配置失败'))
    }
  }

  async function runTest() {
    if (isMock) {
      setTestState('testing')
      window.setTimeout(() => {
        setTestState('success')
        toast.success('连接成功：可用 · 320ms（测试请求不计入正式用量）')
      }, 900)
      return
    }
    setTestState('testing')
    try {
      const res = await invoke('ai:providers:test', {
        ...(selected?.id ? { providerId: selected.id } : {}),
        baseUrl: baseUrl.trim(),
        ...(apiKeyValue.trim() ? { apiKey: apiKeyValue.trim() } : {}),
        ...(model.trim() ? { model: model.trim() } : {}),
        probeThinking: false,
        allowLocalGateway,
      })
      if (!res.ok) {
        setTestState('error')
        toast.error(res.message)
        return
      }
      if (res.result.ok) {
        setTestState('success')
        setProviders((prev) =>
          prev.map((p) =>
            p.id === selected?.id
              ? {
                  ...p,
                  verified: res.provider?.verified ?? true,
                  latency: res.result.latencyMs,
                  thinking: res.supportsThinking
                    ? thinkingToLabel(res.supportsThinking)
                    : p.thinking,
                }
              : p,
          ),
        )
        toast.success(
          `连接成功：可用 · ${res.result.latencyMs}ms（测试请求不计入正式用量）`,
        )
      } else {
        setTestState('error')
        setProviders((prev) =>
          prev.map((p) =>
            p.id === selected?.id
              ? {
                  ...p,
                  verified: res.provider?.verified ?? false,
                  latency: res.result.latencyMs,
                }
              : p,
          ),
        )
        toast.error(
          `${res.result.message}${res.result.suggestion ? ` · ${res.result.suggestion}` : ''}`,
        )
      }
    } catch (error) {
      setTestState('error')
      toast.error(errorText(error, '测试连接失败'))
    }
  }

  function hasExistingKey(provider: Provider | undefined): boolean {
    return Boolean(provider && provider.apiKeyMask && provider.apiKeyMask !== '未设置')
  }

  async function saveProvider() {
    if (isMock) {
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
                thinking: supportsThinking,
                allowLocalGateway,
                verified: testState === 'success',
              }
            : p,
        ),
      )
      toast.success('配置已保存（API Key 仅加密保存，不显示明文）')
      return
    }
    if (!selected) {
      toast.error('请先新增 AI 服务配置')
      return
    }
    const validation = validateProviderForm(
      { name: providerName, baseUrl, apiKey: apiKeyValue, model, inputPrice, outputPrice },
      {
        existingProviders: providers.map((p) => ({ id: p.id, name: p.name })),
        editingId: selected.id,
        hasExistingKey: hasExistingKey(selected),
      },
    )
    if (!validation.ok || !validation.normalized) {
      toast.error(Object.values(validation.errors).find(Boolean) ?? '请检查配置信息')
      return
    }
    setProviderSaving(true)
    try {
      const input = buildProviderSaveInput(validation.normalized, {
        editingId: selected.id,
        existingModels: selected.models,
        enabled: selected.enabled,
        isDefault: selected.isDefault,
        supportsThinking: thinkingFromLabel(supportsThinking),
        allowLocalGateway,
      })
      const res = await invoke('ai:providers:save', input)
      if (!res.ok) {
        const message = res.message ?? '保存配置失败'
        toast.error(message)
        if (message.includes('隐私')) {
          await refreshSettingsOnly()
          setPrivacyOpen(true)
        }
        return
      }
      setApiKeyEditing(false)
      setApiKeyValue('')
      toast.success('配置已保存（API Key 仅加密保存，不显示明文）')
      await refreshProvidersAndRoutes(res.provider.id)
    } catch (error) {
      toast.error(errorText(error, '保存配置失败'))
    } finally {
      setProviderSaving(false)
    }
  }

  async function saveApiKey() {
    if (isMock) {
      if (apiKeyValue) {
        setProviders((prev) =>
          prev.map((p) =>
            p.id === selectedProviderId
              ? { ...p, apiKeyMask: `••••••••••••${apiKeyValue.slice(-4)}` }
              : p,
          ),
        )
        toast.success('API Key 已替换并加密保存')
      }
      setApiKeyEditing(false)
      setApiKeyValue('')
      return
    }
    if (!selected) return
    const key = apiKeyValue.trim()
    if (!key) {
      toast.error('请输入新的 API Key')
      return
    }
    if (key.length > 512) {
      toast.error('API Key 需为 1–512 个字符')
      return
    }
    const validation = validateProviderForm(
      { name: providerName, baseUrl, apiKey: key, model, inputPrice, outputPrice },
      {
        existingProviders: providers.map((p) => ({ id: p.id, name: p.name })),
        editingId: selected.id,
        hasExistingKey: true,
      },
    )
    if (!validation.ok || !validation.normalized) {
      toast.error(Object.values(validation.errors).find(Boolean) ?? '请检查配置信息')
      return
    }
    try {
      const res = await invoke(
        'ai:providers:save',
        buildProviderSaveInput(validation.normalized, {
          editingId: selected.id,
          existingModels: selected.models,
          enabled: selected.enabled,
          isDefault: selected.isDefault,
          supportsThinking: thinkingFromLabel(supportsThinking),
          allowLocalGateway,
        }),
      )
      if (!res.ok) {
        toast.error(res.message)
        return
      }
      setApiKeyEditing(false)
      setApiKeyValue('')
      toast.success('API Key 已替换并加密保存')
      await refreshProvidersAndRoutes(res.provider.id)
    } catch (error) {
      toast.error(errorText(error, '保存 API Key 失败'))
    }
  }

  async function toggleProviderEnabled(provider: Provider, enabled: boolean) {
    if (provider.isDefault && !enabled) {
      toast.error('默认配置不可停用，请先切换默认配置')
      return
    }
    if (isMock) {
      setProviders((prev) =>
        prev.map((p) => (p.id === provider.id ? { ...p, enabled } : p)),
      )
      toast.success(enabled ? '配置已启用' : '配置已停用，相关任务将回退到默认配置')
      return
    }
    try {
      const res = await invoke('ai:providers:save', {
        id: provider.id,
        name: provider.name,
        baseUrl: provider.baseUrl,
        models: provider.models,
        defaultModel: provider.defaultModel || null,
        enabled,
        isDefault: provider.isDefault,
        inputPricePerM: provider.inputPrice ?? null,
        outputPricePerM: provider.outputPrice ?? null,
        supportsThinking: thinkingFromLabel(provider.thinking),
      })
      if (!res.ok) {
        toast.error(res.message)
        return
      }
      toast.success(enabled ? '配置已启用' : '配置已停用，相关任务将回退到默认配置')
      await refreshProvidersAndRoutes(selectedProviderId)
    } catch (error) {
      toast.error(errorText(error, '更新配置状态失败'))
    }
  }

  async function deleteProvider(provider: Provider) {
    const prompt = getDeleteProviderPrompt(
      { id: provider.id, name: provider.name, isDefault: provider.isDefault },
      routesResponse
        ? routesResponse.routes.map((route) => ({
            taskType: route.taskType,
            label: route.label,
            providerId: route.providerId ?? route.resolved.providerId,
          }))
        : routes.map((route) => ({
            taskType: route.id,
            label: route.name,
            providerId: route.providerId,
          })),
    )
    if (!prompt.allowed) {
      toast.error(prompt.message)
      return
    }
    if (isMock) {
      setProviders((prev) => prev.filter((p) => p.id !== provider.id))
      if (selectedProviderId === provider.id) {
        setSelectedProviderId(providers.find((p) => p.id !== provider.id)?.id ?? '')
      }
      toast.success('配置已删除，引用它的任务路由将回退到默认配置')
      return
    }
    if (!window.confirm(`${prompt.title}\n${prompt.message}`)) return
    try {
      const res = await invoke('ai:providers:delete', { id: provider.id })
      if (!res.ok) {
        toast.error(res.message)
        return
      }
      toast.success(
        res.revertedRoutes.length > 0
          ? `配置已删除，${res.revertedRoutes.length} 条任务路由已回退到默认配置`
          : '配置已删除',
      )
      await refreshProvidersAndRoutes()
    } catch (error) {
      toast.error(errorText(error, '删除配置失败'))
    }
  }

  async function setDefaultProvider(provider: Provider) {
    if (isMock) {
      setProviders((prev) =>
        prev.map((p) => ({
          ...p,
          isDefault: p.id === provider.id,
          enabled: p.id === provider.id ? true : p.enabled,
        })),
      )
      toast.success(`已将 ${provider.name} 设为默认配置`)
      return
    }
    try {
      const res = await invoke('ai:providers:save', {
        id: provider.id,
        name: provider.name,
        baseUrl: provider.baseUrl,
        models: provider.models,
        defaultModel: provider.defaultModel || null,
        enabled: true,
        isDefault: true,
        inputPricePerM: provider.inputPrice ?? null,
        outputPricePerM: provider.outputPrice ?? null,
        supportsThinking: thinkingFromLabel(provider.thinking),
      })
      if (!res.ok) {
        toast.error(res.message)
        return
      }
      toast.success(`已将 ${provider.name} 设为默认配置`)
      await refreshProvidersAndRoutes(provider.id)
    } catch (error) {
      toast.error(errorText(error, '设置默认配置失败'))
    }
  }

  async function handleAddProvider(
    normalized: NormalizedProviderForm,
  ): Promise<{ ok: boolean; error?: string }> {
    if (isMock) {
      const id = `p-${Date.now()}`
      const next: Provider = {
        id,
        name: normalized.name,
        baseUrl: normalized.baseUrl,
        apiKeyMask: `••••••••••••${(normalized.apiKey ?? '').slice(-4)}`,
        models: normalized.model ? [normalized.model] : ['未获取'],
        defaultModel: normalized.model || '未获取',
        enabled: true,
        allowLocalGateway: normalized.allowLocalGateway,
        verified: false,
        thinking: '自动探测',
        inputPrice: normalized.inputPricePerM ?? undefined,
        outputPrice: normalized.outputPricePerM ?? undefined,
      }
      setProviders((prev) => [...prev, next])
      setSelectedProviderId(id)
      toast.success('已新增配置（未验证），保存前可测试连接')
      return { ok: true }
    }
    try {
      const res = await invoke(
        'ai:providers:save',
        buildProviderSaveInput(normalized, { supportsThinking: 'unknown', allowLocalGateway: normalized.allowLocalGateway }),
      )
      if (!res.ok) {
        const message = res.message ?? '新增配置失败'
        if (message.includes('隐私')) {
          await refreshSettingsOnly()
          setPrivacyOpen(true)
        }
        return { ok: false, error: message }
      }
      await refreshProvidersAndRoutes(res.provider.id)
      toast.success('已新增配置（未验证），保存前可测试连接')
      return { ok: true }
    } catch (error) {
      return { ok: false, error: errorText(error, '新增配置失败') }
    }
  }

  async function updateRouteSetting(
    route: TaskRoute,
    patch: {
      providerId?: string | null
      model?: string | null
      thinkingEnabled?: boolean | null
      thinkingDepth?: AiThinkingDepth | '浅' | '中' | '深' | null
    },
  ) {
    if (isMock) {
      setRoutes((prev) =>
        prev.map((item) => {
          if (item.id !== route.id) return item
          const next = { ...item, ...patch } as TaskRoute
          if (patch.providerId && patch.providerId !== item.providerId) {
            const provider = providers.find((p) => p.id === patch.providerId)
            next.model = provider?.defaultModel ?? item.model
          }
          if (patch.thinkingEnabled === null) {
            next.thinkingEnabled = globalThinking
          }
          if (patch.thinkingDepth === null) {
            next.thinkingDepth = defaultDepth as '浅' | '中' | '深'
          }
          return next
        }),
      )
      return
    }
    try {
      const depthPatch =
        patch.thinkingDepth === undefined
          ? {}
          : {
              thinkingDepth:
                patch.thinkingDepth === null
                  ? null
                  : typeof patch.thinkingDepth === 'string' &&
                      ['浅', '中', '深'].includes(patch.thinkingDepth)
                    ? depthFromLabel(patch.thinkingDepth)
                    : (patch.thinkingDepth as AiThinkingDepth),
            }
      const res = await invoke('ai:routes:set', {
        taskType: route.id as AiTaskType,
        ...(patch.providerId !== undefined ? { providerId: patch.providerId } : {}),
        ...(patch.model !== undefined ? { model: patch.model } : {}),
        ...(patch.thinkingEnabled !== undefined
          ? { thinkingEnabled: patch.thinkingEnabled }
          : {}),
        ...depthPatch,
      })
      if (!res.ok) {
        toast.error(res.message)
        return
      }
      await refreshProvidersAndRoutes(selectedProviderId)
    } catch (error) {
      toast.error(errorText(error, '更新任务路由失败'))
    }
  }

  async function updateGlobalThinking(kind: 'enabled' | 'depth', value: boolean | '浅' | '中' | '深') {
    if (isMock) {
      if (kind === 'enabled') setGlobalThinking(Boolean(value))
      else setDefaultDepth(String(value))
      return
    }
    const key: AiSettingKey = kind === 'enabled' ? 'thinkingGlobalEnabled' : 'thinkingGlobalDepth'
    const payload = kind === 'enabled' ? Boolean(value) : depthFromLabel(String(value))
    try {
      const res = await invoke('ai:settings:set', { key, value: payload })
      if (!res.ok) {
        toast.error(res.message)
        return
      }
      setAiSettings(res.settings)
      if (kind === 'enabled') setGlobalThinking(Boolean(value))
      else setDefaultDepth(String(value))
      await refreshProvidersAndRoutes(selectedProviderId)
    } catch (error) {
      toast.error(errorText(error, '保存全局思考设置失败'))
    }
  }

  async function updateAiSetting(
    key: AiSettingKey,
    value: boolean,
    options?: { confirmRedactionOff?: boolean },
  ): Promise<boolean> {
    if (isMock) return true
    try {
      const res = await invoke('ai:settings:set', {
        key,
        value,
        ...(options?.confirmRedactionOff ? { confirmRedactionOff: true } : {}),
      })
      if (!res.ok) {
        toast.error(res.message)
        return false
      }
      setAiSettings(res.settings)
      setRedaction(res.settings.redactionEnabled)
      setAttachmentAnalysis(res.settings.attachmentAnalysis)
      return true
    } catch (error) {
      toast.error(errorText(error, '保存设置失败'))
      return false
    }
  }

  function handleRedactionChange(next: boolean) {
    if (isMock) {
      if (!next) {
        toast.warning('关闭后，邮件原文将发送给你配置的模型服务方，请确认风险')
      }
      setRedaction(next)
      return
    }
    const plan = planRedactionToggle(redaction, next)
    if (plan.action === 'none') return
    if (plan.needsConfirm) {
      setRedactionConfirmOpen(true)
      return
    }
    setRedactionSaving(true)
    void updateAiSetting('redactionEnabled', true).then((ok) => {
      setRedactionSaving(false)
      if (ok) toast.success('已开启本地脱敏')
    })
  }

  async function confirmDisableRedaction() {
    setRedactionSaving(true)
    const ok = await updateAiSetting('redactionEnabled', false, { confirmRedactionOff: true })
    setRedactionSaving(false)
    if (ok) {
      setRedactionConfirmOpen(false)
      toast.warning('已关闭本地脱敏，邮件原文将发送给你配置的模型服务方，请确认风险')
    }
  }

  function handleAttachmentAnalysisChange(next: boolean) {
    if (isMock) {
      setAttachmentAnalysis(next)
      return
    }
    void updateAiSetting('attachmentAnalysis', next).then((ok) => {
      if (!ok) return
      toast.success(
        next
          ? '已开启附件内容分析'
          : '已关闭附件内容分析，并清理已缓存的附件提取文本',
      )
    })
  }

  async function exportUsageCsv() {
    if (isMock) {
      toast.success('已导出用量 CSV（含时间、配置、模型、任务、tokens、费用、状态、耗时）')
      return
    }
    try {
      const res = await invoke('ai:usage:export', { period: usageRange })
      if (!res.ok) {
        toast.error(res.message)
        return
      }
      const blob = new Blob([`\ufeff${res.csv}`], { type: 'text/csv;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = res.filename
      anchor.click()
      URL.revokeObjectURL(url)
      toast.success(`已导出用量 CSV（${res.count} 条）`)
    } catch (error) {
      toast.error(errorText(error, '导出用量 CSV 失败'))
    }
  }

  const summary = isMock
    ? usageSummary[usageRange]
    : liveUsage
      ? formatUsageCards(liveUsage.totals)
      : { calls: '—', input: '—', output: '—', cost: '—' }
  const chartDays = isMock ? usageByDay : liveUsage ? mapUsageByDay(liveUsage.byDay) : []
  const taskRows = isMock
    ? usageByTask.map((row) => ({
        task: row.task,
        calls: `${row.calls} 次`,
        tokens: `${row.tokens.toLocaleString()} tokens`,
        cost: `约 ¥${row.cost.toFixed(2)}`,
      }))
    : liveUsage
      ? formatTaskUsage(liveUsage.byTask)
      : []
  const providerBreakdown = isMock
    ? 'DeepSeek 96% · OpenAI 4%'
    : liveUsage
      ? formatProviderBreakdown(liveUsage.byProvider)
      : ''
  const privacyView = privacyAcceptanceStatus(
    aiSettings ?? { privacyAcceptedAt: null, privacyNoticeVersion: null },
  )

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
          {liveLoading && (
            <div className="flex items-center gap-2 rounded-lg border px-3 py-2 text-xs text-muted-foreground">
              <Spinner className="size-3.5" /> 正在加载 AI 配置…
            </div>
          )}
          {liveError && (
            <Alert variant="destructive">
              <AlertTitle>AI 配置加载失败</AlertTitle>
              <AlertDescription className="flex items-center justify-between gap-2">
                <span>{liveError}</span>
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => void refreshProvidersAndRoutes(selectedProviderId)}
                >
                  重试
                </Button>
              </AlertDescription>
            </Alert>
          )}
          {!isMock && !liveLoading && providers.length === 0 && (
            <p className="rounded-lg border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">
              暂未配置 AI 服务，点击「新增配置」开始。可先在下方阅读隐私说明。
            </p>
          )}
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
                    {provider.allowLocalGateway && (
                      <Badge variant="outline" className="text-[10px] text-warning">
                        已允许本机/私网
                      </Badge>
                    )}
                  </div>
                  <span className="truncate font-mono text-[11px] text-muted-foreground">
                    {provider.baseUrl} · {provider.defaultModel || '未设置默认模型'}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="hidden text-[11px] text-muted-foreground sm:inline">
                    {provider.latency ? `${provider.latency}ms` : '—'}
                  </span>
                  <Switch
                    checked={provider.enabled}
                    onClick={(e) => e.stopPropagation()}
                    onCheckedChange={(v) => void toggleProviderEnabled(provider, v)}
                    aria-label={`启用 ${provider.name}`}
                  />
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label="删除配置"
                    onClick={(e) => {
                      e.stopPropagation()
                      void deleteProvider(provider)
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
      {selected && (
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
            {testState === 'error' && (
              <Badge variant="destructive">
                ● 连接失败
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

            <label className="flex items-start gap-2 rounded-md border p-3 text-xs">
              <Checkbox
                id="ai-allow-local-gateway"
                checked={allowLocalGateway}
                onCheckedChange={(value) => setAllowLocalGateway(value === true)}
              />
              <span>
                <span className="font-medium">允许访问本机/私网地址</span>
                <span className="mt-1 block text-muted-foreground">
                  关闭时，主进程会拒绝解析到回环、私网、链路本地或保留地址的 AI 服务请求，并阻止跨源重定向。仅在明确使用
                  Ollama 等本地/局域网网关时开启。
                </span>
              </span>
            </label>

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
                        if (apiKeyEditing) {
                          void saveApiKey()
                          return
                        }
                        setApiKeyEditing(true)
                        setApiKeyValue('')
                      }}
                    >
                      {apiKeyEditing ? '保存密钥' : '替换'}
                    </Button>
                  </InputGroupAddon>
                </InputGroup>
                <FieldDescription>密文显示，仅可替换不可查看明文。</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="ai-model">模型</FieldLabel>
                <Select
                  value={model.trim()}
                  onValueChange={(value) => void handleModelSelect(value)}
                  onOpenChange={(open) => {
                    if (!open || isMock || !selected) return
                    const key = modelsKey(
                      selected,
                      baseUrl,
                      selected.apiKeyMask,
                      Boolean(apiKeyValue.trim()),
                    )
                    if (modelsLoadedKeyRef.current !== key && !modelsLoading) {
                      void loadProviderModels({
                        provider: selected,
                        url: baseUrl,
                        apiKey: apiKeyValue,
                        currentModel: model.trim() || selected.defaultModel,
                        silent: true,
                      })
                    }
                  }}
                >
                  <SelectTrigger id="ai-model" className="w-full min-w-0">
                    <SelectValue
                      placeholder={modelsLoading ? '正在加载模型…' : '请选择模型'}
                    />
                  </SelectTrigger>
                  <SelectContent
                    position="popper"
                    align="start"
                    className="max-h-72 w-(--radix-select-trigger-width) max-w-[calc(100vw-1rem)]"
                  >
                    <SelectGroup>
                      {modelOptionsFor(selected, model).length === 0 ? (
                        <SelectItem value="__empty__" disabled>
                          {modelsLoading ? '正在加载模型列表…' : '暂无可用模型'}
                        </SelectItem>
                      ) : (
                        modelOptionsFor(selected, model).map((m) => (
                          <SelectItem key={m} value={m}>
                            {m}
                          </SelectItem>
                        ))
                      )}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <FieldDescription className={cn('break-words', modelsError && 'text-warning')}>
                  {modelsLoading
                    ? '正在加载当前配置的可用模型…'
                    : modelsError
                      ? `模型列表加载失败：${modelsError}`
                      : `共 ${modelOptionsFor(selected, model).length} 个可选模型，选择后自动更新当前模型配置。`}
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
                <Select
                  value={supportsThinking}
                  onValueChange={(v) =>
                    setSupportsThinking(v as '自动探测' | '支持' | '不支持')
                  }
                >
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
                  onCheckedChange={(v) => void updateGlobalThinking('enabled', v)}
                  aria-label="全局默认思考"
                />
                全局默认思考（默认关闭以控制成本与等待）
              </label>
              <div className="flex items-center gap-2 text-xs">
                <span className="text-muted-foreground">默认深度</span>
                <Select
                  value={defaultDepth}
                  onValueChange={(v) => void updateGlobalThinking('depth', v as '浅' | '中' | '深')}
                >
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
                    if (v !== true || !selected) return
                    void setDefaultProvider(selected)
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
            <Button size="sm" onClick={() => void saveProvider()} disabled={providerSaving}>
              {providerSaving ? '保存中…' : '保存配置'}
            </Button>
          </div>
        </CardContent>
      </Card>
      )}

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
            const routeDto = routesResponse?.routes.find((item) => item.taskType === route.id)
            const hasThinkingOverride =
              !isMock && Boolean(routeDto && (routeDto.thinkingEnabled !== null || routeDto.thinkingDepth !== null))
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
                      void updateRouteSetting(route, {
                        providerId: v,
                        ...(isMock ? {} : { model: next?.defaultModel ?? route.model }),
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
                    onValueChange={(v) => void updateRouteSetting(route, { model: v })}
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
                        void updateRouteSetting(route, {
                          thinkingEnabled: v,
                          ...(isMock ? {} : { thinkingDepth: depthFromLabel(route.thinkingDepth) }),
                        })
                      }
                      aria-label={`${route.name} 思考`}
                    />
                    思考
                  </label>
                  <Select
                    value={route.thinkingDepth}
                    onValueChange={(v) =>
                      void updateRouteSetting(route, {
                        ...(isMock ? {} : { thinkingEnabled: true }),
                        thinkingDepth: isMock
                          ? (v as '浅' | '中' | '深')
                          : depthFromLabel(v),
                      })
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
                  {hasThinkingOverride && (
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() =>
                        void updateRouteSetting(route, {
                          thinkingEnabled: null,
                          thinkingDepth: null,
                        })
                      }
                    >
                      跟随默认
                    </Button>
                  )}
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
                        void updateRouteSetting(
                          route,
                          isMock
                            ? { providerId: 'p1', model: 'deepseek-chat' }
                            : { providerId: null, model: null },
                        )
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
              onValueChange={(v) => v && setUsageRange(v as 'today' | '7d' | 'month')}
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
            <Button variant="outline" size="sm" onClick={() => void exportUsageCsv()}>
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
                <BarChart data={chartDays} margin={{ left: 0, right: 4, top: 8, bottom: 0 }}>
                  <CartesianGrid vertical={false} />
                  <XAxis dataKey="day" tickLine={false} axisLine={false} tickMargin={6} />
                  <YAxis tickLine={false} axisLine={false} width={28} />
                  <ChartTooltip content={<ChartTooltipContent />} />
                  <Bar dataKey="calls" fill="var(--color-calls)" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ChartContainer>
            </div>

            <div className="flex flex-col gap-2">
              <p className="text-xs font-medium text-muted-foreground">
                按任务类型分组（{isMock ? '本月' : usageRange === 'today' ? '今日' : usageRange === '7d' ? '近 7 天' : '本月'}）
              </p>
              {taskRows.map((row) => (
                <div key={row.task} className="flex flex-col gap-1 rounded-lg border p-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium">{row.task}</span>
                    <span className="text-muted-foreground">{row.calls}</span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>{row.tokens}</span>
                    <span>{row.cost}</span>
                  </div>
                </div>
              ))}
              {taskRows.length === 0 && (
                <p className="rounded-lg border border-dashed p-2 text-[11px] text-muted-foreground">
                  暂无用量记录
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
            <span>按配置：{providerBreakdown || (isMock ? 'DeepSeek 96% · OpenAI 4%' : '—')}</span>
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
                onCheckedChange={handleRedactionChange}
                disabled={redactionSaving}
                aria-label="本地脱敏开关"
              />
              发送前脱敏手机号 / 身份证 / 银行卡 / 邮箱（默认开启）
            </label>
            <label className="flex items-center gap-2 text-xs">
              <Switch
                checked={attachmentAnalysis}
                onCheckedChange={handleAttachmentAnalysisChange}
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

      <AddProviderDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        existingProviders={providers.map((p) => ({ id: p.id, name: p.name }))}
        onSubmit={handleAddProvider}
      />
      <AiPrivacyDialog
        open={privacyOpen}
        onOpenChange={setPrivacyOpen}
        alreadyAccepted={privacyView.accepted}
        onAccepted={() => void refreshSettingsOnly()}
      />
      <Dialog open={redactionConfirmOpen} onOpenChange={setRedactionConfirmOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>确认关闭本地脱敏？</DialogTitle>
            <DialogDescription>{REDACTION_OFF_RISK_MESSAGE}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setRedactionConfirmOpen(false)}
              disabled={redactionSaving}
            >
              保持开启
            </Button>
            <Button
              variant="destructive"
              onClick={() => void confirmDisableRedaction()}
              disabled={redactionSaving}
            >
              {redactionSaving ? '处理中…' : '确认关闭'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
