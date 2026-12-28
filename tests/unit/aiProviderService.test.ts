import http from 'node:http'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { VaultService, type CryptoProvider } from '../../src/main/security/vault'
import {
  ProviderService,
  ProviderServiceError,
  TASK_TYPES,
} from '../../src/main/services/ai/providerService'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'

const fakeCrypto: CryptoProvider = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
  decrypt: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
}

function sseData(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`
}

function replyJson(res: http.ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(value))
}

function replyModels(res: http.ServerResponse, ids: string[]): void {
  replyJson(res, 200, { object: 'list', data: ids.map((id) => ({ id, object: 'model' })) })
}

function replySse(res: http.ServerResponse, chunks: string[]): void {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
  for (const chunk of chunks) res.write(chunk)
  res.end()
}

type Responder = (
  req: http.IncomingMessage,
  res: http.ServerResponse,
  body: Record<string, unknown>,
  url: string,
) => void

interface MockServer {
  url: string
  requests: Array<{ method: string; url: string; headers: http.IncomingHttpHeaders; body: Record<string, unknown> }>
  close: () => Promise<void>
  port: number
}

const servers: MockServer[] = []

async function startServer(): Promise<MockServer> {
  const requests: MockServer['requests'] = []
  let responder: Responder | null = null
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
    req.on('end', () => {
      let body: Record<string, unknown> = {}
      const raw = Buffer.concat(chunks).toString('utf8')
      if (raw) {
        try {
          body = JSON.parse(raw) as Record<string, unknown>
        } catch {
          body = {}
        }
      }
      const url = req.url ?? ''
      requests.push({ method: req.method ?? 'GET', url, headers: req.headers, body })
      if (responder) responder(req, res, body, url)
      else {
        res.writeHead(404, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'not mocked' }))
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('failed to bind server')
  const mock: MockServer = {
    url: `http://127.0.0.1:${address.port}/v1`,
    port: address.port,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
  // 暴露 responder 切换入口
  Object.defineProperty(mock, 'setResponder', {
    value: (fn: Responder) => {
      responder = fn
    },
    enumerable: false,
  })
  servers.push(mock)
  return mock
}

function setResponder(mock: MockServer, fn: Responder): void {
  ;(mock as unknown as { setResponder: (fn: Responder) => void }).setResponder(fn)
}

let db: Database.Database
let vault: VaultService
let clock: number
let server: MockServer
let service: ProviderService

beforeEach(async () => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  vault = new VaultService(db, fakeCrypto)
  clock = 1_700_000_000_000
  server = await startServer()
  service = new ProviderService(db, { vault, now: () => clock })
})

afterEach(async () => {
  await Promise.all(servers.splice(0).map((item) => item.close()))
})

function createProvider(overrides: Record<string, unknown> = {}) {
  return service.saveProvider({
    name: 'DeepSeek',
    baseUrl: server.url,
    allowLocalGateway: true,
    apiKey: 'sk-test-key-1234',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    defaultModel: 'deepseek-chat',
    inputPricePerM: 2,
    outputPricePerM: 8,
    ...overrides,
  })
}

