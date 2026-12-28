import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = path.resolve(__dirname, '../..')

function read(relativePath: string): string {
  return readFileSync(path.join(root, relativePath), 'utf8')
}

describe('真实邮件 ICS 邀请接线', () => {
  it('阅读区检测 .ics 附件后按需解析并使用真实日历选择与 ICS 应用 IPC', () => {
    const source = read('src/renderer/components/mail/ReadingPane.tsx')
    expect(source).toContain('source === \'live\' &&')
    expect(source).toContain('function openIcsInvite()')
    expect(source).toContain("invoke('calendar:icsPreview'")
    expect(source).toContain("invoke('calendar:icsApply'")
    expect(source).toContain("invoke('calendar:list'")
    expect(source).toContain('sourceMessageId={source === \'live\' ? email.id : null}')
    expect(source).not.toContain('prototypeMock')
    expect(source).not.toContain('已加入日历，并关联来源邮件')
    expect(source).toContain('提醒时间沿用 ICS 邀请中的设置')
  })
})
