import Database from 'better-sqlite3'
import { runMigrations } from './migrate'
import { migrations } from './migrations'

export function openDatabase(file: string): Database.Database {
  const db = new Database(file)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.pragma('busy_timeout = 5000')
  runMigrations(db, migrations)
  return db
}
