import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  PARSE_WORKER_MAX_OLD_GEN_MB,
  PARSE_WORKER_MAX_YOUNG_GEN_MB,
  PARSE_WORKER_STACK_MB,
  PARSE_WORKER_TIMEOUT_MS,
  runParseInWorker,
  type ParseWorkerLike,
  type ParseWorkerResourceLimits,
} from '../../src/main/workers/parse/parseWorkerRunner'
import type { ParseTaskResult } from '../../src/main/workers/parse/parseTask'

class FakeWorker implements ParseWorkerLike {
  readonly posted: unknown[] = []
  readonly listeners = new Map<string, Array<(value: unknown) => void>>()
  terminated = false

  constructor(
    readonly scriptPath: string,
    readonly options: { resourceLimits: ParseWorkerResourceLimits },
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

const baseResult: ParseTaskResult = {
  subject: '报价',
  text: '正文',
  html: '',
  from: [],
  to: [],
  cc: [],
  attachments: [
    {
      filename: '报价.txt',
      contentType: 'text/plain',
      size: 3,
      content: new Uint8Array([1, 2, 3]) as unknown as Buffer,
      isInline: false,
    },
  ],
  degradedFlags: [],
  depth: 0,
}

describe('SEC-09 邮件解析 worker 隔离', () => {
  it('主流程不再在主线程直接调用 mailparser', () => {
    const root = path.resolve(__dirname, '../..')
    const handlers = readFileSync(path.join(root, 'src/main/ipc/registerHandlers.ts'), 'utf8')
    const emlFile = readFileSync(path.join(root, 'src/main/emlFile.ts'), 'utf8')
    for (const source of [handlers, emlFile]) {
      expect(source).toContain('runParseInWorker')
      expect(source).not.toContain('runParseTask')
      expect(source).not.toContain('simpleParser')
    }
  })

  it('使用受资源限制的 worker 解析并转为 Buffer 结果后终止', async () => {
    const workers: FakeWorker[] = []
    const promise = runParseInWorker(Buffer.from('Subject: 报价\r\n\r\n正文'), { maxDepth: 3 }, {
      createWorker: (scriptPath, options) => {
        const worker = new FakeWorker(scriptPath, options)
        workers.push(worker)
        return worker
      },
      workerScript: 'fake-parse-worker.cjs',
    })
    expect(workers).toHaveLength(1)
    expect(workers[0].options.resourceLimits).toEqual({
      maxOldGenerationSizeMb: PARSE_WORKER_MAX_OLD_GEN_MB,
      maxYoungGenerationSizeMb: PARSE_WORKER_MAX_YOUNG_GEN_MB,
      stackSizeMb: PARSE_WORKER_STACK_MB,
    })
    expect(workers[0].posted[0]).toMatchObject({ id: 1, options: { maxDepth: 3 } })
    workers[0].emit('message', { id: 1, ok: true, result: baseResult })
    const result = await promise
    expect(result.subject).toBe('报价')
    expect(Buffer.isBuffer(result.attachments[0].content)).toBe(true)
    expect(result.attachments[0].content.toString('utf8')).toBe('\u0001\u0002\u0003')
    expect(workers[0].terminated).toBe(true)
  })

  it('解析超时后终止 worker 并拒绝', async () => {
    let worker!: FakeWorker
    const promise = runParseInWorker(
      'Subject: timeout',
      {},
      {
        timeoutMs: 10,
        workerScript: 'fake-parse-worker.cjs',
        createWorker: (scriptPath, options) => {
          worker = new FakeWorker(scriptPath, options)
          return worker
        },
      },
    )
    await expect(promise).rejects.toThrow('邮件解析超时')
    expect(PARSE_WORKER_TIMEOUT_MS).toBe(20_000)
    expect(worker.terminated).toBe(true)
  })

  it('worker 抛错或异常退出时不回退主线程解析', async () => {
    let errorWorker!: FakeWorker
    const errorPromise = runParseInWorker(
      'Subject: error',
      {},
      {
        workerScript: 'fake-parse-worker.cjs',
        createWorker: (scriptPath, options) => {
          errorWorker = new FakeWorker(scriptPath, options)
          return errorWorker
        },
      },
    )
    errorWorker.emit('error', new Error('worker OOM'))
    await expect(errorPromise).rejects.toThrow('worker OOM')
    expect(errorWorker.terminated).toBe(true)

    let exitWorker!: FakeWorker
    const exitPromise = runParseInWorker(
      'Subject: exit',
      {},
      {
        workerScript: 'fake-parse-worker.cjs',
        createWorker: (scriptPath, options) => {
          exitWorker = new FakeWorker(scriptPath, options)
          return exitWorker
        },
      },
    )
    exitWorker.emit('exit', 137)
    await expect(exitPromise).rejects.toThrow('异常退出（137）')
  })

  it('worker 脚本缺失时返回可读错误', async () => {
    await expect(
      runParseInWorker('Subject: missing', {}, { workerScript: path.join(__dirname, 'missing-parse-worker.cjs') }),
    ).rejects.toThrow('邮件解析 worker 脚本不存在')
  })
})
