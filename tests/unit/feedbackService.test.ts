import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { FeedbackService } from '../../src/main/services/feedback/FeedbackService'

const fixedNow = 1_800_000_000_000

describe('FeedbackService', () => {
  let db: Database.Database
  let now: number
  let service: FeedbackService

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(db, migrations)
    now = fixedNow
    service = new FeedbackService(db, {
      appVersion: '9.9.9-test',
      platform: 'win32-x64',
      now: () => now,
    })
  })

  afterEach(() => {
    db.close()
  })

  it('提交反馈时自动脱敏并保存版本、平台与时间', () => {
    const entry = service.submit({
      category: '异常问题',
      module: '邮件',
      severity: '严重',
      title: '同步 user@example.com 失败',
      detail: '手机号 13800138000，Bearer abc.def.ghi，password=secret123',
    })
    expect(entry.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(entry.createdAt).toBe(fixedNow)
    expect(entry.appVersion).toBe('9.9.9-test')
    expect(entry.platform).toBe('win32-x64')
    expect(entry.title).toContain('[邮箱]')
    expect(entry.title).not.toContain('user@example.com')
    expect(entry.detail).not.toContain('13800138000')
    expect(entry.detail).not.toContain('abc.def.ghi')
    expect(entry.detail).not.toContain('secret123')
    expect(entry.detail).toContain('[手机号]')
    expect(entry.detail).toContain('Bearer [redacted]')
    expect(entry.detail).toContain('password=[redacted]')
  })

  it('按时间倒序列出、按 id 删除，并拒绝空标题或空详情', () => {
    const first = service.submit({
      category: '功能反馈',
      module: '设置',
      severity: '一般',
      title: '第一条',
      detail: '详情一',
    })
    now += 1000
    const second = service.submit({
      category: '优化建议',
      module: '搜索',
      severity: '建议',
      title: '第二条',
      detail: '详情二',
    })
    expect(service.list().map((item) => item.id)).toEqual([second.id, first.id])
    expect(service.list(1)).toHaveLength(1)
    expect(service.delete(first.id)).toBe(true)
    expect(service.delete(first.id)).toBe(false)
    expect(service.list().map((item) => item.id)).toEqual([second.id])
    expect(() =>
      service.submit({ category: '功能反馈', module: '邮件', severity: '一般', title: ' ', detail: 'x' }),
    ).toThrow(/标题/)
    expect(() =>
      service.submit({ category: '功能反馈', module: '邮件', severity: '一般', title: 'x', detail: '  ' }),
    ).toThrow(/详情/)
  })

  it('导出 Markdown 只包含反馈字段与版本信息，并保持脱敏结果', () => {
    service.submit({
      category: '异常问题',
      module: 'AI 服务',
      severity: '阻断',
      title: 'AI 失败 token=secret-token-value',
      detail: '用户 user@example.com 的请求失败',
    })
    const exported = service.exportMarkdown()
    expect(exported.filename).toMatch(/^mailagent_feedback_\d{8}_\d{4}\.md$/)
    expect(exported.content).toContain('# Mail Agent 本地反馈导出')
    expect(exported.content).toContain('当前应用版本：9.9.9-test')
    expect(exported.content).toContain('[异常问题]')
    expect(exported.content).toContain('所属模块：AI 服务')
    expect(exported.content).toContain('阻断')
    expect(exported.content).not.toContain('user@example.com')
    expect(exported.content).not.toContain('secret-token-value')
    expect(exported.content).toContain('[邮箱]')
    expect(exported.content).toContain('token=[redacted]')
  })
})
