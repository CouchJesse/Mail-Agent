import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { DownloadIcon, PencilIcon, RefreshCwIcon, ScrollTextIcon } from 'lucide-react'
import { invoke, hasDesktopBridge } from '@/lib/ipc'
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
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { AccountDataRowDto, AccountAuditRowDto } from '../../../shared/ipcContracts'

type AccountDataRow = AccountDataRowDto
type AuditRow = AccountAuditRowDto

interface DataQuery {
  page: number
  pageSize: number
  keyword: string
  type: '' | 'imap' | 'pop3' | 'graph'
  status: string
  enabled: '' | 'true' | 'false'
  sort: 'email' | 'created_at' | 'message_count' | 'unread_count' | 'last_sync_at'
  order: 'asc' | 'desc'
}

const INITIAL_QUERY: DataQuery = {
  page: 1,
  pageSize: 10,
  keyword: '',
  type: '',
  status: '',
  enabled: '',
  sort: 'created_at',
  order: 'desc',
}

const STATUS_OPTIONS = [
  { value: 'all', label: '全部状态' },
  { value: 'online', label: '在线' },
  { value: 'syncing', label: '同步中' },
  { value: 'offline', label: '离线' },
  { value: 'auth_failed', label: '认证失败' },
  { value: 'config_error', label: '配置错误' },
]

const ACTION_LABELS: Record<string, string> = {
  delete: '删除账号',
  batch_delete: '批量删除',
  update: '编辑账号',
  batch_update: '批量更新',
  export: '导出数据',
}

function formatTime(ms: number | null): string {
  if (!ms) return '—'
  const date = new Date(ms)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('zh-CN', { hour12: false })
}

function formatSize(bytes: number): string {
  if (!bytes) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index += 1
  }
  return `${value.toFixed(index === 0 ? 0 : 1)} ${units[index]}`
}

function buildQuery(query: DataQuery, overrides: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    page: query.page,
    pageSize: query.pageSize,
    keyword: query.keyword.trim() || undefined,
    type: query.type || undefined,
    status: query.status || undefined,
    enabled: query.enabled === '' ? undefined : query.enabled === 'true',
    sort: query.sort,
    order: query.order,
    ...overrides,
  }
}

