# Mail Agent 项目功能与开发审计报告（2026-12-28 复评）

> **处置进展（2026-12-28）**：审计后的首轮修复、验证证据、剩余缺口与外部阻塞见 [2026-12-28 修复与验证记录](dev_audit-remediation-log-20261228.md)。本报告正文保留审计时的发现作为基线，不能单独当作当前状态；例如 P0-01～P0-04、P1-02、P1-05、P1-09、P1-14 等已完成首轮修复，附件收发已支持部分链路，但远端对账、Sent/Drafts 远端写入、设置中心完整持久化、签名与发布仍未闭环。

## 文档信息

- 状态：评审中
- 版本：2026.12.28
- 审计执行：AI 辅助审计（主审计 + 邮件主链路、安全、AI/Agent、渲染层、工程治理 5 个只读并行审计）
- 负责人：待指定
- 创建日期：2026-12-28
- 最近更新：2026-12-28
- 评审人：未指定
- 审计基线：工作区 `D:\Project\Mail Agent`，`HEAD = ebb98f8`，包含未提交修改与未跟踪文件；当前源码约 221 个 TS/TSX 文件、18 个数据库迁移、`IPC_CHANNELS` 登记 101 个调用通道。
- 文档关系：本报告取代 [2026-12-23 项目审计](dev_project-audit-report.md) 与 [2026-12-23 安全审计](dev_security-audit-report.md) 作为**当前现状**依据；旧报告保留为历史记录。旧报告中的许多 P0/安全项已在后续代码中修复，不能继续直接引用为现状。

## 变更记录

| 日期 | 变更内容 | 负责人 |
|------|----------|--------|
| 2026-12-28 | 初版复评：基于当前工作区源码、95 个测试文件、生产构建、依赖审计、现有安装包/ASAR 与文档，重新评估功能闭环、数据一致性、安全隐私、工程治理和发布就绪度；输出 5 项 P0、19 项 P1、20 项 P2 及修复路线 | AI 辅助审计 |

---

## 0. 执行摘要

### 0.1 总体结论

项目已经从 12 月 23 日旧报告中的「服务层完成、真实运行时未装配」状态，推进到**真实 IMAP/POP3 收信、SMTP 发信、发件箱调度、单封操作回写、IPC 发送方校验、AI 密钥同源绑定、统一出站脱敏、CSP/传输安全加固**基本落地的阶段；生产依赖漏洞已清零，自动化测试、类型检查、Lint 与生产构建在本轮实测中全部通过，生产包与 ASAR 也通过了基础净化检查。

但当前仍**不适合正式对外发布或直接开源**，主要因为：

1. **核心写信闭环有阻断缺陷**：真实模式「回复 / 全部回复 / 转发」没有加载原邮件，收件人、主题、正文引用全部为空（P0-01）。
2. **多个被界面承诺的能力在生产未接线**：自动规则与 AI 自动标签、附件读取/下载/发送/解析、常规 AI 摘要/草稿/润色等，服务层存在但运行时没有调用方（P0-02、P1-01、P1-02）。
3. **数据一致性风险**：撤销删除会按错误源位置/旧 UID 回写；目录级「全部已读」、普通目录清空、目录增删改、复制只改本地；首次同步只取最近 200 封且无回填；增量同步不反映远端删除/移动/星标（P0-03、P1-03、P1-04）。
4. **Agent 读取范围可被绕过**：`sender` 条件存在 SQL 优先级问题，聚合/实体概览部分分支未应用 scope，可能把当前上下文范围外的邮件、主题或报告交给模型（P0-04）。
5. **工程不可复现**：`src/`、`tests/`、`scripts/`、构建/打包配置、锁文件全部未纳入 Git；当前只有 15 个受控文件，远端仓库无法构建出安装包（P0-05）。
6. **真实模式存在多处「假成功」**：阅读区移动/标签、全部下载、搜索保存/摘要、设置与账号编辑保存、发件箱重试等会提示成功但实际未执行或未持久化（P1-08、P1-12、P1-13）。
7. **发布链仍需加固**：所有重建包共用 `0.1.0`、没有远端 Release、无签名、更新下载可被渲染层指定任意 GitHub 可执行文件且哈希校验可选、`release`/`release-win` 未忽略（P1-14～P1-18）。

### 0.2 当前阶段判断

| 用途 | 结论 | 条件 |
|------|------|------|
| 受控内部试用 | **有条件可用** | 只冻结使用 `release/v0.1.0-trial/` 中经 `SHA256SUMS.txt` 校验的 2026-12-28 构建；仅测试账号；明确告知未签名、不会提示新试用包及已知限制 |
| 正式对外发布 | **不通过** | 需先完成 P0 与发布门禁相关 P1，再复评 |
| 开源仓库 | **不通过** | 需先完成 Git 基线、源码入库、PII/真实邮箱证据清理、LICENSE/README、CI 与安全检查 |
| 作为主力邮箱长期使用 | **不建议** | 回复/转发、附件、后台同步、撤销删除与远端一致性存在实质问题 |

### 0.3 关键数据

| 项目 | 本轮结果 |
|------|----------|
| 自动化测试 | **95 个测试文件通过；654 通过 / 1 跳过（655）**，约 10.75 秒 |
| 类型检查 | `tsc --noEmit` **通过** |
| Lint | **0 errors / 96 warnings**（393 文件） |
| 生产构建 | **通过**；3109 模块；最大 chunk `index` 566.08 kB（gzip 181.55 kB）；`check:dist` 通过 |
| 生产依赖审计 | `npm audit --omit=dev`：**0 vulnerabilities** |
| 全量依赖审计 | **8 vulnerabilities：7 moderate / 1 high**（`tar` 经 `electron-builder` 开发/打包链，非运行时生产依赖） |
| 过时依赖 | 10 个直接依赖落后 latest，其中 3 个跨主版本 |
| Git 状态 | 仅 **15 个跟踪文件**；`src/`、`tests/`、`scripts/`、锁文件、构建配置均未跟踪；约 686 条未跟踪路径 |
| 现有最新安装包 | `Mail-Agent-Setup-0.1.0-trial-20261228-1346.exe`，167,820,285 字节，SHA-256 `19E890B0…82080`；**NotSigned** |
| 安装包完整性 | `SHA256SUMS.txt` 22 项重算全部匹配；ASAR 4,048 个条目，未发现应用源码/测试/文档/环境文件/敏感 mock 数据 |
| 仓库体积风险 | `release/` 2,484.9 MB、`release-win/` 1,195.1 MB、`proto/` 643.0 MB；均未纳入 `.gitignore` |

> 注：上述 `npm audit` 结果为当前工作区实际运行结果；旧安全审计中的生产漏洞结论已过时。旧依赖 `xlsx` 已移除，改用 `read-excel-file`；`nodemailer 11.1.0`、`mailparser 3.15.9`、`@azure/msal-node 7.2.5` 等已升级。

---

## 1. 审计范围、方法与边界

### 1.1 范围

- 源码：`src/main`、`src/preload`、`src/renderer`、`src/shared`（221 个 TS/TSX 文件）。
- 测试：`tests/`（95 个测试文件）。
- 配置与脚本：`package.json`、`package-lock.json`、`vite.config.ts`、`vitest.config.ts`、`tsconfig.json`、`electron-builder.yml`、`scripts/**`、`build/**`。
- 文档与证据：`doc/**`、`release/v0.1.0-trial/**` 中最新构建的文档与校验清单。
- 产物：`release/win-unpacked/resources/app.asar`、`release/win-unpacked/resources/app-update.yml`、已有安装包、`dist/` 与 `out/` 构建结果。
- 版本控制：`git status`、`git diff`、`git ls-files`、`git log`、`.gitignore`、远端状态只读查询。

### 1.2 方法

- 主审计与 5 个只读子任务并行：邮件主链路、安全隐私、AI/Agent 与效率模块、渲染层真实模式、工程治理与发布。
- 运行了 `npm test`、`npm run typecheck`、`npm run lint`、`npm run build`（含 `check:dist`）、`npm audit`、`npm audit --omit=dev`、`npm outdated`、`git` 检查、文件/字符串扫描。
- 检查现有安装包 / ASAR / 文件哈希 / Authenticode 签名；只读访问公开 GitHub 仓库的发布与分支状态。
- 对子任务发现的高风险结论，主审计逐项回到源码复核（例如撤销删除、Agent scope、自动规则、AI 状态、假成功入口）。

### 1.3 边界与未验证项

- 未登录真实邮箱做本轮收发；未运行真实 IMAP/SMTP/POP3 服务器上的端到端测试。`tests/integration/protocols.test.ts` 的真实协议用例由 `MAIL_AGENT_IT=1` 门控，默认跳过。
- 未重新安装 2026-12-28 安装包并执行安装版 UI 冒烟；现有交付记录的端到端结果（CDP 截图/JSON）属于历史证据，本轮未重放。
- 未做真实 XSS/供应链攻击验证；安全结论基于静态路径与现有产物检查。
- 未执行 `npm install` / `npm ci`，未修改业务源码、lockfile 或数据库；为验证构建与测试，重新生成了被忽略的 `dist/`、`out/` 与 Vite 临时缓存。
- 本轮没有使用或复述任何真实密钥/密码；审计过程中出现的疑似 API Key 未写入仓库或本报告，建议立即在对应平台吊销并轮换。

---

## 2. 项目概览

### 2.1 技术栈与结构

| 层 | 实现 |
|----|------|
| 桌面壳 | Electron 45 + TypeScript；`sandbox`、`contextIsolation`、`nodeIntegration: false`、`webSecurity: true` |
| 渲染层 | React 19、Vite 8、Tailwind 4、shadcn/ui、Zustand、TipTap |
| 主进程 | `adapters / db / ipc / security / services / workers` 分层；esbuild 打包到 `out/main/index.cjs` |
| 数据 | better-sqlite3（WAL + 外键）、FTS5、18 个版本化迁移；凭据存 Windows `safeStorage` |
| 协议 | `imapflow`、`nodemailer`、`mailparser`、自研 POP3 客户端、MSAL + 原生 fetch 的 Graph 客户端（当前未装配） |
| AI | OpenAI 兼容 Base URL、Provider/任务路由、SSE 流式、思考档位、用量统计、统一本地脱敏 |
| 附件解析 | `pdf-parse`、`mammoth`、`read-excel-file`；worker 线程限制 10s/128MB/32MB/4MB |
| IPC | `IPC_CHANNELS` 101 个调用通道 + 4 个事件通道；preload 暴露受控 `invoke`；生产由 sender guard 逐通道校验 |
| 打包 | electron-builder（NSIS，x64）；当前版本 0.1.0，未签名；`asar` 开启，native/worker 解包 |

### 2.2 架构正向项

- 主/预加载/渲染/共享契约边界清楚；服务层大量可注入 `now`、适配器，有利于单测。
- SQL 使用参数化；动态排序使用白名单/枚举；FTS5 迁移与索引重建存在。
- Electron 安全基线较完整：隔离选项、CSP、导航限制、发送方校验、协议路径校验、Vault 失败即拒绝降级。
- 生产构建已将 mock 数据/原型页面/截图逻辑替换或移出，并有 `check:dist` 扫描。
- 统一出站脱敏已覆盖 Agent、语义搜索、摘要/起草/标签、洞察、聚合与报告，且 `redaction_attachments_only` 现在有真实消费逻辑。

### 2.3 主要耦合与复杂度

| 文件 | 规模/问题 |
|------|-----------|
| `src/main/ipc/registerHandlers.ts` | 3,245 行，同时负责 schema、组合根、账号/邮件/搜索/AI/Agent/规则/联系人/日历/设置/更新等；职责过重 |
| `src/renderer/pages/SettingsPage.tsx` | 2,064 行；真实设置、演示控件与假保存混杂 |
| `src/renderer/components/settings/AiSettingsPanel.tsx` | 1,811 行 |
| `src/renderer/pages/MailPage.tsx` | 1,378 行 |
| `src/main/services/data-access/QueryService.ts` | 1,275 行 |
| `src/renderer/pages/ComposePage.tsx` / `AgentPageLive.tsx` / `AgentPage.tsx` | 各 1,200+ 行 |
| `proto/mail-agent-ui/` | 独立原型，26,495 文件 / 643 MB（含自家 node_modules），与主项目同放且未说明关系 |

---

## 3. 本轮实测结果

### 3.1 命令结果

| 检查 | 命令 | 结果 |
|------|------|------|
| 测试 | `npm test -- --reporter=dot` | **95 文件通过；654 passed / 1 skipped（655）**，10.75s |
| 类型检查 | `npm run typecheck` | **通过**，无错误 |
| 规范 | `npm run lint` | **0 errors / 96 warnings**，393 文件 |
| 生产构建 | `npm run build` | **通过**；`vite build` + `build-main.mjs` + `check:dist` |
| 生产依赖审计 | `npm audit --omit=dev` | **0 vulnerabilities** |
| 全量依赖审计 | `npm audit` | **8 vulnerabilities（7 moderate / 1 high）**；`tar` 位于 electron-builder 开发/打包依赖链 |
| 过时依赖 | `npm outdated --json` | 10 个直接依赖落后；3 个跨越主版本（`imapflow`、`@types/better-sqlite3`、`@fontsource-variable/geist`） |
| 构建净化 | `node scripts/check-production-dist.mjs`（由 build 调用） | 通过：未发现演示数据、完整 ScreensPage 或 capture 逻辑 |
| ASAR 检查 | 只读解析 `app.asar` | 4,048 条目；可提取主进程/preload/两个 worker/package.json；未发现应用 `src/tests/doc/proto/scripts/release`、`.env`、`.map`、capture 文件 |
| 交付校验 | 重算 `SHA256SUMS.txt` 22 项 | 全部匹配；最新包 SHA-256 与测试记录一致 |
| 代码签名 | `Get-AuthenticodeSignature` | 现有安装包与主程序均为 **NotSigned** |

