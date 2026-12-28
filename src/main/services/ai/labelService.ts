import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import type { ProviderService, ResolvedChatTarget } from './providerService'
import { AiError, parseJsonLoose, type ChatMessage } from './gateway'
import { DEFAULT_REDACTION_RULES, redact } from './redaction'
import { createOutboundRedaction } from './outboundRedaction'

export const LABEL_BATCH_SIZE = 20
export const LABEL_BODY_LIMIT = 1500
export const LABEL_CONFIDENCE_THRESHOLD = 0.6
export const MAX_CORRECTION_SAMPLES = 20

export const LABEL_CATEGORIES = ['待处理', '需回复', '通知', '账单', '会议', '推广', '其他'] as const
export type LabelCategory = (typeof LABEL_CATEGORIES)[number]

export type ModelImportance = '高' | '中' | '低'
export type LabelImportance = 'high' | 'medium' | 'low'
export type LabelSource = 'ai' | 'fallback' | 'correction'

export const IMPORTANCE_MAP: Record<ModelImportance, LabelImportance> = {
  高: 'high',
  中: 'medium',
  低: 'low',
}

const IMPORTANCE_REVERSE: Record<LabelImportance, ModelImportance> = {
  high: '高',
  medium: '中',
  low: '低',
}

export const KEYWORD_FALLBACK_RULES: Record<Exclude<LabelCategory, '待处理' | '需回复' | '其他'>, string[]> = {
  账单: ['账单', '发票', '对账', '付款', '支付', '收款', '报销', 'invoice', 'bill', 'payment', 'receipt', 'order'],
  会议: ['会议', '例会', '周会', '评审', '日程', '邀请', 'meeting', 'calendar', 'invite', 'zoom', 'teams', 'conference'],
  推广: ['优惠', '促销', '折扣', '活动', '订阅', '退订', '广告', 'newsletter', 'promo', 'discount', 'unsubscribe', 'sale', 'offer'],
  通知: ['通知', '提醒', '公告', '更新', '维护', 'notice', 'notification', 'reminder', 'announcement', 'update'],
}

export interface KeywordClassification {
  category: '账单' | '会议' | '推广' | '通知'
  keyword: string | null
}

export function classifyByKeywords(subject: string, body: string): KeywordClassification {
  const text = `${subject}\n${body}`.toLowerCase()
  for (const category of ['账单', '会议', '推广', '通知'] as const) {
    for (const keyword of KEYWORD_FALLBACK_RULES[category]) {
      if (text.includes(keyword.toLowerCase())) return { category, keyword }
    }
  }
  return { category: '通知', keyword: null }
}

export type LabelServiceErrorCode = 'not_found' | 'validation'

export class LabelServiceError extends Error {
  readonly code: LabelServiceErrorCode

  constructor(code: LabelServiceErrorCode, message: string) {
    super(message)
    this.name = 'LabelServiceError'
    this.code = code
  }
}

export interface LabelServiceOptions {
  providers: ProviderService
  now?: () => number
}

export interface LabelEnqueueOptions {
  stopProcessingIds?: string[]
  ignoreStopProcessing?: boolean
  force?: boolean
}

export interface LabelEnqueueSkipped {
  messageId: string
  reason: 'auto_label_disabled' | 'not_found' | 'stop_processing' | 'already_labeled' | 'already_queued'
}

export interface LabelEnqueueResult {
  queuedIds: string[]
  jobIds: string[]
  skipped: LabelEnqueueSkipped[]
}

export interface LabelMessageResult {
  messageId: string
  status: 'labeled' | 'needs_review' | 'skipped'
  source: 'ai' | 'fallback'
  category: LabelCategory
  importance: LabelImportance
  confidence: number | null
  reason: string
  retries: number
  model?: string
}

export interface LabelBatchResult {
  jobId: string
  processed: number
  results: LabelMessageResult[]
}

export interface LabelProcessSummary {
  batches: number
  processed: number
  results: LabelMessageResult[]
}

