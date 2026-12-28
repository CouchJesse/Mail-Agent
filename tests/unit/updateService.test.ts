import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  checkForUpdates,
  compareVersions,
  downloadUpdateAsset,
  isSafeDownloadedUpdatePath,
  isVersionNewer,
  normalizeDownloadUrl,
  normalizeVersion,
  resolveDownloadTarget,
  type FetchLike,
} from '../../src/main/services/update/updateService'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { IPC_CHANNELS } from '../../src/shared/ipcChannels'
import {
  UPDATE_REPO_BRANCH,
  UPDATE_REPO_NAME,
  UPDATE_REPO_OWNER,
  UPDATE_REPOSITORY_URL,
  type UpdateCheckResult,
} from '../../src/shared/updateContracts'

const root = path.resolve(__dirname, '../..')
const read = (relativePath: string) => fs.readFileSync(path.join(root, relativePath), 'utf8')
const tempDirs: string[] = []

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-agent-update-test-'))
  tempDirs.push(dir)
  return dir
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('更新版本比较与地址校验', () => {
  it('规范化版本号并比较语义化版本', () => {
    expect(normalizeVersion('v0.2.0')).toBe('0.2.0')
    expect(normalizeVersion('0.2.0+build.5')).toBe('0.2.0')
    expect(normalizeVersion('invalid')).toBeNull()
    expect(compareVersions('0.2.0', '0.1.9')).toBeGreaterThan(0)
    expect(compareVersions('0.1.0', '0.1.0')).toBe(0)
    expect(compareVersions('0.1.0-beta.1', '0.1.0')).toBeLessThan(0)
    expect(isVersionNewer('1.0.0', '0.9.9')).toBe(true)
    expect(isVersionNewer('0.1.0', '0.1.0')).toBe(false)
  })

  it('仅允许 GitHub 域名的 HTTPS 安装包地址与受控下载目录', () => {
    expect(normalizeDownloadUrl('https://github.com/CouchJesse/Mail-Agent/releases/download/v0.2.0/Mail-Agent-Setup-0.2.0.exe')).toBeTruthy()
    expect(normalizeDownloadUrl('http://github.com/a/setup.exe')).toBeNull()
    expect(normalizeDownloadUrl('https://evil.example/setup.exe')).toBeNull()
    expect(normalizeDownloadUrl('https://github.com/CouchJesse/Mail-Agent/releases/download/v0.2.0/readme.txt')).toBeNull()

    expect(resolveDownloadTarget('C:/updates', 'Mail-Agent-Setup-0.2.0.exe')).toBeTruthy()
    expect(resolveDownloadTarget('C:/updates', '../evil.exe')).toBeNull()
    expect(resolveDownloadTarget('C:/updates', 'notes.txt')).toBeNull()
    expect(isSafeDownloadedUpdatePath('C:/updates/Mail-Agent-Setup-0.2.0.exe', 'C:/updates')).toBe(true)
    expect(isSafeDownloadedUpdatePath('C:/Windows/System32/evil.exe', 'C:/updates')).toBe(false)
  })
})

