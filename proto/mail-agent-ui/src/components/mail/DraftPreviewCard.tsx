import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ClipboardCopyIcon,
  PenLineIcon,
  RefreshCwIcon,
  SparklesIcon,
  XIcon,
} from 'lucide-react'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

const draftText = `王敏，你好：

感谢确认。关于 12 月报价，我们同意按上周讨论的价格执行，盖章版报价单将于 12 月 23 日前回传。

账期调整为 45 天的事项，我已同步财务，确认后另行告知。

顺颂商祺
李强`

export function DraftPreviewCard({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate()
  const [tone, setTone] = useState('formal')
  const [length, setLength] = useState('medium')
  const [language, setLanguage] = useState('follow')
  const [quote, setQuote] = useState(true)
  const [loading, setLoading] = useState(false)

  function regenerate(message: string) {
    setLoading(true)
    window.setTimeout(() => {
      setLoading(false)
      toast.success(message)
    }, 800)
  }

  return (
    <Card className="gap-3 border-primary/25 bg-card py-3">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <SparklesIcon className="size-4 text-primary" />
          AI 起草预览 · 回复王敏
          <Badge variant="secondary" className="text-[10px]">
            未发送 · 需确认
          </Badge>
        </CardTitle>
        <CardAction className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            disabled={loading}
            onClick={() => regenerate('已重新生成回复草稿')}
          >
            {loading ? <Spinner data-icon="inline-start" /> : <RefreshCwIcon data-icon="inline-start" />}
            重新生成
          </Button>
          <Button variant="ghost" size="icon-xs" onClick={onClose} aria-label="关闭起草预览">
            <XIcon />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>上下文：会话 6 封 · 最后来信 12-20 10:24 · 模型 deepseek-chat</span>
          <label className="flex items-center gap-1.5">
            <Checkbox checked={quote} onCheckedChange={(v) => setQuote(v === true)} />
            引用原文
          </label>
        </div>

        <FieldGroup className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field>
            <FieldLabel>语气</FieldLabel>
            <Select value={tone} onValueChange={setTone}>
              <SelectTrigger className="w-full" size="sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="formal">正式</SelectItem>
                  <SelectItem value="friendly">友好</SelectItem>
                  <SelectItem value="concise">简洁</SelectItem>
                  <SelectItem value="firm">坚定</SelectItem>
                  <SelectItem value="tactful">委婉</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel>长度</FieldLabel>
            <Select value={length} onValueChange={setLength}>
              <SelectTrigger className="w-full" size="sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="short">短（≤80 字）</SelectItem>
                  <SelectItem value="medium">中（80–200 字）</SelectItem>
                  <SelectItem value="long">长（200 字以上）</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel>语言</FieldLabel>
            <Select value={language} onValueChange={setLanguage}>
              <SelectTrigger className="w-full" size="sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="follow">跟随原邮件</SelectItem>
                  <SelectItem value="zh">中文</SelectItem>
                  <SelectItem value="en">英文</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel>快捷调整</FieldLabel>
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              className="w-full"
              onValueChange={(v) => {
                if (v) regenerate(`已按「${v}」调整并重新生成`)
              }}
            >
              <ToggleGroupItem value="更简洁" className="px-2 text-xs">
                更简洁
              </ToggleGroupItem>
              <ToggleGroupItem value="更委婉" className="px-2 text-xs">
                更委婉
              </ToggleGroupItem>
              <ToggleGroupItem value="英文" className="px-2 text-xs">
                英文
              </ToggleGroupItem>
            </ToggleGroup>
          </Field>
        </FieldGroup>

        <div className="rounded-lg border bg-muted/25 p-3">
          <pre className="font-sans text-sm leading-relaxed whitespace-pre-wrap">{draftText}</pre>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            onClick={() => navigate('/compose?mode=reply&ai=1')}
          >
            <PenLineIcon data-icon="inline-start" />
            插入编辑器
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => toast.success('已复制草稿正文')}
          >
            <ClipboardCopyIcon data-icon="inline-start" />
            复制
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => toast.success('已保存为草稿（标记：包含 AI 生成内容）')}
          >
            保存为草稿
          </Button>
          <span className="ml-auto text-[11px] text-muted-foreground">
            AI 不会自动发送任何邮件
          </span>
        </div>
      </CardContent>
    </Card>
  )
}
