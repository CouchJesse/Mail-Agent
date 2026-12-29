import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'
import { computeContentHash, MailWriteService } from '../data-access/MailWriteService'
import { runExtractInWorker } from './extractWorkerRunner'

export const MAX_ATTACHMENT_TEXT_CHARS = 2 * 1024 * 1024
export const MAX_MESSAGE_TOTAL_TEXT_CHARS = 10 * 1024 * 1024
export const MAX_ATTACHMENT_INPUT_BYTES = 10 * 1024 * 1024

export type AttachmentKind = 'text' | 'html' | 'pdf' | 'docx' | 'xlsx' | 'image' | 'binary' | 'unknown'

export type ExtractStatus = 'done' | 'skipped' | 'failed'

export interface AttachmentTextResult {
  status: ExtractStatus
  extractor: string
  text: string
  truncated: boolean
  reason: string | null
  message: string | null
}

export interface AttachmentParsers {
  pdf?: (input: { buffer: Buffer; filename: string }) => Promise<string>
  docx?: (input: { buffer: Buffer; filename: string }) => Promise<string>
  xlsx?: (input: { buffer: Buffer; filename: string }) => Promise<string>
}

export interface AttachmentExtractOptions {
  parsers?: AttachmentParsers
  now?: () => number
  write?: MailWriteService
  maxAttachmentChars?: number
  maxMessageChars?: number
  maxInputBytes?: number
  extractInWorker?: (input: ExtractTextInput, maxChars: number) => Promise<AttachmentTextResult>
}

export interface AttachmentExtractOutcome {
  attachmentId: string
  status: ExtractStatus
  extractor: string
  text: string
  textLen: number
  truncated: boolean
  reason: string | null
  message: string | null
  contentHashChanged: boolean
}

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'svg', 'ico', 'heic', 'heif'])
const BINARY_EXTENSIONS = new Set([
  'exe', 'dll', 'sys', 'msi', 'bat', 'cmd', 'com', 'scr', 'ps1', 'vbs', 'jar', 'apk',
  'zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'cab', 'iso', 'dmg', 'bin', 'class', 'so', 'dylib',
])
const TEXT_EXTENSIONS = new Set(['txt', 'md', 'markdown', 'csv'])
const HTML_EXTENSIONS = new Set(['html', 'htm'])

function extensionOf(filename: string): string {
  const match = /\.([a-z0-9]+)$/i.exec(filename.trim())
  return match ? match[1].toLowerCase() : ''
}

export function detectAttachmentKind(filename: string, contentType?: string | null): AttachmentKind {
  const ext = extensionOf(filename)
  if (IMAGE_EXTENSIONS.has(ext)) return 'image'
  if (BINARY_EXTENSIONS.has(ext)) return 'binary'
  if (TEXT_EXTENSIONS.has(ext)) return 'text'
  if (HTML_EXTENSIONS.has(ext)) return 'html'
  if (ext === 'pdf') return 'pdf'
  if (ext === 'docx') return 'docx'
  if (ext === 'xlsx' || ext === 'xls') return 'xlsx'
  const type = (contentType ?? '').toLowerCase()
  if (type.startsWith('image/')) return 'image'
  if (type === 'text/html' || type === 'application/xhtml+xml') return 'html'
  if (type === 'application/pdf') return 'pdf'
  if (type.startsWith('text/')) return 'text'
  return 'unknown'
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
    .replace(/&#(\d+);/g, (_match, dec: string) => {
      const code = Number.parseInt(dec, 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
}

export function htmlToText(html: string): string {
  const withoutScripts = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
  const withBreaks = withoutScripts
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|tr|section|article|header|footer|blockquote|pre)>/gi, '\n')
    .replace(/<(p|div|h[1-6]|li|tr|section|article|header|footer|blockquote|pre)\b[^>]*>/gi, '\n')
  const withoutTags = withBreaks.replace(/<[^>]+>/g, ' ')
  const decoded = decodeHtmlEntities(withoutTags)
  return decoded
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v]+/g, ' ').trim())
    .filter((line, index, lines) => line.length > 0 || (index > 0 && lines[index - 1].length > 0))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