describe('GitHub 仓库更新检测', () => {
  it('优先读取 GitHub Releases 最新版本并解析安装包与 SHA256 摘要', async () => {
    const fetchImpl: FetchLike = vi.fn(async (url) => {
      expect(url).toBe('https://api.github.com/repos/CouchJesse/Mail-Agent/releases/latest')
      return jsonResponse({
        tag_name: 'v0.2.0',
        name: 'Mail Agent v0.2.0',
        body: '修复若干问题',
        html_url: 'https://github.com/CouchJesse/Mail-Agent/releases/tag/v0.2.0',
        published_at: '2026-12-24T00:00:00Z',
        assets: [
          { name: 'SHA256SUMS.txt', browser_download_url: 'https://github.com/CouchJesse/Mail-Agent/releases/download/v0.2.0/SHA256SUMS.txt' },
          {
            name: 'Mail-Agent-Setup-0.2.0.exe',
            browser_download_url: 'https://github.com/CouchJesse/Mail-Agent/releases/download/v0.2.0/Mail-Agent-Setup-0.2.0.exe',
            digest: `sha256:${'a'.repeat(64)}`,
          },
        ],
      })
    })

    const result = await checkForUpdates({ currentVersion: '0.1.0', fetchImpl })

    expect(result).toMatchObject({
      ok: true,
      currentVersion: '0.1.0',
      latestVersion: '0.2.0',
      hasUpdate: true,
      source: 'release',
      releaseName: 'Mail Agent v0.2.0',
      downloadFileName: 'Mail-Agent-Setup-0.2.0.exe',
      downloadUrl: 'https://github.com/CouchJesse/Mail-Agent/releases/download/v0.2.0/Mail-Agent-Setup-0.2.0.exe',
      downloadSha256: 'a'.repeat(64),
    })
  })

  it('当前已是最新 Release 时返回 hasUpdate=false', async () => {
    const fetchImpl: FetchLike = vi.fn(async () =>
      jsonResponse({ tag_name: 'v0.1.0', name: 'v0.1.0', html_url: 'https://github.com/CouchJesse/Mail-Agent/releases/tag/v0.1.0', assets: [] }),
    )
    const result = await checkForUpdates({ currentVersion: '0.1.0', fetchImpl })
    expect(result.ok).toBe(true)
    expect(result.hasUpdate).toBe(false)
    expect(result.latestVersion).toBe('0.1.0')
    expect(result.downloadUrl).toBeNull()
  })

  it('仓库尚无 Release 时回退读取 main 分支 package.json 版本', async () => {
    const fetchImpl: FetchLike = vi.fn(async (url) => {
      if (url.endsWith('/releases/latest')) return jsonResponse({ message: 'Not Found' }, 404)
      expect(url).toBe(`https://api.github.com/repos/CouchJesse/Mail-Agent/contents/package.json?ref=${UPDATE_REPO_BRANCH}`)
      const content = Buffer.from(JSON.stringify({ version: '0.3.0' }), 'utf8').toString('base64')
      return jsonResponse({ content, encoding: 'base64' })
    })

    const result = await checkForUpdates({ currentVersion: '0.1.0', fetchImpl })

    expect(result).toMatchObject({
      ok: true,
      latestVersion: '0.3.0',
      hasUpdate: true,
      source: 'repository',
      downloadUrl: null,
      releaseUrl: 'https://github.com/CouchJesse/Mail-Agent/releases',
    })
  })

  it('网络异常时返回可读错误而不是抛出异常', async () => {
    const fetchImpl: FetchLike = vi.fn(async () => {
      throw new Error('fetch failed')
    })
    const result = await checkForUpdates({ currentVersion: '0.1.0', fetchImpl })
    expect(result.ok).toBe(false)
    expect(result.hasUpdate).toBe(false)
    expect(result.error).toContain('无法连接 GitHub 仓库')
  })

  it('更新配置与仓库元数据指向 CouchJesse/Mail-Agent', () => {
    expect(UPDATE_REPO_OWNER).toBe('CouchJesse')
    expect(UPDATE_REPO_NAME).toBe('Mail-Agent')
    expect(UPDATE_REPOSITORY_URL).toBe('https://github.com/CouchJesse/Mail-Agent')
    const pkg = JSON.parse(read('package.json')) as { repository?: { url?: string } }
    expect(pkg.repository?.url).toBe('https://github.com/CouchJesse/Mail-Agent.git')
    const builder = read('electron-builder.yml')
    expect(builder).toContain('provider: github')
    expect(builder).toContain('owner: CouchJesse')
    expect(builder).toContain('repo: Mail-Agent')
  })
})

