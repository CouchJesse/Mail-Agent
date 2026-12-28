import { describe, expect, it } from 'vitest'
import {
  buildContactGroupSidebar,
  contactInitial,
  contactToForm,
  describeImportResult,
  formToContactInput,
  formatContactLastContact,
  splitContactList,
  validateContactForm,
} from '../../src/renderer/lib/contactsView'
import type { ContactDto, ContactGroupDto } from '../../src/shared/p6Contracts'

const now = new Date(2026, 11, 22, 12, 0, 0, 0).getTime()
const groups: ContactGroupDto[] = [
  { id: 'g-client', name: '客户', count: 2, sortOrder: 1 },
  { id: 'g-colleague', name: '同事', count: 1, sortOrder: 2 },
]
const contact: ContactDto = {
  id: 'ct1',
  name: '王敏',
  nickname: '敏姐',
  company: '客户公司',
  title: '销售',
  emails: ['wang@client.cn', 'wang.min@client.cn'],
  phones: ['138-0000-1024'],
  groups: [groups[0]],
  note: '备注',
  source: 'manual',
  mailCount: 34,
  lastContactAt: now - 3_600_000,
  createdAt: 1,
  updatedAt: 1,
}

describe('contactsView 展示与表单映射', () => {
  it('分组侧栏、头像与最近联系时间', () => {
    const sidebar = buildContactGroupSidebar(groups, 4, 1)
    expect(sidebar.map((group) => [group.id, group.name, group.count])).toEqual([
      ['all', '全部联系人', 4],
      ['g-client', '客户', 2],
      ['g-colleague', '同事', 1],
      ['ungrouped', '未分组', 1],
    ])
    expect(contactInitial('王敏')).toBe('王')
    expect(contactInitial('alice')).toBe('A')
    expect(formatContactLastContact(null, now)).toBe('—')
    expect(formatContactLastContact(now - 3_600_000, now)).toBe('今天 11:00')
    expect(formatContactLastContact(now - 86_400_000, now)).toBe('昨天 12:00')
    expect(formatContactLastContact(now - 4 * 86_400_000, now)).toMatch(/^12-18/)
  })

  it('联系人表单互转、校验与多值拆分', () => {
    expect(splitContactList('a@b.cn\nc@d.cn; e@f.cn, g@h.cn')).toEqual(['a@b.cn', 'c@d.cn', 'e@f.cn', 'g@h.cn'])
    const form = contactToForm(contact)
    expect(form).toMatchObject({
      id: 'ct1',
      name: '王敏',
      nickname: '敏姐',
      company: '客户公司',
      title: '销售',
      groupIds: ['g-client'],
    })
    expect(form.emailsText).toContain('wang@client.cn')
    const input = formToContactInput(form)
    expect(input).toMatchObject({
      name: '王敏',
      emails: ['wang@client.cn', 'wang.min@client.cn'],
      phones: ['138-0000-1024'],
      groupIds: ['g-client'],
    })
    expect(validateContactForm(form)).toBeNull()
    expect(validateContactForm({ ...form, name: '' })).toContain('姓名')
    expect(validateContactForm({ ...form, emailsText: '', phonesText: '' })).toContain('邮箱或电话')
    expect(validateContactForm({ ...form, emailsText: 'bad-email' })).toContain('邮箱格式')
    expect(validateContactForm({ ...form, groupIds: [] })).toBeNull()
    expect(contactToForm(null)).toMatchObject({ id: null, name: '', emailsText: '', phonesText: '', groupIds: [] })
  })

  it('导入结果摘要', () => {
    expect(
      describeImportResult({
        total: 42,
        added: 18,
        updated: 6,
        skipped: 15,
        failed: 3,
        failures: [],
        failureCsv: '',
      }),
    ).toBe('新增 18 · 更新 6 · 跳过 15 · 失败 3')
  })
})
