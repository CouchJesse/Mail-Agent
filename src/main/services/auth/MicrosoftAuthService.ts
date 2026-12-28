import crypto from 'node:crypto'
import { PublicClientApplication } from '@azure/msal-node'
import { AuthExpiredError } from '../../../shared/errors'
import type { VaultService } from '../../security/vault'

export const MICROSOFT_AUTHORITY_BASE = 'https://login.microsoftonline.com'
// 最小权限：仅邮件读写、发信、离线刷新与登录用户基本信息，不含日历/联系人写权限
export const MICROSOFT_SCOPES = ['Mail.ReadWrite', 'Mail.Send', 'offline_access', 'User.Read']

const AUTHORITY_TENANTS = new Set(['common', 'organizations', 'consumers'])
const TENANT_GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TENANT_DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i

export function normalizeMicrosoftTenant(tenant: string | undefined | null): string {
  const value = (tenant ?? 'common').trim()
  if (!value) return 'common'
  if (AUTHORITY_TENANTS.has(value) || TENANT_GUID.test(value) || TENANT_DOMAIN.test(value)) return value
  throw new Error('无效的 Microsoft 租户标识')
}

const AUTH_STATE_TTL_MS = 10 * 60_000
const MAX_PENDING_AUTH_REQUESTS = 16

function timingSafeEqualText(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8')
  const right = Buffer.from(b, 'utf8')
  if (left.length !== right.length) return false
  return crypto.timingSafeEqual(left, right)
}

export interface PkcePair { verifier: string; challenge: string }

export function generatePkcePair(): PkcePair {
  const verifier = crypto.randomBytes(32).toString('base64url')
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url')
  return { verifier, challenge }
}

export interface BuildAuthorizeUrlOptions {
  clientId: string
  tenant?: string
  scopes: string[]
  redirectUri: string
  state: string
  codeChallenge: string
}

export function buildMicrosoftAuthorizeUrl(options: BuildAuthorizeUrlOptions): string {
  const tenant = normalizeMicrosoftTenant(options.tenant)
  const params = new URLSearchParams({
    client_id: options.clientId,
    response_type: 'code',
    redirect_uri: options.redirectUri,
    response_mode: 'query',
    scope: options.scopes.join(' '),
    state: options.state,
    code_challenge: options.codeChallenge,
    code_challenge_method: 'S256',
  })
  return `${MICROSOFT_AUTHORITY_BASE}/${encodeURIComponent(tenant)}/oauth2/v2.0/authorize?${params.toString()}`
}

export interface MsalAuthResult {
  accessToken: string
  expiresOn?: Date | null
  account?: unknown
  idTokenClaims?: Record<string, unknown>
  refreshToken?: string
}

export interface MsalPublicClientLike {
  acquireTokenByCode(request: { code: string; scopes: string[]; redirectUri: string; codeVerifier?: string }): Promise<MsalAuthResult>
  acquireTokenSilent(request: { account: unknown; scopes: string[] }): Promise<MsalAuthResult>
  getTokenCache(): { serialize(): string }
}

export interface MicrosoftAuthServiceOptions {
  clientId: string
  tenant?: string
  scopes?: string[]
  createApp?: (config: { clientId: string; authority: string }) => MsalPublicClientLike
  now?: () => number
}

interface StoredAuthState {
  cache: string
  account: unknown
  accessToken: string
  expiresOn: number
}

const REFRESH_SKEW_MS = 60_000

function createDefaultApp(config: { clientId: string; authority: string }): MsalPublicClientLike {
  const app = new PublicClientApplication({ auth: { clientId: config.clientId, authority: config.authority } })
  return {
    acquireTokenByCode: async (request) => (await app.acquireTokenByCode(request as never)) as unknown as MsalAuthResult,
    acquireTokenSilent: async (request) => (await app.acquireTokenSilent(request as never)) as unknown as MsalAuthResult,
    getTokenCache: () => ({ serialize: () => app.getTokenCache().serialize() }),
  }
}

interface PendingAuthRequest {
  state: string
  verifier: string
  redirectUri: string
  expiresAt: number
}

export interface AuthorizationRequestResult {
  url: string
  state: string
  expiresInMs: number
}

export class MicrosoftAuthService {
  private readonly tenant: string
  private readonly scopes: string[]
  private readonly now: () => number
  private app: MsalPublicClientLike | undefined
  private readonly pendingAuth = new Map<string, PendingAuthRequest>()

