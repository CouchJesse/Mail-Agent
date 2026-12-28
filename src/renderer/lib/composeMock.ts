/**
 * 写信页演示内容：仅在开发 / mock 模式下生效。
 * 生产构建通过 vite alias 替换为 composeMock.empty.ts，避免演示正文进入发布包。
 */
export interface MockRecipient {
  name: string
  email: string
}

export interface MockComposeAttachment {
  id: string
  name: string
  size: string
  kind: 'sheet' | 'pdf'
  sizeBytes: number
}

export interface MockTemplate {
  id: string
  name: string
  category: string
  subject: string
  scope: string
  preview: string
}

export const composeMockDefaults: {
  recipient: MockRecipient | null
  replySubject: string
  forwardSubject: string
  replyTitle: string
  forwardTitle: string
  aiDraftHtml: string
  replyDraftHtml: string
  attachments: MockComposeAttachment[]
  extraAttachment: MockComposeAttachment | null
  ccSuggestion: MockRecipient
  bccSuggestion: MockRecipient
  replyQuoteFrom: string
  replyQuoteText: string
  polishOriginal: string
  polishRewritten: string
  polishConcise: string
  polishEnglish: string
} = {
  recipient: { name: '王敏', email: 'wang@client.cn' },
  replySubject: 'Re: 12月报价确认',
  forwardSubject: 'Fwd: 12月报价确认',
  replyTitle: '回复：王敏 — Re: 12月报价确认',
  forwardTitle: '转发：12月报价确认',
  aiDraftHtml: `
      <p>王敏，你好：</p>
      <p>感谢确认。关于 12 月报价，我们同意按上周讨论的价格执行，<strong>盖章版报价单将于 12 月 23 日前回传</strong>。</p>
      <p>账期调整为 45 天的事项，我已同步财务，确认后另行告知。</p>
      <p>顺颂商祺<br/>李强</p>
    `,
  replyDraftHtml: `
        <p>王敏，你好：</p>
        <p>关于 12 月报价，我们确认按上周讨论的价格执行，盖章版报价单将于 12 月 23 日前回传。</p>
        <p>顺颂商祺<br/>李强</p>
      `,
  attachments: [
    { id: 'ca1', name: '报价单_12月.xlsx', size: '48 KB', kind: 'sheet', sizeBytes: 48 * 1024 },
  ],
  extraAttachment: {
    id: 'ca2',
    name: '合同条款反馈.pdf',
    size: '1.2 MB',
    kind: 'pdf',
    sizeBytes: Math.round(1.2 * 1024 * 1024),
  },
  ccSuggestion: { name: '李强', email: 'li@corp.cn' },
  bccSuggestion: { name: '法务共享', email: 'legal@corp.cn' },
  replyQuoteFrom: '发件人：王敏 <wang@client.cn> · 2026-12-22 10:24',
  replyQuoteText: '关于 12 月报价，我们内部评审后确认按上周讨论的价格执行……',
  polishOriginal:
    '王敏，你好：关于 12 月报价，我们确认按上周讨论的价格执行，盖章版报价单 12 月 23 日前回传。',
  polishConcise: '王敏，你好：12 月报价按上周价格执行，盖章版报价单将于 12 月 23 日前回传。',
  polishRewritten:
    '王敏，你好：\n\n关于 12 月报价，我们确认按上周讨论的价格执行，并将于 12 月 23 日前回传盖章版报价单，请查收。\n\n顺颂商祺\n李强',
  polishEnglish:
    'Hi Wang Min, regarding the December quotation, we will proceed at the price discussed last week and return the stamped quotation by December 23.',
}

export const composeTemplates: MockTemplate[] = [
  { id: 't1', name: '报价发送模板', category: '销售', subject: '12月报价确认', scope: '全部账号', preview: '您好，附件为最新报价单，请查收并确认…' },
  { id: 't2', name: '会议邀请跟进', category: '客户', subject: '会议纪要跟进', scope: '工作邮箱', preview: '感谢参加今天的会议，以下为确认的待办事项…' },
  { id: 't3', name: '周报提交提醒', category: '内部', subject: '本周周报提交提醒', scope: '工作邮箱', preview: '各位同事好，请于周五 17:00 前提交本周周报…' },
]
