# 邮件域 IPC 接口说明

## 文档信息

- 状态：草稿
- 版本：2026.12.25
- 负责人：待指定
- 创建日期：2026-12-24
- 最近更新：2026-12-25
- 评审人：未指定

## 变更记录

| 日期 | 变更内容 | 负责人 |
|------|----------|--------|
| 2026-12-24 | 初版：按当前实现整理邮件域（列表读取、写操作、目录操作、标签、打印）通道契约、参数校验、返回结构与错误约定，与 `tech_architecture.md` 5.11 对应 | 待指定 |
| 2026-12-25 | 增补外部 .eml 打开相关契约：`eml:current` 请求通道与 `eml:open` 事件载荷、50 MB 与正文截断约束、单实例转发行为；章节顺延并补充对应测试映射 | 待指定 |
| 2026-12-25 | 增补未读计数与云端回写契约：新增 2.1 `mail:listFolders` 计数来源与刷新时机；3、4 章补充写操作后的目录计数重算与 `pending_ops` 云端回写副作用；第 9 章补充计数与回写相关单元测试映射 | 待指定 |
| 2026-12-25 | 增补同步告警契约：新增第 8 章 `sync:warning` 事件（字段、触发时机、渲染层约定与日志位置）；3 章补充操作后防抖调度回写与队列准入规则；原第 8、9 章顺延为第 9、10 章并补充对应测试映射 | 待指定 |
| 2026-12-25 | 新增第 10 章账号管理契约（`accounts:delete` / `batchDelete` / `update` / `batchUpdate` / `data` / `export` / `audit`）：请求字段、二次确认规则、默认账号保护、清理语义、查询与排序白名单、CSV 格式、审计字段；原“覆盖与验证”章顺延为第 11 章并补充测试映射 | 待指定 |

---

## 1. 范围与约定

- 通道命名 `<domain>:<action>`，全部经 preload 白名单暴露，主进程用 zod 做运行时参数校验，校验失败直接抛错而不进入业务逻辑。
- 所有通道采用 `invoke/handle` 一次请求一次响应；推送事件另行定义（如 `mail:messageUpserted`），不在本文范围。
- 请求与响应类型集中定义在 `src/shared/ipcContracts.ts`，渲染进程与主进程共用，禁止各自声明副本。
- 成功路径返回业务结果对象；失败路径抛出错误（`Error.message` 为可直接展示给用户的中文文案），渲染层统一转换为提示条。

## 2. 列表读取：`mail:listMessages`

请求（`ListMessagesRequest`）：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `accountId` | string | 否 | 限定账号 |
| `folderId` | string | 否 | 限定目录；指定"已删除"目录时可读到回收站邮件 |
| `smartView` | `unread` \| `starred` \| `important` \| `action` \| `attachment` \| `all` | 否 | 智能视图，跨目录 |
| `label` | string | 否 | 标签名，跨目录 |
| `query` | string | 否 | 关键字 |
| `sort` | `time` \| `sender` \| `subject` | 否 | 默认 `time` |
| `order` | `asc` \| `desc` | 否 | 默认 `desc` |
| `limit` | number | 否 | 默认 50 |
| `cursor` | string \| null | 否 | 游标分页 |

响应（`ListMessagesResponse`）：`{ items: MessageDto[], total, cursor }`。

过滤规则：带 `label` 或 `smartView !== 'all'` 时，SQL 追加 `m.folder_id NOT IN (SELECT id FROM folders WHERE role = 'trash')`，即已移入"已删除"的邮件不出现在标签与智能视图中；按 `folderId` 直接查询（含回收站）不受该规则影响。

### 2.1 目录列表：`mail:listFolders`

请求：`{ accountId?: string }`（省略时返回全部账号的可见目录）。

响应：`{ folders: FolderDto[] }`，按 `inbox → sent → drafts → archive → trash → junk → 自定义` 排序；`FolderDto` 含 `unreadCount`、`totalCount`。

计数语义：

