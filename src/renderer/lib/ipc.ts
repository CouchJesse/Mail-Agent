import type { IpcChannel } from '../../shared/ipcChannels'
import type { IpcResponseMap } from '../../shared/ipcContracts'

export type DesktopAppInfo = {
  name: string
  version: string
  electron: string
  chrome: string
  platform: string
  isDesktop: true
}

export interface MailAgentBridge {
  getAppInfo: () => Promise<DesktopAppInfo>
  invoke: (channel: IpcChannel, payload?: unknown) => Promise<unknown>
  onAgentEvent?: (handler: (event: unknown) => void) => void
  offAgentEvent?: () => void
  onRulesEvent?: (handler: (event: unknown) => void) => void
  offRulesEvent?: () => void
  onEmlOpen?: (handler: (event: unknown) => void) => void
  offEmlOpen?: () => void
  onSyncWarning?: (handler: (event: unknown) => void) => void
  offSyncWarning?: () => void
}

declare global {
  interface Window {
    mailAgent?: MailAgentBridge
  }
}

export class DesktopBridgeUnavailableError extends Error {
  constructor(message = '桌面桥不可用，请通过桌面端启动应用') {
    super(message)
    this.name = 'DesktopBridgeUnavailableError'
  }
}

export function getDesktopBridge(): MailAgentBridge | undefined {
  if (typeof window === 'undefined') return undefined
  return window.mailAgent
}

export function hasDesktopBridge(): boolean {
  return Boolean(getDesktopBridge()?.invoke)
}

export async function invoke<K extends IpcChannel>(channel: K, payload?: unknown): Promise<IpcResponseMap[K]> {
  const bridge = getDesktopBridge()
  if (!bridge || typeof bridge.invoke !== 'function') throw new DesktopBridgeUnavailableError()
  return (await bridge.invoke(channel, payload)) as IpcResponseMap[K]
}

export async function getAppInfo(): Promise<DesktopAppInfo> {
  const bridge = getDesktopBridge()
  if (!bridge || typeof bridge.getAppInfo !== 'function') throw new DesktopBridgeUnavailableError()
  return bridge.getAppInfo()
}

export function subscribeAgentEvents(handler: (event: unknown) => void): () => void {
  const bridge = getDesktopBridge()
  if (!bridge?.onAgentEvent) return () => undefined
  bridge.onAgentEvent(handler)
  return () => bridge.offAgentEvent?.()
}

export function subscribeRulesEvents(handler: (event: unknown) => void): () => void {
  const bridge = getDesktopBridge()
  if (!bridge?.onRulesEvent) return () => undefined
  bridge.onRulesEvent(handler)
  return () => bridge.offRulesEvent?.()
}

export function subscribeEmlOpen(handler: (payload: unknown) => void): () => void {
  const bridge = getDesktopBridge()
  if (!bridge?.onEmlOpen) return () => undefined
  bridge.onEmlOpen(handler)
  return () => bridge.offEmlOpen?.()
}

export function subscribeSyncWarnings(handler: (event: unknown) => void): () => void {
  const bridge = getDesktopBridge()
  if (!bridge?.onSyncWarning) return () => undefined
  bridge.onSyncWarning(handler)
  return () => bridge.offSyncWarning?.()
}
