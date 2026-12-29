import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = process.cwd()

describe('PRD 第 13 章验收矩阵', () => {
  it('逐项映射全部 AC，无遗漏、重复或多余编号', () => {
    const prd = fs.readFileSync(path.join(root, 'doc', 'product', 'product_prd.md'), 'utf8')
    const matrix = fs.readFileSync(
      path.join(root, 'doc', 'development', 'dev_acceptance-matrix-20261229.md'),
      'utf8',
    )
    const prdIds = Array.from(prd.matchAll(/^\| (AC-\d+\.\d+) \|/gm), (match) => match[1])
    const matrixIds = Array.from(matrix.matchAll(/^\| (AC-\d+\.\d+) /gm), (match) => match[1])
    expect(prdIds.length).toBe(64)
    expect(matrixIds).toHaveLength(prdIds.length)
    expect(new Set(matrixIds).size).toBe(matrixIds.length)
    expect([...matrixIds].sort()).toEqual([...prdIds].sort())
  })
})
