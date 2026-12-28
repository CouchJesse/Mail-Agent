import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { PRODUCTION_CSP_META } from './src/shared/csp.ts'

// 仅生产构建注入严格 CSP；开发模式保留 Vite HMR 所需脚本
function injectProductionCsp(): Plugin {
  return {
    name: 'mail-agent:inject-production-csp',
    apply: 'build',
    transformIndexHtml() {
      return [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: PRODUCTION_CSP_META },
          injectTo: 'head-prepend',
        },
      ]
    },
  }
}

const rendererFile = (relativePath: string): string =>
  fileURLToPath(new URL(`./src/renderer/${relativePath}`, import.meta.url))

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
  const isMockBuild = mode === 'mock'
  const isProductionBuild = command === 'build' && !isMockBuild
  const rendererDir = fileURLToPath(new URL('./src/renderer', import.meta.url))
  return {
    base: './',
    plugins: [react(), tailwindcss(), injectProductionCsp()],
    resolve: {
      alias: [
        // 生产构建用空模块或仅含 Live 实现的入口替换演示数据与 mock 页面，防止 mock 内容进入发布包
        ...(isProductionBuild
          ? [
              { find: '@/lib/mock-data', replacement: rendererFile('lib/mock-data.empty.ts') },
              { find: '@/lib/composeMock', replacement: rendererFile('lib/composeMock.empty.ts') },
              { find: '@/lib/prototypeMock', replacement: rendererFile('lib/prototypeMock.empty.ts') },
              { find: '@/pages/ScreensPage', replacement: rendererFile('pages/ScreensPage.empty.tsx') },
              { find: '@/pages/AgentPage', replacement: rendererFile('prod/AgentPage.tsx') },
              { find: '@/pages/AggregationPage', replacement: rendererFile('prod/AggregationPage.tsx') },
              { find: '@/pages/CalendarPage', replacement: rendererFile('prod/CalendarPage.tsx') },
              { find: '@/pages/ContactsPage', replacement: rendererFile('prod/ContactsPage.tsx') },
              { find: '@/pages/ReportsPage', replacement: rendererFile('prod/ReportsPage.tsx') },
              { find: '@/components/rules/RulesManager', replacement: rendererFile('prod/RulesManager.tsx') },
            ]
          : []),
        { find: '@', replacement: rendererDir },
      ],
    },
    build: {
      outDir: 'dist',
      chunkSizeWarningLimit: 1500,
    },
  }
})
