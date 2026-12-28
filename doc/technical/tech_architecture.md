# Mail Agent 技术方案

## 文档信息

- 状态：草稿
- 版本：2026.12.25
- 负责人：待指定
- 创建日期：2026-12-22
- 最近更新：2026-12-25
- 评审人：未指定

## 变更记录

| 日期 | 变更内容 | 负责人 |
|------|----------|--------|
| 2026-12-22 | 初稿：给出 V1.0 的技术选型、分层架构、数据模型、核心模块实现要点、安全实现、测试与里程碑，与 `product_prd.md` 第 7、8、11、12 章对应 | 待指定 |
| 2026-12-22 | 按评审意见修订：平台范围收敛为 Windows 首发、后续仅 macOS/Linux 桌面端；明确 MIT 开源与自用试用定位；新增面向 Agent 的结构化数据模型、QueryService 数据访问层、语义索引与附件文本解析；补充思考开关与深度的参数映射、流式解析与存储；补充语义搜索、主动洞察与试用反馈的数据结构 | 待指定 |
| 2026-12-22 | 按评审确认定稿：确认采用 Electron + TypeScript + React + SQLite（FTS5）技术栈；删除候选方案对比、未采用技术栈及备选替代方案相关描述，选型与风险章节只保留当前方案的依据、约束与应对措施 | 待指定 |
| 2026-12-24 | 回填右键菜单与删除实现：5.10 补充三类右键菜单的定位与可用性推导、删除链路（确认/撤销/永久删除/快捷键降级）、`Dialog`/`Sheet` 仅保留进入动画的原因、标签视图与智能视图排除回收站的过滤策略；5.11 增补 `mail:folderAction`、`mail:label`、`mail:print` 契约并修正 `mail:applyAction`、`mail:listMessages` 参数描述 | 待指定 |
| 2026-12-25 | 回填 .eml 文件打开与分发优化：5.10 补充文件关联注册、启动入参解析、单实例转发、`eml:open` 推送与 `eml:current` 兜底拉取、`EmlPreviewDialog` 只读展示；5.11 增补 `eml:current` 请求与 `eml:open` 事件；补充渲染层依赖下沉 `devDependencies` 后的打包边界（asar 仅含主进程运行时依赖） | 待指定 |
| 2026-12-25 | 回填未读数一致性与云端写回实现（对应 163 邮箱计数/同步异常修复）：5.2 补充服务端 `STATUS UNSEEN` 作为未读基准、陈旧未读标记纠正、`pending_ops` 在同步前回写云端、目录计数重算与渲染层轻量刷新；5.11 更新 `mail:listFolders`、`mail:applyAction`、`mail:folderAction`、`accounts:sync` 的行为说明 | 待指定 |
| 2026-12-25 | 回填“操作后同步不生效”修复：5.2.1 补充操作驱动的防抖回写调度、队列准入校验与失败分级（永久失败/网络失败）、同步日志落盘与 `sync:warning` 告警通道 | 待指定 |
| 2026-12-25 | 新增 5.2.2 账号移除与账号数据管理：审计表 `account_audit_logs`、物理删除与默认账号保护、关联数据动态清理、数据查询统计口径与白名单排序、编辑/批量更新字段白名单、CSV 导出与审计追溯、错误码约定 | 待指定 |

---

## 1. 定位与约束

本文回答"怎么实现"，与产品需求文档 [product_prd.md](../product/product_prd.md) 一一对应；需求以 PRD 为准，本文中的接口与表结构为工程实现参考，可在不改变外部行为的前提下调整。

约束条件来自 PRD 与项目决策：

- 平台：V1.0 仅 Windows 桌面（Windows 10 1903+、Windows 11）；后续只考虑扩展 macOS 与 Linux 两种桌面端，不考虑也不为 Web、移动端等其他形态做设计或预留。
- 人力：独立开发者；产品为作者自用工具并开放 10–20 人小范围试用，不公开推广、不做商业运营；首版必须复用成熟开源库，不自行实现协议栈、富文本内核与全文检索内核。
- 形态：单机单用户、本地优先，无云端服务；AI 走用户自配的 OpenAI 兼容接口，支持思考开关与深度设置。
- 数据：邮件、索引、配置存本地；凭据只存 Windows 凭据保护区域；备份与日志不含凭据与正文；本地数据以面向 Agent 的结构化模型与受控查询接口暴露，供 Agent 直接调阅与安全操作。
- 许可与开源：产品永久免费，代码以 MIT 许可证发布；依赖许可证需与 MIT 兼容并生成第三方清单；仓库与安装包不得包含密钥、个人邮箱数据与试用者反馈。
- 体验底线：传统邮箱的收发可靠性优先于 AI 功能，AI 不可用时核心收发必须完整可用。

---

## 2. 技术选型

### 2.1 技术栈确认

本项目确定采用 Electron + TypeScript + React + SQLite（FTS5）技术栈，所有模块均在此栈内实现：

| 层次 | 确定方案 |
|------|----------|
| 应用壳与构建 | Electron 33+、Vite、electron-builder（NSIS） |
| 界面 | React 18、TypeScript、Zustand、TanStack Virtual、TipTap（ProseMirror） |
| 主进程与并发 | Node.js 运行时，`worker_threads` / `utilityProcess` 承载解析、索引、信封补齐、附件文本提取 |
| 本地存储与检索 | `better-sqlite3`（WAL、外键、FTS5 trigram 与 unicode61） |
| 邮件协议与格式 | `imapflow`、`nodemailer`、`mailparser`、`@node-pop3/pop3` |
| 微软与日历协议 | `@azure/msal-node` + Graph REST、`tsdav`、`ical.js`、`vcf` |
| AI 与附件文本 | `openai` 官方 Node SDK（兼容 Base URL）、`pdf-parse`、`mammoth`、`xlsx`、原生解码 |
| 安全与日志 | `safeStorage`（DPAPI）、`dompurify`、会话级 CSP、`pino` + `pino-roll` |
| 测试 | Vitest、Playwright（Electron 模式）、`docker-mailserver`、Mock OpenAI 服务 |

选型依据：Node 邮件协议与 MIME 处理生态成熟；Chromium 内核使邮件 HTML 渲染与富文本编辑行为接近浏览器；单一语言贯穿主进程、工作线程与界面，降低独立开发者的维护成本；同一套代码可支持后续 macOS 与 Linux 桌面端扩展。

已知代价与约束：安装包约 90–120MB，常驻内存约 250–450MB。方案内通过启动惰性加载、解析与索引放入工作线程、列表虚拟滚动、限制缓存与按需解析正文将资源占用控制在 PRD 第 11 章范围内。

### 2.2 关键组件与库

| 用途 | 选型 | 说明与要求 |
|------|------|------------|
| 应用壳与构建 | Electron 33+、electron-builder（NSIS）、Vite | 主进程使用 `worker_threads` 或 `utilityProcess` 承载 MIME 解析、索引、附件文本提取；窗口开启 `sandbox`、`contextIsolation`，禁用 `nodeIntegration` |
| 界面 | React 18、TypeScript、Zustand、TanStack Virtual、TipTap（ProseMirror） | 列表虚拟滚动用 TanStack Virtual；写信编辑器用 TipTap，输出 HTML 与纯文本；状态按窗口会话划分 |
| 本地数据库 | `better-sqlite3`（WAL 模式、外键开启） | 数据库文件位于 `%APPDATA%/MailAgent/data/mail.db`；FTS5 使用 `trigram` 分词器支持中文子串检索（SQLite ≥ 3.44） |
| IMAP / SMTP | `imapflow`、`nodemailer` | `imapflow` 支持 IDLE、UIDPLUS、特殊文件夹识别；`nodemailer` 负责 SMTP 与 MIME 组装；锁定版本并记录许可证（均为 MIT） |
| MIME 解析 | `mailparser` | 在 worker 中解析正文文本、HTML、附件与内嵌资源；限制单封解析大小 50MB |
| POP3 | `@node-pop3/pop3` | 仅实现 LIST/UIDL/RETR/DELE/QUIT 与 STLS，作为 POP3 适配器依赖 |
| Microsoft 365 / Graph | `@azure/msal-node`（PKCE 公开客户端）+ 原生 `fetch` 调 Graph | MSAL 负责授权码换取、刷新与令牌缓存；Graph 调用 `/me/mailFolders`、`/me/messages`、`/sendMail`、delta 接口 |
| CalDAV / CardDAV | `tsdav` + `ical.js` + `vcf` | `tsdav` 负责 discovery 与 REPORT；`ical.js` 解析 VEVENT/RRULE；`vcf` 负责 vCard 解析与生成 |
| 全文检索 | SQLite FTS5 `trigram` + `unicode61` 双索引 | `trigram` 面向中文子串，`unicode61` 面向英文单词；时区与大小写统一归一化后入库 |
| 附件文本提取 | `pdf-parse`（PDF 文本）、`mammoth`（DOCX）、`xlsx`（XLSX/CSV）、原生解码（TXT/MD/HTML） | 仅在 worker 中提取文本用于摘要、语义搜索与问答；限制单附件 2MB 文本与单封 10MB 文本；许可证需与 MIT 兼容；扫描件与图片不做 OCR |
| AI 调用 | `openai` 官方 Node SDK（兼容 Base URL） | 使用 `chat.completions` 流式与 `tools`；`/models` 获取列表；思考参数与 `reasoning_content` 解析由 `thinkingProfiles.ts` 适配层处理；不绑定特定厂商 |
| 语义搜索 | 意图解析 + FTS + 实体 + 附件文本的混合检索 | 意图解析由所配模型完成，失败回退关键词检索；不引入向量库依赖 |
| HTML 安全 | `dompurify`（渲染前）+ Electron 会话级 CSP | 主进程抓取正文后不信任 HTML；渲染进程只展示清理后的 DOM；禁 `iframe`、脚本与事件属性 |
| 日志 | `pino` + `pino-roll` | 脱敏处理器（redact）挂在 logger 上，统一处理邮箱、令牌、正文键 |
| 测试 | Vitest、Playwright（Electron 模式）、`docker-mailserver`、Mock OpenAI 服务 | 协议集成测试用本地邮件服务器；AI 测试用可编程 Mock 流式服务 |

---

## 3. 总体架构

```mermaid
graph TD
    subgraph Renderer["渲染进程（沙箱）"]
        MV["邮件界面 MailView"]
        AV["Agent 界面 AgentView"]
        CW["写信窗口 ComposeWindow"]
        SW["设置窗口 SettingsWindow"]
        Shared["共享状态与 IPC 客户端"]
        MV --> Shared
        AV --> Shared
        CW --> Shared
        SW --> Shared
    end

    Shared -->|"contextBridge preload 白名单通道"| IPC["IPC 路由层"]

    subgraph Main["主进程"]
        IPC --> Acc["账号与凭据服务 AccountService / Vault"]
        IPC --> Sync["同步调度 SyncScheduler"]
        IPC --> MailQ["发信队列 MailQueue"]
        IPC --> Search["搜索服务 SearchService"]
        IPC --> Rules["规则引擎 RuleEngine"]
        IPC --> AIGW["AI 网关 AIGateway"]
        IPC --> Agent["Agent 运行时 AgentRuntime"]
        IPC --> Repo["报告与聚合 AggregateService"]
        IPC --> Misc["通讯录/日历/待办服务"]
        IPC --> Migr["迁移与备份 MigrationService"]
        IPC --> Notify["通知与托盘 TrayService"]
        IPC --> Feedback["反馈服务 FeedbackService"]
        Sync --> Imap["IMAP 适配器"]
        Sync --> Pop["POP3 适配器"]
        Sync --> Graph["Graph 适配器"]
        Sync --> Dav["CalDAV/CardDAV 适配器"]
        MailQ --> Smtp["SMTP 通道"]
        MailQ --> Graph
        AIGW --> Redact["脱敏与还原"]
        Agent --> Tools["工具注册表"]
        Tools --> Access["Agent 数据访问层 QueryService / ScopeGuard"]
        Tools --> MailOps["邮件写操作服务"]
        Access --> DB
        Access --> Semantic["语义与实体索引 / 附件文本"]
        MailOps --> DB
        RuleEngine --> MailOps
        AggregateService --> AIGW
        AggregateService --> Access
        AIGW --> Insights["洞察生成 InsightService"]
    end

    subgraph Workers["工作线程 / utilityProcess"]
        Parse["MIME 解析 Worker"]
        Index["索引构建 Worker"]
        Backfill["信封补齐 Worker"]
        Extract["附件文本提取 Worker"]
    end

    Sync --> Parse
    Sync --> Index
    Sync --> Extract
    Migr --> Parse
    Migr --> Extract

    Imap --> FS["邮箱服务商"]
    Smtp --> FS
    Graph --> MS["Microsoft Graph"]
    Dav --> DAVS["CalDAV/CardDAV 服务"]
    AIGW --> LLM["用户配置的 OpenAI 兼容服务"]
    Main --> DB[("SQLite mail.db + FTS5")]
    Main --> Vault[("Windows 凭据保护区（DPAPI）")]
    Main --> Files[("附件与备份目录")]
```

