import dns from 'node:dns'
import net from 'node:net'
import { Agent, fetch as undiciFetch } from 'undici'

export type AiOutboundPolicyErrorCode =
  | 'blocked_private_network'
  | 'blocked_redirect'
  | 'blocked_redirect_limit'
  | 'blocked_url'

export class AiOutboundPolicyError extends Error {
  readonly code: AiOutboundPolicyErrorCode

  constructor(code: AiOutboundPolicyErrorCode, message: string) {
    super(message)
    this.name = 'AiOutboundPolicyError'
    this.code = code
  }
}

export function findOutboundPolicyError(error: unknown): AiOutboundPolicyError | null {
  if (error instanceof AiOutboundPolicyError) return error
  if (!error || typeof error !== 'object') return null
  const record = error as { cause?: unknown; errors?: unknown }
  const fromCause = findOutboundPolicyError(record.cause)
  if (fromCause) return fromCause
  if (Array.isArray(record.errors)) {
    for (const item of record.errors) {
      const found = findOutboundPolicyError(item)
      if (found) return found
    }
  }
  return null
}

const PRIVATE_NETWORK_MESSAGE =
  'AI 服务地址指向本机或私网地址，已被阻止；如确需使用本地/局域网网关，请在 AI 服务配置中开启「允许访问本机/私网地址」'

const privateAddressesV4 = new net.BlockList()
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
] as Array<[string, number]>) {
  privateAddressesV4.addSubnet(network, prefix, 'ipv4')
}

const privateAddressesV6 = new net.BlockList()
for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['100::', 64],
  ['2001:db8::', 32],
  ['2001::', 23],
  ['2002::', 16],
  ['3fff::', 20],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
  ['::ffff:0:0', 96],
] as Array<[string, number]>) {
  privateAddressesV6.addSubnet(network, prefix, 'ipv6')
}

function normalizeHost(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, '').replace(/%.*$/, '').toLowerCase()
}

export function isPrivateIpAddress(address: string): boolean {
  const normalized = normalizeHost(address)
  const family = net.isIP(normalized)
  if (family === 4) return privateAddressesV4.check(normalized, 'ipv4')
  if (family === 6) return privateAddressesV6.check(normalized, 'ipv6')
  return false
}

/** 保存配置时使用：显式本机域名与私网 IP 字面量无需等待 DNS。 */
export function isExplicitLocalHost(hostname: string): boolean {
  const normalized = normalizeHost(hostname).replace(/\.$/, '')
  if (!normalized) return false
  if (net.isIP(normalized)) return isPrivateIpAddress(normalized)
  return (
    normalized === 'localhost' ||
    normalized.endsWith('.localhost') ||
    normalized === 'local' ||
    normalized.endsWith('.local')
  )
}

function stricterLookup(
  hostname: string,
  options: dns.LookupOptions,
  callback: (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void,
): void {
  dns.lookup(hostname, { all: true, verbatim: true, family: options?.family ?? 0 }, (error, addresses) => {
    if (error) {
      callback(error, '')
      return
    }
    const allowed = addresses.filter((entry) => !isPrivateIpAddress(entry.address))
    if (allowed.length === 0) {
      callback(new AiOutboundPolicyError('blocked_private_network', PRIVATE_NETWORK_MESSAGE) as unknown as NodeJS.ErrnoException, '')
      return
    }
    if (options?.all) {
      callback(null, allowed)
      return
    }
    callback(null, allowed[0].address, allowed[0].family)
  })
}

const strictAgent = new Agent({ connect: { lookup: stricterLookup } })
const localAgent = new Agent()

function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.toString()
  return input.url
}

function parseTarget(rawUrl: string, allowLocalGateway: boolean): URL {
  let target: URL
  try {
    target = new URL(rawUrl)
  } catch {
    throw new AiOutboundPolicyError('blocked_url', 'AI 服务地址格式不合法')
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    throw new AiOutboundPolicyError('blocked_url', 'AI 服务地址仅支持 http:// 或 https://')
  }
  if (!target.hostname || target.username || target.password) {
    throw new AiOutboundPolicyError('blocked_url', 'AI 服务地址不包含主机或携带了不被允许的认证信息')
  }
  if (!allowLocalGateway && net.isIP(normalizeHost(target.hostname)) !== 0) {
    if (isPrivateIpAddress(target.hostname)) {
      throw new AiOutboundPolicyError('blocked_private_network', PRIVATE_NETWORK_MESSAGE)
    }
  }
  return target
}

export interface GuardedAiFetchOptions {
  allowLocalGateway?: boolean
  /** 仅用于测试或代理注入；提供后仍会执行同源重定向限制，但信任其传输实现。 */
  fetchImpl?: typeof fetch
  maxRedirects?: number
}

/**
 * 供 AI 服务使用的受控 fetch：
 * - 未显式允许本地网关时，在连接阶段拒绝回环/私网/链路本地/保留地址；
 * - DNS 在建立连接时解析并固定，避免校验后重绑定；
 * - 重定向手动跟随，且只允许与初始请求完全相同的 origin。
 */
export function createGuardedAiFetch(options: GuardedAiFetchOptions = {}): typeof fetch {
  const allowLocalGateway = options.allowLocalGateway === true
  const dispatcher = allowLocalGateway ? localAgent : strictAgent
  const maxRedirects = options.maxRedirects ?? 5
  const customFetch = options.fetchImpl
  const rawFetch = async (url: string, init: RequestInit): Promise<Response> => {
    if (customFetch) return customFetch(url, init)
    return (await undiciFetch(url, { ...init, dispatcher } as Parameters<typeof undiciFetch>[1])) as unknown as Response
  }

  const guarded = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const initialUrl = requestUrl(input)
    const initialTarget = parseTarget(initialUrl, allowLocalGateway)
    const initialOrigin = initialTarget.origin
    let target = initialTarget
    let currentInit: RequestInit = { ...(init ?? {}), redirect: 'manual' }

    for (let redirectCount = 0; ; redirectCount += 1) {
      let response: Response
      try {
        response = await rawFetch(target.toString(), currentInit)
      } catch (error) {
        const policyError = findOutboundPolicyError(error)
        if (policyError) throw policyError
        throw error
      }
      if (!isRedirectStatus(response.status)) return response

      const location = response.headers.get('location')
      if (!location) return response
      await response.body?.cancel().catch(() => undefined)

      if (redirectCount >= maxRedirects) {
        throw new AiOutboundPolicyError('blocked_redirect_limit', 'AI 服务重定向次数超过限制，已停止请求')
      }
      let next: URL
      try {
        next = new URL(location, target)
      } catch {
        throw new AiOutboundPolicyError('blocked_url', 'AI 服务返回了无效的重定向地址')
      }
      if (next.origin !== initialOrigin) {
        throw new AiOutboundPolicyError('blocked_redirect', 'AI 服务返回了跨源重定向，已被阻止')
      }
      target = parseTarget(next.toString(), allowLocalGateway)

      const method = (currentInit.method ?? 'GET').toUpperCase()
      const switchToGet =
        response.status === 303 || ((response.status === 301 || response.status === 302) && method !== 'GET' && method !== 'HEAD')
      if (switchToGet) {
        const headers = new Headers(currentInit.headers)
        headers.delete('content-type')
        headers.delete('content-length')
        currentInit = { ...currentInit, method: 'GET', body: undefined, headers }
      }
    }
  }

  return guarded as typeof fetch
}
