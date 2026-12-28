# Mail Agent 项目全面开发评估与技术审计报告

> **历史文档（2026-12-23）**：本报告仅对应当时的审计基线 `0372218`，其中的许多 P0/安全项已在后续版本修复。当前现状、复评结论与处置情况请以 [2026-12-28 功能与开发审计报告](dev_project-audit-report-20261228.md) 为准。

## 文档信息

- 状态：草稿
- 版本：2026.12.23
- 负责人：待指定
- 创建日期：2026-12-23
- 最近更新：2026-12-23
- 评审人：未指定

## 变更记录

| 日期 | 变更内容 | 负责人 |
|------|----------|--------|
| 2026-12-23 | 初版：基于提交 `0372218` 对目录结构、配置、核心代码、依赖、测试、文档与技术债务进行全面审计，形成分级问题清单和后续开发建议 | 待指定 |

---

## 1. 执行摘要

### 1.1 总体结论

本项目已经形成**结构清晰、分层合理、单元测试数量可观**的 Electron + React + TypeScript 桌面邮件客户端工程基础；共享契约、SQLite 迁移、服务层纯函数、安全基线（`sandbox` / `contextIsolation` / 节点集成关闭 / CSP / Vault）达到较好水平。

但从**真实可运行产品**角度评估，项目当前处于「**核心服务与 UI 已大量实现，但真实运行时主链路尚未闭环、发布前治理未完成**」阶段：

- **工程实现基础：中等偏上**（服务与测试组织较规范，类型检查与构建可稳定通过）。
- **V1 可发布性：不满足**（真实桌面模式下收信、发信、连通性测试、远端操作同步、OAuth 等关键链路未在主进程完成装配；存在多项高危依赖和功能缺口）。

因此，**当前版本不建议直接作为 V1.0 对外发布**；应先完成本报告中的 P0/P1 整改，再继续 P6 剩余任务与发布验收。

### 1.2 关键结论速览

| 维度 | 结论等级 | 核心依据 |
|------|----------|----------|
| 目录结构与工程配置 | 基本规范 / 需补治理 | `src/main`、`src/preload`、`src/renderer`、`src/shared` 分层清楚；缺少 README、LICENSE、CI、打包配置及 `engines` / `packageManager` |
| 核心代码正确性与集成 | **高风险** | 服务层单测充分，但真实主进程未装配同步、发件、连通性、OAuth、远端操作队列；真实模式核心功能不可用 |
| 依赖安全与版本兼容 | **高风险** | 全量审计 15 个漏洞（3 critical / 7 high / 5 moderate）；生产依赖 8 个漏洞（6 high / 2 moderate）；`xlsx` 无修复版本 |
| 测试覆盖与有效性 | 需补强 | 67 个测试文件、446 条通过、1 条跳过；无覆盖率采集、无组件渲染测试、无真实模式 E2E；测试替身掩盖了 P0 集成缺口 |
| 文档完整性与准确性 | 不足 | 仅 4 份文档且均为草稿 / 评审人未指定；兼容矩阵与真实运行状态不一致；缺失规范要求的校验工具与目录 |
| 发布与运维准备度 | **不足** | 无安装包/签名/更新机制、无 CI、无日志诊断与备份恢复（对应 P6 Task8/10/11 未完成） |

### 1.3 审计基线

| 项目 | 值 |
|------|----|
| 审计日期 | 2026-12-23 |
| Git 分支 / 提交 | `master` / `0372218 feat(calendar): add calendar service and wire calendar page` |
| 工作区状态 | 审计开始时干净（`git status --short` 为空） |
| OS / Node / npm | Windows / Node `v24.15.0` / npm `11.12.1` |
| 主要依据 | [product_prd.md](../product/product_prd.md)、[tech_architecture.md](../technical/tech_architecture.md)、[dev_v1-development-plan.md](dev_v1-development-plan.md)、源码与实测命令输出 |

> 说明：本报告仅做只读审计与报告文档产出，未修改业务代码；所有问题均给出文件位置和复现/验证说明。

---

## 2. 项目现状与结构检查

### 2.1 技术栈与目录概览

| 层级 | 技术 / 位置 | 数量或说明 |
|------|-------------|------------|
| 主进程 | Electron 45 + TypeScript + esbuild | `src/main/`，含适配器、服务、迁移、IPC、Worker |
| 预加载 | `src/preload/index.ts` | `contextBridge` 暴露 `mailAgent`，白名单 IPC 通道 |
| 渲染层 | React 19 + Vite 8 + Tailwind 4 + shadcn/ui + Zustand | `src/renderer/`，12 个页面、UI 组件与业务组件 |
| 共享层 | `src/shared/` | IPC 通道/契约、AI 契约、P6 契约、错误与预设 |
| 数据库 | better-sqlite3，WAL + 外键 | 12 个顺序迁移，`PRAGMA user_version` 由 `schema_migrations` 管理 |
| 源码文件 | `src/**/*.{ts,tsx}` | 169 个 TS/TSX 文件（`src` 共 170 个文件，其中 `components/ui` 38 个） |
| IPC 通道 | `src/shared/ipcChannels.ts` | 79 个已登记调用通道 + 2 个事件通道（合计 81） |
| 测试 | `tests/` | 67 个测试文件 |
| 文档 | `doc/` | 4 份文档；`proto/mail-agent-ui` 原型目录保留，92 个受控文件 |

目录优点：

- 主进程按 `adapters / db / ipc / security / services / workers` 划分，职责边界清晰。
- 共享 DTO 与 IPC 契约集中在 `src/shared/*Contracts.ts`，主进程用 zod 校验参数。
- 迁移文件按序号独立维护，迁移执行包裹在事务中（[migrate.ts](../../src/main/db/migrate.ts)）。
- 服务普遍支持注入 `now` / 适配器，便于测试，这是现有 446 条测试能稳定运行的重要原因。

目录与治理缺口：

- `doc/` 仅有 `product/`、`technical/`、`development/`、`test/` 四个目录；规范中的 `decision/`、`release/`、`deployment/`、`user/` 尚不存在。
- 规范要求的 `doc/DOCUMENTATION_GUIDELINES.md`、`tools/docs_lint.py`、`scripts/install_hook.sh` 均不存在（见第 7 节）。
- 缺少 `README.md`、`LICENSE`（`package.json` 声明 MIT 但无许可证文件）、`.github/workflows`、`electron-builder` / NSIS 打包配置。
- `.env.mock` 已被 Git 跟踪（内容仅 `VITE_USE_MOCK=1`，非密钥，但建议改为 `.env.example` 说明并由本地覆盖）。
- 原型目录 `proto/mail-agent-ui/dist` 未纳入 Git，但存在本地构建产物；根目录存在空目录 `.screenshots/`（未跟踪），建议清理或加入忽略规则。

### 2.2 计划完成度

按 [dev_v1-development-plan.md](dev_v1-development-plan.md) 当前文档统计：

- 全部计划复选框：**298 项已完成 / 41 项未完成**。
- P1–P5 已全部勾选完成。
- P6 共 12 个任务，当前 **Task 1–4 完成（20/60 步）**，Task 5–12 未开始（40/60 步未完成）。

| P6 任务 | 状态 | 说明 |
|---------|------|------|
| Task 1–4 | 已完成 | 规则引擎、规则 UI、通讯录、日历/ICS/RRULE |
| Task 5 | 未开始 | 待办、邮件转待办、AI 提取确认；`CalendarPageLive` 目前无待办面板 |
| Task 6 | 未开始 | EML/MBOX 迁移与 `MigrationPage`（当前页面为静态 mock 数据） |
| Task 7 | 未开始 | 高级搜索、常用搜索、服务端搜索（当前真实模式提示“后续版本提供”） |
| Task 8 | 未开始 | 备份恢复与数据清除（设置页目前为原型演示提示） |
| Task 9 | 未开始 | `SettingsPage` 其余分组真实接入与持久化 |
| Task 10 | 未开始 | 反馈入口、日志轮转脱敏与诊断包 |
| Task 11 | 未开始 | 开源整理、移除生产 mock、NSIS 安装包 |
| Task 12 | 未开始 | 兼容矩阵复测、安全自查、干净安装与试用反馈 |

> 重要：P1–P3 在计划中已勾选，但代码审计发现主进程真实运行时并未装配同步/发件/连通性/OAuth 服务（见 P0-01）。因此计划中的“完成”应理解为**服务层与单元测试完成**，不能等同于端到端可用。

### 2.3 配置检查

