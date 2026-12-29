# Mail Agent

本地优先的 Windows 桌面邮件客户端，内置可自行配置第三方模型的 AI 助手与 Agent。

> 当前处于 **v0.2.0 实测/试用阶段**：核心收发、安全基线、自动规则与 AI 辅助持续迭代中。请使用测试邮箱，生产环境请确认使用带有效代码签名的发布包。

## 特性

- 多账号 IMAP / POP3 收信、SMTP 发信、草稿/发件箱/定时发送、后台周期收信、远端已读/星标/删除/移动增量对账、自定义目录远端管理与 IMAP 服务器已发送/草稿副本维护
- 会话阅读、本地全文检索与语义搜索、规则过滤器、通讯录、日历、待办、签名与模板
- 可配置 OpenAI 兼容模型服务：按任务路由、思考深度、用量统计、本地脱敏
- Agent 对话、引用溯源、写操作确认、聚合分析与报告
- Windows 桌面安全基线：Electron 沙箱与上下文隔离、CSP、IPC 发送方校验、系统凭据加密、受控 HTML 渲染
- SQLite（WAL + FTS5）本地存储；默认不接入遥测与崩溃上报

## 环境要求

- Windows 10 1903+ / Windows 11 x64
- Node.js >= 24.16.0（推荐使用 `.nvmrc` 中固定的 24.24.0；Windows 上 24.15.0 存在会导致测试进程随机崩溃的 libuv 缺陷，且 24.24.0 已包含安全修复）
- npm >= 10
- 重新编译原生模块时需要 Visual Studio Build Tools（C++ 桌面开发）与 Python

## 快速开始

```powershell
npm ci
npm run desktop:dev   # Vite 开发服务器 + Electron 桌面端
```

也可以只启动浏览器中的原型/演示界面：

```powershell
npm run dev
```

演示模式由 Vite 的 `--mode mock` 或开发模式自动启用；生产构建不包含原型数据。`.env.example` 仅作为本地环境变量示例，复制为 `.env` / `.env.local` 或按需设置即可，环境文件不会入库。

## 常用脚本

| 命令 | 用途 |
|------|------|
| `npm run desktop:dev` | 启动开发用 Vite 与 Electron |
| `npm run desktop` | 构建后启动桌面端 |
| `npm run dev` | 仅启动 Vite（开发模式使用 mock 数据） |
| `npm run typecheck` | TypeScript 类型检查 |
| `npm run lint` | oxlint 静态检查 |
| `npm test` | Vitest 单元/集成测试 |
| `npm run build` | 生产渲染层 + 主进程 + `check:dist` 安全扫描 |
| `npm run verify` | typecheck + lint + test + 版本源校验 + build + 许可清单同步校验聚合门禁 |
| `npm run test:e2e` | 构建真实桌面入口并用隔离 `userData` 运行 Electron 冒烟（需要 Electron 可运行环境） |
| `npm run check:version` | 校验 package/lock、应用版本读取、README 与安装包命名规则一致 |
| `npm run audit:prod` | 仅生产依赖的高危漏洞审计 |
| `npm run notices:generate` | 更新 `THIRD_PARTY_NOTICES.md` 第三方许可清单 |
| `npm run notices:check` | 校验许可清单与当前生产依赖一致 |
| `npm run dist:win` / `npm run release:win` | 先执行完整门禁，再打 Windows NSIS 安装包到 `release/` |
| `npm run rebuild:native` | 为 Electron 重新编译 `better-sqlite3` |

### 真实模式 Electron E2E

`npm run test:e2e` 会构建生产渲染层与独立 E2E 主进程入口，再使用开发依赖 `playwright-core` 驱动已安装的 Electron（不下载浏览器）：

1. 空 `userData` 启动，检查无账号引导、添加账号对话框与应用内版本号。
2. 种子数据库启动，检查邮件列表、会话阅读区和正文。
3. 在真实“添加账号”对话框中填写假账号并完成连接测试与保存；随后使用真实写信界面发送邮件（仅注入可控 SMTP 传输，避免真实投递）、保存草稿，关闭应用后用同一 `userData` 重启并恢复已发送记录与草稿。

