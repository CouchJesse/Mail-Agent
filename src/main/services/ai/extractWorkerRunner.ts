import { existsSync } from 'node:fs'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import type { AttachmentTextResult, ExtractTextInput } from './attachmentExtract'

export const EXTRACT_WORKER_TIMEOUT_MS = 10_000
export const EXTRACT_WORKER_MAX_OLD_GEN_MB = 128
export const EXTRACT_WORKER_MAX_YOUNG_GEN_MB = 32
export const EXTRACT_WORKER_STACK_MB = 4

export interface ExtractWorkerLike {
  postMessage(value: unknown): void
  terminate(): Promise<number> | void
  on(event: 'message', listener: (message: unknown) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  on(event: 'exit', listener: (code: number) => void): unknown
}

export interface ExtractWorkerResourceLimits {
  maxOldGenerationSizeMb: number
  maxYoungGenerationSizeMb: number
  stackSizeMb: number
}

export interface ExtractWorkerRunnerOptions {
  timeoutMs?: number
  workerScript?: string
  maxOldGenerationSizeMb?: number
  maxYoungGenerationSizeMb?: number
  stackSizeMb?: number
  createWorker?: (
    scriptPath: string,
    options: { resourceLimits: ExtractWorkerResourceLimits },
  ) => ExtractWorkerLike
}

function resolveWorkerScript(explicit?: string): string {
  const candidates = [
    explicit,
    typeof __dirname === 'string' ? path.resolve(__dirname, '../workers/extract.cjs') : undefined,
    path.resolve(process.cwd(), 'out/workers/extract.cjs'),
  ].filter((candidate): candidate is string => Boolean(candidate))
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  throw new Error('附件解析 worker 脚本不存在')
}

function failed(extractor: string, reason: string, message: string): AttachmentTextResult {
  return {
    status: 'failed',
    extractor,
    text: '',
    truncated: false,
    reason,
    message,
  }
}

/**
 * 在独立 worker_threads 中执行第三方附件解析，并施加内存限制与超时终止。
 */
export function runExtractInWorker(
  input: ExtractTextInput,
  maxChars: number,
  options: ExtractWorkerRunnerOptions = {},
): Promise<AttachmentTextResult> {
  return new Promise((resolve) => {
    const resourceLimits: ExtractWorkerResourceLimits = {
      maxOldGenerationSizeMb: options.maxOldGenerationSizeMb ?? EXTRACT_WORKER_MAX_OLD_GEN_MB,
      maxYoungGenerationSizeMb: options.maxYoungGenerationSizeMb ?? EXTRACT_WORKER_MAX_YOUNG_GEN_MB,
      stackSizeMb: options.stackSizeMb ?? EXTRACT_WORKER_STACK_MB,
    }
    const timeoutMs = options.timeoutMs ?? EXTRACT_WORKER_TIMEOUT_MS
    let scriptPath: string
    try {
      scriptPath = options.createWorker
        ? (options.workerScript ?? 'extract-worker')
        : resolveWorkerScript(options.workerScript)
    } catch (error) {
      resolve(failed('worker', 'parse_error', `解析失败：${error instanceof Error ? error.message : String(error)}`))
      return
    }

    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let worker: ExtractWorkerLike
    const finish = (result: AttachmentTextResult, terminate: boolean): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      if (terminate) {
        try {
          void Promise.resolve(worker.terminate()).catch(() => undefined)
        } catch {
          // 已退出时忽略
        }
      }
      resolve(result)
    }

    try {
      worker = options.createWorker
        ? options.createWorker(scriptPath, { resourceLimits })
        : (new Worker(scriptPath, { resourceLimits }) as unknown as ExtractWorkerLike)
    } catch (error) {
      resolve(failed('worker', 'parse_error', `解析失败：${error instanceof Error ? error.message : String(error)}`))
      return
    }

    timer = setTimeout(() => {
      finish(failed('worker', 'timeout', '附件解析超时，已终止'), true)
    }, timeoutMs)

    worker.on('message', (raw: unknown) => {
      const message = raw as { ok?: boolean; result?: AttachmentTextResult; error?: string } | null
      if (message?.ok && message.result) {
        finish(message.result, true)
      } else {
        finish(failed('worker', 'parse_error', `解析失败：${message?.error ?? '解析进程返回异常'}`), true)
      }
    })
    worker.on('error', (error: Error) => {
      finish(failed('worker', 'parse_error', `解析失败：${error instanceof Error ? error.message : String(error)}`), true)
    })
    worker.on('exit', (code: number) => {
      if (!settled) {
        finish(failed('worker', 'parse_error', `附件解析进程异常退出（${code}）`), false)
      }
    })

    const content =
      typeof input.content === 'string' ? Buffer.from(input.content, 'utf8') : input.content
    worker.postMessage({
      id: 1,
      filename: input.filename,
      contentType: input.contentType ?? null,
      content,
      maxChars,
    })
  })
}
