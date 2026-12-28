import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import type { VaultService } from '../../security/vault'
import type {
  AiAvailabilityDto,
  AiConnectionCategory,
  AiListModelsInput,
  AiListModelsResult,
  AiProviderDto,
  AiSettingKey,
  AiSettingsDto,
  AiSupportsThinking,
  AiTaskResolvedDto,
  AiTaskRouteDto,
  AiTaskRoutesResponse,
  AiTaskType,
  AiTestConnectionInput,
  AiTestConnectionResult,
  AiThinkingDepth,
  AiThinkingProfileConfig,
  AiThinkingProfileId,
  SaveAiProviderInput,
  SetAiTaskRouteInput,
} from '../../../shared/aiContracts'
import { AI_PRIVACY_NOTICE_VERSION, isAiPrivacyAccepted } from '../../../shared/aiPrivacy'
import { AIGateway, AiError } from './gateway'
import { createGuardedAiFetch, findOutboundPolicyError, isExplicitLocalHost } from './outboundPolicy'
import type { UsageService } from './usageService'
import {
  probeThinkingCapability,
  resolveThinkingSettings,
  THINKING_DEPTHS,
  type ResolvedThinkingSettings,
  type ThinkingDepth,
  type ThinkingProviderInfo,
} from './thinkingProfiles'

export const TASK_TYPES: AiTaskType[] = ['agent_chat', 'summary_label', 'draft_polish', 'aggregate_report']

export const TASK_TYPE_META: Record<AiTaskType, { label: string; description: string }> = {
  agent_chat: { label: '对话与工具', description: 'Agent 对话、工具调用与语义搜索意图解析' },
  summary_label: { label: '摘要与标签', description: '单封/会话摘要、关键信息提取与 AI 自动标签' },
  draft_polish: { label: '起草与润色', description: '回复草稿、从零生成邮件与润色改写翻译' },
  aggregate_report: { label: '聚合报告', description: '时间线/发件人/事件聚合、日报周报与事件报告' },
}

const THINKING_PROFILE_IDS: AiThinkingProfileId[] = ['openai', 'qwen', 'deepseek', 'generic']
const SUPPORTS_THINKING_VALUES: AiSupportsThinking[] = ['yes', 'no', 'unknown']
const DEFAULT_TEST_TIMEOUT_MS = 10_000

export type ProviderServiceErrorCode =
  | 'validation'
  | 'not_found'
  | 'vault_unavailable'
  | 'no_provider'
  | 'privacy_required'

export class ProviderServiceError extends Error {
  readonly code: ProviderServiceErrorCode

  constructor(code: ProviderServiceErrorCode, message: string) {
    super(message)
    this.name = 'ProviderServiceError'
    this.code = code
  }
}

function validationError(message: string): ProviderServiceError {
  return new ProviderServiceError('validation', message)
}

interface ProviderRow {
  id: string
  name: string
  base_url: string
  secret_ref: string | null
  key_last4: string | null
  models_json: string
  default_model: string | null
  enabled: number
  is_default: number
  input_price_per_m: number | null
  output_price_per_m: number | null
  supports_thinking: string
  thinking_profile_json: string
  allow_local_gateway: number
  verified: number
  last_test_at: number | null
  last_test_result: string | null
  created_at: number
  updated_at: number
}

interface TaskRouteRow {
  task_type: string
  provider_id: string | null
  model: string | null
  thinking_enabled: number | null
  thinking_depth: string | null
  updated_at: number
}

type HttpOutcome =
  | { ok: true; status: number; text: string }
  | { ok: false; kind: 'timeout' | 'network' | 'policy'; message: string }

export interface ProviderServiceOptions {
  vault?: VaultService
  now?: () => number
  gateway?: AIGateway
  usage?: UsageService
  fetchImpl?: typeof fetch
  testTimeoutMs?: number
  // 生产装配开启：隐私说明版本变化后，旧的确认不能继续调用或配置 AI。
  privacyEnforced?: boolean
}

export interface ResolveChatTargetInput {
  taskType: AiTaskType
  providerId?: string
  model?: string
  thinking?: { enabled?: boolean; depth?: AiThinkingDepth }
}

export interface ResolvedChatTarget {
  providerId: string
  providerName: string
  baseUrl: string
  allowLocalGateway: boolean
  apiKey: string
  model: string
  thinking: ResolvedThinkingSettings
  fallbackToDefault: boolean
  warning?: string
}

