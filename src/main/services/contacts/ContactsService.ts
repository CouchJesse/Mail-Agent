import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import type {
  ContactAutoCollectResult,
  ContactDto,
  ContactExportFormat,
  ContactExportResult,
  ContactGroupDto,
  ContactImportPreview,
  ContactImportResult,
  ContactImportStrategy,
  ContactSaveInput,
  ParsedContactRow,
} from '../../../shared/p6Contracts'
import { csvCell, parseContactsBuffer, vcardEscape, type ParsedContactData } from './vcardCsv'
import {
  AUTO_COLLECTED_CONTACT_GROUP_NAME,
  CONTACT_AUTO_COLLECT_SETTING_KEY,
  CONTACT_COLLECT_LAST_90_DAYS_SETTING_KEY,
  CONTACT_IGNORE_NOREPLY_SETTING_KEY,
} from '../../../shared/contactSettings'

export type ContactErrorCode = 'VALIDATION_ERROR' | 'NOT_FOUND'

export class ContactError extends Error {
  readonly code: ContactErrorCode

  constructor(code: ContactErrorCode, message: string) {
    super(message)
    this.name = 'ContactError'
    this.code = code
  }
}

interface ContactRow {
  id: string
  name: string
  nickname: string
  company: string
  title: string
  emails_json: string
  phones_json: string
  note: string
  source: string
  created_at: number
  updated_at: number
}

interface GroupRow {
  id: string
  name: string
  sort_order: number
  created_at: number
  updated_at: number
  count?: number
}

interface MessageRow {
  id: string
  from_json: string
  to_json: string
  received_at: number
  sent_at: number
}

interface MailStat {
  mailCount: number
  lastContactAt: number | null
}

interface AutoCollectMessageRow {
  id?: string
  from_json: string
  to_json: string
  cc_json: string
  received_at: number
  sent_at: number
  created_at: number
}

export interface ContactsServiceOptions {
  now?: () => number
}

interface ImportContext {
  groupIdByName: Map<string, string>
  emailToContact: Map<string, string>
  groupsVersion: number
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MAX_IMPORT_ROWS = 10_000
const AUTO_COLLECT_DAYS = 90
const AUTO_COLLECT_MESSAGE_CHUNK = 400
const NOREPLY_LOCAL_PART = /^(no[-_.]?reply|do[-_.]?not[-_.]?reply)$/i

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function isValidEmail(value: string): boolean {
  return EMAIL_PATTERN.test(value)
}

function autoContactName(raw: unknown, email: string): string {
  const candidate =
    typeof raw === 'string'
      ? raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
      : ''
  const fallback = email.split('@')[0]?.trim() || email
  return (candidate || fallback).slice(0, 50)
}

export function normalizeEmails(raw: string[] | undefined, rejectInvalid = false): string[] {
  const emails = [...new Set((raw ?? []).map((email) => email.trim().toLowerCase()).filter(Boolean))]
  if (rejectInvalid) {
    const bad = emails.find((email) => !isValidEmail(email))
    if (bad) throw new ContactError('VALIDATION_ERROR', `邮箱格式不正确：${bad}`)
  }
  return emails
}

export function normalizePhones(raw: string[] | undefined): string[] {
  return [...new Set((raw ?? []).map((phone) => phone.trim()).filter(Boolean))]
}

export class ContactsService {
  private readonly db: Database.Database
  private readonly now: () => number

  constructor(db: Database.Database, options: ContactsServiceOptions = {}) {
    this.db = db
    this.now = options.now ?? Date.now
  }

  private groupRowsWithCount(): ContactGroupDto[] {
    const rows = this.db
      .prepare(
        `SELECT g.*, (SELECT COUNT(*) FROM contact_group_members m WHERE m.group_id = g.id) AS count
           FROM contact_groups g
          ORDER BY g.sort_order ASC, g.created_at ASC, g.rowid ASC`,
      )
      .all() as GroupRow[]
    return rows.map((row) => ({ id: row.id, name: row.name, count: row.count ?? 0, sortOrder: row.sort_order }))
  }

