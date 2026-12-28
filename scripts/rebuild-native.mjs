import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const pkgDir = path.dirname(require.resolve('better-sqlite3/package.json'))
const electronVersion = require(path.join(root, 'node_modules', 'electron', 'package.json')).version
const nodeGyp = path.join(root, 'node_modules', 'node-gyp', 'bin', 'node-gyp.js')
const binary = path.join(pkgDir, 'build', 'Release', 'better_sqlite3.node')

if (!fs.existsSync(nodeGyp)) {
  console.error('[rebuild-native] 未找到 node-gyp，请先执行 npm install')
  process.exit(1)
}

console.log(`[rebuild-native] 为 Electron ${electronVersion} 编译 better-sqlite3 ...`)
// better-sqlite3 13 默认优先使用 prebuilds，必须传 --force_build=1 才会真正从源码编译。
const result = spawnSync(
  process.execPath,
  [
    nodeGyp,
    'rebuild',
    '--runtime=electron',
    `--target=${electronVersion}`,
    '--dist-url=https://electronjs.org/headers',
    '--release',
    '--force_build=1',
  ],
  { cwd: pkgDir, stdio: 'inherit' }
)

if (result.status !== 0 || !fs.existsSync(binary)) {
  console.error(`[rebuild-native] 编译失败，退出码 ${result.status ?? 'unknown'}`)
  process.exit(1)
}

console.log(`[rebuild-native] 完成：${binary}`)
