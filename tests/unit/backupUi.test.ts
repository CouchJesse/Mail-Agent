import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { IPC_CHANNELS } from '../../src/shared/ipcChannels'

const root = path.resolve(__dirname, '../..')

function read(relativePath: string): string {
  return readFileSync(path.join(root, relativePath), 'utf8')
}

describe('备份与恢复 UI 接线', () => {
  it('数据管理卡片启用真实备份/恢复调用，并展示覆盖警告', () => {
    const settings = read('src/renderer/pages/SettingsPage.tsx')
    expect(settings).toContain("invoke('backup:create'")
    expect(settings).toContain("invoke('backup:inspect'")
    expect(settings).toContain("invoke('backup:restore'")
    expect(settings).toContain("invoke('backup:restart'")
    expect(settings).toContain('确认恢复并重启')
    expect(settings).toContain('将覆盖当前全部本地数据')
    expect(settings).not.toContain('立即备份（开发中）')
    expect(settings).not.toContain('从备份恢复（开发中）')
    expect(settings).not.toContain('备份与恢复功能尚未提供')
  })

  it('主进程在打开数据库前应用暂存恢复，并注册实际备份依赖', () => {
    const desktop = read('src/main/desktopApp.ts')
    expect(desktop).toContain('await applyPendingRestore(')
    expect(desktop).toContain('rebuildSearchIndexes(db)')
    expect(desktop).toContain('pickBackupSavePath')
    expect(desktop).toContain('pickBackupOpenPath')
    expect(desktop).toContain('relaunchApp')
  })

  it('四个备份通道已纳入 IPC 白名单', () => {
    for (const channel of ['backup:create', 'backup:inspect', 'backup:restore', 'backup:restart']) {
      expect(IPC_CHANNELS).toContain(channel)
    }
  })
})
