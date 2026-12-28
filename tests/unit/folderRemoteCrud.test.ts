import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { createIpcHandlers, type ImapSyncClientLike } from '../../src/main/ipc/registerHandlers'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { VaultService } from '../../src/main/security/vault'
import type { RemoteFolder } from '../../src/main/adapters/imap/ImapAdapter'

const inbox: RemoteFolder = { path: 'INBOX', name: '收件箱', role: 'inbox', delimiter: '/' }

describe('自定义目录远端 CRUD', () => {
  let db: Database.Database
  let handlers: ReturnType<typeof createIpcHandlers>
  let accountId: string
  let remoteFolders: RemoteFolder[]
  let createCalls: string[]
  let renameCalls: Array<[string, string]>
  let deleteCalls: string[]
  let logoutCount: number
  let failRemoteDelete: Error | null

  beforeEach(async () => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(db, migrations)
    remoteFolders = [inbox]
    createCalls = []
    renameCalls = []
    deleteCalls = []
    logoutCount = 0
    failRemoteDelete = null
    const vault = new VaultService(db, {
      isAvailable: () => true,
      encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
      decrypt: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
    })
    const createImapAdapter = (): ImapSyncClientLike => ({
      listFolders: async () => remoteFolders,
      openFolder: async () => ({ uidValidity: 1, uidNext: 1, exists: 0 }),
      fetchRecent: async () => [],
      fetchSinceUid: async () => [],
      fetchRawBody: async () => ({ raw: Buffer.from(''), oversized: false }),
      createFolder: async (path) => {
        createCalls.push(path)
        if (remoteFolders.some((folder) => folder.path === path)) throw new Error('目录已存在')
        remoteFolders.push({ path, name: path.split('/').pop() ?? path, role: 'custom', delimiter: '/' })
      },
      renameFolder: async (path, newPath) => {
        renameCalls.push([path, newPath])
        const prefix = `${path}/`
        remoteFolders = remoteFolders.map((folder) =>
          folder.path === path
            ? { ...folder, path: newPath, name: newPath.split('/').pop() ?? newPath }
            : folder.path.startsWith(prefix)
              ? { ...folder, path: newPath + folder.path.slice(path.length) }
              : folder,
        )
      },
      deleteFolder: async (path) => {
        if (failRemoteDelete) throw failRemoteDelete
        deleteCalls.push(path)
        remoteFolders = remoteFolders.filter((folder) => folder.path !== path)
      },
      logout: async () => {
        logoutCount += 1
      },
    })
    handlers = createIpcHandlers(db, {
      vault,
      write: new MailWriteService(db),
      createImapAdapter,
      flushTrigger: { schedule: () => {} },
    })
    const saved = await handlers['accounts:save']({
      type: 'imap',
      email: 'folders@example.com',
      providerPreset: 'custom',
      imap: { host: 'imap.example.com', port: 993, security: 'ssl' },
      smtp: { host: 'smtp.example.com', port: 465, security: 'ssl' },
      authType: 'password',
      username: 'folders@example.com',
      password: 'auth-code',
    })
    expect(saved.ok).toBe(true)
    if (!saved.ok) throw new Error('账号保存失败')
    accountId = saved.account.id
    addFolder('f-inbox', 'INBOX', '收件箱', 'inbox', null, null)
  })

  afterEach(() => {
    db.close()
  })

  function addFolder(
    id: string,
    remotePath: string | null,
    name: string,
    role: string,
    parentId: string | null,
    delimiter: string | null = '/',
  ): void {
    db.prepare(
      `INSERT INTO folders(id, account_id, remote_path, name, role, parent_id, delimiter, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1)`,
    ).run(id, accountId, remotePath, name, role, parentId, delimiter)
  }

  function addMessage(id: string, folderId: string): void {
    db.prepare(
      "INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES (?, ?, ?, 1, 1)",
    ).run(`t-${id}`, accountId, `主题 ${id}`)
    db.prepare(
      "INSERT INTO messages(id, account_id, folder_id, thread_id, subject, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, 1)",
    ).run(id, accountId, folderId, `t-${id}`, `主题 ${id}`)
  }

  function folder(id: string) {
    return db
      .prepare('SELECT id, remote_path, name, parent_id, delimiter FROM folders WHERE id = ?')
      .get(id) as
      | { id: string; remote_path: string | null; name: string; parent_id: string | null; delimiter: string | null }
      | undefined
  }

  it('在已同步目录下创建子目录时先创建远端目录，并写入真实远端路径', async () => {
    const created = await handlers['mail:folderAction']({
      action: 'create',
      accountId,
      parentFolderId: 'f-inbox',
      name: '  项目  ',
    })
    expect(created.ok).toBe(true)
    if (!created.ok) return
    expect(created.folder).toMatchObject({ name: '项目', parentId: 'f-inbox' })
    expect(createCalls).toEqual(['INBOX/项目'])
    expect(folder(created.folder!.id)).toMatchObject({
      remote_path: 'INBOX/项目',
      delimiter: '/',
      parent_id: 'f-inbox',
    })

    const child = await handlers['mail:folderAction']({
      action: 'create',
      accountId,
      parentFolderId: created.folder!.id,
      name: '子目录',
    })
    expect(child.ok).toBe(true)
    if (!child.ok) return
    expect(createCalls).toEqual(['INBOX/项目', 'INBOX/项目/子目录'])
    expect(folder(child.folder!.id)).toMatchObject({ remote_path: 'INBOX/项目/子目录' })

    const invalid = await handlers['mail:folderAction']({
      action: 'create',
      accountId,
      parentFolderId: created.folder!.id,
      name: '非法/目录',
    })
    expect(invalid).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
    expect(createCalls).toHaveLength(2)

    // 旧的本地-only 自定义目录仍可创建本地子目录，不伪装成远端操作。
    addFolder('f-legacy', null, '旧本地目录', 'custom', 'f-inbox')
    const legacy = await handlers['mail:folderAction']({
      action: 'create',
      accountId,
      parentFolderId: 'f-legacy',
      name: '本地子目录',
    })
    expect(legacy.ok).toBe(true)
    if (legacy.ok) expect(folder(legacy.folder!.id)?.remote_path).toBeNull()
    expect(createCalls).toHaveLength(2)
    expect(logoutCount).toBe(2)
  })

  it('重命名远端目录并同步更新后代远端路径，拒绝分隔符和系统目录', async () => {
    addFolder('f-root', 'INBOX/项目', '项目', 'custom', 'f-inbox')
    addFolder('f-child', 'INBOX/项目/子目录', '子目录', 'custom', 'f-root')
    addFolder('f-grandchild', 'INBOX/项目/子目录/深层', '深层', 'custom', null)
    remoteFolders.push(
      { path: 'INBOX/项目', name: '项目', role: 'custom', delimiter: '/' },
      { path: 'INBOX/项目/子目录', name: '子目录', role: 'custom', delimiter: '/' },
      { path: 'INBOX/项目/子目录/深层', name: '深层', role: 'custom', delimiter: '/' },
    )

    const renamed = await handlers['mail:folderAction']({
      action: 'rename',
      folderId: 'f-root',
      name: '新项目',
    })
    expect(renamed.ok).toBe(true)
    expect(renameCalls).toEqual([['INBOX/项目', 'INBOX/新项目']])
    expect(folder('f-root')).toMatchObject({ name: '新项目', remote_path: 'INBOX/新项目' })
    expect(folder('f-child')?.remote_path).toBe('INBOX/新项目/子目录')
    expect(folder('f-grandchild')?.remote_path).toBe('INBOX/新项目/子目录/深层')

    expect(
      await handlers['mail:folderAction']({ action: 'rename', folderId: 'f-root', name: '坏/名字' }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
    expect(
      await handlers['mail:folderAction']({ action: 'rename', folderId: 'f-inbox', name: '非法' }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
    expect(renameCalls).toHaveLength(1)
    expect(logoutCount).toBe(1)
  })

  it('删除远端目录树时由深到浅删除远端，并清除本地镜像与邮件', async () => {
    addFolder('f-root', 'INBOX/项目', '项目', 'custom', 'f-inbox')
    addFolder('f-child', 'INBOX/项目/子目录', '子目录', 'custom', null)
    addFolder('f-localchild', null, '本地子目录', 'custom', 'f-root')
    remoteFolders.push(
      { path: 'INBOX/项目', name: '项目', role: 'custom', delimiter: '/' },
      { path: 'INBOX/项目/子目录', name: '子目录', role: 'custom', delimiter: '/' },
      { path: 'INBOX/项目/子目录/未下载', name: '未下载', role: 'custom', delimiter: '/' },
    )
    addMessage('m-root', 'f-root')
    addMessage('m-child', 'f-child')
    addMessage('m-local', 'f-localchild')

    const deleted = await handlers['mail:folderAction']({ action: 'delete', folderId: 'f-root' })
    expect(deleted).toMatchObject({ ok: true, mode: 'purge', affectedMessages: 3 })
    expect(deleteCalls).toEqual([
      'INBOX/项目/子目录/未下载',
      'INBOX/项目/子目录',
      'INBOX/项目',
    ])
    expect(folder('f-root')).toBeUndefined()
    expect(folder('f-child')).toBeUndefined()
    expect(folder('f-localchild')).toBeUndefined()
    expect((db.prepare('SELECT COUNT(*) AS c FROM messages').get() as { c: number }).c).toBe(0)
    const threads = db.prepare('SELECT message_count FROM message_threads').all() as Array<{ message_count: number }>
    expect(threads.every((row) => row.message_count === 0)).toBe(true)
    expect(logoutCount).toBe(1)
  })

  it('远端删除失败时不清理本地目录和邮件', async () => {
    addFolder('f-root', 'INBOX/项目', '项目', 'custom', 'f-inbox')
    remoteFolders.push({ path: 'INBOX/项目', name: '项目', role: 'custom', delimiter: '/' })
    addMessage('m-root', 'f-root')
    failRemoteDelete = new Error('DELETE failed')

    const deleted = await handlers['mail:folderAction']({ action: 'delete', folderId: 'f-root' })
    expect(deleted.ok).toBe(false)
    expect(folder('f-root')).toBeDefined()
    expect((db.prepare("SELECT COUNT(*) AS c FROM messages WHERE folder_id = 'f-root'").get() as { c: number }).c).toBe(1)
    expect(logoutCount).toBe(1)
  })
})
