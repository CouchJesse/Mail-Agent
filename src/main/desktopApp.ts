import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  nativeImage,
  Notification,
  ipcMain,
  net,
  protocol,
  safeStorage,
  session,
  shell,
  Tray,
} from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import type Database from 'better-sqlite3'
import {
  APP_HOST,
  APP_SCHEME,
  DEFAULT_CLOSE_TO_TRAY,
  TRAY_CONFIRMED_SETTING_KEY,
  buildWindowOptions,
  formatNewMailNotification,
  isWithinQuietHours,
  mailtoToComposeHash,
  resolveCloseAction,
  trayConfirmedFromSetting,
} from './windowOptions'
import { DB_FILE_NAME } from '../shared/app'
import type { EmlOpenPayload, PrintEmailRequest, PrintEmailResponse } from '../shared/ipcContracts'
import type { CalendarReminder } from '../shared/p6Contracts'
import type { UpdateCheckResult } from '../shared/updateContracts'
import type { SmtpSenderConfig, SmtpTransportLike } from './adapters/smtp/SmtpSender'
import type { ConnectivityTesterLike } from './ipc/registerHandlers'
import { findEmlArgument, readEmlPayload } from './emlFile'
import { createIpcSenderGuard, isAllowedRendererUrl } from './ipc/senderGuard'
import { createFileSyncLog } from './services/sync/SyncLog'
import { closeDatabase } from './db/lifecycle'
import { rebuildSearchIndexes } from './db/ftsMaintenance'
import { applyPendingRestore } from './services/backup/BackupService'
import { applyPendingDataClear } from './services/backup/DataClearService'
import { withSecurityHeaders } from './protocolSecurity'
import { buildPrintHtml, PRINT_DOCUMENT_CSP } from './printHtml'
import {
  createPrintDocument,
  getPrintDocument,
  PRINT_HOST,
  PRINT_SCHEME,
  printDocumentUrl,
  releasePrintDocument,
} from './printDocuments'

const APP_NAME = 'Mail Agent'
// 打包应用必须忽略环境变量中的开发服务器地址，避免被引导到非受信来源加载界面。
const devServerUrl = app.isPackaged ? '' : process.env.VITE_DEV_SERVER_URL ?? ''
const ROOT_DIR = path.resolve(__dirname, '..', '..')
const DIST_DIR = path.join(ROOT_DIR, 'dist')
const PRELOAD = path.join(__dirname, '..', 'preload', 'index.cjs')

export interface ConsoleError { message: string }

/** 截图等开发辅助能力通过独立入口注入，生产主入口不包含相关逻辑 */
export interface CaptureHooks {
  prepareWindow(win: BrowserWindow): void
  run(win: BrowserWindow, consoleErrors: ConsoleError[]): Promise<void>
  onStartupError(message: string, error: unknown): void
}

export interface DesktopStartOptions {
  userDataDir?: string
  disableSingleInstanceLock?: boolean
  disableBackgroundJobs?: boolean
  createSmtpTransport?: (config: SmtpSenderConfig) => SmtpTransportLike
  connectivity?: ConnectivityTesterLike
}

let captureHooks: CaptureHooks | null = null
let mainWindow: BrowserWindow | null = null
const validateIpcSender = createIpcSenderGuard({
  getMainWindow: () => mainWindow,
  devServerUrl,
})
let tray: Tray | null = null
let isQuitting = false
let trayConfirmed = false
let pendingMailtoHash: string | null = null
let localDb: Database.Database | null = null
let localDbClosed = false

function readSettingFlag(key: string): boolean {
  if (!localDb) return false
  try {
    const row = localDb.prepare('SELECT value_json FROM app_settings WHERE key = ?').get(key) as
      | { value_json?: string }
      | undefined
    if (!row?.value_json) return false
    return trayConfirmedFromSetting(JSON.parse(row.value_json))
  } catch {
    return false
  }
}

function writeSettingFlag(key: string, value: boolean): void {
  if (!localDb) return
  try {
    localDb
      .prepare(
        'INSERT INTO app_settings(key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json',
      )
      .run(key, JSON.stringify(value))
  } catch {
    // 数据库不可用时仅保留内存状态
  }
}

