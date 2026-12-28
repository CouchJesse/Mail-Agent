import { createCaptureHooks } from './capture'
import { startDesktopApp } from './desktopApp'

// 仅开发/截图构建使用的独立入口，生产主入口 index.ts 不引用截图逻辑
startDesktopApp(createCaptureHooks())
