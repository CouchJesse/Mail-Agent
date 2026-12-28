import { describe, expect, it } from 'vitest'
import type {
  AgentActionDto,
  AgentEvent,
  AgentInsightDto,
  AgentMessageDto,
  AgentScope,
  AgentSessionDto,
} from '../../src/shared/agentContracts'
import {
  actionStatusLabel,
  actionTypeLabel,
  buildAskAgentRoute,
  buildSessionMarkdown,
  canConfirmAction,
  canRetryAction,
  citedIdsFromMessage,
  confidencePercent,
  delayMs,
  describeScopeTags,
  estimateScopeFromFolders,
  groupSessionsByDate,
  initialAgentStreamState,
  insightStatusAfterAction,
  insightStatusLabel,
  isLargeScope,
  largeScopeWarning,
  parseCitedIds,
  priorityLabel,
  reduceAgentEvent,
  resolveAgentInitialState,
  sessionTitleFromText,
  shouldMarkAgentCompletionUnread,
  shouldShowAgentCompleteDot,
  shouldShowScopeWarning,
} from '../../src/renderer/lib/agentView'
import { resolveMainModeShortcut, useUiStore } from '../../src/renderer/stores/uiStore'

const now = new Date(2026, 11, 22, 12, 0, 0, 0).getTime()
const DAY = 24 * 60 * 60 * 1000

function session(id: string, title: string, updatedAt: number, pinned = false): AgentSessionDto {
  return {
    id,
    title,
    scope: {},
    pinned,
    createdAt: updatedAt - 1000,
    updatedAt,
    lastMessageAt: updatedAt,
    model: null,
  }
}

function message(id: string, role: AgentMessageDto['role'], content: string, extra: Partial<AgentMessageDto> = {}): AgentMessageDto {
  return {
    id,
    sessionId: 'ses_1',
    role,
    content,
    contentJson: null,
    toolCalls: [],
    toolCallId: null,
    status: 'done',
    tokensIn: 10,
    tokensOut: 5,
    reasoningTokens: 0,
    reasoningText: null,
    thinkingEnabled: false,
    thinkingDepth: null,
    model: 'test-model',
    providerName: 'TestAI',
    citations: [],
    createdAt: now,
    ...extra,
  }
}

function action(id: string, status: AgentActionDto['status']): AgentActionDto {
  return {
    id,
    sessionId: 'ses_1',
    messageId: 'msg_1',
    actionType: 'apply_label',
    target: { messageIds: ['m1', 'm2'], labelName: '客户-王敏' },
    payload: {},
    affectedCount: 2,
    status,
    result: null,
    preview: [{ id: 'm1', subject: '报价单', from: '王敏', sentAt: now }],
    accounts: [{ id: 'a1', email: 'me@example.com', displayName: '工作邮箱' }],
    riskHint: '动作将排队同步到邮箱服务端。',
    expiresAt: now + 600_000,
    confirmedAt: null,
    executedAt: null,
    createdAt: now,
  }
}

function insight(id: string, status: AgentInsightDto['status'] = 'open'): AgentInsightDto {
  return {
    id,
    sessionId: 'ses_1',
    reportId: null,
    type: 'follow_up',
    title: '待回复',
    detail: '请回复客户',
    priority: 'high',
    citations: [],
    confidence: 0.9,
    source: 'rule',
    status,
    createdAt: now,
  }
}

