import { describe, it, expect } from 'vitest'
import {
  MAX_ATTACHMENT_TOTAL_BYTES,
  buildOutboxRequest,
  canSendCompose,
  htmlToPlainText,
  isValidEmail,
  normalizeComposeLink,
  preserveDraftOnFailure,
  serializeComposeBody,
  validateAttachments,
  validateSendAt,
  type ComposeDraft,
} from '../../src/renderer/lib/compose'

const MB = 1024 * 1024

describe('compose attachment limits', () => {
  it('accepts attachments up to 25MB total', () => {
    const result = validateAttachments([
      { name: 'a.pdf', sizeBytes: 10 * MB },
      { name: 'b.xlsx', sizeBytes: 15 * MB },
    ])
    expect(result.ok).toBe(true)
    expect(result.totalBytes).toBe(25 * MB)
  })

  it('rejects attachments over 25MB total including single oversized files', () => {
    const over = validateAttachments([{ name: 'big.zip', sizeBytes: 25 * MB + 1 }])
    expect(over.ok).toBe(false)
    expect(over.error).toContain('25MB')
    const added = validateAttachments([
      { name: 'a.pdf', sizeBytes: 20 * MB },
      { name: 'b.pdf', sizeBytes: 6 * MB },
    ])
    expect(added.ok).toBe(false)
    expect(MAX_ATTACHMENT_TOTAL_BYTES).toBe(25 * MB)
  })

  it('supports a user-configured lower attachment limit', () => {
    expect(validateAttachments([{ name: 'a.pdf', sizeBytes: 4 * MB }], 5 * MB).ok).toBe(true)
    const over = validateAttachments([{ name: 'a.pdf', sizeBytes: 6 * MB }], 5 * MB)
    expect(over.ok).toBe(false)
    expect(over.error).toContain('5MB')
    const blocked = canSendCompose({
      to: ['wang@client.cn'],
      attachments: [{ sizeBytes: 6 * MB }],
      maxAttachmentBytes: 5 * MB,
    })
    expect(blocked.canSend).toBe(false)
    expect(blocked.reasons.join()).toContain('5MB')
  })
})

describe('compose recipient and schedule validation', () => {
  it('validates email addresses', () => {
    expect(isValidEmail('wang@client.cn')).toBe(true)
    expect(isValidEmail('li.qiang+tag@corp.co')).toBe(true)
    expect(isValidEmail('bad@')).toBe(false)
    expect(isValidEmail('@bad.com')).toBe(false)
    expect(isValidEmail('no-at.example.com')).toBe(false)
    expect(isValidEmail('spaces in@mail.com')).toBe(false)
  })

  it('requires scheduled time later than now', () => {
    const now = new Date('2026-12-22T10:00:00').getTime()
    expect(validateSendAt('2026-12-22T09:00', now).ok).toBe(false)
    expect(validateSendAt('2026-12-22T10:00', now).ok).toBe(false)
    expect(validateSendAt('2026-12-22T10:05', now).ok).toBe(true)
    expect(validateSendAt('not-a-date', now).ok).toBe(false)
    expect(validateSendAt('', now).ok).toBe(false)
  })
})

describe('canSend composition', () => {
  const now = new Date('2026-12-22T10:00:00').getTime()

  it('allows sending a valid draft', () => {
    const result = canSendCompose({
      to: ['wang@client.cn'],
      attachments: [{ sizeBytes: 1 * MB }],
      scheduled: false,
      now,
    })
    expect(result).toEqual({ canSend: true, reasons: [] })
  })

  it('blocks missing or invalid recipients, oversize attachments and past schedules', () => {
    const empty = canSendCompose({ to: [], now })
    expect(empty.canSend).toBe(false)
    expect(empty.reasons.join()).toContain('收件人')

    const invalid = canSendCompose({ to: ['bad@'], now })
    expect(invalid.canSend).toBe(false)
    expect(invalid.reasons.join()).toContain('格式')

    const oversize = canSendCompose({
      to: ['wang@client.cn'],
      attachments: [{ sizeBytes: 26 * MB }],
      now,
    })
    expect(oversize.canSend).toBe(false)
    expect(oversize.reasons.join()).toContain('25MB')

    const pastSchedule = canSendCompose({
      to: ['wang@client.cn'],
      scheduled: true,
      sendAt: '2026-12-22T09:00',
      now,
    })
    expect(pastSchedule.canSend).toBe(false)
    expect(pastSchedule.reasons.join()).toContain('晚于当前')

    const sending = canSendCompose({ to: ['wang@client.cn'], sending: true, now })
    expect(sending.canSend).toBe(false)
  })
})

