const IMAGE_MIME_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
}

const TEXT_EXTENSIONS = new Set([
  'txt',
  'md',
  'csv',
  'tsv',
  'json',
  'xml',
  'yaml',
  'yml',
  'log',
  'ini',
  'conf',
  'html',
  'htm',
])

const DOCUMENT_EXTENSIONS = new Set(['pdf', 'docx', 'xlsx'])

export type AttachmentPreviewKind = 'image' | 'text' | 'document' | 'unsupported'

export const MAX_IMAGE_PREVIEW_BYTES = 10 * 1024 * 1024
export const MAX_TEXT_PREVIEW_BYTES = 256 * 1024
export const MAX_DOCUMENT_PREVIEW_BYTES = 10 * 1024 * 1024

function extensionOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name
  const index = base.lastIndexOf('.')
  return index >= 0 ? base.slice(index + 1).toLowerCase() : ''
}

export function attachmentPreviewKind(name: string): AttachmentPreviewKind {
  const extension = extensionOf(name)
  if (extension in IMAGE_MIME_BY_EXTENSION) return 'image'
  if (TEXT_EXTENSIONS.has(extension)) return 'text'
  if (DOCUMENT_EXTENSIONS.has(extension)) return 'document'
  return 'unsupported'
}

export function imageMimeForPreview(name: string): string | null {
  return IMAGE_MIME_BY_EXTENSION[extensionOf(name)] ?? null
}

export function truncateTextPreview(text: string, maxChars = 100_000): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false }
  return { text: text.slice(0, maxChars), truncated: true }
}
