import { describe, it, expect } from 'vitest'
import {
  DEFAULT_MAIL_LAYOUT,
  MAIL_LAYOUT_MIN_PX,
  MAIL_LAYOUT_SETTING_KEY,
  MAIL_MIN_WINDOW_WIDTH,
  buildSearchRequest,
  buildBatchMoveTargets,
  clampMailLayout,
  deserializeMailLayout,
  emptyMailPage,
  hitReasonLabels,
  mailSortToIpc,
  matchesFolderKey,
  mergeMailPage,
  pruneChecked,
  selectVisibleMessages,
  serializeMailLayout,
  splitHighlight,
  toggleAllChecked,
  toggleChecked,
  toggleDensity,
  type MailLayout,
} from '../../src/renderer/lib/mailView'
import type { Account, Email } from '../../src/renderer/lib/mock-data'

function sumPercent(layout: MailLayout): number {
  return layout.sidebar + layout.list + layout.reading
}

function toPx(layout: MailLayout, width: number) {
  return {
    sidebar: (layout.sidebar / 100) * width,
    list: (layout.list / 100) * width,
    reading: (layout.reading / 100) * width,
  }
}

describe('mail layout constraints', () => {
  it('clamps pane widths at 1024x640 without horizontal overflow', () => {
    const width = MAIL_MIN_WINDOW_WIDTH
    const clamped = clampMailLayout({ sidebar: 55, list: 40, reading: 5 }, width)
    expect(sumPercent(clamped)).toBeCloseTo(100, 1)
    const px = toPx(clamped, width)
    expect(px.sidebar).toBeGreaterThanOrEqual(MAIL_LAYOUT_MIN_PX.sidebar - 0.2)
    expect(px.list).toBeGreaterThanOrEqual(MAIL_LAYOUT_MIN_PX.list - 0.2)
    expect(px.reading).toBeGreaterThanOrEqual(MAIL_LAYOUT_MIN_PX.reading - 0.2)
    expect(px.sidebar + px.list + px.reading).toBeLessThanOrEqual(width + 0.2)
    const totalMin =
      MAIL_LAYOUT_MIN_PX.sidebar + MAIL_LAYOUT_MIN_PX.list + MAIL_LAYOUT_MIN_PX.reading
    expect(totalMin).toBeLessThanOrEqual(width)
  })

  it('keeps the default 1440x900 layout within constraints', () => {
    const clamped = clampMailLayout(DEFAULT_MAIL_LAYOUT, 1440)
    const px = toPx(clamped, 1440)
    expect(px.sidebar).toBeGreaterThanOrEqual(MAIL_LAYOUT_MIN_PX.sidebar - 0.2)
    expect(px.list).toBeGreaterThanOrEqual(MAIL_LAYOUT_MIN_PX.list - 0.2)
    expect(px.reading).toBeGreaterThanOrEqual(MAIL_LAYOUT_MIN_PX.reading - 0.2)
    expect(sumPercent(clamped)).toBeCloseTo(100, 1)
  })

  it('falls back to default layout for malformed input when clamping', () => {
    const clamped = clampMailLayout({ sidebar: NaN, list: -5, reading: 0 }, 1440)
    expect(clamped).toEqual(clampMailLayout(DEFAULT_MAIL_LAYOUT, 1440))
  })

  it('serializes and deserializes layout round trip', () => {
    const layout: MailLayout = { sidebar: 18.5, list: 27.25, reading: 54.25 }
    expect(deserializeMailLayout(serializeMailLayout(layout))).toEqual(layout)
    expect(deserializeMailLayout(serializeMailLayout(DEFAULT_MAIL_LAYOUT))).toEqual(
      DEFAULT_MAIL_LAYOUT
    )
  })

  it('falls back to default layout for invalid payloads', () => {
    const invalidPayloads: unknown[] = [
      null,
      undefined,
      '',
      'not-json',
      '{}',
      { sidebar: 'x', list: 25, reading: 75 },
      { sidebar: -10, list: 40, reading: 70 },
      { sidebar: 0, list: 40, reading: 60 },
      { sidebar: 10, list: 10, reading: 10 },
      { sidebar: 20, list: 30 },
      { sidebar: Infinity, list: 40, reading: 60 },
    ]
    for (const raw of invalidPayloads) {
      expect(deserializeMailLayout(raw)).toEqual(DEFAULT_MAIL_LAYOUT)
    }
  })

  it('normalizes slightly-off percentages to sum to 100', () => {
    const normalized = deserializeMailLayout('{"sidebar":16,"list":24,"reading":59}')
    expect(sumPercent(normalized)).toBeCloseTo(100, 5)
    expect(normalized.sidebar).toBeCloseTo(16.16, 1)
    expect(normalized.list).toBeCloseTo(24.24, 1)
  })

  it('uses a stable settings key for persisted layout', () => {
    expect(MAIL_LAYOUT_SETTING_KEY).toBe('ui.mailLayout')
  })
})

