export const FEEDBACK_CATEGORIES = ['功能反馈', '异常问题', '优化建议'] as const
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number]

export const FEEDBACK_MODULES = ['安装启动', '账号', '邮件', '写信', '搜索', 'Agent', 'AI 服务', '设置', '其他'] as const
export type FeedbackModule = (typeof FEEDBACK_MODULES)[number]

export const FEEDBACK_SEVERITIES = ['阻断', '严重', '一般', '建议'] as const
export type FeedbackSeverity = (typeof FEEDBACK_SEVERITIES)[number]

export const FEEDBACK_TITLE_MAX = 120
export const FEEDBACK_DETAIL_MAX = 8000

export interface FeedbackEntryDto {
  id: string
  category: FeedbackCategory
  module: FeedbackModule
  severity: FeedbackSeverity
  title: string
  detail: string
  appVersion: string
  platform: string
  createdAt: number
}

export interface FeedbackSubmitInput {
  category: FeedbackCategory
  module: FeedbackModule
  severity: FeedbackSeverity
  title: string
  detail: string
}

export interface FeedbackExportDto {
  filename: string
  content: string
}