设计要点：

- 渲染进程不直接访问文件系统、数据库与网络；所有数据经 preload 暴露的白名单通道调用主进程服务。`contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`，并设置严格 CSP。
- 主进程承载业务服务与状态机；CPU 密集或可能阻塞的 MIME 解析、索引写入、历史信封补齐放在 `worker_threads` / `utilityProcess`，避免 UI 卡顿。
- 数据访问集中在 Repository 层，SQL 与迁移脚本集中在 `src/main/db/`，服务不直接拼 SQL。
- AI 网关是唯一出站到模型的模块，所有调用统一经过脱敏、重试、超时、用量记录与日志脱敏。

---

## 4. 核心数据模型

### 4.1 关系概览

```mermaid
erDiagram
    ACCOUNTS ||--o{ FOLDERS : has
    ACCOUNTS ||--o{ MESSAGES : owns
    FOLDERS ||--o{ MESSAGES : contains
    ACCOUNTS ||--o{ MESSAGE_THREADS : groups
    MESSAGE_THREADS ||--o{ MESSAGES : includes
    MESSAGES ||--o{ ATTACHMENTS : has
    MESSAGES }o--o{ LABELS : tagged
    RULES ||--o{ RULE_HITS : records
    CONTACTS }o--o{ CONTACT_GROUPS : belongs
    CALENDARS ||--o{ CALENDAR_EVENTS : contains
    MESSAGES ||--o{ TODOS : source_of
    TOPICS ||--o{ TOPIC_MESSAGES : clusters
    MESSAGES ||--o{ TOPIC_MESSAGES : in_topic
    AGENT_SESSIONS ||--o{ AGENT_MESSAGES : contains
    AGENT_SESSIONS ||--o{ AGENT_ACTIONS : proposes
    AI_PROVIDERS ||--o{ TASK_ROUTES : bound
    AI_PROVIDERS ||--o{ AI_USAGE : meters
    REPORTS }o--o{ MESSAGES : cites
```

### 4.2 表结构

字段类型以 SQLite 为准；所有表带 `created_at`、`updated_at`（UTC ISO8601 文本或毫秒整数，统一使用毫秒整数，展示时转本地时区）。

**accounts**

| 字段 | 类型 | 约束与说明 |
|------|------|------------|
| id | TEXT PK | UUID |
| type | TEXT | `imap` / `pop3` / `m365` |
| email | TEXT NOT NULL | 唯一索引 `(email, type, protocol_scope)` |
| display_name | TEXT | 发信显示名 |
| provider_preset | TEXT | 预设标识，如 `qq`、`163`、`gmail`、`m365`、`custom` |
| imap_host / imap_port / imap_security | TEXT / INTEGER / TEXT | security: `ssl` / `starttls` / `none` |
| smtp_host / smtp_port / smtp_security | TEXT / INTEGER / TEXT | 同上 |
| pop3_host / pop3_port / pop3_security | TEXT / INTEGER / TEXT | 仅 POP3 |
| pop3_retention | TEXT | `keep_days` / `delete_now` / `keep_forever` |
| pop3_retention_days | INTEGER | 默认 7 |
| auth_type | TEXT | `password` / `oauth` |
| username | TEXT | 登录名（常与 email 不同） |
| secret_ref | TEXT | 凭据引用键，明文不落库 |
| oauth_provider | TEXT | `microsoft` / null |
| oauth_tenant | TEXT | `common` 等 |
| status | TEXT | `online` / `syncing` / `offline` / `auth_failed` / `config_error` |
| last_sync_at / last_error | INTEGER / TEXT | 最近同步时间与最近错误摘要 |
| syncing_progress | TEXT JSON | 当前文件夹、已处理数、总数（仅同步中） |
| is_default / enabled | INTEGER | 布尔 |
| color | TEXT | 账号标识色 |

**folders**

| 字段 | 类型 | 说明 |
|------|------|------|
| id | TEXT PK | |
| account_id | TEXT FK | |
| remote_path | TEXT | IMAP 文件夹路径；本地文件夹为 null |
| name | TEXT | 显示名 |
| role | TEXT | `inbox` / `sent` / `drafts` / `trash` / `junk` / `archive` / `custom` / `local` |
| delimiter | TEXT | IMAP 分隔符 |
| uidvalidity / uidnext | INTEGER | IMAP 同步基准 |
| unread_count / total_count | INTEGER | 冗余计数，同步与操作后更新 |
| sync_state | TEXT | `idle` / `syncing` / `needs_resync` / `error` |
| last_synced_at | INTEGER | |
| hidden | INTEGER | 系统文件夹可隐藏不删除 |

**message_threads**

| 字段 | 类型 | 说明 |
|------|------|------|
| id | TEXT PK | |
| account_id | TEXT FK | 会话按账号内聚 |
| subject_norm | TEXT | 归一化主题 |
| participants | TEXT JSON | 参与人地址数组 |
| last_message_at | INTEGER | 排序与列表展示 |
| message_count / unread_count | INTEGER | |
| last_snippet | TEXT | 最新邮件摘要片段 |
| merged_manually_disabled | INTEGER | 预留用户拆分（P1） |

**messages**

| 字段 | 类型 | 说明 |
|------|------|------|
| id | TEXT PK | 本地 ID |
| account_id / folder_id / thread_id | TEXT FK | |
| uid | INTEGER | IMAP/POP UID；Graph 为服务端 id 映射 |
| remote_id | TEXT | Graph message id 或 IMAP UID 字符串 |
| message_id | TEXT | RFC Message-ID，去重与引用归并使用 |
| in_reply_to / references | TEXT | 引用链 |
| subject | TEXT | 原文主题 |
| from_json / to_json / cc_json / bcc_json | TEXT JSON | 地址对象数组 `{name,email}` |
| sent_at / received_at | INTEGER | 毫秒时间戳 |
| size_bytes | INTEGER | |
| snippet | TEXT | 纯文本前 160 字 |
| body_text / body_html | TEXT | 正文（按需拉取后填充）；HTML 为未清理原文，渲染前清理 |
| has_attachments / attachment_names | INTEGER / TEXT JSON | 列表展示与附件名检索 |
| flags | TEXT JSON | `{seen, flagged, answered, draft, forwarded, deleted}` |
| importance | TEXT | `high` / `normal` / `low`，AI 重要度 |
| ai_status | TEXT | `none` / `queued` / `processing` / `done` / `failed` / `skipped` |
| ai_summary_json | TEXT JSON | 单封摘要缓存与生成时间、模型、原文版本 |
| ai_summary_stale | INTEGER | 原文变化标记过期 |
| body_loaded | INTEGER | 正文是否已拉取 |
| is_header_only | INTEGER | 仅信封 |
| source | TEXT | `sync` / `import` / `local` |
| raw_path | TEXT | 超大邮件原文落盘路径（可选） |
| content_hash | TEXT | 主题、正文与附件文本的哈希，用于 AI 缓存过期与引用快照 |
| ai_version | INTEGER | AI 元数据版本，摘要、标签、关键信息、实体更新时递增 |
| degraded_flags | TEXT JSON | 缺失项标记，如 `body_missing`、`attachment_unparsed`、`headers_only` |
| data_version | INTEGER | 最近一次变更的数据版本，供 Agent 增量感知 |

索引：`(folder_id, sent_at desc)`、`(account_id, message_id)`、`(thread_id, sent_at)`、`(folder_id, flags)`（以生成列提取 `seen`/`flagged` 或单独布尔列加速）、`(ai_status)`、`(content_hash)`、`(data_version)`。

**attachments**

| 字段 | 类型 | 说明 |
|------|------|------|
| id | TEXT PK | |
| message_id | TEXT FK | |
| filename / content_type | TEXT | |
| size_bytes | INTEGER | |
| content_id | TEXT | 内嵌资源标识 |
| is_inline | INTEGER | |
| local_path | TEXT | 缓存文件路径，按 `attachments/{account}/{message}/` 存放 |
| state | TEXT | `remote` / `downloading` / `local` / `failed` |
| text_status | TEXT | `none` / `queued` / `done` / `skipped` / `failed`，附件文本提取状态 |

**labels / message_labels**

`labels(id, name, color, source, account_id nullable, created_at)`，`source`: `user` / `rule` / `ai`；`message_labels(message_id, label_id, source, created_at, PRIMARY KEY(message_id, label_id))`。AI 标签结果不直接写标签名，而是先写 `message_ai_meta` 的 `category`、`importance`、`confidence`、`reason`，再由写入服务同步为 `source=ai` 的标签关系，用户修正后记录修正样例。

**message_ai_meta（单封邮件的 AI 可读元数据）**

| 字段 | 类型 | 说明 |
|------|------|------|
| message_id | TEXT PK | 与 messages 一对一 |
| category / importance | TEXT | 分类枚举与高/中/低重要度 |
| confidence | REAL | 分类置信度 0–1 |
| reason | TEXT | 分类依据短句（来自模型原文，不参与引用） |
| summary_json | TEXT JSON | 单封/会话摘要结构与生成元数据（模型、时间、原文哈希） |
| key_info_json | TEXT JSON | 待办、截止日期、金额、承诺事项等结构化关键信息 |
| entities_json | TEXT JSON | 抽取出的实体快照（与 entities 表双写） |
| content_hash | TEXT | 生成时依据的原文哈希，与 messages.content_hash 不一致即过期 |
| ai_version | INTEGER | 生成时的 AI 版本 |
| stale / sampled | INTEGER | 是否过期、是否使用了用户修正样例 |
| updated_at | INTEGER | 更新时间 |

**entities / message_entities（语义层实体与关联）**

`entities(id, type, name, normalized, aliases_json, meta_json, created_at)`，`type`: `person` / `org` / `domain` / `project` / `date` / `amount` / `attachment`；`message_entities(message_id, entity_id, kind, snippet, confidence, PRIMARY KEY(message_id, entity_id, kind))`，`snippet` 为命中原文片段。另建 `entity_aliases(entity_id, alias)` 供 P1 别名维护，V1.0 预留空表。

**attachment_texts（附件文本）**

`attachment_texts(attachment_id PK, message_id, status, text, text_len, text_hash, extractor, error, extracted_at)`，`status`: `none` / `queued` / `done` / `skipped` / `failed`；`text` 单附件不超过 2MB 字符，单封累计不超过 10MB；`text_hash` 参与 `messages.content_hash` 计算（关闭附件分析时仅用文件名与大小）。

**message_facts（可查询的邮件事实）**

`message_facts(id, message_id, fact_type, value_text, value_json, due_at, amount, currency, source_snippet, confidence, created_at)`，`fact_type`: `todo` / `deadline` / `amount` / `commitment_them` / `commitment_us` / `unanswered` / `decision`；为按日期、金额、待办类条件检索与洞察统计提供结构化来源，索引 `(fact_type, due_at)`、`(message_id)`。

