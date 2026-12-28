import { createGuardedAiFetch, findOutboundPolicyError } from './outboundPolicy'

export type AiErrorCategory =
  | 'auth'
  | 'config'
  | 'rate_limit'
  | 'timeout'
  | 'network'
  | 'server'
  | 'cancelled'
  | 'parse'
  | 'policy'

export class AiError extends Error {
  readonly category: AiErrorCategory
  readonly status?: number
  readonly retryable: boolean
  readonly retryAfterMs?: number

  constructor(
    message: string,
    options: { category: AiErrorCategory; status?: number; retryable?: boolean; retryAfterMs?: number }
  ) {
    super(message)
    this.name = 'AiError'
    this.category = options.category
    this.status = options.status
    this.retryable = options.retryable ?? false
    this.retryAfterMs = options.retryAfterMs
  }
}

export interface ChatToolCallDelta {
  index?: number
  id?: string
  type?: string
  function?: { name?: string; arguments?: string }
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  name?: string
  tool_call_id?: string
  tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>
}

export interface ToolDefinition {
  type: 'function'
  function: { name: string; description?: string; parameters?: Record<string, unknown> }
}

export interface ToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export interface AiUsage {
  promptTokens: number
  completionTokens: number
  reasoningTokens: number
  tokensEstimated: boolean
}

export interface ChatTimeoutOptions {
  connectMs?: number
  firstTokenMs?: number
  totalMs?: number
}

export interface ChatUsageMeta {
  providerId?: string
  providerName?: string
  taskType?: string
  thinkingEnabled?: boolean
  thinkingDepth?: string
}

export interface ChatRequest {
  baseUrl: string
  allowLocalGateway?: boolean
  apiKey?: string
  model: string
  messages: ChatMessage[]
  tools?: ToolDefinition[]
  responseFormat?: 'text' | 'json_object'
  signal?: AbortSignal
  extraBody?: Record<string, unknown>
  headers?: Record<string, string>
  timeouts?: ChatTimeoutOptions
  maxRetries?: number
  includeUsage?: boolean
  taskType?: string
  usageMeta?: ChatUsageMeta
  thinkingParams?: Record<string, unknown>
  thinkingPromptHint?: string
  thinkingFallbackNotice?: string
}

export interface GatewayUsageEvent {
  meta: ChatUsageMeta
  model: string
  status: 'success' | 'failed' | 'cancelled'
  errorType: AiErrorCategory | null
  usage: AiUsage
  durationMs: number
}

export type ChatStreamEvent =
  | { type: 'text_delta'; delta: string }
  | { type: 'reasoning_delta'; delta: string }
  | {
      type: 'tool_call_delta'
      index: number
      id?: string
      nameDelta?: string
      argumentsDelta?: string
    }

export interface ChatCompletionResult {
  text: string
  reasoning: string
  toolCalls: ToolCall[]
  usage: AiUsage
  finishReason: string | null
  httpStatus: number
  thinkingDegraded?: boolean
  thinkingNotice?: string
}

export interface ChatJsonResponse<T> {
  value: T
  retries: number
  rawText: string
  usage: AiUsage
}

export interface GatewayOptions {
  fetchImpl?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  retryDelaysMs?: number[]
  defaultTimeouts?: ChatTimeoutOptions
  defaultMaxRetries?: number
  onUsage?: (event: GatewayUsageEvent) => void
}

const ZERO_USAGE: AiUsage = { promptTokens: 0, completionTokens: 0, reasoningTokens: 0, tokensEstimated: false }

const DEFAULT_TIMEOUTS = { connectMs: 10_000, firstTokenMs: 30_000, totalMs: 120_000 }
const DEFAULT_RETRY_DELAYS = [1000, 3000]

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '')
}

function estimateTokens(text: string): number {
  if (!text) return 0
  return Math.max(1, Math.ceil(text.length / 4))
}

export function estimateUsage(promptText: string, completionText: string, reasoningText: string): AiUsage {
  return {
    promptTokens: estimateTokens(promptText),
    completionTokens: estimateTokens(completionText),
    reasoningTokens: reasoningText ? estimateTokens(reasoningText) : 0,
    tokensEstimated: true,
  }
}