- `unreadCount/totalCount` 由 SQL 子查询按 `messages` 表实时统计（`unreadCount` 为 `json_extract(flags,'$.seen')` 为 0 或缺失的邮件数），**不读取 `folders.unread_count/total_count` 缓存列**，因此界面数字与同一时刻的邮件列表必然一致。
- `folders.unread_count` 缓存列由同步流程维护，`unread` 以服务端 `STATUS UNSEEN` 为准，取不到时回退本地统计；该列不作为界面展示来源。
- 刷新时机：渲染层在批量写操作与管理操作后调用 `loadMailbox()`（含本通道）；单封邮件自动已读等轻量操作调用 `refreshFolderCounts()` 仅重拉本通道并就地覆盖 `accounts[].folders[].unread/total` 与账号级未读合计，不进入整页加载态。


## 3. 写操作：`mail:applyAction`

请求（`ApplyActionRequest`）：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `messageId` | string | 是 | 单封邮件 ID，批量由渲染层逐条调用 |
| `action` | `MailActionType` | 是 | 见下表 |
| `value` | boolean | 否 | `seen` / `flagged` 的目标值 |
| `folderId` | string | 否 | `move` / `copy` 的目标目录 |

| action | 语义 | 约束 |
|--------|------|------|
| `seen` | 标记已读/未读 | 需 `value` |
| `flagged` | 标记星标 | 需 `value` |
| `move` | 移动到目标目录 | 需 `folderId`；目标为回收站时即"删除" |
| `copy` | 复制到目标目录 | 需 `folderId`，保留原邮件 |
| `delete` | 移入回收站 | 目录缺少 `trash` 角色时报错 |
| `purge` | 永久删除 | 仅对已处于回收站的邮件有意义，物理删除记录 |
| `restore` | 从回收站恢复 | 需 `folderId`（原目录）；原目录不存在时报错 |

响应（`ApplyActionResponse`）：`{ opId, messageId?, affected? }`。

渲染层约定：删除/恢复类操作由 `MailPage.requestDelete` 与 `undoDelete` 编排；失败逐条统计，全成功给「撤销」、部分失败给「撤销已删除项」、全失败直接展示首个错误。

副作用与云端回写：

- 每个 action 完成本地写入后立即重算受影响账号全部目录的 `total_count/unread_count` 缓存列（`recountFolderCounts`），保证缓存与邮件状态同步；`seen`/`flagged`/`move`/`delete`/`restore` 还会写一条 `pending_ops`（`payload_json` 记录目标值或目标目录）。
- 云端下发不在本通道内完成：写操作成功后会按账号防抖（默认 1.5 秒）调度一次后台回写，只建立单账号连接 flush `pending_ops`（`STORE ±FLAGS`、`MOVE`），不做全量同步；下一次 `accounts:sync` 开始时会再次 flush 并拉取服务端状态。失败保留队列并按退避重试，永久失败（服务端已无该邮件、缺少服务端身份等）标记 `failed` 并推送 `sync:warning`。因此本通道返回 `ok` 只代表本地已生效，不代表服务端已更新。
- 队列准入：消息缺少 `uid`、源目录缺少 `remote_path`，或移动/删除的目标目录无服务端映射时，仅本地生效、不写 `pending_ops`，避免产生必然失败的队列项。


## 4. 目录操作：`mail:folderAction`

请求（`FolderActionRequest`，联合类型）：

| 变体 | 字段 | 说明 |
|------|------|------|
| `create` | `accountId`、`parentFolderId`、`name` | 新建子目录，名称去首尾空白 |
| `rename` | `folderId`、`name` | 重命名；系统目录不可重命名 |
| `delete` | `folderId` | 删除目录，需先确认（有子目录一并删除） |
| `empty` | `folderId` | 清空目录内容，高危操作需二次确认 |
| `markSeen` | `folderId` | 目录内全部标记已读 |

响应（`FolderActionResponse`）：`{ folder?: FolderDto }`。

副作用：`create`/`rename`/`delete`/`empty`/`markSeen` 执行后统一重算该账号全部目录的计数缓存（`delete` 与 `empty` 会改变其他目录的邮件归属，因此按账号重算而非仅目标目录）。

## 5. 标签：`mail:label`