**agent_data_versions / data_change_log（数据新鲜度）**

`agent_data_versions(key PK, version, updated_at)` 保存全局与分区版本；`data_change_log(id, entity_type, entity_id, change_type, version, created_at)` 保留最近 7 天变更，供增量失效与调试。任何写入事务末尾递增版本并插入日志；索引与语义更新消费日志。

**insights（洞察记录）**

`insights(id, session_id nullable, message_id nullable, report_id nullable, type, title, detail, priority, citations_json, confidence, source, status, created_at)`，`type`: `risk` / `follow_up` / `next_action` / `rule_suggestion`；`source`: `model` / `rule`；`status`: `open` / `accepted` / `dismissed` / `ignored`；采纳动作记录到 `agent_actions` 或待办来源。

**rules / rule_hits**

`rules(id, account_id nullable, name, enabled, sort_order, conditions_json, actions_json, stop_processing, mail_action_on_stop_ai, hit_count, last_hit_at)`；`rule_hits(id, rule_id, message_id, actions_result_json, hit_at)` 保留最近 1000 条或 90 天。

**contacts / contact_groups / contact_group_members**

`contacts(id, name, nickname, emails_json, phones_json, company, title, note, avatar_path, is_auto_collected, created_at)`；`contact_groups(id, name, sort_order)`；`contact_group_members(contact_id, group_id)`。匹配键为邮箱小写归一化。

**calendars / calendar_events / todos**

`calendars(id, account_id nullable, name, color, remote_url, remote_ctag, sync_token, is_primary)`；`calendar_events(id, calendar_id, uid, summary, description, location, start_at, end_at, all_day, rrule, timezone, reminder_minutes, invite_message_id, sequence, source, updated_at)`；`todos(id, title, due_at, priority, status, source_message_id, note, created_by)`。

**topics / topic_messages**

`topics(id, title, summary, start_at, end_at, participants_json, keywords_json, user_renamed, pinned, created_at)`；`topic_messages(topic_id, message_id, added_by)`。事件聚类结果与用户调整均保存在此，后续聚合复用（`added_by` 区分 `auto` / `user`）。

**agent_sessions / agent_messages / agent_actions**

`agent_sessions(id, title, scope_json, pinned, created_at, updated_at, last_message_at)`；`agent_messages(id, session_id, role, content_text, content_json, tool_calls_json, tool_call_id, status, tokens_in, tokens_out, reasoning_tokens, reasoning_text, thinking_enabled, thinking_depth, model, provider_name, created_at)`，`status`: `streaming` / `done` / `interrupted` / `failed`；`reasoning_text` 保存模型返回的思考内容（仅本地会话，可清除，不进入引用校验与摘要缓存）；`thinking_enabled` / `thinking_depth` 记录本次请求实际使用的档位（`off`/`shallow`/`medium`/`deep`）；`agent_actions(id, session_id, message_id, action_type, target_json, payload_json, affected_count, status, result_json, undo_payload_json, confirmed_at, executed_at, created_at)`，`status`: `proposed` / `confirmed` / `cancelled` / `expired` / `executing` / `executed` / `partial_failed` / `failed` / `undone`。

**ai_providers / task_routes / ai_usage**

`ai_providers(id, name, base_url, secret_ref, models_json, default_model, enabled, is_default, input_price_per_m, output_price_per_m, supports_thinking, thinking_profile_json, verified, last_test_at, last_test_result)`；`supports_thinking` 取值 `yes` / `no` / `unknown`，`thinking_profile_json` 保存该服务商的思考参数映射与探测结果（参数名、深度映射、是否返回 `reasoning_content`）；`task_routes(task_type PK, provider_id, model, thinking_enabled, thinking_depth)`，`thinking_enabled` 为 NULL 表示跟随全局，`thinking_depth` 为 NULL 表示跟随全局；`ai_usage(id, provider_id, provider_name_snapshot, model, task_type, thinking_enabled, thinking_depth, tokens_in, tokens_out, reasoning_tokens, tokens_estimated, cost_estimate, status, error_type, duration_ms, created_at)`。

**reports / app_settings / feedback_entries / schema_migrations**

`reports(id, type, title, scope_json, content_markdown, outline_json, citations_json, insight_ids_json, model, provider_name, thinking_enabled, thinking_depth, source_count, created_at, updated_at)`；`app_settings(key PK, value_json)`，包含 `thinking_global_enabled`（默认 false）、`thinking_global_depth`（默认 `medium`）、`attachment_analysis`（默认 true）等；`feedback_entries(id, type, content, screenshot_path, app_version, recent_action_summary, created_at)` 仅存本地，导出时才由用户主动提供；`schema_migrations(version PK, applied_at)`。

### 4.3 全文索引

- `messages_fts` 使用 FTS5 `tokenize='trigram'`，列含 `subject, sender, recipients, body_text, attachment_names`，`content=messages`（外部内容表），以 `rowid = messages.rowid` 映射；中文子串与英文子串均可命中；对少于 3 个字符的查询回退 `LIKE` 或 `unicode61` 辅助表。
- 辅助表 `messages_fts_word` 使用 `unicode61` 分词用于英文整词搜索与排序加权。
- 写入策略：信封入库即写入 `subject/sender/recipients/attachment_names`；正文按需拉取或后台补齐后更新 `body_text`；更新以事务批量提交（每 100 封或 500ms 一次）；导入场景在写入完成后批量建索引。
- 查询构造：把可视化条件与语法解析为结构化查询对象 → 生成 SQL 与 FTS `MATCH` 表达式 → 与 `messages` 表过滤条件（账号、文件夹、时间、标签、标记）组合；结果按 `sent_at desc` 分页。高亮由 FTS `snippet()` 或前端对命中词标记实现。
- 附件文本与实体另建辅助索引：`attachment_texts_fts`（trigram，列 `text`，rowid 映射 `attachment_texts.rowid`）与 `message_entities` 的 `(entity_id, message_id)` 索引，使语义搜索能在附件文本与实体维度匹配，而不污染主消息索引。

### 4.4 面向 Agent 的只读视图

为避免 Agent 工具直接拼接底层表，数据库层提供一组稳定视图，由 `QueryService` 查询：

| 视图 | 内容与用途 |
|------|------------|
| `v_agent_message_card` | 会话与邮件卡片：`message_id`、账号、文件夹、会话、发件人、收件人、主题、时间、摘要片段、标签、AI 分类与重要度、`body_loaded`、附件数、`content_hash`、`stale`、`data_version` |
| `v_agent_thread` | 会话概览：参与人、邮件数、未读数、最后时间、最后发件人方向、是否有未回复、事件归属 |
| `v_agent_sender_stats` | 按发件人地址与域名的统计：邮件数、会话数、未回复数、最近联系时间、最近主题 |
| `v_agent_topic` | 事件及其会话列表、时间跨度、参与人、未决事项计数 |
| `v_agent_todo` | 待办及其来源邮件、截止时间、状态 |
| `v_agent_report` | 报告标题、类型、时间、引用计数、洞察数 |
| `v_agent_attachment` | 附件名、类型、大小、文本提取状态与长度（不直接返回全文） |

视图默认不含 `body_html` 与任何凭据字段；正文文本只在按 ID 读取时返回并受长度限制。视图定义随数据库迁移脚本维护，新增字段只增不改，保证 Agent 工具 DTO 稳定。

---

## 5. 核心模块实现要点

### 5.1 账号接入与凭据

- 预设表 `src/shared/providerPresets.ts`：包含预设的 IMAP/SMTP/POP3 主机端口、加密方式、注意事项（如 QQ/163 需授权码、Gmail 需应用专用密码）、帮助链接。预设只做填充，用户可修改。
- `VaultService` 封装 `safeStorage.encryptString/decryptString`：保存时生成随机 `secret_ref`，密文经 Base64 存入 `secrets` 表或独立加密文件（`secrets` 表只存 `ref`、`cipher`、`updated_at`，密文不进入日志）；读取时按 `ref` 解密返回内存中的字符串。`safeStorage.isEncryptionAvailable()` 为 false 时拒绝保存并抛出可识别错误，禁止明文降级。
- 连通性校验：对 IMAP 执行连接 + `LIST` + `NOOP`；对 SMTP 执行连接 + `EHLO` + `NOOP`（不发信、不验证收件人）；对 POP3 执行 `USER/PASS + STAT`；各自超时 30 秒。校验结果分 `ok`、`auth_failed`、`config_error`、`network_error`、`timeout`。
- Microsoft OAuth：`@azure/msal-node` 的 `PublicClientApplication` 配置 `authority: https://login.microsoftonline.com/common`，使用 `acquireTokenInteractive` 以系统浏览器打开，`redirectUri: http://127.0.0.1:{port}` 动态端口，作用域 `Mail.ReadWrite Mail.Send Calendars.ReadWrite Contacts.ReadWrite offline_access User.Read`；令牌缓存加密存 Vault（MSAL cache plugin 接入 Vault）；刷新失败时抛出 `AuthExpiredError`，由账号服务把状态置为 `auth_failed`。

### 5.2 收信与同步引擎

- 调度：每账号一个 `AccountSyncWorker`，内部串行执行任务队列（首次同步、增量同步、文件夹同步、正文/附件按需拉取、标记同步）。`SyncScheduler` 维护账号级定时器：在线空闲时 IMAP 账号运行 IDLE（`imapflow` `idle()`），收到 `exists`/`expunge`/`flags` 事件触发增量；IDLE 不可用或为 POP3/Graph 时按 60 秒轮询。
- 首次同步流程：连接 → 列出文件夹并匹配 role（按服务端 `\Inbox` 等属性与常见命名表）→ 各文件夹取最近 500 封信封（`ENVELOPE`、`BODYSTRUCTURE`、`FLAGS`、`INTERNALDATE`、`RFC822.SIZE`、附件名）→ 批量写库并归并会话 → 触发规则引擎 → AI 标签入队 → 后台任务继续补齐更早信封（每次 200 封，间隔让出）→ 空闲时按最近优先拉取正文与附件名。
- 增量同步：记录每个文件夹 `uidvalidity` 与 `uidnext`，取 `UID FETCH {lastUid+1}:* (ENVELOPE BODYSTRUCTURE FLAGS INTERNALDATE)`；同时按 `FLAGS` 同步已读/星标变化、按 `EXPUNGE`/搜索缺失 UID 处理服务端删除（本地移入已删除或标记）。`uidvalidity` 变化时该文件夹 `sync_state=needs_resync`，重新拉取最近 500 封后替换旧 UID 映射，旧消息若无匹配 `message_id` 则标记为已删除（保留至清洁任务）。
- 正文按需：`body_loaded=false` 的消息打开会话时，通过 IPC 请求 `fetchBody(messageId)`，使用 `BODY.PEEK[]` 拉取单封 MIME 流，交 `ParseWorker` 解析文本/HTML/附件结构，写库并更新 FTS；解析在 worker 中进行，主进程仅接收结构化结果；同一邮件并发拉取去重。
- 解析安全：单封原始流上限 50MB，超出仅保留头部与文本部分并标记；嵌套 multipart 深度限制 20；附件默认不落盘，用户打开或下载时再拉取并写缓存目录。
- 重试与退避：同步任务失败按 5s、30s、2m、5m、15m 退避；认证失败（IMAP `AUTHENTICATIONFAILED`、Graph 401 且刷新失败）不重试并转 `auth_failed`；网络类错误累计 5 次转 `offline` 并提示。同步取消通过 `AbortController` 断开连接并保存已处理位置。
- 并发与锁：同一账号同一时刻一个连接；对话与规则触发的写操作与同步通过账号级互斥队列串行化，避免 UID 状态竞争；数据库事务获取写锁最多等待 5 秒，超时进入重试。

#### 5.2.1 未读数一致性与云端写回（实现约定）

