import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

import {
  UPDATE_API_BASE,
  UPDATE_RELEASES_URL,
  UPDATE_REPO_BRANCH,
  UPDATE_REPO_NAME,
  UPDATE_REPO_OWNER,
  UPDATE_REPOSITORY_URL,
  type UpdateCheckResult,
  type UpdateDownloadRequest,
  type UpdateDownloadResult,
} from '../../../shared/updateContracts'

const DEFAULT_TIMEOUT_MS = 8000
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000
const MAX_DOWNLOAD_BYTES = 500 * 1024 * 1024

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'api.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
])

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export interface UpdateCheckOptions {
  currentVersion: string
  fetchImpl?: FetchLike
  timeoutMs?: number
  repoOwner?: string
  repoName?: string
  branch?: string
}

export interface DownloadUpdateOptions {
  request: UpdateDownloadRequest
  targetDir: string
  fetchImpl?: FetchLike
  timeoutMs?: number
}

/** 去掉 v 前缀与构建元数据，保留预发布标识；无法识别时返回 null。 */
export function normalizeVersion(raw: string): string | null {
  const trimmed = raw.trim().replace(/^v/i, '')
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(trimmed)
  return match ? trimmed.split('+')[0] : null
}

function parseVersionParts(version: string): { core: [number, number, number]; prerelease: string[] } | null {
  const normalized = normalizeVersion(version)
  if (!normalized) return null
  const [corePart, prereleasePart = ''] = normalized.split('-', 2)
  const [major, minor, patch] = corePart.split('.').map(Number)
  return {
    core: [major, minor, patch],
    prerelease: prereleasePart ? prereleasePart.split('.') : [],
  }
}

/** 比较语义化版本：a>b 返回正数，相等返回 0，a<b 返回负数。 */
export function compareVersions(a: string, b: string): number {
  const left = parseVersionParts(a)
  const right = parseVersionParts(b)
  if (!left || !right) return 0
  for (let index = 0; index < 3; index += 1) {
    if (left.core[index] !== right.core[index]) return left.core[index] - right.core[index]
  }
  if (left.prerelease.length === 0 && right.prerelease.length === 0) return 0
  if (left.prerelease.length === 0) return 1
  if (right.prerelease.length === 0) return -1
  const length = Math.max(left.prerelease.length, right.prerelease.length)
  for (let index = 0; index < length; index += 1) {
    const l = left.prerelease[index]
    const r = right.prerelease[index]
    if (l === undefined) return -1
    if (r === undefined) return 1
    if (l === r) continue
    const lNum = /^\d+$/.test(l) ? Number(l) : null
    const rNum = /^\d+$/.test(r) ? Number(r) : null
    if (lNum !== null && rNum !== null) return lNum - rNum
    if (lNum !== null) return -1
    if (rNum !== null) return 1
    return l.localeCompare(r)
  }
  return 0
}

export function isVersionNewer(latest: string, current: string): boolean {
  return compareVersions(latest, current) > 0
}

function emptyResult(currentVersion: string, repositoryUrl = UPDATE_REPOSITORY_URL): UpdateCheckResult {
  return {
    ok: false,
    currentVersion,
    latestVersion: null,
    hasUpdate: false,
    source: null,
    releaseName: null,
    notes: null,
    publishedAt: null,
    releaseUrl: UPDATE_RELEASES_URL,
    downloadUrl: null,
    downloadFileName: null,
    downloadSha256: null,
    repositoryUrl,
    checkedAt: Date.now(),
  }
}

function githubHeaders(): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Mail-Agent',
    'X-GitHub-Api-Version': '2022-11-28',
  }
}

function requestSignal(timeoutMs: number): AbortSignal | undefined {
  return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(timeoutMs)
    : undefined
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') return '连接 GitHub 仓库超时'
    return error.message
  }
  return String(error)
}

