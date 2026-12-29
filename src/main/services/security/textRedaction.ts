import os from 'node:os'
import { DEFAULT_REDACTION_RULES } from '../ai/redaction'

const CREDENTIAL_ASSIGNMENT =
  /\b(password|passwd|secret|token|authorization|api[_-]?key|cookie)(["']?\s*[:=]\s*["']?)(?!Bearer\b)([^\s"',;}]+)/gi
const HOME_DIR = os.homedir()

/**
 * 日志、诊断包等排查文本统一脱敏；不生成可还原映射，确保脱敏结果不会在导出文件中还原。
 */
export function redactSensitiveText(input: string): string {
  if (!input) return input
  let text = input
  if (HOME_DIR) text = text.split(HOME_DIR).join('%USERPROFILE%')
  text = text.replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [redacted]')
  text = text.replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[redacted-jwt]')
  text = text.replace(/\b(?:sk|rk|pk)-[A-Za-z0-9_-]{8,}\b/g, '[redacted-key]')
  text = text.replace(CREDENTIAL_ASSIGNMENT, (_match, key: string, separator: string) => {
    return `${key}${separator}[redacted]`
  })
  for (const rule of DEFAULT_REDACTION_RULES) {
    const flags = rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`
    const regex = new RegExp(rule.pattern.source, flags)
    text = text.replace(regex, `[${rule.label}]`)
  }
  return text
}
