import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import Database from 'better-sqlite3'
import * as yauzl from 'yauzl'
import * as yazl from 'yazl'
import { z } from 'zod'
import { DB_FILE_NAME } from '../../../shared/app'
import {
  BACKUP_DATABASE_ENTRY,
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  BACKUP_MANIFEST_ENTRY,
  BACKUP_STAGING_DIR,
  BACKUP_STAGING_PREFIX,
  type BackupCountsDto,
  type BackupSummaryDto,
} from '../../../shared/backupContracts'
import type { IpcErrorCode } from '../../../shared/ipcContracts'
import { migrations } from '../../db/migrations'

export const CURRENT_SCHEMA_VERSION = migrations.reduce((max, migration) => Math.max(max, migration.version), 0)
export const BACKUP_SUMMARY_MAX_ENTRIES = 50_000
export const BACKUP_MAX_UNCOMPRESSED_BYTES = 8 * 1024 * 1024 * 1024
export const BACKUP_MANIFEST_MAX_BYTES = 1024 * 1024
export const RESTORE_PENDING_DIR = 'restore-pending'
export const RESTORE_PENDING_MARKER = 'restore-pending.json'
const RESTORE_MARKER_FORMAT = 'mail-agent-restore'
const RESTORE_MARKER_VERSION = 1
const STAGED_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const RESTORE_NOTICE = '从备份恢复后需重新输入账号凭据或重新授权'

export class BackupServiceError extends Error {
  constructor(
    public readonly code: IpcErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'BackupServiceError'
  }
}

const backupCountsSchema = z
  .object({
    accounts: z.number().int().nonnegative(),
    messages: z.number().int().nonnegative(),
    rules: z.number().int().nonnegative(),
    contacts: z.number().int().nonnegative(),
    calendarEvents: z.number().int().nonnegative(),
    todos: z.number().int().nonnegative(),
    aiProviders: z.number().int().nonnegative(),
    stagedAttachments: z.number().int().nonnegative(),
  })
  .strict()

const backupSummarySchema = z
  .object({
    format: z.literal(BACKUP_FORMAT),
    formatVersion: z.literal(BACKUP_FORMAT_VERSION),
    appVersion: z.string().min(1).max(64),
    schemaVersion: z.number().int().nonnegative(),
    createdAt: z.string().datetime(),
    counts: backupCountsSchema,
    fileCount: z.number().int().nonnegative(),
    totalBytes: z.number().int().nonnegative(),
  })
  .strict()

