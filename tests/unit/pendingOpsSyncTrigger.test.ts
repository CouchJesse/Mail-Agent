import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { PendingOpsSyncTrigger } from '../../src/main/services/sync/PendingOpsSyncTrigger'

describe('PendingOpsSyncTrigger', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('同一账号在防抖窗口内多次操作只回写一次', async () => {
    const run = vi.fn(async () => {})
    const trigger = new PendingOpsSyncTrigger({ run, debounceMs: 1000 })
    trigger.schedule('a1')
    trigger.schedule('a1')
    trigger.schedule('a1')
    expect(run).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1000)
    expect(run).toHaveBeenCalledTimes(1)
    expect(run).toHaveBeenCalledWith('a1')
  })

  it('不同账号各自触发，互不合并', async () => {
    const run = vi.fn(async () => {})
    const trigger = new PendingOpsSyncTrigger({ run, debounceMs: 500 })
    trigger.schedule('a1')
    trigger.schedule('a2')

    await vi.advanceTimersByTimeAsync(500)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('runNow 立即执行并取消待触发任务，不重复执行', async () => {
    const run = vi.fn(async () => {})
    const trigger = new PendingOpsSyncTrigger({ run, debounceMs: 10_000 })
    trigger.schedule('a1')
    await trigger.runNow('a1')

    expect(run).toHaveBeenCalledTimes(1)
    expect(trigger.hasPending('a1')).toBe(false)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('执行失败通过 onError 上报，且不影响后续调度', async () => {
    const onError = vi.fn()
    const run = vi.fn(async () => {
      throw new Error('boom')
    })
    const trigger = new PendingOpsSyncTrigger({ run, debounceMs: 100, onError })
    trigger.schedule('a1')
    await vi.advanceTimersByTimeAsync(100)
    expect(onError).toHaveBeenCalledWith('a1', expect.any(Error))

    trigger.schedule('a1')
    await vi.advanceTimersByTimeAsync(100)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('dispose 取消全部待触发任务', async () => {
    const run = vi.fn(async () => {})
    const trigger = new PendingOpsSyncTrigger({ run, debounceMs: 100 })
    trigger.schedule('a1')
    trigger.schedule('a2')
    trigger.dispose()

    await vi.advanceTimersByTimeAsync(100)
    expect(run).not.toHaveBeenCalled()
  })
})
