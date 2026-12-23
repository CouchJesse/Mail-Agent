# 账号保存后收件为空与发信未送达问题定位报告

> 适用版本：**v0.1.0 实测专用版（2026-12-23 修复重建）**　目标系统：**Windows 10 / 11 x64**

## 文档信息

- 状态：已批准
- 版本：2026.12.23
- 负责人：开发项目团队
- 创建日期：2026-12-23
- 最近更新：2026-12-23
- 评审人：开发项目团队

## 变更记录

| 日期 | 变更内容 | 负责人 |
|------|----------|--------|
| 2026-12-23 | 记录账号设置保存、收件为空、发信未送达的端到端复现、日志证据、根因、修复与验证结果 | 开发项目团队 |

## 1. 结论摘要

| 问题 | 根因 | 修复状态 |
|------|------|----------|
| 账号保存成功但无收件信息 | 保存后未触发同步；主进程未接线 `SyncService` / `Pop3SyncService` / IMAP / POP3 适配器；IMAP 邮件正文从未按需抓取 | 已修复：保存后自动同步，状态栏/列表可手动同步，正文按需加载 |
| 发信提示成功但目标端未收到 | `send:queue` 只把邮件写入 outbox 队列并返回 `queued`，主进程从未执行任何 SMTP 投递；前端仅凭 `res.ok` 提示成功并跳转 | 已修复：入队后立即通过真实 SMTP 投递，只有 `sent` 才提示成功；失败保留草稿并展示原因；`send:retry` 会真实重发 |
| 账号配置参数未完全生效 | POP3“保留天数”下拉框未绑定状态，保存时被忽略 | 已修复：保留策略与天数已写入账号配置并参与 POP3 同步 |

## 2. 测试环境与范围

- 系统：Windows 11 专业版 10.0.26300 AMD64；无 `HTTP_PROXY` / `HTTPS_PROXY`。
- 客户端：Mail Agent v0.1.0 实测专用版，Electron 45.8.2，本地数据目录 `%APPDATA%\MailAgent`。
- 端到端范围：账号配置页保存 → 收信同步 → 文件夹/邮件列表/正文 → 发信投递 → 本地“已发送” → 失败重试。
- 测试隔离：自动化用例在内存 SQLite 上通过 IPC 处理器驱动完整链路，IMAP / POP3 / SMTP 使用可控假实现；SMTP 线协议另有本地假服务器集成测试覆盖。未使用真实生产邮箱凭据。

## 3. 账号设置保存流程核查

已核查字段：邮箱地址、显示名（由邮箱地址兜底）、密码/授权码、IMAP/POP3 协议、收信服务器/端口/加密方式、SMTP 服务器/端口/加密方式、默认账号、POP3 保留策略。

发现并修复的问题：

1. **POP3 保留策略未绑定**：`AddAccountDialog` 的保留天数 `<Select>` 未设置 `value/onValueChange`，`buildAccountSaveInput` 也未携带该字段，保存后数据库始终使用默认值。已绑定状态并映射为 `keep_days`（7/30 天）、`delete_now`、`keep`。
2. **POP3 协议测试与保存参数**：此前测试连接固定走 IMAP、Outlook SMTP 587 误配 SSL；上一轮已修复，本轮复测通过。
3. **表单校验**：邮箱格式、空密码、服务器为空、端口非法均有明确提示；保存接口入参经 Zod 校验，不返回未捕获异常。
4. **保存成功但无后续动作**：旧逻辑保存后只调用 `loadMailbox()` 重载账号/文件夹列表，不会触发收信同步，且提示文案不真实。现改为保存成功后立即按新账号执行同步，并按结果提示“同步完成，新增 N 封”或“已保存但同步未成功：原因”。

验证结果：`accounts:save` 正确持久化全部字段、默认账号与加密凭据，响应与数据库均不含明文密码；POP3 保留策略成功落库。

## 4. 收件功能排查

### 4.1 复现步骤

1. 启动 v0.1.0 修复前构建，添加 IMAP 或 POP3 账号并点击“测试连接”。
2. 测试通过后点击“保存并收信”。
3. 保存成功、对话框关闭；进入收件箱或查看文件夹列表，收件箱为空，无任何邮件条目。

### 4.2 异常证据

- 前端保存逻辑仅调用 `invoke('accounts:save', input)` 与 `loadMailbox()`；全仓无任何 `accounts:sync` 通道、无同步调用记录。
- 主进程 `registerHandlers` 未引入或实例化 `SyncService`、`Pop3SyncService`、`ImapAdapter`、`Pop3Client`；这些服务只存在于单元测试中，生产构建属于“未接线代码”。
- 账号保存后 `folders` 无记录，`messages` 中该账号记录数为 0，`accounts.last_sync_at` 为空，界面只能显示空收件箱。
- 即便接入同步，IMAP 同步只写入头部（`is_header_only = 1`、正文为空），`mail:getThread` 只读取本地空正文，未调用 `ImapAdapter.fetchRawBody` 拉取原文，打开邮件仍为空白。

