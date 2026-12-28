import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'
import { VaultService } from '../../src/main/security/vault'

let db: Database.Database
let handlers: ReturnType<typeof createIpcHandlers>

beforeEach(() => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  const vault = new VaultService(db, {
    isAvailable: () => true,
    encrypt: (plain) => Buffer.from(plain, 'utf8'),
    decrypt: (cipher) => cipher.toString('utf8'),
  })
  handlers = createIpcHandlers(db, { vault })
})

afterEach(() => {
  db.close()
})

describe('SEC-09 IPC 输入大小与数量限制', () => {
  it('拒绝超长设置键与 Provider 字段', async () => {
    expect(await handlers['settings:get']({ key: 'ui.' + 'x'.repeat(120) })).toMatchObject({
      ok: false,
      code: 'VALIDATION_ERROR',
    })
    expect(
      await handlers['ai:providers:save']({
        name: '测试',
        baseUrl: `https://api.example.com/${'a'.repeat(2048)}`,
        apiKey: 'sk-test',
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
    expect(
      await handlers['ai:providers:test']({
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'k'.repeat(4097),
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
  })

  it('拒绝超长搜索查询、发件内容与日历输入', async () => {
    expect(await handlers['search:query']({ query: 'x'.repeat(1001) })).toMatchObject({
      ok: false,
      code: 'VALIDATION_ERROR',
    })
    expect(
      await handlers['mail:listMessages']({
        query: 'x'.repeat(501),
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
    expect(
      await handlers['send:queue']({
        accountId: 'a1',
        draft: {
          subject: 'x'.repeat(2001),
          bodyText: '正文',
          to: ['a@example.com'],
          cc: [],
        },
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
    expect(await handlers['calendar:icsPreview']({ icsText: 'A'.repeat(1_000_001) })).toMatchObject({
      ok: false,
      code: 'VALIDATION_ERROR',
    })
    expect(
      await handlers['calendar:events:save']({
        event: {
          title: 'x'.repeat(501),
          startAt: 1,
          endAt: 2,
        },
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
  })

  it('联系人导入在解码前校验 Base64 格式与 10MB 解码上限', async () => {
    const oversizedBase64 = 'A'.repeat(14_000_000)
    expect(
      await handlers['contacts:importPreview']({
        fileName: 'contacts.csv',
        contentBase64: oversizedBase64,
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
    expect(
      await handlers['contacts:import']({
        fileName: 'contacts.csv',
        contentBase64: oversizedBase64,
        strategy: 'add',
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
    expect(
      await handlers['contacts:importPreview']({
        fileName: 'contacts.csv',
        contentBase64: 'not-base64!!!',
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
    expect(
      await handlers['contacts:save']({
        contact: { name: '王敏', note: 'x'.repeat(2001) },
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
  })

  it('限制洞察 payload、聚合导出结果与系统通知文本大小', async () => {
    expect(
      await handlers['insights:action']({
        insightId: 'missing',
        action: 'ignore',
        payload: { data: 'x'.repeat(300 * 1024) },
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
    expect(
      await handlers['aggregate:export']({
        result: { huge: 'x'.repeat(5 * 1024 * 1024) },
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
    const notified: string[] = []
    const withNotify = createIpcHandlers(db, {
      vault: new VaultService(db, {
        isAvailable: () => true,
        encrypt: (plain) => Buffer.from(plain, 'utf8'),
        decrypt: (cipher) => cipher.toString('utf8'),
      }),
      notify: (input) => notified.push(input.subject ?? ''),
    })
    expect(await withNotify['app:notify']({ subject: 'x'.repeat(2001) })).toMatchObject({
      ok: false,
      code: 'VALIDATION_ERROR',
    })
    expect(notified).toEqual([])
  })
})