请求（`LabelRequest`）：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `messageIds` | string[] | 是 | 批量添加/移除 |
| `labelName` | string | 是 | 标签名，不存在时创建关联 |
| `value` | boolean | 否 | 省略或 `true` 为添加，`false` 为移除 |

响应（`LabelResponse`）：`{ updated, failed }`，用于渲染层区分"全部成功"与"部分失败"提示。

## 6. 打印：`mail:print`

请求（`PrintEmailRequest`）：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `subject` | string | 是 | 打印页标题 |
| `from` / `to` / `dateText` | string | 否 | 头部信息 |
| `html` | string | 否 | 正文 HTML，上限 2MB；渲染层已用 `sanitizeMailHtml` 清理 |
| `text` | string | 否 | 纯文本正文，上限 1MB |

约束：`html` 与 `text` 至少一个非空，否则校验失败。主进程把内容写入临时 HTML 文件，在禁用 JavaScript、开启 sandbox 与 contextIsolation 的隐藏窗口中加载，随后调用 `webContents.print({ silent: false, printBackground: true })`，结束后销毁窗口并删除临时文件。

响应（`PrintEmailResponse`）：`{ printed }`。用户取消系统打印对话框时返回 `{ printed: false }`，渲染层提示"打印已取消"；主进程未注入打印实现（如浏览器预览）时返回 `NOT_AVAILABLE`，渲染层提示"打印仅在桌面端可用"。

## 7. 外部 .eml 打开

安装包注册 `.eml` 文件关联（ProgId `MailAgent.EML`）后，双击文件会以命令行参数传入路径，主进程解析并推送渲染层展示。

### 7.1 启动参数解析

`findEmlArgument(argv)`：跳过以 `-` 开头的开关参数，去除首尾引号，仅接受以 `.eml` 结尾且真实存在的文件，返回绝对路径；无匹配返回 `null`。首实例在 `loadApp` 完成后处理，后续实例在 `second-instance` 事件中处理（先 `.eml`，再 `mailto:`）。

### 7.2 解析与限制

| 项 | 约定 |
|----|------|
| 解析库 | `mailparser` 的 `simpleParser` |
| 文件大小 | ≤ 50 MB，超出报错"邮件文件超过 50MB，暂不支持直接打开" |
| 正文截断 | 纯文本 1,000,000 字符、HTML 2,000,000 字符，超出置 `truncated: true` |
| 主题缺失 | 回退为"（无主题）" |
| 失败处理 | 主进程 `dialog.showErrorBox` 提示路径与原因，不影响主界面 |

### 7.3 事件：`eml:open`

主进程 → 渲染进程，载荷（`EmlOpenPayload`）：

| 字段 | 类型 | 说明 |
|------|------|------|
| `filePath` | string | 源文件绝对路径 |
| `subject` | string | 主题，缺省为"（无主题）" |
| `from` / `to` | string | 收发件人文本，多人以"、"分隔 |
| `dateText` | string | `YYYY-MM-DD HH:mm`，缺失为空串 |
| `text` | string | 纯文本正文（可能被截断） |
| `html` | string | HTML 正文（可能被截断，渲染前必须净化） |
| `truncated` | boolean | 是否发生截断 |

渲染层用 `sanitizeMailHtml` 清理后再渲染；外部邮件不写入本地库、不参与搜索与同步。

### 7.4 请求：`eml:current`

无参数，返回 `EmlOpenPayload | null`。用于渲染层挂载后兜底拉取：读取后主进程清空缓存，避免重复弹窗；与 `eml:open` 推送配合，覆盖"推送早于订阅"的竞态。

## 8. 事件：`sync:warning`

主进程 → 渲染进程，推送同步链路告警（载荷 `SyncWarningEvent`）：

| 字段 | 类型 | 说明 |
|------|------|------|
| `accountId` | string | 账号标识 |
| `email` | string | 账号邮箱，用于提示文案 |
| `kind` | `'flush_error' \| 'ops_failed'` | 回写通道异常 / 操作被判为永久失败 |
| `count` | number | 受影响或永久失败的操作数 |
| `message` | string | 可读原因（认证失败、服务端已无该邮件、缺少服务端身份等） |
| `at` | number | 告警产生时间戳（毫秒） |

