import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'))
const builder = fs.readFileSync(path.join(root, 'electron-builder.yml'), 'utf8')
const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8')
const desktopApp = fs.readFileSync(path.join(root, 'src', 'main', 'desktopApp.ts'), 'utf8')

const version = String(packageJson.version ?? '')
const failures = []

if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  failures.push(`package.json version 不是合法的语义化版本：${version || '（空）'}`)
}
if (lock.version !== version) {
  failures.push(`package-lock.json version (${lock.version}) 与 package.json (${version}) 不一致`)
}
if (lock.packages?.['']?.version !== version) {
  failures.push(
    `package-lock.json packages[""].version (${lock.packages?.['']?.version}) 与 package.json (${version}) 不一致`,
  )
}
const artifactLine = builder
  .split(/\r?\n/)
  .find((line) => /^\s*artifactName\s*:/.test(line))
if (!artifactLine) {
  failures.push('electron-builder.yml 缺少 artifactName，安装包无法追溯版本')
} else if (!artifactLine.includes('${version}')) {
  failures.push(`electron-builder.yml 的 artifactName 未引用版本源：${artifactLine.trim()}`)
} else if (/\d{8}|20\d{2}[.-]\d{2}[.-]\d{2}/.test(artifactLine)) {
  failures.push(`electron-builder.yml 的 artifactName 仍写死日期：${artifactLine.trim()}`)
}
if (!readme.includes(`v${version}`)) {
  failures.push(`README.md 未标注当前版本 v${version}`)
}
if (!desktopApp.includes('app.getVersion()')) {
  failures.push('主进程未通过 app.getVersion() 读取应用版本')
}

if (failures.length > 0) {
  console.error('[check:version] 版本源一致性检查未通过：')
  for (const failure of failures) console.error(`- ${failure}`)
  process.exit(1)
}

console.log(
  `[check:version] 版本源一致：${version}（package.json、package-lock.json、应用版本读取、README、electron-builder artifactName）`,
)
