// 将用户优化手册 Markdown 转为适合打印的静态 HTML（用于生成 3-5 页 PDF）
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const sourcePath = resolve(process.argv[2] ?? 'doc/user/user_optimization-manual.md');
const outPath = resolve(process.argv[3] ?? 'release/v0.1.0-trial/Mail-Agent-用户优化手册-v0.1.0.html');

const markdown = readFileSync(sourcePath, 'utf8').replace(/\r\n/g, '\n');
const lines = markdown.split('\n');

function escapeHtml(value) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderInline(value) {
  return escapeHtml(value)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

function isTableLine(line) {
  return /^\s*\|.*\|\s*$/.test(line);
}

function splitTableRow(line) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

const out = [];
let i = 0;
while (i < lines.length) {
  const raw = lines[i];
  const line = raw.trim();

  if (!line) {
    i += 1;
    continue;
  }

  // 不把内部文档元数据与变更记录打印给最终用户
  if (/^##\s+(文档信息|变更记录)\s*$/.test(line)) {
    i += 1;
    while (i < lines.length && !/^##\s+/.test(lines[i].trim())) {
      i += 1;
    }
    continue;
  }

  if (line.startsWith('### ')) {
    out.push(`<h3>${renderInline(line.slice(4))}</h3>`);
    i += 1;
    continue;
  }
  if (line.startsWith('## ')) {
    out.push(`<h2>${renderInline(line.slice(3))}</h2>`);
    i += 1;
    continue;
  }
  if (line.startsWith('# ')) {
    out.push(`<h1>${renderInline(line.slice(2))}</h1>`);
    i += 1;
    continue;
  }

  if (line.startsWith('> ')) {
    const quoteLines = [];
    while (i < lines.length && lines[i].trim().startsWith('> ')) {
      quoteLines.push(renderInline(lines[i].trim().slice(2)));
      i += 1;
    }
    out.push(`<blockquote>${quoteLines.map((item) => `<p>${item}</p>`).join('')}</blockquote>`);
    continue;
  }

  if (isTableLine(raw)) {
    const rows = [];
    while (i < lines.length && isTableLine(lines[i])) {
      rows.push(splitTableRow(lines[i]));
      i += 1;
    }
    const bodyRows = rows.filter((row, index) => !(index === 1 && row.every((cell) => /^:?-+:?$/.test(cell))));
    const [header, ...body] = bodyRows;
    out.push('<table>');
    if (header) {
      out.push(`<thead><tr>${header.map((cell) => `<th>${renderInline(cell)}</th>`).join('')}</tr></thead>`);
    }
    out.push('<tbody>');
    for (const row of body) {
      out.push(`<tr>${row.map((cell) => `<td>${renderInline(cell)}</td>`).join('')}</tr>`);
    }
    out.push('</tbody></table>');
    continue;
  }

  if (/^-\s+/.test(line)) {
    out.push('<ul>');
    while (i < lines.length && /^-\s+/.test(lines[i].trim())) {
      out.push(`<li>${renderInline(lines[i].trim().slice(2))}</li>`);
      i += 1;
    }
    out.push('</ul>');
    continue;
  }

  if (/^\d+\.\s+/.test(line)) {
    out.push('<ol>');
    while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
      out.push(`<li>${renderInline(lines[i].trim().replace(/^\d+\.\s+/, ''))}</li>`);
      i += 1;
    }
    out.push('</ol>');
    continue;
  }

  const paragraph = [line];
  i += 1;
  while (i < lines.length) {
    const next = lines[i].trim();
    if (!next || next.startsWith('#') || next.startsWith('> ') || /^-\s+/.test(next) || /^\d+\.\s+/.test(next) || isTableLine(lines[i])) {
      break;
    }
    paragraph.push(next);
    i += 1;
  }
  out.push(`<p>${paragraph.map(renderInline).join(' ')}</p>`);
}

const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Mail Agent 用户优化手册（实测专用版 v0.1.0）</title>
  <style>
    :root { color-scheme: light; }
    * { box-sizing: border-box; }
    @page { size: A4; margin: 16mm 15mm 16mm 15mm; }
    body {
      margin: 0;
      color: #1f2937;
      background: #fff;
      font-family: "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", sans-serif;
      font-size: 11.5pt;
      line-height: 1.72;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .sheet { max-width: 180mm; margin: 0 auto; }
    h1 {
      margin: 0 0 10px;
      color: #0f3d91;
      font-size: 21pt;
      line-height: 1.3;
      letter-spacing: 0.2px;
    }
    h2 {
      margin: 24px 0 10px;
      padding: 7px 11px;
      border-left: 4px solid #1f63d6;
      border-radius: 2px;
      background: #eef4ff;
      color: #103a85;
      font-size: 13.6pt;
      line-height: 1.4;
      break-after: avoid;
      page-break-after: avoid;
    }
    h3 {
      margin: 15px 0 6px;
      color: #17325f;
      font-size: 12pt;
      line-height: 1.4;
      break-after: avoid;
      page-break-after: avoid;
    }
    p { margin: 7px 0; }
    ul, ol { margin: 6px 0 10px; padding-left: 23px; }
    li { margin: 4px 0; }
    code {
      padding: 1px 4px;
      border-radius: 3px;
      background: #eef2f7;
      color: #0f3d91;
      font-family: Consolas, "Courier New", monospace;
      font-size: 10pt;
      word-break: break-all;
    }
    blockquote {
      margin: 12px 0 15px;
      padding: 11px 14px;
      border: 1px solid #f0c36d;
      border-left: 4px solid #d98a00;
      border-radius: 4px;
      background: #fff8e8;
      color: #6b4300;
    }
    blockquote p { margin: 3px 0; }
    table {
      width: 100%;
      margin: 9px 0 13px;
      border-collapse: collapse;
      font-size: 10pt;
      line-height: 1.55;
      break-inside: auto;
    }
    thead { display: table-header-group; }
    tr { break-inside: avoid; page-break-inside: avoid; }
    th, td {
      padding: 6px 8px;
      border: 1px solid #cfd8e6;
      vertical-align: top;
      text-align: left;
    }
    th { background: #e8effa; color: #17325f; font-weight: 600; }
    tbody tr:nth-child(even) { background: #f8fafd; }
    @media print {
      .sheet { max-width: none; }
    }
  </style>
</head>
<body>
  <main class="sheet">
    ${out.join('\n    ')}
  </main>
</body>
</html>
`;

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, html, 'utf8');
console.log(`[user-manual] HTML 已生成：${outPath}`);