describe('Agent 视图纯函数', () => {
  it('会话按今天/昨天/更早分组、置顶优先并支持搜索过滤', () => {
    const list = [
      session('s-old', '报价与合同事件报告', now - 3 * DAY),
      session('s-yesterday', '未回复邮件清单', now - DAY),
      session('s-today-normal', '12月账单简报', now - 60_000),
      session('s-today-pinned', '本周客户跟进汇总', now - 120_000, true),
    ]
    const grouped = groupSessionsByDate(list, {}, now)
    expect(grouped.map((group) => group.group)).toEqual(['今天', '昨天', '更早'])
    expect(grouped[0].items.map((item) => item.id)).toEqual(['s-today-pinned', 's-today-normal'])
    expect(grouped[1].items.map((item) => item.id)).toEqual(['s-yesterday'])
    expect(grouped[2].items.map((item) => item.id)).toEqual(['s-old'])

    const searched = groupSessionsByDate(list, { search: '报价' }, now)
    expect(searched).toHaveLength(1)
    expect(searched[0].items.map((item) => item.id)).toEqual(['s-old'])
    expect(groupSessionsByDate(list, { search: '不存在' }, now)).toEqual([])
  })

  it('首条消息标题按 20 字截断并压空白', () => {
    expect(sessionTitleFromText('  你好   世界  ')).toBe('你好 世界')
    expect(sessionTitleFromText('')).toBe('新对话')
    const long = '一二三四五六七八九十一二三四五六七八九十额外内容'
    const title = sessionTitleFromText(long)
    expect(title.length).toBe(20)
    expect(title).toBe(long.slice(0, 20))
  })

  it('范围标签中文描述覆盖默认、账号、时间、文件夹、标签与垃圾箱', () => {
    const accounts = [
      { id: 'a1', name: '工作邮箱', email: 'me@example.com' },
      { id: 'a2', name: '客户邮箱', email: 'sales@example.com' },
    ]
    const folders = [
      { id: 'f1', name: '收件箱', role: 'inbox' },
      { id: 'f2', name: '归档', role: 'archive' },
      { id: 'ft', name: '已删除', role: 'trash' },
    ]
    const defaultTags = describeScopeTags({}, { now, accounts, folders })
    expect(defaultTags).toEqual(expect.arrayContaining(['全部账号', '近 30 天', '全部文件夹', '标签：无', '不含垃圾邮件与已删除']))

    const custom: AgentScope = {
      accountIds: ['a1'],
      from: now - 7 * DAY,
      to: now,
      folderIds: ['f1'],
      label: '待处理',
      includeJunkTrash: true,
      messageIds: ['m1', 'm2'],
    }
    const tags = describeScopeTags(custom, { now, accounts, folders })
    expect(tags).toEqual(expect.arrayContaining(['工作邮箱', '近 7 天', '收件箱', '标签：待处理', '含垃圾邮件与已删除', '仅选中 2 封邮件']))
  })

  it('根据文件夹总量估算范围并判断大范围 >5000', () => {
    const folders = [
      { id: 'f1', accountId: 'a1', role: 'inbox', totalCount: 3000 },
      { id: 'f2', accountId: 'a1', role: 'trash', totalCount: 2500 },
      { id: 'f3', accountId: 'a2', role: 'inbox', totalCount: 500 },
    ]
    expect(isLargeScope(5000)).toBe(false)
    expect(isLargeScope(5001)).toBe(true)
    expect(largeScopeWarning(6240)).toContain('6,240')
    expect(shouldShowScopeWarning(6240)).toBe(true)
    expect(shouldShowScopeWarning(120)).toBe(false)

    expect(estimateScopeFromFolders(folders, {})).toBe(3500)
    expect(estimateScopeFromFolders(folders, { includeJunkTrash: true })).toBe(6000)
    expect(estimateScopeFromFolders(folders, { accountIds: ['a2'] })).toBe(500)
    expect(estimateScopeFromFolders(folders, { folderIds: ['f2'], includeJunkTrash: true })).toBe(2500)
    expect(estimateScopeFromFolders(folders, { messageIds: ['m1', 'm2'] })).toBe(2)
  })

  it('事件流 reducer 聚合思考、文本、工具、动作、洞察、用量与终态', () => {
    let state = initialAgentStreamState()
    const tool = {
      id: 'call_1',
      name: 'search_messages',
      argsPreview: '{"query":"报价"}',
      resultSummary: '查询中',
      status: 'running' as const,
    }
    const events: AgentEvent[] = [
      { type: 'user_message', sessionId: 'ses_1', message: message('u1', 'user', '总结报价邮件') },
      { type: 'thinking_delta', sessionId: 'ses_1', delta: '先检索' },
      { type: 'thinking_delta', sessionId: 'ses_1', delta: '再汇总' },
      { type: 'thinking_done', sessionId: 'ses_1', durationMs: 1500, reasoningTokens: 42, reasoningText: '先检索再汇总' },
      { type: 'delta', sessionId: 'ses_1', delta: '本周' },
      { type: 'delta', sessionId: 'ses_1', delta: '报价要点' },
      { type: 'tool', sessionId: 'ses_1', tool },
      { type: 'tool', sessionId: 'ses_1', tool: { ...tool, status: 'done', resultSummary: '2 封' } },
      { type: 'actionCard', sessionId: 'ses_1', action: action('act_1', 'proposed') },
      { type: 'insight', sessionId: 'ses_1', insights: [insight('in1')] },
      { type: 'usage', sessionId: 'ses_1', usage: { tokensIn: 120, tokensOut: 30, reasoningTokens: 42, model: 'test-model', providerName: 'TestAI' } },
    ]
    for (const event of events) state = reduceAgentEvent(state, event)
    expect(state.sessionId).toBe('ses_1')
    expect(state.status).toBe('streaming')
    expect(state.liveReasoning).toBe('先检索再汇总')
    expect(state.thinkingMs).toBe(1500)
    expect(state.thinkingTokens).toBe(42)
    expect(state.liveContent).toBe('本周报价要点')
    expect(state.liveTools[0]).toMatchObject({ id: 'call_1', status: 'done', resultSummary: '2 封' })
    expect(state.liveAction?.id).toBe('act_1')
    expect(state.actions.map((item) => item.id)).toEqual(['act_1'])
    expect(state.liveInsights.map((item) => item.id)).toEqual(['in1'])
    expect(state.usage?.tokensIn).toBe(120)

    const done = reduceAgentEvent(state, {
      type: 'done',
      sessionId: 'ses_1',
      message: message('a1', 'assistant', '最终回答 [1]', {
        reasoningText: '先检索再汇总',
        reasoningTokens: 42,
        citations: [{ n: 1, messageId: 'm1', subject: '报价单', from: '王敏', sentAt: now }],
      }),
      session: { ...session('ses_1', '总结报价邮件', now), model: 'test-model' },
    })
    expect(done.status).toBe('done')
    expect(done.doneMessage?.id).toBe('a1')
    expect(done.sessionPatch?.title).toBe('总结报价邮件')

    const failed = reduceAgentEvent(state, {
      type: 'error',
      sessionId: 'ses_1',
      messageId: 'a1',
      code: 'NO_AI_CONFIG',
      message: '尚未配置可用的 AI 服务',
      retryable: false,
    })
    expect(failed.status).toBe('error')
    expect(failed.error).toMatchObject({ code: 'NO_AI_CONFIG', message: '尚未配置可用的 AI 服务' })

    const interrupted = reduceAgentEvent(state, { type: 'interrupted', sessionId: 'ses_1', messageId: 'a1' })
    expect(interrupted.status).toBe('interrupted')
    expect(interrupted.liveContent).toBe('本周报价要点')

    let actionChanged = reduceAgentEvent(state, { type: 'actionResult', sessionId: 'ses_1', action: action('act_1', 'executed') })
    expect(actionChanged.actions[0].status).toBe('executed')
    actionChanged = reduceAgentEvent(actionChanged, { type: 'dataUpdated', sessionId: 'ses_1', dataVersion: 7 })
    expect(actionChanged.dataVersion).toBe(7)
  })

  it('URL 初始态与引用 ID 解析覆盖 state/dialog/cite/cites', () => {
    const base = resolveAgentInitialState({}, { hasAi: true })
    expect(base).toMatchObject({ mode: 'normal', noAi: false, scopeDialogOpen: false, citedMessageIds: [] })
    expect(resolveAgentInitialState({ state: 'empty' }, { hasAi: true }).mode).toBe('empty')
    const noAi = resolveAgentInitialState({ state: 'no-ai' }, { hasAi: true })
    expect(noAi).toMatchObject({ mode: 'no-ai', noAi: true })
    expect(resolveAgentInitialState({ state: 'error' }, { hasAi: true }).mode).toBe('error')
    expect(resolveAgentInitialState({ state: 'interrupted' }, { hasAi: true }).mode).toBe('interrupted')
    expect(resolveAgentInitialState({}, { hasAi: false })).toMatchObject({ mode: 'no-ai', noAi: true })
    expect(resolveAgentInitialState({ dialog: 'scope' }, { hasAi: true }).scopeDialogOpen).toBe(true)
    expect(resolveAgentInitialState({ cite: 'm1', cites: 'm2,m1,m3' }, { hasAi: true }).citedMessageIds).toEqual(['m1', 'm2', 'm3'])

    const many = Array.from({ length: 25 }, (_, index) => `m${index}`)
    expect(parseCitedIds({ cites: many.join(',') })).toHaveLength(20)
    expect(parseCitedIds({ cite: ' m1 ', cites: 'm1,,m2' })).toEqual(['m1', 'm2'])
  })

  it('动作与洞察状态映射、置信度与延迟格式化', () => {
    expect(actionStatusLabel('proposed')).toBe('等待确认')
    expect(actionStatusLabel('executed')).toBe('已执行')
    expect(actionStatusLabel('partial_failed')).toBe('部分失败')
    expect(actionStatusLabel('cancelled')).toBe('已取消')
    expect(actionStatusLabel('expired')).toBe('已过期')
    expect(actionTypeLabel(action('act_1', 'proposed'))).toContain('打标签')
    expect(actionTypeLabel(action('act_1', 'proposed'))).toContain('客户-王敏')
    expect(actionTypeLabel({ ...action('act_2', 'proposed'), actionType: 'delete_to_trash', target: { messageIds: ['m1'] } })).toContain('已删除')
    expect(canConfirmAction('proposed')).toBe(true)
    expect(canConfirmAction('executed')).toBe(false)
    expect(canRetryAction('partial_failed')).toBe(true)
    expect(canRetryAction('failed')).toBe(true)
    expect(canRetryAction('executed')).toBe(false)

    expect(priorityLabel('high')).toBe('高')
    expect(priorityLabel('medium')).toBe('中')
    expect(priorityLabel('low')).toBe('低')
    expect(confidencePercent(0.93)).toBe(93)
    expect(confidencePercent(null)).toBeNull()
    expect(insightStatusLabel('open')).toBe('待处理')
    expect(insightStatusLabel('ignored')).toBe('已忽略')
    expect(insightStatusAfterAction('ignore', 'open')).toBe('ignored')
    expect(insightStatusAfterAction('useful', 'open')).toBe('useful')
    expect(insightStatusAfterAction('useless', 'open')).toBe('useless')
    expect(insightStatusAfterAction('create_todo', 'open')).toBe('accepted')
    expect(insightStatusAfterAction('rule_draft', 'open')).toBe('open')
    expect(delayMs(420)).toBe('420ms')
    expect(delayMs(1500)).toBe('1.5s')
  })

  it('会话导出 Markdown 包含会话信息、消息、引用、动作与洞察', () => {
    const md = buildSessionMarkdown({
      session: session('ses_1', '本周客户跟进汇总', now),
      messages: [
        message('u1', 'user', '把本周王敏相关邮件整理一下', { contentJson: JSON.stringify({ citedMessageIds: ['m1'] }) }),
        message('a1', 'assistant', '本周有 2 个事件 [1]', {
          reasoningText: '先检索再汇总',
          toolCalls: [{ id: 'call_1', name: 'search_messages', argsPreview: '{"query":"王敏"}', resultSummary: '2 封', status: 'done' }],
          citations: [{ n: 1, messageId: 'm1', subject: '报价单', from: '王敏', sentAt: now }],
        }),
      ],
      actions: [action('act_1', 'executed')],
      insights: [insight('in1')],
    })
    expect(md).toContain('# 本周客户跟进汇总')
    expect(md).toContain('## 对话')
    expect(md).toContain('把本周王敏相关邮件整理一下')
    expect(md).toContain('本周有 2 个事件 [1]')
    expect(md).toContain('引用：')
    expect(md).toContain('报价单')
    expect(md).toContain('search_messages')
    expect(md).toContain('动作确认')
    expect(md).toContain('已执行')
    expect(md).toContain('建议与洞察')
    expect(md).not.toContain('先检索再汇总')
    expect(citedIdsFromMessage(message('u1', 'user', 'hi', { contentJson: JSON.stringify({ citedMessageIds: ['m1', 'm2'] }) }))).toEqual(['m1', 'm2'])
    expect(citedIdsFromMessage(message('u2', 'user', 'hi'))).toEqual([])
  })

  it('Ctrl+1/Ctrl+2 切换解析与问 Agent 引用路由限制 20 封', () => {
    const base = { ctrlKey: true, altKey: false, metaKey: false, shiftKey: false }
    expect(resolveMainModeShortcut({ ...base, key: '1' })).toBe('mail')
    expect(resolveMainModeShortcut({ ...base, key: '2' })).toBe('agent')
    expect(resolveMainModeShortcut({ ...base, key: '3' })).toBeNull()
    expect(resolveMainModeShortcut({ ...base, key: '1', shiftKey: true })).toBeNull()
    expect(resolveMainModeShortcut({ ...base, key: '1', metaKey: true })).toBeNull()
    expect(resolveMainModeShortcut({ ...base, key: '1', altKey: true })).toBeNull()
    expect(resolveMainModeShortcut({ ...base, ctrlKey: false, key: '1' })).toBeNull()

    expect(buildAskAgentRoute([])).toMatchObject({ ok: false })
    expect(buildAskAgentRoute(['m1'])).toEqual({ ok: true, to: '/agent?cite=m1' })
    expect(buildAskAgentRoute(['m1', 'm2', 'm1'])).toEqual({ ok: true, to: '/agent?cites=m1,m2' })
    const tooMany = Array.from({ length: 21 }, (_, index) => `m${index}`)
    const rejected = buildAskAgentRoute(tooMany)
    expect(rejected.ok).toBe(false)
    if (!rejected.ok) expect(rejected.error).toContain('20')
    expect(buildAskAgentRoute(Array.from({ length: 20 }, (_, index) => `m${index}`)).ok).toBe(true)
  })

  it('双主界面 uiStore 分别保存邮件选中/滚动/多选与 Agent 会话/滚动/草稿', () => {
    const store = useUiStore.getState()
    store.setMode('mail')
    store.setMailSelected('m2')
    store.setMailScrollTop(320)
    store.setMailCheckedIds(['m1', 'm2'])
    store.setAgentSessionId('ses_9')
    store.setAgentScrollTop(140)
    store.setAgentDraft('下周跟进草稿')
    store.setMode('agent')

    const state = useUiStore.getState()
    expect(state.slots.mail).toMatchObject({
      selectedMailId: 'm2',
      scrollTop: 320,
      checkedMailIds: ['m1', 'm2'],
    })
    expect(state.slots.agent).toMatchObject({
      agentSessionId: 'ses_9',
      scrollTop: 140,
      composeDraft: '下周跟进草稿',
    })
    expect(state.slots.mail.composeDraft).toBe('')
  })

  it('Agent 完成红点在非 Agent 页面计入未读，mock 模式始终保底显示', () => {
    expect(shouldMarkAgentCompletionUnread('mail')).toBe(true)
    expect(shouldMarkAgentCompletionUnread('agent')).toBe(false)
    expect(shouldShowAgentCompleteDot({ mock: true, unreadCount: 0 })).toBe(true)
    expect(shouldShowAgentCompleteDot({ mock: false, unreadCount: 0 })).toBe(false)
    expect(shouldShowAgentCompleteDot({ mock: false, unreadCount: 2 })).toBe(true)
  })
})
