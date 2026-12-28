export type ThinkingDepth = 'shallow' | 'medium' | 'deep'

export type SupportsThinking = 'yes' | 'no' | 'unknown'

export type ThinkingProfileId = 'openai' | 'qwen' | 'deepseek' | 'generic'

export const THINKING_DEPTHS: ThinkingDepth[] = ['shallow', 'medium', 'deep']

export const THINKING_BUDGETS: Record<ThinkingDepth, number> = {
  shallow: 512,
  medium: 2048,
  deep: 8192,
}

export const THINKING_DISABLED_MESSAGE = '当前模型不支持思考模式，已降级为普通输出'

export const DEFAULT_THINKING_PROMPT_HINT =
  '在回答前先进行简短的内部分析，但不要在最终输出中暴露推理过程。'

export interface ThinkingProfile {
  id: ThinkingProfileId
  label: string
  mapped: boolean
  emitsReasoning: boolean
  reasoningFields: string[]
  enabledParam?: { name: string; value: unknown }
  budgetParam?: string
  effortParam?: string
  effortByDepth?: Record<ThinkingDepth, string>
  modelSwitch?: { from: string; to: string; when: 'enabled' | 'disabled' }
  promptHint?: string
}

const PROFILES: Record<ThinkingProfileId, ThinkingProfile> = {
  openai: {
    id: 'openai',
    label: 'OpenAI 推理参数',
    mapped: true,
    emitsReasoning: true,
    reasoningFields: ['reasoning_content', 'reasoning'],
    effortParam: 'reasoning_effort',
    effortByDepth: { shallow: 'low', medium: 'medium', deep: 'high' },
  },
  qwen: {
    id: 'qwen',
    label: '通义千问 enable_thinking + thinking_budget',
    mapped: true,
    emitsReasoning: true,
    reasoningFields: ['reasoning_content', 'reasoning'],
    enabledParam: { name: 'enable_thinking', value: true },
    budgetParam: 'thinking_budget',
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek 推理模型切换',
    mapped: true,
    emitsReasoning: true,
    reasoningFields: ['reasoning_content', 'reasoning'],
    modelSwitch: { from: 'deepseek-reasoner', to: 'deepseek-chat', when: 'disabled' },
  },
  generic: {
    id: 'generic',
    label: '通用提示约束',
    mapped: false,
    emitsReasoning: false,
    reasoningFields: ['reasoning_content', 'reasoning'],
    promptHint: DEFAULT_THINKING_PROMPT_HINT,
  },
}

export interface ThinkingProviderInfo {
  id?: string
  name?: string
  providerName?: string
  baseUrl?: string
  profileId?: ThinkingProfileId
  supportsThinking?: SupportsThinking
  thinkingProfile?: Partial<ThinkingProfile>
}

export interface ThinkingRouteSettings {
  enabled?: boolean | null
  depth?: ThinkingDepth | null
}

export interface ThinkingGlobalSettings {
  enabled?: boolean
  depth?: ThinkingDepth
}

export interface ThinkingRequestOverride {
  enabled?: boolean
  depth?: ThinkingDepth
}

export interface ResolvedThinkingSettings {
  enabled: boolean
  depth: ThinkingDepth
  profile: ThinkingProfile
  mapped: boolean
  params: Record<string, unknown>
  reasoningFields: string[]
  model: string
  thinkingDegraded: boolean
  notice?: string
  promptHint?: string
}

export function getThinkingProfile(id: ThinkingProfileId): ThinkingProfile {
  return PROFILES[id]
}

export function selectThinkingProfile(input: {
  profileId?: ThinkingProfileId
  providerName?: string
  baseUrl?: string
  model?: string
}): ThinkingProfile {
  if (input.profileId) return PROFILES[input.profileId]
  const haystack = `${input.providerName ?? ''} ${input.baseUrl ?? ''} ${input.model ?? ''}`.toLowerCase()
  if (haystack.includes('deepseek')) return PROFILES.deepseek
  if (haystack.includes('qwen') || haystack.includes('dashscope') || haystack.includes('通义')) {
    return PROFILES.qwen
  }
  if (haystack.includes('openai') || haystack.includes('azure')) return PROFILES.openai
  return PROFILES.generic
}

