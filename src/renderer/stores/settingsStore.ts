import { create } from 'zustand'
import { hasDesktopBridge, invoke } from '../lib/ipc'

export type MailDensity = 'comfortable' | 'compact'
export type ThemePreference = 'light' | 'dark' | 'system'
export type AiAvailability = 'unknown' | 'available' | 'not-configured' | 'unavailable'

export function resolveDarkTheme(theme: ThemePreference, prefersDark: boolean): boolean {
  return theme === 'dark' || (theme === 'system' && prefersDark)
}

function persistUiSetting(key: 'ui.theme' | 'ui.density', value: string): void {
  if (!hasDesktopBridge()) return
  void invoke('settings:set', { key, value }).catch(() => undefined)
}

export interface SettingsStoreState {
  density: MailDensity
  theme: ThemePreference
  aiConfigured: boolean
  aiStatus: AiAvailability
  setDensity: (density: MailDensity) => void
  setTheme: (theme: ThemePreference) => void
  setAiConfigured: (configured: boolean) => void
  refreshAiAvailability: () => Promise<void>
  hydrate: (values: Record<string, unknown>) => void
}

export const useSettingsStore = create<SettingsStoreState>((set) => ({
  density: 'comfortable',
  theme: 'light',
  aiConfigured: false,
  aiStatus: 'unknown',

  setDensity: (density) => {
    set({ density })
    persistUiSetting('ui.density', density)
  },
  setTheme: (theme) => {
    set({ theme })
    persistUiSetting('ui.theme', theme)
  },
  setAiConfigured: (aiConfigured) => set({ aiConfigured }),

  refreshAiAvailability: async () => {
    try {
      const res = await invoke('ai:test', {})
      if (res.ok) {
        set({ aiConfigured: true, aiStatus: 'available' })
      } else if (res.code === 'NOT_AVAILABLE') {
        set({ aiConfigured: false, aiStatus: 'not-configured' })
      } else {
        set({ aiConfigured: false, aiStatus: 'unavailable' })
      }
    } catch {
      set({ aiConfigured: false, aiStatus: 'unavailable' })
    }
  },

  hydrate: (values) =>
    set(() => {
      const density = values['ui.density']
      const theme = values['ui.theme']
      return {
        ...(density === 'compact' || density === 'comfortable' ? { density } : {}),
        ...(theme === 'light' || theme === 'dark' || theme === 'system' ? { theme } : {}),
      }
    }),
}))
