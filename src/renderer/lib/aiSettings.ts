import type {
  AiProviderDto,
  AiSettingKey,
  AiSettingsDto,
  AiSupportsThinking,
  AiTaskRouteDto,
  AiTaskRoutesResponse,
  AiThinkingDepth,
  AiUsageDay,
  AiUsageGroup,
  AiUsageTotals,
  SaveAiProviderInput,
} from '../../shared/aiContracts'
import { isAiPrivacyAccepted } from '../../shared/aiPrivacy'
import type { Provider, TaskRoute } from './mock-data'

export interface ProviderFormValues {
  name: string
  baseUrl: string
  apiKey: string
  model: string
  inputPrice: string
  outputPrice: string
}

export interface ProviderFormErrors {
  name?: string
  baseUrl?: string
  apiKey?: string
  model?: string
  inputPrice?: string
  outputPrice?: string
}

export interface ValidateProviderFormOptions {
  existingProviders: Array<{ id: string; name: string }>
  editingId?: string
  hasExistingKey?: boolean
}

export interface ProviderFormValidation {
  ok: boolean
  errors: ProviderFormErrors
  normalized?: {
    name: string
    baseUrl: string
    apiKey?: string
    model: string | null
    inputPricePerM: number | null
    outputPricePerM: number | null
  }
}

export function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, '')
}

export function validateProviderForm(
  values: ProviderFormValues,
  options: ValidateProviderFormOptions,
): ProviderFormValidation {
  const errors: ProviderFormErrors = {}
  const name = String(values.name ?? '').trim()
  if (name.length < 1 || name.length > 30) {
    errors.name = '配置名称需为 1–30 个字符'
  } else if (
    options.existingProviders.some(
      (provider) => provider.id !== options.editingId && provider.name.toLowerCase() === name.toLowerCase(),
    )
  ) {
    errors.name = `配置名称「${name}」已存在`
  }

  const baseUrl = normalizeBaseUrl(String(values.baseUrl ?? ''))
  if (!/^https?:\/\//i.test(baseUrl)) {
    errors.baseUrl = 'Base URL 必须以 http:// 或 https:// 开头'
  } else {
    try {
      const parsed = new URL(baseUrl)
      if (!parsed.hostname) throw new Error('missing host')
    } catch {
      errors.baseUrl = 'Base URL 格式不合法'
    }
  }

  const apiKey = String(values.apiKey ?? '').trim()
  if (!apiKey) {
    if (!options.hasExistingKey) errors.apiKey = 'API Key 不能为空'
  } else if (apiKey.length > 512) {
    errors.apiKey = 'API Key 需为 1–512 个字符'
  }

  const model = String(values.model ?? '').trim()
  if (model.length > 100) errors.model = '模型名需为 1–100 个字符'

  const parsePrice = (raw: string, key: 'inputPrice' | 'outputPrice', label: string): number | null => {
    const text = String(raw ?? '').trim()
    if (!text) return null
    const value = Number(text)
    if (!Number.isFinite(value) || value < 0 || value > 9999) {
      errors[key] = `${label}需为 0–9999 的数字`
      return null
    }
    return value
  }
  const inputPricePerM = parsePrice(values.inputPrice, 'inputPrice', '输入单价')
  const outputPricePerM = parsePrice(values.outputPrice, 'outputPrice', '输出单价')

  if (Object.keys(errors).length > 0) return { ok: false, errors }
  return {
    ok: true,
    errors,
    normalized: {
      name,
      baseUrl,
      ...(apiKey ? { apiKey } : {}),
      model: model || null,
      inputPricePerM,
      outputPricePerM,
    },
  }
}

export function buildProviderSaveInput(
  normalized: NonNullable<ProviderFormValidation['normalized']>,
  options: {
    editingId?: string
    existingModels?: string[]
    enabled?: boolean
    isDefault?: boolean
    supportsThinking?: AiSupportsThinking
    apiKeyChanged?: boolean
    allowLocalGateway?: boolean
  } = {},
): SaveAiProviderInput {
  const models = Array.from(new Set([...(options.existingModels ?? []), ...(normalized.model ? [normalized.model] : [])]))
  return {
    ...(options.editingId ? { id: options.editingId } : {}),
    name: normalized.name,
    baseUrl: normalized.baseUrl,
    ...(normalized.apiKey ? { apiKey: normalized.apiKey } : {}),
    models,
    defaultModel: normalized.model,
    inputPricePerM: normalized.inputPricePerM,
    outputPricePerM: normalized.outputPricePerM,
    ...(options.enabled !== undefined ? { enabled: options.enabled } : {}),
    ...(options.isDefault !== undefined ? { isDefault: options.isDefault } : {}),
    ...(options.supportsThinking ? { supportsThinking: options.supportsThinking } : {}),
    ...(options.allowLocalGateway !== undefined ? { allowLocalGateway: options.allowLocalGateway } : {}),
  }
}

export function formatApiKeyMask(last4: string | null | undefined, hasKey = true): string {
  if (!hasKey || !last4) return '未设置'
  return `••••••••••••${last4}`
}

