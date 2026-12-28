export const SIGNATURES_SETTING_KEY = 'ui.signatures'
export const TEMPLATES_SETTING_KEY = 'ui.templates'
export const COMPOSE_PREFERENCES_SETTING_KEY = 'ui.compose.preferences'

export interface MailSignature {
  id: string
  name: string
  account: string
  scene: string
  content: string
}

export interface MailTemplate {
  id: string
  name: string
  category: string
  scope: string
  subject: string
  body: string
}

export interface ComposePreferences {
  defaultAccountId: string
  quoteOriginal: boolean
  afterSend: 'list' | 'stay'
  attachmentLimitMb: number
  defaultBodyMode: 'html' | 'plain'
}

export const DEFAULT_COMPOSE_PREFERENCES: ComposePreferences = {
  defaultAccountId: '',
  quoteOriginal: true,
  afterSend: 'list',
  attachmentLimitMb: 25,
  defaultBodyMode: 'html',
}

const MAX_LIBRARY_ITEMS = 100

function text(value: unknown, fallback = '', maxLength = 20_000): string {
  return typeof value === 'string' ? value.slice(0, maxLength) : fallback
}

/** 设置值来自磁盘/渲染层，读取时必须做结构与长度校验，不能直接信任 JSON 数组。 */
export function normalizeSignatures(value: unknown): MailSignature[] {
  if (!Array.isArray(value)) return []
  const result: MailSignature[] = []
  for (const item of value.slice(0, MAX_LIBRARY_ITEMS)) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const id = text(record.id, '', 200).trim()
    const name = text(record.name, '', 120).trim()
    if (!id || !name) continue
    result.push({
      id,
      name,
      account: text(record.account, '全部账号', 120).trim() || '全部账号',
      scene: text(record.scene, '新邮件 / 回复', 120).trim() || '新邮件 / 回复',
      content: text(record.content, '', 20_000),
    })
  }
  return result
}

export function normalizeTemplates(value: unknown): MailTemplate[] {
  if (!Array.isArray(value)) return []
  const result: MailTemplate[] = []
  for (const item of value.slice(0, MAX_LIBRARY_ITEMS)) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const id = text(record.id, '', 200).trim()
    const name = text(record.name, '', 120).trim()
    if (!id || !name) continue
    result.push({
      id,
      name,
      category: text(record.category, '通用', 80).trim() || '通用',
      scope: text(record.scope, '全部账号', 120).trim() || '全部账号',
      subject: text(record.subject, '', 500),
      body: text(record.body, '', 20_000),
    })
  }
  return result
}

export function upsertTemplate(templates: MailTemplate[], template: MailTemplate): MailTemplate[] {
  return templates.some((item) => item.id === template.id)
    ? templates.map((item) => (item.id === template.id ? template : item))
    : [...templates, template]
}

export function normalizeComposePreferences(value: unknown): ComposePreferences {
  if (!value || typeof value !== 'object') return { ...DEFAULT_COMPOSE_PREFERENCES }
  const record = value as Record<string, unknown>
  return {
    defaultAccountId: text(record.defaultAccountId, '', 200).trim(),
    quoteOriginal: typeof record.quoteOriginal === 'boolean'
      ? record.quoteOriginal
      : DEFAULT_COMPOSE_PREFERENCES.quoteOriginal,
    afterSend: record.afterSend === 'stay' ? 'stay' : 'list',
    attachmentLimitMb:
      typeof record.attachmentLimitMb === 'number' && Number.isFinite(record.attachmentLimitMb)
        ? Math.min(25, Math.max(1, Math.round(record.attachmentLimitMb)))
        : DEFAULT_COMPOSE_PREFERENCES.attachmentLimitMb,
    defaultBodyMode: record.defaultBodyMode === 'plain' ? 'plain' : 'html',
  }
}
