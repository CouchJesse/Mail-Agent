import { describe, it, expect, beforeEach } from 'vitest'
import Database from 'better-sqlite3'
import { runMigrations } from '../../src/main/db/migrate'
import { migration0001 } from '../../src/main/db/migrations/0001_init'
import { VaultService, VaultUnavailableError, type CryptoProvider } from '../../src/main/security/vault'

const fakeCrypto: CryptoProvider = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from('enc:' + plain, 'utf8'),
  decrypt: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
}
const unavailable: CryptoProvider = { isAvailable: () => false, encrypt: () => { throw new Error('x') }, decrypt: () => { throw new Error('x') } }

describe('VaultService', () => {
  let db: Database.Database
  beforeEach(() => { db = new Database(':memory:'); runMigrations(db, [migration0001]) })

  it('encrypts on disk and round-trips the secret', () => {
    const vault = new VaultService(db, fakeCrypto)
    const ref = vault.store('app-password-123')
    const row = db.prepare('SELECT cipher FROM secrets WHERE ref = ?').get(ref) as { cipher: string }
    expect(row.cipher).not.toContain('app-password-123')
    expect(vault.reveal(ref)).toBe('app-password-123')
  })

  it('refuses to store when OS encryption is unavailable', () => {
    const vault = new VaultService(db, unavailable)
    expect(() => vault.store('x')).toThrow(VaultUnavailableError)
  })

  it('deletes secrets', () => {
    const vault = new VaultService(db, fakeCrypto)
    const ref = vault.store('x')
    vault.remove(ref)
    expect(vault.reveal(ref)).toBeNull()
  })
})
