import type { ContactImportEncoding, ContactImportFormat } from '../../../shared/p6Contracts'

export interface ParsedContactData {
  index: number
  line: number
  name: string
  nickname: string
  company: string
  title: string
  emails: string[]
  phones: string[]
  groups: string[]
  note: string
}

export interface ParseContactsResult {
  format: ContactImportFormat
  encoding: ContactImportEncoding
  rows: ParsedContactData[]
}

function decodeBuffer(buffer: Buffer, encoding?: string): { encoding: ContactImportEncoding; text: string } {
  if (encoding === 'gbk' || encoding === 'gb18030') {
    return { encoding: 'gbk', text: new TextDecoder('gbk').decode(buffer) }
  }
  if (encoding === 'utf-8' || encoding === 'utf8') {
    return { encoding: 'utf-8', text: new TextDecoder('utf-8').decode(buffer).replace(/^\uFEFF/, '') }
  }
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return { encoding: 'utf-8', text: new TextDecoder('utf-8').decode(buffer.subarray(3)) }
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer)
    return { encoding: 'utf-8', text: text.replace(/^\uFEFF/, '') }
  } catch {
    return { encoding: 'gbk', text: new TextDecoder('gbk').decode(buffer) }
  }
}

function splitList(raw: string, separators: RegExp): string[] {
  return [...new Set(raw.split(separators).map((item) => item.trim()).filter(Boolean))]
}

export function sanitizeImportedText(value: string): string {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
}

export function vcardEscape(value: string): string {
  return sanitizeImportedText(value)
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;')
}

function decodeQuotedPrintable(raw: string, charset: string): string {
  const unfolded = raw.replace(/=\r?\n/g, '')
  const bytes: number[] = []
  for (let index = 0; index < unfolded.length; index += 1) {
    const char = unfolded[index]
    if (char === '=' && index + 2 < unfolded.length) {
      const hex = unfolded.slice(index + 1, index + 3)
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        bytes.push(parseInt(hex, 16))
        index += 2
        continue
      }
    }
    bytes.push(char.charCodeAt(0))
  }
  try {
    return new TextDecoder(charset.toLowerCase().includes('gb') ? 'gbk' : 'utf-8').decode(Uint8Array.from(bytes))
  } catch {
    return raw
  }
}

function unescapeVcard(raw: string): string {
  return raw.replace(/\\n/gi, '\n').replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\\\/g, '\\')
}

function parseVcard(text: string): ParsedContactData[] {
  const unfolded: string[] = []
  for (const original of text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')) {
    if (/^[ \t]/.test(original) && unfolded.length > 0) {
      unfolded[unfolded.length - 1] += original.slice(1)
    } else {
      unfolded.push(original)
    }
  }
  const rows: ParsedContactData[] = []
  let current: ParsedContactData | null = null
  let line = 0
  for (const source of unfolded) {
    line += 1
    const raw = source.trim()
    if (!raw) continue
    if (/^BEGIN:VCARD$/i.test(raw)) {
      current = {
        index: rows.length + 1,
        line,
        name: '',
        nickname: '',
        company: '',
        title: '',
        emails: [],
        phones: [],
        groups: [],
        note: '',
      }
      continue
    }
    if (/^END:VCARD$/i.test(raw)) {
      if (current) {
        if (!current.name) current.name = current.emails[0] ?? current.phones[0] ?? ''
        rows.push(current)
        current = null
      }
      continue
    }
    if (!current) continue
    const colon = raw.indexOf(':')
    if (colon < 0) continue
    const propertyPart = raw.slice(0, colon)
    const parts = propertyPart.split(';')
    const property = parts[0].toUpperCase()
    const params = parts.slice(1).join(';')
    let value = raw.slice(colon + 1)
    if (/ENCODING=QUOTED-PRINTABLE/i.test(params)) {
      const charset = /CHARSET=([^;]+)/i.exec(params)?.[1] ?? 'utf-8'
      value = decodeQuotedPrintable(value, charset)
    }
    value = value.trim()
    switch (property) {
      case 'FN':
        current.name = unescapeVcard(value)
        break
      case 'N': {
        if (!current.name) {
          const pieces = value.split(';')
          current.name = `${pieces[1] ?? ''}${pieces[0] ?? ''}`.trim()
        }
        break
      }
      case 'NICKNAME':
        current.nickname = unescapeVcard(value)
        break
      case 'ORG':
        current.company = unescapeVcard(value.split(';')[0] ?? '')
        break
      case 'TITLE':
        current.title = unescapeVcard(value)
        break
      case 'EMAIL': {
        const email = value.replace(/^mailto:/i, '').trim().toLowerCase()
        if (email) current.emails = [...new Set([...current.emails, email])]
        break
      }
      case 'TEL':
        if (value) current.phones = [...new Set([...current.phones, value])]
        break
      case 'CATEGORIES':
      case 'X-GROUP':
      case 'GROUP':
        if (value) current.groups = [...new Set([...current.groups, ...splitList(value, /[,;]/)])]
        break
      case 'NOTE':
        current.note = unescapeVcard(value)
        break
      default:
        break
    }
  }
  return rows
}