- 未读基准：文件夹未读数以服务端 `STATUS (MESSAGES UNSEEN)` 为权威值写入 `folders.unread_count`；服务商不支持 `STATUS` 或调用失败时回退本地统计 `SUM(CASE WHEN flags.seen = 0 OR NULL THEN 1 ELSE 0 END)`。`ImapAdapter.openFolder` 在打开目录后附带读取 `unseen`（失败返回 `null`，不阻断同步）。
- 陈旧标记纠正：本地未读邮件数与服务端 `UNSEEN` 不一致时，批量取本地未读邮件的 UID 执行 `UID FETCH (FLAGS)`，把“本地未读但服务端已读”的邮件纠正为已读（只减不增，不会凭空生成未读）；纠正条数记入 `FolderSyncResult.reconciled`。该机制覆盖“在手机端/网页端读过、本地仍显示未读”的场景，也是 163 收件箱未读数长期不变的原因所在。
- 云端写回：客户端标记已读/星标/移动/删除时，先写本地并入 `pending_ops` 队列，随后在每次 `accounts:sync` 开始时先执行 `flush`（`STORE +\Seen`/`-\Seen`、`STORE \Flagged`、`MOVE`），再拉取服务端状态，保证“本地已读不会被云端旧状态覆盖”。认证或网络失败时队列保留，按退避重试；`ImapAdapter` 提供 `markSeen/markFlagged/moveMessage/deleteMessage`，删除统一走“移入已删除目录”，不做直接 `EXPUNGE`。
- 目录计数缓存：`folders.total_count/unread_count` 由统一的 `recountFolderCounts` 在每次本地邮件或目录写操作后重算（标记已读/未读、移动、复制、删除、永久删除、撤销、清空目录、全部标记已读、发信写已发送），不再只在发信与同步路径更新。
- 渲染层刷新：`mail:listFolders` 仍按本地邮件实时统计返回 `unreadCount/totalCount`，因此界面数字与列表始终一致；单封邮件自动已读等轻量操作通过 `refreshFolderCounts()` 只重拉目录 DTO 并就地覆盖计数，不触发整页加载态。演示（mock）模式的目录计数一律由邮件数组推导（`recountMockFolders`），不再使用静态字面量。
- 操作驱动回写：客户端写操作成功后由 `PendingOpsSyncTrigger` 按账号防抖（默认 1.5 秒）合并调度一次后台回写，只建立单账号连接执行 `pending_ops` flush，不做全量同步；同一账号在窗口内的连续操作只触发一次，避免每次点击都建连。
- 队列准入与失败分级：入队前用 `canSyncToServer` 校验消息 `uid` 与源目录 `remote_path`（移动/删除按**本地迁移前**的归属判定），无服务端身份的邮件只本地生效、不入队；执行期把"服务端已无该邮件/目录、UID 失效"归为永久失败（`error_category='invalid_target'`），不再退避空转，网络类失败保留 `pending` 并按指数退避重试，每次同步前通过 `retryNetworkFailures` 给网络失败一次重新入队机会，永久失败不重置。
- 可观测性与告警：同步链路写 `%APPDATA%\MailAgent\logs\sync-YYYYMMDD.log`（按天分文件、保留 7 天、凭据键脱敏、写失败不影响主流程）；出现永久失败或回写通道异常时，主进程通过 `sync:warning` 事件推送 `flush_error` / `ops_failed` 告警，渲染层以 toast 提示并刷新账号状态，避免"本地已生效但云端未同步"无感知。

#### 5.2.2 账号移除与账号数据管理

- 数据模型：迁移 `0014_account_management` 新增 `account_audit_logs`（`account_id`、`account_email` 快照、`action`、`detail_json`、`actor`、`result`、`error_message`、`created_at`），并在 `created_at`、`(action, created_at)` 建索引；审计随数据库长期保留，账号删除后仍可按邮箱快照追溯。
- 删除语义：物理删除（非软删除）。默认账号（`is_default = 1`）不允许删除，作为"当前使用账号"的等价物；单个删除要求 `confirmEmail` 与账号邮箱一致，批量删除要求 `confirmCount` 与 `accountIds` 数量一致。校验通过后在单个事务内清理关联数据并删除账号行，事务外删除 `secret_ref` 对应凭据，最后写入审计（成功与失败都写，审计写失败不回滚主操作）。
- 关联数据清理：按"表存在 + 具有 `account_id` 列"动态发现并删除，覆盖 `messages`、`message_threads`、`folders`、`outbox`、`pop3_uids`、`pending_ops`、`labels`、`rules`、`attachments` 等，返回每表清理条数写入审计明细，避免后续新增账号维度表时遗漏。
- 数据管理查询：`accounts:data` 以账号为主表，用相关子查询统计邮件数、未读数（`flags.seen` 为 0 或缺失）、会话数、文件夹数与占用字节；筛选支持关键字（邮箱/显示名）、协议、状态、启用状态，排序仅接受白名单列（`email`、`created_at`、`message_count`、`unread_count`、`last_sync_at`），分页上限 100，避免拼接注入与全表扫描。
- 编辑与批量更新：仅允许修改 `displayName`、`color`、`enabled`、`isDefault` 四个非敏感字段（邮箱、协议、凭据仍走 `accounts:save`）；将某账号设为默认时在同一事务内清除其它账号的默认标记，保证全局唯一。每次更新记录 before/after 明细。
- 导出与审计查询：`accounts:export` 生成带 BOM 的 CSV（13 列，含统计口径），导出动作本身写审计；`accounts:audit` 支持按账号、动作筛选与分页，动作枚举为 `delete`、`batch_delete`、`update`、`batch_update`、`export`。
- 权限与错误码：本地客户端无角色体系，由主进程承担权限校验（默认账号保护、确认一致性、字段白名单、查询白名单），统一返回 `FORBIDDEN`（默认账号/越权）、`VALIDATION_ERROR`（参数与确认不一致）、`NOT_FOUND`（账号不存在）、`CONFLICT`（事务或数据库异常）、`INTERNAL_ERROR`（未预期异常）。

### 5.3 发信队列

- 状态机与 PRD 9.1 一致，队列表复用 `outbox`（或 `messages` 中 `folder_id = outbox 虚拟文件夹` + `send_state` 字段）：`outbox(id, account_id, draft_json, attachments_json, state, attempts, next_attempt_at, last_error, smtp_message_id, created_at)`。
- 发送流程：写信保存 → 写入草稿/outbox → 校验收件人与附件 → `state=queued` → `MailQueue` 取出置 `sending` → 按账号通道发送：IMAP 账号用 `nodemailer` SMTP；M365 用 Graph `POST /me/sendMail`（附件小于 3MB 走 JSON，超过走 draft + uploadSession，V1.0 可先限制 Graph 账号附件 ≤ 3MB 并明确提示，P1 补 uploadSession）→ 成功后写入已发送（IMAP `APPEND` 到已发送文件夹并打 `\Seen`，或本地写入）→ `state=sent`。
- 错误分类：`nodemailer` 返回码与 Graph 错误映射为 `permanent`（5xx、收件人不存在、内容被拒）、`temporary`（4xx、网络、429）、`auth`（认证失败）、`too_large`（附件超限）、`ambiguous`（命令已发出但等待响应超时）。`ambiguous` 不自动重试，界面提示用户到已发送核对。
- 定时发送由 `SchedulerService` 每分钟扫描到期项，转 `queued`；启动时检测已过期定时项弹出确认。
- 写已发送与更新本地状态放在同一事务，写服务端已发送失败不回滚发送成功状态，而是记录 `sent_append_failed` 供重试回写。

### 5.4 Graph、CalDAV/CardDAV 与 POP3 适配

- Graph：邮件列表使用 `/me/mailFolders/{id}/messages?$top=50&$select=...`，增量使用 `/me/mailFolders/{id}/messages/delta` 保存 `deltaLink`；标记修改用 PATCH；移动用 POST move；删除用移动到 deleteditems；发送用 `/me/sendMail`；附件按需获取 `/$value`。日历 `/me/events`（或 `/me/calendars`）、联系人 `/me/contacts`。所有 Graph 调用统一封装 `GraphClient`，处理 429 `Retry-After` 与 5xx 重试。
- CalDAV/CardDAV：`tsdav` 完成 `.well-known` 与 principal、calendar-home-set 发现；同步使用 `sync-token`/`ctag` 判断变化，`calendar-query` 拉取未来 90 天至过去 1 年的 VEVENT；`ical.js` 展开 RRULE（只展开展示窗口内实例，不落库全部展开实例）；冲突按设置策略执行，最后写入者以本地 `updated_at` 与服务端 `lastmodified` 比较。只读集合在写操作前检查权限并在界面禁用编辑。
- POP3：连接后 `UIDL` 取全量列表与本地 `pop3_uids` 集合比对；对新 UID 执行 `RETR` 下载并解析，写库同时记 UID；按保留策略决定 `DELE` 时机（本地写库提交之后）；连接超时 30 秒，断线重连一次。POP3 账号不参与文件夹与服务端标记同步。

### 5.5 规则引擎与 AI 标签流水线

- 规则匹配：新消息本地落库并归并会话后，在事务外同步执行 `RuleEngine.evaluate(message, account)`；条件求值为纯函数，便于单元测试；动作按列表顺序执行，`stop_processing` 立即终止后续规则；动作调用统一 `MailOpsService`，先写本地再入待同步队列。历史运行复用同一求值器，分批 100 封执行并发布进度事件，支持取消。
- AI 标签队列：`AiLabelQueue` 为持久化队列表（`ai_jobs(id, type, target_ids_json, status, attempts, created_at, updated_at)`）或复用 `messages.ai_status` 扫描；每次取 `ai_status=queued` 的 20 封，排除 `stop_processing` 跳过项，截断每封正文至 1500 字，构造系统提示与 JSON schema（`category` 枚举、`importance`、`confidence`、`reason`），要求 `response_format: json_object`（服务商不支持则用强提示并宽松解析）；返回逐封校验枚举与范围，置信度 < 0.6 写 `ai_labels` 不落正式标签并置 `needs_review`；用户修正写入 `ai_correction_samples`（本地表，最多 20 条，可关闭），后续请求以少样本形式加入。
- 兜底：AI 不可用时使用关键词与规则表（`keywordCategoryMap`）给出分类并标注来源 `fallback`；标签不覆盖用户标签与规则标签。

### 5.6 AI 网关

