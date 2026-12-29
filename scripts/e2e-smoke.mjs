import assert from 'node:assert/strict'
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { _electron as electron } from 'playwright-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const appDir = path.join(root, 'out', 'e2e-app')
const entry = path.join(appDir, 'package.json')
const appPackage = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
const require = createRequire(import.meta.url)
const electronPath = require('electron')
const runId = new Date().toISOString().replace(/[:.]/g, '-')
const artifactRoot = path.join(root, 'test-results', 'e2e', runId)
const keepUserData = process.env.MAILAGENT_E2E_KEEP === '1'

if (typeof electronPath !== 'string') {
  throw new Error('未找到 Electron 可执行文件')
}
if (!existsSync(entry)) {
  throw new Error('缺少 out/e2e-app，请通过 npm run test:e2e 运行真实模式 E2E')
}
if (!existsSync(path.join(root, 'dist', 'index.html'))) {
  throw new Error('缺少 dist/index.html，请先构建渲染进程（npm run build:renderer）')
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitForJsonl(filePath, expectedLines, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (existsSync(filePath)) {
      const lines = readFileSync(filePath, 'utf8')
        .split(/\r?\n/)
        .filter(Boolean)
      if (lines.length >= expectedLines) {
        return lines.map((line) => JSON.parse(line))
      }
    }
    await sleep(100)
  }
  throw new Error(`等待假 SMTP 捕获文件超时：${filePath}`)
}

async function launch(ctx, mode) {
  assert.ok(ctx.userDataDir, '缺少隔离 userData 目录')
  const env = {
    ...process.env,
    MAILAGENT_E2E_MODE: mode,
    MAILAGENT_E2E_USER_DATA: ctx.userDataDir,
    ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
  }
  // 避免宿主上可能存在的 Node 注入变量改变 Electron 的启动语义。
  delete env.ELECTRON_RUN_AS_NODE
  delete env.NODE_OPTIONS
  delete env.VITE_DEV_SERVER_URL

  const app = await electron.launch({
    executablePath: electronPath,
    args: [appDir],
    cwd: root,
    env,
    timeout: 60_000,
  })
  ctx.app = app
  const page = await app.firstWindow({ timeout: 60_000 })
  ctx.page = page
  page.on('pageerror', (error) => {
    ctx.pageErrors.push(error instanceof Error ? `${error.name}: ${error.message}` : String(error))
  })
  page.on('console', (message) => {
    if (message.type() === 'error') ctx.consoleErrors.push(message.text())
    else if (message.type() === 'warning') ctx.consoleWarnings.push(message.text())
  })
  await page.waitForLoadState('domcontentloaded')
  return page
}

async function closeApp(ctx) {
  const app = ctx.app
  if (!app) return
  ctx.app = null
  ctx.page = null
  let timer
  try {
    await Promise.race([
      app.close(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('关闭 Electron 超时')), 15_000)
      }),
    ])
  } catch {
    app.process()?.kill()
  } finally {
    clearTimeout(timer)
  }
}

function assertNoUnexpectedErrors(ctx) {
  assert.deepEqual(ctx.pageErrors, [], `页面未捕获异常：${ctx.pageErrors.join('\n')}`)
  assert.deepEqual(ctx.consoleErrors, [], `控制台错误：${ctx.consoleErrors.join('\n')}`)
}

async function captureFailure(ctx, name, error) {
  const target = path.join(artifactRoot, name)
  try {
    cpSync(path.join(ctx.userDataDir, 'logs'), path.join(target, 'logs'), { recursive: true })
  } catch {
    // 启动失败时可能还没有日志目录。
  }
  try {
    const captures = path.join(ctx.userDataDir, 'e2e-smtp-captured.jsonl')
    if (existsSync(captures)) cpSync(captures, path.join(target, 'e2e-smtp-captured.jsonl'))
  } catch {
    // 诊断证据尽力而为，不覆盖原始断言失败。
  }
  try {
    if (ctx.page && !ctx.page.isClosed()) {
      await ctx.page.screenshot({ path: path.join(target, 'failure.png'), fullPage: true })
    }
  } catch {
    // 页面可能已随进程退出；保留已有日志即可。
  }
  try {
    writeFileSync(
      path.join(target, 'failure.json'),
      `${JSON.stringify(
        {
          test: name,
          error: error instanceof Error ? error.stack : String(error),
          pageErrors: ctx.pageErrors,
          consoleErrors: ctx.consoleErrors,
          consoleWarnings: ctx.consoleWarnings,
          userDataDir: ctx.userDataDir,
        },
        null,
        2,
      )}\n`,
      'utf8',
    )
  } catch {
    // 同上。
  }
  return target
}

