import type { PrintEmailRequest } from '../shared/ipcContracts'

export const PRINT_DOCUMENT_CSP = [
  "default-src 'none'",
  "img-src data:",
  "style-src 'unsafe-inline'",
  "font-src data:",
  "script-src 'none'",
  "object-src 'none'",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function buildPrintHtml(request: PrintEmailRequest): string {
  const meta: Array<[string, string | undefined]> = [
    ['发件人', request.from],
    ['收件人', request.to],
    ['时间', request.dateText],
  ]
  const metaRows = meta
    .filter(([, value]) => Boolean(value))
    .map(([label, value]) => `<div><span class="label">${label}：</span>${escapeHtml(value as string)}</div>`)
    .join('')
  const body = request.html?.trim()
    ? `<div class="mail-body">${request.html}</div>`
    : `<pre class="mail-text">${escapeHtml(request.text ?? '')}</pre>`
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${PRINT_DOCUMENT_CSP}">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(request.subject)}</title>
<style>
  @page { size: A4; margin: 16mm 14mm; }
  body { margin: 0; color: #1a1a1a; font: 13px/1.6 "Segoe UI", "Microsoft YaHei", system-ui, sans-serif; }
  h1 { margin: 0 0 8px; font-size: 19px; line-height: 1.35; font-weight: 600; word-break: break-word; }
  .meta { color: #555; font-size: 12px; }
  .meta .label { color: #888; }
  hr { margin: 12px 0 16px; border: none; border-top: 1px solid #dcdcdc; }
  .mail-body { word-break: break-word; }
  .mail-body img { max-width: 100%; height: auto; }
  .mail-body table { max-width: 100%; border-collapse: collapse; }
  .mail-body td, .mail-body th { border: 1px solid #ddd; padding: 4px 6px; }
  .mail-text { margin: 0; white-space: pre-wrap; word-break: break-word; font: inherit; }
  a { color: #1a5fb4; text-decoration: none; }
</style>
</head>
<body>
<h1>${escapeHtml(request.subject)}</h1>
<div class="meta">${metaRows}</div>
<hr>
${body}
</body>
</html>`
}
