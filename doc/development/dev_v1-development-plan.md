# Mail Agent V1.0 开发计划

> **历史计划（已被取代）**：本文件记录 2026-12-22 至 2026-12-25 的 V1.0 任务拆解，保留作为历史任务库与实施模板。2026-12-29 起的活跃功能开发规划见 [Mail Agent 后续功能实现与版本开发规划（2026-12-29）](dev_feature-development-plan-20261229.md)；已完成范围与遗留项以 [审计修复与验证记录](dev_audit-remediation-log-20261228.md) 和当前源码为准。

## 文档信息

- 状态：已归档（历史任务库，不再作为当前完成状态依据）
- 版本：2026.12.25
- 负责人：待指定
- 创建日期：2026-12-22
- 最近更新：2026-12-25
- 评审人：未指定

## 变更记录

| 日期 | 变更内容 | 负责人 |
|------|----------|--------|
| 2026-12-22 | 初稿：按 PRD 与《技术方案》拆分 P1–P6 计划，展开 P1 的 10 个 TDD 任务 | 待指定 |
| 2026-12-22 | 依据已完成的 UI 原型 `proto/mail-agent-ui` 更新：确定渲染层技术栈与工程结构（React 19 / Vite 8 / Tailwind 4 / shadcn/ui / Electron 45）、新增 §0.1 UI 设计基线与差异处理、改写 P1 Task 1 与 Task 9、按原型 66 个界面/状态重排 P3 并回填 P4–P6 页面任务 | 待指定 |
| 2026-12-22 | P1 Task 1–10 全部完成并勾选：9 个单测文件 24 条用例通过、typecheck/lint/build 通过、Electron 壳 `--capture` 冒烟 8 张基准图 0 控制台错误；实施中对计划的四处修正：esbuild 升 `^0.28.0`（vite 8 peer 要求）、better-sqlite3 升 `^12.11.1`（Node 24 预编译）、依赖补齐原型已用的 `cn` 与 `shadcn`（`index.css` 引用 `shadcn/tailwind.css`）、tsconfig 移除 TS 7 已删除的 `baseUrl` 并加 `vite/client` 类型 | 待指定 |
| 2026-12-22 | 按计划 §0 执行规则将 §5 P2 展开为 Task 1–9 逐步骤任务（TDD、可注入适配器、新增迁移 0003：`outbox`/`pop3_uids`/`pending_ops`/`folders.last_uid`）；依赖修正：`@node-pop3/pop3` 在 npm 不存在，POP3 客户端改为基于 `node:net`/`node:tls` 自研并补本地假服务器集成测试 | 待指定 |
| 2026-12-22 | P2 Task 1–9 全部完成并勾选：22 个测试文件 92 条用例通过（1 条真实 IMAP 用例按 `MAIL_AGENT_IT=1` 门控跳过），typecheck/lint/build 通过（新增 `out/workers/parse.cjs` 产物）；补充迁移 0004 为 `pending_ops` 增加 `error_category`；新增 `doc/test/test_mailbox-compat-matrix.md`（真实服务商状态均为待实测）；差异记录：企业邮/Outlook 真实账号联调待人工测试环境验证，同步场景服务商持续限频的 10 分钟暂停计时器未单独实现（归入 `offline` 退避，列为后续增强） | 待指定 |
| 2026-12-22 | 按计划 §0 执行规则将 §6 P3 展开为 Task 1–12 逐步骤任务：新增 IPC 契约与主进程处理器（Task 1）、Zustand 状态分片、三栏虚拟列表与 DOMPurify 阅读区、TipTap 写信、搜索基础态、AddAccountDialog 对齐、托盘/快捷键、视觉与可访问性回归；明确 mock 开关 `VITE_USE_MOCK` 与未接入通道降级契约 | 待指定 |
| 2026-12-22 | P3 Task 1 完成：新增 `ipcContracts`、`createIpcHandlers/registerHandlers`（20 通道全部注册，ai/agent/search:semantic/oauthStart 返回 `NOT_AVAILABLE`）与渲染层 `ipc.ts` 客户端；15 条新单测通过；主进程动态初始化数据库，Electron 环境下 better-sqlite3 原生模块 ABI 150 与当前 Node 24 编译版本（137）不一致时降级为记录日志、不阻塞窗口启动（`--capture` 8 张 0 错误） | 待指定 |
| 2026-12-22 | P3 Task 2 完成：安装 P3 新增依赖（zustand、@tanstack/react-virtual、dompurify、TipTap 相关）；新增 `mailView` 过滤/排序纯函数与 `mailStore`/`uiStore`/`settingsStore` 分片；`App.tsx` 拆出 `AppShell`（`Ctrl+1/2` 切换、模式状态保持、`/screens` 按 mock 开关收敛）；9 条新单测通过 | 待指定 |
| 2026-12-22 | P3 Task 3 完成：`mailView` 新增三栏布局宽度夹取与序列化纯函数（1024×640 下限 200/300/420px 约束、非法值回退默认）；`MailPage` 接入 `react-resizable-panels` 三栏可拖动布局，宽度经 `settings:set` 持久化到 `app_settings` 的 `ui.mailLayout` 并在启动时恢复；`--capture` 支持 `MAILAGENT_CAPTURE_WIDTH/HEIGHT` 验证 1024×640 与 1440×900 均无横向溢出；7 条新单测通过 | 待指定 |
| 2026-12-22 | P3 Task 4 完成：新增白名单通道 `mail:listFolders`（返回可见文件夹及按消息计算的未读数/总数，按 inbox/sent/drafts/archive/trash/junk 角色排序）；`MailSidebar` 改接 `mailStore`（账号状态节点、同步进度、未读汇总、系统/自定义文件夹、标签与智能视图计数、无账号空状态与添加账号入口）；`loadMailbox` 合并账号/文件夹/邮件；新增 `.env.mock` 与 `desktop:capture` 改为 `vite build --mode mock` 构建以对照原型基准图；7 条侧栏选择器单测与 `mail:listFolders` IPC 测试通过 | 待指定 |
| 2026-12-22 | P3 Task 5 完成：`mailView` 新增分页合并去重、勾选集合与密度切换纯函数；`MailListPane` 接入 `@tanstack/react-virtual` 虚拟滚动、排序/密度（`settingsStore`）/多选批量操作（已读/星标/移动/删除经 `mail:applyAction`，mock 本地更新）与加载更多；`MailPage` 列表改读 `mailStore`，真实模式按当前文件夹/智能视图/标签与排序调用 `mail:listMessages` 分页加载；`loadMailbox` 实时模式仅加载账号与文件夹，邮件由列表按视图拉取；新增 3 条分页/勾选单测通过，`--capture` 列表无布局回归 | 待指定 |
| 2026-12-22 | P3 Task 6 完成：新增 `sanitize.ts`（DOMPurify 白名单清理、锚点 `rel` 补全、远程图片阻止占位与外链清单、引用块切分/折叠、附件 2MB 解析状态）与 9 条 jsdom 单测（新增开发依赖 `jsdom`）；`ReadingPane` 接入 `mail:getThread`、远程图片默认阻止并可加载图片、外链打开前确认完整 URL、历史引用折叠、引用内容折叠、附件状态徽标，AI 工具条在未配置时给出提示；`--capture` 8 张 0 控制台错误 | 待指定 |
| 2026-12-22 | P3 Task 7 完成：新增 `aiCards.ts`（置信度标签、采样标记、摘要过期判断）与 `settingsStore.aiStatus/refreshAiAvailability`（`ai:test` 返回 `NOT_AVAILABLE` 或桥不可用时降级为 `not-configured`/`unavailable`）；`SummaryCard` 与 `DraftPreviewCard` 在真实模式未配置 AI 时展示"未配置 AI 服务"降级卡片与设置入口，mock 模式保留原型数据用于视觉对照；6 条新单测通过，`--capture` 8 张 0 错误且摘要基准图无回归 | 待指定 |
| 2026-12-22 | P3 Task 8 完成：新增 `compose.ts`（25MB 附件上限、邮箱格式、定时晚于当前、`canSend` 组合判定、`send:queue` 请求构造、失败保留草稿、HTML 转纯文本）与 9 条单测；`ComposePage` 编辑器内核替换为 TipTap（StarterKit + Link + Placeholder）并映射工具栏命令，附件校验与总数展示、收件人校验、定时时间提示、真实模式提交 `send:queue` 且失败保留草稿并展示重试/改收件人入口，AI 草稿/润色在未配置时降级提示，发件人列表读取 `mailStore` 账号；`--capture` 8 张 0 错误，04-compose-ai 正常 | 待指定 |
| 2026-12-22 | P3 Task 9 完成：`mailView` 新增高亮切分、命中字段标签映射与搜索请求构造（账号/文件夹/标签/时间/附件/未读/星标），`SearchRequest`/IPC 校验/`SearchService` 同步支持这些筛选；`SearchPage` 真实模式调 `search:query`、mock 模式用原型数据，命中高亮与原因标签、筛选条、右侧预览经 `sanitizeMailHtml` 清理、无结果态；语义开关/服务端搜索/高级构造器在真实模式保留入口并提示后续版本提供；3 条新单测通过，`--capture` 05-search 无回归 | 待指定 |
| 2026-12-22 | P3 Task 10 完成：新增 `accountSetup.ts`（`ACCOUNT_PRESETS` 由 9 项 `PROVIDER_PRESETS` + Microsoft 365/CalDAV-CardDAV 共 11 项派生、`{user}` 地址占位展开、五类连接错误文案、`accounts:test`/`accounts:save` 请求构造）与 5 条单测；`AddAccountDialog` 预设/服务器端点/引导语/授权码文案对齐预设，真实模式测试连接走 `accounts:test` 并展示分类错误文案、保存走 `accounts:save` 并刷新账号、`accounts:oauthStart` 返回 `NOT_AVAILABLE` 时展示占位说明，mock 模式保留原型演示流程；`MailPage` 支持 `?dialog=add-account&preset=`；`--capture` 8 张 0 错误 | 待指定 |
| 2026-12-22 | P3 Task 11 完成：`windowOptions` 新增关闭到托盘决策、`shell.closeToTrayConfirmed` 持久化解析、`mailto:` 解析与写信 hash 构造、新邮件通知文案（10 条单测）；主进程接入 `Tray`（点击/菜单唤回与退出）、关闭到托盘首次确认并写入 `app_settings`、`second-instance`/启动参数 `mailto:` 唤起写信草稿、`Notification` 通知（新增白名单通道 `app:notify`）、`before-quit` 退出标记，`app.isPackaged` 时注册 `mailto:` 协议；渲染层 `AppShell` 增加 `Ctrl+N/Ctrl+F/Ctrl+R` 快捷键，`MailPage` 监听刷新事件，`ComposePage` 支持 `to/cc/bcc/subject/body` 草稿预填；`--capture` 8 张 0 错误 | 待指定 |
| 2026-12-22 | P3 Task 12 完成：`desktop:capture` 以 mock 模式生成 8 张 1440×900 基准图并逐张对照原型：03/07/08 字节级近似一致，01/02 差异来自列表改为按时间排序/真实筛选虚拟滚动（多出原型静态列表未显示的邮件）、04 差异来自附件总大小改为按实际附件计算（48 KB / 25 MB）、05 差异来自筛选条与真实数据派生；列表补 ArrowUp/ArrowDown 键盘移动与 focus-visible 焦点环、光标/选中状态语义；新增 capture 缩放环境变量并验证 200% 缩放下主界面（窄视口最小栏宽自适应）与写信页无横向溢出；全量回归通过：30 个测试文件 172 通过 1 跳过、typecheck/lint/build 通过 | 待指定 |
| 2026-12-22 | 展开 P4（AI 基础）为 Task 1–13 逐步骤任务：明确 AIGateway/thinkingProfiles/Redaction/配置 CRUD/用量/附件提取/摘要/起草/AI 标签/语义搜索/隐私留痕/Settings AI 面板/搜索语义态的前置约定、新增文件、TDD 测试与提交顺序；同时记录 `better-sqlite3` 升级至 13.2.0 并以 Node-API 重建适配 Electron 45 | 待指定 |
| 2026-12-22 | P4 Task 1 完成：`gateway.ts` 原生 fetch SSE 实现（text/reasoning/tool_call_delta 增量、usage 提取与字符估算、429/5xx/超时 1s/3s 退避并尊重 Retry-After、AbortSignal、JSON 模式非法重试 1 次、400 思考参数降级）；`gateway.test.ts` 12 条与 `aiSse.test.ts` 1 条通过 | 待指定 |
| 2026-12-22 | P4 Task 2 完成：`thinkingProfiles.ts` 实现 openai/qwen/deepseek/generic profile、shallow/medium/deep 预算 512/2048/8192、请求>路由>全局解析、`supports_thinking=no` 降级、reasoning 增量提取、探测与模型名建议；`thinkingProfiles.test.ts` 10 条通过 | 待指定 |
| 2026-12-22 | P4 Task 3 完成：`redaction.ts` 实现默认四类规则（手机号/身份证/银行卡/邮箱）、同值复用递增占位、`restore` 与未还原占位报告、`mergeRules` 非法正则按字面量回退；`redaction.test.ts` 6 条通过 | 待指定 |
| 2026-12-22 | P4 Task 4 完成：新增迁移 `0005_p4_ai`（`ai_providers`/`task_routes`/`ai_usage`/`attachment_texts`/`attachment_texts_fts`/`ai_jobs`/`ai_correction_samples`）、`src/shared/aiContracts.ts` 与 `providerService.ts`（配置 CRUD、Vault 存 Key 与 `keyLast4` 脱敏、默认配置保护、删除时路由回退、连通性测试 401/403/404/429/400/402/5xx/网络/超时分类、`/models` 404/405 回退最小对话、思考探测写回 `supports_thinking/last_test_result`、四类任务路由与 `resolveChatTarget` 优先级、AI 设置读写）；新增 IPC 通道 `ai:providers:list|save|delete|test|models`、`ai:routes:get|set`、`ai:settings:get|set` 并将 `ai:test` 接真实配置；`aiProviderService.test.ts` 13 条通过；因新增嵌套命名空间通道，IPC 名称白名单校验更新为允许 `ai:providers:list` 形态（仍禁止通配） | 待指定 |
| 2026-12-22 | P4 Task 5 完成：`usageService.ts` 实现 `record`/`recordGatewayUsage`/`estimateCost`/`getUsageSummary(today|7d|month)`/`exportUsageCsv`/`prune`（12 个月 + 最大行数边界）；`gateway.ts` 增加 `onUsage` 挂钩与 `usageMeta`，成功/失败/取消均记录用量（失败与取消 token 为 0、费用为空）；`ProviderService` 注入 `UsageService` 共享带用量挂钩的网关；`ai:usage` 接入真实汇总并新增 `ai:usage:export` 返回 CSV 文本；`aiUsage.test.ts` 6 条通过 | 待指定 |
| 2026-12-22 | P4 Task 6 完成：安装 `pdf-parse@2.4.5`/`mammoth@1.13.1`/`xlsx@0.18.5`；`attachmentExtract.ts` 实现附件类型识别与 TXT/MD/CSV/HTML/PDF/DOCX/XLSX 文本提取（注入式解析器，默认懒加载三库）、单附件 2MB 截断、单封 10MB 累计上限、图片/可执行/压缩包/无文本/加密/解析失败原因分类、`attachment_texts` 落库与 `attachment_texts_fts` 同步、`messages.content_hash/ai_version/ai_summary_stale` 联动、`attachment_analysis` 关闭清理文本并置 `skipped`；新增 `src/main/workers/extract/extractWorker.ts` 并由 build-main 产出 `out/workers/extract.cjs`；`ai:settings:set` 切换 `attachmentAnalysis` 时联动清理；`attachmentExtract.test.ts` 9 条通过 | 待指定 |
| 2026-12-22 | P4 Task 7 完成：`summaryService.ts` 实现单封（8k 截断保留首尾/问题句、附件单 2k/总 8k、JSON 校验重试 1 次、脱敏还原、哈希缓存与 `message_ai_meta` 落库）、会话（默认最近 20 封 + 更早一句话摘要、超 10 封仅最近 5 封、引用编号校验、会话哈希缓存失效）、批量（10 封分组并发 2、上限 50 封、部分失败清单与主题合并）；`MailWriteService.upsertMessage` 正文哈希变化时标 `ai_summary_stale=1`；`summaryService.test.ts` 8 条通过 | 待指定 |
| 2026-12-22 | P4 Task 8 完成：`draftService.ts` 实现 `generateReply`（最近 10 封上下文与单封 2k 截断、语言跟随来信、`Re:` 主题去重、主题前缀清理、占位符规则、5 语气 × 3 长度提示、超上限 30% 提示不阻断、回复收件人计算、只返回预览不写库不发送）、`writeFromScratch`（简略描述校验、JSON 主题 ≤100 字、落款规则、不提取未确认收件人）、`rewriteSelection`（7 类改写/翻译动作、单次 10k 字符上限、引用块默认跳过或保留原样并按需提示、脱敏还原、失败抛错不改动原文），统一遵循 `draft_polish` 路由思考设置并标记 `containsAi`；`draftService.test.ts` 10 条通过 | 待指定 |
| 2026-12-22 | P4 Task 9 完成：新增迁移 `0006_ai_label_review` 为 `message_ai_meta` 增加 `needs_review`/`suggested_category`/`suggested_importance`/`label_source`；`labelService.ts` 实现 `ai_jobs` 持久化队列（每批 20 封、同批逐封调用 `summary_label` 路由、失败暂停不丢）、`scanAndEnqueue`、`stop_processing` 跳过与 `ai.autoLabelOnStopProcessing` 覆盖、正文 1500 字截断、JSON 枚举/重要度/置信度 0–1/依据校验与重试 1 次、置信度 <0.6 置 `needs_review` 不写正式标签、AI/兜底标签仅替换自身来源关联不覆盖用户/规则标签、修正样例脱敏后最多保留 20 条进入少样本并支持关闭与清空、关闭自动标签后不再入队且队列暂停可恢复、AI 不可用/失败降级关键词表 `fallback`（置信度为空）、高重要度写入 `messages.importance` 进入重要视图；`aiLabel.test.ts` 9 条通过 | 待指定 |
| 2026-12-22 | P4 Task 10 完成：新增迁移 `0007_search_entities`（`message_entities`/`entity_aliases`）；`semanticSearch.ts` 实现自然语言意图解析（`agent_chat` 路由低温度 JSON、当前时间与时区注入、查询脱敏/还原、重试 1 次后非法回退、未知动作/筛选/字段记入 `ignored`）、查询 <4 字走关键词、无配置/失败/6 秒超时回退关键词并给出提示、混合检索合并 `messages_fts`/`attachment_texts_fts`/LIKE 字段/`message_entities`/结构化条件与别名解析、`unreplied`/`has_deadline` 动作过滤、字段权重（主题/附件名 > 附件文本/AI 摘要 > 正文）+ 时间衰减 + 星标/重要度加分与命中原因、候选上限 200/展示 50、10 分钟 `sha256(query+scope+data_version)` 解析缓存与数据版本失效、可选重排仅调整现有候选顺序；`search:semantic` 与 `search:query mode=semantic` 接入真实实现；`SearchService` 扩展命中字段类型与 `mailView` 原因标签；`semanticSearch.test.ts` 11 条与更新后的 `ipcHandlers.test.ts` 13 条通过 | 待指定 |
| 2026-12-22 | P4 Task 11 完成：新增 `src/shared/aiPrivacy.ts`（说明版本 `2026.12.22`、四部分说明、出站地址范围、脱敏示例、日志/诊断包/备份不含正文与明文 API Key 声明、`isAiPrivacyAccepted`）；`ProviderService` 增加 `privacyAccepted` 设置留痕（`ai.privacyAcceptedAt` + `ai.privacyNoticeVersion`）、关闭脱敏必须 `confirmRedactionOff=true` 并写 `ai.redactionDisabledAt`；`ai:providers:save` 首次保存前校验当前版本隐私确认，`ai:settings:set` 传入确认参数并联动附件分析清理；`AiPrivacyDialog` 改为按共享说明渲染并接入真实 IPC 确认，设置页隐私区读取/写入 AI 设置并提供关闭脱敏二次确认弹窗；`aiPrivacy.test.ts` 6 条、更新后的 `aiProviderService.test.ts` 13 条通过 | 待指定 |
| 2026-12-22 | P4 Task 12 完成：新增 `src/renderer/lib/aiSettings.ts`（配置表单校验/保存输入构造、Key 后四位掩码、被路由引用删除提示、模型获取失败保留手动输入、路由思考跟随默认与覆盖恢复、DTO/用量映射与汇总格式化、隐私确认与脱敏关闭确认流程）；`AiSettingsPanel` 真实模式接入 `ai:providers:list|save|delete|test|models`、`ai:routes:get|set`、`ai:settings:get|set`、`ai:usage`/`ai:usage:export`，支持配置列表/编辑表单/测试连接/模型获取失败手动输入/思考能力与全局思考/四类任务路由及跟随默认/用量图表与 CSV 导出/脱敏二次确认与附件分析开关，mock 模式保留原型数据；`aiSettingsView.test.ts` 9 条通过，typecheck/lint/build 通过，`--capture` 8 张 0 错误且 `07-settings-ai.png` 对照原型无回归 | 待指定 |
| 2026-12-22 | P5 Task 11 完成：新增 `aggregationView.ts`（默认近 7/30 天范围、日期范围解析与校验、时间线/发件人/事件/洞察 DTO 映射、公共邮箱域名判定、事件树默认首开与切换、聚合 Markdown 与文件名、报告类型标签/过滤/状态/告警文案、报告详情章节与引用状态（可回溯/已删除/内容更新过期）、`/reports/:id` 缺失回退）；`AggregationPage` 保留 mock 原型并新增 `AggregationPageLive` 接入 `aggregate:query`/`aggregate:export`/`aggregate:topic:*`/`insights:action`/`reports:generate`：四维页签、日/周/月分组、统计范围弹窗（账号多选/起止日期/分组/报告类型/预计范围与 >5000 警告）、发件人域名聚合与排序、事件改名/新建/合并/删除/移入移出/生成事件报告、报告预览与复制/导出/打开完整报告、空数据与错误提示；`ReportsPage` 保留 mock 原型并新增 `ReportsPageLive` 接入 `reports:list/get/generate/delete/export`：类型过滤、快速生成日报/周报、`/reports/:id` 打开与缺失回退提示、固定章节与引用点击定位邮件、引用已删除/过期告警、侧栏引用与洞察采纳动作、重新生成/复制/导出/删除；`aggregationView.test.ts` 8 条通过，typecheck/build 通过，`--capture` 8 张 0 错误且 `06-aggregation.png` 无回归 | 待指定 |
| 2026-12-22 | P5 Task 7 完成（含统一 IPC 接入 `feat(ipc): wire agent insights aggregation and reports services`）：新增 `agentView.ts`（会话分组/标题 20 字截断/范围中文标签/文件夹估算与 >5000 警告/事件流 reducer/URL 初始态与引用 ID 解析/动作与洞察状态映射/会话 Markdown 导出）与 `agentStore.ts`（会话 CRUD、事件订阅、发送/停止/确认/重试、洞察动作、引用卡片缓存、后台会话完成红点、产物列表）；`AgentPage` 保留 mock 原型并新增 `AgentPageLive` 接入 `agent:*`/`insights:*`/`reports:list` 与 `agent:event`：会话新建/搜索/重命名/置顶/删除/导出/清空、范围标签与 `ContextScopeDialog` 真实保存（账号多选/时间预设与自定义/文件夹/标签/包含垃圾箱/仅选中/大范围与预计数量/实时标签）、用户引用卡片、思考与工具折叠、阶段流式输出、动作确认卡片（预览/账号/风险/过期/确认取消/失败重试）、洞察卡片（优先级/置信度/引用/创建待办/据此起草/规则草稿/忽略/有用/无用）、思考开关与深度、停止/错误重试/中断重生成、右侧引用/动作/产物面板与用量卡片，未配置 AI 时历史可看且输入禁用并可跳设置；IPC 主进程装配 Query/MailOps/AgentAction/ToolRegistry/AgentRuntime/Insight/Aggregation/Report 服务并启动 `recoverInterrupted`，preload 仅暴露 `agent:event` 事件订阅；`agentView.test.ts` 8 条、`agentIpc.test.ts` 4 条通过，typecheck/build 通过，`--capture` 8 张 0 错误且 `03-agent.png` 无回归 | 待指定 |
| 2026-12-22 | P4 Task 13 完成：新增 `src/renderer/lib/searchView.ts`（意图标签时间/人物/主题/附件/动作/筛选/关键词、解析详情行、语义/关键词排序说明、fallback 提示与降级状态映射、`?semantic=1` 初始态规则）；`SearchPage` 真实模式解除语义开关禁用并按语义态调用 `search:query`（`mode=semantic`）并在 IPC 失败时回退关键词请求，展示意图解析折叠区、实体/过滤标签、缓存命中、排序说明与后端命中原因，解析不可用时标题显示「语义解析不可用，已展示关键词结果」并保留关键词结果，无 AI 配置/超时/空结果/空意图按状态映射展示，mock 模式保留原型语义态；`searchView.test.ts` 9 条通过，typecheck/build 通过，`--capture` 8 张 0 错误且 `05-search.png` 对照原型无回归 | 待指定 |
| 2026-12-22 | 按计划 §0 执行规则将 §8 P5 展开为 Task 1–12 逐步骤任务：新增迁移 `0008_p5_agent`（`v_agent_*` 视图与 `agent_sessions`/`agent_messages`/`agent_actions`/`insights`/`reports`/`topics`/`topic_messages`/`todos`/`tool_audit_log`）；新增 `QueryService`/`ScopeGuard`/`ToolRegistry`/`AgentRuntime`/`CitationValidator`/`InsightService`/`AggregationService`/`ReportService` 与 IPC 通道；前端按原型接入 AgentPage、ContextScopeDialog、AggregationPage、ReportsPage 与双主界面状态保持 | 待指定 |
| 2026-12-22 | P5 Task 1 完成：新增迁移 `0008_p5_agent`（`v_agent_message_card`/`v_agent_thread`/`v_agent_sender_stats`/`v_agent_topic`/`v_agent_todo`/`v_agent_report`/`v_agent_attachment` 七视图与 Agent/聚合/报告九表）与 `src/shared/agentContracts.ts`；实现 `QueryService`（卡片字段白名单拒绝 `bodyHtml`/未知字段、游标分页、读邮件单封截断与总预算、附件文本截取、会话方向与未回复判定、关键词/语义检索注入、时间分桶与发件人/域名聚合、实体概览、资源分页、3 秒超时注入）；`queryService.test.ts` 10 条通过、typecheck 通过 | 待指定 |
| 2026-12-22 | P5 Task 2 完成：`ScopeGuard` 已随 Task 1 落地，本任务补齐 `scopeGuard.test.ts` 6 条验证：默认近 30 天全部账号且排除垃圾邮件/已删除、账号/文件夹/时间/标签/会话/选中邮件 SQL 下推、`includeJunkTrash`、5000 封大范围阈值、`OUT_OF_SCOPE`/`NOT_FOUND` 结构化越权与稳定范围指纹/中文标签；typecheck 通过 | 待指定 |
| 2026-12-22 | P5 Task 3 完成：`ToolRegistry` 注册 18 个工具（12 个只读 + 6 个写提案工具），含 JSON Schema 校验、禁用工具名 `send_email`/`delete_permanently` 等直接拒绝并提示仅用户手动完成；所有含邮件/附件 ID 的工具强制 ScopeGuard 范围校验且越权不泄露内容；写工具只返回 `proposal_required` 不改库；草稿/报告/摘要服务可选注入且未启用返回 `NOT_AVAILABLE`；每次调用写入 `tool_audit_log` 仅保存参数哈希与数量；`toolRegistry.test.ts` 10 条通过、typecheck 通过 | 待指定 |
| 2026-12-22 | P5 Task 4 完成：新增 `MailOpsService`（Label 新建/关联/移除、移动/标记走 `PendingOpsService` 写本地并排队同步、移到已删除按账号 trash 文件夹、创建本地待办）与 `AgentActionService`（允许 6 类写动作、禁用/未知动作拒绝、200 封上限、范围校验、前 5 封预览/账号/风险提示、10 分钟过期；`proposed→confirmed→executed/partial_failed/failed` 与 `cancelled/expired` 状态机，`retryFailed` 仅重试失败目标并合并结果）；`agentActionService.test.ts` 7 条通过、typecheck 通过 | 待指定 |
| 2026-12-22 | P5 Task 10 完成（`reports:*` IPC 随 Task 7/9/10 统一接入）：`ReportService` 实现日报/周报/事件报告固定章节与两步生成（大纲 JSON 校验失败由网关重试 1 次并保留回退告警；逐节流式输出并回调进度）；范围空返回 `NO_SOURCE`，少于 3 封标记 `LOW_SOURCE_WARNING`，超 120 封截断并提示，输入估算超 60k 抛 `INPUT_TOO_LARGE`，未配置 AI 抛 `NO_AI_CONFIG`；章节正文经引用校验剔除非法编号、空/无依据章节写“邮件中未找到相关依据”，每行保存引用与正文；`建议与洞察` 章节调用 `InsightService` 并保存 `insight_ids_json`；模型章节失败/中断保留已完成章节，其余补提示并置 `status='partial'`；报告写入 500 份上限、列表分页/类型过滤、导出 `日报/周报/事件报告_YYYYMMDD.md`、引用快照 `contentHash` 变化标 `citationsStale`、邮件缺失保留文本并标 `missing`；`reportService.test.ts` 7 条通过、typecheck 通过 | 待指定 |
| 2026-12-22 | P5 Task 9 完成（IPC 随 Task 7/9/10 统一接入）：`AggregationService` 实现时间/发件人/事件/洞察四维查询；时间分桶复用日/周/月边界并带主题、统计摘要与引用，超 2000 封截断提示，空范围提示；事件聚类按线程聚合、主题核心词 Jaccard/共有参与人/14 天窗口连通分量，保留用户改名/移入/移出/合并/删除及 `topic_thread_exclusions` 排除，再次聚合不覆盖且删除后会话不自动回流；支持创建事件标题 1–50 字校验、移入移出、合并、删除；模型命名与时间摘要经 `aggregate_report` 路由与引用校验，失败/未配置降级并标注；`exportMarkdown` 输出聚合 Markdown 与 `聚合_YYYYMMDD.md` 文件名；`aggregationService.test.ts` 8 条通过、typecheck 通过 | 待指定 |
| 2026-12-22 | P5 Task 8 完成（IPC 随 Task 7/9/10 统一接入）：新增迁移 `0009_p5_feedback_topics`（`insight_feedback_samples` 与 `topic_thread_exclusions`）并扩展引用快照 `contentHash` 与报告 `warnings` 字段；`InsightService` 实现规则洞察（未回复会话、7 天内截止事项、超 14 天未联系发件人、金额/承诺关键词）、模型补充洞察（`gateway.chatJson` 校验重试 1 次、仅保留范围内有效引用、失败/未配置降级并标注）、同目标去重与无邮件提示；采纳动作 `ignore`/`useful`/`useless`（写样例表）、`rule_draft`（预填不启用）、`create_todo`（提案与确认执行）、`draft`（预览）；`insightService.test.ts` 7 条通过、typecheck 通过 | 待指定 |
| 2026-12-22 | P5 Task 6 完成：`CitationValidator` 覆盖来源递归收集（排除附件对象虚假来源、同 ID 合并补全信息不重复编号）、首次出现稳定编号、`[1]`/`【1】`/`［1］`/`[ 1 ]`/`[1，2]` 归一化、非法编号剔除并记录 `removed`、仅含非法引用段落改写为“未找到相关依据。”、普通无标记对话不改写、重复校验幂等，以及 `formatCitationList`/`stripInvalidCitations`/`validateStructuredText`/`mergeCitationRegistries`；`citationValidator.test.ts` 7 条通过、typecheck 通过 | 待指定 |
| 2026-12-22 | P5 Task 5 完成：`AgentRuntime` 实现会话创建/20 字标题/历史与选中邮件带入、系统提示（日期/数据截至/数据版本/范围标签/工具/引用/隐私/写确认规则）、`resolveChatTarget({taskType:'agent_chat'})`、流式思考与文本增量、工具多轮（默认 8 轮/20 次上限与阶段总结）、写工具确认卡片暂停等待 `confirmAction` 并继续对话、上下文 60k 字符裁剪、停止生成保留部分内容置 `interrupted`、`recoverInterrupted`、错误降级（无 AI 配置明确报错不伪造）；`CitationValidator` 基础实现接入最终文本；`agentRuntime.test.ts` 11 条与 `agentTasks.test.ts` 2 条通过、typecheck 通过 | 待指定 |
| 2026-12-23 | P6 Task 3 完成：新增迁移 `0011_p6_contacts`（`contacts`/`contact_groups`/`contact_group_members` 与默认分组）；实现 `ContactsService`（联系人/分组 CRUD、校验、分组单层、删除分组保留联系人、按邮箱统计往来邮件、vCard/CSV 解析与 UTF-8/GBK 自动识别、预览前 20 条/重复/无效统计、10000 条上限、跳过/合并/新增导入策略与失败 CSV 导出、vCard/CSV 导出默认文件名）；新增联系人与分组 IPC 通道及 zod 校验；新增 `contactsView` 与 `ContactsPageLive`（三栏工作台、搜索、分组重命名/删除、表单抽屉、导入向导 `?dialog=import`、导出、快捷动作）；`contactsService.test.ts` 6 条、`contactsImport/vcardCsv` 内测、`contactsIpc.test.ts` 2 条、`contactsView.test.ts` 3 条通过；typecheck/build 通过，`desktop:capture` 8 张 0 错误 | 待指定 |
| 2026-12-23 | P6 Task 4 完成：新增迁移 `0012_p6_calendar`（`calendars`/`calendar_events` 与默认「我的日历」）；实现 `RRule` 纯函数（日/周/月/年、间隔、COUNT/UNTIL、BYDAY 解析、窗口展开、月末与闰日夹取且不落库实例）与 `CalendarService`（多日历 CRUD/颜色/删除迁移、日程标题与时间/提醒校验、窗口展开查询、ICS 解析支持 TZID/全天/组织者参与人/提醒/UID/SEQUENCE/METHOD、REQUEST 加入与同 UID 按 SEQUENCE 更新、CANCEL 取消提示移除、提醒到期查询）；新增 `calendar:*` IPC 通道与 zod 校验；新增 `calendarView` 与 `CalendarPageLive`（月/周/日视图、今天/前后导航、新建/编辑弹窗与 `?dialog=event`、冲突提示、ICS 邀请确认与取消提示、多日历新建/删除，mock 保留原型）；`rrule`/`calendarService`/`calendarIpc`/`calendarView` 共 14 条通过；typecheck/build 通过，`desktop:capture` 8 张 0 错误 | 待指定 |
| 2026-12-22 | P6 Task 2 完成：新增规则 IPC 通道（`rules:list/save/delete/reorder/previewRun/runExisting/runCancel/hits/clearHits/clearSamples`）与 zod 校验、preload/主进程 `rules:event` 进度事件与取消控制；实现 `rulesView` 表单/摘要/时间/进度纯函数与 `RulesManagerLive`（列表排序、启停、条件/动作编辑、AI 设置与阈值、命中记录抽屉、现有邮件预览/运行/取消）；mock 分支保留原型视觉；`rulesView.test.ts` 3 条、`rulesIpc.test.ts` 3 条、`ipcHandlers.test.ts` 13 条通过，typecheck/build 通过，`desktop:capture` 8 张 0 错误 | 待指定 |
| 2026-12-22 | P6 Task 1 完成：新增迁移 `0010_p6_rules`（`rules`/`rule_hits` 及唯一索引）与 `p6Contracts` 规则类型；实现 `RuleEngine` 纯函数（字段/操作符、全部/任一、账号范围、名称/数量/互斥条件校验）与 `RuleService`（CRUD、排序、启停、动作执行复用 `MailOpsService`、失败动作跳过、`stop_processing`/AI 跳过策略、命中记录 1000 条/90 天清理、`previewExisting`、`runExisting` 分批/进度/取消且同规则同邮件不重复命中）；`ruleEngine.test.ts` 8 条通过、typecheck 通过 | 待指定 |
| 2026-12-22 | P6 展开：将 §9 的 12 条清单展开为 Task 1–12 逐步骤任务（TDD 先失败测试→最小实现→验证→提交），新增迁移规划 `0010_p6_rules`、`0011_p6_contacts`、`0012_p6_calendar`、`0014_p6_saved_searches`、`0015_p6_feedback`；明确规则引擎/命中记录、通讯录 vCard/CSV、日历 RRULE/ICS、待办与 AI 提取、EML/MBOX 流式迁移、高级与服务端搜索、备份恢复/数据清除、设置其余分组、反馈日志诊断、开源整理与发布自查 | 待指定 |
| 2026-12-22 | P5 Task 12 完成：`uiStore` 槽位保存邮件选中/滚动/多选与 Agent 会话/滚动/草稿，`AppShell` 对 `/mail`、`/agent` 双主界面同时挂载并保持状态，`TopBar` 在 mock 保持原型红点、真实模式按未读完成会话显示完成红点并切换清除；`MailListPane` 支持恢复/记录列表滚动与勾选工具栏“问 Agent”（≤20 封，超限禁用并提示），`ReadingPane` 单封带入与 `MailPage` 多选带入引用路由，`AgentPage`/`AgentPageLive` 读取 `cite/cites` 展示引用卡片并对无效/已删除引用降级不可打开，`agentStore` 同步草稿、会话与后台完成红点；`agentTasks.test.ts` 扩展为 19 条（15 个办公任务脚本 + 越权/大范围/未配置 AI 降级/中断后重生成）；全量验证 `npm test` 407 通过 1 跳过、typecheck/lint/build 通过、`desktop:capture` 8 张 0 错误且 `03-agent.png`/`06-aggregation.png` 无回归 | 待指定 |
| 2026-12-24 | 回填邮件操作与删除闭环实现：新增目录树/邮件列表/列表空白区三类右键菜单与列表快捷键；删除改为二次确认 + 8 秒撤销，已删除目录内删除转永久删除，`Shift+Delete` 在非回收站降级为普通删除；阅读区删除接入真实链路；新增 `mail:label`、`mail:print` 通道与 `webContents.print` 打印；标签视图、智能视图与 `mail:listMessages` 排除回收站邮件；`Dialog`/`Sheet` 关闭改为即时卸载以修复遮罩残留；同步更新 `product_prd.md`、`tech_architecture.md`、新增 `tech_ipc-contracts.md` 与 `test_mail-actions-cases.md`；验证 typecheck、560 条单测通过（1 跳过）、lint 与 build 通过 | 待指定 |
| 2026-12-25 | 回填 .eml 文件关联与外部打开实现：安装包注册 `.eml`（ProgId `MailAgent.EML`，卸载清理无残留）；主进程解析启动参数、单实例转发与失败提示；新增 `eml:open` 推送与 `eml:current` 兜底拉取通道及只读预览对话框；渲染层依赖下沉 `devDependencies`，asar 条目 18,596 → 4,048；同步更新 `product_prd.md`、`tech_architecture.md`、`tech_ipc-contracts.md`、`test_mail-actions-cases.md`、`deploy_windows-installation.md`；验证 typecheck、565 条单测通过（1 跳过）、lint、构建与安装→双击→卸载全流程 | 待指定 |

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.


