import { readFileSync } from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { ContactsService } from '../../src/main/services/contacts/ContactsService'
import {
  AUTO_COLLECTED_CONTACT_GROUP_NAME,
  CONTACT_AUTO_COLLECT_SETTING_KEY,
  CONTACT_COLLECT_LAST_90_DAYS_SETTING_KEY,
  CONTACT_IGNORE_NOREPLY_SETTING_KEY,
} from '../../src/shared/contactSettings'

const now = new Date(2026, 11, 28, 12, 0, 0).getTime()
const DAY = 86_400_000
const databases: Database.Database[] = []

function setting(db: Database.Database, key: string, value: boolean): void {
  db.prepare(
    `INSERT INTO app_settings(key, value_json) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
  ).run(key, JSON.stringify(value))
}

function createService(): { db: Database.Database; service: ContactsService } {
  const db = new Database(':memory:')
  databases.push(db)
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  db.prepare(
    "INSERT INTO accounts(id, type, email, username, auth_type, created_at, updated_at) VALUES ('a1','imap','me@example.com','me@example.com','password',1,1)",
  ).run()
  db.prepare(
    "INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f1','a1','INBOX','收件箱','inbox',1,1)",
  ).run()
  db.prepare(
    "INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t1','a1','主题',1,1)",
  ).run()
  const insertMessage = db.prepare(
    `INSERT INTO messages(id, account_id, folder_id, thread_id, from_json, to_json, cc_json, received_at, sent_at, created_at, updated_at)
     VALUES (@id, 'a1', 'f1', 't1', @from, @to, @cc, @received, @sent, @created, @created)`,
  )
  insertMessage.run({
    id: 'recent',
    from: JSON.stringify([{ name: 'Alice', email: 'alice@example.com' }]),
    to: JSON.stringify([
      { name: 'Me', email: 'me@example.com' },
      { name: 'Bob', email: 'bob@example.com' },
    ]),
    cc: JSON.stringify([{ name: 'No Reply', email: 'no-reply@example.com' }]),
    received: now - DAY,
    sent: 0,
    created: now - DAY,
  })
  insertMessage.run({
    id: 'old',
    from: JSON.stringify([{ name: 'Old Contact', email: 'old@example.com' }]),
    to: JSON.stringify([{ name: 'Me', email: 'me@example.com' }]),
    cc: '[]',
    received: now - 120 * DAY,
    sent: 0,
    created: now - 120 * DAY,
  })
  return { db, service: new ContactsService(db, { now: () => now }) }
}

afterEach(() => {
  for (const db of databases.splice(0)) db.close()
})

describe('联系人自动收集', () => {
  it('设置页与主流程已接入真实持久化和收集钩子，不再保留假保存提示', () => {
    const root = path.resolve(__dirname, '../..')
    const settings = readFileSync(path.join(root, 'src/renderer/pages/SettingsPage.tsx'), 'utf8')
    const handlers = readFileSync(path.join(root, 'src/main/ipc/registerHandlers.ts'), 'utf8')
    expect(settings).toContain('CONTACT_AUTO_COLLECT_SETTING_KEY')
    expect(settings).toContain("invoke('contacts:collect'")
    expect(settings).not.toContain('自动收集联系人尚未接入')
    expect(settings).not.toContain("toast.success('通讯录与日历设置已保存')")
    expect(settings).toContain('restoreDefaultUiAndNotificationSettings()')
    expect(settings).not.toContain('已打开开源许可清单')
    expect(settings).not.toContain('第三方组件许可见 THIRD_PARTY_NOTICES')
    expect(settings).toContain('CalDAV / CardDAV 同步与冲突策略尚未接入')
    expect(handlers).toContain('contactsService.autoCollectFromMessageIds(messageIds)')
    expect(handlers).toContain('contactsService.autoCollectFromAddresses(')
  })

  it('默认不收集；开启后扫描全部邮件并跳过自己、已存在与 noreply 地址', () => {
    const { db, service } = createService()
    service.create({
      name: '已有联系人',
      emails: ['alice@example.com'],
    })

    expect(service.collectFromMail()).toEqual({ scanned: 0, added: 0, skipped: 0 })

    setting(db, CONTACT_AUTO_COLLECT_SETTING_KEY, true)
    const result = service.collectFromMail()
    expect(result).toEqual({ scanned: 2, added: 2, skipped: 3 })

    const contacts = service.list()
    expect(contacts).toHaveLength(3)
    expect(contacts.filter((contact) => contact.source === 'mail').map((contact) => contact.emails[0]).sort()).toEqual([
      'bob@example.com',
      'old@example.com',
    ])
    const group = service.listGroups().find((item) => item.name === AUTO_COLLECTED_CONTACT_GROUP_NAME)
    expect(group?.count).toBe(2)
    expect(
      contacts
        .filter((contact) => contact.source === 'mail')
        .every((contact) => contact.groups.some((item) => item.name === AUTO_COLLECTED_CONTACT_GROUP_NAME)),
    ).toBe(true)
  })

  it('90 天限制同时约束历史扫描与按消息 ID 自动收集，发送收件人仍实时收集', () => {
    const { db, service } = createService()
    setting(db, CONTACT_AUTO_COLLECT_SETTING_KEY, true)
    setting(db, CONTACT_COLLECT_LAST_90_DAYS_SETTING_KEY, true)

    const recentOnly = service.collectFromMail()
    expect(recentOnly).toEqual({ scanned: 1, added: 2, skipped: 2 })
    expect(service.list().map((contact) => contact.emails[0])).not.toContain('old@example.com')

    const oldMessage = service.autoCollectFromMessageIds(['old'])
    expect(oldMessage.added).toBe(0)
    expect(service.list().map((contact) => contact.emails[0])).not.toContain('old@example.com')

    const sent = service.autoCollectFromAddresses([{ email: 'new-recipient@example.com' }])
    expect(sent.added).toBe(1)
  })

  it('可关闭 noreply 排除，并避免同一地址重复创建联系人', () => {
    const { db, service } = createService()
    setting(db, CONTACT_AUTO_COLLECT_SETTING_KEY, true)
    setting(db, CONTACT_IGNORE_NOREPLY_SETTING_KEY, false)

    const first = service.collectFromMail()
    expect(first.added).toBe(4)
    const second = service.autoCollectFromAddresses([{ email: 'no-reply@example.com' }])
    expect(second).toEqual({ scanned: 1, added: 0, skipped: 1 })
    expect(service.list().filter((contact) => contact.emails.includes('no-reply@example.com'))).toHaveLength(1)
  })
})