function readSettingValue(key: string, fallback: unknown): unknown {
  if (!localDb) return fallback
  try {
    const row = localDb.prepare('SELECT value_json FROM app_settings WHERE key = ?').get(key) as
      | { value_json?: string }
      | undefined
    if (!row?.value_json) return fallback
    return JSON.parse(row.value_json) as unknown
  } catch {
    return fallback
  }
}

function readSettingBoolean(key: string, fallback: boolean): boolean {
  const value = readSettingValue(key, fallback)
  return typeof value === 'boolean' ? value : fallback
}

function readSettingString(key: string, fallback: string): string {
  const value = readSettingValue(key, fallback)
  return typeof value === 'string' ? value : fallback
}

function isDndActive(now: Date = new Date()): boolean {
  return (
    readSettingBoolean('ui.dndEnabled', false) &&
    isWithinQuietHours(now, readSettingString('ui.dndStart', '22:00'), readSettingString('ui.dndEnd', '08:00'))
  )
}

function applyAutoLaunch(enabled: boolean): void {
  // 开发环境的 electron.exe 不是用户安装路径，不能注册开机启动。
  if (!app.isPackaged) return
  try {
    app.setLoginItemSettings({ openAtLogin: enabled })
  } catch (error) {
    console.error('[shell] 设置开机启动失败：', error)
  }
}

function showMainWindow(win?: BrowserWindow | null): void {
  const target = win ?? mainWindow ?? BrowserWindow.getAllWindows()[0]
  if (!target) return
  if (target.isMinimized()) target.restore()
  target.show()
  target.focus()
}

function openComposeHash(hash: string): void {
  const win = mainWindow ?? BrowserWindow.getAllWindows()[0]
  if (!win) {
    pendingMailtoHash = hash
    return
  }
  showMainWindow(win)
  const apply = () => {
    win.webContents
      .executeJavaScript(`window.location.hash = ${JSON.stringify(hash)}; true`)
      .catch(() => undefined)
  }
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', apply)
  else apply()
}

function handleExternalUrl(url: string): void {
  const hash = mailtoToComposeHash(url)
  if (hash) openComposeHash(hash)
}

function notifyNewMail(input: { count?: number; from?: string; subject?: string }): void {
  if (captureHooks || !Notification.isSupported()) return
  if (!readSettingBoolean('ui.notificationsEnabled', true) || isDndActive()) return
  const preview = readSettingBoolean('ui.notificationPreview', true)
  const copy = formatNewMailNotification(preview ? input : { count: input.count })
  const notification = new Notification({ title: copy.title, body: copy.body })
  notification.on('click', () => showMainWindow())
  notification.show()
}

function notifyCalendarReminder(reminder: CalendarReminder): void {
  if (captureHooks || !Notification.isSupported()) return
  if (isDndActive()) return
  const start = new Date(reminder.startAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  const notification = new Notification({
    title: `日程提醒：${reminder.title}`,
    body: `${start} 开始${reminder.location ? ` · ${reminder.location}` : ''}`,
  })
  notification.on('click', () => showMainWindow())
  notification.show()
}

function setupTray(): void {
  if (captureHooks || tray) return
  let image = nativeImage.createFromPath(path.join(DIST_DIR, 'favicon.svg'))
  if (image.isEmpty()) image = nativeImage.createEmpty()
  tray = new Tray(image)
  tray.setToolTip(APP_NAME)
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '打开 Mail Agent', click: () => showMainWindow() },
      { type: 'separator' },
      {
        label: '退出',
        click: () => {
          isQuitting = true
          app.quit()
        },
      },
    ]),
  )
  tray.on('click', () => showMainWindow())
  tray.on('double-click', () => showMainWindow())
}

// 通过 .eml 文件关联唤起时，窗口尚未就绪的路径先暂存，加载完成后再投递
let pendingEmlPath: string | null = null
// 最近一次打开的 .eml 内容，供渲染层挂载后主动拉取，避免丢失早于监听的推送
let activeEmlPayload: EmlOpenPayload | null = null

