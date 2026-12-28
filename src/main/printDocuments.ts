import { randomUUID } from 'node:crypto'

export const PRINT_SCHEME = 'mailagent-print'
export const PRINT_HOST = 'document'

const printDocuments = new Map<string, string>()

export function createPrintDocument(html: string): string {
  const token = randomUUID()
  printDocuments.set(token, html)
  return token
}

export function getPrintDocument(token: string): string | undefined {
  return printDocuments.get(token)
}

export function releasePrintDocument(token: string): void {
  printDocuments.delete(token)
}

export function printDocumentUrl(token: string): string {
  return `${PRINT_SCHEME}://${PRINT_HOST}/${encodeURIComponent(token)}`
}