export function providerKeyMask(provider: Pick<AiProviderDto, 'hasKey' | 'keyLast4'> | null | undefined): string {
  if (!provider) return '未设置'
  return formatApiKeyMask(provider.keyLast4, provider.hasKey)
}

export interface DeleteProviderPrompt {
  allowed: boolean
  title: string
  message: string
  affectedRoutes: Array<{ taskType: string; label: string }>
}

export function getDeleteProviderPrompt(
  provider: { id: string; name: string; isDefault?: boolean },
  routes: Array<{ taskType: string; label: string; providerId: string | null }>,
): DeleteProviderPrompt {
  if (provider.isDefault) {
    return {
      allowed: false,
      title: '无法删除默认配置',
      message: '默认配置不可删除，请先将其他配置设为默认。',
      affectedRoutes: [],
    }
  }
  const affectedRoutes = routes
    .filter((route) => route.providerId === provider.id)
    .map((route) => ({ taskType: route.taskType, label: route.label }))
  if (affectedRoutes.length === 0) {
    return {
      allowed: true,
      title: `删除配置「${provider.name}」？`,
      message: '删除后不可恢复，API Key 将从系统凭据中移除。',
      affectedRoutes,
    }
  }
  return {
    allowed: true,
    title: `删除配置「${provider.name}」？`,
    message: `以下任务路由正在引用该配置：${affectedRoutes.map((route) => route.label).join('、')}。删除后这些路由将回退到默认配置。`,
    affectedRoutes,
  }
}

export interface ModelFetchResult {
  models: string[]
  currentModel: string
  fallback: boolean
  message: string
}

export function applyModelFetchResult(input: {
  models: string[]
  currentModel: string
  fetched: string[] | null
  ok: boolean
}): ModelFetchResult {
  const manual = input.currentModel.trim()
  if (!input.ok || !input.fetched || input.fetched.length === 0) {
    return {
      models: input.models,
      currentModel: manual,
      fallback: true,
      message: input.ok ? '未获取到模型列表，已保留当前模型' : '获取模型列表失败，已保留当前模型',
    }
  }
  const merged = Array.from(
    new Set([
      ...(manual ? [manual] : []),
      ...input.models.map((item) => item.trim()).filter(Boolean),
      ...input.fetched.map((item) => item.trim()).filter(Boolean),
    ]),
  )
  const currentModel = manual || merged[0] || ''
  return {
    models: merged,
    currentModel,
    fallback: false,
    message: `已获取 ${input.fetched.length} 个模型`,
  }
}

export type DepthLabel = '浅' | '中' | '深'

export function depthToLabel(depth: AiThinkingDepth): DepthLabel {
  if (depth === 'shallow') return '浅'
  if (depth === 'deep') return '深'
  return '中'
}

export function depthFromLabel(label: string): AiThinkingDepth {
  if (label === '浅' || label === 'shallow') return 'shallow'
  if (label === '深' || label === 'deep') return 'deep'
  return 'medium'
}

export function thinkingToLabel(value: AiSupportsThinking): '自动探测' | '支持' | '不支持' {
  if (value === 'yes') return '支持'
  if (value === 'no') return '不支持'
  return '自动探测'
}

export function thinkingFromLabel(label: string): AiSupportsThinking {
  if (label === '支持' || label === 'yes') return 'yes'
  if (label === '不支持' || label === 'no') return 'no'
  return 'unknown'
}

export interface RouteThinkingValues {
  thinkingEnabled: boolean | null
  thinkingDepth: AiThinkingDepth | null
}

export function routeFollowsGlobal(route: RouteThinkingValues): boolean {
  return route.thinkingEnabled === null && route.thinkingDepth === null
}

export function effectiveRouteThinking(
  route: RouteThinkingValues,
  global: { thinkingEnabled: boolean; thinkingDepth: AiThinkingDepth },
): { enabled: boolean; depth: AiThinkingDepth; source: 'route' | 'global' } {
  return {
    enabled: route.thinkingEnabled ?? global.thinkingEnabled,
    depth: route.thinkingDepth ?? global.thinkingDepth,
    source: routeFollowsGlobal(route) ? 'global' : 'route',
  }
}

export function overrideRouteThinking(input: {
  thinkingEnabled: boolean
  thinkingDepth: AiThinkingDepth
}): RouteThinkingValues {
  return { thinkingEnabled: input.thinkingEnabled, thinkingDepth: input.thinkingDepth }
}

export function restoreRouteThinkingToGlobal(): RouteThinkingValues {
  return { thinkingEnabled: null, thinkingDepth: null }
}

