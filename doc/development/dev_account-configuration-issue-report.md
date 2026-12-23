# 账号配置“测试连接失败”问题排查与修复报告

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
| 2026-12-23 | 记录账号配置测试连接失败的复现步骤、根因、修复方案与验证结果 | 开发项目团队 |

## 1. 问题现象与错误信息采集

### 1.1 触发操作步骤（修复前 v0.1.0 初次构建可复现）

1. 在 Windows 上安装并启动 Mail Agent v0.1.0 实测专用版。
2. 进入主界面，点击“添加账号”。
3. 选择“QQ邮箱”（或 163、Gmail 等任意 IMAP/SMTP 预设），输入邮箱地址与客户端授权码。
4. 点击“测试连接”。

### 1.2 界面错误提示

- 对话框底部显示：**“连接失败：未知错误，请检查配置后重试。”**
- “保存并收信”按钮保持禁用，账号配置无法继续完成。
- 界面未展示错误码、失败协议（IMAP/SMTP）或后端返回的原始原因。

### 1.3 实际错误码与后端返回

在 IPC 层复现 `accounts:test` 返回：

```json
{
  "ok": false,
  "code": "NOT_AVAILABLE",
  "message": "连通性测试不可用"
}
```

- 错误渠道：`accounts:test`（主进程 IPC）。
- 错误码：`NOT_AVAILABLE`。
- 错误消息：`连通性测试不可用`。
- 界面表现与后端不一致：前端 `runTest()` 将 `{ ok: false }` 响应直接转换成 `null`，最终归类为 `unknown`，吞掉了真实错误码与消息。

### 1.4 附带发现的配置类问题

1. **Outlook 预设加密方式错误**：`smtp.office365.com:587` 被配置为隐式 `SSL/TLS`，实际应为 `STARTTLS`，会导致 Outlook 预设发信测试失败。
2. **POP3 收信测试协议错误**：选择 POP3 时，“测试连接”仍固定调用 IMAP 探测。
3. **表单校验缺失**：邮箱格式错误、密码为空、服务器为空、端口非法时也会落入“未知错误”。
4. **邮箱地址未去空格**：测试连接时用户名未 `trim()`，粘贴带空格的邮箱地址会认证失败。
5. **保存提示不真实**：账号保存后提示“开始首次同步”，但当前实测版尚未接入自动同步；已改为如实提示。

## 2. 客户端版本与系统环境检查

| 检查项 | 实测结果 | 结论 |
|--------|----------|------|
| 操作系统 | Windows 11 专业版 10.0.26300，64 位（AMD64） | 满足 Windows 10 1809+ / Windows 11 x64 要求 |
| 客户端版本 | v0.1.0 实测专用版，Electron 45.8.2 | 版本匹配 |
| 系统代理 | `HTTP_PROXY` / `HTTPS_PROXY` 均为空 | 非代理配置干扰 |
| 本地数据目录 | `%APPDATA%\MailAgent` 可读写，数据库初始化正常 | 非数据库/权限导致启动失败 |
| 常见服务商网络 | QQ/163/Outlook 的 IMAP/SMTP 端口 TCP 均可达；Gmail 测试时 `imap.gmail.com:993` TCP 未连通、`smtp.gmail.com:465` 可达 | 非本机安全软件/防火墙拦截导致；Gmail 需结合网络出口进一步确认 |
| 故障发生阶段 | 无论服务器地址是否可达，均在进入网络探测前即返回 `NOT_AVAILABLE` | 排除防火墙/安全软件/网络为直接根因 |

> 网络连通性快照（2026-12-23）：`imap.qq.com:993`、`smtp.qq.com:465`、`imap.163.com:993`、`smtp.163.com:465`、`outlook.office365.com:993`、`smtp.office365.com:587`、`smtp.gmail.com:465` 均 TCP 可达；`imap.gmail.com:993` 当时不可达。该结果仅代表测试机当时网络环境。

## 3. 邮件服务器配置参数核对

| 服务商 | 收信 | 发信 | 认证说明 |
|--------|------|------|----------|
| QQ 邮箱 | `imap.qq.com:993` / SSL | `smtp.qq.com:465` / SSL | 需开启 IMAP/SMTP 并使用授权码 |
| 163 邮箱 | `imap.163.com:993` / SSL | `smtp.163.com:465` / SSL | 使用客户端授权码 |
| 126 邮箱 | `imap.126.com:993` / SSL | `smtp.126.com:465` / SSL | 使用客户端授权码 |
| Gmail | `imap.gmail.com:993` / SSL | `smtp.gmail.com:465` / SSL | 应用专用密码，需开启两步验证 |
| Outlook | `outlook.office365.com:993` / SSL | `smtp.office365.com:587` / **STARTTLS（本次修复）** | 邮箱密码或应用密码；OAuth 暂未接入 |
| 腾讯/网易/阿里企业邮 | 对应 IMAP 993 / SSL | 对应 SMTP 465 / SSL | 使用客户端授权码 |
| 其他邮箱（POP3 手动） | 如 `pop.example.com:995` / SSL | 如 `smtp.example.com:587` / STARTTLS | 当前 UI 仅支持 SSL/TLS 与 STARTTLS，禁止明文传输凭据 |

## 4. 防火墙、安全软件与网络排查

