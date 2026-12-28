/** 更新检测与下载所关联的 GitHub 仓库（单一事实来源）。 */
export const UPDATE_REPO_OWNER = 'CouchJesse'
export const UPDATE_REPO_NAME = 'Mail-Agent'
export const UPDATE_REPO_BRANCH = 'main'
export const UPDATE_REPOSITORY_URL = `https://github.com/${UPDATE_REPO_OWNER}/${UPDATE_REPO_NAME}`
export const UPDATE_RELEASES_URL = `${UPDATE_REPOSITORY_URL}/releases`
export const UPDATE_API_BASE = `https://api.github.com/repos/${UPDATE_REPO_OWNER}/${UPDATE_REPO_NAME}`

export type UpdateSource = 'release' | 'repository'

export interface UpdateCheckResult {
  ok: boolean
  currentVersion: string
  latestVersion: string | null
  hasUpdate: boolean
  source: UpdateSource | null
  releaseName: string | null
  notes: string | null
  publishedAt: string | null
  releaseUrl: string
  downloadUrl: string | null
  downloadFileName: string | null
  downloadSha256: string | null
  repositoryUrl: string
  checkedAt: number
  error?: string
}

export interface UpdateDownloadRequest {
  version: string
  url: string
  sha256?: string | null
  fileName?: string | null
}

export interface UpdateDownloadResult {
  ok: boolean
  version?: string
  filePath?: string
  bytes?: number
  sha256?: string
  error?: string
}
