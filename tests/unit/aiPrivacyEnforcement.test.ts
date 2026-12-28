import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { VaultService, type CryptoProvider } from '../../src/main/security/vault'
import { ProviderService, ProviderServiceError } from '../../src/main/services/ai/providerService'

const fakeCrypto: CryptoProvider = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
  decrypt: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
}

describe('AI 隐私说明版本门禁', () => {
  let db: Database.Database
  let service: ProviderService
  let providerId: string

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(db, migrations)
    const vault = new VaultService(db, fakeCrypto)
    const now = () => 1_800_000_000_000
    service = new ProviderService(db, { vault, now })
    providerId = service.saveProvider({
      name: 'Local Test',
      baseUrl: 'http://127.0.0.1:1/v1',
      allowLocalGateway: true,
      apiKey: 'sk-test',
      models: ['m1'],
      defaultModel: 'm1',
    }).id
  })

  afterEach(() => {
    db.close()
  })

  it('旧版本确认阻止目标解析、连接测试与配置保存，重新确认后恢复，版本变化后再次阻止', async () => {
    const enforced = new ProviderService(db, {
      vault: new VaultService(db, fakeCrypto),
      now: () => 1_800_000_000_000,
      privacyEnforced: true,
    })

    let error: unknown
    try {
      enforced.resolveChatTarget({ taskType: 'agent_chat' })
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(ProviderServiceError)
    expect((error as ProviderServiceError).code).toBe('privacy_required')
    await expect(enforced.testProviderConnection({ providerId })).rejects.toMatchObject({
      code: 'privacy_required',
    })
    await expect(enforced.listProviderModels({ providerId })).rejects.toMatchObject({
      code: 'privacy_required',
    })
    expect(() =>
      enforced.saveProvider({
        name: 'Blocked',
        baseUrl: 'http://127.0.0.1:1/v1',
        apiKey: 'sk-test',
        allowLocalGateway: true,
      }),
    ).toThrow(/隐私说明/)

    enforced.setAiSetting('privacyAccepted', true)
    expect(enforced.resolveChatTarget({ taskType: 'agent_chat' })).toMatchObject({
      providerId,
      baseUrl: 'http://127.0.0.1:1/v1',
      allowLocalGateway: true,
    })

    db.prepare("UPDATE app_settings SET value_json = '\"old-version\"' WHERE key = 'ai.privacyNoticeVersion'").run()
    expect(() => enforced.resolveChatTarget({ taskType: 'agent_chat' })).toThrow(/隐私说明/)
  })
})