### 3.2 对测试有效性的判断

- **优点**：测试数量与覆盖密度明显提升，覆盖 SQLite 迁移、IPC handler、账号配置、发件队列/幂等/歧义投递、草稿、未读计数、回写、规则、联系人、日历、AI Provider/脱敏/语义搜索、Agent 工具与动作、部分安全回归；654 条通过是真实结果。
- **局限**：
  1. `vitest.config.ts` 为 node 环境，无覆盖率 provider/threshold，无 `coverage` 脚本；仅 2 个文件使用 jsdom，无 React 组件渲染测试。
  2. 无 Playwright/Electron E2E；不启动真实 BrowserWindow/preload/asar/NSIS。
  3. 多个高风险测试只直接调用服务（`new LabelService`、`new AttachmentExtractService`、`RuleService.executeForMessage`、Summary/DraftService），不经过生产组合根或同步入口，无法发现「服务实现但未接线」。
  4. 部分测试直接读源码/配置文本做字符串断言（如 `securityHardeningConfig.test.ts`），对真实装配与运行行为证明力有限。
  5. 真实协议套件默认跳过；测试需要依赖真实 IMAP/SMTP 的断言未在默认门禁内。
  6. 现有交付验收的证据可复现性不足，见 P2-17。

### 3.3 产物与版本观察

- `release/win-unpacked/resources/app.asar` 与本地 `dist/assets` 的 51 个渲染 JS 逐文件一致；当前 ASAR 构建时间晚于源码最后修改时间，未见旧 mock 数据字符串。
- 生产 chunk 已按页拆分，旧报告中的「2 MB 单 chunk」已不再成立；主 `index` 566 kB，最大页面 `SettingsPage` 527 kB。
- 但生产 chunk 仍含 mock-only 字面量（如 `DeepSeek 96% · OpenAI 4%`、`演示模式`、`（原型）`），说明「mock 已完全移除」不准确，仅是演示数据集被替换，见 P2-20。

---

## 4. 功能审计

> 优先级定义：**P0** 阻断核心链路或造成严重数据/隐私后果；**P1** 重要功能缺失、误导或高风险不一致；**P2** 中低风险、局部缺陷与工程改进。编号中 P0-01～P0-03、P1-01～P1-13、P2-01～P2-10 为功能/体验；P0-04、P1-14、P2-11～P2-15 为安全；P0-05、P1-15～P1-19、P2-16～P2-20 为工程治理。

### 4.1 P0 功能发现

#### P0-01 真实模式「回复 / 全部回复 / 转发」不加载原邮件

