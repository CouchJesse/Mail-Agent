import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { IPC_CHANNELS } from '../../src/shared/ipcChannels'

const root = path.resolve(__dirname, '../..')

function read(relativePath: string): string {
  return readFileSync(path.join(root, relativePath), 'utf8')
}

describe('日志与诊断 UI 接线', () => {
  it('设置页日志/关于卡片调用真实诊断 IPC，并说明脱敏边界', () => {
    const settings = read('src/renderer/pages/SettingsPage.tsx')
    expect(settings).toContain("invoke('diagnostics:openLogs'")
    expect(settings).toContain("invoke('diagnostics:export'")
    expect(settings).toContain("invoke('diagnostics:clearLogs'")
    expect(settings).toContain("openClearDialog('logs')")
    expect(settings).toContain('诊断包经过脱敏，但仍含排查信息')
    expect(settings).toContain('不包含邮件正文、主题、附件原文、账号密码、OAuth 令牌、API Key 或完整邮箱地址')
    expect(settings).not.toContain('打开日志目录（开发中）')
    expect(settings).not.toContain('导出诊断包（开发中）')
    expect(settings).not.toContain('清除日志（开发中）')
    expect(settings).not.toContain('诊断包导出与日志清理入口尚未提供')
    expect(settings).not.toContain('诊断包导出与手动清理尚未提供')
  })

  it('桌面端注入日志目录打开与诊断包保存回调', () => {
    const desktop = read('src/main/desktopApp.ts')
    expect(desktop).toContain('pickDiagnosticsSavePath')
    expect(desktop).toContain('openLogDirectory')
    expect(desktop).toContain('shell.openPath(logsDir)')
  })

  it('三个诊断通道已纳入 IPC 白名单', () => {
    for (const channel of ['diagnostics:openLogs', 'diagnostics:export', 'diagnostics:clearLogs']) {
      expect(IPC_CHANNELS).toContain(channel)
    }
  })
})
