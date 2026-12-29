import { readFileSync } from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { createIpcHandlers } from '../../src/main/ipc/registerHandlers'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { AttachmentExtractService } from '../../src/main/services/ai/attachmentExtract'

const root = path.resolve(__dirname, '../..')
const databases: Database.Database[] = []

afterEach(() => {
  for (const db of databases.splice(0)) db.close()
})

function createDb(): Database.Database {
  const db = new Database(':memory:')
  databases.push(db)
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  return db
}

describe('PDF / Office 文本预览', () => {
  it('校验并解码附件内容，在受控 worker 接口中返回提取文本', async () => {
    const db = createDb()
    const captured: {
      input: { filename: string; contentType: string | null; content: Buffer } | null
      maxChars: number
    } = { input: null, maxChars: 0 }
    const handlers = createIpcHandlers(db, {
      previewAttachmentText: async (input, maxChars) => {
        captured.input = input
        captured.maxChars = maxChars
        return {
          status: 'done',
          extractor: 'pdf',
          text: '提取的文档文本',
          truncated: false,
          reason: null,
          message: null,
        }
      },
    })
    const content = Buffer.from('%PDF-1.7 test')
    const result = await handlers['mail:previewAttachmentText']({
      filename: 'report.pdf',
      contentType: 'application/pdf',
      contentBase64: content.toString('base64'),
    })
    expect(result).toMatchObject({
      ok: true,
      result: { status: 'done', extractor: 'pdf', text: '提取的文档文本', truncated: false },
    })
    expect(captured.input?.filename).toBe('report.pdf')
    expect(captured.input?.contentType).toBe('application/pdf')
    expect(captured.input?.content.equals(content)).toBe(true)
    expect(captured.maxChars).toBe(100_000)
  })

  it('拒绝非法 Base64 与空内容', async () => {
    const db = createDb()
    const handlers = createIpcHandlers(db, {
      previewAttachmentText: async () => ({
        status: 'done',
        extractor: 'pdf',
        text: '不应调用',
        truncated: false,
        reason: null,
        message: null,
      }),
    })
    expect(
      await handlers['mail:previewAttachmentText']({
        filename: 'report.pdf',
        contentBase64: 'not-base64!!!',
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
    expect(
      await handlers['mail:previewAttachmentText']({
        filename: 'report.pdf',
        contentBase64: '',
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
  })

  it('默认接入已构建的附件解析 worker 完成文本提取', async () => {
    const db = createDb()
    const handlers = createIpcHandlers(db, {})
    const result = await handlers['mail:previewAttachmentText']({
      filename: 'note.txt',
      contentType: 'text/plain',
      contentBase64: Buffer.from('来自真实 worker 的文本').toString('base64'),
    })
    expect(result).toMatchObject({
      ok: true,
      result: { status: 'done', extractor: 'txt', text: '来自真实 worker 的文本' },
    })
  })

  it('已落库且源哈希一致的附件文本优先返回缓存，不重复调用解析器；源内容变化时回退解析', async () => {
    const db = createDb()
    db.prepare(
      "INSERT INTO accounts(id, type, email, auth_type, status, created_at, updated_at) VALUES ('a-cache','imap','cache@example.com','password','online',1,1)",
    ).run()
    db.prepare(
      "INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f-cache','a-cache','收件箱','inbox',1,1)",
    ).run()
    db.prepare(
      "INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t-cache','a-cache','缓存附件',1,1)",
    ).run()
    const write = new MailWriteService(db)
    write.upsertMessage({
      id: 'm-cache',
      accountId: 'a-cache',
      folderId: 'f-cache',
      threadId: 't-cache',
      subject: '缓存附件',
      bodyText: '正文',
      attachmentNames: ['cached.pdf'],
      sentAt: 1,
      receivedAt: 1,
    })
    write.upsertAttachments('m-cache', [{ filename: 'cached.pdf', contentType: 'application/pdf', sizeBytes: 10 }])
    const content = Buffer.from('%PDF-1.7 cached')
    const extractor = new AttachmentExtractService(db, {
      now: () => 100,
      extractInWorker: async () => ({
        status: 'done',
        extractor: 'fake-pdf',
        text: '缓存文本',
        truncated: false,
        reason: null,
        message: null,
      }),
    })
    await extractor.extractAttachment('m-cache:attachment:0', content)

    let fallbackCalls = 0
    const handlers = createIpcHandlers(db, {
      attachmentExtractor: extractor,
      previewAttachmentText: async () => {
        fallbackCalls += 1
        return {
          status: 'done',
          extractor: 'fallback-pdf',
          text: '重新解析文本',
          truncated: false,
          reason: null,
          message: null,
        }
      },
    })
    const request = {
      messageId: 'm-cache',
      attachmentId: 'm-cache:attachment:0',
      filename: 'cached.pdf',
      contentType: 'application/pdf',
    }

    const cached = await handlers['mail:previewAttachmentText']({
      ...request,
      contentBase64: content.toString('base64'),
    })
    expect(cached).toMatchObject({
      ok: true,
      result: { status: 'done', extractor: 'fake-pdf', text: '缓存文本' },
    })
    expect(fallbackCalls).toBe(0)

    const changed = Buffer.from('%PDF-1.7 changed')
    const fallback = await handlers['mail:previewAttachmentText']({
      ...request,
      contentBase64: changed.toString('base64'),
    })
    expect(fallback).toMatchObject({
      ok: true,
      result: { status: 'done', extractor: 'fallback-pdf', text: '重新解析文本' },
    })
    expect(fallbackCalls).toBe(1)
  })

  it('阅读区通过受控 IPC 提取文档文本，并明确标注不保留原版式', () => {
    const source = readFileSync(
      path.join(root, 'src/renderer/components/mail/ReadingPane.tsx'),
      'utf8',
    )
    expect(source).toContain("invoke('mail:previewAttachmentText'")
    expect(source).toContain('messageId: email.id')
    expect(source).toContain('attachmentId: attachment.id')
    expect(source).toContain('已通过受控解析提取文档文本；原始版式、图片与样式不保留')
  })
})
