import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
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
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Separator } from '@/components/ui/separator'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { invoke, subscribeRulesEvents } from '@/lib/ipc'
import {
  RULE_ACCOUNT_ALL,
  RULE_ACTION_LABELS,
  RULE_FIELD_LABELS,
  RULE_OPERATOR_LABELS,
  DEFAULT_AI_THRESHOLD,
  clampThreshold,
  createEmptyRuleForm,
  defaultOperatorForField,
  formatHitActions,
  formatRuleLastHit,
  formToRuleInput,
  moveRuleIds,
  operatorOptionsForField,
  parseAiThreshold,
  ruleDtoToForm,
  runProgressText,
  runResultText,
  runStatusLabel,
  summarizeRuleActions,
  summarizeRuleConditions,
  type RuleConditionFormRow,
  type RuleFormState,
} from '@/lib/rulesView'
import { cn } from '@/lib/utils'
import type { RuleActionType, RuleConditionField, RuleDto, RuleHitDto, RuleRunEvent, RuleRunPreview, RuleRunProgress, RuleRunResult } from '../../../shared/p6Contracts'

const FIELD_OPTIONS = Object.entries(RULE_FIELD_LABELS) as Array<[RuleConditionField, string]>
const ACTION_OPTIONS = Object.entries(RULE_ACTION_LABELS) as Array<[RuleActionType, string]>
const VALUE_ACTION_TYPES: RuleActionType[] = ['move_to', 'copy_to', 'apply_label', 'remove_label']

function padThreshold(value: number): string {
  return clampThreshold(value).toString()
}

