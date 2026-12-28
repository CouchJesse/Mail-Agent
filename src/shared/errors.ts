export type ConnectivityCategory = 'ok' | 'auth_failed' | 'config_error' | 'network_error' | 'timeout'

export class AuthExpiredError extends Error {
  constructor(message = '授权已失效，请重新授权') {
    super(message)
    this.name = 'AuthExpiredError'
  }
}

interface ErrorInfo {
  code?: string
  message: string
  responseCode?: number
}

function readError(error: unknown): ErrorInfo {
  if (error && typeof error === 'object') {
    const e = error as Record<string, unknown>
    const code = typeof e.code === 'string' ? e.code : undefined
    const message = error instanceof Error ? error.message : String(e.message ?? error)
    const responseCode = typeof e.responseCode === 'number' ? e.responseCode : undefined
    return { code, message, responseCode }
  }
  return { message: String(error) }
}

const AUTH_CODES = new Set(['EAUTH', 'AUTHENTICATIONFAILED', 'AUTHORIZATIONFAILED'])
const CONFIG_CODES = new Set([
  'ENOTFOUND', 'ECONNREFUSED', 'EHOSTUNREACH', 'ERR_INVALID_URL', 'ERR_SOCKET_BAD_PORT',
  'ERR_TLS_CERT_ALTNAME_INVALID', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'CERT_HAS_EXPIRED', 'ERR_SSL_TLSV1_ALERT_UNKNOWN_CA',
])
const TIMEOUT_CODES = new Set(['ETIMEDOUT', 'ETIMEOUT', 'ESOCKETTIMEDOUT'])
const AUTH_MESSAGE = /AUTHENTICATIONFAILED|LOGIN failed|authentication failed|invalid credentials|invalid login/i
const TIMEOUT_MESSAGE = /timed?\s*out|timeout|超时/i
const CONFIG_MESSAGE = /certificate|self[-\s]?signed|unable to verify|invalid url/i

export function classifyConnectError(error: unknown): Exclude<ConnectivityCategory, 'ok'> {
  const info = readError(error)
  if ((info.code && TIMEOUT_CODES.has(info.code)) || TIMEOUT_MESSAGE.test(info.message)) return 'timeout'
  if ((info.code && AUTH_CODES.has(info.code)) || info.responseCode === 535 || info.responseCode === 530 || AUTH_MESSAGE.test(info.message)) return 'auth_failed'
  if ((info.code && CONFIG_CODES.has(info.code)) || CONFIG_MESSAGE.test(info.message)) return 'config_error'
  return 'network_error'
}