interface PdfParseModule {
  PDFParse?: new (options: { data: Buffer }) => {
    getText(): Promise<{ text?: string }>
    destroy(): Promise<void>
  }
}

async function defaultPdfParser({ buffer }: { buffer: Buffer }): Promise<string> {
  const mod = (await import('pdf-parse')) as unknown as PdfParseModule
  const Ctor = mod.PDFParse
  if (!Ctor) throw new Error('pdf-parse 不可用')
  const parser = new Ctor({ data: buffer })
  try {
    const result = await parser.getText()
    return result.text ?? ''
  } finally {
    await parser.destroy().catch(() => undefined)
  }
}

interface MammothModule {
  extractRawText?: (input: { buffer: Buffer }) => Promise<{ value?: string }>
  default?: { extractRawText?: (input: { buffer: Buffer }) => Promise<{ value?: string }> }
}

async function defaultDocxParser({ buffer }: { buffer: Buffer }): Promise<string> {
  const mod = (await import('mammoth')) as unknown as MammothModule
  const extractRawText = mod.extractRawText ?? mod.default?.extractRawText
  if (!extractRawText) throw new Error('mammoth 不可用')
  const result = await extractRawText({ buffer })
  return result.value ?? ''
}

interface XlsxSheet {
  name?: string
  sheet?: string
  data?: Array<Array<unknown>>
}

type ReadXlsxFile = (
  input: Buffer,
  options?: { trim?: boolean },
) => Promise<XlsxSheet[]>

interface ReadXlsxModule {
  default?: ReadXlsxFile
  readXlsxFile?: ReadXlsxFile
}

function formatXlsxSheet(sheet: XlsxSheet): string {
  const name = sheet.name ?? sheet.sheet ?? 'Sheet'
  const rows = (sheet.data ?? []).map((row) =>
    row
      .map((cell) => {
        if (cell === null || cell === undefined) return ''
        if (cell instanceof Date) return cell.toISOString()
        return String(cell)
      })
      .join(','),
  )
  return `${name}\n${rows.join('\n')}`
}

async function defaultXlsxParser({ buffer }: { buffer: Buffer }): Promise<string> {
  const mod = (await import('read-excel-file/node')) as unknown as ReadXlsxModule
  const readXlsxFile = mod.default ?? mod.readXlsxFile
  if (typeof readXlsxFile !== 'function') throw new Error('xlsx 解析器不可用')
  const sheets = await readXlsxFile(buffer, { trim: true })
  return sheets.map(formatXlsxSheet).join('\n\n')
}

function defaultParsers(): Required<AttachmentParsers> {
  return {
    pdf: defaultPdfParser,
    docx: defaultDocxParser,
    xlsx: defaultXlsxParser,
  }
}

export interface ExtractTextInput {
  filename: string
  contentType?: string | null
  content: Buffer | Uint8Array | string
}