function numberField(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export function extractUsage(
  raw: unknown,
  reasoningText: string,
  completionText: string,
  promptText = ''
): AiUsage {
  if (!raw || typeof raw !== 'object') {
    return estimateUsage(promptText, completionText, reasoningText)
  }
  const record = raw as Record<string, unknown>
  const rawPrompt = numberField(record, 'prompt_tokens')
  const rawCompletion = numberField(record, 'completion_tokens')
  const details =
    record.completion_tokens_details && typeof record.completion_tokens_details === 'object'
      ? (record.completion_tokens_details as Record<string, unknown>)
      : undefined
  let reasoningTokens = (details && numberField(details, 'reasoning_tokens')) ?? numberField(record, 'reasoning_tokens')
  let tokensEstimated = rawPrompt === undefined || rawCompletion === undefined
  if (reasoningTokens === undefined) {
    if (reasoningText) {
      reasoningTokens = estimateTokens(reasoningText)
      tokensEstimated = true
    } else {
      reasoningTokens = 0
    }
  }
  return {
    promptTokens: rawPrompt ?? estimateTokens(promptText),
    completionTokens: rawCompletion ?? estimateTokens(completionText),
    reasoningTokens,
    tokensEstimated,
  }
}

export function classifyHttpStatus(status: number): { category: AiErrorCategory; retryable: boolean } {
  if (status === 401 || status === 403) return { category: 'auth', retryable: false }
  if (status === 429) return { category: 'rate_limit', retryable: true }
  if (status === 408 || status >= 500) return { category: 'server', retryable: true }
  if (status === 404 || status === 400 || status === 422) return { category: 'config', retryable: false }
  return { category: 'server', retryable: false }
}

function parseRetryAfter(value: string | null | undefined, now = Date.now()): number | undefined {
  if (!value) return undefined
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000)
  const date = Date.parse(value)
  if (!Number.isNaN(date)) return Math.max(0, date - now)
  return undefined
}

export function parseJsonLoose(text: string): unknown {
  const trimmed = text
    .replace(/^\uFEFF/, '')
    .trim()
  if (!trimmed) return undefined
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidates = [fenced?.[1]?.trim(), trimmed].filter((value): value is string => Boolean(value))
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate)
    } catch {
      // 继续尝试截取首个 JSON 片段
    }
  }
  const startMatch = trimmed.match(/[[{]/)
  if (!startMatch || startMatch.index === undefined) return undefined
  const start = startMatch.index
  for (let end = trimmed.length; end > start; end -= 1) {
    const slice = trimmed.slice(start, end).trim()
    const last = slice[slice.length - 1]
    if (last !== '}' && last !== ']') continue
    try {
      return JSON.parse(slice)
    } catch {
      // 尝试更短的结尾
    }
  }
  return undefined
}

function isAbortError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'AbortError' || error.message.toLowerCase().includes('abort'))
  )
}