- 接口抽象：`AIGateway.chat({taskType, messages, tools?, responseFormat?, stream, signal, thinking?})` 解析层级为单次请求 `thinking` → 任务路由 `task_routes.thinking_enabled/thinking_depth` → 全局设置 `app_settings`，得到 `provider + model + thinkingEnabled + thinkingDepth`，读取 Vault 解密 Key 构造请求；返回异步迭代器（`text`、`reasoning`、`tool_calls` 三类增量）与最终 `usage`。
- OpenAI 兼容细节：使用 `baseURL + /chat/completions`；部分兼容服务不返回 `usage` 时按 `tiktoken` 近似或字符估算并标 `tokens_estimated=true`；流式按 SSE 解析 `data:` 行，处理 `[DONE]`；工具调用按 `delta.tool_calls` 累积；思考内容从 `delta.reasoning_content`（或 `delta.reasoning`，按 profile 配置）单独累积，不混入最终正文；JSON 模式失败自动重试 1 次并追加格式纠正提示。
- 思考参数映射：`src/main/services/ai/thinkingProfiles.ts` 维护 profile：`{ params: { <paramName>: valueByDepth }, depthMap, emitsReasoning }`。常见形态包括发送 `reasoning_effort: low|medium|high`、发送 `enable_thinking: true` 与 `thinking_budget`、以及只能通过选择推理型模型开启（如 `deepseek-reasoner` 一类，关闭时切换至普通模型）。三档深度 `shallow/medium/deep` 默认映射为推理预算 `512 / 2048 / 8192` 或等效参数，具体数值作为常量集中配置并在说明中标注"参考值"；profile 未覆盖的服务商使用"提示约束"方式（在系统提示加简短推理指令）并标记 `mapped=false`；`supports_thinking=no` 时即使开启思考也不发送任何参数，只展示"当前模型不支持思考模式"。
- 能力探测：配置测试时可选发送一次最小思考探测请求（`max_tokens` 足够小、带 profile 参数与流式），成功且返回思考内容则 `supports_thinking=yes`，报 400 参数错误则记 `no`，其他错误不改变 `unknown`；用户可在配置中手动指定，探测结果与耗时写入 `last_test_result`，不写入用量正式统计。
- 超时与重试：连接 10 秒；非思考模式首字 30 秒、总 120 秒；思考模式首字（含思考内容）60 秒、总 180 秒（聚合报告可 240 秒）；超时重试 2 次，退避 1s、3s，尊重 `Retry-After`；`AbortSignal` 取消立即中止；同一配置并发上限 2（可配置）；模型不支持工具调用或思考参数返回 400 时立即降级并提示，不重复重试同一无效参数。
- 用量：每次请求结束（成功或失败）写 `ai_usage`，记录输入、输出、思考 token 与耗时；思考 token 优先取 `usage.completion_tokens_details.reasoning_tokens` 或 `usage.reasoning_tokens`，缺失时按思考文本字符估算并标 `tokens_estimated=true`；费用计算按 provider 单价，未设单价费用为空。
- 脱敏：`RedactionService.redact(text)` 在构造请求前执行，正则可配置（手机号 `1[3-9]\d{9}`、18 位身份证、16–19 位连续数字、邮箱），替换为 `【手机号_1】` 风格占位并返回 `mapping`；响应文本、思考文本与工具参数摘要进入 UI、日志或数据库前均经 `restore(text, mapping)`；mapping 仅在本轮内存存在。附件文本在 worker 提取完成后，发送给模型前同样走脱敏。
- 配置测试：`POST /chat/completions` 最小请求（`max_tokens: 1`）或 `GET /models`；错误分类映射到 PRD 10.2 的枚举并返回给界面；模型列表获取后可按名称规则（含 `reasoner`、`thinking`、`o1`、`o3` 等关键词）给出思考能力建议，最终以探测或手动指定为准。

### 5.7 Agent 运行时

- 循环实现：`AgentRuntime.run(sessionId, userText, scope, thinkingOverride?)`：
  1. 组装上下文：系统提示（角色、可用工具、范围约束、引用规则、隐私约束、语言要求、无依据不推测）+ 最近 10 轮对话摘要 + 用户消息 + 范围描述 + 带入邮件摘要 + 当前 `data_version` 与数据截至时间；将工具定义（JSON Schema）随请求发送。
  2. 解析思考设置：单次覆盖 → 任务路由 `agent_chat` → 全局设置；若 `supports_thinking=no` 则强制关闭并在首包事件中提示降级；调用 `AIGateway.chat` 流式获取 `reasoning`、`text` 与 `tool_calls`；`reasoning` 增量通过 IPC 事件 `agent:thinking_delta` 推送并计入思考耗时，`text` 增量经 `agent:delta` 推送；思考内容与正文分别累计。
  3. 若存在工具调用：只读工具直接执行（经 `ToolRegistry` 参数校验后调用 `QueryService`，由后者与 `ScopeGuard` 强制叠加范围过滤；限制 `read_messages` 每次 ≤50 封、单封正文截断、会话级累计读取上限与上下文文本预算 60k 字符，超出时优先保留选中与高相关邮件并淘汰低相关正文）；写工具不执行，创建 `agent_actions` 记录状态 `proposed` 并通过 IPC 推送确认卡片，等待渲染进程回传 `confirm/cancel`（Promise 挂起，带 10 分钟超时与窗口关闭失效）。
  4. 确认后 `MailOpsService` 执行并把结果与失败明细返回；取消返回"用户已取消"。
  5. 工具结果作为 `role=tool` 消息追加，继续请求模型；工具结果附带 `data_as_of` 与是否降级；若期间 `data_version` 变化，在下一轮系统提示中说明"数据已更新"；达到 8 轮模型请求或 20 次工具调用则停止并生成阶段总结，询问用户是否继续。
  6. 最终文本经引用校验后写入 `agent_messages`（含 `reasoning_text`、`reasoning_tokens`、思考档位），调用 `InsightService` 生成"建议与洞察"卡片并在正文末尾追加，更新用量与状态；任何一步异常走错误卡片路径，保留已生成内容，状态置 `failed` 或 `interrupted`。
- 工具与数据分层：`ToolRegistry` 只依赖 `QueryService`（只读）与 `MailOpsService`（写）两个接口，不直接引用 Repository 或数据库连接；新增工具（语义搜索、附件文本读取、实体概况）只需注册查询描述与 DTO，不新增 SQL 散落在运行时。
- 范围强制执行：`ScopeGuard` 在工具层校验目标邮件 ID 的 `folder_id/account_id/sent_at/label` 是否落在 `scope_json` 内；查询类工具把范围下推到 `QueryService` 的 SQL 条件；越权返回结构化错误，模型得到错误后可修正或放弃；写操作同样校验。
- 引用校验：`CitationValidator` 收集本轮工具返回的邮件 ID 映射，解析模型文本中的 `[n]`；合法保留并替换为可点击标记，非法剔除；思考内容不参与引用解析；报告与洞察生成后对每段检查是否存在引用，缺失的段落在写入前改写。
- 取消与恢复：渲染进程发送 `agent:stop` → AbortController 中止当前请求；已生成文本与思考内容保存为 `interrupted`；应用重启时扫描 `status=streaming` 的消息置 `interrupted`。
- 对话持久化：消息增量只在前端内存中累积（正文与思考分别缓冲），完成或中断时整体落库；用户消息先落库再请求，避免丢失；`reasoning_text` 仅本地保存，可随会话或单条清除。

### 5.8 摘要、起草、聚合与报告

- 任务输出均定义 JSON Schema 并在网关层做校验与修复（去除代码块围栏、截取首个完整 JSON、字段缺失给默认空数组）；失败重试一次；思考模式只影响生成过程，不改变输出约定，思考内容不进入解析与引用。
- 摘要：`SummaryService` 分单封、会话、批量三种构造器。单封截断 8k 字符优先首尾；会话默认最近 20 封正文加更早邮件的一句话摘要；批量每 10 封一组并发 2 组；上下文按预算纳入附件文本（单附件 ≤ 2k 字符、单次总计 ≤ 8k 字符，标注"来自附件：文件名"）；结果写入 `message_ai_meta.summary_json` 并记录 `content_hash` 与 `ai_version`，过期判定以哈希不一致为准；可按路由设置使用思考模式。
- 起草：`DraftService` 输入上下文、语气、长度、语言、用户要点，可附带附件文本片段；输出正文纯文本或简单 HTML；遵循任务路由 `draft_polish` 的思考设置；调用 `create_draft` 工具时只生成预览，用户点击"插入编辑器"才由渲染进程写入写信窗口并保存草稿。
- 事件聚类：`TopicClusterService` 先以规则聚类：归一化主题核心词（去前缀、停用词、数字与日期），同一核心词或高相似度（编辑距离/Jaccard 阈值）且参与人重叠、时间差 ≤ 14 天的会话合并；再结合 `entities`/`message_entities` 中的公司、人物与项目实体修正参与人重叠判断；聚类结果交给模型命名与生成摘要；用户手动调整写入 `topics` 并设 `user_renamed`/`added_by=user`，后续聚类保留用户结果。聚类只在本地对已同步会话执行，按需触发。
- 聚合统计：时间分桶、发件人统计、未回复判定（会话最后一条方向）全部在 SQL 层完成，并与 `message_facts` 中的截止日期、承诺与待办交叉校验；模型只负责归纳与报告撰写，避免让模型做精确计数。
- 报告：`ReportService` 两步生成：先输出结构化大纲（章节与要点 JSON，含"建议与洞察"章节），再逐节调用模型生成带引用正文；大纲与正文分步可降低单次输出过长失败率；生成后由 `InsightService` 产出洞察并写入 `insights` 表，报告存 `insight_ids_json`；结果存 `reports` 表并记录引用映射与各引用邮件的 `content_hash` 快照；生成遵循 `aggregate_report` 路由的思考设置。
- 语义搜索与洞察的完整实现见 5.12。

### 5.9 通讯录、日历、待办与迁移

- 通讯录：本地 CRUD；vCard 用 `vcf` 解析多值字段，CSV 解析用 `papaparse` 处理引号与编码，先检测 UTF-8 BOM 与中文 GBK 解码；邮箱归一化小写作为去重键。
- 日历：`calendar_events` 存储 RRULE 原文，界面查询时用 `ical.js` 展开窗口内实例；提醒由 `SchedulerService` 统一轮询（每分钟）触发系统通知；ICS 解析 `ical.js`，`METHOD=CANCEL` 按 `UID` 匹配提示移除。
- 迁移：EML 用 `mailparser` 逐文件解析；MBOX 用流式按行拆分 `From ` 边界（处理 `>From ` 转义与 Content-Length），每批 100 封写入事务并异步建索引；失败记录收集为 CSV；重复判定按 `messages.message_id` 查询与 `(subject, from, sent_at)` 兜底。备份包使用 `adm-zip` 或 `yauzl/yazl` 生成 zip，内容为数据库导出 JSON/SQL、附件缓存目录、配置文件（脱敏）与 manifest.json；恢复先解压至临时目录校验 manifest 与版本，再事务替换。
- 附件缓存与清洁：缓存目录按账号与邮件分层；设置中显示占用；清缓存只删 `state=local` 且非导入邮件的缓存文件；导入邮件若正文与附件存于数据库则不删源文件。

### 5.10 渲染层与双主界面

