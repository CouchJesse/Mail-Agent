import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ImapAdapter } from '../../src/main/adapters/imap/ImapAdapter'
import { startFakeImapServer, type FakeImapServer } from '../support/fakeImapServer'

describe('ImapAdapter over local fake PREAUTH server', () => {
  let server: FakeImapServer

  beforeEach(async () => {
    server = await startFakeImapServer()
  })

  afterEach(async () => {
    await server.close()
  })

  it('通过真实 ImapFlow 客户端发现目录与特殊用途', async () => {
    const adapter = new ImapAdapter({
      host: '127.0.0.1',
      port: server.port,
      security: 'none',
      username: '',
      password: '',
      timeoutMs: 3000,
    })
    const folders = await adapter.listFolders()
    expect(folders).toEqual([
      { path: 'INBOX', name: 'INBOX', role: 'inbox', delimiter: '/' },
      { path: 'Sent', name: 'Sent', role: 'sent', delimiter: '/' },
      { path: 'Drafts', name: 'Drafts', role: 'drafts', delimiter: '/' },
      { path: 'Trash', name: 'Trash', role: 'trash', delimiter: '/' },
    ])
    await adapter.logout()
    expect(server.commands.some((line) => /^(\S+) LIST /.test(line))).toBe(true)
    expect(server.commands.some((line) => /^(\S+) LOGOUT$/.test(line))).toBe(true)
    expect(server.commands.some((line) => /\s(?:LOGIN|USER|PASS)\s/i.test(` ${line} `))).toBe(false)
  })
})
