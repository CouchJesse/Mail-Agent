import { describe, expect, it } from 'vitest'
import {
  applyModelFetchResult,
  buildProviderSaveInput,
  depthFromLabel,
  depthToLabel,
  effectiveRouteThinking,
  formatApiKeyMask,
  formatCost,
  formatNumber,
  formatProviderBreakdown,
  formatTaskUsage,
  formatUsageCards,
  getDeleteProviderPrompt,
  mapProviderDto,
  mapTaskRoutes,
  mapUsageByDay,
  overrideRouteThinking,
  planRedactionToggle,
  privacyAcceptanceStatus,
  providerKeyMask,
  REDACTION_OFF_RISK_MESSAGE,
  restoreRouteThinkingToGlobal,
  routeFollowsGlobal,
  thinkingFromLabel,
  thinkingToLabel,
  validateProviderForm,
  type ProviderFormValues,
} from '../../src/renderer/lib/aiSettings'
import { AI_PRIVACY_NOTICE_VERSION } from '../../src/shared/aiPrivacy'
import type { AiProviderDto, AiTaskRoutesResponse } from '../../src/shared/aiContracts'

const baseForm: ProviderFormValues = {
  name: 'DeepSeek',
  baseUrl: 'https://api.deepseek.com/v1/',
  apiKey: 'sk-test-1234567890',
  model: 'deepseek-chat',
  inputPrice: '2',
  outputPrice: '8',
}

describe('AI 配置表单校验', () => {
  it('名称 1–30 唯一、URL http(s)、Key 1–512、模型名 1–100、单价 0–9999', () => {
    const ok = validateProviderForm(baseForm, {
      existingProviders: [{ id: 'p1', name: 'OpenAI' }],
      editingId: 'p2',
    })
    expect(ok.ok).toBe(true)
    expect(ok.normalized).toEqual({
      name: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: 'sk-test-1234567890',
      model: 'deepseek-chat',
      inputPricePerM: 2,
      outputPricePerM: 8,
    })

    const emptyName = validateProviderForm({ ...baseForm, name: '  ' }, { existingProviders: [] })
    expect(emptyName.ok).toBe(false)
    expect(emptyName.errors.name).toContain('1–30')
    const longName = validateProviderForm({ ...baseForm, name: 'x'.repeat(31) }, { existingProviders: [] })
    expect(longName.errors.name).toBeTruthy()
    const duplicate = validateProviderForm(baseForm, {
      existingProviders: [{ id: 'p1', name: 'deepseek' }],
    })
    expect(duplicate.ok).toBe(false)
    expect(duplicate.errors.name).toContain('已存在')
    const sameWhenEditing = validateProviderForm(baseForm, {
      existingProviders: [{ id: 'p1', name: 'DeepSeek' }],
      editingId: 'p1',
      hasExistingKey: true,
    })
    expect(sameWhenEditing.ok).toBe(true)

    const badUrl = validateProviderForm({ ...baseForm, baseUrl: 'ftp://api.example.com' }, { existingProviders: [] })
    expect(badUrl.errors.baseUrl).toContain('http:// 或 https://')
    const noHost = validateProviderForm({ ...baseForm, baseUrl: 'https://' }, { existingProviders: [] })
    expect(noHost.errors.baseUrl).toBeTruthy()

    const missingKey = validateProviderForm({ ...baseForm, apiKey: '' }, { existingProviders: [] })
    expect(missingKey.errors.apiKey).toContain('不能为空')
    const editWithoutKey = validateProviderForm(
      { ...baseForm, apiKey: '' },
      { existingProviders: [], editingId: 'p1', hasExistingKey: true },
    )
    expect(editWithoutKey.ok).toBe(true)
    expect(editWithoutKey.normalized?.apiKey).toBeUndefined()
    const longKey = validateProviderForm({ ...baseForm, apiKey: 'k'.repeat(513) }, { existingProviders: [] })
    expect(longKey.errors.apiKey).toContain('1–512')

    const longModel = validateProviderForm({ ...baseForm, model: 'm'.repeat(101) }, { existingProviders: [] })
    expect(longModel.errors.model).toContain('1–100')
    const emptyModel = validateProviderForm({ ...baseForm, model: '' }, { existingProviders: [] })
    expect(emptyModel.ok).toBe(true)
    expect(emptyModel.normalized?.model).toBeNull()

    for (const badPrice of ['-1', '10000', 'abc']) {
      const invalid = validateProviderForm({ ...baseForm, inputPrice: badPrice }, { existingProviders: [] })
      expect(invalid.ok).toBe(false)
      expect(invalid.errors.inputPrice).toContain('0–9999')
    }
    const emptyPrice = validateProviderForm(
      { ...baseForm, inputPrice: '', outputPrice: '' },
      { existingProviders: [] },
    )
    expect(emptyPrice.ok).toBe(true)
    expect(emptyPrice.normalized?.inputPricePerM).toBeNull()
    expect(emptyPrice.normalized?.outputPricePerM).toBeNull()
  })

  it('保存输入合并已有模型并保留未验证状态由保存结果决定', () => {
    const normalized = validateProviderForm(baseForm, { existingProviders: [] }).normalized!
    const input = buildProviderSaveInput(normalized, {
      editingId: 'p1',
      existingModels: ['deepseek-reasoner'],
      supportsThinking: 'yes',
      allowLocalGateway: true,
    })
    expect(input).toMatchObject({
      id: 'p1',
      name: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: 'sk-test-1234567890',
      models: ['deepseek-reasoner', 'deepseek-chat'],
      defaultModel: 'deepseek-chat',
      inputPricePerM: 2,
      outputPricePerM: 8,
      supportsThinking: 'yes',
      allowLocalGateway: true,
    })
    const noKey = buildProviderSaveInput({ ...normalized, apiKey: undefined }, { editingId: 'p1' })
    expect('apiKey' in noKey).toBe(false)
  })
})

