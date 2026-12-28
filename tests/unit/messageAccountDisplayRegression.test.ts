import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/env', () => ({ isMockEnabled: false }))

import { importWithRetry } from '../../src/renderer/lib/lazyWithRetry'
import { mapMailboxAccounts, useMailStore } from '../../src/renderer/stores/mailStore'
import type { AccountDto, FolderDto } from '../../src/shared/ipcContracts'

const root = path.resolve(__dirname, '../..')
const read = (relativePath: string) => readFileSync(path.join(root, relativePath), 'utf8')

function accountDto(overrides: Partial<AccountDto> & Pick<AccountDto, 'id' | 'email'>): AccountDto {
  return {
    type: 'imap',
    displayName: null,
    providerPreset: null,
    imapHost: 'imap.example.com',
    imapPort: 993,
    imapSecurity: 'ssl',
    smtpHost: 'smtp.example.com',
    smtpPort: 465,
    smtpSecurity: 'ssl',
    pop3Host: null,
    pop3Port: null,
    pop3Security: null,
    pop3Retention: null,
    pop3RetentionDays: null,
    authType: 'password',
    username: overrides.email,
    oauthProvider: null,
    oauthTenant: null,
    status: 'online',
    lastSyncAt: null,
    lastError: null,
    syncingProgress: null,
    isDefault: false,
    enabled: true,
    color: 'bg-chart-1',
    hasSecret: true,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  }
}

describe('邮箱账号列表数据链路回归', () => {
  beforeEach(() => {
    useMailStore.setState({
      accounts: [],
      emails: [],
      labels: [],
      loading: false,
      mailboxError: null,
      source: 'live',
    })
  })

  it('账号启用状态进入侧栏账号模型，供真实启停操作使用', () => {
    const [disabled] = mapMailboxAccounts([accountDto({ id: 'a1', email: 'off@example.com', enabled: false })])
    const [enabled] = mapMailboxAccounts([accountDto({ id: 'a2', email: 'on@example.com', enabled: true })])
    expect(disabled.enabled).toBe(false)
    expect(enabled.enabled).toBe(true)
  })

  it('真实同步时间与错误进入侧栏账号模型', () => {
    const [account] = mapMailboxAccounts([
      accountDto({
        id: 'a3',
        email: 'err@example.com',
        status: 'offline',
        lastSyncAt: 1_800_000_000_000,
        lastError: '认证失败，请检查应用专用密码',
      }),
    ])
    expect(account.lastSyncAt).toBe(1_800_000_000_000)
    expect(account.statusNote).toBe('认证失败，请检查应用专用密码')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('生产模式下 loadMailbox 通过 IPC 返回的 2 个账号完整映射到 store', async () => {
    const accounts: AccountDto[] = [
      accountDto({ id: 'a1', email: 'first@example.com', displayName: '工作邮箱' }),
      accountDto({ id: 'a2', email: 'second@example.com', displayName: '个人邮箱', type: 'pop3' }),
    ]
    const folders: FolderDto[] = [
      { id: 'f1', accountId: 'a1', name: '收件箱', role: 'inbox', unreadCount: 3, totalCount: 10 },
      { id: 'f2', accountId: 'a2', name: '收件箱', role: 'inbox', unreadCount: 1, totalCount: 4 },
    ]
    const invoke = vi.fn(async (channel: string) => {
      if (channel === 'accounts:list') return { ok: true, accounts }
      if (channel === 'mail:listFolders') return { ok: true, folders }
      throw new Error(`unexpected channel: ${channel}`)
    })
    vi.stubGlobal('window', { mailAgent: { invoke } })

    await useMailStore.getState().loadMailbox()
    const state = useMailStore.getState()

    expect(state.accounts).toHaveLength(2)
    expect(state.accounts.map((item) => [item.name, item.email, item.protocol, item.unread])).toEqual([
      ['工作邮箱', 'first@example.com', 'IMAP/SMTP', 3],
      ['个人邮箱', 'second@example.com', 'POP3/SMTP', 1],
    ])
    expect(state.accounts[0].folders).toHaveLength(1)
    expect(state.mailboxError).toBeNull()
    expect(state.loading).toBe(false)
  })

  it('accounts:list 返回失败时记录错误，不伪装成 0 个账号', async () => {
    const invoke = vi.fn(async (channel: string) => {
      if (channel === 'accounts:list') return { ok: false, code: 'NOT_AVAILABLE', message: '账号服务不可用' }
      if (channel === 'mail:listFolders') return { ok: true, folders: [] }
      throw new Error(`unexpected channel: ${channel}`)
    })
    vi.stubGlobal('window', { mailAgent: { invoke } })

    await useMailStore.getState().loadMailbox()
    const state = useMailStore.getState()

    expect(state.mailboxError).toBe('账号服务不可用')
    expect(state.loading).toBe(false)
  })

  it('IPC 桥异常时记录可读错误并保留已有账号', async () => {
    useMailStore.setState({
      accounts: mapMailboxAccounts([accountDto({ id: 'a1', email: 'existing@example.com' })]),
    })
    vi.stubGlobal('window', undefined)

    await useMailStore.getState().loadMailbox()
    const state = useMailStore.getState()

    expect(state.accounts.map((item) => item.email)).toEqual(['existing@example.com'])
    expect(state.mailboxError).toContain('加载邮箱账号失败')
  })

  it('设置页与顶栏不再读取被生产构建清空的 mock 账号，改为订阅 mailStore', () => {
    const settingsPage = read('src/renderer/pages/SettingsPage.tsx')
    expect(settingsPage).not.toMatch(/import\s*\{\s*accounts\s*\}\s*from\s*'@\/lib\/mock-data'/)
    expect(settingsPage).toContain("useMailStore((state) => state.accounts)")
    expect(settingsPage).toContain('void loadMailbox()')
    expect(settingsPage).toContain('邮箱账号加载失败')

    const topBar = read('src/renderer/components/layout/TopBar.tsx')
    expect(topBar).not.toMatch(/import\s*\{[^}]*\baccounts\b[^}]*\}\s*from\s*'@\/lib\/mock-data'/)
    expect(topBar).toContain("useMailStore((state) => state.accounts)")
    expect(topBar).toContain('syncMailboxes')
  })
})

