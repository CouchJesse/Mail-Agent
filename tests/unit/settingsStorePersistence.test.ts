import { afterEach, describe, expect, it, vi } from 'vitest'
import { useSettingsStore } from '../../src/renderer/stores/settingsStore'

describe('settingsStore 持久化', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    useSettingsStore.setState({ theme: 'light', density: 'comfortable' })
  })

  it('有桌面桥时通过 settings:set 保存主题与列表密度', () => {
    const invokeMock = vi.fn(async () => ({ ok: true }))
    vi.stubGlobal('window', { mailAgent: { invoke: invokeMock } })
    useSettingsStore.getState().setTheme('dark')
    useSettingsStore.getState().setDensity('compact')
    expect(invokeMock).toHaveBeenNthCalledWith(1, 'settings:set', { key: 'ui.theme', value: 'dark' })
    expect(invokeMock).toHaveBeenNthCalledWith(2, 'settings:set', { key: 'ui.density', value: 'compact' })
    expect(useSettingsStore.getState()).toMatchObject({ theme: 'dark', density: 'compact' })
  })

  it('无桌面桥时仍更新内存状态且不抛错', () => {
    vi.stubGlobal('window', {})
    useSettingsStore.getState().setTheme('system')
    useSettingsStore.getState().setDensity('compact')
    expect(useSettingsStore.getState()).toMatchObject({ theme: 'system', density: 'compact' })
  })
})
