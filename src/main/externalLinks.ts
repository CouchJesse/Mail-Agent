export const MAX_EXTERNAL_URL_LENGTH = 4096

/**
 * 仅允许无凭据的 http/https 外部链接，供系统浏览器打开。
 */
export function normalizeExternalHttpUrl(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > MAX_EXTERNAL_URL_LENGTH) return null
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (url.username || url.password) return null
    return url.toString()
  } catch {
    return null
  }
}
