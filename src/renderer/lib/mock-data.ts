export type AccountStatus =
  | 'online'
  | 'syncing'
  | 'offline'
  | 'auth-error'
  | 'config-error'

export interface Folder {
  id: string
  name: string
  unread?: number
  total?: number
  system?: boolean
  role?: string
  parentId?: string | null
}

export interface Account {
  id: string
  name: string
  email: string
  color: string
  status: AccountStatus
  enabled?: boolean
  protocol: 'IMAP/SMTP' | 'POP3/SMTP' | 'Microsoft 365' | 'CalDAV/CardDAV'
  unread: number
  folders: Folder[]
  lastSyncAt?: number | null
  progress?: number
  statusNote?: string
}

export interface LabelDef {
  id: string
  name: string
  color: string
  count?: number
  source?: 'AI' | '规则' | '用户'
}

export interface Attachment {
  id: string
  name: string
  size: string
  kind: 'sheet' | 'pdf' | 'doc' | 'image' | 'calendar' | 'text' | 'archive'
  parsed?: 'parsed' | 'unparsed' | 'extracting'
  note?: string
  sizeBytes?: number
}

export interface MailLabel {
  name: string
  source: 'AI' | '规则' | '用户'
}

export interface SummaryPoint {
  text: string
  cite?: number
}

export interface SummaryTodo {
  text: string
  due?: string
  done?: boolean
}

export interface MailSummary {
  conclusion: string
  points: SummaryPoint[]
  todos: SummaryTodo[]
  keyInfo: { label: string; value: string }[]
  meta: {
    sources: number
    model: string
    generatedAt: string
    attachmentNote?: string
    confidence?: number
    sampled?: boolean
    stale?: boolean
    generatedAtMs?: number
  }
}

export interface ThreadMail {
  id: string
  from: { name: string; email: string }
  time: string
  body: string
}

export interface Email {
  id: string
  accountId: string
  folderId: string
  threadId: string
  from: { name: string; email: string }
  to: string
  subject: string
  snippet: string
  body: string[]
  bodyHtml?: string
  time: string
  timeFull: string
  unread: boolean
  starred: boolean
  important: 'high' | 'medium' | 'low'
  labels: MailLabel[]
  attachments: Attachment[]
  threadCount: number
  aiCategory?: string
  aiConfidence?: number
  aiReason?: string
  summary?: MailSummary
  thread?: ThreadMail[]
}

export interface Contact {
  id: string
  name: string
  nickname?: string
  title: string
  company: string
  email: string
  emails: string[]
  phone: string
  groups: string[]
  note?: string
  mailCount: number
  lastContact: string
  color: string
}

export interface RuleCondition {
  field: string
  operator: string
  value: string
}

export interface RuleAction {
  type: string
  value: string
}

export interface Rule {
  id: string
  order: number
  name: string
  account: string
  enabled: boolean
  match: 'all' | 'any'
  conditions: RuleCondition[]
  actions: RuleAction[]
  stopProcessing: boolean
  hits: number
  lastHit: string
}

export interface Todo {
  id: string
  title: string
  due: string
  priority: '高' | '中' | '低'
  done: boolean
  source: string
  sourceEmailId?: string
}

export interface CalendarEvent {
  id: string
  title: string
  day: number
  start: string
  end: string
  calendar: string
  color: string
  location?: string
  attendees?: string[]
  reminder?: string
  source?: string
}

export interface Report {
  id: string
  type: '日报' | '周报' | '事件报告'
  title: string
  range: string
  createdAt: string
  model: string
  citations: number
  sections: { heading: string; items: { text: string; cites?: number[] }[] }[]
  insights: {
    id: string
    priority: '高' | '中' | '低'
    title: string
    detail: string
    cites: number[]
    confidence: number
  }[]
}

export interface Session {
  id: string
  title: string
  group: '今天' | '昨天' | '更早'
  pinned?: boolean
  updatedAt: string
  model: string
}

export interface Provider {
  id: string
  name: string
  baseUrl: string
  apiKeyMask: string
  models: string[]
  defaultModel: string
  enabled: boolean
  isDefault?: boolean
  allowLocalGateway: boolean
  verified: boolean
  thinking: '自动探测' | '支持' | '不支持'
  inputPrice?: number
  outputPrice?: number
  latency?: number
}

export interface TaskRoute {
  id: string
  name: string
  description: string
  providerId: string
  model: string
  thinkingEnabled: boolean
  thinkingDepth: '浅' | '中' | '深'
}

