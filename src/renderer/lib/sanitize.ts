import DOMPurify from 'dompurify'

export const ATTACHMENT_PARSE_LIMIT_BYTES = 2 * 1024 * 1024

const ALLOWED_TAGS = [
  'p', 'br', 'div', 'span', 'strong', 'b', 'em', 'i', 'u', 's', 'small', 'sub', 'sup',
  'ul', 'ol', 'li', 'a', 'blockquote', 'pre', 'code', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'img', 'hr',
]

const ALLOWED_ATTR = ['href', 'title', 'src', 'alt', 'width', 'height', 'class']

export function sanitizeMailHtml(html: string): string {
  if (!html) return ''
  const clean = DOMPurify.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    FORBID_TAGS: [
      'style', 'script', 'iframe', 'object', 'embed', 'form', 'input', 'button',
      'textarea', 'select', 'meta', 'link',
    ],
  })
  const doc = new DOMParser().parseFromString(clean, 'text/html')
  for (const anchor of Array.from(doc.querySelectorAll('a'))) {
    const href = anchor.getAttribute('href') ?? ''
    if (/^https?:\/\//i.test(href)) {
      anchor.setAttribute('rel', 'noopener noreferrer')
    } else if (href && !href.toLowerCase().startsWith('mailto:')) {
      anchor.removeAttribute('href')
    }
  }
  return doc.body.innerHTML
}

export interface RewriteRemoteImagesResult {
  html: string
  remoteImages: string[]
}

/**
 * 邮件 HTML 统一预处理入口：必须同时完成 DOMPurify 清洗与远程图片重写。
 * 默认阻止远程图片；历史引用与搜索预览应保持默认 false。
 */
export function prepareMailHtml(html: string, allowRemote = false): RewriteRemoteImagesResult {
  return rewriteRemoteImages(sanitizeMailHtml(html), { allowRemote })
}

export function rewriteRemoteImages(
  html: string,
  options: { allowRemote?: boolean } = {},
): RewriteRemoteImagesResult {
  if (!html) return { html: '', remoteImages: [] }
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const remoteImages: string[] = []
  for (const img of Array.from(doc.querySelectorAll('img'))) {
    const src = img.getAttribute('src') ?? ''
    if (!/^https?:\/\//i.test(src)) continue
    if (!remoteImages.includes(src)) remoteImages.push(src)
    if (options.allowRemote) continue
    const placeholder = doc.createElement('span')
    placeholder.setAttribute('class', 'mail-blocked-image')
    placeholder.setAttribute('data-blocked-image', src)
    const alt = img.getAttribute('alt')
    placeholder.textContent = `[已阻止远程图片${alt ? `：${alt}` : ''}]`
    img.replaceWith(placeholder)
  }
  return { html: doc.body.innerHTML, remoteImages }
}

const QUOTE_PATTERNS = [
  /<blockquote[\s>]/i,
  /<div[^>]+class="[^"]*gmail_quote[^"]*"/i,
  /<div[^>]+id="divRplyFwdMsg"/i,
]

export interface QuoteSplit {
  mainHtml: string
  quoteHtml: string
  hasQuote: boolean
}

export function splitQuotedHtml(html: string): QuoteSplit {
  let index = -1
  for (const pattern of QUOTE_PATTERNS) {
    const match = pattern.exec(html)
    if (match && (index === -1 || match.index < index)) index = match.index
  }
  if (index === -1) return { mainHtml: html, quoteHtml: '', hasQuote: false }
  return {
    mainHtml: html.slice(0, index),
    quoteHtml: html.slice(index),
    hasQuote: true,
  }
}

export function isQuoteCollapsed(quoteOpen: boolean, hasQuote: boolean): boolean {
  return hasQuote && !quoteOpen
}

export type AttachmentDisplayState = 'parsed' | 'unparsed' | 'extracting' | 'oversize'

export function resolveAttachmentState(input: {
  parsed?: string
  state?: string
  sizeBytes?: number
}): AttachmentDisplayState {
  if (input.parsed === 'parsed') return 'parsed'
  if (input.parsed === 'extracting' || input.state === 'extracting') return 'extracting'
  if (
    typeof input.sizeBytes === 'number' &&
    input.sizeBytes > ATTACHMENT_PARSE_LIMIT_BYTES
  ) {
    return 'oversize'
  }
  return 'unparsed'
}

export function attachmentStateMeta(state: AttachmentDisplayState): {
  label: string
  tone: 'secondary' | 'outline' | 'muted'
} {
  if (state === 'parsed') return { label: '已解析文本', tone: 'secondary' }
  if (state === 'extracting') return { label: '解析中', tone: 'outline' }
  if (state === 'oversize') return { label: '超过 2MB，未解析', tone: 'muted' }
  return { label: '未解析', tone: 'outline' }
}