export interface CorrectionSampleDto {
  id: string
  messageId: string | null
  originalCategory: LabelCategory | null
  correctedCategory: LabelCategory | null
  originalImportance: LabelImportance | null
  correctedImportance: LabelImportance | null
  snippet: string
  createdAt: number
}

export interface SaveCorrectionInput {
  messageId: string
  correctedCategory?: LabelCategory | null
  correctedImportance?: LabelImportance | null
}

export interface SaveCorrectionResult {
  messageId: string
  category: LabelCategory | null
  importance: LabelImportance | null
  sample: CorrectionSampleDto | null
}

interface MessageRow {
  id: string
  subject: string
  from_json: string
  to_json: string
  body_text: string | null
  snippet: string | null
  sent_at: number
  received_at: number
  content_hash: string | null
  ai_version: number
  flags: string
}

interface MetaRow {
  message_id: string
  category: string | null
  importance: string | null
  confidence: number | null
  reason: string | null
  suggested_category: string | null
  suggested_importance: string | null
  needs_review: number
  label_source: string | null
}

interface CorrectionSampleRow {
  id: string
  message_id: string | null
  original_category: string | null
  corrected_category: string | null
  original_importance: string | null
  corrected_importance: string | null
  snippet: string | null
  created_at: number
}

interface ValidatedLabel {
  category: LabelCategory
  importance: LabelImportance
  confidence: number
  reason: string
}

interface ModelCallOutcome {
  ok: boolean
  value?: ValidatedLabel
  retries: number
  model?: string
  error?: string
}

