import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const host = '127.0.0.1'
const port = 5173
const devServerUrl = `http://${host}:${port}/`
const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js')
const electronExe = path.join(
  root,
  'node_modules',
  'electron',
  'dist',
  process.platform === 'win32' ? 'electron.exe' : 'electron'
)

if (!existsSync(viteBin) || !existsSync(electronExe)) {
  console.error('[desktop:dev] 缺少 Vite 或 Electron 依赖，请先执行 npm install')
  process.exit(1)
}

// 确保 Electron 主进程使用最新构建产物
const build = spawnSync(process.execPath, [path.join(root, 'scripts', 'build-main.mjs')], {
  cwd: root,
  stdio: 'inherit',
})
if (build.status !== 0) {
  process.exit(build.status ?? 1)
}

const vite = spawn(
  process.execPath,
  [viteBin, '--host', host, '--port', String(port), '--strictPort'],
  { cwd: root, stdio: 'inherit' }
)

let electron
let shuttingDown = false
let viteExited = false

function shutdown(code = 0) {
  if (shuttingDown) return
  shuttingDown = true
  if (electron && electron.exitCode === null) electron.kill()
  if (!viteExited && vite.exitCode === null) vite.kill()
  process.exit(code)
}

vite.on('error', (error) => {
  console.error(`[desktop:dev] Vite 启动失败：${error.message}`)
  shutdown(1)
})

vite.on('exit', (code) => {
  viteExited = true
  if (shuttingDown) return
  console.error(`[desktop:dev] Vite 开发服务器已退出（code=${code ?? 0}），请检查 5173 端口是否被占用`)
  shutdown(code ?? 1)
})

async function waitForDevServer(timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (viteExited) throw new Error('Vite 进程提前退出')
    try {
      const res = await fetch(devServerUrl)
      if (res.ok) return
    } catch {
      // 服务启动中，继续重试
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`等待 ${devServerUrl} 响应超时`)
}

try {
  await waitForDevServer()
} catch (error) {
  console.error(`[desktop:dev] 无法连接本地开发服务器：${error instanceof Error ? error.message : String(error)}`)
  shutdown(1)
}

console.log(`[desktop:dev] Vite 已就绪：${devServerUrl}，正在启动桌面端…`)
electron = spawn(electronExe, ['.'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, VITE_DEV_SERVER_URL: devServerUrl },
})

electron.on('error', (error) => {
  console.error(`[desktop:dev] Electron 启动失败：${error.message}`)
  shutdown(1)
})

electron.on('exit', (code) => {
  shutdown(code ?? 0)
})

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))
