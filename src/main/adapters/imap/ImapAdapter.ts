import { ImapFlow } from 'imapflow'
import { mapImapRole, type FolderRole } from './roleMap'
import { buildImapSecurityOptions } from '../transportSecurity'
import type { MoveOutcome, RemoteOpTarget } from '../../services/sync/PendingOpsService'

export const MAX_RAW_MESSAGE_BYTES = 50 * 1024 * 1024

export interface ImapAdapterConfig {
  host: string
  port: number
  security: 'ssl' | 'starttls' | 'none'
  username: string
  password: string
  timeoutMs?: number
}

export interface RemoteMailbox {
  path: string
  name?: string
  delimiter?: string
  specialUse?: string | null
  flags?: string[] | Set<string>
}

export interface ImapEnvelope {
  messageId?: string
  inReplyTo?: string
  references?: string
  subject?: string
  date?: Date
  from?: ImapAddress | ImapAddress[]
  to?: ImapAddress | ImapAddress[]
  cc?: ImapAddress | ImapAddress[]
}

export interface ImapAddress { name?: string; address?: string }

export interface ImapBodyNode {
  type?: string
  disposition?: string
  dispositionParameters?: Record<string, string>
  parameters?: Record<string, string>
  childNodes?: ImapBodyNode[]
}

export interface ImapFetchMessage {
  uid?: number
  source?: Buffer
  envelope?: ImapEnvelope
  internalDate?: Date | string
  size?: number
  flags?: string[] | Set<string>
  bodyStructure?: ImapBodyNode
}

export interface ImapMoveResponse {
  uidValidity?: bigint | number
  uidMap?: Map<number, number>
}

export interface ImapClientLike {
  connect(): Promise<void>
  logout(): Promise<void>
  list(): Promise<RemoteMailbox[]>
  openFolder(path: string): Promise<{ uidValidity: number; uidNext: number; exists: number }>
  fetch(range: string, query: Record<string, unknown>, options?: { uid?: boolean }): AsyncIterable<ImapFetchMessage>
  fetchOne(range: string, query: Record<string, unknown>, options?: { uid?: boolean }): Promise<ImapFetchMessage | false>
  // 读取服务端目录状态（未读数等）；部分服务商或测试桩可能不提供
  status?(path: string, query: { messages?: boolean; unseen?: boolean }): Promise<{ messages?: number; unseen?: number }>
  // 云端写回：标记已读/未读
  messageFlagsAdd?(range: string, flags: string[], options?: { uid?: boolean }): Promise<unknown>
  messageFlagsRemove?(range: string, flags: string[], options?: { uid?: boolean }): Promise<unknown>
  // 云端写回：移动邮件（IMAP 的移动同时包含删除源目录副本）；返回 COPYUID 映射（服务端支持 UIDPLUS 时）
  messageMove?(range: string, destination: string, options?: { uid?: boolean }): Promise<ImapMoveResponse | false | void>
  // 按条件搜索 UID（用于服务端不支持 UIDPLUS 时反查移动后的新 UID）
  search?(query: Record<string, unknown>, options?: { uid?: boolean }): Promise<number[] | false>
  // 云端写回：永久删除（标记 \Deleted 并 expunge）
  messageDelete?(range: string, options?: { uid?: boolean }): Promise<unknown>
  // 云端目录管理（可选，供自定义目录远端 CRUD）
  mailboxCreate?(path: string): Promise<unknown>
  mailboxRename?(path: string, newPath: string): Promise<unknown>
  mailboxDelete?(path: string): Promise<unknown>
  // 云端追加原始邮件（写入已发送/草稿）
  append?(path: string, content: string | Buffer, flags?: string[], idate?: Date | string): Promise<{ uid?: number; uidValidity?: bigint | number } | false>
  on(event: string, listener: (...args: unknown[]) => void): void
  idle?(): Promise<boolean>
}

export interface RemoteFolder {
  path: string
  name: string
  role: FolderRole
  delimiter: string
}

export interface MailAddress { name: string; email: string }

export interface MessageFlags {
  seen: boolean
  flagged: boolean
  answered: boolean
  draft: boolean
  deleted: boolean
  forwarded: boolean
}

export interface RemoteEnvelope {
  uid: number
  messageId?: string
  inReplyTo?: string
  references?: string
  subject: string
  from: MailAddress[]
  to: MailAddress[]
  cc: MailAddress[]
  sentAt: number
  receivedAt: number
  size: number
  flags: MessageFlags
  attachmentNames: string[]
}

