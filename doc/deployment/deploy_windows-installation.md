# Mail Agent Windows 实测版安装与部署说明

> 适用版本：**v0.1.0 实测专用版**　交付日期：**2026-12-25**（安装包时间戳 `20261225-1625`）　适用系统：**Windows 10 / 11 x64**

## 文档信息

- 状态：评审中
- 版本：2026.12.25
- 负责人：开发项目团队
- 创建日期：2026-12-23
- 最近更新：2026-12-25
- 评审人：未指定

## 变更记录

| 日期 | 变更内容 | 负责人 |
|------|----------|--------|
| 2026-12-23 | 创建初版 Windows 实测版安装部署说明 | 开发项目团队 |
| 2026-12-23 | 关联 GitHub 仓库 CouchJesse/Mail-Agent，补充更新检测、更新包下载与发布约定 | 开发项目团队 |
| 2026-12-25 | 内容变更（按规范回退为评审中）：安装包更新为 `Mail-Agent-Setup-0.1.0-trial-20261224-2159.exe`（160 MB）；补充 `.eml` 文件关联注册与卸载清理说明、双击唤起验证项；静默卸载参数修正为 `/currentuser /S`（缺少 `/currentuser` 时无人值守卸载不执行清理）；补充渲染层依赖下沉后的体积说明 | 开发项目团队 |
| 2026-12-25 | 安装包重建为 `Mail-Agent-Setup-0.1.0-trial-20261225-1144.exe`（167,800,746 字节，SHA256 `3CF02D9A…E2062`）；补充本次静默安装、启动冒烟与卸载实测结果；说明计数/同步修复后的行为（操作在下次同步回写服务器） | 开发项目团队 |
| 2026-12-25 | 安装包再次重建为 `Mail-Agent-Setup-0.1.0-trial-20261225-1359.exe`（167,802,976 字节，SHA256 `298A5DEC…B827`）；实测记录新增“产物内容校验”行；验收清单补充同步自动回写与日志排查位置；回写时机表述改为“操作后 1~2 秒自动回写” | 开发项目团队 |
| 2026-12-25 | 安装包重建为 `Mail-Agent-Setup-0.1.0-trial-20261225-1625.exe`（167,809,537 字节，SHA256 `607F6EE1…8D459`）；验收清单新增账号移除（邮箱二次确认/默认账号拒删）与账号数据管理（列表、导出 CSV、审计日志）验证项；实测记录更新为本次产物校验符号 | 开发项目团队 |

## 1. 安装包信息

- 文件名：`Mail-Agent-Setup-0.1.0-trial-20261225-1625.exe`（167,809,537 字节，约 160 MB）
- 校验值：SHA256 `607F6EE13FEACE78A2A607A90CC3453113858AA128C4348456BEB7743698D459`
- 架构：Windows x64；安装范围：当前用户（按用户安装，无需管理员权限）
- 安装包未代码签名，系统可能提示“未知发布者”；安装前请核对 `SHA256SUMS.txt`。
- 文件关联：安装时注册 `.eml`（ProgId `MailAgent.EML`，显示名「电子邮件文件（.eml）」，写入 `HKCU\Software\Classes`）；卸载时自动清理，仅在默认值仍指向本应用时移除，不影响用户原有默认程序。
- 体积构成：Electron 运行时约 150 MB；`app.asar` 约 57 MB，仅含主进程与 worker 运行时依赖，渲染层依赖已打包进 `out/renderer`，不再随 `node_modules` 复制。
- 应用通过 GitHub 仓库 `CouchJesse/Mail-Agent` 检查版本（设置 → 通用/关于 → 检查更新）；检测到新版本后可下载更新包并手动覆盖安装，不执行静默强制升级。
- 默认安装目录：`%LOCALAPPDATA%\Programs\Mail Agent`；默认快捷方式：`Mail Agent 实测版`；卸载程序：`Uninstall Mail Agent.exe`。

## 2. 图形界面安装

1. 双击安装包；如出现 SmartScreen 提示，核对来源与 SHA256 后选择“更多信息 → 仍要运行”。
2. 选择安装目录（可保持默认），按向导完成安装。
3. 安装完成后勾选运行或从桌面/开始菜单打开 **Mail Agent 实测版**。
4. 首次启动会创建本地数据库 `%APPDATA%\MailAgent`；若提示“本地数据服务初始化失败”，请检查目录写权限、磁盘空间与安全软件拦截。

## 3. 静默安装（测试/批量分发）

```powershell
# 静默安装到指定目录（/D= 必须位于参数末尾且路径不要加引号）
& ".\Mail-Agent-Setup-0.1.0-trial-20261225-1625.exe" /S /D=C:\Users\Public\MailAgentTrial

# 静默卸载（路径以实际安装目录为准；必须带 /currentuser，否则无人值守下不会执行清理）
& "C:\Users\Public\MailAgentTrial\Uninstall Mail Agent.exe" /currentuser /S
```

说明：静默安装参数遵循 NSIS 约定；如需卸载请先退出正在运行的 Mail Agent。

## 4. 启动验证清单

