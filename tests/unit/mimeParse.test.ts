import { describe, it, expect } from 'vitest'
import { mimeDepth } from '../../src/main/workers/parse/mimeDepth'
import { runParseTask, DEFAULT_MAX_BYTES, MAX_NESTING_DEPTH } from '../../src/main/workers/parse/parseTask'

function nestedMultipart(levels: number, inner: string): string {
  let body = inner
  for (let i = levels; i >= 1; i--) {
    const boundary = `b${i}`
    body = [
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      body,
      `--${boundary}--`,
      '',
    ].join('\r\n')
  }
  return body
}

function buildRawMail(extraParts = ''): string {
  const boundary = 'outer'
  return [
    'From: 王敏 <wang@example.com>',
    'To: 我 <me@example.com>',
    'Subject: 2026 年度报价单',
    'Message-ID: <quote-1@example.com>',
    'Date: Mon, 21 Dec 2026 09:00:00 +0800',
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: multipart/alternative; boundary="alt"',
    '',
    '--alt',
    'Content-Type: text/plain; charset=utf-8',
    '',
    '请查收报价明细。',
    '--alt',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<p>请查收<b>报价明细</b>。</p>',
    '--alt--',
    extraParts,
    `--${boundary}`,
    'Content-Type: application/pdf; name="报价单.pdf"',
    'Content-Disposition: attachment; filename="报价单.pdf"',
    'Content-Transfer-Encoding: base64',
    '',
    'JVBERi0xLjQ=',
    `--${boundary}--`,
    '',
  ].join('\r\n')
}

describe('mimeDepth', () => {
  it('counts nested multipart levels', () => {
    expect(mimeDepth('Content-Type: text/plain\r\n\r\nhello')).toBe(0)
    expect(mimeDepth(nestedMultipart(3, 'Content-Type: text/plain\r\n\r\nhi'))).toBe(3)
  })

  it('exceeds the nesting limit for deeply nested messages', () => {
    const deep = nestedMultipart(MAX_NESTING_DEPTH + 1, 'Content-Type: text/plain\r\n\r\nhi')
    expect(mimeDepth(deep)).toBeGreaterThan(MAX_NESTING_DEPTH)
  })
})

describe('runParseTask', () => {
  it('parses subject, text, html, addresses and attachment', async () => {
    const result = await runParseTask(buildRawMail())
    expect(result.subject).toBe('2026 年度报价单')
    expect(result.messageId).toBe('<quote-1@example.com>')
    expect(result.from).toEqual([{ name: '王敏', email: 'wang@example.com' }])
    expect(result.to).toEqual([{ name: '我', email: 'me@example.com' }])
    expect(result.text).toContain('请查收报价明细。')
    expect(result.html).toContain('<b>报价明细</b>')
    expect(result.attachments).toHaveLength(1)
    expect(result.attachments[0]).toMatchObject({ filename: '报价单.pdf', contentType: 'application/pdf', size: 8 })
    expect(result.attachments[0].content.toString('utf8')).toBe('%PDF-1.4')
    expect(result.degradedFlags).toEqual([])
  })

  it('drops attachments and marks oversized messages', async () => {
    const result = await runParseTask(buildRawMail(), { maxBytes: 64 })
    expect(result.degradedFlags).toContain('oversized')
    expect(result.attachments).toEqual([])
    expect(result.subject).toBe('2026 年度报价单')
  })

  it('drops attachments and marks too-deeply-nested messages', async () => {
    const raw = nestedMultipart(3, buildRawMail())
    const result = await runParseTask(raw, { maxDepth: 2 })
    expect(result.degradedFlags).toContain('nested_too_deep')
    expect(result.attachments).toEqual([])
  })

  it('metadata-only 模式保留附件名与大小但不回传正文', async () => {
    const result = await runParseTask(buildRawMail(), { includeAttachmentContent: false })
    expect(result.attachments).toHaveLength(1)
    expect(result.attachments[0]).toMatchObject({ filename: '报价单.pdf', size: 8 })
    expect(result.attachments[0].content).toHaveLength(0)
  })

  it('does not throw on malformed input', async () => {
    const result = await runParseTask(Buffer.from('this is not a mime message'))
    expect(result.degradedFlags).toEqual([])
    expect(typeof result.text).toBe('string')
    expect(DEFAULT_MAX_BYTES).toBe(50 * 1024 * 1024)
  })
})
