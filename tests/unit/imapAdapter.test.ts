import { describe, it, expect, vi } from 'vitest'
import { mapImapRole } from '../../src/main/adapters/imap/roleMap'
import { ImapAdapter, type ImapClientLike, type ImapFetchMessage, type RemoteMailbox } from '../../src/main/adapters/imap/ImapAdapter'

describe('mapImapRole', () => {
  it('uses special-use flags first', () => {
    expect(mapImapRole('Anything', '\\Sent')).toBe('sent')
    expect(mapImapRole('Custom', '\\Drafts')).toBe('drafts')
    expect(mapImapRole('Custom', '\\Trash')).toBe('trash')
    expect(mapImapRole('Custom', '\\Junk')).toBe('junk')
    expect(mapImapRole('Custom', '\\Archive')).toBe('archive')
    expect(mapImapRole('INBOX', undefined)).toBe('inbox')
  })

  it('falls back to common folder names in both languages', () => {
    expect(mapImapRole('已发送', undefined)).toBe('sent')
    expect(mapImapRole('Sent Messages', undefined)).toBe('sent')
    expect(mapImapRole('[Gmail]/Sent Mail', undefined)).toBe('sent')
    expect(mapImapRole('草稿箱', undefined)).toBe('drafts')
    expect(mapImapRole('已删除', undefined)).toBe('trash')
    expect(mapImapRole('垃圾邮件', undefined)).toBe('junk')
    expect(mapImapRole('归档', undefined)).toBe('archive')
    expect(mapImapRole('项目/报价', undefined)).toBe('custom')
  })
})

interface FakeClient extends ImapClientLike {
  openFolderCalls: string[]
  fetchCalls: Array<{ range: string; options?: { uid?: boolean } }>
  listeners: Record<string, Array<(...args: unknown[]) => void>>
}

function message(uid: number, overrides: Partial<ImapFetchMessage> = {}): ImapFetchMessage {
  return {
    uid,
    size: 1234,
    internalDate: new Date('2026-12-20T08:00:00Z'),
    flags: new Set(['\\Seen']),
    envelope: {
      messageId: `<m${uid}@example.com>`,
      inReplyTo: uid > 1 ? '<m1@example.com>' : undefined,
      subject: `测试邮件 ${uid}`,
      date: new Date('2026-12-20T07:00:00Z'),
      from: [{ name: '王敏', address: 'wang@example.com' }],
      to: [{ name: '我', address: 'me@example.com' }],
      cc: [],
    },
    bodyStructure: {
      childNodes: [
        { type: 'text/plain' },
        { type: 'application/pdf', disposition: 'attachment', dispositionParameters: { filename: '报价单.pdf' } },
      ],
    },
    ...overrides,
  }
}

function createFakeClient(messages: ImapFetchMessage[], mailboxes: RemoteMailbox[] = []): FakeClient {
  const client: FakeClient = {
    openFolderCalls: [],
    fetchCalls: [],
    listeners: {},
    connect: vi.fn().mockResolvedValue(undefined),
    logout: vi.fn().mockResolvedValue(undefined),
    list: vi.fn().mockResolvedValue(mailboxes),
    openFolder: vi.fn(async (path: string) => {
      client.openFolderCalls.push(path)
      return { uidValidity: 100, uidNext: 500, exists: 450 }
    }),
    fetch: vi.fn((range: string, _query: unknown, options?: { uid?: boolean }) => {
      client.fetchCalls.push({ range, options })
      return (async function* () { for (const m of messages) yield m })()
    }),
    fetchOne: vi.fn(async () => messages[0] ?? false),
    on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
      client.listeners[event] = [...(client.listeners[event] ?? []), cb]
    }),
    idle: vi.fn(async () => {
      for (const cb of client.listeners.exists ?? []) cb({ path: 'INBOX', count: 3 })
      for (const cb of client.listeners.expunge ?? []) cb({ path: 'INBOX', seq: 2 })
      for (const cb of client.listeners.flags ?? []) cb({ path: 'INBOX', seq: 1, flags: new Set(['\\Seen']) })
      return true
    }),
  }
  return client
}