- 单主窗口内以路由或视图状态切换 `MailView` 与 `AgentView`，两者保持挂载（`display:none` 切换）以保留滚动与选中；状态用 Zustand store 分片：`mailStore`（账号、文件夹、列表、选中、会话）、`agentStore`（会话、消息流与思考缓冲、上下文、卡片、思考开关与当前深度）、`settingsStore`、`uiStore`。
- 写信为独立 `BrowserWindow`（或同窗口路由，V1.0 可用独立窗口），通过 IPC 传递草稿对象；关闭前查询脏状态。
- 列表数据通过分页 IPC（`mail:listMessages`）获取，主进程做过滤排序与分页，前端虚拟滚动；新邮件事件经 `mail:messageUpserted` 推送增量更新 store。
- 邮件 HTML 渲染：主进程返回的 `body_html` 在渲染进程经 `DOMPurify`（仅允许安全标签与 `http/https/mailto/cid` 链接与受控 `style`）清理后插入；`img` 的远程地址在未允许时替换为占位；`cid:` 通过 `mail:getInlineAttachment` 转为 `blob:` 或自定义协议读取本地缓存；所有外链点击拦截并由主进程 `shell.openExternal` 打开前展示目标。
- 编辑器：TipTap 配置只保留 PRD 4.1 列出的节点与标记，粘贴事件走清洗管道；发送时生成 `multipart/alternative`（text + html）与附件。
- 思考过程渲染：`agent:thinking_delta` 增量写入独立的 `reasoning` 缓冲，以折叠面板展示"思考中 · 已思考 Ns"，结束后折叠并保留"思考过程"入口与耗时/token；正文与思考互不串联渲染；用户展开查看时不做额外网络请求。摘要与报告卡片复用同一折叠组件。
- 洞察与反馈：消息与报告末尾渲染"建议与洞察"卡片（优先级、依据、引用、操作按钮与有用/无用标记）；"反馈"入口在设置与托盘菜单提供，提交走 `feedback:submit` 只写入本地。
- CSP：`default-src 'self'; img-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'none'`，渲染进程不直接发起 AI 请求。
- 右键菜单：`FolderContextMenu`（目录树）、`MessageContextMenu`（单封/多封）、`MailListContextMenu`（列表空白区）统一基于 `AnchoredContextMenu`（fixed 定位 + Radix `DropdownMenu`，`side=right`、`align=start`、`collisionPadding=8`）渲染；可用性由 `getFolderMenuPermissions` 与 `getMessageMenuState` 依据目录角色、选中数量、账号一致性推导，禁用项不隐藏；行级 `contextmenu` 预处理 `preventDefault + stopPropagation`，空白区菜单因此不会与行菜单叠加；菜单关闭依赖 Radix 外部点击或 `Esc`，不注册全局监听。
- 删除链路：`MailListPane`（行菜单 / `Delete` / 工具栏）、`ReadingPane`（阅读区按钮）统一派发到 `MailPage` 的 `requestDelete`，由当前目录角色决定行为：非"已删除"目录走 `delete`（move 到 trash）+ 8 秒「撤销」（`restore`）；"已删除"目录走 `purge` 二次确认且不提供撤销；`Shift+Delete` 在非"已删除"目录被降级为 `delete`。批量执行逐条调用 `mail:applyAction`，成功后调用 `loadMailbox()` 并递增 `refreshTick` 刷新列表与计数，失败按成功数聚合为全成功/部分失败/全失败三档提示；部分失败仅对已成功 ID 提供撤销并清理勾选。
- 弹层层动画：`Dialog` / `Sheet` 只保留进入动画，不使用 `data-closed` 退场动画。Radix `Presence` 依赖 `animationend` 卸载，退场动画未推进时遮罩会残留并拦截点击，因此关闭即卸载。
- 列表视图过滤：`matchesFolderKey` / `selectVisibleMessages` 在标签视图、智能视图与标签映射目录中排除 `trash` 目录邮件；主进程 `mail:listMessages` 在带 `label` 或非 `all` 智能视图查询时追加 `m.folder_id NOT IN (SELECT id FROM folders WHERE role = 'trash')`，保证删除后列表即时移除。
- 文件关联与外部打开：安装包通过 `electron-builder` 的 `fileAssociations` 注册 `.eml`（ProgId `MailAgent.EML`，按用户写入 `HKCU\Software\Classes`，无需管理员权限），卸载时由 `build/installer.nsh` 的 `customUnInstall` 在"默认值仍指向本应用"时删除关联、移除 `OpenWithProgids` 登记并用 `DeleteRegKey /ifempty` 清理空键。
- 启动入参与单实例：主进程从 `process.argv` 提取首个存在的 `.eml` 路径（跳过开关参数、去除引号），交给 `readEmlPayload` 用 `mailparser` 解析（50 MB 上限、正文截断标记）；`requestSingleInstanceLock` 失败即退出，`second-instance` 事件中优先转发 `.eml` 路径再到 mailto，既有窗口被还原并聚焦；窗口未就绪时先暂存，`loadApp` 完成后投递。
- 外部邮件展示：主进程通过 `eml:open` 推送载荷，渲染层 `EmlPreviewDialog` 只读渲染（HTML 经 `sanitizeMailHtml` 清理），并在挂载时调用 `eml:current` 拉取一次，覆盖"推送早于订阅"的启动竞态；外部邮件不入库、不参与搜索与同步。
- 打包边界：渲染层依赖（React、Radix、Tiptap、Recharts、Zustand、Lucide 等）全部下沉 `devDependencies`，由 Vite 打包进 `out/renderer`；`app.asar` 仅保留主进程与 worker 的运行时依赖（better-sqlite3、imapflow、mailparser、nodemailer、mammoth、pdf-parse、read-excel-file、@azure/msal-node、zod），asar 条目由 18,596 降至 4,048。

### 5.11 IPC 契约（节选）

通道命名 `<domain>:<action>`，全部经 preload 白名单暴露并做参数运行时校验（zod）。主要通道：

| 通道 | 方向 | 参数与返回 |
|------|------|------------|
| `accounts:list` / `accounts:save` / `accounts:test` | 邀请 | 账号 DTO；测试返回校验结果分类 |
| `accounts:oauthStart` | 邀请 | 返回授权 URL 与状态，结果事件 `accounts:oauthResult` |
| `mail:listMessages` | 邀请 | 查询条件与分页，返回行与总数；带 `label` 或非 `all` 智能视图时排除 `role='trash'` 目录邮件 |
| `mail:getThread` / `mail:fetchBody` | 邀请 | 会话 DTO；正文拉取结果 |
| `mail:applyAction` | 邀请 | `messageId`、`action`（`seen`/`flagged`/`move`/`copy`/`delete`/`purge`/`restore`）、`value`、`folderId`，返回 `opId`、`affected` |
| `mail:folderAction` | 邀请 | 目录 `create`/`rename`/`delete`/`empty`/`markSeen`，返回目录 DTO |
| `mail:label` | 邀请 | `messageIds`、`labelName`、可选 `value`（false 为移除），返回 `{ updated, failed }` |
| `mail:print` | 邀请 | 主题、发件人、收件人、时间文案与 `html`/`text` 正文，返回 `{ printed }`；主进程以隐藏窗口加载 A4 页面并调用 `webContents.print` |
| `eml:current` | 邀请 | 无参；返回待展示的 `.eml` 载荷（读取后清空），用于渲染层挂载后兜底拉取 |
| `eml:open`（事件） | 主进程 → 渲染 | 推送解析后的 `.eml` 载荷：文件路径、主题、收发件人、时间、`text`/`html` 与 `truncated` 标记 |
| `send:queue` / `send:retry` / `send:cancel` | 邀请 | 草稿 DTO 等 |
| `search:query` / `search:semantic` | 邀请 | 结构化条件或自然语言查询，返回分页结果、命中原因、意图解析与降级标记 |
| `ai:providers:*` / `ai:test` / `ai:usage` | 邀请 | 配置 CRUD（不返回明文 Key，含思考能力与全局思考设置）、测试与探测结果、汇总（含思考 token） |
| `agent:send` / `agent:stop` / `agent:confirmAction` | 邀请 | 会话 ID、文本与可选思考覆盖 / 动作 ID 与决策 |
| `agent:event`（主→渲染推送） | 推送 | `thinking_delta`、`thinking_done`、`delta`、`tool`、`actionCard`、`insight`、`dataUpdated`、`usage`、`done`、`error`、`interrupted` |
| `insights:action` | 邀请 | 洞察 ID 与动作（转待办、起草、规则草稿、忽略、有用/无用） |
| `aggregate:*` / `reports:*` | 邀请 | 聚合、洞察、报告生成与保存 |
| `feedback:submit` / `feedback:list` / `feedback:export` | 邀请 | 本地反馈记录提交、列表与导出文本（不上传） |
| `migration:*` / `backup:*` | 邀请 | 导入、备份与恢复进度 |
| `settings:get` / `settings:set` | 邀请 | 设置读写 |
| `logs:openDir` / `diag:export` | 邀请 | 打开日志、导出诊断包 |

### 5.12 数据底座、语义搜索与 Agent 数据访问

#### 5.12.1 数据写入与新鲜度

- 所有写路径（同步、导入、规则、用户操作、AI 任务）经 `MailWriteService` 包装在同一事务：写主表与 AI 元数据 → 计算 `content_hash` → 插入 `data_change_log` → 递增 `agent_data_versions` → 提交 → 事务提交后向事件总线投递失效事件，由索引 Worker 与 `AgentViewInvalidator` 消费。禁止业务代码直接写 `messages` 或 `message_ai_meta`。
- `content_hash` 计算：`sha256(subject + "\n" + body_text + "\n" + 附件文件名与大小 + "\n" + attachment_texts.text_hash)`；关闭附件内容分析时不含附件文本哈希。AI 任务写入 `message_ai_meta` 时记录生成时哈希；查询读取时若与 `messages.content_hash` 不一致则返回 `stale=true`，摘要、洞察与报告遇到过期重新生成或提示刷新。
- 增量索引：索引 Worker 按 `data_change_log` 游标更新 FTS、`attachment_texts_fts`、`message_entities` 与统计缓存；单条失败重试 3 次后标记并写诊断日志，不阻塞主流程；"重建索引"命令触发全量重建并上报进度。语义索引更新延迟目标 ≤ 5 秒。
- 备份恢复与迁移完成后统一重算 AI 可读字段、实体与索引；补齐期间 `degraded=true` 并标注缺失字段。

#### 5.12.2 QueryService 接口与 DTO

`QueryService` 是 Agent 工具与 AI 服务的唯一只读入口，所有方法第一个参数为 `scope` 或资源归属校验，内部强制下推范围过滤（账号、文件夹、时间、标签、选中邮件、会话），SQL 一律参数绑定。

| 方法 | 返回 DTO 要点 |
|------|---------------|
| `getMessageCards({ids, scope, fields})` | 信封、账号、文件夹、会话、发件人、主题、时间、摘要片段、标签、AI 分类与重要度、附件数、`bodyLoaded`、`stale`、`degraded` |
| `readMessages({ids, scope, maxCharsPerMessage, totalBudget})` | 正文纯文本与附件文本片段，带 `truncated` 与字符数，总预算超限按相关性淘汰低优先邮件 |
| `getThread({threadId, scope})` | 会话内邮件序列、方向（我方/对方）、最后发件人、未回复判定、参与人、事件归属 |
| `searchMessages({query, mode, scope, filters, limit, cursor})` | 结果卡片、命中原因、意图解析详情、`total`、`cursor`、`dataAsOf` |
| `aggregate({dimension, scope, range, granularity})` | SQL 层统计（时间桶、发件人、域名、事件、未回复、待办、截止日期）；`dimension=insight` 时返回规则型洞察原料 |
| `getEntityOverview({type, idOrName, scope})` | 实体概况、邮件数、未回复数、最近联系、近期摘要、关联会话、待办、报告 |
| `listResources({type, scope, filter, limit, cursor})` | 待办、报告、附件文本、事件列表等分页资源 |

- 统一返回包裹 `{ data, total, truncated, dataAsOf, dataVersion, degraded, missingFields }`；游标分页默认 50，工具可低至 20；每次调用写 `tool_audit_log(tool_name, params_digest, result_count, duration_ms, scope_kind, degraded, created_at)`，不记录正文与完整参数值。
- 查询在 worker 中执行，超时 3 秒返回 `QUERY_TIMEOUT` 并建议缩小范围；数据库锁冲突重试 1 次；所有工具参数用 zod 校验并做字段白名单，拒绝 `body_html`、凭据字段、内部路径。
- 写路径独立：Agent 写工具只能生成 `agent_actions` 提案，确认后由 `MailOpsService` 执行并写 `data_change_log`；QueryService 不提供任何写方法，也不向 Agent 暴露 SQL 执行接口。

#### 5.12.3 语义搜索实现

1. 判定：语义开关开启且查询长度 ≥ 4 字时进入语义路径，否则复用 5.2 的关键词混合查询。
2. 意图解析：调用任务路由 `agent_chat`（可配置低温度、JSON 模式），系统提示注入当前时间与时区，要求返回 `{timeRange, people[], topics[], attachment:{names[], types[], contentKeywords[]}, actions[], keywords[], filters:{unread, hasAttachment, label}}`；解析超时 6 秒或失败回退关键词并标 `fallback=true`。
3. 实体映射：`people/topics` 先匹配通讯录与 `entities`（按 `normalized` 与别名），命中则按实体关联过滤或加权；未命中词加入关键词扩展；`actions` 映射为结构化过滤（如未回复走 `v_agent_thread`，截止日期走 `message_facts`）。
4. 混合检索：并行查询 `messages_fts`、`attachment_texts_fts`、`message_entities` 与结构化过滤，合并去重；排序权重为附件名/主题 > 附件文本/AI 摘要 > 正文，叠加时间衰减、星标、已回复与重要度；结果写回命中原因字段。
5. 可选重排：候选 ≤ 50 时让模型对候选重排并给出原因短句，禁止增删候选；失败保留规则排序。
6. 缓存：解析结果缓存 10 分钟，键为 `sha256(query + scope_fingerprint + data_version)`；数据版本变化自动失效；解析请求同样经脱敏。
7. 降级：模型不可用、未配置、限流或解析结果为空时，回退关键词检索并在结果头部标注"语义解析不可用，已展示关键词结果"。

