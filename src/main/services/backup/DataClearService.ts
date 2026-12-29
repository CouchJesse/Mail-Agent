import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { z } from 'zod'
import { DB_FILE_NAME } from '../../../shared/app'
import { rebuildSearchIndexes } from '../../db/ftsMaintenance'
import { AttachmentExtractService } from '../ai/attachmentExtract'
import { CREDENTIAL_CLEAR_NOTICE, stripAllCredentials } from '../security/credentialCleanup'

export const DATA_CLEAR_MARKER = 'data-clear-pending.json'
const DATA_CLEAR_FORMAT = 'mail-agent-data-clear'
const DATA_CLEAR_VERSION = 1

const dataClearMarkerSchema = z
  .object({
    format: z.literal(DATA_CLEAR_FORMAT),
    formatVersion: z.literal(DATA_CLEAR_VERSION),
    requestedAt: z.string().datetime(),
  })
  .strict()

type DataClearMarker = z.infer<typeof dataClearMarkerSchema>

export interface DataClearServiceOptions {
  userDataDir: string
  now?: () => number
  extractor?: AttachmentExtractService
}

export interface ClearCredentialsResult {
  secretsCleared: number
  accountsMarked: number
  aiProvidersMarked: number
}

export interface PendingDataClearResult {
  cleared: boolean
}

function markerPath(userDataDir: string): string {
  return path.join(userDataDir, DATA_CLEAR_MARKER)
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath)
    return true
  } catch {
    return false
  }
}

async function writeMarkerAtomically(userDataDir: string, marker: DataClearMarker): Promise<void> {
  const target = markerPath(userDataDir)
  const temp = `${target}.${randomUUID()}.tmp`
  await fs.writeFile(temp, `${JSON.stringify(marker, null, 2)}\n`, 'utf8')
  try {
    await fs.rename(temp, target)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'EEXIST' || code === 'EPERM') {
      await fs.rm(target, { force: true })
      await fs.rename(temp, target)
    } else {
      await fs.rm(temp, { force: true })
      throw error
    }
  }
}

async function readMarker(userDataDir: string): Promise<DataClearMarker | null> {
  const target = markerPath(userDataDir)
  if (!(await exists(target))) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(await fs.readFile(target, 'utf8'))
  } catch {
    throw new Error('全部数据清除标记损坏，应用已停止以保护本地数据')
  }
  const result = dataClearMarkerSchema.safeParse(parsed)
  if (!result.success) throw new Error('全部数据清除标记格式无效，应用已停止以保护本地数据')
  return result.data
}

function shouldRemoveUserDataEntry(name: string): boolean {
  if (name === DB_FILE_NAME || name.startsWith(`${DB_FILE_NAME}.`)) return true
  if (name === 'logs' || name === 'updates' || name === 'restore-pending' || name === 'restore-pending.json') return true
  if (name === 'attachment-staging' || name.startsWith('attachment-staging.')) return true
  if (name.startsWith('backup-tmp-') || name.startsWith('restore-temp-')) return true
  return false
}

/**
 * 在应用启动、数据库尚未打开时执行。任何目录清理失败都会保留清除标记并在下次启动重试。
 * 不删除用户主动保存到其他目录的备份 ZIP，也不删除 Electron/Chromium 自身的缓存目录。
 */
export async function applyPendingDataClear(userDataDir: string): Promise<PendingDataClearResult> {
  const marker = await readMarker(userDataDir)
  if (!marker) return { cleared: false }
  let entries: import('node:fs').Dirent<string>[]
  try {
    entries = await fs.readdir(userDataDir, { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      await fs.rm(markerPath(userDataDir), { force: true }).catch(() => undefined)
      return { cleared: true }
    }
    throw error
  }
  for (const entry of entries) {
    if (!shouldRemoveUserDataEntry(entry.name)) continue
    await fs.rm(path.join(userDataDir, entry.name), { recursive: true, force: true })
  }
  await fs.rm(markerPath(userDataDir), { force: true })
  return { cleared: true }
}

export async function hasPendingDataClear(userDataDir: string): Promise<boolean> {
  return exists(markerPath(userDataDir))
}

export class DataClearService {
  private readonly now: () => number
  private readonly extractor: AttachmentExtractService

  constructor(
    private readonly db: Database.Database,
    private readonly options: DataClearServiceOptions,
  ) {
    this.now = options.now ?? Date.now
    this.extractor = options.extractor ?? new AttachmentExtractService(db, { now: this.now })
  }

  clearAttachmentCache(): number {
    return this.withSecureDelete(() => {
      const cleared = this.extractor.clearAttachmentTextCache()
      rebuildSearchIndexes(this.db)
      return cleared
    })
  }

  clearAllCredentials(): ClearCredentialsResult {
    return this.withSecureDelete(() =>
      stripAllCredentials(this.db, { now: this.now(), notice: CREDENTIAL_CLEAR_NOTICE }),
    )
  }

  private withSecureDelete<T>(action: () => T): T {
    const previousSecureDelete = Number(this.db.pragma('secure_delete', { simple: true })) === 1
    this.db.pragma('secure_delete = ON')
    try {
      const result = action()
      this.db.pragma('wal_checkpoint(TRUNCATE)')
      return result
    } finally {
      this.db.pragma(`secure_delete = ${previousSecureDelete ? 'ON' : 'OFF'}`)
    }
  }

  async stageClearAll(): Promise<{ restartRequired: true }> {
    await fs.mkdir(this.options.userDataDir, { recursive: true })
    await writeMarkerAtomically(this.options.userDataDir, {
      format: DATA_CLEAR_FORMAT,
      formatVersion: DATA_CLEAR_VERSION,
      requestedAt: new Date(this.now()).toISOString(),
    })
    return { restartRequired: true }
  }
}
