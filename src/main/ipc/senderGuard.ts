import { APP_HOST, APP_SCHEME } from '../windowOptions'

export interface IpcSenderGuardWindowLike {
  webContents?: unknown
}

export interface CreateIpcSenderGuardOptions {
  getMainWindow: () => IpcSenderGuardWindowLike | null
  devServerUrl?: string
}

export interface IpcSenderEventLike {
  sender?: unknown
  senderFrame?: {
    url?: unknown
    parent?: unknown
  } | null
}

export function isAllowedRendererUrl(rawUrl: string, devServerUrl?: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return false
  }
  if (parsed.username || parsed.password) return false
  if (parsed.protocol === `${APP_SCHEME}:` && parsed.host === APP_HOST) return true
  if (devServerUrl) {
    try {
      const devUrl = new URL(devServerUrl)
      if ((devUrl.protocol === 'http:' || devUrl.protocol === 'https:') && parsed.origin === devUrl.origin) {
        return true
      }
    } catch {
      // 无效的开发服务器地址不加入允许列表
    }
  }
  return false
}

/**
 * 校验 IPC 调用必须来自主窗口主 frame，且页面 URL 属于应用自身或已配置的精确开发 origin。
 * 默认拒绝：窗口不存在、senderFrame 缺失、子 frame、非主窗口 webContents、非允许 origin 均返回 false。
 */
export function createIpcSenderGuard(options: CreateIpcSenderGuardOptions): (event: unknown) => boolean {
  return (event: unknown): boolean => {
    if (!event || typeof event !== 'object') return false
    const candidate = event as IpcSenderEventLike
    const win = options.getMainWindow()
    if (!win?.webContents || candidate.sender !== win.webContents) return false
    const frame = candidate.senderFrame
    if (!frame || frame.parent !== null || typeof frame.url !== 'string') return false
    return isAllowedRendererUrl(frame.url, options.devServerUrl)
  }
}