### 4.3 根因

1. **同步链路未接线**：缺少保存后触发同步的前端/主进程调用，生产代码没有执行 IMAP/POP3 同步。
2. **同步完成后无刷新通知**：即使用户手动触发，邮件列表监听 `mailagent:refresh`，同步后未派发刷新事件，列表不会更新。
3. **正文未按需加载**：IMAP 头部邮件的正文抓取、解析、回写缺失。
4. **失败不可见**：账号状态与错误原因未同步反馈给界面，用户只看到空收件箱。

### 4.4 修复方案

| 文件 | 修复内容 |
|------|----------|
| `src/shared/ipcChannels.ts` / `ipcContracts.ts` | 新增 `accounts:sync` 通道与 `AccountSyncResponse`、`AccountSyncResultDto` |
| `src/main/ipc/registerHandlers.ts` | 新增 `accounts:sync`：解密 Vault 凭据，按账号类型执行 IMAP（`SyncService` + `ImapAdapter`）或 POP3（`Pop3SyncService` + `Pop3Client`）同步；更新账号状态/最后同步时间/错误信息；返回新增数量与失败原因 |
| `src/main/ipc/registerHandlers.ts` | `mail:getThread` / `mail:fetchBody` 对 `is_header_only=1` 的 IMAP 邮件按需调用 `fetchRawBody` + `runParseTask` 解析并回写正文、摘要、附件名，标记 `body_loaded=1` |
| `src/main/services/sync/SyncService.ts` | 支持 `maxAttempts` 配置（交互式同步 1 次尝试避免长时间阻塞），失败时写回账号离线/认证失败状态并保留真实错误 |
| `src/main/services/sync/` 接线 | 统一在 IPC 层创建适配器并在 `finally` 中登出/退出，避免连接泄露 |
| `src/renderer/stores/mailStore.ts` | 新增 `syncMailboxes(accountId?)`：调用同步 → 重载账号状态 → 派发 `mailagent:refresh` 刷新列表 |
| `src/renderer/components/shared/AddAccountDialog.tsx` | 保存成功后按新账号同步并按实际结果显示成功/警告；绑定 POP3 保留策略 |
| `src/renderer/components/layout/StatusBar.tsx` / `pages/MailPage.tsx` | “同步邮件”与列表刷新按钮改为执行真实同步，展示新增数量或失败原因 |
| `src/renderer/lib/accountSetup.ts` | POP3 保留策略/天数映射进保存参数 |

### 4.5 收件验证结果

- IMAP：同步后返回 `status=ok, added=2`；账号 `status=online` 且写入 `last_sync_at`、`last_error=NULL`；收件箱 `totalCount=2, unreadCount=2`；`mail:listMessages` 返回两封邮件；打开邮件时仅拉取对应 UID 原文并成功解析正文，数据库 `body_loaded=1, is_header_only=0`。
- POP3：同步拉取 1 封邮件并解析入库；`delete_now` 策略会调用 `DELE` 并在退出时保留删除标记；收件箱计数与列表、正文读取正常，账号状态 `online`。
- 失败场景：IMAP 认证失败（`AUTHENTICATIONFAILED`）时同步结果返回 `status=auth_failed` 与真实错误，账号状态更新为 `auth_failed`、`last_error` 可查，邮件列表为空而不是假成功。

## 5. 发信功能排查

### 5.1 复现步骤

1. 添加并保存账号后进入写信页，填写收件人与正文，点击发送。
2. 界面出现成功提示并跳转邮件页（旧逻辑提示“已加入发送队列”）。
3. 目标邮箱长时间收不到邮件；本机“已发送”也没有记录。

### 5.2 异常证据

- 旧 `send:queue` 仅调用 `outbox.enqueue()` 即返回 `{ ok: true, id, state: 'queued' }`，未调用 `OutboxService.processNext/processById`，全仓无发件 worker。
- `send:retry` 仅把状态重置为 `queued` 后返回，同样不触发投递。
- 前端 `ComposePage` 只要 `res.ok` 就提示成功并 `navigate('/mail')`，不检查 `state`，因此“入队成功”被展示为“发送成功”。
- outbox 行停留在 `queued`，`smtp_message_id` 为空；SMTP 服务器从未收到连接，目标端自然无邮件；本地也不会写入“已发送”。

### 5.3 根因