export function buildThinkingParams(profile: ThinkingProfile, depth: ThinkingDepth): Record<string, unknown> {
  if (!profile.mapped) return {}
  const params: Record<string, unknown> = {}
  if (profile.enabledParam) params[profile.enabledParam.name] = profile.enabledParam.value
  if (profile.budgetParam) params[profile.budgetParam] = THINKING_BUDGETS[depth]
  if (profile.effortParam && profile.effortByDepth) params[profile.effortParam] = profile.effortByDepth[depth]
  return params
}

export function resolveThinkingSettings(input: {
  provider?: ThinkingProviderInfo
  model: string
  request?: ThinkingRequestOverride
  route?: ThinkingRouteSettings
  global?: ThinkingGlobalSettings
}): ResolvedThinkingSettings {
  const { provider, request, route, global } = input
  let enabled = request?.enabled ?? route?.enabled ?? global?.enabled ?? false
  const depth = request?.depth ?? route?.depth ?? global?.depth ?? 'medium'
  const profile = selectThinkingProfile({
    profileId: provider?.profileId,
    providerName: provider?.name ?? provider?.providerName,
    baseUrl: provider?.baseUrl,
    model: input.model,
  })
  let model = input.model
  let thinkingDegraded = false
  let notice: string | undefined

  if (provider?.supportsThinking === 'no' && enabled) {
    enabled = false
    thinkingDegraded = true
    notice = THINKING_DISABLED_MESSAGE
  }

  if (provider?.supportsThinking === 'yes' && !enabled && profile.id === 'deepseek' && model.includes('reasoner')) {
    model = profile.modelSwitch?.to ?? model
  }
  if (enabled && profile.id === 'deepseek' && profile.modelSwitch && model === profile.modelSwitch.to) {
    model = profile.modelSwitch.from
  }

  const params = enabled ? buildThinkingParams(profile, depth) : {}
  const promptHint = enabled && !profile.mapped ? profile.promptHint ?? DEFAULT_THINKING_PROMPT_HINT : undefined
  return {
    enabled,
    depth,
    profile,
    mapped: profile.mapped,
    params,
    reasoningFields: profile.reasoningFields,
    model,
    thinkingDegraded,
    notice,
    promptHint,
  }
}

export function extractReasoningDelta(
  delta: Record<string, unknown>,
  profile?: Pick<ThinkingProfile, 'reasoningFields'>
): string {
  const fields = profile?.reasoningFields ?? ['reasoning_content', 'reasoning']
  for (const field of fields) {
    const value = delta[field]
    if (typeof value === 'string' && value) return value
  }
  return ''
}

export interface ThinkingProbeResult {
  ok: boolean
  status?: number
  reasoning?: string
  text?: string
  durationMs?: number
  error?: string
}

export interface ThinkingProbeOutput {
  supportsThinking: SupportsThinking
  result: ThinkingProbeResult
}

export async function probeThinkingCapability(
  provider: ThinkingProviderInfo,
  model: string,
  probe: (input: {
    model: string
    profile: ThinkingProfile
    params: Record<string, unknown>
    promptHint?: string
  }) => Promise<ThinkingProbeResult>
): Promise<ThinkingProbeOutput> {
  const profile = selectThinkingProfile({
    profileId: provider.profileId,
    providerName: provider.name ?? provider.providerName,
    baseUrl: provider.baseUrl,
    model,
  })
  const startedAt = Date.now()
  try {
    const params = buildThinkingParams(profile, 'shallow')
    const result = await probe({
      model,
      profile,
      params,
      promptHint: profile.mapped ? undefined : profile.promptHint,
    })
    const durationMs = result.durationMs ?? Date.now() - startedAt
    const enriched = { ...result, durationMs }
    if (result.ok) {
      const hasReasoning = Boolean(result.reasoning && result.reasoning.trim().length > 0)
      return { supportsThinking: hasReasoning ? 'yes' : 'unknown', result: enriched }
    }
    if (result.status === 400) return { supportsThinking: 'no', result: enriched }
    return { supportsThinking: 'unknown', result: enriched }
  } catch (error) {
    return {
      supportsThinking: 'unknown',
      result: {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        durationMs: Date.now() - startedAt,
      },
    }
  }
}

export function suggestThinkingCapability(modelName: string): SupportsThinking {
  const normalized = modelName.toLowerCase()
  if (/(reasoner|thinking|o1|o3|o4|r1)/.test(normalized)) return 'yes'
  return 'unknown'
}