测试使用临时用户数据目录并在结束后清理，不连接真实邮箱、真实 AI 服务或外部 DAV。失败时的截图、控制台错误、应用日志与失败摘要写入 `test-results/e2e/`，该目录已被 `.gitignore` 排除，不得提交。通过条件只代表 W0 冒烟基线通过，不等同于真实账号、真实模型、安装/卸载、托盘或性能验收；完整分工见[验收矩阵](doc/development/dev_acceptance-matrix-20261229.md)。

## 数据与隐私

- 本地数据默认位于 `%APPDATA%\MailAgent`（覆盖安装/新版本亦沿用该目录）。
- 邮箱密码、OAuth 令牌与模型 API Key 使用 Electron `safeStorage`（Windows DPAPI）保存；不可用时拒绝退化为明文。
- 邮件正文、主题、地址与索引目前以 SQLite 明文保存，依赖 Windows 账户与磁盘保护；建议为账户设置强密码并启用 BitLocker。
- 同步链路日志写入 `%APPDATA%\MailAgent\logs\sync-YYYYMMDD.log`；日志不记录正文与凭据，按天保留 7 天。
- 调用第三方模型前默认执行本地脱敏（手机号、身份证号、银行卡号、邮箱地址）；可在「设置 → AI 服务」调整，关闭时需二次确认。
- AI 连接默认只允许公网 HTTPS；使用 Ollama 等本机/局域网网关需在对应配置中显式开启。出站连接会过滤解析到回环、私网、链路本地或保留地址的目标，并阻止跨源重定向。
- 仓库不包含真实密钥、个人邮箱数据或试用者信息。真实邮箱的验收截图/结果 JSON 属于本地证据，默认被 `.gitignore` 排除；如需入库必须先脱敏。

## 目录结构

```text
src/main/        Electron 主进程：适配器、数据库、IPC、服务、Worker
src/preload/     受控 IPC 桥（contextBridge）
src/renderer/    React 页面、组件、状态与视图逻辑
src/shared/      IPC/AI/Agent/P6 契约与安全策略
tests/           Vitest 单元与集成测试
scripts/         构建、开发启动、原生重建与产物检查
doc/             产品、技术、开发、测试、部署与用户文档
build/           electron-builder 资源与 NSIS 脚本
proto/           历史 UI 原型（不参与正式构建/发布）
release/         本地打包产物（不提交，忽略）
```

## 打包、版本与发布

- 当前版本号见 `package.json`；发布时递增语义化版本并按 tag 创建 GitHub Release，产物名由 `${version}` 生成，不再写死日期。
- 正式对外发布前必须配置代码签名（electron-builder 读取 `CSC_LINK` / `CSC_KEY_PASSWORD` 或使用托管签名），并在发布流程中验证签名与 SHA-256。
- 未签名构建只能通过可信渠道用于内部试用，并随附 `SHA256SUMS.txt`。
- 应用内更新只接受主进程最近一次检查到的 Release 资产，强制 SHA-256 校验，打开前再次校验并弹出主进程确认；如果发布资产缺少 SHA-256 摘要将拒绝下载。
- 第三方生产依赖许可清单生成到 `THIRD_PARTY_NOTICES.md`，随安装包作为资源提供，也可在设置页“查看第三方许可”中打开；`npm run notices:check` 已纳入 `npm run verify`。
- 详细流程见 [发布与签名流程](doc/release/release-process.md) 与 [Windows 安装部署说明](doc/deployment/deploy_windows-installation.md)。

## 已知限制（当前试用版）

