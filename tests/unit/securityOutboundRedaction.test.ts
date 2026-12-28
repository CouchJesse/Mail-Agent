import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import {
  createIncrementalRestorer,
  createOutboundRedaction,
  createOutboundRedactionFromSettings,
  getOutboundRedactionSettings,
  redactOutboundValue,
} from '../../src/main/services/ai/outboundRedaction'

let db: Database.Database

beforeEach(() => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
})

afterEach(() => {
  db.close()
})

function setSetting(key: string, value: unknown): void {
  db.prepare(
    'INSERT INTO app_settings(key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json',
  ).run(key, JSON.stringify(value))
}

describe('SEC-04 出站脱敏统一策略', () => {
  it('默认启用脱敏，支持关闭与仅脱敏附件文本设置', () => {
    expect(getOutboundRedactionSettings(db)).toEqual({ enabled: true, attachmentsOnly: false })

    setSetting('redaction_enabled', false)
    expect(getOutboundRedactionSettings(db)).toEqual({ enabled: false, attachmentsOnly: false })
    const disabled = createOutboundRedaction(db)
    expect(disabled.redactText('电话 13800138000')).toBe('电话 13800138000')
    expect(disabled.redactAttachment('附件 13700137000')).toBe('附件 13700137000')

    setSetting('redaction_enabled', true)
    setSetting('redaction_attachments_only', true)
    expect(getOutboundRedactionSettings(db)).toEqual({ enabled: true, attachmentsOnly: true })
    const attachmentOnly = createOutboundRedaction(db)
    expect(attachmentOnly.redactText('正文 13900139000 body@example.com')).toBe('正文 13900139000 body@example.com')
    expect(attachmentOnly.redactAttachment('附件 13700137000')).toBe('附件 【手机号_1】')
  })

  it('完整模式下递归脱敏主题、正文、附件与工具载荷，并保持占位符可还原', () => {
    const redaction = createOutboundRedactionFromSettings({ enabled: true, attachmentsOnly: false })
    const payload = {
      subject: '报价 13800138000',
      bodyText: '正文邮箱 body@example.com',
      attachments: [
        {
          filename: '合同 13900139000.txt',
          text: '附件电话 13700137000',
          textStatus: 'done',
        },
      ],
    }
    const result = redactOutboundValue(payload, redaction) as typeof payload
    expect(result.subject).not.toContain('13800138000')
    expect(result.subject).toContain('【手机号_1】')
    expect(result.bodyText).not.toContain('body@example.com')
    expect(result.bodyText).toContain('【邮箱_1】')
    expect(result.attachments[0].filename).not.toContain('13900139000')
    expect(result.attachments[0].text).not.toContain('13700137000')
    expect(result.attachments[0].textStatus).toBe('done')
    expect(redaction.restore(result.subject)).toContain('13800138000')
    expect(redaction.restore(result.bodyText)).toContain('body@example.com')
    expect(redaction.restore(result.attachments[0].text)).toContain('13700137000')
  })

  it('仅脱敏附件文本时只脱敏附件作用域，正文与主题保持原样', () => {
    const redaction = createOutboundRedactionFromSettings({ enabled: true, attachmentsOnly: true })
    const payload = {
      subject: '主题 13800138000',
      bodyText: '正文 13900139000',
      attachments: [{ filename: '附件.txt', text: '附件电话 13700137000', textStatus: 'done' }],
    }
    const result = redactOutboundValue(payload, redaction) as typeof payload
    expect(result.subject).toBe(payload.subject)
    expect(result.bodyText).toBe(payload.bodyText)
    expect(result.attachments[0].text).not.toContain('13700137000')
    expect(result.attachments[0].text).toContain('【手机号_1】')

    const attachmentToolPayload = {
      data: [
        {
          attachmentId: 'att-1',
          filename: '附件 13900139000.txt',
          text: '附件电话 13700137000',
          textStatus: 'done',
          message: '附件文本已解析',
        },
      ],
    }
    const toolResult = redactOutboundValue(attachmentToolPayload, redaction, {
      defaultScope: 'attachment',
    }) as typeof attachmentToolPayload
    expect(toolResult.data[0].text).not.toContain('13700137000')
    expect(toolResult.data[0].filename).not.toContain('13900139000')
    expect(toolResult.data[0].text).toContain('【手机号_1】')
  })

  it('流式还原会延迟不完整占位符并在片段完成后还原原文', () => {
    const redaction = createOutboundRedactionFromSettings({ enabled: true, attachmentsOnly: false })
    expect(redaction.redactText('联系 13800138000')).toBe('联系 【手机号_1】')
    const restorer = createIncrementalRestorer(redaction)
    expect(restorer.push('回复【手')).toBe('回复')
    expect(restorer.push('机号_1】')).toBe('13800138000')
    expect(restorer.push('，谢谢')).toBe('，谢谢')
    expect(restorer.flush()).toBe('')
    expect(restorer.text).toBe('回复13800138000，谢谢')
  })
})