const backupFileSchema = z
  .object({
    path: z.string().min(1).max(1024),
    size: z.number().int().nonnegative(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict()

const backupManifestSchema = backupSummarySchema
  .extend({
    files: z.array(backupFileSchema).min(1).max(BACKUP_SUMMARY_MAX_ENTRIES),
  })
  .strict()

const restoreMarkerSchema = z
  .object({
    format: z.literal(RESTORE_MARKER_FORMAT),
    formatVersion: z.literal(RESTORE_MARKER_VERSION),
    stagedAt: z.string().datetime(),
    summary: backupSummarySchema,
  })
  .strict()

type BackupManifest = z.infer<typeof backupManifestSchema>
type BackupFileRecord = z.infer<typeof backupFileSchema>
type RestoreMarker = z.infer<typeof restoreMarkerSchema>

interface StagingSnapshotFile extends BackupFileRecord {
  absolutePath: string
}

interface SnapshotInfo {
  schemaVersion: number
  counts: Omit<BackupCountsDto, 'stagedAttachments'>
  requiredStagedIds: Set<string>
}

export interface BackupServiceOptions {
  userDataDir: string
  appVersion: string
  attachmentStagingDir?: string
  now?: () => number
}

export interface PendingRestoreSummary {
  applied: boolean
  summary?: BackupSummaryDto
}

export function defaultBackupFileName(nowMs = Date.now()): string {
  const date = new Date(nowMs)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `mailagent_backup_${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}.zip`
}

function isAllowedDataPath(entryPath: string): boolean {
  if (entryPath === BACKUP_DATABASE_ENTRY) return true
  if (!entryPath.startsWith(BACKUP_STAGING_PREFIX)) return false
  const stagedId = entryPath.slice(BACKUP_STAGING_PREFIX.length)
  return STAGED_ID_PATTERN.test(stagedId)
}

function isAllowedArchiveEntry(entryPath: string): boolean {
  return entryPath === BACKUP_MANIFEST_ENTRY || isAllowedDataPath(entryPath)
}

function countsWithoutStaged(counts: BackupCountsDto): Omit<BackupCountsDto, 'stagedAttachments'> {
  return {
    accounts: counts.accounts,
    messages: counts.messages,
    rules: counts.rules,
    contacts: counts.contacts,
    calendarEvents: counts.calendarEvents,
    todos: counts.todos,
    aiProviders: counts.aiProviders,
  }
}

function summaryFromManifest(manifest: BackupManifest): BackupSummaryDto {
  const { files: _files, ...summary } = manifest
  return summary
}

function validateManifestShape(manifest: BackupManifest): void {
  if (manifest.schemaVersion > CURRENT_SCHEMA_VERSION) {
    throw new BackupServiceError('VALIDATION_ERROR', '备份来自更新版本的应用，当前版本无法恢复该备份')
  }
  if (manifest.files.length > BACKUP_SUMMARY_MAX_ENTRIES) {
    throw new BackupServiceError('VALIDATION_ERROR', '备份文件数量超过安全上限')
  }
  if (manifest.fileCount !== manifest.files.length) {
    throw new BackupServiceError('VALIDATION_ERROR', '备份清单文件数量不一致')
  }
  const paths = new Set<string>()
  let totalBytes = 0
  let databaseCount = 0
  let stagedCount = 0
  for (const file of manifest.files) {
    if (!isAllowedDataPath(file.path)) {
      throw new BackupServiceError('VALIDATION_ERROR', '备份清单包含不允许的路径')
    }
    if (paths.has(file.path)) {
      throw new BackupServiceError('VALIDATION_ERROR', '备份清单包含重复路径')
    }
    paths.add(file.path)
    totalBytes += file.size
    if (file.path === BACKUP_DATABASE_ENTRY) databaseCount += 1
    if (file.path.startsWith(BACKUP_STAGING_PREFIX)) stagedCount += 1
  }
  if (databaseCount !== 1) {
    throw new BackupServiceError('VALIDATION_ERROR', '备份清单缺少数据库快照')
  }
  if (manifest.counts.stagedAttachments !== stagedCount) {
    throw new BackupServiceError('VALIDATION_ERROR', '备份清单中的草稿附件计数不一致')
  }
  if (totalBytes !== manifest.totalBytes) {
    throw new BackupServiceError('VALIDATION_ERROR', '备份清单大小汇总不一致')
  }
  if (totalBytes > BACKUP_MAX_UNCOMPRESSED_BYTES) {
    throw new BackupServiceError('INPUT_TOO_LARGE', '备份解压后体积超过安全上限，已拒绝恢复')
  }
}

function isEncryptedEntry(entry: yauzl.Entry): boolean {
  try {
    return entry.isEncrypted()
  } catch {
    return true
  }
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath)
    return true
  } catch {
    return false
  }
}

async function hashFile(filePath: string): Promise<{ size: number; sha256: string }> {
  const hash = createHash('sha256')
  let size = 0
  for await (const chunk of createReadStream(filePath)) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    hash.update(buffer)
  }
  return { size, sha256: hash.digest('hex') }
}

async function readLimited(stream: Readable, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buffer.length
    if (total > maxBytes) {
      stream.destroy()
      throw new BackupServiceError('INPUT_TOO_LARGE', '备份清单超过安全大小限制')
    }
    chunks.push(buffer)
  }
  return Buffer.concat(chunks)
}

async function copyReadableWithHash(
  source: Readable,
  target: string,
  expected?: { size: number; sha256?: string },
): Promise<{ size: number; sha256: string }> {
  const hash = createHash('sha256')
  let size = 0
  const handle = await fs.open(target, 'wx')
  try {
    for await (const chunk of source) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buffer.length
      if (expected && size > expected.size) {
        source.destroy()
        throw new BackupServiceError('VALIDATION_ERROR', '备份条目展开后大小超出清单声明')
      }
      hash.update(buffer)
      let offset = 0
      while (offset < buffer.length) {
        const { bytesWritten } = await handle.write(buffer, offset, buffer.length - offset, null)
        if (bytesWritten <= 0) throw new Error('写入备份文件失败')
        offset += bytesWritten
      }
    }
  } finally {
    await handle.close()
  }
  const digest = hash.digest('hex')
  if (expected) {
    if (size !== expected.size) {
      throw new BackupServiceError('VALIDATION_ERROR', '备份条目大小与清单不一致')
    }
    if (expected.sha256 && digest !== expected.sha256) {
      throw new BackupServiceError('VALIDATION_ERROR', '备份文件完整性校验失败，文件可能已损坏或被替换')
    }
  }
  return { size, sha256: digest }
}

