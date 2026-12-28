import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowLeftIcon,
  CheckCircle2Icon,
  DownloadIcon,
  FileArchiveIcon,
  ImportIcon,
  PauseIcon,
  PlayIcon,
  TriangleAlertIcon,
} from 'lucide-react'
import { toast } from 'sonner'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group'
import { Progress } from '@/components/ui/progress'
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { PageHeader } from '@/components/shared/bits'
import { cn } from '@/lib/utils'

const steps = [
  { id: 1, name: '选择来源' },
  { id: 2, name: '预览' },
  { id: 3, name: '导入' },
  { id: 4, name: '完成' },
]

const previewRows = [
  { from: '王敏 <wang@client.cn>', subject: 'Re: 12月报价确认', time: '2026-12-22 10:24', status: '正常' },
  { from: '李强 <li@corp.cn>', subject: '项目周会材料', time: '2026-12-21 17:12', status: '正常' },
  { from: '系统通知 <noreply@billing.example.com>', subject: '11 月账单已生成', time: '2026-12-22 09:40', status: '重复 · 将跳过' },
  { from: '王敏 <wang@client.cn>', subject: '交付排期确认', time: '2026-12-20 15:36', status: '正常' },
]

export function MigrationPage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [step, setStep] = useState(() => {
    const n = Number(params.get('step') ?? 1)
    return n >= 1 && n <= 4 ? n : 1
  })
  const [sourceType, setSourceType] = useState('mbox')
  const [includeMail, setIncludeMail] = useState(true)
  const [includeContacts, setIncludeContacts] = useState(true)
  const [folderStructure, setFolderStructure] = useState(true)
  const [duplicate, setDuplicate] = useState('skip')
  const [progress, setProgress] = useState(step === 3 ? 8 : 0)
  const [paused, setPaused] = useState(false)

  useEffect(() => {
    if (step !== 3 || paused) return
    const timer = window.setInterval(() => {
      setProgress((prev) => {
        if (prev >= 100) return 100
        return Math.min(100, prev + 6)
      })
    }, 350)
    return () => window.clearInterval(timer)
  }, [step, paused])

  useEffect(() => {
    if (step === 3 && progress >= 100) {
      const timer = window.setTimeout(() => {
        setStep(4)
        toast.success('导入完成：成功 2,443 · 失败 5 · 跳过 32')
      }, 400)
      return () => window.clearTimeout(timer)
    }
  }, [step, progress])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        icon={<ImportIcon className="size-4" />}
        title="迁移向导"
        description="导入 EML / MBOX 邮件与联系人；也可在设置 → 数据管理中完成本地备份与恢复"
        actions={
          <Button variant="outline" size="sm" onClick={() => navigate('/mail')}>
            <ArrowLeftIcon data-icon="inline-start" />
            返回邮件
          </Button>
        }
      />

      <div className="app-scroll min-h-0 flex-1 overflow-y-auto p-4">
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
          <Card className="gap-3">
            <CardContent className="pt-4">
              <div className="flex items-center">
                {steps.map((s, index) => (
                  <div key={s.id} className="flex flex-1 items-center last:flex-none">
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          'flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-medium transition-colors',
                          step > s.id
                            ? 'bg-success text-success-foreground'
                            : step === s.id
                              ? 'bg-primary text-primary-foreground'
                              : 'bg-muted text-muted-foreground'
                        )}
                      >
                        {step > s.id ? <CheckCircle2Icon className="size-3.5" /> : s.id}
                      </span>
                      <span
                        className={cn(
                          'text-xs',
                          step === s.id ? 'font-semibold' : 'text-muted-foreground'
                        )}
                      >
                        {s.name}
                      </span>
                    </div>
                    {index < steps.length - 1 && (
                      <div className="mx-2 flex-1">
                        <Progress value={step > s.id ? 100 : 0} className="h-0.5" />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          {step === 1 && (
            <Card className="gap-4">
              <CardHeader>
                <CardTitle className="text-sm">步骤 1 / 4 · 选择来源</CardTitle>
                <CardDescription className="text-xs">
                  支持 EML 单文件与文件夹、MBOX（Thunderbird 等常见格式）、vCard/CSV 联系人；单次总大小上限 10GB。
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-5">
                <FieldSet>
                  <FieldLegend variant="label">选择导入内容</FieldLegend>
                  <div className="flex gap-4">
                    <Field orientation="horizontal">
                      <Checkbox
                        id="mig-mail"
                        checked={includeMail}
                        onCheckedChange={(v) => setIncludeMail(v === true)}
                      />
                      <FieldLabel htmlFor="mig-mail">邮件文件</FieldLabel>
                    </Field>
                    <Field orientation="horizontal">
                      <Checkbox
                        id="mig-contacts"
                        checked={includeContacts}
                        onCheckedChange={(v) => setIncludeContacts(v === true)}
                      />
                      <FieldLabel htmlFor="mig-contacts">联系人</FieldLabel>
                    </Field>
                  </div>
                </FieldSet>

                {includeMail && (
                  <FieldGroup className="gap-4">
                    <FieldSet>
                      <FieldLegend variant="label">邮件来源</FieldLegend>
                      <RadioGroup value={sourceType} onValueChange={setSourceType} className="gap-3">
                        <Field orientation="horizontal">
                          <RadioGroupItem value="eml" id="src-eml" />
                          <FieldLabel htmlFor="src-eml">EML 文件夹</FieldLabel>
                        </Field>
                        {sourceType === 'eml' && (
                          <InputGroup className="max-w-xl">
                            <InputGroupAddon>
                              <FileArchiveIcon />
                            </InputGroupAddon>
                            <InputGroupInput defaultValue="C:\\export\\mail\\" />
                            <InputGroupAddon align="inline-end">
                              <InputGroupButton>选择文件夹…</InputGroupButton>
                            </InputGroupAddon>
                          </InputGroup>
                        )}
                        <Field orientation="horizontal">
                          <RadioGroupItem value="mbox" id="src-mbox" />
                          <FieldLabel htmlFor="src-mbox">MBOX 文件</FieldLabel>
                        </Field>
                        {sourceType === 'mbox' && (
                          <InputGroup className="max-w-xl">
                            <InputGroupAddon>
                              <FileArchiveIcon />
                            </InputGroupAddon>
                            <InputGroupInput defaultValue="C:\\export\\thunderbird.mbox" />
                            <InputGroupAddon align="inline-end">
                              <InputGroupButton>选择文件…</InputGroupButton>
                            </InputGroupAddon>
                          </InputGroup>
                        )}
                      </RadioGroup>
                    </FieldSet>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field>
                        <FieldLabel>目标账号</FieldLabel>
                        <Select defaultValue="work">
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              <SelectItem value="work">工作邮箱</SelectItem>
                              <SelectItem value="personal">个人邮箱</SelectItem>
                              <SelectItem value="local">本地文件夹（不绑定账号）</SelectItem>
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </Field>
                      <Field>
                        <FieldLabel>目标文件夹</FieldLabel>
                        <Select defaultValue="inbox">
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              <SelectItem value="inbox">收件箱</SelectItem>
                              <SelectItem value="archive">归档</SelectItem>
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </Field>
                    </div>

                    <Field orientation="horizontal">
                      <Checkbox
                        id="mig-folders"
                        checked={folderStructure}
                        onCheckedChange={(v) => setFolderStructure(v === true)}
                      />
                      <FieldLabel htmlFor="mig-folders">按源文件夹建子文件夹</FieldLabel>
                    </Field>

                    <Alert>
                      <FileArchiveIcon />
                      <AlertTitle>文件分析：发现 1 个 MBOX，预计 2,480 封，大小 1.2 GB</AlertTitle>
                      <AlertDescription>
                        导入邮件标记来源「本地导入」，不会自动同步到邮箱服务端；导入后建立全文索引。
                      </AlertDescription>
                    </Alert>

                    <Field>
                      <FieldLabel>重复邮件处理</FieldLabel>
                      <RadioGroup value={duplicate} onValueChange={setDuplicate} className="flex flex-wrap gap-4">
                        <Field orientation="horizontal">
                          <RadioGroupItem value="skip" id="dup-skip" />
                          <FieldLabel htmlFor="dup-skip">跳过（默认）</FieldLabel>
                        </Field>
                        <Field orientation="horizontal">
                          <RadioGroupItem value="overwrite" id="dup-overwrite" />
                          <FieldLabel htmlFor="dup-overwrite">覆盖</FieldLabel>
                        </Field>
                        <Field orientation="horizontal">
                          <RadioGroupItem value="keep" id="dup-keep" />
                          <FieldLabel htmlFor="dup-keep">保留两份</FieldLabel>
                        </Field>
                      </RadioGroup>
                      <FieldDescription>
                        以 Message-ID 为主判定重复；缺失时使用主题 + 发件人 + 时间。
                      </FieldDescription>
                    </Field>
                  </FieldGroup>
                )}

                {includeContacts && (
                  <Alert>
                    <ImportIcon />
                    <AlertTitle>联系人导入</AlertTitle>
                    <AlertDescription>
                      将复用通讯录的 vCard / CSV 解析与字段映射流程，与邮件导入共用一次完成报告。
                    </AlertDescription>
                  </Alert>
                )}
              </CardContent>
              <div className="flex items-center justify-between border-t px-4 py-3">
                <Button variant="outline" size="sm" onClick={() => navigate('/mail')}>
                  取消
                </Button>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled
                  >
                    上一步
                  </Button>
                  <Button size="sm" onClick={() => setStep(2)}>
                    下一步：预览
                  </Button>
                </div>
              </div>
            </Card>
          )}

          {step === 2 && (
            <Card className="gap-4">
              <CardHeader>
                <CardTitle className="text-sm">步骤 2 / 4 · 预览</CardTitle>
                <CardDescription className="text-xs">
                  流式解析完成，以下为预览统计与样本（前 4 条）。确认后将分批写入本地数据库（每批 100 封）。
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {[
                    ['预计邮件数', '2,480'],
                    ['会话数', '1,864'],
                    ['命名异常', '12'],
                    ['重复数', '34'],
                  ].map(([label, value]) => (
                    <div key={label} className="rounded-lg border p-3">
                      <p className="text-xl font-semibold">{value}</p>
                      <p className="text-[11px] text-muted-foreground">{label}</p>
                    </div>
                  ))}
                </div>
                <div className="overflow-hidden rounded-lg border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>发件人</TableHead>
                        <TableHead>主题</TableHead>
                        <TableHead>时间</TableHead>
                        <TableHead>状态</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {previewRows.map((row) => (
                        <TableRow key={`${row.subject}-${row.time}`}>
                          <TableCell className="max-w-52 truncate text-xs">{row.from}</TableCell>
                          <TableCell className="max-w-56 truncate text-xs">{row.subject}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">{row.time}</TableCell>
                          <TableCell>
                            <Badge
                              variant={row.status === '正常' ? 'secondary' : 'outline'}
                              className="text-[10px]"
                            >
                              {row.status}
                            </Badge>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                <Alert>
                  <TriangleAlertIcon />
                  <AlertTitle>重复策略：{duplicate === 'skip' ? '跳过重复' : duplicate === 'overwrite' ? '覆盖旧邮件' : '保留两份'}</AlertTitle>
                  <AlertDescription>
                    损坏的邮件条目会跳过并记入失败清单，不中断导入；取消时保留已导入部分。
                  </AlertDescription>
                </Alert>
              </CardContent>
              <div className="flex items-center justify-between border-t px-4 py-3">
                <Button variant="outline" size="sm" onClick={() => setStep(1)}>
                  上一步
                </Button>
                <div className="flex items-center gap-2">
                  <Button variant="ghost" size="sm" onClick={() => navigate('/mail')}>
                    取消
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      setProgress(8)
                      setPaused(false)
                      setStep(3)
                    }}
                  >
                    确认并开始导入
                  </Button>
                </div>
              </div>
            </Card>
          )}

          {step === 3 && (
            <Card className="gap-4">
              <CardHeader>
                <CardTitle className="text-sm">步骤 3 / 4 · 正在导入</CardTitle>
                <CardDescription className="text-xs">
                  分批写入本地数据库并建立索引；可暂停或取消剩余部分，已导入部分保留。
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between text-xs">
                    <span>进度 {Math.round(progress)}%</span>
                    <span className="text-muted-foreground">
                      已处理 {Math.round((progress / 100) * 2480).toLocaleString()} / 2,480 封
                    </span>
                  </div>
                  <Progress value={progress} className="h-2" />
                  <p className="text-[11px] text-muted-foreground">
                    当前文件：thunderbird.mbox（剩余约 1.1 GB）· 每批 100 封
                  </p>
                </div>
                <div className="grid grid-cols-3 gap-3 text-center">
                  {[
                    ['成功写入', Math.round((progress / 100) * 2443)],
                    ['跳过（重复）', Math.round((progress / 100) * 32)],
                    ['失败', Math.round((progress / 100) * 5)],
                  ].map(([label, value]) => (
                    <div key={label} className="rounded-lg border p-3">
                      <p className="text-lg font-semibold">{value}</p>
                      <p className="text-[11px] text-muted-foreground">{label}</p>
                    </div>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setPaused((p) => !p)}
                  >
                    {paused ? (
                      <>
                        <PlayIcon data-icon="inline-start" />
                        继续导入
                      </>
                    ) : (
                      <>
                        <PauseIcon data-icon="inline-start" />
                        暂停
                      </>
                    )}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setStep(4)
                      toast.info('已取消剩余导入，已导入部分保留并可在报告中查看')
                    }}
                  >
                    取消剩余导入
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {step === 4 && (
            <Card className="gap-4">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm">
                  <CheckCircle2Icon className="size-4 text-success" />
                  步骤 4 / 4 · 导入完成
                </CardTitle>
                <CardDescription className="text-xs">
                  导入报告已保存；失败项可导出 CSV 清单。导入邮件不会自动同步到邮箱服务端。
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <div className="grid grid-cols-3 gap-3 text-center">
                  {[
                    ['成功', '2,443'],
                    ['跳过（重复）', '32'],
                    ['失败', '5'],
                  ].map(([label, value]) => (
                    <div key={label} className="rounded-lg border p-4">
                      <p className="text-2xl font-semibold">{value}</p>
                      <p className="text-xs text-muted-foreground">{label}</p>
                    </div>
                  ))}
                </div>
                <Alert>
                  <TriangleAlertIcon />
                  <AlertTitle>5 封邮件解析失败</AlertTitle>
                  <AlertDescription>
                    原因：MIME 编码损坏 4 封、缺少邮件头 1 封。可导出错误清单后手动处理。
                  </AlertDescription>
                </Alert>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => toast.success('已下载失败清单 CSV')}
                  >
                    <DownloadIcon data-icon="inline-start" />
                    导出错误清单
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => navigate('/contacts')}>
                    查看导入的联系人
                  </Button>
                </div>
              </CardContent>
              <div className="flex items-center justify-between border-t px-4 py-3">
                <Button variant="ghost" size="sm" onClick={() => setStep(1)}>
                  重新导入
                </Button>
                <Button size="sm" onClick={() => navigate('/mail')}>
                  完成并查看邮件
                </Button>
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  )
}