describe('更新包下载与校验', () => {
  it('下载 GitHub 安装包到受控目录并校验 SHA256', async () => {
    const content = Buffer.from('fake-windows-installer')
    const sha256 = crypto.createHash('sha256').update(content).digest('hex')
    const targetDir = makeTempDir()
    const fetchImpl: FetchLike = vi.fn(async () =>
      new Response(content, {
        status: 200,
        headers: { 'content-length': String(content.length) },
      }),
    )

    const result = await downloadUpdateAsset({
      request: {
        version: '0.2.0',
        url: 'https://github.com/CouchJesse/Mail-Agent/releases/download/v0.2.0/Mail-Agent-Setup-0.2.0.exe',
        sha256,
      },
      targetDir,
      fetchImpl,
    })

    expect(result.ok).toBe(true)
    expect(result.bytes).toBe(content.length)
    expect(result.sha256).toBe(sha256)
    expect(result.filePath).toBe(path.join(targetDir, 'Mail-Agent-Setup-0.2.0.exe'))
    expect(fs.readFileSync(result.filePath as string)).toEqual(content)
  })

  it('SHA256 不一致时丢弃下载文件并返回失败', async () => {
    const targetDir = makeTempDir()
    const fetchImpl: FetchLike = vi.fn(async () =>
      new Response(Buffer.from('tampered-installer'), { status: 200 }),
    )

    const result = await downloadUpdateAsset({
      request: {
        version: '0.2.0',
        url: 'https://github.com/CouchJesse/Mail-Agent/releases/download/v0.2.0/Mail-Agent-Setup-0.2.0.exe',
        sha256: '0'.repeat(64),
      },
      targetDir,
      fetchImpl,
    })

    expect(result.ok).toBe(false)
    expect(result.error).toContain('SHA256 校验失败')
    expect(fs.readdirSync(targetDir)).toEqual([])
  })

  it('拒绝非 GitHub 地址与路径穿越文件名', async () => {
    const targetDir = makeTempDir()
    const fetchImpl: FetchLike = vi.fn(async () => new Response(Buffer.from('x'), { status: 200 }))

    const badHost = await downloadUpdateAsset({
      request: { version: '0.2.0', url: 'https://evil.example/Mail-Agent-Setup-0.2.0.exe' },
      targetDir,
      fetchImpl,
    })
    expect(badHost.ok).toBe(false)
    expect(badHost.error).toContain('下载地址不合法')

    const badName = await downloadUpdateAsset({
      request: {
        version: '0.2.0',
        url: 'https://github.com/CouchJesse/Mail-Agent/releases/download/v0.2.0/Mail-Agent-Setup-0.2.0.exe',
        fileName: '../evil.exe',
      },
      targetDir,
      fetchImpl,
    })
    expect(badName.ok).toBe(false)
    expect(badName.error).toContain('文件名不合法')
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})

describe('更新检测 IPC 与设置页接入', () => {
  it('IPC 通道已注册并透传检测、下载与打开结果', async () => {
    expect(IPC_CHANNELS).toEqual(expect.arrayContaining([
      'app:update:check',
      'app:update:download',
      'app:update:openDownloaded',
    ]))
    const db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(db, migrations)
    const updateResult: UpdateCheckResult = {
      ok: true,
      currentVersion: '0.1.0',
      latestVersion: '0.2.0',
      hasUpdate: true,
      source: 'release',
      releaseName: 'v0.2.0',
      notes: null,
      publishedAt: null,
      releaseUrl: 'https://github.com/CouchJesse/Mail-Agent/releases',
      downloadUrl: null,
      downloadFileName: null,
      downloadSha256: null,
      repositoryUrl: UPDATE_REPOSITORY_URL,
      checkedAt: 1,
    }
    const handlers = createIpcHandlers(db, {
      checkForUpdates: vi.fn(async () => updateResult),
      downloadUpdate: vi.fn(async () => ({ ok: true, version: '0.2.0', filePath: 'updates/a.exe', bytes: 1, sha256: 'a'.repeat(64) })),
      openDownloadedUpdate: vi.fn(async () => ({ ok: true })),
    })

    const check = await handlers['app:update:check']()
    expect(check).toMatchObject({ ok: true, result: { hasUpdate: true, latestVersion: '0.2.0' } })

    const badDownload = await handlers['app:update:download']({ version: '0.2.0', url: 'https://github.com/a.exe', sha256: 'bad' })
    expect(badDownload).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })

    const download = await handlers['app:update:download']({
      version: '0.2.0',
      url: 'https://github.com/CouchJesse/Mail-Agent/releases/download/v0.2.0/a.exe',
      sha256: 'a'.repeat(64),
    })
    expect(download).toMatchObject({ ok: true, result: { ok: true, version: '0.2.0' } })

    const open = await handlers['app:update:openDownloaded']({ filePath: 'updates/a.exe' })
    expect(open).toEqual({ ok: true, opened: true })
    db.close()
  })

  it('未注入更新依赖时返回 NOT_AVAILABLE，设置页调用更新检测与下载通道', async () => {
    const db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(db, migrations)
    const handlers = createIpcHandlers(db)
    expect(await handlers['app:update:check']()).toMatchObject({ ok: false, code: 'NOT_AVAILABLE' })
    db.close()

    const settingsPage = read('src/renderer/pages/SettingsPage.tsx')
    expect(settingsPage).toContain("invoke('app:update:check')")
    expect(settingsPage).toContain("invoke('app:update:download'")
    expect(settingsPage).toContain("invoke('app:update:openDownloaded'")
    expect(settingsPage).toContain('CouchJesse/Mail-Agent')
    expect(settingsPage).not.toContain('不内置自动更新，需通过交付渠道手动获取安装包覆盖安装')
  })
})