function pickReleaseInstaller(assets: unknown): {
  downloadUrl: string | null
  downloadFileName: string | null
  downloadSha256: string | null
} {
  if (!Array.isArray(assets)) return { downloadUrl: null, downloadFileName: null, downloadSha256: null }
  const installer = assets.find((asset) => {
    if (!asset || typeof asset !== 'object') return false
    const item = asset as Record<string, unknown>
    return (
      typeof item.name === 'string' &&
      /\.(exe|msi)$/i.test(item.name) &&
      typeof item.browser_download_url === 'string'
    )
  }) as Record<string, unknown> | undefined
  if (!installer) return { downloadUrl: null, downloadFileName: null, downloadSha256: null }
  const digest = typeof installer.digest === 'string' ? installer.digest : ''
  const shaMatch = /^sha256:([a-fA-F0-9]{64})$/.exec(digest)
  return {
    downloadUrl: String(installer.browser_download_url),
    downloadFileName: String(installer.name),
    downloadSha256: shaMatch ? shaMatch[1].toLowerCase() : null,
  }
}

/** 检查 GitHub 仓库最新 Release；仓库尚无 Release 时回退读取 main 分支 package.json 版本。 */
export async function checkForUpdates(options: UpdateCheckOptions): Promise<UpdateCheckResult> {
  const current = normalizeVersion(options.currentVersion) ?? options.currentVersion.trim()
  const repositoryUrl = options.repoOwner || options.repoName
    ? `https://github.com/${options.repoOwner ?? UPDATE_REPO_OWNER}/${options.repoName ?? UPDATE_REPO_NAME}`
    : UPDATE_REPOSITORY_URL
  const apiBase = options.repoOwner || options.repoName
    ? `https://api.github.com/repos/${options.repoOwner ?? UPDATE_REPO_OWNER}/${options.repoName ?? UPDATE_REPO_NAME}`
    : UPDATE_API_BASE
  const branch = options.branch ?? UPDATE_REPO_BRANCH
  const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const base = emptyResult(current, repositoryUrl)

  try {
    const releaseRes = await fetchImpl(`${apiBase}/releases/latest`, {
      headers: githubHeaders(),
      signal: requestSignal(timeoutMs),
    })

    if (releaseRes.ok) {
      const release = (await releaseRes.json()) as Record<string, unknown>
      const tag = typeof release.tag_name === 'string'
        ? release.tag_name
        : typeof release.name === 'string'
          ? release.name
          : ''
      const latest = normalizeVersion(tag)
      if (!latest) {
        return { ...base, error: 'GitHub Release 版本号格式无法识别' }
      }
      const installer = pickReleaseInstaller(release.assets)
      const htmlUrl = typeof release.html_url === 'string' && release.html_url.startsWith('https://github.com/')
        ? release.html_url
        : `${repositoryUrl}/releases`
      return {
        ...base,
        ok: true,
        latestVersion: latest,
        hasUpdate: isVersionNewer(latest, current),
        source: 'release',
        releaseName: typeof release.name === 'string' ? release.name : tag,
        notes: typeof release.body === 'string' ? release.body : null,
        publishedAt: typeof release.published_at === 'string' ? release.published_at : null,
        releaseUrl: htmlUrl,
        ...installer,
        checkedAt: Date.now(),
      }
    }

    if (releaseRes.status !== 404) {
      return { ...base, error: `GitHub Releases 接口返回 HTTP ${releaseRes.status}` }
    }

    // 尚未发布 Release：读取 main 分支 package.json 的版本号作为检测依据
    const pkgRes = await fetchImpl(`${apiBase}/contents/package.json?ref=${encodeURIComponent(branch)}`, {
      headers: githubHeaders(),
      signal: requestSignal(timeoutMs),
    })
    if (!pkgRes.ok) {
      return { ...base, error: `仓库暂未发布 Release，且无法读取 main 分支版本（HTTP ${pkgRes.status}）` }
    }
    const pkgPayload = (await pkgRes.json()) as { content?: unknown; encoding?: unknown }
    if (typeof pkgPayload.content !== 'string' || pkgPayload.content.length === 0) {
      return { ...base, error: '仓库 package.json 响应格式异常' }
    }
    const raw = pkgPayload.encoding === 'base64'
      ? Buffer.from(pkgPayload.content.replace(/\s+/g, ''), 'base64').toString('utf8')
      : pkgPayload.content
    const pkg = JSON.parse(raw) as { version?: unknown }
    const latest = typeof pkg.version === 'string' ? normalizeVersion(pkg.version) : null
    if (!latest) {
      return { ...base, error: '仓库 package.json 中的版本号格式无法识别' }
    }
    return {
      ...base,
      ok: true,
      latestVersion: latest,
      hasUpdate: isVersionNewer(latest, current),
      source: 'repository',
      notes: '仓库暂未发布 Release，版本号读取自 main 分支 package.json。',
      checkedAt: Date.now(),
    }
  } catch (error) {
    return { ...base, error: `无法连接 GitHub 仓库：${errorMessage(error)}` }
  }
}

