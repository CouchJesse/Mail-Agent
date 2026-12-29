import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type Database from 'better-sqlite3'
import * as yazl from 'yazl'
import {
  DIAGNOSTICS_FORMAT,
  DIAGNOSTICS_FORMAT_VERSION,
  type DiagnosticsAiUsageDto,
  type DiagnosticsClearResult,
  type DiagnosticsCountsDto,
  type DiagnosticsSummaryDto,
} from '../../../shared/diagnosticsContracts'
import { redactSensitiveText } from '../security/textRedaction'

export const DIAGNOSTICS_MAX_LOG_FILES = 100
export const DIAGNOSTICS_MAX_LOG_TOTAL_BYTES = 25 * 1024 * 1024
export const DIAGNOSTICS_MAX_LOG_FILE_BYTES = 10 * 1024 * 1024

export interface DiagnosticsServiceOptions {
  userDataDir: string
  appVersion: string
  logsDir?: string
  now?: () => number
}

interface OmittedLogFile {
  name: string
  reason: string
}

interface DiagnosticsReport extends Omit<DiagnosticsSummaryDto, 'entryCount' | 'totalBytes'> {
  omittedLogs: OmittedLogFile[]
}

interface DiagnosticsFileEntry {
  path: string
  size: number
  sha256: string
}

export function defaultDiagnosticsFileName(nowMs = Date.now()): string {
  const date = new Date(nowMs)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `mailagent_diagnostics_${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}.zip`
}

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex')
}

function tableExists(database: Database.Database, table: string): boolean {
  return Boolean(database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table))
}

