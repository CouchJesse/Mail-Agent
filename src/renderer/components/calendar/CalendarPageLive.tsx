import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  CalendarDaysIcon,
  CalendarPlusIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  MapPinIcon,
  PlusIcon,
  Trash2Icon,
  UploadIcon,
  UsersIcon,
} from 'lucide-react'
import { toast } from 'sonner'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { PageHeader } from '@/components/shared/bits'
import { invoke } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import {
  CALENDAR_COLORS,
  REMINDER_OPTIONS,
  REPEAT_OPTIONS,
  WEEKDAY_LABELS,
  buildMonthGrid,
  buildWeekDays,
  calendarColorClass,
  colorBorderClass,
  dayKey,
  formatAnchorLabel,
  formatDateTimeLocal,
  formatReminderLabel,
  formatTimeRange,
  groupOccurrencesByDay,
  parseDateTimeLocal,
  rangeForView,
  shiftAnchor,
  startOfDay,
  type CalendarViewMode,
} from '@/lib/calendarView'
import type {
  CalendarDto,
  CalendarEventInput,
  CalendarOccurrence,
  IcsParseResult,
} from '../../../shared/p6Contracts'
import {
  CALENDAR_DEFAULT_ID_SETTING_KEY,
  CALENDAR_DEFAULT_REMINDER_SETTING_KEY,
  normalizeDefaultReminderMinutes,
  reminderSelectValue,
  resolveDefaultCalendarId,
} from '../../../shared/calendarSettings'
import type { TodoItemDto } from '../../../shared/ipcContracts'

function defaultEventStart(dayTimestamp?: number): number {
  const base = startOfDay(dayTimestamp ?? Date.now())
  return base + 9 * 3_600_000
}

