export const DIAGNOSTICS_FORMAT = 'mail-agent-diagnostics'
export const DIAGNOSTICS_FORMAT_VERSION = 1

export interface DiagnosticsCountsDto {
  accounts: number
  folders: number
  messageThreads: number
  messages: number
  attachments: number
  attachmentTexts: number
  labels: number
  rules: number
  contacts: number
  calendarEvents: number
  todos: number
  aiProviders: number
  pendingOps: number
  outbox: number
}

export interface DiagnosticsAiUsageDto {
  calls: number
  success: number
  failed: number
  cancelled: number
  tokensIn: number
  tokensOut: number
  reasoningTokens: number
}

export interface DiagnosticsSummaryDto {
  format: typeof DIAGNOSTICS_FORMAT
  formatVersion: typeof DIAGNOSTICS_FORMAT_VERSION
  createdAt: string
  appVersion: string
  platform: string
  arch: string
  runtime: {
    electron: string | null
    chrome: string | null
    node: string
  }
  schemaVersion: number
  counts: DiagnosticsCountsDto
  accountsByStatus: Record<string, number>
  outboxByState: Record<string, number>
  pendingOpsByStatus: Record<string, number>
  aiUsage: DiagnosticsAiUsageDto
  logFileCount: number
  logBytes: number
  logFilesOmitted: number
  entryCount: number
  totalBytes: number
}

export type DiagnosticsExportResponse =
  | { canceled: true }
  | { canceled: false; path: string; summary: DiagnosticsSummaryDto }

export interface DiagnosticsClearResult {
  removed: number
  removedBytes: number
}
