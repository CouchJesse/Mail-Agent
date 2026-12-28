import { simpleParser } from 'mailparser'
import { mimeDepth } from './mimeDepth'

export const DEFAULT_MAX_BYTES = 50 * 1024 * 1024
export const MAX_NESTING_DEPTH = 20

export interface ParseTaskOptions {
  maxBytes?: number
  maxDepth?: number
  /** 为 false 时保留附件名、大小等元数据，但不把附件正文复制回调用方。 */
  includeAttachmentContent?: boolean
}

export interface ParsedAddress { name: string; email: string }

export interface ParsedAttachment {
  filename: string
  contentType: string
  size: number
  content: Buffer
  contentId?: string
  isInline: boolean
}

export interface ParseTaskResult {
  subject: string
  text: string
  html: string
  messageId?: string
  inReplyTo?: string
  references?: string
  from: ParsedAddress[]
  to: ParsedAddress[]
  cc: ParsedAddress[]
  date?: number
  attachments: ParsedAttachment[]
  degradedFlags: string[]
  depth: number
}

interface AddressValue { name?: string; address?: string }
interface AddressObjectLike { value?: AddressValue[] }

function flattenAddresses(input: unknown): ParsedAddress[] {
  if (!input) return []
  const objects = Array.isArray(input) ? input : [input]
  const result: ParsedAddress[] = []
  for (const obj of objects as AddressObjectLike[]) {
    for (const value of obj?.value ?? []) {
      if (value?.address) result.push({ name: value.name ?? '', email: value.address })
    }
  }
  return result
}

function normalizeReferences(input: unknown): string | undefined {
  if (Array.isArray(input)) return input.join(' ')
  return typeof input === 'string' && input.length > 0 ? input : undefined
}

export async function runParseTask(raw: Buffer | string, options: ParseTaskOptions = {}): Promise<ParseTaskResult> {
  const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw)
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
  const maxDepth = options.maxDepth ?? MAX_NESTING_DEPTH
  const oversized = buf.byteLength > maxBytes

  let depth = 0
  if (!oversized) {
    try {
      depth = mimeDepth(buf.toString('utf8'))
    } catch {
      depth = 0
    }
  }

  const degradedFlags: string[] = []
  if (oversized) degradedFlags.push('oversized')
  if (depth > maxDepth) degradedFlags.push('nested_too_deep')
  const dropAttachments = oversized || depth > maxDepth

  let parsed: Awaited<ReturnType<typeof simpleParser>> | undefined
  try {
    parsed = await simpleParser(buf)
  } catch {
    parsed = undefined
  }

  const attachments: ParsedAttachment[] = []
  if (parsed && !dropAttachments) {
    const includeContent = options.includeAttachmentContent !== false
    for (const att of parsed.attachments ?? []) {
      const content = Buffer.isBuffer(att.content) ? att.content : Buffer.alloc(0)
      attachments.push({
        filename: att.filename ?? '未命名附件',
        contentType: att.contentType ?? 'application/octet-stream',
        size: content.length || att.size || 0,
        content: includeContent ? content : Buffer.alloc(0),
        contentId: att.contentId ?? undefined,
        isInline: Boolean(att.contentId) || Boolean(att.related),
      })
    }
  }

  return {
    subject: parsed?.subject ?? '',
    text: typeof parsed?.text === 'string' ? parsed.text : '',
    html: typeof parsed?.html === 'string' ? parsed.html : '',
    messageId: parsed?.messageId ?? undefined,
    inReplyTo: parsed?.inReplyTo ?? undefined,
    references: normalizeReferences(parsed?.references),
    from: flattenAddresses(parsed?.from),
    to: flattenAddresses(parsed?.to),
    cc: flattenAddresses(parsed?.cc),
    date: parsed?.date ? parsed.date.getTime() : undefined,
    attachments,
    degradedFlags,
    depth,
  }
}