describe('ProviderService 配置 CRUD', () => {
  it('新增配置：Key 只存 Vault 不落库，列表脱敏并返回后四位', () => {
    const created = createProvider({ baseUrl: `${server.url}/` })

    expect(created.isDefault).toBe(true)
    expect(created.enabled).toBe(true)
    expect(created.verified).toBe(false)
    expect(created.baseUrl).toBe(server.url)
    expect(created.keyLast4).toBe('1234')
    expect(created.hasKey).toBe(true)
    expect(created.models).toEqual(['deepseek-chat', 'deepseek-reasoner'])

    const row = db.prepare('SELECT * FROM ai_providers WHERE id = ?').get(created.id) as Record<string, unknown>
    expect(String(row.secret_ref)).not.toBe('')
    expect(JSON.stringify(row)).not.toContain('sk-test-key-1234')
    expect(vault.reveal(String(row.secret_ref))).toBe('sk-test-key-1234')

    const list = service.listProviders()
    expect(list).toHaveLength(1)
    expect(list[0].keyLast4).toBe('1234')
    expect(JSON.stringify(list)).not.toContain('sk-test-key-1234')
  })

  it('校验名称 1–30 且唯一、Base URL 协议、API Key 1–512、默认模型与单价', () => {
    expect(() => createProvider({ name: '' })).toThrow(/名称/)
    expect(() => createProvider({ name: '名'.repeat(31) })).toThrow(/名称/)
    expect(() => createProvider({ baseUrl: 'api.example.com/v1' })).toThrow(/Base URL/)
    expect(() => createProvider({ apiKey: 'k'.repeat(513) })).toThrow(/API Key/)
    expect(() => createProvider({ models: ['m'.repeat(101)] })).toThrow(/模型名/)
    expect(() => createProvider({ models: ['a', 'b'], defaultModel: 'c' })).toThrow(/默认模型/)
    expect(() => createProvider({ inputPricePerM: -1 })).toThrow(/单价/)
    expect(() => createProvider({ outputPricePerM: 10000 })).toThrow(/单价/)

    createProvider({ name: 'DeepSeek' })
    expect(() => createProvider({ name: 'DeepSeek' })).toThrow(/已存在/)
    expect(() => createProvider({ name: 'deepseek' })).toThrow(/已存在/)
  })

  it('更新：不传 Key 保留原 Key，传 Key 替换并更新后四位；默认配置不可停用/删除', () => {
    const first = createProvider({ name: 'P1', apiKey: 'key-aaaa' })
    const second = createProvider({ name: 'P2', apiKey: 'key-bbbb', models: ['m2'], defaultModel: 'm2' })

    expect(second.isDefault).toBe(false)
    expect(second.keyLast4).toBe('bbbb')

    // 不传 apiKey 保留原凭据
    const kept = service.saveProvider({
      id: first.id,
      name: 'P1 改名',
      baseUrl: server.url,
      models: ['deepseek-chat', 'deepseek-reasoner'],
      defaultModel: 'deepseek-chat',
    })
    expect(kept.keyLast4).toBe('aaaa')
    expect(kept.name).toBe('P1 改名')
    const firstRow = db.prepare('SELECT secret_ref FROM ai_providers WHERE id = ?').get(first.id) as { secret_ref: string }
    expect(vault.reveal(firstRow.secret_ref)).toBe('key-aaaa')

    // 传 apiKey 替换
    const replaced = service.saveProvider({ id: second.id, name: 'P2', baseUrl: server.url, apiKey: 'key-cccc', models: ['m2'], defaultModel: 'm2' })
    expect(replaced.keyLast4).toBe('cccc')
    const secondRow = db.prepare('SELECT secret_ref FROM ai_providers WHERE id = ?').get(second.id) as { secret_ref: string }
    expect(vault.reveal(secondRow.secret_ref)).toBe('key-cccc')

    // 默认配置不可停用
    expect(() => service.saveProvider({ id: first.id, name: 'P1 改名', baseUrl: server.url, enabled: false })).toThrow(/默认配置/)

    // 切换默认后原默认可停用
    const newDefault = service.saveProvider({ id: second.id, name: 'P2', baseUrl: server.url, isDefault: true })
    expect(newDefault.isDefault).toBe(true)
    const old = service.listProviders().find((item) => item.id === first.id)
    expect(old?.isDefault).toBe(false)
    const disabled = service.saveProvider({ id: first.id, name: 'P1 改名', baseUrl: server.url, enabled: false })
    expect(disabled.enabled).toBe(false)

    // 删除默认配置被拒
    expect(() => service.deleteProvider(second.id)).toThrow(/默认配置/)
  })

  it('删除被任务路由引用的配置时清理路由并返回回退清单', () => {
    const p1 = createProvider({ name: 'P1' })
    const p2 = createProvider({ name: 'P2', models: ['m2'], defaultModel: 'm2' })
    service.setTaskRoute({ taskType: 'agent_chat', providerId: p2.id, model: 'm2' })

    const result = service.deleteProvider(p2.id)
    expect(result.deletedId).toBe(p2.id)
    expect(result.revertedRoutes).toEqual(['agent_chat'])

    const routes = service.getTaskRoutes()
    const agent = routes.routes.find((item) => item.taskType === 'agent_chat')
    expect(agent?.providerId).toBeNull()
    expect(agent?.resolved.providerId).toBe(p1.id)

    const secretRow = db.prepare('SELECT COUNT(*) AS c FROM secrets').get() as { c: number }
    expect(secretRow.c).toBe(1)
  })
})

