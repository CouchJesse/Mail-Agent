import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  confidenceLabel,
  sampleBadge,
  summaryFreshness,
} from '../../src/renderer/lib/aiCards'
import { useSettingsStore } from '../../src/renderer/stores/settingsStore'

describe('ai card display helpers', () => {
  it('labels confidence by threshold', () => {
    expect(confidenceLabel(0.93)).toEqual({ label: '置信度 93%', tone: 'high' })
    expect(confidenceLabel(0.72)).toEqual({ label: '置信度 72%', tone: 'medium' })
    expect(confidenceLabel(0.4)).toEqual({ label: '置信度 40%', tone: 'low' })
    expect(confidenceLabel(undefined)).toEqual({ label: '置信度未知', tone: 'low' })
    expect(confidenceLabel(1.4)).toEqual({ label: '置信度 100%', tone: 'high' })
  })

  it('marks sampled sessions only when sampled', () => {
    expect(sampleBadge(true)).toEqual({ visible: true, label: '长会话已采样' })
    expect(sampleBadge(false)).toEqual({ visible: false, label: '' })
    expect(sampleBadge(undefined)).toEqual({ visible: false, label: '' })
  })

  it('marks stale and expired summaries', () => {
    const now = 1_000_000_000
    expect(
      summaryFreshness({ stale: true, generatedAt: now - 1000, ttlMs: 60_000, now })
    ).toMatchObject({ stale: true, label: '原文已变化 · 摘要待刷新' })
    expect(
      summaryFreshness({ generatedAt: now - 120_000, ttlMs: 60_000, now })
    ).toMatchObject({ stale: true, label: '摘要已过期' })
    expect(
      summaryFreshness({ generatedAt: now - 10_000, ttlMs: 60_000, now })
    ).toMatchObject({ stale: false, label: '已缓存 · 原文未变化' })
    expect(summaryFreshness({ now })).toMatchObject({
      stale: false,
      label: '已缓存 · 原文未变化',
    })
  })
})

describe('settingsStore ai availability degradation', () => {
  beforeEach(() => {
    useSettingsStore.setState({ aiConfigured: false, aiStatus: 'unknown' })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('degrades to not-configured when ai:test returns NOT_AVAILABLE', async () => {
    vi.stubGlobal('window', {
      mailAgent: {
        invoke: vi.fn(async () => ({
          ok: false,
          code: 'NOT_AVAILABLE',
          message: 'AI 服务将在后续版本提供',
        })),
        getAppInfo: vi.fn(),
      },
    })
    await useSettingsStore.getState().refreshAiAvailability()
    expect(useSettingsStore.getState().aiConfigured).toBe(false)
    expect(useSettingsStore.getState().aiStatus).toBe('not-configured')
  })

  it('marks available when ai:test succeeds', async () => {
    vi.stubGlobal('window', {
      mailAgent: {
        invoke: vi.fn(async () => ({ ok: true, latencyMs: 120 })),
        getAppInfo: vi.fn(),
      },
    })
    await useSettingsStore.getState().refreshAiAvailability()
    expect(useSettingsStore.getState().aiConfigured).toBe(true)
    expect(useSettingsStore.getState().aiStatus).toBe('available')
  })

  it('degrades to unavailable when bridge is missing or throws', async () => {
    await useSettingsStore.getState().refreshAiAvailability()
    expect(useSettingsStore.getState().aiConfigured).toBe(false)
    expect(useSettingsStore.getState().aiStatus).toBe('unavailable')
  })
})
