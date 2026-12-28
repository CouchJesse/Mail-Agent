/**
 * 实时页面中的原型演示内容：仅开发 / mock 模式使用。
 * 生产构建由 vite alias 替换为 prototypeMock.empty.ts，避免演示文案进入发布包。
 */
export const prototypeMock = {
  savedSearches: [
    { id: 's1', name: '王敏的报价邮件', q: '报价', tag: '客户' },
    { id: 's2', name: '本月未读账单', q: '账单', tag: '账单' },
    { id: 's3', name: '带附件的合同邮件', q: '合同', tag: '项目' },
  ] as Array<{ id: string; name: string; q: string; tag: string }>,
  searchLabelValues: ['待处理', '账单', '项目', '客户-王敏'],
  searchAdvancedRows: [
    { field: '发件人', op: '包含', value: 'wang@client.cn' },
    { field: '时间范围', op: '晚于', value: '2026-12-15' },
    { field: '是否含附件', op: '是', value: '' },
  ] as Array<{ field: string; op: string; value: string }>,
  searchSemantic: {
    time: '近 30 天',
    people: '王敏（发件人 / 正文提及）',
    attachments: '报价单 / 合同',
  },
  icsInvite: {
    title: '会议邀请：12月报价评审',
    schedule: '2026-12-23 10:00–11:00 · 3 号会议室 / 线上',
    attendees: '王敏、李强、法务共享',
    summary: '会议邀请：12月报价评审 · 2026-12-23 10:00–11:00 · 3 号会议室 / 线上',
  },
  batchBrief: {
    firstTitle: '报价与合同',
    firstDescription: '客户确认按上周价格执行，待回传盖章版；账期待财务确认。',
    firstPending: '待处理：12-23 前回传盖章报价单',
    secondTitle: '账单与财务',
    secondDescription: '账单金额与待核对事项已汇总，需在截止日期前处理。',
  },
  settingsSignatures: [
    { id: 'sg1', name: '默认签名', account: '工作邮箱', scene: '新邮件 / 回复', content: '李强\n销售经理 · 本公司\n138-0000-2048' },
    { id: 'sg2', name: '简洁签名', account: '全部账号', scene: '回复 / 转发', content: '李强' },
  ] as Array<{ id: string; name: string; account: string; scene: string; content: string }>,
  settingsTemplates: [
    { id: 't1', name: '报价发送模板', category: '销售', scope: '全部账号', subject: '12月报价确认' },
    { id: 't2', name: '会议邀请跟进', category: '客户', scope: '工作邮箱', subject: '会议纪要跟进' },
    { id: 't3', name: '周报提交提醒', category: '内部', scope: '工作邮箱', subject: '本周周报提交提醒' },
  ] as Array<{ id: string; name: string; category: string; scope: string; subject: string }>,
  scopeFallbackLabels: ['待处理', '客户-王敏', '项目'],
  clientFolder: { id: 'client-wang', label: '客户-王敏' },
  draftPreview: {
    title: 'AI 起草预览 · 回复王敏',
    context: '上下文：会话 6 封 · 最后来信 12-20 10:24 · 模型 deepseek-chat',
    text: `王敏，你好：

感谢确认。关于 12 月报价，我们同意按上周讨论的价格执行，盖章版报价单将于 12 月 23 日前回传。

账期调整为 45 天的事项，我已同步财务，确认后另行告知。

顺颂商祺
李强`,
  },
}
