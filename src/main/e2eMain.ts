import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { app } from 'electron'
import { DB_FILE_NAME } from '../shared/app'
import { runMigrations } from './db/migrate'
import { migrations } from './db/migrations'
import { MailWriteService } from './services/data-access/MailWriteService'
import { startDesktopApp, type DesktopStartOptions } from './desktopApp'
import type { ConnectivityTesterLike } from './ipc/registerHandlers'

const userDataDir = process.env.MAILAGENT_E2E_USER_DATA
const mode = process.env.MAILAGENT_E2E_MODE ?? 'empty'

function seed(): void {
  fs.mkdirSync(userDataDir!, { recursive: true })
  const db = new Database(path.join(userDataDir!, DB_FILE_NAME))
  db.pragma('foreign_keys = ON')
  runMigrations(db, migrations)
  const now = Date.now()
  db.prepare(
    `INSERT INTO accounts(
       id, type, email, display_name, auth_type, status, is_default, enabled, created_at, updated_at
     ) VALUES (?, 'imap', 'e2e.seed@example.com', 'E2E 种子账号', 'password', 'online', 1, 1, ?, ?)`,
  ).run('e2e-seed-account', now, now)
  db.prepare(
    `INSERT INTO folders(id, account_id, remote_path, name, role, created_at, updated_at)
     VALUES ('e2e-inbox', 'e2e-seed-account', 'INBOX', '收件箱', 'inbox', ?, ?)`,
  ).run(now, now)
  db.prepare(
    `INSERT INTO message_threads(id, account_id, subject_norm, participants, created_at, updated_at)
     VALUES ('e2e-thread', 'e2e-seed-account', 'e2e 真实模式邮件', '[]', ?, ?)`,
  ).run(now, now)
  new MailWriteService(db).upsertMessage({
    id: 'm1',
    accountId: 'e2e-seed-account',
    folderId: 'e2e-inbox',
    threadId: 'e2e-thread',
    subject: 'E2E 真实模式邮件',
    bodyText: '这是 E2E 邮件正文。',
    attachmentNames: [],
    from: [{ name: 'E2E 发件人', email: 'sender@example.com' }],
    to: [{ name: 'E2E 种子账号', email: 'e2e.seed@example.com' }],
    messageId: '<e2e-seed@example.com>',
    uid: 1,
    flags: { seen: false },
    sentAt: now,
    receivedAt: now,
    hasAttachments: false,
    isHeaderOnly: false,
  })
  db.close()
}

function createTestSmtpTransport(): DesktopStartOptions['createSmtpTransport'] {
  return () => ({
    sendMail: async (message) => {
      fs.appendFileSync(
        path.join(userDataDir!, 'e2e-smtp-captured.jsonl'),
        `${JSON.stringify({
          from: message.from,
          to: message.to,
          subject: message.subject,
          text: message.text,
        })}\n`,
        'utf8',
      )
      return { messageId: `<e2e-${Date.now()}@mailagent.local>` }
    },
    close: () => undefined,
  })
}

function createTestConnectivity(): ConnectivityTesterLike {
  const result = async () => ({ ok: true, category: 'ok' as const, latencyMs: 1 })
  return {
    testImap: result,
    testSmtp: result,
    testPop3: result,
  }
}

if (!userDataDir) {
  console.error('[e2e] MAILAGENT_E2E_USER_DATA 未设置，无法启动隔离测试实例')
  app.exit(2)
} else {
  if (mode === 'seed') seed()
  startDesktopApp(undefined, {
    userDataDir,
    disableSingleInstanceLock: true,
    disableBackgroundJobs: true,
    createSmtpTransport: createTestSmtpTransport(),
    connectivity: createTestConnectivity(),
  })
}
