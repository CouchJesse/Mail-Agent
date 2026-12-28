import { parentPort } from 'node:worker_threads'
import { runParseTask, type ParseTaskOptions, type ParseTaskResult } from './parseTask'

export interface ParseWorkerRequest {
  id: number
  raw: Buffer | string
  options?: ParseTaskOptions
}

export interface ParseWorkerResponse {
  id: number
  ok: boolean
  result?: ParseTaskResult
  error?: string
}

if (parentPort) {
  const port = parentPort
  port.on('message', (request: ParseWorkerRequest) => {
    void runParseTask(request.raw, request.options)
      .then((result) => {
        const response: ParseWorkerResponse = { id: request.id, ok: true, result }
        port.postMessage(response)
      })
      .catch((error: unknown) => {
        const response: ParseWorkerResponse = {
          id: request.id,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        }
        port.postMessage(response)
      })
  })
}