  listGroups(): ContactGroupDto[] {
    return this.groupRowsWithCount()
  }

  private requireGroup(groupId: string): GroupRow {
    const row = this.db.prepare('SELECT * FROM contact_groups WHERE id = ?').get(groupId) as GroupRow | undefined
    if (!row) throw new ContactError('NOT_FOUND', '分组不存在')
    return row
  }

  createGroup(input: { name: string }): ContactGroupDto {
    const name = input?.name?.trim() ?? ''
    if (name.length < 1 || name.length > 20) throw new ContactError('VALIDATION_ERROR', '分组名称需为 1–20 个字')
    const duplicate = this.db.prepare('SELECT id FROM contact_groups WHERE name = ? COLLATE NOCASE').get(name)
    if (duplicate) throw new ContactError('VALIDATION_ERROR', `分组「${name}」已存在`)
    const id = `grp_${randomUUID()}`
    const now = this.now()
    const maxOrder = (this.db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM contact_groups').get() as { m: number }).m
    this.db
      .prepare('INSERT INTO contact_groups(id, name, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, name, maxOrder + 1, now, now)
    return { id, name, count: 0, sortOrder: maxOrder + 1 }
  }

  renameGroup(groupId: string, input: { name: string }): ContactGroupDto {
    this.requireGroup(groupId)
    const name = input?.name?.trim() ?? ''
    if (name.length < 1 || name.length > 20) throw new ContactError('VALIDATION_ERROR', '分组名称需为 1–20 个字')
    const duplicate = this.db
      .prepare('SELECT id FROM contact_groups WHERE name = ? COLLATE NOCASE AND id != ?')
      .get(name, groupId)
    if (duplicate) throw new ContactError('VALIDATION_ERROR', `分组「${name}」已存在`)
    this.db.prepare('UPDATE contact_groups SET name = ?, updated_at = ? WHERE id = ?').run(name, this.now(), groupId)
    return this.groupRowsWithCount().find((group) => group.id === groupId)!
  }

  deleteGroup(groupId: string): boolean {
    this.requireGroup(groupId)
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM contact_group_members WHERE group_id = ?').run(groupId)
      this.db.prepare('DELETE FROM contact_groups WHERE id = ?').run(groupId)
    })()
    return true
  }

  private groupIdByName(name: string): string | null {
    const row = this.db.prepare('SELECT id FROM contact_groups WHERE name = ? COLLATE NOCASE').get(name.trim()) as
      | { id: string }
      | undefined
    return row?.id ?? null
  }

  private ensureGroupByName(name: string, context?: ImportContext): string | null {
    const trimmed = name.trim()
    if (trimmed.length < 1 || trimmed.length > 20) return null
    const existingId = context ? context.groupIdByName.get(trimmed.toLowerCase()) ?? this.groupIdByName(trimmed) : this.groupIdByName(trimmed)
    if (existingId) {
      if (context) context.groupIdByName.set(trimmed.toLowerCase(), existingId)
      return existingId
    }
    const created = this.createGroup({ name: trimmed })
    if (context) {
      context.groupIdByName.set(trimmed.toLowerCase(), created.id)
      context.groupsVersion += 1
    }
    return created.id
  }

  private groupMap(): Map<string, ContactGroupDto> {
    return new Map(this.groupRowsWithCount().map((group) => [group.id, group]))
  }