describe('ProviderService 连通性测试与模型列表', () => {
  it('/models 成功：返回耗时与模型数，更新 verified/last_test_*，不写 ai_usage', async () => {
    let seenAuth = ''
    setResponder(server, (req, res, _body, url) => {
      seenAuth = String(req.headers.authorization ?? '')
      if (url.endsWith('/models')) {
        replyModels(res, ['deepseek-chat', 'deepseek-reasoner'])
        return
      }
      replyJson(res, 404, {})
    })
    const provider = createProvider()

    const result = await service.testProviderConnection({ providerId: provider.id })
    expect(result.ok).toBe(true)
    expect(result.category).toBe('ok')
    expect(result.httpStatus).toBe(200)
    expect(result.via).toBe('models')
    expect(result.modelCount).toBe(2)
    expect(result.latencyMs).toBeGreaterThanOrEqual(0)
    expect(seenAuth).toBe('Bearer sk-test-key-1234')

    const row = db.prepare('SELECT verified, last_test_at, last_test_result FROM ai_providers WHERE id = ?').get(provider.id) as {
      verified: number
      last_test_at: number
      last_test_result: string
    }
    expect(row.verified).toBe(1)
    expect(row.last_test_at).toBe(clock)
    expect(JSON.parse(row.last_test_result).ok).toBe(true)
    expect(row.last_test_result).not.toContain('sk-test-key-1234')

    const usage = db.prepare('SELECT COUNT(*) AS c FROM ai_usage').get() as { c: number }
    expect(usage.c).toBe(0)
  })

  it('错误分类矩阵：401/403、404、429、400、5xx、网络、超时', async () => {
    const inline = (timeoutMs?: number) =>
      service.testProviderConnection({
        baseUrl: server.url,
        apiKey: 'sk-x',
        model: 'm1',
        allowLocalGateway: true,
        ...(timeoutMs ? { timeoutMs } : {}),
      })

    setResponder(server, (req, res, _body, url) => {
      if (url.endsWith('/models')) {
        replyJson(res, 401, { error: 'invalid key' })
        return
      }
      replyJson(res, 401, {})
    })
    expect((await inline()).category).toBe('auth')

    setResponder(server, (req, res) => replyJson(res, 403, {}))
    expect((await inline()).category).toBe('auth')

    setResponder(server, (req, res) => replyJson(res, 429, {}))
    const rate = await inline()
    expect(rate.category).toBe('rate_limit')
    expect(rate.ok).toBe(false)

    setResponder(server, (req, res) => replyJson(res, 400, {}))
    expect((await inline()).category).toBe('bad_request')

    setResponder(server, (req, res) => replyJson(res, 503, {}))
    expect((await inline()).category).toBe('server')

    // /models 404 后回退最小对话请求也 404 → 地址或模型不存在
    setResponder(server, (req, res) => replyJson(res, 404, {}))
    const notFound = await inline()
    expect(notFound.category).toBe('not_found')
    expect(notFound.ok).toBe(false)

    // 网络不可达
    const closed = await startServer()
    const closedPort = closed.port
    await closed.close()
    const networkUrl = `http://127.0.0.1:${closedPort}/v1`
    // 已关闭服务器仍可能复用端口，使用不可路由端口更稳定
    const unreachable = await service
      .testProviderConnection({
        baseUrl: 'http://127.0.0.1:1/v1',
        apiKey: 'k',
        model: 'm',
        timeoutMs: 800,
        allowLocalGateway: true,
      })
      .catch((error) => error)
    if (unreachable instanceof Error) throw unreachable
    expect(['network', 'timeout']).toContain(unreachable.category)
    void networkUrl

    // 超时
    setResponder(server, (_req, res) => {
      setTimeout(() => {
        try {
          replyJson(res, 200, { data: [] })
        } catch {
          // 连接已关闭
        }
      }, 300)
    })
    const timeout = await inline(40)
    expect(timeout.category).toBe('timeout')
    expect(timeout.ok).toBe(false)
  })

  it('/models 返回 405 时回退最小对话请求；模型列表接口不支持时提示手动输入', async () => {
    let chatBody: Record<string, unknown> | null = null
    setResponder(server, (req, res, body, url) => {
      if (url.endsWith('/models')) {
        res.writeHead(405, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'method not allowed' }))
        return
      }
      if (url.endsWith('/chat/completions')) {
        chatBody = body
        replyJson(res, 200, { choices: [{ message: { role: 'assistant', content: 'pong' } }] })
        return
      }
      replyJson(res, 404, {})
    })
    const provider = createProvider({ models: ['qwen2.5'], defaultModel: 'qwen2.5' })

    const result = await service.testProviderConnection({ providerId: provider.id })
    expect(result.ok).toBe(true)
    expect(result.via).toBe('chat')
    expect(chatBody).not.toBeNull()
    expect(chatBody!.model).toBe('qwen2.5')
    expect(chatBody!.stream).toBe(false)

    const models = await service.listProviderModels({ providerId: provider.id })
    expect(models.fallback).toBe(true)
    expect(models.source).toBe('manual')
    expect(models.models).toEqual(['qwen2.5'])
  })

  it('获取模型列表解析 data[].id 并去重；失败保留已有模型与错误分类', async () => {
    setResponder(server, (req, res, _body, url) => {
      if (url.endsWith('/models')) {
        replyModels(res, ['gpt-4o-mini', 'gpt-4o', 'gpt-4o'])
        return
      }
      replyJson(res, 404, {})
    })
    const provider = createProvider({ models: [], defaultModel: null })
    const okResult = await service.listProviderModels({ providerId: provider.id })
    expect(okResult.models).toEqual(['gpt-4o-mini', 'gpt-4o'])
    expect(okResult.source).toBe('api')
    expect(okResult.fallback).toBe(false)
    expect(okResult.category).toBe('ok')

    setResponder(server, (req, res) => replyJson(res, 500, {}))
    const failed = await service.listProviderModels({ providerId: provider.id })
    expect(failed.source).toBe('manual')
    expect(failed.fallback).toBe(true)
    expect(failed.category).toBe('server')
    expect(failed.models).toEqual([])
  })

  it('思考能力探测：返回 reasoning 记 yes，400 记 no 并写回配置', async () => {
    setResponder(server, (req, res, body, url) => {
      if (url.endsWith('/models')) {
        replyModels(res, ['deepseek-reasoner'])
        return
      }
      if (url.endsWith('/chat/completions')) {
        if (body.stream === true) {
          replySse(res, [
            sseData({ choices: [{ delta: { reasoning_content: '先算 1+1' } }] }),
            sseData({ choices: [{ delta: { content: '等于 2' } }] }),
            sseData({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 3, reasoning_tokens: 2 } }),
            'data: [DONE]\n\n',
          ])
          return
        }
        replyJson(res, 200, { choices: [{ message: { content: 'pong' } }] })
        return
      }
      replyJson(res, 404, {})
    })
    const provider = createProvider({ name: 'Reasoner', models: ['deepseek-reasoner'], defaultModel: 'deepseek-reasoner' })
    const yes = await service.testProviderConnection({ providerId: provider.id, model: 'deepseek-reasoner', probeThinking: true })
    expect(yes.ok).toBe(true)
    expect(yes.probe?.supportsThinking).toBe('yes')
    expect(yes.supportsThinking).toBe('yes')
    const row = db.prepare('SELECT supports_thinking, last_test_result FROM ai_providers WHERE id = ?').get(provider.id) as {
      supports_thinking: string
      last_test_result: string
    }
    expect(row.supports_thinking).toBe('yes')
    expect(JSON.parse(row.last_test_result).probe.supportsThinking).toBe('yes')

    const provider2 = createProvider({ name: 'NoThink', models: ['plain-model'], defaultModel: 'plain-model' })
    setResponder(server, (req, res, body, url) => {
      if (url.endsWith('/models')) {
        replyModels(res, ['plain-model'])
        return
      }
      if (url.endsWith('/chat/completions')) {
        if (body.stream === true) {
          replyJson(res, 400, { error: { message: 'unknown parameter enable_thinking' } })
          return
        }
        replyJson(res, 200, { choices: [{ message: { content: 'pong' } }] })
        return
      }
      replyJson(res, 404, {})
    })
    const no = await service.testProviderConnection({ providerId: provider2.id, model: 'plain-model', probeThinking: true })
    expect(no.probe?.supportsThinking).toBe('no')
    expect(no.supportsThinking).toBe('no')
    const row2 = db.prepare('SELECT supports_thinking FROM ai_providers WHERE id = ?').get(provider2.id) as { supports_thinking: string }
    expect(row2.supports_thinking).toBe('no')
  })
})