  constructor(private readonly vault: VaultService, private readonly options: MicrosoftAuthServiceOptions) {
    this.tenant = normalizeMicrosoftTenant(options.tenant)
    this.scopes = options.scopes ?? [...MICROSOFT_SCOPES]
    this.now = options.now ?? Date.now
  }

  private getApp(): MsalPublicClientLike {
    if (!this.app) {
      const create = this.options.createApp ?? createDefaultApp
      this.app = create({ clientId: this.options.clientId, authority: `${MICROSOFT_AUTHORITY_BASE}/${this.tenant}` })
    }
    return this.app
  }

  private prunePendingAuth(): void {
    const now = this.now()
    for (const [key, request] of this.pendingAuth) {
      if (request.expiresAt <= now) this.pendingAuth.delete(key)
    }
    while (this.pendingAuth.size >= MAX_PENDING_AUTH_REQUESTS) {
      const oldest = this.pendingAuth.keys().next().value as string | undefined
      if (oldest === undefined) break
      this.pendingAuth.delete(oldest)
    }
  }

  /**
   * 在主进程保存 state + PKCE verifier 的一次性绑定，仅向渲染层返回授权 URL 与 state。
   * verifier 不离开主进程，降低渲染层被攻破时的授权码注入与 PKCE 泄露风险。
   */
  async createAuthorizationRequest(redirectUri: string): Promise<AuthorizationRequestResult> {
    this.prunePendingAuth()
    const pkce = generatePkcePair()
    const state = crypto.randomBytes(24).toString('base64url')
    const url = buildMicrosoftAuthorizeUrl({
      clientId: this.options.clientId,
      tenant: this.tenant,
      scopes: this.scopes,
      redirectUri,
      state,
      codeChallenge: pkce.challenge,
    })
    this.pendingAuth.set(state, {
      state,
      verifier: pkce.verifier,
      redirectUri,
      expiresAt: this.now() + AUTH_STATE_TTL_MS,
    })
    return { url, state, expiresInMs: AUTH_STATE_TTL_MS }
  }

  async completeAuthorization(input: { code: string; state: string; redirectUri: string }): Promise<{ secretRef: string; accessToken: string; expiresOn: number; account?: unknown }> {
    this.prunePendingAuth()
    const providedState = typeof input.state === 'string' ? input.state : ''
    const pending = providedState ? this.pendingAuth.get(providedState) : undefined
    if (!pending || !timingSafeEqualText(pending.state, providedState)) {
      throw new Error('OAuth state 校验失败，请重新发起授权')
    }
    // 一次性消费：无论后续换取令牌成功与否，该 state 均不可重放
    this.pendingAuth.delete(providedState)
    if (pending.expiresAt <= this.now()) {
      throw new Error('OAuth 授权会话已过期，请重新发起授权')
    }
    if (pending.redirectUri !== input.redirectUri) {
      throw new Error('OAuth redirectUri 与授权请求不一致，请重新发起授权')
    }
    const result = await this.getApp().acquireTokenByCode({
      code: input.code,
      scopes: this.scopes,
      redirectUri: pending.redirectUri,
      codeVerifier: pending.verifier,
    })
    const expiresOn = result.expiresOn?.getTime() ?? this.now() + 3_600_000
    const state: StoredAuthState = {
      cache: this.getApp().getTokenCache().serialize(),
      account: result.account,
      accessToken: result.accessToken,
      expiresOn,
    }
    const secretRef = this.vault.store(JSON.stringify(state))
    return { secretRef, accessToken: result.accessToken, expiresOn, account: result.account }
  }

  async getAccessToken(secretRef: string): Promise<string> {
    const plain = this.vault.reveal(secretRef)
    if (!plain) throw new AuthExpiredError('未找到 Microsoft 授权信息，请重新授权')
    const state = JSON.parse(plain) as StoredAuthState
    if (state.expiresOn - REFRESH_SKEW_MS > this.now()) return state.accessToken

    let refreshed: MsalAuthResult
    try {
      refreshed = await this.getApp().acquireTokenSilent({ account: state.account, scopes: this.scopes })
    } catch {
      throw new AuthExpiredError('Microsoft 授权刷新失败，请重新授权')
    }
    const expiresOn = refreshed.expiresOn?.getTime() ?? this.now() + 3_600_000
    const next: StoredAuthState = {
      cache: this.getApp().getTokenCache().serialize(),
      account: refreshed.account ?? state.account,
      accessToken: refreshed.accessToken,
      expiresOn,
    }
    this.vault.replace(secretRef, JSON.stringify(next))
    return refreshed.accessToken
  }
}