function parseStringArray(json: string | null | undefined): string[] {
  if (!json) return []
  try {
    const parsed = JSON.parse(json) as unknown
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

function parseObject(json: string | null | undefined): Record<string, unknown> {
  if (!json) return {}
  try {
    const parsed = JSON.parse(json) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function parseThinkingProfile(json: string | null | undefined): AiThinkingProfileConfig {
  const record = parseObject(json)
  const profileId = record.profileId
  if (typeof profileId !== 'string' || !THINKING_PROFILE_IDS.includes(profileId as AiThinkingProfileId)) {
    const { profileId: _dropped, ...rest } = record
    void _dropped
    return rest as AiThinkingProfileConfig
  }
  return record as AiThinkingProfileConfig
}

function parseLastTestResult(json: string | null | undefined): AiTestConnectionResult | null {
  if (!json) return null
  try {
    const parsed = JSON.parse(json) as unknown
    return parsed && typeof parsed === 'object' ? (parsed as AiTestConnectionResult) : null
  } catch {
    return null
  }
}

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  return host === 'localhost' || host === '127.0.0.1' || host === '::1'
}

function originOf(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).origin
  } catch {
    return null
  }
}

function normalizeBaseUrl(raw: string, allowLocalGateway = false): string {
  const trimmed = raw.trim()
  if (!/^https?:\/\//i.test(trimmed)) {
    throw validationError('Base URL 必须以 http:// 或 https:// 开头')
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
    if (!parsed.host) throw new Error('missing host')
  } catch {
    throw validationError('Base URL 格式不合法')
  }
  if (parsed.username || parsed.password) {
    throw validationError('Base URL 不能包含用户名或密码')
  }
  if (!allowLocalGateway && isExplicitLocalHost(parsed.hostname)) {
    throw validationError(
      'Base URL 指向本机或私网地址；如确需使用本地/局域网网关，请开启「允许访问本机/私网地址」',
    )
  }
  if (parsed.protocol === 'http:' && !isLoopbackHost(parsed.hostname)) {
    throw validationError('Base URL 必须使用 HTTPS（仅本机回环地址允许 HTTP）')
  }
  return trimmed.replace(/\/+$/, '')
}

function classifyStatus(
  status: number,
  context: 'models' | 'chat',
): { category: AiConnectionCategory; message: string; suggestion?: string } {
  if (status === 401 || status === 403) {
    return {
      category: 'auth',
      message: 'API Key 无效或无权限',
      suggestion: '请检查 API Key 是否正确并具有访问权限',
    }
  }
  if (status === 402) {
    return { category: 'quota', message: '账户额度不足', suggestion: '请检查服务商账户余额或配额' }
  }
  if (status === 404) {
    return {
      category: 'not_found',
      message: context === 'chat' ? '模型不存在或地址路径错误' : '地址或接口路径错误',
      suggestion: '请检查 Base URL 与模型名是否正确',
    }
  }
  if (status === 429) {
    return {
      category: 'rate_limit',
      message: '请求被限流或额度不足',
      suggestion: '请稍后重试或检查账户额度',
    }
  }
  if (status === 400) {
    return {
      category: 'bad_request',
      message: '请求参数或模型名错误',
      suggestion: '请检查模型名与服务商接口是否兼容',
    }
  }
  if (status >= 500) {
    return { category: 'server', message: `服务端错误（HTTP ${status}）`, suggestion: '请稍后重试或检查服务状态' }
  }
  return { category: 'server', message: `请求失败（HTTP ${status}）` }
}

function parseModelIds(text: string): string[] {
  try {
    const parsed = JSON.parse(text) as unknown
    const data =
      parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).data)
        ? ((parsed as Record<string, unknown>).data as unknown[])
        : []
    const models: string[] = []
    for (const item of data) {
      if (!item || typeof item !== 'object') continue
      const id = (item as Record<string, unknown>).id
      if (typeof id !== 'string') continue
      const trimmed = id.trim()
      if (trimmed && !models.includes(trimmed)) models.push(trimmed)
    }
    return models
  } catch {
    return []
  }
}

export class ProviderService {
  private readonly vault?: VaultService
  private readonly now: () => number
  readonly gateway: AIGateway
  readonly usage?: UsageService
  private readonly fetchImpl?: typeof fetch
  private readonly testTimeoutMs: number
  private readonly privacyEnforced: boolean

  constructor(private readonly db: Database.Database, options: ProviderServiceOptions = {}) {
    this.vault = options.vault
    this.now = options.now ?? Date.now
    this.privacyEnforced = options.privacyEnforced === true
    const usage = options.usage
    this.usage = usage
    this.gateway =
      options.gateway ??
      new AIGateway(
        {
          ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
          ...(usage
            ? {
              onUsage: (event) => {
                usage.recordGatewayUsage(event)
              },
            }
            : {}),
        },
      )
    this.fetchImpl = options.fetchImpl
    this.testTimeoutMs = options.testTimeoutMs ?? DEFAULT_TEST_TIMEOUT_MS
  }

  listProviders(): AiProviderDto[] {
    const rows = this.db
      .prepare('SELECT * FROM ai_providers ORDER BY is_default DESC, created_at ASC, id ASC')
      .all() as ProviderRow[]
    return rows.map((row) => this.toDto(row))
  }

  saveProvider(input: SaveAiProviderInput): AiProviderDto {
    this.assertPrivacyAccepted()
    const name = String(input?.name ?? '').trim()
    if (name.length < 1 || name.length > 30) throw validationError('配置名称需为 1–30 个字符')

    const existing = input.id ? this.getRow(input.id) : undefined
    if (input.id && !existing) throw new ProviderServiceError('not_found', '配置不存在')
    const allowLocalGateway = input.allowLocalGateway ?? (existing?.allow_local_gateway === 1)
    const baseUrl = normalizeBaseUrl(String(input?.baseUrl ?? ''), allowLocalGateway)

    const duplicate = this.db
      .prepare('SELECT id, name FROM ai_providers WHERE id != ?')
      .all(existing?.id ?? '') as Array<{ id: string; name: string }>
    if (duplicate.some((row) => row.name.toLowerCase() === name.toLowerCase())) {
      throw validationError(`配置名称「${name}」已存在`)
    }

    const keyInput = typeof input.apiKey === 'string' ? input.apiKey.trim() : ''
    if (
      existing?.secret_ref &&
      originOf(existing.base_url) !== originOf(baseUrl) &&
      !keyInput
    ) {
      throw validationError('修改 Base URL 后需重新输入 API Key，不能复用已保存的密钥')
    }
    let secretRef = existing?.secret_ref ?? null
    let keyLast4 = existing?.key_last4 ?? null
    let keyChanged = false
    if (keyInput) {
      if (keyInput.length > 512) throw validationError('API Key 需为 1–512 个字符')
      if (!this.vault) {
        throw new ProviderServiceError('vault_unavailable', '系统凭据保护不可用，无法保存 API Key')
      }
      try {
        if (secretRef) this.vault.replace(secretRef, keyInput)
        else secretRef = this.vault.store(keyInput)
      } catch (error) {
        throw new ProviderServiceError(
          'vault_unavailable',
          error instanceof Error ? error.message : '系统凭据保护不可用，无法保存 API Key',
        )
      }
      keyLast4 = keyInput.slice(-4)
      keyChanged = true
    } else if (!existing) {
      throw validationError('API Key 不能为空')
    }

    const rawModels = input.models ?? (existing ? parseStringArray(existing.models_json) : [])
    if (!Array.isArray(rawModels)) throw validationError('模型列表格式不合法')
    const models: string[] = []
    for (const item of rawModels) {
      const model = String(item ?? '').trim()
      if (!model) continue
      if (model.length > 100) throw validationError('模型名需为 1–100 个字符')
      if (!models.includes(model)) models.push(model)
    }

    let defaultModel: string | null =
      input.defaultModel !== undefined ? (input.defaultModel ?? '').trim() || null : existing?.default_model ?? null
    if (defaultModel && defaultModel.length > 100) throw validationError('模型名需为 1–100 个字符')
    if (defaultModel && models.length > 0 && !models.includes(defaultModel)) {
      if (input.defaultModel !== undefined) throw validationError('默认模型必须在模型列表中')
      defaultModel = models[0]
    }
    if (!defaultModel && models.length > 0) defaultModel = models[0]

    const price = (value: number | null | undefined, fallback: number | null | undefined, label: string): number | null => {
      if (value === undefined) return fallback ?? null
      if (value === null) return null
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 9999) {
        throw validationError(`${label}需为 0–9999 的数字`)
      }
      return value
    }
    const inputPricePerM = price(input.inputPricePerM, existing?.input_price_per_m, '输入单价')
    const outputPricePerM = price(input.outputPricePerM, existing?.output_price_per_m, '输出单价')

