import { useState } from 'react'
import {
  ArrowDownIcon,
  ArrowUpIcon,
  PlusIcon,
  SparklesIcon,
  Trash2Icon,
} from 'lucide-react'
import { toast } from 'sonner'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Separator } from '@/components/ui/separator'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { rules as initialRules, type Rule } from '@/lib/mock-data'
import { cn } from '@/lib/utils'
import { isMockEnabled } from '@/lib/env'
import { RulesManagerLive } from '@/components/rules/RulesManagerLive'

const conditionFields = ['发件人', '收件人', '主题', '正文', '是否含附件', '邮件大小', '收件时间', '是否来自通讯录']
const operators = ['包含', '不包含', '等于', '开头是', '结尾是', '是', '否', '大于', '小于', '早于', '晚于']
const actionTypes = ['移动到', '复制到', '打标签', '标记已读', '加星标', '标记为垃圾邮件', '删除', '停止处理后续规则']
const folders = ['账单', '项目', '归档', '推广', '客户-王敏']
const labelNames = ['待处理', '账单', '项目', '客户-王敏', '推广']

function emptyRule(order: number): Rule {
  return {
    id: `r-${Date.now()}`,
    order,
    name: '',
    account: '全部账号',
    enabled: true,
    match: 'all',
    conditions: [{ field: '发件人', operator: '包含', value: '' }],
    actions: [{ type: '移动到', value: folders[0] }],
    stopProcessing: false,
    hits: 0,
    lastHit: '—',
  }
}

function summarizeCondition(rule: Rule) {
  return rule.conditions
    .map((c) => `${c.field}${c.operator}${c.value ? `「${c.value}」` : ''}`)
    .join(rule.match === 'all' ? ' 且 ' : ' 或 ')
}

function summarizeAction(rule: Rule) {
  return rule.actions
    .map((a) => (a.value ? `${a.type}「${a.value}」` : a.type))
    .join(' + ')
}

export function RulesManager() {
  if (isMockEnabled) return <RulesManagerMock />
  return <RulesManagerLive />
}

