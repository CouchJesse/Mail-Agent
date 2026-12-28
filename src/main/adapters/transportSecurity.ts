export type MailTransportSecurity = 'ssl' | 'starttls' | 'none'

export const SECURE_TLS_OPTIONS = {
  minVersion: 'TLSv1.2' as const,
  rejectUnauthorized: true,
}

export function assertTransportSecurityAllowed(
  security: MailTransportSecurity,
  hasAuth: boolean,
  protocol: string,
): void {
  if (security !== 'ssl' && security !== 'starttls' && security !== 'none') {
    throw new Error(`${protocol} 加密方式不合法`)
  }
  if (security === 'none' && hasAuth) {
    throw new Error(`${protocol} 禁止在未加密连接上传输账号密码，请使用 SSL/TLS 或 STARTTLS`)
  }
}

export function buildImapSecurityOptions(
  security: MailTransportSecurity,
  hasAuth: boolean,
): { secure: boolean; doSTARTTLS: boolean; tls: typeof SECURE_TLS_OPTIONS } {
  assertTransportSecurityAllowed(security, hasAuth, 'IMAP')
  return {
    secure: security === 'ssl',
    doSTARTTLS: security === 'starttls',
    tls: SECURE_TLS_OPTIONS,
  }
}

export function buildSmtpSecurityOptions(
  security: MailTransportSecurity,
  hasAuth: boolean,
): { secure: boolean; requireTLS: boolean; ignoreTLS: boolean; tls: typeof SECURE_TLS_OPTIONS } {
  assertTransportSecurityAllowed(security, hasAuth, 'SMTP')
  return {
    secure: security === 'ssl',
    requireTLS: security === 'starttls',
    ignoreTLS: security === 'none',
    tls: SECURE_TLS_OPTIONS,
  }
}
