import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { openDatabase } from '../../src/main/db'
import { closeDatabase } from '../../src/main/db/lifecycle'

const tempDirs: string[] = []

function tempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-agent-db-'))
  tempDirs.push(dir)
  return path.join(dir, 'mail.db')
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('closeDatabase 优雅关闭', () => {
  it('关闭前执行 WAL TRUNCATE checkpoint，重复调用安全', () => {
    const db = openDatabase(tempDbPath())
    const pragmaSpy = vi.spyOn(db, 'pragma')
    closeDatabase(db)
    expect(pragmaSpy).toHaveBeenCalledWith('wal_checkpoint(TRUNCATE)')
    expect(db.open).toBe(false)
    expect(() => closeDatabase(db)).not.toThrow()
  })

  it('关闭后重新打开仍保留已提交数据', () => {
    const file = tempDbPath()
    const db = openDatabase(file)
    db.prepare("INSERT INTO app_settings(key, value_json) VALUES ('k', '\"v\"')").run()
    closeDatabase(db)
    expect(db.open).toBe(false)

    const reopened = openDatabase(file)
    expect(reopened.prepare("SELECT value_json FROM app_settings WHERE key = 'k'").get()).toEqual({ value_json: '"v"' })
    closeDatabase(reopened)
  })
})
