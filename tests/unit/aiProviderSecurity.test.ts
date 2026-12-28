import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { VaultService, type CryptoProvider } from '../../src/main/security/vault'
import { ProviderService } from '../../src/main/services/ai/providerService'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'

const fakeCrypto: CryptoProvider = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
  decrypt: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
}

interface FetchCall {
  url: string
  headers: Headers
}

let db: Database.Database
let vault: VaultService
let calls: FetchCall[]
let service: ProviderService

const fetchMock = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const headers = new Headers(init?.headers)
  calls.push({ url: String(input), headers })
  return new Response(JSON.stringify({ object: 'list', data: [{ id: 'm1', object: 'model' }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}) as typeof fetch

beforeEach(() => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  vault = new VaultService(db, fakeCrypto)
  calls = []
  service = new ProviderService(db, { vault, fetchImpl: fetchMock, now: () => 1_700_000_000_000 })
})

afterEach(() => {
  db.close()
})

function saveProvider(overrides: Record<string, unknown> = {}) {
  return service.saveProvider({
    name: '安全测试',
    baseUrl: 'https://api.example.com/v1',
    apiKey: 'sk-original-secret-1234',
    models: ['m1'],
    defaultModel: 'm1',
    ...overrides,
  })
}

describe('SEC-01 AI Provider 凭据与 Base URL 绑定', () => {
  it('拒绝远程明文 HTTP、带用户名密码以及未显式放行的本地 Base URL', () => {
    expect(() => saveProvider({ baseUrl: 'http://api.example.com/v1' })).toThrow(/HTTPS/)
    expect(() => saveProvider({ baseUrl: 'https://user:pass@api.example.com/v1' })).toThrow(/用户名或密码/)
    expect(() => saveProvider({ baseUrl: 'https://api.example.com/v1' })).not.toThrow()
    expect(() => saveProvider({ name: '本地模型', baseUrl: 'http://127.0.0.1:11434/v1' })).toThrow(/本机或私网/)
    expect(() =>
      saveProvider({ name: '内网模型', baseUrl: 'https://10.0.0.8/v1' }),
    ).toThrow(/本机或私网/)
    expect(() =>
      saveProvider({ name: '元数据地址', baseUrl: 'https://169.254.169.254/v1' }),
    ).toThrow(/本机或私网/)
    expect(() =>
      saveProvider({
        name: '本地模型',
        baseUrl: 'http://127.0.0.1:11434/v1',
        allowLocalGateway: true,
      }),
    ).not.toThrow()
    expect(() =>
      saveProvider({
        name: '本地模型二',
        baseUrl: 'http://localhost:11434/v1',
        allowLocalGateway: true,
      }),
    ).not.toThrow()
  })

  it('已有配置更换 origin 且未重新输入 API Key 时拒绝测试与获取模型，且不发起网络请求', async () => {
    const provider = saveProvider()
    calls.length = 0

    await expect(
      service.testProviderConnection({ providerId: provider.id, baseUrl: 'https://attacker.example/v1' }),
    ).rejects.toThrow(/重新输入 API Key/)
    await expect(
      service.listProviderModels({ providerId: provider.id, baseUrl: 'https://attacker.example/v1' }),
    ).rejects.toThrow(/重新输入 API Key/)

    expect(calls).toEqual([])
  })

  it('同一 origin 下更换路径仍可使用已保存 Key；更换 origin 且显式传入新 Key 时只使用新 Key', async () => {
    const provider = saveProvider()
    calls.length = 0

    const sameOrigin = await service.testProviderConnection({
      providerId: provider.id,
      baseUrl: 'https://api.example.com/v2',
    })
    expect(sameOrigin.ok).toBe(true)
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://api.example.com/v2/models')
    expect(calls[0].headers.get('authorization')).toBe('Bearer sk-original-secret-1234')

    calls.length = 0
    const inline = await service.testProviderConnection({
      providerId: provider.id,
      baseUrl: 'https://other.example/v1',
      apiKey: 'sk-inline-only-5678',
    })
    expect(inline.ok).toBe(true)
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://other.example/v1/models')
    expect(calls[0].headers.get('authorization')).toBe('Bearer sk-inline-only-5678')
    expect(calls[0].headers.get('authorization')).not.toContain('sk-original')
    const row = db.prepare('SELECT base_url, secret_ref FROM ai_providers WHERE id = ?').get(provider.id) as {
      base_url: string
      secret_ref: string
    }
    expect(row.base_url).toBe('https://api.example.com/v1')
    expect(vault.reveal(row.secret_ref)).toBe('sk-original-secret-1234')
  })

  it('保存配置时更换 origin 必须重新输入 Key，传入新 Key 后才允许迁移并替换凭据', () => {
    const provider = saveProvider()
    expect(() =>
      service.saveProvider({
        id: provider.id,
        name: '安全测试',
        baseUrl: 'https://attacker.example/v1',
        models: ['m1'],
        defaultModel: 'm1',
      }),
    ).toThrow(/重新输入 API Key/)

    const updated = service.saveProvider({
      id: provider.id,
      name: '安全测试',
      baseUrl: 'https://attacker.example/v1',
      apiKey: 'sk-new-secret-9999',
      models: ['m1'],
      defaultModel: 'm1',
    })
    expect(updated.baseUrl).toBe('https://attacker.example/v1')
    expect(updated.keyLast4).toBe('9999')
    const row = db.prepare('SELECT secret_ref FROM ai_providers WHERE id = ?').get(provider.id) as { secret_ref: string }
    expect(vault.reveal(row.secret_ref)).toBe('sk-new-secret-9999')
  })

  it('IPC ai:providers:test 对跨 origin 复用已保存 Key 返回 VALIDATION_ERROR 且不发起请求', async () => {
    const provider = saveProvider()
    const handlers = createIpcHandlers(db, { vault, ai: service, now: () => 1_700_000_000_000 })
    calls.length = 0

    const denied = await handlers['ai:providers:test']({
      providerId: provider.id,
      baseUrl: 'https://attacker.example/v1',
    })
    expect(denied).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
    expect(calls).toEqual([])

    const deniedModels = await handlers['ai:providers:models']({
      providerId: provider.id,
      baseUrl: 'https://attacker.example/v1',
    })
    expect(deniedModels).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
    expect(calls).toEqual([])
  })
})