export const accounts: Account[] = [
  {
    id: 'work',
    name: '工作邮箱',
    email: 'liqiang@corp.cn',
    color: 'bg-chart-1',
    status: 'online',
    protocol: 'IMAP/SMTP',
    unread: 12,
    folders: [
      { id: 'inbox', name: '收件箱', unread: 12, system: true },
      { id: 'sent', name: '已发送', system: true },
      { id: 'drafts', name: '草稿', total: 2, system: true },
      { id: 'archive', name: '归档', system: true },
      { id: 'deleted', name: '已删除', system: true },
      { id: 'spam', name: '垃圾邮件', system: true },
      { id: 'bills', name: '账单' },
      { id: 'project', name: '项目' },
    ],
  },
  {
    id: 'personal',
    name: '个人邮箱',
    email: 'liqiang.home@example.com',
    color: 'bg-chart-2',
    status: 'syncing',
    protocol: 'IMAP/SMTP',
    unread: 3,
    progress: 62,
    folders: [
      { id: 'inbox', name: '收件箱', unread: 3, system: true },
      { id: 'sent', name: '已发送', system: true },
      { id: 'drafts', name: '草稿', system: true },
      { id: 'deleted', name: '已删除', system: true },
    ],
  },
  {
    id: 'sales',
    name: '客户邮箱',
    email: 'sales@partner.cn',
    color: 'bg-chart-4',
    status: 'online',
    protocol: 'POP3/SMTP',
    unread: 5,
    folders: [
      { id: 'inbox', name: '收件箱', unread: 5, system: true },
      { id: 'sent', name: '已发送', system: true },
      { id: 'drafts', name: '草稿', system: true },
      { id: 'deleted', name: '已删除', system: true },
      { id: 'client-wang', name: '客户-王敏' },
    ],
  },
]

export const labels: LabelDef[] = [
  { id: 'l-todo', name: '待处理', color: 'bg-chart-5', count: 5 },
  { id: 'l-bill', name: '账单', color: 'bg-chart-3', count: 8 },
  { id: 'l-project', name: '项目', color: 'bg-chart-1', count: 14 },
  { id: 'l-wang', name: '客户-王敏', color: 'bg-chart-2', count: 9 },
  { id: 'l-promo', name: '推广', color: 'bg-chart-4', count: 23 },
]

export const smartViews = [
  { id: 'unread', name: '未读', count: 20 },
  { id: 'starred', name: '星标', count: 6 },
  { id: 'important', name: '重要', count: 4 },
  { id: 'action', name: '待处理', count: 5 },
  { id: 'attachment', name: '附件', count: 7 },
]

const wangSummary: MailSummary = {
  conclusion: '王敏确认 12 月报价按上周价格执行，等待我方回传盖章版报价单。',
  points: [
    { text: '客户接受单价不变，要求 12-23 前提供盖章报价单', cite: 2 },
    { text: '付款账期由 30 天调整为 45 天，需财务确认', cite: 4 },
    { text: '交付排期维持 1 月 10 日', cite: 6 },
  ],
  todos: [
    { text: '回传盖章报价单', due: '12-23 09:00', done: true },
    { text: '向财务确认账期 45 天', due: '12-24 18:00' },
  ],
  keyInfo: [
    { label: '金额', value: '¥128,000' },
    { label: '我方承诺', value: '12-23 前回传盖章报价单' },
    { label: '对方承诺', value: '账期调整为 45 天' },
  ],
  meta: {
    sources: 6,
    model: 'deepseek-chat',
    generatedAt: '10:32',
    attachmentNote: '已解析 3 个附件，跳过 1 个（图片）',
  },
}

