import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'

const now = new Date(2026, 11, 22, 12, 0, 0, 0).getTime()
let db: Database.Database
let write: MailWriteService
let handlers: ReturnType<typeof createIpcHandlers>

beforeEach(() => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  write = new MailWriteService(db)
  db.prepare("INSERT INTO accounts(id, type, email, display_name, auth_type, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','我','password','online',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1','a1','收件箱','inbox',1,1)").run()
  handlers = createIpcHandlers(db, { vault: undefined, write, now: () => now })
})

afterEach(() => {
  db.close()
})

describe('联系人 IPC', () => {
  it('联系人/分组增删改查与参数校验', async () => {
    const initial = await handlers['contacts:list']({})
    expect(initial.ok).toBe(true)
    if (!initial.ok) return
    expect(initial.contacts).toEqual([])
    expect(initial.groups.map((group) => group.name)).toContain('客户')
    const client = initial.groups.find((group) => group.name === '客户')!

    const invalid = await handlers['contacts:save']({ contact: { name: '', emails: ['a@b.cn'] } })
    expect(invalid).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })

    const saved = await handlers['contacts:save']({
      contact: { name: '王敏', emails: ['wang@client.cn'], groupIds: [client.id] },
    })
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    expect(saved.contact.emails).toEqual(['wang@client.cn'])

    const group = await handlers['contacts:groups:save']({ group: { name: '合作伙伴' } })
    expect(group.ok && group.group.name).toBe('合作伙伴')
    if (!group.ok) return
    const duplicate = await handlers['contacts:groups:save']({ group: { name: '合作伙伴' } })
    expect(duplicate).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })

    const deletedGroup = await handlers['contacts:groups:delete']({ id: group.group.id })
    expect(deletedGroup.ok && deletedGroup.deleted).toBe(true)

    const deleted = await handlers['contacts:delete']({ id: saved.contact.id })
    expect(deleted.ok && deleted.deleted).toBe(true)
    const missing = await handlers['contacts:delete']({ id: saved.contact.id })
    expect(missing).toMatchObject({ ok: false, code: 'NOT_FOUND' })

    const bad = await handlers['contacts:list']({ query: 123 })
    expect(bad).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
  })

  it('导入预览/导入/导出经 IPC 正常工作', async () => {
    const csv = '姓名,邮箱,电话,公司,分组\n王敏,wang@client.cn,138,客户公司,客户\n无联系方式,,,公司,客户'
    const contentBase64 = Buffer.from(csv, 'utf8').toString('base64')
    const preview = await handlers['contacts:importPreview']({ fileName: 'a.csv', contentBase64 })
    expect(preview.ok).toBe(true)
    if (!preview.ok) return
    expect(preview).toMatchObject({ total: 2, invalid: 1, duplicates: 0 })

    const result = await handlers['contacts:import']({
      fileName: 'a.csv',
      contentBase64,
      strategy: 'merge',
    })
    expect(result.ok && result.result).toMatchObject({ added: 1, updated: 0, failed: 1, total: 2 })

    const exported = await handlers['contacts:export']({ format: 'vcf' })
    expect(exported.ok).toBe(true)
    if (!exported.ok) return
    expect(exported.export.filename).toBe('contacts_20261222.vcf')
    expect(exported.export.content).toContain('FN:王敏')

    const badBase64 = await handlers['contacts:importPreview']({ fileName: 'a.csv', contentBase64: '' })
    expect(badBase64).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
  })
})
