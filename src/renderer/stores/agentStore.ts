import { create } from 'zustand'
import type {
  AgentActionDto,
  AgentEvent,
  AgentInsightDto,
  AgentMessageDto,
  AgentScope,
  AgentSessionDto,
  InsightActionInput,
  InsightActionResult,
  ReportDto,
} from '../../shared/agentContracts'
import { invoke } from '@/lib/ipc'
import {
  MAX_CITED_MESSAGES,
  citedIdsFromMessage,
  initialAgentStreamState,
  reduceAgentEvent,
  shouldMarkAgentCompletionUnread,
  type AgentStreamState,
} from '@/lib/agentView'
import { useUiStore } from '@/stores/uiStore'

export interface CitedCard {
  id: string
  subject: string
  from: string
  sentAt: number
}

export interface AgentAiAvailability {
  configured: boolean
  providerName?: string
  model?: string
}

export interface AgentStoreState {
  initialized: boolean
  sessions: AgentSessionDto[]
  activeSessionId: string | null
  activeSession: AgentSessionDto | null
  messages: AgentMessageDto[]
  actions: AgentActionDto[]
  insights: AgentInsightDto[]
  stream: AgentStreamState
  reports: ReportDto[]
  citedMessageIds: string[]
  citedCards: Record<string, CitedCard | null>
  draftScope: AgentScope
  inputDraft: string
  sending: boolean
  noAi: boolean
  aiAvailability: AgentAiAvailability | null
  error: string | null
  lastSend: { text: string; thinking: { enabled: boolean; depth: 'shallow' | 'medium' | 'deep' } } | null
  completedUnreadSessionIds: string[]
  initialize: (options?: { skipAutoSelect?: boolean; preferredSessionId?: string | null }) => Promise<void>
  refreshAiAvailability: () => Promise<void>
  loadSessions: (options?: { selectFirst?: boolean }) => Promise<void>
  selectSession: (sessionId: string) => Promise<void>
  refreshDetail: () => Promise<void>
  newConversation: () => void
  updateSession: (
    sessionId: string,
    patch: { title?: string; scope?: AgentScope; pinned?: boolean },
  ) => Promise<AgentSessionDto | null>
  updateActiveSession: (patch: { title?: string; scope?: AgentScope; pinned?: boolean }) => Promise<boolean>
  deleteSession: (sessionId: string) => Promise<boolean>
  clearSessions: () => Promise<number | null>
  setInputDraft: (draft: string) => void
  setDraftScope: (scope: AgentScope) => void
  setCitedMessageIds: (ids: string[]) => void
  addCited: (id: string) => void
  removeCited: (id: string) => void
  loadCitedCards: (ids: string[]) => Promise<void>
  send: (
    text: string,
    thinking: { enabled: boolean; depth: 'shallow' | 'medium' | 'deep' },
  ) => Promise<boolean>
  stop: () => Promise<boolean>
  confirmAction: (actionId: string, decision: 'confirm' | 'cancel') => Promise<boolean>
  retryAction: (actionId: string) => Promise<boolean>
  insightAction: (
    insightId: string,
    action: InsightActionInput['action'],
    options?: { payload?: Record<string, unknown>; confirm?: boolean },
  ) => Promise<InsightActionResult | null>
  applyEvent: (event: AgentEvent) => void
  markCompletedSeen: () => void
  loadReports: () => Promise<void>
}

function upsertById<T extends { id: string }>(list: T[], item: T): T[] {
  return list.some((existing) => existing.id === item.id)
    ? list.map((existing) => (existing.id === item.id ? item : existing))
    : [...list, item]
}

function upsertMessage(list: AgentMessageDto[], message: AgentMessageDto): AgentMessageDto[] {
  return upsertById(list, message)
}

function upsertActionList(list: AgentActionDto[], action: AgentActionDto): AgentActionDto[] {
  return list.some((existing) => existing.id === action.id)
    ? list.map((existing) => (existing.id === action.id ? action : existing))
    : [action, ...list]
}

