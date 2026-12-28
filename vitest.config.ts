import { defineConfig } from 'vitest/config'
import { fileURLToPath, URL } from 'node:url'
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src/renderer', import.meta.url)) } },
  // 限制并发 worker：Windows 高核数机器默认并行度过高时，Vitest 子进程曾出现原生崩溃（0xC0000409）。
  test: { environment: 'node', include: ['tests/**/*.test.ts'], maxWorkers: 4 },
})
