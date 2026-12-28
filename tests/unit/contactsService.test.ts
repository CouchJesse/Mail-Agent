import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { ContactError, ContactsService } from '../../src/main/services/contacts/ContactsService'
import { csvCell, parseContactsBuffer, vcardEscape } from '../../src/main/services/contacts/vcardCsv'

const now = new Date(2026, 11, 22, 12, 0, 0, 0).getTime()
let db: Database.Database
let service: ContactsService
let write: MailWriteService

function seedMessage(id: string, fromEmail: string, toEmail: string, receivedAt: number): void {
  const threadId = `t-${id}`
  db.prepare('INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES (?, ?, ?, 1, 1)').run(
    threadId,
    'a1',
    '主题',
  )
  write.upsertMessage({
    id,
    accountId: 'a1',
    folderId: 'f1',
    threadId,
    subject: '主题',
    bodyText: '正文',
    attachmentNames: [],
    sentAt: receivedAt,
    receivedAt,
    from: [{ name: '发件人', email: fromEmail }],
    to: [{ name: '收件人', email: toEmail }],
  })
}

beforeEach(() => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  write = new MailWriteService(db)
  db.prepare("INSERT INTO accounts(id, type, email, display_name, auth_type, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','我','password','online',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1','a1','收件箱','inbox',1,1)").run()
  service = new ContactsService(db, { now: () => now })
})

afterEach(() => {
  db.close()
})

describe('ContactsService 联系人与分组', () => {
  it('默认分组、联系人 CRUD、校验与查询', () => {
    const groups = service.listGroups()
    expect(groups.map((group) => group.name)).toEqual(['同事', '客户', '供应商', '家人'])
    const clientGroup = groups.find((group) => group.name === '客户')!

    expect(() => service.create({ name: '' })).toThrow(ContactError)
    expect(() => service.create({ name: '王敏' })).toThrow(/邮箱或电话/)
    expect(() => service.create({ name: '王敏', emails: ['bad-email'] })).toThrow(/邮箱格式/)

    const created = service.create({
      name: '王敏',
      nickname: '敏姐',
      company: '客户公司',
      title: '销售',
      emails: ['Wang@Client.cn', 'wang.min@client.cn'],
      phones: ['138-0000-1024'],
      groupIds: [clientGroup.id],
      note: '主要对接人',
    })
    expect(created).toMatchObject({
      name: '王敏',
      nickname: '敏姐',
      emails: ['wang@client.cn', 'wang.min@client.cn'],
      phones: ['138-0000-1024'],
      source: 'manual',
    })
    expect(created.groups.map((group) => group.name)).toEqual(['客户'])
    expect(service.get(created.id).name).toBe('王敏')

    const updated = service.update(created.id, {
      name: '王敏改',
      emails: ['wang@client.cn'],
      phones: ['021-5555'],
      groupIds: [],
    })
    expect(updated.name).toBe('王敏改')
    expect(updated.emails).toEqual(['wang@client.cn'])
    expect(updated.groups).toEqual([])

    expect(() => service.update('missing', { name: 'x', emails: ['a@b.cn'] })).toThrow(ContactError)

    expect(() => service.createGroup({ name: '' })).toThrow(ContactError)
    expect(() => service.createGroup({ name: '客户' })).toThrow(ContactError)
    const partner = service.createGroup({ name: '合作伙伴' })
    expect(partner.name).toBe('合作伙伴')
    expect(() => service.createGroup({ name: '合'.repeat(21) })).toThrow(ContactError)
    const renamed = service.renameGroup(partner.id, { name: '渠道伙伴' })
    expect(renamed.name).toBe('渠道伙伴')
    service.update(created.id, { name: '王敏改', emails: ['wang@client.cn'], groupIds: [partner.id] })
    const deletedGroup = service.deleteGroup(partner.id)
    expect(deletedGroup).toBe(true)
    expect(service.get(created.id).name).toBe('王敏改')
    expect(service.get(created.id).groups).toEqual([])

    expect(service.delete(created.id)).toBe(true)
    expect(() => service.get(created.id)).toThrow(ContactError)
  })

  it('按分组/关键词过滤并统计往来邮件', () => {
    seedMessage('m1', 'wang@client.cn', 'me@example.com', now - 3_600_000)
    seedMessage('m2', 'other@example.com', 'WANG@client.cn', now - 10_800_000)
    seedMessage('m3', 'other@example.com', 'me@example.com', now - 20_000_000)
    const groups = service.listGroups()
    const client = groups.find((group) => group.name === '客户')!
    const wang = service.create({ name: '王敏', emails: ['wang@client.cn'], groupIds: [client.id] })
    const li = service.create({ name: '李强', emails: ['li@corp.cn'], phones: ['138-0000-2048'] })

    const all = service.list()
    expect(all).toHaveLength(2)
    const wangDto = all.find((contact) => contact.id === wang.id)!
    expect(wangDto.mailCount).toBe(2)
    expect(wangDto.lastContactAt).toBe(now - 3_600_000)
    expect(all.find((contact) => contact.id === li.id)?.mailCount).toBe(0)

    expect(service.list({ groupId: client.id }).map((contact) => contact.id)).toEqual([wang.id])
    expect(service.list({ groupId: 'ungrouped' }).map((contact) => contact.id)).toEqual([li.id])
    expect(service.list({ query: '李强' }).map((contact) => contact.id)).toEqual([li.id])
    expect(service.list({ query: 'WANG@CLIENT' }).map((contact) => contact.id)).toEqual([wang.id])
    expect(service.list({ query: '不存在' })).toEqual([])
  })
})

