import type { MailAddressDto, SendQueueRequest } from '../../shared/ipcContracts'

export const MAX_ATTACHMENT_TOTAL_BYTES = 25 * 1024 * 1024

export interface AttachmentLike {
  name?: string
  sizeBytes?: number
}

export interface AttachmentValidation {
  ok: boolean
  totalBytes: number
  error?: string
}

export function validateAttachments(
  items: AttachmentLike[],
  maxBytes: number = MAX_ATTACHMENT_TOTAL_BYTES,
): AttachmentValidation {
  const totalBytes = items.reduce(
    (total, item) =>
      total + (typeof item.sizeBytes === 'number' && item.sizeBytes > 0 ? item.sizeBytes : 0),
    0
  )
  if (totalBytes > maxBytes) {
    const maxMb = Math.max(1, Math.round(maxBytes / (1024 * 1024)))
    return {
      ok: false,
      totalBytes,
      error: `附件总大小超过 ${maxMb}MB 上限，请移除部分附件或改用云盘链接`,
    }
  }
  return { ok: true, totalBytes }
}

export function isValidEmail(value: string): boolean {
  const trimmed = value.trim()
  if (!trimmed || /\s/.test(trimmed)) return false
  return /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(trimmed)
}

export interface ScheduleValidation {
  ok: boolean
  error?: string
}

export function validateSendAt(
  sendAt: string | null | undefined,
  now: number = Date.now()
): ScheduleValidation {
  if (!sendAt) return { ok: false, error: '请选择定时发送时间' }
  const time = Date.parse(sendAt)
  if (!Number.isFinite(time)) return { ok: false, error: '定时发送时间格式无效' }
  if (time <= now) return { ok: false, error: '定时发送时间必须晚于当前时间' }
  return { ok: true }
}

export interface CanSendInput {
  to: Array<string | { email: string }>
  attachments?: AttachmentLike[]
  scheduled?: boolean
  sendAt?: string | null
  now?: number
  sending?: boolean
  maxAttachmentBytes?: number
}

export interface CanSendResult {
  canSend: boolean
  reasons: string[]
}

export function canSendCompose(input: CanSendInput): CanSendResult {
  const reasons: string[] = []
  const emails = input.to.map((item) => (typeof item === 'string' ? item : item.email))
  if (emails.length === 0) {
    reasons.push('请至少填写一个收件人')
  } else if (emails.some((email) => !isValidEmail(email))) {
    reasons.push('收件人邮箱格式不正确')
  }
  const attachments = validateAttachments(input.attachments ?? [], input.maxAttachmentBytes)
  if (!attachments.ok && attachments.error) reasons.push(attachments.error)
  if (input.scheduled) {
    const schedule = validateSendAt(input.sendAt, input.now)
    if (!schedule.ok && schedule.error) reasons.push(schedule.error)
  }
  if (input.sending) reasons.push('邮件正在发送中')
  return { canSend: reasons.length === 0, reasons }
}

export interface ComposeDraft {
  accountId: string
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  bodyHtml: string
  bodyText: string
  signatureId?: string
  attachments: Array<{ id: string; name: string; sizeBytes?: number; stagedId?: string }>
  scheduled: boolean
  sendAt?: string | null
}

export function htmlToPlainText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** 纯文本模式只提交 bodyText，HTML 置空，避免发送时附带富文本正文。 */
export function serializeComposeBody(html: string, plainTextMode: boolean): { bodyText: string; bodyHtml: string } {
  return {
    bodyText: htmlToPlainText(html),
    bodyHtml: plainTextMode ? '' : html,
  }
}

export function normalizeComposeLink(raw: string): string | null {
  const value = raw.trim()
  if (!/^(https?:\/\/|mailto:)/i.test(value)) return null
  try {
    new URL(value)
    return value
  } catch {
    return null
  }
}