function downloadCsv(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

export function AccountDataManager() {
  const [query, setQuery] = useState<DataQuery>(INITIAL_QUERY)
  const [rows, setRows] = useState<AccountDataRow[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<AccountDataRow | null>(null)
  const [editName, setEditName] = useState('')
  const [editEnabled, setEditEnabled] = useState(true)
  const [auditOpen, setAuditOpen] = useState(false)
  const [auditRows, setAuditRows] = useState<AuditRow[]>([])
  const [auditTotal, setAuditTotal] = useState(0)
  const [auditPage, setAuditPage] = useState(1)

  const pageCount = Math.max(1, Math.ceil(total / query.pageSize))

  const load = useCallback(async (next: DataQuery) => {
    // 演示模式没有桌面后端，直接给出说明而不是发起失败请求
    if (!hasDesktopBridge()) {
      setError('演示模式不提供真实账号数据；请在桌面端查看与管理账号数据')
      setRows([])
      setTotal(0)
      return
    }
    setLoading(true)
    setError(null)
    const result = await invoke('accounts:data', buildQuery(next))
    if (result.ok) {
      setRows(result.items)
      setTotal(result.total)
      setSelected((prev) => prev.filter((id) => result.items.some((item) => item.id === id)))
    } else {
      setError(result.message ?? '账号数据加载失败')
      setRows([])
      setTotal(0)
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    // 放到宏任务中执行，避免在 effect 内同步 setState 触发额外渲染
    const timer = setTimeout(() => void load(query), 0)
    return () => clearTimeout(timer)
  }, [query, load])

  const loadAudit = useCallback(async (page: number) => {
    const result = await invoke('accounts:audit', { page, pageSize: 20 })
    if (result.ok) {
      setAuditRows(result.items)
      setAuditTotal(result.total)
      setAuditPage(result.page)
    } else {
      toast.error(result.message ?? '审计日志加载失败')
    }
  }, [])

  const openAudit = (): void => {
    setAuditOpen(true)
    void loadAudit(1)
  }

  const patchQuery = (patch: Partial<DataQuery>): void => {
    setQuery((prev) => ({ ...prev, page: patch.page ?? 1, ...patch }))
  }

  const toggleEnabled = async (row: AccountDataRow): Promise<void> => {
    setBusy(true)
    const result = await invoke('accounts:update', { accountId: row.id, patch: { enabled: !row.enabled } })
    setBusy(false)
    if (result.ok) {
      toast.success(`${row.email} 已${result.account.enabled ? '启用' : '停用'}`)
      void load(query)
    } else {
      toast.error(result.message ?? '更新失败')
    }
  }

  const batchToggle = async (enabled: boolean): Promise<void> => {
    if (selected.length === 0) return
    setBusy(true)
    const result = await invoke('accounts:batchUpdate', { accountIds: selected, patch: { enabled } })
    setBusy(false)
    if (result.ok) {
      toast.success(`已${enabled ? '启用' : '停用'} ${result.succeeded.length} 个账号${result.failed.length > 0 ? `，${result.failed.length} 个失败` : ''}`)
      void load(query)
    } else {
      toast.error(result.message ?? '批量更新失败')
    }
  }

  const exportCsv = async (): Promise<void> => {
    setBusy(true)
    const result = await invoke('accounts:export', buildQuery(query, { page: undefined, pageSize: undefined }))
    setBusy(false)
    if (result.ok) {
      downloadCsv(result.filename, result.content)
      toast.success(`已导出 ${result.rows} 条账号数据`)
    } else {
      toast.error(result.message ?? '导出失败')
    }
  }

  const openEdit = (row: AccountDataRow): void => {
    setEditing(row)
    setEditName(row.displayName ?? '')
    setEditEnabled(row.enabled)
  }

  const saveEdit = async (): Promise<void> => {
    if (!editing) return
    setBusy(true)
    const result = await invoke('accounts:update', {
      accountId: editing.id,
      patch: { displayName: editName.trim() || null, enabled: editEnabled },
    })
    setBusy(false)
    if (result.ok) {
      toast.success('账号信息已更新')
      setEditing(null)
      void load(query)
    } else {
      toast.error(result.message ?? '更新失败')
    }
  }

  const allSelected = rows.length > 0 && rows.every((row) => selected.includes(row.id))

  const summary = useMemo(() => {
    const messages = rows.reduce((sum, row) => sum + row.messageCount, 0)
    const unread = rows.reduce((sum, row) => sum + row.unreadCount, 0)
    const size = rows.reduce((sum, row) => sum + row.sizeBytes, 0)
    return { messages, unread, size }
  }, [rows])

  return (
    <Card className="gap-3">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <ScrollTextIcon className="size-4" />
          账号数据管理
        </CardTitle>
        <CardDescription className="text-xs">
          按条件查询账号邮件数据、批量维护账号状态并导出 CSV；所有变更（含删除与导出）都会写入审计日志。
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            className="h-8 w-48"
            placeholder="搜索邮箱或显示名"
            value={query.keyword}
            onChange={(event) => setQuery((prev) => ({ ...prev, keyword: event.target.value }))}
            onKeyDown={(event) => {
              if (event.key === 'Enter') patchQuery({ keyword: query.keyword })
            }}
          />
          <Select value={query.type || 'all'} onValueChange={(value) => patchQuery({ type: value === 'all' ? '' : (value as DataQuery['type']) })}>
            <SelectTrigger className="h-8 w-28">
              <SelectValue placeholder="协议" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部协议</SelectItem>
              <SelectItem value="imap">IMAP</SelectItem>
              <SelectItem value="pop3">POP3</SelectItem>
            </SelectContent>
          </Select>
          <Select value={query.status || 'all'} onValueChange={(value) => patchQuery({ status: value === 'all' ? '' : value })}>
            <SelectTrigger className="h-8 w-32">
              <SelectValue placeholder="状态" />
            </SelectTrigger>
            <SelectContent>
              {STATUS_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={query.enabled || 'all'} onValueChange={(value) => patchQuery({ enabled: value === 'all' ? '' : (value as DataQuery['enabled']) })}>
            <SelectTrigger className="h-8 w-28">
              <SelectValue placeholder="启用状态" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部</SelectItem>
              <SelectItem value="true">已启用</SelectItem>
              <SelectItem value="false">已停用</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="outline" size="sm" onClick={() => void load(query)} disabled={loading}>
            <RefreshCwIcon data-icon="inline-start" />
            刷新
          </Button>
          <Button variant="outline" size="sm" onClick={() => void exportCsv()} disabled={busy || total === 0}>
            <DownloadIcon data-icon="inline-start" />
            导出 CSV
          </Button>
          <Button variant="ghost" size="sm" onClick={openAudit}>
            审计日志
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>共 {total} 个账号</span>
          <span>本页邮件 {summary.messages} 封 · 未读 {summary.unread} · 占用 {formatSize(summary.size)}</span>
          {selected.length > 0 && <span className="text-foreground">已选 {selected.length} 项</span>}
          <div className="ml-auto flex items-center gap-1.5">
            <Button variant="outline" size="xs" disabled={busy || selected.length === 0} onClick={() => void batchToggle(true)}>
              批量启用
            </Button>
            <Button variant="outline" size="xs" disabled={busy || selected.length === 0} onClick={() => void batchToggle(false)}>
              批量停用
            </Button>
            <Button variant="ghost" size="xs" disabled={selected.length === 0} onClick={() => setSelected([])}>
              清除选择
            </Button>
          </div>
        </div>

        {error && <p className="text-xs text-destructive">{error}</p>}

        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-8">
                  <Checkbox
                    checked={allSelected}
                    onCheckedChange={(checked) => {
                      setSelected(checked ? rows.map((row) => row.id) : [])
                    }}
                  />
                </TableHead>
                <TableHead>邮箱</TableHead>
                <TableHead>协议</TableHead>
                <TableHead>状态</TableHead>
                <TableHead className="text-right">邮件</TableHead>
                <TableHead className="text-right">未读</TableHead>
                <TableHead className="text-right">占用</TableHead>
                <TableHead>最近同步</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={9} className="text-center text-xs text-muted-foreground">
                    正在加载账号数据…
                  </TableCell>
                </TableRow>
              )}
              {!loading && rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={9} className="text-center text-xs text-muted-foreground">
                    没有符合条件的账号
                  </TableCell>
                </TableRow>
              )}
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>
                    <Checkbox
                      checked={selected.includes(row.id)}
                      onCheckedChange={(checked) => {
                        setSelected((prev) => (checked ? [...prev, row.id] : prev.filter((id) => id !== row.id)))
                      }}
                    />
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="text-xs font-medium">{row.email}</span>
                      <span className="text-[11px] text-muted-foreground">
                        {row.displayName ?? '未命名'}
                        {row.isDefault ? ' · 默认账号' : ''}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline" className="text-[10px]">
                      {row.type.toUpperCase()}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <Badge variant={row.enabled ? 'secondary' : 'outline'} className="text-[10px]">
                      {row.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right text-xs">{row.messageCount}</TableCell>
                  <TableCell className="text-right text-xs">{row.unreadCount}</TableCell>
                  <TableCell className="text-right text-xs">{formatSize(row.sizeBytes)}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{formatTime(row.lastSyncAt)}</TableCell>
                  <TableCell className="text-right">
                    <div className="flex items-center justify-end gap-1">
                      <Switch
                        checked={row.enabled}
                        disabled={busy}
                        onCheckedChange={() => void toggleEnabled(row)}
                        aria-label={`${row.email} 启用状态`}
                      />
                      <Button variant="ghost" size="xs" onClick={() => openEdit(row)}>
                        <PencilIcon data-icon="inline-start" />
                        编辑
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>
            第 {query.page} / {pageCount} 页
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="xs"
              disabled={query.page <= 1 || loading}
              onClick={() => patchQuery({ page: query.page - 1 })}
            >
              上一页
            </Button>
            <Button
              variant="outline"
              size="xs"
              disabled={query.page >= pageCount || loading}
              onClick={() => patchQuery({ page: query.page + 1 })}
            >
              下一页
            </Button>
          </div>
        </div>
      </CardContent>

      <Dialog open={editing !== null} onOpenChange={(value) => !value && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>编辑账号 · {editing?.email}</DialogTitle>
            <DialogDescription>仅修改显示名称与启用状态；邮箱、协议与凭据请使用「编辑配置」。</DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor="account-data-name">显示名称</FieldLabel>
            <Input id="account-data-name" value={editName} onChange={(event) => setEditName(event.target.value)} />
          </Field>
          <div className="flex items-center justify-between rounded-lg border p-3">
            <span className="text-xs">启用该账号（停用后不再自动收信）</span>
            <Switch checked={editEnabled} onCheckedChange={setEditEnabled} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>
              取消
            </Button>
            <Button onClick={() => void saveEdit()} disabled={busy}>
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={auditOpen} onOpenChange={setAuditOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>账号操作审计日志</DialogTitle>
            <DialogDescription>共 {auditTotal} 条记录，按时间倒序展示；导出、编辑、删除与批量操作均可追溯。</DialogDescription>
          </DialogHeader>
          <div className="app-scroll max-h-80 overflow-y-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>时间</TableHead>
                  <TableHead>动作</TableHead>
                  <TableHead>账号</TableHead>
                  <TableHead>结果</TableHead>
                  <TableHead>操作者</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {auditRows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center text-xs text-muted-foreground">
                      暂无审计记录
                    </TableCell>
                  </TableRow>
                )}
                {auditRows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="text-xs text-muted-foreground">{formatTime(row.createdAt)}</TableCell>
                    <TableCell className="text-xs">{ACTION_LABELS[row.action] ?? row.action}</TableCell>
                    <TableCell className="text-xs">{row.accountEmail ?? '—'}</TableCell>
                    <TableCell>
                      <Badge variant={row.result === 'success' ? 'secondary' : 'destructive'} className="text-[10px]">
                        {row.result === 'success' ? '成功' : '失败'}
                      </Badge>
                      {row.errorMessage && (
                        <span className="ml-1 text-[10px] text-muted-foreground">{row.errorMessage}</span>
                      )}
                    </TableCell>
                    <TableCell className="text-xs">{row.actor}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <DialogFooter className="justify-between">
            <div className="flex items-center gap-1.5">
              <Button variant="outline" size="xs" disabled={auditPage <= 1} onClick={() => void loadAudit(auditPage - 1)}>
                上一页
              </Button>
              <Button
                variant="outline"
                size="xs"
                disabled={auditPage * 20 >= auditTotal}
                onClick={() => void loadAudit(auditPage + 1)}
              >
                下一页
              </Button>
            </div>
            <Button variant="outline" onClick={() => setAuditOpen(false)}>
              关闭
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
