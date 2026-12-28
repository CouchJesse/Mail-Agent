import { describe, expect, it } from 'vitest'
import {
  THINKING_BUDGETS,
  THINKING_DISABLED_MESSAGE,
  buildThinkingParams,
  extractReasoningDelta,
  probeThinkingCapability,
  resolveThinkingSettings,
  selectThinkingProfile,
  suggestThinkingCapability,
} from '../../src/main/services/ai/thinkingProfiles'

describe('thinkingProfiles', () => {
  it('关闭思考时不发送任何思考参数', () => {
    const resolved = resolveThinkingSettings({
      provider: { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', supportsThinking: 'yes' },
      model: 'gpt-4o-mini',
      request: { enabled: false },
      route: { enabled: true, depth: 'deep' },
      global: { enabled: true, depth: 'deep' },
    })
    expect(resolved.enabled).toBe(false)
    expect(resolved.params).toEqual({})
  })

  it('三档深度映射到不同推理预算或等效参数', () => {
    const openai = selectThinkingProfile({ providerName: 'OpenAI', baseUrl: 'https://api.openai.com/v1' })
    const shallow = buildThinkingParams(openai, 'shallow')
    const medium = buildThinkingParams(openai, 'medium')
    const deep = buildThinkingParams(openai, 'deep')
    expect(shallow).toEqual({ reasoning_effort: 'low' })
    expect(medium).toEqual({ reasoning_effort: 'medium' })
    expect(deep).toEqual({ reasoning_effort: 'high' })
    expect(THINKING_BUDGETS).toEqual({ shallow: 512, medium: 2048, deep: 8192 })
  })

  it('qwen 发送 enable_thinking 与 thinking_budget', () => {
    const qwen = selectThinkingProfile({ providerName: '通义千问', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' })
    expect(buildThinkingParams(qwen, 'deep')).toEqual({ enable_thinking: true, thinking_budget: 8192 })
  })

  it('未知服务商 mapped=false 并返回提示约束', () => {
    const profile = selectThinkingProfile({ providerName: 'Local', baseUrl: 'http://127.0.0.1:11434/v1' })
    expect(profile.mapped).toBe(false)
    const resolved = resolveThinkingSettings({
      provider: { name: 'Local', baseUrl: 'http://127.0.0.1:11434/v1', supportsThinking: 'unknown' },
      model: 'llama3.1',
      global: { enabled: true, depth: 'medium' },
    })
    expect(resolved.enabled).toBe(true)
    expect(resolved.params).toEqual({})
    expect(resolved.mapped).toBe(false)
    expect(resolved.promptHint).toBeTruthy()
  })

  it('deepseek-reasoner 关闭思考时切换普通模型', () => {
    const resolved = resolveThinkingSettings({
      provider: { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', supportsThinking: 'yes' },
      model: 'deepseek-reasoner',
      global: { enabled: false },
    })
    expect(resolved.enabled).toBe(false)
    expect(resolved.model).toBe('deepseek-chat')
  })

  it('supports_thinking=no 时强制关闭并给出降级提示', () => {
    const resolved = resolveThinkingSettings({
      provider: { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', supportsThinking: 'no' },
      model: 'gpt-4o-mini',
      global: { enabled: true, depth: 'deep' },
    })
    expect(resolved.enabled).toBe(false)
    expect(resolved.thinkingDegraded).toBe(true)
    expect(resolved.notice).toBe(THINKING_DISABLED_MESSAGE)
    expect(resolved.params).toEqual({})
  })

  it('优先级：单次请求 > 任务路由 > 全局', () => {
    const base = {
      provider: { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', supportsThinking: 'yes' as const },
      model: 'gpt-4o',
    }
    expect(
      resolveThinkingSettings({ ...base, request: { depth: 'deep' }, route: { depth: 'shallow' }, global: { enabled: true, depth: 'medium' } }).depth
    ).toBe('deep')
    expect(
      resolveThinkingSettings({ ...base, route: { enabled: false, depth: 'shallow' }, global: { enabled: true, depth: 'medium' } }).enabled
    ).toBe(false)
    expect(resolveThinkingSettings({ ...base, global: { enabled: true, depth: 'medium' } }).depth).toBe('medium')
  })

  it('按 profile 字段提取 reasoning_content 与 reasoning', () => {
    const profile = selectThinkingProfile({ providerName: 'OpenAI' })
    expect(extractReasoningDelta({ reasoning_content: '想' }, profile)).toBe('想')
    expect(extractReasoningDelta({ reasoning: '思考' }, profile)).toBe('思考')
    expect(extractReasoningDelta({ reasoning_content: '忽略' }, { ...profile, reasoningFields: ['reasoning'] })).toBe('')
    expect(extractReasoningDelta({ content: '正文' }, profile)).toBe('')
  })

  it('能力探测：成功有思考 tone、400 为 no、其他错误 unknown', async () => {
    const yes = await probeThinkingCapability({ providerName: 'OpenAI', supportsThinking: 'unknown' }, 'gpt-4o', async () => ({
      ok: true,
      reasoning: '先思考',
      text: '',
    }))
    expect(yes.supportsThinking).toBe('yes')
    const no = await probeThinkingCapability({ providerName: 'OpenAI', supportsThinking: 'unknown' }, 'gpt-4o', async () => ({
      ok: false,
      status: 400,
    }))
    expect(no.supportsThinking).toBe('no')
    const unknown = await probeThinkingCapability({ providerName: 'OpenAI', supportsThinking: 'yes' }, 'gpt-4o', async () => ({
      ok: false,
      status: 500,
    }))
    expect(unknown.supportsThinking).toBe('unknown')
  })

  it('模型名关键词给出思考能力建议', () => {
    expect(suggestThinkingCapability('deepseek-reasoner')).toBe('yes')
    expect(suggestThinkingCapability('qwen3-thinking')).toBe('yes')
    expect(suggestThinkingCapability('o3-mini')).toBe('yes')
    expect(suggestThinkingCapability('gpt-4o-mini')).toBe('unknown')
  })
})