// 幂等令牌：同一写信会话的重复提交（连点/请求重放）只投递一次；内容变化视为新的发送意图
export function composeClientToken(baseToken: string, draft: ComposeDraft): string {
  const payload = [
    draft.accountId,
    draft.subject,
    draft.to.join(','),
    draft.cc.join(','),
    draft.bcc.join(','),
    draft.bodyText,
    draft.signatureId ?? '',
    draft.attachments
      .map((attachment) => `${attachment.name}:${attachment.stagedId ?? attachment.id}:${attachment.sizeBytes ?? 0}`)
      .join(','),
  ].join('|')
  let hash = 2166136261
  for (let i = 0; i < payload.length; i += 1) {
    hash ^= payload.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return `${baseToken}:${(hash >>> 0).toString(16)}`
}

export function buildOutboxRequest(draft: ComposeDraft, baseToken?: string): SendQueueRequest {
  const request: SendQueueRequest = {
    accountId: draft.accountId,
    draft: {
      subject: draft.subject,
      bodyText: draft.bodyText,
      bodyHtml: draft.bodyHtml,
      to: draft.to,
      cc: draft.cc,
      bcc: draft.bcc,
      ...(draft.signatureId ? { signatureId: draft.signatureId } : {}),
      attachments: draft.attachments.map((attachment) => ({
        filename: attachment.name,
        size: attachment.sizeBytes,
        ...(attachment.stagedId ? { stagedId: attachment.stagedId } : {}),
      })),
    },
  }
  if (baseToken) request.clientToken = composeClientToken(baseToken, draft)
  if (draft.scheduled && draft.sendAt) {
    const time = Date.parse(draft.sendAt)
    if (Number.isFinite(time)) request.scheduledAt = time
  }
  return request
}

export interface FailedSendResult {
  draft: ComposeDraft
  error: string
  retryable: true
}

export function preserveDraftOnFailure(draft: ComposeDraft, error: string): FailedSendResult {
  return {
    draft: {
      ...draft,
      to: [...draft.to],
      cc: [...draft.cc],
      bcc: [...draft.bcc],
      attachments: draft.attachments.map((attachment) => ({ ...attachment })),
    },
    error,
    retryable: true,
  }
}

export type ComposeReplyMode = 'reply' | 'reply-all' | 'forward'

export interface ReplySourceMessage {
  from: MailAddressDto
  to: MailAddressDto[]
  cc: MailAddressDto[]
  subject: string
  bodyText?: string | null
  bodyHtml?: string | null
  sentAt?: number
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function formatAddress(address: MailAddressDto): string {
  const name = address.name.trim()
  const email = address.email.trim()
  if (!name || name.toLowerCase() === email.toLowerCase()) return email
  return `${name} <${email}>`
}

function formatAddressList(addresses: MailAddressDto[]): string {
  return addresses.map(formatAddress).filter(Boolean).join(', ')
}

export function buildComposeSubject(subject: string, mode: ComposeReplyMode): string {
  const base = subject.trim().replace(/^(?:(?:re|fw|fwd)\s*:\s*)+/i, '').trim()
  if (!base) return mode === 'forward' ? 'Fwd:' : 'Re:'
  return `${mode === 'forward' ? 'Fwd' : 'Re'}: ${base}`
}

/**
 * 计算回复/全部回复/转发的收件人与抄送。
 * - 回复：优先回复原发件人；若原邮件是自己发出的，则回复原收件人。
 * - 全部回复：在回复目标之外，带上原 To/Cc 中的其他地址，并排除自己的地址与重复项。
 * - 转发：不预填收件人。
 */
export function buildReplyRecipients(
  original: ReplySourceMessage,
  mode: ComposeReplyMode,
  ownEmails: string[],
): { to: MailAddressDto[]; cc: MailAddressDto[] } {
  if (mode === 'forward') return { to: [], cc: [] }
  const own = new Set(
    ownEmails
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
  )
  const seen = new Set<string>()
  const eligible = (address: MailAddressDto | undefined): address is MailAddressDto => {
    if (!address) return false
    const key = address.email.trim().toLowerCase()
    return Boolean(key) && !own.has(key) && !seen.has(key)
  }
  const add = (address: MailAddressDto): MailAddressDto => {
    const email = address.email.trim()
    seen.add(email.toLowerCase())
    return { name: address.name.trim(), email }
  }

  // 回复原发件人；若原邮件由自己发出（或 from 缺失），则回复原 To 中第一个非自己地址。
  let primary: MailAddressDto | null = eligible(original.from) ? add(original.from) : null
  if (!primary) {
    const fallback = [...original.to, ...original.cc].find((item) => eligible(item))
    primary = fallback ? add(fallback) : null
  }
  if (!primary) return { to: [], cc: [] }
  if (mode === 'reply') return { to: [primary], cc: [] }

  const cc: MailAddressDto[] = []
  for (const address of [...original.to, ...original.cc]) {
    if (eligible(address)) cc.push(add(address))
  }
  return { to: [primary], cc }
}

export function buildQuotedReplyHtml(original: ReplySourceMessage, mode: ComposeReplyMode): string {
  const text =
    (original.bodyText ?? '').trim() ||
    htmlToPlainText(original.bodyHtml ?? '') ||
    '（原邮件正文为空或尚未加载）'
  const sentAt = original.sentAt ? new Date(original.sentAt) : null
  const dateText =
    sentAt && Number.isFinite(sentAt.getTime())
      ? sentAt.toLocaleString('zh-CN', { hour12: false })
      : ''
  const headerLines = [
    mode === 'forward' ? '---------- 转发邮件 ----------' : '---------- 原始邮件 ----------',
    `发件人: ${formatAddress(original.from)}`,
    ...(dateText ? [`发送时间: ${dateText}`] : []),
    `主题: ${original.subject}`,
    `收件人: ${formatAddressList(original.to)}`,
    ...(original.cc.length > 0 ? [`抄送: ${formatAddressList(original.cc)}`] : []),
    '',
  ]
  const quoteLines = [...headerLines, ...text.split(/\r?\n/)].map(
    (line) => `<p>${line ? escapeHtml(line) : '<br/>'}</p>`,
  )
  const quote = `<blockquote>${quoteLines.join('')}</blockquote>`
  return mode === 'forward' ? `<p><br/></p>${quote}` : `<p>你好：</p><p><br/></p>${quote}`
}
