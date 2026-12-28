import { describe, expect, it } from 'vitest'
import { normalizeComposePreferences, normalizeSignatures, normalizeTemplates } from '../../src/shared/composeLibrary'

describe('签名与模板设置规范化', () => {
  it('过滤非法签名条目并补齐默认字段', () => {
    expect(
      normalizeSignatures([
        { id: 's1', name: ' 工作签名 ', account: '', scene: '', content: '李强\n销售' },
        { id: '', name: '无 id' },
        { id: 's2', name: '' },
        'not-object',
      ]),
    ).toEqual([
      { id: 's1', name: '工作签名', account: '全部账号', scene: '新邮件 / 回复', content: '李强\n销售' },
    ])
    expect(normalizeSignatures({})).toEqual([])
  })

  it('模板保留正文并过滤非法条目', () => {
    expect(
      normalizeTemplates([
        { id: 't1', name: ' 报价模板 ', category: '', scope: '全部账号', subject: '报价', body: '您好\n请查收' },
        { id: 't2', name: '无正文时兼容旧数据' },
        { id: '', name: '无 id' },
        null,
      ]),
    ).toEqual([
      { id: 't1', name: '报价模板', category: '通用', scope: '全部账号', subject: '报价', body: '您好\n请查收' },
      { id: 't2', name: '无正文时兼容旧数据', category: '通用', scope: '全部账号', subject: '', body: '' },
    ])
    expect(normalizeTemplates('bad')).toEqual([])
  })

  it('写信偏好校验默认账号与引用原文开关', () => {
    expect(
      normalizeComposePreferences({
        defaultAccountId: '  account-1  ',
        quoteOriginal: false,
        afterSend: 'stay',
        attachmentLimitMb: 12.4,
        defaultBodyMode: 'plain',
      }),
    ).toEqual({
      defaultAccountId: 'account-1',
      quoteOriginal: false,
      afterSend: 'stay',
      attachmentLimitMb: 12,
      defaultBodyMode: 'plain',
    })
    expect(normalizeComposePreferences({ defaultAccountId: 42, quoteOriginal: 'false' })).toEqual({
      defaultAccountId: '',
      quoteOriginal: true,
      afterSend: 'list',
      attachmentLimitMb: 25,
      defaultBodyMode: 'html',
    })
    expect(normalizeComposePreferences(null)).toEqual({
      defaultAccountId: '',
      quoteOriginal: true,
      afterSend: 'list',
      attachmentLimitMb: 25,
      defaultBodyMode: 'html',
    })
    expect(normalizeComposePreferences({ attachmentLimitMb: 999 })).toMatchObject({ attachmentLimitMb: 25 })
    expect(normalizeComposePreferences({ attachmentLimitMb: -3 })).toMatchObject({ attachmentLimitMb: 1 })
    expect(normalizeComposePreferences({ defaultBodyMode: 'weird' })).toMatchObject({
      defaultBodyMode: 'html',
    })
  })
})
