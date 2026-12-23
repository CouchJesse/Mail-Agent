# 邮箱兼容矩阵记录表

## 文档信息

- 状态：草稿
- 版本：2026.12.22
- 负责人：待指定
- 创建日期：2026-12-22
- 最近更新：2026-12-22
- 评审人：未指定

## 变更记录

| 日期 | 变更内容 | 负责人 |
|------|----------|--------|
| 2026-12-22 | 初版：登记 P2 支持的邮箱类型、预设端点与待实测项 | 待指定 |

## 1. 说明

- 本表记录各邮箱服务商与 P2 收发引擎（连通性校验、IMAP/POP3/Graph 适配器、发件队列）的兼容状态。
- 实测必须在合规测试环境中使用专用测试账号完成；仓库与文档内不得出现真实账号、授权码或任何凭据。
- 状态取值：`代码就绪`（实现与单测覆盖，未连真实服务）、`待实测`（需人工在测试环境验证）、`已通过`、`不兼容`。
- 自动化测试入口：`npm test`（全部本地协议假服务器与 Mock Graph，不访问公网）；真实协议测试由 `MAIL_AGENT_IT=1` 环境变量门控（`tests/integration/protocols.test.ts`）。

## 2. 协议与预设覆盖

| 服务商 | 预设 ID | IMAP | SMTP | POP3 | 认证提示 | 当前状态 |
|--------|---------|------|------|------|----------|----------|
| QQ邮箱 | `qq` | imap.qq.com:993 SSL | smtp.qq.com:465 SSL | 未预置 | 需授权码 | 待实测 |
| 网易163 | `163` | imap.163.com:993 SSL | smtp.163.com:465 SSL | 未预置 | 需授权码 | 待实测 |
| 网易126 | `126` | imap.126.com:993 SSL | smtp.126.com:465 SSL | 未预置 | 需授权码 | 待实测 |
| Gmail | `gmail` | imap.gmail.com:993 SSL | smtp.gmail.com:465 SSL | 未预置 | 应用专用密码 | 待实测 |
| 腾讯企业邮 | `exmail-tencent` | imap.exmail.qq.com:993 SSL | smtp.exmail.qq.com:465 SSL | 未预置 | 需授权码 | 待实测 |
| 网易企业邮 | `exmail-netease` | imap.qiye.163.com:993 SSL | smtp.qiye.163.com:465 SSL | 未预置 | 需授权码 | 待实测 |
| 阿里企业邮 | `exmail-ali` | imap.aliyun.com:993 SSL | smtp.aliyun.com:465 SSL | 未预置 | 需授权码 | 待实测 |
| Outlook / M365 | `outlook` | Graph（OAuth2 PKCE） | Graph `/me/sendMail` | 不适用 | MSAL PKCE + Vault 令牌缓存 | 代码就绪 |
| 自定义 IMAP/POP3 | `custom` | 手动填写 | 手动填写 | 手动填写 | 按服务商要求 | 代码就绪 |

## 3. 登录握手与连通性校验

| 检查项 | IMAP (`imapflow`) | SMTP (`nodemailer`) | POP3 (`Pop3Client`) | 状态 |
|--------|-------------------|---------------------|---------------------|------|
| TLS 模式 | SSL 隐式 / STARTTLS / 无 | SSL 隐式 / STARTTLS / 无 | SSL 隐式 / `STLS` / 无 | 代码就绪 |
| 证书校验 | 强制，不提供忽略开关 | 强制，不提供忽略开关 | 强制，不提供忽略开关 | 代码就绪 |
| 探针动作 | `connect → LIST → NOOP → LOGOUT` | `verify()`（EHLO/NOOP） | `USER/PASS → STAT → QUIT` | 代码就绪 |
| 超时 | 30 秒，超时归 `timeout` | 30 秒 | 30 秒 | 代码就绪 |
| 错误分类 | `auth_failed` / `config_error` / `network_error` / `timeout` | 同左 | 同左 | 单测覆盖 |

## 4. 文件夹角色映射

