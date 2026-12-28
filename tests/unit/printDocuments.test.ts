import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  createPrintDocument,
  getPrintDocument,
  printDocumentUrl,
  releasePrintDocument,
} from '../../src/main/printDocuments'

const root = path.resolve(__dirname, '../..')

describe('打印文档内存协议', () => {
  it('生成唯一令牌并在打印结束后释放内存文档', () => {
    const first = createPrintDocument('<p>first</p>')
    const second = createPrintDocument('<p>second</p>')
    expect(first).not.toBe(second)
    expect(getPrintDocument(first)).toBe('<p>first</p>')
    expect(printDocumentUrl(first)).toBe(`mailagent-print://document/${first}`)
    releasePrintDocument(first)
    expect(getPrintDocument(first)).toBeUndefined()
    expect(getPrintDocument(second)).toBe('<p>second</p>')
    releasePrintDocument(second)
  })

  it('打印窗口通过内存协议加载文档，不再写入临时 HTML 文件', () => {
    const source = readFileSync(path.join(root, 'src/main/desktopApp.ts'), 'utf8')
    expect(source).toContain('protocol.handle(PRINT_SCHEME')
    expect(source).toContain('await printWindow.loadURL(printDocumentUrl(printToken))')
    expect(source).toContain('releasePrintDocument(printToken)')
    expect(source).not.toContain('mail-agent-print-')
    expect(source).not.toContain('await win.loadFile(')
    expect(source).not.toContain('await fs.promises.writeFile(filePath, buildPrintHtml')
    expect(source).not.toContain('fs.promises.rm(filePath')
  })
})
