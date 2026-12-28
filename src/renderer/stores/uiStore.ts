import { create } from 'zustand'

export type AppMode = 'mail' | 'agent'

export interface ModeSlot {
  selectedMailId: string | null
  scrollTop: number
  composeDraft: string
  checkedMailIds?: string[]
  agentSessionId?: string | null
}

export interface UiStoreState {
  mode: AppMode
  slots: Record<AppMode, ModeSlot>
  setMode: (mode: AppMode) => void
  setSelectedMailId: (id: string | null) => void
  setScrollTop: (top: number) => void
  setComposeDraft: (draft: string) => void
  setMailSelected: (id: string | null) => void
  setMailScrollTop: (top: number) => void
  setMailCheckedIds: (ids: string[]) => void
  setAgentSessionId: (id: string | null) => void
  setAgentScrollTop: (top: number) => void
  setAgentDraft: (draft: string) => void
}

export function resolveMainModeShortcut(event: {
  ctrlKey: boolean
  altKey: boolean
  metaKey: boolean
  shiftKey: boolean
  key: string
}): AppMode | null {
  if (!event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return null
  if (event.key === '1') return 'mail'
  if (event.key === '2') return 'agent'
  return null
}

const emptySlot = (): ModeSlot => ({
  selectedMailId: null,
  scrollTop: 0,
  composeDraft: '',
  checkedMailIds: [],
  agentSessionId: null,
})

export const useUiStore = create<UiStoreState>((set) => ({
  mode: 'mail',
  slots: { mail: emptySlot(), agent: emptySlot() },

  setMode: (mode) => set({ mode }),

  setSelectedMailId: (id) =>
    set((state) => ({
      slots: { ...state.slots, [state.mode]: { ...state.slots[state.mode], selectedMailId: id } },
    })),

  setScrollTop: (top) =>
    set((state) => ({
      slots: { ...state.slots, [state.mode]: { ...state.slots[state.mode], scrollTop: top } },
    })),

  setComposeDraft: (draft) =>
    set((state) => ({
      slots: { ...state.slots, [state.mode]: { ...state.slots[state.mode], composeDraft: draft } },
    })),

  setMailSelected: (id) =>
    set((state) => ({
      slots: { ...state.slots, mail: { ...state.slots.mail, selectedMailId: id } },
    })),

  setMailScrollTop: (top) =>
    set((state) => ({
      slots: { ...state.slots, mail: { ...state.slots.mail, scrollTop: Math.max(0, top) } },
    })),

  setMailCheckedIds: (ids) =>
    set((state) => ({
      slots: { ...state.slots, mail: { ...state.slots.mail, checkedMailIds: [...new Set(ids)] } },
    })),

  setAgentSessionId: (id) =>
    set((state) => ({
      slots: { ...state.slots, agent: { ...state.slots.agent, agentSessionId: id } },
    })),

  setAgentScrollTop: (top) =>
    set((state) => ({
      slots: { ...state.slots, agent: { ...state.slots.agent, scrollTop: Math.max(0, top) } },
    })),

  setAgentDraft: (draft) =>
    set((state) => ({
      slots: { ...state.slots, agent: { ...state.slots.agent, composeDraft: draft } },
    })),
}))