1. **缺少投递执行器**：队列只写不消费，没有接入 `SmtpSender` 与 Vault 凭据解密。
2. **成功判定失真**：前端把 `ok + queued` 当成已发送，未区分 `sent / failed / retry_wait / maybe_sent`。
3. **重试无效**：重试只改状态不执行投递。
4. **失败信息丢失**：`send:queue` 响应不包含状态与错误原因，草稿被跳转丢弃，用户无法感知失败。

### 5.4 修复方案

| 文件 | 修复内容 |
|------|----------|
| `src/main/services/send/OutboxService.ts` | 新增 `processById`：单封认领、调用真实发送、成功标记 `sent` 并执行“写已发送”回调，失败按既有分类进入 `failed / retry_wait / maybe_sent` |
| `src/main/ipc/registerHandlers.ts` | `send:queue` 校验账号 SMTP 配置与 Vault 凭据后入队，立即调用 `processOutboxRow` 执行 `SmtpSender.send`；返回实际 `state / error / messageId`。成功后将邮件写入本地“已发送”文件夹与线程索引；`send:retry` 重置后立即重新执行投递 |
| `src/shared/ipcContracts.ts` | `SendQueueResponse` 增加 `error`、`messageId`；`send:retry` 返回 `error` |
| `src/renderer/pages/ComposePage.tsx` | 仅 `state === 'sent'` 提示“邮件已发送”并跳转；`scheduled` 提示已保存定时；其余状态保留草稿并展示后端错误原因，禁止假成功 |

### 5.5 发信验证结果

- 成功链路：`send:queue` 返回 `{ state: 'sent', messageId: '<smtp-1@example.com>' }`；Vault 解密出的 SMTP 认证信息正确传入传输层；SMTP 收到对应 `to / subject / body`；本地生成 `sent` 文件夹及“已发送”记录，outbox 状态 `sent`。
- 失败链路：模拟 SMTP `535 Authentication failed`，返回 `state: 'failed'`、`error` 含 `535`，outbox `error_category=auth`，不写入“已发送”，前端不再提示成功。
- 重试链路：修复凭据/网络后调用 `send:retry`，返回 `state: 'sent'`，SMTP 实际再次投递成功，并补写“已发送”。

## 6. 端到端验证记录

| 验证项 | 结果 |
|--------|------|
| 自动化测试（`npm test`） | **80 个测试文件，520 条通过，1 条跳过** |
| 新增端到端 IPC 用例（`tests/unit/accountMailFlow.test.ts`） | 5 条全部通过：全部参数保存、IMAP 同步/列表/正文、IMAP 认证失败状态、POP3 同步/删除策略、发信成功/失败/重试与已发送 |
| 既有 IPC 回归（`tests/unit/ipcHandlers.test.ts`） | 13 条通过，验证 immediate send 实际投递并写已发送、定时邮件保持 scheduled |
| 协议适配器测试 | 本地假 SMTP 投递（含 STARTTLS 不降级）、本地假 POP3 服务、IMAP 适配器、SyncService、POP3 同步用例全部通过 |
| TypeScript 类型检查 | 通过 |
| ESLint | 0 errors / 94 warnings |
| 生产构建与安全检查（`npm run build` + `check:dist`） | 通过 |
| 安装包重新构建（`npm run dist:win`） | 成功，v0.1.0 实测专用版修复重建 |
| 安装包 SHA256 | `ACB96BC3C26C520658375F2FF1815D0560C0646F559D483B5D6E299C418AD399` |

### 6.1 修复后验收步骤

1. 关闭旧版实例，用新安装包覆盖安装并启动（窗口标题 `Mail Agent 实测版`）。
2. 添加账号：填写邮箱、授权码、收发服务器/端口/加密方式（POP3 可设置保留天数）→“测试连接”通过 →“保存并收信”。
3. 保存后应看到同步提示（成功显示新增邮件数）；收件箱出现邮件，点击可在正文区看到解析后的内容；账号状态为在线。
4. 若同步失败，提示会展示具体原因（如认证失败/网络错误），账号状态同步为认证失败或离线；修正后在状态栏点击“同步邮件”重试。
5. 进入写信页发送测试邮件：成功时提示“邮件已发送”并跳转，目标端收到邮件，“已发送”出现副本；失败时保留草稿并显示错误原因，修正后重试。

## 7. 已知边界与后续建议

- 本次验证使用可控假 IMAP/POP3/SMTP 与本地假 SMTP 服务器；真实服务商（QQ/163/Outlook/Gmail 等）需使用测试账号与授权码按 6.1 步骤复验，请勿使用生产账号。
- 后台周期性同步、定时发信到点自动发送、附件实际随信投递、Outlook OAuth、迁移/备份/日志诊断等仍在后续版本范围。
- 如真实环境仍出现收件/发信异常，请按反馈模板提供错误提示、错误类型（`auth_failed` / `config_error` / `network_error` / `timeout` / SMTP 错误码）、账号配置（脱敏）与操作时间。
