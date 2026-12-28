import { AuthExpiredError } from '../../../shared/errors'
import { mapImapRole, type FolderRole } from '../imap/roleMap'

export class GraphHttpError extends Error {
  constructor(public readonly status: number, public readonly body: string) {
    super(`Microsoft Graph 请求失败 (${status}): ${body}`)
    this.name = 'GraphHttpError'
  }
}

export class GraphUrlNotAllowedError extends Error {
  constructor(url: string) {
    super(`拒绝访问未授权的 Microsoft Graph 地址：${url}`)
    this.name = 'GraphUrlNotAllowedError'
  }
}

export const GRAPH_DEFAULT_BASE_URL = 'https://graph.microsoft.com/v1.0'

function isLoopbackHostname(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]'
}

function normalizeGraphBaseUrl(baseUrl: string): URL {
  let parsed: URL
  try {
    parsed = new URL(baseUrl)
  } catch {
    throw new GraphUrlNotAllowedError(baseUrl)
  }
  if (parsed.username || parsed.password) throw new GraphUrlNotAllowedError(baseUrl)
  // 仅允许 https；本地回环 http 只作为显式传入 baseUrl 的受信任开发/网关配置
  const allowedProtocol = parsed.protocol === 'https:' || (parsed.protocol === 'http:' && isLoopbackHostname(parsed.hostname))
  if (!allowedProtocol) throw new GraphUrlNotAllowedError(baseUrl)
  const pathname = parsed.pathname.replace(/\/+$/, '') || '/'
  return new URL(`${parsed.origin}${pathname}`)
}

const WELL_KNOWN_ROLES: Record<string, FolderRole> = {
  inbox: 'inbox',
  sentitems: 'sent',
  drafts: 'drafts',
  deleteditems: 'trash',
  junkemail: 'junk',
  archive: 'archive',
}

export function mapGraphRole(wellKnownName: string | null | undefined, displayName: string): FolderRole {
  if (wellKnownName) {
    const mapped = WELL_KNOWN_ROLES[wellKnownName.toLowerCase()]
    if (mapped) return mapped
  }
  return mapImapRole(displayName)
}

export interface GraphFolder { id: string; name: string; role: FolderRole }
export interface GraphMessage { id: string; [key: string]: unknown }
export interface GraphDeltaResult { messages: GraphMessage[]; deltaLink?: string }

export interface GraphSendMailInput {
  subject: string
  bodyHtml: string
  to: string[]
  cc: string[]
  bcc?: string[]
}

export interface GraphClientOptions {
  getAccessToken: () => Promise<string>
  fetchImpl?: typeof fetch
  baseUrl?: string
  sleep?: (ms: number) => Promise<void>
  maxRetries?: number
}

interface GraphFolderListResponse {
  value?: Array<{ id: string; displayName?: string; wellKnownName?: string | null }>
}

interface GraphDeltaResponse {
  value?: GraphMessage[]
  '@odata.nextLink'?: string
  '@odata.deltaLink'?: string
}

export class GraphClient {
  private readonly fetchImpl: typeof fetch
  private readonly baseUrl: string
  private readonly baseOrigin: string
  private readonly baseProtocol: string
  private readonly basePath: string
  private readonly sleep: (ms: number) => Promise<void>
  private readonly maxRetries: number

  constructor(private readonly options: GraphClientOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch
    const base = normalizeGraphBaseUrl(options.baseUrl ?? GRAPH_DEFAULT_BASE_URL)
    this.baseOrigin = base.origin
    this.baseProtocol = base.protocol
    this.basePath = base.pathname.replace(/\/+$/, '')
    this.baseUrl = `${this.baseOrigin}${this.basePath}`
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.maxRetries = options.maxRetries ?? 2
  }