describe('ContactsService 导入导出', () => {
  it('vCard/CSV 解析：多值、折叠行、引号、CSV 映射', async () => {
    const { parseContactsBuffer } = await import('../../src/main/services/contacts/vcardCsv')
    const vcf = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'FN:王敏',
      'N:王;敏;;;',
      'NICKNAME:敏姐',
      'ORG:客户公司;华东区',
      'TITLE:销售',
      'EMAIL;TYPE=INTERNET:Wang@Client.cn',
      'EMAIL:wang.min@client.cn',
      'TEL;TYPE=CELL:138-0000-1024',
      'CATEGORIES:客户,重点',
      'NOTE:第一行',
      ' 续行',
      'END:VCARD',
      'BEGIN:VCARD',
      'VERSION:3.0',
      'FN:张三',
      'EMAIL:zhang@example.com',
      'END:VCARD',
    ].join('\r\n')
    const parsed = parseContactsBuffer(Buffer.from(vcf, 'utf8'), 'contacts.vcf')
    expect(parsed.format).toBe('vcf')
    expect(parsed.encoding).toBe('utf-8')
    expect(parsed.rows).toHaveLength(2)
    expect(parsed.rows[0]).toMatchObject({
      name: '王敏',
      nickname: '敏姐',
      company: '客户公司',
      title: '销售',
      emails: ['wang@client.cn', 'wang.min@client.cn'],
      phones: ['138-0000-1024'],
      groups: ['客户', '重点'],
    })
    expect(parsed.rows[0].note).toContain('第一行续行')

    const csv = '\uFEFF姓名,邮箱,电话,公司,分组,备注\r\n王敏,"wang@client.cn;wang.min@client.cn",138-0000-1024,"客户,公司",客户;重点,"第一行\n第二行"\r\n李强,li@corp.cn,,本公司,同事,\r\n'
    const parsedCsv = parseContactsBuffer(Buffer.from(csv, 'utf8'), 'contacts.csv')
    expect(parsedCsv.format).toBe('csv')
    expect(parsedCsv.rows).toHaveLength(2)
    expect(parsedCsv.rows[0]).toMatchObject({
      name: '王敏',
      emails: ['wang@client.cn', 'wang.min@client.cn'],
      company: '客户,公司',
      groups: ['客户', '重点'],
    })
    expect(parsedCsv.rows[0].note).toBe('第一行\n第二行')
    expect(parsedCsv.rows[1]).toMatchObject({ name: '李强', company: '本公司', groups: ['同事'] })

    const gbk = Buffer.concat([
      Buffer.from([0xd0, 0xd5, 0xc3, 0xfb, 0x2c, 0xd3, 0xca, 0xcf, 0xe4, 0x0a, 0xcd, 0xf5, 0xc3, 0xf4, 0x2c]),
      Buffer.from('wang@client.cn', 'ascii'),
    ])
    const parsedGbk = parseContactsBuffer(gbk, 'gbk.csv')
    expect(parsedGbk.encoding).toBe('gbk')
    expect(parsedGbk.rows[0]).toMatchObject({ name: '王敏', emails: ['wang@client.cn'] })
  })

  it('预览前 20 条并统计重复与无效，导入上限 10000 条', () => {
    service.create({ name: '已有王敏', emails: ['wang@client.cn'] })
    const lines = ['姓名,邮箱,电话,公司,分组', '王敏,wang@client.cn,138,客户公司,客户']
    for (let index = 0; index < 25; index += 1) lines.push(`联系人${index},c${index}@example.com,139,公司,新分组`)
    lines.push('无联系方式,,,公司,客户')
    const buffer = Buffer.from(lines.join('\n'), 'utf8')
    const preview = service.previewImport({ fileName: 'preview.csv', buffer })
    expect(preview.total).toBe(27)
    expect(preview.preview).toHaveLength(20)
    expect(preview.duplicates).toBe(1)
    expect(preview.invalid).toBe(1)
    expect(preview.rows[0]).toMatchObject({ name: '王敏', duplicate: true, valid: true })
    expect(preview.rows[26]).toMatchObject({ valid: false, duplicate: false })
    expect(preview.rows[26].error).toContain('邮箱或电话')

    const tooMany = ['姓名,邮箱']
    for (let index = 0; index < 10001; index += 1) tooMany.push(`n${index},u${index}@example.com`)
    expect(() => service.previewImport({ fileName: 'big.csv', buffer: Buffer.from(tooMany.join('\n'), 'utf8') })).toThrow(
      /10000/,
    )
  })

  it('导入策略：跳过重复、按邮箱合并、全部新增与失败明细', () => {
    const groups = service.listGroups()
    const client = groups.find((group) => group.name === '客户')!
    const existing = service.create({
      name: '王敏',
      emails: ['wang@client.cn'],
      phones: ['138-0000-1024'],
      groupIds: [client.id],
    })
    const csv = [
      '姓名,邮箱,电话,公司,分组',
      '王敏,wang@client.cn,139-0000-9999,新公司,合作伙伴',
      '李强,li@corp.cn,138-0000-2048,本公司,同事',
      '无联系方式,,,公司,客户',
    ].join('\n')
    const buffer = Buffer.from(csv, 'utf8')

    const skipped = service.importContacts({ fileName: 'a.csv', buffer, strategy: 'skip' })
    expect(skipped).toMatchObject({ total: 3, added: 1, updated: 0, skipped: 1, failed: 1 })
    expect(skipped.failures[0].error).toContain('邮箱或电话')
    expect(skipped.failureCsv).toContain('无联系方式')
    expect(skipped.failureCsv.split('\n')[0]).toContain('error')
    expect(service.get(existing.id).phones).toEqual(['138-0000-1024'])

    const merged = service.importContacts({ fileName: 'a.csv', buffer, strategy: 'merge' })
    expect(merged).toMatchObject({ total: 3, added: 0, updated: 2, skipped: 0, failed: 1 })
    const afterMerge = service.get(existing.id)
    expect(afterMerge.phones).toContain('139-0000-9999')
    expect(afterMerge.company).toBe('新公司')
    expect(afterMerge.groups.map((group) => group.name)).toEqual(expect.arrayContaining(['客户', '合作伙伴']))
    expect(service.listGroups().map((group) => group.name)).toContain('合作伙伴')

    const added = service.importContacts({ fileName: 'a.csv', buffer, strategy: 'add' })
    expect(added).toMatchObject({ total: 3, added: 2, updated: 0, skipped: 0, failed: 1 })
    expect(service.list({ query: '王敏' })).toHaveLength(2)
  })

  it('导出 vCard/CSV 与默认文件名、分组过滤', () => {
    const client = service.listGroups().find((group) => group.name === '客户')!
    const wang = service.create({
      name: '王敏',
      emails: ['wang@client.cn', 'wang.min@client.cn'],
      phones: ['138-0000-1024'],
      company: '客户公司',
      groupIds: [client.id],
    })
    service.create({ name: '李强', emails: ['li@corp.cn'], phones: ['138-0000-2048'] })

    const vcf = service.exportContacts({ format: 'vcf' })
    expect(vcf.filename).toBe('contacts_20261222.vcf')
    expect(vcf.mimeType).toBe('text/vcard')
    expect(vcf.count).toBe(2)
    expect(vcf.content).toContain('BEGIN:VCARD')
    expect(vcf.content).toContain('FN:王敏')
    expect(vcf.content.match(/EMAIL/g)).toHaveLength(3)
    expect(vcf.content).toContain('END:VCARD')

    const csv = service.exportContacts({ format: 'csv', groupId: client.id })
    expect(csv.filename).toBe('contacts_20261222.csv')
    expect(csv.mimeType).toBe('text/csv')
    expect(csv.count).toBe(1)
    expect(csv.content.split('\n')[0]).toContain('姓名')
    expect(csv.content).toContain('王敏')
    expect(csv.content).toContain(wang.emails[1])
    expect(csv.content).not.toContain('李强')
  })
})