describe('Key 掩码、删除提示与模型获取', () => {
  it('API Key 仅显示后四位掩码', () => {
    expect(formatApiKeyMask('1234', true)).toBe('••••••••••••1234')
    expect(formatApiKeyMask('1234', false)).toBe('未设置')
    expect(formatApiKeyMask(null, true)).toBe('未设置')
    expect(providerKeyMask({ hasKey: true, keyLast4: 'abcd' })).toBe('••••••••••••abcd')
    expect(providerKeyMask(null)).toBe('未设置')
    expect(formatApiKeyMask('1234', true)).not.toContain('sk-')
  })

  it('被路由引用的配置删除提示与默认配置阻止', () => {
    const routes = [
      { taskType: 'agent_chat', label: '对话与工具', providerId: 'p2' },
      { taskType: 'draft_polish', label: '起草与润色', providerId: 'p2' },
      { taskType: 'summary_label', label: '摘要与标签', providerId: 'p1' },
    ]
    const blocked = getDeleteProviderPrompt({ id: 'p1', name: 'DeepSeek', isDefault: true }, routes)
    expect(blocked.allowed).toBe(false)
    expect(blocked.message).toContain('默认配置不可删除')

    const referenced = getDeleteProviderPrompt({ id: 'p2', name: 'OpenAI' }, routes)
    expect(referenced.allowed).toBe(true)
    expect(referenced.affectedRoutes.map((item) => item.taskType)).toEqual(['agent_chat', 'draft_polish'])
    expect(referenced.message).toContain('对话与工具、起草与润色')
    expect(referenced.message).toContain('回退到默认配置')

    const unreferenced = getDeleteProviderPrompt({ id: 'p3', name: '本地网关' }, routes)
    expect(unreferenced.allowed).toBe(true)
    expect(unreferenced.message).toContain('API Key 将从系统凭据中移除')
  })

  it('模型列表失败保留手动输入，成功合并去重', () => {
    const failed = applyModelFetchResult({
      models: ['manual-model'],
      currentModel: 'manual-model',
      fetched: null,
      ok: false,
    })
    expect(failed.fallback).toBe(true)
    expect(failed.models).toEqual(['manual-model'])
    expect(failed.currentModel).toBe('manual-model')
    expect(failed.message).toContain('保留当前模型')

    const empty = applyModelFetchResult({
      models: ['manual-model'],
      currentModel: 'manual-model',
      fetched: [],
      ok: true,
    })
    expect(empty.fallback).toBe(true)
    expect(empty.currentModel).toBe('manual-model')

    const success = applyModelFetchResult({
      models: ['manual-model'],
      currentModel: 'manual-model',
      fetched: ['deepseek-chat', 'manual-model', 'deepseek-reasoner'],
      ok: true,
    })
    expect(success.fallback).toBe(false)
    expect(success.models).toEqual(['manual-model', 'deepseek-chat', 'deepseek-reasoner'])
    expect(success.currentModel).toBe('manual-model')
    expect(success.message).toContain('已获取 3 个模型')

    const successNoManual = applyModelFetchResult({
      models: [],
      currentModel: '',
      fetched: ['m1', 'm2'],
      ok: true,
    })
    expect(successNoManual.currentModel).toBe('m1')
  })
})

