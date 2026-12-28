const { app, BrowserWindow, Menu, ipcMain, net, protocol, session, shell } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const APP_NAME = 'Mail Agent'
const APP_SCHEME = 'mailagent'
const APP_HOST = 'bundle'
const isCapture = process.argv.includes('--capture')
const devServerUrl = process.env.VITE_DEV_SERVER_URL || ''
const DIST_DIR = path.resolve(__dirname, '..', 'dist')
const SCREENSHOT_DIR = path.resolve(__dirname, '..', 'screenshots')

const captureRoutes = [
  { name: '01-mail', label: '邮件主界面', hash: '#/mail' },
  { name: '02-mail-summary', label: '邮件 · AI 摘要卡片', hash: '#/mail?panel=summary&mail=m1' },
  { name: '03-agent', label: 'Agent 主界面', hash: '#/agent' },
  { name: '04-compose-ai', label: 'AI 回复写信窗口', hash: '#/compose?mode=reply&ai=1' },
  { name: '05-search', label: '搜索界面', hash: '#/search?q=%E6%8A%A5%E4%BB%B7' },
  { name: '06-aggregation', label: '聚合分析 · 洞察', hash: '#/aggregation?tab=insights' },
  { name: '07-settings-ai', label: 'AI 服务与任务路由', hash: '#/settings/ai' },
  { name: '08-screens', label: '界面目录', hash: '#/screens' },
]

// 注册自定义安全协议，生产构建通过 mailagent://bundle/ 加载本地静态资源，不依赖 HTTP 服务
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
])

app.setName(APP_NAME)
app.setPath('userData', path.join(app.getPath('appData'), 'MailAgent'))

if (!isCapture) {
  const gotLock = app.requestSingleInstanceLock()
  if (!gotLock) {
    app.quit()
  } else {
    app.on('second-instance', () => {
      const [win] = BrowserWindow.getAllWindows()
      if (win) {
        if (win.isMinimized()) win.restore()
        win.show()
        win.focus()
      }
    })
  }
}

function registerAppProtocol() {
  protocol.handle(APP_SCHEME, async (request) => {
    try {
      const url = new URL(request.url)
      if (url.host !== APP_HOST) {
        return new Response('Not Found', { status: 404 })
      }
      let pathname = decodeURIComponent(url.pathname)
      if (!pathname || pathname === '/') pathname = '/index.html'
      const filePath = path.normalize(path.join(DIST_DIR, pathname))
      if (filePath !== DIST_DIR && !filePath.startsWith(DIST_DIR + path.sep)) {
        return new Response('Forbidden', { status: 403 })
      }
      return await net.fetch(pathToFileURL(filePath).toString())
    } catch (error) {
      return new Response(`Not Found: ${error instanceof Error ? error.message : 'unknown'}`, {
        status: 404,
      })
    }
  })
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    useContentSize: true,
    minWidth: 1120,
    minHeight: 720,
    show: false,
    title: APP_NAME,
    backgroundColor: '#fbfbfd',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  })

  win.once('ready-to-show', () => {
    win.show()
    if (isCapture) win.focus()
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })

  win.webContents.on('will-navigate', (event, url) => {
    const allowed =
      url.startsWith(`${APP_SCHEME}://${APP_HOST}/`) ||
      (devServerUrl !== '' && url.startsWith(devServerUrl))
    if (!allowed) {
      event.preventDefault()
      if (/^https?:\/\//i.test(url)) shell.openExternal(url)
    }
  })

  return win
}

async function loadApp(win) {
  if (devServerUrl) {
    await win.loadURL(devServerUrl)
  } else {
    await win.loadURL(`${APP_SCHEME}://${APP_HOST}/index.html`)
  }
}

async function runCapture(win, consoleErrors) {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })
  await delay(800)
  const captures = []

  for (const route of captureRoutes) {
    const startedAt = Date.now()
    await win.webContents.executeJavaScript(
      `window.location.hash = ${JSON.stringify(route.hash)}; true`
    )
    await delay(700)
    await win.webContents.executeJavaScript('document.fonts.ready.then(() => true)')
    await delay(200)
    const image = await win.webContents.capturePage()
    const png = image.toPNG()
    const file = path.join(SCREENSHOT_DIR, `${route.name}.png`)
    fs.writeFileSync(file, png)
    const size = image.getSize()
    captures.push({
      name: route.name,
      label: route.label,
      hash: route.hash,
      file: `screenshots/${route.name}.png`,
      width: size.width,
      height: size.height,
      bytes: png.length,
      durationMs: Date.now() - startedAt,
    })
    console.log(`[capture] ${route.name} ${size.width}x${size.height} (${Math.round(png.length / 1024)} KB) → ${file}`)
  }

  const report = {
    app: APP_NAME,
    mode: 'electron-desktop',
    runtime: {
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      platform: process.platform,
      arch: process.arch,
    },
    window: {
      contentWidth: win.getContentSize()[0],
      contentHeight: win.getContentSize()[1],
      frame: 'native-window',
    },
    generatedAt: new Date().toISOString(),
    captures,
    consoleErrors,
  }
  const reportPath = path.join(SCREENSHOT_DIR, 'capture-report.json')
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8')
  console.log(
    `[capture] 完成 ${captures.length} 张截图，控制台错误 ${consoleErrors.length} 条，报告：${reportPath}`
  )
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null)

  // 最小权限：拒绝摄像头、麦克风、地理位置等权限请求
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false)
  })

  ipcMain.handle('app:get-info', () => ({
    name: APP_NAME,
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    platform: process.platform,
    isDesktop: true,
  }))

  if (!devServerUrl) registerAppProtocol()

  const consoleErrors = []
  const win = createWindow()

  win.webContents.on('console-message', (...args) => {
    const first = args[0]
    let level
    let message
    if (first && typeof first === 'object' && 'level' in first) {
      level = first.level
      message = first.message
    } else {
      level = args[1]
      message = args[2]
    }
    if (level === 'error' || level === 3) {
      consoleErrors.push({ message: String(message) })
      console.error(`[renderer:error] ${message}`)
    }
  })

  win.webContents.on('render-process-gone', (_event, details) => {
    console.error(`[renderer] 进程退出：${details.reason}`)
  })

  try {
    await loadApp(win)
    if (isCapture) {
      await runCapture(win, consoleErrors)
      app.quit()
    }
  } catch (error) {
    console.error('[startup] 启动失败：', error)
    if (isCapture) {
      fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })
      fs.writeFileSync(
        path.join(SCREENSHOT_DIR, 'capture-error.log'),
        String(error && error.stack ? error.stack : error),
        'utf8'
      )
      app.exit(1)
    }
  }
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
