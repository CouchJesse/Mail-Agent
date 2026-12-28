import { describe, it, expect } from 'vitest'
import Database from 'better-sqlite3'
import { runMigrations, type Migration } from '../../src/main/db/migrate'

const m1: Migration = { version: 1, name: 'init', up: (db) => db.exec('CREATE TABLE t (id TEXT PRIMARY KEY)') }

describe('runMigrations', () => {
  it('applies pending migrations and records them', () => {
    const db = new Database(':memory:')
    runMigrations(db, [m1])
    expect(db.prepare('SELECT version, name FROM schema_migrations').all()).toEqual([{ version: 1, name: 'init' }])
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='t'").get()).toBeTruthy()
  })

  it('is idempotent', () => {
    const db = new Database(':memory:')
    runMigrations(db, [m1])
    runMigrations(db, [m1])
    expect(db.prepare('SELECT COUNT(*) AS c FROM schema_migrations').get()).toEqual({ c: 1 })
  })

  it('rolls back a failed migration without recording it', () => {
    const db = new Database(':memory:')
    const bad: Migration = { version: 2, name: 'bad', up: (x) => { x.exec('CREATE TABLE u (id TEXT)'); throw new Error('boom') } }
    expect(() => runMigrations(db, [m1, bad])).toThrow('boom')
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='u'").get()).toBeUndefined()
    expect(db.prepare('SELECT COUNT(*) AS c FROM schema_migrations').get()).toEqual({ c: 1 })
  })
})
