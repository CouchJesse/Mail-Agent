import { describe, it, expect } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'

const root = path.resolve(__dirname, '../..')
const read = (relativePath: string) => readFileSync(path.join(root, relativePath), 'utf8')

describe('SEC-14 生产构建与截图逻辑隔离', () => {
  it('生产主入口不包含截图逻辑，截图逻辑位于独立入口', () => {
    const entry = read('src/main/index.ts')
    expect(entry).not.toMatch(/--capture|runCapture|captureRoutes|SCREENSHOT_DIR|MAILAGENT_CAPTURE/)
    expect(existsSync(path.join(root, 'src/main/capture.ts'))).toBe(true)
    expect(read('src/main/captureMain.ts')).toContain('createCaptureHooks')
    const buildScript = read('scripts/build-main.mjs')
    expect(buildScript).toContain("process.argv.includes('--capture')")
    expect(buildScript).toContain("outfile: 'out/main/capture.cjs'")
  })

  it('生产构建将演示数据与 mock 页面替换为占位模块并执行 dist 扫描', () => {
    const viteConfig = read('vite.config.ts')
    for (const alias of ['@/lib/mock-data', '@/lib/composeMock', '@/lib/prototypeMock', '@/pages/ScreensPage']) {
      expect(viteConfig).toContain(alias)
    }
    expect(viteConfig).toContain('isProductionBuild')
    for (const file of ['lib/mock-data.empty.ts', 'lib/composeMock.empty.ts', 'lib/prototypeMock.empty.ts', 'pages/ScreensPage.empty.tsx']) {
      expect(existsSync(path.join(root, 'src/renderer', file))).toBe(true)
    }
    const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> }
    expect(pkg.scripts.build).toContain('check:dist')
    expect(pkg.scripts['desktop:capture']).toContain('out/main/capture.cjs')
    const guard = read('scripts/check-production-dist.mjs')
    expect(guard).toContain('forbiddenRendererStrings')
    expect(guard).toContain('forbiddenMainStrings')
  })
})

describe('SEC-15 启动失败 fail-closed 与数据库优雅关闭', () => {
  it('初始化失败时阻止创建窗口并退出，退出前关闭数据库', () => {
    const desktopApp = read('src/main/desktopApp.ts')
    expect(desktopApp).toContain('dialog.showErrorBox')
    expect(desktopApp).toContain('app.exit(1)')
    expect(desktopApp).toContain('failStartup(\'本地数据服务初始化失败\', error)')
    expect(desktopApp).toContain('shutdownLocalDb()')
    expect(desktopApp).toContain('closeDatabase(db)')
    expect(desktopApp).toMatch(/before-quit[\s\S]*shutdownLocalDb\(\)/)
    expect(desktopApp).not.toMatch(/--capture|runCapture|captureRoutes|SCREENSHOT_DIR/)
  })
})
