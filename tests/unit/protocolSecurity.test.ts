import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PRODUCTION_CSP, PRODUCTION_CSP_META } from '../../src/shared/csp'
import { withSecurityHeaders } from '../../src/main/protocolSecurity'

describe('SEC-11 生产 CSP 与协议安全响应头', () => {
  it('CSP 包含必要的防御指令且不放开远程图片', () => {
    const directives = PRODUCTION_CSP.split(';').map((item) => item.trim())
    expect(directives).toContain("default-src 'self'")
    expect(directives).toContain("script-src 'self'")
    expect(directives).toContain("object-src 'none'")
    expect(directives).toContain("base-uri 'self'")
    expect(directives).toContain("form-action 'none'")
    expect(directives).toContain("frame-ancestors 'none'")
    expect(directives).toContain("img-src 'self' data: blob:")
    expect(PRODUCTION_CSP).not.toMatch(/img-src[^;]*https:/)
    // meta 注入不包含 frame-ancestors（由协议响应头承担），避免 Electron 控制台告警
    expect(PRODUCTION_CSP_META).not.toContain('frame-ancestors')
    expect(PRODUCTION_CSP).toContain("frame-ancestors 'none'")
  })

  it('为自定义协议响应附加 CSP、nosniff 与 Referrer-Policy', async () => {
    const original = new Response('<html></html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    })
    const secured = withSecurityHeaders(original)
    expect(secured.headers.get('content-type')).toBe('text/html')
    expect(secured.headers.get('content-security-policy')).toBe(PRODUCTION_CSP)
    expect(secured.headers.get('x-content-type-options')).toBe('nosniff')
    expect(secured.headers.get('referrer-policy')).toBe('no-referrer')
    expect(await secured.text()).toBe('<html></html>')
  })

  it('支持 204 无响应体状态且保留状态码', () => {
    const secured = withSecurityHeaders(new Response(null, { status: 204 }))
    expect(secured.status).toBe(204)
    expect(secured.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('vite 生产构建与主进程协议共用同一 CSP 定义', () => {
    const viteConfig = readFileSync(path.resolve(__dirname, '../../vite.config.ts'), 'utf8')
    expect(viteConfig).toContain("from './src/shared/csp.ts'")
    expect(viteConfig).toContain('PRODUCTION_CSP_META')
    expect(viteConfig).not.toMatch(/img-src 'self' data: blob: https:/)
  })
})
