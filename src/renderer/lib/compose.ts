import type { SendQueueRequest } from '../../shared/ipcContracts'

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

export function validateAttachments(items: AttachmentLike[]): AttachmentValidation {
  const totalBytes = items.reduce(
    (total, item) =>
      total + (typeof item.sizeBytes === 'number' && item.sizeBytes > 0 ? item.sizeBytes : 0),
    0
  )
  if (totalBytes > MAX_ATTACHMENT_TOTAL_BYTES) {
    return {
      ok: false,
      totalBytes,
      error: '附件总大小超过 25MB 上限，请移除部分附件或改用云盘链接',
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
  const attachments = validateAttachments(input.attachments ?? [])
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
  attachments: Array<{ id: string; name: string; sizeBytes?: number }>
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

// 幂等令牌：同一写信会话的重复提交（连点/请求重放）只投递一次；内容变化视为新的发送意图
export function composeClientToken(baseToken: string, draft: ComposeDraft): string {
  const payload = [draft.accountId, draft.subject, draft.to.join(','), draft.cc.join(','), draft.bodyText].join('|')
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
      attachments: draft.attachments.map((attachment) => ({
        filename: attachment.name,
        size: attachment.sizeBytes,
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