describe('ProviderService 任务路由与解析', () => {
  it('无可用配置时 resolveChatTarget 抛出 no_provider', () => {
    try {
      service.resolveChatTarget({ taskType: 'agent_chat' })
      throw new Error('应当抛出错误')
    } catch (error) {
      expect(error).toBeInstanceOf(ProviderServiceError)
      expect((error as ProviderServiceError).code).toBe('no_provider')
    }
    expect(service.checkAiAvailable().configured).toBe(false)
  })

  it('任务路由绑定校验、停用回退默认与思考覆盖优先级', () => {
    const p1 = createProvider({ name: 'P1', apiKey: 'k-p1', models: ['m1', 'm2'], defaultModel: 'm1' })
    const p2 = createProvider({ name: 'P2', apiKey: 'k-p2', models: ['r1'], defaultModel: 'r1' })
    expect(service.checkAiAvailable()).toMatchObject({ configured: true, providerId: p1.id, model: 'm1' })

    const route = service.setTaskRoute({
      taskType: 'agent_chat',
      providerId: p2.id,
      model: 'r1',
      thinkingEnabled: true,
      thinkingDepth: 'deep',
    })
    expect(route.taskType).toBe('agent_chat')
    expect(route.providerId).toBe(p2.id)
    expect(route.resolved.providerId).toBe(p2.id)
    expect(route.resolved.model).toBe('r1')
    expect(route.resolved.thinkingEnabled).toBe(true)
    expect(route.resolved.thinkingDepth).toBe('deep')

    // 模型必须在配置的模型列表中
    expect(() => service.setTaskRoute({ taskType: 'agent_chat', providerId: p2.id, model: 'm1' })).toThrow(/模型/)
    // 不存在的配置
    expect(() => service.setTaskRoute({ taskType: 'agent_chat', providerId: 'missing', model: 'm1' })).toThrow(ProviderServiceError)

    const target = service.resolveChatTarget({ taskType: 'agent_chat' })
    expect(target).toMatchObject({ providerId: p2.id, model: 'r1', apiKey: 'k-p2' })
    expect(target.thinking.enabled).toBe(true)
    expect(target.thinking.depth).toBe('deep')

    // 单次请求覆盖任务路由
    const override = service.resolveChatTarget({ taskType: 'agent_chat', thinking: { enabled: false, depth: 'shallow' } })
    expect(override.thinking.enabled).toBe(false)
    expect(override.thinking.depth).toBe('shallow')

    // 默认任务：跟随默认配置与全局默认（关闭 / medium）
    const summary = service.resolveChatTarget({ taskType: 'summary_label' })
    expect(summary).toMatchObject({ providerId: p1.id, model: 'm1', apiKey: 'k-p1' })
    expect(summary.thinking.enabled).toBe(false)
    expect(summary.thinking.depth).toBe('medium')

    // 显式指定配置与模型
    const explicit = service.resolveChatTarget({ taskType: 'summary_label', providerId: p1.id, model: 'm2' })
    expect(explicit.model).toBe('m2')

    // 任务路由思考为 NULL → 跟随全局
    service.setTaskRoute({ taskType: 'draft_polish', providerId: p1.id, model: 'm1', thinkingEnabled: null, thinkingDepth: null })
    expect(service.getAiSettings()).toMatchObject({ thinkingGlobalEnabled: false, thinkingGlobalDepth: 'medium' })
    service.setAiSetting('thinkingGlobalEnabled', true)
    service.setAiSetting('thinkingGlobalDepth', 'shallow')
    const draft = service.resolveChatTarget({ taskType: 'draft_polish' })
    expect(draft.thinking.enabled).toBe(true)
    expect(draft.thinking.depth).toBe('shallow')

    // 停用 p2 后，绑定的路由执行时回退默认并给出警告
    service.saveProvider({ id: p2.id, name: 'P2', baseUrl: server.url, models: ['r1'], defaultModel: 'r1', enabled: false })
    const routes = service.getTaskRoutes()
    expect(routes.routes.map((item) => item.taskType)).toEqual([...TASK_TYPES])
    const agent = routes.routes.find((item) => item.taskType === 'agent_chat')
    expect(agent?.providerId).toBe(p2.id)
    expect(agent?.resolved.providerId).toBe(p1.id)
    expect(agent?.resolved.model).toBe('m1')
    expect(agent?.resolved.warning).toMatch(/回退/)
    expect(routes.defaultProviderId).toBe(p1.id)

    const fallbackTarget = service.resolveChatTarget({ taskType: 'agent_chat' })
    expect(fallbackTarget.providerId).toBe(p1.id)
    expect(fallbackTarget.fallbackToDefault).toBe(true)
    expect(fallbackTarget.warning).toMatch(/回退/)

    // 停用配置不可绑定到路由
    expect(() => service.setTaskRoute({ taskType: 'summary_label', providerId: p2.id, model: 'r1' })).toThrow(/停用/)
  })

  it('AI 设置默认值与校验', () => {
    expect(service.getAiSettings()).toEqual({
      thinkingGlobalEnabled: false,
      thinkingGlobalDepth: 'medium',
      redactionEnabled: true,
      redactionAttachmentsOnly: false,
      attachmentAnalysis: true,
      autoLabelEnabled: true,
      correctionEnabled: true,
      privacyAcceptedAt: null,
      privacyNoticeVersion: null,
      redactionDisabledAt: null,
    })
    expect(() => service.setAiSetting('redactionEnabled', false)).toThrow(/confirmRedactionOff|确认/)
    const next = service.setAiSetting('redactionEnabled', false, { confirmRedactionOff: true })
    expect(next.redactionEnabled).toBe(false)
    expect(() => service.setAiSetting('thinkingGlobalDepth', 'ultra' as never)).toThrow(ProviderServiceError)
    expect(() => service.setAiSetting('notAKey' as never, true)).toThrow(ProviderServiceError)
    expect(() => service.setAiSetting('redactionEnabled', 'yes' as never)).toThrow(/布尔/)
  })
})

