import type Database from 'better-sqlite3'
import type {
  AiUsageDay,
  AiUsageExportResult,
  AiUsageGroup,
  AiUsagePeriod,
  AiUsageSummary,
  AiUsageTotals,
} from '../../../shared/aiContracts'
import type { AiUsage, GatewayUsageEvent } from './gateway'

export type UsageStatus = 'success' | 'failed' | 'cancelled'

export interface UsageRecordInput {
  providerId?: string | null
  providerName?: string | null
  model: string
  taskType?: string | null
  thinkingEnabled?: boolean
  thinkingDepth?: string | null
  tokensIn: number
  tokensOut: number
  reasoningTokens: number
  tokensEstimated: boolean
  costEstimate: number | null
  status: UsageStatus
  errorType?: string | null
  durationMs: number
  createdAt?: number
}

interface UsageRow {
  id: number
  provider_id: string | null
  provider_name_snapshot: string | null
  model: string | null
  task_type: string | null
  thinking_enabled: number
  thinking_depth: string | null
  tokens_in: number
  tokens_out: number
  reasoning_tokens: number
  tokens_estimated: number
  cost_estimate: number | null
  status: string
  error_type: string | null
  duration_ms: number
  created_at: number
}

export interface UsageServiceOptions {
  now?: () => number
  retentionMonths?: number
  maxRows?: number
}

const TASK_TYPE_LABELS: Record<string, string> = {
  agent_chat: '对话与工具',
  summary_label: '摘要与标签',
  draft_polish: '起草与润色',
  aggregate_report: '聚合报告',
}

