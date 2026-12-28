import { useEffect, useMemo, useState } from 'react'
import { TriangleAlertIcon } from 'lucide-react'
import { toast } from 'sonner'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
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
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import type { AgentScope } from '../../../shared/agentContracts'
import {
  DEFAULT_SCOPE_DAYS,
  SCOPE_PRESET_DAYS,
  describeScopeTags,
  estimateScopeFromFolders,
  formatDate,
  isLargeScope,
  largeScopeWarning,
  normalizeScopeForSave,
} from '@/lib/agentView'

const DAY_MS = 24 * 60 * 60 * 1000

export interface ScopeAccountOption {
  id: string
  name?: string | null
  email?: string | null
}

export interface ScopeFolderOption {
  id: string
  accountId?: string
  name: string
  role?: string
  totalCount?: number | null
}

import { prototypeMock } from '@/lib/prototypeMock'

export interface ContextScopeDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  mode?: 'mock' | 'live'
  value?: AgentScope
  accounts?: ScopeAccountOption[]
  folders?: ScopeFolderOption[]
  labels?: string[]
  selectedMessageIds?: string[]
  estimatedCount?: number
  onSave?: (scope: AgentScope) => void | Promise<void>
}

function resolvePreset(scope: AgentScope, now: number): { preset: string; from: string; to: string } {
  const from = typeof scope.from === 'number' ? scope.from : now - DEFAULT_SCOPE_DAYS * DAY_MS
  const to = typeof scope.to === 'number' ? scope.to : now
  const days = Math.round((to - from) / DAY_MS)
  const preset = SCOPE_PRESET_DAYS.find((item) => item.days === days)?.value ?? 'custom'
  return {
    preset,
    from: formatDate(from),
    to: formatDate(to),
  }
}

function parseDateInput(value: string, endOfDay: boolean): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim())
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2]) - 1
  const day = Number(match[3])
  const date = new Date(year, month, day, endOfDay ? 23 : 0, endOfDay ? 59 : 0, endOfDay ? 59 : 0, endOfDay ? 999 : 0)
  const time = date.getTime()
  return Number.isFinite(time) ? time : null
}