const config = { host: 'imap.example.com', port: 993, security: 'ssl' as const, username: 'me@example.com', password: 'secret' }

describe('ImapAdapter', () => {
  it('maps remote mailboxes to folders with roles', async () => {
    const client = createFakeClient([], [
      { path: 'INBOX', name: 'INBOX', delimiter: '/', specialUse: '\\Inbox' },
      { path: 'Sent Messages', name: 'Sent Messages', delimiter: '/', specialUse: '\\Sent' },
      { path: '项目/报价', name: '报价', delimiter: '/', flags: ['\\HasNoChildren'] },
    ])
    const adapter = new ImapAdapter(config, () => client)
    const folders = await adapter.listFolders()
    expect(folders).toEqual([
      { path: 'INBOX', name: 'INBOX', role: 'inbox', delimiter: '/' },
      { path: 'Sent Messages', name: 'Sent Messages', role: 'sent', delimiter: '/' },
      { path: '项目/报价', name: '报价', role: 'custom', delimiter: '/' },
    ])
    expect(client.connect).toHaveBeenCalledOnce()
  })

  it('normalizes envelopes with flags, addresses and attachment names', async () => {
    const client = createFakeClient([message(1), message(2)])
    const adapter = new ImapAdapter(config, () => client)
    const envelopes = await adapter.fetchRecent('INBOX', 500)
    expect(client.openFolderCalls).toEqual(['INBOX'])
    expect(envelopes).toHaveLength(2)
    expect(envelopes[0]).toMatchObject({
      uid: 1,
      messageId: '<m1@example.com>',
      subject: '测试邮件 1',
      from: [{ name: '王敏', email: 'wang@example.com' }],
      to: [{ name: '我', email: 'me@example.com' }],
      size: 1234,
      flags: { seen: true, flagged: false, answered: false, draft: false, deleted: false, forwarded: false },
      attachmentNames: ['报价单.pdf'],
    })
    expect(envelopes[0].sentAt).toBe(Date.parse('2026-12-20T07:00:00Z'))
    expect(envelopes[1].inReplyTo).toBe('<m1@example.com>')
  })

  it('fetches incrementally by uid from last seen uid', async () => {
    const client = createFakeClient([message(10)])
    const adapter = new ImapAdapter(config, () => client)
    await adapter.fetchSinceUid('INBOX', 9)
    expect(client.fetchCalls[0]).toEqual({ range: '9:*', options: { uid: true } })
  })

  it('returns raw body and flags oversized messages', async () => {
    const raw = Buffer.from('Subject: hi\r\n\r\nbody')
    const client = createFakeClient([message(1, { source: raw })])
    const adapter = new ImapAdapter(config, () => client)
    const result = await adapter.fetchRawBody('INBOX', 1)
    expect(result.raw.equals(raw)).toBe(true)
    expect(result.oversized).toBe(false)

    const smallLimit = new ImapAdapter(config, () => client, 4)
    expect((await smallLimit.fetchRawBody('INBOX', 1)).oversized).toBe(true)
  })

  it('fetches full flags by UID for remote state reconciliation', async () => {
    const client = createFakeClient([
      message(1, { flags: new Set(['\\Seen', '\\Flagged', '\\Answered']) }),
      message(2, { flags: new Set(['\\Deleted']) }),
    ])
    const adapter = new ImapAdapter(config, () => client)

    const states = await adapter.fetchFlagStates('INBOX', [1, 2, 2])
    expect(states.get(1)).toMatchObject({ seen: true, flagged: true, answered: true, deleted: false })
    expect(states.get(2)).toMatchObject({ seen: false, flagged: false, deleted: true })
    expect(client.fetchCalls).toHaveLength(1)
    expect(client.fetchCalls[0]).toEqual({ range: '1,2', options: { uid: true } })
  })

  it('searches the destination folder by Message-ID and reports unsupported search as null', async () => {
    const client = createFakeClient([])
    const adapter = new ImapAdapter(config, () => client)
    expect(await adapter.searchMessageId('Archive', '<moved@example.com>')).toBeNull()

    const search = vi.fn(async () => [7, 9])
    client.search = search
    expect(await adapter.searchMessageId('Archive', '<moved@example.com>')).toEqual([7, 9])
    expect(search).toHaveBeenCalledWith(
      { header: { 'Message-ID': '<moved@example.com>' } },
      { uid: true },
    )
    expect(await adapter.searchMessageId('Archive', '<x@example.com>\r\nSEARCH ALL')).toEqual([])
    expect(search).toHaveBeenCalledTimes(1)
  })

  it('creates, renames and deletes remote folders through IMAP mailbox commands', async () => {
    const client = createFakeClient([])
    const mailboxCreate = vi.fn(async (path: string) => ({ path }))
    const mailboxRename = vi.fn(async (path: string, newPath: string) => ({ path, newPath }))
    const mailboxDelete = vi.fn(async (path: string) => ({ path }))
    client.mailboxCreate = mailboxCreate
    client.mailboxRename = mailboxRename
    client.mailboxDelete = mailboxDelete
    const adapter = new ImapAdapter(config, () => client)

    await adapter.createFolder('INBOX/项目')
    await adapter.renameFolder('INBOX/项目', 'INBOX/新项目')
    await adapter.deleteFolder('INBOX/新项目')
    expect(mailboxCreate).toHaveBeenCalledWith('INBOX/项目')
    expect(mailboxRename).toHaveBeenCalledWith('INBOX/项目', 'INBOX/新项目')
    expect(mailboxDelete).toHaveBeenCalledWith('INBOX/新项目')

    await expect(adapter.createFolder('INBOX/坏\r\n目录')).rejects.toThrow('目录路径无效')
    expect(mailboxCreate).toHaveBeenCalledTimes(1)

    const plain = createFakeClient([])
    await expect(new ImapAdapter(config, () => plain).createFolder('INBOX/子目录')).rejects.toThrow('不支持创建目录')
  })

  it('appends a raw message to a mailbox and returns the appended UID', async () => {
    const client = createFakeClient([])
    const append = vi.fn(async () => ({ uid: 42, uidValidity: 100n }))
    client.append = append
    const adapter = new ImapAdapter(config, () => client)
    const raw = Buffer.from('Subject: hi\r\n\r\nbody')
    const date = new Date('2026-12-28T07:00:00.000Z')

    expect(await adapter.appendMessage('Sent', raw, ['\\Seen'], date)).toEqual({ uid: 42, uidValidity: 100 })
    expect(append).toHaveBeenCalledWith('Sent', raw, ['\\Seen'], date)
    await expect(adapter.appendMessage('Sent', Buffer.alloc(0))).rejects.toThrow('追加的邮件内容为空')
    await expect(adapter.appendMessage('Sent\r\n', raw)).rejects.toThrow('目标目录路径无效')

    const plain = createFakeClient([])
    await expect(new ImapAdapter(config, () => plain).appendMessage('Sent', raw)).rejects.toThrow('不支持追加邮件')
  })

  it('maps idle events to incremental change callbacks', async () => {
    const client = createFakeClient([message(1)])
    const adapter = new ImapAdapter(config, () => client)
    const events: Array<{ type: string; count?: number }> = []
    await adapter.idle((event) => events.push({ type: event.type, count: 'count' in event ? event.count : undefined }))
    expect(events.map((e) => e.type)).toEqual(['exists', 'expunge', 'flags'])
    expect(events[0].count).toBe(3)
  })
})
