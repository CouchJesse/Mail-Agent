import { parentPort } from 'node:worker_threads'
import {
  MAX_ATTACHMENT_TEXT_CHARS,
  extractTextFromBuffer,
  type AttachmentTextResult,
} from '../../services/ai/attachmentExtract'

export interface ExtractWorkerRequest {
  id: number
  filename: string
  contentType?: string | null
  content: Buffer | Uint8Array
  maxChars?: number
}

export interface ExtractWorkerResponse {
  id: number
  ok: boolean
  result?: AttachmentTextResult
  error?: string
}

if (parentPort) {
  const port = parentPort
  port.on('message', (request: ExtractWorkerRequest) => {
    void extractTextFromBuffer(
      {
        filename: request.filename,
        contentType: request.contentType,
        content: Buffer.isBuffer(request.content) ? request.content : Buffer.from(request.content),
      },
      undefined,
      request.maxChars ?? MAX_ATTACHMENT_TEXT_CHARS,
    )
      .then((result) => {
        const response: ExtractWorkerResponse = { id: request.id, ok: true, result }
        port.postMessage(response)
      })
      .catch((error: unknown) => {
        const response: ExtractWorkerResponse = {
          id: request.id,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        }
        port.postMessage(response)
      })
  })
}