export const emails: Email[] = [
  {
    id: 'm1',
    accountId: 'work',
    folderId: 'inbox',
    threadId: 't-quote',
    from: { name: '王敏', email: 'wang@client.cn' },
    to: '我',
    subject: 'Re: 12月报价确认',
    snippet: '王敏：价格按上周讨论的执行，麻烦 12-23 前回传盖章版报价单，账期调整为 45 天……',
    body: [
      '李强，你好：',
      '关于 12 月报价，我们内部评审后确认按上周讨论的价格执行。请贵司在 <strong>12 月 23 日前</strong> 回传盖章版报价单。',
      '另外，经与财务沟通，本次合作账期由 30 天调整为 <strong>45 天</strong>，请在合同中一并体现。',
      '交付排期维持 2027 年 1 月 10 日不变，附件为最新版报价明细与合同条款反馈，请查收。',
      '顺颂商祺<br/>王敏 · 华东区销售',
    ],
    time: '10:24',
    timeFull: '2026-12-22 10:24',
    unread: true,
    starred: true,
    important: 'high',
    labels: [
      { name: '待处理', source: 'AI' },
      { name: '客户-王敏', source: '用户' },
    ],
    attachments: [
      { id: 'a1', name: '报价单_12月.xlsx', size: '48 KB', kind: 'sheet', parsed: 'parsed' },
      { id: 'a2', name: '合同条款反馈.pdf', size: '1.2 MB', kind: 'pdf', parsed: 'parsed' },
      { id: 'a3', name: '盖章页扫描.png', size: '860 KB', kind: 'image', parsed: 'unparsed', note: '图片或扫描件，未解析' },
    ],
    threadCount: 3,
    aiCategory: '需回复',
    aiConfidence: 0.94,
    aiReason: '对方提出明确截止时间与账期变更，等待我方回传文件',
    summary: wangSummary,
    thread: [
      {
        id: 'm1-3',
        from: { name: '王敏', email: 'wang@client.cn' },
        time: '今天 10:24',
        body: '确认 12 月报价按上周价格执行，12-23 前回传盖章版，账期调整为 45 天。',
      },
      {
        id: 'm1-2',
        from: { name: '我', email: 'liqiang@corp.cn' },
        time: '12-20 16:08',
        body: '王敏你好，附件为更新后的报价明细，请确认价格与账期是否可行。',
      },
      {
        id: 'm1-1',
        from: { name: '王敏', email: 'wang@client.cn' },
        time: '12-19 09:40',
        body: '收到，我们内部评审后本周内回复。',
      },
    ],
  },
  {
    id: 'm2',
    accountId: 'work',
    folderId: 'inbox',
    threadId: 't-summary',
    from: { name: '系统通知', email: 'noreply@billing.example.com' },
    to: '我',
    subject: '11 月账单已生成',
    snippet: '您的 11 月云服务账单已生成，应付金额 ¥3,280.00，请于 12-28 前完成支付。',
    body: [
      '尊敬的用户：',
      '您的 2026 年 11 月云服务账单已生成，本期应付金额 <strong>¥3,280.00</strong>，请于 2026-12-28 前完成支付。',
      '账单明细可在附件中查看，如对费用有疑问请在 7 日内提交工单。',
      '此邮件由系统自动发送，请勿直接回复。',
    ],
    time: '09:40',
    timeFull: '2026-12-22 09:40',
    unread: true,
    starred: false,
    important: 'medium',
    labels: [{ name: '账单', source: 'AI' }],
    attachments: [{ id: 'a4', name: '11月账单明细.pdf', size: '216 KB', kind: 'pdf', parsed: 'parsed' }],
    threadCount: 1,
    aiCategory: '账单',
    aiConfidence: 0.97,
    aiReason: '包含账单金额与付款截止日期',
  },
  {
    id: 'm3',
    accountId: 'work',
    folderId: 'inbox',
    threadId: 't-weekly',
    from: { name: '李强', email: 'li@corp.cn' },
    to: '我',
    subject: '项目周会材料',
    snippet: '明天下午 14:00 周会，材料已更新到附件，请提前过一下风险与阻塞部分。',
    body: [
      '各位好，',
      '明天（12-23）下午 14:00 项目周会，会议材料见附件。请重点关注「风险与阻塞」与「下周待跟进」两节。',
      '请提前 10 分钟进入会议室，线上参会链接见日历邀请。',
    ],
    time: '昨天',
    timeFull: '2026-12-21 17:12',
    unread: false,
    starred: true,
    important: 'medium',
    labels: [{ name: '项目', source: '规则' }],
    attachments: [{ id: 'a5', name: '项目周会纪要.docx', size: '132 KB', kind: 'doc', parsed: 'parsed' }],
    threadCount: 2,
    aiCategory: '通知',
    aiConfidence: 0.88,
    aiReason: '会议通知，含明确时间与附件',
  },
  {
    id: 'm4',
    accountId: 'work',
    folderId: 'inbox',
    threadId: 't-legal',
    from: { name: '法务共享', email: 'legal@corp.cn' },
    to: '我',
    subject: '合同条款反馈（第二轮）',
    snippet: '第 4.2 条账期条款建议补充「验收后 15 个工作日内付款」，其余条款无异议。',
    body: [
      '李强：',
      '合同第二轮反馈如下：',
      '<ul><li>第 4.2 条账期：建议补充「验收后 15 个工作日内付款」，与客户提出的 45 天账期可并行约定；</li><li>第 7.1 条违约责任：已确认上限为合同总额的 10%；</li><li>其余条款无异议。</li></ul>',
      '请将修改后的版本于本周内回传，我这边同步客户法务。',
    ],
    time: '12-21',
    timeFull: '2026-12-21 11:05',
    unread: false,
    starred: false,
    important: 'high',
    labels: [{ name: '项目', source: '用户' }],
    attachments: [{ id: 'a6', name: '合同_12月_v2_批注.docx', size: '348 KB', kind: 'doc', parsed: 'parsed' }],
    threadCount: 2,
    aiCategory: '需回复',
    aiConfidence: 0.91,
    aiReason: '法务等待我方回传修改版本',
  },
  {
    id: 'm5',
    accountId: 'sales',
    folderId: 'inbox',
    threadId: 't-delivery',
    from: { name: '王敏', email: 'wang@client.cn' },
    to: '我',
    subject: '交付排期确认',
    snippet: '客户侧确认 1 月 10 日完成首批交付，下周需要对齐验收清单与联系人。',
    body: [
      '补充确认：客户侧同意首批交付日期为 1 月 10 日。',
      '下周需要贵司提供验收清单与现场联系人安排，烦请尽快确认。',
    ],
    time: '12-20',
    timeFull: '2026-12-20 15:36',
    unread: true,
    starred: false,
    important: 'high',
    labels: [{ name: '待处理', source: 'AI' }],
    attachments: [],
    threadCount: 1,
    aiCategory: '需回复',
    aiConfidence: 0.89,
    aiReason: '需要我方回复验收清单与联系人安排',
  },
  {
    id: 'm6',
    accountId: 'work',
    folderId: 'inbox',
    threadId: 't-report',
    from: { name: '财务共享', email: 'finance@corp.cn' },
    to: '我',
    subject: '11 月数据报表',
    snippet: '附件为 11 月回款与费用明细，请销售同事核对后回复确认。',
    body: [
      '各位销售同事：',
      '11 月回款与费用明细见附件，请重点核对「客户回款」页签中王敏客户的两笔回款记录。',
      '如无异议，请于 12-24 前回复确认。',
    ],
    time: '12-18',
    timeFull: '2026-12-18 09:15',
    unread: false,
    starred: false,
    important: 'medium',
    labels: [{ name: '账单', source: '规则' }],
    attachments: [{ id: 'a7', name: '11月数据报表.xlsx', size: '324 KB', kind: 'sheet', parsed: 'parsed' }],
    threadCount: 1,
    aiCategory: '账单',
    aiConfidence: 0.92,
    aiReason: '财务数据核对请求',
  },
  {
    id: 'm7',
    accountId: 'sales',
    folderId: 'inbox',
    threadId: 't-visit',
    from: { name: '陈静', email: 'chen@client.cn' },
    to: '我',
    subject: '客户回访安排',
    snippet: '计划本周五下午 14:00 进行季度回访，议题包括续约意向与新增需求。',
    body: [
      '李经理你好：',
      '计划本周五（12-25）下午 14:00 进行季度客户回访，预计 60 分钟，议题包括：',
      '<ul><li>本季度合作回顾</li><li>续约意向沟通</li><li>新增需求收集</li></ul>',
      '如时间不合适请告知，我们再协调。',
    ],
    time: '12-18',
    timeFull: '2026-12-18 14:22',
    unread: true,
    starred: false,
    important: 'medium',
    labels: [{ name: '客户-王敏', source: '用户' }],
    attachments: [],
    threadCount: 1,
    aiCategory: '会议',
    aiConfidence: 0.86,
    aiReason: '包含会议时间与议题',
  },
  {
    id: 'm8',
    accountId: 'work',
    folderId: 'inbox',
    threadId: 't-meeting',
    from: { name: '王敏', email: 'wang@client.cn' },
    to: '我',
    subject: '会议邀请：12月报价评审',
    snippet: '邀请您参加 12-23 10:00 的报价评审会议，会议地点：3 号会议室 / 线上。',
    body: [
      '邀请您参加 12 月报价评审会议。',
      '<ul><li>时间：2026-12-23 10:00 - 11:00</li><li>地点：3 号会议室 / 线上会议</li><li>参与人：王敏、李强、法务共享</li></ul>',
      '会议邀请已作为日历附件发送，可一键加入本地日历。',
    ],
    time: '12-17',
    timeFull: '2026-12-17 16:40',
    unread: false,
    starred: false,
    important: 'medium',
    labels: [{ name: '项目', source: '规则' }],
    attachments: [{ id: 'a8', name: 'invite.ics', size: '2 KB', kind: 'calendar', parsed: 'parsed' }],
    threadCount: 1,
    aiCategory: '会议',
    aiConfidence: 0.98,
    aiReason: '识别到 ICS 会议邀请',
  },
  {
    id: 'm9',
    accountId: 'personal',
    folderId: 'inbox',
    threadId: 't-welcome',
    from: { name: 'Mail Agent 产品团队', email: 'hello@mailagent.local' },
    to: '我',
    subject: '欢迎使用 Mail Agent',
    snippet: '你的本地邮件与 AI 助手已就绪：试试把选中的邮件交给 Agent 整理成事件报告。',
    body: [
      '欢迎使用 Mail Agent。',
      '你的邮件数据全部保存在本机，AI 调用仅发送必要内容并在发送前默认脱敏。',
      '可以从阅读区点击「问 Agent」，让助手帮你整理本周客户跟进。',
    ],
    time: '12-19',
    timeFull: '2026-12-19 10:00',
    unread: false,
    starred: false,
    important: 'low',
    labels: [],
    attachments: [],
    threadCount: 1,
  },
  {
    id: 'm10',
    accountId: 'personal',
    folderId: 'inbox',
    threadId: 't-promo',
    from: { name: '电商推广', email: 'promo@shop.example.com' },
    to: '我',
    subject: '双十二限时优惠，全场满 300 减 50',
    snippet: '年度最后一次大促，点击查看你的专属优惠券，活动截止今晚 24 点。',
    body: [
      '双十二限时优惠来袭！',
      '全场满 300 减 50，会员额外享 9 折，活动截止今晚 24 点。',
      '退订请点击<a href="#">这里</a>。',
    ],
    time: '12-18',
    timeFull: '2026-12-18 08:00',
    unread: true,
    starred: false,
    important: 'low',
    labels: [{ name: '推广', source: 'AI' }],
    attachments: [],
    threadCount: 1,
    aiCategory: '推广',
    aiConfidence: 0.95,
    aiReason: '营销促销内容，含退订链接',
  },
  {
    id: 'm11',
    accountId: 'sales',
    folderId: 'inbox',
    threadId: 't-reconcile',
    from: { name: '赵敏', email: 'zhao@supplier.cn' },
    to: '我',
    subject: '关于年度对账的确认',
    snippet: '年度对账函已盖章扫描，请贵司核对金额后于月底前回寄原件。',
    body: [
      '李经理：',
      '年度对账函已盖章，扫描件见附件，请核对 2026 年度往来金额 ¥486,200.00。',
      '核对无误后请于 12 月 31 日前回寄原件。',
    ],
    time: '12-16',
    timeFull: '2026-12-16 11:20',
    unread: false,
    starred: false,
    important: 'medium',
    labels: [{ name: '账单', source: 'AI' }],
    attachments: [{ id: 'a9', name: '年度对账函_扫描.pdf', size: '1.8 MB', kind: 'pdf', parsed: 'unparsed', note: '扫描件，未提取到文本' }],
    threadCount: 1,
    aiCategory: '需回复',
    aiConfidence: 0.72,
    aiReason: '需要核对并回寄原件，置信度一般',
  },
]

