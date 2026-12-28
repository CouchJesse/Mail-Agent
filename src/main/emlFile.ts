import fs from 'node:fs'
import path from 'node:path'

import { simpleParser } from 'mailparser'

import type { EmlOpenPayload } from '../shared/ipcContracts'

const MAX_EML_BYTES = 50 * 1024 * 1024
const MAX_TEXT_CHARS = 1_000_000
const MAX_HTML_CHARS = 2_000_000

/**
 * 从启动参数中找出第一个存在的 .eml 文件路径。
 * Windows 通过文件关联启动时，路径以普通参数传入（可能带引号），需跳过开关参数。
 */
export function findEmlArgument(argv: readonly string[]): string | null {
  for (const raw of argv) {
    const arg = raw.trim().replace(/^"|"$/g, '')
    if (!arg || arg.startsWith('-')) continue
    if (!/\.eml$/i.test(arg)) continue
    const resolved = path.resolve(arg)
    try {
      if (fs.statSync(resolved).isFile()) return resolved
    } catch {
      // 文件不存在或不可访问时继续尝试其它参数
    }
  }
  return null
}

function formatDate(date: Date | undefined): string {
  if (!date || Number.isNaN(date.getTime())) return ''
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function addressText(value: unknown): string {
  if (!value) return ''
  if (Array.isArray(value)) {
    return value
      .map((item) => addressText(item))
      .filter(Boolean)
      .join('，')
  }
  if (typeof value === 'string') return value
  if (typeof value === 'object' && 'text' in value) {
    const text = (value as { text?: unknown }).text
    return typeof text === 'string' ? text : ''
  }
  return ''
}

/** 解析 .eml 文件为渲染层可直接展示的载荷，超出上限时截断并标记 */
export async function readEmlPayload(filePath: string): Promise<EmlOpenPayload> {
  const stat = await fs.promises.stat(filePath)
  if (!stat.isFile()) throw new Error('目标路径不是文件')
  if (stat.size > MAX_EML_BYTES) throw new Error('邮件文件超过 50MB，暂不支持直接打开')

  const raw = await fs.promises.readFile(filePath)
  const parsed = await simpleParser(raw)
  const fullText = parsed.text ?? ''
  const fullHtml = typeof parsed.html === 'string' ? parsed.html : ''

  return {
    filePath,
    subject: parsed.subject?.trim() || '（无主题）',
    from: addressText(parsed.from),
    to: addressText(parsed.to),
    dateText: formatDate(parsed.date ?? undefined),
    text: fullText.slice(0, MAX_TEXT_CHARS),
    html: fullHtml.slice(0, MAX_HTML_CHARS),
    truncated: fullText.length > MAX_TEXT_CHARS || fullHtml.length > MAX_HTML_CHARS,
  }
}
