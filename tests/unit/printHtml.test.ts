import { describe, expect, it } from 'vitest'
import { buildPrintHtml, PRINT_DOCUMENT_CSP } from '../../src/main/printHtml'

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
})
