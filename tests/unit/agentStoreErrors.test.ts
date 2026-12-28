import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = path.resolve(__dirname, '../..')

function read(relativePath: string): string {
  return readFileSync(path.join(root, relativePath), 'utf8')
}

describe('Agent 前端错误处理', () => {
  it('发送期间阻止重复提交，清空全会话失败时不再提示成功', () => {
    const store = read('src/renderer/stores/agentStore.ts')
    const page = read('src/renderer/components/agent/AgentPageLive.tsx')
    expect(store).toContain('if (!trimmed || get().noAi || get().sending) return false')
    expect(store).toContain('clearSessions: () => Promise<number | null>')
    expect(store).toContain("error: res.message ?? '清空会话失败'")
    expect(page).toContain('if (count === null)')
    expect(page).toContain("toast.error(useAgentStore.getState().error ?? '清空会话失败')")
  })
})