export const contacts: Contact[] = [
  {
    id: 'c1',
    name: '王敏',
    nickname: '敏姐',
    title: '华东区销售',
    company: '客户公司',
    email: 'wang@client.cn',
    emails: ['wang@client.cn', 'wang.min@client.cn'],
    phone: '138-0000-1024',
    groups: ['客户'],
    note: '12 月报价与合同的主要对接人。',
    mailCount: 34,
    lastContact: '今天 10:24',
    color: 'bg-chart-1',
  },
  {
    id: 'c2',
    name: '李强',
    title: '项目经理',
    company: '本公司',
    email: 'li@corp.cn',
    emails: ['li@corp.cn'],
    phone: '138-0000-2048',
    groups: ['同事'],
    mailCount: 48,
    lastContact: '昨天 17:12',
    color: 'bg-chart-2',
  },
  {
    id: 'c3',
    name: '财务共享',
    title: '财务共享中心',
    company: '本公司',
    email: 'finance@corp.cn',
    emails: ['finance@corp.cn'],
    phone: '021-5555-0100',
    groups: ['同事'],
    mailCount: 21,
    lastContact: '12-18',
    color: 'bg-chart-3',
  },
  {
    id: 'c4',
    name: '法务共享',
    title: '法务部',
    company: '本公司',
    email: 'legal@corp.cn',
    emails: ['legal@corp.cn'],
    phone: '021-5555-0120',
    groups: ['同事'],
    mailCount: 12,
    lastContact: '12-21',
    color: 'bg-chart-4',
  },
  {
    id: 'c5',
    name: '陈静',
    title: '采购经理',
    company: '客户公司',
    email: 'chen@client.cn',
    emails: ['chen@client.cn'],
    phone: '139-0000-3001',
    groups: ['客户'],
    mailCount: 9,
    lastContact: '12-18',
    color: 'bg-chart-5',
  },
  {
    id: 'c6',
    name: '赵敏',
    title: '商务经理',
    company: '供应商公司',
    email: 'zhao@supplier.cn',
    emails: ['zhao@supplier.cn'],
    phone: '137-0000-4002',
    groups: ['供应商'],
    mailCount: 7,
    lastContact: '12-16',
    color: 'bg-chart-2',
  },
]

