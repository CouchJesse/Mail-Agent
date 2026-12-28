export type SendErrorCategory = 'permanent' | 'temporary' | 'auth' | 'too_large' | 'ambiguous'

interface SendErrorInfo {
  code?: string
  responseCode?: number
  command?: string
  message: string
}

// socket 层断连/超时：若拿不到失败命令，无法确定是否已过 DATA 阶段
const DISCONNECT_CODES = new Set(['ECONNRESET', 'ETIMEDOUT', 'ESOCKETTIMEDOUT', 'EPIPE', 'ESOCKET', 'ECONNECTION'])
// 明确发生在投递前的命令
const PRE_SEND_COMMANDS = new Set(['CONN', 'EHLO', 'HELO', 'AUTH', 'MAIL', 'RCPT'])
// DATA 已被服务端接收之后才出现的命令
const POST_DATA_COMMANDS = new Set(['DATA', 'QUIT', '.'])

function readSendError(error: unknown): SendErrorInfo {
  if (error && typeof error === 'object') {
    const record = error as Record<string, unknown>
    return {
      code: typeof record.code === 'string' ? record.code : undefined,
      responseCode: typeof record.responseCode === 'number' ? record.responseCode : undefined,
      command: typeof record.command === 'string' ? record.command : undefined,
      message: error instanceof Error ? error.message : String(record.message ?? error),
    }
  }
  return { message: String(error) }
}

export function classifySendError(error: unknown): SendErrorCategory {
  const info = readSendError(error)
  const code = (info.code ?? '').toUpperCase()
  const command = (info.command ?? '').toUpperCase()
  const responseCode = info.responseCode
  const timedOut = code === 'ETIMEDOUT' || code === 'ESOCKETTIMEDOUT' || /timed?\s*out|timeout/i.test(info.message)

  if (code === 'EAUTH' || responseCode === 535 || responseCode === 530 || responseCode === 534) return 'auth'
  if (code === 'EMSGSIZE' || responseCode === 552 || /message size exceeds|too large|超过.*大小/i.test(info.message)) return 'too_large'

  // 本地配置类失败不可重试：账号不存在 / 未配置发信服务器 / 读不到密码
  if (/账号不存在|未配置发信服务器|无法读取账号密码/.test(info.message)) return 'permanent'

  // 建立连接阶段就失败（握手未拿到问候语）：邮件一定没发出，按临时故障重试
  if (/connection\s+timeout|greeting\s+never\s+received|connect\s+econn/i.test(info.message)) return 'temporary'

  // 歧义判定：只要可能已过 DATA（服务端已接收正文），一律不自动重试，交人工确认
  if (POST_DATA_COMMANDS.has(command) && responseCode == null) return 'ambiguous'
  if (DISCONNECT_CODES.has(code) && !command) return 'ambiguous'
  if (/after\s+(sending\s+)?data|sending\s+data|消息已发送|数据已发送/i.test(info.message)) return 'ambiguous'
  // 明确的投递前命令失败 → 未发出，可按临时故障重试
  if (DISCONNECT_CODES.has(code) && PRE_SEND_COMMANDS.has(command)) return 'temporary'
  if (timedOut && !command) return 'temporary'
  if (responseCode === 429) return 'temporary'
  if (typeof responseCode === 'number' && responseCode >= 500) return 'permanent'
  if (typeof responseCode === 'number' && responseCode >= 400) return 'temporary'
  return 'temporary'
}