- 触发时机：`pending_ops` 回写抛错（认证/网络，`flush_error`），或本次回写出现永久失败、账号累积 `failed` 操作（`ops_failed`）。
- 渲染层约定：订阅后以 toast 提示"账号 X 同步未完成：原因"并刷新账号与目录状态；桌面桥缺失时静默跳过，不影响主流程。
- 日志：每次回写都会在 `%APPDATA%\MailAgent\logs\sync-YYYYMMDD.log` 记录一行结构化日志（按天分文件、保留 7 天、凭据字段脱敏），字段含作用域、账号、成功/失败/待重试/永久失败计数与失败明细。

## 9. 错误与降级约定

- 参数校验失败：抛出含字段名的错误，不产生副作用。
- 目标不存在（邮件已被其它客户端删除、目录已被删除）：返回可读错误，渲染层刷新列表并提示。
- 能力缺失（打印实现未注入、桌面桥不存在）：返回 `NOT_AVAILABLE`，界面降级为说明性提示，不重试。
- 批量操作部分失败：逐个返回结果，渲染层汇总，不整体回滚已成功项。

## 10. 账号管理：`accounts:delete` / `batchDelete` / `update` / `batchUpdate` / `data` / `export` / `audit`

统一返回 `IpcResult`；失败码为 `FORBIDDEN`、`VALIDATION_ERROR`、`NOT_FOUND`、`CONFLICT`、`INTERNAL_ERROR`。

### 10.1 删除账号

请求 `accounts:delete`：

| 字段 | 类型 | 说明 |
|------|------|------|
| `accountId` | string | 必填，账号标识 |
| `confirmEmail` | string | 必填，二次确认：必须与账号邮箱完全一致（忽略大小写与首尾空格） |
| `purgeData` | boolean | 可选，默认 `true`：同时清理本地邮件、会话、文件夹与待同步队列 |

响应：`{ accountId, email, purged: Record<string, number> }`，`purged` 为各关联表清理条数。

校验与副作用：

- 默认账号（`is_default = 1`）返回 `FORBIDDEN`：`默认账号不允许删除，请先将其它账号设为默认账号`；账号不存在返回 `NOT_FOUND`；确认邮箱不一致返回 `VALIDATION_ERROR`。
- 校验通过后在事务内按"表存在且含 `account_id` 列"清理关联表并删除账号行，事务外删除 `secret_ref` 对应凭据。
- 成功与失败均写入 `account_audit_logs`（`action = 'delete'`），失败记录错误原因。

批量请求 `accounts:batchDelete`：`{ accountIds: string[] (1..50), confirmCount: number, purgeData?: boolean }`。

- `confirmCount` 必须等于 `accountIds.length`，否则 `VALIDATION_ERROR`（防止误传整个列表）。
- 逐条执行与单删相同的校验：默认账号作为失败项返回，不中断整批；全部失败时整体返回 `FORBIDDEN`。
- 响应：`{ succeeded: Array<{ accountId, email, purged }>, failed: Array<{ accountId, code, message }> }`，失败项单独写 `batch_delete` 审计。

### 10.2 编辑与批量更新

请求 `accounts:update`：`{ accountId, patch: { displayName?, color?, enabled?, isDefault? } }`，`patch` 不可为空（至少一个字段），否则 `VALIDATION_ERROR`。

- 仅接受上述四个非敏感字段；邮箱、协议、凭据必须走 `accounts:save`。
- `isDefault: true` 时在同一事务内清除其它账号的默认标记，保证全局唯一。
- 响应 `{ account: AccountDataRowDto }`；审计 `action = 'update'`，`detail` 记录 `before` / `after`。

请求 `accounts:batchUpdate`：`{ accountIds: string[] (1..50), patch }`，响应 `{ succeeded: AccountDataRowDto[], failed: AccountBatchFailureDto[] }`；每个账号单独写 `batch_update` 审计。

### 10.3 数据查询与导出

请求 `accounts:data`（全部可选）：