function delayPromise(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export class AIGateway {
  private readonly fetchImpl?: typeof fetch
  private readonly sleep: (ms: number) => Promise<void>
  private readonly retryDelaysMs: number[]
  private readonly defaultTimeouts: Required<ChatTimeoutOptions>
  private readonly defaultMaxRetries: number
  private readonly onUsage?: (event: GatewayUsageEvent) => void

  constructor(options: GatewayOptions = {}) {
    this.fetchImpl = options.fetchImpl
    this.sleep = options.sleep ?? delayPromise
    this.retryDelaysMs = options.retryDelaysMs?.length ? options.retryDelaysMs : DEFAULT_RETRY_DELAYS
    this.defaultTimeouts = { ...DEFAULT_TIMEOUTS, ...options.defaultTimeouts }
    this.defaultMaxRetries = options.defaultMaxRetries ?? 2
    this.onUsage = options.onUsage
  }

  private emitUsage(
    request: ChatRequest,
    status: GatewayUsageEvent['status'],
    usage: AiUsage,
    errorType: AiErrorCategory | null,
    startedAt: number,
  ): void {
    if (!this.onUsage) return
    try {
      this.onUsage({
        meta: request.usageMeta ?? { taskType: request.taskType },
        model: request.model,
        status,
        errorType: status === 'failed' ? errorType : null,
        usage,
        durationMs: Math.max(0, Date.now() - startedAt),
      })
    } catch {
      // 用量记录失败不影响主流程
    }
  }

  async *chat(request: ChatRequest): AsyncGenerator<ChatStreamEvent, ChatCompletionResult> {
    const maxRetries = request.maxRetries ?? this.defaultMaxRetries
    const startedAt = Date.now()
    let attempt = 0
    let thinkingDegraded = false
    let effectiveRequest: ChatRequest = { ...request }
    while (true) {
      let emitted = false
      try {
        const stream = this.streamOnce(effectiveRequest)
        let next = await stream.next()
        while (!next.done) {
          emitted = true
          yield next.value
          next = await stream.next()
        }
        const result = next.value
        const finalResult = thinkingDegraded
          ? { ...result, thinkingDegraded: true, thinkingNotice: request.thinkingFallbackNotice }
          : result
        this.emitUsage(request, 'success', finalResult.usage, null, startedAt)
        return finalResult
      } catch (error) {
        const aiError = error instanceof AiError ? error : this.toNetworkError(error, effectiveRequest)
        if (
          !emitted &&
          aiError.status === 400 &&
          effectiveRequest.thinkingParams &&
          !thinkingDegraded
        ) {
          thinkingDegraded = true
          const { thinkingParams: _dropped, ...rest } = effectiveRequest
          void _dropped
          effectiveRequest = { ...rest, thinkingPromptHint: undefined }
          continue
        }
        if (emitted || !aiError.retryable || attempt >= maxRetries) {
          this.emitUsage(
            request,
            aiError.category === 'cancelled' ? 'cancelled' : 'failed',
            { ...ZERO_USAGE },
            aiError.category,
            startedAt,
          )
          throw aiError
        }
        const backoff = this.retryDelaysMs[Math.min(attempt, this.retryDelaysMs.length - 1)]
        await this.sleep(aiError.retryAfterMs ?? backoff)
        attempt += 1
      }
    }
  }

  async run(request: ChatRequest): Promise<ChatCompletionResult> {
    const iterator = this.chat(request)
    while (true) {
      const next = await iterator.next()
      if (next.done) return next.value
    }
  }

  async chatJson<T>(
    request: ChatRequest & { validate?: (value: unknown) => T }
  ): Promise<ChatJsonResponse<T>> {
    const messages = [...request.messages]
    let retries = 0
    while (true) {
      const result = await this.run({
        ...request,
        responseFormat: 'json_object',
        messages,
      })
      const parsed = parseJsonLoose(result.text)
      let validationError: string | null = null
      if (parsed === undefined) {
        validationError = '输出不是合法 JSON'
      } else if (request.validate) {
        try {
          const value = request.validate(parsed)
          return { value, retries, rawText: result.text, usage: result.usage }
        } catch (error) {
          validationError = error instanceof Error ? error.message : 'JSON 不符合约定结构'
        }
      } else {
        return { value: parsed as T, retries, rawText: result.text, usage: result.usage }
      }
      if (retries >= 1) {
        throw new AiError(`模型输出 JSON 校验失败：${validationError}`, { category: 'parse' })
      }
      retries += 1
      messages.push(
        { role: 'assistant', content: result.text },
        {
          role: 'user',
          content: `上一次输出不是有效 JSON（${validationError}）。请只返回符合约定结构的 JSON 对象，不要代码块或多余说明。`,
        }
      )
    }
  }

  private toNetworkError(error: unknown, request: ChatRequest): AiError {
    if (request.signal?.aborted) {
      return new AiError('请求已取消', { category: 'cancelled', retryable: false })
    }
    const message = error instanceof Error ? error.message : String(error)
    return new AiError(`网络错误：${message}`, { category: 'network', retryable: true })
  }

  private async *streamOnce(request: ChatRequest): AsyncGenerator<ChatStreamEvent, ChatCompletionResult> {
    const timeouts = { ...this.defaultTimeouts, ...request.timeouts }
    const controller = new AbortController()
    let externalAborted = false
    let abortPhase: 'connect' | 'first_token' | 'total' | null = null
    let totalTimer: ReturnType<typeof setTimeout> | undefined
    let connectTimer: ReturnType<typeof setTimeout> | undefined
    let firstTokenTimer: ReturnType<typeof setTimeout> | undefined

    const onExternalAbort = () => {
      externalAborted = true
      controller.abort()
    }
    if (request.signal) {
      if (request.signal.aborted) {
        externalAborted = true
        controller.abort()
      } else {
        request.signal.addEventListener('abort', onExternalAbort, { once: true })
      }
    }

    const armTimer = (phase: 'connect' | 'first_token' | 'total', ms: number) => {
      return setTimeout(() => {
        if (!externalAborted) {
          abortPhase = phase
          controller.abort()
        }
      }, ms)
    }

    const classifyAbort = (): AiError => {
      if (externalAborted) return new AiError('请求已取消', { category: 'cancelled', retryable: false })
      if (abortPhase === 'connect') return new AiError('连接超时', { category: 'timeout', retryable: true })
      if (abortPhase === 'first_token') return new AiError('等待首字超时', { category: 'timeout', retryable: true })
      if (abortPhase === 'total') return new AiError('请求总时长超时', { category: 'timeout', retryable: true })
      return new AiError('请求超时', { category: 'timeout', retryable: true })
    }

    const clearTimers = () => {
      if (totalTimer) clearTimeout(totalTimer)
      if (connectTimer) clearTimeout(connectTimer)
      if (firstTokenTimer) clearTimeout(firstTokenTimer)
    }

    totalTimer = armTimer('total', timeouts.totalMs)
    connectTimer = armTimer('connect', timeouts.connectMs)

    try {
      const url = `${normalizeBaseUrl(request.baseUrl)}/chat/completions`
      const messages = request.thinkingPromptHint
        ? [{ role: 'system', content: request.thinkingPromptHint }, ...request.messages]
        : request.messages
      const body: Record<string, unknown> = {
        ...(request.extraBody ?? {}),
        ...(request.thinkingParams ?? {}),
        model: request.model,
        messages,
        stream: true,
      }
      if (request.tools && request.tools.length > 0) body.tools = request.tools
      if (request.responseFormat === 'json_object') body.response_format = { type: 'json_object' }
      if (request.includeUsage !== false) body.stream_options = { include_usage: true }

      const headers: Record<string, string> = {
        'content-type': 'application/json',
        accept: 'text/event-stream',
        ...(request.headers ?? {}),
      }
      if (request.apiKey) headers.authorization = `Bearer ${request.apiKey}`

      let response: Response
      try {
        const fetchImpl = createGuardedAiFetch({
          allowLocalGateway: request.allowLocalGateway,
          fetchImpl: this.fetchImpl,
        })
        response = await fetchImpl(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: controller.signal,
        })
      } catch (error) {
        if (controller.signal.aborted || isAbortError(error)) throw classifyAbort()
        const policyError = findOutboundPolicyError(error)
        if (policyError) throw new AiError(policyError.message, { category: 'policy', retryable: false })
        throw this.toNetworkError(error, request)
      }
      if (connectTimer) {
        clearTimeout(connectTimer)
        connectTimer = undefined
      }

      if (!response.ok) {
        const text = await response.text().catch(() => '')
        const info = classifyHttpStatus(response.status)
        throw new AiError(`AI 服务返回 ${response.status}${text ? `：${text.slice(0, 200)}` : ''}`, {
          category: info.category,
          status: response.status,
          retryable: info.retryable,
          retryAfterMs: parseRetryAfter(response.headers.get('retry-after')),
        })
      }

      const reader = response.body?.getReader()
      if (!reader) throw new AiError('AI 服务未返回响应流', { category: 'server', retryable: true })
      firstTokenTimer = armTimer('first_token', timeouts.firstTokenMs)

      const decoder = new TextDecoder()
      let buffer = ''
      let text = ''
      let reasoning = ''
      let finishReason: string | null = null
      let rawUsage: unknown
      let firstDeltaSeen = false
      const toolCalls = new Map<number, ToolCall>()

      const processLine = (rawLine: string): ChatStreamEvent | null | 'done' => {
        const line = rawLine.trim()
        if (!line || line.startsWith(':')) return null
        if (!line.startsWith('data:')) return null
        const payload = line.slice(5).trim()
        if (!payload) return null
        if (payload === '[DONE]') return 'done'
        let parsed: Record<string, unknown>
        try {
          parsed = JSON.parse(payload) as Record<string, unknown>
        } catch {
          return null
        }
        if (parsed.usage) rawUsage = parsed.usage
        const choices = Array.isArray(parsed.choices)
          ? (parsed.choices as Array<Record<string, unknown>>)
          : []
        let lastEvent: ChatStreamEvent | null = null
        for (const choice of choices) {
          if (typeof choice.finish_reason === 'string') finishReason = choice.finish_reason
          const delta = choice.delta as Record<string, unknown> | undefined
          if (!delta) continue
          const reasoningDelta =
            typeof delta.reasoning_content === 'string'
              ? delta.reasoning_content
              : typeof delta.reasoning === 'string'
                ? delta.reasoning
                : undefined
          if (reasoningDelta) {
            reasoning += reasoningDelta
            firstDeltaSeen = true
            lastEvent = { type: 'reasoning_delta', delta: reasoningDelta }
          }
          if (typeof delta.content === 'string' && delta.content) {
            text += delta.content
            firstDeltaSeen = true
            lastEvent = { type: 'text_delta', delta: delta.content }
          }
          if (Array.isArray(delta.tool_calls)) {
            for (const item of delta.tool_calls as ChatToolCallDelta[]) {
              const index = typeof item.index === 'number' ? item.index : 0
              const current =
                toolCalls.get(index) ??
                ({ id: '', type: 'function', function: { name: '', arguments: '' } } satisfies ToolCall)
              const idDelta = item.id ?? ''
              const nameDelta = item.function?.name ?? ''
              const argumentsDelta = item.function?.arguments ?? ''
              if (idDelta) current.id = idDelta
              if (item.type) current.type = 'function'
              if (nameDelta) current.function.name += nameDelta
              if (argumentsDelta) current.function.arguments += argumentsDelta
              toolCalls.set(index, current)
              firstDeltaSeen = true
              lastEvent = {
                type: 'tool_call_delta',
                index,
                ...(idDelta ? { id: idDelta } : {}),
                ...(nameDelta ? { nameDelta } : {}),
                ...(argumentsDelta ? { argumentsDelta } : {}),
              }
            }
          }
        }
        if (firstDeltaSeen && firstTokenTimer) {
          clearTimeout(firstTokenTimer)
          firstTokenTimer = undefined
        }
        return lastEvent
      }

      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          let lineBreak = buffer.indexOf('\n')
          while (lineBreak !== -1) {
            const line = buffer.slice(0, lineBreak).replace(/\r$/, '')
            buffer = buffer.slice(lineBreak + 1)
            const event = processLine(line)
            if (event === 'done') {
              await reader.cancel().catch(() => {})
              lineBreak = -1
              buffer = ''
              break
            }
            if (event) yield event
            lineBreak = buffer.indexOf('\n')
          }
          if (finishReason && buffer === '') {
            // 某些兼容服务不会立即发送 [DONE]，继续读取直到流关闭
          }
        }
        if (buffer.trim()) {
          const event = processLine(buffer)
          if (event && event !== 'done') yield event
        }
      } catch (error) {
        if (controller.signal.aborted || isAbortError(error)) throw classifyAbort()
        throw this.toNetworkError(error, request)
      } finally {
        reader.releaseLock()
      }

      const promptText = JSON.stringify(request.messages)
      const usage = extractUsage(rawUsage, reasoning, text, promptText)
      const mergedToolCalls = [...toolCalls.entries()]
        .sort(([a], [b]) => a - b)
        .map(([index, call]) => ({
          id: call.id || `call_${index}`,
          type: 'function' as const,
          function: { name: call.function.name, arguments: call.function.arguments },
        }))
      return {
        text,
        reasoning,
        toolCalls: mergedToolCalls,
        usage,
        finishReason,
        httpStatus: response.status,
      }
    } catch (error) {
      if (error instanceof AiError) throw error
      if (controller.signal.aborted || isAbortError(error)) throw classifyAbort()
      const policyError = findOutboundPolicyError(error)
      if (policyError) throw new AiError(policyError.message, { category: 'policy', retryable: false })
      throw this.toNetworkError(error, request)
    } finally {
      clearTimers()
      if (request.signal) request.signal.removeEventListener('abort', onExternalAbort)
    }
  }
}
