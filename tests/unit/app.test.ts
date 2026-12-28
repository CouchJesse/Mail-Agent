import { describe, it, expect } from 'vitest'
import { APP_NAME, DB_FILE_NAME } from '../../src/shared/app'

describe('app constants', () => {
  it('exposes stable app identity', () => {
    expect(APP_NAME).toBe('Mail Agent')
    expect(DB_FILE_NAME).toBe('mail.db')
  })
})
