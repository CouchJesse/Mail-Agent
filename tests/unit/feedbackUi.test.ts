import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { IPC_CHANNELS } from '../../src/shared/ipcChannels'

const root = path.resolve(__dirname, '../..')

function read(relativePath: string): string {
  return readFileSync(path.join(root, relativePath), 'utf8')
}

describe('反馈入口与 UI 接线', () => {
  it('设置页增加反馈分区与关于页入口，面板调用真实反馈 IPC', () => {
    const settings = read('src/renderer/pages/SettingsPage.tsx')
    expect(settings).toContain("id: 'feedback'")
    expect(settings).toContain("currentSection === 'feedback' && <FeedbackPanel />")
    expect(settings).toContain("navigate('/settings/feedback')")
    const panel = read('src/renderer/components/settings/FeedbackPanel.tsx')
    expect(panel).toContain("invoke('feedback:submit'")
    expect(panel).toContain("invoke('feedback:list'")
    expect(panel).toContain("invoke('feedback:delete'")
    expect(panel).toContain("invoke('feedback:export'")
    expect(panel).toContain('提交前会自动脱敏邮箱、手机号、证件号、银行卡号与常见令牌/凭据文本')
    expect(panel).toContain('反馈只保存在本机')
    expect(panel).toContain('导出 Markdown')
    expect(panel).toContain('复制全部')
  })

  it('四个反馈通道已纳入 IPC 白名单', () => {
    for (const channel of ['feedback:submit', 'feedback:list', 'feedback:delete', 'feedback:export']) {
      expect(IPC_CHANNELS).toContain(channel)
    }
  })
})