export function normalizeDownloadUrl(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl)
    if (url.protocol !== 'https:') return null
    if (url.username || url.password) return null
    if (!ALLOWED_DOWNLOAD_HOSTS.has(url.hostname.toLowerCase())) return null
    if (!/\.(exe|msi)$/i.test(url.pathname)) return null
    return url.toString()
  } catch {
    return null
  }
}

export function resolveDownloadTarget(targetDir: string, fileName: string): string | null {
  const baseName = path.basename(fileName)
  if (baseName !== fileName || baseName === '.' || baseName === '..') return null
  if (!/^[A-Za-z0-9._-]+\.(exe|msi)$/i.test(baseName)) return null
  const resolvedDir = path.resolve(targetDir)
  const resolvedFile = path.resolve(resolvedDir, baseName)
  if (!resolvedFile.startsWith(resolvedDir + path.sep)) return null
  return resolvedFile
}

export function isSafeDownloadedUpdatePath(filePath: string, targetDir: string): boolean {
  const baseName = path.basename(filePath)
  const expected = resolveDownloadTarget(targetDir, baseName)
  if (!expected) return false
  return path.resolve(filePath) === expected
}

/** 下载 Release 安装包到受控目录，校验大小与可选 SHA256，失败时清理临时文件。 */
export async function downloadUpdateAsset(options: DownloadUpdateOptions): Promise<UpdateDownloadResult> {
  const { request, targetDir } = options
  const version = normalizeVersion(request.version)
  if (!version) return { ok: false, error: '更新版本号不合法' }
  const url = normalizeDownloadUrl(request.url)
  if (!url) return { ok: false, error: '更新包下载地址不合法，仅允许 GitHub 仓库的 HTTPS 安装包' }

  const parsedName = path.basename(new URL(url).pathname)
  const fileName = request.fileName ?? parsedName
  const targetPath = resolveDownloadTarget(targetDir, fileName)
  if (!targetPath) return { ok: false, error: '更新包文件名不合法' }

  const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
  const timeoutMs = options.timeoutMs ?? DOWNLOAD_TIMEOUT_MS
  const tempPath = `${targetPath}.part`

  try {
    fs.mkdirSync(targetDir, { recursive: true })
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': 'Mail-Agent' },
      redirect: 'follow',
      signal: requestSignal(timeoutMs),
    })
    if (!res.ok || !res.body) {
      return { ok: false, error: `下载更新包失败（HTTP ${res.status}）` }
    }
    if (res.url && !normalizeDownloadUrl(res.url)) {
      return { ok: false, error: '更新包重定向地址不在允许的 GitHub 域名内' }
    }
    const contentLength = Number(res.headers.get('content-length') ?? '0')
    if (Number.isFinite(contentLength) && contentLength > MAX_DOWNLOAD_BYTES) {
      return { ok: false, error: '更新包超过允许的最大大小' }
    }

    const hash = crypto.createHash('sha256')
    let bytes = 0
    const meter = new Transform({
      transform(chunk, _encoding, callback) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
        bytes += buffer.length
        if (bytes > MAX_DOWNLOAD_BYTES) {
          callback(new Error('更新包超过允许的最大大小'))
          return
        }
        hash.update(buffer)
        callback(null, buffer)
      },
    })
    await pipeline(
      Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]),
      meter,
      fs.createWriteStream(tempPath),
    )

    const sha256 = hash.digest('hex')
    const expected = request.sha256?.trim().toLowerCase() ?? ''
    if (expected && expected !== sha256) {
      fs.rmSync(tempPath, { force: true })
      return { ok: false, error: '更新包 SHA256 校验失败，已丢弃下载文件' }
    }
    fs.renameSync(tempPath, targetPath)
    return { ok: true, version, filePath: targetPath, bytes, sha256 }
  } catch (error) {
    fs.rmSync(tempPath, { force: true })
    return { ok: false, error: `下载更新包失败：${errorMessage(error)}` }
  }
}
