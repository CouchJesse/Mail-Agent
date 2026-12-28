import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  CalendarPlusIcon,
  DownloadIcon,
  FolderPlusIcon,
  MailIcon,
  PencilIcon,
  SearchIcon,
  Trash2Icon,
  UploadIcon,
  UserPlusIcon,
  UsersIcon,
} from 'lucide-react'
import { toast } from 'sonner'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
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
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { PageHeader } from '@/components/shared/bits'
import { invoke } from '@/lib/ipc'
import {
  buildContactGroupSidebar,
  contactColorClass,
  contactInitial,
  contactToForm,
  describeImportResult,
  formToContactInput,
  formatContactLastContact,
  validateContactForm,
  type ContactFormState,
} from '@/lib/contactsView'
import { cn } from '@/lib/utils'
import type {
  ContactDto,
  ContactExportFormat,
  ContactGroupDto,
  ContactImportPreview,
  ContactImportResult,
  ContactImportStrategy,
  ParsedContactRow,
} from '../../../shared/p6Contracts'

function downloadText(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  }
  return btoa(binary)
}

function ImportDialogLive({
  open,
  onOpenChange,
  onImported,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onImported: () => void
}) {
  const [step, setStep] = useState<'select' | 'preview' | 'result'>('select')
  const [file, setFile] = useState<{ name: string; base64: string } | null>(null)
  const [encoding, setEncoding] = useState('auto')
  const [strategy, setStrategy] = useState<ContactImportStrategy>('merge')
  const [preview, setPreview] = useState<ContactImportPreview | null>(null)
  const [result, setResult] = useState<ContactImportResult | null>(null)
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  function reset() {
    setStep('select')
    setFile(null)
    setEncoding('auto')
    setStrategy('merge')
    setPreview(null)
    setResult(null)
    setBusy(false)
  }

  async function handleFile(selected: File | undefined) {
    if (!selected) return
    if (!/\.(vcf|csv)$/i.test(selected.name)) {
      toast.error('仅支持 .vcf 或 .csv 文件')
      return
    }
    const base64 = await fileToBase64(selected)
    setFile({ name: selected.name, base64 })
    setPreview(null)
  }

  async function loadPreview() {
    if (!file) {
      toast.error('请先选择 .vcf 或 .csv 文件')
      return
    }
    setBusy(true)
    const response = await invoke('contacts:importPreview', {
      fileName: file.name,
      contentBase64: file.base64,
      ...(encoding === 'auto' ? {} : { encoding }),
    })
    setBusy(false)
    if (!response.ok) {
      toast.error(response.message)
      return
    }
    setPreview(response)
    setStep('preview')
  }

  async function confirmImport() {
    if (!file || !preview) return
    setBusy(true)
    const response = await invoke('contacts:import', {
      fileName: file.name,
      contentBase64: file.base64,
      strategy,
      ...(encoding === 'auto' ? {} : { encoding }),
    })
    setBusy(false)
    if (!response.ok) {
      toast.error(response.message)
      return
    }
    setResult(response.result)
    setStep('result')
    onImported()
    toast.success('联系人导入完成')
  }

  const previewRows: ParsedContactRow[] = preview?.preview ?? []

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        onOpenChange(value)
        if (!value) reset()
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>导入联系人</DialogTitle>
          <DialogDescription>
            支持 vCard（.vcf）与 CSV；导入前预览前 20 条并选择重复处理策略，单次上限 10,000 条。
          </DialogDescription>
        </DialogHeader>

        {step === 'select' && (
          <div className="flex flex-col gap-4">
            <input
              ref={inputRef}
              type="file"
              accept=".vcf,.csv"
              className="hidden"
              onChange={(event) => void handleFile(event.target.files?.[0])}
            />
            <button
              type="button"
              className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-6 text-center transition-colors hover:bg-muted/40"
              onClick={() => inputRef.current?.click()}
            >
              <UploadIcon className="size-6 text-muted-foreground" />
              <span className="text-sm font-medium">{file ? file.name : '点击选择文件或拖拽到此处'}</span>
              <span className="text-xs text-muted-foreground">支持 .vcf / .csv，自动识别 UTF-8 与 GBK 编码</span>
            </button>
            <FieldGroup className="grid gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel>已选择文件</FieldLabel>
                <Input value={file?.name ?? ''} readOnly placeholder="尚未选择文件" />
              </Field>
              <Field>
                <FieldLabel>文件编码</FieldLabel>
                <Select value={encoding} onValueChange={setEncoding}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="auto">自动识别</SelectItem>
                      <SelectItem value="utf-8">UTF-8</SelectItem>
                      <SelectItem value="gbk">GBK / GB18030</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <FieldDescription>乱码时允许手动切换编码重试。</FieldDescription>
              </Field>
            </FieldGroup>
            {preview && (
              <p className="text-xs text-muted-foreground">
                最近一次解析：{preview.format.toUpperCase()} · {preview.encoding.toUpperCase()} · 共 {preview.total} 条
              </p>
            )}
          </div>
        )}

        {step === 'preview' && preview && (
          <div className="flex flex-col gap-3">
            <Alert>
              <AlertTitle>
                解析完成：发现 {preview.total} 条联系人，重复 {preview.duplicates} 条，无效 {preview.invalid} 条，预览前{' '}
                {previewRows.length} 条
              </AlertTitle>
              <AlertDescription>
                {preview.format.toUpperCase()} · {preview.encoding.toUpperCase()}；无邮箱且无电话的记录将计入失败明细。
              </AlertDescription>
            </Alert>
            <div className="max-h-64 overflow-auto rounded-lg border">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-muted/80 text-muted-foreground">
                  <tr>
                    <th className="px-2.5 py-1.5 text-left font-medium">姓名</th>
                    <th className="px-2.5 py-1.5 text-left font-medium">邮箱</th>
                    <th className="px-2.5 py-1.5 text-left font-medium">电话</th>
                    <th className="px-2.5 py-1.5 text-left font-medium">公司</th>
                    <th className="px-2.5 py-1.5 text-left font-medium">分组</th>
                    <th className="px-2.5 py-1.5 text-left font-medium">状态</th>
                  </tr>
                </thead>
                <tbody>
                  {previewRows.map((row) => (
                    <tr key={`${row.index}-${row.line}`} className="border-t">
                      <td className="px-2.5 py-1.5">{row.name || '—'}</td>
                      <td className="px-2.5 py-1.5">{row.emails.join('; ') || '—'}</td>
                      <td className="px-2.5 py-1.5">{row.phones.join('; ') || '—'}</td>
                      <td className="px-2.5 py-1.5">{row.company || '—'}</td>
                      <td className="px-2.5 py-1.5">{row.groups.join('、') || '—'}</td>
                      <td className="px-2.5 py-1.5">
                        {!row.valid ? (
                          <span className="text-destructive">{row.error ?? '无效'}</span>
                        ) : row.duplicate ? (
                          <Badge variant="secondary">重复</Badge>
                        ) : (
                          <span className="text-muted-foreground">新增</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <FieldGroup className="gap-2">
              <FieldLabel>重复联系人处理</FieldLabel>
              <RadioGroup
                value={strategy}
                onValueChange={(value) => setStrategy(value as ContactImportStrategy)}
                className="flex flex-wrap gap-4"
              >
                <Field orientation="horizontal">
                  <RadioGroupItem value="add" id="imp-add" />
                  <FieldLabel htmlFor="imp-add">全部新增</FieldLabel>
                </Field>
                <Field orientation="horizontal">
                  <RadioGroupItem value="merge" id="imp-merge" />
                  <FieldLabel htmlFor="imp-merge">按邮箱合并更新</FieldLabel>
                </Field>
                <Field orientation="horizontal">
                  <RadioGroupItem value="skip" id="imp-skip" />
                  <FieldLabel htmlFor="imp-skip">跳过重复</FieldLabel>
                </Field>
              </RadioGroup>
            </FieldGroup>
          </div>
        )}

        {step === 'result' && result && (
          <div className="flex flex-col gap-3">
            <Alert>
              <AlertTitle>导入完成</AlertTitle>
              <AlertDescription>{describeImportResult(result)}</AlertDescription>
            </Alert>
            <div className="grid grid-cols-4 gap-2 text-center">
              {[
                ['新增', result.added],
                ['更新', result.updated],
                ['跳过', result.skipped],
                ['失败', result.failed],
              ].map(([label, value]) => (
                <div key={String(label)} className="rounded-lg border p-3">
                  <p className="text-lg font-semibold">{value}</p>
                  <p className="text-xs text-muted-foreground">{label}</p>
                </div>
              ))}
            </div>
            {result.failed > 0 && (
              <div className="max-h-32 overflow-auto rounded-lg border p-2 text-xs text-muted-foreground">
                {result.failures.slice(0, 20).map((failure) => (
                  <p key={`${failure.index}-${failure.line}`}>
                    第 {failure.line} 行 {failure.name || '未命名'}：{failure.error}
                  </p>
                ))}
                {result.failures.length > 20 && <p>… 其余 {result.failures.length - 20} 条见失败明细 CSV</p>}
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          {step === 'select' && (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                取消
              </Button>
              <Button disabled={busy || !file} onClick={() => void loadPreview()}>
                {busy ? '解析中…' : '下一步：预览'}
              </Button>
            </>
          )}
          {step === 'preview' && (
            <>
              <Button variant="outline" onClick={() => setStep('select')}>
                上一步
              </Button>
              <Button disabled={busy} onClick={() => void confirmImport()}>
                {busy ? '导入中…' : '开始导入'}
              </Button>
            </>
          )}
          {step === 'result' && (
            <>
              <Button
                variant="outline"
                disabled={!result || result.failures.length === 0}
                onClick={() => {
                  if (!result) return
                  downloadText('contacts_import_failures.csv', result.failureCsv, 'text/csv;charset=utf-8')
                  toast.success('已下载失败明细 CSV')
                }}
              >
                <DownloadIcon data-icon="inline-start" />
                下载失败明细
              </Button>
              <Button onClick={() => onOpenChange(false)}>完成</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ContactFormLive({
  initial,
  groups,
  onSubmit,
  onCancel,
}: {
  initial: ContactFormState
  groups: ContactGroupDto[]
  onSubmit: (form: ContactFormState) => void
  onCancel: () => void
}) {
  const [form, setForm] = useState<ContactFormState>(initial)
  const [error, setError] = useState<string | null>(null)

  function patch(next: Partial<ContactFormState>) {
    setForm((prev) => ({ ...prev, ...next }))
  }

  return (
    <>
      <div className="app-scroll flex-1 overflow-y-auto px-4">
        <FieldGroup className="gap-3">
          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel htmlFor="ct-name">姓名</FieldLabel>
              <Input id="ct-name" value={form.name} onChange={(event) => patch({ name: event.target.value })} placeholder="1–50 字" />
            </Field>
            <Field>
              <FieldLabel htmlFor="ct-nick">昵称</FieldLabel>
              <Input id="ct-nick" value={form.nickname} onChange={(event) => patch({ nickname: event.target.value })} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel htmlFor="ct-company">公司</FieldLabel>
              <Input id="ct-company" value={form.company} onChange={(event) => patch({ company: event.target.value })} />
            </Field>
            <Field>
              <FieldLabel htmlFor="ct-title">职务</FieldLabel>
              <Input id="ct-title" value={form.title} onChange={(event) => patch({ title: event.target.value })} />
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor="ct-emails">邮箱（每行一个，首个为首选）</FieldLabel>
            <Textarea
              id="ct-emails"
              value={form.emailsText}
              onChange={(event) => patch({ emailsText: event.target.value })}
              placeholder={'name@example.com\nwork@example.com'}
              rows={2}
            />
            <FieldDescription>至少填写一个邮箱或电话。</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="ct-phones">电话（每行一个）</FieldLabel>
            <Textarea
              id="ct-phones"
              value={form.phonesText}
              onChange={(event) => patch({ phonesText: event.target.value })}
              rows={2}
            />
          </Field>
          <Field>
            <FieldLabel>分组</FieldLabel>
            <div className="flex flex-wrap gap-3 pt-1">
              {groups.map((group) => (
                <label key={group.id} className="flex items-center gap-1.5 text-xs">
                  <Checkbox
                    checked={form.groupIds.includes(group.id)}
                    onCheckedChange={(checked) =>
                      patch({
                        groupIds:
                          checked === true
                            ? [...new Set([...form.groupIds, group.id])]
                            : form.groupIds.filter((id) => id !== group.id),
                      })
                    }
                  />
                  {group.name}
                </label>
              ))}
            </div>
          </Field>
          <Field>
            <FieldLabel htmlFor="ct-note">备注</FieldLabel>
            <Textarea
              id="ct-note"
              value={form.note}
              onChange={(event) => patch({ note: event.target.value })}
              maxLength={500}
              placeholder="≤ 500 字"
            />
          </Field>
          {error && <p className="text-xs text-destructive">{error}</p>}
        </FieldGroup>
      </div>
      <SheetFooter>
        <Button variant="outline" onClick={onCancel}>
          取消
        </Button>
        <Button
          onClick={() => {
            const message = validateContactForm(form)
            if (message) {
              setError(message)
              return
            }
            onSubmit(form)
          }}
        >
          保存联系人
        </Button>
      </SheetFooter>
    </>
  )
}

export function ContactsPageLive() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [contacts, setContacts] = useState<ContactDto[]>([])
  const [groups, setGroups] = useState<ContactGroupDto[]>([])
  const [total, setTotal] = useState(0)
  const [ungroupedCount, setUngroupedCount] = useState(0)
  const [activeGroup, setActiveGroup] = useState('all')
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [loading, setLoading] = useState(true)
  const [importOpen, setImportOpen] = useState(params.get('dialog') === 'import')
  const [editOpen, setEditOpen] = useState(false)
  const [editForm, setEditForm] = useState<ContactFormState>(() => contactToForm(null))
  const [groupDialogOpen, setGroupDialogOpen] = useState(false)
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null)
  const [groupName, setGroupName] = useState('')
  const [now] = useState(() => Date.now())

  async function load(preferId?: string) {
    const response = await invoke('contacts:list', {
      groupId: activeGroup,
      ...(query.trim() ? { query: query.trim() } : {}),
    })
    if (!response.ok) {
      toast.error(response.message)
      setLoading(false)
      return
    }
    setContacts(response.contacts)
    setGroups(response.groups)
    setTotal(response.total)
    setUngroupedCount(response.ungroupedCount)
    setSelectedId((prev) => {
      const candidate = preferId ?? prev
      if (response.contacts.some((contact) => contact.id === candidate)) return candidate
      return response.contacts[0]?.id ?? ''
    })
    setLoading(false)
  }

  useEffect(() => {
    setLoading(true)
    const timer = window.setTimeout(() => void load(), 120)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeGroup, query])

  useEffect(() => {
    if (params.get('dialog') === 'import') setImportOpen(true)
  }, [params])

  const sidebar = useMemo(() => buildContactGroupSidebar(groups, total, ungroupedCount), [groups, total, ungroupedCount])
  const selected = contacts.find((contact) => contact.id === selectedId) ?? contacts[0] ?? null

  function openEdit(contact: ContactDto | null) {
    setEditForm(contactToForm(contact))
    setEditOpen(true)
  }

  async function saveContact(form: ContactFormState) {
    const response = await invoke('contacts:save', {
      ...(form.id ? { id: form.id } : {}),
      contact: formToContactInput(form),
    })
    if (!response.ok) {
      toast.error(response.message)
      return
    }
    setEditOpen(false)
    await load(response.contact.id)
    toast.success(form.id ? '联系人已更新' : '联系人已新建')
  }

  async function deleteContact(contact: ContactDto) {
    const response = await invoke('contacts:delete', { id: contact.id })
    if (!response.ok) {
      toast.error(response.message)
      return
    }
    await load()
    toast.success('联系人已删除')
  }

  function openCreateGroup() {
    setEditingGroupId(null)
    setGroupName('')
    setGroupDialogOpen(true)
  }

  function openRenameGroup(group: ContactGroupDto) {
    setEditingGroupId(group.id)
    setGroupName(group.name)
    setGroupDialogOpen(true)
  }

  async function saveGroup() {
    const name = groupName.trim()
    if (!name) {
      toast.error('请输入分组名称')
      return
    }
    const response = await invoke('contacts:groups:save', {
      ...(editingGroupId ? { id: editingGroupId } : {}),
      group: { name },
    })
    if (!response.ok) {
      toast.error(response.message)
      return
    }
    setGroups(response.groups)
    setGroupDialogOpen(false)
    toast.success(editingGroupId ? '分组已重命名' : '分组已新建')
    await load()
  }

  async function removeGroup(group: ContactGroupDto) {
    const response = await invoke('contacts:groups:delete', { id: group.id })
    if (!response.ok) {
      toast.error(response.message)
      return
    }
    setGroups(response.groups)
    if (activeGroup === group.id) setActiveGroup('all')
    else await load()
    toast.success('分组已删除，联系人保留')
  }

  async function exportContacts(format: ContactExportFormat) {
    const groupFilter = activeGroup === 'all' || activeGroup === 'ungrouped' ? null : activeGroup
    const response = await invoke('contacts:export', { format, groupId: groupFilter })
    if (!response.ok) {
      toast.error(response.message)
      return
    }
    downloadText(response.export.filename, response.export.content, response.export.mimeType)
    toast.success(`已导出 ${response.export.count} 位联系人（${response.export.filename}）`)
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        icon={<UsersIcon className="size-4" />}
        title="通讯录"
        description="联系人、分组与 vCard / CSV 导入导出；写入和规则匹配时直接从本机通讯录联想"
        actions={
          <>
            <Button variant="ghost" size="sm" onClick={() => void exportContacts('vcf')}>
              <DownloadIcon data-icon="inline-start" />
              导出 vCard
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void exportContacts('csv')}>
              导出 CSV
            </Button>
            <Button variant="outline" size="sm" onClick={() => setImportOpen(true)}>
              <UploadIcon data-icon="inline-start" />
              导入 vCard / CSV
            </Button>
            <Button size="sm" onClick={() => openEdit(null)}>
              <UserPlusIcon data-icon="inline-start" />
              新建联系人
            </Button>
          </>
        }
      />

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-48 shrink-0 flex-col border-r bg-sidebar p-2">
          <div className="flex flex-col gap-0.5">
            {sidebar.map((group) => (
              <button
                key={group.id}
                type="button"
                onClick={() => setActiveGroup(group.id)}
                className={cn(
                  'flex items-center justify-between rounded-lg px-2 py-1.5 text-left text-[13px] transition-colors',
                  activeGroup === group.id
                    ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
                    : 'hover:bg-sidebar-accent/60',
                )}
              >
                <span className="truncate">{group.name}</span>
                <span className="text-[11px] text-muted-foreground">{group.count}</span>
              </button>
            ))}
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="mt-2 justify-start gap-2 text-xs text-muted-foreground"
            onClick={openCreateGroup}
          >
            <FolderPlusIcon data-icon="inline-start" />
            新建分组
          </Button>
          <div className="mt-auto rounded-lg border bg-card p-3">
            <p className="text-xs font-medium">从其他邮箱迁移？</p>
            <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
              迁移向导可同时导入 EML / MBOX 与联系人。
            </p>
            <Button variant="outline" size="xs" className="mt-2 w-full" onClick={() => navigate('/migration')}>
              打开迁移向导
            </Button>
          </div>
        </aside>

        <section className="flex min-w-0 flex-1 flex-col border-r">
          <div className="flex shrink-0 items-center gap-2 border-b p-3">
            <InputGroup className="h-8 flex-1">
              <InputGroupAddon>
                <SearchIcon />
              </InputGroupAddon>
              <InputGroupInput
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索姓名、公司或邮箱"
              />
            </InputGroup>
            <span className="shrink-0 text-[11px] text-muted-foreground">共 {contacts.length} 位</span>
          </div>
          <div className="app-scroll min-h-0 flex-1 overflow-y-auto">
            {loading && contacts.length === 0 && (
              <p className="p-6 text-center text-xs text-muted-foreground">正在加载联系人…</p>
            )}
            {contacts.map((contact, index) => {
              const active = selected?.id === contact.id
              return (
                <button
                  key={contact.id}
                  type="button"
                  onClick={() => setSelectedId(contact.id)}
                  className={cn(
                    'flex w-full items-center gap-3 border-b px-3 py-2.5 text-left transition-colors',
                    active ? 'bg-accent/60' : 'hover:bg-muted/40',
                  )}
                >
                  <Avatar className="size-8 shrink-0">
                    <AvatarFallback className={cn('text-xs font-medium text-white', contactColorClass(index))}>
                      {contactInitial(contact.name)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-medium">{contact.name}</span>
                      <span className="truncate text-[11px] text-muted-foreground">
                        {[contact.title, contact.company].filter(Boolean).join(' · ')}
                      </span>
                    </div>
                    <span className="truncate text-xs text-muted-foreground">
                      {contact.emails[0] ?? contact.phones[0] ?? '—'}
                    </span>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {contact.groups.map((group) => (
                      <Badge key={group.id} variant="secondary" className="text-[10px]">
                        {group.name}
                      </Badge>
                    ))}
                    <span className="text-[10px] text-muted-foreground">往来 {contact.mailCount} 封</span>
                  </div>
                </button>
              )
            })}
            {!loading && contacts.length === 0 && (
              <div className="flex h-full items-center justify-center p-6">
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <UsersIcon />
                    </EmptyMedia>
                    <EmptyTitle>没有匹配的联系人</EmptyTitle>
                    <EmptyDescription>调整分组或搜索关键词，或新建联系人。</EmptyDescription>
                  </EmptyHeader>
                </Empty>
              </div>
            )}
          </div>
        </section>

        <aside className="hidden w-[340px] shrink-0 flex-col bg-card md:flex">
          {selected ? (
            <>
              <div className="flex flex-col gap-2 border-b p-4">
                <div className="flex items-start gap-3">
                  <Avatar className="size-12">
                    <AvatarFallback className={cn('text-base font-medium text-white', contactColorClass(contacts.findIndex((item) => item.id === selected.id)))}>
                      {contactInitial(selected.name)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-base font-semibold">{selected.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {[selected.title, selected.company].filter(Boolean).join(' · ') || '—'}
                    </span>
                    <div className="flex flex-wrap gap-1 pt-1">
                      {selected.groups.map((group) => (
                        <Badge key={group.id} variant="secondary" className="text-[10px]">
                          {group.name}
                        </Badge>
                      ))}
                    </div>
                  </div>
                  <Button variant="ghost" size="icon-sm" aria-label="编辑联系人" onClick={() => openEdit(selected)}>
                    <PencilIcon />
                  </Button>
                </div>
              </div>
              <div className="app-scroll flex-1 overflow-y-auto p-4">
                <div className="flex flex-col gap-3 text-xs">
                  <div className="grid grid-cols-[64px_1fr] gap-y-2">
                    <span className="text-muted-foreground">邮箱</span>
                    <span className="flex flex-col gap-1">
                      {selected.emails.length === 0 && <span className="text-muted-foreground">—</span>}
                      {selected.emails.map((email, index) => (
                        <span key={email} className="flex items-center gap-1.5">
                          {email}
                          {index === 0 && (
                            <Badge variant="secondary" className="text-[10px]">
                              首选
                            </Badge>
                          )}
                        </span>
                      ))}
                    </span>
                    <span className="text-muted-foreground">电话</span>
                    <span>{selected.phones.join(' / ') || '—'}</span>
                    <span className="text-muted-foreground">最近联系</span>
                    <span>{formatContactLastContact(selected.lastContactAt, now)}</span>
                    <span className="text-muted-foreground">往来邮件</span>
                    <span>{selected.mailCount} 封</span>
                    {selected.nickname && (
                      <>
                        <span className="text-muted-foreground">昵称</span>
                        <span>{selected.nickname}</span>
                      </>
                    )}
                    {selected.note && (
                      <>
                        <span className="text-muted-foreground">备注</span>
                        <span className="text-muted-foreground">{selected.note}</span>
                      </>
                    )}
                  </div>
                  <div className="rounded-lg border bg-muted/20 p-3">
                    <p className="mb-2 text-xs font-medium">快捷动作</p>
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() =>
                          navigate(
                            `/compose?mode=new${selected.emails[0] ? `&to=${encodeURIComponent(selected.emails[0])}` : ''}`,
                          )
                        }
                      >
                        <MailIcon data-icon="inline-start" />
                        发邮件
                      </Button>
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() =>
                          navigate(
                            `/calendar?dialog=event${selected.name ? `&title=${encodeURIComponent(`与${selected.name}沟通`)}` : ''}`,
                          )
                        }
                      >
                        <CalendarPlusIcon data-icon="inline-start" />
                        新建日程
                      </Button>
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => navigate(`/search?q=${encodeURIComponent(selected.emails[0] ?? selected.name)}`)}
                      >
                        查看往来邮件
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
              <div className="flex shrink-0 items-center justify-between border-t p-3">
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-destructive"
                  onClick={() => void deleteContact(selected)}
                >
                  <Trash2Icon data-icon="inline-start" />
                  删除联系人
                </Button>
                <Button size="sm" onClick={() => openEdit(selected)}>
                  编辑资料
                </Button>
              </div>
            </>
          ) : (
            <div className="flex h-full items-center justify-center p-6">
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <UsersIcon />
                  </EmptyMedia>
                  <EmptyTitle>选择一位联系人</EmptyTitle>
                  <EmptyDescription>查看联系方式、历史往来与快捷动作。</EmptyDescription>
                </EmptyHeader>
              </Empty>
            </div>
          )}
        </aside>
      </div>

      <ImportDialogLive open={importOpen} onOpenChange={setImportOpen} onImported={() => void load()} />

      <Sheet open={editOpen} onOpenChange={setEditOpen}>
        <SheetContent className="sm:max-w-md">
          <SheetHeader>
            <SheetTitle>{editForm.id ? '编辑联系人' : '新建联系人'}</SheetTitle>
            <SheetDescription>至少填写一个邮箱或电话；邮箱可标记首选，分组为单层次多选。</SheetDescription>
          </SheetHeader>
          <ContactFormLive
            key={editForm.id ?? 'new'}
            initial={editForm}
            groups={groups}
            onSubmit={(form) => void saveContact(form)}
            onCancel={() => setEditOpen(false)}
          />
        </SheetContent>
      </Sheet>

      <Dialog open={groupDialogOpen} onOpenChange={setGroupDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingGroupId ? '重命名分组' : '新建分组'}</DialogTitle>
            <DialogDescription>分组名 1–20 字且不可重名；删除分组不会删除联系人。</DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor="new-group">分组名称</FieldLabel>
            <Input
              id="new-group"
              value={groupName}
              onChange={(event) => setGroupName(event.target.value)}
              placeholder="如：合作伙伴"
            />
          </Field>
          {!editingGroupId && (
            <>
              <Separator />
              <div className="flex flex-col gap-1">
                <p className="text-xs text-muted-foreground">已有分组（可重命名或删除）</p>
                {groups.map((group) => (
                  <div key={group.id} className="flex items-center justify-between rounded-md border px-2 py-1 text-xs">
                    <span>
                      {group.name} · {group.count}
                    </span>
                    <div className="flex items-center gap-1">
                      <Button variant="ghost" size="icon-xs" aria-label="重命名分组" onClick={() => openRenameGroup(group)}>
                        <PencilIcon />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label="删除分组"
                        onClick={() => void removeGroup(group)}
                      >
                        <Trash2Icon />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setGroupDialogOpen(false)}>
              取消
            </Button>
            <Button onClick={() => void saveGroup()}>保存</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