**Goal:** 按 PRD P0 范围交付 Windows 桌面邮件客户端 Mail Agent V1.0（传统收发 + AI Agent 双主界面），通过 M1–M4 四个里程碑的出口标准。

**Architecture:** Electron 主进程承载全部业务服务与状态机，渲染进程经 preload 白名单 IPC 调用；MIME 解析、索引、附件文本提取放入 worker；本地 SQLite（WAL + FTS5）为唯一数据源；AI 出站统一经 AIGateway（脱敏、重试、用量）；Agent 只通过 QueryService 读、通过"MailOpsService + 动作确认"写。渲染层直接以已完成的 UI 原型 `proto/mail-agent-ui` 为界面与交互基线，提升为正式工程 `src/renderer/`。

**Tech Stack:** 渲染层以 UI 原型为准：Electron 45、Vite 8、TypeScript 7、React 19、Tailwind CSS 4、shadcn/ui（radix-ui）、lucide-react、react-router-dom（HashRouter）、react-resizable-panels、recharts、sonner、cmdk、Geist 字体、oxlint；主进程与数据层：Node 24、TypeScript、better-sqlite3（WAL + FTS5 trigram）、imapflow、nodemailer、mailparser、@node-pop3/pop3、@azure/msal-node、tsdav、ical.js、vcf、openai、pdf-parse、mammoth、xlsx、dompurify、pino；原型中以模拟实现占位的两处能力在正式实现中补齐：TipTap 作为真实的写信富文本内核、TanStack Virtual 作为列表虚拟滚动；测试：Vitest、Playwright（Electron 模式）、Docker mailserver、Mock OpenAI。

**依据文档：** [product_prd.md](../product/product_prd.md)（版本 2026.12.24）、[tech_architecture.md](../technical/tech_architecture.md)（版本 2026.12.24）、UI 设计基线 `proto/mail-agent-ui`（已完成，含 66 个界面/状态与 8 张基准截图）。需求以 PRD 为准，接口与表结构以技术方案为准（邮件域具体契约见 [tech_ipc-contracts.md](../technical/tech_ipc-contracts.md)），界面结构与视觉以 UI 原型为准；三者不一致时按 §0.1 的差异处理表执行。

---

## 0. 范围拆分决策

PRD P0 覆盖四个子系统，一次性写成一份逐步骤计划会产生大量"先写接口、后补行为"的空壳任务。按 writing-plans 的范围检查，拆为 6 份计划，每份交付可运行、可测试的软件：

| 计划 | 名称 | 对应里程碑 | 交付物 | 状态 |
|------|------|------------|--------|------|
| P1 | 工程底座与数据层 | M1 前置 | 接收 UI 原型为正式工程基座、可构建的 Electron 壳、迁移体系、核心表、Vault、写服务与版本日志、FTS 搜索、IPC 白名单骨架 | **本文件 §4 已展开** |
| P2 | 账号接入与收发引擎 | M1 | 预设与连通性校验、IMAP/POP3/Graph 适配器、同步调度、解析 worker、发信队列、失败退避与恢复 | 待编写 |
| P3 | 邮件主界面与写信（界面实现） | M1 | 壳层与路由、TopBar 双主界面切换、三栏邮件界面、列表虚拟滚动、阅读区、AI 摘要/起草预览、TipTap 写信窗口、托盘通知；界面以原型 66 个界面/状态为基线 | 待编写 |
| P4 | AI 基础 | M2 | AIGateway、thinkingProfiles、脱敏与还原、任务路由与用量、摘要/起草服务、附件文本提取、AI 标签队列、语义搜索与回退、隐私说明页；按原型实现搜索页语义态与设置中心 AI 分组（AiSettingsPanel） | 待编写 |
| P5 | Agent 与多维聚合 | M3 | AgentRuntime、ToolRegistry、QueryService/ScopeGuard、动作确认卡片、思考过程展示、洞察与采纳、时间/发件人/事件聚合、报告两步生成与引用校验、双主界面切换；按原型实现 AgentPage、AggregationPage、ReportsPage、ContextScopeDialog | 待编写 |
| P6 | 效率与试用准备 | M4 | 规则引擎、通讯录、日历/ICS、待办、EML/MBOX 导入、备份恢复、数据清除、反馈与诊断、开源整理与安装包；按原型实现 RulesManager、ContactsPage、CalendarPage、MigrationPage、SearchPage 高级构造器与 SettingsPage 其余分组 | 待编写 |

执行规则：P1 完成后立即开始 P2；P4 在 P1 完成后可与 P3 并行准备接口；每份计划在启动前用同一模板（本文件 §4 格式）展开为逐步骤任务，未展开的计划不进入执行。

### 0.1 UI 设计基线（已完成）

来源：`proto/mail-agent-ui/`（可独立运行的 Electron + React 原型，含 `dist/`、`electron/`、`src/`、`screenshots/`）。正式工程只迁移 `src/`、`electron/`、`vite.config.ts`、`index.html` 与配置，不复制 `node_modules/` 与 `dist/`；`proto/` 保留为只读设计基线。

| 维度 | 基线内容 |
|------|----------|
| 技术栈 | React 19.3、TypeScript 7.1、Vite 8.4、Tailwind CSS 4.3、shadcn/ui + radix-ui、lucide-react、react-router-dom 7（HashRouter）、react-resizable-panels 4、recharts 3、sonner、cmdk、next-themes、class-variance-authority、tw-animate-css、Geist 可变字体、oxlint、Electron 45.8 |
| 设计系统 | `src/index.css` 定义亮/暗两套 oklch 语义变量（background/foreground/primary/success/warning/info/chart-1..5/sidebar 等）、Geist 字体栈、圆角 `--radius` 与 shadcn 组件（`src/components/ui/` 共 34 个） |
| 路由 | `/mail`、`/agent`、`/compose`、`/search`、`/rules`、`/contacts`、`/calendar`、`/migration`、`/settings/:section`、`/aggregation`、`/reports[/:id]`、`/screens`（界面目录，仅开发/验收用，生产构建隐藏入口） |
| 界面清单 | `ScreensPage.tsx` 登记 7 组共 66 个界面/状态：全局与壳层 5、邮件主界面与账号接入 12、写信窗口 7、搜索 5、规则/联系人/日历/迁移 14、Agent 与 AI 能力 14、设置中心 9；每项标注 P0/P1 与路由参数（如 `/mail?panel=summary&mail=m1`、`/agent?dialog=scope`、`/settings/ai`） |
| 关键组件 | 布局：`TopBar`、`StatusBar`；邮件：`MailSidebar`、`MailListPane`、`ReadingPane`、`SummaryCard`、`DraftPreviewCard`；Agent：`ContextScopeDialog`；设置：`AiSettingsPanel`；规则：`RulesManager`；共享：`AddAccountDialog`、`bits.tsx` |
| 页面规模 | SettingsPage 1748 行、AgentPage 1195 行、ComposePage 778 行、CalendarPage 740 行、ContactsPage 799 行、MigrationPage 519 行、AggregationPage 657 行、SearchPage 654 行、MailPage 396 行；其余为组件与 mock 数据 |
| 数据契约基线 | `src/lib/mock-data.ts` 定义的 `Account`、`Folder`、`Email`、`ThreadMail`、`Attachment`、`MailSummary`、`Contact`、`Rule`、`Todo`、`CalendarEvent`、`Report`、`Session`、`Provider`、`TaskRoute`、`usageByDay/usageByTask`、`quickCommands` 字段结构，作为主进程 IPC DTO 的字段基线；正式实现只替换数据来源，不改字段语义 |
| 应用壳安全基线 | `electron/main.cjs` 已验证：`contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`、`backgroundThrottling: false`；单实例锁与二次激活；`mailagent://bundle/` 自定义安全协议加载生产静态资源；`will-navigate` 与 `setWindowOpenHandler` 拦截外链走系统浏览器；拒绝全部权限请求；隐藏原生菜单；`userData` 固定 `%APPDATA%/MailAgent`；`app:get-info` IPC 示例；`preload.cjs` 仅 `contextBridge` 暴露白名单（冻结对象） |
| 构建与 CSP | `vite.config.ts`：`base: './'`、`@` 别名、`@tailwindcss/vite`、仅生产构建注入 CSP（`default-src 'self'; img-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; font-src 'self' data:; connect-src 'self'`） |
| 视觉回归基线 | `screenshots/` 8 张基准图（01-mail、02-mail-summary、03-agent、04-compose-ai、05-search、06-aggregation、07-settings-ai、08-screens）与 `capture-report.json`，由 `npm run desktop:capture` 生成 |

**与《技术方案》的差异及处理**（技术方案 §2.1/§5.10 待回写；在回写前以本表为准）：

| 项 | 技术方案原值 | UI 原型确定值 | 处理 |
|----|--------------|----------------|------|
| Electron / React / TS | Electron 33+、React 18 | Electron 45.8、React 19.3、TS 7.1 | 采用原型已在 Windows 上验证的版本；better-sqlite3 按 Electron 45 ABI 重编译 |
| 构建链 | electron-vite 多入口 | Vite 8 构建渲染层（沿用原型配置）+ esbuild 将 `src/main`、`src/preload` 编译为 CJS | 保留原型已验证的 `mailagent://` 协议、CSP 注入与截图脚本；不引入 electron-vite |
| 邮件 HTML 清理 | dompurify | 原型为模拟正文，未接清理 | 保留 dompurify 方案，在 P3 阅读区接入真实正文时实现 |
| 列表虚拟滚动 | TanStack Virtual | `MailListPane` 普通列表 | 正式列表接入 TanStack Virtual，视觉与行高沿用原型 |
| 写信富文本 | TipTap | `ComposePage` 用 `contentEditable` 模拟 | 正式实现用 TipTap 替换编辑器内核，工具栏与样式按原型还原 |
| 状态管理 | Zustand 分片 | 原型为局部 state + 静态 mock | 跨页面状态用 Zustand 分片（mailStore/agentStore/settingsStore/uiStore），页面内部交互沿用原型局部 state |
| 窗口最小尺寸 | PRD 3.1 / 技术方案：1024×640 | 原型 `minWidth: 1120, minHeight: 720`，窗口 1440×900 | 以 PRD 的 1024×640 为下限，P3 须验证布局在 1024×640 无横向溢出；默认 1440×900 沿用原型 |
| 暗色主题 | PRD 列为 P1 | 原型已内置 `.dark` 变量与通用设置中的外观切换（含可切换深色） | V1.0 保留设计变量与设置项骨架，P1 起正式启用；P0 验收只在亮色主题下进行 |
| `next-themes` / `cmdk` | 技术方案未列 | 原型依赖中出现 | 允许保留（主题切换与命令面板用），纳入许可证清单 |

## 1. 里程碑、依赖与出口标准