async function readJsonFile<T>(filePath: string, schema: z.ZodType<T>, maxBytes: number, errorMessage: string): Promise<T> {
  const raw = await fs.readFile(filePath)
  if (raw.length > maxBytes) throw new BackupServiceError('INPUT_TOO_LARGE', errorMessage)
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.toString('utf8'))
  } catch {
    throw new BackupServiceError('VALIDATION_ERROR', errorMessage)
  }
  const result = schema.safeParse(parsed)
  if (!result.success) throw new BackupServiceError('VALIDATION_ERROR', errorMessage)
  return result.data
}

async function writeJsonAtomic(filePath: string, value: unknown): Promise<void> {
  const tempPath = `${filePath}.${randomUUID()}.tmp`
  await fs.writeFile(tempPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  try {
    await fs.rename(tempPath, filePath)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'EEXIST' || code === 'EPERM') {
      await fs.rm(filePath, { force: true })
      await fs.rename(tempPath, filePath)
    } else {
      await fs.rm(tempPath, { force: true })
      throw error
    }
  }
}

function resolvePendingDir(userDataDir: string): string {
  return path.join(userDataDir, RESTORE_PENDING_DIR)
}

function resolvePendingMarker(userDataDir: string): string {
  return path.join(userDataDir, RESTORE_PENDING_MARKER)
}

function resolveStagingDir(userDataDir: string): string {
  return path.join(userDataDir, BACKUP_STAGING_DIR)
}

async function validateSanitizedDatabase(
  databasePath: string,
  expectedSchemaVersion: number,
  expectedCounts?: Omit<BackupCountsDto, 'stagedAttachments'>,
): Promise<void> {
  let database: Database.Database | undefined
  try {
    database = new Database(databasePath, { readonly: true, fileMustExist: true })
    const integrity = database.pragma('integrity_check', { simple: true })
    if (integrity !== 'ok') {
      throw new BackupServiceError('VALIDATION_ERROR', '备份数据库完整性校验失败')
    }
    const hasMigrations = Boolean(
      database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get(),
    )
    if (!hasMigrations) throw new BackupServiceError('VALIDATION_ERROR', '备份数据库缺少迁移记录')
    const schemaVersion = Number(
      (database.prepare('SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations').get() as { version: number })
        .version,
    )
    if (schemaVersion !== expectedSchemaVersion) {
      throw new BackupServiceError('VALIDATION_ERROR', '备份数据库版本与清单不一致')
    }
    if (schemaVersion > CURRENT_SCHEMA_VERSION) {
      throw new BackupServiceError('VALIDATION_ERROR', '备份数据库版本高于当前应用，无法安全恢复')
    }
    const secretCount = Number(
      (database.prepare('SELECT COUNT(*) AS c FROM secrets').get() as { c: number }).c,
    )
    if (secretCount > 0) {
      throw new BackupServiceError('VALIDATION_ERROR', '备份包含本地凭据数据，已拒绝恢复')
    }
    const accountRefs = Number(
      (
        database.prepare('SELECT COUNT(*) AS c FROM accounts WHERE secret_ref IS NOT NULL').get() as {
          c: number
        }
      ).c,
    )
    if (accountRefs > 0) {
      throw new BackupServiceError('VALIDATION_ERROR', '备份包含账号凭据引用，已拒绝恢复')
    }
    const hasProviders = Boolean(
      database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ai_providers'").get(),
    )
    if (hasProviders) {
      const providerRefs = Number(
        (
          database.prepare('SELECT COUNT(*) AS c FROM ai_providers WHERE secret_ref IS NOT NULL').get() as {
            c: number
          }
        ).c,
      )
      if (providerRefs > 0) {
        throw new BackupServiceError('VALIDATION_ERROR', '备份包含 AI 服务凭据引用，已拒绝恢复')
      }
    }
    if (expectedCounts) {
      const currentCounts = await readDatabaseCounts(database)
      if (JSON.stringify(currentCounts) !== JSON.stringify(expectedCounts)) {
        throw new BackupServiceError('VALIDATION_ERROR', '备份数据库记录数与清单不一致')
      }
    }
  } catch (error) {
    if (error instanceof BackupServiceError) throw error
    throw new BackupServiceError(
      'VALIDATION_ERROR',
      `备份数据库无法读取：${error instanceof Error ? error.message : String(error)}`,
    )
  } finally {
    database?.close()
  }
}