function parseCsvCells(text: string): string[][] {
  const records: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          cell += '"'
          index += 1
        } else {
          inQuotes = false
        }
      } else {
        cell += char
      }
      continue
    }
    if (char === '"') {
      inQuotes = true
    } else if (char === ',') {
      row.push(cell)
      cell = ''
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1
      row.push(cell)
      cell = ''
      if (row.some((value) => value.trim() !== '')) records.push(row)
      row = []
    } else {
      cell += char
    }
  }
  row.push(cell)
  if (row.some((value) => value.trim() !== '')) records.push(row)
  return records
}

function normalizeHeader(raw: string): string {
  return raw.replace(/^\uFEFF/, '').trim().toLowerCase().replace(/[\s_-]+/g, '')
}

const CSV_HEADER_ALIASES: Record<string, string> = {
  姓名: 'name',
  name: 'name',
  fullname: 'name',
  名称: 'name',
  昵称: 'nickname',
  nickname: 'nickname',
  邮箱: 'emails',
  email: 'emails',
  emails: 'emails',
  电子邮箱: 'emails',
  邮箱地址: 'emails',
  电话: 'phones',
  手机: 'phones',
  手机号: 'phones',
  联系电话: 'phones',
  phone: 'phones',
  phones: 'phones',
  tel: 'phones',
  telephone: 'phones',
  mobile: 'phones',
  公司: 'company',
  单位: 'company',
  组织: 'company',
  company: 'company',
  职务: 'title',
  职位: 'title',
  头衔: 'title',
  title: 'title',
  jobtitle: 'title',
  分组: 'groups',
  标签: 'groups',
  组: 'groups',
  group: 'groups',
  groups: 'groups',
  categories: 'groups',
  备注: 'note',
  note: 'note',
  notes: 'note',
}

function parseCsv(text: string): ParsedContactData[] {
  const records = parseCsvCells(text)
  if (records.length === 0) return []
  const headers = records[0].map((header) => CSV_HEADER_ALIASES[normalizeHeader(header)] ?? '')
  const recognized = headers.filter(Boolean)
  if (recognized.length === 0) {
    throw new Error('CSV 缺少可识别的表头（至少包含姓名、邮箱或电话）')
  }
  const rows: ParsedContactData[] = []
  for (let recordIndex = 1; recordIndex < records.length; recordIndex += 1) {
    const record = records[recordIndex]
    const data: ParsedContactData = {
      index: recordIndex,
      line: recordIndex + 1,
      name: '',
      nickname: '',
      company: '',
      title: '',
      emails: [],
      phones: [],
      groups: [],
      note: '',
    }
    headers.forEach((key, cellIndex) => {
      const value = (record[cellIndex] ?? '').trim()
      if (!key || !value) return
      if (key === 'emails') {
        data.emails = [...new Set([...data.emails, ...splitList(value, /[;|]/)].map((email) => email.toLowerCase()))]
      } else if (key === 'phones') {
        data.phones = [...new Set([...data.phones, ...splitList(value, /[;|]/)])]
      } else if (key === 'groups') {
        data.groups = [...new Set([...data.groups, ...splitList(value, /[,;|]/)])]
      } else if (key === 'name') {
        data.name = value
      } else if (key === 'nickname') {
        data.nickname = value
      } else if (key === 'company') {
        data.company = value
      } else if (key === 'title') {
        data.title = value
      } else if (key === 'note') {
        data.note = value
      }
    })
    if (!data.name) data.name = data.emails[0] ?? data.phones[0] ?? ''
    if (data.name || data.emails.length > 0 || data.phones.length > 0) {
      rows.push({ ...data, index: rows.length + 1 })
    }
  }
  return rows
}

export function parseContactsBuffer(buffer: Buffer, fileName: string, encoding?: string): ParseContactsResult {
  const decoded = decodeBuffer(buffer, encoding)
  const looksVcard = /\.vcf$/i.test(fileName) || /BEGIN:VCARD/i.test(decoded.text)
  const format: ContactImportFormat = looksVcard ? 'vcf' : 'csv'
  const parsedRows = looksVcard ? parseVcard(decoded.text) : parseCsv(decoded.text)
  const rows = parsedRows.map((row) => ({
    ...row,
    name: sanitizeImportedText(row.name),
    nickname: sanitizeImportedText(row.nickname),
    company: sanitizeImportedText(row.company),
    title: sanitizeImportedText(row.title),
    emails: row.emails.map((email) => sanitizeImportedText(email)),
    phones: row.phones.map((phone) => sanitizeImportedText(phone)),
    groups: row.groups.map((group) => sanitizeImportedText(group)),
    note: sanitizeImportedText(row.note),
  }))
  return { format, encoding: decoded.encoding, rows }
}

export function csvCell(value: string): string {
  const safeText = sanitizeImportedText(value)
  const guarded = /^[=+\-@\t\r]/.test(safeText) ? `'${safeText}` : safeText
  if (/[",\n\r]/.test(guarded)) return `"${guarded.replace(/"/g, '""')}"`
  return guarded
}