| 里程碑 | 依赖计划 | 出口标准（取自 PRD 12.3） |
|--------|----------|---------------------------|
| M1 收发主流程 | P1 → P2 → P3 | 5 类主流邮箱（QQ、163、Gmail、腾讯企业邮、Outlook）真实收发实测通过；断网重连、发送失败重试、退出恢复通过；作者作为主力客户端连续使用 1 周无数据丢失；3–5 名试用者可安装 |
| M2 AI 基础 | P1 → P4 | 四类任务路由与思考档位可用；30 封样本摘要与草稿人工评分达标；AI 失败不影响收发；token、思考 token 与费用可查 |
| M3 Agent 与聚合 | P1 → P4 → P5 | 15 个真实办公任务脚本全部通过；写操作 100% 经确认卡片；报告引用全部可定位；切换主界面状态保持；越权测试全部拦截 |
| M4 效率与试用准备 | P1 → P6（+P2/P3） | 兼容性矩阵全部 P0 邮箱通过；干净 Windows 10/11 安装运行；隐私说明与数据清除可演示；仓库通过密钥与许可证扫描；10–20 名试用者形成首轮反馈清单 |

依赖关系：`P1 → P2 → P3 → M1`；`P1 → P4 → P5 → M3`；`P1 → P6 → M4`。P4 不依赖 P3 的界面代码，只依赖 P1 的数据库与 IPC 骨架。

## 2. 目标文件结构（V1.0 全景）

```text
src/
  main/
    index.ts                  窗口与生命周期
    windowOptions.ts          窗口安全参数（可单测）
    ipc/                      路由与 zod 参数校验
    services/                 账号、同步、发信、搜索、规则、AI 网关、Agent、聚合、报告、洞察、迁移、通知、反馈
      ai/                     AIGateway、thinkingProfiles.ts、redaction.ts
      data-access/            QueryService、ScopeGuard、CitationValidator、AgentViewInvalidator、MailWriteService
      semantic/               SemanticSearchService、EntityService、ExtractWorker 调度
    adapters/                 imap / pop3 / smtp / graph / caldav / carddav
    db/                       index.ts、migrate.ts、migrations/、repositories/
    security/                 vault.ts、redact.ts、htmlSanitize.ts
    workers/                  parse / index / backfill / extract
  preload/index.ts            contextBridge 白名单（原型 preload.cjs 的 TS 化，冻结对象）
  renderer/                   由 proto/mail-agent-ui/src 迁入，保持原型目录与 @ 别名
    App.tsx                   路由表（HashRouter，与 §0.1 一致）
    main.tsx、index.css       入口与设计变量（oklch 亮/暗 token、Geist 字体）
    pages/                    mail、agent、compose、search、rules、contacts、calendar、migration、settings、aggregation、reports、screens
    components/
      layout/                 TopBar、StatusBar
      mail/                   MailSidebar、MailListPane、ReadingPane、SummaryCard、DraftPreviewCard
      agent/                  ContextScopeDialog
      rules/                  RulesManager
      settings/               AiSettingsPanel
      shared/                 AddAccountDialog、bits.tsx
      ui/                     shadcn/ui 组件（34 个）
    stores/                   新增 Zustand 分片：mailStore、agentStore、settingsStore、uiStore
    lib/                      mock-data.ts（仅开发/测试夹具）、desktop.ts（window.mailAgent 类型）、utils.ts
  shared/                     类型、枚举、IPC 通道常量、providerPresets.ts、subject.ts、DTO（对齐 mock-data 字段）
tests/
  unit/  integration/  e2e/
scripts/                      构建、打包、造数、截图基线
proto/mail-agent-ui/          只读设计基线（不修改）
```

## 3. 工程约定

- 包管理器 npm（Node 24 / npm 11），主进程与测试均为 TypeScript，严格模式。
- 渲染层技术栈与目录结构沿用 `proto/mail-agent-ui`：Vite 8 + React 19 + Tailwind 4 + shadcn/ui + `@/` 别名；界面实现逐项对照 `ScreensPage.tsx` 的 66 个界面/状态与 `screenshots/` 基准图，先还原原型再替换 mock 数据。
- 正式工程不再保留 `proto/mail-agent-ui` 的 `electron/main.cjs` 原样运行，而是迁为 `src/main/index.ts` 并由 esbuild 打包；其已实现的安全配置（sandbox、contextIsolation、无 nodeIntegration、单实例锁、`mailagent://bundle/` 协议、外链拦截、权限拒绝、生产 CSP）必须逐条保留并有测试或自查项。
- `proto/` 为只读设计基线，任何界面调整只改 `src/renderer/`，不回头修改 `proto/`。
- 开发期保留 `src/renderer/lib/mock-data.ts` 作为 UI 状态夹具（`?view=empty`、`?state=error` 等演示态依赖它），生产构建通过环境变量关闭 mock 数据注入，所有列表、详情、统计必须来自 IPC。
- TDD：每个行为先写失败的 Vitest 用例，再写最小实现，测试通过后立即提交。
- 提交信息用 Conventional Commits：`feat(db): ...`、`test(search): ...`、`chore: ...`。
- 数据库只经 `src/main/db/` 访问；业务服务不直接拼 SQL；所有写 `messages` / `message_ai_meta` 的路径必须经过 `MailWriteService`。
- 渲染进程禁止 `nodeIntegration`，preload 只暴露 `src/shared/ipcChannels.ts` 白名单通道；渲染进程不直接发起网络请求。
- 凭据只用 `VaultService` 加密落盘，任何日志、测试夹具与提交内容不得出现真实密钥或个人邮箱。
- 代码检查：`oxlint`（沿用原型配置），提交前须通过 `npm test`、`npm run typecheck`、`npm run lint`。

---

## 4. 计划 P1：工程底座与数据层（详细任务）

**Files（本计划新建/迁移）：**
- `package.json`、`tsconfig.json`、`vitest.config.ts`、`vite.config.ts`、`index.html`、`scripts/build-main.mjs`
- 自 `proto/mail-agent-ui/` 迁入：`src/renderer/**`（原 `src/`）、`public/`、`electron/main.cjs` → `src/main/index.ts`、`electron/preload.cjs` → `src/preload/index.ts`
- `src/shared/app.ts`、`src/shared/subject.ts`、`src/shared/providerPresets.ts`、`src/shared/ipcChannels.ts`
- `src/main/db/index.ts`、`src/main/db/migrate.ts`、`src/main/db/migrations/0001_init.ts`、`src/main/db/migrations/0002_fts.ts`、`src/main/db/migrations/index.ts`
- `src/main/security/vault.ts`
- `src/main/services/data-access/MailWriteService.ts`
- `src/main/services/SearchService.ts`
- `src/main/windowOptions.ts`、`src/main/index.ts`
- 测试：`tests/unit/*.test.ts`

### Task 1: 接收 UI 原型并建立正式工程基座

**Files:**
- Copy: `proto/mail-agent-ui/src/**` → `src/renderer/**`、`proto/mail-agent-ui/public/**` → `public/`、`proto/mail-agent-ui/{index.html,vite.config.ts,.oxlintrc.json,components.json}` → 仓库根
- Create: `package.json`、`tsconfig.json`、`vitest.config.ts`、`src/shared/app.ts`
- Test: `tests/unit/app.test.ts`

- [x] **Step 1: 写失败测试**

```ts
// tests/unit/app.test.ts
import { describe, it, expect } from 'vitest'
import { APP_NAME, DB_FILE_NAME } from '../../src/shared/app'

describe('app constants', () => {
  it('exposes stable app identity', () => {
    expect(APP_NAME).toBe('Mail Agent')
    expect(DB_FILE_NAME).toBe('mail.db')
  })
})
```

- [x] **Step 2: 运行确认失败**

Run: `npx vitest run tests/unit/app.test.ts`
Expected: FAIL，提示找不到 `src/shared/app`

- [x] **Step 3: 迁入 UI 原型并写最小配置**

在仓库根执行（PowerShell，不复制原型的 `node_modules/` 与 `dist/`）：

```powershell
New-Item -ItemType Directory -Force src | Out-Null
Copy-Item -Recurse proto\mail-agent-ui\src src\renderer
Copy-Item -Recurse proto\mail-agent-ui\public public
Copy-Item proto\mail-agent-ui\index.html,proto\mail-agent-ui\vite.config.ts,proto\mail-agent-ui\.oxlintrc.json,proto\mail-agent-ui\components.json .
```

迁入后仅改两处路径：`index.html` 的入口脚本改为 `<script type="module" src="/src/renderer/main.tsx"></script>`；`vite.config.ts` 的 `@` 别名改为 `fileURLToPath(new URL('./src/renderer', import.meta.url))`（`base: './'`、CSP 注入插件、`@tailwindcss/vite` 与 React 插件原样保留）。

```json
// package.json（渲染层依赖版本取自 proto/mail-agent-ui/package.json 的已安装版本；主进程与测试为新增）
{
  "name": "mail-agent",
  "version": "0.1.0",
  "private": true,
  "license": "MIT",
  "type": "module",
  "main": "out/main/index.cjs",
  "scripts": {
    "dev": "vite",
    "build:renderer": "vite build",
    "build:main": "node scripts/build-main.mjs",
    "build": "npm run build:renderer && npm run build:main",
    "desktop": "npm run build && electron .",
    "desktop:capture": "npm run build && electron . --capture",
    "typecheck": "tsc --noEmit",
    "test": "vitest run",
    "lint": "oxlint"
  },
  "dependencies": {
    "@fontsource-variable/geist": "^5.3.1",
    "better-sqlite3": "^11.5.0",
    "class-variance-authority": "^0.7.1",
    "cmdk": "^1.1.1",
    "lucide-react": "^1.94.0",
    "next-themes": "^0.4.6",
    "radix-ui": "^1.9.1",
    "react": "^19.3.1",
    "react-dom": "^19.3.1",
    "react-resizable-panels": "^4.27.7",
    "react-router-dom": "^7.18.8",
    "recharts": "^3.8.0",
    "sonner": "^2.0.8",
    "tw-animate-css": "^1.5.0"
  },
  "devDependencies": {
    "@tailwindcss/vite": "^4.3.5",
    "@types/better-sqlite3": "^7.6.11",
    "@types/node": "^26.6.12",
    "@types/react": "^19.3.4",
    "@types/react-dom": "^19.3.0",
    "@vitejs/plugin-react": "^6.3.1",
    "electron": "^45.8.2",
    "esbuild": "^0.25.0",
    "oxlint": "^1.98.0",
    "tailwindcss": "^4.3.5",
    "typescript": "~7.1.2",
    "vite": "^8.4.5",
    "vitest": "^2.1.0"
  }
}
```

```json
// tsconfig.json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "jsx": "react-jsx",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "noEmit": true,
    "types": ["node"],
    "baseUrl": ".",
    "paths": { "@/*": ["src/renderer/*"] }
  },
  "include": ["src", "tests"]
}
```

```ts
// vitest.config.ts
import { defineConfig } from 'vitest/config'
import { fileURLToPath, URL } from 'node:url'
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src/renderer', import.meta.url)) } },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
})
```

```js
// scripts/build-main.mjs（Task 9 建立 src/main/index.ts 与 src/preload/index.ts 后生效）
import { build } from 'esbuild'

const shared = { bundle: true, platform: 'node', format: 'cjs', target: 'node20' }
await build({ ...shared, entryPoints: ['src/main/index.ts'], outfile: 'out/main/index.cjs', external: ['electron', 'better-sqlite3'] })
await build({ ...shared, entryPoints: ['src/preload/index.ts'], outfile: 'out/preload/index.cjs', external: ['electron'] })
```

```ts
// src/shared/app.ts
export const APP_NAME = 'Mail Agent'
export const DB_FILE_NAME = 'mail.db'
```

- [x] **Step 4: 安装依赖并运行测试**

Run: `npm install`（如需可复用原型已下载的 Electron 缓存；若 Electron 下载失败先设置镜像）
Run: `npx vitest run tests/unit/app.test.ts; npm run typecheck`
Expected: vitest PASS（1 passed）；typecheck 覆盖迁入的 `src/renderer` 后无错误（原型在 `tsconfig.app.json` 下原已通过）

- [x] **Step 5: 提交**

```bash
git init
git add package.json tsconfig.json vitest.config.ts vite.config.ts index.html .oxlintrc.json components.json public src/renderer scripts/build-main.mjs src/shared/app.ts tests/unit/app.test.ts
git commit -m "chore: adopt ui prototype as renderer foundation with vitest test base"
```

### Task 2: SQLite 连接与迁移运行器

**Files:**
- Create: `src/main/db/index.ts`、`src/main/db/migrate.ts`
- Test: `tests/unit/migrate.test.ts`

- [x] **Step 1: 写失败测试**

```ts
// tests/unit/migrate.test.ts
import { describe, it, expect } from 'vitest'
import Database from 'better-sqlite3'
import { runMigrations, type Migration } from '../../src/main/db/migrate'

const m1: Migration = { version: 1, name: 'init', up: (db) => db.exec('CREATE TABLE t (id TEXT PRIMARY KEY)') }

describe('runMigrations', () => {
  it('applies pending migrations and records them', () => {
    const db = new Database(':memory:')
    runMigrations(db, [m1])
    expect(db.prepare('SELECT version, name FROM schema_migrations').all()).toEqual([{ version: 1, name: 'init' }])
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='t'").get()).toBeTruthy()
  })

  it('is idempotent', () => {
    const db = new Database(':memory:')
    runMigrations(db, [m1])
    runMigrations(db, [m1])
    expect(db.prepare('SELECT COUNT(*) AS c FROM schema_migrations').get()).toEqual({ c: 1 })
  })

  it('rolls back a failed migration without recording it', () => {
    const db = new Database(':memory:')
    const bad: Migration = { version: 2, name: 'bad', up: (x) => { x.exec('CREATE TABLE u (id TEXT)'); throw new Error('boom') } }
    expect(() => runMigrations(db, [m1, bad])).toThrow('boom')
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='u'").get()).toBeUndefined()
    expect(db.prepare('SELECT COUNT(*) AS c FROM schema_migrations').get()).toEqual({ c: 1 })
  })
})
```

- [x] **Step 2: 运行确认失败**

Run: `npx vitest run tests/unit/migrate.test.ts`
Expected: FAIL，找不到 `src/main/db/migrate`

- [x] **Step 3: 写最小实现**

```ts
// src/main/db/migrate.ts
import type Database from 'better-sqlite3'

export interface Migration {
  version: number
  name: string
  up(db: Database.Database): void
}

export function runMigrations(db: Database.Database, migrations: Migration[]): void {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)')
  const applied = new Set((db.prepare('SELECT version FROM schema_migrations').all() as { version: number }[]).map((r) => r.version))
  const pending = [...migrations].sort((a, b) => a.version - b.version).filter((m) => !applied.has(m.version))
  for (const m of pending) {
    db.transaction(() => {
      m.up(db)
      db.prepare('INSERT INTO schema_migrations(version, name, applied_at) VALUES (?, ?, ?)').run(m.version, m.name, Date.now())
    })()
  }
}
```

```ts
// src/main/db/index.ts
import Database from 'better-sqlite3'
import { runMigrations } from './migrate'
import { migrations } from './migrations'

export function openDatabase(file: string): Database.Database {
  const db = new Database(file)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.pragma('busy_timeout = 5000')
  runMigrations(db, migrations)
  return db
}
```

- [x] **Step 4: 运行测试**

Run: `npx vitest run tests/unit/migrate.test.ts`
Expected: PASS（3 passed）

- [x] **Step 5: 提交**

```bash
git add src/main/db tests/unit/migrate.test.ts
git commit -m "feat(db): add sqlite connection and transactional migration runner"
```

### Task 3: 核心表结构迁移 0001

**Files:**
- Create: `src/main/db/migrations/0001_init.ts`、`src/main/db/migrations/index.ts`
- Test: `tests/unit/schema.test.ts`

- [x] **Step 1: 写失败测试**

```ts
// tests/unit/schema.test.ts
import { describe, it, expect } from 'vitest'
import { openDatabase } from '../../src/main/db'

const REQUIRED = ['accounts', 'folders', 'message_threads', 'messages', 'attachments', 'labels', 'message_labels', 'message_ai_meta', 'secrets', 'data_change_log', 'agent_data_versions', 'app_settings']

describe('schema 0001', () => {
  it('creates core tables and enforces account email uniqueness per type', () => {
    const db = openDatabase(':memory:')
    const names = (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name)
    for (const t of REQUIRED) expect(names).toContain(t)

    const insert = db.prepare("INSERT INTO accounts(id, type, email, provider_preset, auth_type, status, is_default, enabled, created_at, updated_at) VALUES (?, 'imap', 'a@example.com', 'qq', 'password', 'online', 0, 1, 1, 1)")
    insert.run('acc1')
    expect(() => insert.run('acc2')).toThrow(/UNIQUE/)
  })

  it('enforces message foreign key on folders', () => {
    const db = openDatabase(':memory:')
    expect(() => db.prepare("INSERT INTO messages(id, account_id, folder_id, thread_id, subject, sent_at, received_at, flags, created_at, updated_at) VALUES ('m1', 'none', 'none', 'none', 's', 1, 1, '{}', 1, 1)").run()).toThrow(/FOREIGN KEY/)
  })
})
```

- [x] **Step 2: 运行确认失败**

Run: `npx vitest run tests/unit/schema.test.ts`
Expected: FAIL，找不到 `src/main/db/migrations`

- [x] **Step 3: 写迁移实现**

