import { lazy, type ComponentType } from 'react'

export interface LazyImportRetryOptions {
  retries?: number
  retryDelayMs?: number
  sleep?: (ms: number) => Promise<void>
}

// 开发服务器短暂重启或网络抖动时，动态模块导入可能一次性失败；重试一次可恢复，最终失败交给错误边界提示
export async function importWithRetry<T>(
  loader: () => Promise<T>,
  options: LazyImportRetryOptions = {}
): Promise<T> {
  const retries = options.retries ?? 1
  const retryDelayMs = options.retryDelayMs ?? 300
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))

  let lastError: unknown
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await loader()
    } catch (error) {
      lastError = error
      if (attempt < retries) await sleep(retryDelayMs * (attempt + 1))
    }
  }
  if (lastError instanceof Error) throw lastError
  throw new Error('页面模块加载失败')
}

export function lazyWithRetry<T extends ComponentType<Record<string, never>>>(
  loader: () => Promise<{ default: T }>,
  options?: LazyImportRetryOptions
) {
  return lazy(() => importWithRetry(loader, options))
}
