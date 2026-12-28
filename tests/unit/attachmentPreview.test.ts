import { describe, expect, it } from 'vitest'
import {
  attachmentPreviewKind,
  imageMimeForPreview,
  MAX_DOCUMENT_PREVIEW_BYTES,
  MAX_IMAGE_PREVIEW_BYTES,
  MAX_TEXT_PREVIEW_BYTES,
  truncateTextPreview,
} from '../../src/renderer/lib/attachmentPreview'

describe('附件内联预览类型判定', () => {
  it('对受支持的图片、文本与 PDF/Office 文档开放预览', () => {
    expect(attachmentPreviewKind('photo.PNG')).toBe('image')
    expect(attachmentPreviewKind('扫描件.jpg')).toBe('image')
    expect(attachmentPreviewKind('报价单.csv')).toBe('text')
    expect(attachmentPreviewKind('notes.md')).toBe('text')
    expect(attachmentPreviewKind('config.json')).toBe('text')
    expect(attachmentPreviewKind('page.pdf')).toBe('document')
    expect(attachmentPreviewKind('report.DOCX')).toBe('document')
    expect(attachmentPreviewKind('sheet.xlsx')).toBe('document')
    expect(attachmentPreviewKind('legacy.doc')).toBe('unsupported')
    expect(attachmentPreviewKind('archive.tar.gz')).toBe('unsupported')
    expect(attachmentPreviewKind('vector.svg')).toBe('unsupported')
    expect(attachmentPreviewKind('no-extension')).toBe('unsupported')
  })

  it('图片预览 MIME 由扩展名确定，避免信任邮件声明的任意 Content-Type', () => {
    expect(imageMimeForPreview('a.jpg')).toBe('image/jpeg')
    expect(imageMimeForPreview('b.JPEG')).toBe('image/jpeg')
    expect(imageMimeForPreview('c.png')).toBe('image/png')
    expect(imageMimeForPreview('d.svg')).toBeNull()
  })

  it('文本预览超过上限时截断并标记，字节上限常量符合预期', () => {
    expect(MAX_IMAGE_PREVIEW_BYTES).toBe(10 * 1024 * 1024)
    expect(MAX_TEXT_PREVIEW_BYTES).toBe(256 * 1024)
    expect(MAX_DOCUMENT_PREVIEW_BYTES).toBe(10 * 1024 * 1024)
    expect(truncateTextPreview('short')).toEqual({ text: 'short', truncated: false })
    const big = 'x'.repeat(101)
    expect(truncateTextPreview(big, 100)).toEqual({ text: 'x'.repeat(100), truncated: true })
  })
})