function EventFormDialogLive({
  open,
  onOpenChange,
  editing,
  presetStart,
  calendars,
  preferredCalendarId,
  preferredReminderMinutes,
  occurrences,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  editing: CalendarOccurrence | null
  presetStart: number
  calendars: CalendarDto[]
  preferredCalendarId: string
  preferredReminderMinutes: number | null
  occurrences: CalendarOccurrence[]
  onSaved: () => void
}) {
  const [title, setTitle] = useState(editing?.title ?? '')
  const [calendarId, setCalendarId] = useState(
    editing?.calendarId ?? resolveDefaultCalendarId(preferredCalendarId, calendars),
  )
  const [start, setStart] = useState(formatDateTimeLocal(editing?.startAt ?? presetStart))
  const [end, setEnd] = useState(formatDateTimeLocal(editing?.endAt ?? presetStart + 3_600_000))
  const [allDay, setAllDay] = useState(editing?.allDay ?? false)
  const [location, setLocation] = useState(editing?.location ?? '')
  const [attendees, setAttendees] = useState(editing?.attendees.join('、') ?? '')
  const [description, setDescription] = useState(editing?.description ?? '')
  const [reminderValue, setReminderValue] = useState(
    editing ? reminderSelectValue(editing.reminderMinutes) : reminderSelectValue(preferredReminderMinutes),
  )
  const existingRule = editing?.rrule ?? ''
  const knownRule = REPEAT_OPTIONS.some((option) => option.value === existingRule)
  const [repeatValue, setRepeatValue] = useState(existingRule ? (knownRule ? existingRule : 'custom') : 'none')
  const [busy, setBusy] = useState(false)

  const startAt = parseDateTimeLocal(start)
  const endAt = parseDateTimeLocal(end)
  const conflict =
    startAt !== null && endAt !== null && endAt >= startAt
      ? occurrences.find(
          (occurrence) =>
            occurrence.calendarId === calendarId &&
            occurrence.eventId !== editing?.eventId &&
            startAt < occurrence.endAt &&
            endAt > occurrence.startAt,
        )
      : undefined

  async function handleSave() {
    const trimmed = title.trim()
    if (trimmed.length < 1 || trimmed.length > 100) {
      toast.error('日程标题需为 1–100 个字')
      return
    }
    if (!calendarId) {
      toast.error('请选择所属日历')
      return
    }
    if (startAt === null || endAt === null) {
      toast.error('请填写有效的开始与结束时间')
      return
    }
    if (endAt < startAt) {
      toast.error('结束时间不得早于开始时间')
      return
    }
    const reminderOption = REMINDER_OPTIONS.find((option) => option.value === reminderValue)
    const rrule = repeatValue === 'none' ? null : repeatValue === 'custom' ? existingRule : repeatValue
    const event: CalendarEventInput = {
      calendarId,
      title: trimmed,
      description,
      location,
      attendees: attendees
        .split(/[、,，;；\n]/)
        .map((item) => item.trim())
        .filter(Boolean),
      startAt,
      endAt,
      allDay,
      reminderMinutes: reminderOption?.minutes ?? null,
      rrule,
      source: editing?.source ?? 'local',
      sourceMessageId: editing?.sourceMessageId ?? null,
    }
    setBusy(true)
    const response = await invoke('calendar:events:save', { id: editing?.eventId, event })
    setBusy(false)
    if (!response.ok) {
      toast.error(response.message || '保存日程失败')
      return
    }
    if (conflict) toast.warning(`已保存，但与「${conflict.title}」时间重叠`)
    else toast.success(editing ? '日程已更新' : '日程已创建')
    onSaved()
    onOpenChange(false)
  }

  async function handleDelete() {
    if (!editing) return
    setBusy(true)
    const response = await invoke('calendar:events:delete', { id: editing.eventId })
    setBusy(false)
    if (!response.ok) {
      toast.error(response.message || '删除日程失败')
      return
    }
    toast.success(editing.rrule ? '已删除重复日程系列' : '日程已删除')
    onSaved()
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? '编辑日程' : '新建日程'}</DialogTitle>
          <DialogDescription>
            日程保存在本地数据库；重复日程按 RRULE 规则在查询窗口内展开，不会写入多条实例。
          </DialogDescription>
        </DialogHeader>
        <FieldGroup className="max-h-[60vh] overflow-y-auto py-1 pr-1">
          <Field>
            <FieldLabel htmlFor="calendar-event-title">标题</FieldLabel>
            <Input
              id="calendar-event-title"
              value={title}
              maxLength={100}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="例如：团队例会"
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel>所属日历</FieldLabel>
              <Select value={calendarId} onValueChange={setCalendarId}>
                <SelectTrigger>
                  <SelectValue placeholder="选择日历" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {calendars.map((calendar) => (
                      <SelectItem key={calendar.id} value={calendar.id}>
                        {calendar.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel>重复</FieldLabel>
              <Select value={repeatValue} onValueChange={setRepeatValue}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {REPEAT_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                    {repeatValue === 'custom' && <SelectItem value="custom">自定义规则</SelectItem>}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="calendar-event-start">开始时间</FieldLabel>
              <Input
                id="calendar-event-start"
                type="datetime-local"
                value={start}
                onChange={(event) => setStart(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="calendar-event-end">结束时间</FieldLabel>
              <Input
                id="calendar-event-end"
                type="datetime-local"
                value={end}
                onChange={(event) => setEnd(event.target.value)}
              />
            </Field>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2 text-xs">
              <Checkbox checked={allDay} onCheckedChange={(checked) => setAllDay(checked === true)} />
              全天
            </label>
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">提醒</span>
              <Select value={reminderValue} onValueChange={setReminderValue}>
                <SelectTrigger className="h-8 w-36 text-xs">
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
            </div>
          </div>
          {conflict && (
            <Alert>
              <AlertTitle>时间冲突提示</AlertTitle>
              <AlertDescription>
                与「{conflict.title}」{formatTimeRange(conflict.startAt, conflict.endAt, conflict.allDay)} 时间重叠。
              </AlertDescription>
            </Alert>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="calendar-event-location">地点</FieldLabel>
              <Input
                id="calendar-event-location"
                value={location}
                onChange={(event) => setLocation(event.target.value)}
                placeholder="会议室或线上链接"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="calendar-event-attendees">参与人</FieldLabel>
              <Input
                id="calendar-event-attendees"
                value={attendees}
                onChange={(event) => setAttendees(event.target.value)}
                placeholder="用顿号或逗号分隔邮箱"
              />
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor="calendar-event-description">备注</FieldLabel>
            <Textarea
              id="calendar-event-description"
              rows={2}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="议程、会议材料等"
            />
          </Field>
          {editing && (
            <Alert>
              <AlertTitle>提醒与来源</AlertTitle>
              <AlertDescription>
                提醒：{formatReminderLabel(editing.reminderMinutes)}
                {editing.organizer && ` · 组织者：${editing.organizer}`}
                {editing.source === 'ics' && ' · 来自 ICS 会议邀请'}
              </AlertDescription>
            </Alert>
          )}
        </FieldGroup>
        <DialogFooter>
          {editing && (
            <Button variant="destructive" size="sm" disabled={busy} onClick={() => void handleDelete()}>
              <Trash2Icon data-icon="inline-start" />
              删除日程
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button size="sm" disabled={busy} onClick={() => void handleSave()}>
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function IcsDialogLive({
  open,
  onOpenChange,
  calendars,
  onApplied,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  calendars: CalendarDto[]
  onApplied: () => void
}) {
  const defaultCalendarId = calendars.find((calendar) => calendar.isDefault)?.id ?? calendars[0]?.id ?? ''
  const [icsText, setIcsText] = useState('')
  const [calendarId, setCalendarId] = useState(defaultCalendarId)
  const [preview, setPreview] = useState<IcsParseResult | null>(null)
  const [resultMessage, setResultMessage] = useState<string | null>(null)
  const [cancelledNotice, setCancelledNotice] = useState(false)
  const [busy, setBusy] = useState(false)

  async function handlePreview() {
    if (!icsText.trim()) {
      toast.error('请粘贴或载入 ICS 邀请内容')
      return
    }
    setBusy(true)
    const response = await invoke('calendar:icsPreview', { icsText })
    setBusy(false)
    if (!response.ok) {
      toast.error(response.message || 'ICS 解析失败')
      return
    }
    setPreview(response)
    setResultMessage(null)
    setCancelledNotice(false)
  }

  async function handleApply() {
    if (!preview) return
    setBusy(true)
    const response = await invoke('calendar:icsApply', { icsText, calendarId })
    setBusy(false)
    if (!response.ok) {
      toast.error(response.message || '处理会议邀请失败')
      return
    }
    const result = response.result
    setResultMessage(result.message)
    setCancelledNotice(result.cancelled > 0)
    if (result.cancelled > 0) toast.info(result.message)
    else toast.success(result.message)
    onApplied()
  }

  function handleFile(file: File | undefined) {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      setIcsText(String(reader.result ?? ''))
      setPreview(null)
      setResultMessage(null)
    }
    reader.readAsText(file)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>导入 ICS 会议邀请</DialogTitle>
          <DialogDescription>
            支持 REQUEST/PUBLISH 加入与更新、同 UID 按 SEQUENCE 判断新旧、CANCEL 取消并提示移除；时区按 TZID 转换。
          </DialogDescription>
        </DialogHeader>
        <FieldGroup className="max-h-[60vh] overflow-y-auto py-1 pr-1">
          <Field>
            <FieldLabel htmlFor="calendar-ics-file">选择 .ics 文件</FieldLabel>
            <Input
              id="calendar-ics-file"
              type="file"
              accept=".ics,text/calendar"
              onChange={(event) => handleFile(event.target.files?.[0])}
            />
            <FieldDescription>也可以直接把邮件中的 ICS 文本粘贴到下方。</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="calendar-ics-text">ICS 内容</FieldLabel>
            <Textarea
              id="calendar-ics-text"
              rows={7}
              value={icsText}
              onChange={(event) => {
                setIcsText(event.target.value)
                setPreview(null)
              }}
              placeholder={'BEGIN:VCALENDAR\nVERSION:2.0\n...\nEND:VCALENDAR'}
            />
          </Field>
          <Field>
            <FieldLabel>加入到的日历</FieldLabel>
            <Select value={calendarId} onValueChange={setCalendarId}>
              <SelectTrigger>
                <SelectValue placeholder="选择日历" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {calendars.map((calendar) => (
                    <SelectItem key={calendar.id} value={calendar.id}>
                      {calendar.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          {preview && (
            <div className="flex flex-col gap-2 rounded-lg border bg-muted/30 p-3 text-xs">
              <div className="flex items-center gap-2">
                <Badge variant="secondary">METHOD {preview.method}</Badge>
                <span className="text-muted-foreground">共 {preview.events.length} 个 VEVENT</span>
              </div>
              {preview.events.map((event, index) => (
                <div key={`${event.uid ?? index}`} className="rounded-md border bg-card p-2">
                  <p className="font-medium">
                    {event.summary}
                    {event.cancelled && (
                      <Badge variant="destructive" className="ml-2 text-[10px]">
                        已取消
                      </Badge>
                    )}
                  </p>
                  <p className="mt-0.5 text-muted-foreground">
                    {formatTimeRange(event.startAt, event.endAt, event.allDay)}
                    {event.location ? ` · ${event.location}` : ''}
                    {event.uid ? ` · UID ${event.uid}` : ''}
                  </p>
                </div>
              ))}
              {preview.warnings.length > 0 && (
                <p className="text-muted-foreground">提示：{preview.warnings.join('；')}</p>
              )}
            </div>
          )}
          {resultMessage && (
            <Alert>
              <AlertTitle>{cancelledNotice ? '会议取消提示' : '已处理会议邀请'}</AlertTitle>
              <AlertDescription>{resultMessage}</AlertDescription>
            </Alert>
          )}
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void handlePreview()}>
            解析预览
          </Button>
          <Button size="sm" disabled={busy || !preview} onClick={() => void handleApply()}>
            {preview?.method === 'CANCEL' ? '确认取消并移除' : '确认加入日历'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function CalendarFormDialogLive({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (calendar: CalendarDto) => void
}) {
  const [name, setName] = useState('')
  const [color, setColor] = useState<string>(CALENDAR_COLORS[1])
  const [busy, setBusy] = useState(false)

  async function handleSave() {
    if (!name.trim()) {
      toast.error('请填写日历名称')
      return
    }
    setBusy(true)
    const response = await invoke('calendar:save', { calendar: { name: name.trim(), color } })
    setBusy(false)
    if (!response.ok) {
      toast.error(response.message || '创建日历失败')
      return
    }
    toast.success('日历已创建')
    onCreated(response.calendar)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>新建日历</DialogTitle>
          <DialogDescription>使用不同颜色区分个人与工作日程。</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="calendar-name">名称</FieldLabel>
            <Input
              id="calendar-name"
              value={name}
              maxLength={20}
              onChange={(event) => setName(event.target.value)}
              placeholder="例如：工作"
            />
          </Field>
          <Field>
            <FieldLabel>颜色</FieldLabel>
            <div className="flex flex-wrap items-center gap-2">
              {CALENDAR_COLORS.map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-label={option}
                  onClick={() => setColor(option)}
                  className={cn(
                    'size-6 rounded-full border-2',
                    option,
                    color === option ? 'border-foreground' : 'border-transparent',
                  )}
                />
              ))}
            </div>
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button size="sm" disabled={busy} onClick={() => void handleSave()}>
            创建
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function CalendarPageLive() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [calendars, setCalendars] = useState<CalendarDto[]>([])
  const [occurrences, setOccurrences] = useState<CalendarOccurrence[]>([])
  const [view, setView] = useState<CalendarViewMode>('month')
  const [anchor, setAnchor] = useState(() => Date.now())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [eventDialogOpen, setEventDialogOpen] = useState(params.get('dialog') === 'event')
  const [editingOccurrence, setEditingOccurrence] = useState<CalendarOccurrence | null>(null)
  const [presetStart, setPresetStart] = useState(() => defaultEventStart())
  const [icsDialogOpen, setIcsDialogOpen] = useState(false)
  const [calendarDialogOpen, setCalendarDialogOpen] = useState(false)
  const [refreshTick, setRefreshTick] = useState(0)
  const [todos, setTodos] = useState<TodoItemDto[]>([])
  const [todoDialogOpen, setTodoDialogOpen] = useState(false)
  const [todoTitle, setTodoTitle] = useState('')
  const [todoDue, setTodoDue] = useState('')
  const [todoPriority, setTodoPriority] = useState<'high' | 'medium' | 'low'>('medium')
  const [todoBusy, setTodoBusy] = useState(false)
  const [preferredCalendarId, setPreferredCalendarId] = useState('')
  const [preferredReminderMinutes, setPreferredReminderMinutes] = useState<number | null>(null)

  useEffect(() => {
    const dialog = params.get('dialog')
    if (dialog === 'event') {
      setEditingOccurrence(null)
      setPresetStart(defaultEventStart(anchor))
      setEventDialogOpen(true)
    }
  }, [params, anchor])

  useEffect(() => {
    let cancelled = false
    async function loadCalendars() {
      const response = await invoke('calendar:list', {})
      if (cancelled) return
      if (!response.ok) {
        setError(response.message || '加载日历失败')
        setLoading(false)
        return
      }
      setCalendars(response.calendars)
    }
    void loadCalendars()
    return () => {
      cancelled = true
    }
  }, [refreshTick])

  useEffect(() => {
    let cancelled = false
    void Promise.all([
      invoke('settings:get', { key: CALENDAR_DEFAULT_ID_SETTING_KEY }),
      invoke('settings:get', { key: CALENDAR_DEFAULT_REMINDER_SETTING_KEY }),
    ])
      .then(([idResult, reminderResult]) => {
        if (cancelled) return
        if (idResult.ok && typeof idResult.value === 'string') setPreferredCalendarId(idResult.value)
        if (reminderResult.ok) {
          setPreferredReminderMinutes(normalizeDefaultReminderMinutes(reminderResult.value))
        }
      })
      .catch(() => {
        // 偏好读取失败时使用日历自身默认值与“不提醒”
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    async function loadOccurrences() {
      const range = rangeForView(view, anchor)
      const response = await invoke('calendar:ranges', range)
      if (cancelled) return
      if (!response.ok) {
        setError(response.message || '加载日程失败')
        setLoading(false)
        return
      }
      setError(null)
      setOccurrences(response.occurrences)
      setLoading(false)
    }
    void loadOccurrences()
    return () => {
      cancelled = true
    }
  }, [view, anchor, refreshTick])

  useEffect(() => {
    let cancelled = false
    void invoke('todos:list', { status: 'all' }).then((response) => {
      if (cancelled || !response.ok) return
      setTodos(response.todos)
    })
    return () => {
      cancelled = true
    }
  }, [refreshTick])

  const reload = () => setRefreshTick((tick) => tick + 1)

  async function toggleTodo(todo: TodoItemDto) {
    const response = await invoke('todos:update', {
      id: todo.id,
      status: todo.status === 'open' ? 'done' : 'open',
    })
    if (!response.ok) {
      toast.error(response.message ?? '更新待办失败')
      return
    }
    setTodos((prev) => prev.map((item) => (item.id === todo.id ? response.todo : item)))
  }

  async function handleCreateTodo() {
    const title = todoTitle.trim()
    if (!title) {
      toast.error('请输入待办标题')
      return
    }
    setTodoBusy(true)
    try {
      const response = await invoke('todos:create', {
        title,
        dueAt: todoDue ? parseDateTimeLocal(todoDue) : null,
        priority: todoPriority,
      })
      if (!response.ok) {
        toast.error(response.message ?? '创建待办失败')
        return
      }
      setTodos((prev) => [response.todo, ...prev])
      setTodoTitle('')
      setTodoDue('')
      setTodoPriority('medium')
      setTodoDialogOpen(false)
      toast.success('待办已创建')
    } finally {
      setTodoBusy(false)
    }
  }

  async function handleDeleteTodo(todo: TodoItemDto) {
    const response = await invoke('todos:delete', { id: todo.id })
    if (!response.ok) {
      toast.error(response.message ?? '删除待办失败')
      return
    }
    setTodos((prev) => prev.filter((item) => item.id !== todo.id))
    toast.success('待办已删除')
  }

  const today = Date.now()
  const grouped = useMemo(() => groupOccurrencesByDay(occurrences), [occurrences])
  const monthGrid = useMemo(() => buildMonthGrid(anchor, today), [anchor, today])
  const weekDays = useMemo(() => buildWeekDays(anchor, today), [anchor, today])
  const invitationSources = useMemo(() => {
    const seen = new Set<string>()
    const list: CalendarOccurrence[] = []
    for (const occurrence of occurrences) {
      if (occurrence.sourceMessageId && !seen.has(occurrence.sourceMessageId)) {
        seen.add(occurrence.sourceMessageId)
        list.push(occurrence)
      }
    }
    return list
  }, [occurrences])

  function openNewEvent(dayTimestamp?: number) {
    setEditingOccurrence(null)
    setPresetStart(defaultEventStart(dayTimestamp ?? anchor))
    setEventDialogOpen(true)
  }

  function openEditEvent(occurrence: CalendarOccurrence) {
    setEditingOccurrence(occurrence)
    setEventDialogOpen(true)
  }

  function handleDialogOpenChange(open: boolean) {
    setEventDialogOpen(open)
    if (!open) {
      setEditingOccurrence(null)
      if (params.get('dialog')) {
        const next = new URLSearchParams(params)
        next.delete('dialog')
        setParams(next, { replace: true })
      }
    }
  }

  async function handleDeleteCalendar(calendar: CalendarDto) {
    const response = await invoke('calendar:delete', { id: calendar.id })
    if (!response.ok) {
      toast.error(response.message || '删除日历失败')
      return
    }
    toast.success('日历已删除，其中日程已移至默认日历')
    setCalendars(response.calendars)
    reload()
  }

  const activeDayKey = dayKey(anchor)
  const dayOccurrences = grouped.get(activeDayKey) ?? []
  const dayHours = Array.from({ length: 13 }, (_, index) => 8 + index)

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        icon={<CalendarDaysIcon className="size-4" />}
        title="日程与待办"
        description="本地日历（月 / 周 / 日）、会议邀请加入；提醒通过系统通知展示"
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setIcsDialogOpen(true)}>
              <UploadIcon data-icon="inline-start" />
              导入 ICS
            </Button>
            <Button variant="outline" size="sm" onClick={() => setCalendarDialogOpen(true)}>
              <CalendarPlusIcon data-icon="inline-start" />
              新建日历
            </Button>
            <Button variant="outline" size="sm" onClick={() => setTodoDialogOpen(true)}>
              <PlusIcon data-icon="inline-start" />
              新建待办
            </Button>
            <Button size="sm" onClick={() => openNewEvent()}>
              <PlusIcon data-icon="inline-start" />
              新建日程
            </Button>
          </>
        }
      />

      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-card px-4 py-2">
        <ToggleGroup
          type="single"
          value={view}
          onValueChange={(value) => value && setView(value as CalendarViewMode)}
          size="sm"
        >
          <ToggleGroupItem value="month" className="px-2.5 text-xs">
            月
          </ToggleGroupItem>
          <ToggleGroupItem value="week" className="px-2.5 text-xs">
            周
          </ToggleGroupItem>
          <ToggleGroupItem value="day" className="px-2.5 text-xs">
            日
          </ToggleGroupItem>
        </ToggleGroup>
        <Separator orientation="vertical" className="mx-1 h-4" />
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={view === 'month' ? '上一月' : view === 'week' ? '上一周' : '前一天'}
          onClick={() => setAnchor((current) => shiftAnchor(view, current, -1))}
        >
          <ChevronLeftIcon />
        </Button>
        <span className="min-w-44 text-center text-sm font-medium">
          {formatAnchorLabel(view, anchor)}
        </span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={view === 'month' ? '下一月' : view === 'week' ? '下一周' : '后一天'}
          onClick={() => setAnchor((current) => shiftAnchor(view, current, 1))}
        >
          <ChevronRightIcon />
        </Button>
        <Button
          variant="outline"
          size="xs"
          onClick={() => {
            setAnchor(Date.now())
            toast.info('已回到今天')
          }}
        >
          今天
        </Button>
        <span className="ml-auto flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
          {calendars.map((calendar) => (
            <span key={calendar.id} className="flex items-center gap-1.5">
              <span className={cn('size-2 rounded-full', calendarColorClass(calendar.color))} />
              {calendar.name}
              {!calendar.isDefault && (
                <button
                  type="button"
                  aria-label={`删除日历 ${calendar.name}`}
                  className="text-muted-foreground hover:text-destructive"
                  onClick={() => void handleDeleteCalendar(calendar)}
                >
                  ×
                </button>
              )}
            </span>
          ))}
        </span>
      </div>

      <div className="app-scroll min-h-0 flex-1 overflow-y-auto p-4">
        {error && (
          <Alert className="mb-3">
            <AlertTitle>加载失败</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {loading && <p className="p-4 text-xs text-muted-foreground">正在加载日历…</p>}

        <Card size="sm" className="mb-3">
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2 text-xs">
              待办
              <Badge variant="secondary" className="text-[10px]">
                未完成 {todos.filter((todo) => todo.status === 'open').length} / 共 {todos.length}
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-1.5">
            {todos.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                暂无待办。可在邮件摘要、报告、Agent 或上方「新建待办」中创建。
              </p>
            ) : (
              todos.slice(0, 8).map((todo) => (
                <div key={todo.id} className="flex items-center gap-2 rounded-md border px-2 py-1.5 text-xs">
                  <Checkbox
                    checked={todo.status === 'done'}
                    onCheckedChange={() => void toggleTodo(todo)}
                    aria-label={`${todo.status === 'done' ? '标记为未完成' : '完成待办'}：${todo.title}`}
                  />
                  <span className={cn('min-w-0 flex-1 truncate', todo.status === 'done' && 'text-muted-foreground line-through')}>
                    {todo.title}
                  </span>
                  {todo.priority === 'high' && (
                    <Badge variant="destructive" className="text-[10px]">
                      高
                    </Badge>
                  )}
                  {todo.dueAt && (
                    <span className="shrink-0 text-[10px] text-muted-foreground">
                      {new Date(todo.dueAt).toLocaleString('zh-CN', {
                        month: '2-digit',
                        day: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                        hour12: false,
                      })}
                    </span>
                  )}
                  {todo.sourceSubject && (
                    <span className="hidden max-w-40 truncate text-[10px] text-muted-foreground md:inline">
                      来源：{todo.sourceSubject}
                    </span>
                  )}
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`删除待办 ${todo.title}`}
                    onClick={() => void handleDeleteTodo(todo)}
                  >
                    <Trash2Icon />
                  </Button>
                </div>
              ))
            )}
            {todos.length > 8 && (
              <p className="text-[10px] text-muted-foreground">仅显示前 8 项；已完成待办可在上方勾选恢复。</p>
            )}
          </CardContent>
        </Card>

        {!loading && view === 'month' && (
          <div className="overflow-hidden rounded-xl border bg-card">
            <div className="grid grid-cols-7 border-b bg-muted/40 text-center text-[11px] font-medium text-muted-foreground">
              {WEEKDAY_LABELS.map((label) => (
                <div key={label} className="py-1.5">
                  {label}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7">
              {monthGrid.map((cell) => {
                const cellOccurrences = grouped.get(cell.key) ?? []
                return (
                  <div
                    key={cell.key}
                    className={cn(
                      'min-h-24 cursor-pointer border-r border-b p-1.5 transition-colors hover:bg-muted/30',
                      !cell.inMonth && 'bg-muted/20',
                      cell.isToday && 'bg-accent/30',
                    )}
                    onClick={() => openNewEvent(cell.timestamp)}
                  >
                    <div className="mb-1 flex items-center justify-between">
                      <span
                        className={cn(
                          'flex size-5 items-center justify-center rounded-full text-[11px]',
                          cell.isToday
                            ? 'bg-primary font-semibold text-primary-foreground'
                            : cell.inMonth
                              ? 'text-muted-foreground'
                              : 'text-muted-foreground/50',
                        )}
                      >
                        {cell.date}
                      </span>
                    </div>
                    <div className="flex flex-col gap-1">
                      {cellOccurrences.map((occurrence) => (
                        <button
                          key={occurrence.occurrenceKey}
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation()
                            openEditEvent(occurrence)
                          }}
                          className={cn(
                            'flex flex-col gap-0.5 rounded-md border-l-2 bg-muted/60 px-1.5 py-1 text-left text-[10px] transition-colors hover:bg-muted',
                            colorBorderClass(occurrence.color),
                          )}
                        >
                          <span className="truncate font-medium">{occurrence.title}</span>
                          <span className="text-muted-foreground">
                            {formatTimeRange(occurrence.startAt, occurrence.endAt, occurrence.allDay)}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {!loading && view === 'week' && (
          <div className="grid gap-2 md:grid-cols-7">
            {weekDays.map((cell, index) => {
              const cellOccurrences = grouped.get(cell.key) ?? []
              return (
                <div
                  key={cell.key}
                  className={cn(
                    'flex min-h-64 flex-col gap-2 rounded-xl border bg-card p-2',
                    cell.isToday && 'border-primary/40 bg-accent/20',
                  )}
                >
                  <span className="text-xs font-medium">
                    {WEEKDAY_LABELS[index]} {cell.date}
                  </span>
                  {cellOccurrences.map((occurrence) => (
                    <button
                      key={occurrence.occurrenceKey}
                      type="button"
                      onClick={() => openEditEvent(occurrence)}
                      className={cn(
                        'rounded-lg border-l-2 bg-muted/60 p-2 text-left text-xs',
                        colorBorderClass(occurrence.color),
                      )}
                    >
                      <p className="font-medium">{occurrence.title}</p>
                      <p className="text-[10px] text-muted-foreground">
                        {formatTimeRange(occurrence.startAt, occurrence.endAt, occurrence.allDay)}
                      </p>
                      {occurrence.location && (
                        <p className="mt-1 flex items-center gap-1 text-[10px] text-muted-foreground">
                          <MapPinIcon className="size-3" />
                          {occurrence.location}
                        </p>
                      )}
                    </button>
                  ))}
                  {cellOccurrences.length === 0 && (
                    <button
                      type="button"
                      className="flex flex-1 items-center justify-center rounded-lg border border-dashed text-[11px] text-muted-foreground hover:bg-muted/40"
                      onClick={() => openNewEvent(cell.timestamp)}
                    >
                      + 新建日程
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {!loading && view === 'day' && (
          <div className="mx-auto flex max-w-2xl flex-col gap-2">
            <div className="flex items-center justify-between px-1">
              <p className="text-sm font-semibold">{formatAnchorLabel('day', anchor)}</p>
              <Button variant="outline" size="xs" onClick={() => openNewEvent(anchor)}>
                <PlusIcon data-icon="inline-start" />
                在当日新建
              </Button>
            </div>
            {dayOccurrences
              .filter((occurrence) => {
                if (occurrence.allDay) return true
                const hour = new Date(occurrence.startAt).getHours()
                return hour < 8 || hour > 20
              })
              .map((occurrence) => (
                <button
                  key={occurrence.occurrenceKey}
                  type="button"
                  onClick={() => openEditEvent(occurrence)}
                  className={cn(
                    'rounded-lg border-l-2 bg-muted/50 p-2 text-left text-xs',
                    colorBorderClass(occurrence.color),
                  )}
                >
                  <p className="font-medium">{occurrence.title}</p>
                  <p className="text-[10px] text-muted-foreground">
                    {formatTimeRange(occurrence.startAt, occurrence.endAt, occurrence.allDay)}
                    {occurrence.location ? ` · ${occurrence.location}` : ''}
                  </p>
                </button>
              ))}
            {dayHours.map((hour) => {
              const label = `${String(hour).padStart(2, '0')}:00`
              const slotEvents = dayOccurrences.filter(
                (occurrence) => !occurrence.allDay && new Date(occurrence.startAt).getHours() === hour,
              )
              return (
                <div key={hour} className="flex gap-3 border-b py-2">
                  <span className="w-12 shrink-0 pt-1 text-[11px] text-muted-foreground">{label}</span>
                  <div className="flex flex-1 flex-col gap-1.5">
                    {slotEvents.map((occurrence) => (
                      <button
                        key={occurrence.occurrenceKey}
                        type="button"
                        onClick={() => openEditEvent(occurrence)}
                        className={cn(
                          'rounded-lg border-l-2 bg-muted/50 p-2 text-left text-xs',
                          colorBorderClass(occurrence.color),
                        )}
                      >
                        <p className="font-medium">{occurrence.title}</p>
                        <p className="text-[10px] text-muted-foreground">
                          {formatTimeRange(occurrence.startAt, occurrence.endAt, occurrence.allDay)}
                          {occurrence.location ? ` · ${occurrence.location}` : ''}
                        </p>
                        {occurrence.attendees.length > 0 && (
                          <p className="mt-1 flex items-center gap-1 text-[10px] text-muted-foreground">
                            <UsersIcon className="size-3" />
                            {occurrence.attendees.join('、')}
                          </p>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )
            })}
            {invitationSources.length > 0 && (
              <Card size="sm" className="mt-2">
                <CardHeader>
                  <CardTitle className="text-xs">从邮件加入的会议邀请</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  {invitationSources.map((occurrence) => (
                    <span key={occurrence.occurrenceKey} className="flex items-center gap-2">
                      {occurrence.title} · {formatTimeRange(occurrence.startAt, occurrence.endAt, occurrence.allDay)}
                      <Badge variant="secondary" className="text-[10px]">
                        来源：会议邀请邮件
                      </Badge>
                      {occurrence.sourceMessageId && (
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() => navigate(`/mail?mail=${occurrence.sourceMessageId}`)}
                        >
                          查看邀请邮件
                        </Button>
                      )}
                    </span>
                  ))}
                </CardContent>
              </Card>
            )}
          </div>
        )}
      </div>

      <EventFormDialogLive
        key={`${editingOccurrence?.occurrenceKey ?? 'new'}-${presetStart}-${String(eventDialogOpen)}-${preferredCalendarId}-${preferredReminderMinutes ?? 'none'}`}
        open={eventDialogOpen}
        onOpenChange={handleDialogOpenChange}
        editing={editingOccurrence}
        presetStart={presetStart}
        calendars={calendars}
        preferredCalendarId={preferredCalendarId}
        preferredReminderMinutes={preferredReminderMinutes}
        occurrences={occurrences}
        onSaved={reload}
      />
      <IcsDialogLive
        key={String(icsDialogOpen)}
        open={icsDialogOpen}
        onOpenChange={setIcsDialogOpen}
        calendars={calendars}
        onApplied={reload}
      />
      <CalendarFormDialogLive
        key={String(calendarDialogOpen)}
        open={calendarDialogOpen}
        onOpenChange={setCalendarDialogOpen}
        onCreated={(calendar) => setCalendars((prev) => [...prev, calendar])}
      />
      <Dialog open={todoDialogOpen} onOpenChange={setTodoDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>新建待办</DialogTitle>
            <DialogDescription>待办仅保存在本机，可设置优先级与截止时间。</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="todo-title">标题</FieldLabel>
              <Input
                id="todo-title"
                value={todoTitle}
                maxLength={200}
                onChange={(event) => setTodoTitle(event.target.value)}
                placeholder="例如：回复客户报价确认邮件"
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    void handleCreateTodo()
                  }
                }}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="todo-due">截止时间（可选）</FieldLabel>
              <Input
                id="todo-due"
                type="datetime-local"
                value={todoDue}
                onChange={(event) => setTodoDue(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel>优先级</FieldLabel>
              <Select value={todoPriority} onValueChange={(value) => setTodoPriority(value as 'high' | 'medium' | 'low')}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="high">高</SelectItem>
                    <SelectItem value="medium">中</SelectItem>
                    <SelectItem value="low">低</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTodoDialogOpen(false)} disabled={todoBusy}>
              取消
            </Button>
            <Button onClick={() => void handleCreateTodo()} disabled={todoBusy || !todoTitle.trim()}>
              {todoBusy ? '创建中…' : '创建待办'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
