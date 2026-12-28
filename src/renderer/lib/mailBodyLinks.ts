export const MAX_EXTERNAL_URL_LENGTH = 4096

export type MailBodyLinkAction =
  | { kind: 'external'; url: string }
  | { kind: 'mailto'; address: string }
  | { kind: 'unsupported' }

export function isSafeExternalHttpUrl(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > MAX_EXTERNAL_URL_LENGTH) return false
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
    if (url.username || url.password) return false
    return true
  } catch {
    return false
  }
}

export function classifyMailBodyLink(rawHref: string): MailBodyLinkAction {
  const href = rawHref.trim()
  if (!href) return { kind: 'unsupported' }
  if (isSafeExternalHttpUrl(href)) return { kind: 'external', url: href }
  if (/^mailto:/i.test(href)) {
    const address = href.slice('mailto:'.length).split('?')[0]?.trim() ?? ''
    if (!address) return { kind: 'unsupported' }
    return { kind: 'mailto', address }
  }
  return { kind: 'unsupported' }
}