    const supportsThinking: AiSupportsThinking =
      input.supportsThinking ??
      (existing && SUPPORTS_THINKING_VALUES.includes(existing.supports_thinking as AiSupportsThinking)
        ? (existing.supports_thinking as AiSupportsThinking)
        : 'unknown')
    if (!SUPPORTS_THINKING_VALUES.includes(supportsThinking)) throw validationError('思考能力取值不合法')

    const thinkingProfile: AiThinkingProfileConfig =
      input.thinkingProfile ?? parseThinkingProfile(existing?.thinking_profile_json)

    let enabled = input.enabled ?? (existing ? existing.enabled === 1 : true)
    const isDefault =
      input.isDefault === true ? true : existing ? existing.is_default === 1 : false
    if (existing && existing.is_default === 1 && !enabled) {
      throw validationError('默认配置不可停用，请先将其他配置设为默认')
    }
    if (!existing && enabled) {
      const count = (this.db.prepare('SELECT COUNT(*) AS c FROM ai_providers').get() as { c: number }).c
      if (count === 0) enabled = true
    }
    let finalIsDefault = isDefault
    if (!existing) {
      const count = (this.db.prepare('SELECT COUNT(*) AS c FROM ai_providers').get() as { c: number }).c
      if (count === 0 && enabled) finalIsDefault = true
    }
    if (finalIsDefault) enabled = true

    const timestamp = this.now()
    const configChanged = Boolean(
      existing &&
        (existing.base_url !== baseUrl ||
          keyChanged ||
          (existing.allow_local_gateway === 1) !== allowLocalGateway),
    )
    const verified = configChanged ? 0 : existing?.verified ?? 0
    const lastTestAt = configChanged ? null : existing?.last_test_at ?? null
    const lastTestResult = configChanged ? null : existing?.last_test_result ?? null
    const id = existing?.id ?? randomUUID()
    const values = {
      id,
      name,
      baseUrl,
      secretRef,
      keyLast4,
      modelsJson: JSON.stringify(models),
      defaultModel,
      enabled: enabled ? 1 : 0,
      isDefault: finalIsDefault ? 1 : 0,
      inputPricePerM,
      outputPricePerM,
      supportsThinking,
      thinkingProfileJson: JSON.stringify(thinkingProfile),
      allowLocalGateway: allowLocalGateway ? 1 : 0,
      verified,
      lastTestAt,
      lastTestResult,
      createdAt: existing?.created_at ?? timestamp,
      updatedAt: timestamp,
    }

    this.db.transaction(() => {
      if (finalIsDefault && existing?.is_default !== 1) {
        this.db.prepare('UPDATE ai_providers SET is_default = 0 WHERE id != ?').run(id)
      }
      if (existing) {
        this.db
          .prepare(
            `UPDATE ai_providers SET name=@name, base_url=@baseUrl, secret_ref=@secretRef, key_last4=@keyLast4,
                models_json=@modelsJson, default_model=@defaultModel, enabled=@enabled, is_default=@isDefault,
                input_price_per_m=@inputPricePerM, output_price_per_m=@outputPricePerM,
                supports_thinking=@supportsThinking, thinking_profile_json=@thinkingProfileJson,
                allow_local_gateway=@allowLocalGateway,
                verified=@verified, last_test_at=@lastTestAt, last_test_result=@lastTestResult, updated_at=@updatedAt
              WHERE id=@id`,
          )
          .run(values)
      } else {
        this.db
          .prepare(
            `INSERT INTO ai_providers(id, name, base_url, secret_ref, key_last4, models_json, default_model,
                enabled, is_default, input_price_per_m, output_price_per_m, supports_thinking,
                thinking_profile_json, allow_local_gateway, verified, last_test_at, last_test_result, created_at, updated_at)
              VALUES (@id, @name, @baseUrl, @secretRef, @keyLast4, @modelsJson, @defaultModel,
                @enabled, @isDefault, @inputPricePerM, @outputPricePerM, @supportsThinking,
                @thinkingProfileJson, @allowLocalGateway, @verified, @lastTestAt, @lastTestResult, @createdAt, @updatedAt)`,
          )
          .run(values)
      }
    })()