interface JobRow {
  id: string
  type: string
  target_ids_json: string
  status: string
  attempts: number
  created_at: number
  updated_at: number
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function assertValid(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function parseSenderName(fromJson: string): string {
  try {
    const parsed = JSON.parse(fromJson) as unknown
    if (Array.isArray(parsed) && isObject(parsed[0])) {
      const name = typeof parsed[0].name === 'string' ? parsed[0].name : ''
      const email = typeof parsed[0].email === 'string' ? parsed[0].email : ''
      return [name, email].filter(Boolean).join(' ') || '未知发件人'
    }
  } catch {
    // ignore malformed address json
  }
  return '未知发件人'
}

function parseFlags(json: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(json) as unknown
    return isObject(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function labelCategory(value: unknown): LabelCategory | null {
  return typeof value === 'string' && (LABEL_CATEGORIES as readonly string[]).includes(value)
    ? (value as LabelCategory)
    : null
}

function labelImportance(value: unknown): LabelImportance | null {
  if (value === 'high' || value === 'medium' || value === 'low') return value
  if (value === '高') return 'high'
  if (value === '中') return 'medium'
  if (value === '低') return 'low'
  return null
}

function validateLabelOutput(raw: unknown): ValidatedLabel {
  assertValid(isObject(raw), '输出必须为合法 JSON 对象')
  const category = typeof raw.category === 'string' ? raw.category.trim() : ''
  assertValid(
    (LABEL_CATEGORIES as readonly string[]).includes(category),
    'category 必须为 待处理|需回复|通知|账单|会议|推广|其他 之一',
  )
  const importanceRaw = typeof raw.importance === 'string' ? raw.importance.trim() : ''
  assertValid(importanceRaw === '高' || importanceRaw === '中' || importanceRaw === '低', 'importance 必须为 高|中|低 之一')
  const confidence = typeof raw.confidence === 'number' ? raw.confidence : Number.NaN
  assertValid(Number.isFinite(confidence) && confidence >= 0 && confidence <= 1, 'confidence 必须为 0–1 的数字')
  const reason = typeof raw.reason === 'string' ? raw.reason.trim() : ''
  assertValid(reason.length > 0, 'reason 不能为空')
  return {
    category: category as LabelCategory,
    importance: IMPORTANCE_MAP[importanceRaw as ModelImportance],
    confidence,
    reason: reason.slice(0, 200),
  }
}

export class LabelService {
  private readonly providers: ProviderService
  private readonly now: () => number

  constructor(private readonly db: Database.Database, options: LabelServiceOptions) {
    this.providers = options.providers
    this.now = options.now ?? Date.now
  }

  private readSetting<T>(key: string, fallback: T): T {
    const row = this.db.prepare('SELECT value_json FROM app_settings WHERE key = ?').get(key) as
      | { value_json: string }
      | undefined
    if (!row) return fallback
    try {
      return JSON.parse(row.value_json) as T
    } catch {
      return fallback
    }
  }

  private isAutoLabelEnabled(): boolean {
    return this.readSetting<boolean>('ai.autoLabelEnabled', true) !== false
  }

  private ignoreStopProcessingSetting(): boolean {
    return this.readSetting<boolean>('ai.autoLabelOnStopProcessing', false) === true
  }

  private isCorrectionEnabled(): boolean {
    return this.providers.getAiSettings().correctionEnabled
  }

  /** 读取规则页的 AI 置信度阈值（0–100 存于 rules.aiThreshold；缺省 60）。 */
  private confidenceThreshold(): number {
    const raw = this.readSetting<number>('rules.aiThreshold', LABEL_CONFIDENCE_THRESHOLD * 100)
    const numeric = typeof raw === 'number' && Number.isFinite(raw) ? raw : LABEL_CONFIDENCE_THRESHOLD * 100
    const normalized = numeric > 1 ? numeric / 100 : numeric
    return Math.min(1, Math.max(0, normalized))
  }

  /** 应用重启后回收中断的标签任务，避免长期停留在 running。 */
  recoverInterrupted(): number {
    return this.db
      .prepare("UPDATE ai_jobs SET status = 'queued', updated_at = ? WHERE type = 'label' AND status = 'running'")
      .run(this.now()).changes
  }

  enqueue(messageIds: string[], options: LabelEnqueueOptions = {}): LabelEnqueueResult {
    const skipped: LabelEnqueueSkipped[] = []
    if (!this.isAutoLabelEnabled()) {
      for (const messageId of messageIds) skipped.push({ messageId, reason: 'auto_label_disabled' })
      return { queuedIds: [], jobIds: [], skipped }
    }

    const stopSet = new Set(options.stopProcessingIds ?? [])
    const ignoreStop = options.ignoreStopProcessing === true || this.ignoreStopProcessingSetting()
    const pendingIds = new Set<string>()
    const pendingRows = this.db
      .prepare("SELECT target_ids_json FROM ai_jobs WHERE type = 'label' AND status IN ('queued', 'running')")
      .all() as Array<{ target_ids_json: string }>
    for (const row of pendingRows) {
      try {
        for (const id of JSON.parse(row.target_ids_json) as string[]) pendingIds.add(id)
      } catch {
        // ignore malformed job payload
      }
    }

    const seen = new Set<string>()
    const queuedIds: string[] = []
    for (const messageId of messageIds) {
      if (seen.has(messageId)) continue
      seen.add(messageId)
      const message = this.db.prepare('SELECT id, flags FROM messages WHERE id = ?').get(messageId) as
        | { id: string; flags: string }
        | undefined
      if (!message) {
        skipped.push({ messageId, reason: 'not_found' })
        continue
      }
      const flags = parseFlags(message.flags)
      const stopFlag = flags.stop_processing === true || flags.stopProcessing === true
      if (!ignoreStop && (stopSet.has(messageId) || stopFlag)) {
        skipped.push({ messageId, reason: 'stop_processing' })
        continue
      }
      const meta = this.db
        .prepare('SELECT label_source FROM message_ai_meta WHERE message_id = ?')
        .get(messageId) as { label_source: string | null } | undefined
      if (!options.force && meta?.label_source) {
        skipped.push({ messageId, reason: 'already_labeled' })
        continue
      }
      if (pendingIds.has(messageId)) {
        skipped.push({ messageId, reason: 'already_queued' })
        continue
      }
      queuedIds.push(messageId)
    }

    const jobIds: string[] = []
    for (let i = 0; i < queuedIds.length; i += LABEL_BATCH_SIZE) {
      const chunk = queuedIds.slice(i, i + LABEL_BATCH_SIZE)
      const id = randomUUID()
      const now = this.now()
      this.db
        .prepare(
          `INSERT INTO ai_jobs(id, type, target_ids_json, status, attempts, created_at, updated_at)
           VALUES (?, 'label', ?, 'queued', 0, ?, ?)`,
        )
        .run(id, JSON.stringify(chunk), now, now)
      jobIds.push(id)
    }
    return { queuedIds, jobIds, skipped }
  }

  scanAndEnqueue(options: { limit?: number } = {}): LabelEnqueueResult {
    const limit = Math.max(1, options.limit ?? 200)
    const rows = this.db
      .prepare(
        `SELECT m.id FROM messages m
         WHERE m.is_header_only = 0
           AND NOT EXISTS (
             SELECT 1 FROM message_ai_meta am WHERE am.message_id = m.id AND am.label_source IS NOT NULL
           )
         ORDER BY m.received_at DESC, m.id ASC
         LIMIT ?`,
      )
      .all(limit) as Array<{ id: string }>
    return this.enqueue(rows.map((row) => row.id))
  }

  async processQueue(options: { maxBatches?: number } = {}): Promise<LabelProcessSummary> {
    const results: LabelMessageResult[] = []
    let batches = 0
    const maxBatches = options.maxBatches ?? 1000
    while (batches < maxBatches) {
      const batch = await this.processNextBatch()
      if (!batch) break
      batches += 1
      results.push(...batch.results)
    }
    return { batches, processed: results.length, results }
  }

  async processNextBatch(): Promise<LabelBatchResult | null> {
    if (!this.isAutoLabelEnabled()) return null
    const job = this.db
      .prepare("SELECT * FROM ai_jobs WHERE type = 'label' AND status = 'queued' ORDER BY created_at ASC, rowid ASC LIMIT 1")
      .get() as JobRow | undefined
    if (!job) return null
    const now = this.now()
    this.db
      .prepare("UPDATE ai_jobs SET status = 'running', attempts = attempts + 1, updated_at = ? WHERE id = ?")
      .run(now, job.id)

    let targetIds: string[] = []
    try {
      const parsed = JSON.parse(job.target_ids_json) as unknown
      if (Array.isArray(parsed)) targetIds = parsed.filter((item): item is string => typeof item === 'string')
    } catch {
      targetIds = []
    }

    const results: LabelMessageResult[] = []
    let target: ResolvedChatTarget | null = null
    if (targetIds.length > 0) {
      try {
        target = this.providers.resolveChatTarget({ taskType: 'summary_label' })
      } catch {
        target = null
      }
    }
    const samples = this.isCorrectionEnabled() ? this.listCorrectionSamples() : []

    try {
      for (const messageId of targetIds) {
        const message = this.db
          .prepare(
            `SELECT id, subject, from_json, to_json, body_text, snippet, sent_at, received_at, content_hash, ai_version, flags
             FROM messages WHERE id = ?`,
          )
          .get(messageId) as MessageRow | undefined
        if (!message) {
          results.push({
            messageId,
            status: 'skipped',
            source: 'fallback',
            category: '通知',
            importance: 'medium',
            confidence: null,
            reason: '邮件不存在，已跳过',
            retries: 0,
          })
          continue
        }
        if (!target) {
          results.push(this.applyFallback(message))
          continue
        }
        const outcome = await this.callModel({ target, message, samples })
        if (!outcome.ok || !outcome.value) {
          results.push(this.applyFallback(message))
          continue
        }
        const value = outcome.value
        if (value.confidence < this.confidenceThreshold()) {
          results.push(this.applyNeedsReview(message, value, outcome.retries))
        } else {
          results.push(
            this.applyAiLabel(message, value, outcome.retries, outcome.model ?? target.model),
          )
        }
      }
      this.db.prepare("UPDATE ai_jobs SET status = 'done', updated_at = ? WHERE id = ?").run(this.now(), job.id)
    } catch (error) {
      this.db
        .prepare("UPDATE ai_jobs SET status = 'failed', updated_at = ? WHERE id = ?")
        .run(this.now(), job.id)
      throw error
    }

    return { jobId: job.id, processed: results.length, results }
  }

  listCorrectionSamples(): CorrectionSampleDto[] {
    const rows = this.db
      .prepare(
        `SELECT id, message_id, original_category, corrected_category, original_importance, corrected_importance, snippet, created_at
         FROM ai_correction_samples ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      )
      .all(MAX_CORRECTION_SAMPLES) as CorrectionSampleRow[]
    return rows.map((row) => ({
      id: row.id,
      messageId: row.message_id,
      originalCategory: labelCategory(row.original_category),
      correctedCategory: labelCategory(row.corrected_category),
      originalImportance: labelImportance(row.original_importance),
      correctedImportance: labelImportance(row.corrected_importance),
      snippet: row.snippet ?? '',
      createdAt: row.created_at,
    }))
  }

  clearCorrectionSamples(): number {
    const result = this.db.prepare('DELETE FROM ai_correction_samples').run()
    return result.changes
  }

  saveCorrection(input: SaveCorrectionInput): SaveCorrectionResult {
    const hasCategory = Object.prototype.hasOwnProperty.call(input, 'correctedCategory')
    const hasImportance = Object.prototype.hasOwnProperty.call(input, 'correctedImportance')
    if (!hasCategory && !hasImportance) {
      throw new LabelServiceError('validation', '请提供要修正的分类或重要度')
    }
    if (hasCategory && input.correctedCategory !== null && input.correctedCategory !== undefined) {
      if (!labelCategory(input.correctedCategory)) {
        throw new LabelServiceError('validation', '分类取值不合法')
      }
    }
    let correctedImportanceInput: LabelImportance | null | undefined
    if (hasImportance) {
      if (input.correctedImportance === null || input.correctedImportance === undefined) {
        correctedImportanceInput = null
      } else {
        const parsed = labelImportance(input.correctedImportance)
        if (!parsed) throw new LabelServiceError('validation', '重要度取值不合法')
        correctedImportanceInput = parsed
      }
    }

    const message = this.db
      .prepare('SELECT id, subject, snippet, body_text, content_hash, ai_version FROM messages WHERE id = ?')
      .get(input.messageId) as
      | Pick<MessageRow, 'id' | 'subject' | 'snippet' | 'body_text' | 'content_hash' | 'ai_version'>
      | undefined
    if (!message) throw new LabelServiceError('not_found', '邮件不存在')

    const meta = this.db
      .prepare(
        `SELECT message_id, category, importance, confidence, reason, suggested_category, suggested_importance, needs_review, label_source
         FROM message_ai_meta WHERE message_id = ?`,
      )
      .get(input.messageId) as MetaRow | undefined
    const originalCategory = labelCategory(meta?.category) ?? labelCategory(meta?.suggested_category)
    const originalImportance = labelImportance(meta?.importance) ?? labelImportance(meta?.suggested_importance)
    const finalCategory = hasCategory ? (input.correctedCategory ?? null) : originalCategory
    const finalImportance = hasImportance ? (correctedImportanceInput ?? null) : originalImportance

    const now = this.now()
    const rawSnippet = `${message.subject} ${message.snippet || message.body_text || ''}`.replace(/\s+/g, ' ').trim()
    const redactedSnippet = redact(rawSnippet, DEFAULT_REDACTION_RULES).text.slice(0, 200)

    let sample: CorrectionSampleDto | null = null
    this.db.transaction(() => {
      if (this.isCorrectionEnabled()) {
        const sampleId = randomUUID()
        this.db
          .prepare(
            `INSERT INTO ai_correction_samples(
               id, message_id, original_category, corrected_category, original_importance, corrected_importance, snippet, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            sampleId,
            message.id,
            originalCategory,
            finalCategory,
            originalImportance,
            finalImportance,
            redactedSnippet,
            now,
          )
        this.db
          .prepare(
            `DELETE FROM ai_correction_samples WHERE rowid NOT IN (
               SELECT rowid FROM ai_correction_samples ORDER BY created_at DESC, rowid DESC LIMIT ?
             )`,
          )
          .run(MAX_CORRECTION_SAMPLES)
        sample = {
          id: sampleId,
          messageId: message.id,
          originalCategory,
          correctedCategory: finalCategory,
          originalImportance,
          correctedImportance: finalImportance,
          snippet: redactedSnippet,
          createdAt: now,
        }
      }

      this.upsertMeta({
        messageId: message.id,
        category: finalCategory,
        importance: finalImportance,
        confidence: meta?.confidence ?? null,
        reason: meta?.reason ?? '用户修正',
        needsReview: false,
        suggestedCategory: null,
        suggestedImportance: null,
        labelSource: 'correction',
        message,
        now,
      })
      this.replaceAiLabelLinks(message.id, finalCategory, 'AI', now)
      this.db
        .prepare("UPDATE messages SET importance = ?, ai_status = 'done', updated_at = ? WHERE id = ?")
        .run(finalImportance, now, message.id)
    })()

    return { messageId: message.id, category: finalCategory, importance: finalImportance, sample }
  }

  private upsertMeta(input: {
    messageId: string
    category: LabelCategory | null
    importance: LabelImportance | null
    confidence: number | null
    reason: string | null
    needsReview: boolean
    suggestedCategory: LabelCategory | null
    suggestedImportance: LabelImportance | null
    labelSource: LabelSource
    message: { content_hash: string | null; ai_version: number }
    now: number
  }): void {
    this.db
      .prepare(
        `INSERT INTO message_ai_meta(
           message_id, category, importance, confidence, reason, content_hash, ai_version, stale, sampled, updated_at,
           needs_review, suggested_category, suggested_importance, label_source)
         VALUES (@messageId, @category, @importance, @confidence, @reason, @contentHash, @aiVersion, 0, 0, @now,
           @needsReview, @suggestedCategory, @suggestedImportance, @labelSource)
         ON CONFLICT(message_id) DO UPDATE SET
           category = excluded.category,
           importance = excluded.importance,
           confidence = excluded.confidence,
           reason = excluded.reason,
           content_hash = excluded.content_hash,
           ai_version = excluded.ai_version,
           stale = 0,
           updated_at = excluded.updated_at,
           needs_review = excluded.needs_review,
           suggested_category = excluded.suggested_category,
           suggested_importance = excluded.suggested_importance,
           label_source = excluded.label_source`,
      )
      .run({
        messageId: input.messageId,
        category: input.category,
        importance: input.importance,
        confidence: input.confidence,
        reason: input.reason,
        contentHash: input.message.content_hash,
        aiVersion: input.message.ai_version,
        now: input.now,
        needsReview: input.needsReview ? 1 : 0,
        suggestedCategory: input.suggestedCategory,
        suggestedImportance: input.suggestedImportance,
        labelSource: input.labelSource,
      })
  }

  private replaceAiLabelLinks(
    messageId: string,
    category: LabelCategory | null,
    linkSource: 'AI' | 'fallback',
    now: number,
  ): void {
    // 只清理 AI 自己写过的标签关联，用户/规则标签保持不动
    this.db.prepare("DELETE FROM message_labels WHERE message_id = ? AND source IN ('AI', 'fallback')").run(messageId)
    if (!category) return
    const existingSameName = this.db
      .prepare(
        'SELECT ml.source AS source FROM message_labels ml JOIN labels l ON l.id = ml.label_id WHERE ml.message_id = ? AND l.name = ?',
      )
      .get(messageId, category) as { source: string } | undefined
    if (existingSameName) return

    let labelRow = this.db.prepare('SELECT id FROM labels WHERE name = ? ORDER BY rowid ASC LIMIT 1').get(category) as
      | { id: string }
      | undefined
    if (!labelRow) {
      const id = `label-${randomUUID()}`
      this.db
        .prepare("INSERT INTO labels(id, name, color, source, account_id, created_at) VALUES (?, ?, NULL, ?, NULL, ?)")
        .run(id, category, linkSource === 'AI' ? 'AI' : 'fallback', now)
      labelRow = { id }
    }
    this.db
      .prepare('INSERT OR IGNORE INTO message_labels(message_id, label_id, source, created_at) VALUES (?, ?, ?, ?)')
      .run(messageId, labelRow.id, linkSource, now)
  }

  private applyAiLabel(
    message: MessageRow,
    value: ValidatedLabel,
    retries: number,
    model: string,
  ): LabelMessageResult {
    const now = this.now()
    this.db.transaction(() => {
      this.upsertMeta({
        messageId: message.id,
        category: value.category,
        importance: value.importance,
        confidence: value.confidence,
        reason: value.reason,
        needsReview: false,
        suggestedCategory: null,
        suggestedImportance: null,
        labelSource: 'ai',
        message,
        now,
      })
      this.replaceAiLabelLinks(message.id, value.category, 'AI', now)
      this.db
        .prepare("UPDATE messages SET importance = ?, ai_status = 'done', updated_at = ? WHERE id = ?")
        .run(value.importance, now, message.id)
    })()
    return {
      messageId: message.id,
      status: 'labeled',
      source: 'ai',
      category: value.category,
      importance: value.importance,
      confidence: value.confidence,
      reason: value.reason,
      retries,
      model,
    }
  }

  private applyNeedsReview(message: MessageRow, value: ValidatedLabel, retries: number): LabelMessageResult {
    const now = this.now()
    this.db.transaction(() => {
      this.upsertMeta({
        messageId: message.id,
        category: null,
        importance: null,
        confidence: value.confidence,
        reason: value.reason,
        needsReview: true,
        suggestedCategory: value.category,
        suggestedImportance: value.importance,
        labelSource: 'ai',
        message,
        now,
      })
      this.db.prepare("DELETE FROM message_labels WHERE message_id = ? AND source IN ('AI', 'fallback')").run(message.id)
      this.db
        .prepare("UPDATE messages SET importance = NULL, ai_status = 'needs_review', updated_at = ? WHERE id = ?")
        .run(now, message.id)
    })()
    return {
      messageId: message.id,
      status: 'needs_review',
      source: 'ai',
      category: value.category,
      importance: value.importance,
      confidence: value.confidence,
      reason: value.reason,
      retries,
    }
  }

  private applyFallback(message: MessageRow): LabelMessageResult {
    const classification = classifyByKeywords(message.subject, message.body_text ?? message.snippet ?? '')
    const reason = classification.keyword
      ? `关键词兜底：命中「${classification.keyword}」`
      : '关键词兜底：未命中关键词，默认归为通知'
    const now = this.now()
    this.db.transaction(() => {
      this.upsertMeta({
        messageId: message.id,
        category: classification.category,
        importance: 'medium',
        confidence: null,
        reason,
        needsReview: false,
        suggestedCategory: null,
        suggestedImportance: null,
        labelSource: 'fallback',
        message,
        now,
      })
      this.replaceAiLabelLinks(message.id, classification.category, 'fallback', now)
      this.db
        .prepare("UPDATE messages SET importance = COALESCE(importance, 'medium'), ai_status = 'fallback', updated_at = ? WHERE id = ?")
        .run(now, message.id)
    })()
    return {
      messageId: message.id,
      status: 'labeled',
      source: 'fallback',
      category: classification.category,
      importance: 'medium',
      confidence: null,
      reason,
      retries: 0,
    }
  }

  private buildSystemPrompt(samples: CorrectionSampleDto[]): string {
    const lines = [
      '你是一名邮件分类助理。请判断邮件的预置分类、重要度、置信度与判断依据，只输出一个 JSON 对象，不要输出 Markdown 代码块或额外说明。',
      'JSON 结构：{ "category": "待处理|需回复|通知|账单|会议|推广|其他", "importance": "高|中|低", "confidence": 0.0-1.0, "reason": "判断依据短句（不超过 60 字）" }',
      '分类说明：待处理=需要我处理或跟进；需回复=需要我回复；通知=系统或事务通知；账单=账单/发票/付款；会议=会议邀请或日程；推广=营销推广；其他=无法归类。',
      '重要度说明：高=紧急且重要或涉及截止与金额；中=需要关注但不紧急；低=可忽略或群发。',
      `置信度低于 ${this.confidenceThreshold()} 时会被标记为待人工判断，请不要虚报置信度。`,
    ]
    if (samples.length > 0) {
      lines.push('', '用户历史修正样例（请参考以贴合用户分类习惯）：')
      for (const sample of samples.slice(0, MAX_CORRECTION_SAMPLES)) {
        const importanceText = sample.correctedImportance
          ? IMPORTANCE_REVERSE[sample.correctedImportance]
          : '无'
        lines.push(
          `- 摘要：${sample.snippet || '（无摘要）'} → 分类：${sample.correctedCategory ?? '无'}；重要度：${importanceText}`,
        )
      }
    }
    return lines.join('\n')
  }

  private buildMessages(
    target: ResolvedChatTarget,
    messages: ChatMessage[],
    signal?: AbortSignal,
  ) {
    return {
      baseUrl: target.baseUrl,
      allowLocalGateway: target.allowLocalGateway,
      apiKey: target.apiKey,
      model: target.model,
      messages,
      responseFormat: 'json_object' as const,
      ...(signal ? { signal } : {}),
      taskType: 'summary_label',
      usageMeta: {
        providerId: target.providerId,
        providerName: target.providerName,
        taskType: 'summary_label',
        thinkingEnabled: target.thinking.enabled,
        thinkingDepth: target.thinking.depth,
      },
      ...(Object.keys(target.thinking.params).length > 0 ? { thinkingParams: target.thinking.params } : {}),
      ...(target.thinking.promptHint ? { thinkingPromptHint: target.thinking.promptHint } : {}),
      ...(target.thinking.notice ? { thinkingFallbackNotice: target.thinking.notice } : {}),
    }
  }

  private async callModel(input: {
    target: ResolvedChatTarget
    message: MessageRow
    samples: CorrectionSampleDto[]
  }): Promise<ModelCallOutcome> {
    const body = input.message.body_text ?? input.message.snippet ?? ''
    const truncatedBody = body.length > LABEL_BODY_LIMIT ? body.slice(0, LABEL_BODY_LIMIT) : body
    const rawUserContent = [
      `发件人：${parseSenderName(input.message.from_json)}`,
      `主题：${input.message.subject}`,
      `时间：${new Date(input.message.sent_at || input.message.received_at).toISOString()}`,
      `正文（超过 ${LABEL_BODY_LIMIT} 字已截断）：`,
      truncatedBody,
    ].join('\n')
    const redaction = createOutboundRedaction(this.db, DEFAULT_REDACTION_RULES)
    const system = this.buildSystemPrompt(input.samples)
    const messages: ChatMessage[] = [
      { role: 'system', content: system },
      { role: 'user', content: redaction.redactText(rawUserContent) },
    ]
    let retries = 0
    while (true) {
      let resultText: string
      try {
        const result = await this.providers.gateway.run(this.buildMessages(input.target, messages))
        resultText = result.text
      } catch (error) {
        if (error instanceof AiError) {
          return { ok: false, retries, error: error.message }
        }
        return { ok: false, retries, error: error instanceof Error ? error.message : '未知错误' }
      }
      const restored = redaction.restore(resultText)
      const parsed = parseJsonLoose(restored)
      try {
        const value = validateLabelOutput(parsed)
        return { ok: true, value, retries, model: input.target.model }
      } catch (error) {
        const message = error instanceof Error ? error.message : '输出不符合约定结构'
        if (retries >= 1) return { ok: false, retries, error: `模型输出校验失败：${message}` }
        retries += 1
        messages.push(
          { role: 'assistant', content: resultText },
          {
            role: 'user',
            content: `上一次输出不符合约定 JSON（${message}）。请只返回符合约定结构的 JSON 对象，不要包含代码块或多余说明。`,
          },
        )
      }
    }
  }
}