export async function extractTextFromBuffer(
  input: ExtractTextInput,
  parsers: AttachmentParsers = {},
  maxChars: number = MAX_ATTACHMENT_TEXT_CHARS,
  options: { maxInputBytes?: number } = {},
): Promise<AttachmentTextResult> {
  const kind = detectAttachmentKind(input.filename, input.contentType)
  const buffer = Buffer.isBuffer(input.content)
    ? input.content
    : typeof input.content === 'string'
      ? Buffer.from(input.content, 'utf8')
      : Buffer.from(input.content)

  const skipped = (reason: string, message: string): AttachmentTextResult => ({
    status: 'skipped',
    extractor: 'none',
    text: '',
    truncated: false,
    reason,
    message,
  })
  const failed = (extractor: string, reason: string, message: string): AttachmentTextResult => ({
    status: 'failed',
    extractor,
    text: '',
    truncated: false,
    reason,
    message,
  })

  if (buffer.byteLength > (options.maxInputBytes ?? MAX_ATTACHMENT_INPUT_BYTES)) {
    return skipped('input_too_large', '附件超过解析大小上限，未解析')
  }
  if (kind === 'image') return skipped('unsupported_image', '图片文件不解析（OCR 不在当前版本范围）')
  if (kind === 'binary') return skipped('unsupported_binary', '可执行文件或压缩包不解析')
  if (kind === 'unknown') return skipped('unsupported_type', '不支持的附件类型')

  let extractor = extensionOf(input.filename) || kind
  let rawText = ''
  try {
    if (kind === 'text') {
      rawText = buffer.toString('utf8').replace(/^\uFEFF/, '')
    } else if (kind === 'html') {
      extractor = 'html'
      rawText = htmlToText(buffer.toString('utf8').replace(/^\uFEFF/, ''))
    } else {
      const merged = { ...defaultParsers(), ...parsers }
      extractor = kind
      if (kind === 'pdf') rawText = await merged.pdf({ buffer, filename: input.filename })
      else if (kind === 'docx') rawText = await merged.docx({ buffer, filename: input.filename })
      else rawText = await merged.xlsx({ buffer, filename: input.filename })
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/password|encrypt|加密/i.test(message)) {
      return failed(extractor, 'encrypted', '文件已加密，无法解析')
    }
    return failed(extractor, 'parse_error', `解析失败：${message}`)
  }

  if (!rawText || rawText.trim().length === 0) {
    return skipped('no_text', '未提取到可读文本')
  }

  let text = rawText
  let truncated = false
  let reason: string | null = null
  if (text.length > maxChars) {
    text = text.slice(0, maxChars)
    truncated = true
    reason = 'truncated'
  }
  return { status: 'done', extractor, text, truncated, reason, message: null }
}

interface AttachmentRow {
  id: string
  message_id: string
  filename: string
  content_type: string | null
}

interface AttachmentTextRow {
  rowid: number
  text: string | null
  status: string
}

interface CachedAttachmentTextRow {
  status: string
  text: string | null
  text_len: number
  extractor: string | null
  error: string | null
  source_hash: string | null
}

export class AttachmentExtractService {
  private readonly parsers: AttachmentParsers
  private readonly now: () => number
  private readonly write: MailWriteService
  private readonly maxAttachmentChars: number
  private readonly maxMessageChars: number
  private readonly maxInputBytes: number
  private readonly extractInWorker: (input: ExtractTextInput, maxChars: number) => Promise<AttachmentTextResult>

  constructor(private readonly db: Database.Database, options: AttachmentExtractOptions = {}) {
    this.parsers = options.parsers ?? {}
    this.now = options.now ?? Date.now
    this.write = options.write ?? new MailWriteService(db)
    this.maxAttachmentChars = options.maxAttachmentChars ?? MAX_ATTACHMENT_TEXT_CHARS
    this.maxMessageChars = options.maxMessageChars ?? MAX_MESSAGE_TOTAL_TEXT_CHARS
    this.maxInputBytes = options.maxInputBytes ?? MAX_ATTACHMENT_INPUT_BYTES
    this.extractInWorker = options.extractInWorker ?? ((input, maxChars) => runExtractInWorker(input, maxChars))
  }

  isAttachmentAnalysisEnabled(): boolean {
    const row = this.db.prepare("SELECT value_json FROM app_settings WHERE key = 'attachment_analysis'").get() as
      | { value_json: string }
      | undefined
    if (!row) return true
    try {
      return JSON.parse(row.value_json) !== false
    } catch {
      return true
    }
  }

  markQueued(attachmentId: string): void {
    const now = this.now()
    this.db.prepare("UPDATE attachments SET text_status = 'queued', updated_at = ? WHERE id = ?").run(now, attachmentId)
  }