```ts
// src/main/db/migrations/0001_init.ts
import type Database from 'better-sqlite3'
import type { Migration } from '../migrate'

export const migration0001: Migration = {
  version: 1,
  name: 'init_core',
  up(db: Database.Database) {
    db.exec(`
      CREATE TABLE accounts (
        id TEXT PRIMARY KEY, type TEXT NOT NULL, email TEXT NOT NULL, display_name TEXT,
        provider_preset TEXT, imap_host TEXT, imap_port INTEGER, imap_security TEXT,
        smtp_host TEXT, smtp_port INTEGER, smtp_security TEXT,
        pop3_host TEXT, pop3_port INTEGER, pop3_security TEXT,
        pop3_retention TEXT, pop3_retention_days INTEGER DEFAULT 7,
        auth_type TEXT NOT NULL, username TEXT, secret_ref TEXT,
        oauth_provider TEXT, oauth_tenant TEXT,
        status TEXT NOT NULL DEFAULT 'offline', last_sync_at INTEGER, last_error TEXT,
        syncing_progress TEXT, is_default INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1,
        color TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        UNIQUE(email, type)
      );
      CREATE TABLE folders (
        id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        remote_path TEXT, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'custom', delimiter TEXT,
        uidvalidity INTEGER, uidnext INTEGER, unread_count INTEGER NOT NULL DEFAULT 0,
        total_count INTEGER NOT NULL DEFAULT 0, sync_state TEXT NOT NULL DEFAULT 'idle',
        last_synced_at INTEGER, hidden INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE message_threads (
        id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        subject_norm TEXT NOT NULL, participants TEXT NOT NULL DEFAULT '[]', last_message_at INTEGER NOT NULL DEFAULT 0,
        message_count INTEGER NOT NULL DEFAULT 0, unread_count INTEGER NOT NULL DEFAULT 0,
        last_snippet TEXT, merged_manually_disabled INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE messages (
        id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
        thread_id TEXT NOT NULL REFERENCES message_threads(id) ON DELETE CASCADE,
        uid INTEGER, remote_id TEXT, message_id TEXT, in_reply_to TEXT, references_json TEXT,
        subject TEXT NOT NULL DEFAULT '', from_json TEXT NOT NULL DEFAULT '[]', to_json TEXT NOT NULL DEFAULT '[]',
        cc_json TEXT NOT NULL DEFAULT '[]', bcc_json TEXT NOT NULL DEFAULT '[]',
        sent_at INTEGER NOT NULL DEFAULT 0, received_at INTEGER NOT NULL DEFAULT 0, size_bytes INTEGER NOT NULL DEFAULT 0,
        snippet TEXT, body_text TEXT, body_html TEXT, has_attachments INTEGER NOT NULL DEFAULT 0,
        attachment_names TEXT NOT NULL DEFAULT '[]', flags TEXT NOT NULL DEFAULT '{}',
        importance TEXT, ai_status TEXT NOT NULL DEFAULT 'none', ai_summary_json TEXT,
        ai_summary_stale INTEGER NOT NULL DEFAULT 0, body_loaded INTEGER NOT NULL DEFAULT 0,
        is_header_only INTEGER NOT NULL DEFAULT 0, source TEXT NOT NULL DEFAULT 'sync', raw_path TEXT,
        content_hash TEXT, ai_version INTEGER NOT NULL DEFAULT 0, degraded_flags TEXT NOT NULL DEFAULT '[]',
        data_version INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE INDEX idx_messages_folder_sent ON messages(folder_id, sent_at DESC);
      CREATE INDEX idx_messages_account_msgid ON messages(account_id, message_id);
      CREATE INDEX idx_messages_thread ON messages(thread_id, sent_at);
      CREATE INDEX idx_messages_content_hash ON messages(content_hash);
      CREATE INDEX idx_messages_data_version ON messages(data_version);
      CREATE TABLE attachments (
        id TEXT PRIMARY KEY, message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        filename TEXT NOT NULL, content_type TEXT, size_bytes INTEGER NOT NULL DEFAULT 0, content_id TEXT,
        is_inline INTEGER NOT NULL DEFAULT 0, local_path TEXT, state TEXT NOT NULL DEFAULT 'remote',
        text_status TEXT NOT NULL DEFAULT 'none', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE labels (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT, source TEXT NOT NULL DEFAULT 'user',
        account_id TEXT, created_at INTEGER NOT NULL
      );
      CREATE TABLE message_labels (
        message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        label_id TEXT NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
        source TEXT NOT NULL DEFAULT 'user', created_at INTEGER NOT NULL, PRIMARY KEY(message_id, label_id)
      );
      CREATE TABLE message_ai_meta (
        message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
        category TEXT, importance TEXT, confidence REAL, reason TEXT, summary_json TEXT,
        key_info_json TEXT, entities_json TEXT, content_hash TEXT, ai_version INTEGER NOT NULL DEFAULT 0,
        stale INTEGER NOT NULL DEFAULT 0, sampled INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL
      );
      CREATE TABLE secrets (
        ref TEXT PRIMARY KEY, cipher TEXT NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE data_change_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL,
        change_type TEXT NOT NULL, version INTEGER NOT NULL, created_at INTEGER NOT NULL
      );
      CREATE TABLE agent_data_versions (
        key TEXT PRIMARY KEY, version INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL
      );
      CREATE TABLE app_settings (
        key TEXT PRIMARY KEY, value_json TEXT NOT NULL
      );
    `)
  },
}
```

```ts
// src/main/db/migrations/index.ts
import type { Migration } from '../migrate'
import { migration0001 } from './0001_init'

export const migrations: Migration[] = [migration0001]
```

- [x] **Step 4: 运行测试**

Run: `npx vitest run tests/unit/schema.test.ts`
Expected: PASS（2 passed）

- [x] **Step 5: 提交**

```bash
git add src/main/db/migrations tests/unit/schema.test.ts
git commit -m "feat(db): add core schema migration for accounts, folders and messages"
```

### Task 4: 主题归一化（会话归并基础）

**Files:**
- Create: `src/shared/subject.ts`
- Test: `tests/unit/subject.test.ts`

- [x] **Step 1: 写失败测试**

```ts
// tests/unit/subject.test.ts
import { describe, it, expect } from 'vitest'
import { normalizeSubject } from '../../src/shared/subject'

describe('normalizeSubject', () => {
  it('strips repeated reply and forward prefixes in both languages', () => {
    expect(normalizeSubject('Re: 报价单')).toBe('报价单')
    expect(normalizeSubject('回复：Re: 报价单')).toBe('报价单')
    expect(normalizeSubject('Fwd: FW: 项目周报')).toBe('项目周报')
    expect(normalizeSubject('  RE :   Weekly  Report ')).toBe('weekly report')
  })
  it('keeps plain subjects and handles empty input', () => {
    expect(normalizeSubject('合同确认')).toBe('合同确认')
    expect(normalizeSubject('')).toBe('')
  })
})
```

- [x] **Step 2: 运行确认失败**

Run: `npx vitest run tests/unit/subject.test.ts`
Expected: FAIL，找不到模块

- [x] **Step 3: 写最小实现**

```ts
// src/shared/subject.ts
const PREFIX = /^\s*((re|fw|fwd|回复|转发)\s*[:：]\s*)+/i

export function normalizeSubject(subject: string): string {
  return subject.replace(PREFIX, '').trim().replace(/\s+/g, ' ').toLowerCase()
}
```

- [x] **Step 4: 运行测试**

Run: `npx vitest run tests/unit/subject.test.ts`
Expected: PASS（2 passed）

- [x] **Step 5: 提交**

```bash
git add src/shared/subject.ts tests/unit/subject.test.ts
git commit -m "feat(mail): add subject normalization for thread merging"
```

### Task 5: 邮箱预设表

**Files:**
- Create: `src/shared/providerPresets.ts`
- Test: `tests/unit/providerPresets.test.ts`

- [x] **Step 1: 写失败测试**

```ts
// tests/unit/providerPresets.test.ts
import { describe, it, expect } from 'vitest'
import { getPreset, PROVIDER_PRESETS } from '../../src/shared/providerPresets'

describe('provider presets', () => {
  it('contains the P0 preset providers', () => {
    const ids = PROVIDER_PRESETS.map((p) => p.id)
    for (const id of ['qq', '163', '126', 'gmail', 'outlook', 'exmail-tencent', 'exmail-netease', 'exmail-ali', 'custom']) expect(ids).toContain(id)
  })
  it('fills QQ servers and marks auth code requirement', () => {
    const qq = getPreset('qq')!
    expect(qq.imap).toEqual({ host: 'imap.qq.com', port: 993, security: 'ssl' })
    expect(qq.smtp).toEqual({ host: 'smtp.qq.com', port: 465, security: 'ssl' })
    expect(qq.requiresAuthCode).toBe(true)
  })
  it('builds default address from username for preset domain', () => {
    expect(getPreset('163')!.addressHint).toBe('{user}@163.com')
    expect(getPreset('unknown')).toBeUndefined()
  })
})
```

- [x] **Step 2: 运行确认失败**

Run: `npx vitest run tests/unit/providerPresets.test.ts`
Expected: FAIL

- [x] **Step 3: 写实现**

```ts
// src/shared/providerPresets.ts
export interface Endpoint { host: string; port: number; security: 'ssl' | 'starttls' | 'none' }
export interface ProviderPreset {
  id: string
  label: string
  addressHint?: string
  imap?: Endpoint
  smtp?: Endpoint
  pop3?: Endpoint
  requiresAuthCode?: boolean
  guide?: string
}

const ssl = (host: string, port: number): Endpoint => ({ host, port, security: 'ssl' })

export const PROVIDER_PRESETS: ProviderPreset[] = [
  { id: 'qq', label: 'QQ邮箱', addressHint: '{user}@qq.com', imap: ssl('imap.qq.com', 993), smtp: ssl('smtp.qq.com', 465), requiresAuthCode: true, guide: '需在网页版设置中开启 IMAP/SMTP 并使用授权码登录' },
  { id: '163', label: '网易163邮箱', addressHint: '{user}@163.com', imap: ssl('imap.163.com', 993), smtp: ssl('smtp.163.com', 465), requiresAuthCode: true, guide: '需开启 IMAP/SMTP 并使用客户端授权码' },
  { id: '126', label: '网易126邮箱', addressHint: '{user}@126.com', imap: ssl('imap.126.com', 993), smtp: ssl('smtp.126.com', 465), requiresAuthCode: true, guide: '需开启 IMAP/SMTP 并使用客户端授权码' },
  { id: 'gmail', label: 'Gmail', addressHint: '{user}@gmail.com', imap: ssl('imap.gmail.com', 993), smtp: ssl('smtp.gmail.com', 465), requiresAuthCode: true, guide: 'V1.0 通过应用专用密码接入，需先开启两步验证' },
  { id: 'outlook', label: 'Outlook', addressHint: '{user}@outlook.com', imap: ssl('outlook.office365.com', 993), smtp: ssl('smtp.office365.com', 587), requiresAuthCode: false },
  { id: 'exmail-tencent', label: '腾讯企业邮', imap: ssl('imap.exmail.qq.com', 993), smtp: ssl('smtp.exmail.qq.com', 465), requiresAuthCode: true },
  { id: 'exmail-netease', label: '网易企业邮', imap: ssl('imap.qiye.163.com', 993), smtp: ssl('smtp.qiye.163.com', 465), requiresAuthCode: true },
  { id: 'exmail-ali', label: '阿里企业邮', imap: ssl('imap.aliyun.com', 993), smtp: ssl('smtp.aliyun.com', 465), requiresAuthCode: true },
  { id: 'custom', label: '其他邮箱（手动配置）' },
]

export function getPreset(id: string): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find((p) => p.id === id)
}
```

- [x] **Step 4: 运行测试**

Run: `npx vitest run tests/unit/providerPresets.test.ts`
Expected: PASS（3 passed）

- [x] **Step 5: 提交**

```bash
git add src/shared/providerPresets.ts tests/unit/providerPresets.test.ts
git commit -m "feat(accounts): add provider presets for P0 mailboxes"
```

### Task 6: 凭据服务 Vault（DPAPI 封装，可单测）

**Files:**
- Create: `src/main/security/vault.ts`
- Test: `tests/unit/vault.test.ts`

- [x] **Step 1: 写失败测试**

```ts
// tests/unit/vault.test.ts
import { describe, it, expect, beforeEach } from 'vitest'
import Database from 'better-sqlite3'
import { runMigrations } from '../../src/main/db/migrate'
import { migration0001 } from '../../src/main/db/migrations/0001_init'
import { VaultService, VaultUnavailableError, type CryptoProvider } from '../../src/main/security/vault'

const fakeCrypto: CryptoProvider = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from('enc:' + plain, 'utf8'),
  decrypt: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
}
const unavailable: CryptoProvider = { isAvailable: () => false, encrypt: () => { throw new Error('x') }, decrypt: () => { throw new Error('x') } }

describe('VaultService', () => {
  let db: Database.Database
  beforeEach(() => { db = new Database(':memory:'); runMigrations(db, [migration0001]) })

  it('encrypts on disk and round-trips the secret', () => {
    const vault = new VaultService(db, fakeCrypto)
    const ref = vault.store('app-password-123')
    const row = db.prepare('SELECT cipher FROM secrets WHERE ref = ?').get(ref) as { cipher: string }
    expect(row.cipher).not.toContain('app-password-123')
    expect(vault.reveal(ref)).toBe('app-password-123')
  })

  it('refuses to store when OS encryption is unavailable', () => {
    const vault = new VaultService(db, unavailable)
    expect(() => vault.store('x')).toThrow(VaultUnavailableError)
  })

  it('deletes secrets', () => {
    const vault = new VaultService(db, fakeCrypto)
    const ref = vault.store('x')
    vault.remove(ref)
    expect(vault.reveal(ref)).toBeNull()
  })
})
```

- [x] **Step 2: 运行确认失败**

Run: `npx vitest run tests/unit/vault.test.ts`
Expected: FAIL

- [x] **Step 3: 写实现**

```ts
// src/main/security/vault.ts
import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'

export interface CryptoProvider {
  isAvailable(): boolean
  encrypt(plain: string): Buffer
  decrypt(cipher: Buffer): string
}

export class VaultUnavailableError extends Error {
  constructor() { super('系统凭据保护不可用，已拒绝保存凭据') }
}

export class VaultService {
  constructor(private readonly db: Database.Database, private readonly crypto: CryptoProvider) {}

  store(plain: string): string {
    if (!this.crypto.isAvailable()) throw new VaultUnavailableError()
    const ref = randomUUID()
    const cipher = this.crypto.encrypt(plain).toString('base64')
    this.db.prepare('INSERT INTO secrets(ref, cipher, updated_at) VALUES (?, ?, ?)').run(ref, cipher, Date.now())
    return ref
  }

  reveal(ref: string): string | null {
    const row = this.db.prepare('SELECT cipher FROM secrets WHERE ref = ?').get(ref) as { cipher: string } | undefined
    if (!row) return null
    return this.crypto.decrypt(Buffer.from(row.cipher, 'base64'))
  }

  remove(ref: string): void {
    this.db.prepare('DELETE FROM secrets WHERE ref = ?').run(ref)
  }
}
```

- [x] **Step 4: 运行测试**

Run: `npx vitest run tests/unit/vault.test.ts`
Expected: PASS（3 passed）

- [x] **Step 5: 提交**

```bash
git add src/main/security/vault.ts tests/unit/vault.test.ts
git commit -m "feat(security): add vault service wrapping os credential encryption"
```

### Task 7: MailWriteService 统一写入口（哈希 + 变更日志 + 数据版本）

**Files:**
- Create: `src/main/services/data-access/MailWriteService.ts`
- Test: `tests/unit/mailWriteService.test.ts`

- [x] **Step 1: 写失败测试**

```ts
// tests/unit/mailWriteService.test.ts
import { describe, it, expect, beforeEach } from 'vitest'
import Database from 'better-sqlite3'
import { runMigrations } from '../../src/main/db/migrate'
import { migration0001 } from '../../src/main/db/migrations/0001_init'
import { MailWriteService, computeContentHash } from '../../src/main/services/data-access/MailWriteService'

function seed(db: Database.Database) {
  db.prepare("INSERT INTO accounts(id, type, email, auth_type, status, created_at, updated_at) VALUES ('a1','imap','u@example.com','password','online',1,1)").run()
  db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1','a1','Inbox','inbox',1,1)").run()
  db.prepare("INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t1','a1','报价单',1,1)").run()
}

describe('MailWriteService', () => {
  let db: Database.Database
  let svc: MailWriteService
  beforeEach(() => { db = new Database(':memory:'); db.pragma('foreign_keys = ON'); runMigrations(db, [migration0001]); seed(db); svc = new MailWriteService(db) })

  it('writes message with content hash and bumps data version + change log atomically', () => {
    svc.upsertMessage({ id: 'm1', accountId: 'a1', folderId: 'f1', threadId: 't1', subject: '报价单', bodyText: '总价 1000 元', attachmentNames: ['quote.pdf'], sentAt: 100, receivedAt: 100 })
    const row = db.prepare('SELECT content_hash, data_version FROM messages WHERE id = ?').get('m1') as any
    expect(row.content_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(row.data_version).toBe(1)
    expect(db.prepare("SELECT version FROM agent_data_versions WHERE key = 'global'").get()).toEqual({ version: 1 })
    expect(db.prepare("SELECT entity_type, change_type FROM data_change_log WHERE entity_id = 'm1'").get()).toEqual({ entity_type: 'message', change_type: 'upsert' })
  })

  it('does not leak partial writes when the transaction fails', () => {
    expect(() => svc.upsertMessage({ id: 'm2', accountId: 'a1', folderId: 'missing', threadId: 't1', subject: 's', bodyText: 'b', attachmentNames: [], sentAt: 1, receivedAt: 1 })).toThrow()
    expect(db.prepare("SELECT COUNT(*) AS c FROM messages WHERE id = 'm2'").get()).toEqual({ c: 0 })
    expect(db.prepare("SELECT COUNT(*) AS c FROM agent_data_versions").get()).toEqual({ c: 0 })
  })

  it('changes hash when body or attachment names change', () => {
    const a = computeContentHash({ subject: 's', bodyText: 'b', attachmentNames: ['x'] })
    const b = computeContentHash({ subject: 's', bodyText: 'b2', attachmentNames: ['x'] })
    const c = computeContentHash({ subject: 's', bodyText: 'b', attachmentNames: ['y'] })
    expect(a).not.toBe(b)
    expect(a).not.toBe(c)
  })
})
```

- [x] **Step 2: 运行确认失败**

Run: `npx vitest run tests/unit/mailWriteService.test.ts`
Expected: FAIL

- [x] **Step 3: 写实现**

```ts
// src/main/services/data-access/MailWriteService.ts
import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'

export interface ContentHashInput { subject: string; bodyText: string; attachmentNames: string[]; attachmentTextHash?: string }

export function computeContentHash(input: ContentHashInput): string {
  const payload = [input.subject, input.bodyText, input.attachmentNames.join(','), input.attachmentTextHash ?? ''].join('\n')
  return createHash('sha256').update(payload).digest('hex')
}

export interface UpsertMessageInput {
  id: string; accountId: string; folderId: string; threadId: string
  subject: string; bodyText: string; attachmentNames: string[]; sentAt: number; receivedAt: number
}

export class MailWriteService {
  constructor(private readonly db: Database.Database) {}

  upsertMessage(input: UpsertMessageInput): void {
    this.db.transaction(() => {
      const now = Date.now()
      const hash = computeContentHash({ subject: input.subject, bodyText: input.bodyText, attachmentNames: input.attachmentNames })
      this.db.prepare(`INSERT INTO messages(id, account_id, folder_id, thread_id, subject, body_text, snippet, attachment_names, has_attachments, sent_at, received_at, content_hash, data_version, created_at, updated_at)
        VALUES (@id, @accountId, @folderId, @threadId, @subject, @bodyText, @snippet, @attachmentNames, @hasAttachments, @sentAt, @receivedAt, @hash, @version, @now, @now)
        ON CONFLICT(id) DO UPDATE SET folder_id=excluded.folder_id, subject=excluded.subject, body_text=excluded.body_text, content_hash=excluded.content_hash, data_version=excluded.data_version, updated_at=excluded.updated_at`)
        .run({ ...input, snippet: input.bodyText.slice(0, 160), attachmentNames: JSON.stringify(input.attachmentNames), hasAttachments: input.attachmentNames.length > 0 ? 1 : 0, hash, version: this.nextVersion(), now })
      this.db.prepare('INSERT INTO data_change_log(entity_type, entity_id, change_type, version, created_at) VALUES (?, ?, ?, ?, ?)')
        .run('message', input.id, 'upsert', this.currentVersion(), now)
    })()
  }

  nextVersion(): number {
    const row = this.db.prepare("INSERT INTO agent_data_versions(key, version, updated_at) VALUES ('global', 1, ?) ON CONFLICT(key) DO UPDATE SET version = version + 1, updated_at = excluded.updated_at RETURNING version").get(Date.now()) as { version: number }
    return row.version
  }

  currentVersion(): number {
    const row = this.db.prepare("SELECT version FROM agent_data_versions WHERE key = 'global'").get() as { version: number } | undefined
    return row?.version ?? 0
  }
}
```

- [x] **Step 4: 运行测试**

Run: `npx vitest run tests/unit/mailWriteService.test.ts`
Expected: PASS（3 passed）

- [x] **Step 5: 提交**

```bash
git add src/main/services/data-access/MailWriteService.ts tests/unit/mailWriteService.test.ts
git commit -m "feat(data): add unified mail write service with content hash and change log"
```

### Task 8: FTS5 全文索引与关键词搜索

**Files:**
- Create: `src/main/db/migrations/0002_fts.ts`、`src/main/services/SearchService.ts`
- Modify: `src/main/db/migrations/index.ts`
- Test: `tests/unit/searchService.test.ts`

- [x] **Step 1: 写失败测试**

```ts
// tests/unit/searchService.test.ts
import { describe, it, expect, beforeEach } from 'vitest'
import Database from 'better-sqlite3'
import { runMigrations } from '../../src/main/db/migrate'
import { migrations } from '../../src/main/db/migrations'
import { MailWriteService } from '../../src/main/services/data-access/MailWriteService'
import { SearchService } from '../../src/main/services/SearchService'

describe('SearchService', () => {
  let db: Database.Database
  beforeEach(() => {
    db = new Database(':memory:'); db.pragma('foreign_keys = ON'); runMigrations(db, migrations)
    db.prepare("INSERT INTO accounts(id, type, email, auth_type, status, created_at, updated_at) VALUES ('a1','imap','u@example.com','password','online',1,1)").run()
    db.prepare("INSERT INTO folders(id, account_id, name, role, created_at, updated_at) VALUES ('f1','a1','Inbox','inbox',1,1)").run()
    db.prepare("INSERT INTO message_threads(id, account_id, subject_norm, created_at, updated_at) VALUES ('t1','a1','x',1,1)").run()
    const w = new MailWriteService(db)
    w.upsertMessage({ id: 'm1', accountId: 'a1', folderId: 'f1', threadId: 't1', subject: '2026年度报价单', bodyText: '请查收附件中的报价明细', attachmentNames: ['quote.pdf'], sentAt: 100, receivedAt: 100 })
    w.upsertMessage({ id: 'm2', accountId: 'a1', folderId: 'f1', threadId: 't1', subject: '项目周报', bodyText: '本周完成联调', attachmentNames: [], sentAt: 200, receivedAt: 200 })
  })

  it('matches chinese substring with trigram index and returns hit reason', () => {
    const svc = new SearchService(db)
    svc.rebuildFts()
    const res = svc.search({ query: '报价单', mode: 'keyword' })
    expect(res.items.map((i) => i.id)).toContain('m1')
    expect(res.items[0].matchedIn).toContain('subject')
  })

  it('falls back to LIKE for queries shorter than 3 chars', () => {
    const svc = new SearchService(db)
    svc.rebuildFts()
    const res = svc.search({ query: '报价', mode: 'keyword' })
    expect(res.items.map((i) => i.id)).toEqual(['m1'])
  })

  it('filters by account and time range', () => {
    const svc = new SearchService(db)
    svc.rebuildFts()
    expect(svc.search({ query: '周报', mode: 'keyword', from: 150, accountId: 'a1' }).items.map((i) => i.id)).toEqual(['m2'])
    expect(svc.search({ query: '周报', mode: 'keyword', accountId: 'other' }).items).toHaveLength(0)
  })
})
```

- [x] **Step 2: 运行确认失败**

Run: `npx vitest run tests/unit/searchService.test.ts`
Expected: FAIL

- [x] **Step 3: 写实现**

```ts
// src/main/db/migrations/0002_fts.ts
import type Database from 'better-sqlite3'
import type { Migration } from '../migrate'

export const migration0002: Migration = {
  version: 2,
  name: 'fts_messages',
  up(db: Database.Database) {
    db.exec(`CREATE VIRTUAL TABLE messages_fts USING fts5(subject, body_text, attachment_names, content='', tokenize='trigram')`)
  },
}
```

```ts
// src/main/db/migrations/index.ts
import type { Migration } from '../migrate'
import { migration0001 } from './0001_init'
import { migration0002 } from './0002_fts'

export const migrations: Migration[] = [migration0001, migration0002]
```

```ts
// src/main/services/SearchService.ts
import type Database from 'better-sqlite3'

export interface SearchQuery { query: string; mode: 'keyword' | 'semantic'; accountId?: string; folderId?: string; from?: number; to?: number; limit?: number }
export interface SearchItem { id: string; subject: string; snippet: string; matchedIn: ('subject' | 'body_text' | 'attachment_names')[] }
export interface SearchResult { items: SearchItem[]; total: number; fallback: boolean }

interface Row { id: string; subject: string; body_text: string; attachment_names: string }

export class SearchService {
  constructor(private readonly db: Database.Database) {}

  rebuildFts(): void {
    this.db.transaction(() => {
      this.db.exec('DELETE FROM messages_fts')
      const rows = this.db.prepare('SELECT rowid, subject, body_text, attachment_names FROM messages').all() as (Row & { rowid: number })[]
      const ins = this.db.prepare('INSERT INTO messages_fts(rowid, subject, body_text, attachment_names) VALUES (?, ?, ?, ?)')
      for (const r of rows) ins.run(r.rowid, r.subject, r.body_text, r.attachment_names)
    })()
  }

  search(q: SearchQuery): SearchResult {
    const limit = q.limit ?? 50
    const filters: string[] = []
    const params: Record<string, unknown> = { limit }
    if (q.accountId) { filters.push('m.account_id = @accountId'); params.accountId = q.accountId }
    if (q.folderId) { filters.push('m.folder_id = @folderId'); params.folderId = q.folderId }
    if (q.from) { filters.push('m.sent_at >= @from'); params.from = q.from }
    if (q.to) { filters.push('m.sent_at <= @to'); params.to = q.to }
    const where = filters.length ? 'AND ' + filters.join(' AND ') : ''

    if (q.query.length >= 3) {
      const rows = this.db.prepare(`SELECT m.id, m.subject, m.body_text, m.attachment_names FROM messages_fts f JOIN messages m ON m.rowid = f.rowid
        WHERE messages_fts MATCH @match ${where} ORDER BY m.sent_at DESC LIMIT @limit`).all({ ...params, match: `"${q.query.replace(/"/g, '""')}"` }) as Row[]
      return { items: rows.map((r) => this.toItem(r, q.query)), total: rows.length, fallback: false }
    }
    params.like = `%${q.query.replace(/[%_]/g, (c) => '\\' + c)}%`
    const rows = this.db.prepare(`SELECT m.id, m.subject, m.body_text, m.attachment_names FROM messages m
      WHERE (m.subject LIKE @like ESCAPE '\\' OR m.body_text LIKE @like ESCAPE '\\' OR m.attachment_names LIKE @like ESCAPE '\\') ${where}
      ORDER BY m.sent_at DESC LIMIT @limit`).all(params) as Row[]
    return { items: rows.map((r) => this.toItem(r, q.query)), total: rows.length, fallback: false }
  }

  private toItem(r: Row, query: string): SearchItem {
    const matchedIn: SearchItem['matchedIn'] = []
    if (r.subject.includes(query)) matchedIn.push('subject')
    if (r.body_text.includes(query)) matchedIn.push('body_text')
    if (r.attachment_names.includes(query)) matchedIn.push('attachment_names')
    return { id: r.id, subject: r.subject, snippet: r.body_text.slice(0, 160), matchedIn }
  }
}
```

- [x] **Step 4: 运行测试**

Run: `npx vitest run tests/unit/searchService.test.ts`
Expected: PASS（3 passed）

- [x] **Step 5: 提交**

```bash
git add src/main/db/migrations/0002_fts.ts src/main/db/migrations/index.ts src/main/services/SearchService.ts tests/unit/searchService.test.ts
git commit -m "feat(search): add fts5 trigram index with chinese substring and short-query fallback"
```

### Task 9: 应用壳迁移（保留原型安全基线）与 IPC 通道白名单

**Files:**
- Create: `src/shared/ipcChannels.ts`、`src/main/windowOptions.ts`、`src/main/index.ts`（由 `proto/mail-agent-ui/electron/main.cjs` 迁为 TS）、`src/preload/index.ts`（由 `electron/preload.cjs` 迁为 TS）
- Test: `tests/unit/windowOptions.test.ts`

- [x] **Step 1: 写失败测试**

```ts
// tests/unit/windowOptions.test.ts
import { describe, it, expect } from 'vitest'
import { buildWindowOptions, APP_SCHEME, APP_HOST } from '../../src/main/windowOptions'
import { IPC_CHANNELS } from '../../src/shared/ipcChannels'

describe('window security', () => {
  it('keeps prototype window size and PRD minimum bounds', () => {
    const opts = buildWindowOptions('/preload.cjs')
    expect(opts).toMatchObject({ width: 1440, height: 900, minWidth: 1024, minHeight: 640, show: false })
  })

  it('enables sandbox and context isolation and disables node integration', () => {
    const opts = buildWindowOptions('/preload.cjs')
    expect(opts.webPreferences).toMatchObject({
      sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true,
      spellcheck: false, backgroundThrottling: false, preload: '/preload.cjs',
    })
  })

  it('uses the prototype custom protocol for bundled assets', () => {
    expect(APP_SCHEME).toBe('mailagent')
    expect(APP_HOST).toBe('bundle')
  })

  it('whitelists domains with action naming and no wildcard', () => {
    expect(IPC_CHANNELS).toContain('accounts:list')
    expect(IPC_CHANNELS).toContain('mail:listMessages')
    expect(IPC_CHANNELS).toContain('agent:send')
    for (const c of IPC_CHANNELS) expect(c).toMatch(/^[a-z]+:[a-zA-Z]+$/)
    expect(IPC_CHANNELS).not.toContain('*')
  })
})
```

- [x] **Step 2: 运行确认失败**

Run: `npx vitest run tests/unit/windowOptions.test.ts`
Expected: FAIL

- [x] **Step 3: 写实现**

```ts
// src/shared/ipcChannels.ts
export const IPC_CHANNELS = [
  'accounts:list', 'accounts:save', 'accounts:test', 'accounts:oauthStart',
  'mail:listMessages', 'mail:getThread', 'mail:fetchBody', 'mail:applyAction',
  'send:queue', 'send:retry', 'send:cancel',
  'search:query', 'search:semantic',
  'ai:test', 'ai:usage',
  'agent:send', 'agent:stop', 'agent:confirmAction',
  'settings:get', 'settings:set',
] as const
export type IpcChannel = (typeof IPC_CHANNELS)[number]
```

```ts
// src/main/windowOptions.ts
export const APP_SCHEME = 'mailagent'
export const APP_HOST = 'bundle'

export interface WindowOptionsLike {
  width: number; height: number; minWidth: number; minHeight: number
  show: boolean; title: string; backgroundColor: string; autoHideMenuBar: boolean
  webPreferences: {
    preload: string; sandbox: boolean; contextIsolation: boolean; nodeIntegration: boolean
    webSecurity: boolean; spellcheck: boolean; backgroundThrottling: boolean
  }
}

export function buildWindowOptions(preload: string): WindowOptionsLike {
  return {
    width: 1440, height: 900, minWidth: 1024, minHeight: 640,
    show: false, title: 'Mail Agent', backgroundColor: '#fbfbfd', autoHideMenuBar: true,
    webPreferences: {
      preload, sandbox: true, contextIsolation: true, nodeIntegration: false,
      webSecurity: true, spellcheck: false, backgroundThrottling: false,
    },
  }
}
```

```ts
// src/preload/index.ts（原型 preload.cjs 的 TS 化：保留 getAppInfo，新增白名单 invoke）
import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS, type IpcChannel } from '../shared/ipcChannels'

const api = Object.freeze({
  getAppInfo: () => ipcRenderer.invoke('app:get-info'),
  invoke: (channel: IpcChannel, ...args: unknown[]) => {
    if (!(IPC_CHANNELS as readonly string[]).includes(channel)) {
      throw new Error(`Blocked ipc channel: ${channel}`)
    }
    return ipcRenderer.invoke(channel, ...args)
  },
})

contextBridge.exposeInMainWorld('mailAgent', api)
```

```ts
// src/main/index.ts（由 proto/mail-agent-ui/electron/main.cjs 逐条迁移，保留全部安全措施）
import { app, BrowserWindow, Menu, ipcMain, net, protocol, session, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { APP_SCHEME, APP_HOST, buildWindowOptions } from './windowOptions'

const APP_NAME = 'Mail Agent'
const isCapture = process.argv.includes('--capture')
const devServerUrl = process.env.VITE_DEV_SERVER_URL ?? ''
const DIST_DIR = path.resolve(__dirname, '..', 'renderer')
const PRELOAD = path.join(__dirname, '..', 'preload', 'index.cjs')
const SCREENSHOT_DIR = path.resolve(__dirname, '..', '..', 'screenshots')

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
])