describe('ai IPC 通道', () => {
  it('providers:save/list/test/delete、routes:get/set、settings:get/set 与 ai:test 接通', async () => {
    setResponder(server, (req, res, _body, url) => {
      if (url.endsWith('/models')) {
        replyModels(res, ['m1'])
        return
      }
      replyJson(res, 404, {})
    })
    const handlers = createIpcHandlers(db, { vault, now: () => clock })

    const privacy = await handlers['ai:settings:set']({ key: 'privacyAccepted', value: true })
    expect(privacy.ok).toBe(true)

    const before = await handlers['ai:test']()
    expect(before.ok).toBe(false)
    if (!before.ok) expect(before.code).toBe('NOT_AVAILABLE')

    const saved = await handlers['ai:providers:save']({
      name: 'IPC 配置',
      baseUrl: server.url,
      apiKey: 'sk-ipc-secret-9999',
      models: ['m1'],
      defaultModel: 'm1',
      allowLocalGateway: true,
    })
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    const providerId = saved.provider.id
    expect(saved.provider.keyLast4).toBe('9999')
    expect(JSON.stringify(saved)).not.toContain('sk-ipc-secret-9999')

    const list = await handlers['ai:providers:list']()
    expect(list.ok).toBe(true)
    expect(JSON.stringify(list)).not.toContain('sk-ipc-secret-9999')

    const tested = await handlers['ai:providers:test']({ providerId })
    expect(tested.ok).toBe(true)
    if (tested.ok) {
      expect(tested.result.ok).toBe(true)
      expect(tested.provider?.verified).toBe(true)
    }

    const after = await handlers['ai:test']()
    expect(after.ok).toBe(true)

    const routesBefore = await handlers['ai:routes:get']()
    expect(routesBefore.ok).toBe(true)
    if (routesBefore.ok) expect(routesBefore.routes).toHaveLength(4)

    const routeSet = await handlers['ai:routes:set']({
      taskType: 'draft_polish',
      providerId,
      model: 'm1',
      thinkingEnabled: false,
      thinkingDepth: 'shallow',
    })
    expect(routeSet.ok).toBe(true)
    if (routeSet.ok) {
      expect(routeSet.route.resolved.providerId).toBe(providerId)
      expect(routeSet.route.resolved.thinkingDepth).toBe('shallow')
    }

    const invalidRoute = await handlers['ai:routes:set']({ taskType: 'unknown_task' })
    expect(invalidRoute.ok).toBe(false)

    const settings = await handlers['ai:settings:get']()
    expect(settings.ok).toBe(true)
    if (settings.ok) expect(settings.settings.redactionEnabled).toBe(true)

    const deniedOff = await handlers['ai:settings:set']({ key: 'redactionEnabled', value: false })
    expect(deniedOff.ok).toBe(false)
    if (!deniedOff.ok) expect(deniedOff.code).toBe('VALIDATION_ERROR')
    const updated = await handlers['ai:settings:set']({
      key: 'redactionEnabled',
      value: false,
      confirmRedactionOff: true,
    })
    expect(updated.ok).toBe(true)
    if (updated.ok) {
      expect(updated.settings.redactionEnabled).toBe(false)
      expect(updated.settings.redactionDisabledAt).toBe(clock)
    }

    const badSetting = await handlers['ai:settings:set']({ key: 'thinkingGlobalDepth', value: 'ultra' })
    expect(badSetting.ok).toBe(false)
    if (!badSetting.ok) expect(badSetting.code).toBe('VALIDATION_ERROR')

    const deleteDefault = await handlers['ai:providers:delete']({ id: providerId })
    expect(deleteDefault.ok).toBe(false)
    if (!deleteDefault.ok) expect(deleteDefault.code).toBe('VALIDATION_ERROR')
  })
})
