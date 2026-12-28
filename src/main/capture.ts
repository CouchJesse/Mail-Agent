import fs from 'node:fs'
import path from 'node:path'
import type { BrowserWindow } from 'electron'
import type { CaptureHooks, ConsoleError } from './desktopApp'

const APP_NAME = 'Mail Agent'
const ROOT_DIR = path.resolve(__dirname, '..', '..')
const SCREENSHOT_DIR = path.join(ROOT_DIR, 'screenshots')

interface CaptureRoute { name: string; label: string; hash: string }

// 与原型 electron/main.cjs 一致的 8 条基准截图路由
const captureRoutes: CaptureRoute[] = [
  { name: '01-mail', label: '邮件主界面', hash: '#/mail' },
  { name: '02-mail-summary', label: '邮件 · AI 摘要卡片', hash: '#/mail?panel=summary&mail=m1' },
  { name: '03-agent', label: 'Agent 主界面', hash: '#/agent' },
  { name: '04-compose-ai', label: 'AI 回复写信窗口', hash: '#/compose?mode=reply&ai=1' },
  { name: '05-search', label: '搜索界面', hash: '#/search?q=%E6%8A%A5%E4%BB%B7' },
  { name: '06-aggregation', label: '聚合分析 · 洞察', hash: '#/aggregation?tab=insights' },
  { name: '07-settings-ai', label: 'AI 服务与任务路由', hash: '#/settings/ai' },
  { name: '08-screens', label: '界面目录', hash: '#/screens' },
]

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function writeStartupErrorLog(message: string, error: unknown): void {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })
  fs.writeFileSync(
    path.join(SCREENSHOT_DIR, 'capture-error.log'),
    `${message}\n${error instanceof Error && error.stack ? error.stack : String(error)}\n`,
    'utf8',
  )
}

async function runCapture(win: BrowserWindow, consoleErrors: ConsoleError[]): Promise<void> {
  const zoom = Number(process.env.MAILAGENT_CAPTURE_ZOOM)
  win.webContents.setZoomFactor(Number.isFinite(zoom) && zoom > 0 ? zoom : 1)
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })
  await delay(800)
  const captures = []

  for (const route of captureRoutes) {
    const startedAt = Date.now()
    await win.webContents.executeJavaScript(`window.location.hash = ${JSON.stringify(route.hash)}; true`)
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
    console.log(`[capture] ${route.name} ${size.width}x${size.height} (${Math.round(png.length / 1024)} KB) -> ${file}`)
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
  console.log(`[capture] 完成 ${captures.length} 张截图，控制台错误 ${consoleErrors.length} 条，报告：${reportPath}`)
}

export function createCaptureHooks(): CaptureHooks {
  return {
    prepareWindow(win) {
      const width = Number(process.env.MAILAGENT_CAPTURE_WIDTH)
      const height = Number(process.env.MAILAGENT_CAPTURE_HEIGHT)
      if (Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0) {
        win.setContentSize(width, height)
      }
    },
    run: runCapture,
    onStartupError: writeStartupErrorLog,
  }
}