export function RulesManagerLive() {
  const navigate = useNavigate()
  const [rules, setRules] = useState<RuleDto[]>([])
  const [selectedId, setSelectedId] = useState<string>('')
  const [draft, setDraft] = useState<RuleFormState>(() => createEmptyRuleForm(null))
  const [isNew, setIsNew] = useState(true)
  const [accounts, setAccounts] = useState<Array<{ id: string; email: string; displayName: string | null }>>([])
  const [hitOpen, setHitOpen] = useState(false)
  const [hits, setHits] = useState<RuleHitDto[]>([])
  const [hitsLoading, setHitsLoading] = useState(false)
  const [runOpen, setRunOpen] = useState(false)
  const [preview, setPreview] = useState<RuleRunPreview | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [running, setRunning] = useState(false)
  const [cancelRequested, setCancelRequested] = useState(false)
  const [runProgress, setRunProgress] = useState<RuleRunProgress | null>(null)
  const [runResult, setRunResult] = useState<RuleRunResult | null>(null)
  const [aiEnabled, setAiEnabled] = useState(true)
  const [threshold, setThreshold] = useState(DEFAULT_AI_THRESHOLD)
  const [sampleCount, setSampleCount] = useState(0)
  const [clearSamplesOpen, setClearSamplesOpen] = useState(false)
  const runIdRef = useRef<string | null>(null)
  const nowRef = useRef(Date.now())

  async function loadRules(preferId?: string) {
    const response = await invoke('rules:list', {})
    if (!response.ok) {
      toast.error(response.message)
      return
    }
    setRules(response.rules)
    setSampleCount(response.sampleCount)
    const nextId = preferId ?? selectedId
    const selected = response.rules.find((rule) => rule.id === nextId) ?? response.rules[0]
    if (selected) {
      setSelectedId(selected.id)
      setDraft(ruleDtoToForm(selected))
      setIsNew(false)
    } else {
      setSelectedId('')
      setDraft(createEmptyRuleForm(null))
      setIsNew(true)
    }
  }

  useEffect(() => {
    nowRef.current = Date.now()
    void loadRules('')
    void invoke('accounts:list', {}).then((response) => {
      if (response.ok) setAccounts(response.accounts)
    })
    void invoke('ai:settings:get', {}).then((response) => {
      if (response.ok) setAiEnabled(response.settings.autoLabelEnabled)
    })
    void invoke('settings:get', { key: 'rules.aiThreshold' }).then((response) => {
      if (response.ok) setThreshold(parseAiThreshold(response.value))
    })
    const unsubscribe = subscribeRulesEvents((raw) => {
      const event = raw as RuleRunEvent
      if (!event || event.runId !== runIdRef.current) return
      if (event.type === 'progress') setRunProgress(event.progress)
      if (event.type === 'done') setRunResult(event.result)
    })
    return unsubscribe
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function pickRule(rule: RuleDto) {
    setSelectedId(rule.id)
    setDraft(ruleDtoToForm(rule))
    setIsNew(false)
  }

  function startNew() {
    setSelectedId('')
    setDraft(createEmptyRuleForm(accounts.length === 1 ? accounts[0].id : null))
    setIsNew(true)
  }

  async function saveDraft() {
    const response = await invoke('rules:save', {
      ...(isNew || !draft.id ? {} : { id: draft.id }),
      rule: formToRuleInput(draft),
    })
    if (!response.ok) {
      toast.error(response.message)
      return
    }
    const saved = response.rule
    setRules((prev) => {
      const exists = prev.some((rule) => rule.id === saved.id)
      return exists ? prev.map((rule) => (rule.id === saved.id ? saved : rule)) : [...prev, saved]
    })
    setSelectedId(saved.id)
    setDraft(ruleDtoToForm(saved))
    setIsNew(false)
    toast.success(
      isNew ? `规则「${saved.name}」已保存，将作用于之后收到的新邮件` : `规则「${saved.name}」已更新`,
    )
  }

  async function toggleRule(rule: RuleDto, enabled: boolean) {
    const form = ruleDtoToForm(rule)
    form.enabled = enabled
    const response = await invoke('rules:save', { id: rule.id, rule: formToRuleInput(form) })
    if (!response.ok) {
      toast.error(response.message)
      return
    }
    setRules((prev) => prev.map((item) => (item.id === rule.id ? response.rule : item)))
    if (draft.id === rule.id) setDraft((prev) => ({ ...prev, enabled }))
    toast.success(enabled ? '规则已启用' : '规则已停用（配置保留，不执行）')
  }

  async function deleteRule(rule: RuleDto) {
    const response = await invoke('rules:delete', { id: rule.id })
    if (!response.ok) {
      toast.error(response.message)
      return
    }
    const rest = rules.filter((item) => item.id !== rule.id)
    setRules(rest)
    if (selectedId === rule.id) {
      const next = rest[0]
      if (next) pickRule(next)
      else {
        setSelectedId('')
        setDraft(createEmptyRuleForm(null))
        setIsNew(true)
      }
    }
    toast.success('规则已删除，历史命中记录保留')
  }

  async function moveRule(ruleId: string, direction: -1 | 1) {
    const ids = moveRuleIds(rules, ruleId, direction)
    if (!ids) return
    const response = await invoke('rules:reorder', { ruleIds: ids })
    if (!response.ok) {
      toast.error(response.message)
      return
    }
    setRules(response.rules)
    toast.success('规则顺序已调整并即时保存')
  }

  function updateCondition(index: number, patch: Partial<RuleConditionFormRow>) {
    setDraft((prev) => ({
      ...prev,
      conditions: prev.conditions.map((row, rowIndex) => (index === rowIndex ? { ...row, ...patch } : row)),
    }))
  }

  function changeConditionField(index: number, field: RuleConditionField) {
    const operator = defaultOperatorForField(field)
    const value = field === 'hasAttachment' || field === 'fromContact' ? 'true' : ''
    updateCondition(index, { field, operator, value })
  }

  function addCondition() {
    if (draft.conditions.length >= 10) {
      toast.error('单条规则最多 10 个条件')
      return
    }
    setDraft((prev) => ({
      ...prev,
      conditions: [
        ...prev.conditions,
        { key: `c-${Date.now()}-${prev.conditions.length}`, field: 'subject', operator: 'contains', value: '' },
      ],
    }))
  }

  function addAction() {
    if (draft.actions.length >= 10) {
      toast.error('单条规则最多 10 个动作')
      return
    }
    setDraft((prev) => ({
      ...prev,
      actions: [...prev.actions, { key: `a-${Date.now()}-${prev.actions.length}`, type: 'apply_label', value: '' }],
    }))
  }

  async function openHits(rule: RuleDto) {
    pickRule(rule)
    setHitOpen(true)
    setHitsLoading(true)
    const response = await invoke('rules:hits', { ruleId: rule.id, limit: 100 })
    setHitsLoading(false)
    if (!response.ok) {
      toast.error(response.message)
      return
    }
    setHits(response.hits)
  }

  async function clearHits() {
    if (!draft.id) return
    const response = await invoke('rules:clearHits', { ruleId: draft.id })
    if (!response.ok) {
      toast.error(response.message)
      return
    }
    setHits([])
    toast.success('已清空命中记录，不影响邮件数据')
  }

  async function openRunDialog() {
    setRunOpen(true)
    setRunResult(null)
    setRunProgress(null)
    setCancelRequested(false)
    setPreview(null)
    setPreviewLoading(true)
    const response = await invoke('rules:previewRun', {
      ...(draft.id ? { ruleIds: [draft.id] } : {}),
      accountId: null,
    })
    setPreviewLoading(false)
    if (response.ok) setPreview(response)
    else toast.error(response.message)
  }

  async function confirmRun() {
    if (running) return
    const runId = `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    runIdRef.current = runId
    setRunning(true)
    setCancelRequested(false)
    setRunResult(null)
    setRunProgress(null)
    const response = await invoke('rules:runExisting', {
      runId,
      ...(draft.id ? { ruleIds: [draft.id] } : {}),
      accountId: null,
      batchSize: 100,
    })
    setRunning(false)
    if (!response.ok) {
      toast.error(response.message)
      return
    }
    setRunResult(response)
    toast.success(runResultText(response))
    void loadRules(draft.id ?? undefined)
  }

  async function cancelRun() {
    const runId = runIdRef.current
    if (!runId) return
    setCancelRequested(true)
    await invoke('rules:runCancel', { runId })
  }

  async function toggleAi(enabled: boolean) {
    const response = await invoke('ai:settings:set', { key: 'autoLabelEnabled', value: enabled })
    if (!response.ok) {
      toast.error(response.message)
      return
    }
    setAiEnabled(response.settings.autoLabelEnabled)
  }

  async function commitThreshold(value: number[]) {
    const next = clampThreshold(value[0] ?? DEFAULT_AI_THRESHOLD)
    setThreshold(next)
    const response = await invoke('settings:set', { key: 'rules.aiThreshold', value: next })
    if (!response.ok) toast.error(response.message)
    else toast.success(`AI 置信度阈值已保存为 ${(next / 100).toFixed(2)}`)
  }

  async function clearSamples() {
    const response = await invoke('rules:clearSamples', {})
    if (!response.ok) {
      toast.error(response.message)
      return
    }
    setSampleCount(0)
    setClearSamplesOpen(false)
    toast.success(`已清空 ${response.cleared} 条修正样例`)
  }

  const runLabel = runStatusLabel({ running, cancelRequested })
  const accountLabel = (accountId: string | null) =>
    accountId ? accounts.find((account) => account.id === accountId)?.email ?? accountId : RULE_ACCOUNT_ALL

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
                {rules.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={7} className="py-8 text-center text-xs text-muted-foreground">
                      暂无规则，点击右上角「新建规则」开始配置。
                    </TableCell>
                  </TableRow>
                )}
                {rules.map((rule) => (
                  <TableRow
                    key={rule.id}
                    onClick={() => pickRule(rule)}
                    className={cn('cursor-pointer', selectedId === rule.id && 'bg-accent/60 hover:bg-accent/60')}
                  >
                    <TableCell className="pl-3">
                      <div className="flex items-center gap-0.5">
                        <span className="w-3 text-xs text-muted-foreground">{rule.sortOrder}</span>
                        <div className="flex flex-col">
                          <button
                            type="button"
                            aria-label="上移"
                            className="text-muted-foreground hover:text-foreground"
                            onClick={(event) => {
                              event.stopPropagation()
                              void moveRule(rule.id, -1)
                            }}
                          >
                            <ArrowUpIcon className="size-3" />
                          </button>
                          <button
                            type="button"
                            aria-label="下移"
                            className="text-muted-foreground hover:text-foreground"
                            onClick={(event) => {
                              event.stopPropagation()
                              void moveRule(rule.id, 1)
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
                          {accountLabel(rule.accountId)} · 最近命中 {formatRuleLastHit(rule.lastHitAt, nowRef.current)}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="hidden max-w-[220px] truncate text-xs text-muted-foreground xl:table-cell">
                      {summarizeRuleConditions(rule)}
                    </TableCell>
                    <TableCell className="hidden max-w-[220px] truncate text-xs text-muted-foreground xl:table-cell">
                      {summarizeRuleActions(rule.actions)}
                    </TableCell>
                    <TableCell className="text-right">
                      <button
                        type="button"
                        className="text-xs font-medium text-primary hover:underline"
                        onClick={(event) => {
                          event.stopPropagation()
                          void openHits(rule)
                        }}
                      >
                        {rule.hitCount}
                      </button>
                    </TableCell>
                    <TableCell className="text-center">
                      <Switch
                        checked={rule.enabled}
                        onClick={(event) => event.stopPropagation()}
                        onCheckedChange={(value) => void toggleRule(rule, value)}
                        aria-label={`启用 ${rule.name}`}
                      />
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label="删除规则"
                        onClick={(event) => {
                          event.stopPropagation()
                          void deleteRule(rule)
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
                  <Switch checked={aiEnabled} onCheckedChange={(value) => void toggleAi(value)} />
                  开启 AI 自动标签
                </label>
                <div className="flex min-w-52 flex-1 items-center gap-2 text-xs">
                  <span className="shrink-0 text-muted-foreground">置信度阈值</span>
                  <Slider
                    value={[threshold]}
                    onValueChange={(value) => setThreshold(clampThreshold(value[0] ?? DEFAULT_AI_THRESHOLD))}
                    onValueCommit={(value) => void commitThreshold(value)}
                    max={95}
                    min={30}
                    step={5}
                  />
                  <span className="w-8 shrink-0 font-medium">{(threshold / 100).toFixed(2)}</span>
                </div>
                <Badge variant="secondary" className="text-[10px]">
                  修正样例 {sampleCount} 条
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
                  <span className="text-muted-foreground">置信度 ≥ {(threshold / 100).toFixed(2)} 才自动打标</span>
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
            <CardTitle className="text-sm">{isNew ? '新建规则' : '编辑规则'}</CardTitle>
            <CardDescription className="text-xs">
              单条规则最多 10 个条件、10 个动作；仅作用于保存后收到的新邮件。
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <FieldGroup className="gap-3">
              <div className="grid grid-cols-[1fr_140px] gap-2">
                <Field>
                  <FieldLabel htmlFor="rule-name">规则名称</FieldLabel>
                  <Input
                    id="rule-name"
                    value={draft.name}
                    onChange={(event) => setDraft((prev) => ({ ...prev, name: event.target.value }))}
                    placeholder="如：账单归类"
                  />
                </Field>
                <Field>
                  <FieldLabel>账号范围</FieldLabel>
                  <Select
                    value={draft.accountId ?? '__all__'}
                    onValueChange={(value) =>
                      setDraft((prev) => ({ ...prev, accountId: value === '__all__' ? null : value }))
                    }
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="__all__">{RULE_ACCOUNT_ALL}</SelectItem>
                        {accounts.map((account) => (
                          <SelectItem key={account.id} value={account.id}>
                            {account.email}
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
                  onCheckedChange={(value) => setDraft((prev) => ({ ...prev, enabled: value === true }))}
                />
                <FieldLabel htmlFor="rule-enabled">启用规则</FieldLabel>
              </Field>
            </FieldGroup>

            <FieldSet className="gap-2">
              <FieldLegend variant="label">条件</FieldLegend>
              {draft.conditions.map((condition, index) => {
                const isBoolean = condition.field === 'hasAttachment' || condition.field === 'fromContact'
                const isDays = condition.field === 'receivedAt' && ['within_days', 'older_than_days'].includes(condition.operator)
                return (
                  <div key={condition.key} className="flex flex-wrap items-center gap-1.5">
                    <Select value={condition.field} onValueChange={(value) => changeConditionField(index, value as RuleConditionField)}>
                      <SelectTrigger size="sm" className="w-28 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {FIELD_OPTIONS.map(([value, label]) => (
                            <SelectItem key={value} value={value}>
                              {label}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                    <Select
                      value={condition.operator}
                      onValueChange={(value) => updateCondition(index, { operator: value as RuleConditionFormRow['operator'] })}
                    >
                      <SelectTrigger size="sm" className="w-24 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {operatorOptionsForField(condition.field).map((option) => (
                            <SelectItem key={option.value} value={option.value}>
                              {option.label}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                    {isBoolean ? (
                      <Select value={condition.value || 'true'} onValueChange={(value) => updateCondition(index, { value })}>
                        <SelectTrigger size="sm" className="flex-1 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectItem value="true">是</SelectItem>
                            <SelectItem value="false">否</SelectItem>
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    ) : (
                      <Input
                        value={condition.value}
                        onChange={(event) => updateCondition(index, { value: event.target.value })}
                        placeholder={
                          isDays
                            ? '天数'
                            : condition.field === 'sizeKb'
                              ? 'KB'
                              : condition.field === 'receivedAt'
                                ? 'YYYY-MM-DD HH:mm'
                                : '条件值'
                        }
                        className="h-7 min-w-24 flex-1 text-xs"
                      />
                    )}
                    {draft.conditions.length > 1 && (
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label="删除条件"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            conditions: prev.conditions.filter((_, rowIndex) => rowIndex !== index),
                          }))
                        }
                      >
                        <Trash2Icon />
                      </Button>
                    )}
                  </div>
                )
              })}
              <RadioGroup
                value={draft.matchMode}
                onValueChange={(value) => setDraft((prev) => ({ ...prev, matchMode: value as 'all' | 'any' }))}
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
              <Button variant="ghost" size="xs" className="w-fit" onClick={addCondition}>
                <PlusIcon data-icon="inline-start" />
                添加条件
              </Button>
            </FieldSet>

            <FieldSet className="gap-2">
              <FieldLegend variant="label">动作</FieldLegend>
              {draft.actions.map((action, index) => (
                <div key={action.key} className="flex items-center gap-1.5">
                  <Select
                    value={action.type}
                    onValueChange={(value) =>
                      setDraft((prev) => ({
                        ...prev,
                        actions: prev.actions.map((row, rowIndex) =>
                          rowIndex === index
                            ? { ...row, type: value as RuleActionType, value: '' }
                            : row,
                        ),
                      }))
                    }
                  >
                    <SelectTrigger size="sm" className="w-40 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {ACTION_OPTIONS.map(([value, label]) => (
                          <SelectItem key={value} value={value}>
                            {label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  {VALUE_ACTION_TYPES.includes(action.type) && (
                    <Input
                      value={action.value}
                      onChange={(event) =>
                        setDraft((prev) => ({
                          ...prev,
                          actions: prev.actions.map((row, rowIndex) =>
                            rowIndex === index ? { ...row, value: event.target.value } : row,
                          ),
                        }))
                      }
                      placeholder={action.type === 'apply_label' || action.type === 'remove_label' ? '标签名' : '目标文件夹名'}
                      className="h-7 min-w-0 flex-1 text-xs"
                    />
                  )}
                  {draft.actions.length > 1 && (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label="删除动作"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          actions: prev.actions.filter((_, rowIndex) => rowIndex !== index),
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
                  onCheckedChange={(value) => setDraft((prev) => ({ ...prev, stopProcessing: value === true }))}
                />
                <FieldLabel htmlFor="rule-stop">执行后停止处理后续规则</FieldLabel>
              </Field>
              <Field orientation="horizontal">
                <Checkbox
                  id="rule-stop-ai"
                  checked={draft.mailActionOnStopAi}
                  onCheckedChange={(value) => setDraft((prev) => ({ ...prev, mailActionOnStopAi: value === true }))}
                />
                <FieldLabel htmlFor="rule-stop-ai">停止处理时仍执行 AI 标签</FieldLabel>
              </Field>
            </FieldSet>

            <Separator />

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const selected = rules.find((rule) => rule.id === selectedId) ?? rules[0]
                  if (selected) pickRule(selected)
                  else startNew()
                  toast.info('已取消编辑')
                }}
              >
                取消
              </Button>
              <Button variant="secondary" size="sm" onClick={() => void openRunDialog()}>
                对现有邮件运行一次
              </Button>
              <Button size="sm" className="ml-auto" onClick={() => void saveDraft()}>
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
              展示最近 100 条记录（累计命中 {draft.hitCount} 次，最近 {formatRuleLastHit(draft.lastHitAt, nowRef.current)}）；记录保留 90 天。
            </SheetDescription>
          </SheetHeader>
          <div className="app-scroll flex flex-1 flex-col gap-1.5 overflow-y-auto px-4">
            {hitsLoading && <p className="py-6 text-center text-xs text-muted-foreground">正在加载命中记录…</p>}
            {!hitsLoading && hits.length === 0 && (
              <p className="py-6 text-center text-xs text-muted-foreground">暂无命中记录</p>
            )}
            {!hitsLoading &&
              hits.map((hit) => (
                <div key={hit.id} className="rounded-lg border p-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      className="truncate text-left font-medium hover:underline disabled:cursor-not-allowed disabled:text-muted-foreground disabled:no-underline"
                      disabled={!hit.messageSubject}
                      onClick={() => {
                        setHitOpen(false)
                        navigate(`/mail?mail=${encodeURIComponent(hit.messageId)}`)
                      }}
                    >
                      {hit.messageSubject ?? `邮件不可打开（${hit.messageId}）`}
                    </button>
                    <span className="shrink-0 text-[10px] text-muted-foreground">
                      {formatRuleLastHit(hit.hitAt, nowRef.current)}
                    </span>
                  </div>
                  <p className="mt-1 text-muted-foreground">执行结果：{formatHitActions(hit.actionsResult)}</p>
                </div>
              ))}
          </div>
          <div className="flex items-center justify-between border-t p-3">
            <Button variant="outline" size="sm" disabled={hits.length === 0} onClick={() => void clearHits()}>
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
            <AlertTitle>
              {previewLoading
                ? '正在估算影响范围…'
                : preview
                  ? `预计影响 ${preview.matched} 封邮件（共 ${preview.total} 封）`
                  : '暂无预览结果'}
            </AlertTitle>
            <AlertDescription>
              动作：{summarizeRuleActions(formToRuleInput(draft).actions) || '未设置'}。执行在后台进行，可取消剩余部分。
              {running && (
                <span className="mt-2 block font-medium">{runProgressText(runProgress)}</span>
              )}
              {runResult && <span className="mt-2 block">{runResultText(runResult)}</span>}
            </AlertDescription>
          </Alert>
          <DialogFooter>
            {running ? (
              <Button variant="outline" disabled={cancelRequested} onClick={() => void cancelRun()}>
                {runLabel === '正在取消…' ? '正在取消…' : '取消运行'}
              </Button>
            ) : (
              <Button variant="outline" onClick={() => setRunOpen(false)}>
                关闭
              </Button>
            )}
            <Button disabled={previewLoading || running || cancelRequested} onClick={() => void confirmRun()}>
              {running ? runLabel : '确认运行'}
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
            <Button onClick={() => void clearSamples()}>清空</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
