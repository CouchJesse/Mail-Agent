import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  CalendarDaysIcon,
  CheckCircle2Icon,
  DatabaseIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FilePenIcon,
  FilterIcon,
  FolderOpenIcon,
  HardDriveIcon,
  InfoIcon,
  KeyRoundIcon,
  LayoutGridIcon,
  MailIcon,
  MessageSquareIcon,
  PaletteIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  Trash2Icon,
  TriangleAlertIcon,
  UploadIcon,
  UserCircleIcon,
  UsersIcon,
} from 'lucide-react'
import { toast } from 'sonner'

import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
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
import { Progress } from '@/components/ui/progress'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { AddAccountDialog } from '@/components/shared/AddAccountDialog'
import { StatusDot, statusMeta } from '@/components/shared/bits'
import { AiPrivacyDialog, AiSettingsPanel } from '@/components/settings/AiSettingsPanel'
import { AccountDataManager } from '@/components/settings/AccountDataManager'
import { FeedbackPanel } from '@/components/settings/FeedbackPanel'
import { RulesManager } from '@/components/rules/RulesManager'
import { useMailStore } from '@/stores/mailStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { platformLabel, useDesktopInfo } from '@/lib/desktop'
import { REMINDER_OPTIONS } from '@/lib/calendarView'
import { isMockEnabled } from '@/lib/env'
import { prototypeMock } from '@/lib/prototypeMock'
import { hasDesktopBridge, invoke } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import type { AiSettingsDto } from '../../shared/aiContracts'
import { isAiPrivacyAccepted } from '../../shared/aiPrivacy'
import {
  CALENDAR_DEFAULT_ID_SETTING_KEY,
  CALENDAR_DEFAULT_REMINDER_SETTING_KEY,
  parseReminderSelectValue,
  reminderSelectValue,
  resolveDefaultCalendarId,
} from '../../shared/calendarSettings'
import type { CalendarDto } from '../../shared/p6Contracts'
import type { UpdateCheckResult, UpdateDownloadResult } from '../../shared/updateContracts'
import type { BackupSummaryDto } from '../../shared/backupContracts'
import {
  COMPOSE_PREFERENCES_SETTING_KEY,
  normalizeComposePreferences,
  normalizeSignatures,
  normalizeTemplates,
  SIGNATURES_SETTING_KEY,
  TEMPLATES_SETTING_KEY,
  upsertTemplate,
  type MailSignature,
  type MailTemplate,
} from '../../shared/composeLibrary'
import {
  CONTACT_AUTO_COLLECT_SETTING_KEY,
  CONTACT_COLLECT_LAST_90_DAYS_SETTING_KEY,
  CONTACT_IGNORE_NOREPLY_SETTING_KEY,
} from '../../shared/contactSettings'

const navGroups = [
  {
    label: '邮件',
    items: [
      { id: 'accounts', name: '账号与协议', icon: UserCircleIcon },
      { id: 'general', name: '通用', icon: SlidersHorizontalIcon },
      { id: 'compose', name: '写信', icon: FilePenIcon },
      { id: 'rules', name: '规则与过滤器', icon: FilterIcon },
      { id: 'contacts-calendar', name: '通讯录与日历', icon: UsersIcon },
    ],
  },
  {
    label: 'AI',
    items: [
      { id: 'ai', name: 'AI 服务与任务路由', icon: SparklesIcon },
      { id: 'privacy', name: '隐私与安全', icon: ShieldCheckIcon },
    ],
  },
  {
    label: '系统',
    items: [
      { id: 'data', name: '数据管理', icon: DatabaseIcon },
      { id: 'feedback', name: '反馈', icon: MessageSquareIcon },
      { id: 'about', name: '关于', icon: InfoIcon },
    ],
  },
]

const sectionMeta: Record<string, { title: string; desc: string }> = {
  accounts: { title: '账号与协议', desc: '邮箱账号接入、协议配置、连接状态与 CalDAV / CardDAV 同步。' },
  general: { title: '通用', desc: '启动与后台、通知、托盘、外观与更新设置。' },
  compose: { title: '写信', desc: '默认发件账号、签名与模板管理、正文与附件行为。' },
  rules: { title: '规则与过滤器', desc: '自动处理新邮件、AI 自动标签与重要度判断。' },
  'contacts-calendar': { title: '通讯录与日历', desc: '联系人自动收集、通讯录导入、CalDAV / CardDAV 与默认提醒。' },
  ai: { title: 'AI 服务与任务路由', desc: 'AI 服务配置、模型、任务路由、用量与费用、本地脱敏与隐私说明。' },
  privacy: { title: '隐私与安全', desc: 'AI 数据边界、本地脱敏、凭据存储、日志与诊断。' },
  data: { title: '数据管理', desc: '本地存储占用、备份与恢复、导入导出与数据清除。' },
  feedback: { title: '反馈', desc: '提交本地功能反馈、异常问题与优化建议，并查看、复制或导出反馈记录。' },
  about: { title: '关于', desc: '版本信息、更新、开源许可与诊断工具。' },
}

