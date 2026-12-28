import { describe, expect, it } from 'vitest'
import {
  buildComposeSubject,
  buildQuotedReplyHtml,
  buildReplyRecipients,
  type ReplySourceMessage,
} from '../../src/renderer/lib/compose'

const original: ReplySourceMessage = {
  from: { name: 'Alice', email: 'alice@example.com' },
  to: [
    { name: 'Me', email: 'me@example.com' },
    { name: 'Bob', email: 'bob@example.com' },
  ],
  cc: [
    { name: 'Carol', email: 'carol@example.com' },
    { name: 'Bob Again', email: 'bob@example.com' },
  ],
  subject: 'Project update',
  bodyText: 'Hello <team>\nSecond line',
  sentAt: Date.UTC(2026, 11, 28, 6, 0, 0),
}

describe('compose reply/forward prefill', () => {
  it('prefixes subjects once for reply and forward', () => {
    expect(buildComposeSubject('Project update', 'reply')).toBe('Re: Project update')
    expect(buildComposeSubject('Re: Project update', 'reply-all')).toBe('Re: Project update')
    expect(buildComposeSubject('Fwd: Re: Project update', 'forward')).toBe('Fwd: Project update')
    expect(buildComposeSubject('', 'reply')).toBe('Re:')
    expect(buildComposeSubject('  ', 'forward')).toBe('Fwd:')
  })

  it('replies to the original sender and does not prefill cc for a single reply', () => {
    expect(buildReplyRecipients(original, 'reply', ['me@example.com'])).toEqual({
      to: [{ name: 'Alice', email: 'alice@example.com' }],
      cc: [],
    })
  })

  it('reply-all includes other participants, excludes self and deduplicates', () => {
    expect(buildReplyRecipients(original, 'reply-all', ['ME@example.com'])).toEqual({
      to: [{ name: 'Alice', email: 'alice@example.com' }],
      cc: [
        { name: 'Bob', email: 'bob@example.com' },
        { name: 'Carol', email: 'carol@example.com' },
      ],
    })
  })

  it('replies to the original recipients when the original message was sent by self', () => {
    const sent: ReplySourceMessage = {
      ...original,
      from: { name: 'Me', email: 'me@example.com' },
      to: [
        { name: 'Alice', email: 'alice@example.com' },
        { name: 'Bob', email: 'bob@example.com' },
      ],
      cc: [{ name: 'Carol', email: 'carol@example.com' }],
    }
    expect(buildReplyRecipients(sent, 'reply', ['me@example.com'])).toEqual({
      to: [{ name: 'Alice', email: 'alice@example.com' }],
      cc: [],
    })
    expect(buildReplyRecipients(sent, 'reply-all', ['me@example.com'])).toEqual({
      to: [{ name: 'Alice', email: 'alice@example.com' }],
      cc: [
        { name: 'Bob', email: 'bob@example.com' },
        { name: 'Carol', email: 'carol@example.com' },
      ],
    })
  })

  it('forward does not prefill any recipient', () => {
    expect(buildReplyRecipients(original, 'forward', ['me@example.com'])).toEqual({ to: [], cc: [] })
  })

  it('quotes the original with escaped content and a greeting only for replies', () => {
    const reply = buildQuotedReplyHtml(original, 'reply')
    expect(reply).toContain('你好：')
    expect(reply).toContain('原始邮件')
    expect(reply).toContain('Alice')
    expect(reply).toContain('Project update')
    expect(reply).toContain('Hello &lt;team&gt;')
    expect(reply).not.toContain('<team>')
    expect(reply).toContain('<blockquote>')

    const forward = buildQuotedReplyHtml(original, 'forward')
    expect(forward).not.toContain('你好：')
    expect(forward).toContain('转发邮件')
    expect(forward).toContain('<blockquote>')
  })
})