| 配置 | 现状 | 评价 |
|------|------|------|
| `tsconfig.json` | `strict: true`、`noEmit`、`@/*` 指向 `src/renderer/*`、包含 `src` 与 `tests` | 良好 |
| `vite.config.ts` | React + Tailwind 4，生产构建注入 CSP；`base: './'`、`outDir: dist` | CSP 方向正确；但未配置分包 |
| `vitest.config.ts` | `environment: 'node'`，`include: tests/**/*.test.ts`，仅别名 `@` | 缺少 jsdom 默认/组件测试配置、覆盖率配置与阈值 |
| `.oxlintrc.json` | React/TS/oxc 插件，hooks 规则 error | 基础可用，但仍有 93 条 warning；无 `--max-warnings` 门槛 |
| `package.json` | ESM、脚本齐全（dev/build/desktop/capture/typecheck/test/lint/rebuild-native） | 缺少 `engines`、`packageManager`、`coverage`、`verify`、打包/发布脚本 |
| `package-lock.json` | lockfileVersion 3 | 依赖锁定良好 |
| 构建脚本 | `scripts/build-main.mjs` 用 esbuild 打包 main/preload/worker，目标 `node20` | 可用；`node20` 目标与 Node 24 / Electron 45 环境存在轻微目标差异，建议复核 |
| CI / 质量门禁 | 无 `.github/workflows`、无 pre-commit、无覆盖率阈值 | 未自动化，容易回归 |

---

## 3. 本次实测结果

### 3.1 执行命令与结果

| 检查项 | 命令 | 结果 |
|--------|------|------|
| 单元/集成测试 | `npm test` | **67 个测试文件通过；446 条通过，1 条跳过**（约 6.3s） |
| 类型检查 | `npm run typecheck` | **通过**（`tsc --noEmit` 无错误） |
| 代码规范 | `npm run lint` | **0 errors，93 warnings** |
| 生产构建 | `npm run build` | **通过**；渲染包单 chunk `2,004.67 kB`（gzip `602.07 kB`），触发 >1500 kB 警告 |
| 依赖全量审计 | `npm audit --json` | **15 个漏洞：critical 3 / high 7 / moderate 5** |
| 生产依赖审计 | `npm audit --omit=dev --json` | **8 个漏洞：high 6 / moderate 2，critical 0** |
| 过时依赖 | `npm outdated --json` | **10 个直接/间接依赖存在新版本**（含 5 个跨大版本升级） |
| 真实邮箱协议测试 | `tests/integration/protocols.test.ts` | 默认跳过（需 `MAIL_AGENT_IT=1` 与专用测试账号） |

### 3.2 测试通过率与有效性说明

- **通过率高**：本地全部可执行测试通过，说明纯函数、服务状态机、迁移与 mock 数据访问逻辑较稳定。
- **测试跳过**：`protocols.test.ts` 中真实 IMAP 用例因 `MAIL_AGENT_IT !== '1'` 跳过；当前无真实邮箱服务商联调证据，兼容矩阵所有服务商仍为“待实测”。
- **测试有效性风险**：现有测试大量使用注入替身；例如 `tests/unit/ipcHandlers.test.ts` 注入 `fakeConnectivity()`，`sendQueue.test.ts` 直接调用 `OutboxService.processNext`，均未覆盖主进程真实装配。因此 **446 条通过不能证明桌面真实模式可用**。
- **覆盖盲区**：
  - 无覆盖率工具/脚本（`package.json` 与 `vitest.config.ts` 均无 `coverage` 配置，未安装 coverage provider），无法量化行/分支覆盖率。
  - 渲染层没有 React 组件渲染测试：测试中只有 `sanitize.test.ts` 使用 `// @vitest-environment jsdom`，未发现 `render(`、`@testing-library/react` 或 `createRoot` 用法。
  - `src/main/index.ts`（窗口、协议、托盘、单实例、mailto、capture）、Electron IPC 注册、真实主进程组合根无自动化测试。
  - `CalendarPageLive` / `ContactsPageLive` / `AgentPageLive` / `AggregationPageLive` / `ReportsPageLive` / `RulesManagerLive` / `SettingsPage` 等真实模式页面仅有纯函数 `*View` 测试，缺少交互级回归测试。
- **Mock 截图不等于真实模式验证**：`npm run desktop:capture` 使用 `vite build --mode mock`，只能证明原型视觉无回归，不能验证 IPC 真实分支。

### 3.3 Lint 警告分布（93 条，0 error）

| 规则 | 数量 | 风险提示 |
|------|------|----------|
| `react(set-state-in-effect)` | 29 | 存在多余渲染与状态同步副作用，部分可能引发闪烁或循环依赖 |
| `eslint(no-unused-vars)` | 20 | 未使用变量/参数，影响可维护性 |
| `react(purity)` | 10 | 渲染期不纯操作风险 |
| `react(only-export-components)` | 10 | 组件文件混合导出，影响 Fast Refresh |
| `react(refs)` | 9 | ref 使用模式需复核 |
| `eslint(no-constant-binary-expression)` | 2 | 可能存在恒真/恒假表达式 |
| `eslint(no-unused-private-class-members)` | 2 | 死代码 |
| `eslint(no-useless-escape)` | 1 | 无效转义 |

此外存在 3 处 `// eslint-disable-next-line react-hooks/exhaustive-deps`：`ContactsPageLive.tsx:536`、`RulesManagerLive.tsx:134`、`MailListPane.tsx:162`，建议补充依赖或以 ref/事件方式重构。

### 3.4 依赖安全明细

#### 生产依赖（`npm audit --omit=dev`）

| 包 | 级别 | 直接/间接 | 说明与修复 |
|----|------|-----------|------------|
| `xlsx@0.18.5` | **high** | 直接 | Prototype Pollution + ReDoS；`npm audit` 显示**无修复版本**（当前 npm 版本停留在 0.18.5，安全修复在更新分发渠道） |
| `mailparser@3.15.7` | **high** | 直接 | 经由 `html-to-text` → `htmlparser2` → `domutils` 的深层嵌套/CPU DoS 漏洞链；`npm outdated` 显示最新 `3.15.9`，`npm audit` 给出的修复目标为 `3.15.0`（需升级后复测验证） |
| `nodemailer@7.0.13` | **high** | 直接 | 多条公告覆盖 SMTP 命令注入、CRLF 头部注入、地址解析 ReDoS/DoS、TLS 校验、DNS 缓存跨租户等；修复目标 `11.1.0`（跨大版本） |
| `@azure/msal-node@3.8.10` | **moderate** | 直接 | 传递 `uuid` 缓冲区越界问题；最新 `7.2.5`（跨大版本） |
| `domutils` / `html-to-text` / `htmlparser2` / `uuid` | high / moderate | 间接 | 随 `mailparser` / `@azure/msal-node` 升级解决 |

#### 开发依赖（全量审计额外项）

| 包 | 级别 | 说明 |
|----|------|------|
| `vitest@2.1.9` | **critical** | Vitest UI/服务器任意文件读取与执行、`@vitest/mocker` 路径穿越/代码注入、`tinypool` 原型污染 RCE、嵌套 `vite` 开发服务器问题；修复需升级至 `5.1.2` |
| `vite`（Vitest 传递） / `tinypool` / `@vitest/mocker` / `esbuild` / `vite-node` | critical / moderate | 随 Vitest 大版本升级收敛；主要是本地开发/测试工具链风险，但 CI/开发机仍应修复 |

#### 过时依赖清单（`npm outdated`）

| 包 | 当前 | 最新 | 备注 |
|----|------|------|------|
| `@azure/msal-node` | 3.8.10 | 7.2.5 | 跨越多个大版本，需单独验证 OAuth/令牌缓存接口 |
| `@types/better-sqlite3` | 7.6.13 | 9.6.0 | 类型大版本对齐 |
| `@vitejs/plugin-react` | 6.3.1 | 6.4.0 | 小版本 |
| `imapflow` | 1.7.8 | 2.15.1 | 大版本，需复核 IMAP 适配器 API |
| `lucide-react` | 1.94.0 | 1.95.0 | 小版本 |
| `mailparser` | 3.15.7 | 3.15.9 | 建议优先升级并复测审计 |
| `node-gyp` | 12.4.0 | 13.2.0 | 大版本，影响原生模块重建 |
| `nodemailer` | 7.0.13 | 11.1.0 | 大版本，安全修复关键 |
| `react-resizable-panels` | 4.27.7 | 4.28.0 | 小版本 |
| `vitest` | 2.1.9 | 5.1.2 | 大版本，含 critical 修复 |

> 评估：`xlsx` 被用于**附件文本提取**（处理不可信邮件附件，见 `src/main/services/ai/attachmentExtract.ts`），即使运行在 extract worker 中，恶意 Excel 附件仍可能触发原型污染或 ReDoS；属于实际攻击面，应优先替换或迁移到有维护的解析库并保留大小/超时限制。

---

