export const AI_PRIVACY_NOTICE_VERSION = '2026.12.29-r4'

export interface AiPrivacySection {
  id: string
  title: string
  body: string
}

export interface AiRedactionExample {
  label: string
  raw: string
  placeholder: string
}

export interface AiPrivacyNotice {
  version: string
  updatedAt: string
  title: string
  summary: string
  sections: AiPrivacySection[]
  outboundScope: string
  redactionExamples: AiRedactionExample[]
}

export const AI_PRIVACY_NOTICE: AiPrivacyNotice = {
  version: AI_PRIVACY_NOTICE_VERSION,
  updatedAt: '2026-12-29',
  title: '数据与隐私说明',
  summary: '首次启用 AI 前需阅读并确认；之后可随时从「AI 服务」或「隐私与安全」回看。',
  outboundScope:
    'AI 请求仅发送至你在「AI 服务与任务路由」中配置的模型服务方 Base URL（如 OpenAI、DeepSeek 或自建/本地网关），不向其他第三方地址发送数据。请求内容不包含邮箱账号、密码、OAuth 令牌或 API Key；已保存的 API Key 仅作为鉴权头发送至你所配置的模型服务方。',
  redactionExamples: [
    { label: '手机号', raw: '13800138000', placeholder: '【手机号_1】' },
    { label: '身份证', raw: '110101199001011234', placeholder: '【身份证_1】' },
    { label: '银行卡', raw: '6222020200112233445', placeholder: '【银行卡_1】' },
    { label: '邮箱', raw: 'name@example.com', placeholder: '【邮箱_1】' },
  ],
  sections: [
    {
      id: 'local',
      title: '1. 数据存放位置与内容',
      body: '邮件、附件缓存、AI 摘要、标签、全文与向量索引保存在本机 %APPDATA%/MailAgent 目录下的 SQLite 数据库与缓存文件中。邮箱密码、OAuth 令牌与 API Key 仅加密保存在 Windows 凭据保护区域（DPAPI）中，数据库只保存引用标识与后四位。除凭据外，本地邮件正文、主题、地址与索引当前以明文形式存储，依赖 Windows 账户权限与磁盘保护（建议为系统账户设置强密码并启用 BitLocker 等磁盘加密）。同步与回写链路会按天在本机 %APPDATA%/MailAgent/logs 生成排查日志并自动保留 7 天，日志字段包含账号标识、消息标识与服务器错误摘要，不写入邮件正文、密码、OAuth 令牌或 API Key，并对完整邮箱、手机号、证件号与令牌文本做脱敏。本地备份可通过“设置 → 数据管理”创建，备份包包含本地数据库与草稿暂存附件，不包含密码、OAuth 令牌或 API Key，且备份文件本身未加密，请妥善保管。清理附件提取缓存、清除全部凭据、清除全部本地数据、手动清理同步日志与导出诊断包可在设置中执行；诊断包包含脱敏日志、版本/计数与 AI 用量聚合，不包含邮件正文、主题、附件原文、凭据或完整邮箱地址，诊断包本身也未加密，请仅在可信渠道分享并手动删除。应用内反馈记录保存在本机数据库，提交文本会自动脱敏，不会自动上传；可复制、导出或在反馈页删除单条记录。',
    },
    {
      id: 'outbound',
      title: '2. 调用 AI 时发送的内容与接收方',
      body: '发起摘要、起草、标签、语义搜索、Agent 对话、洞察、事件聚合或报告等任务时，仅将完成任务所需的邮件正文、主题、发件人、摘要、工具结果、可提取附件文本或查询文本发送给你在「AI 服务与任务路由」中配置的模型服务方（例如 DeepSeek、OpenAI 或自建/本地网关）。出站地址范围仅限于你配置的 Base URL；不会发送邮箱账号凭据、本地路径或未授权的其他数据。',
    },
    {
      id: 'redaction',
      title: '3. 本地脱敏的作用与边界',
      body: '本地脱敏默认开启：发送前将正文、主题、发件人、摘要、附件文本、Agent 工具结果、语义搜索候选与查询、洞察及聚合/报告提示词中的手机号、身份证号、银行卡号与邮箱地址替换为占位标记（如 13800138000 → 【手机号_1】），模型返回后在本地还原；映射表仅在本次请求内存中存在，不落盘、不写日志。脱敏只作用于发送给模型的内容，不修改本地邮件。开启「仅脱敏附件文本」后仅对可提取附件文本脱敏，正文、主题、发件人、查询等其他内容不会脱敏；关闭脱敏前需二次确认风险；关闭后邮件原文将发送给所配置的模型服务方。',
    },
    {
      id: 'deletion',
      title: '4. 数据删除方式',
      body: '当前版本已提供的数据清理包括：清理附件提取缓存（删除已提取文本与对应索引并恢复附件提取状态）；关闭「分析附件内容」时自动清理提取文本；清除全部凭据（清除邮箱密码、OAuth 令牌与 AI API Key，账号和 AI 配置保留但需重新登录或授权）；清除全部本地数据与凭据（删除本地数据库、索引、草稿暂存附件、规则、模板、签名、联系人、日历、待办、设置、应用内反馈记录、同步日志、已下载更新包、未应用的恢复暂存与全部凭据，重启后回到初始引导；保存在其他目录的备份 ZIP 不会被删除）；删除 AI 服务配置时同步清除对应 API Key；手动清除同步日志；同步日志超过 7 天后自动清理。本地备份与恢复已提供，但备份不包含凭据，恢复后需重新输入或授权。以上清除操作均需在设置页确认，全部数据清除还需输入“清除”。已导出的诊断 ZIP 保存在用户选择的位置，需要手动删除；应用内反馈记录不会自动上传，可在反馈页删除单条记录或随全部数据清除一并删除。如需彻底删除全部本地数据，也可退出应用后手动删除 %APPDATA%/MailAgent 目录（操作不可恢复）。',
    },
  ],
}

export interface AiPrivacyAcceptanceState {
  privacyAcceptedAt: number | null
  privacyNoticeVersion: string | null
}

export function isAiPrivacyAccepted(state: AiPrivacyAcceptanceState): boolean {
  return state.privacyAcceptedAt !== null && state.privacyNoticeVersion === AI_PRIVACY_NOTICE_VERSION
}

export function aiPrivacyNoticeText(): string {
  return [AI_PRIVACY_NOTICE.outboundScope, ...AI_PRIVACY_NOTICE.sections.map((section) => section.body)].join('\n')
}
