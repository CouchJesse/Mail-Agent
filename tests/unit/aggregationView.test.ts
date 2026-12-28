import { describe, expect, it } from 'vitest'
import type {
  AgentCitation,
  AgentInsightDto,
  AggregationResult,
  AggregationSenderRow,
  AggregationTimeBucket,
  AggregationTopicDto,
  ReportDto,
} from '../../src/shared/agentContracts'
import {
  AGGREGATION_DEFAULT_DAYS,
  MISSING_REPORT_NOTICE,
  REPORT_DEFAULT_DAYS,
  aggregationExportFilename,
  buildAggregationMarkdown,
  citationStatusText,
  defaultRangeDays,
  defaultReportFilename,
  domainOfEmail,
  filterReportList,
  formatRangeText,
  isPublicEmailDomain,
  mapInsightCards,
  mapReportDetail,
  mapSenderRows,
  mapTimelineBuckets,
  mapTopicCards,
  parseDateRangeInput,
  reportStatusLabel,
  reportTypeFilterToApi,
  reportTypeLabel,
  resolveScopeRange,
  selectReportForRoute,
  toggleTopicOpen,
  mapReportWarnings,
} from '../../src/renderer/lib/aggregationView'

const now = new Date(2026, 11, 22, 12, 0, 0, 0).getTime()
const DAY = 24 * 60 * 60 * 1000
const bucketTime = new Date(2026, 11, 21, 9, 0, 0, 0).getTime()

const citations: AgentCitation[] = [
  { n: 1, messageId: 'm1', subject: '报价单', from: '王敏', sentAt: now - DAY },
  { n: 2, messageId: 'm2', subject: '交付计划', from: '李雷', sentAt: now - 2 * DAY },
]

function insight(id: string, status: AgentInsightDto['status'] = 'open'): AgentInsightDto {
  return {
    id,
    sessionId: null,
    reportId: null,
    type: 'next_action',
    title: '跟进报价',
    detail: '客户等待盖章版报价单。',
    priority: 'high',
    citations,
    confidence: 0.91,
    source: 'rule',
    status,
    createdAt: now,
  }
}

function report(overrides: Partial<ReportDto> = {}): ReportDto {
  return {
    id: 'rep_1',
    type: 'weekly',
    typeLabel: '周报',
    title: '12 月第三周周报',
    scope: {},
    range: { from: now - 7 * DAY, to: now },
    scopeDescription: '全部账号 / 近 7 天 / 全部文件夹',
    sections: [
      {
        heading: '本周成果',
        items: [
          { text: '完成报价评审 [1]', citations: [citations[0]] },
          { text: '确认交付排期 [2]', citations: [citations[1]] },
        ],
        contentMarkdown: '完成报价评审 [1]\n确认交付排期 [2]',
      },
    ],
    contentMarkdown: '# 12 月第三周周报\n\n## 本周成果\n\n完成报价评审 [1]\n确认交付排期 [2]',
    outline: [{ heading: '本周成果', keyPoints: ['报价'] }],
    citations,
    insights: [insight('in1')],
    insightIds: ['in1'],
    model: 'report-model',
    providerName: 'ReportAI',
    thinkingEnabled: true,
    thinkingDepth: 'medium',
    sourceCount: 6,
    status: 'done',
    citationsStale: false,
    missingCitationIds: [],
    warnings: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  }
}

const timelineBuckets: AggregationTimeBucket[] = [
  {
    key: '2026-12-21',
    label: '12-21',
    start: bucketTime,
    end: bucketTime + DAY - 1,
    messageCount: 3,
    threadCount: 2,
    senderCount: 2,
    topics: ['报价', '交付'],
    summary: '客户确认交付排期，报价等待盖章。',
    citations,
    source: 'model',
  },
]

const senderRows: AggregationSenderRow[] = [
  {
    name: '王敏',
    email: 'wang@client.cn',
    domain: 'client.cn',
    messageCount: 12,
    threadCount: 4,
    unrepliedCount: 1,
    lastContactAt: now - 3600_000,
    lastSubject: '报价单',
    topics: '报价、交付排期',
    summary: '客户主要联系人',
  },
]

