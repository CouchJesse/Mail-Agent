import { Link, useNavigate } from 'react-router-dom'
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  LayoutGridIcon,
  SearchIcon,
  SparklesIcon,
} from 'lucide-react'
import { useMemo, useState } from 'react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group'
import { PageHeader } from '@/components/shared/bits'

type ScreenItem = {
  title: string
  desc: string
  to: string
  phase?: 'P0' | 'P1'
  hint?: string
}

type ScreenGroup = {
  title: string
  desc: string
  items: ScreenItem[]
}

const groups: ScreenGroup[] = [
  {
    title: '全局与壳层',
    desc: '双主界面切换、全局搜索、状态栏与快捷键提示。',
    items: [
      { title: '邮件主界面（默认三栏）', desc: '顶栏「邮件 | Agent」切换、全局搜索、写信、账号状态与设置入口。', to: '/mail', phase: 'P0' },
      { title: 'Agent 主界面', desc: '会话侧栏、对话流、上下文与产物面板、用量卡片。', to: '/agent', phase: 'P0' },
      { title: '状态栏 · 待同步队列', desc: '点击状态栏「待同步 0 项」查看离线队列面板。', to: '/mail', phase: 'P1', hint: '点击底部状态栏「待同步 0 项」' },
      { title: '状态栏 · 快捷键弹窗', desc: '点击状态栏「快捷键 ?」查看邮件操作快捷键。', to: '/mail', phase: 'P1', hint: '点击底部状态栏「快捷键」' },
      { title: '界面目录', desc: '本页：全部界面与状态的可达入口。', to: '/screens', phase: 'P0' },
    ],
  },
  {
    title: '邮件主界面与账号接入',
    desc: '三栏布局、文件夹与标签、阅读区、AI 摘要与起草、各类空/加载/离线状态与账号向导。',
    items: [
      { title: '默认三栏 · 王敏报价会话', desc: '账号树 / 文件夹 / 标签 / 智能视图，列表与阅读区联动。', to: '/mail?mail=m1', phase: 'P0' },
      { title: '空状态 · 尚未接入账号', desc: '首次启动引导：添加账号、导入已有邮件与三条产品特性。', to: '/mail?view=empty', phase: 'P0' },
      { title: '首次同步 · 加载骨架', desc: '首次同步各文件夹最近 500 封信封时的骨架屏。', to: '/mail?view=loading', phase: 'P0' },
      { title: '离线缓存 · 待同步提示', desc: '离线横幅 + 列表顶部提示 + 写操作排队。', to: '/mail?view=offline', phase: 'P1' },
      { title: '新邮件到达提示条', desc: '列表顶部「有 3 封新邮件」提示。', to: '/mail?new=3', phase: 'P1' },
      { title: '添加账号对话框', desc: '11 个服务商预设、服务器设置、测试连接、OAuth 与 CalDAV/CardDAV。', to: '/mail?dialog=add-account', phase: 'P0' },
      { title: 'AI 摘要卡片（会话级）', desc: '结论、关键要点带引用、待办创建、关键信息与附件解析说明。', to: '/mail?panel=summary&mail=m1', phase: 'P0' },
      { title: 'AI 起草预览', desc: '语气 / 长度 / 语言 / 快捷调整，插入编辑器、复制、保存草稿。', to: '/mail?panel=draft&mail=m1', phase: 'P0' },
      { title: '会议邀请（ICS）与历史引用', desc: '阅读区会议邀请条、加入日历弹窗与可折叠历史引用。', to: '/mail?mail=m8', phase: 'P1' },
      { title: '附件解析与未解析标注', desc: 'xlsx / pdf / 图片 / ICS 的解析状态与预览下载动作。', to: '/mail?mail=m1', phase: 'P0' },
      { title: '批量简报', desc: '在列表中勾选 2 封以上邮件后，工具栏出现「批量简报」。', to: '/mail', phase: 'P1', hint: '在列表左侧勾选 ≥2 封邮件，再点击工具栏「批量简报」' },
      { title: '文件夹空状态', desc: '切换到「已发送 / 草稿 / 归档」等空文件夹时的空状态。', to: '/mail', phase: 'P1', hint: '点击工作邮箱下的「已发送」文件夹' },
    ],
  },
  {
    title: '写信窗口',
    desc: '独立写信窗口：收件人校验、富文本工具栏、模板、AI 草稿与润色、附件、定时发送与失败提示。',
    items: [
      { title: '新邮件（空白）', desc: '完整写信窗口与富文本工具栏。', to: '/compose?mode=new', phase: 'P0' },
      { title: '回复 · AI 草稿已插入', desc: 'AI 草稿条、包含 AI 生成内容提示与引用原文。', to: '/compose?mode=reply&ai=1', phase: 'P0' },
      { title: '转发', desc: '转发主题与引用原文。', to: '/compose?mode=forward', phase: 'P0' },
      { title: '模板选择弹窗', desc: '搜索模板、分类、适用范围、插入模板。', to: '/compose?dialog=template', phase: 'P0' },
      { title: '通讯录选择收件人', desc: '多选联系人添加到收件人。', to: '/compose?dialog=contact', phase: 'P0' },
      { title: 'AI 润色与改写', desc: '润色 / 正式 / 简洁 / 扩写 / 翻译，原文与改写对比并替换。', to: '/compose?dialog=polish', phase: 'P1' },
      { title: '发送失败提示', desc: 'SMTP 550 收件人被拒收，草稿保留在本地发件箱。', to: '/compose?state=send-failed', phase: 'P1' },
    ],
  },
  {
    title: '搜索',
    desc: '关键词 + 语义搜索、服务端搜索、高级条件构造器、常用搜索与右侧预览。',
    items: [
      { title: '关键词搜索结果', desc: '关键词高亮、命中原因、筛选条与右侧预览。', to: '/search?q=报价', phase: 'P0' },
      { title: '语义搜索', desc: '意图解析标签、解析详情与优先级排序说明。', to: '/search?q=报价&semantic=1', phase: 'P1' },
      { title: '服务端搜索进度', desc: 'IMAP UID SEARCH / Graph 进度卡与取消。', to: '/search?q=报价&mode=server', phase: 'P1' },
      { title: '高级搜索构造器', desc: '全部满足 / 任一满足、条件行与搜索语法提示。', to: '/search?q=合同&advanced=1', phase: 'P1' },
      { title: '无结果空状态', desc: '建议重置筛选或搜索服务器。', to: '/search?empty=1&q=报价', phase: 'P1' },
    ],
  },
  {
    title: '规则、联系人、日历与迁移',
    desc: '规则编辑器与命中记录、AI 自动标签、通讯录导入、日历月周日视图与待办、四步迁移向导。',
    items: [
      { title: '规则列表与编辑器', desc: '顺序调整、条件 / 动作编辑、对现有邮件运行一次。', to: '/rules', phase: 'P0' },
      { title: '命中记录面板', desc: '在规则列表点击命中数字查看最近 100 条记录。', to: '/rules', phase: 'P0', hint: '点击列表「命中」数字' },
      { title: 'AI 自动标签与重要度', desc: '阈值滑块、修正样例、示例结果与停用提示。', to: '/rules', phase: 'P1' },
      { title: '通讯录工作台', desc: '分组 / 联系人列表 / 详情三栏，快捷动作与资料编辑抽屉。', to: '/contacts', phase: 'P1' },
      { title: '联系人导入向导', desc: 'vCard / CSV、编码、预览、重复策略与导入结果。', to: '/contacts?dialog=import', phase: 'P1' },
      { title: '新建 / 编辑联系人', desc: '点击「新建联系人」打开右侧表单抽屉。', to: '/contacts', phase: 'P1', hint: '点击右上「新建联系人」' },
      { title: '日程与待办 · 月视图', desc: '月历、待办面板与从邮件加入的会议邀请。', to: '/calendar', phase: 'P1' },
      { title: '日程 · 周视图', desc: '在日历页切换「周」查看 21–27 日一周。', to: '/calendar', phase: 'P1', hint: '点击工具栏「周」' },
      { title: '新建日程弹窗', desc: '标题、日期时间、全天、地点、参与人、提醒、重复。', to: '/calendar?dialog=event', phase: 'P1' },
      { title: '新建待办 / AI 提取待办', desc: 'AI 提取待办确认态：来源邮件、截止时间与优先级。', to: '/calendar?dialog=ai-todo', phase: 'P1' },
      { title: '迁移向导 · 步骤 1 选择来源', desc: 'EML / MBOX、目标账号文件夹、重复策略与文件分析。', to: '/migration', phase: 'P1' },
      { title: '迁移向导 · 步骤 2 预览', desc: '统计卡片、样本表格与重复策略提示。', to: '/migration?step=2', phase: 'P1' },
      { title: '迁移向导 · 步骤 3 导入中', desc: '进度条、成功 / 跳过 / 失败计数、暂停与取消。', to: '/migration?step=3', phase: 'P1' },
      { title: '迁移向导 · 步骤 4 完成', desc: '导入结果统计、失败清单与后续入口。', to: '/migration?step=4', phase: 'P1' },
    ],
  },
  {
    title: 'Agent 主界面与 AI 能力',
    desc: 'Agent 对话、思考过程、工具调用、动作确认、洞察、上下文面板、摘要 / 起草 / 聚合报告。',
    items: [
      { title: 'Agent 完整对话', desc: '思考折叠、只读工具卡片、引用、动作确认、洞察与右侧面板。', to: '/agent', phase: 'P0' },
      { title: '带引用邮件发起对话', desc: '从阅读区「问 Agent」带入邮件，输入区显示引用卡片。', to: '/agent?cite=m1', phase: 'P0' },
      { title: '新对话空状态', desc: '快捷指令入口与上下文范围说明。', to: '/agent?state=empty', phase: 'P0' },
      { title: '未配置 AI 服务', desc: '历史会话可查看、输入禁用，引导前往 AI 配置。', to: '/agent?state=no-ai', phase: 'P0' },
      { title: '请求失败与重试', desc: '连接超时错误态与重试 / 去设置动作。', to: '/agent?state=error', phase: 'P0' },
      { title: '中断恢复', desc: '应用关闭导致任务中断后的恢复卡片。', to: '/agent?state=interrupted', phase: 'P1' },
      { title: '编辑上下文范围', desc: '账号 / 时间 / 文件夹 / 标签 / 大范围警告与取前 50 封。', to: '/agent?dialog=scope', phase: 'P0' },
      { title: 'AI 聚合 · 时间线', desc: '四维聚合分析：时间线视图与右侧报告预览。', to: '/aggregation?tab=time', phase: 'P0' },
      { title: 'AI 聚合 · 发件人排行', desc: '发件人维度排行与未回复统计。', to: '/aggregation?tab=sender', phase: 'P1' },
      { title: 'AI 聚合 · 事件树', desc: '事件聚类、会话列表与生成事件报告。', to: '/aggregation?tab=events', phase: 'P0' },
      { title: 'AI 聚合 · 洞察', desc: '洞察卡片、引用、置信度与快捷动作。', to: '/aggregation?tab=insights', phase: 'P0' },
      { title: '编辑统计范围', desc: '账号多选、起止日期、分组依据、报告类型与大范围提示。', to: '/aggregation?dialog=range', phase: 'P1' },
      { title: '报告列表', desc: '日报 / 周报 / 事件报告筛选与卡片列表。', to: '/reports', phase: 'P0' },
      { title: '周报详情（含引用与洞察）', desc: '周报正文、引用邮件清单、建议洞察与导出。', to: '/reports/rep1', phase: 'P0' },
      { title: '事件报告详情', desc: '事件报告：背景 / 时间线 / 关键决定 / 未决事项 / 风险。', to: '/reports/rep2', phase: 'P1' },
      { title: '今日简报', desc: '日报详情：今日概览、重要邮件、待办与日期。', to: '/reports/rep3', phase: 'P0' },
    ],
  },
  {
    title: '设置中心',
    desc: '账号与协议、通用、写信、规则、通讯录与日历、AI 服务与任务路由、隐私与安全、数据管理、关于。',
    items: [
      { title: '账号与协议', desc: '账号状态、编辑配置抽屉、移除策略与 CalDAV / CardDAV。', to: '/settings/accounts', phase: 'P0' },
      { title: '通用设置', desc: '启动与后台、通知与托盘、外观主题（可切换深色）、更新。', to: '/settings/general', phase: 'P0' },
      { title: '写信设置', desc: '默认发件账号、签名管理、模板管理与附件上限。', to: '/settings/compose', phase: 'P0' },
      { title: '规则与过滤器（设置内）', desc: '复用规则管理工作台。', to: '/settings/rules', phase: 'P0' },
      { title: '通讯录与日历设置', desc: '自动收集陌生联系人、冲突策略、默认提醒与邀请处理。', to: '/settings/contacts-calendar', phase: 'P1' },
      { title: 'AI 服务与任务路由', desc: '服务配置列表、编辑配置、任务路由、用量图表、本地脱敏。', to: '/settings/ai', phase: 'P0' },
      { title: '隐私与安全', desc: '脱敏开关、凭据安全、日志诊断与数据与隐私说明弹窗。', to: '/settings/privacy', phase: 'P0' },
      { title: '数据管理', desc: '存储占用、备份与恢复、导入导出、清除全部数据二次确认。', to: '/settings/data', phase: 'P0' },
      { title: '关于', desc: '版本、检查更新、开源许可、诊断工具与恢复默认设置。', to: '/settings/about', phase: 'P1' },
    ],
  },
]

