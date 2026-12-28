import http from 'node:http'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { VaultService, type CryptoProvider } from '../../src/main/security/vault'
import { AIGateway } from '../../src/main/services/ai/gateway'
import { ProviderService } from '../../src/main/services/ai/providerService'
import { UsageService } from '../../src/main/services/ai/usageService'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'

const fakeCrypto: CryptoProvider = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
  decrypt: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
}

interface MockServer {
  url: string
  close: () => Promise<void>
}

const servers: MockServer[] = []
let responder: (req: http.IncomingMessage, res: http.ServerResponse, body: Record<string, unknown>) => void
let server: MockServer

async function startServer(): Promise<MockServer> {
  const instance = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
    req.on('end', () => {
      let body: Record<string, unknown> = {}
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
      } catch {
        body = {}
      }
      responder(req, res, body)
    })
  })
  await new Promise<void>((resolve) => instance.listen(0, '127.0.0.1', () => resolve()))
  const address = instance.address()
  if (!address || typeof address === 'string') throw new Error('failed to bind server')
  const mock: MockServer = {
    url: `http://127.0.0.1:${address.port}/v1`,
    close: () =>
      new Promise<void>((resolve) => {
        instance.closeAllConnections()
        instance.close(() => resolve())
      }),
  }
  servers.push(mock)
  return mock
}