const topics: AggregationTopicDto[] = [
  {
    id: 'topic_1',
    title: '报价与合同',
    summary: '涵盖 2 个会话、3 封邮件',
    startAt: now - 5 * DAY,
    endAt: now - DAY,
    participants: ['王敏', '我'],
    keywords: ['报价', '合同'],
    messageCount: 3,
    threadCount: 2,
    unrepliedCount: 1,
    deadline: '12-23',
    userRenamed: false,
    pinned: true,
    threads: [
      {
        threadId: 't1',
        subject: '报价单 12 月',
        participants: ['王敏', '我'],
        messageCount: 2,
        unreadCount: 1,
        lastAt: now - DAY,
        unreplied: true,
        messageIds: ['m1', 'm2'],
      },
    ],
  },
  {
    id: 'topic_2',
    title: '账单与对账',
    summary: '涵盖 1 个会话、1 封邮件',
    startAt: now - 2 * DAY,
    endAt: now - 2 * DAY,
    participants: ['财务共享', '我'],
    keywords: ['账单'],
    messageCount: 1,
    threadCount: 1,
    unrepliedCount: 0,
    deadline: null,
    userRenamed: false,
    pinned: false,
    threads: [],
  },
]

const aggregationResult: AggregationResult = {
  dimension: 'time',
  scope: {},
  scopeTags: ['全部账号', '近 7 天'],
  range: { from: now - 7 * DAY, to: now },
  granularity: 'day',
  generatedAt: now,
  dataAsOf: now,
  dataVersion: 3,
  messageCount: 3,
  threadCount: 2,
  truncated: false,
  degraded: false,
  hints: [],
  timeline: timelineBuckets,
}

