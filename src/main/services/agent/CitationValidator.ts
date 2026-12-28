import type { AgentCitation } from '../../../shared/agentContracts'

export interface CitationSource {
  id: string
  subject: string
  from: string
  sentAt: number
  snippet?: string
  contentHash?: string
}

export interface CitationRegistry {
  sources: CitationSource[]
  byNumber: Map<number, AgentCitation>
  byId: Map<string, AgentCitation>
  numberById: Map<string, number>
}

export interface CitationValidationResult {
  text: string
  citations: AgentCitation[]
  removed: number[]
}

export const NO_BASIS_TEXT = '未找到相关依据。'

const CITATION_MARKER = /[[［【]\s*(\d+(?:\s*[,，]\s*\d+)*)\s*[\]］】]/g

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

function addressText(value: unknown): string {
  if (typeof value === 'string') return value
  const record = asRecord(value)
  if (!record) return ''
  const name = typeof record.name === 'string' ? record.name.trim() : ''
  const email = typeof record.email === 'string' ? record.email.trim() : ''
  return name || email
}

function toSource(record: Record<string, unknown>): CitationSource | null {
  const id =
    typeof record.id === 'string'
      ? record.id
      : typeof record.messageId === 'string'
        ? record.messageId
        : typeof record.message_id === 'string'
          ? record.message_id
          : ''
  if (!id) return null
  const subject = typeof record.subject === 'string' ? record.subject : ''
  const hasMailShape =
    typeof record.subject === 'string' &&
    (record.from !== undefined ||
      typeof record.sentAt === 'number' ||
      typeof record.sent_at === 'number' ||
      record.messageId !== undefined ||
      record.message_id !== undefined ||
      record.id !== undefined)
  if (!hasMailShape) return null
  const sentAtRaw = record.sentAt ?? record.sent_at ?? record.lastAt ?? record.createdAt
  const sentAt = typeof sentAtRaw === 'number' ? sentAtRaw : 0
  const from = addressText(record.from) || (typeof record.fromName === 'string' ? record.fromName : '') || '未知发件人'
  const snippetRaw = record.snippet
  return {
    id,
    subject,
    from,
    sentAt,
    ...(typeof snippetRaw === 'string' && snippetRaw ? { snippet: snippetRaw.slice(0, 200) } : {}),
  }
}

export function collectCitationSources(data: unknown, depth = 0, seen = new Set<unknown>()): CitationSource[] {
  if (depth > 8 || data == null) return []
  if (Array.isArray(data)) {
    const result: CitationSource[] = []
    for (const item of data) result.push(...collectCitationSources(item, depth + 1, seen))
    return result
  }
  const record = asRecord(data)
  if (!record) return []
  if (seen.has(record)) return []
  seen.add(record)
  const result: CitationSource[] = []
  const direct = toSource(record)
  if (direct) result.push(direct)
  for (const value of Object.values(record)) {
    if (value && typeof value === 'object') {
      result.push(...collectCitationSources(value, depth + 1, seen))
    }
  }
  return result
}

export function buildCitationRegistry(inputs: Array<CitationSource | unknown>): CitationRegistry {
  const unique: CitationSource[] = []
  const byIdSource = new Map<string, CitationSource>()
  const push = (source: CitationSource) => {
    const id = source.id.trim()
    if (!id) return
    const existing = byIdSource.get(id)
    if (existing) {
      if (source.subject && source.subject.length > existing.subject.length) existing.subject = source.subject
      if ((!existing.from || existing.from === '未知发件人') && source.from) existing.from = source.from
      if (!existing.sentAt && source.sentAt) existing.sentAt = source.sentAt
      if (!existing.snippet && source.snippet) existing.snippet = source.snippet
      if (!existing.contentHash && source.contentHash) existing.contentHash = source.contentHash
      return
    }
    const normalized = { ...source, id }
    byIdSource.set(id, normalized)
    unique.push(normalized)
  }
  for (const input of inputs) {
    if (input && typeof input === 'object' && !Array.isArray(input) && 'id' in input && 'subject' in input && 'from' in input) {
      const source = input as CitationSource
      if (typeof source.id === 'string' && typeof source.subject === 'string' && typeof source.from === 'string' && typeof source.sentAt === 'number') {
        push(source)
        continue
      }
    }
    for (const source of collectCitationSources(input)) push(source)
  }
  const byNumber = new Map<number, AgentCitation>()
  const byId = new Map<string, AgentCitation>()
  const numberById = new Map<string, number>()
  unique.forEach((source, index) => {
    const n = index + 1
    const citation: AgentCitation = {
      n,
      messageId: source.id,
      subject: source.subject,
      from: source.from,
      sentAt: source.sentAt,
      ...(source.snippet ? { snippet: source.snippet } : {}),
      ...(source.contentHash ? { contentHash: source.contentHash } : {}),
    }
    byNumber.set(n, citation)
    byId.set(source.id, citation)
    numberById.set(source.id, n)
  })
  return { sources: unique, byNumber, byId, numberById }
}

function parseMarkerNumbers(raw: string): number[] {
  return raw
    .split(/[,，]/)
    .map((part) => Number.parseInt(part.trim(), 10))
    .filter((value) => Number.isFinite(value) && value > 0)
}

export function validateCitations(text: string, registry: CitationRegistry): CitationValidationResult {
  const removed: number[] = []
  const usedNumbers = new Set<number>()
  const lines = text.split('\n')
  const outputLines: string[] = []
  for (const line of lines) {
    let hadMarker = false
    let hadValid = false
    const replaced = line.replace(CITATION_MARKER, (_match, raw: string) => {
      hadMarker = true
      const numbers = parseMarkerNumbers(raw)
      const valid: number[] = []
      for (const number of numbers) {
        if (registry.byNumber.has(number)) {
          valid.push(number)
          usedNumbers.add(number)
          hadValid = true
        } else {
          removed.push(number)
        }
      }
      return valid.map((number) => `[${number}]`).join('')
    })
    if (hadMarker && !hadValid) {
      const trimmed = replaced.trim()
      outputLines.push(trimmed.length === 0 || /^[，。；：、\s]+$/.test(trimmed) ? NO_BASIS_TEXT : NO_BASIS_TEXT)
    } else {
      outputLines.push(replaced)
    }
  }
  const citations = [...usedNumbers]
    .sort((a, b) => a - b)
    .map((n) => registry.byNumber.get(n))
    .filter((item): item is AgentCitation => Boolean(item))
  const uniqueRemoved = [...new Set(removed)]
  return { text: outputLines.join('\n').trim(), citations, removed: uniqueRemoved }
}

export function validateStructuredText(text: string, registry: CitationRegistry): CitationValidationResult {
  return validateCitations(text, registry)
}

export function stripInvalidCitations(text: string, registry: CitationRegistry): string {
  return validateCitations(text, registry).text
}

export function formatCitationList(citations: AgentCitation[]): string {
  return citations
    .map((citation) => {
      const from = citation.from || '未知发件人'
      const subject = citation.subject || '（无主题）'
      return `[${citation.n}] ${from} · ${subject}`
    })
    .join('\n')
}

export function mergeCitationRegistries(registries: CitationRegistry[]): CitationRegistry {
  return buildCitationRegistry(registries.flatMap((registry) => registry.sources))
}