  private findCachedText(attachmentId: string, content: Buffer | Uint8Array | string): CachedAttachmentTextRow | null {
    const row = this.db
      .prepare(
        'SELECT status, text, text_len, extractor, error, source_hash FROM attachment_texts WHERE attachment_id = ?',
      )
      .get(attachmentId) as CachedAttachmentTextRow | undefined
    if (!row || row.status !== 'done' || !row.text) return null
    const sourceHash = createHash('sha256').update(content).digest('hex')
    return row.source_hash === sourceHash ? row : null
  }

  /**
   * 手动预览可使用已落库的文本缓存；缓存只在源文件哈希一致且上次提取成功时命中。
   * 是否允许把文本用于 AI 分析由 attachment_analysis 设置控制，不阻止人工预览本身。
   */
  getCachedText(attachmentId: string, content: Buffer | Uint8Array | string): AttachmentTextResult | null {
    const row = this.findCachedText(attachmentId, content)
    if (!row) return null
    const truncated = row.error === 'truncated' || row.error === 'total_limit'
    return {
      status: 'done',
      extractor: row.extractor ?? 'unknown',
      text: row.text ?? '',
      truncated,
      reason: truncated ? row.error : null,
      message: null,
    }
  }

  clearAttachmentTextCache(): number {
    const rows = this.db
      .prepare("SELECT attachment_id, message_id, rowid AS rowid, text FROM attachment_texts")
      .all() as Array<{ attachment_id: string; message_id: string; rowid: number; text: string | null }>
    if (rows.length === 0) return 0
    const affected = new Set<string>()
    const now = this.now()
    this.db.transaction(() => {
      for (const row of rows) {
        affected.add(row.message_id)
        if (!row.text) continue
        try {
          this.db
            .prepare("INSERT INTO attachment_texts_fts(attachment_texts_fts, rowid, text) VALUES('delete', ?, ?)")
            .run(row.rowid, row.text)
        } catch {
          // 旧索引不存在时忽略；随后由设置层重建索引。
        }
      }
      this.db.prepare('DELETE FROM attachment_texts').run()
      this.db
        .prepare("UPDATE attachments SET text_status = 'none', updated_at = ? WHERE text_status <> 'none'")
        .run(now)
      for (const messageId of affected) this.recomputeMessageHash(messageId)
    })()
    return rows.length
  }

