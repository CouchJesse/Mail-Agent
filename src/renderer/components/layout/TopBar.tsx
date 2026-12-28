import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  CircleHelpIcon,
  LayoutGridIcon,
  MailIcon,
  PenLineIcon,
  RefreshCwIcon,
  SearchIcon,
  SettingsIcon,
  SparklesIcon,
} from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Separator } from '@/components/ui/separator'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { StatusDot, statusMeta } from '@/components/shared/bits'
import { cn } from '@/lib/utils'
import { isMockEnabled } from '@/lib/env'
import { shouldShowAgentCompleteDot } from '@/lib/agentView'
import { useAgentStore } from '@/stores/agentStore'
import { useMailStore } from '@/stores/mailStore'
import { useUiStore } from '@/stores/uiStore'

export function TopBar() {
  const navigate = useNavigate()
  const location = useLocation()
  const setMode = useUiStore((state) => state.setMode)
  const completedUnreadCount = useAgentStore((state) => state.completedUnreadSessionIds.length)
  const accounts = useMailStore((state) => state.accounts)
  const syncMailboxes = useMailStore((state) => state.syncMailboxes)
  const [query, setQuery] = useState('')
  const mode = location.pathname.startsWith('/agent') ? 'agent' : 'mail'
  const showAgentDot = shouldShowAgentCompleteDot({ mock: isMockEnabled, unreadCount: completedUnreadCount })
  const syncing = accounts.filter((a) => a.status === 'syncing').length
  const online = accounts.filter((a) => a.status === 'online').length

  function submitSearch() {
    const q = query.trim()
    navigate(q ? `/search?q=${encodeURIComponent(q)}` : '/search')
  }

  async function syncAllAccounts() {
    const res = await syncMailboxes()
    if (!res) {
      if (isMockEnabled) {
        toast.success('已触发全部账号立即收信')
      } else {
        toast.error('同步失败，请检查桌面服务连接')
      }
      return
    }
    if (!res.ok) {
      toast.error(res.message ?? '同步失败')
      return
    }
    if (res.failed > 0) {
      toast.warning(`已同步 ${res.succeeded} 个账号，${res.failed} 个失败，新增 ${res.totalAdded} 封邮件`)
      return
    }
    toast.success(`已同步 ${res.succeeded} 个账号，新增 ${res.totalAdded} 封邮件`)
  }

  return (
    <header className="flex h-11 shrink-0 items-center gap-3 border-b bg-card px-3">
      <div className="flex shrink-0 items-center gap-2">
        <div className="flex size-7 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <MailIcon className="size-4" />
        </div>
        <ToggleGroup
          type="single"
          value={mode}
          onValueChange={(value) => {
            if (!value) return
            setMode(value === 'agent' ? 'agent' : 'mail')
            if (value === 'agent') useAgentStore.getState().markCompletedSeen()
            navigate(value === 'agent' ? '/agent' : '/mail')
          }}
          size="sm"
          className="rounded-lg bg-muted p-0.5"
        >
          <ToggleGroupItem value="mail" className="gap-1.5 px-2.5 text-xs">
            <MailIcon className="size-3.5" />
            邮件
          </ToggleGroupItem>
          <ToggleGroupItem value="agent" className="gap-1.5 px-2.5 text-xs">
            <SparklesIcon className="size-3.5" />
            Agent
            {showAgentDot && (
              <span
                className="ml-0.5 size-1.5 rounded-full bg-destructive"
                title={completedUnreadCount > 0 ? `${completedUnreadCount} 个会话已完成` : undefined}
              />
            )}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      <div className="mx-auto flex w-full max-w-xl items-center">
        <InputGroup className="h-8 bg-muted/50">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submitSearch()
            }}
            placeholder="搜索邮件或输入指令…"
            aria-label="全局搜索"
          />
          <InputGroupAddon align="inline-end">
            <kbd className="rounded border bg-background px-1 font-mono text-[10px] text-muted-foreground">
              /
            </kbd>
          </InputGroupAddon>
        </InputGroup>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {isMockEnabled && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="sm" asChild>
                <a href="#/screens">
                  <LayoutGridIcon data-icon="inline-start" />
                  <span className="hidden lg:inline">界面目录</span>
                </a>
              </Button>
            </TooltipTrigger>
            <TooltipContent>查看全部 UI 界面清单</TooltipContent>
          </Tooltip>
        )}

        <Button size="sm" onClick={() => navigate('/compose?mode=new')}>
          <PenLineIcon data-icon="inline-start" />
          写信
        </Button>

        <Separator orientation="vertical" className="mx-1 h-5" />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="gap-1.5">
              <span className="flex items-center gap-0.5">
                {accounts.slice(0, 3).map((account) => (
                  <StatusDot key={account.id} status={account.status} />
                ))}
                {accounts.length === 0 && <StatusDot status="offline" />}
              </span>
              <span className="hidden text-xs text-muted-foreground md:inline">
                {syncing > 0 ? `${syncing} 个同步中` : `${online + syncing} 账号在线`}
              </span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-72">
            <DropdownMenuLabel>账号状态</DropdownMenuLabel>
            <DropdownMenuGroup>
              {accounts.map((account) => (
                <DropdownMenuItem
                  key={account.id}
                  onClick={() => navigate('/settings/accounts')}
                  className="flex items-center gap-2"
                >
                  <StatusDot status={account.status} />
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm">{account.name}</span>
                    <span className="truncate text-[11px] text-muted-foreground">
                      {account.email}
                    </span>
                  </div>
                  <span className={cn('text-[11px]', statusMeta[account.status].text)}>
                    {statusMeta[account.status].label}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
            {accounts.length === 0 && (
              <DropdownMenuItem disabled>暂未配置邮箱账号</DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => void syncAllAccounts()}>
              <RefreshCwIcon data-icon="inline-start" />
              立即收信
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => navigate('/settings/accounts')}>
              <SettingsIcon data-icon="inline-start" />
              管理账号与协议
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => navigate('/settings/general')}
              aria-label="设置"
            >
              <SettingsIcon />
            </Button>
          </TooltipTrigger>
          <TooltipContent>设置</TooltipContent>
        </Tooltip>

        {isMockEnabled && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => navigate('/screens')}
                aria-label="界面目录"
                className="lg:hidden"
              >
                <CircleHelpIcon />
              </Button>
            </TooltipTrigger>
            <TooltipContent>界面目录</TooltipContent>
          </Tooltip>
        )}
      </div>
    </header>
  )
}
