export const BACKUP_FORMAT = 'mail-agent-backup'
export const BACKUP_FORMAT_VERSION = 1
export const BACKUP_MANIFEST_ENTRY = 'manifest.json'
export const BACKUP_DATABASE_ENTRY = 'database.sqlite'
export const BACKUP_STAGING_DIR = 'attachment-staging'
export const BACKUP_STAGING_PREFIX = `${BACKUP_STAGING_DIR}/`

export interface BackupCountsDto {
  accounts: number
  messages: number
  rules: number
  contacts: number
  calendarEvents: number
  todos: number
  aiProviders: number
  stagedAttachments: number
}

export interface BackupSummaryDto {
  format: typeof BACKUP_FORMAT
  formatVersion: typeof BACKUP_FORMAT_VERSION
  appVersion: string
  schemaVersion: number
  createdAt: string
  counts: BackupCountsDto
  fileCount: number
  totalBytes: number
}

export type BackupCreateResponse =
  | { canceled: true }
  | { canceled: false; path: string; summary: BackupSummaryDto }

export type BackupInspectResponse =
  | { canceled: true }
  | { canceled: false; token: string; fileName: string; summary: BackupSummaryDto }

export interface BackupRestoreResponse {
  summary: BackupSummaryDto
  restartRequired: true
}

export interface BackupRestartResponse {
  restarting: boolean
}