export type ImapChangeEvent =
  | { type: 'exists'; path: string; count: number }
  | { type: 'expunge'; path: string; seq: number }
  | { type: 'flags'; path: string; seq: number; flags: string[] }

const ENVELOPE_QUERY = { envelope: true, flags: true, internalDate: true, size: true, bodyStructure: true }

function toFlagSet(flags: string[] | Set<string> | undefined): Set<string> {
  if (!flags) return new Set()
  return flags instanceof Set ? flags : new Set(flags)
}

function normalizeFlags(flags: string[] | Set<string> | undefined): MessageFlags {
  const set = toFlagSet(flags)
  return {
    seen: set.has('\\Seen'),
    flagged: set.has('\\Flagged'),
    answered: set.has('\\Answered'),
    draft: set.has('\\Draft'),
    deleted: set.has('\\Deleted'),
    forwarded: set.has('$Forwarded'),
  }
}

function normalizeAddresses(input: ImapAddress | ImapAddress[] | undefined): MailAddress[] {
  if (!input) return []
  const list = Array.isArray(input) ? input : [input]
  return list
    .filter((a) => Boolean(a && a.address))
    .map((a) => ({ name: a.name ?? '', email: a.address ?? '' }))
}

function toTimestamp(value: Date | string | undefined): number {
  if (!value) return 0
  const ms = value instanceof Date ? value.getTime() : Date.parse(value)
  return Number.isFinite(ms) ? ms : 0
}

function collectAttachmentNames(node: ImapBodyNode | undefined, out: string[]): void {
  if (!node) return
  const filename = node.dispositionParameters?.filename ?? node.parameters?.name
  if (filename && node.disposition === 'attachment') out.push(filename)
  for (const child of node.childNodes ?? []) collectAttachmentNames(child, out)
}

export function normalizeEnvelope(message: ImapFetchMessage): RemoteEnvelope {
  const envelope = message.envelope ?? {}
  const attachmentNames: string[] = []
  collectAttachmentNames(message.bodyStructure, attachmentNames)
  return {
    uid: message.uid ?? 0,
    messageId: envelope.messageId ?? undefined,
    inReplyTo: envelope.inReplyTo ?? undefined,
    references: envelope.references ?? undefined,
    subject: envelope.subject ?? '',
    from: normalizeAddresses(envelope.from),
    to: normalizeAddresses(envelope.to),
    cc: normalizeAddresses(envelope.cc),
    sentAt: toTimestamp(envelope.date ?? message.internalDate),
    receivedAt: toTimestamp(message.internalDate),
    size: message.size ?? 0,
    flags: normalizeFlags(message.flags),
    attachmentNames,
  }
}

export function createImapFlowClient(config: ImapAdapterConfig): ImapClientLike {
  const timeout = config.timeoutMs ?? 30_000
  const securityOptions = buildImapSecurityOptions(
    config.security,
    Boolean(config.username || config.password),
  )
  const flow = new ImapFlow({
    host: config.host,
    port: config.port,
    ...securityOptions,
    auth: { user: config.username, pass: config.password },
    logger: false,
    connectionTimeout: timeout,
    greetingTimeout: timeout,
    socketTimeout: timeout,
  })
  return {
    connect: async () => { await flow.connect() },
    logout: async () => { await flow.logout() },
    list: async () => {
      const mailboxes = await flow.list()
      return mailboxes.map((mb) => ({
        path: mb.path,
        name: mb.name,
        delimiter: mb.delimiter,
        specialUse: mb.specialUse ?? null,
        flags: mb.flags ? Array.from(mb.flags) : [],
      }))
    },
    openFolder: async (path: string) => {
      const mailbox = await flow.mailboxOpen(path)
      return { uidValidity: Number(mailbox.uidValidity), uidNext: mailbox.uidNext, exists: mailbox.exists }
    },
    status: async (path, query) => {
      const result = await flow.status(path, query as never)
      return result as { messages?: number; unseen?: number }
    },
    messageFlagsAdd: async (range, flags, options) => await flow.messageFlagsAdd(range, flags, options as never),
    messageFlagsRemove: async (range, flags, options) => await flow.messageFlagsRemove(range, flags, options as never),
    messageMove: async (range, destination, options) => {
      const result = await flow.messageMove(range, destination, options as never)
      if (!result) return false
      const mapped: ImapMoveResponse = {}
      if (result.uidValidity != null) mapped.uidValidity = result.uidValidity
      if (result.uidMap) mapped.uidMap = result.uidMap
      return mapped
    },
    messageDelete: async (range, options) => {
      return await flow.messageDelete(range, options as never)
    },
    mailboxCreate: async (path) => await flow.mailboxCreate(path),
    mailboxRename: async (path, newPath) => await flow.mailboxRename(path, newPath),
    mailboxDelete: async (path) => await flow.mailboxDelete(path),
    append: async (path, content, flags, idate) => await flow.append(path, content, flags, idate),
    search: async (query, options) => await flow.search(query as never, options as never),
    fetch: (range, query, options) => flow.fetch(range, query as never, options as never) as unknown as AsyncIterable<ImapFetchMessage>,
    fetchOne: async (range, query, options) => (await flow.fetchOne(range, query as never, options as never)) as unknown as ImapFetchMessage | false,
    on: (event, listener) => { flow.on(event as never, listener as never) },
    idle: async () => await flow.idle(),
  }
}

