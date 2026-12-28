import type Database from 'better-sqlite3'
import { DEFAULT_REDACTION_RULES, RedactionSession, type RedactionRule } from './redaction'

export type OutboundScope = 'text' | 'attachment'

export interface OutboundRedactionSettings {
  enabled: boolean
  attachmentsOnly: boolean
}

export interface OutboundRedaction {
  readonly enabled: boolean
  readonly attachmentsOnly: boolean
  redact(text: string, scope?: OutboundScope): string
  redactText(text: string): string
  redactAttachment(text: string): string
  restore(text: string): string
}

export interface RedactOutboundValueOptions {
  defaultScope?: OutboundScope
}

const ATTACHMENT_CONTAINER_KEY = /^(attachments?|attachment_?texts?|attachment_?names?|attachmentNames)$/i
const ATTACHMENT_TEXT_KEY = /^(attachment_?text|extracted_?text|extraction_?text)$/i
const ATTACHMENT_FIELD_KEY = /^(text|filename)$/i

function readBooleanSetting(db: Database.Database, key: string, fallback: boolean): boolean {
  const row = db.prepare('SELECT value_json FROM app_settings WHERE key = ?').get(key) as
    | { value_json: string }
    | undefined
  if (!row) return fallback
  try {
    const value = JSON.parse(row.value_json) as unknown
    return typeof value === 'boolean' ? value : fallback
  } catch {
    return fallback
  }
}

export function getOutboundRedactionSettings(db: Database.Database): OutboundRedactionSettings {
  return {
    enabled: readBooleanSetting(db, 'redaction_enabled', true),
    attachmentsOnly: readBooleanSetting(db, 'redaction_attachments_only', false),
  }
}

export function createOutboundRedactionFromSettings(
  settings: OutboundRedactionSettings,
  rules: RedactionRule[] = DEFAULT_REDACTION_RULES,
): OutboundRedaction {
  const session = new RedactionSession(rules)
  const enabled = settings.enabled
  const attachmentsOnly = settings.enabled && settings.attachmentsOnly
  const redact = (text: string, scope: OutboundScope = 'text'): string => {
    if (!text || !enabled) return text
    if (attachmentsOnly && scope !== 'attachment') return text
    return session.redact(text)
  }
  return {
    enabled,
    attachmentsOnly,
    redact,
    redactText: (text) => redact(text, 'text'),
    redactAttachment: (text) => redact(text, 'attachment'),
    restore: (text) => (text && session.mapping.length > 0 ? session.restore(text).text : text),
  }
}

export function createOutboundRedaction(
  db: Database.Database,
  rules: RedactionRule[] = DEFAULT_REDACTION_RULES,
): OutboundRedaction {
  return createOutboundRedactionFromSettings(getOutboundRedactionSettings(db), rules)
}

/**
 * 递归脱敏将发送给模型的结构化载荷，保持占位符映射与同一次请求一致。
 * 附件文本字段使用 attachment 作用域，用于支持"仅脱敏附件文本"选项。
 */
export function redactOutboundValue(
  value: unknown,
  redaction: OutboundRedaction,
  options: RedactOutboundValueOptions = {},
): unknown {
  return redactValue(value, redaction, options.defaultScope ?? 'text', options.defaultScope === 'attachment')
}

function redactValue(
  value: unknown,
  redaction: OutboundRedaction,
  defaultScope: OutboundScope,
  attachmentContext: boolean,
): unknown {
  if (typeof value === 'string') {
    const scope: OutboundScope =
      defaultScope === 'attachment' || attachmentContext ? 'attachment' : 'text'
    return redaction.redact(value, scope)
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, redaction, defaultScope, attachmentContext))
  }
  if (!value || typeof value !== 'object') return value
  const result: Record<string, unknown> = {}
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const isAttachmentContainer = ATTACHMENT_CONTAINER_KEY.test(key)
    const isAttachmentText = ATTACHMENT_TEXT_KEY.test(key)
    const childAttachmentContext = attachmentContext || isAttachmentContainer
    const childScope: OutboundScope =
      defaultScope === 'attachment' || isAttachmentText || (childAttachmentContext && ATTACHMENT_FIELD_KEY.test(key))
        ? 'attachment'
        : 'text'
    result[key] = redactValue(child, redaction, childScope, childAttachmentContext)
  }
  return result
}

export interface IncrementalRestorer {
  push(delta: string): string
  flush(): string
  readonly text: string
}

/**
 * 用于流式响应：延迟不完整占位符的还原输出，避免把【手机号_...】拆分后误发给界面。
 */
export function createIncrementalRestorer(redaction: OutboundRedaction): IncrementalRestorer {
  let raw = ''
  let emitted = ''
  const restoreSafePrefix = (): string => {
    const lastOpen = raw.lastIndexOf('【')
    const lastClose = raw.lastIndexOf('】')
    const cut = lastOpen > lastClose ? lastOpen : raw.length
    return redaction.restore(raw.slice(0, cut))
  }
  return {
    push(delta: string): string {
      if (!delta) return ''
      raw += delta
      const next = restoreSafePrefix()
      if (!next.startsWith(emitted)) return ''
      const out = next.slice(emitted.length)
      emitted = next
      return out
    },
    flush(): string {
      const full = redaction.restore(raw)
      if (full === emitted) return ''
      const out = full.startsWith(emitted) ? full.slice(emitted.length) : full
      emitted = full
      return out
    },
    get text(): string {
      return redaction.restore(raw)
    },
  }
}
