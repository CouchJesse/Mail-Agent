import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import type { AgentActionFailure, AgentActionTarget } from '../../../shared/agentContracts'
import type { MailWriteService } from '../data-access/MailWriteService'
import { PendingOpsService } from '../sync/PendingOpsService'

export interface MailOpsResult {
  successCount: number
  failedCount: number
  failures: AgentActionFailure[]
}

export interface MailOpsServiceOptions {
  pending?: PendingOpsService
  now?: () => number
}

interface MessageMetaRow {
  id: string
  account_id: string
  folder_id: string
}

export class MailOpsService {
  private readonly db: Database.Database
  private readonly write: MailWriteService
  private readonly pending: PendingOpsService
  private readonly now: () => number

  constructor(db: Database.Database, write: MailWriteService, options: MailOpsServiceOptions = {}) {
    this.db = db
    this.write = write
    this.now = options.now ?? Date.now
    this.pending = options.pending ?? new PendingOpsService(db, write, { now: this.now })
  }

  private getMessage(messageId: string): MessageMetaRow | undefined {
    return this.db.prepare('SELECT id, account_id, folder_id FROM messages WHERE id = ?').get(messageId) as MessageMetaRow | undefined
  }

  private ensureLabel(labelName: string): string {
    const existing = this.db.prepare('SELECT id FROM labels WHERE name = ?').get(labelName) as { id: string } | undefined
    if (existing) return existing.id
    const id = `lbl_${randomUUID()}`
    this.db
      .prepare('INSERT INTO labels(id, name, color, source, account_id, created_at) VALUES (?, ?, NULL, ?, NULL, ?)')
      .run(id, labelName, 'user', this.now())
    return id
  }

  private applyPerMessage(messageIds: string[], apply: (message: MessageMetaRow) => void): MailOpsResult {
    let successCount = 0
    const failures: AgentActionFailure[] = []
    for (const messageId of messageIds) {
      const message = this.getMessage(messageId)
      if (!message) {
        failures.push({ messageId, error: '邮件不存在' })
        continue
      }
      try {
        apply(message)
        successCount += 1
      } catch (error) {
        failures.push({ messageId, error: error instanceof Error ? error.message : '操作失败' })
      }
    }
    return { successCount, failedCount: failures.length, failures }
  }

  applyLabel(messageIds: string[], labelName: string): MailOpsResult {
    const labelId = this.ensureLabel(labelName)
    return this.applyPerMessage(messageIds, (message) => {
      this.db
        .prepare(
          `INSERT INTO message_labels(message_id, label_id, source, created_at)
           VALUES (?, ?, 'user', ?) ON CONFLICT(message_id, label_id) DO NOTHING`,
        )
        .run(message.id, labelId, this.now())
      this.write.nextVersion()
      this.db
        .prepare("INSERT INTO data_change_log(entity_type, entity_id, change_type, version, created_at) VALUES ('message', ?, 'label', ?, ?)")
        .run(message.id, this.write.currentVersion(), this.now())
    })
  }

  removeLabel(messageIds: string[], labelName: string): MailOpsResult {
    const label = this.db.prepare('SELECT id FROM labels WHERE name = ?').get(labelName) as { id: string } | undefined
    if (!label) {
      return {
        successCount: 0,
        failedCount: messageIds.length,
        failures: messageIds.map((messageId) => ({ messageId, error: `标签不存在：${labelName}` })),
      }
    }
    return this.applyPerMessage(messageIds, (message) => {
      this.db.prepare('DELETE FROM message_labels WHERE message_id = ? AND label_id = ?').run(message.id, label.id)
      this.write.nextVersion()
      this.db
        .prepare("INSERT INTO data_change_log(entity_type, entity_id, change_type, version, created_at) VALUES ('message', ?, 'label', ?, ?)")
        .run(message.id, this.write.currentVersion(), this.now())
    })
  }

  moveMessages(messageIds: string[], folderId: string): MailOpsResult {
    return this.applyPerMessage(messageIds, (message) => {
      const target = this.db
        .prepare('SELECT id FROM folders WHERE id = ? AND account_id = ?')
        .get(folderId, message.account_id)
      if (!target) throw new Error('目标文件夹不属于邮件所在账号')
      this.pending.move(message.account_id, message.id, folderId)
    })
  }

  markMessages(messageIds: string[], flag: 'seen' | 'unseen' | 'flagged' | 'unflagged'): MailOpsResult {
    return this.applyPerMessage(messageIds, (message) => {
      if (flag === 'seen' || flag === 'unseen') {
        this.pending.setSeen(message.account_id, message.id, flag === 'seen')
      } else {
        this.pending.setFlagged(message.account_id, message.id, flag === 'flagged')
      }
    })
  }

  deleteToTrash(messageIds: string[]): MailOpsResult {
    return this.applyPerMessage(messageIds, (message) => {
      const trash = this.db
        .prepare("SELECT id FROM folders WHERE account_id = ? AND role = 'trash' ORDER BY created_at ASC LIMIT 1")
        .get(message.account_id) as { id: string } | undefined
      if (!trash) throw new Error('账号没有已删除文件夹，无法移到已删除')
      this.pending.remove(message.account_id, message.id, trash.id)
    })
  }

  createTodo(target: AgentActionTarget): { id: string; title: string } {
    const todo = target.todo
    if (!todo || !todo.title.trim()) throw new Error('待办标题不能为空')
    const id = `todo_${randomUUID()}`
    const now = this.now()
    this.db
      .prepare(
        `INSERT INTO todos(id, title, due_at, priority, status, source_message_id, note, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'open', ?, ?, 'agent', ?, ?)`,
      )
      .run(id, todo.title.trim(), todo.dueAt ?? null, todo.priority ?? 'medium', target.messageIds?.[0] ?? null, todo.note ?? null, now, now)
    return { id, title: todo.title.trim() }
  }
}