  async extractAttachment(attachmentId: string, content: Buffer | Uint8Array | string): Promise<AttachmentExtractOutcome> {
    const attachment = this.db
      .prepare('SELECT id, message_id, filename, content_type FROM attachments WHERE id = ?')
      .get(attachmentId) as AttachmentRow | undefined
    if (!attachment) throw new Error('附件不存在')

    const enabled = this.isAttachmentAnalysisEnabled()
    if (enabled) {
      const cached = this.findCachedText(attachmentId, content)
      if (cached) {
        const truncated = cached.error === 'truncated' || cached.error === 'total_limit'
        return {
          attachmentId,
          status: 'done',
          extractor: cached.extractor ?? 'unknown',
          text: cached.text ?? '',
          textLen: cached.text_len,
          truncated,
          reason: truncated ? cached.error : null,
          message: null,
          contentHashChanged: false,
        }
      }
    }
    this.markQueued(attachmentId)

    let result: AttachmentTextResult
    if (!enabled) {
      result = {
        status: 'skipped',
        extractor: 'none',
        text: '',
        truncated: false,
        reason: 'attachment_analysis_disabled',
        message: '附件内容分析已关闭，未提取文本',
      }
    } else {
      const input: ExtractTextInput = {
        filename: attachment.filename,
        contentType: attachment.content_type,
        content,
      }
      const kind = detectAttachmentKind(attachment.filename, attachment.content_type)
      const bufferSize =
        typeof content === 'string'
          ? Buffer.byteLength(content, 'utf8')
          : content.byteLength
      const hasCustomParser =
        (kind === 'pdf' && this.parsers.pdf) ||
        (kind === 'docx' && this.parsers.docx) ||
        (kind === 'xlsx' && this.parsers.xlsx)
      if (bufferSize > this.maxInputBytes) {
        result = {
          status: 'skipped',
          extractor: 'none',
          text: '',
          truncated: false,
          reason: 'input_too_large',
          message: '附件超过解析大小上限，未解析',
        }
      } else if ((kind === 'pdf' || kind === 'docx' || kind === 'xlsx') && !hasCustomParser) {
        result = await this.extractInWorker(input, this.maxAttachmentChars)
      } else {
        result = await extractTextFromBuffer(input, this.parsers, this.maxAttachmentChars, {
          maxInputBytes: this.maxInputBytes,
        })
      }
    }

    let status: ExtractStatus = result.status
    let text = result.status === 'done' ? result.text : ''
    let truncated = result.truncated
    let reason = result.reason
    let message = result.message

    if (status === 'done' && text.length > 0) {
      const existing = this.db
        .prepare(
          "SELECT COALESCE(SUM(text_len), 0) AS total FROM attachment_texts WHERE message_id = ? AND status = 'done' AND attachment_id != ?",
        )
        .get(attachment.message_id, attachmentId) as { total: number }
      const remaining = this.maxMessageChars - existing.total
      if (remaining <= 0) {
        status = 'skipped'
        text = ''
        truncated = false
        reason = 'message_limit_exceeded'
        message = '单封邮件附件文本总量已达上限，已跳过'
      } else if (text.length > remaining) {
        text = text.slice(0, remaining)
        truncated = true
        reason = 'total_limit'
      }
    }

    const outcome: AttachmentExtractOutcome = {
      attachmentId,
      status,
      extractor: result.extractor,
      text,
      textLen: status === 'done' ? text.length : 0,
      truncated,
      reason,
      message,
      contentHashChanged: false,
    }

    this.db.transaction(() => {
      const previous = this.db
        .prepare('SELECT rowid AS rowid, text, status FROM attachment_texts WHERE attachment_id = ?')
        .get(attachmentId) as AttachmentTextRow | undefined
      const now = this.now()
      const storedText = status === 'done' && text.length > 0 ? text : null
      const textHash = storedText ? createHash('sha256').update(storedText).digest('hex') : null
      const sourceHash = createHash('sha256').update(content).digest('hex')
      const errorText =
        status === 'done'
          ? truncated
            ? 'truncated'
            : null
          : message ?? reason ?? null

      this.db
        .prepare(
          `INSERT INTO attachment_texts(attachment_id, message_id, status, text, text_len, text_hash, extractor, error, extracted_at, source_hash)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(attachment_id) DO UPDATE SET
              message_id = excluded.message_id, status = excluded.status, text = excluded.text,
              text_len = excluded.text_len, text_hash = excluded.text_hash, extractor = excluded.extractor,
              error = excluded.error, extracted_at = excluded.extracted_at, source_hash = excluded.source_hash`,
        )
        .run(
          attachmentId,
          attachment.message_id,
          status,
          storedText,
          storedText ? storedText.length : 0,
          textHash,
          result.extractor,
          errorText,
          now,
          sourceHash,
        )

      const saved = this.db
        .prepare('SELECT rowid AS rowid FROM attachment_texts WHERE attachment_id = ?')
        .get(attachmentId) as { rowid: number }
      if (previous?.text) {
        try {
          this.db
            .prepare("INSERT INTO attachment_texts_fts(attachment_texts_fts, rowid, text) VALUES('delete', ?, ?)")
            .run(previous.rowid, previous.text)
        } catch {
          // 旧索引不存在时忽略
        }
      }
      if (storedText) {
        this.db
          .prepare('INSERT INTO attachment_texts_fts(rowid, text) VALUES (?, ?)')
          .run(saved.rowid, storedText)
      }

      this.db
        .prepare('UPDATE attachments SET text_status = ?, updated_at = ? WHERE id = ?')
        .run(status, now, attachmentId)

      outcome.contentHashChanged = this.recomputeMessageHash(attachment.message_id)
    })()

    return outcome
  }