export function ScreensPage() {
  const navigate = useNavigate()
  const [query, setQuery] = useState('')

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return groups
    return groups
      .map((g) => ({
        ...g,
        items: g.items.filter(
          (item) =>
            item.title.toLowerCase().includes(q) ||
            item.desc.toLowerCase().includes(q) ||
            item.to.toLowerCase().includes(q)
        ),
      }))
      .filter((g) => g.items.length > 0)
  }, [query])

  const total = groups.reduce((sum, g) => sum + g.items.length, 0)

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        icon={<LayoutGridIcon className="size-4" />}
        title="界面目录"
        description="Mail Agent V1.0 全部 UI 界面与交互状态（供开发对照实现）；所有界面使用真实 shadcn/ui 组件与本地模拟数据"
        actions={
          <Button variant="outline" size="sm" onClick={() => navigate('/mail')}>
            <ArrowLeftIcon data-icon="inline-start" />
            返回邮件
          </Button>
        }
      />

      <div className="app-scroll min-h-0 flex-1 overflow-y-auto bg-background p-4">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 pb-8">
          <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-3">
            <InputGroup className="h-8 min-w-64 max-w-md flex-1">
              <InputGroupAddon>
                <SearchIcon />
              </InputGroupAddon>
              <InputGroupInput
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索界面名称、描述或路由…"
              />
            </InputGroup>
            <Badge variant="secondary">共 {total} 个界面 / 状态</Badge>
            <Badge variant="outline">P0 核心 · P1 增强</Badge>
            <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <SparklesIcon className="size-3.5 text-primary" />
              数据均为本地模拟；弹窗、抽屉、切换等交互可直接操作
            </span>
          </div>

          {filtered.map((group) => (
            <section key={group.title} className="flex flex-col gap-2.5">
              <div className="flex flex-wrap items-baseline gap-2">
                <h2 className="text-sm font-semibold">{group.title}</h2>
                <span className="text-[11px] text-muted-foreground">{group.desc}</span>
                <Badge variant="outline" className="ml-auto text-[10px]">
                  {group.items.length} 项
                </Badge>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                {group.items.map((item) => (
                  <Card
                    key={item.title}
                    size="sm"
                    className="group gap-2 py-3 transition-colors hover:border-primary/50"
                  >
                    <CardHeader>
                      <CardTitle className="flex items-start justify-between gap-2 text-[13px]">
                        <Link to={item.to} className="hover:underline">
                          {item.title}
                        </Link>
                        <Badge
                          variant={item.phase === 'P0' ? 'default' : 'outline'}
                          className="shrink-0 text-[10px]"
                        >
                          {item.phase ?? 'P0'}
                        </Badge>
                      </CardTitle>
                      <CardDescription className="text-xs leading-relaxed">
                        {item.desc}
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-1.5">
                      {item.hint && (
                        <span className="text-[11px] text-warning">操作提示：{item.hint}</span>
                      )}
                      <Link
                        to={item.to}
                        className="flex items-center justify-between gap-2 rounded-md border bg-muted/30 px-2 py-1 font-mono text-[10px] text-muted-foreground transition-colors group-hover:bg-accent group-hover:text-accent-foreground"
                      >
                        <span className="truncate">{item.to}</span>
                        <ArrowUpRightIcon className="size-3 shrink-0" />
                      </Link>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </section>
          ))}

          {filtered.length === 0 && (
            <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
              未找到匹配「{query}」的界面，尝试换一个关键词。
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