#### 5.12.4 附件解析流水线

- 入队：附件下载完成且 `attachment_analysis=true` 时写入 `attachment_texts(status=queued)` 并投递 `ExtractWorker`；支持的扩展名与 MIME 与 PRD 12.5 一致；单附件文本上限 2MB 字符、单封累计 10MB 字符，超出标 `skipped` 并记录原因。
- 提取：`ExtractWorker` 按类型调用 `pdf-parse`、`mammoth`、`xlsx` 或原生解码，成功写 `text`、`text_len`、`text_hash`，更新 `attachments.text_status=done`；加密文件、可执行文件、无文本 PDF、解析异常分别标 `skipped`/`failed` 与 `error`。
- 联动：提取完成后重新计算 `messages.content_hash` 并递增 `ai_version`，标记已有摘要过期；索引 Worker 更新 `attachment_texts_fts` 与实体；单封邮件正文拉取与附件解析互不阻塞。
- 隐私与开关：提取文本只存本地，日志不记录文本；关闭开关时删除 `attachment_texts.text` 并将状态置 `skipped`，仅保留附件名与类型参与检索；备份默认包含提取文本（仅本地），恢复后按开关状态校验。

#### 5.12.5 洞察生成（InsightService）

- 输入：范围统计（`aggregate`）、`message_facts`、`v_agent_topic`、会话摘要与报告章节；先生成规则型洞察（未回复会话、临近截止、长期未联系、承诺到期、金额待确认），再在模型可用时补充归纳型洞察；模型返回 JSON `{type, title, detail, priority, confidence, citations[]}`，经 `CitationValidator` 校验与同目标去重后写入 `insights`。
- 约束：统计型结论必须取自 `aggregate` 的返回值，若模型文本与统计不一致，以统计值为准并重写该条；无有效引用的归纳型洞察不展示；`source` 标注 `model` 或 `rule`。
- 采纳动作由 `InsightActionController` 分发：转待办 → `create_todo` 确认卡片；据此起草 → `DraftService` 预览；规则草稿 → 只填充到规则编辑页不保存启用；忽略与有用/无用更新 `insights.status` 并写入本地样例表。所有写入记录到 `agent_actions` 与日志。

#### 5.12.6 反馈与试用记录

- `FeedbackService` 在本地保存反馈类型、文字、可选截图路径、应用版本与最近 10 条动作摘要（只含动作类型与时间，不含邮件内容）；导出时生成文本或 zip 由用户手动复制给作者，不上传任何服务器。
- 截图仅在用户主动选择时复制到本地反馈目录；导出时可勾选是否包含。清除全部数据时一并删除反馈目录与截图。

---

## 6. 关键时序

### 6.1 添加 IMAP 账号与首次同步

```mermaid
sequenceDiagram
    participant U as 用户
    participant R as 渲染进程
    participant A as AccountService
    participant V as Vault
    participant S as SyncScheduler
    participant I as IMAP 适配器
    participant W as ParseWorker
    participant D as SQLite
    participant AI as AiLabelQueue

    U->>R: 选择预设并填写凭据，点击测试
    R->>A: accounts:test
    A->>I: 连接与登录校验
    I-->>A: ok / 错误分类
    A-->>R: 校验结果
    U->>R: 点击保存并收信
    R->>A: accounts:save
    A->>V: 加密保存密码，得到 secret_ref
    A->>D: 写入 accounts(status=syncing)
    A->>S: 调度首次同步
    S->>I: 列出文件夹并取最近 500 封信封
    I-->>S: 信封批次
    S->>D: 批量写入 messages/folders/threads 与 AI 可读字段
    S->>D: 递增 data_version 并写变更日志
    S->>W: 触发规则引擎、AI 标签入队与附件文本提取
    S-->>R: 推送同步进度事件
    S->>D: 更新 status=online 与 last_sync_at
    S-->>R: 推送 online 状态
```

### 6.2 发送邮件

```mermaid
sequenceDiagram
    participant U as 用户
    participant R as 写信窗口
    participant Q as MailQueue
    participant M as SMTP/Graph 通道
    participant D as SQLite
    participant FS as 服务端已发送

    U->>R: 点击发送
    R->>Q: send:queue(draft)
    Q->>D: 写入 outbox(state=queued)
    Q->>D: outbox→sending
    Q->>M: SMTP 发送 / Graph sendMail
    alt 成功
        M-->>Q: 接受
        Q->>D: outbox→sent，写入已发送
        Q->>FS: IMAP APPEND 到已发送文件夹
        Q-->>R: 发送完成事件
    else 临时失败 4xx
        M-->>Q: 临时错误
        Q->>D: outbox→retry(等待退避)
    else 永久失败 5xx
        M-->>Q: 永久错误
        Q->>D: outbox→failed(错误分类)
        Q-->>R: 失败通知
    else 响应超时
        Q->>D: outbox→ambiguous(可能已发送)
        Q-->>R: 提示到已发送核对
    end
```

### 6.3 Agent 写操作确认

```mermaid
sequenceDiagram
    participant U as 用户
    participant R as Agent 界面
    participant AR as AgentRuntime
    participant GW as AIGateway
    participant T as ToolRegistry
    participant OP as MailOpsService
    participant D as SQLite

    U->>R: 发送“把与王敏有关的 3 封邮件归档到客户文件夹”
    R->>AR: agent:send(含本次思考开关与深度)
    AR->>GW: chat(含工具定义、脱敏上下文、解析后的思考设置)
    GW-->>AR: reasoning 流(可折叠) 与 tool_calls: move_messages(ids, folder)
    AR-->>R: thinking_delta / thinking_done, 随后 actionCard
    AR->>T: 校验范围与参数
    T-->>AR: 合法，生成动作记录 state=proposed
    AR-->>R: actionCard(3 封预览, 确认/取消)
    U->>R: 点击确认执行
    R->>AR: agent:confirmAction(actionId, confirm)
    AR->>OP: moveMessages(ids, folder)
    OP->>D: 更新本地 folder_id，写待同步队列
    OP-->>AR: 成功 3，失败 0
    AR->>D: 动作记录 state=executed，日志
    AR->>GW: 追加 tool 结果，继续生成回复
    GW-->>AR: “已归档 3 封邮件”
    AR-->>R: delta 与 done，更新用量
```

### 6.4 令牌与凭据使用

```mermaid
sequenceDiagram
    participant S as 同步/发信服务
    participant V as Vault
    participant G as 外部服务

    S->>V: getSecret(ref)
    V->>V: safeStorage.decryptString
    V-->>S: 明文仅存内存
    S->>G: 发起请求（TLS）
    G-->>S: 401 且刷新失败
    S->>S: 抛出 AuthExpiredError
    S-->>S: 账号状态置 auth_failed（不丢本地数据）
```

### 6.5 思考模式流式输出

```mermaid
sequenceDiagram
    participant U as 用户
    participant R as Agent 界面
    participant AR as AgentRuntime
    participant GW as AIGateway
    participant P as 思考 Profile
    participant M as 模型服务

    U->>R: 开启思考并选择“深”，发送消息
    R->>AR: agent:send(thinking={enabled:true, depth:deep})
    AR->>GW: chat(task=agent_chat, thinking)
    GW->>P: 解析档位与参数映射，检查 supports_thinking
    alt 支持思考
        P-->>GW: params + emitsReasoning
        GW->>M: chat/completions(stream=true, 含思考参数)
        loop 流式
            M-->>GW: delta.reasoning_content
            GW-->>AR: reasoning 增量（脱敏还原）
            AR-->>R: agent:thinking_delta
        end
        M-->>GW: delta.content 与 usage
        GW-->>AR: text 与 usage(含 reasoning_tokens)
        AR-->>R: agent:thinking_done + agent:delta + done
    else 不支持思考
        P-->>GW: mapped=false / supports=no
        GW->>M: 普通请求（不发送思考参数）
        GW-->>AR: 降级标记
        AR-->>R: 提示“当前模型不支持思考模式”并输出结果
    end
```

---

## 7. 安全、隐私与合规实现

| 要求 | 实现 |
|------|------|
| 凭据保护 | `safeStorage`（DPAPI）加密；`secrets` 表只保存密文与引用；不提供导出与查看明文；导出备份、诊断包、日志均排除 `secrets` 表与 `secret_ref` 对应内容 |
| 渲染安全 | `sandbox: true`、`contextIsolation: true`、`nodeIntegration: false`；preload 仅暴露白名单通道；CSP 限制脚本与连接；`DOMPurify` 清理邮件 HTML，移除 `script/iframe/form/object/embed`、事件属性与 `javascript:` 链接 |
| 远程内容 | 默认阻止远程图片与外部 CSS；用户允许后仅在会话级放行；链接点击前展示目标并仅允许 `http/https/mailto` |
| AI 出站 | 仅 `AIGateway` 可访问用户配置的 Base URL；请求前脱敏默认开启；关闭时界面二次确认；不向其他任何地址发送数据；不做遥测上传 |
| 脱敏还原 | 占位映射只在请求内存中存在；日志与数据库不落映射；响应还原后才进入 UI 与缓存；未还原占位在界面提示 |
| 日志脱敏 | `pino` redact 路径覆盖 `apiKey/token/authorization/password/body/subject/from/to` 等；邮箱地址保留域名掩码；日志只记元数据与错误分类 |
| 备份一致性 | 备份时暂停写入（或在 WAL 检查点后复制）；manifest 含版本与计数；恢复先校验临时目录再替换，失败回滚 |
| 数据清除 | 删除数据库文件、附件缓存、日志、设置文件并清空 Vault 中本应用条目；执行前写清除标记文件，异常退出重启后续清 |
| 依赖安全 | 锁定依赖版本，发布前执行 `npm audit` 与许可证扫描；禁止引入未维护的协议库 |
| 隐私留痕 | 隐私说明确认版本写入 `app_settings`；首次启用 AI 未确认不得发起请求 |
| 思考内容 | `reasoning_text` 仅存本地会话且可清除，不进入摘要缓存、报告事实、引用解析与日志；导出对话默认不含思考过程，用户勾选后才包含 |
| Agent 数据访问 | Agent 运行环境无 SQLite 连接与 SQL 能力；只读查询统一走 `QueryService` 并强制范围过滤，字段白名单排除 HTML、凭据与路径；写操作仅生成提案，经确认由 `MailOpsService` 执行并写审计日志 |
| 开源与仓库 | 仓库提供 MIT `LICENSE`、`.gitignore` 排除本地数据库、日志、备份与截图、提交前密钥扫描；示例与测试数据使用伪造邮箱与占位 Key；发布包与仓库生成与 MIT 兼容的第三方许可证清单 |

---

## 8. 性能与容量