- 进程存在且窗口标题显示 **Mail Agent 实测版**，窗口可正常响应。
- 主界面正常显示“邮件 / Agent”导航、账号栏、邮件列表与阅读区，无空白页或错误弹窗。
- 状态栏显示 `Mail Agent v0.1.0 · 实测专用版 · 本地模式`。
- 设置 → 关于 可查看版本 `0.1.0`、Electron 运行环境与隐私说明。
- 本地数据目录 `%APPDATA%\MailAgent` 已创建数据库文件。
- 文件关联：双击任意 `.eml` 文件可唤起本应用并展示该邮件；应用已运行时第二个请求由现有窗口接收，不产生新窗口。
- 未读计数：在任一经同步的 IMAP 账号中打开一封未读邮件，左侧该目录与账号的未读数字应立即减 1；执行“同步邮件”后数字应与服务器未读统计一致。
- 同步回写：标记已读/星标后等待 1~2 秒（后台自动回写），再点“同步邮件”确认状态未被回退；若界面出现“账号 xxx 同步未完成”，检查 `%APPDATA%\MailAgent\logs\sync-YYYYMMDD.log` 中的 `[flush]` 记录。
- 账号移除：设置 → 账号与协议，点击某账号“移除”，输入该账号完整邮箱后确认按钮才可用；默认账号应提示“不允许删除”。删除后该账号的本地邮件与凭据应被清理，且不出现残留账号。
- 账号数据管理：设置 → 数据管理 → 账号数据管理，列表应显示账号统计；“导出 CSV”生成 `Mail-Agent-账号数据-YYYYMMDD.csv`；点击“审计日志”可看到上述删除/导出记录。
- 如需验证账号功能，请使用测试邮箱/授权码，避免使用生产账号。

## 4.1 本次重建包实测记录（2026-12-25）

| 步骤 | 命令/操作 | 结果 |
|------|-----------|------|
| 静默安装 | `Mail-Agent-Setup-0.1.0-trial-20261225-1625.exe /S /D=%TEMP%\MailAgentVerify20261225-1625` | 退出码 0；目录内含 `Mail Agent.exe`、`resources\app.asar`（60,393,452 字节）、`Uninstall Mail Agent.exe` |
| 启动冒烟 | 运行安装目录内 `Mail Agent.exe`，观察 10 秒 | 进程存活，窗口标题 `Mail Agent 实测版`，无崩溃与错误弹窗 |
| 产物内容校验 | 检索 `app.asar` 内符号 | 含 `AccountManagementService`、`account_audit_logs` 与 `accounts:delete / batchDelete / data / audit` 通道，确认本次功能已进入安装包 |
| 静默卸载 | `Uninstall Mail Agent.exe /S /currentuser` | 退出码 0；安装目录被完整移除；`%APPDATA%\MailAgent` 数据保留 |

## 5. 卸载与数据保留

- 图形卸载：Windows“设置 → 应用 → Mail Agent 实测版 → 卸载”，或运行安装目录中的卸载程序。
- 卸载仅移除程序文件与快捷方式，**保留** `%APPDATA%\MailAgent` 中的本地邮件数据与设置。
- 卸载同时清理 `.eml` 文件关联：删除 `HKCU\Software\Classes\.eml` 的默认值与 `OpenWithProgids` 登记、删除 `MailAgent.EML` 键，并在键为空时移除；仅当默认值仍指向本应用时才清理，用户原有默认程序不受影响。
- 彻底清除数据：退出应用后手动删除 `%APPDATA%\MailAgent`（不可恢复）；操作前建议确认无需要保留的数据。

## 6. 常见部署问题

| 问题 | 处理方式 |
|------|----------|
| 安装被安全软件拦截 | 确认安装包来自交付渠道且 SHA256 一致；将安装目录加入信任或临时放行后重试 |
| 启动后立即退出 | 检查是否弹出启动失败提示；确认 `%APPDATA%\MailAgent` 可写、磁盘未满，重试后仍失败请收集提示信息反馈 |
| 卸载后仍提示有进程占用 | 在任务管理器结束 `Mail Agent.exe` 及其子进程后重新卸载 |
| 双击 `.eml` 未唤起本应用 | 检查“设置 → 应用 → 默认应用 → 按文件类型指定默认应用”中 `.eml` 是否被其它程序占用；也可右键文件选择“打开方式 → Mail Agent 实测版” |
| 打开 `.eml` 提示错误 | 文件超过 50 MB 或内容损坏时应用会弹窗说明原因；请确认文件完整，或改用其它邮件客户端打开 |
| 企业网络无法连接邮箱/AI | 检查代理、防火墙与 TLS 策略；IMAP 993/SSL、SMTP 465/SSL 或 587/STARTTLS 需放行 |
| 多用户共用电脑 | 各 Windows 用户拥有独立 `%APPDATA%\MailAgent`；请勿在公共账户存放敏感数据 |
| 检查更新提示无法连接 GitHub | 检查 `api.github.com`（443/HTTPS）是否被代理、防火墙或安全软件拦截；确认网络可访问 `https://github.com/CouchJesse/Mail-Agent` |

## 7. GitHub 仓库与更新检测

- 项目仓库：`https://github.com/CouchJesse/Mail-Agent`（默认分支 `main`）。
- 更新检测链路：应用主进程请求 GitHub API 的 `/repos/CouchJesse/Mail-Agent/releases/latest`，读取最新 Release 的版本号、发布说明与 Windows 安装包资产；当仓库尚未发布 Release 时，回退读取 `main` 分支 `package.json` 的 `version` 字段。
- 更新拉取：检测到更高版本且 Release 包含 `.exe`/`.msi` 安装包时，在“设置 → 通用 → 更新”中下载到 `%APPDATA%\MailAgent\updates`；下载地址仅允许 GitHub 受控域名，若 Release 资产提供 `sha256` 摘要则校验通过后才落盘。
- 发布约定：后续版本按 `package.json` 的 `version` 打 tag（如 `v0.2.0`）并创建 GitHub Release，上传 Windows 安装包及可选的 `SHA256SUMS.txt`；应用通过仓库 Release 与 `main` 分支完成版本校验与内容同步。
- 本地 Git 远程：`origin` 指向 `https://github.com/CouchJesse/Mail-Agent.git`；全部文档位于 `doc/`，发布前保持与仓库文档同步。