const CSV_HEADER =
  '时间,配置,模型,任务类型,任务名称,思考开关,思考深度,输入token,输出token,思考token,估算标记,费用,状态,耗时(ms),错误类型'

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function formatDateTime(ms: number): string {
  const date = new Date(ms)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function formatDateKey(ms: number): string {
  const date = new Date(ms)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function formatFileStamp(ms: number): string {
  const date = new Date(ms)
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

function csvEscape(value: string): string {
  const guarded = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  if (/[",\n\r]/.test(guarded)) return `"${guarded.replace(/"/g, '""')}"`
  return guarded
}

function createEmptyTotals(): AiUsageTotals {
  return {
    calls: 0,
    successCalls: 0,
    failedCalls: 0,
    cancelledCalls: 0,
    tokensIn: 0,
    tokensOut: 0,
    reasoningTokens: 0,
    totalTokens: 0,
    costEstimate: null,
  }
}

interface TotalsAccumulator {
  totals: AiUsageTotals
  hasCost: boolean
}

function addRow(acc: TotalsAccumulator, row: UsageRow): void {
  const t = acc.totals
  t.calls += 1
  if (row.status === 'success') t.successCalls += 1
  else if (row.status === 'cancelled') t.cancelledCalls += 1
  else t.failedCalls += 1
  t.tokensIn += row.tokens_in
  t.tokensOut += row.tokens_out
  t.reasoningTokens += row.reasoning_tokens
  t.totalTokens += row.tokens_in + row.tokens_out + row.reasoning_tokens
  if (typeof row.cost_estimate === 'number' && Number.isFinite(row.cost_estimate)) {
    acc.hasCost = true
    t.costEstimate = (t.costEstimate ?? 0) + row.cost_estimate
  }
}

function finalizeTotals(acc: TotalsAccumulator): AiUsageTotals {
  return {
    ...acc.totals,
    costEstimate: acc.hasCost ? Math.round((acc.totals.costEstimate ?? 0) * 1e6) / 1e6 : null,
  }
}

export class UsageService {
  private readonly now: () => number
  private readonly retentionMonths: number
  private readonly maxRows: number

  constructor(private readonly db: Database.Database, options: UsageServiceOptions = {}) {
    this.now = options.now ?? Date.now
    this.retentionMonths = options.retentionMonths ?? 12
    this.maxRows = options.maxRows ?? 500_000
  }

  estimateCost(input: { providerId?: string | null; tokensIn: number; tokensOut: number }): number | null {
    if (!input.providerId) return null
    const row = this.db
      .prepare('SELECT input_price_per_m, output_price_per_m FROM ai_providers WHERE id = ?')
      .get(input.providerId) as { input_price_per_m: number | null; output_price_per_m: number | null } | undefined
    if (!row) return null
    if (row.input_price_per_m === null && row.output_price_per_m === null) return null
    const inputPrice = row.input_price_per_m ?? 0
    const outputPrice = row.output_price_per_m ?? 0
    const cost = (input.tokensIn / 1_000_000) * inputPrice + (input.tokensOut / 1_000_000) * outputPrice
    return Math.round(cost * 1e6) / 1e6
  }

  recordGatewayUsage(event: GatewayUsageEvent): number {
    const success = event.status === 'success'
    const usage: AiUsage = success
      ? event.usage
      : { promptTokens: 0, completionTokens: 0, reasoningTokens: 0, tokensEstimated: false }
    const cost = success
      ? this.estimateCost({
          providerId: event.meta.providerId ?? null,
          tokensIn: usage.promptTokens,
          tokensOut: usage.completionTokens,
        })
      : null
    return this.record({
      providerId: event.meta.providerId ?? null,
      providerName: event.meta.providerName ?? null,
      model: event.model,
      taskType: event.meta.taskType ?? null,
      thinkingEnabled: event.meta.thinkingEnabled ?? false,
      thinkingDepth: event.meta.thinkingDepth ?? null,
      tokensIn: usage.promptTokens,
      tokensOut: usage.completionTokens,
      reasoningTokens: usage.reasoningTokens,
      tokensEstimated: usage.tokensEstimated,
      costEstimate: cost,
      status: event.status,
      errorType: event.status === 'failed' ? event.errorType : null,
      durationMs: event.durationMs,
    })
  }

  record(input: UsageRecordInput): number {
    const createdAt = input.createdAt ?? this.now()
    const info = this.db
      .prepare(
        `INSERT INTO ai_usage(provider_id, provider_name_snapshot, model, task_type, thinking_enabled,
            thinking_depth, tokens_in, tokens_out, reasoning_tokens, tokens_estimated, cost_estimate,
            status, error_type, duration_ms, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.providerId ?? null,
        input.providerName ?? null,
        input.model,
        input.taskType ?? null,
        input.thinkingEnabled ? 1 : 0,
        input.thinkingDepth ?? null,
        input.tokensIn,
        input.tokensOut,
        input.reasoningTokens,
        input.tokensEstimated ? 1 : 0,
        input.costEstimate,
        input.status,
        input.errorType ?? null,
        input.durationMs,
        createdAt,
      )
    this.prune(createdAt)
    return Number(info.lastInsertRowid)
  }

  getUsageSummary(period: AiUsagePeriod): AiUsageSummary {
    const now = this.now()
    const { from, to } = this.resolveRange(period, now)
    const rows = this.db
      .prepare('SELECT * FROM ai_usage WHERE created_at >= ? AND created_at <= ? ORDER BY created_at ASC, id ASC')
      .all(from, to) as UsageRow[]

    const totalsAcc: TotalsAccumulator = { totals: createEmptyTotals(), hasCost: false }
    const providerAcc = new Map<string, { label: string; acc: TotalsAccumulator }>()
    const modelAcc = new Map<string, TotalsAccumulator>()
    const taskAcc = new Map<string, TotalsAccumulator>()
    const dayAcc = new Map<string, { calls: number; tokensIn: number; tokensOut: number; costEstimate: number | null }>()

    for (const row of rows) {
      addRow(totalsAcc, row)
      const providerKey = row.provider_id ?? 'unknown'
      const providerLabel = row.provider_name_snapshot ?? row.provider_id ?? '未知配置'
      if (!providerAcc.has(providerKey)) providerAcc.set(providerKey, { label: providerLabel, acc: { totals: createEmptyTotals(), hasCost: false } })
      addRow(providerAcc.get(providerKey)!.acc, row)

      const modelKey = row.model ?? 'unknown'
      if (!modelAcc.has(modelKey)) modelAcc.set(modelKey, { totals: createEmptyTotals(), hasCost: false })
      addRow(modelAcc.get(modelKey)!, row)

      const taskKey = row.task_type ?? 'unknown'
      if (!taskAcc.has(taskKey)) taskAcc.set(taskKey, { totals: createEmptyTotals(), hasCost: false })
      addRow(taskAcc.get(taskKey)!, row)

      const dateKey = formatDateKey(row.created_at)
      const day = dayAcc.get(dateKey) ?? { calls: 0, tokensIn: 0, tokensOut: 0, costEstimate: null }
      day.calls += 1
      day.tokensIn += row.tokens_in
      day.tokensOut += row.tokens_out
      if (typeof row.cost_estimate === 'number' && Number.isFinite(row.cost_estimate)) {
        day.costEstimate = (day.costEstimate ?? 0) + row.cost_estimate
      }
      dayAcc.set(dateKey, day)
    }

    const toGroup = (key: string, acc: TotalsAccumulator, label?: string): AiUsageGroup => ({
      key,
      label: label ?? key,
      ...finalizeTotals(acc),
    })

    return {
      period,
      from,
      to,
      totals: finalizeTotals(totalsAcc),
      byProvider: [...providerAcc.entries()].map(([key, value]) => toGroup(key, value.acc, value.label)),
      byModel: [...modelAcc.entries()].map(([key, value]) => toGroup(key, value)),
      byTask: [...taskAcc.entries()].map(([key, value]) => toGroup(key, value, TASK_TYPE_LABELS[key] ?? key)),
      byDay: [...dayAcc.entries()].map(
        ([date, value]): AiUsageDay => ({
          date,
          calls: value.calls,
          tokensIn: value.tokensIn,
          tokensOut: value.tokensOut,
          costEstimate:
            value.costEstimate === null ? null : Math.round(value.costEstimate * 1e6) / 1e6,
        }),
      ),
    }
  }

  exportUsageCsv(options: { period?: AiUsagePeriod; now?: number } = {}): AiUsageExportResult {
    const now = options.now ?? this.now()
    const { from, to } = this.resolveRange(options.period ?? 'month', now)
    const rows = this.db
      .prepare('SELECT * FROM ai_usage WHERE created_at >= ? AND created_at <= ? ORDER BY created_at ASC, id ASC')
      .all(from, to) as UsageRow[]
    const lines = [CSV_HEADER]
    for (const row of rows) {
      const taskType = row.task_type ?? ''
      const columns = [
        formatDateTime(row.created_at),
        row.provider_name_snapshot ?? '',
        row.model ?? '',
        taskType,
        TASK_TYPE_LABELS[taskType] ?? '',
        row.thinking_enabled ? '是' : '否',
        row.thinking_depth ?? '',
        String(row.tokens_in),
        String(row.tokens_out),
        String(row.reasoning_tokens),
        row.tokens_estimated ? '是' : '否',
        row.cost_estimate === null ? '未估算' : String(row.cost_estimate),
        row.status,
        String(row.duration_ms),
        row.error_type ?? '',
      ]
      lines.push(columns.map((item) => csvEscape(item)).join(','))
    }
    return {
      csv: lines.join('\n'),
      filename: `ai-usage-${formatFileStamp(now)}.csv`,
      count: rows.length,
    }
  }

  prune(now?: number): void {
    const reference = now ?? this.now()
    const cutoff = new Date(reference)
    cutoff.setMonth(cutoff.getMonth() - this.retentionMonths)
    this.db.prepare('DELETE FROM ai_usage WHERE created_at < ?').run(cutoff.getTime())
    const countRow = this.db.prepare('SELECT COUNT(*) AS c FROM ai_usage').get() as { c: number }
    if (countRow.c > this.maxRows) {
      const excess = countRow.c - this.maxRows
      this.db
        .prepare(
          'DELETE FROM ai_usage WHERE id IN (SELECT id FROM ai_usage ORDER BY created_at ASC, id ASC LIMIT ?)',
        )
        .run(excess)
    }
  }

  private resolveRange(period: AiUsagePeriod, now: number): { from: number; to: number } {
    const date = new Date(now)
    if (period === 'today') {
      const start = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0)
      return { from: start.getTime(), to: now }
    }
    if (period === '7d') {
      const start = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0)
      start.setDate(start.getDate() - 6)
      return { from: start.getTime(), to: now }
    }
    const start = new Date(date.getFullYear(), date.getMonth(), 1, 0, 0, 0, 0)
    return { from: start.getTime(), to: now }
  }
}
