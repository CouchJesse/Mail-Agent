import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'

export interface ContentHashInput { subject: string; bodyText: string; attachmentNames: string[]; attachmentTextHash?: string }

export function computeContentHash(input: ContentHashInput): string {
  const payload = [input.subject, input.bodyText, input.attachmentNames.join(','), input.attachmentTextHash ?? ''].join('\n')
  return createHash('sha256').update(payload).digest('hex')
}

export interface MailAddressLike { name: string; email: string }

export interface MessageFlagsLike {
  seen?: boolean
  flagged?: boolean
  answered?: boolean
  draft?: boolean
  deleted?: boolean
  forwarded?: boolean
}

export type NormalizedMessageFlags = Required<MessageFlagsLike>

export function normalizeFlags(flags: MessageFlagsLike | undefined): NormalizedMessageFlags {
  return {
    seen: false,
    flagged: false,
    answered: false,
    draft: false,
    deleted: false,
    forwarded: false,
    ...(flags ?? {}),
  }
}

export interface UpsertMessageInput {
  id: string; accountId: string; folderId: string; threadId: string
  subject: string; bodyText: string; attachmentNames: string[]; sentAt: number; receivedAt: number
  messageId?: string; uid?: number; remoteId?: string; inReplyTo?: string; references?: string
  from?: MailAddressLike[]; to?: MailAddressLike[]; cc?: MailAddressLike[]; bcc?: MailAddressLike[]
  flags?: MessageFlagsLike; bodyHtml?: string; snippet?: string; hasAttachments?: boolean
  isHeaderOnly?: boolean; sizeBytes?: number; source?: string; degradedFlags?: string[]
}

export interface AttachmentMetadataInput {
  filename: string
  contentType?: string | null
  sizeBytes?: number
  contentId?: string | null
  isInline?: boolean
}

export function toAttachmentMetadata(input: {
  filename: string
  contentType?: string | null
  size?: number
  contentId?: string | null
  isInline?: boolean
}): AttachmentMetadataInput {
  return {
    filename: input.filename,
    contentType: input.contentType ?? null,
    sizeBytes: input.size ?? 0,
    contentId: input.contentId ?? null,
    isInline: input.isInline === true,
  }
}

export class MailWriteService {
  constructor(private readonly db: Database.Database) {}

  upsertMessage(input: UpsertMessageInput): void {
    this.db.transaction(() => {
      const now = Date.now()
      const hash = computeContentHash({ subject: input.subject, bodyText: input.bodyText, attachmentNames: input.attachmentNames })
      const version = this.nextVersion()
      this.db.prepare(`INSERT INTO messages(
          id, account_id, folder_id, thread_id, message_id, uid, remote_id, in_reply_to, references_json,
          subject, from_json, to_json, cc_json, bcc_json, body_text, body_html, snippet, attachment_names,
          has_attachments, flags, is_header_only, source, degraded_flags, size_bytes, sent_at, received_at,
          content_hash, data_version, created_at, updated_at)
        VALUES (
          @id, @accountId, @folderId, @threadId, @messageId, @uid, @remoteId, @inReplyTo, @referencesJson,
          @subject, @fromJson, @toJson, @ccJson, @bccJson, @bodyText, @bodyHtml, @snippet, @attachmentNames,
          @hasAttachments, @flags, @isHeaderOnly, @source, @degradedFlags, @sizeBytes, @sentAt, @receivedAt,
          @hash, @version, @now, @now)
        ON CONFLICT(id) DO UPDATE SET
          folder_id=excluded.folder_id, thread_id=excluded.thread_id, message_id=excluded.message_id,
          uid=excluded.uid, remote_id=excluded.remote_id, in_reply_to=excluded.in_reply_to,
          references_json=excluded.references_json, subject=excluded.subject, from_json=excluded.from_json,
          to_json=excluded.to_json, cc_json=excluded.cc_json, bcc_json=excluded.bcc_json,
          body_text=excluded.body_text, body_html=excluded.body_html, snippet=excluded.snippet,
          attachment_names=excluded.attachment_names, has_attachments=excluded.has_attachments,
          flags=excluded.flags, is_header_only=excluded.is_header_only, degraded_flags=excluded.degraded_flags,
          size_bytes=excluded.size_bytes, sent_at=excluded.sent_at, received_at=excluded.received_at,
          content_hash=excluded.content_hash, data_version=excluded.data_version, updated_at=excluded.updated_at,
          ai_summary_stale=CASE WHEN messages.content_hash != excluded.content_hash THEN 1 ELSE messages.ai_summary_stale END`)
        .run({
          id: input.id,
          accountId: input.accountId,
          folderId: input.folderId,
          threadId: input.threadId,
          messageId: input.messageId ?? null,
          uid: input.uid ?? null,
          remoteId: input.remoteId ?? (input.uid != null ? String(input.uid) : null),
          inReplyTo: input.inReplyTo ?? null,
          referencesJson: input.references ?? null,
          subject: input.subject,
          fromJson: JSON.stringify(input.from ?? []),
          toJson: JSON.stringify(input.to ?? []),
          ccJson: JSON.stringify(input.cc ?? []),
          bccJson: JSON.stringify(input.bcc ?? []),
          bodyText: input.bodyText,
          bodyHtml: input.bodyHtml ?? null,
          snippet: input.snippet ?? input.bodyText.slice(0, 160),
          attachmentNames: JSON.stringify(input.attachmentNames),
          hasAttachments: (input.hasAttachments ?? input.attachmentNames.length > 0) ? 1 : 0,
          flags: JSON.stringify(normalizeFlags(input.flags)),
          isHeaderOnly: input.isHeaderOnly ? 1 : 0,
          source: input.source ?? 'sync',
          degradedFlags: JSON.stringify(input.degradedFlags ?? []),
          sizeBytes: input.sizeBytes ?? 0,
          sentAt: input.sentAt,
          receivedAt: input.receivedAt,
          hash,
          version,
          now,
        })
      this.db.prepare('INSERT INTO data_change_log(entity_type, entity_id, change_type, version, created_at) VALUES (?, ?, ?, ?, ?)')
        .run('message', input.id, 'upsert', version, now)
    })()
  }