describe('SEC-08 联系人导出注入与导入清洗', () => {
  it('CSV 单元格对公式前缀添加单引号保护', () => {
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)")
    expect(csvCell('+1-1')).toBe("'+1-1")
    expect(csvCell('-1-1')).toBe("'-1-1")
    expect(csvCell('@cmd')).toBe("'@cmd")
    expect(csvCell('王敏')).toBe('王敏')
    expect(csvCell('王敏,邮箱')).toBe('"王敏,邮箱"')
  })

  it('vCard 字段转义反斜杠、逗号、分号与换行，阻止属性注入与伪造 END 行', () => {
    expect(vcardEscape('甲,乙;丙\\丁\n戊\r\n己')).toBe('甲\\,乙\\;丙\\\\丁\\n戊\\n己')
    const contact = service.create({
      name: '王敏\nEND:VCARD',
      nickname: '敏,;\\',
      company: '甲;乙',
      title: '经理,总监',
      note: '第一行\nEMAIL;TYPE=INTERNET:evil@example.com',
      emails: ['wang@client.cn'],
      phones: ['+8613800000000'],
    })
    const vcf = service.exportContacts({ format: 'vcf', contactIds: [contact.id] })
    expect(vcf.content).toContain('FN:王敏\\nEND:VCARD')
    expect(vcf.content).toContain('NICKNAME:敏\\,\\;\\\\')
    expect(vcf.content).toContain('ORG:甲\\;乙')
    expect(vcf.content).toContain('TITLE:经理\\,总监')
    expect(vcf.content).toContain('NOTE:第一行\\nEMAIL\\;TYPE=INTERNET:evil@example.com')
    expect(vcf.content.split('\n').filter((line) => line === 'END:VCARD')).toHaveLength(1)
    expect(vcf.content).not.toContain('\nEMAIL;TYPE=INTERNET:evil@example.com')
  })

  it('CSV 导出阻止公式注入，导入清洗控制字符', () => {
    service.create({
      name: '=HYPERLINK("http://evil.example","点我")',
      emails: ['formula@example.com'],
    })
    const csv = service.exportContacts({ format: 'csv' })
    expect(csv.content).toContain(`"'=HYPERLINK(""http://evil.example"",""点我"")"`)

    const parsed = parseContactsBuffer(
      Buffer.from('姓名,昵称,公司,职位,邮箱,电话,分组,备注\n王\u0000敏,敏\u0007,公司\u0001,经理,a@b.cn,13800000000,客户,备\u0000注\n', 'utf8'),
      'contacts.csv',
    )
    expect(parsed.rows[0].name).toBe('王敏')
    expect(parsed.rows[0].nickname).toBe('敏')
    expect(parsed.rows[0].company).toBe('公司')
    expect(parsed.rows[0].note).toBe('备注')
  })
})