export class ImapAdapter {
  private client: ImapClientLike | undefined
  private connected = false

  constructor(
    private readonly config: ImapAdapterConfig,
    private readonly factory: (config: ImapAdapterConfig) => ImapClientLike = createImapFlowClient,
    private readonly maxRawBytes: number = MAX_RAW_MESSAGE_BYTES,
  ) {}

  private async connectedClient(): Promise<ImapClientLike> {
    if (!this.client) this.client = this.factory(this.config)
    if (!this.connected) {
      await this.client.connect()
      this.connected = true
    }
    return this.client
  }

  async listFolders(): Promise<RemoteFolder[]> {
    const client = await this.connectedClient()
    const mailboxes = await client.list()
    return mailboxes.map((mb) => {
      const segments = mb.path.split(/[/.]/)
      return {
        path: mb.path,
        name: mb.name ?? segments[segments.length - 1] ?? mb.path,
        role: mapImapRole(mb.path, mb.specialUse),
        delimiter: mb.delimiter ?? '/',
      }
    })
  }

  async openFolder(folder: string): Promise<{ uidValidity: number; uidNext: number; exists: number; unseen: number | null }> {
    const client = await this.connectedClient()
    const state = await client.openFolder(folder)
    // 未读数以服务端 STATUS 为准；不支持时返回 null，由调用方回退本地统计
    let unseen: number | null = null
    if (client.status) {
      try {
        const status = await client.status(folder, { messages: true, unseen: true })
        if (typeof status.unseen === 'number') unseen = status.unseen
      } catch {
        unseen = null
      }
    }
    return { ...state, unseen }
  }

  // 读取指定 UID 在服务端的已读状态，用于纠正本地陈旧标记
  async fetchSeenStates(folder: string, uids: number[]): Promise<Map<number, boolean>> {
    const flags = await this.fetchFlagStates(folder, uids)
    const states = new Map<number, boolean>()
    for (const [uid, value] of flags) states.set(uid, value.seen)
    return states
  }

  // 读取指定 UID 在服务端的完整 flags（已读/星标/回复/草稿/删除/转发），用于增量对账
  async fetchFlagStates(folder: string, uids: number[]): Promise<Map<number, MessageFlags>> {
    const client = await this.connectedClient()
    await client.openFolder(folder)
    const states = new Map<number, MessageFlags>()
    const unique = Array.from(new Set(uids.filter((uid) => Number.isInteger(uid) && uid > 0)))
    const batchSize = 200
    for (let index = 0; index < unique.length; index += batchSize) {
      const range = unique.slice(index, index + batchSize).join(',')
      for await (const message of client.fetch(range, { uid: true, flags: true }, { uid: true })) {
        if (typeof message.uid === 'number') states.set(message.uid, normalizeFlags(message.flags))
      }
    }
    return states
  }

  // 按 Message-ID 在指定目录反查 UID：用于发现被其他客户端移动到该目录的邮件。
  // 返回 null 表示当前客户端不支持 UID SEARCH；返回 [] 表示支持搜索但没有匹配。
  async searchMessageId(folder: string, messageId: string): Promise<number[] | null> {
    if (!messageId || /[\r\n]/.test(messageId)) return []
    const client = await this.connectedClient()
    await client.openFolder(folder)
    if (!client.search) return null
    const uids = await client.search({ header: { 'Message-ID': messageId } }, { uid: true })
    return uids === false ? [] : uids
  }

  // 云端写回：标记已读/未读
  async markSeen(target: RemoteOpTarget, seen: boolean): Promise<void> {
    await this.applyFlags(target, seen ? 'add' : 'remove', '已读标记')
  }

  async markFlagged(target: RemoteOpTarget, flagged: boolean): Promise<void> {
    await this.applyFlags(target, flagged ? 'add' : 'remove', '星标标记', '\\Flagged')
  }

