import { createHash } from 'node:crypto'
import Database from 'better-sqlite3'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import {
  AttachmentExtractService,
  MAX_ATTACHMENT_TEXT_CHARS,
  MAX_MESSAGE_TOTAL_TEXT_CHARS,
  detectAttachmentKind,
  extractTextFromBuffer,
  htmlToText,
  type AttachmentParsers,
} from '../../src/main/services/ai/attachmentExtract'

let db: Database.Database
let write: MailWriteService
let clock: number

beforeEach(() => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  write = new MailWriteService(db)
  clock = 1_700_000_000_000
  db.prepare(
    "INSERT INTO accounts(id, type, email, auth_type, status, created_at, updated_at) VALUES ('a1','imap','me@example.com','password','online',1,1)",
  ).run()
  db.prepare(
    "INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1','a1','收件箱','inbox',1,1)",
  ).run()
  db.prepare(
    "INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t1','a1','报价',1,1)",
  ).run()
  write.upsertMessage({
    id: 'm1',
    accountId: 'a1',
    folderId: 'f1',
    threadId: 't1',
    subject: '2026 年度报价单',
    bodyText: '请查收附件中的报价明细',
    attachmentNames: ['报价单.txt'],
    sentAt: 100,
    receivedAt: 100,
  })
})

function addAttachment(id: string, filename: string, contentType = 'application/octet-stream', sizeBytes = 10): void {
  db.prepare(
    `INSERT INTO attachments(id, message_id, filename, content_type, size_bytes, state, text_status, created_at, updated_at)
      VALUES (?, 'm1', ?, ?, ?, 'local', 'none', 1, 1)`,
  ).run(id, filename, contentType, sizeBytes)
}

function attachmentRow(id: string) {
  return db.prepare('SELECT text_status FROM attachments WHERE id = ?').get(id) as { text_status: string }
}

function textRow(id: string) {
  return db
    .prepare('SELECT status, text, text_len, text_hash, extractor, error, extracted_at FROM attachment_texts WHERE attachment_id = ?')
    .get(id) as
    | {
        status: string
        text: string | null
        text_len: number
        text_hash: string | null
        extractor: string | null
        error: string | null
        extracted_at: number | null
      }
    | undefined
}

function ftsHitCount(query: string): number {
  try {
    const rows = db.prepare('SELECT rowid FROM attachment_texts_fts WHERE attachment_texts_fts MATCH ?').all(`"${query}"`)
    return rows.length
  } catch {
    return 0
  }
}

function messageRow() {
  return db
    .prepare('SELECT content_hash, ai_version, ai_summary_stale, data_version FROM messages WHERE id = ?')
    .get('m1') as { content_hash: string; ai_version: number; ai_summary_stale: number; data_version: number }
}

const fakeParsers: AttachmentParsers = {
  pdf: async () => 'PDF 文本内容：报价明细',
  docx: async () => 'DOCX 正文：合同条款',
  xlsx: async () => 'Sheet1\n产品,金额\n报价单,1000',
}