function mergeInsightList(list: AgentInsightDto[], incoming: AgentInsightDto[]): AgentInsightDto[] {
  const map = new Map(list.map((item) => [item.id, item]))
  for (const item of incoming) map.set(item.id, item)
  return [...map.values()]
}

function eventSessionId(event: AgentEvent): string | null {
  if (event.type === 'session') return event.session.id
  if ('sessionId' in event) return event.sessionId
  return null
}

export const useAgentStore = create<AgentStoreState>((set, get) => ({
  initialized: false,
  sessions: [],
  activeSessionId: null,
  activeSession: null,
  messages: [],
  actions: [],
  insights: [],
  stream: initialAgentStreamState(),
  reports: [],
  citedMessageIds: [],
  citedCards: {},
  draftScope: {},
  inputDraft: '',
  sending: false,
  noAi: false,
  aiAvailability: null,
  error: null,
  lastSend: null,
  completedUnreadSessionIds: [],

  initialize: async (options = {}) => {
    const [sessionsRes, aiRes, reportsRes] = await Promise.all([
      invoke('agent:sessions', {}).catch(() => null),
      invoke('ai:test').catch(() => null),
      invoke('reports:list', { limit: 5 }).catch(() => null),
    ])
    const aiAvailability: AgentAiAvailability | null =
      aiRes && aiRes.ok
        ? {
            configured: aiRes.configured,
            providerName: aiRes.providerName,
            model: aiRes.model,
          }
        : null
    const noAi = !aiRes || !aiRes.ok || !aiRes.configured
    const sessions = sessionsRes && sessionsRes.ok ? sessionsRes.sessions : []
    const reports = reportsRes && reportsRes.ok ? reportsRes.data : []
    set({ initialized: true, sessions, noAi, aiAvailability, reports })
    if (!options.skipAutoSelect && !get().activeSessionId && sessions.length > 0) {
      const preferred = options.preferredSessionId
        ? sessions.find((session) => session.id === options.preferredSessionId)
        : undefined
      await get().selectSession(preferred?.id ?? sessions[0].id)
    }
  },

  refreshAiAvailability: async () => {
    const aiRes = await invoke('ai:test').catch(() => null)
    const aiAvailability: AgentAiAvailability | null =
      aiRes && aiRes.ok
        ? {
            configured: aiRes.configured,
            providerName: aiRes.providerName,
            model: aiRes.model,
          }
        : null
    set({ noAi: !aiRes || !aiRes.ok || !aiRes.configured, aiAvailability })
  },

  loadSessions: async (options = {}) => {
    const res = await invoke('agent:sessions', {})
    if (!res.ok) return
    const sessions = res.sessions
    const state = get()
    const active = state.activeSessionId
      ? sessions.find((session) => session.id === state.activeSessionId) ?? null
      : null
    const shouldSelectFirst = options.selectFirst !== false && !state.activeSessionId && sessions.length > 0
    set({ sessions, activeSession: active ?? state.activeSession })
    if (shouldSelectFirst) await get().selectSession(sessions[0].id)
  },

  selectSession: async (sessionId) => {
    const state = get()
    if (state.activeSessionId === sessionId && state.messages.length > 0) return
    set({
      activeSessionId: sessionId,
      activeSession: state.sessions.find((session) => session.id === sessionId) ?? null,
      messages: [],
      actions: [],
      insights: [],
      stream: initialAgentStreamState(),
      error: null,
    })
    set((current) => ({
      completedUnreadSessionIds: current.completedUnreadSessionIds.filter((id) => id !== sessionId),
    }))
    await get().refreshDetail()
  },

  refreshDetail: async () => {
    const sessionId = get().activeSessionId
    if (!sessionId) return
    const res = await invoke('agent:session:get', { sessionId })
    if (!res.ok) {
      set({ error: res.message ?? '会话加载失败' })
      return
    }
    if (get().activeSessionId !== sessionId) return
    const citedIds: string[] = []
    for (const message of res.messages) {
      for (const id of citedIdsFromMessage(message)) {
        if (!citedIds.includes(id)) citedIds.push(id)
      }
    }
    set((state) => ({
      activeSession: res.session,
      sessions: state.sessions.some((session) => session.id === res.session.id)
        ? state.sessions.map((session) => (session.id === res.session.id ? res.session : session))
        : [res.session, ...state.sessions],
      messages: res.messages,
      actions: res.actions,
      insights: res.insights,
      error: null,
    }))
    if (citedIds.length > 0) void get().loadCitedCards(citedIds)
  },

  newConversation: () => {
    set({
      activeSessionId: null,
      activeSession: null,
      messages: [],
      actions: [],
      insights: [],
      stream: initialAgentStreamState(),
      citedMessageIds: [],
      inputDraft: '',
      error: null,
      sending: false,
    })
  },

  updateSession: async (sessionId, patch) => {
    const res = await invoke('agent:session:update', { sessionId, ...patch })
    if (!res.ok) {
      set({ error: res.message ?? '会话更新失败' })
      return null
    }
    set((state) => ({
      sessions: state.sessions.map((session) => (session.id === res.session.id ? res.session : session)),
      activeSession: state.activeSessionId === res.session.id ? res.session : state.activeSession,
      error: null,
    }))
    return res.session
  },

  updateActiveSession: async (patch) => {
    const sessionId = get().activeSessionId
    if (!sessionId) return false
    const updated = await get().updateSession(sessionId, patch)
    return updated !== null
  },

  deleteSession: async (sessionId) => {
    const res = await invoke('agent:session:delete', { sessionId })
    if (!res.ok) return false
    const remaining = get().sessions.filter((session) => session.id !== sessionId)
    if (get().activeSessionId === sessionId) {
      set({
        sessions: remaining,
        activeSessionId: null,
        activeSession: null,
        messages: [],
        actions: [],
        insights: [],
        stream: initialAgentStreamState(),
        error: null,
      })
      if (remaining.length > 0) await get().selectSession(remaining[0].id)
    } else {
      set({ sessions: remaining })
    }
    return true
  },

  clearSessions: async () => {
    try {
      const res = await invoke('agent:sessions:clear', {})
      if (!res.ok) {
        set({ error: res.message ?? '清空会话失败', sending: false })
        return null
      }
      set({
        sessions: [],
        activeSessionId: null,
        activeSession: null,
        messages: [],
        actions: [],
        insights: [],
        stream: initialAgentStreamState(),
        error: null,
        sending: false,
        completedUnreadSessionIds: [],
      })
      return res.cleared
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : '清空会话失败',
        sending: false,
      })
      return null
    }
  },

  setInputDraft: (inputDraft) => set({ inputDraft }),

  setDraftScope: (draftScope) => set({ draftScope }),

  setCitedMessageIds: (ids) => {
    const unique = [...new Set(ids)].slice(0, MAX_CITED_MESSAGES)
    set({ citedMessageIds: unique })
    if (unique.length > 0) void get().loadCitedCards(unique)
  },

  addCited: (id) => {
    const current = get().citedMessageIds
    if (current.includes(id) || current.length >= MAX_CITED_MESSAGES) return
    const next = [...current, id]
    set({ citedMessageIds: next })
    void get().loadCitedCards([id])
  },

  removeCited: (id) => set((state) => ({ citedMessageIds: state.citedMessageIds.filter((item) => item !== id) })),

  loadCitedCards: async (ids) => {
    const state = get()
    const missing = ids.filter((id) => !(id in state.citedCards))
    if (missing.length === 0) return
    const updates: Record<string, CitedCard | null> = {}
    await Promise.all(
      missing.map(async (id) => {
        try {
          const res = await invoke('mail:getThread', { messageId: id })
          if (!res.ok) {
            updates[id] = null
            return
          }
          const message = res.messages.find((item) => item.id === id)
          updates[id] = message
            ? {
                id: message.id,
                subject: message.subject,
                from: message.from.name || message.from.email || '未知发件人',
                sentAt: message.sentAt,
              }
            : null
        } catch {
          updates[id] = null
        }
      }),
    )
    set((current) => ({ citedCards: { ...current.citedCards, ...updates } }))
  },

  send: async (text, thinking) => {
    const trimmed = text.trim()
    if (!trimmed || get().noAi || get().sending) return false
    set((state) => ({
      sending: true,
      error: null,
      lastSend: { text: trimmed, thinking },
      stream: { ...initialAgentStreamState(), sessionId: state.activeSessionId, status: 'streaming' },
    }))
    const state = get()
    const cited = state.citedMessageIds
    try {
      const res = await invoke('agent:send', {
        ...(state.activeSessionId ? { sessionId: state.activeSessionId } : {}),
        text: trimmed,
        scope: state.activeSession?.scope ?? state.draftScope,
        ...(cited.length > 0 ? { citedMessageIds: cited } : {}),
        thinking: { enabled: thinking.enabled, depth: thinking.depth },
      })
      if (!res.ok) {
        set({ sending: false, error: res.message ?? '发送失败', stream: { ...get().stream, status: 'error' } })
        return false
      }
      set((current) => ({
        activeSessionId: res.sessionId,
        citedMessageIds: [],
        inputDraft: '',
        stream: {
          ...current.stream,
          sessionId: res.sessionId,
          status: current.stream.status === 'idle' ? 'streaming' : current.stream.status,
        },
      }))
      await get().refreshDetail()
      return true
    } catch (error) {
      set({
        sending: false,
        error: error instanceof Error ? error.message : '发送失败',
        stream: { ...get().stream, status: 'error' },
      })
      return false
    }
  },

  stop: async () => {
    const sessionId = get().activeSessionId
    if (!sessionId) return false
    const res = await invoke('agent:stop', { sessionId })
    return res.ok && res.stopped
  },

  confirmAction: async (actionId, decision) => {
    const res = await invoke('agent:confirmAction', { actionId, decision })
    if (!res.ok) {
      set({ error: res.message ?? '动作确认失败' })
      return false
    }
    if (res.action) {
      set((state) => ({
        actions: upsertActionList(state.actions, res.action!),
        stream: {
          ...state.stream,
          actions: upsertActionList(state.stream.actions, res.action!),
          liveAction: state.stream.liveAction?.id === res.action!.id ? res.action! : state.stream.liveAction,
        },
        error: null,
      }))
    }
    return true
  },

  retryAction: async (actionId) => {
    const res = await invoke('agent:action:retry', { actionId })
    if (!res.ok) {
      set({ error: res.message ?? '重试失败' })
      return false
    }
    set((state) => ({
      actions: upsertActionList(state.actions, res.action),
      stream: {
        ...state.stream,
        actions: upsertActionList(state.stream.actions, res.action),
        liveAction: state.stream.liveAction?.id === res.action.id ? res.action : state.stream.liveAction,
      },
      error: null,
    }))
    return true
  },

  insightAction: async (insightId, action, options = {}) => {
    const res = await invoke('insights:action', {
      insightId,
      action,
      ...(options.payload ? { payload: options.payload } : {}),
      ...(options.confirm !== undefined ? { confirm: options.confirm } : {}),
    })
    if (!res.ok) {
      set({ error: res.message ?? '洞察操作失败' })
      return null
    }
    set((state) => ({
      insights: mergeInsightList(state.insights, [res.insight]),
      stream: { ...state.stream, liveInsights: mergeInsightList(state.stream.liveInsights, [res.insight]) },
      ...(res.actionProposal
        ? { actions: upsertActionList(state.actions, res.actionProposal) }
        : {}),
      error: null,
    }))
    return res
  },

  applyEvent: (event) => {
    const state = get()
    const sid = eventSessionId(event)
    if (sid && !state.activeSessionId && event.type !== 'session') {
      set({ activeSessionId: sid })
    } else if (sid && state.activeSessionId && sid !== state.activeSessionId) {
      if (event.type === 'done' || event.type === 'error' || event.type === 'interrupted') {
        set((current) => ({
          completedUnreadSessionIds: current.completedUnreadSessionIds.includes(sid)
            ? current.completedUnreadSessionIds
            : [...current.completedUnreadSessionIds, sid],
        }))
        void get().loadSessions({ selectFirst: false })
      }
      return
    }
    if (event.type === 'session') {
      set((current) => ({
        sessions: current.sessions.some((session) => session.id === event.session.id)
          ? current.sessions.map((session) => (session.id === event.session.id ? event.session : session))
          : [event.session, ...current.sessions],
        activeSession: current.activeSessionId === event.session.id ? event.session : current.activeSession,
        stream: reduceAgentEvent(current.stream, event),
      }))
      return
    }
    const nextStream = reduceAgentEvent(state.stream, event)
    switch (event.type) {
      case 'user_message': {
        set((current) => ({
          stream: nextStream,
          messages: upsertMessage(current.messages, event.message),
          sending: true,
          error: null,
        }))
        const cited = citedIdsFromMessage(event.message)
        if (cited.length > 0) void get().loadCitedCards(cited)
        return
      }
      case 'actionCard':
      case 'actionResult': {
        set((current) => ({
          stream: nextStream,
          actions: upsertActionList(current.actions, event.action),
        }))
        return
      }
      case 'insight': {
        set((current) => ({
          stream: nextStream,
          insights: mergeInsightList(current.insights, event.insights),
        }))
        return
      }
      case 'done': {
        set((current) => ({
          stream: nextStream,
          messages: upsertMessage(current.messages, event.message),
          sending: false,
          error: null,
          ...(shouldMarkAgentCompletionUnread(useUiStore.getState().mode) &&
          !current.completedUnreadSessionIds.includes(event.sessionId)
            ? { completedUnreadSessionIds: [...current.completedUnreadSessionIds, event.sessionId] }
            : {}),
          ...(event.session
            ? {
                activeSession: event.session,
                sessions: current.sessions.some((session) => session.id === event.session!.id)
                  ? current.sessions.map((session) => (session.id === event.session!.id ? event.session! : session))
                  : [event.session!, ...current.sessions],
              }
            : {}),
        }))
        void get().refreshDetail()
        void get().loadSessions({ selectFirst: false })
        void get().loadReports()
        return
      }
      case 'error': {
        set((current) => ({
          stream: nextStream,
          sending: false,
          error: event.message,
          ...(shouldMarkAgentCompletionUnread(useUiStore.getState().mode) &&
          !current.completedUnreadSessionIds.includes(event.sessionId)
            ? { completedUnreadSessionIds: [...current.completedUnreadSessionIds, event.sessionId] }
            : {}),
        }))
        void get().refreshDetail()
        return
      }
      case 'interrupted': {
        set((current) => ({
          stream: nextStream,
          sending: false,
          ...(shouldMarkAgentCompletionUnread(useUiStore.getState().mode) &&
          !current.completedUnreadSessionIds.includes(event.sessionId)
            ? { completedUnreadSessionIds: [...current.completedUnreadSessionIds, event.sessionId] }
            : {}),
        }))
        void get().refreshDetail()
        return
      }
      case 'dataUpdated': {
        set({ stream: nextStream })
        void get().refreshDetail()
        return
      }
      default:
        set({ stream: nextStream })
    }
  },

  markCompletedSeen: () => set({ completedUnreadSessionIds: [] }),

  loadReports: async () => {
    const res = await invoke('reports:list', { limit: 5 })
    if (res.ok) set({ reports: res.data })
  },
}))
