import Database from 'better-sqlite3'
import { simpleParser } from 'mailparser'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { createIpcHandlers, type ImapSyncClientLike } from '../../src/main/ipc/registerHandlers'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { VaultService } from '../../src/main/security/vault'
import type { RemoteFolder } from '../../src/main/adapters/imap/ImapAdapter'
import type { SmtpTransportLike } from '../../src/main/adapters/smtp/SmtpSender'

const now = new Date(2026, 11, 28, 17, 0, 0, 0).getTime()
const draftsFolder: RemoteFolder = { path: 'Drafts', name: '草稿箱', role: 'drafts', delimiter: '/' }
const sentFolder: RemoteFolder = { path: 'Sent', name: '已发送', role: 'sent', delimiter: '/' }

describe('服务器 Drafts 写入与去重', () => {
  let db: Database.Database
  let handlers: ReturnType<typeof createIpcHandlers>
  let appendCalls: Array<{ folder: string; raw: Buffer; flags?: string[] }>
  let purgeCalls: Array<{ uid: number; folderRemotePath: string }>
  let remoteByMessageId: Map<string, number[]>
  let nextUid: number
  let searchSupported: boolean
  let appendFail: Error | null
  let sentMessages: Array<Record<string, unknown>>

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(db, migrations)
    appendCalls = []
    purgeCalls = []
    remoteByMessageId = new Map()
    nextUid = 1
    searchSupported = true
    appendFail = null
    sentMessages = []
    const vault = new VaultService(db, {
      isAvailable: () => true,
      encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
      decrypt: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
    })
    const secretRef = vault.store('auth-code')
    db.prepare(
      `INSERT INTO accounts(
        id, type, email, display_name, imap_host, imap_port, imap_security, smtp_host, smtp_port, smtp_security,
        auth_type, username, secret_ref, status, created_at, updated_at
      ) VALUES ('a1','imap','me@example.com','我','imap.example.com',993,'ssl','smtp.example.com',465,'ssl',
        'password','me@example.com',?,'online',1,1)`,
    ).run(secretRef)
    db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f-drafts','a1','Drafts','草稿箱','drafts',1,1)").run()
    db.prepare("INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at) VALUES ('f-sent','a1','Sent','已发送','sent',2,2)").run()

    const createImapAdapter = (): ImapSyncClientLike => ({
      listFolders: async () => [draftsFolder, sentFolder],
      openFolder: async () => ({ uidValidity: 1, uidNext: nextUid, exists: 0 }),
      fetchRecent: async () => [],
      fetchSinceUid: async () => [],
      fetchRawBody: async () => ({ raw: Buffer.from(''), oversized: false }),
      appendMessage: async (folder, raw, flags) => {
        if (appendFail) throw appendFail
        appendCalls.push({ folder, raw, flags })
        const uid = nextUid++
        if (folder === 'Drafts') {
          const parsed = await simpleParser(raw)
          if (parsed.messageId) {
            remoteByMessageId.set(parsed.messageId, [...(remoteByMessageId.get(parsed.messageId) ?? []), uid])
          }
        }
        return { uid, uidValidity: 100 }
      },
      searchMessageId: async (_folder, messageId) => {
        if (!searchSupported) return null
        return [...(remoteByMessageId.get(messageId) ?? [])]
      },
      purgeMessage: async (target) => {
        purgeCalls.push({ uid: Number(target.uid), folderRemotePath: target.folderRemotePath ?? '' })
        for (const [messageId, uids] of remoteByMessageId) {
          remoteByMessageId.set(messageId, uids.filter((uid) => uid !== Number(target.uid)))
        }
      },
      logout: async () => undefined,
    })
    const smtp: SmtpTransportLike = {
      sendMail: async (message) => {
        sentMessages.push(message)
        return { messageId: '<remote-draft-send@example.com>' }
      },
      close: () => undefined,
    }
    handlers = createIpcHandlers(db, {
      vault,
      write: new MailWriteService(db),
      createImapAdapter,
      createSmtpTransport: () => smtp,
      flushTrigger: { schedule: () => undefined },
      now: () => now,
    })
  })

  afterEach(() => {
    db.close()
  })

  async function saveDraft(id?: string, subject = '服务器草稿', body = '草稿正文') {
    return await handlers['drafts:save']({
      ...(id ? { id } : {}),
      accountId: 'a1',
      draft: {
        subject,
        bodyText: body,
        bodyHtml: `<p>${body}</p>`,
        to: ['target@example.com'],
        cc: [],
      },
    })
  }

  it('保存草稿时追加服务器 Drafts；再次保存成功后清理旧副本', async () => {
    const first = await saveDraft()
    expect(first).toMatchObject({ ok: true, remoteSynced: true })
    if (!first.ok) return
    const draftId = first.draft.id
    const messageId = `<draft-${draftId}@mail-agent.local>`
    expect(appendCalls).toHaveLength(1)
    expect(appendCalls[0]).toMatchObject({ folder: 'Drafts', flags: ['\\Draft', '\\Seen'] })
    const firstRaw = await simpleParser(appendCalls[0].raw)
    expect(firstRaw.subject).toBe('服务器草稿')
    expect(firstRaw.messageId).toBe(messageId)
    expect(remoteByMessageId.get(messageId)).toEqual([1])

    const second = await saveDraft(draftId, '更新后的草稿', '更新正文')
    expect(second).toMatchObject({ ok: true, remoteSynced: true })
    expect(appendCalls).toHaveLength(2)
    expect(purgeCalls).toEqual([{ uid: 1, folderRemotePath: 'Drafts' }])
    expect(remoteByMessageId.get(messageId)).toEqual([2])
    const listed = await handlers['drafts:list']({})
    expect(listed.ok && listed.drafts).toHaveLength(1)
    expect(listed.ok && listed.drafts[0]).toMatchObject({ id: draftId, subject: '更新后的草稿' })
  })

  it('服务器同步失败时仍保存本地草稿并返回可读警告', async () => {
    searchSupported = false
    const res = await saveDraft()
    expect(res).toMatchObject({ ok: true, remoteSynced: false })
    if (!res.ok) return
    expect(res.remoteError).toContain('Message-ID')
    expect(appendCalls).toHaveLength(0)
    const listed = await handlers['drafts:list']({})
    expect(listed.ok && listed.drafts).toHaveLength(1)
  })

  it('删除草稿时清理服务器副本；清理失败时本地仍删除但返回警告状态', async () => {
    const first = await saveDraft()
    if (!first.ok) return
    const removed = await handlers['drafts:delete']({ id: first.draft.id })
    expect(removed).toMatchObject({ ok: true, deleted: true })
    expect(removed).not.toHaveProperty('remoteCleanupFailed')
    expect(purgeCalls).toEqual([{ uid: 1, folderRemotePath: 'Drafts' }])
    expect(remoteByMessageId.get(`<draft-${first.draft.id}@mail-agent.local>`)).toEqual([])

    const second = await saveDraft()
    if (!second.ok) return
    searchSupported = false
    const failed = await handlers['drafts:delete']({ id: second.draft.id })
    expect(failed).toMatchObject({ ok: true, deleted: true, remoteCleanupFailed: true })
    const listed = await handlers['drafts:list']({})
    expect(listed.ok && listed.drafts).toHaveLength(0)
  })

  it('草稿转为即时发送后终结来源草稿并清理服务器 Drafts 副本', async () => {
    const saved = await saveDraft(undefined, '待发送草稿', '待发送正文')
    if (!saved.ok) return
    const draftId = saved.draft.id
    const sent = await handlers['send:queue']({
      accountId: 'a1',
      draftId,
      draft: {
        subject: '待发送草稿',
        bodyText: '待发送正文',
        bodyHtml: '<p>待发送正文</p>',
        to: ['target@example.com'],
        cc: [],
      },
    })
    expect(sent).toMatchObject({ ok: true, state: 'sent' })
    expect(sentMessages).toHaveLength(1)
    expect(appendCalls.some((call) => call.folder === 'Sent')).toBe(true)
    expect(purgeCalls.some((call) => call.uid === 1 && call.folderRemotePath === 'Drafts')).toBe(true)
    expect(remoteByMessageId.get(`<draft-${draftId}@mail-agent.local>`)).toEqual([])
    const draftRow = db.prepare('SELECT state FROM outbox WHERE id = ?').get(draftId) as { state: string } | undefined
    expect(draftRow?.state).toBe('sent')
    const listed = await handlers['drafts:list']({})
    expect(listed.ok && listed.drafts).toHaveLength(0)
  })
})