async function openEmlFile(filePath: string): Promise<void> {
  const win = mainWindow
  if (!win) {
    pendingEmlPath = filePath
    return
  }
  try {
    const payload = await readEmlPayload(filePath)
    activeEmlPayload = payload
    console.info(`[eml] 已加载外部邮件：${filePath}`)
    showMainWindow()
    if (win.isMinimized()) win.restore()
    win.webContents.send('eml:open', payload)
    win.focus()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[eml] 打开邮件文件失败：', message)
    dialog.showErrorBox('无法打开邮件文件', `${filePath}\n\n${message}`)
  }
}

function flushPendingEml(): void {
  const filePath = pendingEmlPath
  if (!filePath) return
  pendingEmlPath = null
  void openEmlFile(filePath)
}

export function startDesktopApp(capture?: CaptureHooks, options: DesktopStartOptions = {}): void {
captureHooks = capture ?? null

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  { scheme: PRINT_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: false, corsEnabled: false, stream: true } },
])

app.setName(APP_NAME)
app.setPath('userData', options.userDataDir ?? path.join(app.getPath('appData'), 'MailAgent'))

if (!captureHooks && !options.disableSingleInstanceLock) {
  const gotLock = app.requestSingleInstanceLock()
  if (!gotLock) {
    app.quit()
  } else {
    app.on('second-instance', (_event, argv) => {
      showMainWindow()
      // 文件关联双击会以第二实例启动，需把 .eml 路径转交给已运行的窗口
      const emlPath = findEmlArgument(argv)
      if (emlPath) {
        void openEmlFile(emlPath)
        return
      }
      const mailtoArg = argv.find((arg) => /^mailto:/i.test(arg))
      if (mailtoArg) handleExternalUrl(mailtoArg)
    })
  }
}

function registerAppProtocol(): void {
  protocol.handle(APP_SCHEME, async (request) => {
    try {
      const url = new URL(request.url)
      if (url.host !== APP_HOST) return withSecurityHeaders(new Response('Not Found', { status: 404 }))
      let pathname = decodeURIComponent(url.pathname)
      if (!pathname || pathname === '/') pathname = '/index.html'
      if (pathname.includes('\0')) return withSecurityHeaders(new Response('Forbidden', { status: 403 }))
      const filePath = path.normalize(path.join(DIST_DIR, pathname))
      if (filePath !== DIST_DIR && !filePath.startsWith(DIST_DIR + path.sep)) {
        return withSecurityHeaders(new Response('Forbidden', { status: 403 }))
      }
      const response = await net.fetch(pathToFileURL(filePath).toString())
      return withSecurityHeaders(response)
    } catch {
      return withSecurityHeaders(new Response('Not Found', { status: 404 }))
    }
  })
}

function registerPrintProtocol(): void {
  protocol.handle(PRINT_SCHEME, async (request) => {
    try {
      const url = new URL(request.url)
      if (url.host !== PRINT_HOST) return new Response('Not Found', { status: 404 })
      const token = decodeURIComponent(url.pathname.replace(/^\/+/, ''))
      const html = getPrintDocument(token)
      if (!html) return new Response('Not Found', { status: 404 })
      return new Response(html, {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy': PRINT_DOCUMENT_CSP,
          'referrer-policy': 'no-referrer',
          'cache-control': 'no-store',
        },
      })
    } catch {
      return new Response('Not Found', { status: 404 })
    }
  })
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    ...buildWindowOptions(PRELOAD),
    useContentSize: true,
  })
  captureHooks?.prepareWindow(win)
  mainWindow = win

  win.on('close', (event) => {
    if (isQuitting || captureHooks) return
    const action = resolveCloseAction({
      closeToTray: readSettingBoolean('shell.closeToTray', DEFAULT_CLOSE_TO_TRAY),
      confirmed: trayConfirmed,
    })
    if (action === 'minimize-to-tray') {
      event.preventDefault()
      win.hide()
      return
    }
    if (action === 'confirm-close-to-tray') {
      event.preventDefault()
      const choice = dialog.showMessageBoxSync(win, {
        type: 'question',
        buttons: ['最小化到托盘', '退出 Mail Agent', '取消'],
        defaultId: 0,
        cancelId: 2,
        title: '关闭 Mail Agent',
        message: '关闭窗口时希望如何处理？',
        detail:
          '选择最小化到托盘后，Mail Agent 会继续在后台收信；可在托盘菜单中退出。此选择会被记住。',
      })
      if (choice === 0) {
        trayConfirmed = true
        writeSettingFlag(TRAY_CONFIRMED_SETTING_KEY, true)
        win.hide()
      } else if (choice === 1) {
        isQuitting = true
        app.quit()
      }
    }
  })
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })

  win.once('ready-to-show', () => {
    win.show()
    if (captureHooks) win.focus()
  })

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  win.webContents.on('will-navigate', (event, url) => {
    const allowed = isAllowedRendererUrl(url, devServerUrl)
    if (!allowed) {
      event.preventDefault()
    }
  })

  return win
}

