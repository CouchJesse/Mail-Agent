import type Database from 'better-sqlite3'

export const CREDENTIAL_RESTORE_NOTICE = '从备份恢复后需重新输入账号凭据或重新授权'
export const CREDENTIAL_CLEAR_NOTICE = '凭据已清除，请重新输入账号凭据或重新授权'

export interface StripAllCredentialsOptions {
  now?: number
  notice?: string
}

export interface StripAllCredentialsResult {
  secretsCleared: number
  accountsMarked: number
  aiProvidersMarked: number
}

/**
 * 清除本地凭据密文以及所有对其的引用，同时让账号进入需重新登录的离线状态。
 * 调用方如需清理备份中的密文残留，应在调用前启用 secure_delete，并在随后执行 VACUUM。
 */
export function stripAllCredentials(
  database: Database.Database,
  options: StripAllCredentialsOptions = {},
): StripAllCredentialsResult {
  const now = options.now ?? Date.now()
  const notice = options.notice ?? CREDENTIAL_CLEAR_NOTICE
  const secretsCleared = Number((database.prepare('SELECT COUNT(*) AS c FROM secrets').get() as { c: number }).c)
  const accountsMarked = Number((database.prepare('SELECT COUNT(*) AS c FROM accounts').get() as { c: number }).c)
  const aiProvidersMarked = Number(
    (database.prepare('SELECT COUNT(*) AS c FROM ai_providers').get() as { c: number }).c,
  )
  database.transaction(() => {
    database.prepare('DELETE FROM secrets').run()
    database
      .prepare(
        `UPDATE accounts
         SET secret_ref = NULL, status = 'offline', last_error = ?, syncing_progress = NULL, updated_at = ?`,
      )
      .run(notice, now)
    database
      .prepare(
        `UPDATE ai_providers
         SET secret_ref = NULL, key_last4 = NULL, verified = 0, last_test_at = NULL,
             last_test_result = NULL, updated_at = ?`,
      )
      .run(now)
  })()
  return { secretsCleared, accountsMarked, aiProvidersMarked }
}