export function mapProviderDto(dto: AiProviderDto): Provider {
  return {
    id: dto.id,
    name: dto.name,
    baseUrl: dto.baseUrl,
    apiKeyMask: providerKeyMask(dto),
    models: dto.models,
    defaultModel: dto.defaultModel ?? dto.models[0] ?? '',
    enabled: dto.enabled,
    isDefault: dto.isDefault,
    allowLocalGateway: dto.allowLocalGateway,
    verified: dto.verified,
    thinking: thinkingToLabel(dto.supportsThinking),
    inputPrice: dto.inputPricePerM ?? undefined,
    outputPrice: dto.outputPricePerM ?? undefined,
    latency: dto.lastTestResult?.latencyMs,
  }
}

export function mapTaskRoutes(response: AiTaskRoutesResponse, providerDtos: AiProviderDto[]): TaskRoute[] {
  return response.routes.map((route: AiTaskRouteDto) => {
    const providerId = route.providerId ?? route.resolved.providerId ?? providerDtos[0]?.id ?? ''
    const provider = providerDtos.find((item) => item.id === providerId)
    return {
      id: route.taskType,
      name: route.label,
      description: route.description,
      providerId,
      model: route.model ?? route.resolved.model ?? provider?.defaultModel ?? '',
      thinkingEnabled: route.resolved.thinkingEnabled,
      thinkingDepth: depthToLabel(route.resolved.thinkingDepth),
    }
  })
}

export function mapUsageByDay(byDay: AiUsageDay[]): Array<{ day: string; calls: number; input: number; output: number }> {
  return byDay.map((item) => ({
    day: item.date.length >= 10 ? item.date.slice(5) : item.date,
    calls: item.calls,
    input: item.tokensIn,
    output: item.tokensOut,
  }))
}

export function formatNumber(value: number): string {
  return Math.round(value).toLocaleString('en-US')
}

export function formatCost(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return `¥${value.toFixed(2)}`
}

export interface UsageCards {
  calls: string
  input: string
  output: string
  cost: string
}

export function formatUsageCards(
  totals: Pick<AiUsageTotals, 'calls' | 'tokensIn' | 'tokensOut' | 'costEstimate'>,
): UsageCards {
  return {
    calls: `${formatNumber(totals.calls)} 次`,
    input: formatNumber(totals.tokensIn),
    output: formatNumber(totals.tokensOut),
    cost: formatCost(totals.costEstimate),
  }
}

export function formatTaskUsage(
  byTask: Array<Pick<AiUsageGroup, 'label' | 'calls' | 'tokensIn' | 'tokensOut' | 'costEstimate'>>,
): Array<{ task: string; calls: string; tokens: string; cost: string }> {
  return byTask.map((group) => ({
    task: group.label,
    calls: `${formatNumber(group.calls)} 次`,
    tokens: `${formatNumber(group.tokensIn + group.tokensOut)} tokens`,
    cost: formatCost(group.costEstimate),
  }))
}

export function formatProviderBreakdown(byProvider: Array<Pick<AiUsageGroup, 'label' | 'calls'>>): string {
  const total = byProvider.reduce((sum, item) => sum + item.calls, 0)
  if (total <= 0) return ''
  return byProvider
    .filter((item) => item.calls > 0)
    .map((item) => `${item.label} ${Math.round((item.calls / total) * 100)}%`)
    .join(' · ')
}

export interface PrivacyAcceptanceView {
  accepted: boolean
  needsPrompt: boolean
  label: string
}

export function privacyAcceptanceStatus(
  settings: Pick<AiSettingsDto, 'privacyAcceptedAt' | 'privacyNoticeVersion'>,
): PrivacyAcceptanceView {
  const accepted = isAiPrivacyAccepted({
    privacyAcceptedAt: settings.privacyAcceptedAt,
    privacyNoticeVersion: settings.privacyNoticeVersion,
  })
  if (accepted && settings.privacyAcceptedAt !== null) {
    return {
      accepted: true,
      needsPrompt: false,
      label: `已确认隐私说明（版本 ${settings.privacyNoticeVersion}）`,
    }
  }
  return {
    accepted: false,
    needsPrompt: true,
    label: '首次启用 AI 前需确认数据与隐私说明',
  }
}

export interface RedactionTogglePlan {
  action: 'none' | 'enable' | 'confirm_disable' | 'disable'
  needsConfirm: boolean
}

export function planRedactionToggle(currentEnabled: boolean, nextEnabled: boolean): RedactionTogglePlan {
  if (currentEnabled === nextEnabled) return { action: 'none', needsConfirm: false }
  if (nextEnabled) return { action: 'enable', needsConfirm: false }
  return { action: 'confirm_disable', needsConfirm: true }
}

export const REDACTION_OFF_RISK_MESSAGE =
  '关闭后，邮件原文、摘要、附件可提取文本与搜索查询将不做脱敏直接发送给你配置的模型服务方，本地邮件不会被修改。'

export function thinkingSettingPayload(
  value: boolean | AiThinkingDepth,
  kind: 'enabled' | 'depth',
): { key: AiSettingKey; value: boolean | AiThinkingDepth } {
  return kind === 'enabled'
    ? { key: 'thinkingGlobalEnabled', value: Boolean(value) }
    : { key: 'thinkingGlobalDepth', value: value as AiThinkingDepth }
}
