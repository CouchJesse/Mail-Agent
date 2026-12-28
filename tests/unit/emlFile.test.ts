import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { findEmlArgument, readEmlPayload } from '../../src/main/emlFile'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-agent-eml-'))
const emlPath = path.join(tmpDir, 'sample.eml')
const txtPath = path.join(tmpDir, 'note.txt')

const SAMPLE = [
  'From: 王敏 <wang@client.cn>',
  'To: me@example.com',
  'Subject: Hello EML',
  'Date: Wed, 24 Dec 2026 10:24:00 +0800',
  'MIME-Version: 1.0',
  'Content-Type: text/plain; charset=utf-8',
  '',
  '你好，这是 .eml 测试正文。',
  '',
].join('\r\n')

fs.writeFileSync(emlPath, SAMPLE, 'utf8')
fs.writeFileSync(txtPath, 'not a mail', 'utf8')

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

describe('findEmlArgument', () => {
  it('忽略开关参数、非 .eml 与不存在的路径', () => {
    expect(findEmlArgument(['Mail Agent.exe', '--flag', txtPath, path.join(tmpDir, 'missing.eml')])).toBeNull()
  })

  it('命中带引号的 .eml 路径并解析为绝对路径', () => {
    expect(findEmlArgument(['Mail Agent.exe', `"${emlPath}"`])).toBe(path.resolve(emlPath))
    expect(findEmlArgument(['C:\\other\\a.EML', emlPath])).toBe(path.resolve(emlPath))
  })
})

describe('readEmlPayload', () => {
  it('解析主题、收发件人、时间与正文', async () => {
    const payload = await readEmlPayload(emlPath)
    expect(payload.subject).toBe('Hello EML')
    expect(payload.from).toContain('wang@client.cn')
    expect(payload.to).toContain('me@example.com')
    expect(payload.dateText).toBe('2026-12-24 10:24')
    expect(payload.text).toContain('测试正文')
    expect(payload.html).toBe('')
    expect(payload.truncated).toBe(false)
  })

  it('目标不是文件时抛出可读错误', async () => {
    await expect(readEmlPayload(tmpDir)).rejects.toThrow('目标路径不是文件')
  })

  it('文件不存在时抛出错误', async () => {
    await expect(readEmlPayload(path.join(tmpDir, 'nope.eml'))).rejects.toThrow()
  })
})
