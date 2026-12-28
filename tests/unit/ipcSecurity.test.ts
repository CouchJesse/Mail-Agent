import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { VaultService } from '../../src/main/security/vault'
import {
  createIpcHandlers,
  registerHandlers,
  type IpcMainLike,
} from '../../src/main/ipc/registerHandlers'
import {
  createIpcSenderGuard,
  isAllowedRendererUrl,
  type IpcSenderGuardWindowLike,
} from '../../src/main/ipc/senderGuard'

let db: Database.Database

beforeEach(() => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
})

afterEach(() => {
  db.close()
})

describe('SEC-02 通用 settings 通道权限收紧', () => {
  const protectedKeys = [
    'redaction_enabled',
    'redaction_attachments_only',
    'attachment_analysis',
    'ai.privacyAcceptedAt',
    'ai.privacyNoticeVersion',
    'ai.redactionDisabledAt',
  ]

  it('拒绝通过通用 settings 通道读取或修改安全与隐私键，并保持数据库不变', async () => {
    const vault = new VaultService(db, {
      isAvailable: () => true,
      encrypt: (plain) => Buffer.from(plain, 'utf8'),
      decrypt: (cipher) => cipher.toString('utf8'),
    })
    const handlers = createIpcHandlers(db, { now: () => 1_700_000_000_000, vault })
    for (const key of protectedKeys) {
      const setResult = await handlers['settings:set']({ key, value: key === 'ai.privacyAcceptedAt' ? 123 : false })
      expect(setResult).toMatchObject({ ok: false, code: 'FORBIDDEN_ACTION' })
      const getResult = await handlers['settings:get']({ key })
      expect(getResult).toMatchObject({ ok: false, code: 'FORBIDDEN_ACTION' })
    }
    const count = db
      .prepare(`SELECT COUNT(*) AS c FROM app_settings WHERE key IN (${protectedKeys.map(() => '?').join(',')})`)
      .get(...protectedKeys) as { c: number }
    expect(count.c).toBe(0)

    const aiSettings = await handlers['ai:settings:get']()
    expect(aiSettings.ok).toBe(true)
    if (aiSettings.ok) expect(aiSettings.settings.redactionEnabled).toBe(true)
  })

  it('仍允许 ui.* 与 rules.aiThreshold 等非敏感通用设置，并限制设置值大小', async () => {
    const handlers = createIpcHandlers(db)
    expect(await handlers['settings:set']({ key: 'ui.mailLayout', value: { left: 240, center: 380 } })).toEqual({ ok: true })
    expect(await handlers['settings:get']({ key: 'ui.mailLayout' })).toEqual({
      ok: true,
      value: { left: 240, center: 380 },
    })
    expect(await handlers['settings:set']({ key: 'rules.aiThreshold', value: 0.65 })).toEqual({ ok: true })
    expect(await handlers['settings:get']({ key: 'rules.aiThreshold' })).toEqual({ ok: true, value: 0.65 })

    const tooLarge = await handlers['settings:set']({ key: 'ui.tooLarge', value: 'x'.repeat(64 * 1024 + 1) })
    expect(tooLarge).toMatchObject({ ok: false, code: 'INPUT_TOO_LARGE' })
  })

  it('允许 shell 启动/托盘设置，并在保存后通知桌面端即时应用', async () => {
    const changed: Array<[string, unknown]> = []
    const handlers = createIpcHandlers(db, {
      onSettingChanged: (key, value) => changed.push([key, value]),
    })
    expect(await handlers['settings:set']({ key: 'shell.autoLaunch', value: true })).toEqual({ ok: true })
    expect(await handlers['settings:get']({ key: 'shell.autoLaunch' })).toEqual({ ok: true, value: true })
    expect(await handlers['settings:set']({ key: 'shell.closeToTray', value: false })).toEqual({ ok: true })
    expect(await handlers['settings:get']({ key: 'shell.closeToTray' })).toEqual({ ok: true, value: false })
    expect(changed).toEqual([
      ['shell.autoLaunch', true],
      ['shell.closeToTray', false],
    ])
  })
})