async function runCase(name, fn) {
  const ctx = {
    name,
    userDataDir: mkdtempSync(path.join(tmpdir(), 'mailagent-e2e-')),
    app: null,
    page: null,
    pageErrors: [],
    consoleErrors: [],
    consoleWarnings: [],
  }
  try {
    await fn(ctx)
    assertNoUnexpectedErrors(ctx)
    process.stdout.write(`PASS ${name}\n`)
    return true
  } catch (error) {
    const target = await captureFailure(ctx, name, error)
    process.stderr.write(`FAIL ${name}\n${error instanceof Error ? error.stack : String(error)}\n`)
    process.stderr.write(`诊断证据：${target}\n`)
    return false
  } finally {
    await closeApp(ctx)
    if (keepUserData) process.stdout.write(`保留隔离 userData：${ctx.userDataDir}\n`)
    else rmSync(ctx.userDataDir, { recursive: true, force: true })
  }
}

async function testEmptyState(ctx) {
  const page = await launch(ctx, 'empty')
  await page.getByText('还没有邮箱账号', { exact: true }).first().waitFor({ timeout: 30_000 })
  const info = await page.evaluate(() => window.mailAgent.getAppInfo())
  assert.equal(info.version, appPackage.version, '应用内版本与 package.json 不一致')
  await page.getByText(`Mail Agent v${appPackage.version}`, { exact: false }).first().waitFor()
  await page.getByRole('button', { name: '添加账号', exact: true }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.waitFor({ timeout: 10_000 })
  await dialog.getByText('添加账号', { exact: true }).first().waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden', timeout: 10_000 })
  await closeApp(ctx)
}

async function testSeededMail(ctx) {
  const page = await launch(ctx, 'seed')
  await page.getByText('E2E 真实模式邮件', { exact: true }).first().waitFor({ timeout: 30_000 })
  await page.getByText('E2E 真实模式邮件', { exact: true }).first().click()
  await page.getByText('这是 E2E 邮件正文。', { exact: false }).first().waitFor({ timeout: 15_000 })
  await closeApp(ctx)
}

async function testSendAndRestart(ctx) {
  const page = await launch(ctx, 'empty')
  await page.getByText('还没有邮箱账号', { exact: true }).first().waitFor({ timeout: 30_000 })
  await page.getByRole('button', { name: '添加账号', exact: true }).first().click()
  const addDialog = page.getByRole('dialog')
  await addDialog.getByText('添加账号', { exact: true }).first().waitFor({ timeout: 10_000 })
  await addDialog.getByRole('button', { name: /其他邮箱（手动配置）/ }).click()
  await addDialog.locator('#acc-email').fill('e2e.send@example.com')
  await addDialog.locator('#acc-password').fill('e2e-local-password')
  await addDialog.getByText('POP3', { exact: true }).click()
  await addDialog.locator('#imap-host').fill('127.0.0.1')
  await addDialog.locator('#imap-port').fill('1')
  await addDialog.locator('#smtp-host').fill('127.0.0.1')
  await addDialog.locator('#smtp-port').fill('465')
  await addDialog.getByRole('button', { name: '测试连接', exact: true }).click()
  await addDialog
    .getByText('校验通过：收信与发信均正常', { exact: false })
    .first()
    .waitFor({ timeout: 15_000 })
  await addDialog.getByRole('button', { name: '保存并收信', exact: true }).click()
  await page
    .locator('aside')
    .getByText('e2e.send@example.com', { exact: true })
    .first()
    .waitFor({ timeout: 60_000 })

  await page.keyboard.press('Control+N')
  await page.locator('#compose-to-input').waitFor({ timeout: 15_000 })
  await page.locator('#compose-to-input').fill('recipient@example.com')
  await page.locator('#compose-to-input').press('Enter')
  await page.getByPlaceholder('(无主题)').fill('E2E 发送测试')
  await page.locator('.ProseMirror').first().fill('E2E 发送正文内容')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.getByText('邮件已发送', { exact: true }).first().waitFor({ timeout: 20_000 })
  await page.waitForFunction(() => location.hash.startsWith('#/mail'), undefined, { timeout: 15_000 })

  const captures = await waitForJsonl(path.join(ctx.userDataDir, 'e2e-smtp-captured.jsonl'), 1)
  assert.equal(captures.length, 1, '一次发送应只调用一次假 SMTP')
  assert.ok(captures[0].to.includes('recipient@example.com'), '假 SMTP 未收到收件人')
  assert.equal(captures[0].subject, 'E2E 发送测试')
  assert.match(String(captures[0].text), /E2E 发送正文内容/)

  const outbox = await page.evaluate(() =>
    window.mailAgent.invoke('outbox:list', { includeDone: true }),
  )
  assert.equal(outbox.ok, true, `读取发件箱失败：${JSON.stringify(outbox)}`)
  assert.equal(
    outbox.items.find((item) => item.subject === 'E2E 发送测试')?.state,
    'sent',
    '发送记录未进入已发送状态',
  )
  // 发送成功通知位于右下角，会短暂覆盖写信页的“保存草稿”按钮。
  await page
    .locator('[data-sonner-toast]')
    .filter({ hasText: '邮件已发送' })
    .first()
    .waitFor({ state: 'detached', timeout: 15_000 })

  await page.keyboard.press('Control+N')
  await page.locator('#compose-to-input').waitFor({ timeout: 15_000 })
  await page.locator('#compose-to-input').fill('draft@example.com')
  await page.locator('#compose-to-input').press('Enter')
  await page.getByPlaceholder('(无主题)').fill('E2E 草稿恢复')
  await page.locator('.ProseMirror').first().fill('E2E 草稿正文内容')
  await page.getByRole('button', { name: '保存草稿', exact: true }).click()
  await page.getByText(/^草稿已保存/).first().waitFor({ timeout: 20_000 })

  const draftsBeforeRestart = await page.evaluate(() => window.mailAgent.invoke('drafts:list', {}))
  assert.equal(draftsBeforeRestart.ok, true, `读取草稿失败：${JSON.stringify(draftsBeforeRestart)}`)
  assert.ok(
    draftsBeforeRestart.drafts.some((draft) => draft.subject === 'E2E 草稿恢复'),
    '草稿未写入本地',
  )
  await closeApp(ctx)

  const restarted = await launch(ctx, 'existing')
  await restarted
    .locator('aside')
    .getByText('e2e.send@example.com', { exact: true })
    .first()
    .waitFor({ timeout: 30_000 })
  const persistedOutbox = await restarted.evaluate(() =>
    window.mailAgent.invoke('outbox:list', { includeDone: true }),
  )
  assert.equal(persistedOutbox.ok, true, `重启后读取发件箱失败：${JSON.stringify(persistedOutbox)}`)
  assert.equal(
    persistedOutbox.items.find((item) => item.subject === 'E2E 发送测试')?.state,
    'sent',
    '重启后已发送记录丢失',
  )
  const persistedDrafts = await restarted.evaluate(() => window.mailAgent.invoke('drafts:list', {}))
  assert.equal(persistedDrafts.ok, true, `重启后读取草稿失败：${JSON.stringify(persistedDrafts)}`)
  const persistedDraft = persistedDrafts.drafts.find((draft) => draft.subject === 'E2E 草稿恢复')
  assert.ok(persistedDraft, '重启后草稿丢失')
  assert.match(persistedDraft.bodyText, /E2E 草稿正文内容/)

  await restarted.keyboard.press('Control+N')
  await restarted.locator('#compose-to-input').waitFor({ timeout: 15_000 })
  await restarted.getByRole('button', { name: '草稿箱', exact: true }).click()
  const dialog = restarted.getByRole('dialog')
  await dialog.getByText('本地草稿', { exact: true }).first().waitFor({ timeout: 10_000 })
  const draftRow = dialog.locator('div.rounded-lg.border').filter({ hasText: 'E2E 草稿恢复' })
  await draftRow.getByRole('button', { name: '打开', exact: true }).click()
  await restarted
    .waitForFunction(
      () => document.querySelector('.ProseMirror')?.textContent?.includes('E2E 草稿正文内容') ?? false,
      undefined,
      { timeout: 10_000 },
    )
  assert.equal(await restarted.getByPlaceholder('(无主题)').inputValue(), 'E2E 草稿恢复')
  await closeApp(ctx)
}

const cases = [
  ['空状态引导与添加账号对话框', testEmptyState],
  ['种子邮件列表与阅读', testSeededMail],
  ['写信发送、草稿保存与重启恢复', testSendAndRestart],
]

const failed = []
for (const [name, run] of cases) {
  if (!(await runCase(name, run))) failed.push(name)
}

if (failed.length > 0) {
  process.stderr.write(`\n真实模式 E2E 失败 ${failed.length} 项：${failed.join('、')}\n`)
  process.exitCode = 1
} else {
  process.stdout.write(`\n真实模式 E2E 全部通过（${cases.length} 项）\n`)
}