export const contactGroups = [
  { id: 'all', name: '全部联系人', count: 128 },
  { id: '客户', name: '客户', count: 34 },
  { id: '同事', name: '同事', count: 52 },
  { id: '供应商', name: '供应商', count: 12 },
  { id: 'ungrouped', name: '未分组', count: 30 },
]

export const rules: Rule[] = [
  {
    id: 'r1',
    order: 1,
    name: '账单归类',
    account: '全部账号',
    enabled: true,
    match: 'any',
    conditions: [
      { field: '发件人', operator: '包含', value: 'bill' },
      { field: '主题', operator: '包含', value: '账单' },
    ],
    actions: [
      { type: '移动到', value: '账单' },
      { type: '打标签', value: '账单' },
    ],
    stopProcessing: false,
    hits: 128,
    lastHit: '今天 09:40',
  },
  {
    id: 'r2',
    order: 2,
    name: '项目通知',
    account: '工作邮箱',
    enabled: true,
    match: 'all',
    conditions: [{ field: '发件人', operator: '包含', value: 'project@corp.cn' }],
    actions: [
      { type: '打标签', value: '项目' },
      { type: '停止处理后续规则', value: '' },
    ],
    stopProcessing: true,
    hits: 45,
    lastHit: '昨天 17:12',
  },
  {
    id: 'r3',
    order: 3,
    name: '邮件列表',
    account: '全部账号',
    enabled: true,
    match: 'any',
    conditions: [{ field: '主题', operator: '包含', value: '退订' }],
    actions: [{ type: '移动到', value: '推广' }],
    stopProcessing: false,
    hits: 302,
    lastHit: '12-18 08:00',
  },
  {
    id: 'r4',
    order: 4,
    name: '会议邀请归档',
    account: '全部账号',
    enabled: false,
    match: 'all',
    conditions: [{ field: '是否含附件', operator: '是', value: 'ICS 日历邀请' }],
    actions: [{ type: '打标签', value: '项目' }],
    stopProcessing: false,
    hits: 12,
    lastHit: '12-17 16:40',
  },
]

