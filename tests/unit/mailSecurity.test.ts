// @vitest-environment jsdom
import Database from 'better-sqlite3'
import { describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { normalizeExternalHttpUrl } from '../../src/main/externalLinks'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'
import { classifyMailBodyLink, isSafeExternalHttpUrl } from '../../src/renderer/lib/mailBodyLinks'
import { prepareMailHtml } from '../../src/renderer/lib/sanitize'

describe('SEC-07 邮件 HTML 与外部链接安全', () => {
  it('prepareMailHtml 默认阻断远程图片并清洗脚本，仅在显式允许时保留远程图片', () => {
    const raw =
      '<p>正文</p><script>alert(1)</script><img src="https://tracker.example/p.png" onerror="steal()">'
    const blocked = prepareMailHtml(raw)
    expect(blocked.remoteImages).toEqual(['https://tracker.example/p.png'])
    expect(blocked.html).not.toContain('<img')
    expect(blocked.html).not.toContain('src="https://tracker.example')
    expect(blocked.html).toContain('mail-blocked-image')
    expect(blocked.html).not.toContain('<script')
    expect(blocked.html).not.toContain('onerror')

    const allowed = prepareMailHtml(raw, true)
    expect(allowed.html).toContain('https://tracker.example/p.png')
    expect(allowed.html).not.toContain('<script')
    expect(allowed.html).not.toContain('onerror')
  })

  it('正文链接分类只接受 http(s) 与 mailto，拒绝 javascript/file/data 等协议', () => {
    expect(classifyMailBodyLink('https://example.com/a?b=1')).toEqual({
      kind: 'external',
      url: 'https://example.com/a?b=1',
    })
    expect(classifyMailBodyLink('http://example.com')).toEqual({
      kind: 'external',
      url: 'http://example.com',
    })
    expect(classifyMailBodyLink('mailto:wang@example.com?subject=hi')).toEqual({
      kind: 'mailto',
      address: 'wang@example.com',
    })
    expect(classifyMailBodyLink('javascript:alert(1)')).toEqual({ kind: 'unsupported' })
    expect(classifyMailBodyLink('file:///C:/Windows/win.ini')).toEqual({ kind: 'unsupported' })
    expect(classifyMailBodyLink('data:text/html,<script>alert(1)</script>')).toEqual({ kind: 'unsupported' })
    expect(classifyMailBodyLink('https://user:pass@example.com')).toEqual({ kind: 'unsupported' })
    expect(isSafeExternalHttpUrl(`https://example.com/${'a'.repeat(4096)}`)).toBe(false)
  })

  it('主进程外部链接规范化拒绝危险协议、凭据与超长地址', () => {
    expect(normalizeExternalHttpUrl('https://example.com/path?q=1')).toBe('https://example.com/path?q=1')
    for (const unsafe of [
      'javascript:alert(1)',
      'file:///C:/secret.txt',
      'mailto:a@example.com',
      'data:text/html,<b>x</b>',
      'https://user:pass@example.com/',
      `https://example.com/${'a'.repeat(4096)}`,
      '',
    ]) {
      expect(normalizeExternalHttpUrl(unsafe)).toBeNull()
    }
  })

  it('app:openExternal IPC 仅打开通过校验的 http(s) 链接', async () => {
    const db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(db, migrations)
    try {
      const openExternal = vi.fn()
      const handlers = createIpcHandlers(db, { openExternal })
      expect(await handlers['app:openExternal']({ url: 'https://example.com/a?b=1' })).toEqual({ ok: true })
      expect(openExternal).toHaveBeenCalledTimes(1)
      expect(openExternal).toHaveBeenCalledWith('https://example.com/a?b=1')

      for (const url of ['javascript:alert(1)', 'file:///C:/x', 'https://u:p@example.com/', `https://example.com/${'a'.repeat(4096)}`]) {
        expect(await handlers['app:openExternal']({ url })).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
      }
      expect(openExternal).toHaveBeenCalledTimes(1)

      const noOpener = createIpcHandlers(db)
      expect(await noOpener['app:openExternal']({ url: 'https://example.com' })).toMatchObject({
        ok: false,
        code: 'NOT_AVAILABLE',
      })
    } finally {
      db.close()
    }
  })
})
