import { defineConfig } from 'vitest/config'
import { fileURLToPath, URL } from 'node:url'
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src/renderer', import.meta.url)) } },
  // 限制并发，避免高核数机器创建过多测试进程。
  // Windows 上 Node 24.15.0 的 libuv TCP 路径存在栈溢出缺陷，会随机打断 Vitest worker（0xC0000409）；
  // 已通过 .nvmrc 固定到 24.24.0 并在 engines 中要求 Node >= 24.16.0，保留默认 fork 池的进程隔离。
  test: { environment: 'node', include: ['tests/**/*.test.ts'], maxWorkers: 4 },
})