describe('batch move targets', () => {
  const makeAccount = (id: string, name: string): Account => ({
    id,
    name,
    email: `${id}@example.com`,
    color: 'bg-chart-1',
    status: 'online',
    protocol: 'IMAP/SMTP',
    unread: 0,
    folders: [
      { id: `${id}-inbox`, name: '收件箱', role: 'inbox' },
      { id: `${id}-archive`, name: '归档', role: 'archive' },
      { id: `${id}-bills`, name: '账单', role: 'custom' },
    ],
  })

  it('keeps same-named folders from different accounts separate and filters to selected accounts', () => {
    const accounts = [makeAccount('a1', '账号甲'), makeAccount('a2', '账号乙')]
    const emails = [
      { id: 'm1', accountId: 'a1' } as Email,
      { id: 'm2', accountId: 'a2' } as Email,
    ]
    const both = buildBatchMoveTargets(accounts, emails, ['m1', 'm2'])
    expect(both.map((target) => `${target.accountId}:${target.id}`)).toEqual([
      'a1:a1-archive',
      'a1:a1-bills',
      'a2:a2-archive',
      'a2:a2-bills',
    ])
    const onlyFirst = buildBatchMoveTargets(accounts, emails, ['m1'])
    expect(onlyFirst.map((target) => target.accountId)).toEqual(['a1', 'a1'])
    expect(onlyFirst[0]).toMatchObject({
      id: 'a1-archive',
      name: '归档',
      accountId: 'a1',
      accountName: '账号甲',
    })
  })
})

function mail(id: string): Email {
  return {
    id,
    accountId: 'work',
    folderId: 'inbox',
    threadId: id,
    from: { name: '测试', email: 'test@example.com' },
    to: '我',
    subject: `主题 ${id}`,
    snippet: '摘要',
    body: ['正文'],
    time: '10:00',
    timeFull: '2026-12-22 10:00',
    unread: false,
    starred: false,
    important: 'medium',
    labels: [],
    attachments: [],
    threadCount: 1,
  }
}

describe('mail list pagination and selection', () => {
  it('merges pages with dedupe and advances the cursor', () => {
    const first = mergeMailPage(emptyMailPage(), {
      items: [mail('m1'), mail('m2')],
      nextCursor: '2',
      total: 5,
    })
    expect(first.items.map((e) => e.id)).toEqual(['m1', 'm2'])
    expect(first.nextCursor).toBe('2')
    expect(first.total).toBe(5)

    const second = mergeMailPage(first, {
      items: [mail('m2'), mail('m3')],
      nextCursor: null,
      total: 5,
    })
    expect(second.items.map((e) => e.id)).toEqual(['m1', 'm2', 'm3'])
    expect(second.nextCursor).toBeNull()
    expect(second.total).toBe(5)
  })

  it('toggles single and all checked ids without losing hidden selections', () => {
    expect(toggleChecked([], 'a')).toEqual(['a'])
    expect(toggleChecked(['a'], 'a')).toEqual([])
    expect(toggleAllChecked([], ['a', 'b'])).toEqual(['a', 'b'])
    expect(toggleAllChecked(['a', 'b'], ['a', 'b'])).toEqual([])
    expect(toggleAllChecked(['hidden', 'a'], ['a', 'b'])).toEqual(['hidden', 'a', 'b'])
    expect(pruneChecked(['hidden', 'a'], ['a', 'b'])).toEqual(['a'])
  })

  it('toggles list density and maps sort keys to ipc payload', () => {
    expect(toggleDensity('comfortable')).toBe('compact')
    expect(toggleDensity('compact')).toBe('comfortable')
    expect(mailSortToIpc({ key: 'sender', order: 'asc' })).toEqual({
      sort: 'sender',
      order: 'asc',
    })
  })
})

