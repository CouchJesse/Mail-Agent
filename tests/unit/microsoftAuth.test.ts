import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createHash } from 'node:crypto'
import Database from 'better-sqlite3'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { VaultService, type CryptoProvider } from '../../src/main/security/vault'
import { AuthExpiredError } from '../../src/shared/errors'
import {
  MicrosoftAuthService,
  generatePkcePair,
  buildMicrosoftAuthorizeUrl,
  normalizeMicrosoftTenant,
  MICROSOFT_SCOPES,
  type MsalPublicClientLike,
  type MsalAuthResult,
  type AuthorizationRequestResult,
} from '../../src/main/services/auth/MicrosoftAuthService'

const fakeCrypto: CryptoProvider = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from('enc:' + plain, 'utf8'),
  decrypt: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
}

function result(accessToken: string, expiresOn: Date): MsalAuthResult {
  return { accessToken, expiresOn, account: { homeAccountId: 'user-1' }, idTokenClaims: { preferred_username: 'u@example.com' } }
}

describe('PKCE and authorize URL', () => {
  it('generates a verifier with a sha256 base64url challenge', () => {
    const a = generatePkcePair()
    const b = generatePkcePair()
    expect(a.verifier.length).toBeGreaterThanOrEqual(43)
    expect(a.verifier.length).toBeLessThanOrEqual(128)
    expect(a.challenge).toBe(createHash('sha256').update(a.verifier).digest('base64url'))
    expect(a.verifier).not.toBe(b.verifier)
  })

  it('builds the authorize URL with required oauth parameters', () => {
    const url = new URL(buildMicrosoftAuthorizeUrl({
      clientId: 'client-123',
      scopes: MICROSOFT_SCOPES,
      redirectUri: 'http://127.0.0.1:53682/callback',
      state: 'state-1',
      codeChallenge: 'challenge-1',
    }))
    expect(url.origin + url.pathname).toBe('https://login.microsoftonline.com/common/oauth2/v2.0/authorize')
    expect(url.searchParams.get('client_id')).toBe('client-123')
    expect(url.searchParams.get('response_type')).toBe('code')
    expect(url.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:53682/callback')
    expect(url.searchParams.get('code_challenge')).toBe('challenge-1')
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(url.searchParams.get('state')).toBe('state-1')
    for (const scope of ['Mail.ReadWrite', 'Mail.Send', 'offline_access', 'User.Read']) {
      expect(MICROSOFT_SCOPES).toContain(scope)
      expect(url.searchParams.get('scope')).toContain(scope)
    }
    // 最小权限：默认不申请日历与联系人写权限
    for (const scope of ['Calendars.ReadWrite', 'Contacts.ReadWrite']) {
      expect(MICROSOFT_SCOPES).not.toContain(scope)
      expect(url.searchParams.get('scope')).not.toContain(scope)
    }
  })

  it('校验 tenant 白名单、GUID 与域名格式并拒绝路径注入', () => {
    expect(normalizeMicrosoftTenant(undefined)).toBe('common')
    expect(normalizeMicrosoftTenant('organizations')).toBe('organizations')
    expect(normalizeMicrosoftTenant('consumers')).toBe('consumers')
    expect(normalizeMicrosoftTenant('11111111-2222-3333-4444-555555555555')).toBe('11111111-2222-3333-4444-555555555555')
    expect(normalizeMicrosoftTenant('contoso.onmicrosoft.com')).toBe('contoso.onmicrosoft.com')
    for (const tenant of ['../evil', 'common/../../evil', 'contoso.com?x=1', 'a', 'evil#fragment', 'a'.repeat(300)]) {
      expect(() => normalizeMicrosoftTenant(tenant)).toThrow(/租户/)
    }
    expect(() => buildMicrosoftAuthorizeUrl({
      clientId: 'client-123',
      tenant: '../evil',
      scopes: MICROSOFT_SCOPES,
      redirectUri: 'http://127.0.0.1:53682/callback',
      state: 'state-1',
      codeChallenge: 'challenge-1',
    })).toThrow(/租户/)
  })
})

describe('MicrosoftAuthService', () => {
  let db: Database.Database
  let vault: VaultService
  const NOW = 1_800_000_000_000

  beforeEach(() => {
    db = new Database(':memory:'); db.pragma('foreign_keys = ON'); runMigrations(db, migrations)
    vault = new VaultService(db, fakeCrypto)
  })

  function createFakeApp() {
    const app: MsalPublicClientLike & { acquireTokenByCode: ReturnType<typeof vi.fn>; acquireTokenSilent: ReturnType<typeof vi.fn> } = {
      acquireTokenByCode: vi.fn(async () => result('at-live-token', new Date(NOW + 3_600_000))),
      acquireTokenSilent: vi.fn(async () => result('at-refreshed', new Date(NOW + 7_200_000))),
      getTokenCache: () => ({ serialize: () => JSON.stringify({ cache: 'serialized-token-cache' }) }),
    }
    return app
  }

  const REDIRECT = 'http://127.0.0.1:53682/callback'

  async function startRequest(svc: MicrosoftAuthService, redirectUri = REDIRECT): Promise<AuthorizationRequestResult> {
    return svc.createAuthorizationRequest(redirectUri)
  }

  it('creates an authorization request with state and S256 challenge without exposing verifier', async () => {
    const svc = new MicrosoftAuthService(vault, { clientId: 'client-123', createApp: () => createFakeApp(), now: () => NOW })
    const request = await startRequest(svc)
    const url = new URL(request.url)
    expect(url.searchParams.get('client_id')).toBe('client-123')
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    const challenge = url.searchParams.get('code_challenge') ?? ''
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(url.searchParams.get('state')).toBe(request.state)
    expect(request.state.length).toBeGreaterThan(0)
    expect(request.expiresInMs).toBeGreaterThan(0)
    expect('verifier' in request).toBe(false)

    const second = await startRequest(svc)
    expect(second.state).not.toBe(request.state)
    expect(new URL(second.url).searchParams.get('code_challenge')).not.toBe(challenge)
  })

  it('exchanges the code with the stored verifier and rejects missing/wrong/replayed state', async () => {
    const app = createFakeApp()
    const svc = new MicrosoftAuthService(vault, { clientId: 'client-123', createApp: () => app, now: () => NOW })
    const request = await startRequest(svc)
    const challenge = new URL(request.url).searchParams.get('code_challenge') ?? ''

    await expect(svc.completeAuthorization({ code: 'c', state: '', redirectUri: REDIRECT }))
      .rejects.toThrow(/state/)
    await expect(svc.completeAuthorization({ code: 'c', state: 'forged-state', redirectUri: REDIRECT }))
      .rejects.toThrow(/state/)
    expect(app.acquireTokenByCode).not.toHaveBeenCalled()

    const completed = await svc.completeAuthorization({ code: 'auth-code', state: request.state, redirectUri: REDIRECT })
    expect(app.acquireTokenByCode).toHaveBeenCalledTimes(1)
    const call = app.acquireTokenByCode.mock.calls[0][0] as { code: string; codeVerifier?: string; redirectUri: string }
    expect(call).toMatchObject({ code: 'auth-code', redirectUri: REDIRECT })
    expect(createHash('sha256').update(call.codeVerifier ?? '').digest('base64url')).toBe(challenge)

    // 重放同一 state 必须失败且不再调用令牌交换
    await expect(svc.completeAuthorization({ code: 'auth-code', state: request.state, redirectUri: REDIRECT }))
      .rejects.toThrow(/state/)
    expect(app.acquireTokenByCode).toHaveBeenCalledTimes(1)

    const row = db.prepare('SELECT cipher FROM secrets WHERE ref = ?').get(completed.secretRef) as { cipher: string }
    expect(row.cipher).not.toContain('at-live-token')
    expect(vault.reveal(completed.secretRef)).toContain('at-live-token')
  })

  it('rejects expired state and mismatched redirectUri without calling token exchange', async () => {
    const app = createFakeApp()
    let clock = NOW
    const svc = new MicrosoftAuthService(vault, { clientId: 'client-123', createApp: () => app, now: () => clock })
    const expired = await startRequest(svc)
    clock = NOW + 11 * 60_000
    await expect(svc.completeAuthorization({ code: 'c', state: expired.state, redirectUri: REDIRECT }))
      .rejects.toThrow(/state|过期/)
    expect(app.acquireTokenByCode).not.toHaveBeenCalled()

    const mismatched = await startRequest(svc)
    await expect(svc.completeAuthorization({ code: 'c', state: mismatched.state, redirectUri: 'http://127.0.0.1:9999/callback' }))
      .rejects.toThrow(/redirectUri/)
    expect(app.acquireTokenByCode).not.toHaveBeenCalled()
  })

  it('exchanges the code, stores tokens encrypted in vault and returns cached tokens until expiry', async () => {
    const app = createFakeApp()
    const svc = new MicrosoftAuthService(vault, { clientId: 'client-123', createApp: () => app, now: () => NOW })
    const request = await startRequest(svc)
    const completed = await svc.completeAuthorization({ code: 'auth-code', state: request.state, redirectUri: REDIRECT })
    expect(app.acquireTokenByCode).toHaveBeenCalledWith(expect.objectContaining({ code: 'auth-code', redirectUri: REDIRECT }))
    expect(typeof (app.acquireTokenByCode.mock.calls[0][0] as { codeVerifier?: string }).codeVerifier).toBe('string')

    const row = db.prepare('SELECT cipher FROM secrets WHERE ref = ?').get(completed.secretRef) as { cipher: string }
    expect(row.cipher).not.toContain('at-live-token')
    expect(vault.reveal(completed.secretRef)).toContain('at-live-token')

    expect(await svc.getAccessToken(completed.secretRef)).toBe('at-live-token')
    expect(app.acquireTokenSilent).not.toHaveBeenCalled()
  })

  it('refreshes expired tokens and persists refreshed state under the same vault ref', async () => {
    const app = createFakeApp()
    let clock = NOW
    const svc = new MicrosoftAuthService(vault, { clientId: 'client-123', createApp: () => app, now: () => clock })
    const request = await startRequest(svc)
    const completed = await svc.completeAuthorization({ code: 'c', state: request.state, redirectUri: REDIRECT })
    clock = NOW + 3_600_000 + 1
    expect(await svc.getAccessToken(completed.secretRef)).toBe('at-refreshed')
    expect(app.acquireTokenSilent).toHaveBeenCalledWith(expect.objectContaining({ scopes: MICROSOFT_SCOPES }))
    expect(vault.reveal(completed.secretRef)).toContain('at-refreshed')
    expect(db.prepare('SELECT COUNT(*) AS c FROM secrets').get()).toEqual({ c: 1 })
  })

  it('throws AuthExpiredError when refresh fails', async () => {
    const app = createFakeApp()
    let clock = NOW
    const svc = new MicrosoftAuthService(vault, { clientId: 'client-123', createApp: () => app, now: () => clock })
    const request = await startRequest(svc)
    const completed = await svc.completeAuthorization({ code: 'c', state: request.state, redirectUri: REDIRECT })
    app.acquireTokenSilent.mockRejectedValueOnce(new Error('interaction_required'))
    clock = NOW + 4_000_000
    await expect(svc.getAccessToken(completed.secretRef)).rejects.toBeInstanceOf(AuthExpiredError)
  })
})
