import nodemailer from 'nodemailer'
import type { OutboxDraft } from '../../services/send/OutboxService'
import { buildSmtpSecurityOptions } from '../transportSecurity'

export interface SmtpSenderConfig {
  host: string
  port: number
  security: 'ssl' | 'starttls' | 'none'
  auth?: { username: string; password: string }
  timeoutMs?: number
}

export interface SmtpMessageInfo { messageId?: string }

export interface SmtpTransportLike {
  sendMail(message: Record<string, unknown>): Promise<SmtpMessageInfo>
  close?(): void
}

export interface SmtpSenderOptions {
  config: SmtpSenderConfig
  from: string
  createTransport?: (config: SmtpSenderConfig) => SmtpTransportLike
}

function defaultCreateTransport(config: SmtpSenderConfig): SmtpTransportLike {
  const timeout = config.timeoutMs ?? 30_000
  const securityOptions = buildSmtpSecurityOptions(
    config.security,
    Boolean(config.auth?.username || config.auth?.password),
  )
  const transport = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    ...securityOptions,
    ...(config.auth ? { auth: { user: config.auth.username, pass: config.auth.password } } : {}),
    connectionTimeout: timeout,
    greetingTimeout: timeout,
    socketTimeout: timeout,
  })
  return {
    sendMail: async (message) => await transport.sendMail(message as never),
    close: () => transport.close(),
  }
}

export class SmtpSender {
  constructor(private readonly options: SmtpSenderOptions) {}

  async send(draft: OutboxDraft): Promise<SmtpMessageInfo> {
    const create = this.options.createTransport ?? defaultCreateTransport
    const attachments = (draft.attachments ?? []).map((attachment) => {
      if (!attachment.path) throw new Error(`附件「${attachment.filename}」缺少本地暂存文件，请重新添加后再发送`)
      return {
        filename: attachment.filename,
        path: attachment.path,
        ...(attachment.contentType ? { contentType: attachment.contentType } : {}),
      }
    })
    const transport = create(this.options.config)
    try {
      const info = await transport.sendMail({
        from: this.options.from,
        to: draft.to,
        cc: draft.cc,
        bcc: draft.bcc ?? [],
        subject: draft.subject,
        text: draft.bodyText,
        html: draft.bodyHtml,
        ...(attachments.length > 0 ? { attachments } : {}),
      })
      return { messageId: info.messageId }
    } finally {
      transport.close?.()
    }
  }
}