describe('compose outbox payload and failure retry', () => {
  const draft: ComposeDraft = {
    accountId: 'a1',
    to: ['wang@client.cn'],
    cc: ['li@corp.cn'],
    bcc: [],
    subject: '12月报价确认',
    bodyHtml: '<p>你好</p><p>附件请查收</p>',
    bodyText: '你好\n\n附件请查收',
    attachments: [{ id: 'ca1', name: '报价单.xlsx', sizeBytes: 48 * 1024 }],
    scheduled: false,
    sendAt: '',
  }

  it('builds send:queue payload from draft', () => {
    const payload = buildOutboxRequest(draft)
    expect(payload.accountId).toBe('a1')
    expect(payload.draft).toMatchObject({
      subject: '12月报价确认',
      bodyText: '你好\n\n附件请查收',
      bodyHtml: '<p>你好</p><p>附件请查收</p>',
      to: ['wang@client.cn'],
      cc: ['li@corp.cn'],
    })
    expect(payload.draft.attachments).toEqual([
      { filename: '报价单.xlsx', size: 48 * 1024 },
    ])
    expect(payload.scheduledAt).toBeUndefined()

    const scheduled = buildOutboxRequest({
      ...draft,
      scheduled: true,
      sendAt: '2026-12-23T09:00',
    })
    expect(scheduled.scheduledAt).toBe(new Date('2026-12-23T09:00').getTime())
  })

  it('carries the selected signature id into the send payload', () => {
    const payload = buildOutboxRequest({ ...draft, signatureId: 'sig-1' })
    expect(payload.draft.signatureId).toBe('sig-1')
    expect(buildOutboxRequest(draft).draft.signatureId).toBeUndefined()
  })

  it('keeps the draft content when sending fails so retry is possible', () => {
    const failed = preserveDraftOnFailure(draft, 'SMTP 550 收件人被拒收')
    expect(failed.retryable).toBe(true)
    expect(failed.error).toContain('SMTP 550')
    expect(failed.draft).toEqual(draft)
    expect(failed.draft).not.toBe(draft)
    expect(failed.draft.attachments[0]).not.toBe(draft.attachments[0])
  })

  it('converts html to plain text for the outbox bodyText', () => {
    expect(htmlToPlainText('<p>你好<br/>世界</p><p>第二段 &amp; 结束</p>')).toBe(
      '你好\n世界\n\n第二段 & 结束'
    )
  })

  it('纯文本模式仅提交正文文本，富文本模式保留 HTML', () => {
    expect(serializeComposeBody('<p>你好<br/>世界</p>', true)).toEqual({
      bodyText: '你好\n世界',
      bodyHtml: '',
    })
    expect(serializeComposeBody('<p>你好</p>', false)).toEqual({
      bodyText: '你好',
      bodyHtml: '<p>你好</p>',
    })
  })

  it('仅接受 http/https/mailto 作为正文链接', () => {
    expect(normalizeComposeLink(' https://example.com/path ')).toBe('https://example.com/path')
    expect(normalizeComposeLink('http://example.com')).toBe('http://example.com')
    expect(normalizeComposeLink('mailto:name@example.com')).toBe('mailto:name@example.com')
    expect(normalizeComposeLink('javascript:alert(1)')).toBeNull()
    expect(normalizeComposeLink('file:///C:/secret')).toBeNull()
    expect(normalizeComposeLink('example.com')).toBeNull()
    expect(normalizeComposeLink('')).toBeNull()
  })
})
