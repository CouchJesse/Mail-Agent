import fs from 'node:fs'
import { build } from 'esbuild'

const buildCapture = process.argv.includes('--capture')
const shared = { bundle: true, platform: 'node', format: 'cjs', target: 'node20' }

// 非截图构建时清理可能遗留的截图入口，避免发布产物夹带开发脚本
if (!buildCapture) fs.rmSync('out/main/capture.cjs', { force: true })

await build({ ...shared, entryPoints: ['src/main/index.ts'], outfile: 'out/main/index.cjs', external: ['electron', 'better-sqlite3'] })
if (buildCapture) {
  await build({ ...shared, entryPoints: ['src/main/captureMain.ts'], outfile: 'out/main/capture.cjs', external: ['electron', 'better-sqlite3'] })
}
await build({ ...shared, entryPoints: ['src/preload/index.ts'], outfile: 'out/preload/index.cjs', external: ['electron'] })
await build({ ...shared, entryPoints: ['src/main/workers/parse/parseWorker.ts'], outfile: 'out/workers/parse.cjs' })
await build({
  ...shared,
  entryPoints: ['src/main/workers/extract/extractWorker.ts'],
  outfile: 'out/workers/extract.cjs',
  external: ['electron', 'better-sqlite3', 'pdf-parse', 'mammoth', 'read-excel-file'],
})
