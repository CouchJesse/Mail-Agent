import Database from 'better-sqlite3'
import { beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { VaultService, type CryptoProvider } from '../../src/main/security/vault'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { ProviderService } from '../../src/main/services/ai/providerService'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'
import {
  AI_PRIVACY_NOTICE,
  AI_PRIVACY_NOTICE_VERSION,
  aiPrivacyNoticeText,
  isAiPrivacyAccepted,
} from '../../src/shared/aiPrivacy'

const fakeCrypto: CryptoProvider = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
  decrypt: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
}

let db: Database.Database
let vault: VaultService
let service: ProviderService
let clock: number

beforeEach(() => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  vault = new VaultService(db, fakeCrypto)
  clock = new Date(2026, 11, 22, 12, 0, 0).getTime()
  service = new ProviderService(db, { vault, now: () => clock })
})

function seedMessageAndAttachment(): void {
  const write = new MailWriteService(db)
  db.prepare(
    "INSERT INTO accounts(id, type, email, display_name, auth_type, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','李强','password','online',1,1)",
  ).run()
  db.prepare(
    "INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1','a1','收件箱','inbox',1,1)",
  ).run()
  db.prepare(
    "INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t1','a1','账单',1,1)",
  ).run()
  write.upsertMessage({
    id: 'm1',
    accountId: 'a1',
    folderId: 'f1',
    threadId: 't1',
    subject: '账单',
    bodyText: '请查收账单',
    attachmentNames: ['账单.pdf'],
    sentAt: clock,
    receivedAt: clock,
    from: [{ name: '王敏', email: 'wangmin@example.com' }],
    to: [{ name: '李强', email: 'me@example.com' }],
  })
  db.prepare(
    `INSERT INTO attachments(id, message_id, filename, content_type, size_bytes, state, text_status, created_at, updated_at)
     VALUES ('att-1', 'm1', '账单.pdf', 'application/pdf', 100, 'local', 'done', 1, 1)`,
  ).run()
  db.prepare(
    `INSERT INTO attachment_texts(attachment_id, message_id, status, text, text_len, text_hash, extractor, extracted_at)
     VALUES ('att-1', 'm1', 'done', '账单关键词文本 45 天账期', 18, 'hash', 'test', 1)`,
  ).run()
  const row = db.prepare("SELECT rowid AS rowid FROM attachment_texts WHERE attachment_id = 'att-1'").get() as {
    rowid: number
  }
  db.prepare('INSERT INTO attachment_texts_fts(rowid, text) VALUES (?, ?)').run(row.rowid, '账单关键词文本 45 天账期')
}

describe('隐私说明内容与版本', () => {
  it('包含版本、出站范围、脱敏示例，并准确描述 SQLite 明文、备份、清除与诊断边界', () => {
    expect(AI_PRIVACY_NOTICE_VERSION).toBeTruthy()
    expect(AI_PRIVACY_NOTICE.version).toBe(AI_PRIVACY_NOTICE_VERSION)
    expect(AI_PRIVACY_NOTICE.sections).toHaveLength(4)
    const text = aiPrivacyNoticeText()
    expect(text).toContain('Base URL')
    expect(text).toContain('模型服务方')
    expect(text).toContain('不向其他第三方地址发送')
    expect(text).toContain('APPDATA')
    expect(text).toContain('DPAPI')
    expect(text).toContain('本地脱敏默认开启')
    expect(text).toContain('明文形式存储')
    expect(text).toContain('关闭「分析附件内容」时自动清理')
    expect(text).toContain('自动保留 7 天')
    expect(text).toContain('不写入邮件正文、密码、OAuth 令牌或 API Key')
    expect(text).toContain('导出诊断包')
    expect(text).toContain('诊断包包含脱敏日志')
    expect(text).toContain('诊断包本身也未加密')
    expect(text).toContain('已导出的诊断 ZIP')
    // 不得把已实现的自动保留/备份/数据清除说成尚未提供，也不得保留过期声明
    expect(text).not.toContain('尚未提供运行日志自动轮转')
    expect(text).toContain('清除全部本地数据与凭据')
    expect(text).not.toContain('备份包与诊断包不包含')
    expect(text).not.toContain('清除全部凭据或清除全部本地数据与凭据（需二次确认，不可恢复）')
    const labels = AI_PRIVACY_NOTICE.redactionExamples.map((item) => item.label)
    expect(labels).toEqual(['手机号', '身份证', '银行卡', '邮箱'])
    expect(AI_PRIVACY_NOTICE.redactionExamples[0]).toEqual({
      label: '手机号',
      raw: '13800138000',
      placeholder: '【手机号_1】',
    })
    expect(text).toContain('【手机号_1】')
  })

  it('isAiPrivacyAccepted 要求确认时间与当前版本一致', () => {
    expect(isAiPrivacyAccepted({ privacyAcceptedAt: null, privacyNoticeVersion: null })).toBe(false)
    expect(isAiPrivacyAccepted({ privacyAcceptedAt: 123, privacyNoticeVersion: 'old' })).toBe(false)
    expect(
      isAiPrivacyAccepted({ privacyAcceptedAt: 123, privacyNoticeVersion: AI_PRIVACY_NOTICE_VERSION }),
    ).toBe(true)
  })
})

