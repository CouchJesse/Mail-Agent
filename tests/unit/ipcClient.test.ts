import { describe, it, expect, afterEach, vi } from 'vitest'
import { DesktopBridgeUnavailableError, getAppInfo, invoke } from '../../src/renderer/lib/ipc'

describe('renderer ipc client', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('throws DesktopBridgeUnavailableError when no bridge exists', async () => {
    await expect(invoke('accounts:list')).rejects.toBeInstanceOf(DesktopBridgeUnavailableError)
    await expect(getAppInfo()).rejects.toBeInstanceOf(DesktopBridgeUnavailableError)
  })

  it('throws when window exists but mailAgent bridge is missing invoke', async () => {
    vi.stubGlobal('window', {})
    await expect(invoke('settings:get', { key: 'a' })).rejects.toBeInstanceOf(DesktopBridgeUnavailableError)
  })

  it('forwards channel and payload to window.mailAgent.invoke', async () => {
    const invokeMock = vi.fn(async () => ({ ok: true, value: 42 }))
    vi.stubGlobal('window', { mailAgent: { invoke: invokeMock, getAppInfo: vi.fn() } })
    const res = await invoke('settings:get', { key: 'k' })
    expect(invokeMock).toHaveBeenCalledWith('settings:get', { key: 'k' })
    expect(res).toEqual({ ok: true, value: 42 })
  })

  it('returns app info from bridge', async () => {
    const info = { name: 'Mail Agent', version: '0.1.0', electron: '45', chrome: '140', platform: 'win32', isDesktop: true as const }
    const getAppInfoMock = vi.fn(async () => info)
    vi.stubGlobal('window', { mailAgent: { getAppInfo: getAppInfoMock, invoke: vi.fn() } })
    await expect(getAppInfo()).resolves.toEqual(info)
    expect(getAppInfoMock).toHaveBeenCalledTimes(1)
  })
})
