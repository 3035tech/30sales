import { Tabs } from '../components/ui/TabList'
import { PaginationPages } from '../components/ui/PaginationPages'
import { Button, CalendarField, IconButton, SelectField, TextField, TextareaField } from '../components/ui/FormControls'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Building2, CalendarClock, CalendarDays, Check, ChevronLeft, ChevronRight, CircleAlert, ListTodo, LoaderCircle, MessageSquareText, Pencil, Phone, Plus, RefreshCw, Search, Trash2, UserRound, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { api, type BusinessLineDto, type CampaignNoSendDateDto, type LeadDto, type TaskDto, type TaskWorkloadDto } from '../lib/api'
import { TASK_TYPES } from '../lib/api/contracts'
import { WorkspaceState } from '../components/ui/WorkspaceState'
import { Modal } from '../components/ui/Modal'
import { ConfirmDialog } from '../components/ui/ConfirmDialog'
import { notifySystemAlert, SYSTEM_ALERT_KIND } from '../components/ui/SystemAlert'
import { handleTabListKeyDown } from '../components/ui/tabs'
import { TaskCalendar } from './TaskCalendar'
import { dateTimeInputInOperationTimeZone, formatOperationDateTime, instantFromOperationDateTimeInput, operationDateTimeInputFromBrowserDate, operationDayBoundary } from '../lib/dateTime'
import './TasksWorkspace.css'

type TaskView = 'overdue' | 'today' | 'upcoming'
type TaskPageView = 'list' | 'calendar'
type CalendarRange = { start: string; end: string }
const TASK_CALENDAR_PAGE_SIZE = 100
const TASK_CALENDAR_MAX_ITEMS = 500
const TASK_CALENDAR_FETCH_BATCH_SIZE = 5