function SettingRow({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children: React.ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-[13px] font-medium">{title}</span>
        {description && (
          <span className="text-[11px] leading-relaxed text-muted-foreground">{description}</span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  )
}

type StorageStatsShape = { mailDbBytes: number; attachmentsBytes: number; indexBytes: number } | null

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  const value = bytes / 1024 ** index
  return `${value >= 10 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`
}

function storagePct(stats: StorageStatsShape, key: 'mailDbBytes' | 'attachmentsBytes' | 'indexBytes'): number {
  if (!stats) return 0
  const total = stats.mailDbBytes + stats.attachmentsBytes + stats.indexBytes
  return total > 0 ? Math.max(2, Math.round((stats[key] / total) * 100)) : 0
}

export function SettingsPage() {
  const navigate = useNavigate()
  const { section = 'accounts' } = useParams<{ section?: string }>()
  const currentSection = sectionMeta[section] ? section : 'accounts'
  const meta = sectionMeta[currentSection]
  const desktopInfo = useDesktopInfo()
  const accounts = useMailStore((state) => state.accounts)
  const mailboxError = useMailStore((state) => state.mailboxError)
  const mailboxLoading = useMailStore((state) => state.loading)
  const loadMailbox = useMailStore((state) => state.loadMailbox)
  const syncMailboxes = useMailStore((state) => state.syncMailboxes)
  const theme = useSettingsStore((state) => state.theme)
  const setTheme = useSettingsStore((state) => state.setTheme)
  const density = useSettingsStore((state) => state.density)
  const setDensity = useSettingsStore((state) => state.setDensity)

  const [syncingAccountId, setSyncingAccountId] = useState<string | null>(null)
  const [updateChecking, setUpdateChecking] = useState(false)
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null)
  const [updateDownloading, setUpdateDownloading] = useState(false)
  const [downloadedUpdate, setDownloadedUpdate] = useState<UpdateDownloadResult | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [privacyOpen, setPrivacyOpen] = useState(false)
  // 账号移除：二次确认（输入邮箱）+ 数据清理策略 + 批量选择
  const [removeTarget, setRemoveTarget] = useState<{ id: string; name: string; email: string } | null>(null)
  const [removeConfirmEmail, setRemoveConfirmEmail] = useState('')
  const [removePurgeData, setRemovePurgeData] = useState(true)
  const [removeBusy, setRemoveBusy] = useState(false)
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([])
  const [batchRemoveOpen, setBatchRemoveOpen] = useState(false)
  const [batchPurgeData, setBatchPurgeData] = useState(true)
  const [batchBusy, setBatchBusy] = useState(false)
  const [editAccountId, setEditAccountId] = useState<string | null>(null)
  const [accountName, setAccountName] = useState('')
  const [editAccountOpen, setEditAccountOpen] = useState(false)
  // 数据管理：本地存储与索引的真实统计
  const [storageStats, setStorageStats] = useState<{
    mailDbBytes: number
    attachmentsBytes: number
    indexBytes: number
    messageCount: number
    indexedCount: number
    folderCount: number
  } | null>(null)
  const [backupBusy, setBackupBusy] = useState(false)
  const [restoreBusy, setRestoreBusy] = useState(false)
  const [restoreInspect, setRestoreInspect] = useState<{
    token: string
    fileName: string
    summary: BackupSummaryDto
  } | null>(null)
  const [clearDialog, setClearDialog] = useState<'cache' | 'credentials' | 'logs' | 'all' | null>(null)
  const [clearConfirmText, setClearConfirmText] = useState('')
  const [clearBusy, setClearBusy] = useState(false)
  const [diagnosticsBusy, setDiagnosticsBusy] = useState<'open' | 'export' | null>(null)

  useEffect(() => {
    if (currentSection !== 'data' || !hasDesktopBridge()) return
    let cancelled = false
    const timer = setTimeout(() => {
      void invoke('app:storage:stats', {}).then((res) => {
        if (cancelled || !res.ok) return
        setStorageStats({
          mailDbBytes: res.mailDbBytes,
          attachmentsBytes: res.attachmentsBytes,
          indexBytes: res.indexBytes,
          messageCount: res.messageCount,
          indexedCount: res.indexedCount,
          folderCount: res.folderCount,
        })
      })
    }, 0)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [currentSection])

  async function createBackupNow(): Promise<void> {
    if (backupBusy || restoreBusy) return
    if (isMockEnabled || !hasDesktopBridge()) {
      toast.info('演示模式或非桌面环境不会执行本地备份')
      return
    }
    setBackupBusy(true)
    try {
      const result = await invoke('backup:create', {})
      if (!result.ok) {
        toast.error(result.message ?? '本地备份失败')
        return
      }
      if (result.canceled) return
      toast.success(`备份已保存：${result.path}`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '本地备份失败')
    } finally {
      setBackupBusy(false)
    }
  }

  async function inspectBackupForRestore(): Promise<void> {
    if (backupBusy || restoreBusy) return
    if (isMockEnabled || !hasDesktopBridge()) {
      toast.info('演示模式或非桌面环境不会执行本地恢复')
      return
    }
    setBackupBusy(true)
    try {
      const result = await invoke('backup:inspect', {})
      if (!result.ok) {
        toast.error(result.message ?? '读取备份失败')
        return
      }
      if (result.canceled) return
      setRestoreInspect({ token: result.token, fileName: result.fileName, summary: result.summary })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '读取备份失败')
    } finally {
      setBackupBusy(false)
    }
  }

  async function confirmRestoreFromBackup(): Promise<void> {
    if (!restoreInspect || restoreBusy) return
    setRestoreBusy(true)
    try {
      const result = await invoke('backup:restore', {
        token: restoreInspect.token,
        confirm: true,
      })
      if (!result.ok) {
        toast.error(result.message ?? '恢复失败')
        return
      }
      toast.success('恢复包已验证并暂存，正在重启应用…')
      setRestoreInspect(null)
      const restart = await invoke('backup:restart', {})
      if (!restart.ok) {
        toast.error(restart.message ?? '恢复将在下次启动应用时生效')
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '恢复失败')
    } finally {
      setRestoreBusy(false)
    }
  }

  async function refreshStorageStats(): Promise<void> {
    const res = await invoke('app:storage:stats', {})
    if (!res.ok) return
    setStorageStats({
      mailDbBytes: res.mailDbBytes,
      attachmentsBytes: res.attachmentsBytes,
      indexBytes: res.indexBytes,
      messageCount: res.messageCount,
      indexedCount: res.indexedCount,
      folderCount: res.folderCount,
    })
  }

  function openClearDialog(kind: 'cache' | 'credentials' | 'logs' | 'all'): void {
    setClearConfirmText('')
    setClearDialog(kind)
  }

  function closeClearDialog(): void {
    if (clearBusy) return
    setClearDialog(null)
    setClearConfirmText('')
  }

  async function executeClearAction(): Promise<void> {
    if (!clearDialog || clearBusy) return
    if (clearDialog === 'all' && clearConfirmText.trim() !== '清除') return
    setClearBusy(true)
    try {
      if (clearDialog === 'cache') {
        const result = await invoke('data:clearAttachmentCache', {})
        if (!result.ok) {
          toast.error(result.message ?? '清理附件缓存失败')
          return
        }
        toast.success(
          result.clearedTexts > 0
            ? `已清理 ${result.clearedTexts} 项附件提取缓存`
            : '没有需要清理的附件提取缓存',
        )
        setClearDialog(null)
        await refreshStorageStats()
        return
      }
      if (clearDialog === 'credentials') {
        const result = await invoke('data:clearCredentials', {})
        if (!result.ok) {
          toast.error(result.message ?? '清除凭据失败')
          return
        }
        toast.success(
          result.secretsCleared > 0
            ? `已清除 ${result.secretsCleared} 项凭据，账号需重新输入密码或授权`
            : '没有需要清除的凭据',
        )
        setClearDialog(null)
        await loadMailbox()
        return
      }
      if (clearDialog === 'logs') {
        const result = await invoke('diagnostics:clearLogs', {})
        if (!result.ok) {
          toast.error(result.message ?? '清除日志失败')
          return
        }
        toast.success(
          result.removed > 0 ? `已清除 ${result.removed} 个日志文件` : '没有需要清除的日志文件',
        )
        setClearDialog(null)
        return
      }
      const result = await invoke('data:clearAll', {})
      if (!result.ok) {
        toast.error(result.message ?? '准备清除本地数据失败')
        return
      }
      toast.success('清除操作已准备，正在重启应用…')
      setClearDialog(null)
      const restart = await invoke('app:restart', {})
      if (!restart.ok) {
        toast.error(restart.message ?? '请手动重启应用以完成清除')
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '数据清除失败')
    } finally {
      setClearBusy(false)
    }
  }

  async function openLogDirectoryNow(): Promise<void> {
    if (diagnosticsBusy || isMockEnabled || !hasDesktopBridge()) return
    setDiagnosticsBusy('open')
    try {
      const result = await invoke('diagnostics:openLogs', {})
      if (!result.ok) toast.error(result.message ?? '无法打开日志目录')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '无法打开日志目录')
    } finally {
      setDiagnosticsBusy(null)
    }
  }

  async function exportDiagnosticsNow(): Promise<void> {
    if (diagnosticsBusy || isMockEnabled || !hasDesktopBridge()) return
    setDiagnosticsBusy('export')
    try {
      const result = await invoke('diagnostics:export', {})
      if (!result.ok) {
        toast.error(result.message ?? '导出诊断包失败')
        return
      }
      if (result.canceled) return
      toast.success(`诊断包已导出：${result.path}`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '导出诊断包失败')
    } finally {
      setDiagnosticsBusy(null)
    }
  }

  // 通用
  const [autoLaunch, setAutoLaunch] = useState(false)
  const [closeToTray, setCloseToTray] = useState('tray')
  const [notify, setNotify] = useState(true)
  const [preview, setPreview] = useState(true)
  const [dnd, setDnd] = useState(false)
  const [dndStart, setDndStart] = useState('22:00')
  const [dndEnd, setDndEnd] = useState('08:00')

  // 写信
  const [signatures, setSignatures] = useState<MailSignature[]>(() =>
    prototypeMock.settingsSignatures.map((item) => ({ ...item })),
  )
  const [templates, setTemplates] = useState<MailTemplate[]>(() =>
    prototypeMock.settingsTemplates.map((item) => ({ ...item, body: '' })),
  )
  const [composeDefaultAccountId, setComposeDefaultAccountId] = useState('')
  const [composeQuoteOriginal, setComposeQuoteOriginal] = useState(true)
  const [composeAfterSend, setComposeAfterSend] = useState<'list' | 'stay'>('list')
  const [composeAttachmentLimitMb, setComposeAttachmentLimitMb] = useState(25)
  const [composeDefaultBodyMode, setComposeDefaultBodyMode] = useState<'html' | 'plain'>('html')
  const [signatureOpen, setSignatureOpen] = useState(false)
  const [signatureEditingId, setSignatureEditingId] = useState<string | null>(null)
  const [signatureDraft, setSignatureDraft] = useState({ name: '', account: '全部账号', scene: '新邮件 / 回复', content: '' })
  const [templateOpen, setTemplateOpen] = useState(false)
  const [templateDraft, setTemplateDraft] = useState({ name: '', category: '销售', scope: '全部账号', subject: '', body: '' })
  const [templateEditingId, setTemplateEditingId] = useState<string | null>(null)

  // 通讯录与日历
  const [autoCollect, setAutoCollect] = useState(false)
  const [collect90, setCollect90] = useState(false)
  const [ignoreNoreply, setIgnoreNoreply] = useState(true)
  const [contactScanning, setContactScanning] = useState(false)
  const [calendarOptions, setCalendarOptions] = useState<CalendarDto[]>([])
  const [defaultCalendarId, setDefaultCalendarId] = useState('')
  const [defaultReminderValue, setDefaultReminderValue] = useState('none')

  // 隐私
  const [redaction, setRedaction] = useState(true)
  const [attachmentAnalysis, setAttachmentAnalysis] = useState(true)
  const [aiSettings, setAiSettings] = useState<AiSettingsDto | null>(null)
  const [redactionOffConfirmOpen, setRedactionOffConfirmOpen] = useState(false)
  const [thirdPartyOpen, setThirdPartyOpen] = useState(false)
  const [thirdPartyLoading, setThirdPartyLoading] = useState(false)
  const [thirdPartyContent, setThirdPartyContent] = useState('')
  const [thirdPartyError, setThirdPartyError] = useState<string | null>(null)

  useEffect(() => {
    void loadMailbox()
  }, [loadMailbox])

  // 通用设置：只读写主进程实际支持的键；尚未接入的开关在界面上禁用并标注。
  useEffect(() => {
    if (isMockEnabled || !hasDesktopBridge()) return
    let cancelled = false
    void (async () => {
      try {
        const [auto, close, notifications, previewResult, dndResult, start, end, contactsAuto, contacts90, contactsIgnoreNoreply] = await Promise.all([
          invoke('settings:get', { key: 'shell.autoLaunch' }),
          invoke('settings:get', { key: 'shell.closeToTray' }),
          invoke('settings:get', { key: 'ui.notificationsEnabled' }),
          invoke('settings:get', { key: 'ui.notificationPreview' }),
          invoke('settings:get', { key: 'ui.dndEnabled' }),
          invoke('settings:get', { key: 'ui.dndStart' }),
          invoke('settings:get', { key: 'ui.dndEnd' }),
          invoke('settings:get', { key: CONTACT_AUTO_COLLECT_SETTING_KEY }),
          invoke('settings:get', { key: CONTACT_COLLECT_LAST_90_DAYS_SETTING_KEY }),
          invoke('settings:get', { key: CONTACT_IGNORE_NOREPLY_SETTING_KEY }),
        ])
        if (cancelled) return
        if (auto.ok && typeof auto.value === 'boolean') setAutoLaunch(auto.value)
        if (close.ok && typeof close.value === 'boolean') setCloseToTray(close.value ? 'tray' : 'quit')
        if (notifications.ok && typeof notifications.value === 'boolean') setNotify(notifications.value)
        if (previewResult.ok && typeof previewResult.value === 'boolean') setPreview(previewResult.value)
        if (dndResult.ok && typeof dndResult.value === 'boolean') setDnd(dndResult.value)
        if (start.ok && typeof start.value === 'string') setDndStart(start.value)
        if (end.ok && typeof end.value === 'string') setDndEnd(end.value)
        if (contactsAuto.ok && typeof contactsAuto.value === 'boolean') setAutoCollect(contactsAuto.value)
        if (contacts90.ok && typeof contacts90.value === 'boolean') setCollect90(contacts90.value)
        if (contactsIgnoreNoreply.ok && typeof contactsIgnoreNoreply.value === 'boolean') {
          setIgnoreNoreply(contactsIgnoreNoreply.value)
        }
      } catch {
        // 保留默认值
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (isMockEnabled || !hasDesktopBridge()) return
    let cancelled = false
    void Promise.all([
      invoke('calendar:list', {}),
      invoke('settings:get', { key: CALENDAR_DEFAULT_ID_SETTING_KEY }),
      invoke('settings:get', { key: CALENDAR_DEFAULT_REMINDER_SETTING_KEY }),
    ])
      .then(([calendarResult, idResult, reminderResult]) => {
        if (cancelled) return
        if (calendarResult.ok) setCalendarOptions(calendarResult.calendars)
        if (idResult.ok && typeof idResult.value === 'string') setDefaultCalendarId(idResult.value)
        if (reminderResult.ok) setDefaultReminderValue(reminderSelectValue(reminderResult.value))
      })
      .catch(() => {
        // 日历列表或默认值读取失败时保留当前空状态
      })
    return () => {
      cancelled = true
    }
  }, [])

  async function saveSetting(key: string, value: unknown): Promise<boolean> {
    if (isMockEnabled || !hasDesktopBridge()) return true
    try {
      const res = await invoke('settings:set', { key, value })
      if (!res.ok) {
        toast.error(res.message ?? '设置保存失败')
        return false
      }
      return true
    } catch {
      toast.error('无法连接本地服务，设置未保存')
      return false
    }
  }

  async function updateBooleanSetting(
    key: string,
    value: boolean,
    setter: (value: boolean) => void,
  ): Promise<void> {
    setter(value)
    if (await saveSetting(key, value)) return
    setter(!value)
  }

  async function updateCloseToTray(value: string): Promise<void> {
    const previous = closeToTray
    const next = value === 'quit' ? 'quit' : 'tray'
    setCloseToTray(next)
    if (await saveSetting('shell.closeToTray', next === 'tray')) return
    setCloseToTray(previous)
  }

  async function updateDndTime(
    key: 'ui.dndStart' | 'ui.dndEnd',
    value: string,
    previous: string,
    setter: (value: string) => void,
  ): Promise<void> {
    setter(value)
    if (await saveSetting(key, value)) return
    setter(previous)
  }

  useEffect(() => {
    if (isMockEnabled || !hasDesktopBridge()) return
    let cancelled = false
    void (async () => {
      try {
        const [signatureResult, templateResult, preferencesResult] = await Promise.all([
          invoke('settings:get', { key: SIGNATURES_SETTING_KEY }),
          invoke('settings:get', { key: TEMPLATES_SETTING_KEY }),
          invoke('settings:get', { key: COMPOSE_PREFERENCES_SETTING_KEY }),
        ])
        if (cancelled) return
        if (signatureResult.ok) setSignatures(normalizeSignatures(signatureResult.value))
        if (templateResult.ok) setTemplates(normalizeTemplates(templateResult.value))
        if (preferencesResult.ok) {
          const preferences = normalizeComposePreferences(preferencesResult.value)
          setComposeDefaultAccountId(preferences.defaultAccountId)
          setComposeQuoteOriginal(preferences.quoteOriginal)
          setComposeAfterSend(preferences.afterSend)
          setComposeAttachmentLimitMb(preferences.attachmentLimitMb)
          setComposeDefaultBodyMode(preferences.defaultBodyMode)
        }
      } catch {
        // 读取失败时使用当前空库/演示数据
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  async function persistSignatures(next: MailSignature[]): Promise<boolean> {
    const previous = signatures
    setSignatures(next)
    if (isMockEnabled) return true
    if (await saveSetting(SIGNATURES_SETTING_KEY, next)) return true
    setSignatures(previous)
    return false
  }

  async function persistTemplates(next: MailTemplate[]): Promise<boolean> {
    const previous = templates
    setTemplates(next)
    if (isMockEnabled) return true
    if (await saveSetting(TEMPLATES_SETTING_KEY, next)) return true
    setTemplates(previous)
    return false
  }

  async function persistComposePreferences(patch: {
    defaultAccountId?: string
    quoteOriginal?: boolean
    afterSend?: 'list' | 'stay'
    attachmentLimitMb?: number
    defaultBodyMode?: 'html' | 'plain'
  }): Promise<boolean> {
    return saveSetting(COMPOSE_PREFERENCES_SETTING_KEY, {
      defaultAccountId: composeDefaultAccountId,
      quoteOriginal: composeQuoteOriginal,
      afterSend: composeAfterSend,
      attachmentLimitMb: composeAttachmentLimitMb,
      defaultBodyMode: composeDefaultBodyMode,
      ...patch,
    })
  }

  async function updateComposeDefaultAccount(value: string): Promise<void> {
    const previous = composeDefaultAccountId
    setComposeDefaultAccountId(value)
    if (await persistComposePreferences({ defaultAccountId: value })) return
    setComposeDefaultAccountId(previous)
  }

  async function updateComposeQuoteOriginal(value: boolean): Promise<void> {
    const previous = composeQuoteOriginal
    setComposeQuoteOriginal(value)
    if (await persistComposePreferences({ quoteOriginal: value })) return
    setComposeQuoteOriginal(previous)
  }

  async function updateComposeAfterSend(value: string): Promise<void> {
    const previous = composeAfterSend
    const next: 'list' | 'stay' = value === 'stay' ? 'stay' : 'list'
    setComposeAfterSend(next)
    if (await persistComposePreferences({ afterSend: next })) return
    setComposeAfterSend(previous)
  }

  async function updateComposeAttachmentLimit(value: number): Promise<void> {
    const previous = composeAttachmentLimitMb
    const normalized = Math.min(25, Math.max(1, Math.round(value)))
    setComposeAttachmentLimitMb(normalized)
    if (await persistComposePreferences({ attachmentLimitMb: normalized })) return
    setComposeAttachmentLimitMb(previous)
  }

  async function updateComposeDefaultBodyMode(value: string): Promise<void> {
    const previous = composeDefaultBodyMode
    const next: 'html' | 'plain' = value === 'plain' ? 'plain' : 'html'
    setComposeDefaultBodyMode(next)
    if (await persistComposePreferences({ defaultBodyMode: next })) return
    setComposeDefaultBodyMode(previous)
  }

  async function scanContactsFromMail(): Promise<void> {
    if (isMockEnabled) return
    setContactScanning(true)
    try {
      const res = await invoke('contacts:collect', {})
      if (!res.ok) {
        toast.error(res.message ?? '扫描邮件联系人失败')
        return
      }
      const { scanned, added, skipped } = res.result
      toast.success(
        `已扫描 ${scanned} 封邮件，新增 ${added} 位联系人${skipped > 0 ? `，跳过 ${skipped} 个已存在或排除的地址` : ''}`,
      )
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '扫描邮件联系人失败')
    } finally {
      setContactScanning(false)
    }
  }

  async function restoreDefaultUiAndNotificationSettings(): Promise<void> {
    const defaults: Array<[string, unknown]> = [
      ['ui.theme', 'light'],
      ['ui.density', 'comfortable'],
      ['ui.notificationsEnabled', true],
      ['ui.notificationPreview', true],
      ['ui.dndEnabled', false],
      ['ui.dndStart', '22:00'],
      ['ui.dndEnd', '08:00'],
    ]
    const results = await Promise.all(defaults.map(([key, value]) => saveSetting(key, value)))
    if (!results.every(Boolean)) return
    useSettingsStore.setState({ theme: 'light', density: 'comfortable' })
    setNotify(true)
    setPreview(true)
    setDnd(false)
    setDndStart('22:00')
    setDndEnd('08:00')
    toast.success('已恢复默认界面与通知设置；账号、邮件与 AI 配置保留')
  }

  async function updateDefaultCalendar(value: string): Promise<void> {
    const previous = defaultCalendarId
    setDefaultCalendarId(value)
    if (await saveSetting(CALENDAR_DEFAULT_ID_SETTING_KEY, value)) return
    setDefaultCalendarId(previous)
  }

  async function updateDefaultReminder(value: string): Promise<void> {
    const previous = defaultReminderValue
    setDefaultReminderValue(value)
    if (await saveSetting(CALENDAR_DEFAULT_REMINDER_SETTING_KEY, parseReminderSelectValue(value))) return
    setDefaultReminderValue(previous)
  }

  async function openThirdPartyNotices(): Promise<void> {
    setThirdPartyOpen(true)
    setThirdPartyLoading(true)
    setThirdPartyError(null)
    try {
      const res = await invoke('app:thirdPartyNotices', {})
      if (!res.ok) {
        setThirdPartyError(res.message ?? '读取第三方许可清单失败')
        return
      }
      setThirdPartyContent(res.content)
    } catch (error) {
      setThirdPartyError(error instanceof Error ? error.message : '读取第三方许可清单失败')
    } finally {
      setThirdPartyLoading(false)
    }
  }

  useEffect(() => {
    if (isMockEnabled) return
    if (currentSection !== 'ai' && currentSection !== 'privacy') return
    let cancelled = false
    void invoke('ai:settings:get')
      .then((res) => {
        if (cancelled || !res.ok) return
        setAiSettings(res.settings)
        setRedaction(res.settings.redactionEnabled)
        setAttachmentAnalysis(res.settings.attachmentAnalysis)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [currentSection])

  // 确认移除单个账号：服务端会再次校验默认账号与确认邮箱，成功后刷新账号列表
  async function confirmRemoveAccount() {
    if (!removeTarget) return
    if (removeConfirmEmail.trim().toLowerCase() !== removeTarget.email.toLowerCase()) {
      toast.error('确认邮箱与账号邮箱不一致')
      return
    }
    setRemoveBusy(true)
    const res = await invoke('accounts:delete', {
      accountId: removeTarget.id,
      confirmEmail: removeConfirmEmail.trim(),
      purgeData: removePurgeData,
    })
    setRemoveBusy(false)
    if (!res.ok) {
      toast.error(res.message ?? '账号移除失败')
      return
    }
    const purgedCount = Object.values(res.purged).reduce((sum, value) => sum + value, 0)
    toast.success(
      removePurgeData
        ? `已移除 ${res.email}，清理本地数据 ${purgedCount} 条`
        : `已移除 ${res.email}（保留了本地邮件）`,
    )
    setRemoveTarget(null)
    setRemoveConfirmEmail('')
    setSelectedAccountIds((prev) => prev.filter((id) => id !== res.accountId))
    await loadMailbox()
  }

  // 批量移除：服务端逐条校验，默认账号会作为失败项返回
  async function confirmBatchRemove() {
    if (selectedAccountIds.length === 0) return
    setBatchBusy(true)
    const res = await invoke('accounts:batchDelete', {
      accountIds: selectedAccountIds,
      confirmCount: selectedAccountIds.length,
      purgeData: batchPurgeData,
    })
    setBatchBusy(false)
    if (!res.ok) {
      toast.error(res.message ?? '批量移除失败')
      return
    }
    const okCount = res.succeeded.length
    const failCount = res.failed.length
    if (okCount > 0) toast.success(`已移除 ${okCount} 个账号${failCount > 0 ? `，${failCount} 个未移除` : ''}`)
    if (failCount > 0) toast.error(res.failed[0].message)
    setBatchRemoveOpen(false)
    setSelectedAccountIds([])
    await loadMailbox()
  }

  async function syncAccountNow(accountId: string, accountName: string) {
    setSyncingAccountId(accountId)
    try {
      const res = await syncMailboxes(accountId)
      if (!res) {
        if (isMockEnabled) {
          toast.success(`${accountName} 开始收信`)
        } else {
          toast.error('收信失败，请检查桌面服务连接')
        }
        return
      }
      if (!res.ok) {
        toast.error(res.message ?? '收信失败')
        return
      }
      const result = res.results[0]
      if (result && result.status !== 'ok') {
        toast.error(result.error ?? `${accountName} 收信失败`)
        return
      }
      toast.success(`${accountName} 已同步，新增 ${result?.added ?? res.totalAdded} 封邮件`)
    } finally {
      setSyncingAccountId(null)
    }
  }

  async function applyAiSetting(
    key: 'redactionEnabled' | 'attachmentAnalysis',
    value: boolean,
    confirmRedactionOff?: boolean,
  ): Promise<boolean> {
    try {
      const res = await invoke('ai:settings:set', {
        key,
        value,
        ...(confirmRedactionOff ? { confirmRedactionOff: true } : {}),
      })
      if (!res.ok) {
        toast.error(res.message)
        return false
      }
      setAiSettings(res.settings)
      setRedaction(res.settings.redactionEnabled)
      setAttachmentAnalysis(res.settings.attachmentAnalysis)
      return true
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存设置失败')
      return false
    }
  }

  async function toggleRedaction(next: boolean) {
    if (next) {
      if (isMockEnabled) {
        setRedaction(true)
        return
      }
      if (await applyAiSetting('redactionEnabled', true)) toast.success('已开启本地脱敏')
      return
    }
    if (isMockEnabled) {
      toast.warning('关闭后，邮件原文将发送给所配置的模型服务方')
      setRedaction(false)
      return
    }
    setRedactionOffConfirmOpen(true)
  }

  async function confirmRedactionOff() {
    const ok = await applyAiSetting('redactionEnabled', false, true)
    if (ok) {
      setRedactionOffConfirmOpen(false)
      toast.warning('已关闭本地脱敏，邮件原文将发送给所配置的模型服务方')
    }
  }

  async function toggleAttachmentAnalysis(next: boolean) {
    if (isMockEnabled) {
      setAttachmentAnalysis(next)
      toast.success(next ? '已开启附件内容分析' : '已关闭附件内容分析，并清理已缓存的附件提取文本')
      return
    }
    const ok = await applyAiSetting('attachmentAnalysis', next)
    if (ok) {
      toast.success(next ? '已开启附件内容分析' : '已关闭附件内容分析，并清理已缓存的附件提取文本')
    }
  }

  async function checkUpdate() {
    if (updateChecking) return
    if (!hasDesktopBridge()) {
      toast.info(
        `当前为浏览器预览模式 v${desktopInfo?.version ?? '0.1.0'}，请通过 GitHub 仓库 CouchJesse/Mail-Agent 检查后续版本`
      )
      return
    }
    setUpdateChecking(true)
    try {
      const res = await invoke('app:update:check')
      if (!res.ok) {
        toast.error(res.message ?? '检查更新失败')
        return
      }
      const result = res.result
      setUpdateResult(result)
      if (!result.ok) {
        toast.error(result.error ?? '无法连接 GitHub 仓库检查更新')
        return
      }
      if (result.hasUpdate) {
        toast.success(`发现新版本 v${result.latestVersion}，可在「通用」页下载更新`)
      } else {
        toast.info(`当前已是最新版本 v${result.currentVersion}`)
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '检查更新失败')
    } finally {
      setUpdateChecking(false)
    }
  }

  async function downloadUpdate() {
    if (!updateResult?.downloadUrl || updateDownloading) return
    setUpdateDownloading(true)
    try {
      const res = await invoke('app:update:download', {
        version: updateResult.latestVersion ?? '',
        url: updateResult.downloadUrl,
        sha256: updateResult.downloadSha256,
        fileName: updateResult.downloadFileName,
      })
      if (!res.ok) {
        toast.error(res.message ?? '下载更新失败')
        return
      }
      setDownloadedUpdate(res.result)
      if (!res.result.ok) {
        toast.error(res.result.error ?? '下载更新失败')
        return
      }
      toast.success(`更新包已下载并保存到：${res.result.filePath}`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '下载更新失败')
    } finally {
      setUpdateDownloading(false)
    }
  }

  async function openReleasePage() {
    if (!updateResult?.releaseUrl) return
    try {
      const res = await invoke('app:openExternal', { url: updateResult.releaseUrl })
      if (!res.ok) toast.error(res.message ?? '打开 GitHub 发布页失败')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '打开 GitHub 发布页失败')
    }
  }

  async function openDownloadedUpdate() {
    if (!downloadedUpdate?.filePath) return
    try {
      const res = await invoke('app:update:openDownloaded', { filePath: downloadedUpdate.filePath })
      if (!res.ok) toast.error(res.message ?? '无法打开更新包')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '无法打开更新包')
    }
  }

  const editAccount = accounts.find((a) => a.id === editAccountId)
  const accountNames = accounts.map((account) => account.name || account.email)
  const signatureAccountOptions = Array.from(
    new Set(['全部账号', signatureDraft.account, ...accountNames].filter(Boolean)),
  )
  const templateScopeOptions = Array.from(
    new Set(['全部账号', templateDraft.scope, ...accountNames].filter(Boolean)),
  )

  return (
    <div className="flex h-full min-h-0">
      <aside className="flex w-52 shrink-0 flex-col border-r bg-sidebar">
        <div className="flex h-11 shrink-0 items-center gap-2 border-b px-3">
          <span className="text-sm font-semibold">设置</span>
          <Badge variant="outline" className="text-[10px]">
            本地优先
          </Badge>
        </div>
        <div className="app-scroll min-h-0 flex-1 overflow-y-auto p-2">
          {navGroups.map((group) => (
            <div key={group.label} className="mb-2 flex flex-col gap-0.5">
              <span className="px-2 py-1 text-[10px] font-medium text-muted-foreground">
                {group.label}
              </span>
              {group.items.map((item) => {
                const Icon = item.icon
                const active = currentSection === item.id
                return (
                  <Link
                    key={item.id}
                    to={`/settings/${item.id}`}
                    className={cn(
                      'flex items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] transition-colors',
                      active
                        ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
                        : 'hover:bg-sidebar-accent/60'
                    )}
                  >
                    <Icon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="truncate">{item.name}</span>
                  </Link>
                )
              })}
            </div>
          ))}
        </div>
        <div className="shrink-0 border-t p-2">
          <Button variant="ghost" size="sm" className="w-full justify-start gap-2 text-xs" asChild>
            <Link to="/screens">
              <LayoutGridIcon className="size-3.5" />
              界面目录
            </Link>
          </Button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b bg-card px-4">
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="text-sm font-semibold">{meta.title}</h1>
            <span className="hidden truncate text-xs text-muted-foreground md:inline">
              {meta.desc}
            </span>
          </div>
          <Button variant="outline" size="sm" onClick={() => navigate('/mail')}>
            返回邮件
          </Button>
        </div>

        {currentSection === 'rules' ? (
          <div className="min-h-0 flex-1">
            <RulesManager />
          </div>
        ) : (
          <div className="app-scroll min-h-0 flex-1 overflow-y-auto bg-background p-4">
            <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 pb-6">
              {currentSection === 'accounts' && (
                <>
                  <Alert>
                    <ShieldCheckIcon />
                    <AlertTitle>账号连接状态</AlertTitle>
                    <AlertDescription>
                      密码与令牌仅加密保存在 Windows 凭据中。认证失败时保留本地邮件数据、不自动删除；修正后恢复同步与发信。
                    </AlertDescription>
                  </Alert>

                  <Card className="gap-3">
                    <CardHeader>
                      <CardTitle className="text-sm">邮箱账号（{accounts.length}）</CardTitle>
                      <CardDescription className="text-xs">
                        当前版本支持 IMAP、POP3 邮箱；Outlook / Microsoft 365 OAuth 与 CalDAV / CardDAV 尚未接入，入口会明确提示。
                      </CardDescription>
                      <CardAction>
                        <Button size="sm" onClick={() => setAddOpen(true)}>
                          <PlusIcon data-icon="inline-start" />
                          添加账号
                        </Button>
                      </CardAction>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-2">
                      {mailboxLoading && accounts.length === 0 && (
                        <p className="text-xs text-muted-foreground">正在加载邮箱账号…</p>
                      )}
                      {mailboxError && (
                        <Alert>
                          <TriangleAlertIcon />
                          <AlertTitle>邮箱账号加载失败</AlertTitle>
                          <AlertDescription>{mailboxError}</AlertDescription>
                          <AlertAction>
                            <Button variant="outline" size="xs" onClick={() => void loadMailbox()}>
                              重试
                            </Button>
                          </AlertAction>
                        </Alert>
                      )}
                      {!mailboxLoading && !mailboxError && accounts.length === 0 && (
                        <p className="text-xs text-muted-foreground">
                          暂无邮箱账号，点击右上角「添加账号」完成配置。
                        </p>
                      )}
                      {accounts.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/40 px-3 py-2">
                          <Checkbox
                            checked={selectedAccountIds.length > 0 && selectedAccountIds.length === accounts.length}
                            onCheckedChange={(checked) => {
                              setSelectedAccountIds(checked ? accounts.map((account) => account.id) : [])
                            }}
                            aria-label="全选账号"
                          />
                          <span className="text-xs text-muted-foreground">
                            已选 {selectedAccountIds.length} / {accounts.length}
                          </span>
                          <Button
                            variant="outline"
                            size="xs"
                            className="ml-auto text-destructive"
                            disabled={selectedAccountIds.length === 0}
                            onClick={() => setBatchRemoveOpen(true)}
                          >
                            <Trash2Icon data-icon="inline-start" />
                            批量移除
                          </Button>
                        </div>
                      )}
                      {accounts.map((account) => {
                        const sm = statusMeta[account.status]
                        return (
                          <div key={account.id} className="flex flex-col gap-2 rounded-lg border p-3">
                            <div className="flex flex-wrap items-center gap-3">
                              <Checkbox
                                checked={selectedAccountIds.includes(account.id)}
                                onCheckedChange={(checked) => {
                                  setSelectedAccountIds((prev) => (checked ? [...prev, account.id] : prev.filter((id) => id !== account.id)))
                                }}
                                aria-label={`选择账号 ${account.email}`}
                              />
                              <span className={cn('flex size-8 items-center justify-center rounded-lg text-xs font-semibold text-white', account.color)}>
                                {account.name.slice(0, 1)}
                              </span>
                              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-sm font-medium">{account.name}</span>
                                  <StatusDot status={account.status} />
                                  <span className={cn('text-[11px]', sm.text)}>{sm.label}</span>
                                  <Badge variant="outline" className="text-[10px]">
                                    {account.protocol}
                                  </Badge>
                                </div>
                                <span className="truncate text-xs text-muted-foreground">
                                  {account.email} · {account.folders.length} 个文件夹 · 未读 {account.unread}
                                </span>
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                <Button
                                  variant="outline"
                                  size="xs"
                                  disabled={syncingAccountId === account.id}
                                  onClick={() => void syncAccountNow(account.id, account.name)}
                                >
                                  <RefreshCwIcon data-icon="inline-start" />
                                  {syncingAccountId === account.id ? '收信中…' : '立即收信'}
                                </Button>
                                <Button
                                  variant="outline"
                                  size="xs"
                                  onClick={() => {
                                    setEditAccountId(account.id)
                                    setAccountName(account.name)
                                    setEditAccountOpen(true)
                                  }}
                                >
                                  编辑配置
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="xs"
                                  className="text-destructive"
                                  onClick={() => {
                                    setRemoveTarget({ id: account.id, name: account.name, email: account.email })
                                    setRemoveConfirmEmail('')
                                    setRemovePurgeData(true)
                                  }}
                                >
                                  移除
                                </Button>
                              </div>
                            </div>
                            {account.status === 'syncing' && account.progress !== undefined && (
                              <div className="flex items-center gap-2 pl-11">
                                <Progress value={account.progress} className="h-1.5 flex-1" />
                                <span className="text-[10px] text-muted-foreground">
                                  同步中 {account.progress}%
                                </span>
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </CardContent>
                  </Card>

                  <Card className="gap-3">
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2 text-sm">
                        <CalendarDaysIcon className="size-4 text-primary" />
                        CalDAV / CardDAV 同步
                      </CardTitle>
                      <CardDescription className="text-xs">
                        独立于邮箱账号的日历与通讯录集合；双向同步冲突默认保留两者。
                      </CardDescription>
                      <CardAction>
                        <Badge variant="outline" className="text-muted-foreground">
                          开发中
                        </Badge>
                      </CardAction>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-3">
                      <div className="grid gap-1.5 text-xs sm:grid-cols-2">
                        <span className="text-muted-foreground">接入状态</span>
                        <span>尚未接入（本地日历与通讯录可正常使用）</span>
                        <span className="text-muted-foreground">服务地址</span>
                        <span className="font-mono text-muted-foreground">未配置</span>
                        <span className="text-muted-foreground">最近同步</span>
                        <span className="text-muted-foreground">—</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="xs"
                          disabled
                          onClick={() => toast.info('CalDAV / CardDAV 同步尚未接入，将在后续版本提供')}
                        >
                          重新发现集合
                        </Button>
                        <span className="text-[11px] text-muted-foreground">
                          该能力尚未接入，暂不支持连接或同步外部日历/通讯录服务。
                        </span>
                      </div>
                    </CardContent>
                  </Card>
                </>
              )}

              {currentSection === 'general' && (
                <>
                  <Card className="gap-1">
                    <CardHeader>
                      <CardTitle className="text-sm">启动与后台</CardTitle>
                    </CardHeader>
                    <CardContent className="divide-y">
                      <SettingRow title="开机自动启动" description="登录 Windows 后在后台静默启动（仅打包版生效）">
                        <Switch
                          checked={autoLaunch}
                          onCheckedChange={(next) => void updateBooleanSetting('shell.autoLaunch', next === true, setAutoLaunch)}
                        />
                      </SettingRow>
                      <SettingRow title="启动后最小化到托盘" description="只运行后台同步与提醒（尚未接入）">
                        <Switch checked={false} disabled title="启动后最小化尚未接入" />
                      </SettingRow>
                      <SettingRow title="关闭主窗口时" description="托盘常驻时继续收信与提醒">
                        <Select value={closeToTray} onValueChange={(value) => void updateCloseToTray(value)}>
                          <SelectTrigger size="sm" className="w-36">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              <SelectItem value="tray">最小化到托盘（默认）</SelectItem>
                              <SelectItem value="quit">退出应用</SelectItem>
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </SettingRow>
                      <SettingRow title="后台运行" description="V1.0 为单实例应用，不注册常驻后台服务">
                        <Badge variant="outline" className="text-[10px]">
                          单实例
                        </Badge>
                      </SettingRow>
                    </CardContent>
                  </Card>

                  <Card className="gap-1">
                    <CardHeader>
                      <CardTitle className="text-sm">通知与托盘</CardTitle>
                    </CardHeader>
                    <CardContent className="divide-y">
                      <SettingRow title="新邮件系统通知" description="使用 Windows 系统通知，点击跳转到对应会话">
                        <Switch
                          checked={notify}
                          onCheckedChange={(next) =>
                            void updateBooleanSetting('ui.notificationsEnabled', next === true, setNotify)
                          }
                        />
                      </SettingRow>
                      <SettingRow title="通知显示发件人与正文预览" description="关闭后仅显示「收到新邮件」">
                        <Switch
                          checked={preview}
                          onCheckedChange={(next) =>
                            void updateBooleanSetting('ui.notificationPreview', next === true, setPreview)
                          }
                        />
                      </SettingRow>
                      <SettingRow title="勿扰时段" description="时段内不弹出通知，摘要仍会生成">
                        <Switch
                          checked={dnd}
                          onCheckedChange={(next) =>
                            void updateBooleanSetting('ui.dndEnabled', next === true, setDnd)
                          }
                        />
                        <Input
                          type="time"
                          value={dndStart}
                          onChange={(event) =>
                            void updateDndTime('ui.dndStart', event.target.value, dndStart, setDndStart)
                          }
                          className="h-7 w-24 text-xs"
                          disabled={!dnd}
                        />
                        <span className="text-xs text-muted-foreground">至</span>
                        <Input
                          type="time"
                          value={dndEnd}
                          onChange={(event) =>
                            void updateDndTime('ui.dndEnd', event.target.value, dndEnd, setDndEnd)
                          }
                          className="h-7 w-24 text-xs"
                          disabled={!dnd}
                        />
                      </SettingRow>
                      <SettingRow title="托盘未读角标" description="在托盘图标上叠加未读数量（尚未接入）">
                        <Switch checked={false} disabled title="托盘未读角标尚未接入" />
                      </SettingRow>
                      <SettingRow title="通知声音" description="新邮件提示音（尚未接入）">
                        <Select defaultValue="soft" disabled>
                          <SelectTrigger size="sm" className="w-28">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              <SelectItem value="soft">轻柔</SelectItem>
                              <SelectItem value="none">静音</SelectItem>
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </SettingRow>
                      <Alert>
                        <CheckCircle2Icon />
                        <AlertTitle>Windows 系统通知</AlertTitle>
                        <AlertDescription>
                          新邮件通知受上方“新邮件系统通知”和勿扰时段控制；若未收到提醒，请检查 Windows 通知权限与「专注助手」。
                        </AlertDescription>
                      </Alert>
                    </CardContent>
                  </Card>

                  <Card className="gap-1">
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2 text-sm">
                        <PaletteIcon className="size-4 text-primary" />
                        外观与语言
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="divide-y">
                      <SettingRow title="界面主题" description="浅色为默认；深色与跟随系统可用于夜间使用">
                        <Select
                          value={theme}
                          onValueChange={(value) => {
                            if (value === 'light' || value === 'dark' || value === 'system') setTheme(value)
                          }}
                        >
                          <SelectTrigger size="sm" className="w-28">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              <SelectItem value="light">浅色</SelectItem>
                              <SelectItem value="dark">深色</SelectItem>
                              <SelectItem value="system">跟随系统</SelectItem>
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </SettingRow>
                      <SettingRow title="列表密度" description="邮件列表与表格的行高">
                        <Select
                          value={density}
                          onValueChange={(value) => {
                            if (value === 'comfortable' || value === 'compact') setDensity(value)
                          }}
                        >
                          <SelectTrigger size="sm" className="w-24">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              <SelectItem value="comfortable">标准</SelectItem>
                              <SelectItem value="compact">紧凑</SelectItem>
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </SettingRow>
                      <SettingRow title="界面语言" description="V1.0 仅提供简体中文">
                        <Select defaultValue="zh-CN" disabled>
                          <SelectTrigger size="sm" className="w-32">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              <SelectItem value="zh-CN">简体中文</SelectItem>
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </SettingRow>
                    </CardContent>
                  </Card>

                  <Card className="gap-2">
                    <CardHeader>
                      <CardTitle className="text-sm">更新</CardTitle>
                    </CardHeader>
                    <CardContent className="flex flex-wrap items-center gap-3 text-xs">
                      <span className="text-muted-foreground">当前版本 {desktopInfo?.version ?? '—'}</span>
                      <Button variant="outline" size="sm" onClick={() => void checkUpdate()} disabled={updateChecking}>
                        <RefreshCwIcon data-icon="inline-start" />
                        {updateChecking ? '检查中…' : '检查更新'}
                      </Button>
                      <span className="text-muted-foreground">
                        更新来源：GitHub 仓库 CouchJesse/Mail-Agent；检测到新版本后可下载安装包并覆盖安装。
                      </span>
                      {updateResult && (
                        <div className="flex w-full flex-col gap-2 rounded-lg border p-3">
                          {!updateResult.ok ? (
                            <span className="text-destructive">{updateResult.error ?? '检查更新失败'}</span>
                          ) : updateResult.hasUpdate ? (
                            <>
                              <p className="font-medium">
                                发现新版本 v{updateResult.latestVersion}（当前 v{updateResult.currentVersion}，来源：
                                {updateResult.source === 'release' ? 'GitHub Release' : '仓库 main 分支 package.json'}）
                              </p>
                              {updateResult.notes && (
                                <p className="whitespace-pre-wrap text-muted-foreground">{updateResult.notes}</p>
                              )}
                              <div className="flex flex-wrap items-center gap-2">
                                {updateResult.downloadUrl && (
                                  <Button
                                    size="xs"
                                    onClick={() => void downloadUpdate()}
                                    disabled={updateDownloading}
                                  >
                                    <DownloadIcon data-icon="inline-start" />
                                    {updateDownloading ? '下载中…' : '下载更新'}
                                  </Button>
                                )}
                                <Button variant="outline" size="xs" onClick={() => void openReleasePage()}>
                                  <ExternalLinkIcon data-icon="inline-start" />
                                  打开 GitHub 发布页
                                </Button>
                              </div>
                              {downloadedUpdate?.ok && downloadedUpdate.filePath && (
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="break-all text-muted-foreground">
                                    已下载：{downloadedUpdate.filePath}
                                  </span>
                                  <Button variant="outline" size="xs" onClick={() => void openDownloadedUpdate()}>
                                    打开安装包
                                  </Button>
                                </div>
                              )}
                            </>
                          ) : (
                            <p className="text-muted-foreground">
                              当前已是最新版本（检测来源：
                              {updateResult.source === 'release' ? 'GitHub Release' : '仓库 main 分支 package.json'}）。
                            </p>
                          )}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </>
              )}

              {currentSection === 'compose' && (
                <>
                  <Card className="gap-1">
                    <CardHeader>
                      <CardTitle className="text-sm">默认写信设置</CardTitle>
                    </CardHeader>
                    <CardContent className="divide-y">
                      <SettingRow title="默认发件账号" description="新建邮件时默认使用的账号；选择“使用第一个账号”则按账号顺序使用">
                        <Select
                          value={composeDefaultAccountId || '__first__'}
                          onValueChange={(value) =>
                            void updateComposeDefaultAccount(value === '__first__' ? '' : value)
                          }
                        >
                          <SelectTrigger size="sm" className="w-44">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              <SelectItem value="__first__">使用第一个账号</SelectItem>
                              {accounts.map((account) => (
                                <SelectItem key={account.id} value={account.id}>
                                  {account.name} · {account.email}
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </SettingRow>
                      <SettingRow
                        title="默认正文格式"
                        description="新写信会话的初始正文格式；纯文本模式会隐藏格式工具栏，保存草稿与发送时仅使用纯文本"
                      >
                        <Select
                          value={composeDefaultBodyMode}
                          onValueChange={(value) => void updateComposeDefaultBodyMode(value)}
                        >
                          <SelectTrigger size="sm" className="w-28">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              <SelectItem value="html">富文本 HTML</SelectItem>
                              <SelectItem value="plain">纯文本</SelectItem>
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </SettingRow>
                      <SettingRow title="回复与转发时引用原文" description="关闭后回复/转发正文留空，由用户手动输入">
                        <Switch
                          checked={composeQuoteOriginal}
                          onCheckedChange={(next) =>
                            void updateComposeQuoteOriginal(next === true)
                          }
                        />
                      </SettingRow>
                      <SettingRow title="发送成功后" description="发送或保存定时邮件后的页面行为">
                        <Select
                          value={composeAfterSend}
                          onValueChange={(value) => void updateComposeAfterSend(value)}
                        >
                          <SelectTrigger size="sm" className="w-32">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              <SelectItem value="list">返回邮件列表</SelectItem>
                              <SelectItem value="stay">留在写信页</SelectItem>
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </SettingRow>
                      <SettingRow title="附件单封上限" description="超过上限阻止发送；范围 1–25MB，服务端最终上限仍为 25MB">
                        <Input
                          type="number"
                          min={1}
                          max={25}
                          value={composeAttachmentLimitMb}
                          onChange={(event) => {
                            const value = Number(event.target.value)
                            if (Number.isFinite(value) && value >= 1 && value <= 25) {
                              setComposeAttachmentLimitMb(value)
                            }
                          }}
                          onBlur={() => void updateComposeAttachmentLimit(composeAttachmentLimitMb)}
                          className="h-7 w-20 text-xs"
                        />
                        <span className="text-xs text-muted-foreground">MB</span>
                      </SettingRow>
                    </CardContent>
                  </Card>

                  <Card className="gap-3">
                    <CardHeader>
                      <CardTitle className="text-sm">签名管理（{signatures.length}）</CardTitle>
                      <CardDescription className="text-xs">
                        签名内容支持纯文本；在写信页可按发件账号选择签名，保存草稿或发信时追加。
                      </CardDescription>
                      <CardAction>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setSignatureEditingId(null)
                            setSignatureDraft({ name: '', account: '全部账号', scene: '新邮件 / 回复', content: '' })
                            setSignatureOpen(true)
                          }}
                        >
                          <PlusIcon data-icon="inline-start" />
                          新建签名
                        </Button>
                      </CardAction>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-2">
                      {signatures.map((sig, index) => (
                        <div key={sig.id} className="flex items-start gap-3 rounded-lg border p-3">
                          <div className="flex min-w-0 flex-1 flex-col gap-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-medium">{sig.name}</span>
                              {index === 0 && (
                                <Badge variant="secondary" className="text-[10px]">
                                  默认
                                </Badge>
                              )}
                              <span className="text-[11px] text-muted-foreground">
                                {sig.account} · {sig.scene}
                              </span>
                            </div>
                            <p className="whitespace-pre-wrap text-xs text-muted-foreground">
                              {sig.content}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-0.5">
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => {
                                setSignatureEditingId(sig.id)
                                setSignatureDraft({
                                  name: sig.name,
                                  account: sig.account,
                                  scene: sig.scene,
                                  content: sig.content,
                                })
                                setSignatureOpen(true)
                              }}
                            >
                              <PencilIcon data-icon="inline-start" />
                              编辑
                            </Button>
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => {
                                void (async () => {
                                  if (await persistSignatures(signatures.filter((s) => s.id !== sig.id))) {
                                    toast.success('签名已删除')
                                  }
                                })()
                              }}
                            >
                              删除
                            </Button>
                          </div>
                        </div>
                      ))}
                    </CardContent>
                  </Card>

                  <Card className="gap-3">
                    <CardHeader>
                      <CardTitle className="text-sm">模板管理（{templates.length}）</CardTitle>
                      <CardDescription className="text-xs">
                        模板包含名称、分类、适用范围、主题与正文；写信页可搜索并插入。
                      </CardDescription>
                      <CardAction>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setTemplateEditingId(null)
                            setTemplateDraft({ name: '', category: '销售', scope: '全部账号', subject: '', body: '' })
                            setTemplateOpen(true)
                          }}
                        >
                          <PlusIcon data-icon="inline-start" />
                          新建模板
                        </Button>
                      </CardAction>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-2">
                      {templates.map((tpl) => (
                        <div key={tpl.id} className="flex items-center gap-3 rounded-lg border p-3">
                          <FilePenIcon className="size-4 shrink-0 text-muted-foreground" />
                          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-medium">{tpl.name}</span>
                              <Badge variant="secondary" className="text-[10px]">
                                {tpl.category}
                              </Badge>
                              <Badge variant="outline" className="text-[10px]">
                                {tpl.scope}
                              </Badge>
                            </div>
                            <span className="text-xs text-muted-foreground">主题：{tpl.subject}</span>
                          </div>
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => {
                              setTemplateEditingId(tpl.id)
                              setTemplateDraft({
                                name: tpl.name,
                                category: tpl.category,
                                scope: tpl.scope,
                                subject: tpl.subject,
                                body: tpl.body,
                              })
                              setTemplateOpen(true)
                            }}
                          >
                            编辑
                          </Button>
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => {
                              void (async () => {
                                if (await persistTemplates(templates.filter((t) => t.id !== tpl.id))) {
                                  toast.success('模板已删除')
                                }
                              })()
                            }}
                          >
                            删除
                          </Button>
                        </div>
                      ))}
                    </CardContent>
                  </Card>
                </>
              )}

              {currentSection === 'contacts-calendar' && (
                <>
                  <Card className="gap-1">
                    <CardHeader>
                      <CardTitle className="text-sm">联系人</CardTitle>
                      <CardAction>
                        <Button
                          size="sm"
                          disabled={!autoCollect || contactScanning || isMockEnabled}
                          title={
                            isMockEnabled
                              ? '演示模式不扫描真实邮件'
                              : autoCollect
                                ? '按当前“最近 90 天”设置扫描邮件并收集陌生联系人'
                                : '请先开启自动收集'
                          }
                          onClick={() => void scanContactsFromMail()}
                        >
                          {contactScanning ? '扫描中…' : '扫描历史邮件'}
                        </Button>
                      </CardAction>
                    </CardHeader>
                    <CardContent className="divide-y">
                      <SettingRow
                        title="自动收集陌生联系人"
                        description="仅保存在本机；新收到或新发送邮件中的陌生地址会加入「陌生联系人」分组，历史邮件可手动扫描"
                      >
                        <Switch
                          checked={autoCollect}
                          onCheckedChange={(next) =>
                            void updateBooleanSetting(
                              CONTACT_AUTO_COLLECT_SETTING_KEY,
                              next === true,
                              setAutoCollect,
                            )
                          }
                        />
                      </SettingRow>
                      <SettingRow
                        title="仅收集最近 90 天有往来的地址"
                        description="自动收集与历史扫描都只处理最近 90 天有往来的地址；关闭后处理全部邮件"
                      >
                        <Switch
                          checked={collect90}
                          onCheckedChange={(next) =>
                            void updateBooleanSetting(
                              CONTACT_COLLECT_LAST_90_DAYS_SETTING_KEY,
                              next === true,
                              setCollect90,
                            )
                          }
                          disabled={!autoCollect}
                        />
                      </SettingRow>
                      <SettingRow title="不自动收集 noreply / no-reply 地址" description="系统通知类地址自动排除">
                        <Switch
                          checked={ignoreNoreply}
                          onCheckedChange={(next) =>
                            void updateBooleanSetting(
                              CONTACT_IGNORE_NOREPLY_SETTING_KEY,
                              next === true,
                              setIgnoreNoreply,
                            )
                          }
                          disabled={!autoCollect}
                        />
                      </SettingRow>
                    </CardContent>
                  </Card>

                  <Card className="gap-3">
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2 text-sm">
                        <CalendarDaysIcon className="size-4 text-primary" />
                        日历与 CardDAV
                      </CardTitle>
                      <CardDescription className="text-xs">
                        CalDAV / CardDAV 同步与冲突策略尚未接入；默认日历与提醒时间用于新建日程，编辑已有日程保持原值。
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-4">
                      <FieldGroup className="gap-3">
                        <div className="grid gap-3 sm:grid-cols-2">
                          <Field>
                            <FieldLabel>双向同步冲突策略</FieldLabel>
                            <Select defaultValue="keep-both" disabled>
                              <SelectTrigger className="w-full">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectGroup>
                                  <SelectItem value="keep-both">保留两者（默认）</SelectItem>
                                  <SelectItem value="local">以客户端修改为准</SelectItem>
                                  <SelectItem value="server">以服务端为准</SelectItem>
                                </SelectGroup>
                              </SelectContent>
                            </Select>
                            <FieldDescription>同步在同一集合内是事务性的。</FieldDescription>
                          </Field>
                          <Field>
                            <FieldLabel>默认日历</FieldLabel>
                            <Select
                              value={resolveDefaultCalendarId(defaultCalendarId, calendarOptions)}
                              onValueChange={(value) => void updateDefaultCalendar(value)}
                              disabled={calendarOptions.length === 0 || isMockEnabled}
                            >
                              <SelectTrigger className="w-full">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectGroup>
                                  {calendarOptions.map((calendar) => (
                                    <SelectItem key={calendar.id} value={calendar.id}>
                                      {calendar.name}
                                    </SelectItem>
                                  ))}
                                </SelectGroup>
                              </SelectContent>
                            </Select>
                            <FieldDescription>保存后，新建日程默认归入该日历。</FieldDescription>
                          </Field>
                          <Field>
                            <FieldLabel>默认提醒时间</FieldLabel>
                            <Select
                              value={defaultReminderValue}
                              onValueChange={(value) => void updateDefaultReminder(value)}
                            >
                              <SelectTrigger className="w-full">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectGroup>
                                  {REMINDER_OPTIONS.map((option) => (
                                    <SelectItem key={option.value} value={option.value}>
                                      {option.label}
                                    </SelectItem>
                                  ))}
                                </SelectGroup>
                              </SelectContent>
                            </Select>
                            <FieldDescription>仅影响新建日程，编辑已有日程时保留原提醒设置。</FieldDescription>
                          </Field>
                        </div>
                        <div className="flex flex-col gap-2 rounded-lg border p-3">
                          <p className="text-xs font-medium">会议邀请处理</p>
                          <label className="flex items-center gap-2 text-xs">
                            <Checkbox disabled />
                            收到 ICS 会议邀请时自动添加到日历（默认关闭，由用户在邮件中手动「加入日历」）
                          </label>
                          <label className="flex items-center gap-2 text-xs text-muted-foreground">
                            <Checkbox disabled />
                            自动回复会议邀请（V1.0 不提供，避免未经确认发送邮件）
                          </label>
                          <p className="text-[11px] text-muted-foreground">
                            无法解析的 ICS 仍按原文展示并支持手动加入；会议取消或更新时关联原日历事件。
                          </p>
                        </div>
                      </FieldGroup>
                      <div className="flex items-center gap-2">
                        <Button variant="outline" size="sm" asChild>
                          <Link to="/contacts?dialog=import">打开通讯录导入</Link>
                        </Button>
                        <Button variant="ghost" size="sm" asChild>
                          <Link to="/calendar">打开日历与待办</Link>
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                </>
              )}

              {currentSection === 'ai' && <AiSettingsPanel />}

              {currentSection === 'privacy' && (
                <>
                  <Card className="gap-3">
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2 text-sm">
                        <ShieldCheckIcon className="size-4 text-primary" />
                        AI 内容隐私与脱敏
                      </CardTitle>
                      <CardDescription className="text-xs">
                        发送给模型的邮件正文与摘要默认脱敏；映射表仅在本次请求内存中存在，不落盘、不写日志。
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-3">
                      {aiSettings && (
                        <p className="text-xs text-muted-foreground">
                          {isAiPrivacyAccepted(aiSettings)
                            ? `已确认隐私说明版本 ${aiSettings.privacyNoticeVersion}（${new Date(aiSettings.privacyAcceptedAt as number).toLocaleString()}）`
                            : '尚未确认隐私说明：首次保存 AI 配置前需阅读并确认'}
                        </p>
                      )}
                      <div className="divide-y">
                        <SettingRow
                          title="发送前脱敏手机号 / 身份证 / 银行卡 / 邮箱"
                          description="仅替换发送内容中的敏感串，本地邮件保持原样；模型返回后在本地还原"
                        >
                          <Switch checked={redaction} onCheckedChange={(v) => void toggleRedaction(v)} />
                        </SettingRow>
                        <SettingRow
                          title="分析附件内容（可提取文本）"
                          description="TXT / PDF / DOCX / XLSX 等提取文本后可被摘要、搜索与问答引用"
                        >
                          <Switch
                            checked={attachmentAnalysis}
                            onCheckedChange={(v) => void toggleAttachmentAnalysis(v)}
                          />
                        </SettingRow>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button variant="outline" size="sm" onClick={() => setPrivacyOpen(true)}>
                          <ExternalLinkIcon data-icon="inline-start" />
                          查看隐私说明
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={clearBusy || isMockEnabled || !hasDesktopBridge()}
                          onClick={() => openClearDialog('cache')}
                        >
                          清理附件提取缓存
                        </Button>
                        <Button variant="ghost" size="sm" asChild>
                          <Link to="/settings/ai">前往 AI 服务与任务路由</Link>
                        </Button>
                      </div>
                    </CardContent>
                  </Card>

                  <Card className="gap-3">
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2 text-sm">
                        <KeyRoundIcon className="size-4 text-primary" />
                        凭据与安全
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-3">
                      <Alert>
                        <CheckCircle2Icon />
                        <AlertTitle>凭据加密存储正常</AlertTitle>
                        <AlertDescription>
                          邮箱密码、OAuth 令牌与 API Key 仅存储在 Windows 凭据（DPAPI）中，数据库只保存引用标识；页面仅显示后四位且不可查看明文。
                        </AlertDescription>
                      </Alert>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          className="text-destructive"
                          disabled={clearBusy || isMockEnabled || !hasDesktopBridge()}
                          onClick={() => openClearDialog('credentials')}
                        >
                          <Trash2Icon data-icon="inline-start" />
                          清除全部凭据
                        </Button>
                        <span className="text-[11px] text-muted-foreground">
                          将删除本机保存的邮箱密码、OAuth 令牌与 AI API Key；账号与 AI 配置保留，但需要重新填写凭据或授权。
                        </span>
                      </div>
                      <Separator />
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        本地数据访问由 Windows 账户权限与磁盘权限控制，不另设应用级加密口令；建议为系统账户设置强密码并启用 BitLocker 磁盘加密。
                      </p>
                    </CardContent>
                  </Card>

                  <Card className="gap-3">
                    <CardHeader>
                      <CardTitle className="text-sm">日志与诊断</CardTitle>
                      <CardDescription className="text-xs">
                        同步与回写日志按天写入 %APPDATA%\MailAgent\logs 并自动保留 7 天；可打开日志目录、导出脱敏诊断包或清除日志文件。
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-3">
                      <div className="divide-y">
                        <SettingRow title="日志保留时长" description="当前固定保留 7 天，跨天写入时自动清理过期日志">
                          <Select defaultValue="7" disabled>
                            <SelectTrigger size="sm" className="w-24">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectGroup>
                                <SelectItem value="7">7 天</SelectItem>
                                <SelectItem value="30">30 天</SelectItem>
                                <SelectItem value="90">90 天</SelectItem>
                              </SelectGroup>
                            </SelectContent>
                          </Select>
                        </SettingRow>
                        <SettingRow title="日志内容" description="账号与消息标识、同步/回写错误摘要；不写入邮件正文、密码、令牌或 API Key">
                          <Badge variant="outline" className="text-[10px]">
                            已启用
                          </Badge>
                        </SettingRow>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={diagnosticsBusy !== null || isMockEnabled || !hasDesktopBridge()}
                          onClick={() => void openLogDirectoryNow()}
                        >
                          <FolderOpenIcon data-icon="inline-start" />
                          {diagnosticsBusy === 'open' ? '打开中…' : '打开日志目录'}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={diagnosticsBusy !== null || isMockEnabled || !hasDesktopBridge()}
                          onClick={() => void exportDiagnosticsNow()}
                        >
                          <DownloadIcon data-icon="inline-start" />
                          {diagnosticsBusy === 'export' ? '导出中…' : '导出诊断包'}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={clearBusy || diagnosticsBusy !== null || isMockEnabled || !hasDesktopBridge()}
                          onClick={() => openClearDialog('logs')}
                        >
                          清除日志
                        </Button>
                      </div>
                      <Alert>
                        <TriangleAlertIcon />
                        <AlertTitle>诊断包经过脱敏，但仍含排查信息</AlertTitle>
                        <AlertDescription>
                          诊断包含应用/数据库版本与计数、AI 用量聚合、附件/索引规模和脱敏日志，不包含邮件正文、主题、附件原文、账号密码、OAuth 令牌、API Key 或完整邮箱地址。诊断包未加密，请仅在可信渠道分享并手动删除已导出的文件。
                        </AlertDescription>
                      </Alert>
                    </CardContent>
                  </Card>
                </>
              )}

              {currentSection === 'feedback' && <FeedbackPanel />}

              {currentSection === 'data' && (
                <>
                  <div className="grid gap-3 sm:grid-cols-3">
                    {[
                      {
                        label: '本地数据库',
                        value: storageStats ? formatBytes(storageStats.mailDbBytes) : '统计中…',
                        desc: '邮件信封、正文、标签、摘要',
                        pct: storagePct(storageStats, 'mailDbBytes'),
                        icon: DatabaseIcon,
                      },
                      {
                        label: '附件缓存',
                        value: storageStats ? formatBytes(storageStats.attachmentsBytes) : '统计中…',
                        desc: '已落盘的原始附件',
                        pct: storagePct(storageStats, 'attachmentsBytes'),
                        icon: HardDriveIcon,
                      },
                      {
                        label: '全文索引',
                        value: storageStats ? formatBytes(storageStats.indexBytes) : '统计中…',
                        desc: storageStats
                          ? `${storageStats.indexedCount.toLocaleString('zh-CN')} / ${storageStats.messageCount.toLocaleString('zh-CN')} 封已建索引`
                          : '正在统计索引覆盖',
                        pct: storagePct(storageStats, 'indexBytes'),
                        icon: LayoutGridIcon,
                      },
                    ].map((item) => (
                      <Card key={item.label} size="sm" className="gap-2">
                        <CardHeader>
                          <CardTitle className="flex items-center gap-2 text-xs text-muted-foreground">
                            <item.icon className="size-3.5" />
                            {item.label}
                          </CardTitle>
                          <CardDescription className="text-xl font-semibold text-foreground">
                            {item.value}
                          </CardDescription>
                        </CardHeader>
                        <CardContent className="flex flex-col gap-1.5">
                          <Progress value={item.pct} className="h-1.5" />
                          <span className="text-[11px] text-muted-foreground">{item.desc}</span>
                        </CardContent>
                      </Card>
                    ))}
                  </div>

                  <Card className="gap-3">
                    <CardHeader>
                      <CardTitle className="text-sm">备份与恢复</CardTitle>
                      <CardDescription className="text-xs">
                        将邮件数据库、规则、模板、签名、联系人、日历、待办与草稿暂存附件打包为单个 ZIP。备份不包含账号密码、OAuth 令牌或 API Key。
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-4">
                      <Alert variant="destructive">
                        <TriangleAlertIcon />
                        <AlertTitle>备份文件包含个人邮件数据</AlertTitle>
                        <AlertDescription>
                          备份未加密，请妥善保管。恢复会覆盖当前本地数据并在重启应用后生效；恢复后账号凭据与 AI API Key 需要重新填写或重新授权。
                        </AlertDescription>
                      </Alert>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          size="sm"
                          disabled={backupBusy || restoreBusy || isMockEnabled || !hasDesktopBridge()}
                          onClick={() => void createBackupNow()}
                        >
                          <DownloadIcon data-icon="inline-start" />
                          {backupBusy ? '备份处理中…' : '立即备份'}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={backupBusy || restoreBusy || isMockEnabled || !hasDesktopBridge()}
                          onClick={() => void inspectBackupForRestore()}
                        >
                          <UploadIcon data-icon="inline-start" />
                          {backupBusy ? '读取备份中…' : '从备份恢复'}
                        </Button>
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        备份包含邮件正文、联系人、日历与附件文本缓存，不包含登录凭据。恢复前请确认当前数据已另行备份；恢复包校验通过后会自动重启应用。
                      </p>
                    </CardContent>
                  </Card>

                  <Card className="gap-3">
                    <CardHeader>
                      <CardTitle className="text-sm">导入与导出</CardTitle>
                      <CardDescription className="text-xs">
                        邮件导出与 AI 对话导出尚未提供（开发中）；迁移向导中的 EML / MBOX 导入能力仍在开发中。
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-wrap items-center gap-2">
                      <Button variant="outline" size="sm" asChild>
                        <Link to="/migration">
                          <UploadIcon data-icon="inline-start" />
                          打开迁移向导
                        </Link>
                      </Button>
                      <Button variant="outline" size="sm" disabled>
                        导出为 MBOX（开发中）
                      </Button>
                      <Button variant="outline" size="sm" disabled>
                        导出为 EML 文件夹（开发中）
                      </Button>
                      <Button variant="outline" size="sm" disabled>
                        导出 AI 对话 Markdown（开发中）
                      </Button>
                    </CardContent>
                  </Card>

                  <Card className="gap-3 border-destructive/40">
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2 text-sm text-destructive">
                        <TriangleAlertIcon className="size-4" />
                        数据清除
                      </CardTitle>
                      <CardDescription className="text-xs">
                        清理附件提取缓存，或清除全部本地数据与凭据。全部数据清除不可恢复，操作前请先创建备份。
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={clearBusy || isMockEnabled || !hasDesktopBridge()}
                        onClick={() => openClearDialog('cache')}
                      >
                        清理附件缓存
                      </Button>
                      <Button
                        variant="destructive"
                        size="sm"
                        disabled={clearBusy || isMockEnabled || !hasDesktopBridge()}
                        onClick={() => openClearDialog('all')}
                      >
                        <Trash2Icon data-icon="inline-start" />
                        清除全部本地数据与凭据
                      </Button>
                    </CardContent>
                  </Card>

                  <AccountDataManager />
                </>
              )}

              {currentSection === 'about' && (
                <>
                  <Card className="gap-4">
                    <CardContent className="flex flex-col items-center gap-3 py-6 text-center">
                      <div className="flex size-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground">
                        <MailIcon className="size-7" />
                      </div>
                      <div>
                        <p className="text-lg font-semibold">Mail Agent</p>
                        <p className="text-xs text-muted-foreground">
                          版本 {desktopInfo?.version ?? '—'} · 实测专用版 · 本地优先的桌面邮件与 AI 助手
                        </p>
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          {desktopInfo
                            ? `桌面端运行环境：Electron ${desktopInfo.electron} · ${platformLabel(desktopInfo.platform)} · 单机本地模式`
                            : '未在 Electron 桌面壳中运行（浏览器预览模式）'}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <Button size="sm" onClick={() => void checkUpdate()} disabled={updateChecking}>
                          <RefreshCwIcon data-icon="inline-start" />
                          {updateChecking ? '检查中…' : '检查更新'}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => navigate('/settings/feedback')}
                        >
                          <MessageSquareIcon data-icon="inline-start" />
                          提交反馈
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={diagnosticsBusy !== null || isMockEnabled || !hasDesktopBridge()}
                          onClick={() => void openLogDirectoryNow()}
                        >
                          <FolderOpenIcon data-icon="inline-start" />
                          {diagnosticsBusy === 'open' ? '打开中…' : '打开日志目录'}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={diagnosticsBusy !== null || isMockEnabled || !hasDesktopBridge()}
                          onClick={() => void exportDiagnosticsNow()}
                        >
                          <DownloadIcon data-icon="inline-start" />
                          {diagnosticsBusy === 'export' ? '导出中…' : '导出诊断包'}
                        </Button>
                      </div>
                      {updateResult?.ok && updateResult.hasUpdate && (
                        <p className="text-xs text-primary">
                          发现新版本 v{updateResult.latestVersion}，请前往「设置 → 通用」下载更新包。
                        </p>
                      )}
                    </CardContent>
                  </Card>

                  <Card className="gap-3">
                    <CardHeader>
                      <CardTitle className="text-sm">隐私与更新说明</CardTitle>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-3 text-xs text-muted-foreground">
                      <div className="flex items-start gap-2">
                        <ShieldCheckIcon className="mt-0.5 size-4 shrink-0 text-primary" />
                        <p>
                          不接入遥测与崩溃上报，不自动上传日志。邮件与附件保存在本机，仅在你主动调用 AI 时向所配置的模型服务方发送完成任务所需的内容，并默认脱敏。
                        </p>
                      </div>
                      <div className="flex items-start gap-2">
                        <RotateCcwIcon className="mt-0.5 size-4 shrink-0 text-primary" />
                        <p>更新检测通过 GitHub 仓库 CouchJesse/Mail-Agent 完成版本校验，检测到新版本后可下载安装包覆盖安装；安装包暂未使用代码签名，Windows 可能提示未知发布者。</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <Button variant="outline" size="sm" onClick={() => setPrivacyOpen(true)}>
                          查看数据与隐私说明
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void restoreDefaultUiAndNotificationSettings()}
                        >
                          恢复默认设置
                        </Button>
                      </div>
                    </CardContent>
                  </Card>

                  <Card className="gap-2">
                    <CardHeader>
                      <CardTitle className="text-sm">开源许可与存储位置</CardTitle>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-2 text-xs text-muted-foreground">
                      <p>Mail Agent {desktopInfo?.version ?? '—'} 采用 MIT 许可；第三方生产依赖的许可证清单随安装包提供。</p>
                      <p className="font-mono">本地数据目录：%APPDATA%\MailAgent\</p>
                      <p>邮件数据库除凭据外为明文存储，依赖 Windows 账户与磁盘保护。</p>
                      <p>同步与回写日志按天保存并自动保留 7 天；诊断包导出与手动清理可在「隐私与安全 → 日志与诊断」或「关于」中执行。</p>
                      <Button
                        variant="outline"
                        size="sm"
                        className="w-fit"
                        onClick={() => void openThirdPartyNotices()}
                      >
                        <ExternalLinkIcon data-icon="inline-start" />
                        查看第三方许可
                      </Button>
                    </CardContent>
                  </Card>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      <AddAccountDialog open={addOpen} onOpenChange={setAddOpen} />
      <AiPrivacyDialog
        open={privacyOpen}
        onOpenChange={setPrivacyOpen}
        alreadyAccepted={Boolean(aiSettings && isAiPrivacyAccepted(aiSettings))}
        onAccepted={() => {
          void invoke('ai:settings:get')
            .then((res) => {
              if (res.ok) {
                setAiSettings(res.settings)
                setRedaction(res.settings.redactionEnabled)
                setAttachmentAnalysis(res.settings.attachmentAnalysis)
              }
            })
            .catch(() => undefined)
        }}
      />
      <Dialog open={redactionOffConfirmOpen} onOpenChange={setRedactionOffConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>关闭本地脱敏？</DialogTitle>
            <DialogDescription>
              关闭后，邮件原文、摘要、附件可提取文本与搜索查询将不做脱敏直接发送给你配置的模型服务方，本地邮件不会被修改。请确认你了解该风险。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRedactionOffConfirmOpen(false)}>
              保持开启
            </Button>
            <Button variant="destructive" onClick={() => void confirmRedactionOff()}>
              确认关闭脱敏
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={removeTarget !== null}
        onOpenChange={(v) => {
          if (!v) {
            setRemoveTarget(null)
            setRemoveConfirmEmail('')
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>移除账号「{removeTarget?.name ?? ''}」</DialogTitle>
            <DialogDescription>
              删除后该账号的邮件、文件夹、会话与本地凭据将被清理，操作不可恢复；默认账号不允许删除。
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between rounded-lg border p-3">
              <div className="flex flex-col">
                <span className="text-xs font-medium">同时删除本地邮件与缓存</span>
                <span className="text-[11px] text-muted-foreground">
                  {removePurgeData ? '将清理该账号的全部本地邮件、会话、文件夹与待同步操作' : '仅移除账号与凭据，本地邮件保留为离线数据'}
                </span>
              </div>
              <Switch checked={removePurgeData} onCheckedChange={setRemovePurgeData} />
            </div>
            <Field>
              <FieldLabel htmlFor="remove-confirm-email">输入账号邮箱以确认删除</FieldLabel>
              <Input
                id="remove-confirm-email"
                value={removeConfirmEmail}
                placeholder={removeTarget?.email ?? ''}
                onChange={(event) => setRemoveConfirmEmail(event.target.value)}
              />
            </Field>
            <Alert>
              <TriangleAlertIcon />
              <AlertTitle>二次确认</AlertTitle>
              <AlertDescription>
                请输入完整邮箱地址后确认；服务端会再次校验默认账号与邮箱一致性，误删操作会被拒绝并记录审计日志。
              </AlertDescription>
            </Alert>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoveTarget(null)}>
              取消
            </Button>
            <Button
              variant="destructive"
              disabled={
                removeBusy ||
                !removeTarget ||
                removeConfirmEmail.trim().toLowerCase() !== removeTarget.email.toLowerCase()
              }
              onClick={() => void confirmRemoveAccount()}
            >
              {removeBusy ? '正在移除…' : '确认移除'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={batchRemoveOpen} onOpenChange={setBatchRemoveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>批量移除 {selectedAccountIds.length} 个账号</DialogTitle>
            <DialogDescription>
              将依次移除下方账号；默认账号会被拒绝并保留，其余账号删除后本地数据与凭据一并清理。
            </DialogDescription>
          </DialogHeader>
          <div className="app-scroll max-h-40 overflow-y-auto rounded-lg border p-2 text-xs">
            {accounts
              .filter((account) => selectedAccountIds.includes(account.id))
              .map((account) => (
                <div key={account.id} className="flex items-center justify-between px-1 py-1">
                  <span className="truncate">{account.email}</span>
                  <span className="text-muted-foreground">{account.name}</span>
                </div>
              ))}
          </div>
          <div className="flex items-center justify-between rounded-lg border p-3">
            <span className="text-xs">同时删除这些账号的本地邮件与缓存</span>
            <Switch checked={batchPurgeData} onCheckedChange={setBatchPurgeData} />
          </div>
          <Alert>
            <TriangleAlertIcon />
            <AlertTitle>操作不可恢复</AlertTitle>
            <AlertDescription>删除结果与失败原因会逐条写入审计日志，可在「数据管理 → 审计日志」查看。</AlertDescription>
          </Alert>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBatchRemoveOpen(false)}>
              取消
            </Button>
            <Button variant="destructive" disabled={batchBusy || selectedAccountIds.length === 0} onClick={() => void confirmBatchRemove()}>
              {batchBusy ? '正在移除…' : `确认移除 ${selectedAccountIds.length} 个账号`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Sheet open={editAccountOpen} onOpenChange={setEditAccountOpen}>
        <SheetContent className="sm:max-w-md">
          <SheetHeader>
            <SheetTitle>编辑账号 · {editAccount?.email}</SheetTitle>
            <SheetDescription>
              修改显示名称、协议与同步范围；凭据仅在需要时替换。
            </SheetDescription>
          </SheetHeader>
          <div className="app-scroll flex-1 overflow-y-auto px-4">
            <FieldGroup className="gap-3">
              <Field>
                <FieldLabel htmlFor="acc-edit-name">显示名称</FieldLabel>
                <Input
                  id="acc-edit-name"
                  value={accountName}
                  onChange={(e) => setAccountName(e.target.value)}
                />
              </Field>
              <FieldDescription>
                当前仅支持修改显示名称并保存。协议、服务器、端口、POP3 保留策略与凭据请通过重新添加账号或账号数据管理处理；同步范围与自动收信间隔尚未提供逐账号配置。
              </FieldDescription>
            </FieldGroup>
          </div>
          <SheetFooter>
            <Button variant="outline" onClick={() => setEditAccountOpen(false)}>
              取消
            </Button>
            <Button
              onClick={async () => {
                if (!editAccountId) return
                const displayName = accountName.trim()
                try {
                  const res = await invoke('accounts:update', {
                    accountId: editAccountId,
                    patch: { displayName: displayName || null },
                  })
                  if (!res.ok) {
                    toast.error(res.message ?? '账号设置保存失败')
                    return
                  }
                  setEditAccountOpen(false)
                  await useMailStore.getState().loadMailbox()
                  toast.success('账号显示名称已保存')
                } catch {
                  toast.error('无法连接本地服务，账号设置未保存')
                }
              }}
            >
              保存设置
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <Dialog open={signatureOpen} onOpenChange={setSignatureOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{signatureEditingId ? '编辑签名' : '新建签名'}</DialogTitle>
            <DialogDescription>
              可设置名称、适用账号、默认场景与纯文本内容；保存草稿或发信时追加所选签名。
            </DialogDescription>
          </DialogHeader>
          <FieldGroup className="gap-3">
            <Field>
              <FieldLabel htmlFor="sig-name">签名名称</FieldLabel>
              <Input
                id="sig-name"
                value={signatureDraft.name}
                onChange={(e) => setSignatureDraft((p) => ({ ...p, name: e.target.value }))}
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field>
                <FieldLabel>适用账号</FieldLabel>
                <Select
                  value={signatureDraft.account}
                  onValueChange={(v) => setSignatureDraft((p) => ({ ...p, account: v }))}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {signatureAccountOptions.map((name) => (
                        <SelectItem key={name} value={name}>
                          {name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel>默认场景</FieldLabel>
                <Select
                  value={signatureDraft.scene}
                  onValueChange={(v) => setSignatureDraft((p) => ({ ...p, scene: v }))}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="新邮件 / 回复">新邮件 / 回复</SelectItem>
                      <SelectItem value="回复 / 转发">回复 / 转发</SelectItem>
                      <SelectItem value="仅新邮件">仅新邮件</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <Field>
              <FieldLabel htmlFor="sig-content">签名内容</FieldLabel>
              <Textarea
                id="sig-content"
                value={signatureDraft.content}
                onChange={(e) => setSignatureDraft((p) => ({ ...p, content: e.target.value }))}
                rows={4}
              />
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSignatureOpen(false)}>
              取消
            </Button>
            <Button
              onClick={() => {
                void (async () => {
                  if (!signatureDraft.name.trim()) {
                    toast.error('请填写签名名称')
                    return
                  }
                  const record: MailSignature = {
                    id: signatureEditingId ?? `sg-${Date.now()}`,
                    name: signatureDraft.name.trim(),
                    account: signatureDraft.account,
                    scene: signatureDraft.scene,
                    content: signatureDraft.content,
                  }
                  const next = signatureEditingId
                    ? signatures.map((item) => (item.id === signatureEditingId ? record : item))
                    : [...signatures, record]
                  if (await persistSignatures(next)) {
                    setSignatureOpen(false)
                    toast.success('签名已保存')
                  }
                })()
              }}
            >
              保存签名
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={templateOpen} onOpenChange={setTemplateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{templateEditingId ? '编辑模板' : '新建模板'}</DialogTitle>
            <DialogDescription>
              模板包含名称、分类、适用范围、主题与正文；在写信页可搜索并插入。编辑不会改变模板 ID。
            </DialogDescription>
          </DialogHeader>
          <FieldGroup className="gap-3">
            <Field>
              <FieldLabel htmlFor="tpl-name">模板名称</FieldLabel>
              <Input
                id="tpl-name"
                value={templateDraft.name}
                onChange={(e) => setTemplateDraft((p) => ({ ...p, name: e.target.value }))}
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field>
                <FieldLabel>分类</FieldLabel>
                <Select
                  value={templateDraft.category}
                  onValueChange={(v) => setTemplateDraft((p) => ({ ...p, category: v }))}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="销售">销售</SelectItem>
                      <SelectItem value="客户">客户</SelectItem>
                      <SelectItem value="内部">内部</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel>适用范围</FieldLabel>
                <Select
                  value={templateDraft.scope}
                  onValueChange={(v) => setTemplateDraft((p) => ({ ...p, scope: v }))}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {templateScopeOptions.map((name) => (
                        <SelectItem key={name} value={name}>
                          {name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <Field>
              <FieldLabel htmlFor="tpl-subject">主题</FieldLabel>
              <Input
                id="tpl-subject"
                value={templateDraft.subject}
                onChange={(e) => setTemplateDraft((p) => ({ ...p, subject: e.target.value }))}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="tpl-body">正文</FieldLabel>
              <Textarea
                id="tpl-body"
                value={templateDraft.body}
                onChange={(e) => setTemplateDraft((p) => ({ ...p, body: e.target.value }))}
                rows={5}
              />
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTemplateOpen(false)}>
              取消
            </Button>
            <Button
              onClick={() => {
                void (async () => {
                  if (!templateDraft.name.trim()) {
                    toast.error('请填写模板名称')
                    return
                  }
                  const record: MailTemplate = {
                    id: templateEditingId ?? `tpl-${Date.now()}`,
                    ...templateDraft,
                    name: templateDraft.name.trim(),
                  }
                  if (await persistTemplates(upsertTemplate(templates, record))) {
                    setTemplateOpen(false)
                    setTemplateEditingId(null)
                    toast.success(templateEditingId ? '模板已更新' : '模板已保存')
                  }
                })()
              }}
            >
              保存模板
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={thirdPartyOpen} onOpenChange={setThirdPartyOpen}>
        <DialogContent className="max-h-[86vh] sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>第三方组件许可</DialogTitle>
            <DialogDescription>
              当前版本随包提供的生产依赖许可证清单；完整内容来自应用资源 THIRD_PARTY_NOTICES.md。
            </DialogDescription>
          </DialogHeader>
          <div className="app-scroll max-h-[60vh] overflow-y-auto rounded-lg border bg-muted/20 p-3">
            {thirdPartyLoading ? (
              <p className="text-xs text-muted-foreground">正在读取许可清单…</p>
            ) : thirdPartyError ? (
              <p className="text-xs text-destructive">{thirdPartyError}</p>
            ) : (
              <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed">
                {thirdPartyContent}
              </pre>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setThirdPartyOpen(false)}>
              关闭
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={restoreInspect !== null}
        onOpenChange={(open) => {
          if (!open && !restoreBusy) setRestoreInspect(null)
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>确认从备份恢复</DialogTitle>
            <DialogDescription>
              请核对备份包内容。确认后将先完整校验恢复包，再重启应用替换当前本地数据。
            </DialogDescription>
          </DialogHeader>
          {restoreInspect && (
            <div className="flex flex-col gap-3 text-sm">
              <div className="grid gap-1.5 rounded-lg border bg-muted/20 p-3 text-xs">
                <div className="flex justify-between gap-3">
                  <span className="text-muted-foreground">备份文件</span>
                  <span className="text-right font-medium break-all">{restoreInspect.fileName}</span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-muted-foreground">创建时间</span>
                  <span>{new Date(restoreInspect.summary.createdAt).toLocaleString('zh-CN')}</span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-muted-foreground">应用 / 数据版本</span>
                  <span>
                    {restoreInspect.summary.appVersion} / schema {restoreInspect.summary.schemaVersion}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-muted-foreground">内容规模</span>
                  <span>
                    {restoreInspect.summary.counts.accounts} 个账号 · {restoreInspect.summary.counts.messages} 封邮件 ·{' '}
                    {restoreInspect.summary.counts.stagedAttachments} 个草稿附件
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-muted-foreground">备份体积</span>
                  <span>{formatBytes(restoreInspect.summary.totalBytes)}</span>
                </div>
              </div>
              <Alert variant="destructive">
                <TriangleAlertIcon />
                <AlertTitle>将覆盖当前全部本地数据</AlertTitle>
                <AlertDescription>
                  恢复会替换当前数据库与草稿暂存附件，并清除当前本地凭据。账号密码、OAuth 令牌和 AI API Key
                  不包含在备份中，恢复后需要重新填写或授权；应用会自动重启。
                </AlertDescription>
              </Alert>
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={restoreBusy}
              onClick={() => setRestoreInspect(null)}
            >
              取消
            </Button>
            <Button
              variant="destructive"
              disabled={restoreBusy}
              onClick={() => void confirmRestoreFromBackup()}
            >
              {restoreBusy ? '验证恢复包…' : '确认恢复并重启'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={clearDialog !== null}
        onOpenChange={(open) => {
          if (!open) closeClearDialog()
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {clearDialog === 'cache'
                ? '清理附件提取缓存'
                : clearDialog === 'credentials'
                  ? '清除全部凭据'
                  : clearDialog === 'logs'
                    ? '清除同步日志'
                    : '清除全部本地数据与凭据'}
            </DialogTitle>
            <DialogDescription>
              {clearDialog === 'cache'
                ? '将清除已提取的附件文本及对应全文索引；邮件正文、原始附件、草稿附件与账号凭据保持不变。'
                : clearDialog === 'credentials'
                  ? '将删除本机保存的全部凭据，但保留邮件、联系人、日历、设置与 AI 配置。'
                  : clearDialog === 'logs'
                    ? '将删除日志目录中的同步日志文件；不影响邮件、账号、设置或已导出的诊断包。'
                    : '将删除本机全部应用数据与凭据，并在重启应用后回到首次启动引导。'}
            </DialogDescription>
          </DialogHeader>
          {clearDialog === 'cache' && (
            <p className="text-sm text-muted-foreground">
              需要时重新下载或预览附件会再次解析文本；当前已提取的附件文本需要重新生成。
            </p>
          )}
          {clearDialog === 'credentials' && (
            <Alert>
              <TriangleAlertIcon />
              <AlertTitle>账号需要重新登录</AlertTitle>
              <AlertDescription>
                将删除邮箱密码、OAuth 令牌和 AI API Key。账号与 AI 服务配置仍保留，但会显示为离线或未验证状态，需重新填写密码、重新授权或输入 API Key。
              </AlertDescription>
            </Alert>
          )}
          {clearDialog === 'logs' && (
            <div className="flex flex-col gap-2 text-sm text-muted-foreground">
              <p>日志文件位于 %APPDATA%\MailAgent\logs，仅删除该目录顶层的 .log 文件；其余文件保持不变。</p>
              <p>已导出的诊断 ZIP 保存在用户选择的位置，不由本操作删除，请在排查结束后手动删除。</p>
            </div>
          )}
          {clearDialog === 'all' && (
            <div className="flex flex-col gap-3 text-sm">
              <Alert variant="destructive">
                <TriangleAlertIcon />
                <AlertTitle>此操作不可恢复</AlertTitle>
                <AlertDescription>
                  将删除邮件数据库与索引、附件提取缓存、草稿暂存附件、规则、模板、签名、联系人、日历、待办、应用内反馈、AI
                  配置、隐私确认、同步日志、已下载更新包、未应用的恢复暂存，以及全部账号密码、OAuth 令牌、AI API
                  Key 等凭据。保存在其他目录的备份 ZIP 与应用框架自身的 Chromium 缓存（不含邮件数据）不会被删除；建议先创建备份。
                </AlertDescription>
              </Alert>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="clear-all-confirm" className="text-xs text-muted-foreground">
                  请输入“清除”以确认删除全部本地数据与凭据
                </label>
                <Input
                  id="clear-all-confirm"
                  value={clearConfirmText}
                  onChange={(event) => setClearConfirmText(event.target.value)}
                  placeholder="清除"
                  autoComplete="off"
                  disabled={clearBusy}
                  autoFocus
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={clearBusy} onClick={closeClearDialog}>
              取消
            </Button>
            <Button
              variant="destructive"
              disabled={clearBusy || (clearDialog === 'all' && clearConfirmText.trim() !== '清除')}
              onClick={() => void executeClearAction()}
            >
              {clearBusy
                ? '处理中…'
                : clearDialog === 'all'
                  ? '清除全部并重启'
                  : clearDialog === 'credentials'
                    ? '清除全部凭据'
                    : clearDialog === 'logs'
                      ? '清除日志'
                      : '清理缓存'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  )
}