  /**
   * 保存/刷新邮件附件元数据，保留已有附件的本地状态与已提取文本。
   * 附件 ID 使用与头部占位一致的消息级确定性编号，正文或附件重新解析后仍可稳定关联。
   */
  upsertAttachments(messageId: string, attachments: AttachmentMetadataInput[]): void {
    if (attachments.length === 0) return
    const now = Date.now()
    const existing = this.db
      .prepare('SELECT id FROM attachments WHERE message_id = ? ORDER BY rowid ASC')
      .all(messageId) as Array<{ id: string }>
    const upsert = this.db.prepare(
      `INSERT INTO attachments(
          id, message_id, filename, content_type, size_bytes, content_id, is_inline,
          state, text_status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'remote', 'none', ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          filename = excluded.filename,
          content_type = excluded.content_type,
          size_bytes = excluded.size_bytes,
          content_id = excluded.content_id,
          is_inline = excluded.is_inline,
          updated_at = excluded.updated_at`,
    )
    this.db.transaction(() => {
      attachments.forEach((attachment, index) => {
        const id = existing[index]?.id ?? `${messageId}:attachment:${index}`
        upsert.run(
          id,
          messageId,
          attachment.filename.trim() || '未命名附件',
          attachment.contentType ?? null,
          Math.max(0, Math.trunc(attachment.sizeBytes ?? 0)),
          attachment.contentId ?? null,
          attachment.isInline ? 1 : 0,
          now,
          now,
        )
      })
    })()
  }

  updateFlags(messageId: string, patch: MessageFlagsLike): void {
    this.db.transaction(() => {
      const row = this.db.prepare('SELECT flags FROM messages WHERE id = ?').get(messageId) as { flags: string } | undefined
      if (!row) return
      const now = Date.now()
      const merged = normalizeFlags({ ...(JSON.parse(row.flags) as MessageFlagsLike), ...patch })
      const version = this.nextVersion()
      this.db.prepare('UPDATE messages SET flags = ?, data_version = ?, updated_at = ? WHERE id = ?')
        .run(JSON.stringify(merged), version, now, messageId)
      this.db.prepare('INSERT INTO data_change_log(entity_type, entity_id, change_type, version, created_at) VALUES (?, ?, ?, ?, ?)')
        .run('message', messageId, 'flags', version, now)
    })()
  }

  // 本地发件副本与服务器副本合并：补上服务器 UID，此后删除/移动可命中远端，同步也不会重复插入
  attachRemoteUid(
    id: string,
    input: { uid: number; messageId?: string | null; flags?: MessageFlagsLike },
  ): void {
    this.db.transaction(() => {
      const row = this.db.prepare('SELECT flags FROM messages WHERE id = ?').get(id) as { flags: string } | undefined
      if (!row) return
      const now = Date.now()
      const version = this.nextVersion()
      const merged = input.flags
        ? normalizeFlags({ ...(JSON.parse(row.flags) as MessageFlagsLike), ...input.flags })
        : JSON.parse(row.flags)
      this.db.prepare('UPDATE messages SET uid = ?, remote_id = ?, message_id = COALESCE(message_id, ?), flags = ?, data_version = ?, updated_at = ? WHERE id = ?')
        .run(input.uid, String(input.uid), input.messageId ?? null, JSON.stringify(merged), version, now, id)
      this.db.prepare('INSERT INTO data_change_log(entity_type, entity_id, change_type, version, created_at) VALUES (?, ?, ?, ?, ?)')
        .run('message', id, 'uid', version, now)
    })()
  }