export function TasksWorkspace({ onOpenInbox, canManageTasks = false }: { onOpenInbox: (conversationId: string) => void; canManageTasks?: boolean }) {
  const { t, i18n } = useTranslation()
  const [searchParams, setSearchParams] = useSearchParams()
  const taskId = searchParams.get('taskId') ?? undefined
  const businessLineId = searchParams.get('businessLineId') ?? undefined
  const [pageView, setPageView] = useState<TaskPageView>('list')
  const [view, setView] = useState<TaskView>(() => taskId ? 'overdue' : 'today')
  const [tasks, setTasks] = useState<TaskDto[]>([])
  const [viewCounts, setViewCounts] = useState<Partial<Record<TaskView, number>>>({})
  const [total, setTotal] = useState(0)
  const [offset, setOffset] = useState(0)
  const [pageSize, setPageSize] = useState(25)
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState<TaskDto['type'] | ''>('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [sortBy, setSortBy] = useState<'dueAt' | 'title' | 'accountName' | 'contactName'>('dueAt')
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc')
  const [hasNextPage, setHasNextPage] = useState(false)
  const [refreshTick, setRefreshTick] = useState(0)
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date | null>(null)
  const [calendarRefreshTick, setCalendarRefreshTick] = useState(0)
  const [calendarRange, setCalendarRange] = useState<CalendarRange | null>(null)
  const [calendarTasks, setCalendarTasks] = useState<TaskDto[]>([])
  const [calendarTotal, setCalendarTotal] = useState(0)
  const [calendarTruncated, setCalendarTruncated] = useState(false)
  const [calendarLoading, setCalendarLoading] = useState(false)
  const [calendarError, setCalendarError] = useState('')
  const [businessLines, setBusinessLines] = useState<BusinessLineDto[]>([])
  const [assignees, setAssignees] = useState<Array<{ id: string; name: string }>>([])
  const [assigneeFilter, setAssigneeFilter] = useState('')
  const [workload, setWorkload] = useState<TaskWorkloadDto[] | null>(null)
  const [workloadFailed, setWorkloadFailed] = useState(false)
  const [workloadLoading, setWorkloadLoading] = useState(true)
  const [assigningTaskId, setAssigningTaskId] = useState('')
  const [reschedulingTaskId, setReschedulingTaskId] = useState('')
  const [holidayCalendar, setHolidayCalendar] = useState<CampaignNoSendDateDto[]>([])
  const [holidayCalendarError, setHolidayCalendarError] = useState(false)
  const [leads, setLeads] = useState<LeadDto[]>([])
  const [leadResultTotal, setLeadResultTotal] = useState(0)
  const [leadsState, setLeadsState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [leadQuery, setLeadQuery] = useState('')
  const [leadPickerOpen, setLeadPickerOpen] = useState(false)
  const [selectedLead, setSelectedLead] = useState<LeadDto | null>(null)
  const [activeLeadOption, setActiveLeadOption] = useState(0)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [meetLinkBusyTaskId, setMeetLinkBusyTaskId] = useState('')
  const [createTaskOpen, setCreateTaskOpen] = useState(false)
  const [editingTask, setEditingTask] = useState<TaskDto | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editType, setEditType] = useState<TaskDto['type']>('general')
  const [editDueAt, setEditDueAt] = useState('')
  const [editSaving, setEditSaving] = useState(false)
  const [cancellingTask, setCancellingTask] = useState<TaskDto | null>(null)
  const [completionSaving, setCompletionSaving] = useState(false)
  const [error, setError] = useState('')
  const [title, setTitle] = useState('')
  const [taskTypeValue, setTaskTypeValue] = useState<TaskDto['type']>('general')
  const [dueAt, setDueAt] = useState('')
  const [completionTaskId, setCompletionTaskId] = useState('')
  const [completionResult, setCompletionResult] = useState<'completed' | 'contacted' | 'no_response' | 'follow_up'>('completed')
  const [completionNote, setCompletionNote] = useState('')
  const completionSelectRef = useRef<HTMLButtonElement>(null)
  const leadPickerRef = useRef<HTMLDivElement>(null)
  const [followUpTitle, setFollowUpTitle] = useState('')
  const [followUpDueAt, setFollowUpDueAt] = useState('')
  const requestRevision = useRef(0)
  const calendarRequestRevision = useRef(0)

  const range = useMemo(() => {
    if (view === 'overdue') return { to: operationDayBoundary() }
    if (view === 'today') return { from: operationDayBoundary(), to: operationDayBoundary(1) }
    return { from: operationDayBoundary(1), to: operationDayBoundary(8) }
  }, [view])
  const countRanges = useMemo(() => {
    return {
      overdue: { to: operationDayBoundary() },
      today: { from: operationDayBoundary(), to: operationDayBoundary(1) },
      upcoming: { from: operationDayBoundary(1), to: operationDayBoundary(8) },
    }
  }, [refreshTick])

  const refresh = useCallback(async () => {
    const revision = ++requestRevision.current
    setLoading(true); setError('')
    try {
      const commonFilters = { businessLineId, assignedToUserId: assigneeFilter || undefined, type: typeFilter || undefined, search: debouncedSearch || undefined, sortBy, sortDirection, limit: 1, offset: 0 }
      const [page, counts] = await Promise.all([
        api.tasks.listPage({ ...(taskId ? { taskId } : { ...range, status: 'open' as const }), businessLineId, assignedToUserId: assigneeFilter || undefined, type: typeFilter || undefined, search: debouncedSearch || undefined, sortBy, sortDirection, limit: pageSize, offset }),
        Promise.all((['overdue', 'today', 'upcoming'] as const).map(async (item) => {
          const result = await api.tasks.listPage({ ...commonFilters, ...countRanges[item], status: 'open' })
          return [item, result.pagination.total] as const
        })).then((items) => Object.fromEntries(items) as Record<TaskView, number>).catch(() => null),
      ])
      if (revision === requestRevision.current) { setTasks(page.data); setTotal(page.pagination.total); setHasNextPage(page.pagination.hasNextPage); if (counts) setViewCounts(counts); setLastRefreshedAt(new Date()) }
    }
    catch { if (revision === requestRevision.current) setError(t('errors.loadTasks')) }
    finally { if (revision === requestRevision.current) setLoading(false) }
  }, [assigneeFilter, businessLineId, countRanges, debouncedSearch, offset, pageSize, range, refreshTick, sortBy, sortDirection, t, taskId, typeFilter])
  useEffect(() => { if (taskId) setView('overdue') }, [taskId])
  useEffect(() => {
    let active = true
    api.businessLines.list().then((result) => { if (active) setBusinessLines(result.data) }).catch(() => { if (active) setBusinessLines([]) })
    if (canManageTasks) api.leads.assignees().then((result) => { if (active) setAssignees(result) }).catch(() => { if (active) setAssignees([]) })
    return () => { active = false }
  }, [canManageTasks])
  useEffect(() => {
    if (!canManageTasks) { setWorkload(null); setWorkloadFailed(false); setWorkloadLoading(false); return }
    let active = true
    setWorkloadLoading(true)
    setWorkloadFailed(false)
    const todayStart = operationDayBoundary()
    void api.tasks.workload({ businessLineId, todayStart, tomorrowStart: operationDayBoundary(1), weekEnd: operationDayBoundary(8) })
      .then((result) => { if (active) { setWorkload(result); setWorkloadFailed(false) } })
      .catch(() => { if (active) { setWorkload(null); setWorkloadFailed(true) } })
      .finally(() => { if (active) setWorkloadLoading(false) })
    return () => { active = false }
  }, [businessLineId, canManageTasks, refreshTick])
  useEffect(() => { if (pageView === 'list') void refresh() }, [pageView, refresh])
  useEffect(() => {
    if (pageView !== 'calendar' || !calendarRange) return
    let active = true
    const revision = ++calendarRequestRevision.current
    setCalendarLoading(true)
    setCalendarError('')
    const filters = {
      businessLineId,
      assignedToUserId: assigneeFilter || undefined,
      from: calendarRange.start,
      to: calendarRange.end,
      status: 'open' as const,
      type: typeFilter || undefined,
      search: debouncedSearch || undefined,
      sortBy: 'dueAt' as const,
      sortDirection: 'asc' as const,
      limit: TASK_CALENDAR_PAGE_SIZE,
    }
    const loadCalendarTasks = async () => {
      const firstPage = await api.tasks.listPage({ ...filters, offset: 0 })
      const targetCount = Math.min(firstPage.pagination.total, TASK_CALENDAR_MAX_ITEMS)
      const offsets: number[] = []
      for (let offset = TASK_CALENDAR_PAGE_SIZE; offset < targetCount; offset += TASK_CALENDAR_PAGE_SIZE) offsets.push(offset)
      const additionalTasks: TaskDto[] = []
      for (let index = 0; index < offsets.length; index += TASK_CALENDAR_FETCH_BATCH_SIZE) {
        const batch = offsets.slice(index, index + TASK_CALENDAR_FETCH_BATCH_SIZE)
        const pages = await Promise.all(batch.map((offset) => api.tasks.listPage({ ...filters, offset })))
        additionalTasks.push(...pages.flatMap((page) => page.data))
      }
      const allTasks = [...firstPage.data, ...additionalTasks]
      if (active && revision === calendarRequestRevision.current) {
        setCalendarTasks(allTasks)
        setCalendarTotal(firstPage.pagination.total)
        setCalendarTruncated(firstPage.pagination.total > allTasks.length)
      }
    }
    void loadCalendarTasks().catch(() => {
      if (active && revision === calendarRequestRevision.current) setCalendarError(t('tasks.calendar.taskLoadError'))
    }).finally(() => {
      if (active && revision === calendarRequestRevision.current) setCalendarLoading(false)
    })
    return () => { active = false }
  }, [assigneeFilter, businessLineId, calendarRange, calendarRefreshTick, debouncedSearch, pageView, t, typeFilter])
  useEffect(() => {
    if (pageView !== 'calendar') return
    let active = true
    setHolidayCalendarError(false)
    void api.campaigns.listNoSendDates()
      .then((dates) => { if (active) setHolidayCalendar(dates) })
      .catch(() => { if (active) setHolidayCalendarError(true) })
    return () => { active = false }
  }, [calendarRefreshTick, pageView])
  useEffect(() => {
    const timeout = window.setTimeout(() => { setDebouncedSearch(search.trim()); setOffset(0) }, 250)
    return () => window.clearTimeout(timeout)
  }, [search])
  useEffect(() => {
    const query = leadQuery.trim()
    if (!createTaskOpen || query.length < 2 || selectedLead) {
      setLeads([])
      setLeadsState('idle')
      return
    }
    let active = true
    setLeadsState('loading')
    const timer = window.setTimeout(() => {
      void api.leads.listPage({ businessLineId, search: query, limit: 10, offset: 0 })
        .then((result) => { if (active) { setLeads(result.data); setLeadResultTotal(result.pagination.total); setActiveLeadOption(0); setLeadsState('ready') } })
        .catch(() => { if (active) { setLeads([]); setLeadsState('error') } })
    }, 250)
    return () => { active = false; window.clearTimeout(timer) }
  }, [businessLineId, createTaskOpen, leadQuery, selectedLead])
  useEffect(() => {
    if (!leadPickerOpen) return
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !leadPickerRef.current?.contains(event.target)) setLeadPickerOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer)
    return () => document.removeEventListener('pointerdown', closeOnOutsidePointer)
  }, [leadPickerOpen])
  useEffect(() => { if (completionTaskId) completionSelectRef.current?.focus() }, [completionTaskId])

  const createTask = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!selectedLead) return
    if (!dueAt) return
    setSaving(true); setError('')
    try {
      const task = await api.tasks.create(selectedLead.id, { title: title.trim(), type: taskTypeValue, dueAt: instantFromOperationDateTimeInput(dueAt) })
      setLeadQuery(''); setSelectedLead(null); setTitle(''); setTaskTypeValue('general'); setDueAt(''); setCreateTaskOpen(false); setOffset(0); setRefreshTick((tick) => tick + 1); setCalendarRefreshTick((tick) => tick + 1)
      if (task.type === 'google_meet') {
        try { await api.googleCalendar.createTaskMeeting(task.id); notifySystemAlert(SYSTEM_ALERT_KIND.success, t('tasks.createdWithMeet')) }
        catch { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('tasks.meetLinkFailed')) }
        setRefreshTick((tick) => tick + 1); setCalendarRefreshTick((tick) => tick + 1)
      } else notifySystemAlert(SYSTEM_ALERT_KIND.success, t('tasks.created'))
    } catch { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('errors.saveTask')) }
    finally { setSaving(false) }
  }
  const createMeetLink = async (taskId: string): Promise<string> => {
    setMeetLinkBusyTaskId(taskId)
    try { const result = await api.googleCalendar.createTaskMeeting(taskId); notifySystemAlert(SYSTEM_ALERT_KIND.success, t('tasks.meetLinkCreated')); setRefreshTick((tick) => tick + 1); setCalendarRefreshTick((tick) => tick + 1); return result.meetingUri }
    catch { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('tasks.meetLinkFailed')); return '' }
    finally { setMeetLinkBusyTaskId('') }
  }
  const openEditTask = (task: TaskDto) => {
    setEditingTask(task)
    setEditTitle(task.title.slice(0, 240))
    setEditType(task.type)
    setEditDueAt(operationDateTimeInputFromBrowserDate(new Date(task.dueAt)))
  }
  const updateTask = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!editingTask || !editDueAt) return
    setEditSaving(true)
    try {
      const updated = await api.tasks.update(editingTask.id, { title: editTitle.trim(), type: editType, dueAt: instantFromOperationDateTimeInput(editDueAt) })
      setEditingTask(null)
      setOffset(0)
      setRefreshTick((tick) => tick + 1)
      setCalendarRefreshTick((tick) => tick + 1)
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t('tasks.updated'))
      if (updated.type === 'google_meet' && !updated.googleMeetUri && !editingTask.googleMeetUri) void createMeetLink(updated.id)
    } catch { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('tasks.updateFailed')) }
    finally { setEditSaving(false) }
  }
  const assignTask = async (task: TaskDto, assignedToUserId: string) => {
    setAssigningTaskId(task.id)
    try {
      await api.tasks.assign(task.id, assignedToUserId || null)
      setRefreshTick((tick) => tick + 1)
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t('tasks.assigned'))
    } catch { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('tasks.assignFailed')) }
    finally { setAssigningTaskId('') }
  }
  const rescheduleForTomorrow = async (task: TaskDto) => {
    const tomorrowAtNine = `${dateTimeInputInOperationTimeZone(operationDayBoundary(1)).slice(0, 10)}T09:00`
    setReschedulingTaskId(task.id)
    try {
      await api.tasks.update(task.id, { title: task.title, type: task.type, dueAt: instantFromOperationDateTimeInput(tomorrowAtNine) })
      setRefreshTick((tick) => tick + 1)
      setCalendarRefreshTick((tick) => tick + 1)
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t('tasks.rescheduledTomorrow'))
    } catch { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('tasks.updateFailed')) }
    finally { setReschedulingTaskId('') }
  }
  const cancelTask = async (task: TaskDto) => {
    await api.tasks.cancel(task.id)
    setCancellingTask(null)
    setOffset(0)
    setRefreshTick((tick) => tick + 1)
    setCalendarRefreshTick((tick) => tick + 1)
    notifySystemAlert(SYSTEM_ALERT_KIND.success, t('tasks.cancelled'))
  }
  const complete = async (event: React.FormEvent, task: TaskDto) => {
    event.preventDefault(); setError('')
    if (followUpTitle.trim().length < 2 || !followUpDueAt) return
    setCompletionSaving(true)
    try {
      await api.tasks.complete(task.id, { result: completionResult, resultNote: completionNote.trim() || undefined, followUp: { title: followUpTitle.trim(), dueAt: instantFromOperationDateTimeInput(followUpDueAt) } })
      setCompletionTaskId(''); setCompletionNote(''); setFollowUpTitle(''); setFollowUpDueAt(''); setCompletionResult('completed'); if (!taskId) setOffset(0); setRefreshTick((tick) => tick + 1); setCalendarRefreshTick((tick) => tick + 1)
    }
    catch { setError(t('errors.completeTask')) }
    finally { setCompletionSaving(false) }
  }
  const dateLabel = (value: string) => formatOperationDateTime(value, i18n.language)
  const openCreateTask = (date?: Date) => {
    setLeadQuery(''); setLeadPickerOpen(false); setSelectedLead(null); setLeads([]); setLeadResultTotal(0); setLeadsState('idle')
    setDueAt(date ? operationDateTimeInputFromBrowserDate(date) : '')
    setCreateTaskOpen(true)
  }
  const chooseLead = (lead: LeadDto) => {
    setLeadPickerOpen(false)
    setSelectedLead(lead)
    setLeadQuery(`${lead.accountName}${lead.contactName ? ` — ${lead.contactName}` : ''}`)
    setLeads([])
    setLeadsState('idle')
  }
  const leadPickerId = 'task-lead-search'
  const leadListId = 'task-lead-search-results'
  const leadResultsVisible = leadPickerOpen && !selectedLead && leadQuery.trim().length >= 2
  const changeBusinessLine = (nextBusinessLineId: string) => {
    setOffset(0)
    setSelectedLead(null)
    setLeadQuery('')
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      if (nextBusinessLineId) next.set('businessLineId', nextBusinessLineId)
      else next.delete('businessLineId')
      next.delete('taskId')
      return next
    }, { replace: true })
  }

  return <section className="leads-page tasks-page">
    <header className="leads-heading"><div><p className="eyebrow">{t('tasks.eyebrow')}</p><h2>{t('tasks.title')}</h2><p className="muted">{t('tasks.description')}</p></div>
      <div className="task-header-actions">
        {pageView === 'list' ? <>
          <Button type="button" onClick={() => setPageView('calendar')}><CalendarDays size={16} aria-hidden="true" />{t('tasks.calendar.show')}</Button>
          <Button type="button" variant="primary" onClick={() => openCreateTask()}><Plus size={16} />{t('tasks.newTask')}</Button>
        </> : <Button type="button" onClick={() => setPageView('list')}><ListTodo size={16} aria-hidden="true" />{t('tasks.calendar.showList')}</Button>}
        {lastRefreshedAt && pageView === 'list' && <span className="workspace-last-refreshed" aria-live="polite">{t('common.updatedAt', { time: formatOperationDateTime(lastRefreshedAt, i18n.language, { timeStyle: 'short' }) })}</span>}
        <Button type="button" className="refresh" onClick={() => pageView === 'calendar' ? setCalendarRefreshTick((tick) => tick + 1) : void refresh()} aria-label={t('tasks.refresh')}><RefreshCw size={16} /></Button>
      </div>
    </header>
    {pageView === 'list' && <Tabs className="task-views" role="tablist" aria-label={t('tasks.views')} onKeyDown={handleTabListKeyDown}>
      {(['overdue', 'today', 'upcoming'] as const).map((item) => <Button key={item} role="tab" aria-selected={view === item} tabIndex={view === item ? 0 : -1} className={`${view === item ? 'selected' : ''}${item === 'overdue' && (viewCounts[item] ?? 0) > 0 ? ' has-overdue' : ''}`} onClick={() => { setView(item); setOffset(0); if (taskId) { const next = new URLSearchParams(searchParams); next.delete('taskId'); setSearchParams(next, { replace: true }) } }}>{t(`tasks.${item}`)}{viewCounts[item] !== undefined && <span className="task-view-count">{viewCounts[item]}</span>}</Button>)}
    </Tabs>}
    <Modal open={createTaskOpen} onOpenChange={setCreateTaskOpen} title={t('tasks.newTask')} description={t('tasks.newTaskHint')} closeLabel={t('common.close')} className="task-create-modal">
    <form className="task-form" onSubmit={createTask}>
      <div className="task-fields">
        <div className="task-lead-picker" ref={leadPickerRef}>
          <label htmlFor={leadPickerId}>{t('tasks.lead')}</label>
          <div className={`task-lead-picker-input${selectedLead ? ' has-selection' : ''}`}>
            <Search size={16} aria-hidden="true" />
            <TextField
              id={leadPickerId}
              type="search"
              maxLength={120}
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={leadResultsVisible && leadsState === 'ready' && leads.length > 0}
              aria-controls={leadResultsVisible && leadsState === 'ready' && leads.length > 0 ? leadListId : undefined}
              aria-activedescendant={leadsState === 'ready' && leads[activeLeadOption] ? `task-lead-option-${leads[activeLeadOption].id}` : undefined}
              value={leadQuery}
              onFocus={() => setLeadPickerOpen(true)}
              onChange={(event) => { setLeadPickerOpen(true); setLeadQuery(event.target.value); setSelectedLead(null); setLeads([]); setLeadResultTotal(0); setActiveLeadOption(0) }}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown' && leadsState === 'ready' && leads.length) { event.preventDefault(); setActiveLeadOption((index) => Math.min(index + 1, leads.length - 1)) }
                if (event.key === 'ArrowUp' && leadsState === 'ready' && leads.length) { event.preventDefault(); setActiveLeadOption((index) => Math.max(index - 1, 0)) }
                if (event.key === 'Enter' && leadsState === 'ready' && leads[activeLeadOption] && leadResultsVisible) { event.preventDefault(); chooseLead(leads[activeLeadOption]) }
                if (event.key === 'Escape' && leadResultsVisible) { event.preventDefault(); setLeadPickerOpen(false) }
              }}
              placeholder={t('tasks.leadSearchPlaceholder')}
              autoComplete="off"
              required
            />
            {selectedLead && <IconButton className="task-lead-clear" label={t('tasks.clearLead')} onClick={() => { setSelectedLead(null); setLeadQuery(''); setLeads([]); setLeadsState('idle'); setLeadPickerOpen(false) }}><X size={15} aria-hidden="true" /></IconButton>}
          </div>
          {selectedLead && <small className="task-lead-selected">{selectedLead.businessLineId ? businessLines.find((line) => line.id === selectedLead.businessLineId)?.name : null}{selectedLead.phone ? ` · ${selectedLead.phone}` : ''}</small>}
          {!selectedLead && leadQuery.trim().length < 2 && <small className="task-lead-hint">{t('tasks.leadSearchHint')}</small>}
          {leadResultsVisible && <>
            {leadsState === 'loading' && <div className="task-lead-results task-lead-result-state" role="status"><LoaderCircle size={15} aria-hidden="true" />{t('tasks.leadSearching')}</div>}
            {leadsState === 'error' && <div className="task-lead-results task-lead-result-state is-error" role="alert">{t('errors.loadLeads')}</div>}
            {leadsState === 'ready' && leads.length === 0 && <div className="task-lead-results task-lead-result-state">{t('tasks.leadSearchNoResults')}</div>}
            {leadsState === 'ready' && leads.length > 0 && <div id={leadListId} className="task-lead-results" role="listbox" aria-label={t('tasks.leadSearchResults')}>
            {leads.map((lead, index) => {
              const businessLineName = lead.businessLineId ? businessLines.find((line) => line.id === lead.businessLineId)?.name : ''
              return <Button
              key={lead.id}
              id={`task-lead-option-${lead.id}`}
              type="button"
              role="option"
              aria-selected={index === activeLeadOption}
              className={`task-lead-option${index === activeLeadOption ? ' is-active' : ''}`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => chooseLead(lead)}
            >
              <span className="task-lead-option-copy">
                <strong><Building2 size={14} aria-hidden="true" />{lead.accountName}</strong>
                <small><UserRound size={13} aria-hidden="true" />{lead.contactName || t('tasks.noLeadContact')}</small>
              </span>
              <span className="task-lead-option-meta">
                {businessLineName && <span className="task-lead-option-line">{businessLineName}</span>}
                {lead.phone && <small><Phone size={12} aria-hidden="true" />{lead.phone}</small>}
              </span>
            </Button>
            })}
            {leadsState === 'ready' && leadResultTotal > leads.length && <small className="task-lead-result-hint">{t('tasks.leadSearchRefine')}</small>}
            </div>}
          </>}
        </div>
        <label>{t('tasks.action')}<TextField value={title} onChange={(event) => setTitle(event.target.value)} minLength={2} maxLength={240} placeholder={t('tasks.actionPlaceholder')} required /></label>
        <label>{t('tasks.typeLabel')}<SelectField value={taskTypeValue} onChange={(event) => setTaskTypeValue(event.target.value as TaskDto['type'])}>{TASK_TYPES.map((type) => <option key={type} value={type}>{t(`tasks.types.${type}`)}</option>)}</SelectField>{taskTypeValue === 'google_meet' && <small>{t('tasks.googleMeetHint')}</small>}</label>
        <label>{t('tasks.dueAt')}<CalendarField mode="datetime-local" value={dueAt} onValueChange={(value) => setDueAt(value)} required /></label>
        <Button variant="primary" disabled={saving || !selectedLead}>{saving ? t('common.saving') : t('tasks.addTask')}</Button>
      </div>
    </form>
    </Modal>
    <Modal open={Boolean(editingTask)} onOpenChange={(open) => { if (!open && !editSaving) setEditingTask(null) }} title={t('tasks.edit')} description={t('tasks.editHint')} closeLabel={t('common.close')} className="task-edit-modal">
      <form className="task-edit-form" onSubmit={(event) => void updateTask(event)}>
        <label>{t('tasks.action')}<TextField value={editTitle} onChange={(event) => setEditTitle(event.target.value)} minLength={2} maxLength={240} required /></label>
        <label>{t('tasks.typeLabel')}<SelectField value={editType} onChange={(event) => setEditType(event.target.value as TaskDto['type'])}>{TASK_TYPES.map((type) => <option key={type} value={type}>{t(`tasks.types.${type}`)}</option>)}</SelectField>{editType === 'google_meet' && !editingTask?.googleMeetUri && <small>{t('tasks.googleMeetHint')}</small>}</label>
        <label>{t('tasks.dueAt')}<CalendarField mode="datetime-local" value={editDueAt} onValueChange={(value) => setEditDueAt(value)} required /></label>
        <div className="task-edit-actions"><Button type="button" disabled={editSaving} onClick={() => setEditingTask(null)}>{t('common.cancel')}</Button><Button type="submit" variant="primary" disabled={editSaving}>{editSaving ? t('common.saving') : t('tasks.saveChanges')}</Button></div>
      </form>
    </Modal>
    <ConfirmDialog open={Boolean(cancellingTask)} title={t('tasks.cancelTask')} description={t('tasks.cancelConfirm', { title: cancellingTask?.title ?? '' })} confirmLabel={t('tasks.cancelTask')} pendingLabel={t('common.saving')} cancelLabel={t('common.cancel')} closeLabel={t('common.close')} destructive onOpenChange={(open) => { if (!open) setCancellingTask(null) }} onConfirm={() => cancellingTask ? cancelTask(cancellingTask) : undefined} />
    {pageView === 'calendar' && <TaskCalendar
      tasks={calendarTasks}
      holidays={holidayCalendar}
      loading={calendarLoading}
      error={calendarError}
      total={calendarTotal}
      truncated={calendarTruncated}
      holidayError={holidayCalendarError ? t('tasks.calendar.holidayError') : ''}
      search={search}
      typeFilter={typeFilter}
      businessLines={businessLines}
      businessLineId={businessLineId ?? ''}
      onRangeChange={(nextRange) => setCalendarRange(nextRange)}
      onCreateTask={() => openCreateTask()}
      onCreateTaskAt={openCreateTask}
      meetLinkBusyTaskId={meetLinkBusyTaskId}
      onCreateMeet={createMeetLink}
      onSearchChange={(value) => { setSearch(value); setOffset(0) }}
      onTypeFilterChange={(value) => { setTypeFilter(value); setOffset(0) }}
      onBusinessLineChange={changeBusinessLine}
    />}
    {pageView === 'list' && <>
    {error && tasks.length > 0 && <WorkspaceState kind="error" compact message={error} detail={t('table.resultsRetained')} />}
    <div key={view} className="lead-list-panel task-list" role="tabpanel" aria-label={t(`tasks.${view}`)}>
      <div className="lead-list-toolbar"><div><h3>{t(`tasks.${view}`)}</h3><p>{taskId ? t('tasks.selectedTask') : t('tasks.count', { count: total })}</p></div><CalendarClock size={18} /></div>
      <div className="task-list-controls">
        <label>{t('businessLines.title')}<SelectField value={businessLineId ?? ''} onChange={(event) => changeBusinessLine(event.target.value)}><option value="">{t('businessLines.allLines')}</option>{businessLines.map((line) => <option key={line.id} value={line.id}>{line.name}</option>)}</SelectField></label>
        {canManageTasks && <label>{t('tasks.ownerFilter')}<SelectField value={assigneeFilter} onChange={(event) => { setAssigneeFilter(event.target.value); setOffset(0) }}><option value="">{t('tasks.allOwners')}</option><option value="unassigned">{t('tasks.unassigned')}</option>{assignees.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</SelectField></label>}
        <label>{t('tasks.search')}<TextField type="search" value={search} onChange={(event) => { setSearch(event.target.value); setOffset(0) }} placeholder={t('tasks.searchHint')} /></label>
        <label>{t('tasks.typeLabel')}<SelectField value={typeFilter} onChange={(event) => { setTypeFilter(event.target.value as TaskDto['type'] | ''); setOffset(0) }}><option value="">{t('tasks.allTypes')}</option>{TASK_TYPES.map((type) => <option key={type} value={type}>{t(`tasks.types.${type}`)}</option>)}</SelectField></label>
        <label>{t('tasks.sortBy')}<SelectField value={sortBy} onChange={(event) => { setSortBy(event.target.value as typeof sortBy); setOffset(0) }}><option value="dueAt">{t('tasks.sort.dueAt')}</option><option value="title">{t('tasks.sort.title')}</option><option value="accountName">{t('tasks.sort.accountName')}</option><option value="contactName">{t('tasks.sort.contactName')}</option></SelectField></label>
        <IconButton className="task-sort-direction" label={t(sortDirection === 'asc' ? 'tasks.sortDescending' : 'tasks.sortAscending')} onClick={() => { setSortDirection((direction) => direction === 'asc' ? 'desc' : 'asc'); setOffset(0) }}>{sortDirection === 'asc' ? <ArrowUp size={15} /> : <ArrowDown size={15} />}</IconButton>
      </div>
      {canManageTasks && <section className="task-workload" aria-label={t('tasks.ownerWorkload')}><header><h4>{t('tasks.ownerWorkload')}</h4><span>{t('tasks.ownerWorkloadHint')}</span></header>{workloadLoading ? <WorkspaceState kind="loading" compact message={t('common.loading')} /> : workloadFailed ? <WorkspaceState kind="error" compact message={t('tasks.ownerWorkloadFailed')} /> : workload && workload.length > 0 ? <div className="task-workload-list">{workload.map((item) => <Button key={item.userId ?? 'unassigned'} type="button" className={assigneeFilter === (item.userId ?? 'unassigned') ? 'is-selected' : ''} aria-pressed={assigneeFilter === (item.userId ?? 'unassigned')} onClick={() => { setAssigneeFilter((current) => current === (item.userId ?? 'unassigned') ? '' : item.userId ?? 'unassigned'); setOffset(0) }}><strong>{item.userName ?? t('tasks.unassigned')}</strong><span>{t('tasks.openForOwner', { count: item.openCount })}</span><span>{t('tasks.overdueForOwner', { count: item.overdueCount })}</span><span>{t('tasks.dueTodayForOwner', { count: item.dueTodayCount })}</span><span>{t('tasks.upcomingForOwner', { count: item.nextSevenDaysCount })}</span></Button>)}</div> : workload && <p className="task-workload-empty">{t('tasks.noOpenTasks')}</p>}</section>}
      {loading && tasks.length > 0 && <WorkspaceState kind="stale" compact message={t('table.refreshingResults')} detail={t('table.showingPreviousResults')} />}
      {loading && tasks.length === 0 ? <ul className="task-items">{Array.from({ length: 6 }, (_, i) => <li key={i} className="task-item--skeleton" aria-hidden="true"><span className="skeleton task-skeleton-time" style={{ width: [100,90,110,95,105,88][i] }} /><span className="task-copy"><span className="skeleton task-skeleton-title" style={{ width: `${[70,55,68,80,60,72][i]}%` }} /><span className="skeleton task-skeleton-sub" style={{ width: `${[55,70,60,50,65,58][i]}%` }} /></span></li>)}</ul> : tasks.length === 0 ? error ? <WorkspaceState kind="error" message={error} /> : <WorkspaceState kind="empty" message={debouncedSearch ? t('tasks.noSearchResults') : t(`tasks.empty.${view}`)} detail={debouncedSearch ? t('tasks.noSearchResultsHint') : t('tasks.emptyHint')} /> : <ul className="task-items">{tasks.map((task) => { const isOverdue = task.status === 'open' && new Date(task.dueAt) < new Date(); return <li key={task.id} className={isOverdue ? 'overdue' : ''}>
        <div className="task-time">{isOverdue && <CircleAlert size={15} />}{dateLabel(task.dueAt)}</div><div className="task-copy"><div className="task-title-line"><strong>{task.title}</strong><span className={`task-type-badge is-${task.type}`}>{t(`tasks.types.${task.type}`)}</span></div><span>{task.accountName} · {task.contactName ?? t('tasks.noLeadContact')}</span><span className="task-context-line">{task.assignedToName ? t('tasks.ownerValue', { name: task.assignedToName }) : t('tasks.unassigned')}{task.opportunityName ? ` · ${task.opportunityName}${task.opportunityStage ? ` · ${t(`pipeline.stages.${task.opportunityStage}`, { defaultValue: task.opportunityStage })}` : ''}` : ''}{task.conversationAutomationMode ? ` · ${t(`tasks.conversationMode.${task.conversationAutomationMode}`, { defaultValue: task.conversationAutomationMode })}` : ''}</span>{task.sourceConversationId && task.conversationLastMessageAt && task.updatedAt && new Date(task.conversationLastMessageAt).getTime() > new Date(task.updatedAt).getTime() && <span className="task-review-signal"><CircleAlert size={14} />{t('tasks.conversationChanged')}</span>}{task.conversationSummary && <p className="task-conversation-summary"><strong>{t('tasks.conversationSummary')}:</strong> {task.conversationSummary}</p>}</div>
        <div className="task-item-actions">{canManageTasks && task.status === 'open' && <SelectField className="task-owner-select" aria-label={t('tasks.assignFor', { title: task.title })} value={task.assignedToUserId ?? ''} disabled={assigningTaskId === task.id} onChange={(event) => void assignTask(task, event.target.value)}><option value="">{t('tasks.unassigned')}</option>{assignees.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</SelectField>}{task.googleMeetUri && <a className="task-meet-link" href={task.googleMeetUri} target="_blank" rel="noreferrer">{t('tasks.openGoogleMeet')}</a>}{task.type === 'google_meet' && !task.googleMeetUri && <Button type="button" disabled={meetLinkBusyTaskId === task.id} onClick={() => void createMeetLink(task.id)}>{meetLinkBusyTaskId === task.id ? t('tasks.creatingMeetLink') : t('tasks.createMeetLink')}</Button>}{task.sourceConversationId && <Button type="button" onClick={() => { if (task.sourceConversationId) onOpenInbox(task.sourceConversationId) }}><MessageSquareText size={14} aria-hidden="true" />{t('tasks.openConversation')}</Button>}{task.status === 'open' && isOverdue && <Button type="button" disabled={reschedulingTaskId === task.id} onClick={() => void rescheduleForTomorrow(task)}><CalendarClock size={14} aria-hidden="true" />{reschedulingTaskId === task.id ? t('tasks.reschedulingTomorrow') : t('tasks.rescheduleTomorrow')}</Button>}{task.status === 'open' && <><IconButton label={t('tasks.editFor', { title: task.title })} onClick={() => openEditTask(task)}><Pencil size={16} aria-hidden="true" /></IconButton><IconButton className="task-cancel" label={t('tasks.cancelFor', { title: task.title })} onClick={() => setCancellingTask(task)}><Trash2 size={16} aria-hidden="true" /></IconButton></>}{task.status !== 'open' ? <span className={`task-status-label is-${task.status}`}>{t(`tasks.status.${task.status}`)}</span> : completionTaskId !== task.id && <IconButton className="task-complete" label={t('tasks.completeFor', { title: task.title })} onClick={() => { setCompletionTaskId(task.id); setCompletionResult('completed'); setCompletionNote(''); setFollowUpTitle(task.title); setFollowUpDueAt(`${dateTimeInputInOperationTimeZone(operationDayBoundary(1)).slice(0, 10)}T09:00`) }}><Check size={17} /></IconButton>}</div>
        {completionTaskId === task.id && <form className="task-completion-form" onSubmit={(event) => void complete(event, task)}>
          <header className="task-completion-heading"><div><h4>{t('taskCompletion.heading')}</h4><p>{task.title}</p></div></header>
          <label>{t('taskCompletion.result')}<SelectField ref={completionSelectRef} value={completionResult} onChange={(event) => setCompletionResult(event.target.value as typeof completionResult)}><option value="completed">{t('taskCompletion.results.completed')}</option><option value="contacted">{t('taskCompletion.results.contacted')}</option><option value="no_response">{t('taskCompletion.results.no_response')}</option><option value="follow_up">{t('taskCompletion.results.follow_up')}</option></SelectField></label>
          <label>{t('taskCompletion.resultNote')}<TextareaField value={completionNote} onChange={(event) => setCompletionNote(event.target.value)} maxLength={2000} /></label>
          <section className="task-follow-up"><header><CalendarClock size={17} aria-hidden="true" /><div><h5>{t('taskCompletion.nextTask')}</h5><p>{t('taskCompletion.followUpRequired')}</p></div></header><div className="task-follow-up-fields"><label>{t('taskCompletion.followUpTitle')}<TextField value={followUpTitle} onChange={(event) => setFollowUpTitle(event.target.value)} minLength={2} maxLength={240} required /></label><label>{t('taskCompletion.followUpDueAt')}<CalendarField mode="datetime-local" value={followUpDueAt} onValueChange={(value) => setFollowUpDueAt(value)} min={dateTimeInputInOperationTimeZone(new Date().toISOString())} required /></label></div></section>
          <div className="task-completion-actions"><Button type="button" onClick={() => setCompletionTaskId('')}>{t('common.cancel')}</Button><Button variant="primary" disabled={completionSaving || followUpTitle.trim().length < 2 || !followUpDueAt}>{completionSaving ? t('common.saving') : t('taskCompletion.saveResult')}</Button></div>
        </form>}
      </li> })}</ul>}
      <footer className="task-pagination"><span>{t('table.range', { from: total ? offset + 1 : 0, to: Math.min(offset + pageSize, total), total })}</span><label>{t('table.rowsPerPage')}<SelectField value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setOffset(0) }}><option value={10}>10</option><option value={25}>25</option><option value={50}>50</option><option value={100}>100</option></SelectField></label><div><Button type="button" aria-label={t('table.previous')} onClick={() => setOffset(Math.max(0, offset - pageSize))} disabled={loading || offset === 0}><ChevronLeft size={16} aria-hidden="true" /></Button><PaginationPages page={Math.floor(offset / pageSize) + 1} pageCount={Math.max(1, Math.ceil(total / pageSize))} onPageChange={(page) => setOffset((page - 1) * pageSize)} disabled={loading} /><Button type="button" aria-label={t('table.next')} onClick={() => setOffset(offset + pageSize)} disabled={loading || !hasNextPage}><ChevronRight size={16} aria-hidden="true" /></Button></div></footer>
    </div>
    </>}
  </section>
}
