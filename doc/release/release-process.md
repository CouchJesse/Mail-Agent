# Mail Agent 发布与签名流程

本文件记录从代码到 Windows 试用版/正式版的发布步骤。当前仓库已配置 CI、打包脚本和更新校验框架；代码签名证书、GitHub 推送与 Release 发布需要仓库维护者凭据。

## 1. 版本与变更

1. 更新 `package.json` 的 `version`（并同步 `package-lock.json`），使用严格递增的语义化版本，例如 `0.1.1`、`0.1.2-trial.1`。
2. 在同一提交更新 `CHANGELOG`/发布说明与需要随包交付的文档；文档源与交付副本必须一致。
3. 确认 `README.md`、`LICENSE`、`THIRD_PARTY_NOTICES.md`、`.env.example` 与 `.gitignore` 已包含在提交中；生产依赖变更后先运行 `npm run notices:generate` 更新第三方许可清单。不要把 `release/`、`release-win/`、真实测试证据、`.env*` 或本机凭据提交到仓库。

## 2. 本地/CI 门禁

```powershell
npm ci
npm run verify
npm run audit:prod
```

`npm run verify` 依次执行类型检查、Lint、测试、生产构建与 `check:dist` 安全扫描，并运行 `notices:check` 校验第三方许可清单与当前生产依赖一致。CI 在 `windows-latest` 上执行同样门禁（见 `.github/workflows/ci.yml`）。

## 3. 打包

```powershell
npm run dist:win
```

脚本会先执行完整门禁，再调用 electron-builder 生成 NSIS x64 安装包。产物命名由 `${version}` 生成（`electron-builder.yml`），不再写死日期。产物输出到 `release/`，该目录已被 `.gitignore` 忽略，不能 `git add` 进仓库。

交付前至少验证：

- 安装包 SHA-256 与 `SHA256SUMS.txt` 一致；
- 干净 Windows 用户环境下可安装、启动、退出、卸载；
- 生产构建中无演示数据、截图入口、源码/文档/环境文件；
- 安装包 `resources/THIRD_PARTY_NOTICES.md` 存在，设置页“查看第三方许可”可读取并显示清单；
- 核心收发、草稿、发送队列、附件状态、备份恢复等已交付能力的冒烟。

## 4. 代码签名（正式发布必需）

当前内测包未签名。正式对外发布前，由维护者持有代码签名证书/托管签名服务并配置 electron-builder 的签名环境变量，例如：

```powershell
$env:CSC_LINK = 'C:\secure\mail-agent-code-signing.pfx'   # 或托管签名配置
$env:CSC_KEY_PASSWORD = '<from secret manager>'
npm run release:win
```

发布流程中必须验证：

- `Get-AuthenticodeSignature` 对主程序与安装包返回有效签名，且证书主体为预期发布者；
- 应用内更新只接受签名有效且 SHA-256 匹配的资产；
- 若证书轮换，更新清单与发布说明记录新指纹。

未完成签名前只能以「内部试用/未签名」渠道分发，并明确告知 SmartScreen 可能提示未知发布者。

## 5. GitHub Release 与更新链

1. 创建与 `package.json` 版本一致的 Git tag（如 `v0.1.1`）并推送。
2. 在 `CouchJesse/Mail-Agent` 创建非草稿、非预发布（或与更新策略匹配）的 GitHub Release，上传安装包；Release 资产必须带 `sha256` digest。
3. 应用 `checkForUpdates()` 读取 `releases/latest`；下载只允许最近一次检查到的版本/URL/文件名与 SHA-256，打开前再次校验并弹出主进程确认。
4. 用旧版本安装包实际执行「检查更新 → 下载 → 打开」验证；如发布预发布版本，需要同步调整更新检查策略并补测试。

## 6. 当前阻塞与待办

- 代码签名证书与 GitHub 推送/Release 权限不在代码仓库内，需维护者提供后才能完成正式签名与发布。
- 具体功能缺口见 [2026-12-28 功能与开发审计报告](../development/dev_project-audit-report-20261228.md) 与修复记录。
