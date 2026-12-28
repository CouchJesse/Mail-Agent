import { useState } from 'react'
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
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'

export function ContextScopeDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [account, setAccount] = useState('all')
  const [range, setRange] = useState('30d')
  const [folder, setFolder] = useState('all')
  const [label, setLabel] = useState('none')
  const [includeTrash, setIncludeTrash] = useState(false)
  const [selectedOnly, setSelectedOnly] = useState(false)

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
            <Select value={account} onValueChange={setAccount}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">全部账号</SelectItem>
                  <SelectItem value="work">工作邮箱</SelectItem>
                  <SelectItem value="sales">客户邮箱</SelectItem>
                  <SelectItem value="personal">个人邮箱</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel>时间范围</FieldLabel>
              <Select value={range} onValueChange={setRange}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="7d">近 7 天</SelectItem>
                    <SelectItem value="30d">近 30 天（默认）</SelectItem>
                    <SelectItem value="90d">近 90 天</SelectItem>
                    <SelectItem value="180d">近 180 天</SelectItem>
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
                    <SelectItem value="custom">指定文件夹…</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          </div>
          <Field>
            <FieldLabel>标签</FieldLabel>
            <Select value={label} onValueChange={setLabel}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="none">不限标签</SelectItem>
                  <SelectItem value="待处理">待处理</SelectItem>
                  <SelectItem value="客户-王敏">客户-王敏</SelectItem>
                  <SelectItem value="项目">项目</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
            <FieldDescription>
              默认不包含垃圾邮件与已删除；可手动纳入。
            </FieldDescription>
          </Field>
          <div className="flex flex-col gap-2">
            <Field orientation="horizontal">
              <Checkbox
                id="scope-trash"
                checked={includeTrash}
                onCheckedChange={(v) => setIncludeTrash(v === true)}
              />
              <FieldLabel htmlFor="scope-trash">包含垃圾邮件与已删除中的邮件</FieldLabel>
            </Field>
            <Field orientation="horizontal">
              <Checkbox
                id="scope-selected"
                checked={selectedOnly}
                onCheckedChange={(v) => setSelectedOnly(v === true)}
              />
              <FieldLabel htmlFor="scope-selected">
                仅检索当前选中的邮件（覆盖上述范围限制）
              </FieldLabel>
            </Field>
          </div>

          <Separator />

          <Alert>
            <TriangleAlertIcon />
            <AlertTitle>预计范围：6,240 封邮件（超过 5,000 封）</AlertTitle>
            <AlertDescription>
              范围较大时摘要与检索可能较慢。可以缩小时间范围，或选择「继续」——将只按相关性取前 50 封参与处理。
            </AlertDescription>
          </Alert>

          <div className="flex flex-wrap gap-1.5">
            {['全部账号', '近 30 天', '全部文件夹', '不含垃圾邮件'].map((tag) => (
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
          <Button
            variant="secondary"
            onClick={() => toast.info('请缩小范围后重试')}
          >
            缩小范围
          </Button>
          <Button
            onClick={() => {
              onOpenChange(false)
              toast.success('上下文范围已更新，将从下一条消息生效')
            }}
          >
            继续（按相关性取前 50 封）
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