| 参数 | 取值 | 说明 |
|------|------|------|
| `page` / `pageSize` | 1..N / 1..100 | 默认 1 / 20 |
| `keyword` | string ≤200 | 匹配邮箱或显示名 |
| `type` | `imap` / `pop3` / `graph` | 协议 |
| `status` | string ≤30 | 账号状态 |
| `enabled` | boolean | 启用状态 |
| `sort` | `email` / `created_at` / `message_count` / `unread_count` / `last_sync_at` | 白名单排序 |
| `order` | `asc` / `desc` | 默认 `desc` |

响应 `AccountDataPageDto`：`items` 含账号基础信息与 `messageCount`、`unreadCount`、`threadCount`、`folderCount`、`sizeBytes`，以及 `total`、`page`、`pageSize`。

请求 `accounts:export`：与 `accounts:data` 相同的筛选与排序参数（忽略分页），响应 `{ filename, content, rows }`；`content` 为带 BOM 的 CSV（13 列表头：邮箱、显示名、类型、状态、启用、默认账号、邮件数、未读数、会话数、文件夹数、占用字节、最近同步、创建时间），单次最多 5000 行，导出动作写 `export` 审计。

### 10.4 审计查询

请求 `accounts:audit`：`{ accountId?, action?: 'delete' | 'batch_delete' | 'update' | 'batch_update' | 'export', page?, pageSize? }`。

响应 `AccountAuditPageDto`：每项含 `accountId`、`accountEmail`（删除后仍保留邮箱快照）、`action`、`detail`、`actor`（默认 `local-user`）、`result`（`success` / `failed`）、`errorMessage`、`createdAt`，按时间倒序。

## 11. 覆盖与验证

| 通道 | 单元测试 |
|------|----------|
| `mail:listMessages` | `tests/unit/mailContextMenuService.test.ts`（含回收站过滤、标签查询） |
| `mail:listFolders` | `tests/unit/ipcHandlers.test.ts`（目录排序、计数实时统计、隐藏目录过滤、参数校验） |
| `mail:applyAction` | `tests/unit/mailContextMenuService.test.ts`（seen/flagged/move/copy/delete/purge/restore）；`tests/unit/ipcHandlers.test.ts`（已读/未读/删除/移动/撤销后目录计数）；`tests/unit/accountMailFlow.test.ts`（队列回写云端并清空） |
| `sync:warning` 与回写调度 | `tests/unit/pendingOps.test.ts`（无服务端身份不入队、永久失败分级、仅重试网络失败）；`tests/unit/pendingOpsSyncTrigger.test.ts`（防抖合并、多账号、立即执行、失败回调）；`tests/unit/syncLog.test.ts`（脱敏、按天、轮转、不可写降级）；`tests/unit/accountMailFlow.test.ts`（操作后调度回写、永久失败写日志并告警） |
| `accounts:delete` / `batchDelete` | `tests/unit/accountManagement.test.ts`（默认账号拒删并留失败审计、确认邮箱不一致拦截、清理关联数据与凭据、批量部分失败、IPC 参数与 `confirmCount` 校验） |
| `accounts:update` / `batchUpdate` | `tests/unit/accountManagement.test.ts`（默认账号唯一性、before/after 审计、空 patch 校验、失败项汇总） |
| `accounts:data` / `export` / `audit` | `tests/unit/accountManagement.test.ts`（分页/关键字/启用筛选/白名单排序、聚合统计、CSV 表头与转义、导出审计、审计筛选分页、pageSize 上限校验） |
| `mail:folderAction` | `tests/unit/mailContextMenuService.test.ts`（create/rename/delete/empty/markSeen）；`tests/unit/ipcHandlers.test.ts`（markSeen 后计数重算） |
| `mail:label` | `tests/unit/mailContextMenuService.test.ts` |
| `mail:print` | `tests/unit/ipcHandlers.test.ts`（转交实现、空内容校验、缺实现返回 `NOT_AVAILABLE`） |
| `eml:current` / `eml:open` | `tests/unit/emlFile.test.ts`（启动参数提取、路径引号与大小写、主题/收发件人/时间解析、非文件与缺失文件报错）；安装、双击唤起、单实例转发与卸载清理通过安装包实测验证 |