describe('任务路由思考与 DTO 映射', () => {
  it('路由跟随全局与覆盖思考恢复', () => {
    const global = { thinkingEnabled: false, thinkingDepth: 'medium' as const }
    const follow = { thinkingEnabled: null, thinkingDepth: null }
    expect(routeFollowsGlobal(follow)).toBe(true)
    expect(effectiveRouteThinking(follow, global)).toEqual({
      enabled: false,
      depth: 'medium',
      source: 'global',
    })

    const override = overrideRouteThinking({ thinkingEnabled: true, thinkingDepth: 'deep' })
    expect(routeFollowsGlobal(override)).toBe(false)
    expect(effectiveRouteThinking(override, global)).toEqual({
      enabled: true,
      depth: 'deep',
      source: 'route',
    })

    const partial = { thinkingEnabled: false, thinkingDepth: null }
    expect(effectiveRouteThinking(partial, { thinkingEnabled: true, thinkingDepth: 'shallow' })).toEqual({
      enabled: false,
      depth: 'shallow',
      source: 'route',
    })
    expect(restoreRouteThinkingToGlobal()).toEqual({ thinkingEnabled: null, thinkingDepth: null })
    expect(routeFollowsGlobal(restoreRouteThinkingToGlobal())).toBe(true)

    expect(depthToLabel('shallow')).toBe('浅')
    expect(depthToLabel('medium')).toBe('中')
    expect(depthToLabel('deep')).toBe('深')
    expect(depthFromLabel('浅')).toBe('shallow')
    expect(depthFromLabel('深')).toBe('deep')
    expect(thinkingToLabel('yes')).toBe('支持')
    expect(thinkingFromLabel('不支持')).toBe('no')
  })

  it('Provider 与任务路由 DTO 映射', () => {
    const dto: AiProviderDto = {
      id: 'p1',
      name: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com/v1',
      keyLast4: '1234',
      hasKey: true,
      models: ['deepseek-chat'],
      defaultModel: 'deepseek-chat',
      enabled: true,
      isDefault: true,
      inputPricePerM: 2,
      outputPricePerM: 8,
      supportsThinking: 'yes',
      thinkingProfile: {},
      allowLocalGateway: false,
      verified: false,
      lastTestAt: null,
      lastTestResult: null,
      createdAt: 1,
      updatedAt: 1,
    }
    const mapped = mapProviderDto(dto)
    expect(mapped).toMatchObject({
      id: 'p1',
      apiKeyMask: '••••••••••••1234',
      verified: false,
      thinking: '支持',
      inputPrice: 2,
      outputPrice: 8,
    })

    const routesResponse: AiTaskRoutesResponse = {
      global: { thinkingEnabled: false, thinkingDepth: 'medium' },
      defaultProviderId: 'p1',
      routes: [
        {
          taskType: 'agent_chat',
          label: '对话与工具',
          description: 'desc',
          providerId: null,
          model: null,
          thinkingEnabled: null,
          thinkingDepth: null,
          resolved: {
            providerId: 'p1',
            providerName: 'DeepSeek',
            model: 'deepseek-chat',
            thinkingEnabled: false,
            thinkingDepth: 'medium',
            warning: null,
            modelAvailable: true,
          },
        },
      ],
    }
    const routes = mapTaskRoutes(routesResponse, [dto])
    expect(routes).toEqual([
      {
        id: 'agent_chat',
        name: '对话与工具',
        description: 'desc',
        providerId: 'p1',
        model: 'deepseek-chat',
        thinkingEnabled: false,
        thinkingDepth: '中',
      },
    ])
  })
})

