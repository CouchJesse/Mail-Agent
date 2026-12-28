import { defineConfig } from 'vitest/config'
import { fileURLToPath, URL } from 'node:url'
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src/renderer', import.meta.url)) } },
  // Windows 上默认 fork 池在高并发时反复创建子进程，曾多次出现原生崩溃（0xC0000409）。
  // 改用 worker 线程池并限制并发，避免每次测试文件都启动新的进程；全量测试已重复通过。
  test: { environment: 'node', include: ['tests/**/*.test.ts'], pool: 'threads', maxWorkers: 4 },
})
