import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { simpleParser } from 'mailparser'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildRawMimeMessage } from '../../src/main/services/send/mime'
import type { OutboxDraft } from '../../src/main/services/send/OutboxService'

describe('原始 MIME 构造（供 IMAP APPEND）', () => {
  let tempRoot: string
  let attachmentFile: string
  const bytes = Buffer.from('真实附件字节')

  beforeEach(() => {
    tempRoot = mkdtempSync(path.join(os.tmpdir(), 'mail-agent-mime-'))
    mkdirSync(tempRoot, { recursive: true })
    attachmentFile = path.join(tempRoot, 'note.txt')
    writeFileSync(attachmentFile, bytes)
  })

  afterEach(() => {
    rmSync(tempRoot, { recursive: true, force: true })
  })

  it('保留 Message-ID、日期、正文与本地附件字节', async () => {
    const draft: OutboxDraft = {
      subject: '带附件的原始邮件',
      bodyText: '纯文本正文',
      bodyHtml: '<p>HTML 正文</p>',
      to: ['target@example.com'],
      cc: ['copy@example.com'],
      bcc: ['hidden@example.com'],
      attachments: [{ filename: 'note.txt', path: attachmentFile, size: bytes.length }],
    }
    const raw = await buildRawMimeMessage({
      draft,
      from: { name: '我', address: 'me@example.com' },
      messageId: '<raw-mime-1@example.com>',
      date: new Date('2026-12-28T07:00:00.000Z'),
    })
    const parsed = await simpleParser(raw)
    expect(parsed.messageId).toBe('<raw-mime-1@example.com>')
    expect(parsed.subject).toBe('带附件的原始邮件')
    expect(parsed.text).toContain('纯文本正文')
    expect(parsed.html).toContain('HTML 正文')
    expect(parsed.date?.toISOString()).toBe('2026-12-28T07:00:00.000Z')
    const addressText = (value: typeof parsed.to): string => {
      if (!value) return ''
      return (Array.isArray(value) ? value : [value]).map((item) => item.text).join(', ')
    }
    expect(addressText(parsed.to)).toContain('target@example.com')
    expect(addressText(parsed.cc)).toContain('copy@example.com')
    expect(parsed.attachments).toHaveLength(1)
    expect(parsed.attachments[0].filename).toBe('note.txt')
    expect(readFileSync(attachmentFile).equals(bytes)).toBe(true)
    expect((parsed.attachments[0].content as Buffer).equals(bytes)).toBe(true)
  })
})