  /**
   * 校验 Microsoft Graph 目标地址：只允许固定的受信任 origin 与 baseUrl 路径前缀，
   * 拒绝凭据与非 https；nextLink/deltaLink 也必须通过同一校验，避免 Bearer Token 外泄。
   */
  assertAllowedUrl(urlOrPath: string): string {
    const raw = urlOrPath.trim()
    if (!raw) throw new GraphUrlNotAllowedError(raw)
    let candidate: URL
    try {
      if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith('//')) {
        candidate = new URL(raw)
      } else {
        if (!raw.startsWith('/')) throw new GraphUrlNotAllowedError(raw)
        candidate = new URL(`${this.baseUrl}${raw}`)
      }
    } catch (error) {
      if (error instanceof GraphUrlNotAllowedError) throw error
      throw new GraphUrlNotAllowedError(raw)
    }
    if (candidate.protocol !== this.baseProtocol) throw new GraphUrlNotAllowedError(raw)
    if (candidate.username || candidate.password) throw new GraphUrlNotAllowedError(raw)
    if (candidate.origin !== this.baseOrigin) throw new GraphUrlNotAllowedError(raw)
    if (candidate.pathname !== this.basePath && !candidate.pathname.startsWith(`${this.basePath}/`)) {
      throw new GraphUrlNotAllowedError(raw)
    }
    return candidate.toString()
  }

  private async request(urlOrPath: string, init: RequestInit = {}): Promise<Response> {
    const url = this.assertAllowedUrl(urlOrPath)
    let retries = 0
    let authRetried = false
    for (;;) {
      const token = await this.options.getAccessToken()
      const response = await this.fetchImpl(url, {
        ...init,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
      })
      if (response.status === 401) {
        if (!authRetried) {
          authRetried = true
          continue
        }
        throw new AuthExpiredError('Microsoft Graph 授权已失效，请重新授权')
      }
      if (response.status === 429 || response.status >= 500) {
        if (retries < this.maxRetries) {
          retries += 1
          const retryAfter = Number(response.headers.get('retry-after'))
          const delay = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * retries
          await this.sleep(delay)
          continue
        }
        throw new GraphHttpError(response.status, await response.text().catch(() => ''))
      }
      if (!response.ok) throw new GraphHttpError(response.status, await response.text().catch(() => ''))
      return response
    }
  }

  async listFolders(): Promise<GraphFolder[]> {
    const response = await this.request('/me/mailFolders?$top=100')
    const data = (await response.json()) as GraphFolderListResponse
    return (data.value ?? []).map((folder) => ({
      id: folder.id,
      name: folder.displayName ?? '',
      role: mapGraphRole(folder.wellKnownName, folder.displayName ?? ''),
    }))
  }

  async delta(folderId: string, deltaLink?: string): Promise<GraphDeltaResult> {
    let url: string = deltaLink ?? `/me/mailFolders/${encodeURIComponent(folderId)}/messages/delta`
    const messages: GraphMessage[] = []
    let nextDeltaLink: string | undefined
    for (;;) {
      const response = await this.request(url)
      const data = (await response.json()) as GraphDeltaResponse
      messages.push(...(data.value ?? []))
      if (data['@odata.deltaLink']) {
        // 先校验再持久化，防止被篡改的链接在后续同步中把令牌发往外部主机
        nextDeltaLink = this.assertAllowedUrl(data['@odata.deltaLink'])
        break
      }
      if (data['@odata.nextLink']) {
        url = this.assertAllowedUrl(data['@odata.nextLink'])
        continue
      }
      break
    }
    return { messages, deltaLink: nextDeltaLink }
  }

  async sendMail(input: GraphSendMailInput): Promise<void> {
    const body = {
      message: {
        subject: input.subject,
        body: { contentType: 'HTML', content: input.bodyHtml },
        toRecipients: input.to.map((address) => ({ emailAddress: { address } })),
        ccRecipients: input.cc.map((address) => ({ emailAddress: { address } })),
        bccRecipients: (input.bcc ?? []).map((address) => ({ emailAddress: { address } })),
      },
      saveToSentItems: true,
    }
    await this.request('/me/sendMail', { method: 'POST', body: JSON.stringify(body) })
  }

  async patchMessage(id: string, patch: { isRead?: boolean; flag?: { flagStatus: 'flagged' | 'notFlagged' } }): Promise<void> {
    await this.request(`/me/messages/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) })
  }

  async moveMessage(id: string, destinationId: string): Promise<void> {
    await this.request(`/me/messages/${encodeURIComponent(id)}/move`, { method: 'POST', body: JSON.stringify({ destinationId }) })
  }

  async deleteMessage(id: string, deletedFolderId: string): Promise<void> {
    await this.moveMessage(id, deletedFolderId)
  }
}