async function loadApp(win: BrowserWindow): Promise<void> {
  if (devServerUrl) {
    await win.loadURL(devServerUrl)
  } else {
    await win.loadURL(`${APP_SCHEME}://${APP_HOST}/index.html`)
  }
}

function trackConsoleErrors(win: BrowserWindow, consoleErrors: ConsoleError[]): void {
  win.webContents.on('console-message', (details: unknown) => {
    const record = (details && typeof details === 'object' ? details : {}) as { level?: unknown; message?: unknown }
    const level = record.level
    const message = record.message
    if (level === 'error' || level === 3) {
      consoleErrors.push({ message: String(message) })
      console.error(`[renderer:error] ${message}`)
    }
  })

  win.webContents.on('render-process-gone', (_event, details) => {
    console.error(`[renderer] 进程退出：${details.reason}`)
  })
}

// 在隐藏窗口中渲染邮件 HTML 后调用 webContents.print；取消打印时 printed 为 false
async function printEmail(request: PrintEmailRequest): Promise<PrintEmailResponse> {
  const printToken = createPrintDocument(buildPrintHtml(request))
  let win: BrowserWindow | null = null
  try {
    win = new BrowserWindow({
      show: false,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        javascript: false,
        spellcheck: false,
      },
    })
    const printWindow = win
    await printWindow.loadURL(printDocumentUrl(printToken))
    const printed = await new Promise<boolean>((resolve) => {
      printWindow.webContents.print({ silent: false, printBackground: true }, (success) => resolve(success))
    })
    return { printed }
  } catch (error) {
    console.error('[print] 打印邮件失败：', error instanceof Error ? error.message : String(error))
    return { printed: false }
  } finally {
    if (win && !win.isDestroyed()) win.destroy()
    releasePrintDocument(printToken)
  }
}

async function readThirdPartyNotices(): Promise<string> {
  const filePath = app.isPackaged
    ? path.join(process.resourcesPath, 'THIRD_PARTY_NOTICES.md')
    : path.join(app.getAppPath(), 'THIRD_PARTY_NOTICES.md')
  const stat = await fs.promises.stat(filePath)
  if (!stat.isFile()) throw new Error('第三方许可清单不是文件')
  if (stat.size > 2 * 1024 * 1024) throw new Error('第三方许可清单超过读取上限')
  return fs.promises.readFile(filePath, 'utf8')
}

