import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = process.cwd()

function readJson(relativePath: string): { version: string; packages?: Record<string, { version?: string }> } {
  return JSON.parse(fs.readFileSync(path.join(root, relativePath), 'utf8'))
}

describe('版本源一致性', () => {
  it('package.json 与 package-lock.json 的版本一致', () => {
    const pkg = readJson('package.json')
    const lock = readJson('package-lock.json')
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/)
    expect(lock.version).toBe(pkg.version)
    expect(lock.packages?.['']?.version).toBe(pkg.version)
  })

  it('安装包名引用版本源而非写死日期，README 标注同一版本', () => {
    const pkg = readJson('package.json')
    const builder = fs.readFileSync(path.join(root, 'electron-builder.yml'), 'utf8')
    const artifactLine = builder.split(/\r?\n/).find((line) => /^\s*artifactName\s*:/.test(line)) ?? ''
    const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8')
    expect(artifactLine).toContain('${version}')
    expect(artifactLine).not.toMatch(/\d{8}|20\d{2}[.-]\d{2}[.-]\d{2}/)
    expect(readme).toContain(`v${pkg.version}`)
  })
})
