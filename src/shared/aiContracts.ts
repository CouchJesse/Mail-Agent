export const AI_TASK_TYPES = ['agent_chat', 'summary_label', 'draft_polish', 'aggregate_report'] as const
export type AiTaskType = (typeof AI_TASK_TYPES)[number]

export type AiThinkingDepth = 'shallow' | 'medium' | 'deep'
export type AiSupportsThinking = 'yes' | 'no' | 'unknown'
export type AiThinkingProfileId = 'openai' | 'qwen' | 'deepseek' | 'generic'

export type AiConnectionCategory =
  | 'ok'
  | 'auth'
  | 'not_found'
  | 'rate_limit'
  | 'quota'
  | 'bad_request'
  | 'blocked'
  | 'network'
  | 'timeout'
  | 'server'

export interface AiThinkingProbeSummary {
  supportsThinking: AiSupportsThinking
  detail?: string
}

export interface AiThinkingProfileConfig {
  profileId?: AiThinkingProfileId
  probe?: AiThinkingProbeSummary
  [key: string]: unknown
}

export interface AiTestConnectionResult {
  ok: boolean
  category: AiConnectionCategory
  message: string
  suggestion?: string
  latencyMs: number
  httpStatus?: number
  via?: 'models' | 'chat'
  modelCount?: number
  supportsThinking?: AiSupportsThinking
  probe?: AiThinkingProbeSummary
}

export interface AiProviderDto {
  id: string
  name: string
  baseUrl: string
  keyLast4: string | null
  hasKey: boolean
  models: string[]
  defaultModel: string | null
  enabled: boolean
  isDefault: boolean
  inputPricePerM: number | null
  outputPricePerM: number | null
  supportsThinking: AiSupportsThinking
  thinkingProfile: AiThinkingProfileConfig
  allowLocalGateway: boolean
  verified: boolean
  lastTestAt: number | null
  lastTestResult: AiTestConnectionResult | null
  createdAt: number
  updatedAt: number
}

export interface SaveAiProviderInput {
  id?: string
  name: string
  baseUrl: string
  apiKey?: string
  models?: string[]
  defaultModel?: string | null
  enabled?: boolean
  isDefault?: boolean
  inputPricePerM?: number | null
  outputPricePerM?: number | null
  supportsThinking?: AiSupportsThinking
  thinkingProfile?: AiThinkingProfileConfig
  allowLocalGateway?: boolean
}

export interface AiTestConnectionInput {
  providerId?: string
  baseUrl?: string
  apiKey?: string
  model?: string
  probeThinking?: boolean
  timeoutMs?: number
  allowLocalGateway?: boolean
}

export interface AiListModelsInput {
  providerId?: string
  baseUrl?: string
  apiKey?: string
  model?: string
  timeoutMs?: number
  allowLocalGateway?: boolean
}

export interface AiListModelsResult {
  models: string[]
  source: 'api' | 'manual'
  fallback: boolean
  category: AiConnectionCategory
  message: string
}

export interface AiTaskResolvedDto {
  providerId: string | null
  providerName: string | null
  model: string | null
  thinkingEnabled: boolean
  thinkingDepth: AiThinkingDepth
  warning: string | null
  modelAvailable: boolean
}

export interface AiTaskRouteDto {
  taskType: AiTaskType
  label: string
  description: string
  providerId: string | null
  model: string | null
  thinkingEnabled: boolean | null
  thinkingDepth: AiThinkingDepth | null
  resolved: AiTaskResolvedDto
}

export interface AiGlobalThinkingDto {
  thinkingEnabled: boolean
  thinkingDepth: AiThinkingDepth
}

export interface AiTaskRoutesResponse {
  routes: AiTaskRouteDto[]
  global: AiGlobalThinkingDto
  defaultProviderId: string | null
}

export interface SetAiTaskRouteInput {
  taskType: AiTaskType
  providerId?: string | null
  model?: string | null
  thinkingEnabled?: boolean | null
  thinkingDepth?: AiThinkingDepth | null
}

export interface AiSettingsDto {
  thinkingGlobalEnabled: boolean
  thinkingGlobalDepth: AiThinkingDepth
  redactionEnabled: boolean
  redactionAttachmentsOnly: boolean
  attachmentAnalysis: boolean
  autoLabelEnabled: boolean
  correctionEnabled: boolean
  privacyAcceptedAt: number | null
  privacyNoticeVersion: string | null
  redactionDisabledAt: number | null
}

export type AiSettingKey =
  | 'thinkingGlobalEnabled'
  | 'thinkingGlobalDepth'
  | 'redactionEnabled'
  | 'redactionAttachmentsOnly'
  | 'attachmentAnalysis'
  | 'autoLabelEnabled'
  | 'correctionEnabled'
  | 'privacyAccepted'

export interface AiAvailabilityDto {
  configured: boolean
  providerId?: string
  providerName?: string
  model?: string
}

export type AiUsagePeriod = 'today' | '7d' | 'month'

export interface AiUsageTotals {
  calls: number
  successCalls: number
  failedCalls: number
  cancelledCalls: number
  tokensIn: number
  tokensOut: number
  reasoningTokens: number
  totalTokens: number
  costEstimate: number | null
}

export interface AiUsageGroup extends AiUsageTotals {
  key: string
  label: string
}

export interface AiUsageDay {
  date: string
  calls: number
  tokensIn: number
  tokensOut: number
  costEstimate: number | null
}

export interface AiUsageSummary {
  period: AiUsagePeriod
  from: number
  to: number
  totals: AiUsageTotals
  byProvider: AiUsageGroup[]
  byModel: AiUsageGroup[]
  byTask: AiUsageGroup[]
  byDay: AiUsageDay[]
}

export interface AiUsageExportResult {
  csv: string
  filename: string
  count: number
}
