import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { FileTextIcon, PenLineIcon, RefreshCwIcon, Trash2Icon } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { invoke } from '@/lib/ipc'
import { useMailStore } from '@/stores/mailStore'
import type { DraftDto } from '../../../shared/ipcContracts'

function formatDraftTime(ts: number): string {
  if (!ts) return ''
  const date = new Date(ts)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

// 草稿箱目录的唯一列表视图：草稿事实来源是 outbox.state='draft'（P2-1/O-5），
// 不再查询 messages 表中的服务端草稿文件夹（当前账号该目录恒为 0）。
export function DraftFolderPane({
  accountId,
  folderName,
}: {
  accountId: string
  folderName: string
}) {
  const navigate = useNavigate()
  const refreshFolderCounts = useMailStore((state) => state.refreshFolderCounts)
  const [drafts, setDrafts] = useState<DraftDto[]>([])
  const [loading, setLoading] = useState(true)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await invoke('drafts:list', { accountId })
      if (res.ok) {
        setDrafts(res.drafts)
      } else {
        toast.error(res.message ?? '草稿加载失败')
      }
    } finally {
      setLoading(false)
    }
  }, [accountId])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const onChange = () => void load()
    window.addEventListener('mailagent:refresh', onChange)
    window.addEventListener('mailagent:drafts-changed', onChange)
    return () => {
      window.removeEventListener('mailagent:refresh', onChange)
      window.removeEventListener('mailagent:drafts-changed', onChange)
    }
  }, [load])

  const openDraft = (id: string) => {
    navigate(`/compose?draft=${encodeURIComponent(id)}`)
  }

  const deleteDraft = async (event: React.MouseEvent, id: string) => {
    event.stopPropagation()
    setDeletingId(id)
    try {
      const res = await invoke('drafts:delete', { id })
      if (res.ok && res.deleted) {
        toast.success('草稿已删除')
        await load()
        await refreshFolderCounts()
        window.dispatchEvent(new Event('mailagent:drafts-changed'))
      } else {
        toast.error('草稿删除失败')
      }
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <section className="flex h-full w-full min-w-0 flex-col bg-card">
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 pb-1 pt-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="truncate text-sm font-semibold">{folderName}</h2>
          <span className="shrink-0 text-[11px] text-muted-foreground">
            本地草稿 {drafts.length} 篇
          </span>
        </div>
        <div className="flex items-center gap-0.5">
          <Button variant="ghost" size="icon-sm" aria-label="刷新草稿" onClick={() => void load()}>
            <RefreshCwIcon />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => navigate('/compose?mode=new')}
          >
            <PenLineIcon data-icon="inline-start" />
            写新邮件
          </Button>
        </div>
      </div>

      <div className="shrink-0 border-b px-3 py-1.5 text-[11px] text-muted-foreground">
        草稿仅保存在本机，不会自动发送；点击任意草稿可继续编辑。
      </div>

      <div className="app-scroll min-h-0 flex-1 overflow-y-auto">
        {loading ? (
          <div className="flex h-40 items-center justify-center">
            <Spinner />
          </div>
        ) : drafts.length === 0 ? (
          <div className="flex h-full min-h-48 flex-col items-center justify-center gap-3 p-6 text-center">
            <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <FileTextIcon className="size-5" />
            </div>
            <div className="flex flex-col gap-1">
              <p className="text-sm font-medium">草稿箱是空的</p>
              <p className="text-xs text-muted-foreground">
                在写信页点击「保存草稿」后，草稿会出现在这里。
              </p>
            </div>
            <Button size="sm" onClick={() => navigate('/compose?mode=new')}>
              <PenLineIcon data-icon="inline-start" />
              写新邮件
            </Button>
          </div>
        ) : (
          <ul className="flex flex-col">
            {drafts.map((draft) => (
              <li key={draft.id}>
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => openDraft(draft.id)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      openDraft(draft.id)
                    }
                  }}
                  className="group flex cursor-pointer flex-col gap-1 border-b px-3 py-2.5 transition-colors hover:bg-muted/50 focus-visible:bg-muted/60 focus-visible:outline-none"
                >
                  <div className="flex items-center gap-2">
                    <FileTextIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate text-[13px] font-medium">
                      {draft.subject || '（无主题）'}
                    </span>
                    <span className="ml-auto flex shrink-0 items-center gap-1">
                      <span className="text-[11px] text-muted-foreground">
                        {formatDraftTime(draft.updatedAt)}
                      </span>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label="删除草稿"
                        disabled={deletingId === draft.id}
                        onClick={(event) => void deleteDraft(event, draft.id)}
                        className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                      >
                        <Trash2Icon className="size-3.5 text-muted-foreground hover:text-destructive" />
                      </Button>
                    </span>
                  </div>
                  <div className="flex items-center gap-2 pl-5 text-[11px] text-muted-foreground">
                    <span className="truncate">
                      {draft.to.length > 0 ? `收件人：${draft.to.join('、')}` : '未填写收件人'}
                    </span>
                  </div>
                  {draft.bodyText ? (
                    <p className="line-clamp-2 pl-5 text-[11px] leading-relaxed text-muted-foreground/90">
                      {draft.bodyText}
                    </p>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