describe('基础工具与类型识别', () => {
  it('默认上限常量为单附件 2MB 与单封 10MB 文本', () => {
    expect(MAX_ATTACHMENT_TEXT_CHARS).toBe(2 * 1024 * 1024)
    expect(MAX_MESSAGE_TOTAL_TEXT_CHARS).toBe(10 * 1024 * 1024)
  })

  it('detectAttachmentKind 识别文本、PDF/DOCX/XLSX、图片与可执行/压缩包', () => {
    expect(detectAttachmentKind('报价.txt')).toBe('text')
    expect(detectAttachmentKind('README.MD')).toBe('text')
    expect(detectAttachmentKind('明细.csv')).toBe('text')
    expect(detectAttachmentKind('index.HTML')).toBe('html')
    expect(detectAttachmentKind('报价单.pdf')).toBe('pdf')
    expect(detectAttachmentKind('合同.docx')).toBe('docx')
    expect(detectAttachmentKind('报价单.xlsx')).toBe('xlsx')
    expect(detectAttachmentKind('photo.png')).toBe('image')
    expect(detectAttachmentKind('scan.jpg', 'application/octet-stream')).toBe('image')
    expect(detectAttachmentKind('setup.exe')).toBe('binary')
    expect(detectAttachmentKind('archive.zip')).toBe('binary')
    expect(detectAttachmentKind('encrypted.rar')).toBe('binary')
    expect(detectAttachmentKind('unknown.xyz')).toBe('unknown')
  })

  it('htmlToText 移除脚本样式并解码常见实体', () => {
    const html = '<html><head><style>.a{color:red}</style><script>steal()</script></head><body><h1>报价标题</h1><p>正文 &amp; 内容&nbsp;结束</p><br><div>第二行</div></body></html>'
    const text = htmlToText(html)
    expect(text).toContain('报价标题')
    expect(text).toContain('正文 & 内容')
    expect(text).toContain('第二行')
    expect(text).not.toContain('steal')
    expect(text).not.toContain('color:red')
    expect(text).not.toContain('<h1>')
  })
})