export const todos: Todo[] = [
  { id: 'td1', title: '发送 12 月报价单（盖章版）', due: '12-23 09:00', priority: '高', done: false, source: '王敏邮件', sourceEmailId: 'm1' },
  { id: 'td2', title: '向财务确认账期 45 天', due: '12-24 18:00', priority: '高', done: false, source: '王敏邮件', sourceEmailId: 'm1' },
  { id: 'td3', title: '确认会议材料', due: '12-22 18:00', priority: '中', done: true, source: '手动' },
  { id: 'td4', title: '核对 11 月数据报表', due: '12-24 12:00', priority: '中', done: false, source: '财务共享邮件', sourceEmailId: 'm6' },
]

export const calendarEvents: CalendarEvent[] = [
  { id: 'ce1', title: '项目周会', day: 22, start: '14:00', end: '15:00', calendar: '我的日历', color: 'bg-chart-1', location: '3 号会议室', attendees: ['李强', '法务共享'], reminder: '提前 15 分钟' },
  { id: 'ce2', title: '报价评审', day: 23, start: '10:00', end: '11:00', calendar: '工作', color: 'bg-chart-2', location: '3 号会议室 / 线上', attendees: ['王敏', '李强', '法务共享'], reminder: '提前 15 分钟', source: '会议邀请邮件' },
  { id: 'ce3', title: '客户回访', day: 25, start: '14:00', end: '15:00', calendar: '工作', color: 'bg-chart-4', location: '线上会议', attendees: ['陈静', '王敏'], reminder: '提前 30 分钟', source: '客户回访安排邮件' },
  { id: 'ce4', title: '周报提交截止', day: 26, start: '17:00', end: '17:00', calendar: '我的日历', color: 'bg-chart-3', reminder: '提前 1 小时' },
]

