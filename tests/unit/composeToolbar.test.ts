import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = path.resolve(__dirname, '../..')

function read(relativePath: string): string {
  return readFileSync(path.join(root, relativePath), 'utf8')
}

describe('写信工具栏真实操作', () => {
  it('下划线与插入链接走真实编辑器命令，移除无效果的文字颜色/背景/字号/对齐/内嵌图片入口', () => {
    const source = read('src/renderer/pages/ComposePage.tsx')
    expect(source).toContain("case 'underline':")
    expect(source).toContain('chain.toggleUnderline().run()')
    expect(source).toContain('StarterKit.configure({ link: false })')
    expect(source).toContain('function openLinkDialog()')
    expect(source).toContain('function applyLink()')
    expect(source).not.toContain('已设置文字颜色')
    expect(source).not.toContain('已设置背景色')
    expect(source).not.toContain('exec(\'justifyCenter\')')
    expect(source).not.toContain('exec(\'justifyRight\')')
    expect(source).not.toContain('aria-label="插入图片"')
    expect(source).not.toContain('size="sm" className="h-7 w-[72px] text-xs"')
    expect(source).not.toContain('已最小化到托盘（原型）')
    expect(source).not.toContain('已最大化写信窗口（原型）')
    expect(source).toContain('function closeComposeWindow()')
    expect(source).toContain('window.confirm(\'关闭写信窗口？')
  })
})
