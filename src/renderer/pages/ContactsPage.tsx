import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { isMockEnabled } from '@/lib/env'
import { ContactsPageLive } from '@/components/contacts/ContactsPageLive'
import {
  CalendarPlusIcon,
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
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group'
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
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { PageHeader } from '@/components/shared/bits'
import { contactGroups, contacts as initialContacts, type Contact } from '@/lib/mock-data'
import { cn } from '@/lib/utils'

function ImportContactsDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [step, setStep] = useState<'select' | 'preview' | 'result'>('select')
  const [fileName, setFileName] = useState('contacts_20261222.vcf')
  const [encoding, setEncoding] = useState('utf-8')
  const [strategy, setStrategy] = useState('merge')

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        onOpenChange(v)
        if (!v) setStep('select')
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
            <button
              type="button"
              className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-6 text-center transition-colors hover:bg-muted/40"
              onClick={() => setStep('preview')}
            >
              <UploadIcon className="size-6 text-muted-foreground" />
              <span className="text-sm font-medium">点击选择文件或拖拽到此处</span>
              <span className="text-xs text-muted-foreground">
                支持 .vcf / .csv，自动识别 UTF-8 与 GBK 编码
              </span>
            </button>
            <FieldGroup className="grid gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel>已选择文件</FieldLabel>
                <Input
                  value={fileName}
                  onChange={(e) => setFileName(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel>文件编码</FieldLabel>
                <Select value={encoding} onValueChange={setEncoding}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="utf-8">UTF-8（自动识别）</SelectItem>
                      <SelectItem value="gbk">GBK / GB18030</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <FieldDescription>乱码时允许手动切换编码重试。</FieldDescription>
              </Field>
            </FieldGroup>
          </div>
        )}

        {step === 'preview' && (
          <div className="flex flex-col gap-3">
            <Alert>
              <AlertTitle>解析完成：发现 42 条联系人，预览前 4 条</AlertTitle>
              <AlertDescription>
                CSV 字段将自动映射到姓名、邮箱、电话、公司、分组；可在导入前调整映射。
              </AlertDescription>
            </Alert>
            <div className="overflow-hidden rounded-lg border">
              <table className="w-full text-xs">
                <thead className="bg-muted/60 text-muted-foreground">
                  <tr>
                    <th className="px-2.5 py-1.5 text-left font-medium">姓名</th>
                    <th className="px-2.5 py-1.5 text-left font-medium">邮箱</th>
                    <th className="px-2.5 py-1.5 text-left font-medium">电话</th>
                    <th className="px-2.5 py-1.5 text-left font-medium">公司</th>
                    <th className="px-2.5 py-1.5 text-left font-medium">分组</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ['王敏', 'wang@client.cn', '138-0000-1024', '客户公司', '客户'],
                    ['李强', 'li@corp.cn', '138-0000-2048', '本公司', '同事'],
                    ['陈静', 'chen@client.cn', '139-0000-3001', '客户公司', '客户'],
                    ['赵敏', 'zhao@supplier.cn', '137-0000-4002', '供应商公司', '供应商'],
                  ].map((row) => (
                    <tr key={row[1]} className="border-t">
                      {row.map((cell) => (
                        <td key={cell} className="px-2.5 py-1.5">
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <FieldGroup className="gap-2">
              <FieldLabel>重复联系人处理</FieldLabel>
              <RadioGroup value={strategy} onValueChange={setStrategy} className="flex flex-wrap gap-4">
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

        {step === 'result' && (
          <div className="flex flex-col gap-3">
            <Alert>
              <AlertTitle>导入完成</AlertTitle>
              <AlertDescription>
                新增 18 · 更新 6 · 跳过 15 · 失败 3（已下载失败明细）
              </AlertDescription>
            </Alert>
            <div className="grid grid-cols-4 gap-2 text-center">
              {[
                ['新增', '18'],
                ['更新', '6'],
                ['跳过', '15'],
                ['失败', '3'],
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg border p-3">
                  <p className="text-lg font-semibold">{value}</p>
                  <p className="text-xs text-muted-foreground">{label}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        <DialogFooter>
          {step === 'select' && (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                取消
              </Button>
              <Button onClick={() => setStep('preview')}>下一步：预览</Button>
            </>
          )}
          {step === 'preview' && (
            <>
              <Button variant="outline" onClick={() => setStep('select')}>
                上一步
              </Button>
              <Button
                onClick={() => {
                  setStep('result')
                  toast.success('联系人导入完成')
                }}
              >
                开始导入
              </Button>
            </>
          )}
          {step === 'result' && (
            <>
              <Button variant="outline" onClick={() => toast.success('已下载失败明细 CSV')}>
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

export function ContactsPage() {
  if (isMockEnabled) return <ContactsPageMock />
  return <ContactsPageLive />
}

function ContactsPageMock() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [list, setList] = useState<Contact[]>(initialContacts)
  const [groups, setGroups] = useState(contactGroups)
  const [activeGroup, setActiveGroup] = useState('all')
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string>('c1')
  const [importOpen, setImportOpen] = useState(params.get('dialog') === 'import')
  const [editOpen, setEditOpen] = useState(false)
  const [editing, setEditing] = useState<Contact | null>(null)
  const [groupDialogOpen, setGroupDialogOpen] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')

  useEffect(() => {
    if (params.get('dialog') === 'import') setImportOpen(true)
  }, [params])

  const filtered = useMemo(() => {
    return list.filter((c) => {
      if (activeGroup === 'ungrouped') {
        if (c.groups.length > 0) return false
      } else if (activeGroup !== 'all' && !c.groups.includes(activeGroup)) {
        return false
      }
      const q = query.trim().toLowerCase()
      if (!q) return true
      return (
        c.name.toLowerCase().includes(q) ||
        c.company.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q)
      )
    })
  }, [list, activeGroup, query])

  const selected = list.find((c) => c.id === selectedId) ?? filtered[0] ?? null

  function openEdit(contact: Contact | null) {
    setEditing(contact)
    setEditOpen(true)
  }

  function saveContact(form: {
    name: string
    nickname: string
    company: string
    title: string
    email: string
    phone: string
    groups: string[]
    note: string
  }) {
    if (!form.name.trim()) {
      toast.error('姓名必填（1–50 字）')
      return
    }
    if (editing) {
      setList((prev) =>
        prev.map((c) =>
          c.id === editing.id
            ? {
                ...c,
                name: form.name,
                nickname: form.nickname,
                company: form.company,
                title: form.title,
                email: form.email,
                emails: [form.email],
                phone: form.phone,
                groups: form.groups,
                note: form.note,
              }
            : c
        )
      )
      toast.success('联系人已更新')
    } else {
      const id = `c-${Date.now()}`
      setList((prev) => [
        ...prev,
        {
          id,
          name: form.name,
          nickname: form.nickname,
          company: form.company,
          title: form.title,
          email: form.email,
          emails: [form.email],
          phone: form.phone,
          groups: form.groups,
          note: form.note,
          mailCount: 0,
          lastContact: '—',
          color: 'bg-chart-3',
        },
      ])
      setSelectedId(id)
      toast.success('联系人已新建')
    }
    setEditOpen(false)
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        icon={<UsersIcon className="size-4" />}
        title="通讯录"
        description="联系人、分组与 vCard / CSV 导入导出；写入和规则匹配时直接从本机通讯录联想"
        actions={
          <>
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
            {groups.map((group) => (
              <button
                key={group.id}
                type="button"
                onClick={() => setActiveGroup(group.id)}
                className={cn(
                  'flex items-center justify-between rounded-lg px-2 py-1.5 text-left text-[13px] transition-colors',
                  activeGroup === group.id
                    ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
                    : 'hover:bg-sidebar-accent/60'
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
            onClick={() => setGroupDialogOpen(true)}
          >
            <FolderPlusIcon data-icon="inline-start" />
            新建分组
          </Button>
          <div className="mt-auto rounded-lg border bg-card p-3">
            <p className="text-xs font-medium">从其他邮箱迁移？</p>
            <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
              迁移向导可同时导入 EML / MBOX 与联系人。
            </p>
            <Button
              variant="outline"
              size="xs"
              className="mt-2 w-full"
              onClick={() => navigate('/migration')}
            >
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
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索姓名、公司或邮箱"
              />
            </InputGroup>
            <span className="shrink-0 text-[11px] text-muted-foreground">
              共 {filtered.length} 位
            </span>
          </div>
          <div className="app-scroll min-h-0 flex-1 overflow-y-auto">
            {filtered.map((contact) => {
              const active = selected?.id === contact.id
              return (
                <button
                  key={contact.id}
                  type="button"
                  onClick={() => setSelectedId(contact.id)}
                  className={cn(
                    'flex w-full items-center gap-3 border-b px-3 py-2.5 text-left transition-colors',
                    active ? 'bg-accent/60' : 'hover:bg-muted/40'
                  )}
                >
                  <Avatar className="size-8 shrink-0">
                    <AvatarFallback className={cn('text-xs font-medium text-white', contact.color)}>
                      {contact.name.slice(0, 1)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-medium">{contact.name}</span>
                      <span className="truncate text-[11px] text-muted-foreground">
                        {contact.title} · {contact.company}
                      </span>
                    </div>
                    <span className="truncate text-xs text-muted-foreground">{contact.email}</span>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {contact.groups.map((g) => (
                      <Badge key={g} variant="secondary" className="text-[10px]">
                        {g}
                      </Badge>
                    ))}
                    <span className="text-[10px] text-muted-foreground">往来 {contact.mailCount} 封</span>
                  </div>
                </button>
              )
            })}
            {filtered.length === 0 && (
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
                    <AvatarFallback className={cn('text-base font-medium text-white', selected.color)}>
                      {selected.name.slice(0, 1)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-base font-semibold">{selected.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {selected.title} · {selected.company}
                    </span>
                    <div className="flex flex-wrap gap-1 pt-1">
                      {selected.groups.map((g) => (
                        <Badge key={g} variant="secondary" className="text-[10px]">
                          {g}
                        </Badge>
                      ))}
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="编辑联系人"
                    onClick={() => openEdit(selected)}
                  >
                    <PencilIcon />
                  </Button>
                </div>
              </div>
              <div className="app-scroll flex-1 overflow-y-auto p-4">
                <div className="flex flex-col gap-3 text-xs">
                  <div className="grid grid-cols-[64px_1fr] gap-y-2">
                    <span className="text-muted-foreground">邮箱</span>
                    <span className="flex flex-col gap-1">
                      {selected.emails.map((email, i) => (
                        <span key={email} className="flex items-center gap-1.5">
                          {email}
                          {i === 0 && (
                            <Badge variant="secondary" className="text-[10px]">
                              首选
                            </Badge>
                          )}
                        </span>
                      ))}
                    </span>
                    <span className="text-muted-foreground">电话</span>
                    <span>{selected.phone}</span>
                    <span className="text-muted-foreground">最近联系</span>
                    <span>{selected.lastContact}</span>
                    <span className="text-muted-foreground">往来邮件</span>
                    <span>{selected.mailCount} 封</span>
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
                        onClick={() => navigate('/compose?mode=new')}
                      >
                        <MailIcon data-icon="inline-start" />
                        发邮件
                      </Button>
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => navigate('/calendar')}
                      >
                        <CalendarPlusIcon data-icon="inline-start" />
                        新建日程
                      </Button>
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() =>
                          navigate(`/search?q=${encodeURIComponent(selected.email)}`)
                        }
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
                  onClick={() => {
                    setList((prev) => prev.filter((c) => c.id !== selected.id))
                    toast.success('联系人已删除')
                  }}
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

      <ImportContactsDialog open={importOpen} onOpenChange={setImportOpen} />

      <Sheet open={editOpen} onOpenChange={setEditOpen}>
        <SheetContent className="sm:max-w-md">
          <SheetHeader>
            <SheetTitle>{editing ? '编辑联系人' : '新建联系人'}</SheetTitle>
            <SheetDescription>
              至少填写一个邮箱或电话；邮箱可标记首选，分组为单层次多选。
            </SheetDescription>
          </SheetHeader>
          <ContactForm
            key={editing?.id ?? 'new'}
            contact={editing}
            groups={groups}
            onSubmit={saveContact}
            onCancel={() => setEditOpen(false)}
          />
        </SheetContent>
      </Sheet>

      <Dialog open={groupDialogOpen} onOpenChange={setGroupDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建分组</DialogTitle>
            <DialogDescription>分组名 1–20 字且不可重名；删除分组不会删除联系人。</DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor="new-group">分组名称</FieldLabel>
            <Input
              id="new-group"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="如：合作伙伴"
            />
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setGroupDialogOpen(false)}>
              取消
            </Button>
            <Button
              onClick={() => {
                const name = newGroupName.trim()
                if (!name) {
                  toast.error('请输入分组名称')
                  return
                }
                setGroups((prev) => [...prev, { id: name, name, count: 0 }])
                setNewGroupName('')
                setGroupDialogOpen(false)
                toast.success('分组已新建')
              }}
            >
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function ContactForm({
  contact,
  groups,
  onSubmit,
  onCancel,
}: {
  contact: Contact | null
  groups: { id: string; name: string }[]
  onSubmit: (form: {
    name: string
    nickname: string
    company: string
    title: string
    email: string
    phone: string
    groups: string[]
    note: string
  }) => void
  onCancel: () => void
}) {
  const [name, setName] = useState(contact?.name ?? '')
  const [nickname, setNickname] = useState(contact?.nickname ?? '')
  const [company, setCompany] = useState(contact?.company ?? '')
  const [title, setTitle] = useState(contact?.title ?? '')
  const [email, setEmail] = useState(contact?.email ?? '')
  const [phone, setPhone] = useState(contact?.phone ?? '')
  const [pickedGroups, setPickedGroups] = useState<string[]>(contact?.groups ?? [])
  const [note, setNote] = useState(contact?.note ?? '')
  const [invalid, setInvalid] = useState(false)

  return (
    <>
      <div className="app-scroll flex-1 overflow-y-auto px-4">
        <FieldGroup className="gap-3">
          <div className="grid grid-cols-2 gap-3">
            <Field data-invalid={invalid && !name.trim()}>
              <FieldLabel htmlFor="ct-name">姓名</FieldLabel>
              <Input
                id="ct-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                aria-invalid={invalid && !name.trim()}
                placeholder="1–50 字"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="ct-nick">昵称</FieldLabel>
              <Input id="ct-nick" value={nickname} onChange={(e) => setNickname(e.target.value)} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel htmlFor="ct-company">公司</FieldLabel>
              <Input id="ct-company" value={company} onChange={(e) => setCompany(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor="ct-title">职务</FieldLabel>
              <Input id="ct-title" value={title} onChange={(e) => setTitle(e.target.value)} />
            </Field>
          </div>
          <Field data-invalid={invalid && !email.includes('@')}>
            <FieldLabel htmlFor="ct-email">首选邮箱</FieldLabel>
            <Input
              id="ct-email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={invalid && !email.includes('@')}
              placeholder="name@example.com"
            />
            {invalid && !email.includes('@') && (
              <FieldDescription className="text-destructive">
                请填写合法的邮箱，或补充电话。
              </FieldDescription>
            )}
          </Field>
          <Field>
            <FieldLabel htmlFor="ct-phone">电话</FieldLabel>
            <Input id="ct-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel>分组</FieldLabel>
            <div className="flex flex-wrap gap-3 pt-1">
              {groups
                .filter((g) => g.id !== 'all' && g.id !== 'ungrouped')
                .map((g) => (
                  <label key={g.id} className="flex items-center gap-1.5 text-xs">
                    <Checkbox
                      checked={pickedGroups.includes(g.name)}
                      onCheckedChange={(v) =>
                        setPickedGroups((prev) =>
                          v === true ? [...prev, g.name] : prev.filter((x) => x !== g.name)
                        )
                      }
                    />
                    {g.name}
                  </label>
                ))}
            </div>
          </Field>
          <Field>
            <FieldLabel htmlFor="ct-note">备注</FieldLabel>
            <Textarea
              id="ct-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={500}
              placeholder="≤ 500 字"
            />
          </Field>
        </FieldGroup>
      </div>
      <SheetFooter>
        <Button variant="outline" onClick={onCancel}>
          取消
        </Button>
        <Button
          onClick={() => {
            if (!name.trim() || (!email.includes('@') && !phone.trim())) {
              setInvalid(true)
              return
            }
            onSubmit({
              name,
              nickname,
              company,
              title,
              email,
              phone,
              groups: pickedGroups,
              note,
            })
          }}
        >
          保存联系人
        </Button>
      </SheetFooter>
    </>
  )
}