function sseData(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`
}

let db: Database.Database
let vault: VaultService
let clock: number

beforeEach(async () => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  vault = new VaultService(db, fakeCrypto)
  clock = 1_700_000_000_000
  server = await startServer()
  responder = (_req, res) => {
    res.writeHead(404, { 'content-type': 'application/json' })
    res.end('{}')
  }
})

afterEach(async () => {
  await Promise.all(servers.splice(0).map((item) => item.close()))
})

function createProvider(overrides: Record<string, unknown> = {}) {
  const providerService = new ProviderService(db, { vault, now: () => clock })
  return providerService.saveProvider({
    name: 'DeepSeek',
    baseUrl: server.url,
    allowLocalGateway: true,
    apiKey: 'sk-test-key-1234',
    models: ['m1'],
    defaultModel: 'm1',
    inputPricePerM: 2,
    outputPricePerM: 8,
    ...overrides,
  })
}

function usageRows() {
  return db.prepare('SELECT * FROM ai_usage ORDER BY id ASC').all() as Array<Record<string, unknown>>
}

describe('UsageService 与网关挂钩', () => {
  it('网关成功/失败/取消均写 ai_usage，失败与取消 token 为 0，费用按单价估算', async () => {
    const provider = createProvider()
    const usage = new UsageService(db, { now: () => clock })
    const gateway = new AIGateway({
      onUsage: (event) => usage.recordGatewayUsage(event),
      sleep: async () => {},
    })
    const meta = {
      providerId: provider.id,
      providerName: provider.name,
      taskType: 'agent_chat',
      thinkingEnabled: true,
      thinkingDepth: 'deep',
    }

    // 成功
    responder = (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(sseData({ choices: [{ delta: { reasoning_content: '思考中' } }] }))
      res.write(sseData({ choices: [{ delta: { content: '答案' } }] }))
      res.write(
        sseData({
          choices: [{ delta: {}, finish_reason: 'stop' }],
          usage: { prompt_tokens: 1000, completion_tokens: 500, completion_tokens_details: { reasoning_tokens: 120 } },
        }),
      )
      res.end('data: [DONE]\n\n')
    }
    const result = await gateway.run({
      baseUrl: server.url,
      allowLocalGateway: true,
      apiKey: 'sk-test-key-1234',
      model: 'm1',
      messages: [{ role: 'user', content: '你好' }],
      usageMeta: meta,
    })
    expect(result.text).toBe('答案')

    // 失败（5xx 重试后仍失败）
    responder = (_req, res) => {
      res.writeHead(503, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'unavailable' }))
    }
    await expect(
      gateway.run({
        baseUrl: server.url,
        allowLocalGateway: true,
        apiKey: 'sk-test-key-1234',
        model: 'm1',
        messages: [{ role: 'user', content: '你好' }],
        usageMeta: meta,
      }),
    ).rejects.toMatchObject({ category: 'server' })

    // 取消
    responder = (_req, res) => {
      setTimeout(() => {
        try {
          res.writeHead(200, { 'content-type': 'text/event-stream' })
          res.write(sseData({ choices: [{ delta: { content: '迟到的内容' } }] }))
          res.end('data: [DONE]\n\n')
        } catch {
          // 已中止
        }
      }, 300)
    }
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 20)
    await expect(
      gateway.run({
        baseUrl: server.url,
        allowLocalGateway: true,
        apiKey: 'sk-test-key-1234',
        model: 'm1',
        messages: [{ role: 'user', content: '你好' }],
        signal: controller.signal,
        usageMeta: meta,
      }),
    ).rejects.toMatchObject({ category: 'cancelled' })

    const rows = usageRows()
    expect(rows).toHaveLength(3)

    const [success, failed, cancelled] = rows
    expect(success).toMatchObject({
      provider_id: provider.id,
      provider_name_snapshot: 'DeepSeek',
      model: 'm1',
      task_type: 'agent_chat',
      thinking_enabled: 1,
      thinking_depth: 'deep',
      tokens_in: 1000,
      tokens_out: 500,
      reasoning_tokens: 120,
      tokens_estimated: 0,
      status: 'success',
      error_type: null,
    })
    expect(Number(success.cost_estimate)).toBeCloseTo(0.006, 6)
    expect(Number(success.duration_ms)).toBeGreaterThanOrEqual(0)

    expect(failed).toMatchObject({
      status: 'failed',
      error_type: 'server',
      tokens_in: 0,
      tokens_out: 0,
      reasoning_tokens: 0,
    })
    expect(failed.cost_estimate).toBeNull()
    expect(Number(failed.duration_ms)).toBeGreaterThanOrEqual(0)

    expect(cancelled).toMatchObject({
      status: 'cancelled',
      error_type: null,
      tokens_in: 0,
      tokens_out: 0,
      reasoning_tokens: 0,
    })
    expect(cancelled.cost_estimate).toBeNull()
  })

  it('未设置单价的配置费用为空，有单价时按输入/输出分别计算', () => {
    const free = createProvider({ name: 'NoPrice', inputPricePerM: null, outputPricePerM: null })
    const priced = createProvider({ name: 'Priced', inputPricePerM: 1.5, outputPricePerM: 6 })
    const usage = new UsageService(db, { now: () => clock })

    expect(usage.estimateCost({ providerId: free.id, tokensIn: 1_000_000, tokensOut: 1_000_000 })).toBeNull()
    expect(usage.estimateCost({ providerId: priced.id, tokensIn: 1_000_000, tokensOut: 1_000_000 })).toBeCloseTo(7.5, 6)
    expect(usage.estimateCost({ providerId: 'missing', tokensIn: 100, tokensOut: 100 })).toBeNull()
    expect(usage.estimateCost({ providerId: null, tokensIn: 100, tokensOut: 100 })).toBeNull()
  })

  it('getUsageSummary 按本地时区统计今日/近 7 天/本月与配置、模型、任务分组', () => {
    const nowMs = new Date(2026, 11, 22, 12, 0, 0).getTime()
    const providerP1 = createProvider({ name: 'DeepSeek', inputPricePerM: 2, outputPricePerM: 8 })
    const providerP2 = createProvider({ name: 'OpenAI', inputPricePerM: 1, outputPricePerM: 4 })
    const usage = new UsageService(db, { now: () => nowMs })

    const base = {
      tokensEstimated: false,
      durationMs: 200,
      status: 'success' as const,
      errorType: null,
    }
    const today10 = new Date(2026, 11, 22, 10, 0, 0).getTime()
    const today11 = new Date(2026, 11, 22, 11, 0, 0).getTime()
    const yesterday = new Date(2026, 11, 21, 9, 0, 0).getTime()
    const eightDaysAgo = new Date(2026, 11, 14, 9, 0, 0).getTime()
    const lastMonth = new Date(2026, 10, 25, 9, 0, 0).getTime()

    usage.record({
      ...base,
      providerId: providerP1.id,
      providerName: 'DeepSeek',
      model: 'm1',
      taskType: 'agent_chat',
      tokensIn: 1000,
      tokensOut: 500,
      reasoningTokens: 100,
      costEstimate: 0.006,
      createdAt: today10,
    })
    usage.record({
      ...base,
      providerId: providerP2.id,
      providerName: 'OpenAI',
      model: 'm2',
      taskType: 'summary_label',
      tokensIn: 2000,
      tokensOut: 0,
      reasoningTokens: 0,
      costEstimate: 0.002,
      status: 'failed',
      errorType: 'server',
      createdAt: today11,
    })
    usage.record({
      ...base,
      providerId: providerP1.id,
      providerName: 'DeepSeek',
      model: 'm1',
      taskType: 'draft_polish',
      tokensIn: 500,
      tokensOut: 200,
      reasoningTokens: 0,
      costEstimate: 0.0026,
      createdAt: yesterday,
    })
    usage.record({
      ...base,
      providerId: providerP1.id,
      providerName: 'DeepSeek',
      model: 'm1',
      taskType: 'agent_chat',
      tokensIn: 100,
      tokensOut: 100,
      reasoningTokens: 0,
      costEstimate: 0.001,
      createdAt: eightDaysAgo,
    })
    usage.record({
      ...base,
      providerId: providerP1.id,
      providerName: 'DeepSeek',
      model: 'm1',
      taskType: 'agent_chat',
      tokensIn: 300,
      tokensOut: 300,
      reasoningTokens: 0,
      costEstimate: 0.003,
      createdAt: lastMonth,
    })

    const today = usage.getUsageSummary('today')
    expect(today.period).toBe('today')
    expect(today.from).toBe(new Date(2026, 11, 22, 0, 0, 0, 0).getTime())
    expect(today.totals.calls).toBe(2)
    expect(today.totals.successCalls).toBe(1)
    expect(today.totals.failedCalls).toBe(1)
    expect(today.totals.cancelledCalls).toBe(0)
    expect(today.totals.tokensIn).toBe(3000)
    expect(today.totals.tokensOut).toBe(500)
    expect(today.totals.reasoningTokens).toBe(100)
    expect(today.totals.totalTokens).toBe(3600)
    expect(today.totals.costEstimate).toBeCloseTo(0.008, 6)
    expect(today.byProvider.map((g) => g.label)).toEqual(['DeepSeek', 'OpenAI'])
    expect(today.byModel.map((g) => g.key)).toEqual(['m1', 'm2'])
    expect(today.byTask.map((g) => g.key).sort()).toEqual(['agent_chat', 'summary_label'])
    expect(today.byTask.find((g) => g.key === 'summary_label')?.label).toBe('摘要与标签')
    expect(today.byDay).toHaveLength(1)
    expect(today.byDay[0]).toMatchObject({ date: '2026-12-22', calls: 2 })

    const week = usage.getUsageSummary('7d')
    expect(week.totals.calls).toBe(3)
    expect(week.totals.tokensIn).toBe(3500)

    const month = usage.getUsageSummary('month')
    expect(month.from).toBe(new Date(2026, 11, 1, 0, 0, 0, 0).getTime())
    expect(month.totals.calls).toBe(4)
    expect(month.totals.costEstimate).toBeCloseTo(0.0116, 6)
  })

  it('exportUsageCsv 字段完整并正确转义逗号与引号', () => {
    const nowMs = new Date(2026, 11, 22, 12, 0, 0).getTime()
    const usage = new UsageService(db, { now: () => nowMs })
    usage.record({
      providerId: 'p1',
      providerName: 'DeepSeek, "Inc"',
      model: 'm1',
      taskType: 'agent_chat',
      thinkingEnabled: true,
      thinkingDepth: 'deep',
      tokensIn: 1000,
      tokensOut: 500,
      reasoningTokens: 120,
      tokensEstimated: true,
      costEstimate: 0.006,
      status: 'success',
      errorType: null,
      durationMs: 320,
      createdAt: new Date(2026, 11, 22, 10, 0, 0).getTime(),
    })
    usage.record({
      providerId: null,
      providerName: 'Local',
      model: 'm2',
      taskType: 'summary_label',
      thinkingEnabled: false,
      thinkingDepth: null,
      tokensIn: 0,
      tokensOut: 0,
      reasoningTokens: 0,
      tokensEstimated: false,
      costEstimate: null,
      status: 'failed',
      errorType: 'timeout',
      durationMs: 10000,
      createdAt: new Date(2026, 11, 22, 11, 0, 0).getTime(),
    })

    const exported = usage.exportUsageCsv({ period: 'today' })
    expect(exported.count).toBe(2)
    expect(exported.filename).toMatch(/^ai-usage-\d{8}-\d{6}\.csv$/)
    const lines = exported.csv.split('\n')
    expect(lines[0]).toBe(
      '时间,配置,模型,任务类型,任务名称,思考开关,思考深度,输入token,输出token,思考token,估算标记,费用,状态,耗时(ms),错误类型',
    )
    expect(lines[1]).toContain('"DeepSeek, ""Inc"""')
    expect(lines[1]).toContain('agent_chat,对话与工具,是,deep,1000,500,120,是,0.006,success,320,')
    expect(lines[2]).toContain('Local,m2,summary_label,摘要与标签,否,,0,0,0,否,未估算,failed,10000,timeout')
    expect(exported.csv).not.toContain('sk-test-key-1234')
  })

  it('exportUsageCsv 对公式起始单元格加单引号防护', () => {
    const nowMs = new Date(2026, 11, 22, 12, 0, 0).getTime()
    const usage = new UsageService(db, { now: () => nowMs })
    usage.record({
      providerId: 'p1',
      providerName: '=SUM(A1)',
      model: '+cmd',
      taskType: 'agent_chat',
      thinkingEnabled: false,
      thinkingDepth: null,
      tokensIn: 1,
      tokensOut: 1,
      reasoningTokens: 0,
      tokensEstimated: false,
      costEstimate: null,
      status: 'success',
      errorType: null,
      durationMs: 1,
      createdAt: new Date(2026, 11, 22, 10, 0, 0).getTime(),
    })
    const exported = usage.exportUsageCsv({ period: 'today' })
    expect(exported.csv).toContain("'=SUM(A1),'+cmd")
  })

  it('清理边界：按 12 个月与最大行数裁剪旧记录', () => {
    const nowMs = new Date(2026, 11, 22, 12, 0, 0).getTime()
    const limited = new UsageService(db, { now: () => nowMs, maxRows: 5, retentionMonths: 12 })
    const base = {
      providerId: 'p1',
      providerName: 'P1',
      model: 'm1',
      taskType: 'agent_chat',
      tokensIn: 1,
      tokensOut: 1,
      reasoningTokens: 0,
      tokensEstimated: false,
      costEstimate: null,
      status: 'success' as const,
      errorType: null,
      durationMs: 1,
    }
    for (let i = 0; i < 7; i += 1) {
      limited.record({ ...base, createdAt: nowMs - (7 - i) * 1000 })
    }
    const rows = usageRows()
    expect(rows).toHaveLength(5)
    expect(rows.map((row) => row.created_at)).toEqual([
      nowMs - 5000,
      nowMs - 4000,
      nowMs - 3000,
      nowMs - 2000,
      nowMs - 1000,
    ])

    // 超过 12 个月的旧记录会被清理
    const oldTime = new Date(2025, 10, 1).getTime()
    limited.record({ ...base, createdAt: oldTime })
    const afterOld = usageRows()
    expect(afterOld.some((row) => row.created_at === oldTime)).toBe(false)
    void clock
  })
})

describe('ai:usage IPC 通道', () => {
  it('返回汇总并导出 CSV', async () => {
    const nowMs = new Date(2026, 11, 22, 12, 0, 0).getTime()
    const handlers = createIpcHandlers(db, { vault, now: () => nowMs })
    const usage = new UsageService(db, { now: () => nowMs })
    usage.record({
      providerId: 'p1',
      providerName: 'DeepSeek',
      model: 'm1',
      taskType: 'agent_chat',
      thinkingEnabled: false,
      thinkingDepth: 'medium',
      tokensIn: 1000,
      tokensOut: 500,
      reasoningTokens: 0,
      tokensEstimated: false,
      costEstimate: 0.006,
      status: 'success',
      errorType: null,
      durationMs: 250,
      createdAt: nowMs,
    })

    const summary = await handlers['ai:usage']({ period: 'today' })
    expect(summary.ok).toBe(true)
    if (summary.ok) {
      expect(summary.summary.totals.calls).toBe(1)
      expect(summary.summary.totals.costEstimate).toBeCloseTo(0.006, 6)
    }

    const bad = await handlers['ai:usage']({ period: 'year' })
    expect(bad.ok).toBe(false)

    const exported = await handlers['ai:usage:export']({ period: 'today' })
    expect(exported.ok).toBe(true)
    if (exported.ok) {
      expect(exported.count).toBe(1)
      expect(exported.csv).toContain('DeepSeek,m1,agent_chat,对话与工具')
      expect(exported.filename).toMatch(/^ai-usage-\d{8}-\d{6}\.csv$/)
    }
  })
})