describe('ProviderService 隐私留痕与脱敏确认', () => {
  it('确认隐私说明记录时间与版本；版本变化需重新确认', () => {
    expect(service.isPrivacyAccepted()).toBe(false)
    expect(service.getAiSettings()).toMatchObject({
      privacyAcceptedAt: null,
      privacyNoticeVersion: null,
      redactionEnabled: true,
      redactionDisabledAt: null,
    })
    expect(() => service.setAiSetting('privacyAccepted', false)).toThrow(/true/)
    expect(() => service.setAiSetting('privacyAccepted', 'yes')).toThrow(/true/)
    const settings = service.setAiSetting('privacyAccepted', true)
    expect(settings.privacyAcceptedAt).toBe(clock)
    expect(settings.privacyNoticeVersion).toBe(AI_PRIVACY_NOTICE_VERSION)
    expect(service.isPrivacyAccepted()).toBe(true)

    // 说明版本变化后视为未确认
    db.prepare("UPDATE app_settings SET value_json = '\"old-version\"' WHERE key = 'ai.privacyNoticeVersion'").run()
    expect(service.isPrivacyAccepted()).toBe(false)
  })

  it('关闭脱敏必须 confirmRedactionOff=true 并写入 ai.redactionDisabledAt', () => {
    expect(() => service.setAiSetting('redactionEnabled', false)).toThrow(/confirmRedactionOff|确认/)
    expect(service.getAiSettings().redactionEnabled).toBe(true)
    expect(service.getAiSettings().redactionDisabledAt).toBeNull()
    const updated = service.setAiSetting('redactionEnabled', false, { confirmRedactionOff: true })
    expect(updated.redactionEnabled).toBe(false)
    expect(updated.redactionDisabledAt).toBe(clock)
    expect(service.getAiSettings().redactionDisabledAt).toBe(clock)
    const reenabled = service.setAiSetting('redactionEnabled', true)
    expect(reenabled.redactionEnabled).toBe(true)
  })
})

describe('IPC 首次启用与设置校验', () => {
  it('首次保存配置前必须确认隐私说明；确认后可保存', async () => {
    const handlers = createIpcHandlers(db, { vault, now: () => clock })
    const payload = {
      name: '隐私测试',
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-privacy-secret-1234',
      models: ['m1'],
      defaultModel: 'm1',
    }
    const rejected = await handlers['ai:providers:save'](payload)
    expect(rejected.ok).toBe(false)
    if (!rejected.ok) {
      expect(rejected.code).toBe('VALIDATION_ERROR')
      expect(rejected.message).toContain('隐私')
    }
    const listBefore = await handlers['ai:providers:list']()
    expect(listBefore.ok).toBe(true)
    if (listBefore.ok) expect(listBefore.providers).toEqual([])

    const accepted = await handlers['ai:settings:set']({ key: 'privacyAccepted', value: true })
    expect(accepted.ok).toBe(true)
    if (accepted.ok) {
      expect(accepted.settings.privacyAcceptedAt).toBe(clock)
      expect(accepted.settings.privacyNoticeVersion).toBe(AI_PRIVACY_NOTICE_VERSION)
    }

    const saved = await handlers['ai:providers:save'](payload)
    expect(saved.ok).toBe(true)
    if (saved.ok) expect(saved.provider.keyLast4).toBe('1234')

    // 旧版本确认不通过
    db.prepare("UPDATE app_settings SET value_json = '\"old-version\"' WHERE key = 'ai.privacyNoticeVersion'").run()
    const again = await handlers['ai:providers:save']({ ...payload, name: '隐私测试二' })
    expect(again.ok).toBe(false)
    if (!again.ok) expect(again.code).toBe('VALIDATION_ERROR')
  })

  it('ai:settings:set 校验脱敏关闭确认并清理关闭附件分析后的文本', async () => {
    seedMessageAndAttachment()
    const handlers = createIpcHandlers(db, { vault, now: () => clock })
    await handlers['ai:settings:set']({ key: 'privacyAccepted', value: true })

    const denied = await handlers['ai:settings:set']({ key: 'redactionEnabled', value: false })
    expect(denied.ok).toBe(false)
    if (!denied.ok) expect(denied.code).toBe('VALIDATION_ERROR')
    const stillOn = await handlers['ai:settings:get']()
    expect(stillOn.ok).toBe(true)
    if (stillOn.ok) expect(stillOn.settings.redactionEnabled).toBe(true)

    clock += 60_000
    const confirmed = await handlers['ai:settings:set']({
      key: 'redactionEnabled',
      value: false,
      confirmRedactionOff: true,
    })
    expect(confirmed.ok).toBe(true)
    if (confirmed.ok) {
      expect(confirmed.settings.redactionEnabled).toBe(false)
      expect(confirmed.settings.redactionDisabledAt).toBe(clock)
    }

    const ftsBefore = db
      .prepare("SELECT COUNT(*) AS c FROM attachment_texts_fts WHERE attachment_texts_fts MATCH '关键词文本'")
      .get() as { c: number }
    expect(ftsBefore.c).toBe(1)

    const disabled = await handlers['ai:settings:set']({ key: 'attachmentAnalysis', value: false })
    expect(disabled.ok).toBe(true)
    if (disabled.ok) expect(disabled.settings.attachmentAnalysis).toBe(false)

    const textRow = db
      .prepare("SELECT text, status, text_len FROM attachment_texts WHERE attachment_id = 'att-1'")
      .get() as { text: string | null; status: string; text_len: number }
    expect(textRow.text).toBeNull()
    expect(textRow.status).toBe('skipped')
    expect(textRow.text_len).toBe(0)
    const attachmentRow = db.prepare("SELECT text_status FROM attachments WHERE id = 'att-1'").get() as {
      text_status: string
    }
    expect(attachmentRow.text_status).toBe('skipped')
    const ftsAfter = db
      .prepare("SELECT COUNT(*) AS c FROM attachment_texts_fts WHERE attachment_texts_fts MATCH '关键词文本'")
      .get() as { c: number }
    expect(ftsAfter.c).toBe(0)
    const stored = db.prepare("SELECT value_json FROM app_settings WHERE key = 'attachment_analysis'").get() as {
      value_json: string
    }
    expect(JSON.parse(stored.value_json)).toBe(false)
  })
})
