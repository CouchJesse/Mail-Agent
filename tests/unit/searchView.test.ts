import { describe, expect, it } from 'vitest'
import {
  buildIntentDetailLines,
  buildIntentTags,
  buildSortExplanation,
  DEGRADED_SEMANTIC_MESSAGE,
  initialSemanticEnabled,
  resolveSemanticView,
  semanticFallbackHint,
  SEMANTIC_SORT_EXPLANATION,
} from '../../src/renderer/lib/searchView'
import type { SearchIntentInfo } from '../../src/main/services/SearchService'

const fullIntent: SearchIntentInfo = {
  timeRange: { from: '2026-12-15', to: '2026-12-22', label: '近 30 天' },
  people: ['王敏'],
  topics: ['账期'],
  attachment: {
    filenameKeywords: ['报价单'],
    types: ['pdf'],
    contentKeywords: ['合同'],
  },
  actions: ['unreplied', 'has_deadline'],
  keywords: ['报价'],
  filters: {
    label: '客户-王敏',
    unreadOnly: true,
    starredOnly: false,
    attachmentOnly: true,
    importance: 'high',
  },
  ignored: ['filters.unknown'],
}

describe('语义搜索意图标签与解析详情', () => {
  it('生成时间/人物/主题/附件/动作/筛选/关键词标签', () => {
    const tags = buildIntentTags(fullIntent)
    expect(tags).toEqual([
      { kind: 'time', label: '时间：近 30 天' },
      { kind: 'person', label: '人物：王敏' },
      { kind: 'topic', label: '主题：账期' },
      { kind: 'attachment', label: '附件：报价单 / pdf / 合同' },
      { kind: 'action', label: '动作：未回复、有截止时间' },
      { kind: 'filter', label: '筛选：标签：客户-王敏、未读、有附件、重要度：高' },
      { kind: 'keyword', label: '关键词：报价' },
    ])
    expect(buildIntentTags(null)).toEqual([])
  })

  it('时间范围无 label 时由起止日期格式化，附件为空不生成标签', () => {
    const intent: SearchIntentInfo = {
      timeRange: { from: '2026-12-01', to: '2026-12-22' },
      people: [],
      topics: [],
      attachment: null,
      actions: [],
      keywords: [],
      filters: null,
      ignored: [],
    }
    expect(buildIntentTags(intent)).toEqual([{ kind: 'time', label: '时间：2026-12-01 至 2026-12-22' }])
    const fromOnly = buildIntentTags({
      ...intent,
      timeRange: { from: '2026-12-01' },
      attachment: { filenameKeywords: [], types: [], contentKeywords: [] },
    })
    expect(fromOnly).toEqual([{ kind: 'time', label: '时间：2026-12-01 之后' }])
  })

  it('解析详情包含各字段、动作与忽略项', () => {
    const lines = buildIntentDetailLines(fullIntent)
    expect(lines).toContain('时间：近 30 天')
    expect(lines).toContain('人物：王敏')
    expect(lines).toContain('主题：账期')
    expect(lines).toContain('附件：报价单 / pdf / 合同')
    expect(lines).toContain('动作：未回复、有截止时间')
    expect(lines).toContain('筛选：标签：客户-王敏、未读、有附件、重要度：高')
    expect(lines).toContain('关键词：报价')
    expect(lines).toContain('已忽略：filters.unknown')
    expect(buildIntentDetailLines(null)).toEqual([])
  })
})

