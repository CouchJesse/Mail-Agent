export interface RedactionRule {
  id: string
  label: string
  pattern: RegExp
}

export interface CustomRedactionRuleInput {
  id: string
  label: string
  pattern: string | RegExp
}

export interface RedactionMappingEntry {
  placeholder: string
  original: string
  type: string
}

export interface RedactionResult {
  text: string
  mapping: RedactionMappingEntry[]
}

export interface RestoreResult {
  text: string
  unresolvedPlaceholders: string[]
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export const DEFAULT_REDACTION_RULES: RedactionRule[] = [
  {
    id: 'id_card',
    label: '身份证',
    pattern: /(?<![0-9A-Za-z])[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?![0-9A-Za-z])/g,
  },
  {
    id: 'bank_card',
    label: '银行卡',
    pattern: /(?<![\dA-Za-z])(?:\d{16,19}|\d{4}(?:[ -]\d{4}){3}(?:[ -]\d{1,3})?)(?![\dA-Za-z])/g,
  },
  {
    id: 'phone',
    label: '手机号',
    pattern: /(?<![\dA-Za-z])1[3-9]\d{9}(?![\dA-Za-z])/g,
  },
  {
    id: 'email',
    label: '邮箱',
    pattern: /(?<![\w.%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?![\w-])/g,
  },
]

export function mergeRules(custom?: CustomRedactionRuleInput[]): RedactionRule[] {
  if (!custom || custom.length === 0) return DEFAULT_REDACTION_RULES
  const normalized: RedactionRule[] = []
  for (const rule of custom) {
    if (typeof rule.pattern === 'string') {
      try {
        normalized.push({ ...rule, pattern: new RegExp(rule.pattern, 'g') })
      } catch {
        normalized.push({ ...rule, pattern: new RegExp(escapeRegExp(rule.pattern), 'g') })
      }
    } else {
      const flags = rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`
      normalized.push({ ...rule, pattern: new RegExp(rule.pattern.source, flags) })
    }
  }
  return [...DEFAULT_REDACTION_RULES, ...normalized]
}

export class RedactionSession {
  private readonly mappingEntries: RedactionMappingEntry[] = []
  private readonly placeholderByOriginal = new Map<string, string>()
  private readonly counters = new Map<string, number>()

  constructor(private readonly rules: RedactionRule[] = DEFAULT_REDACTION_RULES) {}

  get mapping(): RedactionMappingEntry[] {
    return this.mappingEntries
  }

  redact(text: string): string {
    if (!text) return text
    let working = text
    for (const rule of this.rules) {
      const regex = new RegExp(rule.pattern.source, rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`)
      working = working.replace(regex, (match) => {
        const key = `${rule.id}:${match}`
        const existing = this.placeholderByOriginal.get(key)
        if (existing) return existing
        const next = (this.counters.get(rule.id) ?? 0) + 1
        this.counters.set(rule.id, next)
        const placeholder = `【${rule.label}_${next}】`
        this.placeholderByOriginal.set(key, placeholder)
        this.mappingEntries.push({ placeholder, original: match, type: rule.id })
        return placeholder
      })
    }
    return working
  }

  restore(text: string): RestoreResult {
    return restore(text, this.mappingEntries)
  }
}

export function redact(text: string, rules: RedactionRule[] = DEFAULT_REDACTION_RULES): RedactionResult {
  const session = new RedactionSession(rules)
  const redacted = session.redact(text)
  return { text: redacted, mapping: session.mapping }
}

export function restore(text: string, mapping: RedactionMappingEntry[]): RestoreResult {
  let working = text
  for (const entry of mapping) {
    working = working.split(entry.placeholder).join(entry.original)
  }
  const leftovers = working.match(/【[^【】]+_\d+】/g) ?? []
  return { text: working, unresolvedPlaceholders: [...new Set(leftovers)] }
}