## 4. 问题明细（按优先级）

优先级定义：

- **P0（阻断）**：核心功能不可用或发布即失败，必须在任何发布/试用前修复。
- **P1（高）**：安全、数据正确性或关键体验风险，发布前应修复。
- **P2（中）**：工程化、可维护性、兼容性缺陷，应在迭代内处理。
- **P3（低）**：优化项与体验改进。

### P0-01 真实桌面运行时的邮件收发、同步、连通性测试与远端操作链路未装配

**位置与证据**

- [src/main/index.ts](../../src/main/index.ts#L361-L373)：`setupIpc()` 仅向 `registerHandlers` 传入 `ipcMain`、`VaultService`、`notify`、`emitAgentEvent`、`emitRulesEvent`，没有传入 `connectivity`、`outbox` 等依赖，也没有实例化同步、发件或协议适配器。
- [src/main/ipc/registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L973-L992)：
  - `accounts:test` 在 `deps.connectivity` 不存在时直接返回 `notAvailable('连通性测试不可用')`（第 976 行）。
  - `accounts:oauthStart` 硬编码返回 `NOT_AVAILABLE`（第 992 行）。
- [src/main/ipc/registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L1148-L1156)：`send:queue` 只调用 `outbox.enqueue(...)` 写入队列，不执行发送。
- [src/main/services/send/OutboxService.ts](../../src/main/services/send/OutboxService.ts#L93-L95)：`processNext()` 在全仓库 `src/main` 中没有任何调用方。
- [src/main/services/sync/SyncService.ts](../../src/main/services/sync/SyncService.ts#L74)、[Pop3SyncService.ts](../../src/main/services/sync/Pop3SyncService.ts#L36)：同步服务未被主进程引用或启动。
- [src/main/services/sync/PendingOpsService.ts](../../src/main/services/sync/PendingOpsService.ts#L93)：`flush()` 没有主进程调用方。
- `ImapAdapter`、`SmtpSender`、`GraphClient`、`MicrosoftAuthService`、`Pop3Client` 未在 `src/main/index.ts` 或 `registerHandlers.ts` 中实例化/注入。
- 测试掩盖原因：[tests/unit/ipcHandlers.test.ts](../../tests/unit/ipcHandlers.test.ts#L16-L23) 注入 `fakeConnectivity()`，第 65 行传入 `createIpcHandlers`；`sendQueue.test.ts` 直接调用 `OutboxService.processNext`，没有覆盖真实组合根。

**影响**

- 真实模式（`npm run desktop`，未设置 mock）下：
  - 邮箱账号“测试连接”不可用；
  - `mail:listMessages` 依赖本地数据库，但没有任何同步任务写入新邮件，真实邮箱收不到新邮件；
  - 写信/回复提交后邮件永远停留在 `queued`/`scheduled`，不会真正发出；
  - 标记已读/星标/移动/删除只会写入 `pending_ops`，不会回写远端；
  - Outlook OAuth 不可用，`GraphClient` 的已测试能力未接入实际应用。
- 这是当前项目最严重的发布阻断问题，也使兼容矩阵中“代码就绪/待实测”的表述产生误导。

**复现步骤**

1. 执行 `npm run desktop`（生产构建，默认非 mock）。
2. 在设置中添加邮箱账号并点击测试连接：得到“连通性测试不可用”。
3. 在写信页发送邮件：`outbox` 行状态为 `queued`，无 `SmtpSender` 调用，状态不会变为 `sent`。
4. 等待同步或点击同步：没有 `SyncService`/`Pop3SyncService` 定时或手动入口，本地无新邮件入库。
5. 在阅读页标记已读/移动：`pending_ops` 新增记录，但无 `flush` 调用，远端不变化。

**修复建议**

1. 在 `src/main/index.ts` 建立真正的**组合根**：读取账号凭据（`VaultService.reveal`）→ 创建 `ConnectivityTester`、IMAP/POP3/Graph/SMTP 适配器、`SyncService`、`Pop3SyncService`、`OutboxService`、`PendingOpsService`、`MicrosoftAuthService`，注入 `registerHandlers`。
2. 启动可控的后台循环（如基于 `setInterval` + 单飞锁）：
   - 定时/手动同步账号文件夹与增量邮件；
   - 定时 `outbox.processNext`，使用 `SmtpSender` / Graph，失败按状态机退避；
   - 同步后/定时执行 `pendingOps.flush`；
   - 严格保留“Agent 不得自动发送邮件”的约束：后台只处理用户已通过 `send:queue` 明确排队的邮件，Agent 写操作仍走确认提案。
3. 实现 `accounts:oauthStart` 与 token 刷新/回调流程（如暂不支持，应在 UI 明确禁用而非仅返回错误）。
4. 增加真实组合根集成测试：使用本地假 IMAP/SMTP/POP3 服务器或依赖注入但不绕过组合根；至少覆盖“保存账号 → 测试连接 → 同步 → 发件 → 远端操作回写”。
5. 在修复前，将兼容矩阵中的“代码就绪”改为“服务层已实现，运行时未装配/待联调”，避免文档失真。

---

### P1-01 生产依赖存在高危漏洞，附件解析依赖无修复版本

**位置与证据**

- [package.json](../../package.json#L28-L39)：`xlsx@^0.18.5`、`mailparser@^3.15.7`、`nodemailer@^7.0.13`、`@azure/msal-node@^3.8.10`。
- `npm audit --omit=dev`：8 个漏洞（6 high，2 moderate）；`xlsx` 无修复版本。
- 使用位置：`src/main/services/ai/attachmentExtract.ts` 动态加载 `xlsx`、`pdf-parse`、`mammoth`；`src/main/adapters/smtp/SmtpSender.ts` 与 `connectivity.ts` 使用 `nodemailer`；`parseTask.ts` 使用 `mailparser`；`MicrosoftAuthService.ts` 使用 `@azure/msal-node`。
- 开发依赖 `vitest@2.1.9` 带来 3 个 critical（Vitest UI 文件读取/执行、tinypool 原型污染 RCE、嵌套 vite 开发服务器），见 `npm audit`。

**影响**

- 恶意邮件正文经 `mailparser` 解析可能消耗大量 CPU/栈（DoS）；
- 恶意 Excel 附件经 `xlsx` 解析可能触发原型污染或 ReDoS；
- 发件与 SMTP 交互存在命令/头部注入和地址解析 DoS 风险；
- 开发/测试环境使用受影响的 Vitest/Vite 工具链，存在开发机供应链风险。

**复现步骤**

```powershell
npm audit --json
npm audit --omit=dev --json
npm outdated --json
```

**修复建议**

1. **最高优先**：替换 `xlsx`。可评估迁移至 `exceljs` 或官方有维护的分发版本；在替换前，对附件提取增加严格上限（文件大小、压缩解压后大小、解析超时、worker 隔离/超时终止），并避免在主进程解析。
2. 升级 `nodemailer` 到 `11.x`（或经评估的安全版本），同步更新 `SmtpSender` / `ConnectivityTester` 的类型与行为测试。
3. 升级 `mailparser` 到 `3.15.9` 后重新执行 `npm audit` 验证漏洞链是否收敛；若仍被 `htmlparser2/domutils` 拦住，采用 `overrides` 锁定安全子依赖或评估替代解析方案。
4. 升级 `@azure/msal-node` 到 7.x，回归 `MicrosoftAuthService`/`GraphClient` 的 PKCE 和令牌缓存测试。
5. 升级 `vitest` 到 `5.1.2`（同时升级 `vite` 相关依赖），验证现有 446 条测试与 jsdom 测试兼容。
6. 建立依赖安全门禁：CI 中执行 `npm audit --omit=dev --audit-level=high`、`npm outdated` 周期检查，并对 `xlsx` 等无修复项建立 waiver 记录和期限。

---

### P1-02 生产构建包含大量 mock 原型数据，且渲染层为 2 MB 单 chunk

**位置与证据**

- [src/renderer/App.tsx](../../src/renderer/App.tsx#L6-L20)：所有页面（含 `ScreensPage`、`MigrationPage`）静态 import，`showScreens` 仅控制路由，无法阻止 `ScreensPage` 与 mock 数据被打包。
- `src/renderer/lib/mock-data.ts` 被 `SearchPage.tsx`、`SettingsPage.tsx`、`CalendarPage.tsx` 等生产页面静态引入（`SearchPage.tsx:64`、`SettingsPage.tsx:80`、`CalendarPage.tsx:48-52`）。
- `npm run build` 输出：`dist/assets/index-srYEgUQD.js 2,004.67 kB | gzip 602.07 kB`，并触发 Vite `chunks are larger than 1500 kB` 警告。
- 在生成的生产 JS 中检索确认存在原型数据字符串：`项目周会`、`回传盖章报价单`、`报价评审`、`客户回访`、`王敏` 均命中（`Select-String` 检索 `dist/assets/index-srYEgUQD.js`）。
- [CalendarPage.tsx](../../src/renderer/pages/CalendarPage.tsx#L368-L372) 通过 `isMockEnabled` 运行时分支保留 mock 页面；但构建未按路由拆分，mock 页面与数据仍进入主包。

**影响**

- 产品包中携带演示联系人、演示邮件主题/人名等原型数据，存在信息误导与不必要的数据暴露面；
- 首屏加载解析 2 MB JS，影响启动性能与低配机器体验；
- 与 P6 Task11“移除生产 mock 入口”目标直接冲突。

**复现步骤**

```powershell
npm run build
$js = Get-ChildItem dist/assets -Filter '*.js' | Select-Object -First 1
Select-String -Path $js.FullName -Pattern '项目周会','回传盖章报价单','王敏' -SimpleMatch
```

**修复建议**

1. 将页面改为 `React.lazy` + `Suspense` 按路由拆包；把 mock 分支拆到独立模块，仅在 `isMockEnabled` 为真时动态 import。
2. 生产入口移除 `ScreensPage` 与 mock 数据静态引用：`mock-data.ts` 不应被任何生产页面顶层 import；对 `SettingsPage` 的演示数据改为真实 IPC 或空状态。
3. 配置 Vite `manualChunks`（react/vendor、tiptap、recharts、xlsx 等），并以 bundle 分析验证主包显著下降。
4. 在 CI 中增加“生产包不得包含 mock 标记字符串”的检查脚本，作为 P6 Task11 的验收项。

---

### P1-03 RRULE 的 `BYDAY` 被解析但未参与展开，ICS 周重复规则结果错误

**位置与证据**

- [RRule.ts](../../src/main/services/calendar/RRule.ts#L93-L101)：解析 `BYDAY` 存入 `byDay`；
- [RRule.ts](../../src/main/services/calendar/RRule.ts#L104-L149)：`buildOccurrenceStart` 仅依据 `FREQ` 和 `INTERVAL` 按固定天数/月数/年数推进，未使用 `parsed.byDay`；
- [RRule.ts](../../src/main/services/calendar/RRule.ts#L151-L178)：`expandRRule` 只按 `freq/interval/count/until` 迭代；
- 现有测试 [rrule.test.ts](../../tests/unit/rrule.test.ts) 仅验证 `parseRRule` 能解析 `BYDAY`，没有验证 `BYDAY` 的窗口展开结果。

**影响**

- 典型会议邀请 `RRULE:FREQ=WEEKLY;BYDAY=MO,WE` 会被错误地展开为“每周同一开始星期”，漏掉另一天，造成会议日程缺失；
- ICS 中常见的 `BYMONTHDAY`、`WKST`、`RDATE`、`EXDATE`、`DURATION`、`VTIMEZONE` 自定义时区也未实现解析/应用，互操作存在缺口；
- 用户编辑重复日程的某个实例时，当前实现更新/删除整个系列，缺少单实例例外（EXDATE）能力。

**复现步骤**

1. 调用 `CalendarService.createEvent({ title: '例会', startAt: <周二 10:00>, endAt: <周二 11:00>, rrule: 'FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4' })`。
2. 调用 `listRange` 查询两周范围。
3. 期望出现周一与周三四次；当前只会在开始星期（周二）每周重复，`BYDAY` 未生效。

**修复建议**

1. 在 `expandRRule` 中按 `BYDAY` 生成周内候选日（结合 `WKST`），并按时间排序、应用 `COUNT/UNTIL`；
2. 补充 `BYMONTHDAY`、`RDATE`、`EXDATE`、`DURATION`、`VTIMEZONE` 的解析与测试；
3. 为重复事件编辑增加“仅此实例 / 此后所有实例 / 整个系列”范围语义（至少先明确 UI 提示并限制当前只能编辑系列）；
4. 增加针对 `BYDAY`、跨时区、DST 边界的失败测试作为回归保障。

---

### P1-04 日历提醒只有查询接口，没有调度器、UI 调用或系统通知闭环

**位置与证据**

- [CalendarService.ts](../../src/main/services/calendar/CalendarService.ts#L480-L499)：`dueReminders(now)` 实现了到期提醒查询。
- [registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L1964-L1970)：存在 `calendar:reminders` IPC 通道。
- 全仓库搜索 `calendar:reminders` / `dueReminders`：除契约、服务、IPC 和测试外，**渲染层与主进程均无调用**；`src/main/index.ts` 中没有提醒定时器（仅有截图用的 `delay` 里的 `setTimeout`，第 191-193 行）。
- 页面描述宣称“提醒通过系统通知展示”（`CalendarPage.tsx` PageHeader、`CalendarPageLive.tsx`），但没有实际调用链。

**影响**

- 用户创建带提醒的日程后不会收到任何系统通知；该宣称功能实际未上线；
- 在后台最小化到托盘场景下更无法触发提醒。

**复现步骤**

1. 通过 UI 或 `calendar:events:save` 创建 `startAt = now + 15 分钟`、`reminderMinutes = 15` 的日程。
2. 等待到 `remindAt` 时间点；应用不会自动调用 `calendar:reminders`，也不会弹出 Electron `Notification`。

**修复建议**

1. 在 `src/main/index.ts` 启动提醒调度器（例如每 30–60 秒查询当天窗口），调用 `CalendarService.dueReminders(now)`，经 `Notification` 展示，并按 `occurrenceKey + remindAt` 持久化去重，避免重启重复提醒；
2. 或从渲染层真实设置定时器调用 `calendar:reminders`，但后台/托盘提醒仍建议主进程实现；
3. 增加主进程调度器单元测试（注入时钟）与通知触发验收用例；
4. 在实现前不要在 UI 中承诺“系统通知提醒”，避免文档/界面与行为不一致。

---

### P1-05 真实模式多个页面仍为静态 mock / 占位，核心用户流程不完整

**位置与证据**

- `MigrationPage`：[src/renderer/pages/MigrationPage.tsx](../../src/renderer/pages/MigrationPage.tsx#L62-L67) 使用静态 `previewRows` 数组；页面未接入迁移服务/IPC（P6 Task6 未开始）。
- 搜索占位：[src/renderer/pages/SearchPage.tsx](../../src/renderer/pages/SearchPage.tsx#L381-L395) 真实模式下点击“服务端搜索”提示“将在后续版本提供”，点击“高级搜索构造器”提示“将在后续版本提供”（P6 Task7 未开始）。
- 设置页：[src/renderer/pages/SettingsPage.tsx](../../src/renderer/pages/SettingsPage.tsx#L313-L317) 数据清除仅 `toast.success('已清除所选本地数据与凭据（原型演示）')`，没有真实删除/备份/恢复；（第 346-368 行）通用、写信、通讯录/日历设置均为本地 `useState`，未见 `settings:set` 持久化；第 460-462 行备份状态为固定 `2026-12-15 21:30`（P6 Task8/Task9 未开始）。
- 日历待办：[CalendarPageLive.tsx](../../src/renderer/components/calendar/CalendarPageLive.tsx) 真实模式移除了原型中的待办面板，尚无待办服务接入（P6 Task5 未开始）。
- `CalendarPageLive` 不展示 `calendar:reminders` 结果（见 P1-04）。

**影响**

- 用户从原型/演示切换到真实模式后，迁移、备份恢复、数据清除、服务端/高级搜索、待办等关键入口不可用或显示假成功，易造成数据安全误解（尤其是“清除数据”实际未清除）；
- 与 PRD P0 及计划 Task5–9 范围存在明确差距，发布前必须完成或明确隐藏入口。

**复现步骤**

1. `npm run desktop` 进入真实模式，访问“迁移”页面：展示固定示例行，不读取文件/不调用 IPC。
2. 设置 → 搜索：点击服务端搜索/高级搜索，得到“后续版本提供”提示。
3. 设置 → 数据：执行数据清除，提示“原型演示”，数据库未清理。
4. 日历真实模式：页面无待办区域；修改通用设置后重启应用，设置未持久化。

**修复建议**

1. 按 P6 Task5–9 顺序完成真实服务与页面接线；在完成前对未实现入口禁用并标注“暂未开放”，不要显示成功 toast；
2. 数据清除/备份恢复在任何 UI 入口上线前必须经过服务层测试与数据备份保护；
3. 将迁移页静态 mock 标记为开发预览，真实模式入口接入前禁止出现假进度/假完成。

---

### P1-06 测试体系缺少覆盖率度量、组件测试与真实模式自动化，存在明显盲区

**位置与证据**

- `vitest.config.ts` 仅配置 `environment: 'node'`，无 `coverage` 配置；`package.json` 无 coverage 脚本或 provider 依赖。
- 67 个测试文件中只有 `tests/unit/sanitize.test.ts` 使用 `// @vitest-environment jsdom`，无 React 组件 `render()` 测试。
- `tests/integration/protocols.test.ts:97-100` 真实 IMAP 测试默认跳过。
- `src/main/index.ts`、`src/main/ipc/registerHandlers.ts` 的真实装配无测试；`ipcHandlers.test.ts` 通过 `fakeConnectivity` / `fakeCrypto` 注入，无法发现 P0-01。
- 最近 P6 新增测试均为纯逻辑/IPC 用例（`calendarService` 6、`rrule` 3、`calendarView` 3、`calendarIpc` 2），页面交互未测试。

**影响**

- 无法证明整体回归质量；后续改动（尤其依赖升级、主进程装配、页面真实分支）容易引入回归而不被发现；
- 发布决策缺少覆盖率、真实模式冒烟和性能基线支撑。

**复现步骤**

```powershell
npm test
# 查看 tests 与 vitest.config.ts：无 coverage 配置；无组件渲染测试
```

**修复建议**

1. 引入 `@vitest/coverage-v8`，配置覆盖率报告（至少 text-summary + html/lcov），先设置“不倒退”基线，再逐步提高核心服务阈值（建议 statements/branches 先从 60%/50% 起步并分级治理）；
2. 补齐真实组合根集成测试：`createIpcHandlers` 使用真实默认依赖 + 本地 fake IMAP/SMTP/POP3 服务器；至少覆盖账号测试连接、发件队列执行、同步入库、pending ops flush；
3. 引入 `@testing-library/react` + jsdom，为 `CalendarPageLive`、`ContactsPageLive`、`SearchPage` 真实分支、`SettingsPage` 关键危险操作（数据清除确认）添加交互测试；
4. 增加 Electron 真实模式冒烟脚本（Playwright Electron 或 `--capture` 增加 real 模式），不要只用 mock capture 作为发布验收；
5. 在 CI 中固定执行 `npm run typecheck && npm run lint && npm test && npm run build`，禁止带 error 合并。

---

### P1-07 文档治理失真：规范要求文件缺失、文档状态全部为草稿、兼容矩阵与运行时不一致

**位置与证据**

- 规范要求但仓库不存在：
  - `doc/DOCUMENTATION_GUIDELINES.md`（`Test-Path` = False）
  - `tools/docs_lint.py`、`scripts/install_hook.sh`（不存在）
  - `doc/decision/`、`doc/release/`、`doc/deployment/`、`doc/user/`（不存在）
- 现有 4 份文档均为 `- 状态：草稿`、`- 评审人：未指定`，**没有任何“已批准”文档**：
  - `doc/product/product_prd.md`（版本 2026.12.22）
  - `doc/technical/tech_architecture.md`（版本 2026.12.22）
  - `doc/test/test_mailbox-compat-matrix.md`（版本 2026.12.22）
  - `doc/development/dev_v1-development-plan.md`（版本 2026.12.23）
- 兼容矩阵 [test_mailbox-compat-matrix.md](../test/test_mailbox-compat-matrix.md) 第 5 节将同步、发件、PendingOps、Microsoft PKCE 等列为“代码就绪”，并称“单测/本地假服务器覆盖”；但真实主进程未装配（P0-01），矩阵未体现“运行时未接入”状态。
- 兼容矩阵第 2 节所有真实服务商（QQ/163/126/Gmail/企业邮）仍为“待实测”，Outlook 标“代码就绪”但 `accounts:oauthStart` 返回不可用。
- PRD / 技术方案自 2026-12-22 初稿后未随 P5/P6 实现更新（仍为草稿版），与当前 12 个迁移、79 个 IPC 调用通道、AI Agent、P6 模块存在差异。

**影响**

- 规范设计的文档状态机、评审约束、文档 lint 未落地，无法阻止文档过期和失真；
- “已批准文档才能作为开发依赖”的约束目前完全未满足，开发决策缺少权威基线；
- 发布/部署/用户文档缺失，无法支撑干净安装、试用反馈与合规交接。

**复现步骤**

```powershell
Test-Path doc/DOCUMENTATION_GUIDELINES.md   # False
Test-Path tools/docs_lint.py                # False
Get-ChildItem doc -Directory                 # 仅 development/product/technical/test
Select-String -Path doc\*\*.md -Pattern '^- 状态：'  # 全部为草稿
```

**修复建议**

1. 补齐规范文件与 lint 工具（`tools/docs_lint.py`、`scripts/install_hook.sh`），将元数据校验、文件名/目录校验、相对链接校验、dochistory 校验接入 CI/pre-commit；
2. 对 PRD、技术方案、兼容矩阵执行一次正式评审，更新版本/最近更新/变更记录与状态；兼容矩阵增加“服务层已实现 / 运行时未接入 / 待实测 / 已通过”的准确状态；
3. 建立 `decision/` ADR（至少记录：Electron 安全基线、SQLite 同步访问与 worker 边界、`mock`/真实分支策略、依赖替换决策）与 `release/`、`deployment/`、`user/` 文档；
4. 所有文档补齐负责人/评审人，禁止长期“待指定/未指定”。

---

### P1-08 缺少发布打包、安装包、开源许可证与持续集成配置

**位置与证据**

- 根目录无 `README.md`、`LICENSE`、`electron-builder.yml/json` 或等效打包配置；`package.json` 仅声明 `"license": "MIT"`。
- `scripts` 中无 `package` / `dist` / `publish` 脚本；`desktop` 直接 `electron .`，只能本机运行开发构建。
- 无 `.github/workflows`，无自动化测试/构建/安全检查流水线；无 CHANGELOG。
- `package.json` 无 `engines`（Node 24 / npm 11 环境要求未声明）与 `packageManager`；缺少 Node 版本约束可能导致 `better-sqlite3` 原生编译/TypeScript 7 行为差异。
- 无 `.env.example`，`.env.mock` 被跟踪但未说明用途。

**影响**

- 无法产出可交付 Windows 安装包（NSIS），无法完成 P6 Task11/Task12 的干净安装验收；
- 新成员无法从 README 快速搭建环境；开源发布存在许可证合规与仓库规范缺口；
- 无 CI 导致类型错误/漏洞/坏测试可能进入主分支（本次 P0-01 即在无集成检查下积累）。

**复现步骤**

```powershell
Test-Path README.md, LICENSE, .github/workflows, electron-builder.yml
# 均为 False
npm run --silent  # 查看 scripts，无 package/dist/ci
```

**修复建议**

1. 增加 `README.md`（环境要求、`npm install`、`npm run dev/desktop/test/typecheck/lint/build`、mock 与真实模式说明、凭据安全说明）、`LICENSE`（与 `package.json` 一致）；
2. 引入 electron-builder（或选定打包方案）配置 NSIS 安装包、应用 ID、图标、文件关联（`mailto:` 协议已在主进程处理）、签名与自动更新策略；补 `package.json` 的 `engines` / `packageManager`；
3. 建立 GitHub Actions：`npm ci` → typecheck → lint → test → build → `npm audit --omit=dev --audit-level=high`，并上传构建产物/覆盖率摘要；
4. 将 `.env.mock` 改为示例说明，确保生产构建不读取 mock 环境变量。

---

### P2-01 主进程组合根异常被吞、数据库未优雅关闭、IPC 未校验发送方

**位置与证据**

- [src/main/index.ts](../../src/main/index.ts#L374-L376)：`setupIpc()` 捕获所有初始化异常后仅 `console.error('[ipc] 初始化本地服务失败：', error)`，应用继续创建窗口；若数据库/注册失败，渲染层加载后所有 IPC 调用失败，用户无明确提示。
- `src/main/index.ts` 中 `openDatabase` 返回的 `db` 未保存关闭逻辑，`before-quit` 仅设置 `isQuitting = true`，未执行 `db.close()`；WAL checkpoint/备份/退出时数据库文件可能处于未清理状态。
- [src/main/ipc/registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L2009-L2016)：`registerHandlers` 使用 `deps.ipcMain.handle(channel, (_event, payload) => handlers[channel](payload))`，完全忽略 `event`，未校验 `event.senderFrame.url` 或发送方 webContents 是否为主窗口。
- [src/main/index.ts](../../src/main/index.ts#L275-L326)：截图采集逻辑 `runCapture` 及基准路由位于生产主入口文件中，虽由 `--capture` 参数控制，但增加了生产主进程复杂度与攻击面（命令行参数可触发文件写入 `screenshots/`）。

**影响**

- 初始化失败时出现“空壳窗口/静默不可用”，难以诊断；
- 数据库连接未关闭可能导致 WAL 文件残留、备份/升级异常；
- 如果渲染进程出现 XSS 或恶意第三方内容突破 DOMPurify，IPC 层缺少发送方校验的纵深防御；
- 截图脚本保留在生产 main 包中，增加发布包体积和维护成本。

**复现步骤**

- 将用户数据目录设为不可写路径（或 mock `openDatabase` 抛错）启动应用：主进程只打印 `[ipc] 初始化本地服务失败`，窗口仍打开但 IPC 全失败；
- 查看 `registerHandlers` 末尾实现，`handle` 回调不使用 `event` 参数。

**修复建议**

1. `setupIpc` 失败时通过 `dialog.showErrorBox` 明确告知并退出或显示可恢复错误页；
2. 保存 `db` 引用，在 `before-quit` 调用 `db.close()`（并处理同步任务停止/等待）；
3. IPC 注册时校验 `event.senderFrame.url` 属于 `app://mail-agent/` 或受控开发地址，拒绝非主窗口 sender；
4. 将 `--capture` 采集逻辑拆到独立开发脚本/模块，或在打包时通过条件编译/单独入口移除。

---

### P2-02 核心模块过大，耦合与维护成本上升

**位置与证据**

| 文件 | 行数（估算） | 问题 |
|------|--------------|------|
| `src/main/ipc/registerHandlers.ts` | 1,874 | 单文件承载 79 个调用通道、所有 schema、服务装配与错误映射，职责过重，且大量 `as unknown as` 强转 |
| `src/renderer/pages/SettingsPage.tsx` | 1,865 | 多分组设置、弹窗、mock 状态混杂 |
| `src/renderer/components/settings/AiSettingsPanel.tsx` | 1,752 | 配置、路由、用量、脱敏多模块耦合 |
| `src/main/services/data-access/QueryService.ts` | 1,275 | 查询/范围/聚合/资源多职责 |
| `src/renderer/components/agent/AgentPageLive.tsx` | 1,246 | 状态、事件流、引用、动作、面板集中 |
| `src/renderer/components/aggregation/AggregationPageLive.tsx` | 1,198 | 四维页签与弹窗集中 |
| `src/renderer/pages/AgentPage.tsx` | 1,233 | 含 mock 分支与大量 UI 逻辑 |
| `src/renderer/components/calendar/CalendarPageLive.tsx` | 1,018 | 日历 + 弹窗 + ICS 管理在一个组件文件 |
| `src/main/services/agent/AgentRuntime.ts` | 1,005 | 运行时循环、提示、工具、事件流集中 |

同时 `src/renderer/pages/SearchPage.tsx`、`ReadingPane.tsx` 使用 `dangerouslySetInnerHTML`（共 3 处业务渲染）以及 5 处 `window.confirm`（`AgentPageLive.tsx:626`、`ReportsPageLive.tsx:231/297`、`AggregationPageLive.tsx:636`、`AiSettingsPanel.tsx:795`）。

**影响**

- 修改一个通道/设置项需在大文件中定位，增加回归概率与 review 成本；
- `window.confirm` 在 Electron 中为阻塞式原生弹窗，与 shadcn Dialog 风格不一致且难以自动化测试；
- `dangerouslySetInnerHTML` 依赖 sanitize 覆盖率，安全边界需要持续测试保护。

**复现步骤**

- 打开对应文件查看行数（PowerShell：`Get-Content <file> | Measure-Object -Line`）；
- 搜索 `window.confirm` / `dangerouslySetInnerHTML`。

**修复建议**

1. 将 `registerHandlers.ts` 按领域拆分（accounts/mail/ai/agent/rules/contacts/calendar/settings 各自模块，统一由 `createIpcHandlers` 聚合）；抽取通用 `IpcResult`/错误映射/解析 helper；
2. 将 `SettingsPage`、`CalendarPageLive` 的弹窗拆为独立子组件与 hooks；对 mock/live 分支使用独立文件加载；
3. 用统一的 `ConfirmDialog` 组件替换 `window.confirm`，便于测试与可访问性；
4. 对 HTML 渲染点补充更严格的内容安全测试（`sanitize.test.ts` 已覆盖基础，可加 `<svg>`/`javascript:`/数据 URL/事件属性等恶意样例）。

---

### P2-03 依赖与开发配置的兼容性风险

**位置与证据**

- `scripts/build-main.mjs` 使用 `target: 'node20'`，但当前 Node `v24.15.0`、Electron 45（内置较新 Node）及 TypeScript `~7.1.2`、Vite 8 均为较新版本；需确认运行时 API 与原生模块兼容。
- `package.json` 的 `dev` 仅运行 `vite`，不启动 Electron 也不注入 `VITE_DEV_SERVER_URL`；开发桌面模式需手动设置环境变量，未在 README 说明。
- `tests/unit/ipcHandlers.test.ts` 使用注入 `fakeCrypto`（`enc:${plain}`），无法验证 `safeStorage` 实际不可用时的拒绝流程；`vault.test.ts` 虽覆盖 Vault 基本行为，但主进程 `crypto` 适配未做集成测试。
- `desktop:capture` 依赖 `electron . --capture`，首次曾出现 `UnknownVizError` 启动失败（历史执行记录），需要重试；属于测试框架稳定性问题（可能与 Electron/GPU 或构建时序有关），建议在 CI 加重试/禁用 GPU 或显式等待条件。

**影响**

- 新人/CI 环境容易因 Node 版本、原生模块 ABI、开发启动方式不同而失败；测试环境与生产环境差异未被 CI 固化。

**复现步骤**

```powershell
npm run dev          # 仅启动 Vite，不会启动 Electron
npm run desktop      # 需完整 build 后启动 Electron
npm run rebuild:native  # 需要本机具备 node-gyp 与 C++ 构建工具链
```

**修复建议**

1. 在 `package.json` 声明 `engines.node`（如 `>=24`）与 `packageManager`，README 写清原生模块重建步骤；
2. 增加 `dev:desktop` 脚本（Vite server + `VITE_DEV_SERVER_URL` + Electron），并统一开发/生产变量；
3. 在 CI 使用与本地一致的 Node 版本（或矩阵测试），缓存 npm 与 Electron 二进制；
4. 为 `desktop:capture` 增加更稳健的就绪等待（例如 `did-finish-load` + DOM selector），必要时加 `--disable-gpu` 或有限次重试。

---

### P2-04 日历与 ICS 功能完整性不足（非阻断但影响真实使用）

**位置与证据**

- [CalendarPageLive.tsx](../../src/renderer/components/calendar/CalendarPageLive.tsx)：编辑某个重复日程实例时，`EventFormDialogLive` 将 `editing.eventId` 传给 `calendar:events:save`，服务 `updateEvent` 更新整条事件记录，没有实例例外机制；删除同理删除整个系列（UI toast 明确“已删除重复日程系列”，但编辑未提示会改全系列）。
- [IcsParser.ts](../../src/main/services/calendar/IcsParser.ts)：仅解析基本 `VEVENT` 属性；未实现 `EXDATE`、`RDATE`、`DURATION`、`VTIMEZONE` 自定义时区、`RECURRENCE-ID`（更新单实例）；`TZID` 依赖 `Intl.DateTimeFormat`，对非 IANA 或未知时区会静默回退为本地时间。
- [CalendarService.ts](../../src/main/services/calendar/CalendarService.ts#L324-L380)：`listRange` 每次查询读取全部未取消事件到内存再展开，事件量大时存在性能压力；重复事件按开始时间窗口展开，跨窗口的长事件/例外未处理。
- [CalendarPageLive.tsx](../../src/renderer/components/calendar/CalendarPageLive.tsx)：`const today = Date.now()` 每次渲染重新取时间并作为 `useMemo` 依赖，导致月/周网格每次渲染重建（轻微性能问题）；冲突检测只针对当前已加载窗口的 occurrences。

**影响**

- 真实用户收到包含复杂 RRULE/时区/例外日期的会议邀请时，可能出现时间错误或漏实例；
- 编辑重复日程系列存在误操作风险；大量事件时日历滑动/切换可能卡顿。

**复现步骤**

1. 导入含 `RRULE:FREQ=WEEKLY;BYDAY=MO,WE` 或 `EXDATE`/自定义 `VTIMEZONE` 的 `.ics`，预览/应用后观察实例日期不完整或时区偏移。
2. 打开重复日程某一实例修改标题，返回日历可见所有实例均被修改，且 UI 未提示影响范围。

**修复建议**

1. 为重复事件实现 `RECURRENCE-ID` / `EXDATE` 数据模型，UI 提供“仅此实例 / 整个系列”选择；
2. 扩展 `IcsParser` 与 RRULE 展开（见 P1-03），至少覆盖常见 Outlook/Google 邀请格式；
3. `listRange` 使用 SQL 时间索引过滤 + 窗口内展开，避免全表加载；`today` 用状态/定时器稳定化；
4. 对冲突检测在保存时由服务端按目标日历全窗口校验，而非仅依赖前端已加载数据。

---

### P3-01 低风险/优化项清单

| 项 | 位置 | 建议 |
|----|------|------|
| 空目录 `.screenshots/` 残留 | 根目录（未跟踪） | 删除或加入 `.gitignore` |
| `.env.mock` 直接入库 | 根目录 | 改为 `.env.example` + 本地覆盖 |
| 截图逻辑耦合生产主入口 | `src/main/index.ts:141-151, 275-326` | 拆为开发/验收脚本 |
| `app.on('activate')` 新窗口未接 `showScreens`/console 监控/托盘逻辑 | `src/main/index.ts:438-443` | 统一窗口创建函数，避免 mac 行为差异 |
| `will-navigate` 开发地址使用 `url.startsWith(devServerUrl)` | `src/main/index.ts:256-262` | 使用 `new URL()` 精确校验 origin，避免前缀匹配绕过（仅 dev） |
| `openExternal` 直接打开任意 http(s) | `src/main/index.ts:251-253` | 可考虑域名/协议白名单与打开前确认，降低钓鱼链接风险 |
| `cn` 从 `cn` 包重导出 | `src/renderer/lib/utils.ts:1` | 确认该包维护状态与供应链风险，评估换用 `clsx` + `tailwind-merge` |
| `package.json` 的 `recharts` 范围 `^3.8.0` 实际安装 3.11.3 | `package.json:45` | 可锁定/确认跨小版本兼容 |
| 缺少统一 `verify` 脚本 | `package.json` | 增加 `verify` 聚合 typecheck/lint/test/build/audit |

---

## 5. 分维度评估

### 5.1 目录结构与配置（评分：6/10，基本规范但治理不足）

**优点**：主/预加载/渲染/共享分层明确，服务按领域拆分，迁移版本化；`strict` TS 与 ESLint/oxlint 基础规则开启；Vite 生产 CSP 配置合理；有原生模块重建脚本。

**不足**：缺 README/LICENSE/CI/打包配置/engines；`doc` 分类与规范不符；存在超大单文件和大量静态页面导入；mock 数据进入生产包。

### 5.2 核心代码与逻辑合理性（评分：5/10，服务层尚可，集成层阻断）

**优点**：
- 服务层普遍可注入时钟与适配器，状态机/边界测试较细；
- Electron 安全基线较好：`sandbox: true`、`contextIsolation: true`、`nodeIntegration: false`、`webSecurity: true`（`src/main/windowOptions.ts`），preload 有 IPC 通道白名单，生产 CSP 已注入；
- Vault 在 `safeStorage` 不可用时拒绝保存明文凭据（`src/main/security/vault.ts:17-23`）；路径穿越防护、单实例锁、协议白名单均有实现；
- 未发现 `TODO/FIXME`、`eval`、`new Function` 等明显危险遗留。

**主要问题**：真实运行时组合根缺失（P0-01）；RRULE `BYDAY` 与提醒闭环缺失（P1-03/P1-04）；多个真实模式页面仍占位（P1-05）；主进程错误吞掉、DB 未关闭、IPC 未校验 sender（P2-01）；超大文件与 hook 警告（P2-02）；测试未能覆盖装配与页面交互。

### 5.3 依赖安全与版本（评分：4/10，风险高）

- 生产依赖 8 个漏洞，其中 `xlsx` 无修复、`nodemailer`/`mailparser` 高危且跨大版本；`xlsx` 直接作用于不可信附件解析，风险不应仅按“低概率”处理。
- 开发工具 Vitest 2.x 带来 critical 级漏洞，应尽快升级。
- 过时依赖 10 个，多为可管理的版本更新，但需要回归测试支撑（当前测试覆盖不足使升级风险放大）。
- lockfileVersion 3 与 `npm ci` 基础具备，但无自动安全门禁。

### 5.4 测试覆盖与有效性（评分：5/10，数量好、结构盲区明显）

- 67 文件 / 446 通过 / 1 跳过；`typecheck`、`build`、`lint`（0 error）均通过，基础质量门槛有一定保障。
- 但：无覆盖率数据；无 React 组件交互测试；无 Electron 主进程/真实模式集成测试；真实邮箱联调全部未执行；测试替身造成 P0-01 被掩盖。
- 测试文件与 TS/TSX 源码约 67:169，核心服务覆盖较多，但渲染页面和主进程入口明显不足。

### 5.5 文档完整性、准确性与及时性（评分：4/10，规范未落地且存在失真）

- 4 份文档元数据格式基本符合六项要求（字段名/日期格式正确），且开发计划有持续变更记录（最新 2026-12-23，P6 Task4 已记录）。
- 但缺少规范指定文件/目录与 lint 工具，所有文档未评审、PRD/技术方案停留在 2026-12-22 初稿，兼容矩阵将未装配能力描述为“代码就绪”，缺少 ADR/release/deployment/user/README/LICENSE。
- 文档与代码不一致会直接误导排期与发布决策，属于需要优先整改的管理风险。

### 5.6 发布就绪度（评分：3/10，不具备 V1 发布条件）

- 真实模式邮件主链路不可用（P0-01）；
- 缺少安装包/签名/升级/干净安装验收；
- 无真实服务商兼容性实测、无日志诊断与备份恢复；
- 有高危生产依赖未处理；
- 多个用户可见入口仍为 mock/占位或假成功提示。

---

## 6. 技术债务与风险汇总

| 编号 | 债务/风险 | 影响面 | 优先级 | 关联计划 |
|------|-----------|--------|--------|----------|
| TD-01 | 主进程未装配真实邮件运行时（同步/发件/连通性/OAuth/PendingOps） | 核心功能不可用 | P0 | 超出/回补 P2–P3 |
| TD-02 | 生产依赖高危漏洞（尤其 xlsx 无修复、nodemailer/mailparser） | 安全/稳定性 | P1 | 发布前安全整改 |
| TD-03 | 生产包含 mock 数据、单 chunk 2 MB、静态全量页面导入 | 性能/信息暴露 | P1 | P6 Task11 |
| TD-04 | RRULE/ICS 语义不完整（BYDAY、EXDATE/RDATE、自定义时区、实例编辑） | 日历正确性 | P1 | P6 Task4 后续增强 |
| TD-05 | 提醒调度与系统通知未闭环 | 用户功能缺失 | P1 | P6 Task4 后续/P6 Task10 |
| TD-06 | 真实模式多处占位（迁移、搜索高级、备份恢复、设置持久化、待办） | 功能不完整/假成功风险 | P1 | P6 Task5–9 |
| TD-07 | 测试无覆盖率/组件/真实模式集成测试 | 回归风险 | P1 | 全阶段 |
| TD-08 | 文档治理与实现脱节（状态、兼容矩阵、缺失规范工具） | 决策/合规 | P1 | P6 Task11/Task12 |
| TD-09 | 无打包/CI/LICENSE/README/engines | 交付/协作 | P1 | P6 Task11 |
| TD-10 | 巨型文件（`registerHandlers` 等）与 93 条 lint warnings | 可维护性 | P2 | 持续重构 |
| TD-11 | 主进程初始化异常吞掉、DB 不关闭、IPC sender 未校验、截图逻辑耦合 | 稳定性/安全 | P2 | 发布前加固 |
| TD-12 | 开发配置兼容风险（Node 版本未声明、dev 脚本不启动 Electron、capture 稳定性） | 开发体验/CI | P2 | P6 Task11/Task12 |
| TD-13 | 文档与风险记录缺失 ADR / 反馈/诊断日志（P6 Task10 未做） | 运维/排障 | P2 | P6 Task10/12 |
| TD-14 | 低风险清理项（空目录、`.env.mock`、`cn` 依赖评估等） | 维护性 | P3 | 持续 |

---

## 7. 优先级改进建议与实施顺序

### 7.1 建议路线（不含时间承诺，以退出条件驱动）

#### 阶段 0：发布阻断修复（必须先于任何对外试用/发布）

| 序号 | 行动 | 验收条件 |
|------|------|----------|
| 0.1 | 补齐主进程组合根与邮件运行链路：ConnectivityTester、IMAP/POP3/Graph 同步、Outbox worker、PendingOps flush、OAuth | 真实模式（非 mock）下：测试连接可用；账号可同步新邮件入库；`send:queue` 经 SMTP/Graph 实际发出并更新 `sent`；标记/移动可回写远端；`pending_ops` 可清空；对应本地假服务器集成测试全部通过 |
| 0.2 | 明确 Agent 发送边界 | Agent 产出的写操作仍只生成确认提案，不自动发送；用户主动点击发送才进入 outbox |
| 0.3 | 修复/替换 `xlsx`，升级 `nodemailer`、`mailparser`、`@azure/msal-node`、`vitest`/`vite` | `npm audit --omit=dev --audit-level=high` 无未处理高危；附件解析有大小/超时/worker 隔离测试；全量测试与 build 通过 |
| 0.4 | 真实模式冒烟与数据安全兜底 | 用专用测试账号完成一次“添加账号→测试连接→同步→发信→标记/移动”；数据清除/备份恢复入口在服务实现前禁用，不再显示假成功 |

**退出条件**：真实桌面模式核心邮件闭环可演示、可回归；无 P0 与未豁免高危安全项。

#### 阶段 1：P6 功能闭环与交付质量（建议顺序调整）

1. **先补 P6 Task5（待办）+ Task6（EML/MBOX 迁移）**：完成日历待办面板、待办提醒/AI 提取确认、迁移向导真实 IPC；迁移结果可核对数量与失败行。
2. **Task7 高级/常用/服务端搜索**：实现真实构造器与服务端查询路径，移除“后续版本提供”占位。
3. **Task8 备份恢复与数据清除**：真实服务层 + 事务/校验 + UI 二次确认，补齐恢复演练测试。
4. **Task9 设置其余分组持久化**：通用/写信/签名/模板/提醒/更新等经 `settings:*` 落库并即时生效；去除 `SettingsPage` 的 mock 数据静态引用。
5. **Task10 反馈与诊断**：日志轮转、脱敏、诊断包导出与反馈入口；确保不收集密钥/真实用户数据。

每项验收均要求：服务单测 + IPC 校验测试 + 真实模式页面交互测试（至少核心路径）+ 文档更新。

#### 阶段 2：工程化与发布准备

1. **P6 Task11**：移除生产 mock 入口与 `ScreensPage` 生产路由、路由懒加载与分包、README/LICENSE/CHANGELOG、electron-builder + NSIS 安装包、CI 质量门禁、`engines`/`packageManager`。
2. **P6 Task12**：兼容矩阵真机复测填充结果、安全自查（IPC sender 校验、权限、CSP、密钥保护、外部链接策略）、干净机器安装/升级/卸载验证、试用反馈清单与缺陷分级处理。
3. **持续质量**：启用覆盖率门禁、组件测试、真实模式 E2E、依赖安全扫描；将巨型文件拆分作为伴随重构逐步推进。

### 7.2 验收门禁建议（Definition of Done）

- 代码：`npm run typecheck`、`npm run lint`（error=0；warning 数量设基线不增长）、`npm test` 全通过且无新增无理由 skip；
- 集成：新增/修改主流程必须有真实组合根或本地假服务器集成测试；真实模式关键路径有自动化或可重复手工脚本；
- 安全：`npm audit --omit=dev --audit-level=high` 通过或有书面豁免；不新增明文凭据/真实用户数据；
- 性能：生产主包体积设预算（例如较当前 2 MB 显著下降并禁止引入新的 >1.5 MB 单 chunk）；启动/渲染关键路径可度量；
- 文档：新功能同步更新 PRD/技术方案/用户/部署/变更记录，文档元数据与链接通过 lint；状态机遵守评审规则；
- 发布：NSIS 安装包在干净环境可安装、启动、登录/联调、发送、卸载且无残留凭据。

---

## 8. 后续开发规划指导（结合现有 P6 计划）

建议将现有 [dev_v1-development-plan.md](dev_v1-development-plan.md) §9 的执行顺序做如下“插入式”调整（不否定既有 Task 1–4 成果）：

1. **在 Task 5 之前新增“Task 4.5：真实运行时装配与发布阻断修复”**，内容对应本报告 P0-01、P0-01 相关测试与依赖升级。该任务应作为 P6 的第一个优先级，而不是推迟到 Task 12 的安全自查。
2. **Task 5 → Task 6 → Task 7 → Task 8 → Task 9 → Task 10** 保持原计划，但每项需以“真实模式页面 + IPC + 服务测试 + 文档更新”共同完成，禁止仅服务层完成即勾选；同步移除对应页面中的 mock 成功提示。
3. **Task 11 提前拆分**：将“移除生产 mock 入口 / 路由分包 / 许可证与 README / electron-builder NSIS / CI”拆成可独立验收的小步骤，至少 mock 清理与 CI 应在 Task 5 前完成，避免 mock 数据继续进入后续构建产物。
4. **Task 12 前置部分安全项**：IPC sender 校验、主进程异常处理与 DB 关闭、依赖高危治理不应等到最后阶段；建议在阶段 0/1 随改随验，Task 12 负责完整复测与交付清单。
5. **文档同步机制**：每次任务提交必须同步更新对应文档元数据/变更记录并跑文档 lint；将兼容矩阵的“代码就绪”拆分为“服务层就绪/运行时接入/实测通过”，避免再次出现文档与真实运行状态不一致。

---

## 9. 复现命令与证据附件

以下命令在审计基线提交 `0372218`、Node v24.15.0 / npm 11.12.1 环境实测：

```powershell
npm test
# 67 test files passed; 446 passed | 1 skipped

npm run typecheck
# exit 0

npm run lint
# Found 93 warnings and 0 errors

npm run build
# built; dist/assets/index-srYEgUQD.js 2,004.67 kB (gzip 602.07 kB)
# Vite chunk size warning (>1500 kB)

npm audit --json
# total 15: critical 3, high 7, moderate 5

npm audit --omit=dev --json
# total 8: high 6, moderate 2, critical 0

npm outdated --json
# 10 outdated packages

Test-Path doc/DOCUMENTATION_GUIDELINES.md  # False
Test-Path tools/docs_lint.py               # False
Test-Path LICENSE                           # False
Get-ChildItem doc -Directory                # development, product, technical, test
```

关键代码定位索引：

- 主进程组合根：[src/main/index.ts](../../src/main/index.ts#L344-L377)
- IPC 处理器：[src/main/ipc/registerHandlers.ts](../../src/main/ipc/registerHandlers.ts#L973-L992)、[L1148-L1156](../../src/main/ipc/registerHandlers.ts#L1148-L1156)、[L1964-L1970](../../src/main/ipc/registerHandlers.ts#L1964-L1970)
- RRULE：[src/main/services/calendar/RRule.ts](../../src/main/services/calendar/RRule.ts#L93-L178)
- 日历提醒：[src/main/services/calendar/CalendarService.ts](../../src/main/services/calendar/CalendarService.ts#L480-L499)
- 生产入口静态导入：[src/renderer/App.tsx](../../src/renderer/App.tsx#L6-L42)
- 设置页原型占位：[src/renderer/pages/SettingsPage.tsx](../../src/renderer/pages/SettingsPage.tsx#L313-L317)
- 迁移页静态数据：[src/renderer/pages/MigrationPage.tsx](../../src/renderer/pages/MigrationPage.tsx#L62-L67)
- 搜索页占位：[src/renderer/pages/SearchPage.tsx](../../src/renderer/pages/SearchPage.tsx#L381-L395)
- 兼容矩阵：[doc/test/test_mailbox-compat-matrix.md](../test/test_mailbox-compat-matrix.md)
- 开发计划：[doc/development/dev_v1-development-plan.md](dev_v1-development-plan.md)

---

## 10. 结论

Mail Agent 已经具备较好的服务分层、共享契约、SQLite 迁移体系和可观的测试资产，UI 原型覆盖度也较高；这是后续交付的坚实基础。但当前版本存在一个**发布阻断级问题**：真实桌面运行时没有把已实现的同步、发件、连通性、OAuth、远端操作队列等能力接入主进程组合根，导致真实模式下核心邮件流程不可用，而 446 条测试与 mock 截图无法暴露该问题。同时，生产依赖存在高危漏洞、生产包包含 mock 数据、日历/提醒存在语义缺口、测试与文档治理不足。

**建议决策**：

1. 暂缓对外发布/试用，先将 P0-01 及其集成测试作为最高优先级修复；
2. 同步治理生产依赖高危项（优先 `xlsx`/`nodemailer`/`mailparser`/`msal-node`/`vitest`）；
3. 按调整后的 P6 顺序完成 Task5–12，并将真实模式整合测试、覆盖率、CI、文档 lint 与安装包验收纳入发布门禁；
4. 在干净环境通过 Task12 验收清单后，再评估 V1.0 发布。

本报告记录的问题均已给出可定位文件/行号与复现步骤，可直接拆分为整改工作项与验收用例。
