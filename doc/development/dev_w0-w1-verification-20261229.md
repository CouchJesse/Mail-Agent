# W0 本地工程准备与 W1 交付验证记录

- 记录日期：2026-12-29
- 验证基线：本地 `main` 的 `ac18709`（代码/测试基线 `0e1efbf`，W1 功能提交 `769aff2` 及之前）
- 规划依据：[后续功能实现与版本开发规划](dev_feature-development-plan-20261229.md)
- 验收对照：[PRD 第 13 章验收矩阵](dev_acceptance-matrix-20261229.md)

## 环境

- Windows x64
- Node.js `v24.24.0`
- npm `11.21.3`
- 工作区：`D:\Project\Mail Agent`
- 干净克隆：`D:\Project\Mail-Agent-verify`，由本地 `main` 以 `--no-hardlinks --single-branch` 克隆，HEAD 与工作区同为 `ac1870995896bf42af5f306850dfb2dba597b8b243fc4ddc302e7cd2b046bf1d`

## 工作区验证（提交前）

`npm run verify` 通过：

- TypeScript 类型检查通过。
- oxlint：0 errors / 114 warnings。
- Vitest：149 个测试文件，828 通过、1 跳过（829 项）。
- `check:version`：通过，版本源为 `0.1.1`。
- 生产渲染层、主进程、E2E 入口之外的生产构建与 `check:dist` 通过。
- `notices:check`：`THIRD_PARTY_NOTICES.md` 与生产依赖一致。

`npm run test:e2e` 通过：

1. 空状态引导与添加账号对话框。
2. 种子邮件列表与阅读。
3. 写信发送、草稿保存与重启恢复。

`npm run audit:prod`：0 vulnerabilities。

## 干净克隆验证（验证基线 `ac18709`）

1. `npm ci` 成功，安装 875 个包。
2. `npm run verify` 通过，结果与工作区一致：149 个测试文件，828 通过、1 跳过；Lint 0 errors / 114 warnings；类型检查、版本源检查、构建、`check:dist`、许可清单检查均通过。
3. `npm run test:e2e` 通过，三项真实模式 E2E 全部成功。克隆环境首次运行时 Electron 按需获取了本地运行时二进制；之后可复用缓存。
4. `npm run audit:prod`：0 vulnerabilities。
5. 验证后克隆工作树保持干净，未把构建产物、临时用户数据或测试证据提交到仓库。

## 本阶段覆盖边界

- W0-3 的 E2E 使用真实 Electron 主进程、真实 preload/IPC、真实 SQLite/DPAPI 与真实渲染界面；账号连接测试注入可控实现，邮件发送注入可控 SMTP 传输，背景同步/调度关闭，不进行真实网络投递。
- 可复现的失败证据路径为 `test-results/e2e/`，已被忽略。本阶段调试期间保留的失败截图/日志仅在本机，不入库。
- 本地假服务覆盖 Graph HTTP/授权假实现、SMTP/POP3、PREAUTH IMAP、可写回 CalDAV/CardDAV；EML/MBOX 使用保留域 `example.test`。它们不替代真实邮箱、真实 Microsoft 租户、真实 DAV 服务、真实模型或安装版验收。
- W1 的备份、清除、诊断和反馈已完成自动化与 IPC/UI 接线测试；W1 验收项在最终安装版上的复验仍列在验收矩阵的 W6 列。
- W0-5 外部准备保持未取得/阻塞状态，记录见规划文档。

## 未在本阶段执行

- 未推送远端、未创建 tag/Release、未签名、未构建本次 `0.1.1` 安装包；现存 `release/v0.1.0-trial` 为历史人工测试基线。
- 未执行真实邮箱、真实 Microsoft 365 OAuth、真实 CalDAV/CardDAV、真实模型质量、托盘/安装/卸载与性能验收。
- W1 规划建议版本 `0.2.0` 未在本次打包含义上升级；当前版本源为 `0.1.1`，升级应在发布打包时按 D2 执行并重新运行版本源与 E2E 门禁。
