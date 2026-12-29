import fs from 'node:fs'
import path from 'node:path'
import { simpleParser, type AddressObject } from 'mailparser'
import { describe, expect, it } from 'vitest'

const fixturesDir = path.join(process.cwd(), 'tests', 'fixtures', 'mail')

function readFixture(name: string): Buffer {
  return fs.readFileSync(path.join(fixturesDir, name))
}

function splitMbox(raw: string): string[] {
  const starts = Array.from(raw.matchAll(/^From [^\r\n]*\r?\n/gm)).map((match) => match.index ?? 0)
  return starts.map((start, index) => raw.slice(start, starts[index + 1] ?? raw.length))
}

function addressValues(field: AddressObject | AddressObject[] | undefined): string[] {
  if (!field) return []
  const entries = Array.isArray(field) ? field : [field]
  return entries.flatMap((entry) => entry.value.map((address) => address.address ?? ''))
}

describe('合成邮件夹具', () => {
  it('纯文本 EML 可解析且地址仅使用保留域', async () => {
    const parsed = await simpleParser(readFixture('plain-text.eml'))
    expect(parsed.subject).toBe('合成邮件：纯文本')
    expect(parsed.text).toContain('这是一封用于自动化测试的合成邮件')
    expect(parsed.from?.value).toEqual([
      { address: 'fixture.sender@example.test', name: 'Fixture Sender' },
    ])
    expect(parsed.to).toMatchObject({
      value: [{ address: 'fixture.recipient@example.test', name: 'Fixture Recipient' }],
    })
  })

  it('HTML EML 可解析出 HTML 正文与 CSV 附件', async () => {
    const parsed = await simpleParser(readFixture('html-and-attachment.eml'))
    expect(parsed.subject).toBe('合成邮件：HTML 与附件')
    expect(parsed.html).toContain('包含 HTML 正文与 CSV 附件的合成邮件')
    expect(parsed.attachments).toHaveLength(1)
    expect(parsed.attachments[0]).toMatchObject({
      filename: 'fixture-items.csv',
      contentType: 'text/csv',
    })
    const csv = Buffer.isBuffer(parsed.attachments[0].content)
      ? parsed.attachments[0].content.toString('utf8')
      : String(parsed.attachments[0].content)
    expect(csv).toContain('item-1,100')
  })

  it('MBOX 夹具包含两封可独立解析的邮件', async () => {
    const messages = splitMbox(readFixture('two-messages.mbox').toString('utf8'))
    expect(messages).toHaveLength(2)
    const parsed = await Promise.all(messages.map((message) => simpleParser(message)))
    expect(parsed.map((message) => message.subject)).toEqual([
      '合成邮件：MBOX 第一封',
      '合成邮件：MBOX 第二封',
    ])
    expect(parsed[0].messageId).toBe('<fixture-mbox-1@example.test>')
    expect(parsed[1].messageId).toBe('<fixture-mbox-2@example.test>')
    for (const message of parsed) {
      for (const address of [...addressValues(message.from), ...addressValues(message.to)]) {
        expect(address).toMatch(/@example\.test$/)
      }
    }
  })
})
