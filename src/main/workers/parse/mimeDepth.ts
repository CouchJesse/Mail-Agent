function splitHeaderBody(part: string): { headers: string; body: string } {
  const crlf = part.indexOf('\r\n\r\n')
  const lf = part.indexOf('\n\n')
  if (crlf === -1 && lf === -1) return { headers: part, body: '' }
  if (lf !== -1 && (crlf === -1 || lf < crlf)) return { headers: part.slice(0, lf), body: part.slice(lf + 2) }
  return { headers: part.slice(0, crlf), body: part.slice(crlf + 4) }
}

function parseBoundary(contentType: string): string | null {
  const match = /boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec(contentType)
  if (!match) return null
  return match[1] ?? match[2] ?? null
}

function splitParts(body: string, boundary: string): string[] {
  const delimiter = `--${boundary}`
  const closing = `${delimiter}--`
  const parts: string[] = []
  let current: string[] | null = null
  for (const line of body.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed === delimiter) {
      if (current) parts.push(current.join('\r\n'))
      current = []
      continue
    }
    if (trimmed === closing) {
      if (current) parts.push(current.join('\r\n'))
      current = null
      continue
    }
    if (current) current.push(line)
  }
  if (current) parts.push(current.join('\r\n'))
  return parts.filter((p) => p.trim() !== '')
}

function depthOfPart(part: string): number {
  const { headers, body } = splitHeaderBody(part)
  const ctMatch = /^content-type\s*:\s*(.+)$/im.exec(headers)
  const contentType = ctMatch ? ctMatch[1].trim() : ''
  if (!/^multipart\//i.test(contentType)) return 0
  const boundary = parseBoundary(contentType)
  if (!boundary) return 0
  let maxChild = 0
  for (const child of splitParts(body, boundary)) {
    maxChild = Math.max(maxChild, depthOfPart(child))
  }
  return 1 + maxChild
}

// 嵌套 multipart 深度：顶层 multipart 计 1，逐层向下累加
export function mimeDepth(raw: string): number {
  if (!raw) return 0
  return depthOfPart(raw)
}