export function ContextScopeDialog({
  open,
  onOpenChange,
  mode = 'mock',
  value,
  accounts = [],
  folders = [],
  labels = [],
  selectedMessageIds = [],
  estimatedCount,
  onSave,
}: ContextScopeDialogProps) {
  const isLive = mode === 'live'
  const valueKey = JSON.stringify(value ?? {})
  const [selectedAccounts, setSelectedAccounts] = useState<string[]>([])
  const [preset, setPreset] = useState('30d')
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  const [folder, setFolder] = useState('all')
  const [label, setLabel] = useState('none')
  const [includeTrash, setIncludeTrash] = useState(false)
  const [selectedOnly, setSelectedOnly] = useState(false)
  const [saving, setSaving] = useState(false)

  const availableSelectedIds = useMemo(() => {
    const ids = selectedMessageIds.length > 0 ? selectedMessageIds : value?.messageIds ?? []
    return [...new Set(ids)]
  }, [selectedMessageIds, value?.messageIds])

  useEffect(() => {
    if (!open) return
    const scope = value ?? {}
    const now = Date.now()
    const resolved = resolvePreset(scope, now)
    setSelectedAccounts(scope.accountIds ?? [])
    setPreset(resolved.preset)
    setCustomFrom(resolved.from)
    setCustomTo(resolved.to)
    setFolder(scope.folderIds && scope.folderIds.length === 1 ? scope.folderIds[0] : 'all')
    setLabel(scope.label ? scope.label : 'none')
    setIncludeTrash(scope.includeJunkTrash === true)
    const ids = scope.messageIds ?? []
    setSelectedOnly(ids.length > 0)
    setSaving(false)
  }, [open, valueKey])

  function buildRange(now: number): { from: number | null; to: number | null; error?: string } {
    if (preset !== 'custom') {
      const item = SCOPE_PRESET_DAYS.find((entry) => entry.value === preset) ?? SCOPE_PRESET_DAYS[1]
      return { from: now - item.days * DAY_MS, to: now }
    }
    const from = parseDateInput(customFrom, false)
    const to = parseDateInput(customTo, true)
    if (from === null || to === null) return { from: null, to: null, error: '请选择有效的起止日期' }
    if (from > to) return { from: null, to: null, error: '开始日期不能晚于结束日期' }
    return { from, to }
  }

  const previewScope = useMemo(() => {
    const now = Date.now()
    const resolved = buildRangeSafe(preset, customFrom, customTo, now)
    const selectedFolderIds =
      folder === 'all'
        ? null
        : folder === 'inbox'
          ? folders
              .filter((item) => item.role === 'inbox')
              .map((item) => item.id)
          : [folder]
    return normalizeScopeForSave(
      {
        accountIds: selectedAccounts.length > 0 ? selectedAccounts : null,
        folderIds: selectedFolderIds && selectedFolderIds.length > 0 ? selectedFolderIds : null,
        from: resolved.from,
        to: resolved.to,
        label: label === 'none' ? null : label,
        includeJunkTrash: includeTrash,
        messageIds: selectedOnly ? availableSelectedIds : null,
      },
      now,
    )
  }, [preset, customFrom, customTo, folder, label, includeTrash, selectedOnly, selectedAccounts, folders, availableSelectedIds])

  const tags = describeScopeTags(previewScope, {
    now: Date.now(),
    accounts: accounts.map((account) => ({
      id: account.id,
      name: account.name ?? undefined,
      email: account.email ?? undefined,
    })),
    folders: folders.map((item) => ({ id: item.id, name: item.name, role: item.role })),
  })

  const localEstimate = useMemo(() => {
    if (folders.length === 0) return estimatedCount ?? 0
    return estimateScopeFromFolders(
      folders.map((folder) => ({
        id: folder.id,
        accountId: folder.accountId ?? '',
        role: folder.role ?? '',
        totalCount: folder.totalCount ?? 0,
      })),
      previewScope,
    )
  }, [folders, previewScope, estimatedCount])
  const large = isLive ? isLargeScope(localEstimate) : true
  const estimateNumber = isLive ? localEstimate : 6240
  const warningTitle = isLive ? largeScopeWarning(estimateNumber) : '预计范围：6,240 封邮件（超过 5,000 封）'

  function toggleAccount(id: string): void {
    setSelectedAccounts((prev) => {
      const allIds = accounts.map((account) => account.id)
      if (prev.length === 0) {
        const next = allIds.filter((item) => item !== id)
        return next.length === allIds.length ? [] : next
      }
      const next = prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
      if (next.length === 0 || next.length === allIds.length) return []
      return next
    })
  }

  async function handleSave(shrink: boolean): Promise<void> {
    const now = Date.now()
    const narrowedPreset = shrink ? '7d' : preset
    const resolved = buildRangeSafe(narrowedPreset, customFrom, customTo, now)
    if (narrowedPreset === 'custom') {
      const range = buildRange(now)
      if (range.error) {
        toast.error(range.error)
        return
      }
    }
    const selectedFolderIds =
      folder === 'all'
        ? null
        : folder === 'inbox'
          ? folders
              .filter((item) => item.role === 'inbox')
              .map((item) => item.id)
          : [folder]
    const scope = normalizeScopeForSave(
      {
        accountIds: selectedAccounts.length > 0 ? selectedAccounts : null,
        folderIds: selectedFolderIds && selectedFolderIds.length > 0 ? selectedFolderIds : null,
        from: resolved.from,
        to: resolved.to,
        label: label === 'none' ? null : label,
        includeJunkTrash: includeTrash,
        messageIds: selectedOnly ? availableSelectedIds : null,
      },
      now,
    )
    if (selectedOnly && availableSelectedIds.length === 0) {
      toast.error('当前没有选中的邮件，请先取消「仅检索当前选中的邮件」')
      return
    }
    if (isLive) {
      if (!onSave) {
        onOpenChange(false)
        return
      }
      setSaving(true)
      try {
        await onSave(scope)
        onOpenChange(false)
        toast.success('上下文范围已更新，将从下一条消息生效')
      } catch (error) {
        toast.error(error instanceof Error ? error.message : '范围保存失败')
      } finally {
        setSaving(false)
      }
      return
    }
    onOpenChange(false)
    await onSave?.(scope)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>编辑上下文范围</DialogTitle>
          <DialogDescription>
            范围保存在会话级，修改后将从下一条消息生效；Agent 不允许读取范围之外的邮件。
          </DialogDescription>
        </DialogHeader>

        <FieldGroup className="gap-4">
          <Field>
            <FieldLabel>账号</FieldLabel>
            {isLive && accounts.length > 0 ? (
              <div className="flex flex-col gap-2 rounded-md border p-2.5">
                {accounts.map((account) => (
                  <label key={account.id} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={selectedAccounts.length === 0 || selectedAccounts.includes(account.id)}
                      onCheckedChange={() => toggleAccount(account.id)}
                    />
                    <span>{account.name || account.email || account.id}</span>
                    <span className="ml-auto text-xs text-muted-foreground">{account.email}</span>
                  </label>
                ))}
                <p className="text-[11px] text-muted-foreground">全部勾选或全部不勾选表示全部账号</p>
              </div>
            ) : (
              <Select
                value={selectedAccounts.length === 1 ? selectedAccounts[0] : 'all'}
                onValueChange={(next) => setSelectedAccounts(next === 'all' ? [] : [next])}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="all">全部账号</SelectItem>
                    {accounts.map((account) => (
                      <SelectItem key={account.id} value={account.id}>
                        {account.name || account.email || account.id}
                      </SelectItem>
                    ))}
                    {accounts.length === 0 && (
                      <>
                        <SelectItem value="work">工作邮箱</SelectItem>
                        <SelectItem value="sales">客户邮箱</SelectItem>
                        <SelectItem value="personal">个人邮箱</SelectItem>
                      </>
                    )}
                  </SelectGroup>
                </SelectContent>
              </Select>
            )}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel>时间范围</FieldLabel>
              <Select value={preset} onValueChange={setPreset}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {SCOPE_PRESET_DAYS.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                    {isLive && <SelectItem value="custom">自定义日期…</SelectItem>}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel>文件夹</FieldLabel>
              <Select value={folder} onValueChange={setFolder}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="all">全部文件夹</SelectItem>
                    <SelectItem value="inbox">仅收件箱</SelectItem>
                    {folders.map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        {item.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          </div>
          {preset === 'custom' && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel>开始日期</FieldLabel>
                <Input type="date" value={customFrom} onChange={(event) => setCustomFrom(event.target.value)} />
              </Field>
              <Field>
                <FieldLabel>结束日期</FieldLabel>
                <Input type="date" value={customTo} onChange={(event) => setCustomTo(event.target.value)} />
              </Field>
            </div>
          )}
          <Field>
            <FieldLabel>标签</FieldLabel>
            {isLive ? (
              <Input
                value={label === 'none' ? '' : label}
                onChange={(event) => setLabel(event.target.value.trim() ? event.target.value : 'none')}
                placeholder="不限标签（输入标签名筛选）"
              />
            ) : (
              <Select value={label} onValueChange={setLabel}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="none">不限标签</SelectItem>
                    {(labels.length > 0 ? labels : prototypeMock.scopeFallbackLabels).map((item) => (
                      <SelectItem key={item} value={item}>
                        {item}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            )}
            <FieldDescription>默认不包含垃圾邮件与已删除；可手动纳入。</FieldDescription>
          </Field>
          <div className="flex flex-col gap-2">
            <Field orientation="horizontal">
              <Checkbox
                id="scope-trash"
                checked={includeTrash}
                onCheckedChange={(value) => setIncludeTrash(value === true)}
              />
              <FieldLabel htmlFor="scope-trash">包含垃圾邮件与已删除中的邮件</FieldLabel>
            </Field>
            <Field orientation="horizontal">
              <Checkbox
                id="scope-selected"
                checked={selectedOnly}
                disabled={availableSelectedIds.length === 0}
                onCheckedChange={(value) => setSelectedOnly(value === true)}
              />
              <FieldLabel htmlFor="scope-selected">
                仅检索当前选中的邮件（覆盖上述范围限制）
              </FieldLabel>
            </Field>
            {availableSelectedIds.length > 0 && (
              <p className="pl-6 text-[11px] text-muted-foreground">
                已选 {availableSelectedIds.length} 封邮件
              </p>
            )}
          </div>

          <Separator />

          {large && (
            <Alert>
              <TriangleAlertIcon />
              <AlertTitle>{warningTitle}</AlertTitle>
              <AlertDescription>
                范围较大时摘要与检索可能较慢。可以缩小时间范围，或选择「继续」——将只按相关性取前 50 封参与处理。
              </AlertDescription>
            </Alert>
          )}
          {isLive && !large && (
            <p className="text-xs text-muted-foreground">预计范围：{estimateNumber.toLocaleString('en-US')} 封邮件</p>
          )}

          <div className="flex flex-wrap gap-1.5">
            {tags.map((tag) => (
              <Badge key={tag} variant="secondary" className="text-[11px]">
                {tag}
              </Badge>
            ))}
          </div>
        </FieldGroup>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button variant="secondary" onClick={() => void handleSave(true)} disabled={saving}>
            缩小范围
          </Button>
          <Button onClick={() => void handleSave(false)} disabled={saving}>
            {isLive ? (saving ? '保存中…' : '继续') : '继续（按相关性取前 50 封）'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function buildRangeSafe(
  preset: string,
  customFrom: string,
  customTo: string,
  now: number,
): { from: number; to: number } {
  if (preset === 'custom') {
    const from = parseDateInput(customFrom, false)
    const to = parseDateInput(customTo, true)
    if (from !== null && to !== null && from <= to) return { from, to }
    return { from: now - DEFAULT_SCOPE_DAYS * DAY_MS, to: now }
  }
  const item = SCOPE_PRESET_DAYS.find((entry) => entry.value === preset) ?? SCOPE_PRESET_DAYS[1]
  return { from: now - item.days * DAY_MS, to: now }
}
