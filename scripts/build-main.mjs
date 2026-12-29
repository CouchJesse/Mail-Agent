import fs from 'node:fs'
import { build } from 'esbuild'

const buildCapture = process.argv.includes('--capture')
const buildE2E = process.argv.includes('--e2e')
const shared = { bundle: true, platform: 'node', format: 'cjs', target: 'node20' }

// 非截图构建时清理可能遗留的截图入口，避免发布产物夹带开发脚本
if (!buildCapture) fs.rmSync('out/main/capture.cjs', { force: true })
if (!buildE2E) fs.rmSync('out/main/e2e.cjs', { force: true })
if (!buildE2E) fs.rmSync('out/e2e-app', { recursive: true, force: true })

await build({ ...shared, entryPoints: ['src/main/index.ts'], outfile: 'out/main/index.cjs', external: ['electron', 'better-sqlite3'] })
if (buildCapture) {
  await build({ ...shared, entryPoints: ['src/main/captureMain.ts'], outfile: 'out/main/capture.cjs', external: ['electron', 'better-sqlite3'] })
}
if (buildE2E) {
  await build({ ...shared, entryPoints: ['src/main/e2eMain.ts'], outfile: 'out/main/e2e.cjs', external: ['electron', 'better-sqlite3'] })
  const appPackage = JSON.parse(fs.readFileSync('package.json', 'utf8'))
  fs.mkdirSync('out/e2e-app', { recursive: true })
  fs.writeFileSync(
    'out/e2e-app/package.json',
    `${JSON.stringify(
      {
        name: 'mail-agent-e2e',
        productName: 'Mail Agent',
        private: true,
        version: appPackage.version,
        main: '../main/e2e.cjs',
      },
      null,
      2,
    )}\n`,
  )
}
await build({ ...shared, entryPoints: ['src/preload/index.ts'], outfile: 'out/preload/index.cjs', external: ['electron'] })
await build({ ...shared, entryPoints: ['src/main/workers/parse/parseWorker.ts'], outfile: 'out/workers/parse.cjs' })
await build({
  ...shared,
  entryPoints: ['src/main/workers/extract/extractWorker.ts'],
  outfile: 'out/workers/extract.cjs',
  external: ['electron', 'better-sqlite3', 'pdf-parse', 'mammoth', 'read-excel-file'],
})
