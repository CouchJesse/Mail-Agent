import { existsSync } from 'node:fs'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import type { ParseTaskOptions, ParseTaskResult } from './parseTask'

export const PARSE_WORKER_TIMEOUT_MS = 20_000
export const PARSE_WORKER_MAX_OLD_GEN_MB = 128
export const PARSE_WORKER_MAX_YOUNG_GEN_MB = 32
export const PARSE_WORKER_STACK_MB = 4

export interface ParseWorkerLike {
  postMessage(value: unknown): void
  terminate(): Promise<number> | void
  on(event: 'message', listener: (message: unknown) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  on(event: 'exit', listener: (code: number) => void): unknown
}

export interface ParseWorkerResourceLimits {
  maxOldGenerationSizeMb: number
  maxYoungGenerationSizeMb: number
  stackSizeMb: number
}

export interface ParseWorkerRunnerOptions {
  timeoutMs?: number
  workerScript?: string
  maxOldGenerationSizeMb?: number
  maxYoungGenerationSizeMb?: number
  stackSizeMb?: number
  createWorker?: (
    scriptPath: string,
    options: { resourceLimits: ParseWorkerResourceLimits },
  ) => ParseWorkerLike
}

function resolveWorkerScript(explicit?: string): string {
  if (explicit) {
    if (existsSync(explicit)) return explicit
    throw new Error('邮件解析 worker 脚本不存在，请先执行 npm run build:main')
  }
  const candidates = [
    typeof __dirname === 'string' ? path.resolve(__dirname, '../workers/parse.cjs') : undefined,
    path.resolve(process.cwd(), 'out/workers/parse.cjs'),
  ].filter((candidate): candidate is string => Boolean(candidate))
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  throw new Error('邮件解析 worker 脚本不存在，请先执行 npm run build:main')
}

function toBuffer(value: unknown): Buffer {
  if (Buffer.isBuffer(value)) return value
  if (value instanceof Uint8Array) return Buffer.from(value.buffer, value.byteOffset, value.byteLength)
  return Buffer.alloc(0)
}

function normalizeResult(value: ParseTaskResult): ParseTaskResult {
  return {
    ...value,
    attachments: (Array.isArray(value.attachments) ? value.attachments : []).map((attachment) => ({
      ...attachment,
      content: toBuffer(attachment.content),
    })),
  }
}

/**
 * 在受内存与超时约束的 worker_threads 中解析原始 MIME。
 * 解析失败、worker 异常退出或超时都会拒绝 Promise，不退回主线程解析。
 */
export function runParseInWorker(
  raw: Buffer | string,
  parseOptions: ParseTaskOptions = {},
  options: ParseWorkerRunnerOptions = {},
): Promise<ParseTaskResult> {
  return new Promise((resolve, reject) => {
    const resourceLimits: ParseWorkerResourceLimits = {
      maxOldGenerationSizeMb: options.maxOldGenerationSizeMb ?? PARSE_WORKER_MAX_OLD_GEN_MB,
      maxYoungGenerationSizeMb: options.maxYoungGenerationSizeMb ?? PARSE_WORKER_MAX_YOUNG_GEN_MB,
      stackSizeMb: options.stackSizeMb ?? PARSE_WORKER_STACK_MB,
    }
    let worker: ParseWorkerLike
    try {
      const scriptPath = options.createWorker
        ? (options.workerScript ?? 'parse-worker')
        : resolveWorkerScript(options.workerScript)
      worker = options.createWorker
        ? options.createWorker(scriptPath, { resourceLimits })
        : (new Worker(scriptPath, { resourceLimits }) as unknown as ParseWorkerLike)
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)))
      return
    }

    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (error: Error | null, result?: ParseTaskResult, terminate = true): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      if (terminate) {
        try {
          void Promise.resolve(worker.terminate()).catch(() => undefined)
        } catch {
          // worker 已退出时忽略
        }
      }
      if (error) reject(error)
      else resolve(result as ParseTaskResult)
    }

    timer = setTimeout(() => {
      finish(new Error('邮件解析超时，已终止'), undefined, true)
    }, options.timeoutMs ?? PARSE_WORKER_TIMEOUT_MS)

    worker.on('message', (rawMessage: unknown) => {
      const message = rawMessage as { id?: number; ok?: boolean; result?: ParseTaskResult; error?: string } | null
      if (message?.id !== 1) return
      if (message.ok && message.result) {
        finish(null, normalizeResult(message.result))
      } else {
        finish(new Error(`邮件解析失败：${message.error ?? '解析进程返回异常'}`))
      }
    })
    worker.on('error', (error: Error) => {
      finish(new Error(`邮件解析失败：${error instanceof Error ? error.message : String(error)}`))
    })
    worker.on('exit', (code: number) => {
      if (!settled) finish(new Error(`邮件解析进程异常退出（${code}）`), undefined, false)
    })

    try {
      worker.postMessage({ id: 1, raw, options: parseOptions })
    } catch (error) {
      finish(new Error(`邮件解析失败：${error instanceof Error ? error.message : String(error)}`))
    }
  })
}