    return this.toDto(this.getRow(id)!)
  }

  deleteProvider(id: string): { deletedId: string; revertedRoutes: AiTaskType[] } {
    const row = this.getRow(id)
    if (!row) throw new ProviderServiceError('not_found', '配置不存在')
    if (row.is_default === 1) throw validationError('默认配置不可删除，请先指定新的默认配置')

    const reverted = this.db.prepare('SELECT task_type FROM task_routes WHERE provider_id = ?').all(id) as Array<{
      task_type: string
    }>
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM task_routes WHERE provider_id = ?').run(id)
      this.db.prepare('DELETE FROM ai_providers WHERE id = ?').run(id)
    })()
    if (row.secret_ref && this.vault) this.vault.remove(row.secret_ref)
    return {
      deletedId: id,
      revertedRoutes: reverted.map((item) => item.task_type).filter((item): item is AiTaskType => TASK_TYPES.includes(item as AiTaskType)),
    }
  }

  async testProviderConnection(input: AiTestConnectionInput): Promise<AiTestConnectionResult> {
    this.assertPrivacyAccepted()
    const providerRow = input.providerId ? this.getRow(input.providerId) : undefined
    if (input.providerId && !providerRow) throw new ProviderServiceError('not_found', '配置不存在')
    const allowLocalGateway = input.allowLocalGateway ?? (providerRow?.allow_local_gateway === 1)
    const baseUrl = normalizeBaseUrl(input.baseUrl ?? providerRow?.base_url ?? '', allowLocalGateway)
    const apiKey = this.resolveRequestApiKey(input.apiKey, providerRow, baseUrl)
    const models = providerRow ? parseStringArray(providerRow.models_json) : []
    const model = (input.model ?? providerRow?.default_model ?? models[0] ?? '').trim()
    const timeoutMs = input.timeoutMs ?? this.testTimeoutMs

    const started = Date.now()
    const headers: Record<string, string> = { accept: 'application/json' }
    if (apiKey) headers.authorization = `Bearer ${apiKey}`

    let result: AiTestConnectionResult
    const modelsOutcome = await this.httpRequest(
      `${baseUrl}/models`,
      { method: 'GET', headers },
      timeoutMs,
      allowLocalGateway,
    )
    if (!modelsOutcome.ok) {
      result = this.failureFromOutcome(modelsOutcome, 'models', started)
    } else if (modelsOutcome.status >= 200 && modelsOutcome.status < 300) {
      const ids = parseModelIds(modelsOutcome.text)
      result = {
        ok: true,
        category: 'ok',
        message: '连接成功',
        latencyMs: Date.now() - started,
        httpStatus: modelsOutcome.status,
        via: 'models',
        modelCount: ids.length,
      }
    } else if (modelsOutcome.status === 404 || modelsOutcome.status === 405) {
      // 服务商不支持 /models 时回退最小对话请求
      const chatOutcome = await this.httpRequest(
        `${baseUrl}/chat/completions`,
        {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({
            model: model || 'gpt-4o-mini',
            messages: [{ role: 'user', content: 'ping' }],
            max_tokens: 1,
            stream: false,
          }),
        },
        timeoutMs,
        allowLocalGateway,
      )
      if (!chatOutcome.ok) {
        result = this.failureFromOutcome(chatOutcome, 'chat', started)
      } else if (chatOutcome.status >= 200 && chatOutcome.status < 300) {
        result = {
          ok: true,
          category: 'ok',
          message: '连接成功（服务商不支持 /models，已用最小对话请求验证）',
          latencyMs: Date.now() - started,
          httpStatus: chatOutcome.status,
          via: 'chat',
        }
      } else {
        const info = classifyStatus(chatOutcome.status, 'chat')
        result = {
          ok: false,
          category: info.category,
          message: info.message,
          suggestion: info.suggestion,
          latencyMs: Date.now() - started,
          httpStatus: chatOutcome.status,
          via: 'chat',
        }
      }
    } else {
      const info = classifyStatus(modelsOutcome.status, 'models')
      result = {
        ok: false,
        category: info.category,
        message: info.message,
        suggestion: info.suggestion,
        latencyMs: Date.now() - started,
        httpStatus: modelsOutcome.status,
        via: 'models',
      }
    }

    if (providerRow) {
      const probeModel = model || providerRow.default_model || models[0] || ''
      if (input.probeThinking && result.ok && probeModel) {
        const profile = parseThinkingProfile(providerRow.thinking_profile_json)
        const providerInfo: ThinkingProviderInfo = {
          id: providerRow.id,
          name: providerRow.name,
          baseUrl,
          supportsThinking: this.normalizeSupportsThinking(providerRow.supports_thinking),
          ...(profile.profileId ? { profileId: profile.profileId } : {}),
        }
        const probe = await probeThinkingCapability(providerInfo, probeModel, async ({ model: probeModelName, params, promptHint }) => {
          try {
            const response = await this.gateway.run({
              baseUrl,
              allowLocalGateway,
              apiKey,
              model: probeModelName,
              messages: [{ role: 'user', content: '请用一句话说明你的思考过程。' }],
              maxRetries: 0,
              extraBody: { max_tokens: 256 },
              ...(Object.keys(params).length > 0 ? { thinkingParams: params } : {}),
              ...(promptHint ? { thinkingPromptHint: promptHint } : {}),
              timeouts: { connectMs: timeoutMs, firstTokenMs: timeoutMs, totalMs: timeoutMs + 5000 },
            })
            return { ok: true, status: response.httpStatus, reasoning: response.reasoning, text: response.text }
          } catch (error) {
            if (error instanceof AiError) {
              return { ok: false, status: error.status, error: error.message }
            }
            throw error
          }
        })
        result.supportsThinking = probe.supportsThinking
        result.probe = {
          supportsThinking: probe.supportsThinking,
          detail: probe.result.error ?? probe.result.text ?? probe.result.reasoning,
        }
      }
      if (result.supportsThinking === undefined) {
        result.supportsThinking = this.normalizeSupportsThinking(providerRow.supports_thinking)
      }
      const nextSupports =
        result.probe && result.probe.supportsThinking !== 'unknown'
          ? result.probe.supportsThinking
          : this.normalizeSupportsThinking(providerRow.supports_thinking)
      const nextProfile: AiThinkingProfileConfig = {
        ...parseThinkingProfile(providerRow.thinking_profile_json),
        ...(result.probe ? { probe: result.probe } : {}),
      }
      const timestamp = this.now()
      this.db
        .prepare(
          `UPDATE ai_providers SET verified = ?, supports_thinking = ?, thinking_profile_json = ?,
              last_test_at = ?, last_test_result = ?, updated_at = ? WHERE id = ?`,
        )
        .run(
          result.ok ? 1 : 0,
          nextSupports,
          JSON.stringify(nextProfile),
          timestamp,
          JSON.stringify(result),
          timestamp,
          providerRow.id,
        )
    }

    return result
  }

  async listProviderModels(input: AiListModelsInput): Promise<AiListModelsResult> {
    this.assertPrivacyAccepted()
    const providerRow = input.providerId ? this.getRow(input.providerId) : undefined
    if (input.providerId && !providerRow) throw new ProviderServiceError('not_found', '配置不存在')
    const allowLocalGateway = input.allowLocalGateway ?? (providerRow?.allow_local_gateway === 1)
    const baseUrl = normalizeBaseUrl(input.baseUrl ?? providerRow?.base_url ?? '', allowLocalGateway)
    const apiKey = this.resolveRequestApiKey(input.apiKey, providerRow, baseUrl)
    const existingModels = providerRow ? parseStringArray(providerRow.models_json) : []
    const model = (input.model ?? providerRow?.default_model ?? existingModels[0] ?? '').trim()

    return this.listModelsInternal(
      baseUrl,
      apiKey,
      model,
      existingModels,
      input.timeoutMs ?? this.testTimeoutMs,
      allowLocalGateway,
    )
  }

  private async listModelsInternal(
    baseUrl: string,
    apiKey: string,
    model: string,
    existingModels: string[],
    timeoutMs: number,
    allowLocalGateway: boolean,
  ): Promise<AiListModelsResult> {
    const started = Date.now()
    const headers: Record<string, string> = { accept: 'application/json' }
    if (apiKey) headers.authorization = `Bearer ${apiKey}`
    const modelsOutcome = await this.httpRequest(`${baseUrl}/models`, { method: 'GET', headers }, timeoutMs, allowLocalGateway)
    if (!modelsOutcome.ok) {
      const failure = this.failureFromOutcome(modelsOutcome, 'models', started)
      return { models: existingModels, source: 'manual', fallback: true, category: failure.category, message: failure.message }
    }
    if (modelsOutcome.status >= 200 && modelsOutcome.status < 300) {
      const models = parseModelIds(modelsOutcome.text)
      if (models.length > 0) {
        return { models, source: 'api', fallback: false, category: 'ok', message: '已获取模型列表' }
      }
      return {
        models: existingModels,
        source: 'manual',
        fallback: true,
        category: 'ok',
        message: '模型列表为空，请手动输入模型名',
      }
    }
    if (modelsOutcome.status === 404 || modelsOutcome.status === 405) {
      const chatOutcome = await this.httpRequest(
        `${baseUrl}/chat/completions`,
        {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({
            model: model || 'gpt-4o-mini',
            messages: [{ role: 'user', content: 'ping' }],
            max_tokens: 1,
            stream: false,
          }),
        },
        timeoutMs,
        allowLocalGateway,
      )
      if (chatOutcome.ok && chatOutcome.status >= 200 && chatOutcome.status < 300) {
        return {
          models: existingModels,
          source: 'manual',
          fallback: true,
          category: 'ok',
          message: '服务商不支持模型列表接口，请手动输入模型名',
        }
      }
      if (!chatOutcome.ok) {
        const failure = this.failureFromOutcome(chatOutcome, 'chat', started)
        return { models: existingModels, source: 'manual', fallback: true, category: failure.category, message: failure.message }
      }
      const info = classifyStatus(chatOutcome.status, 'chat')
      return { models: existingModels, source: 'manual', fallback: true, category: info.category, message: info.message }
    }
    const info = classifyStatus(modelsOutcome.status, 'models')
    return { models: existingModels, source: 'manual', fallback: true, category: info.category, message: info.message }
  }

  getTaskRoutes(): AiTaskRoutesResponse {
    const rows = new Map(
      (this.db.prepare('SELECT * FROM task_routes').all() as TaskRouteRow[]).map((row) => [row.task_type, row]),
    )
    const providers = new Map(
      (this.db.prepare('SELECT * FROM ai_providers').all() as ProviderRow[]).map((row) => [row.id, row]),
    )
    const defaultRow = this.findDefaultRow()
    const global = this.getGlobalThinking()

    const routes = TASK_TYPES.map((taskType): AiTaskRouteDto => {
      const meta = TASK_TYPE_META[taskType]
      const row = rows.get(taskType)
      const boundProviderId = row?.provider_id ?? null
      const boundModel = row?.model ?? null
      let warning: string | null = null
      let selected: ProviderRow | undefined
      if (boundProviderId) {
        const bound = providers.get(boundProviderId)
        if (bound && bound.enabled === 1) {
          selected = bound
        } else {
          warning = '所选配置已停用或已删除，已回退到默认配置'
          selected = defaultRow
        }
      } else {
        selected = defaultRow
      }

      let candidate: string | null = null
      let modelAvailable = true
      const selectedModels = selected ? parseStringArray(selected.models_json) : []
      const useRouteModel = Boolean(selected && boundProviderId && selected.id === boundProviderId)
      if (selected) {
        if (useRouteModel) {
          candidate = boundModel ?? selected.default_model ?? selectedModels[0] ?? null
          if (boundModel && selectedModels.length > 0 && !selectedModels.includes(boundModel)) {
            modelAvailable = false
            warning = warning
              ? `${warning}；绑定的模型不可用`
              : '绑定的模型不在当前配置的模型列表中，执行时会报错'
          }
        } else {
          candidate = selected.default_model ?? selectedModels[0] ?? null
        }
      }
      if (!selected) warning = warning ?? '尚未配置可用的 AI 服务'

      const resolvedThinking = resolveThinkingSettings({
        provider: selected ? this.toThinkingProviderInfo(selected) : undefined,
        model: candidate ?? '',
        route: {
          enabled: row?.thinking_enabled === null || row?.thinking_enabled === undefined ? null : row.thinking_enabled === 1,
          depth: (row?.thinking_depth as ThinkingDepth | null) ?? null,
        },
        global: { enabled: global.thinkingEnabled, depth: global.thinkingDepth },
      })
      if (resolvedThinking.notice) {
        warning = warning ? `${warning}；${resolvedThinking.notice}` : resolvedThinking.notice
      }
      const resolved: AiTaskResolvedDto = {
        providerId: selected?.id ?? null,
        providerName: selected?.name ?? null,
        model: resolvedThinking.model || candidate,
        thinkingEnabled: resolvedThinking.enabled,
        thinkingDepth: resolvedThinking.depth,
        warning,
        modelAvailable,
      }
      return {
        taskType,
        label: meta.label,
        description: meta.description,
        providerId: boundProviderId,
        model: boundModel,
        thinkingEnabled: row?.thinking_enabled === null || row?.thinking_enabled === undefined ? null : row.thinking_enabled === 1,
        thinkingDepth: (row?.thinking_depth as AiThinkingDepth | null) ?? null,
        resolved,
      }
    })

    return {
      routes,
      global,
      defaultProviderId: defaultRow?.id ?? null,
    }
  }

  setTaskRoute(input: SetAiTaskRouteInput): AiTaskRouteDto {
    if (!TASK_TYPES.includes(input.taskType)) throw validationError('任务类型不合法')
    const existing = this.db.prepare('SELECT * FROM task_routes WHERE task_type = ?').get(input.taskType) as
      | TaskRouteRow
      | undefined

    let providerId = existing?.provider_id ?? null
    let model = existing?.model ?? null
    let thinkingEnabled = existing?.thinking_enabled ?? null
    let thinkingDepth = existing?.thinking_depth ?? null

    if (input.providerId !== undefined) {
      if (input.providerId === null) {
        providerId = null
        model = null
      } else {
        const provider = this.getRow(input.providerId)
        if (!provider) throw new ProviderServiceError('not_found', '配置不存在')
        if (provider.enabled !== 1) throw validationError('所选配置已停用，无法绑定到任务路由')
        providerId = provider.id
        const models = parseStringArray(provider.models_json)
        if (input.model !== undefined) {
          model = input.model ? input.model.trim() : null
        }
        if (model) {
          if (model.length > 100) throw validationError('模型名需为 1–100 个字符')
          if (models.length > 0 && !models.includes(model)) {
            throw validationError('模型不在所选配置的模型列表中')
          }
        } else {
          model = provider.default_model ?? models[0] ?? null
        }
      }
    } else if (input.model !== undefined) {
      model = input.model ? input.model.trim() : null
      if (model) {
        if (model.length > 100) throw validationError('模型名需为 1–100 个字符')
        const provider = providerId ? this.getRow(providerId) : this.findDefaultRow()
        const models = provider ? parseStringArray(provider.models_json) : []
        if (models.length > 0 && !models.includes(model)) {
          throw validationError('模型不在所选配置的模型列表中')
        }
      }
    }

    if (input.thinkingEnabled !== undefined) {
      thinkingEnabled = input.thinkingEnabled === null ? null : input.thinkingEnabled ? 1 : 0
    }
    if (input.thinkingDepth !== undefined) {
      if (input.thinkingDepth !== null && !THINKING_DEPTHS.includes(input.thinkingDepth)) {
        throw validationError('思考深度只能为 shallow/medium/deep')
      }
      thinkingDepth = input.thinkingDepth
    }

    this.db
      .prepare(
        `INSERT INTO task_routes(task_type, provider_id, model, thinking_enabled, thinking_depth, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(task_type) DO UPDATE SET provider_id = excluded.provider_id, model = excluded.model,
            thinking_enabled = excluded.thinking_enabled, thinking_depth = excluded.thinking_depth,
            updated_at = excluded.updated_at`,
      )
      .run(input.taskType, providerId, model, thinkingEnabled, thinkingDepth, this.now())

    const route = this.getTaskRoutes().routes.find((item) => item.taskType === input.taskType)
    if (!route) throw validationError('任务路由保存失败')
    return route
  }

  resolveChatTarget(input: ResolveChatTargetInput): ResolvedChatTarget {
    const routeRow = this.db.prepare('SELECT * FROM task_routes WHERE task_type = ?').get(input.taskType) as
      | TaskRouteRow
      | undefined

    let selected: ProviderRow | undefined
    let fallbackToDefault = false
    let warning: string | undefined

    if (input.providerId) {
      const explicit = this.getRow(input.providerId)
      if (!explicit) throw new ProviderServiceError('not_found', '配置不存在')
      if (explicit.enabled !== 1) {
        throw new ProviderServiceError('validation', '所选配置已停用')
      }
      selected = explicit
    } else {
      if (routeRow?.provider_id) {
        const bound = this.getRow(routeRow.provider_id)
        if (bound && bound.enabled === 1) {
          selected = bound
        } else {
          fallbackToDefault = true
          warning = '任务路由所选配置已停用或已删除，已回退到默认配置'
        }
      }
      if (!selected) {
        const defaultRow = this.findDefaultRow()
        if (defaultRow) selected = defaultRow
      }
    }
    if (!selected) {
      throw new ProviderServiceError('no_provider', '尚未配置可用的 AI 服务，请先在设置中配置')
    }

    const models = parseStringArray(selected.models_json)
    const useRouteModel = !input.providerId && routeRow?.provider_id === selected.id && !fallbackToDefault
    const model =
      (input.model?.trim() ||
        (useRouteModel ? routeRow?.model : null) ||
        selected.default_model ||
        models[0] ||
        '').trim()
    if (!model) throw validationError('未指定可用的模型，请先在配置中添加模型')

    this.assertPrivacyAccepted()
    const apiKey = this.resolveApiKey(undefined, selected)
    const global = this.getGlobalThinking()
    const routeThinking = {
      enabled:
        routeRow && routeRow.thinking_enabled !== null && routeRow.thinking_enabled !== undefined
          ? routeRow.thinking_enabled === 1
          : null,
      depth: (routeRow?.thinking_depth as ThinkingDepth | null) ?? null,
    }
    const thinking = resolveThinkingSettings({
      provider: this.toThinkingProviderInfo(selected),
      model,
      request: input.thinking,
      route: routeThinking,
      global: { enabled: global.thinkingEnabled, depth: global.thinkingDepth },
    })
    if (thinking.thinkingDegraded && thinking.notice) {
      warning = warning ? `${warning}；${thinking.notice}` : thinking.notice
    }

    return {
      providerId: selected.id,
      providerName: selected.name,
      baseUrl: selected.base_url,
      allowLocalGateway: selected.allow_local_gateway === 1,
      apiKey,
      model: thinking.model || model,
      thinking,
      fallbackToDefault,
      ...(warning ? { warning } : {}),
    }
  }

  checkAiAvailable(): AiAvailabilityDto {
    const row = this.findDefaultRow()
    if (!row || row.enabled !== 1) return { configured: false }
    const models = parseStringArray(row.models_json)
    const model = row.default_model ?? models[0] ?? null
    if (!model) return { configured: false }
    return { configured: true, providerId: row.id, providerName: row.name, model }
  }

  getAiSettings(): AiSettingsDto {
    const depthRaw = this.readSetting<string>('thinking_global_depth', 'medium')
    const depth: AiThinkingDepth = THINKING_DEPTHS.includes(depthRaw as ThinkingDepth)
      ? (depthRaw as AiThinkingDepth)
      : 'medium'
    return {
      thinkingGlobalEnabled: this.readSetting<boolean>('thinking_global_enabled', false) === true,
      thinkingGlobalDepth: depth,
      redactionEnabled: this.readSetting<boolean>('redaction_enabled', true) !== false,
      redactionAttachmentsOnly: this.readSetting<boolean>('redaction_attachments_only', false) === true,
      attachmentAnalysis: this.readSetting<boolean>('attachment_analysis', true) !== false,
      autoLabelEnabled: this.readSetting<boolean>('ai.autoLabelEnabled', true) !== false,
      correctionEnabled: this.readSetting<boolean>('ai.correctionEnabled', true) !== false,
      privacyAcceptedAt: this.readSetting<number | null>('ai.privacyAcceptedAt', null),
      privacyNoticeVersion: this.readSetting<string | null>('ai.privacyNoticeVersion', null),
      redactionDisabledAt: this.readSetting<number | null>('ai.redactionDisabledAt', null),
    }
  }

  isPrivacyAccepted(): boolean {
    const settings = this.getAiSettings()
    return isAiPrivacyAccepted({
      privacyAcceptedAt: settings.privacyAcceptedAt,
      privacyNoticeVersion: settings.privacyNoticeVersion,
    })
  }

  private assertPrivacyAccepted(): void {
    if (this.privacyEnforced && !this.isPrivacyAccepted()) {
      throw new ProviderServiceError(
        'privacy_required',
        '请先阅读并确认当前版本的数据与隐私说明后再使用 AI 服务',
      )
    }
  }

  setAiSetting(
    key: AiSettingKey,
    value: unknown,
    options: { confirmRedactionOff?: boolean } = {},
  ): AiSettingsDto {
    const write = (dbKey: string, next: unknown) => {
      this.db
        .prepare(
          'INSERT INTO app_settings(key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json',
        )
        .run(dbKey, JSON.stringify(next))
    }
    switch (key) {
      case 'thinkingGlobalEnabled':
        if (typeof value !== 'boolean') throw validationError('思考开关必须为布尔值')
        write('thinking_global_enabled', value)
        break
      case 'thinkingGlobalDepth':
        if (typeof value !== 'string' || !THINKING_DEPTHS.includes(value as ThinkingDepth)) {
          throw validationError('思考深度只能为 shallow/medium/deep')
        }
        write('thinking_global_depth', value)
        break
      case 'redactionEnabled':
        if (typeof value !== 'boolean') throw validationError('脱敏开关必须为布尔值')
        if (!value && options.confirmRedactionOff !== true) {
          throw validationError('关闭脱敏前需明确确认风险（confirmRedactionOff=true）')
        }
        write('redaction_enabled', value)
        if (!value) write('ai.redactionDisabledAt', this.now())
        break
      case 'redactionAttachmentsOnly':
        if (typeof value !== 'boolean') throw validationError('仅脱敏附件文本开关必须为布尔值')
        write('redaction_attachments_only', value)
        break
      case 'attachmentAnalysis':
        if (typeof value !== 'boolean') throw validationError('附件分析开关必须为布尔值')
        write('attachment_analysis', value)
        break
      case 'autoLabelEnabled':
        if (typeof value !== 'boolean') throw validationError('自动标签开关必须为布尔值')
        write('ai.autoLabelEnabled', value)
        break
      case 'correctionEnabled':
        if (typeof value !== 'boolean') throw validationError('修正样例开关必须为布尔值')
        write('ai.correctionEnabled', value)
        break
      case 'privacyAccepted':
        if (value !== true) throw validationError('确认隐私说明必须为 true')
        write('ai.privacyAcceptedAt', this.now())
        write('ai.privacyNoticeVersion', AI_PRIVACY_NOTICE_VERSION)
        break
      default:
        throw validationError('未知的 AI 设置项')
    }
    return this.getAiSettings()
  }

  private getGlobalThinking(): { thinkingEnabled: boolean; thinkingDepth: AiThinkingDepth } {
    const settings = this.getAiSettings()
    return { thinkingEnabled: settings.thinkingGlobalEnabled, thinkingDepth: settings.thinkingGlobalDepth }
  }

  private readSetting<T>(key: string, fallback: T): T {
    const row = this.db.prepare('SELECT value_json FROM app_settings WHERE key = ?').get(key) as
      | { value_json: string }
      | undefined
    if (!row) return fallback
    try {
      return JSON.parse(row.value_json) as T
    } catch {
      return fallback
    }
  }

  private getRow(id: string): ProviderRow | undefined {
    return this.db.prepare('SELECT * FROM ai_providers WHERE id = ?').get(id) as ProviderRow | undefined
  }

  private findDefaultRow(): ProviderRow | undefined {
    const defaults = this.db
      .prepare('SELECT * FROM ai_providers WHERE is_default = 1 AND enabled = 1 ORDER BY created_at ASC, id ASC')
      .all() as ProviderRow[]
    if (defaults.length > 0) return defaults[0]
    const enabled = this.db
      .prepare('SELECT * FROM ai_providers WHERE enabled = 1 ORDER BY created_at ASC, id ASC')
      .all() as ProviderRow[]
    return enabled[0]
  }

  private resolveRequestApiKey(inputKey: string | undefined, row: ProviderRow | undefined, targetBaseUrl: string): string {
    const inline = typeof inputKey === 'string' ? inputKey.trim() : ''
    if (inline) return inline
    if (!row?.secret_ref) return ''
    const storedOrigin = originOf(row.base_url)
    const targetOrigin = originOf(targetBaseUrl)
    if (!storedOrigin || !targetOrigin || storedOrigin !== targetOrigin) {
      throw validationError('修改 Base URL 后需重新输入 API Key，不能复用已保存的密钥')
    }
    return this.resolveApiKey(undefined, row)
  }

  private resolveApiKey(inputKey: string | undefined, row: ProviderRow | undefined): string {
    const inline = typeof inputKey === 'string' ? inputKey.trim() : ''
    if (inline) return inline
    if (!row?.secret_ref) return ''
    if (!this.vault) {
      throw new ProviderServiceError('vault_unavailable', '系统凭据保护不可用，无法读取 API Key')
    }
    const value = this.vault.reveal(row.secret_ref)
    if (value === null) {
      throw new ProviderServiceError('vault_unavailable', '无法读取已保存的 API Key，请重新保存配置')
    }
    return value
  }

  private normalizeSupportsThinking(value: string): AiSupportsThinking {
    return SUPPORTS_THINKING_VALUES.includes(value as AiSupportsThinking)
      ? (value as AiSupportsThinking)
      : 'unknown'
  }

  private toThinkingProviderInfo(row: ProviderRow): ThinkingProviderInfo {
    const profile = parseThinkingProfile(row.thinking_profile_json)
    return {
      id: row.id,
      name: row.name,
      baseUrl: row.base_url,
      supportsThinking: this.normalizeSupportsThinking(row.supports_thinking),
      ...(profile.profileId ? { profileId: profile.profileId } : {}),
    }
  }

  private toDto(row: ProviderRow): AiProviderDto {
    const supports = this.normalizeSupportsThinking(row.supports_thinking)
    return {
      id: row.id,
      name: row.name,
      baseUrl: row.base_url,
      keyLast4: row.key_last4,
      hasKey: Boolean(row.secret_ref),
      models: parseStringArray(row.models_json),
      defaultModel: row.default_model,
      enabled: row.enabled === 1,
      isDefault: row.is_default === 1,
      inputPricePerM: row.input_price_per_m,
      outputPricePerM: row.output_price_per_m,
      supportsThinking: supports,
      thinkingProfile: parseThinkingProfile(row.thinking_profile_json),
      allowLocalGateway: row.allow_local_gateway === 1,
      verified: row.verified === 1,
      lastTestAt: row.last_test_at,
      lastTestResult: parseLastTestResult(row.last_test_result),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  private async httpRequest(
    url: string,
    init: RequestInit,
    timeoutMs: number,
    allowLocalGateway: boolean,
  ): Promise<HttpOutcome> {
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)
    try {
      const fetchImpl = createGuardedAiFetch({ allowLocalGateway, fetchImpl: this.fetchImpl })
      const response = await fetchImpl(url, { ...init, signal: controller.signal })
      const text = await response.text()
      return { ok: true, status: response.status, text }
    } catch (error) {
      if (timedOut) return { ok: false, kind: 'timeout', message: '请求超时' }
      const policyError = findOutboundPolicyError(error)
      if (policyError) return { ok: false, kind: 'policy', message: policyError.message }
      return {
        ok: false,
        kind: 'network',
        message: error instanceof Error ? error.message : String(error),
      }
    } finally {
      clearTimeout(timer)
    }
  }

  private failureFromOutcome(
    outcome: Extract<HttpOutcome, { ok: false }>,
    via: 'models' | 'chat',
    started: number,
  ): AiTestConnectionResult {
    if (outcome.kind === 'timeout') {
      return {
        ok: false,
        category: 'timeout',
        message: '请求超时（10 秒）',
        suggestion: '请检查网络或服务端点是否可以访问',
        latencyMs: Date.now() - started,
        via,
      }
    }
    if (outcome.kind === 'policy') {
      return {
        ok: false,
        category: 'blocked',
        message: outcome.message,
        suggestion: '如确实使用本地/局域网网关，请在 AI 服务配置中开启「允许访问本机/私网地址」后重试',
        latencyMs: Date.now() - started,
        via,
      }
    }
    return {
      ok: false,
      category: 'network',
      message: '网络不可达或证书错误',
      suggestion: '请检查 Base URL、代理与证书设置',
      latencyMs: Date.now() - started,
      via,
    }
  }
}
