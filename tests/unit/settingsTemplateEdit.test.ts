import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = path.resolve(__dirname, '../..')

describe('模板编辑接线', () => {
  it('设置页编辑模板时复用原 ID 并通过 upsert 持久化', () => {
    const settings = readFileSync(path.join(root, 'src/renderer/pages/SettingsPage.tsx'), 'utf8')
    expect(settings).toContain('setTemplateEditingId(tpl.id)')
    expect(settings).toContain("templateEditingId ? '编辑模板' : '新建模板'")
    expect(settings).toContain('id: templateEditingId ?? `tpl-${Date.now()}`')
    expect(settings).toContain('upsertTemplate(templates, record)')
    expect(settings).toContain("templateEditingId ? '模板已更新' : '模板已保存'")

    const readme = readFileSync(path.join(root, 'README.md'), 'utf8')
    expect(readme).toContain('模板支持新建、编辑、删除与正文插入')
    expect(readme).not.toContain('模板支持新建、删除与正文插入但不支持编辑')
  })
})