- 本机安全软件/Windows 防火墙未拦截测试应用的本地启动与 IPC；故障发生在客户端本地 IPC，不依赖外部网络。
- 邮件服务商端口出站连接：测试机可直接建立上述 TCP 连接；若企业网络受限，请放行 IMAP 993、SMTP 465/587（STARTTLS）及 POP3 995。
- 若实际网络存在 TLS 拦截或证书错误，修复后的错误提示会展示 `config_error` 及证书详情，便于定位。
- Gmail IMAP 993 不可达时，请检查出口网络、DNS 或代理策略，必要时切换网络测试；不影响本次本地缺陷的修复结论。

## 5. 根因分析

**直接根因（阻断性缺陷）**：

`src/main/desktopApp.ts` 的 `setupIpc()` 在调用 `registerHandlers(db, deps)` 时未注入 `connectivity` 依赖。`accounts:test` 处理器检测到 `deps.connectivity` 为空，直接返回 `NOT_AVAILABLE / 连通性测试不可用`。由于“保存并收信”按钮要求连通性测试通过（或仅收信部分通过），账号配置流程被完全阻断。

**放大因素**：

- `AddAccountDialog` 未处理 IPC 层 `{ ok: false, code, message }`，将其归为未知错误，用户看不到真实错误码，排障困难。
- `src/main/adapters/connectivity.ts` 缺少生产可用的 POP3 探针封装。
- Outlook 预设 SMTP 加密方式、POP3 测试协议与表单校验缺失，会在连通性注入修复后继续制造次生失败。

**非根因排除**：

- 不是版本不兼容或系统版本不满足要求；
- 不是防火墙/安全软件拦截或邮件服务器不可达；
- 不是账号授权码错误导致（故障在本地 IPC 层即返回，未发起网络握手）。

## 6. 修复方案

| 文件 | 修复内容 |
|------|----------|
| `src/main/desktopApp.ts` | `setupIpc()` 中使用 `createDefaultConnectivityTester()` 并向 `registerHandlers` 注入 `connectivity` |
| `src/main/connectivityFactory.ts` | 新增默认探测工厂：组装真实 `ImapFlow` / `nodemailer` / `Pop3Client` 探针，并支持测试注入覆盖 |
| `src/main/adapters/connectivity.ts` | 新增 `createPop3Probe`；POP3 同样拒绝未加密连接上的凭据传输 |
| `src/shared/providerPresets.ts` | Outlook SMTP `587` 改为 `starttls` |
| `src/renderer/lib/accountSetup.ts` | 新增 `validateAccountForm`、`formatIpcFailure`、`incomingTestProtocol`；连接错误显示错误类型与安全截断后的详情；测试用户名 `trim()` |
| `src/renderer/components/shared/AddAccountDialog.tsx` | 区分 IMAP/POP3 收信测试；透传 IPC 错误码与消息；测试前校验表单；连接失败展示具体分类与详情；修正保存成功提示 |
| `tests/unit/accountSetup.test.ts`、`connectivity.test.ts`、`accountConfigurationRegression.test.ts` | 新增回归测试：生产注入、原 `NOT_AVAILABLE` 复现、真实 IMAP 探测失败分类、Outlook 预设、POP3 协议映射、表单校验、错误透传 |

## 7. 验证结果

| 验证项 | 结果 |
|--------|------|
| 修复前故障复现 | `accounts:test` 无注入时返回 `NOT_AVAILABLE / 连通性测试不可用`（回归测试固化） |
| 修复后默认探测 | 注入 `createDefaultConnectivityTester()` 后 `accounts:test` 返回结构化结果（本地不可达端口返回 `config_error` 及连接详情） |
| 账号配置保存回归 | `accounts:save` 正常写入账号，凭据经 Vault 加密保存（既有用例通过） |
| 自动化测试 | 79 个测试文件，514 条通过，1 条跳过 |
| 类型检查 / Lint / 生产构建 | typecheck 通过；lint 0 errors / 94 warnings；生产构建与 `check:dist` 通过 |
| 发送/收信适配器回归 | `SmtpSender` 本地假 SMTP 投递、`ImapAdapter` 收信头与正文抓取、`Pop3Client` / `Pop3SyncService` 收信解析、`SyncService` 增量同步测试均通过 |
| 安装包 | 已重新构建 v0.1.0 实测专用版修复包，SHA256 见 `SHA256SUMS.txt` 与发布说明 |

### 7.1 修复后的用户复现/验证步骤

1. 关闭正在运行的旧版 Mail Agent，使用新安装包覆盖安装（或卸载后重新安装）。
2. 启动应用，点击“添加账号”，选择服务商预设或手动配置。
3. 填写测试邮箱与授权码（QQ/163/Gmail 使用授权码/应用专用密码；Outlook 使用邮箱密码）。
4. 点击“测试连接”：
   - 成功：显示“校验通过：收信与发信均正常”，可点击“保存并收信”完成账号保存。
   - 失败：显示具体失败原因、错误类型（如 `auth_failed` / `config_error` / `timeout` / `network_error`）及服务端详情；IPC 异常会显示错误码（如 `VALIDATION_ERROR`）。
5. 保存后可在设置与账号列表确认账号记录；凭据由系统凭据保护加密存储。

### 7.2 仍需说明的实测版边界

- 本次修复解决的是**配置账号时的连通性测试与保存阻断**。当前 v0.1.0 实测版主进程尚未接入自动收信同步与真实 SMTP 发件队列处理（属于交付说明中已列明的临时限制）；因此真实邮箱的“自动收信/实际发信”端到端验收需等待后续版本接入，本次以适配器/服务层测试验证收发协议实现。
- 真实邮箱认证测试需使用有效的测试账号与授权码；请勿使用生产账号或提交真实凭据。