function countTable(database: Database.Database, table: string): number {
  if (!tableExists(database, table)) return 0
  return Number((database.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c)
}

function groupCounts(database: Database.Database, table: string, column: string): Record<string, number> {
  if (!tableExists(database, table)) return {}
  const rows = database
    .prepare(`SELECT ${column} AS key, COUNT(*) AS c FROM ${table} GROUP BY ${column} ORDER BY ${column}`)
    .all() as Array<{ key: string | null; c: number }>
  return Object.fromEntries(rows.map((row) => [row.key ?? 'unknown', Number(row.c)]))
}

function readAiUsage(database: Database.Database): DiagnosticsAiUsageDto {
  if (!tableExists(database, 'ai_usage')) {
    return { calls: 0, success: 0, failed: 0, cancelled: 0, tokensIn: 0, tokensOut: 0, reasoningTokens: 0 }
  }
  const row = database
    .prepare(
      `SELECT COUNT(*) AS calls,
              COALESCE(SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END), 0) AS success,
              COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) AS failed,
              COALESCE(SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END), 0) AS cancelled,
              COALESCE(SUM(tokens_in), 0) AS tokensIn,
              COALESCE(SUM(tokens_out), 0) AS tokensOut,
              COALESCE(SUM(reasoning_tokens), 0) AS reasoningTokens
       FROM ai_usage`,
    )
    .get() as Record<string, number>
  return {
    calls: Number(row.calls ?? 0),
    success: Number(row.success ?? 0),
    failed: Number(row.failed ?? 0),
    cancelled: Number(row.cancelled ?? 0),
    tokensIn: Number(row.tokensIn ?? 0),
    tokensOut: Number(row.tokensOut ?? 0),
    reasoningTokens: Number(row.reasoningTokens ?? 0),
  }
}

function isLogFileName(name: string): boolean {
  return name.endsWith('.log') && /^[A-Za-z0-9._-]+$/.test(name)
}

export class DiagnosticsService {
  private readonly now: () => number
  private readonly logsDir: string

  constructor(
    private readonly db: Database.Database,
    private readonly options: DiagnosticsServiceOptions,
  ) {
    this.now = options.now ?? Date.now
    this.logsDir = options.logsDir ?? path.join(options.userDataDir, 'logs')
  }

  logDirectory(): string {
    return this.logsDir
  }

  defaultFileName(): string {
    return defaultDiagnosticsFileName(this.now())
  }

  private collectCounts(): DiagnosticsCountsDto {
    return {
      accounts: countTable(this.db, 'accounts'),
      folders: countTable(this.db, 'folders'),
      messageThreads: countTable(this.db, 'message_threads'),
      messages: countTable(this.db, 'messages'),
      attachments: countTable(this.db, 'attachments'),
      attachmentTexts: countTable(this.db, 'attachment_texts'),
      labels: countTable(this.db, 'labels'),
      rules: countTable(this.db, 'rules'),
      contacts: countTable(this.db, 'contacts'),
      calendarEvents: countTable(this.db, 'calendar_events'),
      todos: countTable(this.db, 'todos'),
      aiProviders: countTable(this.db, 'ai_providers'),
      pendingOps: countTable(this.db, 'pending_ops'),
      outbox: countTable(this.db, 'outbox'),
    }
  }

  private async collectLogs(): Promise<{
    files: Array<{ name: string; buffer: Buffer }>
    omitted: OmittedLogFile[]
  }> {
    let entries: import('node:fs').Dirent<string>[]
    try {
      entries = await fs.readdir(this.logsDir, { withFileTypes: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { files: [], omitted: [] }
      throw error
    }
    const candidates = entries.filter((entry) => entry.isFile() && isLogFileName(entry.name)).sort((a, b) => a.name.localeCompare(b.name))
    const files: Array<{ name: string; buffer: Buffer }> = []
    const omitted: OmittedLogFile[] = []
    let totalBytes = 0
    for (const entry of candidates) {
      if (files.length >= DIAGNOSTICS_MAX_LOG_FILES) {
        omitted.push({ name: entry.name, reason: 'file_count_limit' })
        continue
      }
      const filePath = path.join(this.logsDir, entry.name)
      let stat
      try {
        stat = await fs.lstat(filePath)
      } catch {
        omitted.push({ name: entry.name, reason: 'stat_failed' })
        continue
      }
      if (!stat.isFile()) continue
      if (stat.size > DIAGNOSTICS_MAX_LOG_FILE_BYTES) {
        omitted.push({ name: entry.name, reason: 'file_too_large' })
        continue
      }
      if (totalBytes + stat.size > DIAGNOSTICS_MAX_LOG_TOTAL_BYTES) {
        omitted.push({ name: entry.name, reason: 'total_size_limit' })
        continue
      }
      try {
        const raw = await fs.readFile(filePath, 'utf8')
        const redacted = redactSensitiveText(raw)
        const buffer = Buffer.from(redacted, 'utf8')
        totalBytes += buffer.length
        files.push({ name: entry.name, buffer })
      } catch {
        omitted.push({ name: entry.name, reason: 'read_failed' })
      }
    }
    return { files, omitted }
  }

  private buildReport(
    reportLogs: DiagnosticsReport['logFileCount'],
    logBytes: number,
    omittedLogs: OmittedLogFile[],
  ): DiagnosticsReport {
    const countRows = this.collectCounts()
    const schemaVersion = Number(
      (
        this.db.prepare('SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations').get() as {
          version: number
        }
      ).version,
    )
    return {
      format: DIAGNOSTICS_FORMAT,
      formatVersion: DIAGNOSTICS_FORMAT_VERSION,
      createdAt: new Date(this.now()).toISOString(),
      appVersion: this.options.appVersion,
      platform: process.platform,
      arch: process.arch,
      runtime: {
        electron: process.versions.electron ?? null,
        chrome: process.versions.chrome ?? null,
        node: process.versions.node,
      },
      schemaVersion,
      counts: countRows,
      accountsByStatus: groupCounts(this.db, 'accounts', 'status'),
      outboxByState: groupCounts(this.db, 'outbox', 'state'),
      pendingOpsByStatus: groupCounts(this.db, 'pending_ops', 'status'),
      aiUsage: readAiUsage(this.db),
      logFileCount: reportLogs,
      logBytes,
      logFilesOmitted: omittedLogs.length,
      omittedLogs,
    }
  }

  async exportDiagnostics(destinationPath: string): Promise<DiagnosticsSummaryDto> {
    const target = path.resolve(destinationPath)
    await fs.mkdir(path.dirname(target), { recursive: true })
    const logs = await this.collectLogs()
    const logBytes = logs.files.reduce((sum, file) => sum + file.buffer.length, 0)
    const report = this.buildReport(logs.files.length, logBytes, logs.omitted)

    const payload: Array<{ path: string; buffer: Buffer }> = [
      {
        path: 'README.txt',
        buffer: Buffer.from(
          [
            'Mail Agent 诊断包',
            `生成时间：${report.createdAt}`,
            `应用版本：${report.appVersion}（schema ${report.schemaVersion}）`,
            '包含：diagnostics.json、日志文件、manifest.json。',
            '不包含：邮件正文、主题、附件原文、账号密码、OAuth 令牌、API Key。',
            '日志与文本中的邮箱、手机号、证件号、银行卡号、Bearer/JWT/API Key 等已脱敏。',
            '',
            '本文件用于问题定位，请仅在可信渠道分享，并在排查结束后手动删除。',
            '',
          ].join('\n'),
          'utf8',
        ),
      },
      {
        path: 'diagnostics.json',
        buffer: Buffer.from(`${JSON.stringify(report, null, 2)}\n`, 'utf8'),
      },
      ...logs.files.map((file) => ({ path: `logs/${file.name}`, buffer: file.buffer })),
    ]
    const fileEntries: DiagnosticsFileEntry[] = payload.map((file) => ({
      path: file.path,
      size: file.buffer.length,
      sha256: sha256(file.buffer),
    }))
    const entryCount = payload.length
    const totalBytes = payload.reduce((sum, file) => sum + file.buffer.length, 0)
    const manifest = {
      format: DIAGNOSTICS_FORMAT,
      formatVersion: DIAGNOSTICS_FORMAT_VERSION,
      createdAt: report.createdAt,
      appVersion: report.appVersion,
      redaction: 'applied',
      entryCount,
      totalBytes,
      files: fileEntries,
    }

    const tempZip = `${target}.${randomUUID()}.tmp`
    try {
      const zipfile = new yazl.ZipFile()
      const mtime = new Date(this.now())
      for (const file of payload) zipfile.addBuffer(file.buffer, file.path, { mtime, compress: true })
      zipfile.addBuffer(Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8'), 'manifest.json', {
        mtime,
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
    } catch (error) {
      await fs.rm(tempZip, { force: true }).catch(() => undefined)
      throw error
    }
    return { ...report, entryCount, totalBytes } as DiagnosticsSummaryDto
  }

  async clearLogs(): Promise<DiagnosticsClearResult> {
    let entries: import('node:fs').Dirent<string>[]
    try {
      entries = await fs.readdir(this.logsDir, { withFileTypes: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { removed: 0, removedBytes: 0 }
      throw error
    }
    let removed = 0
    let removedBytes = 0
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.log')) continue
      const filePath = path.join(this.logsDir, entry.name)
      try {
        const stat = await fs.lstat(filePath)
        if (!stat.isFile()) continue
        await fs.unlink(filePath)
        removed += 1
        removedBytes += stat.size
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
    }
    return { removed, removedBytes }
  }
}