  // 云端写回：移动邮件到目标目录；返回目标目录的新 UID（COPYUID），供本地刷新 uid 避免后续按旧 UID 永久删除失败
  async moveMessage(target: RemoteOpTarget, destinationFolder: string): Promise<MoveOutcome> {
    const client = await this.connectedClient()
    const uid = this.requireUid(target)
    await client.openFolder(this.requireFolderPath(target))
    if (!client.messageMove) throw new Error('当前 IMAP 客户端不支持移动邮件回写')
    const result = await client.messageMove(String(uid), destinationFolder, { uid: true })
    // imapflow 以 false 表示 MOVE 失败（错误被内部吞掉），必须显式抛错，避免"回写成功但实际未移动"
    if (result === false) throw new Error('服务端未确认移动邮件（MOVE 失败）')
    const mapped = result?.uidMap?.get(uid)
    const outcome: MoveOutcome = {}
    if (typeof mapped === 'number') outcome.uid = mapped
    if (result?.uidValidity != null) outcome.uidValidity = Number(result.uidValidity)
    return outcome
  }

  // 云端写回：删除邮件（统一移入已删除目录，避免直接 expunge 造成不可恢复）
  async deleteMessage(target: RemoteOpTarget, trashFolder: string): Promise<MoveOutcome> {
    return await this.moveMessage(target, trashFolder)
  }

  // 服务端不支持 UIDPLUS 时无法从 COPYUID 拿到新 UID：按 Message-ID 在目标目录反查（取最大的 UID）
  async resolveMovedUid(folderRemotePath: string, messageId: string): Promise<number | null> {
    const client = await this.connectedClient()
    if (!client.search) return null
    await client.openFolder(folderRemotePath)
    const uids = await client.search({ header: { 'Message-ID': messageId } }, { uid: true })
    if (!uids || uids.length === 0) return null
    return Math.max(...uids)
  }

  // 云端写回：永久删除（清空已删除 / 永久删除），标记 \Deleted 并 expunge
  async purgeMessage(target: RemoteOpTarget): Promise<void> {
    const client = await this.connectedClient()
    const uid = this.requireUid(target)
    await client.openFolder(this.requireFolderPath(target))
    if (!client.messageDelete) throw new Error('当前 IMAP 客户端不支持永久删除回写')
    const result = await client.messageDelete(String(uid), { uid: true })
    if (result === false) throw new Error('服务端未确认永久删除（EXPUNGE 失败）')
  }

  private async applyFlags(target: RemoteOpTarget, mode: 'add' | 'remove', label: string, flag = '\\Seen'): Promise<void> {
    const client = await this.connectedClient()
    const uid = this.requireUid(target)
    await client.openFolder(this.requireFolderPath(target))
    const apply = mode === 'add' ? client.messageFlagsAdd : client.messageFlagsRemove
    if (!apply) throw new Error(`当前 IMAP 客户端不支持${label}回写`)
    const result = await apply.call(client, String(uid), [flag], { uid: true })
    if (result === false) throw new Error(`服务端未确认${label}回写（STORE 失败）`)
  }

  private requireUid(target: RemoteOpTarget): number {
    if (target.uid == null) throw new Error('邮件缺少服务端 UID，无法回写云端')
    return target.uid
  }

  private requireFolderPath(target: RemoteOpTarget): string {
    if (!target.folderRemotePath) throw new Error('邮件所在目录缺少服务端路径，无法回写云端')
    return target.folderRemotePath
  }

  async fetchRecent(folder: string, limit: number): Promise<RemoteEnvelope[]> {
    const client = await this.connectedClient()
    const { exists } = await client.openFolder(folder)
    if (exists <= 0) return []
    const start = Math.max(1, exists - limit + 1)
    const result: RemoteEnvelope[] = []
    for await (const message of client.fetch(`${start}:*`, ENVELOPE_QUERY)) {
      result.push(normalizeEnvelope(message))
    }
    return result.slice(-limit)
  }

  async fetchSinceUid(folder: string, fromUid: number): Promise<RemoteEnvelope[]> {
    const client = await this.connectedClient()
    await client.openFolder(folder)
    const result: RemoteEnvelope[] = []
    for await (const message of client.fetch(`${fromUid}:*`, ENVELOPE_QUERY, { uid: true })) {
      result.push(normalizeEnvelope(message))
    }
    return result
  }