describe('search highlight and filters', () => {
  it('splits text into highlight segments case-insensitively', () => {
    const segments = splitHighlight('12月报价确认：报价单', '报价')
    expect(segments.filter((s) => s.match).map((s) => s.text)).toEqual(['报价', '报价'])
    expect(segments.map((s) => s.text).join('')).toBe('12月报价确认：报价单')
    expect(splitHighlight('Hello World', 'world')).toEqual([
      { text: 'Hello ', match: false },
      { text: 'World', match: true },
    ])
    expect(splitHighlight('无匹配', 'xyz')).toEqual([{ text: '无匹配', match: false }])
    expect(splitHighlight('任意', '')).toEqual([{ text: '任意', match: false }])
  })

  it('maps matched fields to hit reason labels', () => {
    expect(hitReasonLabels(['subject', 'attachment_names'])).toEqual(['主题', '附件名'])
    expect(hitReasonLabels(['body_text', 'subject', 'body_text'])).toEqual(['正文', '主题'])
  })

  it('builds search request with account, folder, time, attachment and unread filters', () => {
    const now = Date.UTC(2026, 11, 22)
    const request = buildSearchRequest(
      {
        query: ' 报价 ',
        semantic: false,
        accountFilter: 'work',
        folderFilter: 'inbox',
        labelFilter: '客户-王敏',
        timeFilter: '7d',
        attachmentOnly: true,
        unreadOnly: true,
        starredOnly: false,
      },
      now
    )
    expect(request).toMatchObject({
      query: '报价',
      mode: 'keyword',
      accountId: 'work',
      folderId: 'inbox',
      label: '客户-王敏',
      from: now - 7 * 24 * 60 * 60 * 1000,
      attachmentOnly: true,
      unreadOnly: true,
      limit: 50,
    })
    expect(request.starredOnly).toBeUndefined()
    const open = buildSearchRequest({ query: '', timeFilter: 'all' }, now)
    expect(open).toMatchObject({ query: '', mode: 'keyword', limit: 50 })
    expect(open.accountId).toBeUndefined()
    expect(open.from).toBeUndefined()
    expect(buildSearchRequest({ query: '报价', semantic: true }, now).mode).toBe('semantic')
  })
})

describe('删除后的跨目录视图', () => {
  function makeEmail(over: Partial<Email>): Email {
    return {
      id: 'm1',
      accountId: 'a1',
      folderId: 'inbox',
      threadId: 't1',
      from: { name: '王敏', email: 'wang@client.cn' },
      to: '我',
      subject: '报价确认',
      snippet: '',
      body: [],
      time: '10:00',
      timeFull: '2026-12-24 10:00',
      unread: false,
      starred: false,
      important: 'medium',
      labels: [],
      attachments: [],
      threadCount: 1,
      ...over,
    }
  }

  const emails: Email[] = [
    makeEmail({ id: 'm1', folderId: 'inbox', unread: true, labels: [{ name: '账单', source: '规则' }] }),
    makeEmail({ id: 'm2', folderId: 'deleted', unread: true, labels: [{ name: '账单', source: '规则' }] }),
  ]

  it('已删除邮件不再出现在标签视图与智能视图', () => {
    expect(
      selectVisibleMessages(emails, { folderKey: 'label:账单' }, { key: 'time', order: 'desc' }).map((e) => e.id),
    ).toEqual(['m1'])
    expect(
      selectVisibleMessages(emails, { folderKey: 'smart:unread' }, { key: 'time', order: 'desc' }).map((e) => e.id),
    ).toEqual(['m1'])
  })

  it('已删除目录本身仍按目录展示邮件', () => {
    expect(matchesFolderKey(emails[1], 'folder:a1:deleted')).toBe(true)
    expect(matchesFolderKey(emails[1], 'folder:a1:inbox')).toBe(false)
  })
})