async function readDatabaseCounts(
  database: Database.Database,
): Promise<Omit<BackupCountsDto, 'stagedAttachments'>> {
  const count = (table: string): number => {
    const exists = database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)
    if (!exists) return 0
    return Number((database.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c)
  }
  return {
    accounts: count('accounts'),
    messages: count('messages'),
    rules: count('rules'),
    contacts: count('contacts'),
    calendarEvents: count('calendar_events'),
    todos: count('todos'),
    aiProviders: count('ai_providers'),
  }
}

function collectRequiredStagedIds(database: Database.Database): Set<string> {
  const result = new Set<string>()
  const rows = database
    .prepare("SELECT draft_json FROM outbox WHERE state <> 'sent'")
    .all() as Array<{ draft_json: string }>
  for (const row of rows) {
    let parsed: unknown
    try {
      parsed = JSON.parse(row.draft_json)
    } catch {
      continue
    }
    if (!parsed || typeof parsed !== 'object') continue
    const attachments = (parsed as { attachments?: unknown }).attachments
    if (!Array.isArray(attachments)) continue
    for (const attachment of attachments) {
      if (!attachment || typeof attachment !== 'object') continue
      const stagedId = (attachment as { stagedId?: unknown }).stagedId
      if (typeof stagedId === 'string' && STAGED_ID_PATTERN.test(stagedId)) result.add(stagedId)
    }
  }
  return result
}

export class BackupService {
  private readonly now: () => number
  private readonly stagingDir: string

  constructor(
    private readonly db: Database.Database,
    private readonly options: BackupServiceOptions,
  ) {
    this.now = options.now ?? Date.now
    this.stagingDir = options.attachmentStagingDir ?? path.join(options.userDataDir, BACKUP_STAGING_DIR)
  }

  defaultFileName(): string {
    return defaultBackupFileName(this.now())
  }

  private async sanitizeSnapshot(snapshotPath: string): Promise<SnapshotInfo> {
    let snapshot: Database.Database | undefined
    try {
      snapshot = new Database(snapshotPath)
      snapshot.pragma('busy_timeout = 5000')
      snapshot.pragma('secure_delete = ON')
      const now = this.now()
      snapshot
        .transaction(() => {
          snapshot!.prepare('DELETE FROM secrets').run()
          snapshot!
            .prepare(
              `UPDATE accounts
               SET secret_ref = NULL, status = 'offline', last_error = ?, syncing_progress = NULL, updated_at = ?`,
            )
            .run(RESTORE_NOTICE, now)
          snapshot!
            .prepare(
              `UPDATE ai_providers
               SET secret_ref = NULL, key_last4 = NULL, verified = 0, last_test_at = NULL,
                   last_test_result = NULL, updated_at = ?`,
            )
            .run(now)
        })()
      snapshot.exec('VACUUM')
      snapshot.pragma('journal_mode = DELETE')
      const integrity = snapshot.pragma('integrity_check', { simple: true })
      if (integrity !== 'ok') throw new Error('数据库备份完整性校验失败')
      const schemaVersion = Number(
        (
          snapshot.prepare('SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations').get() as {
            version: number
          }
        ).version,
      )
      if (schemaVersion > CURRENT_SCHEMA_VERSION) throw new Error('当前数据库版本高于应用已知迁移版本')
      const secretCount = Number((snapshot.prepare('SELECT COUNT(*) AS c FROM secrets').get() as { c: number }).c)
      const accountRefs = Number(
        (
          snapshot.prepare('SELECT COUNT(*) AS c FROM accounts WHERE secret_ref IS NOT NULL').get() as {
            c: number
          }
        ).c,
      )
      const providerRefs = Number(
        (
          snapshot.prepare('SELECT COUNT(*) AS c FROM ai_providers WHERE secret_ref IS NOT NULL').get() as {
            c: number
          }
        ).c,
      )
      if (secretCount > 0 || accountRefs > 0 || providerRefs > 0) {
        throw new Error('备份中的凭据清理未完成')
      }
      return {
        schemaVersion,
        counts: await readDatabaseCounts(snapshot),
        requiredStagedIds: collectRequiredStagedIds(snapshot),
      }
    } finally {
      snapshot?.close()
    }
  }

