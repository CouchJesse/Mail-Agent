import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS, type IpcChannel } from '../shared/ipcChannels'

let agentEventHandler: ((event: unknown) => void) | null = null
let rulesEventHandler: ((event: unknown) => void) | null = null
let emlOpenHandler: ((event: unknown) => void) | null = null
let syncWarningHandler: ((event: unknown) => void) | null = null

ipcRenderer.on('agent:event', (_event, payload: unknown) => {
  agentEventHandler?.(payload)
})
ipcRenderer.on('rules:event', (_event, payload: unknown) => {
  rulesEventHandler?.(payload)
})
ipcRenderer.on('eml:open', (_event, payload: unknown) => {
  emlOpenHandler?.(payload)
})
ipcRenderer.on('sync:warning', (_event, payload: unknown) => {
  syncWarningHandler?.(payload)
})

const api = Object.freeze({
  getAppInfo: () => ipcRenderer.invoke('app:get-info'),
  invoke: (channel: IpcChannel, ...args: unknown[]) => {
    if (!(IPC_CHANNELS as readonly string[]).includes(channel)) {
      throw new Error(`Blocked ipc channel: ${channel}`)
    }
    return ipcRenderer.invoke(channel, ...args)
  },
  onAgentEvent: (handler: (event: unknown) => void) => {
    agentEventHandler = handler
  },
  offAgentEvent: () => {
    agentEventHandler = null
  },
  onRulesEvent: (handler: (event: unknown) => void) => {
    rulesEventHandler = handler
  },
  offRulesEvent: () => {
    rulesEventHandler = null
  },
  onEmlOpen: (handler: (event: unknown) => void) => {
    emlOpenHandler = handler
  },
  offEmlOpen: () => {
    emlOpenHandler = null
  },
  onSyncWarning: (handler: (event: unknown) => void) => {
    syncWarningHandler = handler
  },
  offSyncWarning: () => {
    syncWarningHandler = null
  },
})

contextBridge.exposeInMainWorld('mailAgent', api)