describe('聚合与报告视图纯函数', () => {
  it('默认范围近 7/30 天、日期解析与范围文本正确', () => {
    expect(AGGREGATION_DEFAULT_DAYS).toBe(7)
    expect(REPORT_DEFAULT_DAYS).toBe(30)
    const aggregationRange = defaultRangeDays('aggregation', now)
    expect(aggregationRange.to).toBe(now)
    expect(aggregationRange.from).toBe(now - 7 * DAY)
    const reportRange = defaultRangeDays('report', now)
    expect(reportRange.from).toBe(now - 30 * DAY)
    expect(resolveScopeRange({}, now, 7)).toEqual({ from: now - 7 * DAY, to: now })
    expect(resolveScopeRange({ from: now - 14 * DAY, to: now }, now, 7)).toEqual({
      from: now - 14 * DAY,
      to: now,
    })
    expect(formatRangeText(now - 7 * DAY, now)).toBe('2026-12-15 ~ 2026-12-22')
    const parsed = parseDateRangeInput('2026-12-15', '2026-12-21')
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(parsed.from).toBe(new Date(2026, 11, 15, 0, 0, 0, 0).getTime())
      expect(parsed.to).toBe(new Date(2026, 11, 21, 23, 59, 59, 999).getTime())
    }
    expect(parseDateRangeInput('bad', '2026-12-21')).toMatchObject({ ok: false })
    expect(parseDateRangeInput('2026-12-22', '2026-12-21')).toMatchObject({ ok: false })
  })

  it('时间线/发件人/事件/洞察 DTO 映射到原型视图字段', () => {
    const timeline = mapTimelineBuckets(timelineBuckets)
    expect(timeline[0]).toMatchObject({
      key: '2026-12-21',
      date: '12-21',
      count: 3,
      summary: '客户确认交付排期，报价等待盖章。',
      cites: [1, 2],
      sourceLabel: '模型归纳',
    })
    expect(mapTimelineBuckets([{ ...timelineBuckets[0], source: 'rule' }])[0].sourceLabel).toBe('规则统计')
    expect(mapTimelineBuckets([])).toEqual([])

    const senders = mapSenderRows(senderRows)
    expect(senders[0]).toMatchObject({
      rank: 1,
      name: '王敏',
      email: 'wang@client.cn',
      domain: 'client.cn',
      count: 12,
      threads: 4,
      unreplied: 1,
      topics: '报价、交付排期',
      summary: '客户主要联系人',
      publicDomain: false,
    })

    const cards = mapInsightCards([insight('in1'), insight('in2', 'ignored')])
    expect(cards[0]).toMatchObject({
      id: 'in1',
      priority: '高',
      title: '跟进报价',
      detail: '客户等待盖章版报价单。',
      cites: [1, 2],
      confidence: 91,
      sourceLabel: '规则洞察',
      statusLabel: '待处理',
    })
    expect(cards[1].statusLabel).toBe('已忽略')
    expect(cards[0].citations).toHaveLength(2)
  })

  it('公共邮箱域名判定与域名提取大小写无关', () => {
    expect(isPublicEmailDomain('qq.com')).toBe(true)
    expect(isPublicEmailDomain('163.com')).toBe(true)
    expect(isPublicEmailDomain('gmail.com')).toBe(true)
    expect(isPublicEmailDomain('client.cn')).toBe(false)
    expect(isPublicEmailDomain('QQ.COM')).toBe(true)
    expect(isPublicEmailDomain('')).toBe(true)
    expect(domainOfEmail('Wang@Client.CN')).toBe('client.cn')
    expect(domainOfEmail('invalid')).toBe('')
  })

  it('事件树默认展开首个事件，展开状态可切换并保留用户覆盖', () => {
    const cards = mapTopicCards(topics, {})
    expect(cards.map((card) => card.id)).toEqual(['topic_1', 'topic_2'])
    expect(cards[0]).toMatchObject({
      id: 'topic_1',
      title: '报价与合同',
      count: 3,
      sessions: 2,
      deadline: '12-23',
      open: true,
      userRenamed: false,
      pinned: true,
    })
    expect(cards[0].threads[0]).toMatchObject({ threadId: 't1', subject: '报价单 12 月', unreplied: true })
    expect(cards[1].open).toBe(false)

    const toggled = toggleTopicOpen({}, 'topic_2', cards)
    expect(toggled).toEqual({ topic_1: true, topic_2: true })
    const overridden = mapTopicCards(topics, { topic_1: false })
    expect(overridden[0].open).toBe(false)
    expect(overridden[1].open).toBe(false)
    const toggledClosed = toggleTopicOpen({ topic_1: true }, 'topic_1', cards)
    expect(toggledClosed.topic_1).toBe(false)
  })

  it('聚合 Markdown 复制/导出文本包含范围与对应维度内容', () => {
    const markdown = buildAggregationMarkdown(aggregationResult)
    expect(markdown).toContain('# 聚合分析')
    expect(markdown).toContain('全部账号')
    expect(markdown).toContain('2026-12-15 ~ 2026-12-22')
    expect(markdown).toContain('12-21')
    expect(markdown).toContain('客户确认交付排期')
    expect(markdown).toContain('[1] 报价单')
    expect(aggregationExportFilename(aggregationResult)).toBe('聚合_20261222.md')

    const senderMarkdown = buildAggregationMarkdown({ ...aggregationResult, dimension: 'sender', senders: senderRows })
    expect(senderMarkdown).toContain('发件人')
    expect(senderMarkdown).toContain('王敏')
    expect(senderMarkdown).toContain('wang@client.cn')

    const topicMarkdown = buildAggregationMarkdown({ ...aggregationResult, dimension: 'event', topics })
    expect(topicMarkdown).toContain('报价与合同')
    expect(topicMarkdown).toContain('报价单 12 月')

    const insightMarkdown = buildAggregationMarkdown({
      ...aggregationResult,
      dimension: 'insight',
      insights: [insight('in1')],
    })
    expect(insightMarkdown).toContain('跟进报价')
  })

  it('报告类型标签、过滤、状态与告警文案映射正确', () => {
    expect(reportTypeLabel('daily')).toBe('日报')
    expect(reportTypeLabel('weekly')).toBe('周报')
    expect(reportTypeLabel('event')).toBe('事件报告')
    expect(reportTypeFilterToApi('all')).toBeNull()
    expect(reportTypeFilterToApi('daily')).toBe('daily')
    expect(reportTypeFilterToApi('event')).toBe('event')
    const daily = report({ id: 'r-daily', type: 'daily', typeLabel: '日报' })
    const weekly = report({ id: 'r-weekly', type: 'weekly', typeLabel: '周报' })
    expect(filterReportList([daily, weekly], 'daily').map((item) => item.id)).toEqual(['r-daily'])
    expect(filterReportList([daily, weekly], 'all')).toHaveLength(2)
    expect(reportStatusLabel('done')).toBe('已完成')
    expect(reportStatusLabel('partial')).toContain('部分')
    expect(reportStatusLabel('failed')).toBe('失败')
    expect(mapReportWarnings(['LOW_SOURCE_WARNING', 'SECTION_GENERATION_FAILED', 'UNKNOWN'])).toEqual([
      '源邮件少于 3 封，结论可能不完整',
      '部分章节生成失败，已保留已完成章节',
      'UNKNOWN',
    ])
    expect(defaultReportFilename(weekly)).toBe('周报_20261222.md')
  })

  it('报告详情章节、引用清单、已删除与过期标记文案映射正确', () => {
    const detail = mapReportDetail(report())
    expect(detail.title).toBe('12 月第三周周报')
    expect(detail.typeLabel).toBe('周报')
    expect(detail.rangeLabel).toBe('2026-12-15 ~ 2026-12-22')
    expect(detail.statusLabel).toBe('已完成')
    expect(detail.sections[0].heading).toBe('本周成果')
    expect(detail.sections[0].lines[0].text).toBe('完成报价评审 [1]')
    expect(detail.sections[0].lines[0].citations.map((citation) => citation.n)).toEqual([1])
    expect(detail.references.map((citation) => citation.messageId)).toEqual(['m1', 'm2'])
    expect(detail.references[0].statusText).toBe('可回溯')
    expect(detail.partial).toBe(false)
    expect(detail.stale).toBe(false)
    expect(detail.missingCount).toBe(0)

    const staleReport = report({ citationsStale: true, missingCitationIds: ['m2'] })
    const staleDetail = mapReportDetail(staleReport)
    expect(staleDetail.stale).toBe(true)
    expect(staleDetail.missingCount).toBe(1)
    expect(staleDetail.references[0].statusText).toBe('邮件内容已更新，引用可能已过期')
    expect(staleDetail.references[1].statusText).toBe('原邮件已删除')
    expect(citationStatusText(citations[0], staleReport)).toBe('邮件内容已更新，引用可能已过期')
    expect(citationStatusText(citations[1], staleReport)).toBe('原邮件已删除')
    expect(citationStatusText(citations[0], report())).toBe('可回溯')

    const partial = mapReportDetail(report({ status: 'partial', warnings: ['SECTION_GENERATION_FAILED'] }))
    expect(partial.partial).toBe(true)
    expect(partial.warnings).toContain('部分章节生成失败，已保留已完成章节')
  })

  it('报告路由缺失时回退到最近报告，无报告时返回空', () => {
    const first = report({ id: 'rep_1' })
    const second = report({ id: 'rep_2', createdAt: now + 1000 })
    const exact = selectReportForRoute('rep_2', [first, second])
    expect(exact).toEqual({ report: second, fallback: false })
    const fallback = selectReportForRoute('missing', [first, second])
    expect(fallback).toEqual({ report: first, fallback: true })
    expect(MISSING_REPORT_NOTICE).toContain('未找到')
    expect(selectReportForRoute('missing', [])).toEqual({ report: null, fallback: false })
    expect(selectReportForRoute(null, [first])).toEqual({ report: first, fallback: false })
  })
})