describe('排序说明与语义降级状态映射', () => {
  it('按语义重排、缓存与候选数生成排序说明', () => {
    expect(SEMANTIC_SORT_EXPLANATION).toContain('按 BM25 与字段权重排序')
    expect(buildSortExplanation({ semantic: true })).toBe(SEMANTIC_SORT_EXPLANATION)
    const withExtras = buildSortExplanation({
      semantic: true,
      rerankApplied: true,
      cacheHit: true,
      candidatesConsidered: 36,
    })
    expect(withExtras).toContain(SEMANTIC_SORT_EXPLANATION)
    expect(withExtras).toContain('候选集 36 封')
    expect(withExtras).toContain('已应用模型重排')
    expect(withExtras).toContain('本次意图解析来自缓存')
    const noRerank = buildSortExplanation({ semantic: true, rerankApplied: false })
    expect(noRerank).toContain('未应用模型重排')
    const keyword = buildSortExplanation({ semantic: false })
    expect(keyword).toContain('关键词模式')
  })

  it('fallback 原因给出对应提示文案', () => {
    expect(semanticFallbackHint('ai_unavailable', null)).toContain('尚未配置 AI 服务')
    expect(semanticFallbackHint('timeout', null)).toContain('超时')
    expect(semanticFallbackHint('invalid_intent', null)).toContain('查询意图解析失败')
    expect(semanticFallbackHint('empty_intent', null)).toContain('未识别到可检索条件')
    expect(semanticFallbackHint('query_too_short', null)).toContain('少于 4 个字')
    expect(semanticFallbackHint('ai_failed', null)).toContain('语义解析失败')
    expect(semanticFallbackHint('ai_failed', '后端返回的具体提示')).toBe('后端返回的具体提示')
    expect(semanticFallbackHint('unknown', null)).toBe(DEGRADED_SEMANTIC_MESSAGE)
  })

  it('无配置/超时/失败回退展示降级文案且保留关键词结果状态', () => {
    const noConfig = resolveSemanticView({
      semantic: true,
      result: {
        fallback: true,
        fallbackReason: 'ai_unavailable',
        hint: '尚未配置 AI 服务，已回退关键词搜索',
        intent: null,
        mode: 'semantic',
        items: [{ id: 'm1' }],
      },
    })
    expect(noConfig.active).toBe(true)
    expect(noConfig.fallback).toBe(true)
    expect(noConfig.degraded).toBe(true)
    expect(noConfig.headline).toBe(DEGRADED_SEMANTIC_MESSAGE)
    expect(noConfig.hint).toContain('尚未配置 AI 服务')
    expect(noConfig.tags).toEqual([])
    expect(noConfig.empty).toBe(false)

    const timeout = resolveSemanticView({
      semantic: true,
      result: {
        fallback: true,
        fallbackReason: 'timeout',
        hint: '语义解析超时（超过 6 秒），已回退关键词搜索',
        mode: 'semantic',
        items: [],
      },
    })
    expect(timeout.degraded).toBe(true)
    expect(timeout.headline).toBe(DEGRADED_SEMANTIC_MESSAGE)
    expect(timeout.hint).toContain('超时')
    expect(timeout.empty).toBe(true)

    const failed = resolveSemanticView({
      semantic: true,
      error: '无法连接本地搜索服务',
      result: null,
    })
    expect(failed.degraded).toBe(true)
    expect(failed.headline).toBe(DEGRADED_SEMANTIC_MESSAGE)
    expect(failed.hint).toContain('无法连接本地搜索服务')
  })

  it('语义成功返回意图标签、详情、排序说明与空结果状态', () => {
    const ok = resolveSemanticView({
      semantic: true,
      result: {
        fallback: false,
        intent: fullIntent,
        mode: 'semantic',
        cacheHit: true,
        candidatesConsidered: 20,
        rerankApplied: true,
        items: [{ id: 'm1' }],
      },
    })
    expect(ok.fallback).toBe(false)
    expect(ok.degraded).toBe(false)
    expect(ok.headline).toBe('语义结果 · 已理解意图')
    expect(ok.tags.map((tag) => tag.kind)).toContain('time')
    expect(ok.tags.map((tag) => tag.kind)).toContain('person')
    expect(ok.tags.map((tag) => tag.kind)).toContain('attachment')
    expect(ok.details.length).toBeGreaterThan(4)
    expect(ok.sortExplanation).toContain('已应用模型重排')
    expect(ok.cacheHit).toBe(true)
    expect(ok.empty).toBe(false)

    const empty = resolveSemanticView({
      semantic: true,
      result: {
        fallback: false,
        intent: fullIntent,
        mode: 'semantic',
        items: [],
      },
    })
    expect(empty.empty).toBe(true)
    expect(empty.degraded).toBe(false)
    expect(empty.headline).toBe('语义结果 · 已理解意图')

    const emptyIntent = resolveSemanticView({
      semantic: true,
      result: {
        fallback: true,
        fallbackReason: 'empty_intent',
        hint: '未识别到可检索条件，已展示关键词搜索结果',
        mode: 'semantic',
        items: [{ id: 'm1' }],
      },
    })
    expect(emptyIntent.degraded).toBe(true)
    expect(emptyIntent.hint).toContain('未识别到可检索条件')
  })

  it('语义关闭与 loading 状态映射', () => {
    const off = resolveSemanticView({ semantic: false, result: null })
    expect(off.active).toBe(false)
    expect(off.showAlert).toBe(false)

    const loading = resolveSemanticView({ semantic: true, loading: true, result: null })
    expect(loading.showAlert).toBe(true)
    expect(loading.loading).toBe(true)
    expect(loading.headline).toContain('正在解析')
  })

  it('?semantic=1 初始态：显式参数优先，未指定时 mock 保持原型开启', () => {
    expect(initialSemanticEnabled('1', false)).toBe(true)
    expect(initialSemanticEnabled('1', true)).toBe(true)
    expect(initialSemanticEnabled('0', true)).toBe(false)
    expect(initialSemanticEnabled('0', false)).toBe(false)
    expect(initialSemanticEnabled(null, true)).toBe(true)
    expect(initialSemanticEnabled(null, false)).toBe(false)
  })
})