app.setName(APP_NAME)
app.setPath('userData', path.join(app.getPath('appData'), 'MailAgent'))

if (!isCapture && !app.requestSingleInstanceLock()) {
  app.quit()
} else if (!isCapture) {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows()
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })
}

function registerAppProtocol(): void {
  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url)
    if (url.host !== APP_HOST) return new Response('Not Found', { status: 404 })
    let pathname = decodeURIComponent(url.pathname)
    if (!pathname || pathname === '/') pathname = '/index.html'
    const filePath = path.normalize(path.join(DIST_DIR, pathname))
    if (filePath !== DIST_DIR && !filePath.startsWith(DIST_DIR + path.sep)) return new Response('Forbidden', { status: 403 })
    return net.fetch(pathToFileURL(filePath).toString())
  })
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({ ...buildWindowOptions(PRELOAD), useContentSize: true })
  win.once('ready-to-show', () => {
    win.show()
    if (isCapture) win.focus()
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    const allowed = url.startsWith(`${APP_SCHEME}://${APP_HOST}/`) || (devServerUrl !== '' && url.startsWith(devServerUrl))
    if (!allowed) {
      event.preventDefault()
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    }
  })
  return win
}

async function loadApp(win: BrowserWindow): Promise<void> {
  if (devServerUrl) await win.loadURL(devServerUrl)
  else await win.loadURL(`${APP_SCHEME}://${APP_HOST}/index.html`)
}

