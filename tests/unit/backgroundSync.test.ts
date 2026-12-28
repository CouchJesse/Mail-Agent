import { describe, expect, it, vi } from 'vitest'
import { BackgroundSyncScheduler } from '../../src/main/services/sync/BackgroundSyncScheduler'

function createDeferred(): { promise: Promise<void>; resolve: () => void } {
  let release: () => void = () => {}
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, resolve: () => release() }
}

describe('BackgroundSyncScheduler', () => {
  it('按账号顺序收信，并只为新增邮件的账号通知', async () => {
    const notify = vi.fn()
    const syncOrder: string[] = []
    const scheduler = new BackgroundSyncScheduler({
      listEnabledAccountIds: () => ['a1', 'a2', 'a3'],
      syncAccount: async (accountId) => {
        syncOrder.push(accountId)
        if (accountId === 'a2') throw new Error('offline')
        return { status: 'ok', added: accountId === 'a1' ? 2 : 0 }
      },
      onNewMail: (accountId, result) => notify({ accountId, added: result.added }),
      onError: () => {},
    })

    expect(await scheduler.tickSync()).toBe(2)
    expect(syncOrder).toEqual(['a1', 'a2', 'a3'])
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledWith({ accountId: 'a1', added: 2 })
    scheduler.stop()
  })

  it('待回写重试只处理到期账号，并在单飞期间跳过重叠 tick', async () => {
    const gate = createDeferred()
    const flushPendingOps = vi.fn(async () => {
      await gate.promise
    })
    const scheduler = new BackgroundSyncScheduler({
      listEnabledAccountIds: () => [],
      syncAccount: async () => ({ status: 'ok', added: 0 }),
      listPendingOpsAccountIds: () => ['a1'],
      flushPendingOps,
      onError: () => {},
    })

    const first = scheduler.tickPendingOps()
    await Promise.resolve()
    expect(flushPendingOps).toHaveBeenCalledOnce()
    expect(await scheduler.tickPendingOps()).toBe(0)
    gate.resolve()
    expect(await first).toBe(1)
    expect(flushPendingOps).toHaveBeenCalledWith('a1')
    scheduler.stop()
  })

  it('收信 tick 在正在执行时不会重叠', async () => {
    const gate = createDeferred()
    const syncAccount = vi.fn(async () => {
      await gate.promise
      return { status: 'ok', added: 0 }
    })
    const scheduler = new BackgroundSyncScheduler({
      listEnabledAccountIds: () => ['a1'],
      syncAccount,
    })
    const first = scheduler.tickSync()
    await Promise.resolve()
    expect(await scheduler.tickSync()).toBe(0)
    gate.resolve()
    expect(await first).toBe(1)
    expect(syncAccount).toHaveBeenCalledOnce()
    scheduler.stop()
  })
})