  /**
   * 历史邮件回填：取 UID 小于 beforeUid 的最近 limit 封（按 UID 升序返回）。
   * 使用服务端 UID 搜索找出全部 UID，仅抓取需要的一小段信封，避免每次拉整个邮箱。
   */
  async fetchOlder(folder: string, beforeUid: number, limit: number): Promise<RemoteEnvelope[]> {
    const client = await this.connectedClient()
    await client.openFolder(folder)
    if (!client.search) return []
    const uids = await client.search({ all: true }, { uid: true })
    if (!uids || uids.length === 0) return []
    const older = uids
      .filter((uid) => uid < beforeUid)
      .sort((a, b) => a - b)
      .slice(-Math.max(1, limit))
    if (older.length === 0) return []
    const result: RemoteEnvelope[] = []
    for await (const message of client.fetch(older.join(','), ENVELOPE_QUERY, { uid: true })) {
      result.push(normalizeEnvelope(message))
    }
    return result.sort((a, b) => a.uid - b.uid)
  }

  async fetchRawBody(folder: string, uid: number): Promise<{ raw: Buffer; oversized: boolean }> {
    const client = await this.connectedClient()
    await client.openFolder(folder)
    const message = await client.fetchOne(String(uid), { source: true }, { uid: true })
    if (!message) throw new Error(`未找到 UID 为 ${uid} 的邮件`)
    const raw = Buffer.isBuffer(message.source) ? message.source : Buffer.from(message.source ?? '')
    return { raw, oversized: raw.length > this.maxRawBytes }
  }

  async createFolder(folderPath: string): Promise<void> {
    const client = await this.connectedClient()
    if (!client.mailboxCreate) throw new Error('当前 IMAP 客户端不支持创建目录')
    if (!folderPath.trim() || /[\r\n]/.test(folderPath)) throw new Error('目录路径无效')
    await client.mailboxCreate(folderPath)
  }

  async renameFolder(folderPath: string, newPath: string): Promise<void> {
    const client = await this.connectedClient()
    if (!client.mailboxRename) throw new Error('当前 IMAP 客户端不支持重命名目录')
    if (!folderPath.trim() || !newPath.trim() || /[\r\n]/.test(folderPath) || /[\r\n]/.test(newPath)) {
      throw new Error('目录路径无效')
    }
    await client.mailboxRename(folderPath, newPath)
  }

  async deleteFolder(folderPath: string): Promise<void> {
    const client = await this.connectedClient()
    if (!client.mailboxDelete) throw new Error('当前 IMAP 客户端不支持删除目录')
    if (!folderPath.trim() || /[\r\n]/.test(folderPath)) throw new Error('目录路径无效')
    await client.mailboxDelete(folderPath)
  }

  async appendMessage(
    folderPath: string,
    raw: Buffer,
    flags: string[] = ['\\Seen'],
    date: Date = new Date(),
  ): Promise<{ uid?: number; uidValidity?: number }> {
    const client = await this.connectedClient()
    if (!client.append) throw new Error('当前 IMAP 客户端不支持追加邮件（APPEND）')
    if (!folderPath.trim() || /[\r\n]/.test(folderPath)) throw new Error('目标目录路径无效')
    if (!Buffer.isBuffer(raw) || raw.length === 0) throw new Error('追加的邮件内容为空')
    const result = await client.append(folderPath, raw, flags, date)
    if (result === false) throw new Error('服务端未确认追加邮件（APPEND 失败）')
    return {
      ...(typeof result?.uid === 'number' ? { uid: result.uid } : {}),
      ...(result?.uidValidity != null ? { uidValidity: Number(result.uidValidity) } : {}),
    }
  }

  async idle(onChange: (event: ImapChangeEvent) => void): Promise<void> {
    const client = await this.connectedClient()
    client.on('exists', (data) => {
      const payload = (data ?? {}) as { path?: string; count?: number }
      onChange({ type: 'exists', path: payload.path ?? '', count: payload.count ?? 0 })
    })
    client.on('expunge', (data) => {
      const payload = (data ?? {}) as { path?: string; seq?: number }
      onChange({ type: 'expunge', path: payload.path ?? '', seq: payload.seq ?? 0 })
    })
    client.on('flags', (data) => {
      const payload = (data ?? {}) as { path?: string; seq?: number; flags?: string[] | Set<string> }
      onChange({ type: 'flags', path: payload.path ?? '', seq: payload.seq ?? 0, flags: Array.from(toFlagSet(payload.flags)) })
    })
    await client.idle?.()
  }

  async logout(): Promise<void> {
    if (!this.client || !this.connected) return
    await this.client.logout()
    this.connected = false
  }
}