- **证据**：
  - 阅读区按钮只传 `mail=<messageId>`：[ReadingPane.tsx](../../src/renderer/components/mail/ReadingPane.tsx#L330-L353)；列表快捷键同样只传 `mode` 与 `mail`：[MailPage.tsx](../../src/renderer/pages/MailPage.tsx#L920-L927)。
  - 写信页只读取 `mode` / `ai` / `dialog` / `state` / `to` / `cc` / `bcc` / `subject` / `body` / `draft`，**从不读取 `mail` 参数**：[ComposePage.tsx](../../src/renderer/pages/ComposePage.tsx#L354-L406)。
  - 主题与正文在真实模式回退到 mock 字段：`mock.replySubject`、`mock.forwardSubject`、`mock.replyDraftHtml`（[ComposePage.tsx](../../src/renderer/pages/ComposePage.tsx#L375-L386)、[L420-L428](../../src/renderer/pages/ComposePage.tsx#L420-L428)）；生产构建将 `@/lib/composeMock` 替换为空模块：[vite.config.ts](../../vite.config.ts#L38-L50)、[composeMock.empty.ts](../../src/renderer/lib/composeMock.empty.ts#L2-L20)。
  - 界面仍写着「回复 / 转发将自动引用原文」：[ComposePage.tsx](../../src/renderer/pages/ComposePage.tsx#L862-L864)；引用块仅在 mock 下显示：[L1137-L1146](../../src/renderer/pages/ComposePage.tsx#L1137-L1146)。
- **影响**：真实模式点击回复后，收件人为空、主题为空、正文只有「你好：」占位、没有原文引用；用户需要手工重填全部内容。测试无 `ComposePage`/路由级用例，故未被 654 条通过发现。
- **修复**：在真实模式按 `mail` 调 `mail:getThread` / `mail:fetchBody`，按回复/全部回复/转发规则填充收件人、主题、引用正文与引用头；加载期间禁用发送；删除仅 mock 的回退逻辑；补页面/路由集成测试。

#### P0-02 自动规则与 AI 自动标签整条运行链路未接入生产

- **证据**：
  - `RuleService.executeForMessage()` 已实现（[RuleService.ts](../../src/main/services/rules/RuleService.ts#L447-L453)），但生产代码没有调用方；`registerHandlers.ts` 仅在规则管理/手动运行 IPC 中使用 `ruleService`（[L952](../../src/main/ipc/registerHandlers.ts#L952)、[L2794-L2896](../../src/main/ipc/registerHandlers.ts#L2794-L2896)），`accounts:sync`（[L1838-L1862](../../src/main/ipc/registerHandlers.ts#L1838-L1862)）与 `SyncService` 入库路径（[SyncService.ts](../../src/main/services/sync/SyncService.ts#L228-L298)）均未执行规则。
  - `LabelService` 完整实现（[labelService.ts](../../src/main/services/ai/labelService.ts#L264-L270)、[L366-L470](../../src/main/services/ai/labelService.ts#L366-L470)），但组合根只构造了 `RuleService`，**没有 `new LabelService`**；`IPC_CHANNELS` 无自动标签/修正通道；生产代码无引用。
  - UI 明示会自动执行：「作用于之后收到的新邮件」「规则执行后异步运行」等：[RulesManagerLive.tsx](../../src/renderer/components/rules/RulesManagerLive.tsx#L489-L545)；并宣称关键词兜底分类仍会运行。
  - 控制面还存在错配：AI 阈值滑块写 `rules.aiThreshold`，但 `LabelService` 硬编码 `LABEL_CONFIDENCE_THRESHOLD = 0.6`（[labelService.ts](../../src/main/services/ai/labelService.ts#L10)、[L456](../../src/main/services/ai/labelService.ts#L456)）；规则页「修正样例」读写的是 `insight_feedback_samples`（[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L2794-L2796)、[L2894-L2896](../../src/main/ipc/registerHandlers.ts#L2894-L2896)），而 `LabelService` 使用 `ai_correction_samples`（[labelService.ts](../../src/main/services/ai/labelService.ts#L475-L497)），没有保存修正的 UI/IPC。
- **影响**：用户保存的自动规则不会作用于新邮件；开启「AI 自动标签」后不会产生任何分类/重要度或待人工判断；阈值与修正样例也不生效。`tests/unit/aiLabel.test.ts`、`ruleEngine.test.ts` 直接测服务，通过不能证明运行时可用。
- **修复**：在组合根实例化并注入 `RuleService` / `LabelService`；在「新邮件首次入库」唯一入口（IMAP/POP3/导入/本地发送副本）按序执行规则 → 标签队列，并做幂等；阈值改为读取 `rules.aiThreshold`；修正样例统一表并提供 UI/IPC；补「同步 → 规则 → 标签 → UI」集成测试。

#### P0-03 撤销删除按错误源位置回写，会破坏远端目录/UID 对应关系

- **证据**：
  - `restore` 分支先调用 `MailContextMenuService.restoreMessage()` 将本地行移回原目录，再调用 `pendingOps.move(accountId, messageId, folderId)`：[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L2113-L2125)。
  - `restoreMessage` 只改 `folder_id` 与 `deleted` 标记，不改 UID：[MailContextMenuService.ts](../../src/main/services/mail/MailContextMenuService.ts#L152-L164)。
  - `PendingOpsService.move()` 通过 `applyLocalAndEnqueue` 在本地迁移**之后**才调用 `sourceLocation(messageId)` 记录源目录/UID：[PendingOpsService.ts](../../src/main/services/sync/PendingOpsService.ts#L118-L145)；回写时优先使用 payload 中的源位置：[L337-L351](../../src/main/services/sync/PendingOpsService.ts#L337-L351)。
  - 撤销没有取消或合并队列中已有的 `deleted` 操作；删除未回写时，恢复记录会得到「原目录 + 源目录 UID」，而待执行删除仍会把同一 UID 移入垃圾箱；删除已回写时，本地行已被刷新为垃圾箱 UID，恢复却以原目录为源位置入队。
  - 现有测试只检查本地恢复/计数：[mailContextMenuService.test.ts](../../tests/unit/mailContextMenuService.test.ts#L84-L107)、[ipcHandlers.test.ts](../../tests/unit/ipcHandlers.test.ts#L225-L235)，没有断言远端 `moveMessage` 的源目录/UID。
- **影响**：用户看到「已撤销删除」，但服务器邮件仍在垃圾箱、撤销静默失败、产生重复行；后续已读/删除可能按错误 UID 操作。属于严重数据一致性缺陷。
- **修复**：撤销前捕获真实源位置；将同一邮件的 `deleted` / `moved` 操作做取消/合并/顺序约束；删除未回写时取消待删除并只恢复本地；删除已回写时按 `deleted` 记录的目标目录与新 UID 发起反向移动；远端失败时不得显示本地成功。补 fake IMAP 集成测试，断言移动源目录/UID 与队列状态。

### 4.2 P1 功能发现

#### P1-01 附件链路只停留在文件名：读取、下载、发送、文本提取均未闭环

- **证据**：
  - 同步与按需拉正文只保存 `attachmentNames`：[SyncService.ts](../../src/main/services/sync/SyncService.ts#L271-L293)、[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L1261-L1262)；`parseTask` 虽返回附件 Buffer（[parseTask.ts](../../src/main/workers/parse/parseTask.ts#L86-L99)），调用方丢弃了内容。
  - `loadAttachments` 在 `attachments` 表为空时返回状态全为 `remote` 的占位 DTO，没有下载 IPC：[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L1451-L1479)。
  - `AttachmentExtractService.extractAttachment()` 无生产调用方；仅构造服务并在设置切换时调用 `setAttachmentAnalysis`：[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L935)、[L2514-L2515](../../src/main/ipc/registerHandlers.ts#L2514-L2515)；因此摘要/语义搜索/Agent 读附件所依赖的 `attachment_texts` 在真实环境为空。
  - 发件 schema 只允许附件 `filename`/`size` 元数据：[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L369-L382)；`SmtpSender.sendMail` 不传 attachments/content：[SmtpSender.ts](../../src/main/adapters/smtp/SmtpSender.ts#L50-L66)；成功后再把附件名写入本地已发送副本：[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L1359)。
  - 阅读区「全部下载」直接成功 toast，无 IPC：[ReadingPane.tsx](../../src/renderer/components/mail/ReadingPane.tsx#L556-L563)；单封「下载」提示后续版本，[L594-L607](../../src/renderer/components/mail/ReadingPane.tsx#L594-L607)。写信页真实模式只提示「本地附件选择尚未接入」：[ComposePage.tsx](../../src/renderer/pages/ComposePage.tsx#L637-L652)。
- **影响**：用户无法打开/保存任何真实附件；「全部下载」是虚假成功；附件分析设置与隐私说明所承诺的缓存清理/文本提取没有实际对象；发件目前不会带附件（手册已披露一部分，但与其他 UI/文档/契约不一致）。
- **修复**：明确本版是否支持附件。若支持：在拉正文/同步时保存 MIME 分段或可重取定位信息，提供受控下载/另存对话框，发送时携带内容，并在附件保存完成后异步入队提取 worker；若暂不支持：禁用「全部下载/预览」等入口并移除成功 toast，`send:queue` 对非空附件返回 `NOT_AVAILABLE`，且不要在本地已发送副本写入附件名。

#### P1-02 邮件侧 AI 摘要/起草/润色未接通，`aiConfigured` 永不刷新

- **证据**：
  - `IPC_CHANNELS` 无邮件摘要生成、AI 起草、润色改写通道：[ipcChannels.ts](../../src/shared/ipcChannels.ts#L1-L32)；`SummaryService`/`DraftService` 仅包装进 Agent 工具与洞察回调：[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L957-L1011)。
  - 摘要卡真实模式只显示「摘要任务将在后续版本接入」，刷新/复制/创建待办均为 `setTimeout`/toast/本地状态：[SummaryCard.tsx](../../src/renderer/components/mail/SummaryCard.tsx#L40-L46)、[L68-L71](../../src/renderer/components/mail/SummaryCard.tsx#L68-L71)、[L118-L125](../../src/renderer/components/mail/SummaryCard.tsx#L118-L125)、[L157-L178](../../src/renderer/components/mail/SummaryCard.tsx#L157-L178)。
  - 写信页真实模式明确拒绝润色，并显示「AI 草稿生成尚未接入写信流程」：[ComposePage.tsx](../../src/renderer/pages/ComposePage.tsx#L607-L616)、[L1001-L1007](../../src/renderer/pages/ComposePage.tsx#L1001-L1007)。
  - `settingsStore.aiConfigured` 初始为 `false`；`refreshAiAvailability()` 与 `hydrate()` 全仓没有调用方：[settingsStore.ts](../../src/renderer/stores/settingsStore.ts#L20-L53)。阅读区、写信页、摘要卡、草稿卡都依赖该值：[ReadingPane.tsx](../../src/renderer/components/mail/ReadingPane.tsx#L170)、[L273-L284](../../src/renderer/components/mail/ReadingPane.tsx#L273-L284)；[ComposePage.tsx](../../src/renderer/pages/ComposePage.tsx#L364)、[L992-L1023](../../src/renderer/pages/ComposePage.tsx#L992-L1023)。
  - Agent 的 `noAi` 也只在首次 `initialize()` 时由 `ai:test` 决定：[agentStore.ts](../../src/renderer/stores/agentStore.ts#L135-L165)；配置 AI 后不刷新。
- **影响**：即使 AI Provider 已在设置中配置并测试成功，邮件摘要/回复按钮仍会提示「尚未配置」；摘要/起草/润色本身也没有可点击的真实生成链路。Agent 先打开再配置 AI 的场景同样会显示禁用，直到重启。
- **修复**：启动、AI 配置/路由/密钥保存后刷新共享可用状态；实现摘要/起草/润色的真实 IPC 与 UI 状态（加载、失败、重试、引用来源）；摘要卡所有按钮接真实动作；Agent 可用性在配置变更/窗口聚焦时重查。未接通前统一标注「未接入」，不能误报「未配置」。

#### P1-03 目录级操作只改本地：全部已读、普通目录清空、新建/重命名/删除、复制均不回写

- **证据**：
  - `mail:folderAction` 中 `create/rename/delete/markSeen` 只调用本地服务；`empty` 仅对 `role === 'trash'` 入队 `purged`，非回收站清空只把本地邮件改到回收站：[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L1977-L2045)。普通目录清空、markSeen 均没有创建 `pending_ops`。
  - `MailContextMenuService`：`deleteFolder` 仅改本地 `messages.folder_id` / 删除本地目录；`markAllSeen` 仅更新 flags；`emptyFolder` 非回收站只本地移动；`copyMessage` 仅本地 `INSERT`；`createFolder` 的 `remote_path` 固定为 `NULL`：[MailContextMenuService.ts](../../src/main/services/mail/MailContextMenuService.ts#L65-L83)、[L103-L150](../../src/main/services/mail/MailContextMenuService.ts#L103-L150)、[L167-L207](../../src/main/services/mail/MailContextMenuService.ts#L167-L207)。
  - 现有测试明确把「非回收站清空不入队 purged、只改本地」固化：[purgeRemoteWriteback.test.ts](../../tests/unit/purgeRemoteWriteback.test.ts#L96-L101)；目录计数测试也只验证本地：[ipcHandlers.test.ts](../../tests/unit/ipcHandlers.test.ts#L220-L222)。
- **影响**：对 IMAP 收件箱「全部标记已读」后，服务器仍全未读，其他设备不同步；普通文件夹「清空」后，下次同步邮件会按服务端状态回到原目录；远端自定义目录删除后会重新出现；新建的本地目录无 `remote_path`，移入其中的邮件不会入队回写，只在本地「消失」；复制只在本地出现。UI 仍提示成功。
- **修复**：按邮件逐封走 `PendingOpsService`（带源位置、目标账号校验），或实现 IMAP 目录级 STORE/CREATE/RENAME/DELETE/COPY；在远端能力未实现前，真实账号下禁用目录级操作或明确标注「仅本地」；禁止把需要回写的邮件移入无 `remote_path` 的目录。

#### P1-04 收信完整性：首次只取最近 200 封且永不回填；增量同步不反映远端删除/移动/星标

- **证据**：
  - 生产装配固定 `initialLimit: 200`：[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L1182)；`SyncService` 初始或 UIDVALIDITY 重建时调用 `fetchRecent(folder, initialLimit)`，并把 `last_uid` 设为这批最大 UID，之后只做 `fetchSinceUid(maxUid + 1)`：[SyncService.ts](../../src/main/services/sync/SyncService.ts#L158-L176)；`fetchRecent` 只取 `exists - limit + 1` 起的最近 N 封：[ImapAdapter.ts](../../src/main/adapters/imap/ImapAdapter.ts#L374-L384)。
  - 增量分支只拉新 UID，不做 expunge/VANISHED/移动/星标对账；唯一状态纠正是把本地未读纠正为已读：[SyncService.ts](../../src/main/services/sync/SyncService.ts#L178-L226)；`ImapAdapter` 的 IDLE 事件能力未被主进程使用。
  - UIDVALIDITY 变化时 `markUnmatchedDeleted` 会把未出现在最近 200 封中的本地旧行标记为 `deleted`：[SyncService.ts](../../src/main/services/sync/SyncService.ts#L341-L351)。
  - 文档说首次同步 500 封并「后台补齐更早信封」：[tech_architecture.md](../technical/tech_architecture.md#L405)、PRD 也要求后台补齐；当前实现与文档不一致。
- **影响**：超过 200 封的文件夹中更早邮件永远不会入库/搜索/聚合；UIDVALIDITY 变化会误标旧邮件为已删除。在手机/网页端删除、移动、取消星标后，本应用增量同步后仍显示旧状态，目录计数可能长期分叉。
- **修复**：首次/重建同步分页回填并保存回填游标，未完成前不推进 `last_uid`；UIDVALIDITY 重建用全量或明确 UID 窗口核对，不要用最近窗口判定删除；增量同步增加 UID 对账、CONDSTORE/QRESYNC 或定期窗口核对，处理远端删除、移动与星标。补「>200 封 / 双端变更」回归。

#### P1-05 无后台收信调度、无系统新邮件通知、失败回写无自动重试；托盘承诺与实现不符

- **证据**：
  - 桌面组合根只启动发件箱调度（`outboxScheduler: {}`）：[desktopApp.ts](../../src/main/desktopApp.ts#L428-L468)、[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L1440-L1444)；没有收信调度器。`accounts:sync` 只是 IPC 处理器（[L1838-L1862](../../src/main/ipc/registerHandlers.ts#L1838-L1862)），渲染层只在打开邮件页/手动操作/添加账号后调用同步。
  - `notifyNewMail` 已实现（[desktopApp.ts](../../src/main/desktopApp.ts#L122-L128)、[L450](../../src/main/desktopApp.ts#L450)），但 `app:notify` 在渲染层无调用方，同步路径也没有调用它（[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L3138-L3150)）。
  - 关闭窗口对话框对用户承诺「会继续在后台收信」：[desktopApp.ts](../../src/main/desktopApp.ts#L243-L265)；托盘菜单只有打开/退出，无立即收信/暂停通知/未读角标：[L130-L151](../../src/main/desktopApp.ts#L130-L151)。
  - `PendingOpsSyncTrigger` 只做一次 1.5s 防抖，没有网络失败后的定时重试；网络失败写入未来 `next_attempt_at` 后没有系统定时器再次 flush；应用重启也不恢复回写任务：[PendingOpsSyncTrigger.ts](../../src/main/services/sync/PendingOpsSyncTrigger.ts#L30-L50)、[PendingOpsService.ts](../../src/main/services/sync/PendingOpsService.ts#L208-L220)、[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L1072-L1084)。
  - 现有交付说明也承认后台周期同步与通知未交付，但关闭提示与设置页仍向用户传达相反预期。
- **影响**：应用常驻托盘或最小化后不会自动收新邮件、不弹系统通知；离线期间的已读/星标/移动操作在恢复网络后不会自动回写，可能长期队列积压；用户误以为在后台收信。PRD 的 P0「托盘与通知」未闭环。
- **修复**：主进程加收信调度器（启动补同步、周期/退避、单飞、可暂停）；同步完成按新增数量触发 `notifyNewMail`；在回写调度中加退避到点重试与启动恢复；补齐托盘菜单、未读角标、通知开关/预览/勿扰；在实现前修改关闭提示与设置文案。

#### P1-06 发件可靠性：崩溃后滞留 `sending` 会自动重发；预回写失败被吞；IMAP 返回 `false` 被当作成功；Sent/Drafts 仅本地

- **证据**：
  - 发送先置 `sending`，`send()` resolve 后才 `markSent`；若进程在服务器已接收 DATA、本地尚未写入 `sent` 时退出，记录停留在 `sending`：[OutboxService.ts](../../src/main/services/send/OutboxService.ts#L137-L161)。
  - `releaseStuckSending` 在超过 5 分钟后无条件改为 `retry_wait`：[OutboxService.ts](../../src/main/services/send/OutboxService.ts#L176-L182)；调度器在启动与每轮 tick 调用恢复并继续投递：[OutboxScheduler.ts](../../src/main/services/send/OutboxScheduler.ts#L31-L65)；`before-quit` 仅关闭 DB，不停止调度或等待在途发送：[desktopApp.ts](../../src/main/desktopApp.ts#L559-L562)。存在重复投递窗口。
  - 清空回收站/单封永久删除在预回写失败时被 `.catch(() => undefined)` 吞掉后仍按旧 UID 入队 `purged`：[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L2016-L2027)、[L2088-L2098](../../src/main/ipc/registerHandlers.ts#L2088-L2098)；`flushPendingOps` 内部捕获所有错误且不返回失败结果：[L1087-L1135](../../src/main/ipc/registerHandlers.ts#L1087-L1135)。BUG-08/BUG-09 在这些失败分支仍可复发。
  - `ImapAdapter.applyFlags` 不检查 `messageFlagsAdd/Remove` 返回值；`purgeMessage` 不检查 `messageDelete`/expunge 返回值：[ImapAdapter.ts](../../src/main/adapters/imap/ImapAdapter.ts#L307-L313)、[L346-L362](../../src/main/adapters/imap/ImapAdapter.ts#L346-L362)。imapflow 以 `false` 表示操作失败；当前只对 MOVE 做了 `false` 检查。`PendingOpsService.flush` 在适配器不抛错时直接删除队列行：[PendingOpsService.ts](../../src/main/services/sync/PendingOpsService.ts#L172-L180)。
  - 发件成功只写本地 `messages` 已发送行，没有 IMAP APPEND；草稿只写本地 `outbox`，不写服务器 Drafts：[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L1345-L1401)、[L1613-L1655](../../src/main/ipc/registerHandlers.ts#L1613-L1655)、[L2237-L2245](../../src/main/ipc/registerHandlers.ts#L2237-L2245)。POP3 的已读/星标/删除/撤销只本地生效。
- **影响**：断电/强退/更新重启可能重复发送；离线清空回收站或永久删除可能回到原样；STORE/EXPUNGE 未成功却清空队列、显示回写成功；已发送/草稿在不同设备不可见；POP3 用户可能误以为服务器状态已更新。
- **修复**：崩溃恢复的 `sending` 改为 `maybe_sent` 并要求人工确认，不自动重发；退出时停止调度并等待在途操作；预回写失败 fail-closed；检查所有 IMAP 写回布尔返回值并保留队列；按产品决策实现 IMAP APPEND/草稿同步，或在 UI 明确「仅本地」；POP3 操作加「仅本设备生效」提示。

#### P1-07 写信窗口真实模式输入能力不完整（CC/BCC、真实通讯录、模板、签名、草稿账号）

- **证据**：
  - 抄送/密送在真实模式没有可输入框，只有基于 mock 建议人的「+ 添加抄送人/密送人」按钮，生产下建议为空导致按钮禁用：[ComposePage.tsx](../../src/renderer/pages/ComposePage.tsx#L925-L979)、[composeMock.empty.ts](../../src/renderer/lib/composeMock.empty.ts#L12-L13)。
  - 通讯录选择器直接遍历 `@/lib/mock-data` 的 `contacts`：[ComposePage.tsx](../../src/renderer/pages/ComposePage.tsx#L246-L303)、[L85](../../src/renderer/pages/ComposePage.tsx#L85)；生产构建替换为空数组：[mock-data.empty.ts](../../src/renderer/lib/mock-data.empty.ts#L9)；没有调用 `contacts:list`。
  - 模板列表来自 `composeTemplates`（生产为空）：[ComposePage.tsx](../../src/renderer/pages/ComposePage.tsx#L178-L229)、[composeMock.empty.ts](../../src/renderer/lib/composeMock.empty.ts#L22-L29)；「管理模板」只弹 toast，不跳转。
  - 签名仅本地 `signature` 状态与下拉，不插入正文；签名/模板的初始数据来自 `prototypeMock`（生产为空）：[ComposePage.tsx](../../src/renderer/pages/ComposePage.tsx#L390)、[L1186-L1198](../../src/renderer/pages/ComposePage.tsx#L1186-L1198)、[SettingsPage.tsx](../../src/renderer/pages/SettingsPage.tsx#L240-L241)；没有模板/签名 IPC。
  - 草稿 DTO 含 `accountId`，但 `applyDraft` / `?draft=id` 恢复未 `setAccountId`，发件账号默认 `accounts[0]`；保存时主进程会因账号不一致拒绝：[ComposePage.tsx](../../src/renderer/pages/ComposePage.tsx#L335-L345)、[L365-L366](../../src/renderer/pages/ComposePage.tsx#L365-L366)、[L507-L552](../../src/renderer/pages/ComposePage.tsx#L507-L552)；主进程校验 [registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L1635-L1637)。
- **影响**：真实写信无法填写 CC/BCC，无法从真实通讯录选人，无法使用模板/签名，多账号草稿可能在恢复后保存失败。附件问题见 P1-01。
- **修复**：提供可输入 CC/BCC 标签；通讯录取 `contacts:list`；定义模板/签名持久化与 IPC 并插入编辑器；恢复草稿时设置并校验 `accountId`；将不支持功能禁用并移除成功提示。

#### P1-08 真实模式多处「假成功」与范围/定位错误

- **证据**：
  - 阅读区「移动到」只遍历硬编码 `['归档','账单','项目','已删除','垃圾邮件']` 并 toast，无 IPC：[ReadingPane.tsx](../../src/renderer/components/mail/ReadingPane.tsx#L363-L384)；「标签」只改本地 `selectedLabels` 并提示「已更新并排队同步」，未调用 `mail:label`，也未改 `email.labels`：[L247-L252](../../src/renderer/components/mail/ReadingPane.tsx#L247-L252)、[L385-L412](../../src/renderer/components/mail/ReadingPane.tsx#L385-L412)；「新建标签」只 toast。
  - 搜索「保存为常用搜索」无条件提示成功（且文案固定「报价 确认」），无持久化/IPC：[SearchPage.tsx](../../src/renderer/pages/SearchPage.tsx#L834-L841)；「生成摘要」只 toast：[L1003-L1010](../../src/renderer/pages/SearchPage.tsx#L1003-L1010)。
  - 「全部收件箱」/账号收件箱请求只带 `accountId` 或无条件，没限定 inbox：[MailPage.tsx](../../src/renderer/pages/MailPage.tsx#L93-L107)；后端在无 folder/smartView 条件时不排除 sent/trash/junk：[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L1866-L1908)；mock 实现明确只取 inbox：[mailView.ts](../../src/renderer/lib/mailView.ts#L104-L113)，真实与 mock 语义不一致。
  - 搜索结果只有 `id/subject/snippet/matchedIn`；不在已加载列表时，预览被拼成「本地邮件」、空邮箱/时间/附件、正文仅 160 字片段：[SearchPage.tsx](../../src/renderer/pages/SearchPage.tsx#L344-L383)、[SearchService.ts](../../src/main/services/SearchService.ts#L46-L53)；「在邮件中打开」只设置 `selectedId`，不按 ID 加载邮件或定位所在目录/分页：[MailPage.tsx](../../src/renderer/pages/MailPage.tsx#L447-L472)、[L517-L563](../../src/renderer/pages/MailPage.tsx#L517-L563)。
  - 搜索 `total` 是 `LIMIT` 后 `rows.length`，不是真实命中总数：[SearchService.ts](../../src/main/services/SearchService.ts#L88-L108)。
- **影响**：阅读区移动/标签对用户显示已操作但完全无效；全部收件箱混入已发送/垃圾/已删除；搜索保存/摘要无效；搜索旧邮件预览不完整、跳转可能找不到；命中数被分页上限截断。
- **修复**：阅读区移动/标签接真实 IPC；未实现前禁用并去掉成功文案。全部收件箱传 inbox role/文件夹集合；搜索结果补全必要 DTO 或按 id 获取详情；`mail?mail=id` 先定位账号/文件夹，或提供按 messageId 的单封接口；`total` 用独立 `COUNT(*)`，补 UI 组件/路由测试。

#### P1-09 日历与待办：提醒无调度、待办无页面、邮件 ICS 邀请不生效、RRULE 周规则错误

- **证据**：
  - 日历页仍宣称「提醒通过系统通知展示」：[CalendarPageLive.tsx](../../src/renderer/components/calendar/CalendarPageLive.tsx#L714-L717)；但 `calendar:reminders` 在渲染层无调用，主进程也只有查询接口：[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L3096-L3104)、[CalendarService.ts](../../src/main/services/calendar/CalendarService.ts#L480-L500)，没有调度器/Notification。
  - 页面标题为「日程与待办」，但文件无 todo 状态/查询/操作；`IPC_CHANNELS` 无 `todos:*`；待办只由 Agent/洞察动作写入 `todos` 表：[MailOpsService.ts](../../src/main/services/agent/MailOpsService.ts#L130-L141)；摘要卡「创建待办」只改本地 state（见 P1-02）。
  - 邮件阅读区的 ICS 邀请条以 `prototypeMock.icsInvite.title` 为门控：`prototypeMock` 在生产为空，因此真实 `.ics` 邮件不显示邀请卡：[ReadingPane.tsx](../../src/renderer/components/mail/ReadingPane.tsx#L535-L548)、[prototypeMock.empty.ts](../../src/renderer/lib/prototypeMock.empty.ts#L7)；弹窗「确认加入」也只 toast：[ReadingPane.tsx](../../src/renderer/components/mail/ReadingPane.tsx#L131-L142)。目前真实可用路径仅是日历页手动粘贴/选 ICS 文件。
  - `RRule.parseRRule` 解析 `BYDAY`，但 `buildOccurrenceStart` / `expandRRule` 不消费 `byDay`：[RRule.ts](../../src/main/services/calendar/RRule.ts#L93-L101)、[L104-L174](../../src/main/services/calendar/RRule.ts#L104-L174)；`IcsParser` 未支持 EXDATE/RDATE/DURATION。现有 `rrule.test.ts` 仅测 `BYDAY` 可解析，展开用例不带 `BYDAY`。
- **影响**：设了提醒也不会通知；创建待办后没有入口查看/完成；收到 `.ics` 邀请不能一键加入；`FREQ=WEEKLY;BYDAY=MO,WE` 只展开起始星期，漏掉其他日子；重复事件编辑/删除会影响整个系列且无范围提示。
- **修复**：主进程实现提醒调度（启动补查、周期/下次提醒时间、按 occurrence+remindAt 去重）与 Notification；新增 todos list/update/delete IPC 与日历待办面板；阅读区从真实附件读取 ICS 并调用 `calendar:icsPreview/icsApply`；实现 BYDAY+WKST、EXDATE/RDATE；对重复系列编辑提供「仅此实例/整个系列」及明确提示。

#### P1-10 Outlook / Microsoft 365 OAuth 与 Graph 未装配，但界面仍宣称支持

- **证据**：
  - `accounts:oauthStart` 固定返回 `notAvailable`：[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L1864)；同步对 graph 类型返回「暂不支持」：[L1221](../../src/main/ipc/registerHandlers.ts#L1221)；发件只走 SMTP + Vault 密码：[L1404-L1434](../../src/main/ipc/registerHandlers.ts#L1404-L1434)。
  - `MicrosoftAuthService` / `GraphClient` 仅存在于自身文件，生产无 import/实例化；OAuth state/PKCE 的安全实现未接入运行时。
  - 添加账号的 OAuth 按钮在真实模式只能得到未接入提示；设置页账号说明仍写「支持 Microsoft 365（OAuth 2.0）与 CalDAV/CardDAV」：[SettingsPage.tsx](../../src/renderer/pages/SettingsPage.tsx#L587-L592)；CalDAV 卡片则已如实标「开发中」。
- **影响**：Microsoft 365 / Outlook.com 不能按产品承诺添加、同步或发件；`GraphClient` 与安全代码容易被误认为已交付。当前只能用应用密码/授权码配置其他 IMAP 服务商。
- **修复**：若 V1 要交付，组合根实例化 `MicrosoftAuthService`、实现授权回调/令牌持久化与 Graph 收发/回写/发件适配器；若本版不交付，移除「支持」文案，禁用到入口并明确标「开发中」，不要保留误导性 stub。

#### P1-11 Agent 目标校验与洞察/报告闭环缺陷

- **证据**：
  - `ToolRegistry` 的写操作只校验 `messageIds` 在 scope 内，`folderId` 原样进入 target：[ToolRegistry.ts](../../src/main/services/agent/ToolRegistry.ts#L702-L745)；`AgentActionService.propose()` 对 `move_messages` 只查 `folders WHERE id=?`，不校验目录属于邮件账号：[AgentActionService.ts](../../src/main/services/agent/AgentActionService.ts#L117-L140)；`MailOpsService` / `PendingOpsService` 以源邮件账号调用目标 folderId，可能跨账号使用 remote_path。
  - 洞察「规则草稿」只更新状态并返回内存对象，不写 `rules` 表：[InsightService.ts](../../src/main/services/InsightService.ts#L346-L363)；UI 提示已生成、请到规则页确认，但规则页无草稿。
  - 洞察「创建待办」在 `confirm:true` 时已执行动作，但不返回契约中的 `todo` 字段；前端因 `res.todo` 为空而提示「请到 Agent 动作面板确认」：[InsightService.ts](../../src/main/services/InsightService.ts#L383-L405)、[AgentPageLive.tsx](../../src/renderer/components/agent/AgentPageLive.tsx#L572-L576)、[ReportsPageLive.tsx](../../src/renderer/components/aggregation/ReportsPageLive.tsx#L346-L350)、[AggregationPageLive.tsx](../../src/renderer/components/aggregation/AggregationPageLive.tsx#L703-L707)。
  - `ReportService.generate()` 对事件报告只用 `topicIds` 生成标题/提示，来源查询只按 scope：[ReportService.ts](../../src/main/services/ReportService.ts#L192-L243)；聚合页传 `scopeOverride: scope` 和单个 `topicIds` 时，报告会纳入当前 scope 下所有事件邮件：[AggregationPageLive.tsx](../../src/renderer/components/aggregation/AggregationPageLive.tsx#L1013-L1024)。现有报告测试未传 `topicIds`。
- **影响**：Agent 可把 A1 账号邮件移入 A2 文件夹，导致本地目录错乱与回写失败；确认卡只显示 UUID 不可理解；洞察草稿「成功」但不存在；创建待办已落库却提示待确认；事件报告统计口径错误。
- **修复**：目标目录按每封邮件源账号校验（服务层/事务二次校验）；确认卡解析真实文件夹名与账号；规则草稿持久化为明确草稿状态或不再提示成功；`create_todo` 返回已建 todo；报告来源按 topic 的 messageIds 与 scope 交集限制。补跨账号/多 topic 测试。

#### P1-12 设置/账号编辑「保存成功」不持久化；添加账号校验不失效、「记住密码」无效

- **证据**：
  - 通用设置（开机启动、关闭行为、通知、勿扰、主题、列表密度等）均为 `useState`/`defaultChecked`/`defaultValue`，没有 `settings:get/set`：[SettingsPage.tsx](../../src/renderer/pages/SettingsPage.tsx#L231-L255)、[L765-L895](../../src/renderer/pages/SettingsPage.tsx#L765-L895)；设置页主题 effect 仅挂载期间切换：[L421-L426](../../src/renderer/pages/SettingsPage.tsx#L421-L426)；「Windows 通知权限正常」是无条件静态文案，[L832-L842](../../src/renderer/pages/SettingsPage.tsx#L832-L842)。
  - 签名/模板从 `prototypeMock` 初始化（生产为空），新增只改本地数组并 toast「已保存」：[SettingsPage.tsx](../../src/renderer/pages/SettingsPage.tsx#L240-L241)、[L1957-L1970](../../src/renderer/pages/SettingsPage.tsx#L1957-L1970)、[L2042-L2055](../../src/renderer/pages/SettingsPage.tsx#L2042-L2055)；「通讯录与日历设置已保存」只 toast：[L1252-L1254](../../src/renderer/pages/SettingsPage.tsx#L1252-L1254)；「恢复默认设置」只 toast：[L1602-L1609](../../src/renderer/pages/SettingsPage.tsx#L1602-L1609)。
  - 账号「编辑配置 → 保存设置」只关闭 Sheet 并 toast，不调用 `accounts:update`：[SettingsPage.tsx](../../src/renderer/pages/SettingsPage.tsx#L1877-L1884)。`settings:set` 主进程只允许 `ui.*` 与 `rules.aiThreshold`：[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L451-L459)、[L3118-L3135](../../src/main/ipc/registerHandlers.ts#L3118-L3135)。
  - 添加账号：`canSave` 只看 `verify === 'pass' || 'partial'`；邮箱/密码/主机/端口/协议/加密的 onChange 不重置 `verify`，保存时不再测试：[AddAccountDialog.tsx](../../src/renderer/components/shared/AddAccountDialog.tsx#L128)、[L157-L235](../../src/renderer/components/shared/AddAccountDialog.tsx#L157-L235)、[L286-L337](../../src/renderer/components/shared/AddAccountDialog.tsx#L286-L337)、[L408-L563](../../src/renderer/components/shared/AddAccountDialog.tsx#L408-L563)。`remember` 状态未传入 `buildAccountSaveInput`：[L89](../../src/renderer/components/shared/AddAccountDialog.tsx#L89)、[accountSetup.ts](../../src/renderer/lib/accountSetup.ts#L198-L235)，取消勾选仍写入凭据。
- **影响**：重启后主题/开机启动/通知/签名/模板/账号编辑全部丢失，界面却显示已保存；测试通过后改错配置仍可保存；用户取消「记住密码」仍存储密码，违反隐私选择；「Windows 通知权限正常」与真实通知能力不符。
- **修复**：为每组设置定义键与 IPC，启动 hydrate、变更即存并回显失败；签名/模板落库并接入写信；账号编辑调用 `accounts:update`；任何凭据/端点字段变化立即重置 verify 并要求重新测试；实现 remember 语义或删除该选项；静态状态改为真实检测。

#### P1-13 发件箱「立即重试」在仍失败时提示「已重新发送」

- **证据**：`OutboxDialog.act` 只在 `res.ok` 上分支，重试成功即 toast「已重新发送」：[OutboxDialog.tsx](../../src/renderer/components/mail/OutboxDialog.tsx#L115-L130)；`send:retry` 无论重试后状态为 `failed`/`maybe_sent`/`sending` 都返回 `ok: true`（含 state/error）：[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L2215-L2233)。
- **影响**：SMTP 错误未修复时用户看到发送成功，条目却仍失败或可能已发出，容易造成重复点击或误判已送达。
- **修复**：UI 仅在 `state === 'sent'` 时提示成功；其他状态显示「仍未发送」/「待确认」并展示错误；或后端在重试未成功时返回结构化失败，避免 `ok` 语义混淆。

### 4.3 P2 功能/体验问题

| 编号 | 问题 | 证据 | 影响/建议 |
|------|------|------|-----------|
| P2-01 | 语义搜索/搜索体验缺陷：每键触发 IPC/模型调用、无防抖/取消；`rerank` 前端未传；意图缓存把还原后的查询写入 `app_settings` 且不清 TTL；总数只是本页数 | [SearchPage.tsx](../../src/renderer/pages/SearchPage.tsx#L197-L323)、[mailView.ts](../../src/renderer/lib/mailView.ts#L372-L391)、[semanticSearch.ts](../../src/main/services/ai/semanticSearch.ts#L385-L499)、[SearchService.ts](../../src/main/services/SearchService.ts#L88-L108) | 连续输入可能多次计费/并发请求；手机号等查询 PII 残留；长期 settings 表膨胀；结果计数误导。建议 250–400ms 防抖、AbortSignal、仅在内存保存敏感映射、UI 接 rerank；总数用 COUNT(*) |
| P2-02 | 同步/回写状态与并发：桌面把 `maxAttempts` 固定为 1；账号状态逐目录覆盖，可能最终为 online 而 IPC 报 offline；崩溃后 `syncing` 不恢复；`ensureImapBodyLoaded` 吞错；`pending_ops.flush` 无单飞/抢占锁 | [registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L1182)、[SyncService.ts](../../src/main/services/sync/SyncService.ts#L115-L146)、[L353-L359](../../src/main/services/sync/SyncService.ts#L353-L359)、[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L1233-L1313)、[PendingOpsService.ts](../../src/main/services/sync/PendingOpsService.ts#L147-L181) | 瞬时失败无退避重试；状态可信度差；正文空白无错误提示；防抖/手动同步/永久删除重叠时可能重复执行 MOVE/EXPUNGE。建议统一状态汇总、启动清理、为每账号单飞锁与原子 inflight、正文错误结构化返回 |
| P2-03 | 解析 worker 被构建但主流程未使用；POP3 下载无字节上限；超大/复杂邮件在主线程解析 | [build-main.mjs](../../scripts/build-main.mjs#L15)、[parseWorker.ts](../../src/main/workers/parse/parseWorker.ts#L17-L33)、[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L1217)、[L1255](../../src/main/ipc/registerHandlers.ts#L1255)、[Pop3Client.ts](../../src/main/adapters/pop3/Pop3Client.ts#L51-L100)、[parseTask.ts](../../src/main/workers/parse/parseTask.ts#L59-L84) | 大邮件/嵌套/恶意 POP3 响应可阻塞主进程或 OOM；建议 POP3 总字节上限、真正使用 parse worker、`oversized` 不调用 `simpleParser` |
| P2-04 | 日历细节：CANCEL 绕过 SEQUENCE 校验；重复日程编辑/删除影响整个系列但无范围提示；联系人/规则/日程删除缺确认 | [CalendarService.ts](../../src/main/services/calendar/CalendarService.ts#L410-L423)、[CalendarPageLive.tsx](../../src/renderer/components/calendar/CalendarPageLive.tsx#L137-L180)、[ContactsPageLive.tsx](../../src/renderer/components/contacts/ContactsPageLive.tsx#L872-L881)、[RulesManagerLive.tsx](../../src/renderer/components/rules/RulesManagerLive.tsx#L184-L201) | 旧 SEQUENCE CANCEL 可能删掉新日程；误点删除无法恢复、编辑一次改全系列。建议 CANCEL 同按 SEQUENCE 比较；统一确认弹窗与范围说明 |
| P2-05 | EML：预览未走统一 `MailHtmlView`/远程图片阻断/外链确认；导出 `.eml` 仅纯文本，丢 HTML、附件、CC/BCC、Message-ID 等 | [MailPage.tsx](../../src/renderer/pages/MailPage.tsx#L126-L140)、[L875-L901](../../src/renderer/pages/MailPage.tsx#L875-L901)、[EmlPreviewDialog.tsx](../../src/renderer/components/mail/EmlPreviewDialog.tsx#L57-L88)、[emlFile.ts](../../src/main/emlFile.ts#L54-L73) | 外部 EML 体验差；导出后丢失格式/附件；预览依赖 CSP 兜底。建议复用统一渲染组件、主进程读取原始 RFC822 或完整重建 MIME、预览补附件列表 |
| P2-06 | 批量移动按文件夹名称去重跨账号；不同账号同名目录会失败；重复日程/删除确认缺失（后者见 P2-04） | [MailListPane.tsx](../../src/renderer/components/mail/MailListPane.tsx#L158-L168)、[L388-L395](../../src/renderer/components/mail/MailListPane.tsx#L388-L395)、[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L2137-L2138) | 多账号同名目录批量操作失败。建议按账号分组目标或允许按账号选择目录 |
| P2-07 | 侧栏账号菜单假动作/固定进度；快捷键帮助与实际绑定不一致；状态点/「待同步」入口失实；列表行嵌套交互元素可访问性风险 | [MailSidebar.tsx](../../src/renderer/components/mail/MailSidebar.tsx#L248-L277)、[StatusBar.tsx](../../src/renderer/components/layout/StatusBar.tsx#L30-L45)、[AppShell.tsx](../../src/renderer/components/layout/AppShell.tsx#L45-L75)、[MailListPane.tsx](../../src/renderer/components/mail/MailListPane.tsx#L550-L618) | 「立即收信」只 toast、停用只提示「原型」、首次同步固定 312/500；快捷键帮助部分无效；读屏/键盘语义差。建议接真实同步/启停、删除假进度、统一快捷键定义并排除输入框、改用语义列表 |
| P2-08 | Agent 次要闭环：AI 可用状态只在首次初始化；同会话 `start()` 可并发；清空会话失败仍报成功；草稿预览无法回填写信；生产空态快捷指令缺失 | [agentStore.ts](../../src/renderer/stores/agentStore.ts#L141-L165)、[L284-L300](../../src/renderer/stores/agentStore.ts#L284-L300)、[AgentRuntime.ts](../../src/main/services/agent/AgentRuntime.ts#L241-L270)、[AgentPageLive.tsx](../../src/renderer/components/agent/AgentPageLive.tsx#L625-L629)、[L1214-L1225](../../src/renderer/components/agent/AgentPageLive.tsx#L1214-L1225) | 配置后需重启 Agent；并发 turn 串线；清空失败误导；草稿「去撰写页打开」丢失内容。建议可用性重查、同会话 BUSY、失败提示、通过草稿回填编辑器 |
| P2-09 | 写信工具栏/签名假操作与关闭未保存：下划线/对齐/颜色/字号/插入链接图片等多只 toast；签名不生效；关闭直接跳转无确认 | [ComposePage.tsx](../../src/renderer/pages/ComposePage.tsx#L570-L600)、[L1039-L1117](../../src/renderer/pages/ComposePage.tsx#L1039-L1117)、[L1186-L1198](../../src/renderer/pages/ComposePage.tsx#L1186-L1198)、[L784-L792](../../src/renderer/pages/ComposePage.tsx#L784-L792) | 用户以为格式/签名已生效；误关丢失编辑。建议实现 TipTap 命令或禁用按钮，移除假成功，关闭前自动保存草稿/确认 |
| P2-10 | 搜索服务器/高级构造器仍为「后续版本」占位；迁移/备份/数据清除/日志诊断仍禁用（已如实标注）；搜索空态仍引导不可用入口 | [SearchPage.tsx](../../src/renderer/pages/SearchPage.tsx#L390-L404)、[L852-L865](../../src/renderer/pages/SearchPage.tsx#L852-L865)、[MigrationPage.tsx](../../src/renderer/pages/MigrationPage.tsx#L29-L57)、[SettingsPage.tsx](../../src/renderer/pages/SettingsPage.tsx#L1364-L1413) | 旧报告相关项部分已修复为诚实占位；空态建议与实际能力不符。建议实现或禁用并调整文案/空态引导 |

### 4.4 真实模式功能矩阵

| 模块 | 状态 | 主要依据 |
|------|------|----------|
| 账号接入/测试/保存 | **部分真实**：测试、保存、首次同步真实；OAuth 固定不可用；测试后改配置不失效；remember 无效 | [AddAccountDialog.tsx](../../src/renderer/components/shared/AddAccountDialog.tsx#L286-L337)、[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L1819-L1864) |
| 收件箱/文件夹/智能视图 | **部分真实**：同步/目录 CRUD/计数真实；全部收件箱范围错；目录级操作不回写；侧栏假动作；智能视图计数仅当前页 | P1-03、P1-08、P2-07 |
| 阅读/会话/HTML 安全 | **部分真实**：会话读取、DOMPurify、默认阻断远程图片、外链确认真实；移动/标签假；AI 占位；ICS 不显示；附件不可用 | P1-01、P1-02、P1-08、P1-09 |
| 搜索 | **部分真实**：本地关键词/语义真实；服务端/高级占位；预览合成、跳转不可靠；保存/摘要假；每键模型请求 | P1-08、P2-01、P2-10 |
| 写信/草稿/定时/发件箱 | **部分真实**：草稿落库、真实 SMTP、幂等/抢占/歧义/重试/调度部分已接；回复/转发、附件、CC/BCC、通讯录、模板、签名、草稿账号有缺陷 | P0-01、P1-01、P1-06、P1-07、P1-13 |
| AI 设置/隐私同意/用量 | **设置为真，邮件侧脱节**：Provider/路由/测试/用量/隐私/脱敏真实；`aiConfigured` 不刷新；摘要/起草/润色未接 | P1-02 |
| Agent 对话/动作确认/范围/洞察/产物 | **主体真实**：会话/流/动作确认/引用/洞察/部分产物走 IPC；存在 scope 越界、目标账号校验、草稿交接、并发等 | P0-04、P1-11、P2-08 |
| 聚合/报告 | **主体真实**：查询/主题/生成/导出走 IPC；事件报告忽略 topicIds；失败可能保留旧结果 | P1-11、P2-02 |
| 日历/ICS/待办 | **部分真实**：日历/事件 CRUD、基础 ICS、RRULE 基础展开；无提醒闭环、待办无 UI、BYDAY/EXDATE 缺失、ICS 邀请不生效 | P1-09、P2-04 |
| 联系人 | **主体真实**：CRUD/分组/vCard/CSV 导入导出真实；删除无确认、拖拽文案不实、日程标题预填无效 | P2-04、P2-12 |
| 规则/过滤器 | **部分真实**：CRUD/预览/对现有邮件运行/命中记录真实；新邮件不自动执行；copy_to 未实现；AI 标签未接线、阈值不生效 | P0-02 |
| 账号数据管理 | **真实**：筛选分页、编辑显示名/启停、批量、CSV、审计走 IPC；导出仍缺 CSV 公式防护 | P2-14 |
| 迁移/备份/清除/诊断 | **如实占位**：迁移、备份恢复、清除、日志诊断均禁用并说明；占用统计真实 | P2-10 |
| 更新 | **手动链路真实但不安全/版本失效**：检查/下载/打开走主进程；无自动检查；哈希可选、URL 可控、无签名、版本不变 | P1-14、P1-15、P1-17 |
| EML 打开与导出 | **部分真实**：只读预览；无附件/链接处理不统一；导出缺 HTML/附件 | P2-05 |
| 生产构建 mock 情况 | **旧演示数据/完整 ScreensPage 已移除**；仍残留 mock-only 字面量与死分支 | P2-20 |

### 4.5 旧功能审计结论复核（对照 12 月 23 日报告）

| 旧项 | 当前状态 | 说明 |
|------|----------|------|
| P0-01 主进程未装配同步/发件/连通性/PendingOps/OAuth | **部分修复** | IMAP/POP3 同步、SMTP 发件、OutboxScheduler、连通性、PendingOps、Vault 已在组合根装配；后台周期同步、通知、重试、OAuth/Graph 仍未闭环 |
| P1-01 生产依赖高危漏洞（xlsx 等） | **基本修复** | `xlsx` 移除；生产依赖 0 漏洞；开发/打包链仍有 8 个（7 moderate/1 high，`tar` 等） |
| P1-02 生产包 mock 数据与 2MB 单 chunk | **基本修复** | alias 空模块 + 懒加载 + dist 扫描；chunk 566 kB 以下；仍残留 mock-only 文案/死分支 |
| P1-03 RRULE BYDAY 未参与展开 | **未修复** | 见 P1-09 |
| P1-04 日历提醒无调度/通知 | **未修复** | 见 P1-09 |
| P1-05 真实模式页面静态占位 | **部分修复** | 迁移/备份/清除/日志已改为如实禁用；搜索服务端/高级、设置持久化、待办仍缺；新增多处假成功（P1-08、P1-12） |
| P1-06 无覆盖率/组件测试/真实 E2E | **未实质改变** | 仍无 coverage/E2E/React 组件测试；测试数量增至 654，但盲区仍在，见 P2-19 |
| P1-07 文档治理失真 | **部分改善** | 新增发布/部署/用户文档与验证记录，但源文档/交付副本不一致、旧审计未标失效，见 P2-16/P2-17 |
| P1-08 缺打包/安装包/许可证/CI | **部分修复** | electron-builder/NSIS/更新检查与安装包已存在；README/LICENSE/CI/签名仍缺 |
| 旧安全 15 项 | **多数已修复** | 详见第 5 节；当前剩余风险集中在更新执行链、打印路径、日志披露、渲染层权限面与低风险加固项 |

---

## 5. 安全与隐私审计

### 5.1 总体结论

与 12 月 23 日安全审计相比，风险面显著收敛：旧 Critical SEC-01（已保存 API Key 改 Base URL 外带）已由 origin 绑定修复；SEC-02 设置门禁、SEC-04 出站脱敏、SEC-06/13 传输与 POP3 注入、SEC-07 主视图远程内容、SEC-08 联系人导出、SEC-10 OAuth/Graph 代码、SEC-11 CSP/导航、SEC-14 mock/capture 隔离、SEC-15 启动失败均已处理。当前**未发现可远程无交互直接利用的 Critical 问题**，也未发现真实硬编码密钥（测试中的 `sk-*` 均为夹具）。

但仍有 1 项 High、若干 Medium/Low，主要属「渲染层失陷后的权限升级」与发布链安全，而非现成 XSS 入口。

### 5.2 当前安全发现（含安全 P0）

#### P0-04 Agent 读取范围可越界：sender 条件绕过 scope，聚合/实体概览分支未过滤

- **证据**：
  - `buildScopeSql()` 返回的条件串没有整体外层括号：[ScopeGuard.ts](../../src/main/services/data-access/ScopeGuard.ts#L104-L163)；`QueryService.searchMessages()` 将 sender 条件作为一个**未加括号的 OR 表达式**加入 `conditions`，最后统一用 `' AND '` 拼接：[QueryService.ts](../../src/main/services/data-access/QueryService.ts#L670-L690)。scope 为账号 A 时，SQL 实际形如 `scopeFilters AND senderEmail LIKE ? OR senderName LIKE ?`；按 SQL 优先级，发件人姓名分支可绕过 scope 及其他筛选。`search_messages` / `semantic_search` 向 Agent 暴露 `sender` 参数：[ToolRegistry.ts](../../src/main/services/agent/ToolRegistry.ts#L535-L556)。
  - `QueryService.aggregate()` 的 `event` 分支直接 `loadTopics()`、`insight` 分支直接 `loadInsights({})`，均未按 scope 过滤：[QueryService.ts](../../src/main/services/data-access/QueryService.ts#L824-L829)；Agent 工具 `aggregate_messages` 直接调用该函数：[ToolRegistry.ts](../../src/main/services/agent/ToolRegistry.ts#L584-L607)。
  - `getEntityOverview()` 的 `topic`/`report` 分支返回全部 topics / reports 摘要：[QueryService.ts](../../src/main/services/data-access/QueryService.ts#L1007-L1046)；该函数作为 `get_entity_overview` 工具暴露：[ToolRegistry.ts](../../src/main/services/agent/ToolRegistry.ts#L619-L633)。
  - 现有越权测试只覆盖带 ID 的工具，未覆盖 `search_messages` 的 sender、`aggregate_messages` 的 event/insight 与 `get_entity_overview` 的 topic/report；`queryService.test.ts` 也缺少跨账号同名发件人/多报告隔离断言。
- **影响**：用户只选择账号 A/某个上下文范围时，Agent 仍可能把账号 B 的邮件、主题、报告摘要或洞察读入模型上下文（再经过脱敏后发送给第三方模型），违反产品「Agent 只能访问上下文范围与工具不能绕过范围校验」的数据边界。这是正常参数即可触发的隐私与授权缺陷，不只是极端注入。
- **复现**：建两个账号 A/B，B 有发件人姓名「王敏」的邮件；scope 仅选 A，调用 `search_messages({ query: '', sender: '王敏' })`；或在含多个 topic/report 的数据集上，scope 仅选 A，调用 `aggregate_messages({ dimension: 'event' })`、`get_entity_overview({ type: 'report', ... })`，观察返回 scope 外内容。
- **修复**：sender 条件整体加括号（或用嵌套 `EXISTS`/子查询）；对 Agent 可读的 topics、reports、insights、todos、attachments 统一先按 scope 内 messageIds 过滤或反向裁剪；为 `getEntityOverview`/`aggregate` 增加 scope 回归测试（双账号、同名发件人、多 topic/report）。

#### P1-14（High）更新安装链：渲染层可指定任意 GitHub 可执行文件，哈希可选，主进程最终直接执行

- **证据**：
  - `app:update:download` 接受渲染层传入的 `version/url/sha256/fileName`，`sha256` 可选：[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L3184-L3201)；`app:update:openDownloaded` 只检查路径在更新目录且扩展名为 `.exe/.msi` 后 `shell.openPath`：[desktopApp.ts](../../src/main/desktopApp.ts#L441-L449)、[updateService.ts](../../src/main/services/update/updateService.ts#L276-L281)。
  - 下载 URL 只限制到 `github.com`、`api.github.com`、`objects.githubusercontent.com` 等域名与 `.exe/.msi` 后缀，**不绑定到本仓库或当前检查到的 Release**：[updateService.ts](../../src/main/services/update/updateService.ts#L23-L29)、[L253-L264](../../src/main/services/update/updateService.ts#L253-L264)。
  - SHA-256 仅在 `request.sha256` 非空时校验，空值直接重命名为最终文件：[L338-L345](../../src/main/services/update/updateService.ts#L338-L345)；GitHub 资产无 `digest` 时 `downloadSha256=null`（[L156-L162](../../src/main/services/update/updateService.ts#L156-L162)），设置页仍正常下载并传 `null`：[SettingsPage.tsx](../../src/renderer/pages/SettingsPage.tsx#L461-L470)。
  - 安装包/主程序未签名（NotSigned）；preload 暴露通用 `invoke`：[preload/index.ts](../../src/preload/index.ts#L22-L29)。现有测试只覆盖正确/错误 SHA，未覆盖 `null`。
- **攻击路径**：渲染层被注入脚本 → 调 `app:update:download` 下载任意 GitHub 仓库的 `.exe`（省略 sha 或填匹配值）→ 调 `app:update:openDownloaded` → 主进程启动未签名可执行文件 → 沙箱外任意代码执行，读取 SQLite 邮件库/凭据/文件。无需用户二次确认。
- **修复**：下载请求绑定到主进程最近一次 `checkForUpdates()` 的 Release/asset id；禁止渲染层自由指定 URL/文件名；强制 SHA-256 或签名清单；对安装包做 Authenticode 发布者校验；打开前重新校验并加主进程确认。补 `sha256=null`、跨仓库 URL、下载后被替换的测试。

#### P2-11（Medium）打印路径绕过远程图片阻止，打印窗口无 CSP，临时文件含正文

- **证据**：渲染层打印前只调用 `sanitizeMailHtml`，不调用 `prepareMailHtml`/`rewriteRemoteImages`：[MailPage.tsx](../../src/renderer/pages/MailPage.tsx#L875-L901)；`sanitizeMailHtml` 保留 `img` 远程 `src`；主进程直接拼接 `request.html` 到打印 HTML：[desktopApp.ts](../../src/main/desktopApp.ts#L329-L369)；打印窗口使用 `file://` 且无 CSP：[L372-L400](../../src/main/desktopApp.ts#L372-L400)。临时文件写入 `%TEMP%`，仅 finally 删除，崩溃会残留。
- **影响**：用户打印含追踪像素的邮件会真实请求远程图片，泄露 IP/打印时间等，违背默认阻止远程图片的承诺。
- **修复**：渲染层/主进程双重 `prepareMailHtml(html, false)`；打印 HTML 注入严格 CSP 或拦截网络；临时文件使用受控目录与权限并在异常退出时清理；补远程图片不发起请求的测试。

#### P2-12（Medium）同步日志实际落盘/清理，但 UI 与隐私说明称「不会生成日志文件/无轮转」

- **证据**：代码将日志写入 `%APPDATA%\MailAgent\logs\sync-YYYYMMDD.log`：[desktopApp.ts](../../src/main/desktopApp.ts#L462-L463)、[SyncLog.ts](../../src/main/services/sync/SyncLog.ts#L48-L67)，并实现 7 天清理：[SyncLog.ts](../../src/main/services/sync/SyncLog.ts#L13-L46)。设置页却写「当前版本不会生成或导出日志文件」「未实现日志轮转」：[SettingsPage.tsx](../../src/renderer/pages/SettingsPage.tsx#L1366-L1410)、[L1623](../../src/renderer/pages/SettingsPage.tsx#L1623)；隐私说明亦称无轮转：[aiPrivacy.ts](../../src/shared/aiPrivacy.ts#L42)、[L57](../../src/shared/aiPrivacy.ts#L57)。
- **额外问题**：脱敏只是顶层键名黑名单（`password/secret/token/...`）：[SyncLog.ts](../../src/main/services/sync/SyncLog.ts#L22-L31)；`prune` 仅在进程首次写入时执行，长期运行不会按天清理。
- **影响**：隐私披露与实现相反；日志含账号 ID/消息 ID/服务器错误文本等元数据；用户无法通过界面查看/清除。
- **修复**：统一隐私说明、设置页与实现；日志改字段白名单/哈希 ID；按天或定时执行 prune；提供打开目录/清除日志入口，或默认关闭日志。

#### P2-13（Medium）渲染层仍拥有全部业务 IPC 能力，高风险动作无主进程级二次确认

- **证据**：preload 暴露通用 `invoke`（[preload/index.ts](../../src/preload/index.ts#L22-L29)）；主进程注册全部通道并仅校验发送方来源（[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L3232-L3243)）；`send:queue` 在 IPC 层直接入队并发送（[L2189-L2213](../../src/main/ipc/registerHandlers.ts#L2189-L2213)）；批量删除、清空、设置修改等均无主进程确认。
- **影响**：一旦渲染层失陷，可直接以用户身份发信、删除/清空邮箱数据、读取全部邮件联系人并外带，并与 P1-14 组合成原生代码执行。当前未发现直接 XSS 入口，因此定 Medium（纵深防御），建议按最小权限拆分 preload/敏感动作主进程确认。

#### P2-14（Low）账号数据导出与 AI 用量导出仍缺 CSV 公式注入防护

- **证据**：`AccountManagementService` 的 `csvCell` 仅处理引号/逗号/换行（[AccountManagementService.ts](../../src/main/services/accounts/AccountManagementService.ts#L148-L152)）；`usageService.csvEscape` 同样无公式前缀转义（[usageService.ts](../../src/main/services/ai/usageService.ts#L86-L89)）。联系人导出已使用防护版本（[vcardCsv.ts](../../src/main/services/contacts/vcardCsv.ts#L333-L338)）。
- **影响**：账号显示名、Provider/模型名等含 `=HYPERLINK(...)` 等内容时，在 Excel 打开可能触发公式；前置条件为导出并用桌面表格软件打开，定 Low。
- **修复**：统一复用带 `^[=+\-@\t\r]` 前置单引号的 `csvCell` 并清除控制字符。

#### P2-15（Low）隐私与加固项合集

| 项 | 证据 | 说明/建议 |
|----|------|-----------|
| 隐私同意版本门禁失效 | 仅 `ai:providers:save` 检查 `isPrivacyAccepted()`：[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L2413-L2420)；AI 调用路径不检查；`ai:settings:set` 可把 `privacyAccepted` 设 true：[L2504-L2517](../../src/main/ipc/registerHandlers.ts#L2504-L2517) | 隐私说明版本变化后旧 Provider 仍可直接发送内容；建议在统一 AI 入口检查版本，并记录真实确认来源 |
| 隐私说明「不发送 API Key」措辞不准确 | [aiPrivacy.ts](../../src/shared/aiPrivacy.ts) | Key 仍作为 `Authorization: Bearer` 发给所配置服务方，建议改为「不随请求内容发送；仅作为鉴权头发送至所配置服务方」 |
| AI Base URL 本机 SSRF 残余 | `normalizeBaseUrl` 仅限制远程明文 HTTP，允许任意 HTTPS 与 loopback HTTP：[providerService.ts](../../src/main/services/ai/providerService.ts#L168-L200) | 渲染层可让主进程请求本机端口（不泄露已保存 Key）；建议解析后限制私网/链路本地并禁止跨 origin 重定向，或提供显式本地网关开关 |
| 打包应用信任 `VITE_DEV_SERVER_URL` | [desktopApp.ts](../../src/main/desktopApp.ts#L40)、[L56-L59](../../src/main/desktopApp.ts#L56-L59)、[L297-L303](../../src/main/desktopApp.ts#L297-L303) | 生产构建应忽略该变量；能设置环境变量者已具本机权限，定 Low |
| 个别 IPC 字段无界 | `insightActionSchema.payload`、`aggregateExportSchema.result` 为无界 `z.record`：[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L576-L592) | 加 JSON 大小/结构上限；`app:notify` 文本也建议加 max |
| `.eml` 预览未走统一安全渲染 | 只 `sanitizeMailHtml` + `dangerouslySetInnerHTML`：[EmlPreviewDialog.tsx](../../src/renderer/components/mail/EmlPreviewDialog.tsx#L57-L88) | 当前靠生产 CSP 兜底；建议复用 `MailHtmlView` 并补外链确认 |

> 另：POP3 无总字节上限、parse worker 未接主流程属资源耗尽风险，见 P2-03；安全审计原 R-08；`.eml` 预览的附件缺失见 P2-05。

### 5.3 旧 SEC-01～SEC-15 复核

| 旧编号 | 当前状态 | 关键证据/说明 |
|--------|----------|----------------|
| SEC-01 Key 改 Base URL 外带 | **主体已修复** | `resolveRequestApiKey` 同源绑定；保存时 origin 变化且无新 Key 拒绝；`normalizeBaseUrl` 拒绝远程明文 HTTP/凭据 URL：[providerService.ts](../../src/main/services/ai/providerService.ts#L314-L321)、[L1068-L1078](../../src/main/services/ai/providerService.ts#L1068-L1078)；相关安全单测存在 |
| SEC-02 通用设置绕过隐私门禁 | **已修复** | `settings:get/set` 仅 `ui.*` 与 `rules.aiThreshold`，64KB 上限，敏感键 `FORBIDDEN_ACTION`：[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L451-L463)、[L3106-L3135](../../src/main/ipc/registerHandlers.ts#L3106-L3135) |
| SEC-03 IPC 发送方未校验 | **已修复**（权限面残余见 P2-13） | `senderGuard` 验证主窗口 webContents、主 frame、精确 origin；所有通道统一 wrapper：[senderGuard.ts](../../src/main/ipc/senderGuard.ts#L20-L55)、[registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L3232-L3243) |
| SEC-04 Agent 出站未脱敏 | **已修复** | 统一 `outboundRedaction`；Agent 工具结果/历史、语义搜索、洞察、聚合、报告、摘要/起草/标签全部接入；`redaction_attachments_only` 有消费者 |
| SEC-05 生产依赖高危漏洞 | **已解决主要风险**（本轮实测） | 移除 `xlsx`，生产依赖 0 漏洞；开发/打包链 8 个（7 moderate/1 high，`tar` 等），需在 CI 监控 |
| SEC-06 STARTTLS 降级 | **已修复** | `doSTARTTLS`/`requireTLS`、TLS 1.2、`rejectUnauthorized`、`none`+认证拒绝：[transportSecurity.ts](../../src/main/adapters/transportSecurity.ts#L3-L43) |
| SEC-07 历史/搜索远程内容绕过 | **主视图已修复**（打印/EML 残余） | 统一 `MailHtmlView`、默认阻断、外链确认；打印见 P2-11；EML 见 P2-15 |
| SEC-08 联系人导出注入 | **已修复** | `csvCell`/`vcardEscape` 防护并清控制字符：[vcardCsv.ts](../../src/main/services/contacts/vcardCsv.ts#L44-L54)、[L333-L338](../../src/main/services/contacts/vcardCsv.ts#L333-L338)；其他导出见 P2-14 |
| SEC-09 输入/资源限制 | **主体已修复** | 联系人 Base64/ICS/附件/Agent 大小限制；附件 worker 10s/128MB；残余见 P2-02、P2-03、P2-15 |
| SEC-10 Graph nextLink/OAuth state | **代码已修复，功能未接入** | Graph origin/path 校验、state/PKCE 主进程保存/一次性/TTL/定时安全比较；但生产未实例化 |
| SEC-11 CSP/导航 | **已修复**（保留 `style-src 'unsafe-inline'`） | `object-src`/`base-uri`/`form-action`/`frame-ancestors`、响应头、nosniff、Referrer-Policy、精确 origin、新窗口 deny；`app:openExternal` 校验 |
| SEC-12 隐私说明不实 | **基本对齐**（日志出现反向不一致） | 明文存储、DPAPI 范围、未提供备份/清除/诊断已披露；日志见 P2-12；模型 Key 文案见 P2-15 |
| SEC-13 POP3 CRLF 注入 | **已修复** | Pop3Client 命令卫生检查、拒绝 `none` 登录、STLS 失败即中止 |
| SEC-14 生产包 mock/capture | **已修复**（mock-only 文案残余） | 独立 capture 入口、构建删除 capture、生产 alias 空模块、dist 扫描；ASAR 无演示数据 |
| SEC-15 初始化失败/未关库 | **已修复** | `failStartup` 弹错误+关闭 DB+退出；`before-quit` 执行 checkpoint+close：[desktopApp.ts](../../src/main/desktopApp.ts#L471-L497)、[L559-L562](../../src/main/desktopApp.ts#L559-L562) |

### 5.4 隐私/安全正向控制（建议保留）

- Electron 隔离四件套（sandbox/contextIsolation/no nodeIntegration/webSecurity）。
- IPC 主窗口主 frame/精确 origin 校验；协议路径归一化/前缀/NUL 校验与安全响应头。
- Vault：`safeStorage` 不可用即拒绝保存/替换；不向渲染层返回 secret_ref。
- AI Key 同源绑定、Base URL 禁止远程明文 HTTP/凭据 URL、统一出站脱敏与流式延迟还原。
- Agent 禁止发送/永久删除；写操作必须 propose→确认；工具入口再次拒绝禁用工具。
- STARTTLS 强制、TLS 1.2、证书校验、POP3 STLS 失败中止。
- 附件 worker 内存/超时限制；`xlsx` 替换为 `read-excel-file`。
- DOMPurify 白名单、外链完整 URL 二次确认、远程图片默认阻止。
- 联系人导出防公式/vCard 注入；SQL 参数化；更新下载域名限制与大小/SHA 校验框架（需修复 P1-14 的可选哈希/URL 绑定）。
- 生产构建 mock 净化、ASAR 无应用源码/环境文件、交付 SHA256SUMS 一致。

---

## 6. 开发与交付审计

### 6.1 工程与发布问题（含工程 P0）

#### P0-05（工程）核心源码、测试、构建配置与锁文件未纳入版本库，项目无法从 Git 复现

- **证据**：
  - `git status`：本地 `main` 与 `origin/main` 同处于 `ebb98f8`，全历史只有 `211c9a7 Initial commit` 与 `ebb98f8 docs: sync project documentation...` 两次提交。
  - `git ls-files` 仅 15 个受控文件：12 份文档、`package.json`、`README.md` 和原型 README；`src/`、`tests/`、`scripts/`、`build/`、`public/`、`electron-builder.yml`、`package-lock.json`、`vite.config.ts`、`vitest.config.ts`、`tsconfig.json`、`.gitignore` 全部为未跟踪状态；`git status -uall` 约 686 条未跟踪路径。另有 6 份文档与 `package.json` 存在未提交修改。
  - 远端仓库规模仅约 281 KB，最新推送时间仍为 12 月 23 日（公开 GitHub API 只读查询）；本地分支没有把实际应用代码推送到远端。
- **影响**：新鲜克隆只能得到文档和清单，不能安装、构建、测试或复现当前安装包；代码历史、评审、回滚、归属与发布来源缺失。本机磁盘成为唯一事实来源，误删/换机/磁盘故障会丢失整个实现。这是当前最优先的工程阻断项。
- **修复**：先做密钥/PII 扫描并完成 P1-18 的 `.gitignore` 调整，再一次性纳入完整源码、测试、脚本、构建/打包配置、锁文件与文档，形成基线提交并推送；随后从干净克隆验证 `npm ci → typecheck → lint → test → build`，确认可复现后再继续功能开发。该修复应与 P1-18、P1-19 同批执行。

#### P1-15 所有重建包共用 `0.1.0`，无远端 Release，应用内更新不会提示任何新试用包

- **证据**：`package.json`、lockfile、ASAR 内版本均为 `0.1.0`；`release/` 根 1 个、`release/v0.1.0-trial/` 11 个、`release-win/` 4 个安装包共跨 12 月 23 日至 28 日多个构建，全部 `0.1.0`。
- `electron-builder.yml` 的 `artifactName` 写死 `...-20261223.${ext}`：[electron-builder.yml](../../electron-builder.yml#L48-L55)；12 月 28 日最新构建被命名为 `...20261223.exe`，其哈希与 `release/v0.1.0-trial/...20261228-1346.exe` 相同（`19E890…`），而 `SHA256SUMS.txt` 中名为 `...20261223.exe` 的条目对应的是历史文件（`ACB96…`，177,560,310 字节）。根 `latest.yml` 指向的是根目录新副本，容易在按名核对时产生混淆。
- 更新检查只接受严格更新的 SemVer（`isVersionNewer = compareVersions(...) > 0`）：[updateService.ts](../../src/main/services/update/updateService.ts#L68-L97)、[L200-L212](../../src/main/services/update/updateService.ts#L200-L212)；当前版本由 `app.getVersion()` 提供。远端无 Release 时回退读 `main` 的 `package.json`（[L219-L247](../../src/main/services/update/updateService.ts#L219-L247)），当前仍为 0.1.0；对公开 GitHub 仓库的只读查询当时 `releases` 为空、`pushed_at` 仍为 12 月 23 日，与本地 `origin/main` 停在 `ebb98f8` 一致。
- `dist:win` 写死 `--publish never`：[package.json](../../package.json#L24)；虽有 `publish` 配置，无发布流水线。打包生成的 `latest.yml`/`app-update.yml` 未被运行时代码消费（无 `electron-updater`），实际是 GitHub API 手动检查/下载，不是自动更新。
- **影响**：旧试用用户永远得到「已是最新」；最新包名与实际构建日期不符；用户拿不到 Release 下载入口；维护者可能误以为有自动更新保障。
- **修复**：每次交付递增可比较版本（如 `0.1.0-trial.N` 或补丁版本），产物名只含版本/构建号，移除写死日期；创建对应 tag 与 GitHub Release，并按 prerelease 规则筛选；若保留自定义更新，删除无消费方的 latest.yml/app-update.yml 或明确文档；增加旧包→新包更新检查冒烟。

#### P1-16 无 CI 与发布门禁，打包脚本绕过测试/类型检查/Lint

- **证据**：仓库无 `.github/` 或其它 CI 配置；`package.json` 有 `typecheck/test/lint`，但 `dist:win` 只运行 `npm run build` 再 electron-builder；`build` 只跑 renderer/main/check:dist，不依赖 typecheck/lint/test：[package.json](../../package.json#L18-L32)。`check:dist` 是字符串/CSP 扫描，不是质量门禁。现有发布验证记录依赖人工执行。
- **影响**：失败状态的类型/测试/Lint/安全扫描不阻止打包；通过记录不可重复。
- **修复**：CI 固定 Node 版本，执行 `npm ci → typecheck → lint → test → build → check:dist → audit`，再打包并上传；增加 `verify`/`release:win` 聚合脚本让发布依赖门禁；开启必需检查；补干净安装后的原生模块与启动冒烟。

#### P1-17 安装包与主程序均未签名

- **证据**：`Get-AuthenticodeSignature` 检查现有全部 EXE（最新根安装包、`release/win-unpacked/Mail Agent.exe`、`release-win` 最新包、release/v0.1.0-trial 的 11 个安装包）均为 `NotSigned`；`electron-builder.yml` 无签名配置；交付说明已披露，但发布信任仍只能依赖旁路 SHA-256。
- **影响**：SmartScreen 未知发布者；无法验证发布者身份；与 P1-14 组合时更新链缺少签名根。
- **修复**：正式对外发布前使用代码签名证书/托管签名服务，为应用与安装包签名并加时间戳，在发布流程验证签名；签名前仅通过可信渠道分发内测包并附校验清单与未签名声明。

#### P1-18 `.gitignore` 未覆盖发布目录与环境文件，约 3.7GB 产物可能进入下一次提交

- **证据**：`.gitignore` 仅忽略 `node_modules/dist/out/screenshots/*.log` 等：[`.gitignore`](../../.gitignore#L6-L12)；`release/` 2,484.9 MB、`release-win/` 1,195.1 MB、`proto/` 643 MB 均未被忽略；`.env.mock` 存在且无 `.env*` 规则；`.gitignore` 自身也未跟踪。
- **影响**：`git add .` 会把安装包与 unpacked 产物、原型依赖一起提交；公共仓库体积不可逆膨胀，且未来真实 `.env` 有误提交风险。
- **修复**：首次源码提交前扩展忽略 `release/`、`release-win/`、原型 `node_modules`、`.env`/`.env.*`（保留 `.env.example`）；历史包迁移到独立归档/制品存储；保留 `build/` 等打包必需源文件；以 `git status` 无发布二进制/环境值为准。

#### P1-19 文档与测试证据包含真实邮箱地址等 PII，开源前必须清理

- **证据**：`doc/` 的 Markdown/JSON/CSV 文本中，两个真实 163/yeah 邮箱地址合计出现约 109 次；测试验证记录还含真实服务商、主题/附件名与本地数据库/安装路径；`doc/test/evidence-20261225/` 与 `evidence-20261228/` 含截图和结果 JSON。PRD O7 要求仓库不含个人邮箱数据与试用者信息：[product_prd.md](../product/product_prd.md) 目标 O7。
- **影响**：若按 MIT 开源或将仓库公开，会泄露作者/测试者邮箱、邮件摘要及截图中的个人信息；与「仓库不含个人邮箱数据」的承诺冲突。
- **修复**：开源前对文档、证据、截图统一脱敏（替换真实地址、删除或打码截图敏感区域、只保留聚合/合成数据）；优先只保留最小可复现的合成 fixture 与结果摘要；在提交前执行 PII/密钥扫描。

### 6.2 P2 工程治理与文档问题

| 编号 | 问题 | 证据 | 建议 |
|------|------|------|------|
| P2-16 | 文档源与交付副本漂移、测试记录页首/计数过期、旧审计未标失效 | [doc/release/release_initial-trial.md](../release/release_initial-trial.md#L6-L13) 最近更新 12-25、90 文件/613 通过，而交付副本为 12-28、95 文件/654 通过：[Mail-Agent-发布说明-v0.1.0-trial.md](../../release/v0.1.0-trial/Mail-Agent-发布说明-v0.1.0-trial.md#L36-L76)；[test_delivery-verification.md](../test/test_delivery-verification.md#L3-L3) 页首仍是 20261225-1625、asar 60,393,452，实际最新 asar 60,443,761；旧审计引用不存在的提交 `0372218` | 确定单一源并用脚本同步交付副本/哈希/计数/包名；旧审计标「历史/已复评取代」；补齐负责人/评审人 |
| P2-17 | 验收证据可复现性不足：无验收脚本/fixture/原始日志；截图重复，不同预期状态共用同一张图 | `evidence-20261225/` 63 张 PNG 仅 44 个唯一哈希（19 张重复）；`evidence-20261228/results.json` 仅 7 条新用例，4 条证据仍引用 20261225 图片；`evidence-20261225/results.json` 为 148 条历史聚合（131 PASS/14 FAIL/2 WARN/1 INFO），缺失败项关闭关联；验证记录仅描述 CDP 9222/9223 操作 | 纳入验收脚本、fixture、命令、退出码、版本/asar 哈希、日志与脱敏结果；每条用例独立证据；失败项加 resolvedBy；把可自动断言步骤迁至 E2E |
| P2-18 | 入口文档/许可证/工具链元数据缺失；遗留原型混放 | [README.md](../../README.md#L1-L2) 仅两行且拼写错误；`package.json` 声明 MIT 但无 LICENSE；无 `engines`/`packageManager`/`.nvmrc`；`proto/mail-agent-ui` 26,495 文件/643MB（含自家 node_modules、独立锁文件/Electron 入口）；根 README 未说明原型关系 | 补 README（安装/脚本/模式/环境/已知限制/架构入口）、MIT LICENSE、engines/packageManager、`.env.example`；原型移出或明确标注「非产品代码/不参与构建」 |
| P2-19 | 测试体系缺少覆盖率、真实 Electron E2E 与组件测试；部分断言是源码字符串匹配 | `vitest.config.ts` 无 coverage/setup/threshold；package 无 `@vitest/coverage-*`；仅 2 个 jsdom 文件；无 Playwright/Electron 依赖；`securityHardeningConfig.test.ts`、`accountConfigurationRegression.test.ts` 读源码文本 | 引入 coverage 与分级阈值；Playwright `_electron` 覆盖安装后启动、IPC 往返、写信/草稿、安全配置、打包冒烟；核心协议接本地假服务器；组件交互测试；把配置字符串断言改为运行时断言 |
| P2-20 | 大文件/职责耦合；生产包仍残留 mock-only 字面量与死分支 | `registerHandlers.ts` 3,245 行、`SettingsPage.tsx` 2,064 行、`AiSettingsPanel.tsx` 1,811 行、`MailPage.tsx` 1,378 行、`QueryService.ts` 1,275 行；生产 chunk 仍含 `DeepSeek 96% · OpenAI 4%`、`演示模式`、`（原型）`；`check-production-dist.mjs` 仅扫描固定 9 个字符串 | 按领域拆分 IPC handler 与服务、拆 Settings/Compose/Calendar 组件；将 mock-only 分支构建期剔除；扩展 dist 扫描与 bundle 分析 |

### 6.3 已确认的工程改进

- 生产构建 mock 隔离与 `check:dist` 门禁已落地；旧 2 MB 单 chunk 问题基本解决，页面已拆分。
- 依赖重大风险已处理：`xlsx` 移除，生产依赖 0 漏洞，旧 critical 开发链漏洞消失；`better-sqlite3` 为 N-API，当前开发目录与打包解包 `.node` 哈希一致，未见 ABI 问题证据。
- 最新包与 ASAR 基础质量良好：ASAR 4,048 条目，无 `src/tests/doc/proto/scripts/release`、`.env`、`.map`、capture；最新 ASAR 与 `dist/assets` 对应 51 个 JS 一致；`SHA256SUMS.txt` 22 项匹配；发布说明/手册已有较完整的已知限制披露（但需同步源文档）。
- 测试积累从旧基线 90 文件/613 通过增长到当前 95 文件/654 通过，新增了发件幂等/歧义、草稿身份、白名单设置、安全回归等测试。

---

## 7. 综合评级与发布就绪度

> 评分为审计判断（非量化指标），用于排序与沟通，不代表精确测量。

| 维度 | 评级 | 依据 |
|------|------|------|
| 架构分层与可测试性 | **6.5/10** | 主/预加载/渲染/共享边界清晰，服务可注入；但组合根/页面超大、mock/live 耦合、解析 worker 未用 |
| 功能闭环 | **4.5/10** | 真实收发与基础模块可用；回复/转发、附件、自动规则/AI 标签、AI 摘要/起草、后台收信、待办提醒等 P0/P1 缺口多 |
| 数据一致性与可靠性 | **4.0/10** | 撤销删除、目录回写、同步窗口、崩溃重发、并发回写等存在实质风险 |
| 安全与隐私 | **7.0/10** | 旧 Critical/High 主体修复；更新执行链、渲染层权限面、打印/日志/导出加固仍待处理；无真实硬编码密钥 |
| 测试与质量门禁 | **5.5/10** | 654 条通过、服务/IPC 单测较扎实；无覆盖率、无 Electron E2E/组件测试，假通过盲区明显 |
| 工程治理与发布 | **2.5/10** | 源码/配置未入库、无 CI、版本链失效、未签名、发布目录未隔离、文档/证据漂移 |
| **综合** | **约 5.0/10** | **受控内测有条件可用；正式发布/开源当前不通过** |

### 7.1 发布前最低门槛（建议）

- [ ] 完成 P0-01～P0-05 与 P1-01、P1-02、P1-03、P1-04、P1-05、P1-06。
- [ ] 删除所有真实模式假成功提示（P1-08、P1-12、P1-13）；未实现入口禁用并如实标注。
- [ ] 完成 P1-14（更新链绑定/签名校验）与 P1-15～P1-18（版本、CI、签名、制品隔离）。
- [ ] 清理 P1-19 的真实邮箱/截图 PII，补 LICENSE/README。
- [ ] 至少一条真实模式 Electron E2E：启动 → 加账号测试 → 同步 → 回复发送 → 撤销删除 → 重启恢复；并在冻结安装包上跑通。

---

## 8. 修复路线图

### 阶段 0：先让项目可交付、可回滚（1–3 天）

1. **P0-05 / P1-18 / P1-19 前置**：先做密钥/PII 扫描 → 更新 `.gitignore` 排除 `release/`、`release-win/`、原型 `node_modules`、`.env*` → 将 `src/`、`tests/`、`scripts/`、`build/`、`public/`、锁文件、配置与文档纳入基线提交并推送；从干净克隆验证 `npm ci → build → test`。
2. 修复 **P0-01** 回复/转发预填（最高可见度）。
3. 修复 **P0-03** 撤销删除操作顺序/UID/队列合并。
4. 接通 **P0-02** 自动规则/LabelService 到新邮件入库入口，并统一阈值/修正样例。
5. 修复 **P0-04** Agent sender SQL 括号与 aggregate/entity scope 过滤。
6. 立即清理容易造成用户误判的假成功：**P1-08** 阅读区 move/label、搜索保存/摘要、全部收件箱；**P1-13** 重试提示；P1-12 账号编辑/设置保存先禁用或接真。

### 阶段 1：补齐核心产品闭环（1–2 周）

1. **附件**：P1-01 明确支持或禁用；若支持，打通保存/下载/发送/提取 worker。
2. **收信与回写**：P1-03 目录级操作回写；P1-04 首次分页回填 + 增量对账；P1-05 后台同步调度、通知、失败重试；P1-06 崩溃 `sending` 不自动重发、预回写 fail-closed、检查 IMAP `false`、启动恢复。
3. **写信**：P1-07 CC/BCC、真实通讯录、模板/签名、草稿账号；P1-14 更新链安全。
4. **AI 邮件侧**：P1-02 `aiConfigured` 刷新 + 摘要/起草/润色 IPC/UI；P1-10 OAuth 决定交付或禁用。
5. **数据与自动化**：P1-09 提醒调度/待办/ICS/BYDAY；P1-11 Agent/报告目标校验与正确性。

### 阶段 2：发布工程与体验收尾（2–4 周）

- P1-15 版本/Release/更新链；P1-16 CI 门禁；P1-17 代码签名；P1-19 PII 清理。
- P2-01/02 搜索与同步状态质量；P2-03 解析 worker/POP3 防护；P2-04 日历/删除确认；P2-05 EML；P2-06 批量移动；P2-07 侧栏/快捷键/可访问性；P2-08 Agent 细节；P2-09 工具栏；P2-10 占位入口收敛。
- P2-11～P2-15 安全加固（打印、日志、IPC 权限面、CSV、隐私门禁/SSRF）。
- P2-16～P2-20 文档/证据/README/LICENSE/测试/拆分大文件与 mock 清扫。

### 建议的“不要做”

- 不要在未修复 P1-14 前启用自动更新或把更新下载暴露给渲染层自由 URL。
- 不要在未修复 P0-03/P1-03 前把目录级操作/撤销删除作为已同步能力对外承诺。
- 不要在未清理 PII 前将 `doc/`、`release/` 整体 `git add` 到公共仓库。
- 不要用更多「成功 toast」掩盖未接入功能；未实现就禁用/标注「开发中」。

---

## 9. 已确认修复与值得保留的正向项

- 真实连通性测试、IMAP/POP3 收信、SMTP 发信、发件箱调度与幂等/原子抢占、草稿落库、单封已读/星标/移动/删除的 pending_ops 回写与日志均已存在并接通。
- 旧 P0-01 的「已保存 API Key 改 Base URL 外带」、设置绕过、IPC 发送方未校验、Agent 出站未脱敏、STARTTLS 降级、POP3 注入、联系人导出注入、Graph nextLink/令牌、CSP/导航、mock/capture 混入、初始化失败未关闭 DB 等已修复或主体修复。
- 统一出站脱敏逻辑（文本/附件作用域、流式延迟还原）与相关回归测试；Agent 禁止自动发送/永久删除，写操作需确认、有 scope/上限/过期/重试。
- 生产部署层面：`xlsx` 替换、生产依赖 0 漏洞、ASAR 无应用源码/环境文件、SHA256SUMS 22 项一致、生产构建 mock 数据集移除、chunk 拆分。
- 文档与产品诚实度较旧版提高：迁移/备份/清除/日志等未交付入口已禁用或标注；已知限制披露了未签名、无内置自动更新、无遥测、附件暂不投递、本地明文数据等（但需与源码继续同步，见 P2-16）。

---

## 10. 审计局限与说明

- 本报告以当前工作区源码为事实来源；现有安装包可能与源码存在时间差，本轮仅验证其 ASAR/哈希/签名与交付文档一致性，未重新安装运行。
- 未执行真实邮箱联调、真实第三方 AI 服务调用、真实系统通知/托盘/打印、真实 XSS/供应链攻击；相关结论基于源码路径、测试断言与现有产物检查。
- 测试结果可作为“当前可执行代码自洽”的证据，但**不能替代真实模式端到端验收**；本报告已多次指出服务单测通过但生产未接线的案例。
- 行号与引用以 2026-12-28 工作区为准；未跟踪文件后续可能被修改。
- 本轮未复述或记录用户会话中出现的任何疑似凭据；仓库扫描未发现真实密钥，测试中的 `sk-*` 字符串为夹具（如 `sk-test-...`、`sk-original-...`）。
- 如需下一轮复评，建议先完成阶段 0，重新生成安装包与测试/证据，再针对 P0/P1 清单逐项关闭；本报告可作为回归对照基线。

---

*报告结束*
