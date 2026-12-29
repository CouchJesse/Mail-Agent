import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { IPC_CHANNELS } from '../../src/shared/ipcChannels'

const root = path.resolve(__dirname, '../..')

function read(relativePath: string): string {
  return readFileSync(path.join(root, relativePath), 'utf8')
}

describe('数据清除 UI 与启动流程', () => {
  it('三个清除入口调用真实 IPC，全部清除要求输入确认词', () => {
    const settings = read('src/renderer/pages/SettingsPage.tsx')
    expect(settings).toContain("invoke('data:clearAttachmentCache'")
    expect(settings).toContain("invoke('data:clearCredentials'")
    expect(settings).toContain("invoke('data:clearAll'")
    expect(settings).toContain("invoke('app:restart'")
    expect(settings).toContain('请输入“清除”以确认删除全部本地数据与凭据')
    expect(settings).toContain('clearConfirmText.trim() !== \'清除\'')
    expect(settings).not.toContain('清理附件缓存（开发中）')
    expect(settings).not.toContain('清除全部凭据（开发中）')
    expect(settings).not.toContain('清除全部本地数据与凭据（开发中）')
    expect(settings).not.toContain('清理附件提取缓存（开发中）')
  })

  it('启动流程在打开数据库前执行全部数据清除，并接入重启回调', () => {
    const desktop = read('src/main/desktopApp.ts')
    expect(desktop).toContain('applyPendingDataClear(')
    expect(desktop).toContain('pendingDataClear.cleared')
    expect(desktop).toContain('relaunchApp:')
  })

  it('清除与重启通道已纳入 IPC 白名单', () => {
    for (const channel of ['data:clearAttachmentCache', 'data:clearCredentials', 'data:clearAll', 'app:restart']) {
      expect(IPC_CHANNELS).toContain(channel)
    }
  })
})
