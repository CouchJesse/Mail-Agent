import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = path.resolve(__dirname, '../..')

function read(relativePath: string): string {
  return readFileSync(path.join(root, relativePath), 'utf8')
}

describe('侧栏账号菜单真实操作', () => {
  it('立即收信走真实同步、停用走真实账号更新，并移除固定进度与原型提示', () => {
    const sidebar = read('src/renderer/components/mail/MailSidebar.tsx')
    expect(sidebar).toContain('await syncMailboxes(account.id)')
    expect(sidebar).toContain("invoke('accounts:update'")
    expect(sidebar).toContain('patch: { enabled }')
    expect(sidebar).not.toContain('开始收信`')
    expect(sidebar).not.toContain('（原型）')
    expect(sidebar).not.toContain('已同步 312 / 500')
    expect(sidebar).toContain('同步中 {account.progress}%')
    expect(sidebar).not.toContain('最近收信 10:25')
    expect(sidebar).toContain('formatLastSyncTime(account.lastSyncAt)')
    expect(sidebar).toContain('最近收信 ${lastSyncText}')

    const settings = read('src/renderer/pages/SettingsPage.tsx')
    expect(settings).not.toContain('保留历史 30 天')
    expect(settings).toContain('同步中 {account.progress}%')
  })
})