export const reports: Report[] = [
  {
    id: 'rep1',
    type: '周报',
    title: '本周客户跟进周报',
    range: '工作邮箱 + 客户邮箱 · 12-15 ~ 12-21',
    createdAt: '2026-12-22 10:40',
    model: 'deepseek-reasoner',
    citations: 8,
    sections: [
      {
        heading: '本周成果',
        items: [
          { text: '报价确认：单价不变，待回传盖章版报价单，客户要求 12-23 前完成。', cites: [1, 2] },
          { text: '合同条款：法务已完成第二轮反馈，账期与违约责任条款基本达成一致。', cites: [3, 4] },
          { text: '交付排期：客户确认首批交付日期为 1 月 10 日。', cites: [5, 6] },
        ],
      },
      {
        heading: '进行中事项',
        items: [
          { text: '盖章报价单回传与财务账期确认（45 天）仍在推进中。', cites: [2, 4] },
          { text: '客户回访安排已确认，计划 12-25 14:00 进行。', cites: [7] },
        ],
      },
      {
        heading: '风险与阻塞',
        items: [{ text: '账期由 30 天调整为 45 天，尚待财务确认，可能影响合同签署节奏。', cites: [4] }],
      },
      {
        heading: '下周待跟进',
        items: [
          { text: '12-23 前回传盖章报价单并参加报价评审会议。', cites: [1, 2] },
          { text: '12-24 前向财务确认账期并反馈客户。', cites: [4] },
        ],
      },
    ],
    insights: [
      { id: 'i1', priority: '高', title: '12-23 前回传盖章版报价单', detail: '客户明确以盖章版作为合同前置条件，逾期可能影响 1 月交付启动。', cites: [1, 2], confidence: 0.93 },
      { id: 'i2', priority: '中', title: '账期 45 天需财务书面确认', detail: '客户已将账期调整写入合同诉求，建议同步财务并保留邮件确认。', cites: [3, 4], confidence: 0.88 },
      { id: 'i3', priority: '低', title: '可创建规则：报价相关邮件自动标记', detail: '本周 6 封客户邮件均围绕报价与合同，可创建规则自动打标「客户-王敏」。', cites: [1, 2, 3], confidence: 0.76 },
    ],
  },
  {
    id: 'rep2',
    type: '事件报告',
    title: '报价与合同事件报告',
    range: '客户邮箱 · 12-15 ~ 12-21 · 事件 1',
    createdAt: '2026-12-21 18:05',
    model: 'deepseek-reasoner',
    citations: 6,
    sections: [
      {
        heading: '背景',
        items: [{ text: '围绕 12 月报价确认与合同条款修订，与客户王敏及内部法务进行了多轮沟通。', cites: [1, 3] }],
      },
      {
        heading: '时间线',
        items: [
          { text: '12-17：王敏发送报价评审会议邀请。', cites: [3] },
          { text: '12-19：客户内部评审，等待反馈。', cites: [2] },
          { text: '12-21：法务给出合同第二轮反馈；客户确认价格与账期诉求。', cites: [1, 4] },
        ],
      },
      {
        heading: '关键决定',
        items: [
          { text: '单价按上周讨论价格执行。', cites: [1] },
          { text: '账期调整为 45 天，需财务确认后写入合同。', cites: [1, 4] },
        ],
      },
      {
        heading: '未决事项',
        items: [{ text: '盖章版报价单尚未回传；财务未确认 45 天账期。', cites: [1, 4] }],
      },
      {
        heading: '风险',
        items: [{ text: '合同签署延迟可能影响 1 月 10 日首批交付。', cites: [1, 5] }],
      },
    ],
    insights: [
      { id: 'i4', priority: '高', title: '先回传盖章报价单，再推进合同定稿', detail: '报价单是客户内部流程的前置条件，建议今日完成盖章并回传。', cites: [1], confidence: 0.9 },
    ],
  },
  {
    id: 'rep3',
    type: '日报',
    title: '12 月 22 日工作简报',
    range: '全部账号 · 今日邮件',
    createdAt: '2026-12-22 10:45',
    model: 'deepseek-chat',
    citations: 4,
    sections: [
      {
        heading: '今日概览',
        items: [{ text: '今日收到 6 封邮件，其中 2 封需要回复，1 封为账单通知。', cites: [1, 2] }],
      },
      {
        heading: '重要邮件',
        items: [
          { text: '王敏确认 12 月报价执行方案，要求 12-23 前回传盖章版。', cites: [1] },
          { text: '11 月云服务账单已生成，应付 ¥3,280.00，12-28 前支付。', cites: [2] },
        ],
      },
      {
        heading: '待办与日期',
        items: [
          { text: '12-23 09:00 前回传盖章报价单。', cites: [1] },
          { text: '12-24 前向财务确认 45 天账期。', cites: [1] },
        ],
      },
    ],
    insights: [{ id: 'i5', priority: '高', title: '今日优先处理报价单回传', detail: '截止时间为明日上午，需协调法务与行政盖章。', cites: [1], confidence: 0.95 }],
  },
]

export const sessions: Session[] = [
  { id: 's1', title: '本周客户跟进汇总', group: '今天', pinned: true, updatedAt: '10:42', model: 'deepseek-chat' },
  { id: 's2', title: '12月账单简报', group: '今天', updatedAt: '09:50', model: 'deepseek-chat' },
  { id: 's3', title: '项目周报', group: '昨天', updatedAt: '昨天 18:20', model: 'deepseek-reasoner' },
  { id: 's4', title: '未回复邮件清单', group: '昨天', updatedAt: '昨天 15:10', model: 'deepseek-chat' },
  { id: 's5', title: '报价与合同事件报告', group: '更早', updatedAt: '12-21', model: 'deepseek-reasoner' },
]