- 启动：主进程先创建窗口并渲染静态壳，数据库连接与账号列表异步加载；首屏列表只查当前文件夹第一页（50 条）；冷启动目标 ≤ 3 秒（1 万封数据量）。
- 列表与正文：列表行只取信封字段与摘要，不取 `body_html`；正文按需拉取并缓存；虚拟滚动仅渲染可视区。
- 搜索：FTS5 trigram 在 20 万封规模下常见查询目标 ≤ 500ms；查询前限制范围；结果分页 50；对超长查询做长度截断（≤ 100 字）；语义搜索先即时展示关键词结果，模型意图解析超时 6 秒回退，解析缓存 10 分钟。
- Agent 查询：只读视图与索引支撑下单次工具查询目标 ≤ 300ms（10 万封），执行超时 3 秒；`read_messages` 单封正文与总量受 60k 字符预算约束，超出按相关性淘汰；附件文本进入上下文前按单附件 ≤ 2k 字符、单次 ≤ 8k 字符截断。
- 思考模式：全局默认关闭；思考首字超时 60 秒、总时长 180 秒（报告 240 秒）；思考 token 与耗时单独统计；深度档位通过推理预算限制上限，避免无界生成。
- 同步：信封批量 200 条/事务；正文解析在 worker；首次同步限速每秒 ≤ 20 封信封处理，避免触发服务商限流；后台补齐在用户空闲且在线时进行；AI 元数据、变更日志与索引随写入增量更新，索引延迟目标 ≤ 5 秒。
- 附件文本：`ExtractWorker` 并发 1（可配置），单附件文本上限 2MB 字符、单封累计 10MB 字符；解析超时 30 秒；跳过与失败项不重试超过 3 次。
- 数据库维护：WAL 模式；每日凌晨执行 `PRAGMA optimize` 与 FTS 合并；`VACUUM` 仅在用户手动清理后执行；`messages` 表预留 `raw_path` 存放超大原文避免数据库膨胀。
- 内存：附件与正文流式处理，不整文件读入内存；worker 处理完毕释放；渲染进程列表不保留全量对象。
- 容量上限：单机 10 账号、20 万封索引、附件缓存与提取文本按磁盘空间提示；数据库文件超过 2GB 时在设置中提示清理或归档。

---

## 9. 工程结构、构建与测试

### 9.1 目录结构（建议）

```text
src/
  main/                 主进程
    index.ts            窗口与生命周期
    ipc/                IPC 路由与参数校验（zod）
    services/           账号、同步、发信、搜索、规则、AI 网关、Agent、聚合、报告、洞察、迁移、通知、反馈
      ai/               AIGateway、thinkingProfiles.ts（思考参数映射与能力探测）、redaction
      data-access/      QueryService、ScopeGuard、CitationValidator、AgentViewInvalidator
      semantic/         SemanticSearchService、EntityService、ExtractWorker 调度
    adapters/           imap / pop3 / smtp / graph / caldav / carddav
    db/                 连接、迁移脚本、Repository、视图定义（v_agent_*）
    security/           vault、脱敏、redact、HTML 清洗配置
    workers/            解析、索引、补齐、附件文本提取
  preload/              contextBridge 白名单
  renderer/
    views/mail/         MailView
    views/agent/        AgentView
    views/compose/      ComposeWindow
    views/settings/     SettingsWindow
    stores/             Zustand stores
    components/         列表、阅读区、编辑器、卡片等
    lib/                DOMPurify 配置、格式化、引用渲染
  shared/               类型、Schema、预设表、枚举、IPC 通道常量
tests/
  unit/                 规则求值、解析、脱敏、引用校验、状态机
  integration/          本地邮件服务器、Mock OpenAI、数据库迁移
  e2e/                  Playwright Electron
scripts/                构建、打包、测试数据生成
```

### 9.2 构建与发布

- `electron-vite` 或 Vite 多入口构建（main、preload、renderer）；`electron-builder` 产出 NSIS 安装包与便携版；原生依赖（`better-sqlite3`）按 Electron ABI 预构建或 `electron-rebuild`。
- 发布前检查：版本号、数据库迁移脚本可重复执行（含 `v_agent_*` 视图）、依赖审计、许可证清单（仅 MIT 兼容许可证）、安装包在干净 Windows 10/11 安装、权限与凭据自查、日志抽查。
- 开源与分发：仓库根目录提供 MIT `LICENSE`、`THIRD_PARTY_NOTICES.md`、README（自用定位、自备 API Key、模型兼容范围、不公开推广）；提交前运行密钥与个人数据扫描；示例数据使用 `example.com` 等伪造地址与占位 Key；不接入遥测与自动上传；试用反馈由用户手动导出。
- 更新：V1.0 不做自动更新，提供"检查更新"打开下载页；试用阶段手动分发安装包。

### 9.3 测试策略

| 层级 | 范围 | 工具与做法 |
|------|------|------------|
| 单元测试 | 规则条件求值、主题归一化与会话归并、错误分类映射、脱敏与还原、引用校验、JSON 修复、状态机转换、思考 profile 映射与不支持降级、语义搜索回退、QueryService 范围下推与字段白名单、附件文本截断与哈希、洞察统计一致性 | Vitest，覆盖边界与异常分支 |
| 集成测试 | IMAP/SMTP/POP3 收发、Graph Mock、CalDAV/CardDAV Mock、FTS 检索、迁移导入、备份恢复、附件文本提取、语义搜索意图解析、变更日志与索引增量、洞察采纳流转 | GreenMail 或 `docker-mailserver` 本地服务；MSW 或本地 Mock Graph/Microsoft 授权；Mock OpenAI SSE 服务可编排返回延迟、429、错误 JSON、`reasoning_content` 与思考参数 400 降级 |
| 端到端 | 添加账号 → 收信 → 阅读 → 回复 → AI 摘要与起草 → 语义搜索 → 思考折叠展示 → Agent 确认执行 → 洞察采纳 → 报告导出 → 反馈导出 | Playwright Electron；覆盖 PRD 第 13 章验收用例 |
| 邮件操作与删除 | 右键菜单可用性推导、删除二次确认与撤销、回收站内永久删除、`Shift+Delete` 降级、批量部分失败统计、标签与智能视图排除回收站、打印契约 | 组件与页面用例见 `doc/test/test_mail-actions-cases.md`；IPC 层由 `tests/unit/mailContextMenuService.test.ts`、`tests/unit/ipcHandlers.test.ts` 覆盖 |
| 兼容性矩阵 | QQ、163、126、Gmail、腾讯企业邮、网易企业邮、阿里企业邮、Outlook/M365 各自收发与文件夹映射；多家 OpenAI 兼容服务的思考参数与流式字段 | 真实账号实测记录表，进 M1/M4 出口标准 |
| 性能 | 1 万与 20 万封数据的启动、列表、搜索、同步耗时；10 万封下 Agent 工具查询 ≤ 300ms；语义搜索解析与缓存 | 生成器造数 + 计时脚本 + 基准用例 |
| 安全与开源 | 凭据不出现在日志/备份/诊断包与仓库；恶意 HTML 清理；webPreferences 与 CSP；反馈导出不含正文；依赖许可证与 MIT 兼容；示例数据与占位 Key 检查 | 单测 + 安全自查清单 + 密钥/许可证扫描 |

---

## 10. 风险与应对

| 技术风险 | 说明 | 应对措施 |
|----------|------|----------|
| Electron 体积与内存偏高 | 低端办公机可能吃力 | 启动惰性加载、解析与索引放入工作线程、列表虚拟化、限制常驻缓存、正文与附件按需加载；在发布前用低配机器实测并记录占用 |
| `better-sqlite3` 原生模块升级成本 | Electron 升级需按 ABI 重新编译 | 锁定 Electron 与模块版本，升级列为独立任务并安排完整回归；需要升级时先执行 `electron-rebuild` 与迁移测试 |
| 中文检索分词质量 | trigram 对短查询与英文分词有限 | 少于 3 字走 LIKE/unicode61；必要时引入轻量分词器（如 `nodejieba`）仅用于长文本索引，接口不变 |
| OpenAI 兼容服务差异 | 部分服务不支持 `tools`、`response_format`、流式 usage 或思考参数 | 能力探测与降级：不支持 tools 时退化为纯对话并提示；不支持 JSON 模式时提示词约束 + 宽松解析；不返回 usage 时估算；思考参数经 profile 映射，未知字段不发送，400 时降级为普通输出 |
| 思考参数兼容性 | 不同厂商参数名（`reasoning_effort`、`enable_thinking` 等）、推理预算与流式字段（`reasoning_content` / `reasoning`）不统一，部分模型只能靠切换推理型模型开启 | `thinkingProfiles.ts` 集中映射并提供手动覆盖；探测与 400 降级；深度用预算上限兜底；Mock 覆盖支持、忽略、报错与仅模型切换四类行为；首字与总时长按模式分别超时 |
| 语义搜索召回与成本 | 意图解析可能失败或延迟，且增加一次模型调用 | 即时展示关键词结果、6 秒超时回退、10 分钟缓存、候选上限 200、解析与重排均不允许增删候选；模型不可用完整降级并标注 |
| Agent 数据视图漂移 | 表结构或迁移变化导致 `v_agent_*` 视图、DTO 不一致或查询变慢 | 视图定义随迁移脚本维护且只增不改；QueryService 接口单测与性能基准进入 CI；`degraded`/`missingFields` 标记；索引延迟监控 |
| 附件文本解析质量与安全 | 畸形或恶意文件导致崩溃或资源消耗；扫描件无文本可提取 | 提取在隔离 worker 中执行、30 秒超时、类型白名单与大小上限；不执行宏与脚本；失败标 `skipped`/`failed` 不重试超过 3 次；不承诺扫描件与图片内容（OCR 列入 P1） |
| MIT 开源后的维护与泄露 | 公开仓库带来 issue、PR 与安全报告，且可能误提交密钥或个人数据 | README 明确自用定位与支持范围；优先响应安全问题；提交前密钥扫描、示例数据伪造、发布包扫描；反馈默认只存本地，由用户主动提供 |
| Graph 附件上传与限流 | >3MB 附件需 uploadSession；429 频繁 | V1.0 对 Graph 账号附件限制明确提示；实现 `Retry-After`；P1 补 uploadSession |
| 服务商协议差异（文件夹命名、IDLE、删除语义） | 国内邮箱与 Gmail 语义不同 | 适配器内维护角色映射表与特性探测；错误分类指向服务商指引；手动配置兜底 |
| 富文本编辑器与邮件客户端兼容 | 复杂 HTML 在收件端错乱 | 发送生成简洁 HTML（内联基础样式、避免 flex/grid），提供"纯文本发送"选项；TipTap schema 限制 |
| 单开发者巴士因子 | 只有一人维护 | 文档与测试作为交接材料；关键模块接口清晰；数据库迁移与协议适配层可独立测试 |

---

## 11. 里程碑与技术出口

| 里程碑 | 技术交付 | 出口标准 |
|--------|----------|----------|
| M1 收发主流程 | Electron 壳与安全配置、DB 与迁移（含视图初版）、Vault、账号接入（IMAP/SMTP/POP3/M365 OAuth）、同步与解析、发信队列、主界面三栏、写信与 TipTap、搜索、通知托盘、AI 可读字段与变更日志 | 5 类邮箱真实收发通过；本地邮件服务器集成测试通过；崩溃恢复与发送重试用例通过；作者本人作为主力客户端使用 1 周稳定；3–5 名试用者可安装使用 |
| M2 AI 基础 | AIGateway、思考开关与深度及 thinkingProfiles、脱敏、任务路由、用量、摘要与起草服务、附件文本提取、AI 标签队列、语义搜索与关键词回退、隐私说明页、Key 加密存储 | Mock 与真实厂商兼容测试通过（含思考支持与不支持场景）；日志与备份凭据扫描通过；30 封样本人工评分达标；作者与 3–5 名试用者可用 |
| M3 Agent 与聚合 | AgentRuntime、工具注册表、QueryService/ScopeGuard、动作确认 IPC、思考过程展示、主动洞察与 insights、语义搜索完整版、聚合统计、事件聚类与实体、报告两步生成、引用校验、产物面板 | PRD 13.5、13.6、13.8 验收用例通过；写操作 100% 经确认；越权测试全部拦截；引用校验无虚假编号；15 个任务脚本通过 |
| M4 效率与试用准备 | 规则引擎、通讯录、日历与待办、迁移与备份、数据清除、反馈服务、日志诊断、开源整理（LICENSE、许可证清单、密钥扫描）、兼容矩阵与安全自查、安装包 | PRD 13.7、13.9 验收通过；兼容性矩阵全部 P0 邮箱通过；干净环境安装验证通过；仓库密钥与许可证扫描通过；10–20 名试用者安装并形成首轮反馈清单；已知问题无阻断项 |
