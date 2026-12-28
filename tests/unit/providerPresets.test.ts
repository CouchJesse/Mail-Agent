import { describe, it, expect } from 'vitest'
import { getPreset, PROVIDER_PRESETS } from '../../src/shared/providerPresets'

describe('provider presets', () => {
  it('contains the P0 preset providers', () => {
    const ids = PROVIDER_PRESETS.map((p) => p.id)
    for (const id of ['qq', '163', '126', 'gmail', 'outlook', 'exmail-tencent', 'exmail-netease', 'exmail-ali', 'custom']) expect(ids).toContain(id)
  })
  it('fills QQ servers and marks auth code requirement', () => {
    const qq = getPreset('qq')!
    expect(qq.imap).toEqual({ host: 'imap.qq.com', port: 993, security: 'ssl' })
    expect(qq.smtp).toEqual({ host: 'smtp.qq.com', port: 465, security: 'ssl' })
    expect(qq.requiresAuthCode).toBe(true)
  })
  it('builds default address from username for preset domain', () => {
    expect(getPreset('163')!.addressHint).toBe('{user}@163.com')
    expect(getPreset('unknown')).toBeUndefined()
  })
})
