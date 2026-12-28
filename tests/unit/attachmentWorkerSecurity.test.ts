import { describe, expect, it } from 'vitest'
import {
  EXTRACT_WORKER_MAX_OLD_GEN_MB,
  EXTRACT_WORKER_MAX_YOUNG_GEN_MB,
  EXTRACT_WORKER_STACK_MB,
  EXTRACT_WORKER_TIMEOUT_MS,
  runExtractInWorker,
  type ExtractWorkerLike,
  type ExtractWorkerResourceLimits,
} from '../../src/main/services/ai/extractWorkerRunner'

class FakeWorker implements ExtractWorkerLike {
  readonly posted: unknown[] = []
  readonly listeners = new Map<string, Array<(value: unknown) => void>>()
  terminated = false

  constructor(
    readonly scriptPath: string,
    readonly options: { resourceLimits: ExtractWorkerResourceLimits },
  ) {}

  on(event: string, listener: (value: never) => void): unknown {
    const list = this.listeners.get(event) ?? []
    list.push(listener as (value: unknown) => void)
    this.listeners.set(event, list)
    return this
  }

  postMessage(value: unknown): void {
    this.posted.push(value)
  }

  terminate(): Promise<number> {
    this.terminated = true
    return Promise.resolve(0)
  }

  emit(event: string, value: unknown): void {
    for (const listener of this.listeners.get(event) ?? []) listener(value)
  }
}

const input = {
  filename: '报价单.pdf',
  contentType: 'application/pdf',
  content: Buffer.from('%PDF-1.4'),
}

describe('SEC-09 附件解析 worker 隔离', () => {
  it('使用受资源限制的 worker 执行解析并回传结果后终止', async () => {
    const workers: FakeWorker[] = []
    const createWorker = (scriptPath: string, options: { resourceLimits: ExtractWorkerResourceLimits }) => {
      const worker = new FakeWorker(scriptPath, options)
      workers.push(worker)
      return worker
    }
    const promise = runExtractInWorker(input, 1234, { createWorker, workerScript: 'fake-extract-worker.cjs' })
    expect(workers).toHaveLength(1)
    expect(workers[0].scriptPath).toBe('fake-extract-worker.cjs')
    expect(workers[0].options.resourceLimits).toEqual({
      maxOldGenerationSizeMb: EXTRACT_WORKER_MAX_OLD_GEN_MB,
      maxYoungGenerationSizeMb: EXTRACT_WORKER_MAX_YOUNG_GEN_MB,
      stackSizeMb: EXTRACT_WORKER_STACK_MB,
    })
    expect(workers[0].posted[0]).toMatchObject({
      filename: '报价单.pdf',
      contentType: 'application/pdf',
      maxChars: 1234,
    })
    workers[0].emit('message', {
      ok: true,
      result: { status: 'done', extractor: 'pdf', text: '解析结果', truncated: false },
    })
    await expect(promise).resolves.toEqual({
      status: 'done',
      extractor: 'pdf',
      text: '解析结果',
      truncated: false,
    })
    expect(workers[0].terminated).toBe(true)
  })

  it('解析超时后终止 worker 并返回 timeout 失败', async () => {
    let worker!: FakeWorker
    const result = await runExtractInWorker(input, 1000, {
      workerScript: 'fake-extract-worker.cjs',
      timeoutMs: 10,
      createWorker: (scriptPath, options) => {
        worker = new FakeWorker(scriptPath, options)
        return worker
      },
    })
    expect(EXTRACT_WORKER_TIMEOUT_MS).toBe(10_000)
    expect(result).toMatchObject({ status: 'failed', reason: 'timeout' })
    expect(result.text).toBe('')
    expect(worker.terminated).toBe(true)
  })

  it('worker 抛错或异常退出时返回 parse_error 而不抛出到主进程', async () => {
    let worker!: FakeWorker
    const errorPromise = runExtractInWorker(input, 1000, {
      workerScript: 'fake-extract-worker.cjs',
      timeoutMs: 1000,
      createWorker: (scriptPath, options) => {
        worker = new FakeWorker(scriptPath, options)
        return worker
      },
    })
    worker.emit('error', new Error('worker OOM'))
    await expect(errorPromise).resolves.toMatchObject({ status: 'failed', reason: 'parse_error' })
    expect(worker.terminated).toBe(true)

    let exitWorker!: FakeWorker
    const exitPromise = runExtractInWorker(input, 1000, {
      workerScript: 'fake-extract-worker.cjs',
      timeoutMs: 1000,
      createWorker: (scriptPath, options) => {
        exitWorker = new FakeWorker(scriptPath, options)
        return exitWorker
      },
    })
    exitWorker.emit('exit', 137)
    await expect(exitPromise).resolves.toMatchObject({ status: 'failed', reason: 'parse_error' })
  })
})
