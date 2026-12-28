export type ConfidenceTone = 'high' | 'medium' | 'low'

export interface ConfidenceLabel {
  label: string
  tone: ConfidenceTone
}

export function confidenceLabel(confidence?: number): ConfidenceLabel {
  if (typeof confidence !== 'number' || !Number.isFinite(confidence)) {
    return { label: '置信度未知', tone: 'low' }
  }
  const normalized = Math.max(0, Math.min(1, confidence))
  const tone: ConfidenceTone =
    normalized >= 0.85 ? 'high' : normalized >= 0.6 ? 'medium' : 'low'
  return { label: `置信度 ${Math.round(normalized * 100)}%`, tone }
}

export interface SampleBadge {
  visible: boolean
  label: string
}

export function sampleBadge(sampled?: boolean): SampleBadge {
  return sampled
    ? { visible: true, label: '长会话已采样' }
    : { visible: false, label: '' }
}

export const SUMMARY_CACHE_TTL_MS = 24 * 60 * 60 * 1000

export interface SummaryFreshness {
  stale: boolean
  label: string
}

export function summaryFreshness(input: {
  stale?: boolean
  generatedAt?: number | null
  ttlMs?: number
  now?: number
}): SummaryFreshness {
  if (input.stale) return { stale: true, label: '原文已变化 · 摘要待刷新' }
  const now = input.now ?? Date.now()
  const ttl = input.ttlMs ?? SUMMARY_CACHE_TTL_MS
  if (
    typeof input.generatedAt === 'number' &&
    Number.isFinite(input.generatedAt) &&
    input.generatedAt > 0 &&
    now - input.generatedAt > ttl
  ) {
    return { stale: true, label: '摘要已过期' }
  }
  return { stale: false, label: '已缓存 · 原文未变化' }
}
