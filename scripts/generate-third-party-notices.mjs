import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outputPath = path.join(root, 'THIRD_PARTY_NOTICES.md')
const checkOnly = process.argv.includes('--check')

function normalizeNewlines(value) {
  return value.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'))
}

function declaredLicense(pkg) {
  if (typeof pkg?.license === 'string') return pkg.license
  if (pkg?.license && typeof pkg.license === 'object' && typeof pkg.license.type === 'string') {
    return pkg.license.type
  }
  if (Array.isArray(pkg?.licenses)) {
    const values = pkg.licenses
      .map((entry) => (typeof entry === 'string' ? entry : entry?.type))
      .filter((entry) => typeof entry === 'string')
    if (values.length > 0) return values.join(' OR ')
  }
  return 'UNKNOWN'
}

function repositoryUrl(pkg) {
  const raw =
    typeof pkg?.repository === 'string'
      ? pkg.repository
      : typeof pkg?.repository?.url === 'string'
        ? pkg.repository.url
        : ''
  return raw.replace(/^git\+/, '').replace(/\.git$/, '')
}

function readLicenseFiles(directory) {
  const names = fs
    .readdirSync(directory)
    .filter((name) => /^(licen[cs]e|copying|notice)/i.test(name))
    .filter((name) => {
      try {
        return fs.statSync(path.join(directory, name)).isFile()
      } catch {
        return false
      }
    })
    .sort((a, b) => a.localeCompare(b))
  return names.map((name) => ({
    label: name,
    text: normalizeNewlines(fs.readFileSync(path.join(directory, name), 'utf8')).trim(),
  }))
}

function readLicenseFromReadme(directory) {
  const readme = ['README.md', 'readme.md', 'README'].find((name) => fs.existsSync(path.join(directory, name)))
  if (!readme) return null
  const text = normalizeNewlines(fs.readFileSync(path.join(directory, readme), 'utf8'))
  const match = /^#{1,6}\s+.*license.*$/im.exec(text)
  if (!match) return null
  const after = text.slice(match.index)
  const nextHeading = /\n#{1,6}\s+/m.exec(after.slice(match[0].length))
  const section = nextHeading ? after.slice(0, match[0].length + nextHeading.index) : after
  const content = section.slice(match[0].length).trim()
  return content ? { label: readme, text: content } : null
}

function readSiblingLicenseTexts(directory, pkg, license) {
  const scopeName = pkg.name.startsWith('@') ? pkg.name.split('/')[0] : null
  const baseName = pkg.name.startsWith('@') ? pkg.name.split('/')[1] : pkg.name
  const parentDirectory = path.dirname(directory)
  const parts = baseName.split('-')
  for (let count = parts.length - 1; count >= 1; count -= 1) {
    const candidateName = parts.slice(0, count).join('-')
    const candidateDirectory = path.join(parentDirectory, candidateName)
    const candidateJson = path.join(candidateDirectory, 'package.json')
    if (!fs.existsSync(candidateJson)) continue
    let sibling
    try {
      sibling = readJson(candidateJson)
    } catch {
      continue
    }
    if (sibling?.name !== `${scopeName ? `${scopeName}/` : ''}${candidateName}`) continue
    if (declaredLicense(sibling) !== license) continue
    const texts = readLicenseFiles(candidateDirectory)
    if (texts.length > 0) {
      return texts.map((item) => ({
        label: `${sibling.name}@${sibling.version}/${item.label}`,
        text: item.text,
      }))
    }
  }
  return []
}

function escapeTable(value) {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
}

function collectPackages() {
  const lock = readJson(path.join(root, 'package-lock.json'))
  const packages = []
  for (const [key, entry] of Object.entries(lock.packages ?? {})) {
    if (!key || !entry || entry.dev || entry.link || !entry.version) continue
    const directory = path.join(root, key)
    const packageJsonPath = path.join(directory, 'package.json')
    if (!fs.existsSync(packageJsonPath)) continue
    const pkg = readJson(packageJsonPath)
    if (!pkg?.name || !pkg?.version) continue
    let licenseTexts = readLicenseFiles(directory)
    if (licenseTexts.length === 0) {
      const fallback = readLicenseFromReadme(directory)
      if (fallback) licenseTexts = [fallback]
    }
    if (licenseTexts.length === 0) {
      licenseTexts = readSiblingLicenseTexts(directory, pkg, declaredLicense(pkg))
    }
    packages.push({
      key,
      name: String(pkg.name),
      version: String(pkg.version),
      license: declaredLicense(pkg),
      repository: repositoryUrl(pkg),
      licenseTexts,
    })
  }
  return packages.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
}

function render(packages) {
  const lines = [
    '# Third-Party Notices',
    '',
    'Mail Agent uses the following third-party production packages. Package names, versions, declared licenses and license texts below are generated from `package-lock.json` and the installed packages in this build environment.',
    '',
    '> Generated by `scripts/generate-third-party-notices.mjs`. Do not edit this file manually; run `npm run notices:generate` after changing production dependencies.',
    '',
    `Generated packages: ${packages.length}`,
    '',
    '## Package index',
    '',
    '| Package | Version | License | Repository |',
    '| --- | --- | --- | --- |',
    ...packages.map(
      (pkg) =>
        `| ${escapeTable(pkg.name)} | ${escapeTable(pkg.version)} | ${escapeTable(pkg.license)} | ${escapeTable(pkg.repository)} |`,
    ),
    '',
    '## License texts',
    '',
  ]

  for (const pkg of packages) {
    lines.push(`### ${pkg.name}@${pkg.version}`, '', `- License: ${pkg.license}`, `- Repository: ${pkg.repository || 'not specified'}`, '')
    if (pkg.licenseTexts.length === 0) {
      lines.push('The installed package did not include a standalone license file.', '')
      continue
    }
    for (const licenseText of pkg.licenseTexts) {
      lines.push(`License file: ${licenseText.label}`, '', '```text', licenseText.text, '```', '')
    }
  }

  return `${lines.join('\n').trim()}\n`
}

const packages = collectPackages()
const generated = render(packages)

if (checkOnly) {
  const existing = fs.existsSync(outputPath)
    ? normalizeNewlines(fs.readFileSync(outputPath, 'utf8'))
    : ''
  if (existing !== generated) {
    console.error('THIRD_PARTY_NOTICES.md 与当前生产依赖不一致，请运行 npm run notices:generate')
    process.exit(1)
  }
  console.log('THIRD_PARTY_NOTICES.md 与当前生产依赖一致')
} else {
  fs.writeFileSync(outputPath, generated, 'utf8')
  console.log(`已生成 ${outputPath}（${packages.length} 个生产依赖）`)
}
