/**
 * 生产构建占位模块：通过 vite 生产 alias 替换 @/lib/mock-data，
 * 确保发布产物不包含任何演示邮件、联系人、会话或 AI 示例数据。
 */
export const accounts: never[] = []
export const labels: never[] = []
export const smartViews: never[] = []
export const emails: never[] = []
export const contacts: never[] = []
export const contactGroups: never[] = []
export const rules: never[] = []
export const todos: never[] = []
export const calendarEvents: never[] = []
export const reports: never[] = []
export const sessions: never[] = []
export const providers: never[] = []
export const taskRoutes: never[] = []
export const usageByDay: never[] = []
export const usageByTask: never[] = []
export const calendarMonth = {
  year: new Date().getFullYear(),
  month: new Date().getMonth() + 1,
  days: [] as Array<{ label: string; date: number }>,
}
export const quickCommands: never[] = []
export const references: never[] = []