export const providers: Provider[] = [
  {
    id: 'p1',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKeyMask: '••••••••••••4f2a',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    defaultModel: 'deepseek-chat',
    enabled: true,
    isDefault: true,
    allowLocalGateway: false,
    verified: true,
    thinking: '支持',
    inputPrice: 2,
    outputPrice: 8,
    latency: 320,
  },
  {
    id: 'p2',
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    apiKeyMask: '••••••••••••9c1d',
    models: ['gpt-4o-mini', 'gpt-4o'],
    defaultModel: 'gpt-4o-mini',
    enabled: true,
    allowLocalGateway: false,
    verified: true,
    thinking: '自动探测',
    inputPrice: 1.1,
    outputPrice: 4.4,
    latency: 680,
  },
  {
    id: 'p3',
    name: '本地网关',
    baseUrl: 'http://127.0.0.1:11434/v1',
    apiKeyMask: '••••••••••••0000',
    models: ['qwen2.5'],
    defaultModel: 'qwen2.5',
    enabled: false,
    allowLocalGateway: true,
    verified: false,
    thinking: '不支持',
  },
]

export const taskRoutes: TaskRoute[] = [
  { id: 'agent_chat', name: '对话与工具', description: 'Agent 对话、工具调用与语义搜索意图解析', providerId: 'p1', model: 'deepseek-chat', thinkingEnabled: true, thinkingDepth: '中' },
  { id: 'summary_label', name: '摘要与标签', description: '单封/会话摘要、关键信息提取与 AI 自动标签', providerId: 'p1', model: 'deepseek-chat', thinkingEnabled: false, thinkingDepth: '中' },
  { id: 'draft_polish', name: '起草与润色', description: '回复草稿、从零生成邮件与润色改写翻译', providerId: 'p1', model: 'deepseek-chat', thinkingEnabled: false, thinkingDepth: '中' },
  { id: 'aggregate_report', name: '聚合报告', description: '时间线/发件人/事件聚合、日报周报与事件报告', providerId: 'p1', model: 'deepseek-reasoner', thinkingEnabled: true, thinkingDepth: '深' },
]

export const usageByDay = [
  { day: '12-16', calls: 18, input: 38200, output: 6100 },
  { day: '12-17', calls: 24, input: 51000, output: 8200 },
  { day: '12-18', calls: 15, input: 28400, output: 4300 },
  { day: '12-19', calls: 21, input: 44100, output: 7100 },
  { day: '12-20', calls: 12, input: 22600, output: 3900 },
  { day: '12-21', calls: 26, input: 68900, output: 11500 },
  { day: '12-22', calls: 12, input: 59280, output: 7100 },
]

export const usageByTask = [
  { task: '对话与工具', calls: 46, tokens: 182400, cost: 1.26 },
  { task: '摘要与标签', calls: 52, tokens: 96300, cost: 0.68 },
  { task: '起草与润色', calls: 18, tokens: 44800, cost: 0.31 },
  { task: '聚合报告', calls: 12, tokens: 37180, cost: 0.36 },
]

export const calendarMonth = {
  year: 2026,
  month: 12,
  // 2026-12-21 是周一，展示 21–27 这一周
  days: [
    { label: '周一', date: 21 },
    { label: '周二', date: 22 },
    { label: '周三', date: 23 },
    { label: '周四', date: 24 },
    { label: '周五', date: 25 },
    { label: '周六', date: 26 },
    { label: '周日', date: 27 },
  ],
}

export const quickCommands = [
  { id: 'qc1', label: '今日简报', prompt: '生成今日简报：汇总今天各账号的重要邮件、需回复事项与待跟进日期。' },
  { id: 'qc2', label: '本周周报', prompt: '生成本周周报：包含本周成果、进行中事项、风险与阻塞、下周待跟进。' },
  { id: 'qc3', label: '事件报告', prompt: '以「报价与合同」事件为范围，生成事件报告（背景、时间线、关键决定、未决事项、风险）。' },
  { id: 'qc4', label: '未回复清单', prompt: '列出近 30 天我尚未回复的客户邮件，按截止时间排序并给出回复建议。' },
  { id: 'qc5', label: '按发件人汇总', prompt: '按发件人汇总近 30 天邮件：邮件数、会话数、未回复数与主要诉求。' },
  { id: 'qc6', label: '归档到…', prompt: '把选中的邮件归档到指定文件夹（请先选择邮件并指定目标文件夹）。' },
]

export const references = [
  { id: 1, emailId: 'm1', from: '王敏', subject: 'Re: 12月报价确认', time: '今天 10:24' },
  { id: 2, emailId: 'm1', from: '王敏', subject: 'Re: 12月报价确认（报价明细）', time: '12-20 16:08' },
  { id: 3, emailId: 'm4', from: '法务共享', subject: '合同条款反馈（第二轮）', time: '12-21 11:05' },
  { id: 4, emailId: 'm4', from: '法务共享', subject: 'Re: 合同条款反馈', time: '12-21 11:05' },
  { id: 5, emailId: 'm5', from: '王敏', subject: '交付排期确认', time: '12-20 15:36' },
  { id: 6, emailId: 'm5', from: '王敏', subject: 'Re: 交付排期确认', time: '12-20 15:36' },
]
