import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'

export interface CryptoProvider {
  isAvailable(): boolean
  encrypt(plain: string): Buffer
  decrypt(cipher: Buffer): string
}

export class VaultUnavailableError extends Error {
  constructor() { super('系统凭据保护不可用，已拒绝保存凭据') }
}

export class VaultService {
  constructor(private readonly db: Database.Database, private readonly crypto: CryptoProvider) {}

  store(plain: string): string {
    if (!this.crypto.isAvailable()) throw new VaultUnavailableError()
    const ref = randomUUID()
    const cipher = this.crypto.encrypt(plain).toString('base64')
    this.db.prepare('INSERT INTO secrets(ref, cipher, updated_at) VALUES (?, ?, ?)').run(ref, cipher, Date.now())
    return ref
  }

  reveal(ref: string): string | null {
    const row = this.db.prepare('SELECT cipher FROM secrets WHERE ref = ?').get(ref) as { cipher: string } | undefined
    if (!row) return null
    return this.crypto.decrypt(Buffer.from(row.cipher, 'base64'))
  }

  remove(ref: string): void {
    this.db.prepare('DELETE FROM secrets WHERE ref = ?').run(ref)
  }

  replace(ref: string, plain: string): void {
    if (!this.crypto.isAvailable()) throw new VaultUnavailableError()
    const cipher = this.crypto.encrypt(plain).toString('base64')
    this.db.prepare('UPDATE secrets SET cipher = ?, updated_at = ? WHERE ref = ?').run(cipher, Date.now(), ref)
  }
}