  private contactGroupIds(contactId: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT m.group_id FROM contact_group_members m
           JOIN contact_groups g ON g.id = m.group_id
          WHERE m.contact_id = ?
          ORDER BY g.sort_order ASC, g.created_at ASC`,
      )
      .all(contactId) as Array<{ group_id: string }>
    return rows.map((row) => row.group_id)
  }

  private computeMailStats(emailsByContact: Array<{ id: string; emails: string[] }>): Map<string, MailStat> {
    const stats = new Map<string, MailStat>()
    if (emailsByContact.length === 0) return stats
    const emailToContact = new Map<string, string>()
    for (const item of emailsByContact) {
      for (const email of item.emails) emailToContact.set(email.toLowerCase(), item.id)
      stats.set(item.id, { mailCount: 0, lastContactAt: null })
    }
    const messages = this.db.prepare('SELECT id, from_json, to_json, received_at, sent_at FROM messages').all() as MessageRow[]
    for (const message of messages) {
      const addresses = new Set<string>()
      for (const raw of [message.from_json, message.to_json]) {
        for (const item of parseJson<Array<{ email?: string }>>(raw, [])) {
          if (item?.email) addresses.add(item.email.trim().toLowerCase())
        }
      }
      const matched = new Set<string>()
      for (const address of addresses) {
        const contactId = emailToContact.get(address)
        if (contactId) matched.add(contactId)
      }
      const timestamp = message.received_at || message.sent_at || 0
      for (const contactId of matched) {
        const stat = stats.get(contactId)!
        stat.mailCount += 1
        if (stat.lastContactAt == null || timestamp > stat.lastContactAt) stat.lastContactAt = timestamp
      }
    }
    return stats
  }

  private mapContact(row: ContactRow, groups: ContactGroupDto[], stat: MailStat | undefined, ids: string[]): ContactDto {
    const groupLookup = new Map(groups.map((group) => [group.id, group]))
    return {
      id: row.id,
      name: row.name,
      nickname: row.nickname ?? '',
      company: row.company ?? '',
      title: row.title ?? '',
      emails: parseJson<string[]>(row.emails_json, []),
      phones: parseJson<string[]>(row.phones_json, []),
      groups: ids.map((id) => groupLookup.get(id)).filter((group): group is ContactGroupDto => Boolean(group)),
      note: row.note ?? '',
      source: row.source === 'import' || row.source === 'mail' ? row.source : 'manual',
      mailCount: stat?.mailCount ?? 0,
      lastContactAt: stat?.lastContactAt ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  private loadContacts(rows: ContactRow[]): ContactDto[] {
    const groups = this.groupRowsWithCount()
    const stats = this.computeMailStats(rows.map((row) => ({ id: row.id, emails: parseJson<string[]>(row.emails_json, []) })))
    return rows.map((row) => this.mapContact(row, groups, stats.get(row.id), this.contactGroupIds(row.id)))
  }

  list(input: { groupId?: string | null; query?: string } = {}): ContactDto[] {
    const rows = this.db.prepare('SELECT * FROM contacts ORDER BY name COLLATE NOCASE ASC, created_at ASC').all() as ContactRow[]
    let contacts = this.loadContacts(rows)
    const groupId = input.groupId ?? null
    if (groupId && groupId !== 'all') {
      if (groupId === 'ungrouped') {
        contacts = contacts.filter((contact) => contact.groups.length === 0)
      } else {
        contacts = contacts.filter((contact) => contact.groups.some((group) => group.id === groupId || group.name === groupId))
      }
    }
    const query = input.query?.trim().toLowerCase() ?? ''
    if (query) {
      contacts = contacts.filter((contact) =>
        [contact.name, contact.nickname, contact.company, contact.title, ...contact.emails, ...contact.phones, ...contact.groups.map((group) => group.name)]
          .filter(Boolean)
          .some((value) => value.toLowerCase().includes(query)),
      )
    }
    return contacts
  }

  private readBooleanSetting(key: string, fallback: boolean): boolean {
    const row = this.db.prepare('SELECT value_json FROM app_settings WHERE key = ?').get(key) as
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

  private autoCollectEnabled(): boolean {
    return this.readBooleanSetting(CONTACT_AUTO_COLLECT_SETTING_KEY, false)
  }

  private ensureAutoCollectGroup(): string | null {
    const existing = this.groupIdByName(AUTO_COLLECTED_CONTACT_GROUP_NAME)
    if (existing) return existing
    try {
      return this.createGroup({ name: AUTO_COLLECTED_CONTACT_GROUP_NAME }).id
    } catch {
      return this.groupIdByName(AUTO_COLLECTED_CONTACT_GROUP_NAME)
    }
  }

  private collectAddresses(rows: AutoCollectMessageRow[], ignoreNoreply: boolean): ContactAutoCollectResult {
    const ownEmails = new Set<string>()
    const accountRows = this.db.prepare('SELECT email, username FROM accounts').all() as Array<{
      email: string | null
      username: string | null
    }>
    for (const account of accountRows) {
      for (const value of [account.email, account.username]) {
        const email = typeof value === 'string' ? value.trim().toLowerCase() : ''
        if (email) ownEmails.add(email)
      }
    }

    const knownEmails = new Set<string>()
    for (const row of this.db.prepare('SELECT emails_json FROM contacts').all() as Array<{ emails_json: string }>) {
      for (const email of parseJson<string[]>(row.emails_json, [])) {
        if (typeof email === 'string' && email.trim()) knownEmails.add(email.trim().toLowerCase())
      }
    }

    const additions: Array<{ email: string; name: string }> = []
    const skipped = new Set<string>()
    const processed = new Set<string>()
    for (const row of rows) {
      for (const raw of [row.from_json, row.to_json, row.cc_json]) {
        for (const item of parseJson<unknown[]>(raw, [])) {
          if (!item || typeof item !== 'object') continue
          const record = item as Record<string, unknown>
          const email = typeof record.email === 'string' ? record.email.trim().toLowerCase() : ''
          if (!email || processed.has(email)) continue
          processed.add(email)
          const localPart = email.split('@')[0] ?? ''
          const excluded =
            !isValidEmail(email) ||
            ownEmails.has(email) ||
            knownEmails.has(email) ||
            (ignoreNoreply && NOREPLY_LOCAL_PART.test(localPart))
          if (excluded) {
            skipped.add(email)
            continue
          }
          additions.push({ email, name: autoContactName(record.name, email) })
          knownEmails.add(email)
        }
      }
    }

    if (additions.length > 0) {
      const now = this.now()
      const groupId = this.ensureAutoCollectGroup()
      this.db.transaction(() => {
        const insertContact = this.db.prepare(
          `INSERT INTO contacts(id, name, nickname, company, title, emails_json, phones_json, note, source, created_at, updated_at)
           VALUES (?, ?, '', '', '', ?, '[]', '', 'mail', ?, ?)`,
        )
        const insertMember = this.db.prepare(
          'INSERT OR IGNORE INTO contact_group_members(contact_id, group_id, created_at) VALUES (?, ?, ?)',
        )
        for (const addition of additions) {
          const id = `ct_${randomUUID()}`
          insertContact.run(id, addition.name, JSON.stringify([addition.email]), now, now)
          if (groupId) insertMember.run(id, groupId, now)
        }
      })()
    }

    return { scanned: rows.length, added: additions.length, skipped: skipped.size }
  }

  collectFromMail(): ContactAutoCollectResult {
    if (!this.autoCollectEnabled()) return { scanned: 0, added: 0, skipped: 0 }
    const ignoreNoreply = this.readBooleanSetting(CONTACT_IGNORE_NOREPLY_SETTING_KEY, true)
    const recentOnly = this.readBooleanSetting(CONTACT_COLLECT_LAST_90_DAYS_SETTING_KEY, false)
    const since = this.now() - AUTO_COLLECT_DAYS * 86_400_000
    const fields = 'id, from_json, to_json, cc_json, received_at, sent_at, created_at'
    const rows = recentOnly
      ? (this.db
          .prepare(
            `SELECT ${fields} FROM messages
              WHERE received_at >= ? OR sent_at >= ? OR (received_at = 0 AND sent_at = 0 AND created_at >= ?)`,
          )
          .all(since, since, since) as AutoCollectMessageRow[])
      : (this.db.prepare(`SELECT ${fields} FROM messages`).all() as AutoCollectMessageRow[])
    return this.collectAddresses(rows, ignoreNoreply)
  }

  autoCollectFromMessageIds(messageIds: string[]): ContactAutoCollectResult {
    if (!this.autoCollectEnabled() || messageIds.length === 0) {
      return { scanned: 0, added: 0, skipped: 0 }
    }
    const uniqueIds = [...new Set(messageIds)]
    const ignoreNoreply = this.readBooleanSetting(CONTACT_IGNORE_NOREPLY_SETTING_KEY, true)
    const recentOnly = this.readBooleanSetting(CONTACT_COLLECT_LAST_90_DAYS_SETTING_KEY, false)
    const since = this.now() - AUTO_COLLECT_DAYS * 86_400_000
    const rows: AutoCollectMessageRow[] = []
    for (let index = 0; index < uniqueIds.length; index += AUTO_COLLECT_MESSAGE_CHUNK) {
      const chunk = uniqueIds.slice(index, index + AUTO_COLLECT_MESSAGE_CHUNK)
      const placeholders = chunk.map(() => '?').join(',')
      rows.push(
        ...(this.db
          .prepare(
            `SELECT id, from_json, to_json, cc_json, received_at, sent_at, created_at
               FROM messages WHERE id IN (${placeholders})`,
          )
          .all(...chunk) as AutoCollectMessageRow[]),
      )
    }
    const eligible = recentOnly
      ? rows.filter((row) => {
          const messageTime = Math.max(row.received_at, row.sent_at) || row.created_at
          return messageTime >= since
        })
      : rows
    return this.collectAddresses(eligible, ignoreNoreply)
  }

  autoCollectFromAddresses(addresses: Array<{ name?: string; email: string }>): ContactAutoCollectResult {
    if (!this.autoCollectEnabled() || addresses.length === 0) {
      return { scanned: 0, added: 0, skipped: 0 }
    }
    const ignoreNoreply = this.readBooleanSetting(CONTACT_IGNORE_NOREPLY_SETTING_KEY, true)
    return this.collectAddresses(
      [
        {
          from_json: JSON.stringify(addresses),
          to_json: '[]',
          cc_json: '[]',
          received_at: 0,
          sent_at: 0,
          created_at: 0,
        },
      ],
      ignoreNoreply,
    )
  }

  private requireRow(contactId: string): ContactRow {
    const row = this.db.prepare('SELECT * FROM contacts WHERE id = ?').get(contactId) as ContactRow | undefined
    if (!row) throw new ContactError('NOT_FOUND', '联系人不存在或已删除')
    return row
  }

  get(contactId: string): ContactDto {
    return this.loadContacts([this.requireRow(contactId)])[0]
  }

  private validate(input: ContactSaveInput): {
    name: string
    nickname: string
    company: string
    title: string
    emails: string[]
    phones: string[]
    groupIds: string[]
    note: string
  } {
    const name = input?.name?.trim() ?? ''
    if (name.length < 1 || name.length > 50) throw new ContactError('VALIDATION_ERROR', '姓名必填，长度 1–50 个字')
    const emails = normalizeEmails(input.emails, true)
    const phones = normalizePhones(input.phones)
    if (emails.length === 0 && phones.length === 0) {
      throw new ContactError('VALIDATION_ERROR', '请至少填写一个邮箱或电话')
    }
    const nickname = (input.nickname ?? '').trim()
    const company = (input.company ?? '').trim()
    const title = (input.title ?? '').trim()
    const note = (input.note ?? '').trim()
    if (nickname.length > 50) throw new ContactError('VALIDATION_ERROR', '昵称不能超过 50 个字')
    if (company.length > 100 || title.length > 100) throw new ContactError('VALIDATION_ERROR', '公司或职务不能超过 100 个字')
    if (note.length > 500) throw new ContactError('VALIDATION_ERROR', '备注不能超过 500 个字')
    const groupIds = [...new Set(input.groupIds ?? [])]
    for (const groupId of groupIds) this.requireGroup(groupId)
    return { name, nickname, company, title, emails, phones, groupIds, note }
  }

  private insertContact(
    input: ReturnType<ContactsService['validate']>,
    source: 'manual' | 'import',
  ): string {
    const id = `ct_${randomUUID()}`
    const now = this.now()
    this.db
      .prepare(
        `INSERT INTO contacts(id, name, nickname, company, title, emails_json, phones_json, note, source, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.name,
        input.nickname,
        input.company,
        input.title,
        JSON.stringify(input.emails),
        JSON.stringify(input.phones),
        input.note,
        source,
        now,
        now,
      )
    const insertMember = this.db.prepare('INSERT OR IGNORE INTO contact_group_members(contact_id, group_id, created_at) VALUES (?, ?, ?)')
    for (const groupId of input.groupIds) insertMember.run(id, groupId, now)
    return id
  }

