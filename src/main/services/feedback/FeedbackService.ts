import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import {
  FEEDBACK_CATEGORIES,
  FEEDBACK_DETAIL_MAX,
  FEEDBACK_MODULES,
  FEEDBACK_SEVERITIES,
  FEEDBACK_TITLE_MAX,
  type FeedbackCategory,
  type FeedbackEntryDto,
  type FeedbackExportDto,
  type FeedbackModule,
  type FeedbackSeverity,
  type FeedbackSubmitInput,
} from '../../../shared/feedbackContracts'
import { redactSensitiveText } from '../security/textRedaction'

export const FEEDBACK_LIST_DEFAULT = 200
export const FEEDBACK_LIST_MAX = 500

interface FeedbackRow {
  id: string
  category: string
  module: string
  severity: string
  title: string
  detail: string
  app_version: string
  platform: string
  created_at: number
}

export interface FeedbackServiceOptions {
  appVersion: string
  platform?: string
  now?: () => number
}

function feedbackFileName(nowMs: number): string {
  const date = new Date(nowMs)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `mailagent_feedback_${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}.md`
}

function isCategory(value: string): value is FeedbackCategory {
  return (FEEDBACK_CATEGORIES as readonly string[]).includes(value)
}

function isModule(value: string): value is FeedbackModule {
  return (FEEDBACK_MODULES as readonly string[]).includes(value)
}

function isSeverity(value: string): value is FeedbackSeverity {
  return (FEEDBACK_SEVERITIES as readonly string[]).includes(value)
}

export class FeedbackService {
  private readonly now: () => number
  private readonly platform: string

  constructor(
    private readonly db: Database.Database,
    private readonly options: FeedbackServiceOptions,
  ) {
    this.now = options.now ?? Date.now
    this.platform = options.platform ?? `${process.platform}-${process.arch}`
  }

  private mapRow(row: FeedbackRow): FeedbackEntryDto {
    return {
      id: row.id,
      category: isCategory(row.category) ? row.category : '功能反馈',
      module: isModule(row.module) ? row.module : '其他',
      severity: isSeverity(row.severity) ? row.severity : '建议',
      title: row.title,
      detail: row.detail,
      appVersion: row.app_version,
      platform: row.platform,
      createdAt: row.created_at,
    }
  }

  submit(input: FeedbackSubmitInput): FeedbackEntryDto {
    if (!isCategory(input.category) || !isModule(input.module) || !isSeverity(input.severity)) {
      throw new Error('反馈分类无效')
    }
    const title = redactSensitiveText(String(input.title ?? '')).trim()
    const detail = redactSensitiveText(String(input.detail ?? '')).trim()
    if (!title) throw new Error('请填写反馈标题')
    if (!detail) throw new Error('请填写反馈详情')
    if (title.length > FEEDBACK_TITLE_MAX) throw new Error(`反馈标题不能超过 ${FEEDBACK_TITLE_MAX} 字`)
    if (detail.length > FEEDBACK_DETAIL_MAX) throw new Error(`反馈详情不能超过 ${FEEDBACK_DETAIL_MAX} 字`)
    const now = this.now()
    const id = randomUUID()
    this.db
      .prepare(
        `INSERT INTO feedback_entries(id, category, module, severity, title, detail, app_version, platform, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.category, input.module, input.severity, title, detail, this.options.appVersion, this.platform, now)
    return this.get(id)!
  }

  private get(id: string): FeedbackEntryDto | undefined {
    const row = this.db.prepare('SELECT * FROM feedback_entries WHERE id = ?').get(id) as FeedbackRow | undefined
    return row ? this.mapRow(row) : undefined
  }

  list(limit = FEEDBACK_LIST_DEFAULT): FeedbackEntryDto[] {
    const safeLimit = Math.min(FEEDBACK_LIST_MAX, Math.max(1, Math.trunc(limit)))
    const rows = this.db
      .prepare('SELECT * FROM feedback_entries ORDER BY created_at DESC, rowid DESC LIMIT ?')
      .all(safeLimit) as FeedbackRow[]
    return rows.map((row) => this.mapRow(row))
  }

  delete(id: string): boolean {
    return this.db.prepare('DELETE FROM feedback_entries WHERE id = ?').run(id).changes > 0
  }

  exportMarkdown(): FeedbackExportDto {
    const entries = this.list(FEEDBACK_LIST_MAX)
    const lines = [
      '# Mail Agent 本地反馈导出',
      '',
      `- 生成时间：${new Date(this.now()).toLocaleString('zh-CN')}`,
      `- 当前应用版本：${this.options.appVersion}`,
      `- 记录数量：${entries.length}`,
      '- 说明：本导出仅包含应用内反馈记录。提交文本已在写入前自动脱敏邮箱、手机号、证件号、银行卡号与常见令牌/凭据文本；仍请检查后再分享。',
      '',
    ]
    entries.forEach((entry, index) => {
      lines.push(`## ${index + 1}. [${entry.category}] ${entry.title}`)
      lines.push('')
      lines.push(`- 提交时间：${new Date(entry.createdAt).toLocaleString('zh-CN')}`)
      lines.push(`- 所属模块：${entry.module}`)
      lines.push(`- 严重级别：${entry.severity}`)
      lines.push(`- 应用版本：${entry.appVersion}`)
      lines.push(`- 平台：${entry.platform}`)
      lines.push('')
      lines.push(entry.detail)
      lines.push('')
    })
    if (entries.length === 0) lines.push('暂无本地反馈记录。', '')
    return { filename: feedbackFileName(this.now()), content: `${lines.join('\n')}\n` }
  }
}