async function runCapture(win: BrowserWindow): Promise<void> {
  // 迁移自原型 electron/main.cjs：按 §0.1 的 8 条 captureRoutes 逐路由截图，写 screenshots/*.png 与 capture-report.json
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })
  void win
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null)
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
  ipcMain.handle('app:get-info', () => ({
    name: APP_NAME, version: app.getVersion(), electron: process.versions.electron,
    chrome: process.versions.chrome, platform: process.platform, isDesktop: true,
  }))
  if (!devServerUrl) registerAppProtocol()
  const win = createWindow()
  await loadApp(win)
  if (isCapture) {
    await runCapture(win)
    app.quit()
  }
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
```

- [x] **Step 4: 构建并运行测试**

Run: `npx vitest run tests/unit/windowOptions.test.ts; npm run build; npm run typecheck; npm run lint`
Expected: PASS（4 passed）；`out/main/index.cjs`、`out/preload/index.cjs` 与 `dist/` 产出成功；typecheck 与 lint 无错误

- [x] **Step 5: 提交**

```bash
git add src/shared/ipcChannels.ts src/main/windowOptions.ts src/main/index.ts src/preload/index.ts tests/unit/windowOptions.test.ts
git commit -m "feat(shell): port prototype electron shell with hardened window and whitelisted ipc"
```

### Task 10: 回归全量测试并冻结 P1 基线

**Files:**
- Test: 本计划全部 `tests/unit/*.test.ts`

- [x] **Step 1: 运行全部单元测试、类型检查、lint 与构建**

Run: `npm test; npm run typecheck; npm run lint; npm run build`
Expected: 全部用例 PASS，typecheck / lint 退出码 0，`dist/`、`out/main/index.cjs`、`out/preload/index.cjs` 产出成功

- [x] **Step 2: 核对出口**

P1 出口：迁移 0001/0002 可重复执行；`MailWriteService` 是唯一写消息路径且有哈希与版本日志；Vault 在加密不可用时拒绝保存；FTS 中文子串命中且短查询回退；UI 原型已迁入 `src/renderer` 且 `@/` 别名与设计变量完整；应用壳保留原型安全基线（sandbox、contextIsolation、无 nodeIntegration、单实例锁、`mailagent://bundle/` 协议、权限拒绝、生产 CSP）；IPC 通道为白名单常量。

- [x] **Step 3: 提交基线并打标签**

```bash
git add -A
git commit -m "chore: freeze P1 foundation baseline"
git tag p1-foundation
```

---

## 5. 计划 P2：账号接入与收发引擎（详细任务）

**Files（本计划新建）：**
- 依赖新增：`imapflow`、`nodemailer`、`mailparser`、`@azure/msal-node`、`zod`；POP3 客户端自行基于 `node:net`/`node:tls` 实现（计划原引用的 `@node-pop3/pop3` 在 npm 不存在，改为自研并单测）
- `src/main/db/migrations/0003_p2_outbox_sync.ts`（P2 表：`outbox`、`pop3_uids`、`pending_ops`，并给 `folders` 增加 `last_uid`）
- `src/shared/errors.ts`、`src/main/adapters/connectivity.ts`、`src/main/adapters/imap/roleMap.ts`、`src/main/adapters/imap/ImapAdapter.ts`
- `src/main/workers/parse/mimeDepth.ts`、`src/main/workers/parse/parseTask.ts`、`src/main/workers/parse/parseWorker.ts`
- `src/main/services/sync/Backoff.ts`、`src/main/services/sync/ThreadResolver.ts`、`src/main/services/sync/SyncService.ts`
- `src/main/adapters/pop3/Pop3Client.ts`、`src/main/adapters/pop3/Pop3Adapter.ts`
- `src/main/adapters/graph/GraphClient.ts`、`src/main/services/auth/MicrosoftAuthService.ts`
- `src/main/services/send/SendErrorClassifier.ts`、`src/main/services/send/OutboxService.ts`、`src/main/adapters/smtp/SmtpSender.ts`
- `src/main/services/sync/PendingOpsService.ts`
- 测试：`tests/unit/*.test.ts`、`tests/integration/*.test.ts`、`doc/test/test_mailbox-compat-matrix.md`

**执行约定：** 每个任务严格 TDD（RED → GREEN → 提交）；协议适配器一律以"窄接口 + 可注入客户端工厂"实现，默认工厂包装真实库（`imapflow` / `nodemailer` / `mailparser` / `@azure/msal-node` / 自研 POP3），测试注入本地假实现或本地协议服务器，不访问公网。

### Task 1: 连通性校验器与错误分类

**Files:** `src/shared/errors.ts`、`src/main/adapters/connectivity.ts`；Test: `tests/unit/connectivity.test.ts`

- [x] **Step 1: 写失败测试**：覆盖 `classifyConnectError` 五类结果（`auth_failed` / `config_error` / `network_error` / `timeout` 及成功为 `ok`），以及 `ConnectivityTester.testImap/testSmtp/testPop3` 在假客户端下返回 `{ ok, category, detail, latencyMs }`；超时用例用 20ms 超时断言 `timeout`。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/connectivity.test.ts`
- [x] **Step 3: 写最小实现**：`ConnectivityCategory = 'ok' | 'auth_failed' | 'config_error' | 'network_error' | 'timeout'`；IMAP 探针执行 `connect → list → noop → logout`，SMTP 执行 `verify/NOOP`（`nodemailer` transport 的 `verify()`），POP3 执行 `USER/PASS → STAT → QUIT`；默认 30s 超时，错误按 `code`（`EAUTH`/`ECONNREFUSED`/`ENOTFOUND`/`ETIMEDOUT`/证书类）与消息关键词分类，证书不受信任归 `config_error` 且不提供忽略开关。
- [x] **Step 4: 运行测试** `npx vitest run tests/unit/connectivity.test.ts` 期望 PASS。
- [x] **Step 5: 提交** `feat(accounts): add connectivity tester with five-category error classification`

### Task 2: IMAP 适配器

**Files:** `src/main/adapters/imap/roleMap.ts`、`src/main/adapters/imap/ImapAdapter.ts`；Test: `tests/unit/imapAdapter.test.ts`

- [x] **Step 1: 写失败测试**：`mapImapRole` 按 `specialUse` 与名称表（Inbox/已发送/Sent/Drafts/草稿箱/Trash/已删除/Junk/垃圾邮件/Archive/归档）返回角色；`ImapAdapter` 用假客户端验证 `listFolders()` 映射 `remotePath/name/role/delimiter`；`fetchEnvelopes(folder, { fromUid, limit })` 走 `UID FETCH` 并返回统一 `RemoteEnvelope`（uid/messageId/inReplyTo/references/subject/from/to/cc/sentAt/size/flags/attachmentNames）；`fetchRawBody(folder, uid)` 用 `BODY.PEEK[]` 且 50MB 上限截断标记；`idle(onChange)` 触发增量回调。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/imapAdapter.test.ts`
- [x] **Step 3: 写最小实现**：默认工厂 `createImapFlowClient(config)` 包装 `imapflow`（SSL/STARTTLS、`logger: false`、连接超时 30s）；`ImapAdapter` 只依赖窄接口 `ImapClientLike`，完成信封归一化、附件名提取、`idle()` 事件映射（`exists`/`expunge`/`flags`）。
- [x] **Step 4: 运行测试** `npx vitest run tests/unit/imapAdapter.test.ts` 期望 PASS。
- [x] **Step 5: 提交** `feat(imap): add imap adapter with folder role mapping and envelope normalization`

### Task 3: MIME 解析 worker

**Files:** `src/main/workers/parse/mimeDepth.ts`、`parseTask.ts`、`parseWorker.ts`、`scripts/build-main.mjs`（新增 worker 入口）；Test: `tests/unit/mimeParse.test.ts`

- [x] **Step 1: 写失败测试**：用构造的 multipart 邮件断言 `parseMessage` 输出主题/正文纯文本/HTML/发件人/附件（文件名、类型、大小、内容）；`mimeDepth` 对嵌套 20 层以内返回真实深度、超过 20 层返回 `>20`；原始流超过注入的 `maxBytes` 时 `degradedFlags` 含 `oversized` 且丢弃附件；嵌套超限时 `degradedFlags` 含 `nested_too_deep`；`runParseTask` 对畸形输入不抛出未捕获异常（返回降级结果）。测试夹具为内联 MIME 字符串，不含真实邮箱数据。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/mimeParse.test.ts`
- [x] **Step 3: 写最小实现**：`DEFAULT_MAX_BYTES = 50 * 1024 * 1024`、`MAX_NESTING_DEPTH = 20`；`parseTask.ts` 用 `mailparser.simpleParser` 解析并应用上限；`parseWorker.ts` 为 `worker_threads` 入口，通过 `parentPort` 收发 `{ id, raw }` 并调用 `runParseTask`。
- [x] **Step 4: 运行测试** `npx vitest run tests/unit/mimeParse.test.ts` 期望 PASS。
- [x] **Step 5: 提交** `feat(parse): add mime parse task with size and nesting limits`

### Task 4: 首次同步、增量同步、会话归并与退避

**Files:** `src/main/db/migrations/0003_p2_outbox_sync.ts`、`src/main/services/data-access/MailWriteService.ts`（扩展可选字段与附件写入）、`src/main/services/sync/Backoff.ts`、`ThreadResolver.ts`、`SyncService.ts`；Test: `tests/unit/threadResolver.test.ts`、`tests/unit/syncService.test.ts`

- [x] **Step 1: 写失败测试**：`resolveThread` 优先按 `inReplyTo/references` 命中已有会话，其次按 `normalizeSubject` 归并，更新 `message_count/unread_count/last_message_at/last_snippet`；`SyncService.syncFolder` 首次同步取最近 500 封并写库（folder 的 `uidvalidity/uidnext/last_uid/sync_state` 正确）；增量只取 `last_uid+1:*`；`uidvalidity` 变化时置 `needs_resync` 并重拉 500 封、旧 UID 缺失消息标记删除；`Backoff.delayFor(attempt)` 为 `[5s,30s,2m,5m,15m]`；认证失败置账号 `auth_failed` 且不重试；网络错误达 5 次置 `offline`。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/threadResolver.test.ts tests/unit/syncService.test.ts`
- [x] **Step 3: 写最小实现**：迁移 0003 创建 `outbox`、`pop3_uids`、`pending_ops` 并 `ALTER TABLE folders ADD COLUMN last_uid INTEGER NOT NULL DEFAULT 0`；`MailWriteService.upsertMessage` 扩展可选 `messageId/uid/remoteId/from/to/cc/flags/bodyHtml/hasAttachments` 并保持既有调用兼容；`SyncService` 注入 `MailAdapter` 窄接口（`listFolders`、`fetchEnvelopes`、`fetchRawBody`）与 `ParseFn`，首次/增量/重同步全部经 `MailWriteService` 事务写库。
- [x] **Step 4: 运行测试** `npx vitest run tests/unit/threadResolver.test.ts tests/unit/syncService.test.ts` 期望 PASS。
- [x] **Step 5: 提交** `feat(sync): add initial and incremental sync with thread merge and backoff`

### Task 5: POP3 客户端、适配器与保留策略

**Files:** `src/main/adapters/pop3/Pop3Client.ts`、`src/main/adapters/pop3/Pop3Adapter.ts`、`src/main/services/sync/Pop3SyncService.ts`；Test: `tests/unit/pop3.test.ts`、`tests/integration/pop3Server.test.ts`

- [x] **Step 1: 写失败测试**：`Pop3SyncService` 用假 POP3 客户端验证 UIDL 去重（已存 UID 不再下载）、新邮件解析入库并写 `pop3_uids`、无 UIDL 时按 `messageId + sentAt + size` 去重、保留策略 `delete_now` 在写库成功后 `DELE`、`keep_days` 仅删除超期副本、`keep_forever` 不删；`tests/integration/pop3Server.test.ts` 用本地 `node:net` 假 POP3 服务器跑通 `Pop3Client` 的 `USER/PASS/STAT/UIDL/RETR/DELE/QUIT`。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/pop3.test.ts tests/integration/pop3Server.test.ts`
- [x] **Step 3: 写最小实现**：`Pop3Client` 基于 `node:net`/`node:tls` 实现行协议（含 30s 超时、单命令响应、多行 `.` 终止、STARTTLS `STLS`）；`Pop3SyncService` 只写收件箱文件夹，写库失败不执行 `DELE`。
- [x] **Step 4: 运行测试** 期望 PASS。
- [x] **Step 5: 提交** `feat(pop3): add pop3 client, adapter and retention-aware sync`

### Task 6: Graph 适配器与 Microsoft PKCE 授权

**Files:** `src/main/adapters/graph/GraphClient.ts`、`src/main/services/auth/MicrosoftAuthService.ts`；Test: `tests/unit/graphClient.test.ts`、`tests/unit/microsoftAuth.test.ts`

- [x] **Step 1: 写失败测试**：`GraphClient`（注入 `fetch`）验证 Bearer 头、`/me/mailFolders` 列文件夹并映射角色、`/messages/delta` 保存 `deltaLink`、`/me/sendMail`、PATCH 标记、POST move、429 按 `Retry-After` 重试且最多 2 次、5xx 重试、401 且刷新失败抛 `AuthExpiredError`；`MicrosoftAuthService` 验证 PKCE 生成（`code_verifier` 长 43–128、`code_challenge = base64url(sha256(verifier))`）、授权 URL 含正确 `client_id/redirect_uri/scope/code_challenge`、回调解析 code/state 并交换令牌、刷新得到的令牌写入 Vault 且不落明文。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/graphClient.test.ts tests/unit/microsoftAuth.test.ts`
- [x] **Step 3: 写最小实现**：`GraphClient` 处理 429 `Retry-After`（单测注入 `sleep`）与 5xx 重试；`MicrosoftAuthService` 基于 `@azure/msal-node` 的 `PublicClientApplication`（`authority: https://login.microsoftonline.com/common`）注入式封装，作用域 `Mail.ReadWrite Mail.Send Calendars.ReadWrite Contacts.ReadWrite offline_access User.Read`，令牌缓存序列化后经 `VaultService` 保存。
- [x] **Step 4: 运行测试** 期望 PASS。
- [x] **Step 5: 提交** `feat(graph): add graph client with retry and msal pkce auth with vault cache`

### Task 7: 发信队列状态机与错误分类

**Files:** `src/main/services/send/SendErrorClassifier.ts`、`OutboxService.ts`、`src/main/adapters/smtp/SmtpSender.ts`；Test: `tests/unit/sendQueue.test.ts`、`tests/integration/smtpServer.test.ts`

- [x] **Step 1: 写失败测试**：`classifySendError` 映射 `permanent`（5xx/收件人不存在/内容被拒）、`temporary`（4xx/429/网络）、`auth`（535/EAUTH）、`too_large`（EMSGSIZE/552）、`ambiguous`（DATA 后超时 `ETIMEDOUT`）；`OutboxService` 状态流转 draft→scheduled→queued→sending→sent；`temporary` 失败转 `retry_wait` 并设置退避 `next_attempt_at`，3 次耗尽转 `failed`；`permanent/auth/too_large` 直接 `failed` 并记录分类；`ambiguous` 转 `maybe_sent` 不自动重试；发送成功写已发送（APPEND 回调）失败时仍保持 `sent` 并记录 `sent_append_failed`；`tests/integration/smtpServer.test.ts` 用本地 `node:net` 假 SMTP 服务器验证 `SmtpSender` 真实投递与 5xx 分类。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/sendQueue.test.ts tests/integration/smtpServer.test.ts`
- [x] **Step 3: 写最小实现**：`OutboxService` 以持久化 `outbox` 行为唯一状态源（`state`、`attempts`、`next_attempt_at`、`last_error`、`smtp_message_id`），提供 `enqueue/claimDue/markSent/markFailed/handleError/confirmMaybeSent`；`SmtpSender` 用 `nodemailer.createTransport`（注入工厂）发信，并供 IMAP 账号调用 `APPEND` 到已发送文件夹（注入回调）。
- [x] **Step 4: 运行测试** 期望 PASS。
- [x] **Step 5: 提交** `feat(send): add outbox state machine, error classifier and smtp sender`

### Task 8: 本地标记操作同步队列

**Files:** `src/main/services/sync/PendingOpsService.ts`；Test: `tests/unit/pendingOps.test.ts`

- [x] **Step 1: 写失败测试**：`applyLocalAndEnqueue` 对 `seen/flagged/moved/deleted` 先更新本地 `messages.flags/folder_id` 并写 `pending_ops`；`flush(accountId, adapter)` 成功则删除操作，网络失败保留并递增 `attempts/next_attempt_at`；离线时停止后续操作并按退避重排；达到最大次数标记 `failed` 并保留 `last_error`；≥3 次认证失败直接抛 `AuthExpiredError` 交上层置 `auth_failed`。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/pendingOps.test.ts`
- [x] **Step 3: 写最小实现**：`PendingOpsService` 依赖窄接口 `MailOpsAdapterLike`（`markSeen/markFlagged/moveMessage/deleteMessage`）与 `Backoff`，所有本地变更与队列写入同一事务。
- [x] **Step 4: 运行测试** 期望 PASS。
- [x] **Step 5: 提交** `feat(sync): add pending ops queue for local flag changes and offline replay`

### Task 9: 集成测试、出口自查与兼容矩阵

**Files:** `tests/integration/protocols.test.ts`、`doc/test/test_mailbox-compat-matrix.md`、`scripts/build-main.mjs`；Test: 全量 `npm test`

- [x] **Step 1: 补集成测试**：本地 `node:http` Mock Graph 服务验证 `GraphClient` 全链路（列表、delta、发送、429 重试）；本地 SMTP/POP3 假服务器用例已由 Task 5/7 覆盖；真实 IMAP/外部邮箱用例以 `MAIL_AGENT_IT=1` 环境变量门控并在无环境时 `skip`，不访问公网。
- [x] **Step 2: 全量回归** `npm test; npm run typecheck; npm run lint; npm run build` 期望全部通过且 `out/main/index.cjs`、`out/preload/index.cjs` 与 worker 产物生成。
- [x] **Step 3: 兼容矩阵记录表** 新建 `doc/test/test_mailbox-compat-matrix.md`（含六项文档信息与变更记录），登记 QQ、163、126、Gmail、腾讯企业邮、网易企业邮、阿里企业邮、Outlook/M365 的握手/文件夹映射/发送状态，未实测项标"待实测"。
- [x] **Step 4: 出口自查** 逐条核对：首次同步 500 封、增量 `last_uid+1`、`uidvalidity` 变化重同步、五类错误分类、退避表、POP3 写库后删除、发信 9 状态与 5 类错误、`maybe_sent` 不自动重试、令牌只存 Vault。
- [x] **Step 5: 提交基线并打标签** `git tag p2-mail-engine`

## 6. 计划 P3：界面接入、邮件主界面与写信（详细任务）

**前置约定：**
- 每个任务先对照 `proto/mail-agent-ui` 对应路由与 `screenshots/` 基准图还原视觉，再把 `mock-data.ts` 数据源替换为 IPC；页面状态参数（`?view=empty`、`?view=loading`、`?view=offline`、`?state=send-failed` 等）映射为真实状态。
- 新增依赖：`zustand`、`@tanstack/react-virtual`、`dompurify`、`@tiptap/react`、`@tiptap/starter-kit`、`@tiptap/extension-link`、`@tiptap/extension-placeholder`。
- 数据模式开关：`isMockEnabled = import.meta.env.DEV || import.meta.env.VITE_USE_MOCK === '1'`；生产构建不注入 mock，`desktop:capture` 以 `VITE_USE_MOCK=1` 构建以对照原型 8 张基准图。
- 所有写操作走主进程 IPC 与既有 `MailWriteService`/`OutboxService`/`PendingOpsService`，渲染层不直连数据库；P4/P5 才实现的通道（`ai:*`、`agent:*`、`search:semantic`）由主进程返回 `{ ok:false, code:'NOT_AVAILABLE' }`，界面显示降级态。
- 每个任务 TDD（纯逻辑/契约测试先行）+ `npm run typecheck` + `npm run build` + 必要时 `desktop:capture` 对照；每任务一次提交。

**Files（本计划新建）：**
- `src/shared/ipcContracts.ts`、`src/main/ipc/registerHandlers.ts`
- `src/renderer/lib/ipc.ts`、`src/renderer/lib/mailView.ts`、`src/renderer/lib/sanitize.ts`、`src/renderer/lib/compose.ts`
- `src/renderer/stores/{mailStore,uiStore,settingsStore}.ts`
- `src/renderer/components/layout/AppShell.tsx`
- 测试：`tests/unit/ipcHandlers.test.ts`、`tests/unit/ipcClient.test.ts`、`tests/unit/mailView.test.ts`、`tests/unit/sanitize.test.ts`、`tests/unit/composeValidation.test.ts`、`tests/unit/mailStore.test.ts`

### Task 1: IPC 契约、主进程处理器与渲染层客户端

- [x] **Step 1: 写失败测试** `tests/unit/ipcHandlers.test.ts`：用内存库 + 假连通性/假发信适配器验证 `accounts:list`（不返回凭据）、`accounts:save`（密码写入 Vault，不落明文）、`mail:listMessages`（文件夹/筛选/排序/分页）、`mail:getThread`、`mail:applyAction`（已读/星标/移动/删除写 `pending_ops` 并同步本地）、`send:queue`（写 outbox）、`search:query`（命中 FTS）、`settings:get/set`；未注册通道（`ai:test`、`agent:send`、`search:semantic`）返回 `{ ok:false, code:'NOT_AVAILABLE' }`。`tests/unit/ipcClient.test.ts` 验证 `invoke` 在无 bridge 时抛 `DesktopBridgeUnavailableError`。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/ipcHandlers.test.ts tests/unit/ipcClient.test.ts`
- [x] **Step 3: 写最小实现**：`src/shared/ipcContracts.ts` 定义各通道请求/响应类型；`registerHandlers(db, deps)` 用 `ipcMain.handle` 注册全部白名单通道并在 `src/main/index.ts` 启动时调用（数据库路径为 `app.getPath('userData')/mail.db`，`VaultService` 使用 `safeStorage` 适配器）；`src/renderer/lib/ipc.ts` 封装 `window.mailAgent.invoke` 与 `getAppInfo()`。
- [x] **Step 4: 运行测试** 期望 PASS，`npm run typecheck` 通过。
- [x] **Step 5: 提交** `feat(ipc): add typed ipc contracts, main handlers and renderer client`

### Task 2: 状态分片与路由壳层

- [x] **Step 1: 写失败测试** `tests/unit/mailStore.test.ts`：mock 模式注入示例账号/文件夹/邮件；`selectVisibleMessages` 按文件夹、智能视图（全部/未读/星标/附件）、搜索词过滤与排序；`markSeenLocal` 仅更新本地状态，`setMode` 保持两主界面各自的选中邮件、滚动位置与写信草稿。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/mailStore.test.ts`
- [x] **Step 3: 写最小实现**：`stores/mailStore.ts`、`uiStore.ts`、`settingsStore.ts`（Zustand）；`App.tsx` 拆出 `AppShell`，`TopBar` 模式控件支持 `Ctrl+1`/`Ctrl+2`，`/screens` 仅在 `isMockEnabled || import.meta.env.DEV` 可访问；`mailView.ts` 提供过滤/排序纯函数。
- [x] **Step 4: 运行测试** 期望 PASS。
- [x] **Step 5: 提交** `feat(renderer): add zustand stores and dual-mode app shell`

### Task 3: 三栏骨架与可拖动布局

- [x] **Step 1: 写失败测试**：`tests/unit/mailView.test.ts` 覆盖布局宽度夹取纯函数（1024×640 下限三栏最小宽度不溢出、宽度记忆序列化/反序列化非法值回退默认）。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/mailView.test.ts`
- [x] **Step 3: 写最小实现**：`MailPage` 使用 `react-resizable-panels`，宽度写入 `app_settings`（`ui.mailLayout`），默认 1440×900 沿用原型比例；`left/center/right` 最小宽度约束保证 1024×640 无横向溢出。
- [x] **Step 4: 验证** 单测通过 + `npm run build`；用 `--capture` 检查 1024×640 与 1440×900 截图无溢出。
- [x] **Step 5: 提交** `feat(mail): add resizable three-pane layout with persisted sizes`

### Task 4: 左导航 MailSidebar

- [x] **Step 1: 写失败测试**：selectors 验证账号树（账号状态节点/同步进度/未读汇总）、系统文件夹按角色排序、自定义文件夹、标签、智能视图计数；空账号数组时 `shouldShowEmptyState` 为真。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/mailStore.test.ts`
- [x] **Step 3: 写最小实现**：`MailSidebar` 数据来自 `mailStore`（mock 或 `accounts:list`+`mail:listFolders`），支持账号状态节点（online/offline/syncing/auth_failed）、未读汇总、`?view=empty` 空状态（引导添加账号）；`AddAccountDialog` 触发入口从侧栏保留。
- [x] **Step 4: 运行测试** 期望 PASS。
- [x] **Step 5: 提交** `feat(mail): wire mail sidebar to store with account and folder states`

### Task 5: 邮件列表 MailListPane

- [x] **Step 1: 写失败测试**：`mailView.ts` 覆盖分页游标、排序（时间/发件人/主题）、密度切换状态、批量勾选集合、`nextPage` 合并去重。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/mailView.test.ts`
- [x] **Step 3: 写最小实现**：`MailListPane` 用 `@tanstack/react-virtual` 虚拟滚动；列表数据在 mock 模式取 `mock-data`，真实模式调 `mail:listMessages`（分页、文件夹、智能视图）；排序/密度/勾选/批量操作（已读/星标/移动/删除经 `mail:applyAction`）与批量简报入口（占位，P4 接入）；`?new=3` 新邮件提示条、`?view=loading` 骨架屏、`?view=offline` 离线横幅、文件夹空状态。
- [x] **Step 4: 运行测试** 期望 PASS，`--capture` 检查 02-mail 列表无布局回归。
- [x] **Step 5: 提交** `feat(mail): virtualize message list with filters, bulk actions and view states`

### Task 6: 阅读区 ReadingPane

- [x] **Step 1: 写失败测试** `tests/unit/sanitize.test.ts`：`sanitizeMailHtml` 移除 `<script>`、事件属性、`javascript:` 链接，保留排版标签；`rewriteRemoteImages` 将远程图片替换为阻止占位并给出外链清单；`isQuoteCollapsed` 与引用折叠切分纯函数；附件超限/未解析状态计算。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/sanitize.test.ts`
- [x] **Step 3: 写最小实现**：`sanitize.ts` 用 DOMPurify；`ReadingPane` 接 `mail:getThread`（mock 取原型数据），会话折叠与逐封展开、远程图片默认阻止并可"加载图片"、外链点击前展示完整目标、附件解析状态与下载按钮（占位：P6 下载）、ICS 邀请条展示、历史引用折叠、AI 工具条（摘要/AI 回复/问 Agent）按钮保留并在未配置时提示。
- [x] **Step 4: 运行测试** 期望 PASS，`--capture` 检查 03/04 阅读区。
- [x] **Step 5: 提交** `feat(mail): add sanitized reading pane with remote image blocking and quote folding`

### Task 7: AI 摘要与起草预览卡片

- [x] **Step 1: 写失败测试**：`ai:test`/`ai:usage` 未接入时 store 期望降级状态；卡片 props 纯函数（置信度标签、采样标记、过期标记）。
- [x] **Step 2: 运行确认失败**（新增用例）
- [x] **Step 3: 写最小实现**：`SummaryCard`、`DraftPreviewCard` 保留 `?panel=summary`/`?panel=draft` 原型布局，数据优先取消息 `ai_summary_json`（mock 用原型数据），未配置 AI 显示"未配置 AI 服务"降级提示与去设置入口；不伪造 AI 结果。
- [x] **Step 4: 运行测试** 期望 PASS，`--capture` 检查 05-mail-summary、06-compose-ai。
- [x] **Step 5: 提交** `feat(mail): wire summary and draft preview cards with ai-not-configured fallback`

### Task 8: 写信窗口 ComposePage

- [x] **Step 1: 写失败测试** `tests/unit/composeValidation.test.ts`：附件合计 ≤25MB、单封超大拒绝并提示、收件人邮箱格式校验、定时发送时间必须晚于当前、`canSend` 组合判定、发送失败后重试保留草稿。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/composeValidation.test.ts`
- [x] **Step 3: 写最小实现**：`ComposePage` 用 TipTap（StarterKit + Link + Placeholder）替换 `contentEditable`，保留原型全部工具栏与样式；模板选择与通讯录选择（mock 数据）、AI 草稿条与"包含 AI 生成内容"提示（降级）、AI 润色对比（降级）、附件 25MB 校验（前端校验 + IPC 透传大小）、定时发送、提交走 `send:queue`，`?state=send-failed` 渲染失败态与重试/改邮箱入口。
- [x] **Step 4: 运行测试** 期望 PASS，`--capture` 检查 04-compose-ai。
- [x] **Step 5: 提交** `feat(compose): migrate composer to tiptap with validation and outbox submission`

### Task 9: 搜索页基础态 SearchPage

- [x] **Step 1: 写失败测试** `tests/unit/mailView.test.ts` 新增：搜索命中高亮切分（subject/body_text/attachment_names）、命中原因标签文案、筛选参数构造（账号/文件夹/时间/附件/未读）。
- [x] **Step 2: 运行确认失败**
- [x] **Step 3: 写最小实现**：`SearchPage` 真实模式调 `search:query`（P2 `SearchService`），mock 模式用原型数据；关键词高亮、命中原因、筛选条、右侧预览、无结果态；语义态与高级构造器保留禁用入口（P4/P6）。
- [x] **Step 4: 运行测试** 期望 PASS，`--capture` 检查 07-search。
- [x] **Step 5: 提交** `feat(search): wire keyword search page with highlight and filters`

### Task 10: 添加账号对话框 AddAccountDialog

- [x] **Step 1: 写失败测试**：`tests/unit/composeValidation.test.ts` 或新增 `accountForm.test.ts` 覆盖 11 个预设填充（IMAP/SMTP/POP3 端点与安全类型）、`{user}` 占位地址生成、必填校验、测试连接结果映射到五类错误文案。
- [x] **Step 2: 运行确认失败**
- [x] **Step 3: 写最小实现**：`AddAccountDialog` 使用 `PROVIDER_PRESETS`（从 `src/shared/providerPresets.ts` 读取，11 个预设含 QQ/163/126/Gmail/Outlook/三大企业邮/custom），服务器折叠设置、测试连接调 `accounts:test` 显示分类结果、OAuth（Outlook）走 `accounts:oauthStart` 占位提示、CalDAV/CardDAV 折叠区保留（P6）、保存调 `accounts:save`；`?dialog=add-account` 可直达。
- [x] **Step 4: 运行测试** 期望 PASS。
- [x] **Step 5: 提交** `feat(accounts): align add-account dialog with provider presets and connectivity test`

### Task 11: 托盘、通知、单实例、mailto 与快捷键

- [x] **Step 1: 写失败测试**：`tests/unit/windowOptions.test.ts` 新增托盘/关闭行为纯函数（closeToTray 默认开启、首次关闭确认标记持久化到 app_settings、`mailto:` 参数解析为写信草稿）。
- [x] **Step 2: 运行确认失败**
- [x] **Step 3: 写最小实现**：主进程接入 `Tray`（模板复用应用图标）、`Notification` 新邮件提醒、单实例锁已有（保持）、`mailto:` 协议解析 → 打开主窗口并跳转 `/compose` 携带草稿；关闭到托盘首次确认并记忆；主窗口快捷键（`Ctrl+1/2`、`Ctrl+N` 写信、`Ctrl+F` 搜索、`Ctrl+R` 刷新）。
- [x] **Step 4: 验证** 单测 + `npm run build`；`--capture` 仍 8 张 0 错误。
- [x] **Step 5: 提交** `feat(shell): add tray, notifications, mailto handling and shortcuts`

### Task 12: 视觉与可访问性回归

- [x] **Step 1:** `desktop:capture` 以 `VITE_USE_MOCK=1` 构建生成 8 张 1440×900 基准图并与 `proto/mail-agent-ui/screenshots` 逐张对照（记录差异与修复）。
- [x] **Step 2:** 键盘走查：Tab 顺序、焦点可见环、`Esc` 关闭对话框、列表方向键移动选中；对比度 AA 检查（重点：次要文本、徽标、禁用态）。
- [x] **Step 3:** 100%–200% 缩放检查主界面与写信页不横向溢出（Electron `zoomFactor` 或窗口缩放）。
- [x] **Step 4:** 全量回归 `npm test; npm run typecheck; npm run lint; npm run build`，截图为证。
- [x] **Step 5:** 提交基线并打标签 `git tag p3-mail-ui`

- Task 1: 渲染层 IPC 客户端与状态分片（`src/renderer/lib/ipc.ts` 调 `window.mailAgent.invoke`；Zustand `mailStore`/`uiStore`/`settingsStore`；mock 数据按环境变量开关，去掉生产期 mock 注入）
- Task 2: 路由壳层与双主界面切换（`App.tsx` HashRouter、`TopBar` 模式控件、`StatusBar`、`Ctrl+1`/`Ctrl+2`；切换保持滚动、选中与输入草稿；`/screens` 仅开发模式可见）
- Task 3: 三栏骨架与可拖动布局（`react-resizable-panels`、宽度记忆；验证 1024×640 下限无横向溢出，默认 1440×900 沿用原型）
- Task 4: 左导航 `MailSidebar`（账号树、系统/自定义文件夹、标签、智能视图、未读汇总、同步进度、账号状态节点；空状态 `?view=empty`）
- Task 5: 邮件列表 `MailListPane` 接入真实数据（`mail:listMessages` 分页 + TanStack Virtual 虚拟滚动；排序/密度/勾选/批量操作/批量简报入口、新邮件提示条 `?new=3`、骨架屏 `?view=loading`、离线横幅 `?view=offline`、文件夹空状态）
- Task 6: 阅读区 `ReadingPane`（会话折叠与逐封展开、HTML 经 DOMPurify 清理渲染、远程图片阻止、外链先展示目标、附件解析状态与下载、ICS 邀请条、历史引用折叠、AI 工具条：摘要/AI 回复/问 Agent）
- Task 7: AI 摘要与起草预览卡片（`SummaryCard`、`DraftPreviewCard`，`?panel=summary`、`?panel=draft`；接 P4 接口，未配置 AI 时降级提示）
- Task 8: 写信窗口 `ComposePage`（独立路由窗口；TipTap 替换 `contentEditable`，保留原型全部工具栏与样式；模板选择、通讯录选择、AI 草稿条与"包含 AI 生成内容"提示、AI 润色对比、附件 25MB 校验、定时发送、失败态 `?state=send-failed`）
- Task 9: 搜索页基础态 `SearchPage`（关键词高亮、命中原因、筛选条、右侧预览、无结果态；语义态与高级构造器分别归 P4/P6）
- Task 10: 添加账号对话框 `AddAccountDialog` 对齐后端（11 个服务商预设、服务器设置、测试连接、OAuth、CalDAV/CardDAV、`?dialog=add-account`）
- Task 11: 托盘、通知、单实例、`mailto:` 唤起、关闭最小化到托盘的确认、主窗口快捷键
- Task 12: 视觉与可访问性回归（扩展 `desktop:capture` 生成 8 张基准图并与 `proto/mail-agent-ui/screenshots` 对照；键盘走查、焦点可见、对比度 AA、100%–200% 缩放）

## 7. 计划 P4：AI 基础（详细任务）

**前置约定：**
- 所有模型出站仅经 `AIGateway`；任何发往模型的正文、摘要、附件文本先经 `RedactionService`，返回进 UI/数据库前经 `restore`，映射只存在于本轮内存。
- API Key 只存 `VaultService`（`secret_ref`），`ai:providers:*` 返回与日志均不出现明文，界面仅显示后四位；测试连接与探测请求不写入正式 `ai_usage`。
- 任务路由固定四类：`agent_chat`、`summary_label`、`draft_polish`、`aggregate_report`；思考设置优先级：单次请求 → 任务路由 → 全局 `thinking_global_enabled/thinking_global_depth`（默认关闭 / `medium`）。
- 新增依赖：`openai`、`pdf-parse`、`mammoth`、`xlsx`；新增迁移 `0005_p4_ai`（`ai_providers`、`task_routes`、`ai_usage`、`attachment_texts`、`attachment_texts_fts`、`ai_jobs`、`ai_correction_samples`）。
- mock 模式保留原型 AI 数据与视觉；真实模式未配置 AI 时所有 AI 功能给出明确降级/配置入口，不伪造结果。
- 每个任务 TDD（纯逻辑/IPC/本地 Mock HTTP SSE 测试先行）+ `npm run typecheck` + `npm run build` + 每任务一次提交。

**Files（本计划新建）：**
- `src/main/db/migrations/0005_p4_ai.ts`
- `src/main/services/ai/{gateway.ts,thinkingProfiles.ts,redaction.ts,providerService.ts,usageService.ts,attachmentExtract.ts,summaryService.ts,draftService.ts,labelService.ts,semanticSearch.ts}`
- `src/main/workers/extract/`（附件文本提取 worker）
- `src/shared/aiContracts.ts`、`src/renderer/components/settings/AiSettingsPanel.tsx`
- 测试：`tests/unit/{gateway,thinkingProfiles,redaction,aiProviderService,aiUsage,attachmentExtract,summaryService,draftService,aiLabel,semanticSearch}.test.ts`、`tests/integration/aiSse.test.ts`

### Task 1: AIGateway 抽象与 OpenAI 兼容流式调用

- [x] **Step 1: 写失败测试**：`tests/unit/gateway.test.ts` 用本地 `node:http` Mock OpenAI SSE 服务覆盖：流式解析正文增量与 `usage`、`tool_calls` 增量累积、JSON 模式非法 JSON 自动重试 1 次并追加格式纠正消息、429/5xx/超时按 1s/3s 退避重试最多 2 次并尊重 `Retry-After`、`AbortSignal` 立即中止、连接 10s/首字/总时长超时分类；`tests/integration/aiSse.test.ts` 验证工具调用多 chunk 合并与 `[DONE]` 收尾。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/gateway.test.ts tests/integration/aiSse.test.ts`
- [x] **Step 3: 写最小实现**：`src/main/services/ai/gateway.ts` 定义 `AIGateway.chat({ provider, model, messages, tools?, responseFormat?, stream, signal, thinking?, taskType? })`，返回异步迭代器（`text`/`reasoning`/`tool_calls` 增量）与最终 `usage`；用 OpenAI 兼容 `baseURL + /chat/completions`（native fetch + SSE 解析，或 `openai` SDK 配置 `maxRetries:0`），不绑定特定厂商；`extractUsage` 支持 `prompt_tokens/completion_tokens` 与 `completion_tokens_details.reasoning_tokens` / `reasoning_tokens`，缺失按字符估算并标 `tokens_estimated=true`；错误分类 `auth/config/rate_limit/timeout/network/server/cancelled`。
- [x] **Step 4: 运行测试** 期望 PASS，`npm run typecheck` 通过。
- [x] **Step 5: 提交** `feat(ai): add OpenAI-compatible streaming gateway with retry matrix`

### Task 2: thinkingProfiles.ts 与能力探测

- [x] **Step 1: 写失败测试** `tests/unit/thinkingProfiles.test.ts`：关闭思考不发送任何思考参数；`shallow/medium/deep` 分别映射推理预算 512/2048/8192（或 `reasoning_effort` 等价档）；`deepseek`/`qwen`/`openai`/未知 profile 映射与 `mapped=false` 提示约束；`supports_thinking=no` 强制关闭并给降级提示；`reasoning_content`/`reasoning` 增量提取与 400 参数错误降级不重复重试；探测请求成功有思考→yes、400→no、其他错误→unknown；模型名关键词建议思考能力。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/thinkingProfiles.test.ts`
- [x] **Step 3: 写最小实现**：`src/main/services/ai/thinkingProfiles.ts` 导出常量、`resolveThinkingSettings({ request, route, global, provider })`、`buildThinkingParams(profile, depth, enabled)`、`extractReasoningDelta(delta, profile)`、`probeThinkingCapability(provider, model, probeFn)`、`suggestThinkingCapability(modelName)`、`THINKING_DISABLED_MESSAGE`；网关在 `supports_thinking=no` 或 400 参数错误时剥离思考参数重试一次并返回 `thinkingDegraded` 元信息。
- [x] **Step 4: 运行测试** 期望 PASS，`npm run typecheck` 通过。
- [x] **Step 5: 提交** `feat(ai): add thinking profiles, reasoning extraction and capability probing`

### Task 3: RedactionService 脱敏与还原

- [x] **Step 1: 写失败测试** `tests/unit/redaction.test.ts`：手机号 `1[3-9]\d{9}`、18 位身份证、16–19 位银行卡、邮箱替换为 `【手机号_1】` 风格占位并生成 mapping；同值复用同一占位、不同值递增编号；`restore` 还原全部占位并报告未还原占位 `unresolvedPlaceholders`；映射仅随调用内存返回不序列化；自定义规则与非法正则回退；不误伤普通数字（如日期）。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/redaction.test.ts`
- [x] **Step 3: 写最小实现**：`src/main/services/ai/redaction.ts` 导出 `redact(text, rules?) → { text, mapping }`、`restore(text, mapping) → { text, unresolvedPlaceholders }`、默认规则表与 `mergeRules`；AIGateway 发送前与汇总响应后统一接入，确保映射只在单次请求内存中存在。
- [x] **Step 4: 运行测试** 期望 PASS，`npm run typecheck` 通过。
- [x] **Step 5: 提交** `feat(ai): add in-memory redaction and placeholder restoration`

### Task 4: AI 配置 CRUD、连通性测试与任务路由

- [x] **Step 1: 写失败测试**：`tests/unit/aiProviderService.test.ts` 用内存库 + 假 Vault + 本地 Mock HTTP 验证 `ai_providers` CRUD（Key 写 Vault 不落库/不返回明文）、名称唯一 1–30 字、Base URL 归一化与 `http(s)://` 校验、默认配置不可停用/删除时提示指定新默认、`testConnection` 分类 401/403/404/429/400/网络/超时、`/models` 解析 `data[].id` 与 404/405 回退最小对话请求、`probeThinkingCapability` 结果写 `supports_thinking` 与 `last_test_result`、任务路由四类绑定/模型校验/停用配置回退默认、解析顺序与思考覆盖优先级。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/aiProviderService.test.ts`
- [x] **Step 3: 写最小实现**：迁移 `0005_p4_ai.ts` 建表；`providerService.ts` 实现 `listProviders`（脱敏返回 `keyLast4`）、`saveProvider`、`deleteProvider`、`testProviderConnection`、`listProviderModels`、`getTaskRoutes/setTaskRoute`、`resolveChatTarget({ taskType, providerId?, model?, thinking? })`；`registerHandlers` 将 `ai:test` 接真实配置并新增白名单通道 `ai:providers:list|save|delete|test|models`、`ai:routes:get|set`、`ai:settings:get|set`；`ipcContracts` 同步类型；测试连接/探测不写 `ai_usage`。
- [x] **Step 4: 运行测试** 期望 PASS，`npm run typecheck` + `npm run build:main`。
- [x] **Step 5: 提交** `feat(ai): add provider crud, connection tests and task routing`

### Task 5: 用量与费用统计

- [x] **Step 1: 写失败测试** `tests/unit/aiUsage.test.ts`：网关成功/失败/取消均写 `ai_usage`（失败 token 0、错误类型、耗时、思考 token/估算标记）；费用按输入/输出单价计算、未设单价为空；`getUsageSummary(period: today|7d|month)` 按本地时区统计今日/近 7 天/本月调用、token、费用及按配置/模型/任务分组；`exportUsageCsv` 字段完整含时间、配置、模型、任务、输入/输出/思考 token、费用、状态、耗时、错误类型；12 个月/50 万条清理边界。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/aiUsage.test.ts`
- [x] **Step 3: 写最小实现**：`usageService.ts` + 网关 `recordUsage` 挂钩；`ai:usage` 接入真实汇总并支持 `period/groupBy` 与 CSV 导出（新增 `ai:usage:export` 通道返回 CSV 文本/路径）；用量页不展示明文 Key。
- [x] **Step 4: 运行测试** 期望 PASS，`npm run typecheck` 通过。
- [x] **Step 5: 提交** `feat(ai): track ai usage, cost estimate and csv export`

### Task 6: 附件文本提取 worker

- [x] **Step 1: 写失败测试**：`tests/unit/attachmentExtract.test.ts` 覆盖 TXT/MD/CSV/HTML/PDF/DOCX/XLSX 提取（小样本/假解析器）、单附件 2MB 文本上限截断、单封累计 10MB 上限、加密/可执行/图片/无文本 PDF 标记 `skipped` 或 `failed` 并记原因、`attachment_analysis=false` 时清理文本并置 `skipped`、提取成功后 `attachments.text_status` 状态机与 `attachment_texts` 落库、哈希与 `content_hash/ai_version` 联动、`attachment_texts_fts` 索引同步。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/attachmentExtract.test.ts`
- [x] **Step 3: 写最小实现**：安装 `pdf-parse`/`mammoth`/`xlsx`；实现 `attachmentExtract.ts` 注入式解析器与状态机；`src/main/workers/extract/` worker + build-main 新增 `out/workers/extract.cjs`；`attachment_analysis` 开关读写 `app_settings` 并清理文本。
- [x] **Step 4: 运行测试** 期望 PASS，`npm run typecheck` + `npm run build:main`。
- [x] **Step 5: 提交** `feat(ai): extract attachment text in worker with limits and status machine`

### Task 7: SummaryService（单封/会话/批量 + 哈希缓存）

- [x] **Step 1: 写失败测试** `tests/unit/summaryService.test.ts`：单封正文 8k 截断保留首尾与引用；空正文返回明确错误不调用模型；会话默认最近 20 封 + 更早一句话摘要，超 10 封支持仅最近 5 封；批量每 10 封一组并发 2、最多 50 封、部分失败保留成功清单；附件文本预算单附件 2k/总计 8k 并标注来源；结果校验 JSON schema（要点 ≤5、引用合法、日期/金额抽取）并写 `message_ai_meta.summary_json/content_hash/ai_version`；哈希不一致判定过期、AI 不可用返回错误不伪造。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/summaryService.test.ts`
- [x] **Step 3: 写最小实现**：`summaryService.ts` 调 `AIGateway` + `TaskRoute summary_label`，发送前脱敏、返回后还原；结果落库并复用 `summaryFreshness/confidence` 渲染契约；`Pipeline` 在正文/附件变化时标 `ai_summary_stale=1`。
- [x] **Step 4: 运行测试** 期望 PASS，`npm run typecheck` 通过。
- [x] **Step 5: 提交** `feat(ai): add summary service with hash cache and attachment context`

### Task 8: DraftService（回复草稿、语气长度、润色翻译）

- [x] **Step 1: 写失败测试** `tests/unit/draftService.test.ts`：回复仅取最近 10 封并截断、语言跟随原邮件、信息不足输出占位符、清理"主题："前缀、绝不调用发送；语气 5 枚举与长度 3 枚举提示词与超长 30% 提示；润色/更正式/更简洁/扩写/翻译接口保留原意与称呼落款、单次 10k 字符超限拒绝、选中引用块默认不处理；生成失败不改变原文。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/draftService.test.ts`
- [x] **Step 3: 写最小实现**：`draftService.ts` 实现 `generateReply`、`writeFromScratch`、`rewriteSelection`，遵循 `draft_polish` 路由思考设置；输出纯文本/简单 HTML 并标记 `containsAi`；只返回预览不自动发送、不直接写库。
- [x] **Step 4: 运行测试** 期望 PASS，`npm run typecheck` 通过。
- [x] **Step 5: 提交** `feat(ai): add draft, reply and rewrite services`

### Task 9: AI 标签队列与重要度

- [x] **Step 1: 写失败测试** `tests/unit/aiLabel.test.ts`：队列每批 20 封、`stop_processing` 跳过、正文截断 1500 字、JSON 枚举/重要度/置信度 0–1/依据校验、置信度 <0.6 不写正式标签置 `needs_review`、来源标记 `AI` 不覆盖用户/规则标签、修正样例最多 20 条并进入少样本、关闭自动标签不再生成、AI 不可用降级关键词分类 `fallback`、重要度高进入智能视图。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/aiLabel.test.ts`
- [x] **Step 3: 写最小实现**：`labelService.ts` 实现持久化 `ai_jobs` 队列/扫描与单批处理、`ai_correction_samples` 修正读写与清空、关键词兜底映射；写 `message_ai_meta` 与标签关联，不覆盖用户标签；设置 key `ai.autoLabelEnabled`、`ai.correctionEnabled`。
- [x] **Step 4: 运行测试** 期望 PASS，`npm run typecheck` 通过。
- [x] **Step 5: 提交** `feat(ai): add ai labeling queue, confidence gating and fallback`

### Task 10: 语义搜索

- [x] **Step 1: 写失败测试** `tests/unit/semanticSearch.test.ts`：查询 <4 字走关键词；意图解析 JSON schema（timeRange/people/topics/attachment/actions/keywords/filters）校验与非法结果回退；6 秒超时/失败/无配置回退关键词并标 `fallback=true` 与提示文案；实体与别名匹配、actions 映射过滤；混合检索合并 `messages_fts`/`attachment_texts_fts`/`message_entities`/结构化条件并去重排序权重（附件名/主题 > 附件文本/AI 摘要 > 正文、时间衰减、星标、重要度）与命中原因；解析缓存 10 分钟键 `sha256(query+scope+data_version)` 与数据版本变化失效；候选 ≤50 可选重排禁止增删候选。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/semanticSearch.test.ts`
- [x] **Step 3: 写最小实现**：`semanticSearch.ts` 调 `agent_chat` 路由（低温度、JSON 模式、注入当前时间时区）解析意图并经脱敏/还原；`search:semantic` 与 `search:query mode=semantic` 接入真实实现并返回 `fallback/intent/cacheHit` 扩展字段；`registerHandlers` 更新。
- [x] **Step 4: 运行测试** 期望 PASS，`npm run typecheck` 通过。
- [x] **Step 5: 提交** `feat(ai): add semantic search with intent parsing and keyword fallback`

### Task 11: 隐私说明页与首次启用 AI 确认留痕

- [x] **Step 1: 写失败测试**：设置/供应商服务测试覆盖首次启用 AI 前必须 `ai.privacyAcceptedAt` 留痕；脱敏开关默认开启，关闭时必须 `confirmRedactionOff=true` 并写 `ai.redactionDisabledAt`；关闭附件分析清理 `attachment_texts.text`；隐私说明内容含出站地址范围、脱敏规则示例、日志/备份不含明文 Key 声明。
- [x] **Step 2: 运行确认失败**
- [x] **Step 3: 写最小实现**：`ai:settings:set` 校验首次启用/关闭脱敏/关闭附件分析规则；实现 `AiPrivacyDialog` 及设置页隐私说明入口（与 Task 12 路由联动）；所有写入留在 `app_settings` 审计键。
- [x] **Step 4: 运行测试** 期望 PASS，`npm run typecheck` 通过。
- [x] **Step 5: 提交** `feat(ai): require privacy acknowledgement and redaction confirmation`

### Task 12: SettingsPage AI 分组与 AiSettingsPanel

- [x] **Step 1: 写失败测试**：`tests/unit/aiSettingsView.test.ts` 覆盖配置列表表单校验（名称 1–30 唯一、URL http(s)、Key 1–512、模型名 1–100、单价 0–9999、未验证标记）、Key 仅后四位掩码、被路由引用配置删除提示、模型列表失败保留手动输入、任务路由跟随默认/覆盖思考恢复、用量汇总格式化、隐私确认流程纯函数。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/aiSettingsView.test.ts`
- [x] **Step 3: 写最小实现**：按 `proto/mail-agent-ui/src/components/settings/AiSettingsPanel.tsx` 还原 `/settings/ai`：配置列表（默认/启用/验证状态与后四位）、编辑配置抽屉/表单（测试连接、获取模型、单价、思考能力手动/探测、全局思考开关深度）、四类任务路由、用量图表与 CSV 导出、本地脱敏开关与隐私说明弹窗；真实模式全部经 IPC，mock 保留原型数据；`SettingsPage` 路由与原型一致。
- [x] **Step 4: 运行测试** 期望 PASS，`npm run typecheck`、`npm run build`；`--capture` 检查 `07-settings-ai.png` 无回归。
- [x] **Step 5: 提交** `feat(ai): implement ai settings panel with routes, usage and privacy`

### Task 13: SearchPage 语义态与后端联调

- [x] **Step 1: 写失败测试**：语义搜索视图纯函数覆盖意图标签（时间/人物/主题/附件/动作）、解析详情、排序说明、fallback 提示、`?semantic=1` 初始态；无配置/超时/空结果降级状态映射。
- [x] **Step 2: 运行确认失败**
- [x] **Step 3: 写最小实现**：`SearchPage` 语义开关在真实模式调用 `search:query mode=semantic`/`search:semantic`，展示意图解析折叠区、实体/过滤标签、排序说明与命中原因；解析不可用时显示"语义解析不可用，已展示关键词结果"并保留关键词结果；mock 模式保留原型语义态；`?semantic=1` 可直达。
- [x] **Step 4: 运行测试** 期望 PASS，`npm run typecheck`、`npm run build`；`--capture` 检查 `05-search.png` 无回归。
- [x] **Step 5: 提交** `feat(search): wire semantic search intent UI and fallback state`

## 8. 计划 P5：Agent 与多维聚合（详细任务）

**前置约定：**
- 新增迁移 `0008_p5_agent`：`v_agent_message_card`、`v_agent_thread`、`v_agent_sender_stats`、`v_agent_topic`、`v_agent_todo`、`v_agent_report`、`v_agent_attachment` 七个只读视图，以及 `agent_sessions`、`agent_messages`、`agent_actions`、`insights`、`reports`、`topics`、`topic_messages`、`todos`、`tool_audit_log` 九张表；视图与 DTO 字段对齐 `mock-data.ts` 的 `Email`/`Report`/`Session` 语义，不返回 `body_html`、凭据与内部路径。
- 所有 Agent 读取统一走 `QueryService`，所有写操作只生成 `agent_actions` 提案，用户确认后由 `MailOpsService` 调用既有 `MailWriteService`/`PendingOpsService` 执行；Agent 不得发送邮件、永久删除、修改账号配置。
- 所有模型出站继续经 `AIGateway`（`ProviderService.resolveChatTarget`）、`RedactionService` 与用量钩子；未配置/失败时有明确降级态，不伪造 AI 结果；mock 模式保留原型数据与视觉。
- 新增共享契约 `src/shared/agentContracts.ts`；新增 IPC 通道（白名单显式列出，命名符合 `^[a-z]+(:[a-zA-Z]+)+$`）：`agent:sessions`、`agent:session:get`、`agent:session:update`、`agent:session:delete`、`agent:sessions:clear`、`agent:send`、`agent:stop`、`agent:confirmAction`、`agent:action:retry`、`insights:list`、`insights:action`、`aggregate:query`、`aggregate:export`、`aggregate:topic:create`、`aggregate:topic:rename`、`aggregate:topic:delete`、`aggregate:topic:merge`、`aggregate:topic:move`、`reports:list`、`reports:get`、`reports:generate`、`reports:delete`、`reports:export`；新增推送 `agent:event`（preload 仅暴露该事件订阅）。
- 每个任务 TDD（纯逻辑/DB/IPC/本地 Mock SSE 测试先行）+ `npm run typecheck` + 每任务一次 Conventional Commit。

**Files（本计划新建）：**
- `src/main/db/migrations/0008_p5_agent.ts`
- `src/main/services/data-access/{ScopeGuard.ts,QueryService.ts}`
- `src/main/services/agent/{ToolRegistry.ts,MailOpsService.ts,AgentActionService.ts,AgentRuntime.ts,CitationValidator.ts}`
- `src/main/services/{InsightService.ts,AggregationService.ts,ReportService.ts}`
- `src/shared/agentContracts.ts`
- 测试：`tests/unit/{scopeGuard,queryService,toolRegistry,agentActionService,citationValidator,agentRuntime,insightService,aggregationService,reportService,agentView}.test.ts`、`tests/integration/agentTasks.test.ts`

### Task 1: QueryService 与 `v_agent_*` 视图、DTO、游标分页、超时与字段白名单

- [x] **Step 1: 写失败测试**：`tests/unit/queryService.test.ts` 用内存 SQLite + 迁移 0008 验证七个 `v_agent_*` 视图可查询且不含 `body_html`；`getMessageCards` 返回字段白名单 DTO（`fields` 传入 `bodyHtml`/未知字段抛 `FIELD_NOT_ALLOWED`）、游标分页稳定去重；`readMessages` 单封截断与总预算淘汰低优先级邮件；`getThread` 返回方向与未回复判定；`searchMessages` 支持关键词与注入的语义服务；`listResources` 分页；查询耗时超过 3 秒抛 `QUERY_TIMEOUT`（注入 `now` 模拟）；统一返回 `{data,total,truncated,dataAsOf,dataVersion,degraded,missingFields}`。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/queryService.test.ts`
- [x] **Step 3: 写最小实现**：新增迁移 `0008_p5_agent` 与 `src/shared/agentContracts.ts`（`AgentScope`、`AgentMessageCard`、`AgentThreadDto`、`QueryEnvelope<T>` 等）；实现 `QueryService` 只读方法：`getMessageCards`、`readMessages`、`getThread`、`searchMessages`、`aggregate`（时间/发件人/事件/洞察原料）、`getEntityOverview`、`listResources`、`getAttachmentTexts`、`listFolders`/`listLabels`；所有 SQL 参数绑定，字段白名单拒绝 `body_html`、凭据、内部路径；游标默认 50，结果带 `dataAsOf`/`dataVersion`/`degraded`；时间/发件人/事件统计与 `v_agent_*` 一致。
- [x] **Step 4: 运行测试** 期望 PASS，`npm run typecheck` 通过。
- [x] **Step 5: 提交** `feat(agent): add query service and agent read-only views`

### Task 2: ScopeGuard 范围下推与越权拒绝

- [x] **Step 1: 写失败测试**：`tests/unit/scopeGuard.test.ts` 覆盖默认范围“全部账号近 30 天、排除垃圾邮件与已删除”；账号/文件夹/时间/标签/选中邮件/会话范围的 SQL 下推与参数绑定；`includeJunkTrash` 纳入；`estimateScopeCount`；`assertIdsInScope` 对越界邮件返回结构化 `OUT_OF_SCOPE` 与 `deniedIds`，对不存在的 ID 返回 `NOT_FOUND`；写操作同样校验；大范围（>5000）标记 `tooLarge=true`；范围指纹稳定。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/scopeGuard.test.ts`
- [x] **Step 3: 写最小实现**：`src/main/services/data-access/ScopeGuard.ts` 导出 `normalizeScope`、`buildScopeSql`、`scopeFingerprint`、`scopeTags`、`estimateScopeCount`、`assertIdsInScope`、`assertRowInScope`；QueryService 所有读取方法内部强制调用范围下推，ToolRegistry 工具层再校验目标 ID；越权返回结构化错误，不执行任何读写。
- [x] **Step 4: 运行测试** 期望 PASS，`npm run typecheck` 通过。
- [x] **Step 5: 提交** `feat(agent): enforce scope guard with sql pushdown`

### Task 3: ToolRegistry 只读工具

- [x] **Step 1: 写失败测试**：`tests/unit/toolRegistry.test.ts` 验证工具清单与 JSON Schema（输入必填/类型/上限校验）；只读工具 `search_messages`（关键词/发件人/时间/文件夹/标签/未读/附件/limit）、`read_messages`（≤50 封、超限拒绝、截断标注）、`get_thread`、`aggregate_messages`（时间/发件人/事件）、`list_folders`、`list_labels`、`semantic_search`、`read_attachment_text`（≤10 个、未解析状态说明）、`get_entity_overview`、`create_draft`（只返回预览不写邮箱）、`create_report`（可选注入）、`summarize_messages`（可选注入）均正常返回；每个含邮件 ID 的工具传入范围外 ID 均返回 `OUT_OF_SCOPE` 且不泄露内容；`send_email`/`delete_permanently` 等禁用工具名直接拒绝并提示只能由用户手动完成；每次调用写 `tool_audit_log`（不记正文）。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/toolRegistry.test.ts`
- [x] **Step 3: 写最小实现**：`src/main/services/agent/ToolRegistry.ts` 导出 `TOOL_DEFINITIONS`、`FORBIDDEN_TOOL_NAMES`、`ToolRegistry`；`ToolRegistry.execute(name, args, ctx)` 做参数校验、禁用工具拒绝、范围校验、调用 QueryService/可选 DraftService/ReportService/SummaryService，捕获 `QueryServiceError`/`ScopeError` 转结构化结果；写工具返回 `{kind:'proposal_required', actionType, targets...}` 交给 Task 4 的 ActionService 创建提案，绝不在 Registry 内直接写库；审计记录写入 `tool_audit_log`。
- [x] **Step 4: 运行测试** 期望 PASS，`npm run typecheck` 通过。
- [x] **Step 5: 提交** `feat(agent): add tool registry with scoped read-only tools`

### Task 4: 写提案通道与 `agent_actions` 状态机

- [x] **Step 1: 写失败测试**：`tests/unit/agentActionService.test.ts` 覆盖：`propose` 校验允许的写工具（`apply_label`/`remove_label`/`move_messages`/`mark_messages`/`delete_to_trash`/`create_todo`）并拒绝禁用工具；影响上限 200 封，超过返回 `TOO_MANY_TARGETS`；目标必须在范围内；生成前 5 封预览、目标账号、风险提示；状态 `proposed`，`expiresAt = now + 10 分钟`；`confirm` 从未过期 `proposed` 执行并写 `confirmed_at/executed_at`，全部成功 `executed`，部分失败 `partial_failed` 并记录失败明细；`cancel` 置 `cancelled` 不产生任何邮件修改；过期后 `confirm` 置 `expired` 并拒绝执行；`create_todo` 写本地 `todos`；`apply_label`/`remove_label` 更新 `labels`/`message_labels` 且不覆盖其他来源标签；`move_messages`/`mark_messages`/`delete_to_trash` 走 `MailWriteService`/`PendingOpsService` 并写 `data_change_log`/`pending_ops`；`retryFailed` 仅重试失败目标；动作日志可按会话查询。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/agentActionService.test.ts`
- [x] **Step 3: 写最小实现**：新增 `MailOpsService`（`applyLabel`/`removeLabel`/`moveMessages`/`markMessages`/`deleteToTrash`/`createTodo`，使用 `MailWriteService`、`PendingOpsService`，按账号执行并汇总成功/失败明细）与 `AgentActionService`（`propose`/`confirm`/`cancel`/`expireStale`/`get`/`list`/`retryFailed`，状态机严格按 `proposed→confirmed→executed|partial_failed|failed`、`proposed→cancelled|expired`）；`MailOpsService` 对不在范围目标再次校验；不得提供发送或永久删除能力。
- [x] **Step 4: 运行测试** 期望 PASS，`npm run typecheck` 通过。
- [x] **Step 5: 提交** `feat(agent): add action proposals and confirmation state machine`

### Task 5: AgentRuntime 循环与 `agent:event` 事件流

- [x] **Step 1: 写失败测试**：`tests/unit/agentRuntime.test.ts` + `tests/integration/agentTasks.test.ts` 用本地 Mock SSE 服务覆盖：会话创建与首条消息前 20 字生成标题；用户消息先落库；系统提示包含角色/工具/范围/引用/隐私/当前日期与数据版本；流式 `reasoning_delta`→`agent:thinking_delta`、`text_delta`→`delta`；工具调用多个 chunk 合并→执行只读工具→`tool` 事件→追加 `role=tool` 消息继续请求；写工具→创建 `proposed` 提案→`actionCard` 事件→等待 `agent:confirmAction`（确认执行/取消继续对话）；`agent:stop` 中止并为 `interrupted`；未配置 AI 返回明确错误且不伪造结果；模型 8 轮/20 次工具上限停止并生成阶段总结；上下文预算 60k 字符裁剪保留选中与最近邮件；`agent:event` 汇总 `usage`/`done`/`error`；重启扫描 `streaming` 置 `interrupted`；`deriveAgentEvents` 与 reducer 纯函数覆盖；模型不支持工具调用格式时降级纯对话并标记提示。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/agentRuntime.test.ts tests/integration/agentTasks.test.ts`
- [x] **Step 3: 写最小实现**：`src/main/services/agent/AgentRuntime.ts` 实现 `run({sessionId, userText, scope, thinkingOverride, citedMessageIds, signal})` 异步事件生成器与 `stop(sessionId)`、`confirmAction` 代理、`recoverInterrupted()`；组装上下文（系统提示 + 最近 10 轮 + 用户消息 + 范围描述 + 带入邮件摘要 + 数据截至时间）；通过 `ProviderService.resolveChatTarget({taskType:'agent_chat', thinking})` 调 `AIGateway.chat`；处理 `reasoning`/`text`/`tool_calls` 增量并按事件推送；工具轮次/次数上限；写提案挂起等待确认并支持 10 分钟过期；最终文本经引用校验、`InsightService` 生成洞察后写入 `agent_messages`（含 reasoning/思考档位/token/模型）；更新 `agent_sessions.updated_at/last_message_at`；错误/取消保留已生成部分并置 `failed`/`interrupted`。
- [x] **Step 4: 运行测试** 期望 PASS，`npm run typecheck` 通过。
- [x] **Step 5: 提交** `feat(agent): implement agent runtime loop with streaming events`

### Task 6: CitationValidator 引用校验与剔除虚假编号

- [x] **Step 1: 写失败测试**：`tests/unit/citationValidator.test.ts` 覆盖 `[1]` 合法保留并映射可点击编号；模型返回不存在编号 `[99]` 被剔除；同一邮件重复引用保持同一编号；越权邮件 ID 不可进入引用表；兼容全角括号 `【1】`、`［1］`、`[ 1 ]` 格式；无有效引用段落改写为“未找到相关依据/无邮件依据”；收集本轮工具结果映射并按首次出现稳定编号；思考文本不参与引用解析；返回 `{text, citations, removed}` 结构；重复校验幂等。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/citationValidator.test.ts`
- [x] **Step 3: 写最小实现**：`src/main/services/agent/CitationValidator.ts` 导出 `buildCitationRegistry(toolResults)`、`validateCitations(text, registry)`、`validateStructuredText`、`formatCitationList`、`stripInvalidCitations`；支持多格式解析与归一化；非法编号剔除并从 registry 重新编号；报告/洞察生成后按段落校验，缺失引用的事实段落改写为明确无依据文案；思考内容永不传入校验。
- [x] **Step 4: 运行测试** 期望 PASS，`npm run typecheck` 通过。
- [x] **Step 5: 提交** `feat(agent): validate citations and strip invalid references`

### Task 7: 按原型实现 `AgentPage` 与 `ContextScopeDialog`

- [x] **Step 1: 写失败测试**：新增 `tests/unit/agentView.test.ts` 覆盖纯函数：会话按今天/昨天/更早分组与搜索过滤、首条消息标题 20 字截断、范围标签中文描述、大范围警告判定（>5000 封）、事件流 reducer（thinking/delta/tool/actionCard/insight/usage/done/error/interrupted）、`?state=empty/no-ai/error/interrupted` 与 `?cite=` 初始态、动作卡片状态映射、洞察忽略/有用无用状态映射、会话导出 Markdown 文本。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/agentView.test.ts`
- [x] **Step 3: 写最小实现**：新增 `src/renderer/lib/agentView.ts` 与 `src/renderer/stores/agentStore.ts`；`AgentPage` 真实模式接入 `agent:*`/`insights:action`/`agent:event` 订阅，支持会话新建/搜索/重命名/置顶/删除/导出/清空、上下文范围标签与 `ContextScopeDialog`（账号/时间/文件夹/标签/包含垃圾箱/仅选中邮件/大范围提示）、消息流（用户引用卡片、思考折叠耗时与 token、阶段状态、工具折叠卡片、引用编号、动作确认卡片含前 5 封预览与执行状态、建议与洞察卡片含优先级/置信度/引用/创建待办/据此起草/规则草稿/忽略/有用/无用）、思考开关与深度、停止生成、错误重试、中断重生成、右侧引用/动作/产物面板与用量卡片；未配置 AI 时历史会话可看、输入禁用并可跳配置；mock 模式保留原型演示数据；`?state=*`/`?dialog=scope`/`?cite=` 行为保持。
- [x] **Step 4: 运行测试** 期望 PASS，`npm run typecheck`、`npm run build`；`--capture` 检查 `03-agent.png` 无回归。
- [x] **Step 5: 提交** `feat(agent): wire agent page and scope dialog to real ipc`

### Task 8: InsightService 规则型与模型型洞察、采纳动作与有用/无用样例

- [x] **Step 1: 写失败测试**：`tests/unit/insightService.test.ts` 覆盖规则型洞察：未回复会话（统计与 `v_agent_thread` 一致）、临近截止（来自 `message_ai_meta.key_info_json`/`summary_json` 的 deadlines）、长期未联系发件人、承诺到期/金额待确认；每条附带有效引用、优先级、置信度、`source='rule'`；模型可用时补充 `source='model'` 归纳洞察，JSON 校验与重试 1 次，引用经 `CitationValidator` 校验，无有效引用的模型洞察不展示，模型文本与统计不一致时以统计为准；同目标去重；无邮件时明确说明；模型不可用/无配置降级为规则型并标注；采纳动作 `create_todo` 生成/执行确认提案、`draft` 返回草稿预览、`rule_draft` 返回预填规则草稿不启用、`ignore` 更新状态、`useful`/`useless` 记录本地样例表；`insights:list`/`insights:action` IPC 接入。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/insightService.test.ts`
- [x] **Step 3: 写最小实现**：`src/main/services/InsightService.ts` 实现 `generateForScope({scope, sessionId?, messageId?, reportId?, includeModel?})`：先生成规则型（读取 QueryService.aggregate('insight')、threads、deadlines、senders），再按需调用 `aggregate_report` 路由生成模型型，清洗 JSON、校验引用、去重写入 `insights`；实现 `list({sessionId?, reportId?, scope?, status?})`、`act(insightId, action, payload)`（通过 `AgentActionService` 创建/确认 todo 提案、调用 DraftService 返回预览、返回 ruleDraft、更新 `status` 为 ignored/accepted/useful/useless 并写本地样例），暴露 IPC。
- [x] **Step 4: 运行测试** 期望 PASS，`npm run typecheck` 通过。
- [x] **Step 5: 提交** `feat(insight): add rule and model insights with adoption actions`

### Task 9: 聚合服务与事件聚类、用户调整持久化

- [x] **Step 1: 写失败测试**：`tests/unit/aggregationService.test.ts` 覆盖：时间聚合按日/周/月正确分桶（跨周/跨月边界）、每桶邮件数/会话数/发件人数/主题与待办摘要（无模型时统计+主题词，模型可用时归纳并校验引用）、每桶最多 5 个主题、空桶不展示、无数据提示；发件人聚合按地址与域名，未回复判定为会话最后一条来自对方，公共邮箱域名（qq.com/163.com/gmail.com/outlook.com/hotmail.com/126.com/sina.com 等）排除，排序按邮件量/未回复数，>200 人展示前 100 并提示，显示名称取联系人/显示名+地址；事件聚类按主题核心词/参与人/14 天窗口聚类，同一会话只属一个事件，用户改名（1–50 字）、移入/移出会话、合并两事件、删除事件、创建事件持久化并设 `user_renamed`/`added_by=user`，再次聚合保留用户调整不覆盖，删除后会话回未分组；范围最多 2000 封，超出提示；模型不可用时按主题词命名标注来源；`aggregate:query` 与 topic IPC 接入。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/aggregationService.test.ts`
- [x] **Step 3: 写最小实现**：`src/main/services/AggregationService.ts` 实现 `query({dimension, scope, range?, granularity, sortBy?, includeModel?})` 返回时间线/发件人/事件/洞察四类；规则聚类器 `clusterTopics`（归一化主题核心词、停用词与日期数字剔除、Jaccard/编辑距离相似度、参与人重叠、14 天时间窗），合并已有 `topics`/`topic_messages` 用户调整；`createTopic`/`renameTopic`/`deleteTopic`/`mergeTopics`/`moveThreadToTopic`/`moveThreadOutOfTopic`；模型命名与摘要经 `aggregate_report` 路由、脱敏与引用校验，失败降级规则命名；`exportMarkdown(result)` 生成可复制/导出文本。
- [x] **Step 4: 运行测试** 期望 PASS，`npm run typecheck` 通过。
- [x] **Step 5: 提交** `feat(aggregation): add timeline sender and topic clustering services`

### Task 10: ReportService 两步生成、报告列表与 Markdown 导出

- [x] **Step 1: 写失败测试**：`tests/unit/reportService.test.ts` 覆盖：日报/周报/事件报告章节结构（日报：当日概览/重要邮件/需回复/待办与日期；周报：本周成果/进行中事项/风险与阻塞/下周待跟进/建议与洞察；事件报告：背景/时间线/关键决定/未决事项/风险/建议与洞察/建议下一步）；第一步大纲 JSON 校验失败重试 1 次，第二步逐节流式生成并校验引用；信息不足章节写“邮件中未找到相关依据”，不省略章节；每节引用校验与 `citation` 映射保存；摘要/事实只来自范围数据，60k 输入估算超限返回 `INPUT_TOO_LARGE`；范围 <3 封返回 `LOW_SOURCE_WARNING` 标记；模型失败/中断保留已完成章节并标 `status='partial'`；生成遵循 `aggregate_report` 路由思考档位；成功后写 `reports` 与 `insights` 并关联 `insight_ids_json`；报告数量上限 500；列表分页与类型过滤；导出文件名含类型与日期（如 `周报_20261222.md`），引用邮件变更标 `citationsStale`，已删除引用保留文本并标 `missing`；`reports:*` IPC 接入。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/reportService.test.ts`
- [x] **Step 3: 写最小实现**：`src/main/services/ReportService.ts` 实现 `generate({type, scope, range?, topicIds?, title?, thinking?})`（两步：大纲→逐节正文；流式进度回调；引用校验；洞察章节调用 `InsightService`；错误处理与部分结果保留）、`list({type?, limit?, cursor?})`、`get(id)`、`delete(id)`、`exportMarkdown(id)`、`regenerate` 复用 `generate`；报告引用快照 `content_hash` 校验生成 `citationsStale`/已删除标记；`v_agent_report` 与 IPC handlers 接入；替换 Agent `create_report` 工具实现。
- [x] **Step 4: 运行测试** 期望 PASS，`npm run typecheck` 通过。
- [x] **Step 5: 提交** `feat(report): generate two-step reports with citation checks`（`reports:*` IPC 随 Task 7/9/10 统一接入）

### Task 11: 按原型实现 `AggregationPage` 与 `ReportsPage`

- [x] **Step 1: 写失败测试**：新增 `tests/unit/aggregationView.test.ts` 覆盖纯函数：范围描述与默认近 7/30 天、日期范围解析、时间线/发件人/事件/洞察 DTO 到原型视图字段映射、公共域名判定、事件树展开状态、Markdown 复制/导出文本、报告类型标签映射、报告列表按类型过滤、报告详情章节与引用清单映射、引用已删除/过期标记文案、`/reports/:id` 缺失时回退。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/aggregationView.test.ts`
- [x] **Step 3: 写最小实现**：新增 `src/renderer/lib/aggregationView.ts`；`AggregationPage` 真实模式接入 `aggregate:query`、`aggregate:topic:*`、`insights:action`、`reports:generate`/`reports:list`，实现时间线/发件人/事件/洞察四页签、日期与分组（日/周/月）切换、统计范围弹窗（账号多选/起止日期/分组/报告类型/预计范围）、发件人域名聚合切换与排序、事件改名/移入移出/合并/删除/生成事件报告、报告预览与复制/导出/打开完整报告、空数据与错误降级；`ReportsPage` 真实模式接入 `reports:list/get/generate/delete/export`，支持类型过滤、打开 `/reports/:id`、章节渲染、引用点击定位邮件、重新生成、复制/导出、洞察采纳动作；mock 模式保留原型数据；`?tab=`/`?dialog=range` 行为保持。
- [x] **Step 4: 运行测试** 期望 PASS，`npm run typecheck`、`npm run build`；`--capture` 检查 `06-aggregation.png` 无回归。
- [x] **Step 5: 提交** `feat(aggregation): wire aggregation and reports pages to real ipc`

### Task 12: 双主界面切换、状态保持与 15 个任务脚本端到端测试

- [x] **Step 1: 写失败测试**：扩展 `tests/unit/agentView.test.ts`/新增 `tests/integration/agentTasks.test.ts`：`Ctrl+1`/`Ctrl+2` 与顶栏切换时邮件列表滚动位置、选中邮件、Agent 会话与消息滚动位置、未发送输入草稿保持；Agent 执行中切换界面任务继续并完成红点；阅读区“问 Agent”带入当前会话/多选邮件（≤20）并以引用卡片显示，点击回复引用跳回 `/mail?mail=`；无效/已删除引用显示不可打开；15 个真实办公任务脚本通过 Mock SSE + 本地数据：今日简报、本周周报、事件报告、未回复清单、按发件人汇总、报价事件整理、带附件语义检索、读附件文本、会话摘要与回复草稿、给 3 封邮件打标签（确认/取消）、移入归档、标记已读/星标、转到已删除（非永久）、创建待办、拒绝发送/永久删除、越权读取拒绝、范围过大提示、未配置 AI 降级、中断后重生成；全部脚本验证写操作 100% 经确认、引用合法、报告可定位、越权全部拦截。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/agentView.test.ts tests/integration/agentTasks.test.ts`
- [x] **Step 3: 写最小实现**：`AppShell`/`TopBar` 用 `uiStore` 槽位保存两界面状态并保持挂载或状态恢复，Agent 完成后在顶栏显示未读完成红点；`MailPage`/`MailListPane` 记录/恢复滚动位置与选中；`ReadingPane`/`MailListPane` 支持带入选中邮件到 `/agent?cite=...&cites=...`，`AgentPage` 读取并展示引用卡片、缺失引用降级；`agentStore` 保存输入草稿与滚动位置；补齐 15 个端到端脚本所用 IPC/服务装配；修复测试暴露的问题。
- [x] **Step 4: 运行全量验证** `npm test`、`npm run typecheck`、`npm run lint`、`npm run build`、`npm run desktop:capture`（8 张 0 错误，`03-agent.png`/`06-aggregation.png` 无回归）。
- [x] **Step 5: 提交** `feat(agent): preserve dual-view state and add task scripts`

## 9. 计划 P6 任务清单（效率与试用准备）

### Task 1: RuleEngine 纯函数求值、执行器与命中记录

- [x] **Step 1: 写失败测试**：新增 `tests/unit/ruleEngine.test.ts` 覆盖条件字段（发件人/收件人/主题/正文的包含/不包含/等于/开头/结尾、是否含附件、邮件大小 KB、收件时间早于/晚于/相对天数、是否来自通讯录）与全部/任一匹配、账号范围、规则排序与停止处理；校验规则名称 1–30 字唯一、条件/动作各 ≤10、规则总数 ≤200、互斥 `等于` 条件提示不可能同时满足；执行动作经 `MailOpsService` 写本地并入 `pending_ops`，失败动作跳过并记录其余继续；命中记录写 `rule_hits`、累计 `hit_count/last_hit_at`、仅保留最近 1000 条或 90 天；对现有邮件运行按批执行、发布进度、支持取消、同一规则对同一邮件不重复命中。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/ruleEngine.test.ts`
- [x] **Step 3: 写最小实现**：新增迁移 `0010_p6_rules`（`rules`/`rule_hits` 表与索引）、`src/shared/p6Contracts.ts` 规则 DTO 与输入类型、`src/main/services/rules/RuleEngine.ts` 纯求值与校验函数、`src/main/services/rules/RuleService.ts`（规则 CRUD/排序、命中记录清理、`executeForMessage`、`runExisting` 分批与取消）；邮件动作复用 `MailOpsService`，停用规则不执行，`stop_processing` 跳过后续规则并标记 AI 跳过，不触发规则递归。
- [x] **Step 4: 运行测试** `npx vitest run tests/unit/ruleEngine.test.ts` 通过，`npm run typecheck` 通过。
- [x] **Step 5: 提交** `feat(rules): add rule engine service and hit records`

### Task 2: 规则 IPC 与按原型实现 `RulesManager` / `/rules`

- [x] **Step 1: 写失败测试**：扩展 `tests/unit/ipcHandlers.test.ts` 或新增 `tests/unit/rulesIpc.test.ts` 覆盖 `rules:list/save/delete/reorder/hits/clearHits/runExisting` 与 AI 自动标签设置读写校验；新增 `tests/unit/rulesView.test.ts` 覆盖 DTO 与编辑表单互转、条件/动作摘要、命中时间与邮件跳转、运行现有邮件预计数量确认、进度/取消状态映射。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/rulesView.test.ts tests/unit/rulesIpc.test.ts`
- [x] **Step 3: 写最小实现**：新增 IPC 通道与 zod 校验、preload 白名单与主进程装配 `RuleService`；`src/renderer/lib/rulesView.ts`；`RulesPage` 按 `isMockEnabled` 保留 mock 并新增 `RulesManagerLive`：规则列表上下移动即时保存、启用开关、新建/编辑抽屉（条件/动作增删、全部/任一、停止处理）、保存前校验、命中记录抽屉（最近 100 条/跳邮件/清空确认）、对现有邮件运行确认/进度/取消、AI 自动标签与阈值/修正样例设置（写入 `ai.autoLabelOnStopProcessing` 等 `app_settings`）；mock 模式保持原型视觉。
- [x] **Step 4: 运行测试** 单测通过，`npm run typecheck`、`npm run build`，`--capture` 检查规则页与其余截图无回归。
- [x] **Step 5: 提交** `feat(rules): wire rules manager to rule service`

### Task 3: 通讯录 CRUD、分组、vCard/CSV 导入导出与 `ContactsPage`

- [x] **Step 1: 写失败测试**：新增 `tests/unit/contactsService.test.ts`/`tests/unit/contactsImport.test.ts` 覆盖联系人/分组 CRUD、分组单层与重名/系统视图、姓名与邮箱/电话校验、邮箱归一化去重与往来统计、删除分组保留联系人；vCard 3.0 多值解析、CSV 列映射、UTF-8/GBK 识别、预览前 20 条、全部新增/按邮箱合并更新/跳过重复、无邮箱且无电话计失败、单次 10000 条上限、导出默认文件名 `contacts_YYYYMMDD`；IPC 联系人通道校验。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/contactsService.test.ts tests/unit/contactsImport.test.ts`
- [x] **Step 3: 写最小实现**：新增迁移 `0011_p6_contacts`（`contacts`/`contact_groups`/`contact_group_members`）；实现 `src/main/services/contacts/ContactsService.ts` 与纯解析/导出 `src/main/services/contacts/vcardCsv.ts`（无新增外部依赖，按需 UTF-8 BOM/GBK 解码）；新增 IPC 通道 `contacts:list/save/delete/groups:save/groups:delete/importPreview/import/export/search` 并在主进程装配；`src/renderer/lib/contactsView.ts`；`ContactsPage` wrapper + `ContactsPageLive` 三栏工作台、搜索、分组管理、联系人表单抽屉、导入向导（`?dialog=import` 选择/预览/结果，失败明细下载）、导出 vCard/CSV、详情快捷“发邮件/新建日程/查看往来邮件”；mock 保持原型视觉。
- [x] **Step 4: 运行测试** 单测通过，`npm run typecheck`、`npm run build`，`--capture` 无回归。
- [x] **Step 5: 提交** `feat(contacts): add contacts service and wire contacts page`

### Task 4: 本地日历、ICS 邀请与 RRULE、`CalendarPage`

- [x] **Step 1: 写失败测试**：新增 `tests/unit/calendarService.test.ts`/`tests/unit/rrule.test.ts` 覆盖默认“我的日历”与多日历 CRUD/颜色、日程标题 1–100 字、结束不得早于开始、全天/提醒枚举、月/周/日窗口查询；RRULE 每天/每周/每月/每年/自定义间隔/COUNT/UNTIL 窗口展开且不落库展开实例；ICS `VEVENT` 解析摘要/时间/地点/组织者/参与人/提醒/UID/SEQUENCE/METHOD，REQUEST 加入、同 UID 按 SEQUENCE 更新、CANCEL 标记取消提示移除、TZID 时区转换；日程提醒到期查询；IPC 日历通道校验。
- [x] **Step 2: 运行确认失败** `npx vitest run tests/unit/calendarService.test.ts tests/unit/rrule.test.ts`
- [x] **Step 3: 写最小实现**：新增迁移 `0012_p6_calendar`（`calendars`/`calendar_events`）；实现 `src/main/services/calendar/RRule.ts` 纯展开与 `CalendarService.ts`（日历/日程 CRUD、窗口展开、ICS 解析与邀请加入/取消、提醒到期、来源邮件关联）；新增 IPC 通道 `calendar:list/save/delete/ranges/events/save/delete/icsPreview/icsApply/reminders` 并装配；`src/renderer/lib/calendarView.ts`；`CalendarPage` wrapper + `CalendarPageLive` 月/周/日视图、今天/前后导航、新建/编辑弹窗（`?dialog=event`）、ICS 邀请确认、冲突/取消提示；mock 保持原型视觉。
- [x] **Step 4: 运行测试** 单测通过，`npm run typecheck`、`npm run build`，`--capture` 无回归。
- [x] **Step 5: 提交** `feat(calendar): add calendar service and wire calendar page`

### Task 5: 待办、邮件转待办与 AI 提取确认

- [ ] **Step 1: 写失败测试**：新增 `tests/unit/todoService.test.ts` 覆盖待办 CRUD/完成/优先级/截止时间、标题 1–100 字、来源邮件存在性标记（删除后保留且不可打开）、同一邮件多个待办、同来源同标题重复提醒；从邮件一键创建默认取主题与摘要/日期识别；AI 提取 JSON 校验重试 1 次、无 AI 配置降级、预填字段标注来源并用户可改；`?dialog=ai-todo` 初始态与 IPC 校验。
- [ ] **Step 2: 运行确认失败** `npx vitest run tests/unit/todoService.test.ts`
- [ ] **Step 3: 写最小实现**：扩展共享契约与 `src/main/services/todos/TodoService.ts`（复用 `todos` 表，邮件转待办、AI 提取 `gateway.chatJson`、重复检测）；新增 IPC 通道 `todos:list/save/delete/fromMessage/extract/confirmExtract` 并在主进程装配；阅读区增加“转为待办”入口，日历页待办面板接入真实待办列表/勾选/编辑/打开来源；`CalendarPage`/`MailPage` 支持 `?dialog=ai-todo` 预填确认表单与批量创建。
- [ ] **Step 4: 运行测试** 单测通过，`npm run typecheck`、`npm run build`，`--capture` 无回归。
- [ ] **Step 5: 提交** `feat(todos): add todo service and email todo workflows`

### Task 6: EML/MBOX 流式迁移向导与 `MigrationPage`

- [ ] **Step 1: 写失败测试**：新增 `tests/unit/migrationService.test.ts` 覆盖 EML 单文件/文件夹递归、MBOX `From ` 边界与 `>From ` 转义、流式分批 100 封、文件分析数量/大小/预计耗时、重复判定 Message-ID 优先与主题+发件人+时间兜底、跳过/覆盖/保留两份策略、损坏条目计入失败清单不中断、取消保留已导入部分、导入来源标记 `import` 且不自动同步、失败 CSV 导出、总大小 10GB 上限与单条失败明细；IPC 迁移通道校验。
- [ ] **Step 2: 运行确认失败** `npx vitest run tests/unit/migrationService.test.ts`
- [ ] **Step 3: 写最小实现**：实现 `src/main/services/migration/MboxParser.ts` 纯流式解析与 `MigrationService.ts`（分析/导入/进度事件/取消/失败 CSV，复用 `mailparser` 与 `MailWriteService`，按账号文件夹写入并标记 `source='import'`）；新增 IPC 通道 `migration:analyze/start/cancel/exportFailures` 与事件进度；`MigrationPage` wrapper + `MigrationPageLive` 四步向导（`?step=1/2/3/4`：选择来源/预览/导入进度与暂停取消/完成报告与失败清单、可选联系人导入）；mock 保持原型视觉。
- [ ] **Step 4: 运行测试** 单测通过，`npm run typecheck`、`npm run build`，`--capture` 无回归。
- [ ] **Step 5: 提交** `feat(migration): add eml mbox import and wire migration page`

### Task 7: 搜索高级构造器、常用搜索与服务端搜索

- [ ] **Step 1: 写失败测试**：新增 `tests/unit/searchSyntax.test.ts`/`tests/unit/serverSearch.test.ts` 覆盖语法 `from:/to:/subject:/body:/has:attachment/is:unread/is:flagged/after:/before:/label:`、AND 与同字段 OR、错误位置与示例、构造器与文本互转；保存常用搜索名称/条件/上限 50/更新删除；服务端搜索每账号进度、最多返回 1000 封、离线跳过、30 秒超时返回部分、取消、IMAP `UID SEARCH`/Graph top 100 注入适配器、临时结果保存到本地；IPC 通道校验。
- [ ] **Step 2: 运行确认失败** `npx vitest run tests/unit/searchSyntax.test.ts tests/unit/serverSearch.test.ts`
- [ ] **Step 3: 写最小实现**：新增迁移 `0014_p6_saved_searches`（`saved_searches` 表）；实现 `src/main/services/search/SearchSyntax.ts` 纯解析/构造与 `savedSearches` 服务、`ServerSearchService.ts`（可注入协议适配器、进度/取消/超时、临时结果）；新增 IPC 通道 `search:saved:list/save/delete`、`search:server:start/cancel/saveLocal` 与进度事件；扩展 `src/renderer/lib/searchView.ts` 纯函数；`SearchPage` 真实模式接入高级构造器（`?advanced=1`）、保存/调用常用搜索、`?mode=server` 账号进度与结果来源、取消与保存到本地，mock 保留原型。
- [ ] **Step 4: 运行测试** 单测通过，`npm run typecheck`、`npm run build`，`--capture` 检查 `05-search.png` 无回归。
- [ ] **Step 5: 提交** `feat(search): add advanced and server search workflows`

### Task 8: 备份恢复与数据清除服务

- [ ] **Step 1: 写失败测试**：新增 `tests/unit/backupService.test.ts`/`tests/unit/dataPurge.test.ts` 覆盖备份包命名 `mailagent_backup_YYYYMMDD_HHmm.zip`、包含数据库导出/附件缓存/配置/规则/签名/标签/联系人/日历/待办/AI 元数据、明确排除密码/OAuth/API Key、manifest 校验（版本/文件哈希/统计概览）、恢复临时目录校验后替换、失败保持原数据不变、恢复后重建索引与需重新授权账号提示；数据清除占用统计、缓存只删本地非导入、凭据清除保留账号置需重登、全部清除标记文件与异常重启续清、二次确认短语校验。
- [ ] **Step 2: 运行确认失败** `npx vitest run tests/unit/backupService.test.ts tests/unit/dataPurge.test.ts`
- [ ] **Step 3: 写最小实现**：实现 `src/main/services/backup/ZipArchive.ts`（纯 Node zip 读写与 CRC 校验）或审计通过的归档实现、`BackupService.ts`（生成/预检/恢复/manifest/排除凭据/索引重建）、`DataPurgeService.ts`（占用统计/缓存/凭据/全部清除与标记恢复）；新增 IPC 通道 `backup:create/preview/restore`、`data:usage/clearCache/clearCredentials/clearAll` 并在主进程装配。
- [ ] **Step 4: 运行测试** 单测通过，`npm run typecheck`、`npm run build`。
- [ ] **Step 5: 提交** `feat(backup): add backup restore and data purge services`

### Task 9: `SettingsPage` 其余分组与即时生效

- [ ] **Step 1: 写失败测试**：新增 `tests/unit/settingsView.test.ts` 覆盖 settings 分组与 `?section` 路由映射（accounts/general/compose/rules/contacts-calendar/ai/privacy/data/about）、默认值与布尔/数字/下拉解析、恢复默认不删除账号数据、重启后生效标注、危险操作红色文案与确认、数据管理占用与清除流程、关于页版本/日志/诊断入口。
- [ ] **Step 2: 运行确认失败** `npx vitest run tests/unit/settingsView.test.ts`
- [ ] **Step 3: 写最小实现**：实现 `src/renderer/lib/settingsView.ts` 设置项定义与校验；`SettingsPage` wrapper + `SettingsPageLive`：左侧分组与搜索、右栏各分组表单（通用启动/托盘/通知/更新、写信默认/签名/模板、规则 AI 设置、通讯录自动收集与日历、隐私脱敏与隐私说明、数据管理备份/恢复/占用/清除、关于版本/日志/诊断/反馈），修改即时 `settings:get/set` 并广播；mock 保留原型与既有 `07-settings-ai` 视觉。
- [ ] **Step 4: 运行测试** 单测通过，`npm run typecheck`、`npm run build`，`--capture` 检查 `07-settings-ai.png` 无回归。
- [ ] **Step 5: 提交** `feat(settings): wire remaining settings sections`

### Task 10: 反馈入口、日志轮转脱敏与诊断包

- [ ] **Step 1: 写失败测试**：新增 `tests/unit/feedbackLogging.test.ts` 覆盖反馈仅本地写入与列表、诊断信息脱敏（邮箱掩码保留域名、不写正文/主题/凭据）、日志按天写入与 7 天清理、单日 50MB 截断并记录、AI 调用日志仅元数据、诊断包内容仅版本/系统/脱敏日志/数据库统计计数、导出前确认范围；IPC 校验。
- [ ] **Step 2: 运行确认失败** `npx vitest run tests/unit/feedbackLogging.test.ts`
- [ ] **Step 3: 写最小实现**：新增迁移 `0015_p6_feedback`（`feedback_entries` 表）；实现 `src/main/services/feedback/FeedbackService.ts`、`src/main/services/logging/LogService.ts`（按天轮转/脱敏/大小上限/清理，接管关键错误与 AI 元数据日志）、`DiagnosticsService.ts`（复用 ZipArchive 生成脱敏诊断包）；新增 IPC 通道 `feedback:submit/list`、`diagnostics:export/openLogs/clearLogs`；设置关于页与托盘反馈入口接入。
- [ ] **Step 4: 运行测试** 单测通过，`npm run typecheck`、`npm run build`。
- [ ] **Step 5: 提交** `feat(feedback): add local feedback logging and diagnostics`

### Task 11: 开源整理、移除生产 mock 入口与 NSIS 安装包

- [ ] **Step 1: 写失败测试/检查**：新增 `tests/unit/openSource.test.ts` 断言生产路由不暴露 `/screens` 与 mock 数据入口、许可证与第三方声明存在、密钥扫描脚本可发现测试密钥样例、打包配置包含 NSIS 目标与产物命名；运行全量测试建立基线。
- [ ] **Step 2: 运行确认失败** `npx vitest run tests/unit/openSource.test.ts`
- [ ] **Step 3: 写最小实现**：生产构建条件排除 `/screens` 与 mock 示例（`VITE_USE_MOCK` 仍支持截图验收）；新增 `LICENSE`、`THIRD_PARTY_NOTICES.md`、`README.md`、`scripts/scan-secrets.mjs`、Electron Builder/NSIS 配置与打包脚本说明；清理调试与临时产物。
- [ ] **Step 4: 运行验证** `npm test`、`npm run typecheck`、`npm run lint`、`npm run build`、`npm run desktop:capture`（8 张 0 错误，03/06 无回归）。
- [ ] **Step 5: 提交** `chore(release): prepare open source notices and packaging`

### Task 12: 兼容矩阵复测、安全自查、干净安装与试用反馈清单

- [ ] **Step 1: 编写检查清单与失败项测试**：更新 `doc/test/test_mailbox-compat-matrix.md` 真实服务商状态与复测记录模板；新增 `doc/test/test_p6-release-checklist.md` 覆盖 §0.1 壳层安全基线逐条核对（contextIsolation/nodeIntegration/sandbox/CSP/导航与外部链接拦截/权限）、干净环境安装验证步骤、试用者反馈清单与已知限制；任何未通过项列出复测命令与负责人。
- [ ] **Step 2: 运行安全自查脚本/检查**：执行密钥扫描、IPC 白名单与 preload 暴露面检查、依赖与日志脱敏抽查，记录结果。
- [ ] **Step 3: 修复自查发现的问题**（若有）并补测试；更新兼容矩阵与发布清单文档元数据与变更记录。
- [ ] **Step 4: 运行全量验证** `npm test`、`npm run typecheck`、`npm run lint`、`npm run build`、`npm run desktop:capture`（8 张 0 错误，03/06 无回归）。
- [ ] **Step 5: 提交** `docs(release): add compatibility security and trial checklists`

## 10. 自检

- **需求覆盖：** P1 覆盖技术方案 §2 技术选型、§4 数据模型与视图基础、§5.12.1 写路径与新鲜度、§7 凭据与窗口安全、§9.1 目录结构；P2–P6 清单逐项对应 PRD 第 7 章功能编号与第 12.3 里程碑，已核对无遗漏 P0 能力块。
- **UI 设计覆盖：** `proto/mail-agent-ui` 的 66 个界面/状态全部有归属：壳层与邮件 17 项 → P1 Task 9 + P3；写信 7 项 → P3 Task 8；搜索 5 项 → P3 Task 9（基础）+ P4 Task 13（语义）+ P6 Task 7（服务端/高级）；规则/联系人/日历/迁移 14 项 → P6 Task 2–6；Agent 与聚合 14 项 → P5 Task 7/11；设置中心 9 项 → P4 Task 12（AI）+ P6 Task 9；`/screens` 界面目录仅保留为开发与验收工具，P6 开源整理时移除生产入口。设置页与原型各路由（`/settings/:section`）对齐。
- **差异处理已闭环：** 与《技术方案》的 9 项差异（Electron/React/TS 版本、构建链、HTML 清理、虚拟滚动、TipTap、状态管理、窗口最小尺寸、暗色主题、新增依赖）均在 §0.1 表中给出处理结论；`tech_architecture.md` 待回写，回写前以本计划为准。
- **占位符扫描：** P1 的 10 个任务均给出可运行代码、精确路径与命令；P2–P6 明确标为"执行前展开"，不含伪代码或 TBD。
- **命名一致性：** `MailWriteService.upsertMessage`、`computeContentHash`、`nextVersion`、`VaultService.store/reveal/remove`、`SearchService.search/rebuildFts`、`normalizeSubject`、`getPreset`、`buildWindowOptions`、`APP_SCHEME`、`APP_HOST` 在全部任务中引用一致；表名与列名与技术方案 §4.2 一致；渲染层目录、路由与组件名与 `proto/mail-agent-ui/src` 一致。
