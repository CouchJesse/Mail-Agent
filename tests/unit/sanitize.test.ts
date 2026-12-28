// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import {
  ATTACHMENT_PARSE_LIMIT_BYTES,
  attachmentStateMeta,
  isQuoteCollapsed,
  resolveAttachmentState,
  rewriteRemoteImages,
  sanitizeMailHtml,
  splitQuotedHtml,
} from '../../src/renderer/lib/sanitize'

describe('sanitizeMailHtml', () => {
  it('removes scripts, event attributes and javascript links while keeping formatting', () => {
    const dirty = [
      '<p onclick="alert(1)">你好 <strong>报价</strong></p>',
      '<script>alert("x")</script>',
      '<img src="https://evil.example/pixel.png" onerror="hack()">',
      '<a href="javascript:alert(1)">点我</a>',
      '<a href="https://example.com/doc">文档</a>',
      '<ul><li>项</li></ul>',
    ].join('')
    const clean = sanitizeMailHtml(dirty)
    expect(clean).not.toContain('<script')
    expect(clean).not.toContain('onclick')
    expect(clean).not.toContain('onerror')
    expect(clean).not.toContain('javascript:')
    expect(clean).toContain('<strong>报价</strong>')
    expect(clean).toContain('<ul><li>项</li></ul>')
    expect(clean).toContain('href="https://example.com/doc"')
    expect(clean).toContain('rel="noopener noreferrer"')
  })

  it('handles empty input safely', () => {
    expect(sanitizeMailHtml('')).toBe('')
  })
})

describe('rewriteRemoteImages', () => {
  it('blocks remote images by default and lists their urls', () => {
    const html = sanitizeMailHtml(
      '<p>hi</p><img src="https://cdn.example.com/a.png" alt="图表"><img src="data:image/png;base64,AAA"><img src="http://cdn.example.com/b.png">'
    )
    const result = rewriteRemoteImages(html)
    expect(result.remoteImages).toEqual([
      'https://cdn.example.com/a.png',
      'http://cdn.example.com/b.png',
    ])
    expect(result.html).not.toContain('src="https://cdn.example.com/a.png"')
    expect(result.html).toContain('已阻止远程图片')
    expect(result.html).toContain('data:image/png;base64,AAA')
  })

  it('keeps remote images when explicitly allowed but still reports them', () => {
    const html = sanitizeMailHtml('<img src="https://cdn.example.com/a.png" alt="图表">')
    const result = rewriteRemoteImages(html, { allowRemote: true })
    expect(result.html).toContain('src="https://cdn.example.com/a.png"')
    expect(result.remoteImages).toEqual(['https://cdn.example.com/a.png'])
  })
})

describe('quote folding helpers', () => {
  it('splits reply body from quoted content', () => {
    const split = splitQuotedHtml('<p>新回复</p><blockquote><p>旧内容</p></blockquote>')
    expect(split.hasQuote).toBe(true)
    expect(split.mainHtml).toBe('<p>新回复</p>')
    expect(split.quoteHtml).toContain('旧内容')
  })

  it('recognizes gmail quote containers and plain bodies', () => {
    const gmail = splitQuotedHtml('<p>回复</p><div class="gmail_quote">原邮件</div>')
    expect(gmail.hasQuote).toBe(true)
    expect(gmail.mainHtml).toBe('<p>回复</p>')
    const plain = splitQuotedHtml('<p>Only body</p>')
    expect(plain.hasQuote).toBe(false)
    expect(plain.mainHtml).toBe('<p>Only body</p>')
  })

  it('reports collapsed state only when a quote exists and is closed', () => {
    expect(isQuoteCollapsed(false, true)).toBe(true)
    expect(isQuoteCollapsed(true, true)).toBe(false)
    expect(isQuoteCollapsed(false, false)).toBe(false)
  })
})

describe('attachment state helpers', () => {
  it('computes oversize and unparsed states', () => {
    expect(resolveAttachmentState({ parsed: 'parsed', sizeBytes: 5 * 1024 * 1024 })).toBe('parsed')
    expect(
      resolveAttachmentState({
        parsed: 'unparsed',
        sizeBytes: ATTACHMENT_PARSE_LIMIT_BYTES + 1,
      })
    ).toBe('oversize')
    expect(resolveAttachmentState({ parsed: 'unparsed', sizeBytes: 1024 })).toBe('unparsed')
    expect(resolveAttachmentState({ parsed: 'extracting' })).toBe('extracting')
  })

  it('maps states to display labels', () => {
    expect(attachmentStateMeta('parsed').label).toBe('已解析文本')
    expect(attachmentStateMeta('unparsed').label).toBe('未解析')
    expect(attachmentStateMeta('extracting').label).toBe('解析中')
    expect(attachmentStateMeta('oversize').label).toContain('2MB')
  })
})