  private async snapshotStagingFiles(
    tempDir: string,
    requiredStagedIds: Set<string>,
  ): Promise<StagingSnapshotFile[]> {
    const sourceFiles = new Map<string, string>()
    let sourceNames: string[]
    try {
      sourceNames = await fs.readdir(this.stagingDir)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      sourceNames = []
    }
    for (const name of sourceNames) {
      if (!STAGED_ID_PATTERN.test(name)) continue
      const sourcePath = path.join(this.stagingDir, name)
      const stat = await fs.lstat(sourcePath)
      if (!stat.isFile()) continue
      sourceFiles.set(name, sourcePath)
    }
    const missing = [...requiredStagedIds].filter((stagedId) => !sourceFiles.has(stagedId))
    if (missing.length > 0) {
      throw new BackupServiceError('CONFLICT', '备份期间草稿附件发生变化，请稍后重试')
    }

    const snapshotRoot = path.join(tempDir, BACKUP_STAGING_DIR)
    await fs.mkdir(snapshotRoot, { recursive: true })
    const files: StagingSnapshotFile[] = []
    for (const stagedId of [...sourceFiles.keys()].sort()) {
      const target = path.join(snapshotRoot, stagedId)
      const source = createReadStream(sourceFiles.get(stagedId)!)
      const hash = createHash('sha256')
      let size = 0
      const handle = await fs.open(target, 'wx')
      try {
        for await (const chunk of source) {
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
          size += buffer.length
          hash.update(buffer)
          let offset = 0
          while (offset < buffer.length) {
            const { bytesWritten } = await handle.write(buffer, offset, buffer.length - offset, null)
            if (bytesWritten <= 0) throw new Error('写入草稿附件备份失败')
            offset += bytesWritten
          }
        }
      } catch (error) {
        await fs.rm(target, { force: true }).catch(() => undefined)
        const code = (error as NodeJS.ErrnoException).code
        if (code === 'ENOENT') {
          throw new BackupServiceError('CONFLICT', '备份期间草稿附件发生变化，请稍后重试')
        }
        throw error
      } finally {
        source.destroy()
        await handle.close()
      }
      files.push({
        path: `${BACKUP_STAGING_PREFIX}${stagedId}`,
        size,
        sha256: hash.digest('hex'),
        absolutePath: target,
      })
    }
    return files
  }

