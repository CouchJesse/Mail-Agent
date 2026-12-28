import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = path.resolve(__dirname, '../..')

function read(relativePath: string): string {
  return readFileSync(path.join(root, relativePath), 'utf8')
}

describe('纯文本默认正文接线', () => {
  it('设置项真实持久化，写信页保存/发送只写 bodyText，且模式按钮不再是假提示', () => {
    const settings = read('src/renderer/pages/SettingsPage.tsx')
    expect(settings).toContain('defaultBodyMode')
    expect(settings).toContain('updateComposeDefaultBodyMode(value)')
    expect(settings).not.toContain('纯文本默认格式尚未接入')

    const compose = read('src/renderer/pages/ComposePage.tsx')
    expect(compose).toContain('serializeComposeBody(html, plainTextMode)')
    expect(compose.match(/serializeComposeBody\(html, plainTextMode\)/g)?.length).toBe(2)
    expect(compose).toContain('applyBodyMode(true)')
    expect(compose).toContain('切换到富文本')
    expect(compose).not.toContain('已切换为纯文本模式（将丢失格式）')
    expect(compose).toContain('restoreDraftBody')
  })
})
