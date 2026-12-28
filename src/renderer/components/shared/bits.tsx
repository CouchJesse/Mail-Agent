import { Link } from 'react-router-dom'
import { ArrowUpRightIcon, SparklesIcon } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Separator } from '@/components/ui/separator'
import { cn } from '@/lib/utils'
import { emails, references, type AccountStatus, type MailLabel } from '@/lib/mock-data'

export const statusMeta: Record<
  AccountStatus,
  { label: string; dot: string; text: string }
> = {
  online: { label: '在线', dot: 'bg-success', text: 'text-success' },
  syncing: { label: '同步中', dot: 'bg-info animate-pulse', text: 'text-info' },
  offline: { label: '离线', dot: 'bg-muted-foreground', text: 'text-muted-foreground' },
  'auth-error': { label: '认证失败', dot: 'bg-warning', text: 'text-warning' },
  'config-error': { label: '配置错误', dot: 'bg-destructive', text: 'text-destructive' },
}

export function StatusDot({
  status,
  className,
}: {
  status: AccountStatus
  className?: string
}) {
  const meta = statusMeta[status]
  return (
    <span
      className={cn('inline-flex size-2 shrink-0 rounded-full', meta.dot, className)}
      aria-label={meta.label}
    />
  )
}

export function SourceBadge({ source }: { source: MailLabel['source'] }) {
  if (source === 'AI') {
    return (
      <Badge variant="secondary" className="gap-0.5 px-1.5 text-[10px] font-medium">
        <SparklesIcon className="size-2.5" />
        AI
      </Badge>
    )
  }
  if (source === '规则') {
    return (
      <Badge variant="outline" className="px-1.5 text-[10px] font-normal text-muted-foreground">
        规则
      </Badge>
    )
  }
  return null
}

export function LabelChip({
  label,
  showSource = false,
  className,
}: {
  label: MailLabel
  showSource?: boolean
  className?: string
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md border bg-secondary/70 px-1.5 py-0.5 text-[11px] leading-none text-secondary-foreground',
        className
      )}
    >
      {label.name}
      {showSource && <SourceBadge source={label.source} />}
    </span>
  )
}

export function ImportantBadge({ level }: { level: 'high' | 'medium' | 'low' }) {
  if (level === 'high') {
    return (
      <Badge variant="destructive" className="px-1.5 text-[10px]">
        重要度 高
      </Badge>
    )
  }
  if (level === 'low') {
    return (
      <Badge variant="outline" className="px-1.5 text-[10px] text-muted-foreground">
        低
      </Badge>
    )
  }
  return null
}

export function AiThinkingBadge() {
  return (
    <Badge variant="secondary" className="gap-1 px-1.5 text-[10px]">
      <SparklesIcon className="size-2.5" />
      AI 生成
    </Badge>
  )
}

export function PageHeader({
  title,
  description,
  actions,
  icon,
}: {
  title: string
  description?: string
  actions?: React.ReactNode
  icon?: React.ReactNode
}) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-4 border-b bg-card px-5 py-3">
      <div className="flex min-w-0 items-center gap-2.5">
        {icon && (
          <div className="flex size-8 items-center justify-center rounded-lg bg-accent text-accent-foreground">
            {icon}
          </div>
        )}
        <div className="min-w-0">
          <h1 className="truncate text-[15px] font-semibold">{title}</h1>
          {description && (
            <p className="truncate text-xs text-muted-foreground">{description}</p>
          )}
        </div>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  )
}

const refMap = new Map(references.map((r) => [r.id, r]))

export function Citation({ n, className }: { n: number; className?: string }) {
  const ref = refMap.get(n)
  const email = emails.find((e) => e.id === ref?.emailId)

  if (!ref) {
    return (
      <span className="align-super text-[10px] text-muted-foreground">[{n}]</span>
    )
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            'mx-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded bg-accent px-1 align-super text-[10px] font-medium text-accent-foreground transition-colors hover:bg-primary hover:text-primary-foreground',
            className
          )}
          aria-label={`查看引用 ${n}`}
        >
          {n}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-0">
        <div className="flex flex-col gap-2 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">来源邮件 [{n}]</span>
            <Badge variant="outline" className="text-[10px]">
              已校验引用
            </Badge>
          </div>
          <div className="flex flex-col gap-0.5">
            <p className="truncate text-sm font-medium">{ref.subject}</p>
            <p className="text-xs text-muted-foreground">
              {ref.from} · {ref.time}
            </p>
          </div>
          {email && (
            <p className="line-clamp-2 rounded-md bg-muted/60 p-2 text-xs text-muted-foreground">
              {email.snippet}
            </p>
          )}
          <Separator />
          <Button variant="outline" size="sm" asChild className="w-full">
            <Link to={`/mail?mail=${ref.emailId}`}>
              在邮件中打开
              <ArrowUpRightIcon data-icon="inline-end" />
            </Link>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

export function ProviderMark({
  name,
  className,
}: {
  name: string
  className?: string
}) {
  const palette: Record<string, string> = {
    DeepSeek: 'bg-chart-1 text-white',
    OpenAI: 'bg-chart-2 text-white',
    本地网关: 'bg-chart-3 text-white',
  }
  return (
    <span
      className={cn(
        'flex size-6 shrink-0 items-center justify-center rounded-md text-[11px] font-semibold',
        palette[name] ?? 'bg-secondary text-secondary-foreground',
        className
      )}
    >
      {name.slice(0, 1)}
    </span>
  )
}

export function FileIconBadge({ kind, className }: { kind: string; className?: string }) {
  const map: Record<string, { label: string; tone: string }> = {
    sheet: { label: 'XLS', tone: 'bg-success/12 text-success' },
    pdf: { label: 'PDF', tone: 'bg-destructive/10 text-destructive' },
    doc: { label: 'DOC', tone: 'bg-info/12 text-info' },
    image: { label: 'IMG', tone: 'bg-chart-4/15 text-chart-4' },
    calendar: { label: 'ICS', tone: 'bg-warning/15 text-warning' },
    text: { label: 'TXT', tone: 'bg-muted text-muted-foreground' },
    archive: { label: 'ZIP', tone: 'bg-muted text-muted-foreground' },
  }
  const item = map[kind] ?? map.text
  return (
    <span
      className={cn(
        'flex size-8 shrink-0 items-center justify-center rounded-md text-[10px] font-semibold',
        item.tone,
        className
      )}
    >
      {item.label}
    </span>
  )
}

export function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border bg-muted px-1 font-mono text-[10px] text-muted-foreground">
      {children}
    </kbd>
  )
}