describe('SEC-03 IPC 发送方校验', () => {
  const sharedWebContents = { id: 1 }

  function makeEvent(overrides: Record<string, unknown> = {}, webContents: unknown = sharedWebContents) {
    return {
      sender: webContents,
      senderFrame: { url: 'mailagent://bundle/index.html', parent: null },
      ...overrides,
    }
  }

  it('仅接受主窗口主 frame 且 URL 属于应用或精确匹配开发 origin', () => {
    const mainWindow: IpcSenderGuardWindowLike = { webContents: sharedWebContents }
    const guard = createIpcSenderGuard({
      getMainWindow: () => mainWindow,
      devServerUrl: 'http://localhost:5173',
    })

    expect(guard(makeEvent())).toBe(true)
    expect(guard(makeEvent({ senderFrame: { url: 'http://localhost:5173/index.html', parent: null } }))).toBe(true)
    expect(guard(makeEvent({ senderFrame: { url: 'http://localhost:5173.evil.example/index.html', parent: null } }))).toBe(false)
    expect(guard(makeEvent({ senderFrame: { url: 'https://evil.example/index.html', parent: null } }))).toBe(false)
    expect(guard(makeEvent({ senderFrame: { url: 'mailagent://bundle/index.html', parent: {} } }))).toBe(false)
    expect(guard(makeEvent({ senderFrame: null }))).toBe(false)
    expect(guard(makeEvent({}, { id: 2 }))).toBe(false)
    expect(guard(makeEvent({ senderFrame: { url: 'mailagent://bundle/index.html', parent: null }, sender: null }))).toBe(false)
    expect(guard(null)).toBe(false)
    expect(isAllowedRendererUrl('mailagent://user@bundle/index.html')).toBe(false)

    const prodGuard = createIpcSenderGuard({ getMainWindow: () => mainWindow })
    expect(prodGuard(makeEvent({ senderFrame: { url: 'http://localhost:5173/index.html', parent: null } }))).toBe(false)
    expect(prodGuard(makeEvent())).toBe(true)
  })

  it('registerHandlers 默认拒绝未提供校验器的调用，并拒绝伪造发送方；可信发送方可正常调用', async () => {
    const listeners = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
    const ipcMain: IpcMainLike = {
      handle(channel, listener) {
        listeners.set(channel, listener)
        return undefined
      },
    }
    const invoke = async (channel: string, event: unknown, payload?: unknown) => {
      const listener = listeners.get(channel)
      if (!listener) throw new Error(`missing listener ${channel}`)
      return listener(event, payload)
    }

    registerHandlers(db, { ipcMain })
    expect(await invoke('calendar:list', makeEvent(), {})).toMatchObject({
      ok: false,
      code: 'FORBIDDEN_ACTION',
    })

    const mainWindow: IpcSenderGuardWindowLike = { webContents: sharedWebContents }
    const trustedListeners = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
    const trustedIpcMain: IpcMainLike = {
      handle(channel, listener) {
        trustedListeners.set(channel, listener)
        return undefined
      },
    }
    registerHandlers(db, {
      ipcMain: trustedIpcMain,
      validateSender: createIpcSenderGuard({ getMainWindow: () => mainWindow }),
    })
    const trustedInvoke = async (channel: string, event: unknown, payload?: unknown) => {
      const listener = trustedListeners.get(channel)
      if (!listener) throw new Error(`missing listener ${channel}`)
      return listener(event, payload)
    }

    expect(await trustedInvoke('calendar:list', makeEvent(), {})).toMatchObject({ ok: true })
    expect(
      await trustedInvoke(
        'calendar:list',
        makeEvent({ senderFrame: { url: 'https://evil.example', parent: null } }),
        {},
      ),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN_ACTION' })
  })
})
