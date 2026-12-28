import { PRODUCTION_CSP } from '../shared/csp'

export const SECURITY_RESPONSE_HEADERS = {
  'Content-Security-Policy': PRODUCTION_CSP,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
} as const

/**
 * 为自定义协议返回的响应附加 CSP 与基础安全响应头。
 * 204/304 等无响应体状态保持空 body，避免构造 Response 抛错。
 */
export function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers)
  for (const [key, value] of Object.entries(SECURITY_RESPONSE_HEADERS)) {
    headers.set(key, value)
  }
  const body = response.status === 204 || response.status === 304 ? null : response.body
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}
