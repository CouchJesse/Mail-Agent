/**
 * 生产环境内容安全策略（单一事实来源）。
 * 说明：style-src 的 'unsafe-inline' 是已知例外，组件库与邮件正文清洗后的行内样式需要它。
 * img-src 不放开 https:，远程图片不会在未受控情况下自动加载。
 */
const BASE_DIRECTIVES = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
]

/** 通过自定义协议 HTTP 响应头下发，支持 frame-ancestors */
export const PRODUCTION_CSP = [...BASE_DIRECTIVES, "frame-ancestors 'none'"].join('; ')

/** 通过 index.html 的 meta 注入；frame-ancestors 在 meta 中无效且会产生控制台告警，由响应头承担 */
export const PRODUCTION_CSP_META = BASE_DIRECTIVES.join('; ')
