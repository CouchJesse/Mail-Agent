import http from 'node:http'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { migration0019 } from '../../src/main/db/migrations/0019_ai_local_gateway'
import { VaultService, type CryptoProvider } from '../../src/main/security/vault'
import { AIGateway } from '../../src/main/services/ai/gateway'
import {
  createGuardedAiFetch,
  isExplicitLocalHost,
  isPrivateIpAddress,
} from '../../src/main/services/ai/outboundPolicy'
import { ProviderService } from '../../src/main/services/ai/providerService'

const fakeCrypto: CryptoProvider = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
  decrypt: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
}

interface MockServer {
  origin: string
  url: string
  requests: string[]
  close: () => Promise<void>
}

const servers: MockServer[] = []

async function startServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
): Promise<MockServer> {
  const requests: string[] = []
  const instance = http.createServer((req, res) => {
    requests.push(req.url ?? '')
    handler(req, res)
  })
  await new Promise<void>((resolve) => instance.listen(0, '127.0.0.1', () => resolve()))
  const address = instance.address()
  if (!address || typeof address === 'string') throw new Error('failed to bind server')
  const origin = `http://127.0.0.1:${address.port}`
  const mock: MockServer = {
    origin,
    url: `${origin}/v1`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        instance.closeAllConnections()
        instance.close(() => resolve())
      }),
  }
  servers.push(mock)
  return mock
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()))
})

describe('AI 出站地址策略', () => {
  it('识别 IPv4/IPv6 的回环、私网、链路本地、多播与保留地址', () => {
    for (const address of [
      '127.0.0.1',
      '10.0.0.5',
      '172.16.1.1',
      '192.168.1.2',
      '169.254.169.254',
      '100.64.0.1',
      '::1',
      'fc00::1',
      'fe80::1',
      '::ffff:127.0.0.1',
    ]) {
      expect(isPrivateIpAddress(address), address).toBe(true)
    }
    for (const address of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) {
      expect(isPrivateIpAddress(address), address).toBe(false)
    }
    expect(isExplicitLocalHost('localhost')).toBe(true)
    expect(isExplicitLocalHost('printer.local')).toBe(true)
    expect(isExplicitLocalHost('192.168.1.2')).toBe(true)
    expect(isExplicitLocalHost('api.example.com')).toBe(false)
  })

  it('默认拒绝本机字面量与解析到回环的域名，显式开启本地网关后允许', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"ok":true}')
    })
    const strictFetch = createGuardedAiFetch()
    await expect(strictFetch(`${server.url}/models`)).rejects.toMatchObject({
      code: 'blocked_private_network',
    })
    await expect(
      createGuardedAiFetch()(`http://localhost:${new URL(server.origin).port}/v1/models`),
    ).rejects.toMatchObject({ code: 'blocked_private_network' })
    expect(server.requests).toEqual([])

    const localFetch = createGuardedAiFetch({ allowLocalGateway: true })
    const response = await localFetch(`${server.url}/models`)
    expect(response.status).toBe(200)
    expect(server.requests).toEqual(['/v1/models'])
  })

  it('阻止跨源重定向并允许同源重定向', async () => {
    const target = await startServer((_req, res) => {
      res.writeHead(200)
      res.end('target')
    })
    const source = await startServer((req, res) => {
      if (req.url === '/v1/cross') {
        res.writeHead(302, { location: `${target.origin}/v1/final` })
        res.end()
        return
      }
      if (req.url === '/v1/same') {
        res.writeHead(302, { location: '/v1/final' })
        res.end()
        return
      }
      res.writeHead(200)
      res.end('final')
    })
    const localFetch = createGuardedAiFetch({ allowLocalGateway: true })
    await expect(localFetch(`${source.url}/cross`)).rejects.toMatchObject({ code: 'blocked_redirect' })
    expect(target.requests).toEqual([])

    const sameOrigin = await localFetch(`${source.url}/same`)
    expect(sameOrigin.status).toBe(200)
    expect(await sameOrigin.text()).toBe('final')
    expect(source.requests).toEqual(['/v1/cross', '/v1/same', '/v1/final'])
  })

  it('AIGateway 对出站策略错误不重试，且不请求跨源重定向目标', async () => {
    const target = await startServer((_req, res) => {
      res.writeHead(200)
      res.end('target')
    })
    const source = await startServer((_req, res) => {
      res.writeHead(302, { location: `${target.origin}/v1/chat/completions` })
      res.end()
    })
    const gateway = new AIGateway({ sleep: async () => {} })
    const request = {
      baseUrl: source.url,
      apiKey: 'test',
      model: 'm',
      messages: [{ role: 'user' as const, content: 'hi' }],
    }

    await expect(gateway.run({ ...request, allowLocalGateway: false })).rejects.toMatchObject({
      category: 'policy',
      retryable: false,
    })
    expect(source.requests).toEqual([])

    await expect(gateway.run({ ...request, allowLocalGateway: true })).rejects.toMatchObject({
      category: 'policy',
      retryable: false,
    })
    expect(target.requests).toEqual([])
  })

  it('Provider 连接测试使用保存的本地网关开关，并返回 blocked 分类', async () => {
    const target = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"data":[]}')
    })
    const source = await startServer((_req, res) => {
      res.writeHead(302, { location: `${target.origin}/v1/models` })
      res.end()
    })
    const db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(db, migrations)
    const vault = new VaultService(db, fakeCrypto)
    const service = new ProviderService(db, { vault, now: () => 1_800_000_000_000 })
    const provider = service.saveProvider({
      name: '本地网关',
      baseUrl: source.url,
      apiKey: 'sk-local',
      models: ['m1'],
      allowLocalGateway: true,
    })
    expect(provider.allowLocalGateway).toBe(true)

    const result = await service.testProviderConnection({ providerId: provider.id })
    expect(result).toMatchObject({ ok: false, category: 'blocked' })
    expect(result.message).toContain('跨源重定向')
    expect(target.requests).toEqual([])
    db.close()
  })
})

describe('AI 本地网关开关迁移', () => {
  it('已有 Provider 升级后默认关闭本地访问', () => {
    const db = new Database(':memory:')
    runMigrations(db, migrations.slice(0, 18))
    db.prepare(
      `INSERT INTO ai_providers(id, name, base_url, models_json, enabled, is_default, supports_thinking,
        thinking_profile_json, verified, created_at, updated_at)
       VALUES ('legacy', 'Legacy', 'http://127.0.0.1:11434/v1', '[]', 1, 0, 'unknown', '{}', 0, 1, 1)`,
    ).run()
    migration0019.up(db)
    expect(
      db.prepare("SELECT allow_local_gateway AS allowLocal FROM ai_providers WHERE id = 'legacy'").get(),
    ).toEqual({ allowLocal: 0 })
    db.close()
  })
})
