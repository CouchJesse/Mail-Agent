import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { VaultService } from '../../src/main/security/vault'
import type { SmtpTransportLike } from '../../src/main/adapters/smtp/SmtpSender'
import { CONTACT_AUTO_COLLECT_SETTING_KEY } from '../../src/shared/contactSettings'

const now = new Date(2026, 11, 28, 16, 0, 0, 0).getTime()
const SIGNATURE = '李强\n销售经理 <sales@example.com>'

describe('签名在草稿与发信链路中的真实应用', () => {
  let db: Database.Database
  let handlers: ReturnType<typeof createIpcHandlers>
  let sentMessages: Array<Record<string, unknown>>

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(db, migrations)
    sentMessages = []
    const vault = new VaultService(db, {
      isAvailable: () => true,
      encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
      decrypt: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
    })
    const secretRef = vault.store('smtp-password')
    db.prepare(
      `INSERT INTO accounts(id, type, email, display_name, smtp_host, smtp_port, smtp_security, auth_type, username, secret_ref, status, created_at, updated_at)
       VALUES ('a1','imap','me@example.com','我','smtp.example.com',465,'ssl','password','me@example.com',?,'online',1,1)`,
    ).run(secretRef)
    db.prepare('INSERT INTO app_settings(key, value_json) VALUES (?, ?)').run(
      'ui.signatures',
      JSON.stringify([
        { id: 'sig1', name: '工作签名', account: '全部账号', scene: '新邮件 / 回复', content: SIGNATURE },
        { id: '', name: '坏数据', account: '全部账号', scene: '', content: '不应出现' },
      ]),
    )
    const transport: SmtpTransportLike = {
      sendMail: async (message) => {
        sentMessages.push(message)
        return { messageId: '<signature-send-1@example.com>' }
      },
      close: () => undefined,
    }
    handlers = createIpcHandlers(db, {
      vault,
      write: new MailWriteService(db),
      createSmtpTransport: () => transport,
      flushTrigger: { schedule: () => undefined },
      now: () => now,
    })
  })

  afterEach(() => {
    db.close()
  })

  it('发送时按 signatureId 追加签名，转义 HTML，且不把签名写回 outbox 原始正文', async () => {
    const res = await handlers['send:queue']({
      accountId: 'a1',
      draft: {
        subject: '带签名的邮件',
        bodyText: '正文',
        bodyHtml: '<p>正文</p>',
        to: ['target@example.com'],
        cc: [],
        signatureId: 'sig1',
      },
    })
    expect(res).toMatchObject({ ok: true, state: 'sent' })
    expect(sentMessages).toHaveLength(1)
    const message = sentMessages[0]
    expect(message.html).toContain('mailagent-signature')
    expect(message.html).toContain('&lt;sales@example.com&gt;')
    expect(message.html).not.toContain('<sales@example.com>')
    expect(message.text).toContain('-- \n李强\n销售经理 <sales@example.com>')

    const row = db.prepare('SELECT draft_json FROM outbox WHERE state = ?').get('sent') as { draft_json: string } | undefined
    const stored = JSON.parse(row?.draft_json ?? '{}') as Record<string, unknown>
    expect(stored).toMatchObject({ signatureId: 'sig1', bodyText: '正文', bodyHtml: '<p>正文</p>' })
    const sentCopy = db.prepare("SELECT body_text, body_html FROM messages WHERE source = 'send'").get() as
      | { body_text: string; body_html: string }
      | undefined
    expect(sentCopy?.body_text).toContain('李强')
    expect(sentCopy?.body_html).toContain('mailagent-signature')
  })

  it('签名不存在时不阻断发送，也不追加伪造内容', async () => {
    const res = await handlers['send:queue']({
      accountId: 'a1',
      draft: {
        subject: '签名已删除',
        bodyText: '正文',
        bodyHtml: '<p>正文</p>',
        to: ['target@example.com'],
        cc: [],
        signatureId: 'missing',
      },
    })
    expect(res).toMatchObject({ ok: true, state: 'sent' })
    expect(sentMessages[0].html).toBe('<p>正文</p>')
    expect(sentMessages[0].text).toBe('正文')
  })

  it('纯文本正文发送时不生成 HTML 正文，签名只追加到纯文本', async () => {
    const res = await handlers['send:queue']({
      accountId: 'a1',
      draft: {
        subject: '纯文本邮件',
        bodyText: '纯文本正文',
        bodyHtml: '',
        to: ['target@example.com'],
        cc: [],
        signatureId: 'sig1',
      },
    })
    expect(res).toMatchObject({ ok: true, state: 'sent' })
    expect(sentMessages).toHaveLength(1)
    expect(sentMessages[0].html).toBeFalsy()
    expect(sentMessages[0].text).toContain('纯文本正文')
    expect(sentMessages[0].text).toContain('-- \n李强\n销售经理 <sales@example.com>')
    const sentCopy = db.prepare("SELECT body_text, body_html FROM messages WHERE source = 'send'").get() as
      | { body_text: string; body_html: string | null }
      | undefined
    expect(sentCopy?.body_html).toBeFalsy()
    expect(sentCopy?.body_text).toContain('销售经理')
  })

  it('草稿保存与列出保留 signatureId，但不提前把签名写入正文', async () => {
    const saved = await handlers['drafts:save']({
      accountId: 'a1',
      draft: {
        subject: '草稿签名',
        bodyText: '草稿正文',
        bodyHtml: '<p>草稿正文</p>',
        to: ['target@example.com'],
        cc: [],
        signatureId: 'sig1',
      },
    })
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    expect(saved.draft).toMatchObject({
      signatureId: 'sig1',
      bodyText: '草稿正文',
      bodyHtml: '<p>草稿正文</p>',
    })
    const listed = await handlers['drafts:list']({})
    expect(listed.ok && listed.drafts[0]).toMatchObject({ signatureId: 'sig1' })
  })

  it('纯文本草稿保留正文文本且不写入 HTML 正文', async () => {
    const saved = await handlers['drafts:save']({
      accountId: 'a1',
      draft: {
        subject: '纯文本草稿',
        bodyText: '第一段\n\n第二段',
        bodyHtml: '',
        to: ['target@example.com'],
        cc: [],
      },
    })
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    expect(saved.draft.bodyHtml).toBeFalsy()
    expect(saved.draft.bodyText).toBe('第一段\n\n第二段')
    const listed = await handlers['drafts:list']({})
    expect(listed.ok && listed.drafts[0].bodyHtml).toBeFalsy()
  })

  it('开启自动收集后把发件收件人加入陌生联系人', async () => {
    db.prepare('INSERT INTO app_settings(key, value_json) VALUES (?, ?)').run(
      CONTACT_AUTO_COLLECT_SETTING_KEY,
      'true',
    )
    const res = await handlers['send:queue']({
      accountId: 'a1',
      draft: {
        subject: '自动收集收件人',
        bodyText: '正文',
        bodyHtml: '<p>正文</p>',
        to: ['new-recipient@example.com'],
        cc: ['copy@example.com'],
        bcc: [],
      },
    })
    expect(res).toMatchObject({ ok: true, state: 'sent' })
    const listed = await handlers['contacts:list']({})
    expect(listed.ok).toBe(true)
    if (!listed.ok) return
    const emails = listed.contacts.flatMap((contact) => contact.emails)
    expect(emails).toContain('new-recipient@example.com')
    expect(emails).toContain('copy@example.com')
    expect(listed.groups.some((group) => group.name === '陌生联系人')).toBe(true)
  })
})
