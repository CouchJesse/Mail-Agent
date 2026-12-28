import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const distAssetsDir = path.join(root, 'dist', 'assets')
const mainBundle = path.join(root, 'out', 'main', 'index.cjs')

const forbiddenRendererStrings = [
  '王敏',
  '项目周会',
  '回传盖章报价单',
  '12月报价确认',
  'wang@client.cn',
  'li@corp.cn',
  'liqiang',
  '客户-王敏',
  '3 号会议室',
]
const forbiddenMainStrings = ['--capture', 'captureRoutes', 'MAILAGENT_CAPTURE', 'capture-report.json', 'capture-error.log']

const violations = []

function scanFile(file, forbidden, label) {
  if (!fs.existsSync(file)) {
    violations.push(`${label} 不存在：${file}`)
    return
  }
  const content = fs.readFileSync(file, 'utf8')
  for (const needle of forbidden) {
    if (content.includes(needle)) {
      violations.push(`${label} ${path.basename(file)} 包含禁止字符串「${needle}」`)
    }
  }
}

if (!fs.existsSync(distAssetsDir)) {
  violations.push('dist/assets 目录不存在，请先执行生产构建')
} else {
  const jsFiles = fs.readdirSync(distAssetsDir).filter((name) => name.endsWith('.js'))
  for (const name of jsFiles) scanFile(path.join(distAssetsDir, name), forbiddenRendererStrings, '生产渲染层')
  // 真实 ScreensPage 演示页面不应进入发布包（仅允许空占位 chunk）
  for (const name of jsFiles) {
    if (name.startsWith('ScreensPage-') && !name.startsWith('ScreensPage.empty-')) {
      violations.push(`生产渲染层包含演示界面模块 ${name}`)
    }
  }
}

const indexHtml = path.join(root, 'dist', 'index.html')
if (fs.existsSync(indexHtml)) {
  const html = fs.readFileSync(indexHtml, 'utf8').replace(/&#39;/g, "'")
  for (const directive of ["object-src 'none'", "base-uri 'self'", "form-action 'none'"]) {
    if (!html.includes(directive)) violations.push(`dist/index.html 缺少 CSP 指令 ${directive}`)
  }
} else {
  violations.push('dist/index.html 不存在，请先执行生产构建')
}

scanFile(mainBundle, forbiddenMainStrings, '生产主进程')

if (violations.length > 0) {
  console.error('[check:dist] 生产构建安全检查未通过：')
  for (const item of violations) console.error(`- ${item}`)
  process.exit(1)
}

console.log('[check:dist] 生产构建安全检查通过：未发现演示数据、真实 ScreensPage 或截图逻辑。')