  setAttachmentAnalysis(enabled: boolean): void {
    const now = this.now()
    this.db.transaction(() => {
      this.db
        .prepare(
          "INSERT INTO app_settings(key, value_json) VALUES ('attachment_analysis', ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
        )
        .run(JSON.stringify(enabled))
      if (enabled) return

      const affected = new Set<string>()
      const rows = this.db
        .prepare('SELECT attachment_id, message_id, rowid AS rowid, text, status FROM attachment_texts')
        .all() as Array<{ attachment_id: string; message_id: string; rowid: number; text: string | null; status: string }>
      for (const row of rows) {
        if (row.text) {
          try {
            this.db
              .prepare("INSERT INTO attachment_texts_fts(attachment_texts_fts, rowid, text) VALUES('delete', ?, ?)")
              .run(row.rowid, row.text)
          } catch {
            // 索引不存在时忽略
          }
        }
        this.db
          .prepare(
            `UPDATE attachment_texts SET status = 'skipped', text = NULL, text_len = 0, text_hash = NULL, source_hash = NULL,
                error = '附件内容分析已关闭', extracted_at = ? WHERE attachment_id = ?`,
          )
          .run(now, row.attachment_id)
        this.db.prepare("UPDATE attachments SET text_status = 'skipped', updated_at = ? WHERE id = ?").run(now, row.attachment_id)
        affected.add(row.message_id)
      }

      const orphans = this.db
        .prepare("SELECT id, message_id FROM attachments WHERE text_status IN ('queued', 'done', 'failed')")
        .all() as Array<{ id: string; message_id: string }>
      for (const row of orphans) {
        this.db.prepare("UPDATE attachments SET text_status = 'skipped', updated_at = ? WHERE id = ?").run(now, row.id)
        affected.add(row.message_id)
      }

      for (const messageId of affected) {
        this.recomputeMessageHash(messageId)
      }
    })()
  }

  private combineAttachmentTextHash(messageId: string): string | undefined {
    const rows = this.db
      .prepare(
        "SELECT attachment_id, text_hash FROM attachment_texts WHERE message_id = ? AND status = 'done' AND text_hash IS NOT NULL ORDER BY attachment_id ASC",
      )
      .all(messageId) as Array<{ attachment_id: string; text_hash: string }>
    if (rows.length === 0) return undefined
    return createHash('sha256')
      .update(rows.map((row) => `${row.attachment_id}:${row.text_hash}`).join('\n'))
      .digest('hex')
  }

  private recomputeMessageHash(messageId: string): boolean {
    const message = this.db
      .prepare('SELECT subject, body_text, attachment_names, content_hash FROM messages WHERE id = ?')
      .get(messageId) as
      | { subject: string; body_text: string | null; attachment_names: string; content_hash: string | null }
      | undefined
    if (!message) return false
    let attachmentNames: string[] = []
    try {
      const parsed = JSON.parse(message.attachment_names) as unknown
      if (Array.isArray(parsed)) attachmentNames = parsed.filter((item): item is string => typeof item === 'string')
    } catch {
      attachmentNames = []
    }
    const attachmentTextHash = this.combineAttachmentTextHash(messageId)
    const nextHash = computeContentHash({
      subject: message.subject,
      bodyText: message.body_text ?? '',
      attachmentNames,
      attachmentTextHash,
    })
    if (nextHash === message.content_hash) return false
    const version = this.write.nextVersion()
    const now = this.now()
    this.db
      .prepare(
        'UPDATE messages SET content_hash = ?, ai_version = ai_version + 1, ai_summary_stale = 1, data_version = ?, updated_at = ? WHERE id = ?',
      )
      .run(nextHash, version, now, messageId)
    this.db
      .prepare('INSERT INTO data_change_log(entity_type, entity_id, change_type, version, created_at) VALUES (?, ?, ?, ?, ?)')
      .run('message', messageId, 'attachment_extract', version, now)
    return true
  }
}
