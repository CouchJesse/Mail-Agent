import { describe, expect, it } from 'vitest'
import { buildPrintHtml, PRINT_DOCUMENT_CSP, sanitizePrintHtml } from '../../src/main/printHtml'

describe('打印文档安全', () => {
  it('为隐藏打印窗口注入禁止脚本、远程资源和网络请求的 CSP', () => {
    const html = buildPrintHtml({ subject: '测试', text: '正文' })
    expect(PRINT_DOCUMENT_CSP).toContain("default-src 'none'")
    expect(PRINT_DOCUMENT_CSP).toContain("img-src data:")
    expect(PRINT_DOCUMENT_CSP).toContain("script-src 'none'")
    expect(PRINT_DOCUMENT_CSP).toContain("connect-src 'none'")
    expect(html).toContain('<meta http-equiv="Content-Security-Policy"')
    expect(html).toContain('Content-Security-Policy" content="default-src \'none\'')
    expect(html).toContain('<meta name="referrer" content="no-referrer">')
  })

  it('对主题、元数据和纯文本正文做 HTML 转义', () => {
    const html = buildPrintHtml({
      subject: '<img src=x onerror=alert(1)>',
      from: 'A <a@example.com>',
      to: 'B <b@example.com>',
      dateText: '2026-12-28',
      text: '<script>alert(1)</script>',
    })
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html).toContain('A &lt;a@example.com&gt;')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toContain('<img src=x onerror=alert(1)>')
  })

  it('主进程再次清洗打印正文：移除脚本、事件、远程图片、iframe 与危险链接', () => {
    const clean = sanitizePrintHtml(
      [
        '<p onclick="alert(1)">正文<span style="position:fixed">样式</span></p>',
        '<script>alert(1)</script>',
        '<iframe src="https://evil.example/frame"></iframe>',
        '<img src="https://tracker.example/pixel.png" alt="remote" onerror="alert(1)">',
        '<img src="data:image/png;base64,AAA" alt="inline">',
        '<a href="javascript:alert(1)">bad</a>',
        '<a href="https://example.com" target="_blank">good</a>',
      ].join(''),
    )
    expect(clean).toContain('正文')
    expect(clean).toContain('data:image/png;base64,AAA')
    expect(clean).toContain('href="https://example.com"')
    expect(clean).not.toContain('<script')
    expect(clean).not.toContain('onclick')
    expect(clean).not.toContain('onerror')
    expect(clean).not.toContain('style=')
    expect(clean).not.toContain('<iframe')
    expect(clean).not.toContain('tracker.example')
    expect(clean).not.toContain('javascript:')
    expect(clean).not.toContain('target=')
  })

  it('清洗后为空时回退到转义后的纯文本，不输出原始脚本', () => {
    const html = buildPrintHtml({
      subject: '仅脚本正文',
      html: '<script>alert(1)</script>',
      text: '纯文本内容',
    })
    expect(html).toContain('纯文本内容')
    expect(html).not.toContain('<script>alert(1)</script>')
  })
})
