import { useEffect, useState } from 'react'

export type DesktopAppInfo = {
  name: string
  version: string
  electron: string
  chrome: string
  platform: string
  isDesktop: true
}

declare global {
  interface Window {
    mailAgent?: {
      getAppInfo: () => Promise<DesktopAppInfo>
    }
  }
}

export function useDesktopInfo() {
  const [info, setInfo] = useState<DesktopAppInfo | null>(null)

  useEffect(() => {
    let active = true
    window.mailAgent
      ?.getAppInfo()
      .then((next) => {
        if (active) setInfo(next)
      })
      .catch(() => {
        if (active) setInfo(null)
      })
    return () => {
      active = false
    }
  }, [])

  return info
}

export function platformLabel(platform?: string) {
  if (platform === 'win32') return 'Windows'
  if (platform === 'darwin') return 'macOS'
  if (platform === 'linux') return 'Linux'
  return platform ?? '未知系统'
}