async function setupIpc(options: DesktopStartOptions = {}): Promise<void> {
  const [
    { openDatabase },
    { registerHandlers },
    { VaultService },
    { createDefaultConnectivityTester },
    updateService,
  ] = await Promise.all([
    import('./db'),
    import('./ipc/registerHandlers'),
    import('./security/vault'),
    import('./connectivityFactory'),
    import('./services/update/updateService'),
  ])
  const dbPath = path.join(app.getPath('userData'), DB_FILE_NAME)
  const updatesDir = path.join(app.getPath('userData'), 'updates')
  let trustedUpdate: UpdateCheckResult | null = null
  const UPDATE_TRUST_TTL_MS = 30 * 60_000
  fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  const pendingDataClear = await applyPendingDataClear(path.dirname(dbPath))
  const pendingRestore = await applyPendingRestore(path.dirname(dbPath))
  const db = openDatabase(dbPath)
  localDb = db
  let indexRebuildFailed = false
  if (pendingRestore.applied) {
    try {
      rebuildSearchIndexes(db)
    } catch (error) {
      indexRebuildFailed = true
      console.error('[restore] 恢复后重建全文索引失败：', error instanceof Error ? error.message : String(error))
    }
  }
  trayConfirmed = readSettingFlag(TRAY_CONFIRMED_SETTING_KEY)
  applyAutoLaunch(readSettingBoolean('shell.autoLaunch', false))
  const crypto = {
    isAvailable: () => safeStorage.isEncryptionAvailable(),
    encrypt: (plain: string) => safeStorage.encryptString(plain),
    decrypt: (cipher: Buffer) => safeStorage.decryptString(cipher),
  }
  registerHandlers(db, {
    ipcMain,
    validateSender: validateIpcSender,
    openExternal: (url) => shell.openExternal(url),
    vault: new VaultService(db, crypto),
    connectivity: options.connectivity ?? createDefaultConnectivityTester(),
    ...(options.createSmtpTransport ? { createSmtpTransport: options.createSmtpTransport } : {}),
    attachmentStagingDir: path.join(app.getPath('userData'), 'attachment-staging'),
    onSettingChanged: (key, value) => {
      if (key === 'shell.autoLaunch') applyAutoLaunch(value === true)
    },
    pickAttachmentFiles: async () => {
      const win = mainWindow ?? BrowserWindow.getAllWindows()[0]
      const result = win
        ? await dialog.showOpenDialog(win, {
            title: '选择邮件附件',
            properties: ['openFile', 'multiSelections'],
          })
        : await dialog.showOpenDialog({
            title: '选择邮件附件',
            properties: ['openFile', 'multiSelections'],
          })
      return result.canceled ? [] : result.filePaths
    },
    checkForUpdates: async () => {
      const result = await updateService.checkForUpdates({ currentVersion: app.getVersion() })
      trustedUpdate = result
      return result
    },
    // 渲染层挂载后拉取待展示的 .eml，覆盖“推送早于订阅”的启动竞态
    takePendingEml: () => {
      const payload = activeEmlPayload
      activeEmlPayload = null
      return payload
    },
    // 更新下载只允许主进程最近一次检查到的 Release，不接受渲染层自由指定 URL/哈希。
    downloadUpdate: async (request) => {
      const trusted = trustedUpdate
      if (!trusted?.ok || !trusted.hasUpdate || !trusted.latestVersion || !trusted.downloadUrl) {
        return { ok: false, error: '请先检查更新；只有最近检查到的新版本才允许下载' }
      }
      if (Date.now() - trusted.checkedAt > UPDATE_TRUST_TTL_MS) {
        return { ok: false, error: '更新检查结果已过期，请重新检查更新' }
      }
      if (request.version !== trusted.latestVersion) {
        return { ok: false, error: '请求的版本与最近检查结果不一致，已拒绝下载' }
      }
      if (request.url !== trusted.downloadUrl) {
        return { ok: false, error: '下载地址与最近检查结果不一致，已拒绝下载' }
      }
      if (request.fileName && trusted.downloadFileName && request.fileName !== trusted.downloadFileName) {
        return { ok: false, error: '更新包文件名与最近检查结果不一致，已拒绝下载' }
      }
      if (!trusted.downloadSha256) {
        return { ok: false, error: '发布资产缺少 SHA256 摘要，出于安全原因拒绝下载' }
      }
      if (request.sha256 && request.sha256.toLowerCase() !== trusted.downloadSha256) {
        return { ok: false, error: '请求的 SHA256 与官方检查结果不一致，已拒绝下载' }
      }
      return updateService.downloadUpdateAsset({
        request: {
          version: trusted.latestVersion,
          url: trusted.downloadUrl,
          sha256: trusted.downloadSha256,
          fileName: trusted.downloadFileName,
        },
        targetDir: updatesDir,
      })
    },
    openDownloadedUpdate: async (filePath) => {
      if (!updateService.isSafeDownloadedUpdatePath(filePath, updatesDir)) {
        return { ok: false, error: '安装包路径不合法' }
      }
      if (!fs.existsSync(filePath)) return { ok: false, error: '更新包文件不存在' }
      const trusted = trustedUpdate
      if (!trusted?.latestVersion || !trusted.downloadSha256 || !trusted.downloadFileName) {
        return { ok: false, error: '缺少可信的更新校验信息，请重新检查更新后再打开' }
      }
      if (path.basename(filePath) !== trusted.downloadFileName) {
        return { ok: false, error: '安装包与最近检查到的版本不一致，已拒绝打开' }
      }
      let actualSha256 = ''
      try {
        actualSha256 = createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')
      } catch {
        return { ok: false, error: '无法读取更新包进行校验' }
      }
      if (actualSha256 !== trusted.downloadSha256) {
        return { ok: false, error: '更新包 SHA256 校验失败，可能已被替换，已拒绝打开' }
      }
      const confirmation = await dialog.showMessageBox({
        type: 'question',
        buttons: ['取消', '打开安装包'],
        defaultId: 0,
        cancelId: 0,
        title: '打开更新安装包',
        message: '确认运行下载的更新安装包？',
        detail: `版本 ${trusted.latestVersion} · ${trusted.downloadFileName}\nSHA256 校验已通过。当前安装包尚未代码签名，Windows 可能提示未知发布者。`,
      })
      if (confirmation.response !== 1) return { ok: false, error: '已取消打开更新包' }
      const error = await shell.openPath(filePath)
      return error ? { ok: false, error } : { ok: true }
    },
    notify: notifyNewMail,
    printEmail,
    readThirdPartyNotices,
    // 发件箱调度：定时推进 scheduled/retry_wait；崩溃滞留的 sending 转为 maybe_sent 等待人工确认
    ...(options.disableBackgroundJobs ? {} : { outboxScheduler: {} }),
    // 后台收信与待回写重试：托盘常驻时也按间隔检查新邮件并触发系统通知
    ...(options.disableBackgroundJobs ? {} : { backgroundSync: {} }),
    // 日历提醒：到点通过系统通知展示，并按 occurrenceKey+remindAt 持久化去重
    ...(options.disableBackgroundJobs ? {} : { reminderScheduler: {} }),
    notifyCalendarReminder,
    emitAgentEvent: (event) => {
      const win = mainWindow ?? BrowserWindow.getAllWindows()[0]
      if (win && !win.isDestroyed()) win.webContents.send('agent:event', event)
    },
    emitRulesEvent: (event) => {
      const win = mainWindow ?? BrowserWindow.getAllWindows()[0]
      if (win && !win.isDestroyed()) win.webContents.send('rules:event', event)
    },
    // 同步链路日志落盘到用户数据目录，便于排查“操作后不同步”类问题
    syncLog: createFileSyncLog(path.join(app.getPath('userData'), 'logs')),
    appDataDir: path.join(app.getPath('userData')),
    appVersion: app.getVersion(),
    pickBackupSavePath: async (defaultFileName) => {
      const win = mainWindow ?? BrowserWindow.getAllWindows()[0]
      const options = {
        title: '保存本地备份',
        defaultPath: path.join(app.getPath('documents'), defaultFileName),
        filters: [{ name: 'Mail Agent 备份', extensions: ['zip'] }],
      }
      const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
      return result.canceled || !result.filePath ? null : result.filePath
    },
    pickBackupOpenPath: async () => {
      const win = mainWindow ?? BrowserWindow.getAllWindows()[0]
      const options = {
        title: '选择本地备份包',
        filters: [{ name: 'Mail Agent 备份', extensions: ['zip'] }],
        properties: ['openFile' as const],
      }
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
      return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0]
    },
    pickDiagnosticsSavePath: async (defaultFileName) => {
      const win = mainWindow ?? BrowserWindow.getAllWindows()[0]
      const options = {
        title: '保存诊断包',
        defaultPath: path.join(app.getPath('documents'), defaultFileName),
        filters: [{ name: 'Mail Agent 诊断包', extensions: ['zip'] }],
      }
      const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
      return result.canceled || !result.filePath ? null : result.filePath
    },
    openLogDirectory: async () => {
      const logsDir = path.join(app.getPath('userData'), 'logs')
      fs.mkdirSync(logsDir, { recursive: true })
      const error = await shell.openPath(logsDir)
      if (error) throw new Error(error)
    },
    relaunchApp: () => {
      app.relaunch()
      setTimeout(() => app.quit(), 250)
    },
    emitSyncWarning: (event) => {
      const win = mainWindow ?? BrowserWindow.getAllWindows()[0]
      if (win && !win.isDestroyed()) win.webContents.send('sync:warning', event)
    },
  })
  if (pendingRestore.applied && !captureHooks) {
    await dialog.showMessageBox({
      type: 'info',
      title: '备份恢复完成',
      message: '本地数据已从备份恢复',
      detail: `账号密码、OAuth 令牌与 API Key 未随备份保存，请重新输入账号凭据或重新授权，并重新填写 AI 服务 API Key。${
        indexRebuildFailed ? '全文索引重建失败，请稍后重启应用重试或重新建立搜索索引。' : '全文索引已重建。'
      }`,
    })
  }
  if (pendingDataClear.cleared && !captureHooks) {
    await dialog.showMessageBox({
      type: 'info',
      title: '本地数据已清除',
      message: '本地数据与凭据已清除',
      detail: '账号、邮件、规则、模板、日志、缓存与本地凭据已删除，应用已回到初始状态。',
    })
  }
}