  create(input: ContactSaveInput): ContactDto {
    const value = this.validate(input)
    const id = this.insertContact(value, 'manual')
    return this.get(id)
  }

  update(contactId: string, input: ContactSaveInput): ContactDto {
    this.requireRow(contactId)
    const value = this.validate(input)
    const now = this.now()
    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE contacts SET name = ?, nickname = ?, company = ?, title = ?, emails_json = ?, phones_json = ?, note = ?, updated_at = ?
            WHERE id = ?`,
        )
        .run(
          value.name,
          value.nickname,
          value.company,
          value.title,
          JSON.stringify(value.emails),
          JSON.stringify(value.phones),
          value.note,
          now,
          contactId,
        )
      this.db.prepare('DELETE FROM contact_group_members WHERE contact_id = ?').run(contactId)
      const insertMember = this.db.prepare('INSERT OR IGNORE INTO contact_group_members(contact_id, group_id, created_at) VALUES (?, ?, ?)')
      for (const groupId of value.groupIds) insertMember.run(contactId, groupId, now)
    })()
    return this.get(contactId)
  }

  delete(contactId: string): boolean {
    this.requireRow(contactId)
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM contact_group_members WHERE contact_id = ?').run(contactId)
      this.db.prepare('DELETE FROM contacts WHERE id = ?').run(contactId)
    })()
    return true
  }

  private existingEmailSet(): Set<string> {
    const rows = this.db.prepare('SELECT emails_json FROM contacts').all() as Array<{ emails_json: string }>
    const emails = new Set<string>()
    for (const row of rows) {
      for (const email of parseJson<string[]>(row.emails_json, [])) emails.add(email.toLowerCase())
    }
    return emails
  }

  private validateImportRow(data: ParsedContactData, existingEmails?: Set<string>): ParsedContactRow {
    const rawEmails = normalizeEmails(data.emails, false)
    const emails = rawEmails.filter(isValidEmail)
    const phones = normalizePhones(data.phones)
    const rawName = data.name.trim()
    let name = rawName || emails[0]?.split('@')[0] || phones[0] || ''
    if (name.length > 50) name = name.slice(0, 50)
    let error: string | undefined
    if (emails.length === 0 && phones.length === 0) {
      error = '至少需要填写有效的邮箱或电话'
    } else if (!name) {
      error = '姓名不能为空'
    } else if (data.name.trim().length > 50) {
      error = '姓名不能超过 50 个字'
    }
    const valid = !error
    const duplicate = valid && existingEmails ? emails.some((email) => existingEmails.has(email)) : false
    return {
      index: data.index,
      line: data.line,
      name,
      nickname: data.nickname.trim().slice(0, 50),
      company: data.company.trim().slice(0, 100),
      title: data.title.trim().slice(0, 100),
      emails,
      phones,
      groups: [...new Set(data.groups.map((group) => group.trim()).filter(Boolean))],
      note: data.note.trim().slice(0, 500),
      valid,
      ...(error ? { error } : {}),
      duplicate,
    }
  }

  previewImport(input: { fileName: string; buffer: Buffer; encoding?: string }): ContactImportPreview {
    if (!input.fileName?.trim()) throw new ContactError('VALIDATION_ERROR', '缺少文件名')
    let parsed
    try {
      parsed = parseContactsBuffer(input.buffer, input.fileName, input.encoding)
    } catch (error) {
      throw new ContactError('VALIDATION_ERROR', error instanceof Error ? error.message : '文件解析失败')
    }
    if (parsed.rows.length > MAX_IMPORT_ROWS) {
      throw new ContactError('VALIDATION_ERROR', `单次导入最多 ${MAX_IMPORT_ROWS} 条联系人，当前 ${parsed.rows.length} 条`)
    }
    const existingEmails = this.existingEmailSet()
    const rows = parsed.rows.map((row) => this.validateImportRow(row, existingEmails))
    return {
      fileName: input.fileName,
      format: parsed.format,
      encoding: parsed.encoding,
      total: rows.length,
      duplicates: rows.filter((row) => row.duplicate).length,
      invalid: rows.filter((row) => !row.valid).length,
      preview: rows.slice(0, 20),
      rows,
    }
  }

  importContacts(input: {
    fileName: string
    buffer: Buffer
    encoding?: string
    strategy: ContactImportStrategy
  }): ContactImportResult {
    if (!['add', 'merge', 'skip'].includes(input.strategy)) {
      throw new ContactError('VALIDATION_ERROR', '未知的重复联系人处理策略')
    }
    const preview = this.previewImport(input)
    const rows = preview.rows
    const context: ImportContext = {
      groupIdByName: new Map(this.listGroups().map((group) => [group.name.toLowerCase(), group.id])),
      emailToContact: new Map(),
      groupsVersion: 0,
    }
    const existingRows = this.db.prepare('SELECT id, emails_json FROM contacts').all() as Array<{ id: string; emails_json: string }>
    for (const row of existingRows) {
      for (const email of parseJson<string[]>(row.emails_json, [])) context.emailToContact.set(email.toLowerCase(), row.id)
    }

    let added = 0
    let updated = 0
    let skipped = 0
    let failed = 0
    const failures: ContactImportResult['failures'] = []

    this.db.transaction(() => {
      for (const row of rows) {
        if (!row.valid) {
          failed += 1
          failures.push({ index: row.index, line: row.line, name: row.name, error: row.error ?? '无效联系人' })
          continue
        }
        const groupIds: string[] = []
        for (const groupName of row.groups) {
          const groupId = this.ensureGroupByName(groupName, context)
          if (groupId) groupIds.push(groupId)
        }
        const existingId = row.emails.map((email) => context.emailToContact.get(email)).find(Boolean)
        if (existingId) {
          if (input.strategy === 'skip') {
            skipped += 1
            continue
          }
          if (input.strategy === 'merge') {
            const existingRow = this.db.prepare('SELECT * FROM contacts WHERE id = ?').get(existingId) as ContactRow
            const existingEmails = parseJson<string[]>(existingRow.emails_json, [])
            const existingPhones = parseJson<string[]>(existingRow.phones_json, [])
            const mergedEmails = [...new Set([...existingEmails, ...row.emails])]
            const mergedPhones = [...new Set([...existingPhones, ...row.phones])]
            const mergedGroupIds = [...new Set([...this.contactGroupIds(existingId), ...groupIds])]
            this.db
              .prepare(
                `UPDATE contacts SET nickname = ?, company = ?, title = ?, emails_json = ?, phones_json = ?, note = ?, updated_at = ?
                  WHERE id = ?`,
              )
              .run(
                row.nickname || existingRow.nickname,
                row.company || existingRow.company,
                row.title || existingRow.title,
                JSON.stringify(mergedEmails),
                JSON.stringify(mergedPhones),
                row.note || existingRow.note,
                this.now(),
                existingId,
              )
            this.db.prepare('DELETE FROM contact_group_members WHERE contact_id = ?').run(existingId)
            const insertMember = this.db.prepare(
              'INSERT OR IGNORE INTO contact_group_members(contact_id, group_id, created_at) VALUES (?, ?, ?)',
            )
            for (const groupId of mergedGroupIds) insertMember.run(existingId, groupId, this.now())
            for (const email of mergedEmails) context.emailToContact.set(email.toLowerCase(), existingId)
            updated += 1
            continue
          }
        }
        const id = this.insertContact(
          {
            name: row.name,
            nickname: row.nickname,
            company: row.company,
            title: row.title,
            emails: row.emails,
            phones: row.phones,
            groupIds: [...new Set(groupIds)],
            note: row.note,
          },
          'import',
        )
        for (const email of row.emails) context.emailToContact.set(email.toLowerCase(), id)
        added += 1
      }
    })()

    const failureCsv = [
      'index,line,name,error',
      ...failures.map((failure) =>
        [String(failure.index), String(failure.line), csvCell(failure.name), csvCell(failure.error)].join(','),
      ),
    ].join('\n')
    return {
      total: rows.length,
      added,
      updated,
      skipped,
      failed,
      failures,
      failureCsv,
    }
  }

  exportContacts(input: { format: ContactExportFormat; groupId?: string | null; contactIds?: string[] }): ContactExportResult {
    if (input.format !== 'vcf' && input.format !== 'csv') {
      throw new ContactError('VALIDATION_ERROR', '不支持的导出格式')
    }
    let contacts = this.list({ groupId: input.groupId ?? null })
    if (input.contactIds && input.contactIds.length > 0) {
      const wanted = new Set(input.contactIds)
      contacts = contacts.filter((contact) => wanted.has(contact.id))
    }
    const date = new Date(this.now())
    const stamp = `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}`
    if (input.format === 'vcf') {
      const lines: string[] = []
      for (const contact of contacts) {
        const safeName = vcardEscape(contact.name)
        lines.push('BEGIN:VCARD', 'VERSION:3.0', `FN:${safeName}`)
        const slash = contact.name.indexOf(' ')
        if (slash > 0) {
          lines.push(
            `N:${vcardEscape(contact.name.slice(0, slash))};${vcardEscape(contact.name.slice(slash + 1))};;;`,
          )
        } else {
          lines.push(`N:${safeName};;;;`)
        }
        if (contact.nickname) lines.push(`NICKNAME:${vcardEscape(contact.nickname)}`)
        if (contact.company) lines.push(`ORG:${vcardEscape(contact.company)}`)
        if (contact.title) lines.push(`TITLE:${vcardEscape(contact.title)}`)
        for (const email of contact.emails) lines.push(`EMAIL;TYPE=INTERNET:${vcardEscape(email)}`)
        for (const phone of contact.phones) lines.push(`TEL:${vcardEscape(phone)}`)
        if (contact.groups.length > 0) {
          lines.push(
            `CATEGORIES:${contact.groups.map((group) => vcardEscape(group.name)).join(',')}`,
          )
        }
        if (contact.note) lines.push(`NOTE:${vcardEscape(contact.note)}`)
        lines.push('END:VCARD')
      }
      return {
        filename: `contacts_${stamp}.vcf`,
        content: `${lines.join('\n')}\n`,
        mimeType: 'text/vcard',
        count: contacts.length,
      }
    }
    const lines = ['姓名,邮箱,电话,公司,职务,分组,备注']
    for (const contact of contacts) {
      lines.push(
        [
          csvCell(contact.name),
          csvCell(contact.emails.join(';')),
          csvCell(contact.phones.join(';')),
          csvCell(contact.company),
          csvCell(contact.title),
          csvCell(contact.groups.map((group) => group.name).join(';')),
          csvCell(contact.note),
        ].join(','),
      )
    }
    return {
      filename: `contacts_${stamp}.csv`,
      content: `${lines.join('\n')}\n`,
      mimeType: 'text/csv',
      count: contacts.length,
    }
  }
}
