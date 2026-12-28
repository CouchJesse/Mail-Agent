import { describe, expect, it, vi } from 'vitest'

const readXlsxFile = vi.fn()

vi.mock('read-excel-file/node', () => ({ default: readXlsxFile }))

import { extractTextFromBuffer } from '../../src/main/services/ai/attachmentExtract'

describe('SEC-05 XLSX 解析依赖替换', () => {
  it('默认 XLSX 解析器使用 read-excel-file 并输出各工作表文本', async () => {
    readXlsxFile.mockResolvedValueOnce([
      {
        sheet: '报价单',
        data: [
          ['产品', '金额'],
          ['服务器', 1000],
          ['服务费', null],
        ],
      },
      {
        sheet: '汇总',
        data: [['合计', 1000]],
      },
    ])
    const result = await extractTextFromBuffer({
      filename: '报价单.xlsx',
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      content: Buffer.from('fake-xlsx-buffer'),
    })
    expect(readXlsxFile).toHaveBeenCalledWith(Buffer.from('fake-xlsx-buffer'), { trim: true })
    expect(result.status).toBe('done')
    expect(result.extractor).toBe('xlsx')
    expect(result.text).toContain('报价单')
    expect(result.text).toContain('产品,金额')
    expect(result.text).toContain('服务器,1000')
    expect(result.text).toContain('服务费,')
    expect(result.text).toContain('汇总')
    expect(result.text).toContain('合计,1000')
  })

  it('解析失败时返回 failed 状态而不是伪造内容', async () => {
    readXlsxFile.mockRejectedValueOnce(new Error('corrupted xlsx'))
    const result = await extractTextFromBuffer({
      filename: '损坏.xlsx',
      content: Buffer.from('bad'),
    })
    expect(result.status).toBe('failed')
    expect(result.reason).toBe('parse_error')
    expect(result.text).toBe('')
  })
})
