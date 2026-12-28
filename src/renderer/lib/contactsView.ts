import type { ContactDto, ContactGroupDto, ContactImportResult, ContactSaveInput } from '../../shared/p6Contracts'

export interface ContactFormState {
  id: string | null
  name: string
  nickname: string
  company: string
  title: string
  emailsText: string
  phonesText: string
  groupIds: string[]
  note: string
}

export interface ContactSidebarGroup {
  id: string
  name: string
  count: number
}

const AVATAR_COLORS = ['bg-chart-1', 'bg-chart-2', 'bg-chart-3', 'bg-chart-4', 'bg-chart-5']

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

export function contactColorClass(index: number): string {
  return AVATAR_COLORS[Math.abs(index) % AVATAR_COLORS.length]
}

export function contactInitial(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return '?'
  return trimmed.slice(0, 1).toUpperCase()
}

export function formatContactLastContact(timestamp: number | null, now: number): string {
  if (timestamp == null) return '—'
  const date = new Date(timestamp)
  const current = new Date(now)
  const sameDay =
    date.getFullYear() === current.getFullYear() &&
    date.getMonth() === current.getMonth() &&
    date.getDate() === current.getDate()
  const yesterday = new Date(current.getFullYear(), current.getMonth(), current.getDate() - 1)
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate()
  const time = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
  if (sameDay) return `今天 ${time}`
  if (isYesterday) return `昨天 ${time}`
  return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

export function buildContactGroupSidebar(
  groups: ContactGroupDto[],
  total: number,
  ungroupedCount: number,
): ContactSidebarGroup[] {
  return [
    { id: 'all', name: '全部联系人', count: total },
    ...groups.map((group) => ({ id: group.id, name: group.name, count: group.count })),
    { id: 'ungrouped', name: '未分组', count: ungroupedCount },
  ]
}

export function splitContactList(raw: string): string[] {
  return [...new Set(raw.split(/[\n,;，；]+/).map((item) => item.trim()).filter(Boolean))]
}

export function contactToForm(contact: ContactDto | null): ContactFormState {
  if (!contact) {
    return {
      id: null,
      name: '',
      nickname: '',
      company: '',
      title: '',
      emailsText: '',
      phonesText: '',
      groupIds: [],
      note: '',
    }
  }
  return {
    id: contact.id,
    name: contact.name,
    nickname: contact.nickname,
    company: contact.company,
    title: contact.title,
    emailsText: contact.emails.join('\n'),
    phonesText: contact.phones.join('\n'),
    groupIds: contact.groups.map((group) => group.id),
    note: contact.note,
  }
}

export function formToContactInput(form: ContactFormState): ContactSaveInput {
  return {
    name: form.name.trim(),
    nickname: form.nickname.trim(),
    company: form.company.trim(),
    title: form.title.trim(),
    emails: splitContactList(form.emailsText).map((email) => email.toLowerCase()),
    phones: splitContactList(form.phonesText),
    groupIds: form.groupIds,
    note: form.note.trim(),
  }
}

const EMAIL_CHECK = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function validateContactForm(form: ContactFormState): string | null {
  const name = form.name.trim()
  if (name.length < 1 || name.length > 50) return '姓名必填，长度 1–50 个字'
  const emails = splitContactList(form.emailsText).map((email) => email.toLowerCase())
  const phones = splitContactList(form.phonesText)
  const badEmail = emails.find((email) => !EMAIL_CHECK.test(email))
  if (badEmail) return `邮箱格式不正确：${badEmail}`
  if (emails.length === 0 && phones.length === 0) return '请至少填写一个邮箱或电话'
  if (form.note.trim().length > 500) return '备注不能超过 500 个字'
  return null
}

export function describeImportResult(result: ContactImportResult): string {
  return `新增 ${result.added} · 更新 ${result.updated} · 跳过 ${result.skipped} · 失败 ${result.failed}`
}