describe('AttachmentExtractService 文本提取与状态机', () => {
  it('TXT/MD/CSV/HTML 提取成功并写 attachment_texts、attachments.text_status 与 FTS', async () => {
    const service = new AttachmentExtractService(db, { now: () => clock })
    addAttachment('att-txt', '报价单.txt', 'text/plain')
    addAttachment('att-md', '说明.md', 'text/markdown')
    addAttachment('att-csv', '明细.csv', 'text/csv')
    addAttachment('att-html', '正文.html', 'text/html')

    const txt = await service.extractAttachment('att-txt', Buffer.from('\uFEFF报价单内容 123', 'utf8'))
    expect(txt.status).toBe('done')
    expect(txt.text).toBe('报价单内容 123')
    expect(txt.extractor).toBe('txt')
    expect(attachmentRow('att-txt').text_status).toBe('done')
    const row = textRow('att-txt')!
    expect(row.status).toBe('done')
    expect(row.text).toBe('报价单内容 123')
    expect(row.text_len).toBe('报价单内容 123'.length)
    expect(row.text_hash).toBe(createHash('sha256').update('报价单内容 123').digest('hex'))
    expect(row.extracted_at).toBe(clock)
    expect(ftsHitCount('报价单')).toBeGreaterThan(0)

    const md = await service.extractAttachment('att-md', Buffer.from('# 标题\n\n- 项目一', 'utf8'))
    expect(md.status).toBe('done')
    expect(md.extractor).toBe('md')
    expect(md.text).toContain('项目一')

    const csv = await service.extractAttachment('att-csv', Buffer.from('姓名,金额\n张三,100', 'utf8'))
    expect(csv.status).toBe('done')
    expect(csv.extractor).toBe('csv')
    expect(csv.text).toContain('张三,100')

    const html = await service.extractAttachment('att-html', Buffer.from('<div>正文<script>bad()</script><p>第二段</p></div>', 'utf8'))
    expect(html.status).toBe('done')
    expect(html.extractor).toBe('html')
    expect(html.text).toContain('正文')
    expect(html.text).toContain('第二段')
    expect(html.text).not.toContain('bad()')
  })

  it('PDF/DOCX/XLSX 通过解析器提取并落库与索引', async () => {
    const service = new AttachmentExtractService(db, { now: () => clock, parsers: fakeParsers })
    addAttachment('att-pdf', '报价单.pdf', 'application/pdf')
    addAttachment('att-docx', '合同.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    addAttachment('att-xlsx', '报价单.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')

    const pdf = await service.extractAttachment('att-pdf', Buffer.from('%PDF-1.4 fake'))
    expect(pdf).toMatchObject({ status: 'done', extractor: 'pdf', truncated: false })
    expect(pdf.text).toBe('PDF 文本内容：报价明细')
    expect(ftsHitCount('报价明细')).toBeGreaterThan(0)

    const docx = await service.extractAttachment('att-docx', Buffer.from('fake docx'))
    expect(docx).toMatchObject({ status: 'done', extractor: 'docx' })
    expect(docx.text).toBe('DOCX 正文：合同条款')

    const xlsx = await service.extractAttachment('att-xlsx', Buffer.from('fake xlsx'))
    expect(xlsx).toMatchObject({ status: 'done', extractor: 'xlsx' })
    expect(xlsx.text).toContain('报价单,1000')
    expect(textRow('att-xlsx')?.status).toBe('done')
  })

  it('输入体积超过上限时直接 skipped，不进入第三方解析器或 worker', async () => {
    const parser = vi.fn(async () => '不应被调用')
    const direct = await extractTextFromBuffer(
      { filename: 'big.pdf', contentType: 'application/pdf', content: Buffer.from('1234567890') },
      { pdf: parser },
      1000,
      { maxInputBytes: 5 },
    )
    expect(direct).toMatchObject({ status: 'skipped', reason: 'input_too_large' })
    expect(parser).not.toHaveBeenCalled()

    const workerExtract = vi.fn(async () => ({
      status: 'done' as const,
      extractor: 'pdf',
      text: '不应被调用',
      truncated: false,
      reason: '',
      message: '',
    }))
    const service = new AttachmentExtractService(db, {
      now: () => clock,
      maxInputBytes: 5,
      extractInWorker: workerExtract,
    })
    addAttachment('att-big', 'big.pdf', 'application/pdf')
    const skipped = await service.extractAttachment('att-big', Buffer.from('1234567890'))
    expect(skipped).toMatchObject({ status: 'skipped', reason: 'input_too_large' })
    expect(workerExtract).not.toHaveBeenCalled()
    expect(attachmentRow('att-big').text_status).toBe('skipped')
    expect(textRow('att-big')?.error).toContain('上限')
  })

  it('单附件 2MB 截断与单封累计 10MB 上限（用小阈值验证）', async () => {
    const service = new AttachmentExtractService(db, {
      now: () => clock,
      maxAttachmentChars: 20,
      maxMessageChars: 30,
    })
    addAttachment('att-1', 'a.txt', 'text/plain')
    addAttachment('att-2', 'b.txt', 'text/plain')
    addAttachment('att-3', 'c.txt', 'text/plain')

    const first = await service.extractAttachment('att-1', Buffer.from('甲'.repeat(50), 'utf8'))
    expect(first.status).toBe('done')
    expect(first.truncated).toBe(true)
    expect(first.text).toHaveLength(20)
    expect(first.reason).toBe('truncated')
    expect(textRow('att-1')?.text_len).toBe(20)

    const second = await service.extractAttachment('att-2', Buffer.from('乙'.repeat(50), 'utf8'))
    expect(second.status).toBe('done')
    expect(second.truncated).toBe(true)
    expect(second.text).toHaveLength(10)
    expect(second.reason).toBe('total_limit')

    const third = await service.extractAttachment('att-3', Buffer.from('丙'.repeat(50), 'utf8'))
    expect(third.status).toBe('skipped')
    expect(third.reason).toBe('message_limit_exceeded')
    expect(attachmentRow('att-3').text_status).toBe('skipped')
    expect(textRow('att-3')?.text).toBeNull()
    expect(textRow('att-3')?.error).toContain('上限')
  })

  it('图片/可执行文件/无文本 PDF/加密 PDF 标记 skipped 或 failed 并记录原因', async () => {
    const parsers: AttachmentParsers = {
      pdf: async ({ buffer }) => {
        const text = buffer.toString('utf8')
        if (text.includes('ENCRYPTED')) throw new Error('PasswordException: file is encrypted')
        if (text.includes('EMPTY')) return '   \n  '
        throw new Error('damaged pdf stream')
      },
    }
    const service = new AttachmentExtractService(db, { now: () => clock, parsers })
    addAttachment('att-img', 'photo.png', 'image/png')
    addAttachment('att-exe', 'setup.exe', 'application/octet-stream')
    addAttachment('att-empty-pdf', 'scan.pdf', 'application/pdf')
    addAttachment('att-enc-pdf', 'locked.pdf', 'application/pdf')
    addAttachment('att-bad-pdf', 'bad.pdf', 'application/pdf')

    const image = await service.extractAttachment('att-img', Buffer.from('png'))
    expect(image.status).toBe('skipped')
    expect(image.reason).toBe('unsupported_image')
    expect(attachmentRow('att-img').text_status).toBe('skipped')
    expect(textRow('att-img')?.error).toContain('图片')

    const exe = await service.extractAttachment('att-exe', Buffer.from('MZ'))
    expect(exe.status).toBe('skipped')
    expect(exe.reason).toBe('unsupported_binary')
    expect(textRow('att-exe')?.error).toContain('可执行')

    const emptyPdf = await service.extractAttachment('att-empty-pdf', Buffer.from('EMPTY'))
    expect(emptyPdf.status).toBe('skipped')
    expect(emptyPdf.reason).toBe('no_text')
    expect(attachmentRow('att-empty-pdf').text_status).toBe('skipped')
    expect(textRow('att-empty-pdf')?.error).toContain('未提取到')

    const encrypted = await service.extractAttachment('att-enc-pdf', Buffer.from('ENCRYPTED'))
    expect(encrypted.status).toBe('failed')
    expect(encrypted.reason).toBe('encrypted')
    expect(attachmentRow('att-enc-pdf').text_status).toBe('failed')
    expect(textRow('att-enc-pdf')?.error).toContain('加密')

    const bad = await service.extractAttachment('att-bad-pdf', Buffer.from('BAD'))
    expect(bad.status).toBe('failed')
    expect(bad.reason).toBe('parse_error')
    expect(textRow('att-bad-pdf')?.error).toContain('解析失败')
  })

  it('文本哈希与 messages.content_hash/ai_version/过期标记联动，重复提取幂等', async () => {
    const service = new AttachmentExtractService(db, { now: () => clock })
    addAttachment('att-txt', '报价单.txt', 'text/plain')
    const before = messageRow()

    const first = await service.extractAttachment('att-txt', Buffer.from('报价单内容 123', 'utf8'))
    expect(first.status).toBe('done')
    const afterFirst = messageRow()
    expect(afterFirst.content_hash).not.toBe(before.content_hash)
    expect(afterFirst.ai_version).toBe(before.ai_version + 1)
    expect(afterFirst.ai_summary_stale).toBe(1)
    expect(afterFirst.data_version).toBeGreaterThan(before.data_version)
    const logRow = db
      .prepare("SELECT COUNT(*) AS c FROM data_change_log WHERE entity_type = 'message' AND entity_id = 'm1' AND change_type = 'attachment_extract'")
      .get() as { c: number }
    expect(logRow.c).toBe(1)

    // 相同内容重复提取：哈希一致，不再递增 ai_version
    const second = await service.extractAttachment('att-txt', Buffer.from('报价单内容 123', 'utf8'))
    expect(second.status).toBe('done')
    const afterSecond = messageRow()
    expect(afterSecond.content_hash).toBe(afterFirst.content_hash)
    expect(afterSecond.ai_version).toBe(afterFirst.ai_version)

    // 内容变化：哈希变化并递增 ai_version
    const third = await service.extractAttachment('att-txt', Buffer.from('报价单内容 456', 'utf8'))
    expect(third.status).toBe('done')
    const afterThird = messageRow()
    expect(afterThird.content_hash).not.toBe(afterFirst.content_hash)
    expect(afterThird.ai_version).toBe(afterFirst.ai_version + 1)
  })

  it('markQueued 将附件置为 queued；attachment_analysis 关闭时清理文本并置 skipped', async () => {
    const service = new AttachmentExtractService(db, { now: () => clock })
    addAttachment('att-txt', '报价单.txt', 'text/plain')
    service.markQueued('att-txt')
    expect(attachmentRow('att-txt').text_status).toBe('queued')

    await service.extractAttachment('att-txt', Buffer.from('报价单内容 123', 'utf8'))
    expect(attachmentRow('att-txt').text_status).toBe('done')
    expect(ftsHitCount('报价单')).toBeGreaterThan(0)
    const before = messageRow()

    service.setAttachmentAnalysis(false)
    const setting = db.prepare("SELECT value_json FROM app_settings WHERE key = 'attachment_analysis'").get() as {
      value_json: string
    }
    expect(JSON.parse(setting.value_json)).toBe(false)
    expect(attachmentRow('att-txt').text_status).toBe('skipped')
    const cleared = textRow('att-txt')!
    expect(cleared.status).toBe('skipped')
    expect(cleared.text).toBeNull()
    expect(cleared.text_len).toBe(0)
    expect(cleared.text_hash).toBeNull()
    expect(cleared.error).toContain('关闭')
    expect(ftsHitCount('报价单')).toBe(0)
    const after = messageRow()
    expect(after.content_hash).not.toBe(before.content_hash)
    expect(after.ai_version).toBe(before.ai_version + 1)

    // 关闭状态下再次提取直接跳过且不写文本
    const skipped = await service.extractAttachment('att-txt', Buffer.from('报价单内容 123', 'utf8'))
    expect(skipped.status).toBe('skipped')
    expect(skipped.reason).toBe('attachment_analysis_disabled')
    expect(textRow('att-txt')?.text).toBeNull()

    service.setAttachmentAnalysis(true)
    const reopened = await service.extractAttachment('att-txt', Buffer.from('报价单内容 123', 'utf8'))
    expect(reopened.status).toBe('done')
    expect(attachmentRow('att-txt').text_status).toBe('done')
    expect(ftsHitCount('报价单')).toBeGreaterThan(0)
  })

  it('源文件哈希一致时复用落库文本，不重复调用解析器；源内容变化后重新解析', async () => {
    let workerCalls = 0
    const service = new AttachmentExtractService(db, {
      now: () => clock,
      extractInWorker: async () => {
        workerCalls += 1
        return {
          status: 'done',
          extractor: 'fake-pdf',
          text: `PDF 文本 ${workerCalls}`,
          truncated: false,
          reason: null,
          message: null,
        }
      },
    })
    addAttachment('att-pdf', '合同.pdf', 'application/pdf')
    const firstBytes = Buffer.from('%PDF-1.7 first')
    const first = await service.extractAttachment('att-pdf', firstBytes)
    expect(first.status).toBe('done')
    expect(first.text).toBe('PDF 文本 1')
    expect(workerCalls).toBe(1)

    const cached = service.getCachedText('att-pdf', firstBytes)
    expect(cached).toMatchObject({ status: 'done', extractor: 'fake-pdf', text: 'PDF 文本 1' })

    const second = await service.extractAttachment('att-pdf', firstBytes)
    expect(second.status).toBe('done')
    expect(second.text).toBe('PDF 文本 1')
    expect(second.contentHashChanged).toBe(false)
    expect(workerCalls).toBe(1)

    expect(service.getCachedText('att-pdf', Buffer.from('%PDF-1.7 changed'))).toBeNull()
    const third = await service.extractAttachment('att-pdf', Buffer.from('%PDF-1.7 changed'))
    expect(third.text).toBe('PDF 文本 2')
    expect(workerCalls).toBe(2)
    const stored = db
      .prepare("SELECT source_hash FROM attachment_texts WHERE attachment_id = 'att-pdf'")
      .get() as { source_hash: string }
    expect(stored.source_hash).toHaveLength(64)
  })
})