| 邮箱服务商 | 收件箱 | 已发送 | 草稿箱 | 已删除 | 垃圾邮件 | 归档 | 备注 |
|-----------|--------|--------|--------|--------|----------|------|------|
| QQ邮箱 | `INBOX` | `Sent Messages`（名称表命中） | `Drafts` | `Deleted Messages` | `Junk` | `Archive`（若开启） | 需实测特殊用途标记 |
| 网易163 / 126 | `INBOX` | `已发送`（名称表命中） | `草稿箱` | `已删除` | `垃圾邮件` | 无 | 需实测 |
| Gmail | `INBOX` | `[Gmail]/Sent Mail` | `[Gmail]/Drafts` | `[Gmail]/Trash` | `[Gmail]/Spam` | `[Gmail]/All Mail` → archive | 需实测分隔符与名称 |
| 腾讯/网易/阿里企业邮 | `INBOX` | 名称表命中（已发送） | `草稿箱` | `已删除` | `垃圾邮件` | 视域名配置 | 需实测 |
| Outlook / M365 | Graph `wellKnownName=inbox` | `sentitems` | `drafts` | `deleteditems` | `junkemail` | `archive` | Mock Graph 集成测试通过 |
| 自定义 / Dovecot 类 | `INBOX` | 优先 `\Sent` 特殊用途标记 | `\Drafts` | `\Trash` | `\Junk` | `\Archive` | 需实测 |

## 5. 同步、发件与操作回写

| 能力 | 实现 | 验证方式 | 状态 |
|------|------|----------|------|
| 首次同步最近 500 封 | `SyncService.syncAccount` | 单测 `tests/unit/syncService.test.ts` | 代码就绪 |
| 增量同步 `last_uid + 1` | `SyncService.syncFolder` | 单测 | 代码就绪 |
| `UIDVALIDITY` 变化重同步 + 旧消息标记删除 | `SyncService.markUnmatchedDeleted` | 单测 | 代码就绪 |
| 退避 `[5s,30s,2m,5m,15m]`，认证失败即停 | `Backoff` / `SyncService` | 单测 | 代码就绪 |
| POP3 UIDL 去重 / 无 UIDL 回退去重 | `Pop3SyncService` | 单测 + 本地 POP3 假服务器 | 代码就绪 |
| POP3 保留策略 `delete_now` / `keep_days` / `keep_forever` | `Pop3SyncService` | 单测（写库成功后才 DELE） | 代码就绪 |
| 发件 9 状态机 + 3 次退避 + `maybe_sent` 不自动重试 | `OutboxService` | 单测 `tests/unit/sendQueue.test.ts` | 代码就绪 |
| SMTP 实发与 5xx 分类 | `SmtpSender` | 本地 SMTP 假服务器集成测试 | 代码就绪 |
| Graph delta / sendMail / 429 重试 / 401 失效 | `GraphClient` | 单测 + 本地 Mock Graph HTTP 集成测试 | 代码就绪 |
| 本地标记操作同步队列与断网补发 | `PendingOpsService` | 单测 `tests/unit/pendingOps.test.ts` | 代码就绪 |
| Microsoft PKCE 授权与 Vault 令牌缓存 | `MicrosoftAuthService` | 单测（令牌不落明文） | 代码就绪 |
| QQ / 163 / 126 / Gmail / 企业邮真实账号联调 | 需专用测试账号 | 人工，`MAIL_AGENT_IT=1` | 待实测 |

## 6. 已知差异与备注

1. `@node-pop3/pop3` 在 npm 不存在，POP3 客户端改为基于 `node:net`/`node:tls` 自研（见开发计划变更记录）。
2. Outlook/M365 仅通过 Graph 接入发件与同步，不提供 IMAP 基本认证；Gmail 在 V1.0 通过应用专用密码接入。
3. 真实服务商限频（429/临时拒绝）按退避重试处理；同步场景服务商持续限频时由上层按 `offline` 展示，暂未单独实现 10 分钟限频暂停计时器（记录为后续增强项）。