describe('AppShell 懒加载与开发服务器连接回归', () => {
  it('动态模块导入失败时自动重试一次，重试成功则正常返回模块', async () => {
    const sleep = vi.fn(async () => undefined)
    const loader = vi
      .fn<() => Promise<{ default: string }>>()
      .mockRejectedValueOnce(new Error('net::ERR_CONNECTION_REFUSED'))
      .mockResolvedValueOnce({ default: 'MailPage' })

    const result = await importWithRetry(loader, { retries: 1, retryDelayMs: 10, sleep })

    expect(result).toEqual({ default: 'MailPage' })
    expect(loader).toHaveBeenCalledTimes(2)
    expect(sleep).toHaveBeenCalledOnce()
  })

  it('重试仍失败时抛出错误，交由错误边界展示重试入口而不是空白', async () => {
    const sleep = vi.fn(async () => undefined)
    const loader = vi.fn(async () => {
      throw new Error('net::ERR_CONNECTION_REFUSED')
    })

    await expect(importWithRetry(loader, { retries: 1, sleep })).rejects.toThrow('net::ERR_CONNECTION_REFUSED')
    expect(loader).toHaveBeenCalledTimes(2)
  })

  it('AppShell 使用重试懒加载、错误边界与加载占位，Agent 页面仅在首次访问后挂载', () => {
    const appShell = read('src/renderer/components/layout/AppShell.tsx')
    expect(appShell).toContain('lazyWithRetry')
    expect(appShell).toContain('PageErrorBoundary')
    expect(appShell).toContain('PageLoading')
    expect(appShell).toContain('agentMounted')
    expect(appShell).not.toContain('fallback={null}')

    const app = read('src/renderer/App.tsx')
    expect(app).not.toMatch(/const MailPage = lazy\(/)
    expect(app).not.toMatch(/const AgentPage = lazy\(/)
    expect(app).toContain('<Route path="/mail" element={null} />')
    expect(app).toContain('<Route path="/agent" element={null} />')
  })

  it('提供 desktop:dev 脚本并在启动 Electron 前等待 5173 开发服务器就绪', () => {
    const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> }
    expect(pkg.scripts['desktop:dev']).toBe('node scripts/dev-desktop.mjs')
    const script = read('scripts/dev-desktop.mjs')
    expect(script).toContain('--strictPort')
    expect(script).toContain('await waitForDevServer()')
    expect(script).toContain('VITE_DEV_SERVER_URL: devServerUrl')
    expect(script).toContain('http://${host}:${port}/')
  })
})
