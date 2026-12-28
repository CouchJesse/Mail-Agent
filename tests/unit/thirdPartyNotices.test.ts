import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'

const root = path.resolve(__dirname, '../..')

function read(relativePath: string): string {
  return readFileSync(path.join(root, relativePath), 'utf8')
}

describe('第三方许可清单', () => {
  it('清单与当前生产依赖同步，并包含所有已安装依赖的许可文本', () => {
    expect(() =>
      execFileSync(process.execPath, [path.join(root, 'scripts/generate-third-party-notices.mjs'), '--check'], {
        cwd: root,
        encoding: 'utf8',
      }),
    ).not.toThrow()
    const content = read('THIRD_PARTY_NOTICES.md')
    expect(content).toContain('# Third-Party Notices')
    expect(content).toContain('## Package index')
    expect(content).toContain('### nodemailer@')
    expect(content).toContain('### undici@')
    expect(content).toContain('### isarray@1.0.0')
    expect(content).toContain('License file: README.md')
    expect(content).not.toContain('did not include a standalone license file')
  })

  it('清单随安装包提供，设置页通过受控 IPC 读取而非假提示', () => {
    const builder = read('electron-builder.yml')
    const desktop = read('src/main/desktopApp.ts')
    const settings = read('src/renderer/pages/SettingsPage.tsx')
    expect(builder).toContain('THIRD_PARTY_NOTICES.md')
    expect(builder).toContain('extraResources:')
    expect(desktop).toContain("path.join(process.resourcesPath, 'THIRD_PARTY_NOTICES.md')")
    expect(desktop).toContain('readThirdPartyNotices')
    expect(settings).toContain("invoke('app:thirdPartyNotices'")
    expect(settings).toContain('第三方组件许可')
    expect(settings).not.toContain('清单待生成')
  })

  it('IPC 仅在桌面端注入读取器时返回清单内容', async () => {
    const db = new Database(':memory:')
    runMigrations(db, migrations)
    const handlers = createIpcHandlers(db, { readThirdPartyNotices: async () => '# notices' })
    expect(await handlers['app:thirdPartyNotices']({})).toMatchObject({ ok: true, content: '# notices' })
    const withoutReader = createIpcHandlers(db, {})
    expect(await withoutReader['app:thirdPartyNotices']({})).toMatchObject({ ok: false, code: 'NOT_AVAILABLE' })
    db.close()
  })
})