function shutdownLocalDb(): void {
  if (!localDb || localDbClosed) return
  localDbClosed = true
  const db = localDb
  localDb = null
  try {
    closeDatabase(db)
  } catch (error) {
    console.error('[shutdown] 关闭本地数据库失败：', error instanceof Error ? error.message : String(error))
  }
}

function failStartup(message: string, error: unknown): void {
  const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  console.error(`[startup] ${message}：`, detail)
  shutdownLocalDb()
  if (captureHooks) {
    captureHooks.onStartupError(message, error)
    app.exit(1)
    return
  }
  dialog.showErrorBox(
    'Mail Agent 启动失败',
    `${message}，应用无法安全启动。\n\n请检查本地数据目录权限或重新安装后再试。`,
  )
  app.exit(1)
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null)
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
  if (!captureHooks && app.isPackaged) app.setAsDefaultProtocolClient('mailto')

  ipcMain.handle('app:get-info', (event) => {
    if (!validateIpcSender(event)) throw new Error('Untrusted IPC sender')
    return {
      name: APP_NAME,
      version: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      platform: process.platform,
      isDesktop: true,
    }
  })

  // 本地数据库/Vault/IPC 初始化失败时 fail-closed，避免以“看似可用但保护缺失”的状态进入主界面
  try {
    await setupIpc(options)
  } catch (error) {
    failStartup('本地数据服务初始化失败', error)
    return
  }

  registerPrintProtocol()
  if (!devServerUrl) registerAppProtocol()

  const consoleErrors: ConsoleError[] = []
  const win = createWindow()
  setupTray()
  trackConsoleErrors(win, consoleErrors)

  try {
    await loadApp(win)
    const initialEml = findEmlArgument(process.argv)
    if (initialEml) {
      pendingEmlPath = initialEml
      flushPendingEml()
    }
    const initialMailto = process.argv.find((arg) => /^mailto:/i.test(arg))
    if (initialMailto) {
      const hash = mailtoToComposeHash(initialMailto)
      if (hash) openComposeHash(hash)
    } else if (pendingMailtoHash) {
      openComposeHash(pendingMailtoHash)
    }
    pendingMailtoHash = null
    if (captureHooks) {
      await captureHooks.run(win, consoleErrors)
      app.quit()
    }
  } catch (error) {
    console.error('[startup] 启动失败：', error)
    if (captureHooks) {
      captureHooks.onStartupError('应用加载失败', error)
      app.exit(1)
    }
  }
})

app.on('before-quit', () => {
  isQuitting = true
  shutdownLocalDb()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    const win = createWindow()
    loadApp(win).catch((error) => console.error('[startup] 启动失败：', error))
  }
})
}