export function RulesManagerMock() {
  const [rules, setRules] = useState<Rule[]>(initialRules)
  const [selectedId, setSelectedId] = useState<string>(initialRules[0].id)
  const [draft, setDraft] = useState<Rule>(initialRules[0])
  const [isNew, setIsNew] = useState(false)
  const [hitOpen, setHitOpen] = useState(false)
  const [runOpen, setRunOpen] = useState(false)
  const [aiEnabled, setAiEnabled] = useState(true)
  const [threshold, setThreshold] = useState([60])
  const [clearSamplesOpen, setClearSamplesOpen] = useState(false)

  function pickRule(rule: Rule) {
    setSelectedId(rule.id)
    setDraft(structuredClone(rule))
    setIsNew(false)
  }

  function startNew() {
    const next = emptyRule(rules.length + 1)
    setSelectedId(next.id)
    setDraft(next)
    setIsNew(true)
  }

  function saveDraft() {
    if (!draft.name.trim()) {
      toast.error('请填写规则名称（1–30 字且唯一）')
      return
    }
    if (draft.actions.length === 0) {
      toast.error('请至少添加一个动作')
      return
    }
    if (isNew) {
      setRules((prev) => [...prev, { ...draft, order: prev.length + 1 }])
      setIsNew(false)
      toast.success(`规则「${draft.name}」已保存，将作用于之后收到的新邮件`)
    } else {
      setRules((prev) => prev.map((r) => (r.id === draft.id ? draft : r)))
      toast.success(`规则「${draft.name}」已更新`)
    }
  }

  function moveRule(id: string, dir: -1 | 1) {
    setRules((prev) => {
      const index = prev.findIndex((r) => r.id === id)
      const target = index + dir
      if (index < 0 || target < 0 || target >= prev.length) return prev
      const next = [...prev]
      const [item] = next.splice(index, 1)
      next.splice(target, 0, item)
      return next.map((r, i) => ({ ...r, order: i + 1 }))
    })
    toast.success('规则顺序已调整并即时保存')
  }

  function updateCondition(index: number, patch: Partial<Rule['conditions'][number]>) {
    setDraft((prev) => ({
      ...prev,
      conditions: prev.conditions.map((c, i) => (i === index ? { ...c, ...patch } : c)),
    }))
  }

  function updateAction(index: number, patch: Partial<Rule['actions'][number]>) {
    setDraft((prev) => ({
      ...prev,
      actions: prev.actions.map((a, i) => (i === index ? { ...a, ...patch } : a)),
    }))
  }

  function addAction() {
    setDraft((prev) => ({
      ...prev,
      actions: [...prev.actions, { type: '打标签', value: labelNames[0] }],
    }))
  }

  return (
    <div className="app-scroll flex h-full min-h-0 flex-col gap-4 overflow-y-auto bg-background p-4">
      <div className="grid min-h-0 gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">规则列表（{rules.length}）</h2>
              <p className="text-xs text-muted-foreground">
                新邮件写入本地后按列表顺序执行；命中「停止处理」后不再执行后续规则。
              </p>
            </div>
            <Button size="sm" onClick={startNew}>
              <PlusIcon data-icon="inline-start" />
              新建规则
            </Button>
          </div>

          <div className="overflow-hidden rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-16 pl-3">顺序</TableHead>
                  <TableHead>规则名称</TableHead>
                  <TableHead className="hidden xl:table-cell">条件</TableHead>
                  <TableHead className="hidden xl:table-cell">动作</TableHead>
                  <TableHead className="w-20 text-right">命中</TableHead>
                  <TableHead className="w-16 text-center">启用</TableHead>
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rules.map((rule) => (
                  <TableRow
                    key={rule.id}
                    onClick={() => pickRule(rule)}
                    className={cn(
                      'cursor-pointer',
                      selectedId === rule.id && 'bg-accent/60 hover:bg-accent/60'
                    )}
                  >
                    <TableCell className="pl-3">
                      <div className="flex items-center gap-0.5">
                        <span className="w-3 text-xs text-muted-foreground">{rule.order}</span>
                        <div className="flex flex-col">
                          <button
                            type="button"
                            aria-label="上移"
                            className="text-muted-foreground hover:text-foreground"
                            onClick={(e) => {
                              e.stopPropagation()
                              moveRule(rule.id, -1)
                            }}
                          >
                            <ArrowUpIcon className="size-3" />
                          </button>
                          <button
                            type="button"
                            aria-label="下移"
                            className="text-muted-foreground hover:text-foreground"
                            onClick={(e) => {
                              e.stopPropagation()
                              moveRule(rule.id, 1)
                            }}
                          >
                            <ArrowDownIcon className="size-3" />
                          </button>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col gap-0.5">
                        <span className={cn('text-xs font-medium', !rule.enabled && 'text-muted-foreground')}>
                          {rule.name}
                        </span>
                        <span className="text-[10px] text-muted-foreground">
                          {rule.account} · 最近命中 {rule.lastHit}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="hidden max-w-[220px] truncate text-xs text-muted-foreground xl:table-cell">
                      {summarizeCondition(rule)}
                    </TableCell>
                    <TableCell className="hidden max-w-[220px] truncate text-xs text-muted-foreground xl:table-cell">
                      {summarizeAction(rule)}
                    </TableCell>
                    <TableCell className="text-right">
                      <button
                        type="button"
                        className="text-xs font-medium text-primary hover:underline"
                        onClick={(e) => {
                          e.stopPropagation()
                          pickRule(rule)
                          setHitOpen(true)
                        }}
                      >
                        {rule.hits}
                      </button>
                    </TableCell>
                    <TableCell className="text-center">
                      <Switch
                        checked={rule.enabled}
                        onClick={(e) => e.stopPropagation()}
                        onCheckedChange={(v) => {
                          setRules((prev) =>
                            prev.map((r) => (r.id === rule.id ? { ...r, enabled: v } : r))
                          )
                          if (draft.id === rule.id) setDraft((prev) => ({ ...prev, enabled: v }))
                          toast.success(v ? '规则已启用' : '规则已停用（配置保留，不执行）')
                        }}
                        aria-label={`启用 ${rule.name}`}
                      />
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label="删除规则"
                        onClick={(e) => {
                          e.stopPropagation()
                          setRules((prev) => prev.filter((r) => r.id !== rule.id))
                          toast.success('规则已删除，历史命中记录保留')
                        }}
                      >
                        <Trash2Icon />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <Card className="gap-3">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <SparklesIcon className="size-4 text-primary" />
                AI 自动标签与重要度
              </CardTitle>
              <CardDescription className="text-xs">
                规则执行后异步运行，不覆盖规则已设置的标签；置信度低于阈值时不打标，标记「待人工判断」。
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-2 text-xs">
                  <Switch checked={aiEnabled} onCheckedChange={setAiEnabled} />
                  开启 AI 自动标签
                </label>
                <div className="flex min-w-52 flex-1 items-center gap-2 text-xs">
                  <span className="shrink-0 text-muted-foreground">置信度阈值</span>
                  <Slider value={threshold} onValueChange={setThreshold} max={95} min={30} step={5} />
                  <span className="w-8 shrink-0 font-medium">{(threshold[0] / 100).toFixed(2)}</span>
                </div>
                <Badge variant="secondary" className="text-[10px]">
                  修正样例 12 条
                </Badge>
                <Button variant="outline" size="xs" onClick={() => setClearSamplesOpen(true)}>
                  清空修正样例
                </Button>
              </div>

              <div className="grid gap-2 rounded-lg border bg-muted/20 p-3 text-xs sm:grid-cols-[auto_1fr] sm:gap-x-4">
                <span className="text-muted-foreground">示例结果</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="secondary">待处理</Badge>
                  <Badge variant="destructive">重要度 高</Badge>
                  <span className="text-muted-foreground">置信度 0.94</span>
                  <span className="text-muted-foreground">依据：对方提出明确截止时间与账期变更</span>
                </div>
              </div>

              {!aiEnabled && (
                <Alert>
                  <SparklesIcon />
                  <AlertTitle>AI 自动标签已关闭</AlertTitle>
                  <AlertDescription>
                    不再产生新 AI 标签，已有标签保留；关键词兜底分类仍会运行并标注来源「规则兜底」。
                  </AlertDescription>
                </Alert>
              )}
            </CardContent>
          </Card>
        </div>

        <Card className="gap-3 self-start">
          <CardHeader>
            <CardTitle className="text-sm">
              {isNew ? '新建规则' : '编辑规则'}
            </CardTitle>
            <CardDescription className="text-xs">
              单条规则最多 10 个条件、10 个动作；仅作用于保存后收到的新邮件。
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <FieldGroup className="gap-3">
              <div className="grid grid-cols-[1fr_120px] gap-2">
                <Field>
                  <FieldLabel htmlFor="rule-name">规则名称</FieldLabel>
                  <Input
                    id="rule-name"
                    value={draft.name}
                    onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
                    placeholder="如：账单归类"
                  />
                </Field>
                <Field>
                  <FieldLabel>账号范围</FieldLabel>
                  <Select
                    value={draft.account}
                    onValueChange={(v) => setDraft((p) => ({ ...p, account: v }))}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {['全部账号', '工作邮箱', '个人邮箱', '客户邮箱'].map((a) => (
                          <SelectItem key={a} value={a}>
                            {a}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              </div>
              <Field orientation="horizontal">
                <Checkbox
                  id="rule-enabled"
                  checked={draft.enabled}
                  onCheckedChange={(v) => setDraft((p) => ({ ...p, enabled: v === true }))}
                />
                <FieldLabel htmlFor="rule-enabled">启用规则</FieldLabel>
              </Field>
            </FieldGroup>

            <FieldSet className="gap-2">
              <FieldLegend variant="label">条件</FieldLegend>
              {draft.conditions.map((condition, index) => (
                <div key={index} className="flex items-center gap-1.5">
                  <Select
                    value={condition.field}
                    onValueChange={(v) => updateCondition(index, { field: v })}
                  >
                    <SelectTrigger size="sm" className="w-24 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {conditionFields.map((f) => (
                          <SelectItem key={f} value={f}>
                            {f}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  <Select
                    value={condition.operator}
                    onValueChange={(v) => updateCondition(index, { operator: v })}
                  >
                    <SelectTrigger size="sm" className="w-20 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {operators.map((o) => (
                          <SelectItem key={o} value={o}>
                            {o}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  <Input
                    value={condition.value}
                    onChange={(e) => updateCondition(index, { value: e.target.value })}
                    placeholder="条件值"
                    className="h-7 flex-1 text-xs"
                  />
                  {draft.conditions.length > 1 && (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label="删除条件"
                      onClick={() =>
                        setDraft((p) => ({
                          ...p,
                          conditions: p.conditions.filter((_, i) => i !== index),
                        }))
                      }
                    >
                      <Trash2Icon />
                    </Button>
                  )}
                </div>
              ))}
              <RadioGroup
                value={draft.match}
                onValueChange={(v) => setDraft((p) => ({ ...p, match: v as 'all' | 'any' }))}
                className="flex flex-wrap gap-4 pt-1"
              >
                <Field orientation="horizontal">
                  <RadioGroupItem value="all" id="rule-match-all" />
                  <FieldLabel htmlFor="rule-match-all">全部满足</FieldLabel>
                </Field>
                <Field orientation="horizontal">
                  <RadioGroupItem value="any" id="rule-match-any" />
                  <FieldLabel htmlFor="rule-match-any">任一满足</FieldLabel>
                </Field>
              </RadioGroup>
              <Button
                variant="ghost"
                size="xs"
                className="w-fit"
                onClick={() =>
                  setDraft((p) => ({
                    ...p,
                    conditions: [
                      ...p.conditions,
                      { field: '主题', operator: '包含', value: '' },
                    ],
                  }))
                }
              >
                <PlusIcon data-icon="inline-start" />
                添加条件
              </Button>
            </FieldSet>

            <FieldSet className="gap-2">
              <FieldLegend variant="label">动作</FieldLegend>
              {draft.actions.map((action, index) => (
                <div key={index} className="flex items-center gap-1.5">
                  <Select
                    value={action.type}
                    onValueChange={(v) =>
                      updateAction(index, {
                        type: v,
                        value: v === '移动到' || v === '复制到'
                          ? folders[0]
                          : v === '打标签'
                            ? labelNames[0]
                            : '',
                      })
                    }
                  >
                    <SelectTrigger size="sm" className="w-36 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {actionTypes.map((a) => (
                          <SelectItem key={a} value={a}>
                            {a}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  {(action.type === '移动到' || action.type === '复制到') && (
                    <Select
                      value={action.value}
                      onValueChange={(v) => updateAction(index, { value: v })}
                    >
                      <SelectTrigger size="sm" className="flex-1 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {folders.map((f) => (
                            <SelectItem key={f} value={f}>
                              {f}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  )}
                  {action.type === '打标签' && (
                    <Select
                      value={action.value}
                      onValueChange={(v) => updateAction(index, { value: v })}
                    >
                      <SelectTrigger size="sm" className="flex-1 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {labelNames.map((l) => (
                            <SelectItem key={l} value={l}>
                              {l}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  )}
                  {draft.actions.length > 1 && (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label="删除动作"
                      onClick={() =>
                        setDraft((p) => ({
                          ...p,
                          actions: p.actions.filter((_, i) => i !== index),
                        }))
                      }
                    >
                      <Trash2Icon />
                    </Button>
                  )}
                </div>
              ))}
              <Button variant="ghost" size="xs" className="w-fit" onClick={addAction}>
                <PlusIcon data-icon="inline-start" />
                添加动作
              </Button>
              <Field orientation="horizontal">
                <Checkbox
                  id="rule-stop"
                  checked={draft.stopProcessing}
                  onCheckedChange={(v) => setDraft((p) => ({ ...p, stopProcessing: v === true }))}
                />
                <FieldLabel htmlFor="rule-stop">执行后停止处理后续规则</FieldLabel>
              </Field>
            </FieldSet>

            <Separator />

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  if (!isNew) pickRule(rules.find((r) => r.id === selectedId) ?? rules[0])
                  toast.info('已取消编辑')
                }}
              >
                取消
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setRunOpen(true)}
              >
                对现有邮件运行一次
              </Button>
              <Button size="sm" className="ml-auto" onClick={saveDraft}>
                保存
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      <Sheet open={hitOpen} onOpenChange={setHitOpen}>
        <SheetContent className="sm:max-w-lg">
          <SheetHeader>
            <SheetTitle>命中记录 · {draft.name}</SheetTitle>
            <SheetDescription>
              展示最近 100 条记录（累计命中 {draft.hits} 次，最近 {draft.lastHit}）；记录保留 90 天。
            </SheetDescription>
          </SheetHeader>
          <div className="app-scroll flex flex-1 flex-col gap-1.5 overflow-y-auto px-4">
            {[
              { time: '今天 10:24', subject: 'Re: 12月报价确认', result: `移动到「账单」+ 打标签「账单」` },
              { time: '今天 09:40', subject: '11 月账单已生成', result: '打标签「账单」' },
              { time: '昨天 17:12', subject: '项目周会材料', result: '打标签「账单」' },
              { time: '12-21 11:05', subject: '合同条款反馈（第二轮）', result: '打标签「账单」' },
            ].map((record) => (
              <div key={record.time} className="rounded-lg border p-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{record.subject}</span>
                  <span className="text-[10px] text-muted-foreground">{record.time}</span>
                </div>
                <p className="mt-1 text-muted-foreground">执行结果：{record.result}</p>
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between border-t p-3">
            <Button
              variant="outline"
              size="sm"
              onClick={() => toast.success('已清空命中记录，不影响邮件数据')}
            >
              清空记录
            </Button>
            <Button size="sm" onClick={() => setHitOpen(false)}>
              关闭
            </Button>
          </div>
        </SheetContent>
      </Sheet>

      <Dialog open={runOpen} onOpenChange={setRunOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>对现有邮件运行一次</DialogTitle>
            <DialogDescription>
              将扫描当前账号已同步的邮件并按规则执行动作；每条邮件命中同一规则只执行一次。
            </DialogDescription>
          </DialogHeader>
          <Alert>
            <AlertTitle>预计影响 128 封邮件</AlertTitle>
            <AlertDescription>
              动作：{summarizeAction(draft) || '未设置'}。执行在后台进行，可取消剩余部分。
            </AlertDescription>
          </Alert>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRunOpen(false)}>
              取消
            </Button>
            <Button
              onClick={() => {
                setRunOpen(false)
                toast.success('已开始后台运行规则，预计影响 128 封邮件')
              }}
            >
              确认运行
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={clearSamplesOpen} onOpenChange={setClearSamplesOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>清空修正样例</DialogTitle>
            <DialogDescription>
              修正样例仅保存在本地，用于后续 AI 判断参考（最多 20 条）。清空后不影响已有 AI 标签。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setClearSamplesOpen(false)}>
              取消
            </Button>
            <Button
              onClick={() => {
                setClearSamplesOpen(false)
                toast.success('已清空 12 条修正样例')
              }}
            >
              清空
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