describe('用量汇总格式化与隐私流程', () => {
  it('汇总卡片、任务分组、按日图表与配置占比格式化', () => {
    expect(formatNumber(59280)).toBe('59,280')
    expect(formatCost(0.41)).toBe('¥0.41')
    expect(formatCost(null)).toBe('—')
    expect(formatUsageCards({ calls: 12, tokensIn: 59280, tokensOut: 7100, costEstimate: 0.41 })).toEqual({
      calls: '12 次',
      input: '59,280',
      output: '7,100',
      cost: '¥0.41',
    })
    expect(formatTaskUsage([{ label: '对话与工具', calls: 46, tokensIn: 140000, tokensOut: 42400, costEstimate: 1.26 }])).toEqual([
      { task: '对话与工具', calls: '46 次', tokens: '182,400 tokens', cost: '¥1.26' },
    ])
    expect(formatProviderBreakdown([{ label: 'DeepSeek', calls: 96 }, { label: 'OpenAI', calls: 4 }])).toBe(
      'DeepSeek 96% · OpenAI 4%',
    )
    expect(formatProviderBreakdown([])).toBe('')
    expect(mapUsageByDay([{ date: '2026-12-22', calls: 2, tokensIn: 100, tokensOut: 20, costEstimate: 0.1 }])).toEqual([
      { day: '12-22', calls: 2, input: 100, output: 20 },
    ])
  })

  it('隐私确认状态与关闭脱敏确认流程', () => {
    const accepted = privacyAcceptanceStatus({
      privacyAcceptedAt: 1000,
      privacyNoticeVersion: AI_PRIVACY_NOTICE_VERSION,
    })
    expect(accepted.accepted).toBe(true)
    expect(accepted.needsPrompt).toBe(false)
    expect(accepted.label).toContain(AI_PRIVACY_NOTICE_VERSION)

    const missing = privacyAcceptanceStatus({ privacyAcceptedAt: null, privacyNoticeVersion: null })
    expect(missing.accepted).toBe(false)
    expect(missing.needsPrompt).toBe(true)
    expect(missing.label).toContain('首次启用')
    const outdated = privacyAcceptanceStatus({ privacyAcceptedAt: 1000, privacyNoticeVersion: 'old' })
    expect(outdated.accepted).toBe(false)
    expect(outdated.needsPrompt).toBe(true)

    expect(planRedactionToggle(true, true)).toEqual({ action: 'none', needsConfirm: false })
    expect(planRedactionToggle(false, true)).toEqual({ action: 'enable', needsConfirm: false })
    expect(planRedactionToggle(true, false)).toEqual({ action: 'confirm_disable', needsConfirm: true })
    expect(planRedactionToggle(false, false)).toEqual({ action: 'none', needsConfirm: false })
    expect(REDACTION_OFF_RISK_MESSAGE).toContain('不做脱敏')
    expect(REDACTION_OFF_RISK_MESSAGE).toContain('模型服务方')
  })
})
