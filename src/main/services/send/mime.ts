import MailComposer from 'nodemailer/lib/mail-composer'
import type { OutboxDraft } from './OutboxService'

export interface ComposedMailOptions {
  [key: string]: unknown
  from: string | { name: string; address: string }
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  text: string
  html?: string
  attachments?: Array<{ filename: string; path: string; contentType?: string }>
}

/** 同一套草稿字段同时用于 SMTP 投递与 IMAP APPEND，避免服务器副本缺正文/附件或字段不一致。 */
export function buildComposedMail(
  draft: OutboxDraft,
  from: ComposedMailOptions['from'],
): ComposedMailOptions {
  const attachments = (draft.attachments ?? []).map((attachment) => {
    if (!attachment.path) throw new Error(`附件「${attachment.filename}」缺少本地暂存文件，请重新添加后再发送`)
    return {
      filename: attachment.filename,
      path: attachment.path,
      ...(attachment.contentType ? { contentType: attachment.contentType } : {}),
    }
  })
  return {
    from,
    to: draft.to,
    cc: draft.cc,
    bcc: draft.bcc ?? [],
    subject: draft.subject,
    text: draft.bodyText,
    ...(draft.bodyHtml ? { html: draft.bodyHtml } : {}),
    ...(attachments.length > 0 ? { attachments } : {}),
  }
}

/** 生成 RFC 822 原始 MIME，用于 IMAP 服务器端“已发送”/草稿副本。 */
export async function buildRawMimeMessage(input: {
  draft: OutboxDraft
  from: ComposedMailOptions['from']
  messageId?: string | null
  date?: Date
}): Promise<Buffer> {
  const mail = buildComposedMail(input.draft, input.from)
  if (input.messageId) mail.messageId = input.messageId
  if (input.date) mail.date = input.date
  const composer = new MailComposer(mail as never)
  return await composer.compile().build()
}
