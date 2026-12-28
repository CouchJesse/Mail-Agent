import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = path.resolve(__dirname, '../..')

function read(relativePath: string): string {
  return readFileSync(path.join(root, relativePath), 'utf8')
}

describe('外部 .eml 预览安全渲染回归', () => {
  it('复用 MailHtmlView，默认阻断远程图片并保留外链确认', () => {
    const dialog = read('src/renderer/components/mail/EmlPreviewDialog.tsx')
    expect(dialog).toContain("import { MailHtmlView } from './MailHtmlView'")
    expect(dialog).toContain('<MailHtmlView')
    expect(dialog).toContain('allowRemote={false}')
    expect(dialog).not.toContain('dangerouslySetInnerHTML')
    expect(dialog).not.toContain('sanitizeMailHtml')

    const view = read('src/renderer/components/mail/MailHtmlView.tsx')
    expect(view).toContain('prepareMailHtml(html, allowRemote)')
    expect(view).toContain("setLinkPrompt(action.url)")
  })
})