  async createBackup(destinationPath: string): Promise<BackupSummaryDto> {
    const target = path.resolve(destinationPath)
    await fs.mkdir(this.options.userDataDir, { recursive: true })
    await fs.mkdir(path.dirname(target), { recursive: true })
    const tempDir = await fs.mkdtemp(path.join(this.options.userDataDir, 'backup-tmp-'))
    const snapshotPath = path.join(tempDir, BACKUP_DATABASE_ENTRY)
    const tempZip = `${target}.${randomUUID()}.tmp`
    try {
      await this.db.backup(snapshotPath)
      const snapshotInfo = await this.sanitizeSnapshot(snapshotPath)
      const stagingFiles = await this.snapshotStagingFiles(tempDir, snapshotInfo.requiredStagedIds)
      const databaseFile = await hashFile(snapshotPath)
      const files: BackupFileRecord[] = [
        { path: BACKUP_DATABASE_ENTRY, size: databaseFile.size, sha256: databaseFile.sha256 },
        ...stagingFiles.map(({ path: entryPath, size, sha256 }) => ({ path: entryPath, size, sha256 })),
      ]
      const totalBytes = files.reduce((sum, file) => sum + file.size, 0)
      if (files.length > BACKUP_SUMMARY_MAX_ENTRIES) {
        throw new BackupServiceError('INPUT_TOO_LARGE', '备份文件数量超过安全上限')
      }
      if (totalBytes > BACKUP_MAX_UNCOMPRESSED_BYTES) {
        throw new BackupServiceError('INPUT_TOO_LARGE', '备份内容超过安全大小上限')
      }
      const manifest: BackupManifest = {
        format: BACKUP_FORMAT,
        formatVersion: BACKUP_FORMAT_VERSION,
        appVersion: this.options.appVersion,
        schemaVersion: snapshotInfo.schemaVersion,
        createdAt: new Date(this.now()).toISOString(),
        counts: { ...snapshotInfo.counts, stagedAttachments: stagingFiles.length },
        fileCount: files.length,
        totalBytes,
        files,
      }
      validateManifestShape(manifest)

      const zipfile = new yazl.ZipFile()
      const modifiedAt = new Date(this.now())
      zipfile.addFile(snapshotPath, BACKUP_DATABASE_ENTRY, { mtime: modifiedAt, compress: true })
      for (const staged of stagingFiles) {
        zipfile.addFile(staged.absolutePath, staged.path, { mtime: modifiedAt, compress: true })
      }
      zipfile.addBuffer(Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8'), BACKUP_MANIFEST_ENTRY, {
        mtime: modifiedAt,
        compress: true,
      })
      zipfile.end()
      await pipeline(zipfile.outputStream as unknown as Readable, createWriteStream(tempZip))
      try {
        await fs.rename(tempZip, target)
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code === 'EEXIST' || code === 'EPERM') {
          await fs.rm(target, { force: true })
          await fs.rename(tempZip, target)
        } else {
          throw error
        }
      }
      return summaryFromManifest(manifest)
    } catch (error) {
      await fs.rm(tempZip, { force: true }).catch(() => undefined)
      throw error
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  private async readArchiveInfo(
    backupPath: string,
  ): Promise<{ manifest: BackupManifest; entrySizes: Map<string, number> }> {
    let zipfile: yauzl.ZipFile | undefined
    try {
      zipfile = await yauzl.openPromise(backupPath, {
        lazyEntries: true,
        autoClose: false,
        decodeStrings: true,
        validateEntrySizes: true,
        strictFileNames: true,
      })
      if (zipfile.entryCount > BACKUP_SUMMARY_MAX_ENTRIES + 1) {
        throw new BackupServiceError('INPUT_TOO_LARGE', '备份归档包含过多条目')
      }
      const seen = new Set<string>()
      const entrySizes = new Map<string, number>()
      let manifestText: string | null = null
      for await (const entry of zipfile.eachEntry()) {
        if (!isAllowedArchiveEntry(entry.fileName)) {
          throw new BackupServiceError('VALIDATION_ERROR', '备份归档包含不允许的路径')
        }
        if (seen.has(entry.fileName)) {
          throw new BackupServiceError('VALIDATION_ERROR', '备份归档包含重复条目')
        }
        if (isEncryptedEntry(entry)) {
          throw new BackupServiceError('VALIDATION_ERROR', '不支持加密的备份归档')
        }
        if (!Number.isSafeInteger(entry.uncompressedSize) || entry.uncompressedSize < 0) {
          throw new BackupServiceError('VALIDATION_ERROR', '备份条目大小非法')
        }
        seen.add(entry.fileName)
        entrySizes.set(entry.fileName, entry.uncompressedSize)
        if (entry.fileName === BACKUP_MANIFEST_ENTRY) {
          if (entry.uncompressedSize > BACKUP_MANIFEST_MAX_BYTES) {
            throw new BackupServiceError('INPUT_TOO_LARGE', '备份清单超过安全大小限制')
          }
          const stream = await zipfile.openReadStreamPromise(entry)
          manifestText = (await readLimited(stream, BACKUP_MANIFEST_MAX_BYTES)).toString('utf8')
        }
      }
      if (manifestText === null) throw new BackupServiceError('VALIDATION_ERROR', '备份归档缺少 manifest.json')
      let parsed: unknown
      try {
        parsed = JSON.parse(manifestText)
      } catch {
        throw new BackupServiceError('VALIDATION_ERROR', '备份清单不是有效的 JSON')
      }
      const result = backupManifestSchema.safeParse(parsed)
      if (!result.success) throw new BackupServiceError('VALIDATION_ERROR', '备份清单格式无效')
      const manifest = result.data
      validateManifestShape(manifest)
      if (entrySizes.size !== manifest.files.length + 1) {
        throw new BackupServiceError('VALIDATION_ERROR', '备份归档条目数量与清单不一致')
      }
      for (const file of manifest.files) {
        const size = entrySizes.get(file.path)
        if (size === undefined) {
          throw new BackupServiceError('VALIDATION_ERROR', `备份归档缺少文件：${file.path}`)
        }
        if (size !== file.size) {
          throw new BackupServiceError('VALIDATION_ERROR', `备份条目大小与清单不一致：${file.path}`)
        }
      }
      return { manifest, entrySizes }
    } catch (error) {
      if (error instanceof BackupServiceError) throw error
      throw new BackupServiceError(
        'VALIDATION_ERROR',
        `无法读取备份归档：${error instanceof Error ? error.message : String(error)}`,
      )
    } finally {
      zipfile?.close()
    }
  }

  async inspectBackup(backupPath: string): Promise<BackupSummaryDto> {
    const { manifest } = await this.readArchiveInfo(backupPath)
    return summaryFromManifest(manifest)
  }

  async stageRestore(backupPath: string): Promise<BackupSummaryDto> {
    const { manifest } = await this.readArchiveInfo(backupPath)
    const summary = summaryFromManifest(manifest)
    const expectedFiles = new Map(manifest.files.map((file) => [file.path, file]))
    await fs.mkdir(this.options.userDataDir, { recursive: true })
    const tempDir = await fs.mkdtemp(path.join(this.options.userDataDir, 'restore-temp-'))
    let zipfile: yauzl.ZipFile | undefined
    try {
      zipfile = await yauzl.openPromise(backupPath, {
        lazyEntries: true,
        autoClose: false,
        decodeStrings: true,
        validateEntrySizes: true,
        strictFileNames: true,
      })
      const seen = new Set<string>()
      const allSeen = new Set<string>()
      for await (const entry of zipfile.eachEntry()) {
        if (!isAllowedArchiveEntry(entry.fileName) || allSeen.has(entry.fileName)) {
          throw new BackupServiceError('VALIDATION_ERROR', '备份归档包含不允许或重复的路径')
        }
        allSeen.add(entry.fileName)
        if (entry.fileName === BACKUP_MANIFEST_ENTRY) continue
        const expected = expectedFiles.get(entry.fileName)
        if (!expected) throw new BackupServiceError('VALIDATION_ERROR', '备份归档包含清单外文件')
        if (isEncryptedEntry(entry)) throw new BackupServiceError('VALIDATION_ERROR', '不支持加密的备份归档')
        seen.add(entry.fileName)
        const segments = entry.fileName.split('/')
        const target = path.join(tempDir, ...segments)
        const relative = path.relative(tempDir, target)
        if (relative.startsWith('..') || path.isAbsolute(relative)) {
          throw new BackupServiceError('VALIDATION_ERROR', '备份归档包含不安全的路径')
        }
        await fs.mkdir(path.dirname(target), { recursive: true })
        const stream = await zipfile.openReadStreamPromise(entry)
        await copyReadableWithHash(stream, target, { size: expected.size, sha256: expected.sha256 })
      }
      if (seen.size !== expectedFiles.size) {
        throw new BackupServiceError('VALIDATION_ERROR', '备份归档缺少清单中的文件')
      }
      const extractedDatabase = path.join(tempDir, BACKUP_DATABASE_ENTRY)
      await validateSanitizedDatabase(extractedDatabase, manifest.schemaVersion, countsWithoutStaged(manifest.counts))

      const pendingDir = resolvePendingDir(this.options.userDataDir)
      const pendingMarker = resolvePendingMarker(this.options.userDataDir)
      await fs.rm(pendingMarker, { force: true })
      await fs.rm(pendingDir, { recursive: true, force: true })
      await fs.rename(tempDir, pendingDir)
      const marker: RestoreMarker = {
        format: RESTORE_MARKER_FORMAT,
        formatVersion: RESTORE_MARKER_VERSION,
        stagedAt: new Date(this.now()).toISOString(),
        summary,
      }
      try {
        await writeJsonAtomic(pendingMarker, marker)
      } catch (error) {
        await fs.rm(pendingDir, { recursive: true, force: true }).catch(() => undefined)
        throw error
      }
      return summary
    } catch (error) {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
      if (error instanceof BackupServiceError) throw error
      throw new BackupServiceError(
        'VALIDATION_ERROR',
        `恢复包校验失败：${error instanceof Error ? error.message : String(error)}`,
      )
    } finally {
      zipfile?.close()
    }
  }
}