- 附件：支持 IMAP 与 POP3 按需下载附件（POP3 需要服务器仍保留原邮件）、图片与文本类附件内联预览，以及桌面端写信时选择本机附件随 SMTP 发送（合计 25MB 上限）；PDF、DOCX、XLSX 可通过受控解析器提取文本预览（上限 10MB、保留格式/图片的版式预览尚不支持），压缩包与其他 Office/PDF 变体需下载后打开。已下载或预览过的附件文本会按源文件哈希缓存到本地数据库与全文索引，重启后可供搜索和 AI 摘要复用；尚未自动预取用户从未打开过的附件。
- 草稿以本机 outbox 为准：IMAP 账号会写入/更新/清理服务器 Drafts 副本，但不会导入其他客户端创建的服务器草稿；旧版本遗留的纯本地自定义目录不会自动迁移到服务器。
- 签名仅支持纯文本（不支持图片/富文本），模板支持新建、编辑、删除与正文插入；默认发件账号、回复/转发引用原文、发送后留在写信页、1–25MB 附件上限与默认正文格式（富文本/纯文本）已持久化并生效，纯文本模式保存草稿和发送时不包含 HTML；通讯录自动收集已接入并可按最近 90 天扫描历史邮件；默认日历与提醒时间偏好已持久化并用于新建日程；CalDAV / CardDAV 同步与冲突策略尚未接入，真实模式相关控件已禁用；通用外观、通知与勿扰时段设置已持久化并生效。
- 写信工具栏支持加粗、斜体、下划线、删除线、有序/无序列表、引用、链接与清除格式；字号、文字/背景颜色、对齐和正文内嵌图片尚未实现，相关入口已移除，不再显示“已应用”提示。
- 真实邮件中的 `.ics` 附件可在阅读区按需解析并加入所选本地日历；CalDAV/CardDAV 双向同步、重复日程的实例级编辑/取消尚未接入。
- Outlook / Microsoft 365 OAuth 登录尚未接入，请使用其他 IMAP 邮箱或应用专用密码。
- 本地备份与恢复：设置 → 数据管理可创建或恢复单个 ZIP 备份包，包含数据库与草稿暂存附件，不包含账号密码、OAuth 令牌或 API Key；备份文件本身未加密，恢复后会清除当前本地凭据并自动重启。恢复包一经校验成功即替换本地数据，失败保持原数据。
- 数据清除：设置 → 数据管理或隐私与安全可清理附件提取缓存、清除全部凭据、清除全部本地数据与凭据。全部数据清除需要输入确认词并在重启后生效，会删除应用数据与凭据，但不会删除保存在其他目录的备份 ZIP，也不包含 Electron/Chromium 自身缓存（不含邮件数据）；账号与 AI 配置的凭据清除后需要重新输入或授权。
- 日志与诊断：同步/回写日志写入 `%APPDATA%\MailAgent\logs`，按天保留 7 天。设置页可打开日志目录、导出脱敏诊断包（应用/数据库版本与计数、AI 用量聚合、附件与索引规模、脱敏日志）并手动清除日志；诊断包不包含数据库、邮件正文、主题、凭据或完整邮箱地址，但包含排查信息且未加密，需自行保管和删除。
- 应用内反馈：设置 → 反馈可提交功能反馈、异常问题或优化建议，记录保存在本机数据库，不自动上传；提交文本会自动脱敏，可复制或导出 Markdown，单条记录可删除。请勿填写密码、授权码、API Key 或真实邮件正文。
- 服务端/高级搜索、迁移导入等能力仍在开发中，界面会禁用或如实标注。
- 仅简体中文界面；远程图片默认阻止（生产 CSP 不放开任意外域图片）；本地邮件数据未加密。

## 开发约定

- 当前活跃功能开发规划见 [Mail Agent 后续功能实现与版本开发规划（2026-12-29）](doc/development/dev_feature-development-plan-20261229.md)；上一轮审计修复与验证状态见[修复记录](doc/development/dev_audit-remediation-log-20261228.md)。
- PRD 第 13 章逐项验收分工与当前证据缺口见[验收矩阵](doc/development/dev_acceptance-matrix-20261229.md)；涉及 UI/窗口/协议链路的改动除 `npm run verify` 外应运行 `npm run test:e2e` 或记录人工验收理由。
- 所有外部输入在 IPC 边界用 zod 校验；主进程服务返回结构化错误。
- 生产渲染层不得静态引入 mock 数据；`npm run check:dist` 会扫描演示数据与敏感标记。
- 提交前请执行 `npm run verify`；CI 会对每个 PR 执行同样门禁与生产依赖审计。

## 许可证

[MIT](LICENSE) © 2026 Mail Agent Team