  /**
   * UIDVALIDITY 变化后无法在当前邮箱中再次找到的旧镜像：清除失效 UID 并标记 deleted，
   * 保留本地正文/标签供用户查看，同时避免之后用旧 UID 误认成服务器上的新邮件。
   */
  detachRemoteUid(messageId: string): void {
    this.db.transaction(() => {
      const row = this.db.prepare('SELECT flags FROM messages WHERE id = ?').get(messageId) as { flags: string } | undefined
      if (!row) return
      const now = Date.now()
      const version = this.nextVersion()
      const merged = normalizeFlags({ ...(JSON.parse(row.flags) as MessageFlagsLike), deleted: true })
      this.db
        .prepare('UPDATE messages SET uid = NULL, remote_id = NULL, flags = ?, data_version = ?, updated_at = ? WHERE id = ?')
        .run(JSON.stringify(merged), version, now, messageId)
      this.db
        .prepare("INSERT INTO data_change_log(entity_type, entity_id, change_type, version, created_at) VALUES ('message', ?, 'uid_detach', ?, ?)")
        .run(messageId, version, now)
    })()
  }

  // 服务器副本已先同步（仅头信息）时，用本地发件副本补正文，避免同封邮件出现两条
  fillLocalBody(id: string, input: { bodyText?: string; bodyHtml?: string; attachmentNames?: string[] }): void {
    this.db.transaction(() => {
      const row = this.db.prepare('SELECT id FROM messages WHERE id = ?').get(id)
      if (!row) return
      const now = Date.now()
      const version = this.nextVersion()
      this.db.prepare(`UPDATE messages SET body_text = COALESCE(?, body_text), body_html = COALESCE(?, body_html),
          attachment_names = ?, is_header_only = 0, has_attachments = ?, body_loaded = 1, data_version = ?, updated_at = ?
        WHERE id = ?`)
        .run(input.bodyText ?? null, input.bodyHtml ?? null, JSON.stringify(input.attachmentNames ?? []),
          (input.attachmentNames ?? []).length > 0 ? 1 : 0, version, now, id)
      this.db.prepare('INSERT INTO data_change_log(entity_type, entity_id, change_type, version, created_at) VALUES (?, ?, ?, ?, ?)')
        .run('message', id, 'body', version, now)
    })()
  }

  moveMessage(messageId: string, folderId: string): void {
    this.db.transaction(() => {
      const row = this.db.prepare('SELECT id FROM messages WHERE id = ?').get(messageId)
      if (!row) return
      const now = Date.now()
      const version = this.nextVersion()
      this.db.prepare('UPDATE messages SET folder_id = ?, data_version = ?, updated_at = ? WHERE id = ?').run(folderId, version, now, messageId)
      this.db.prepare('INSERT INTO data_change_log(entity_type, entity_id, change_type, version, created_at) VALUES (?, ?, ?, ?, ?)')
        .run('message', messageId, 'move', version, now)
    })()
  }

  /** 删除本地镜像行：仅用于服务端已确认该目录不再包含此邮件（远端删除/移动对账）。 */
  deleteMessage(messageId: string): boolean {
    return this.db.transaction(() => {
      const result = this.db.prepare('DELETE FROM messages WHERE id = ?').run(messageId)
      if (result.changes === 0) return false
      const version = this.nextVersion()
      this.db
        .prepare("INSERT INTO data_change_log(entity_type, entity_id, change_type, version, created_at) VALUES ('message', ?, 'delete', ?, ?)")
        .run(messageId, version, Date.now())
      return true
    })()
  }

  /** 撤销删除：在同一个事务中恢复原目录并清除 deleted 标记，保留原 UID 供远端回写定位。 */
  restoreMessage(messageId: string, folderId: string): void {
    this.db.transaction(() => {
      const row = this.db.prepare('SELECT flags FROM messages WHERE id = ?').get(messageId) as { flags: string } | undefined
      if (!row) return
      const now = Date.now()
      const version = this.nextVersion()
      const flags = normalizeFlags({ ...(JSON.parse(row.flags) as MessageFlagsLike), deleted: false })
      this.db
        .prepare('UPDATE messages SET folder_id = ?, flags = ?, data_version = ?, updated_at = ? WHERE id = ?')
        .run(folderId, JSON.stringify(flags), version, now, messageId)
      this.db
        .prepare('INSERT INTO data_change_log(entity_type, entity_id, change_type, version, created_at) VALUES (?, ?, ?, ?, ?)')
        .run('message', messageId, 'restore', version, now)
    })()
  }

  nextVersion(): number {
    const row = this.db.prepare("INSERT INTO agent_data_versions(key, version, updated_at) VALUES ('global', 1, ?) ON CONFLICT(key) DO UPDATE SET version = version + 1, updated_at = excluded.updated_at RETURNING version").get(Date.now()) as { version: number }
    return row.version
  }

  currentVersion(): number {
    const row = this.db.prepare("SELECT version FROM agent_data_versions WHERE key = 'global'").get() as { version: number } | undefined
    return row?.version ?? 0
  }
}