async function readRestoreMarker(userDataDir: string): Promise<RestoreMarker | null> {
  const markerPath = resolvePendingMarker(userDataDir)
  if (!(await exists(markerPath))) return null
  return readJsonFile(markerPath, restoreMarkerSchema, BACKUP_MANIFEST_MAX_BYTES, '恢复暂存标记格式无效')
}

export async function hasPendingRestore(userDataDir: string): Promise<boolean> {
  if (!(await exists(resolvePendingMarker(userDataDir)))) return false
  return exists(path.join(resolvePendingDir(userDataDir), BACKUP_DATABASE_ENTRY))
}

/**
 * 应用已暂存的恢复包。先复制到临时文件，再替换当前数据；任一步失败都尝试还原旧数据。
 * 数据库文件在下一次 openDatabase 时才打开，调用方随后负责重建全文索引。
 */
export async function applyPendingRestore(userDataDir: string): Promise<PendingRestoreSummary> {
  const marker = await readRestoreMarker(userDataDir)
  if (!marker) return { applied: false }
  const pendingDir = resolvePendingDir(userDataDir)
  const pendingDatabase = path.join(pendingDir, BACKUP_DATABASE_ENTRY)
  const pendingStaging = path.join(pendingDir, BACKUP_STAGING_DIR)
  if (!(await exists(pendingDatabase))) {
    throw new BackupServiceError('VALIDATION_ERROR', '恢复暂存数据不完整，旧数据保持不变')
  }
  await validateSanitizedDatabase(
    pendingDatabase,
    marker.summary.schemaVersion,
    countsWithoutStaged(marker.summary.counts),
  )

  const dbPath = path.join(userDataDir, DB_FILE_NAME)
  const stagingDir = resolveStagingDir(userDataDir)
  const sidecars = ['-wal', '-shm'].map((suffix) => `${dbPath}${suffix}`)
  const suffix = randomUUID()
  const newDatabase = `${dbPath}.restore-new-${suffix}`
  const newStaging = `${stagingDir}.restore-new-${suffix}`
  const oldDatabase = `${dbPath}.restore-old-${suffix}`
  const oldSidecars = sidecars.map((sidecar) => `${sidecar}.restore-old-${suffix}`)
  const oldStaging = `${stagingDir}.restore-old-${suffix}`
  let movedDatabase = false
  let movedStaging = false
  let newDatabaseInstalled = false
  let newStagingInstalled = false

  try {
    await fs.copyFile(pendingDatabase, newDatabase)
    if (await exists(pendingStaging)) {
      await fs.cp(pendingStaging, newStaging, { recursive: true, dereference: false })
    } else {
      await fs.mkdir(newStaging, { recursive: true })
    }

    if (await exists(dbPath)) {
      await fs.rename(dbPath, oldDatabase)
      movedDatabase = true
    }
    for (const [index, sidecar] of sidecars.entries()) {
      if (await exists(sidecar)) {
        await fs.rename(sidecar, oldSidecars[index])
      }
    }
    await fs.rename(newDatabase, dbPath)
    newDatabaseInstalled = true

    if (await exists(stagingDir)) {
      await fs.rename(stagingDir, oldStaging)
      movedStaging = true
    }
    await fs.rename(newStaging, stagingDir)
    newStagingInstalled = true
  } catch (error) {
    try {
      await fs.rm(newDatabase, { force: true }).catch(() => undefined)
      if (newDatabaseInstalled) await fs.rm(dbPath, { force: true }).catch(() => undefined)
      if (movedDatabase) await fs.rename(oldDatabase, dbPath).catch(() => undefined)
      for (const [index, sidecar] of sidecars.entries()) {
        if (await exists(oldSidecars[index])) await fs.rename(oldSidecars[index], sidecar).catch(() => undefined)
      }
      await fs.rm(newStaging, { recursive: true, force: true }).catch(() => undefined)
      if (newStagingInstalled) await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => undefined)
      if (movedStaging) await fs.rename(oldStaging, stagingDir).catch(() => undefined)
    } catch {
      // 保留原始异常，避免回滚过程中的二次错误覆盖诊断信息。
    }
    throw error
  }

  try {
    await fs.rm(resolvePendingMarker(userDataDir), { force: true })
    await fs.rm(oldDatabase, { force: true }).catch(() => undefined)
    for (const sidecar of oldSidecars) await fs.rm(sidecar, { force: true }).catch(() => undefined)
    await fs.rm(oldStaging, { recursive: true, force: true }).catch(() => undefined)
    await fs.rm(pendingDir, { recursive: true, force: true }).catch(() => undefined)
    await fs.rm(`${dbPath}.restore-new-${suffix}`, { force: true }).catch(() => undefined)
    await fs.rm(`${stagingDir}.restore-new-${suffix}`, { recursive: true, force: true }).catch(() => undefined)
  } finally {
    // 数据替换已经完成；清理失败不视为恢复失败，遗留文件应不影响启动。
  }
  return { applied: true, summary: marker.summary }
}
