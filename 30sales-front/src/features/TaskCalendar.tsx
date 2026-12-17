import { useCallback, useMemo, useRef, useState } from 'react'
import FullCalendar, { type CalendarRef } from '@fullcalendar/react'
import classicThemePlugin from '@fullcalendar/react/themes/classic'
import dayGridPlugin from '@fullcalendar/react/daygrid'
import interactionPlugin from '@fullcalendar/react/interaction'
import timeGridPlugin from '@fullcalendar/react/timegrid'
import ptBrLocale from '@fullcalendar/react/locales/pt-br'
import '@fullcalendar/react/skeleton.css'
import '@fullcalendar/react/themes/classic/theme.css'
import '@fullcalendar/react/themes/classic/palette.css'
import { CalendarDays, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button, SelectField, TextField } from '../components/ui/FormControls'
import { Modal } from '../components/ui/Modal'
import { WorkspaceState } from '../components/ui/WorkspaceState'
import { TASK_TYPES, type BusinessLineDto, type CampaignNoSendDateDto, type TaskDto } from '../lib/api'
import { formatOperationDateTime, instantFromOperationDateTimeInput, instantToBrowserDateInOperationTimeZone, operationDateTimeInputFromBrowserDate } from '../lib/dateTime'
import './TaskCalendar.css'

const CALENDAR_PLUGINS = [classicThemePlugin, dayGridPlugin, interactionPlugin, timeGridPlugin]
const TASK_CALENDAR_COLORS: Record<TaskDto['type'], string> = {
  general: '#e4effa',
  follow_up: '#e0f1e7',
  call: '#e3ecff',
  meeting: '#dff2e9',
  google_meet: '#d7f0e8',
  email: '#eee8fa',
  message: '#e0f3f5',
  research: '#f4eadc',
}
const TASK_CALENDAR_TEXT_COLORS: Record<TaskDto['type'], string> = {
  general: '#2c537a',
  follow_up: '#17623c',
  call: '#1e4f99',
  meeting: '#145c45',
  google_meet: '#0f684d',
  email: '#57408c',
  message: '#11606a',
  research: '#70491d',
}

type CalendarRange = { start: string; end: string }

function dateKey(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function isTaskDto(value: unknown): value is TaskDto {
  if (!value || typeof value !== 'object') return false
  const task = value as Partial<TaskDto>
  return typeof task.id === 'string' && typeof task.title === 'string' && typeof task.type === 'string' && typeof task.dueAt === 'string'
}

export function TaskCalendar({
  tasks,
  holidays,
  loading,
  error,
  total,
  truncated,
  holidayError,
  search,
  typeFilter,
  businessLines,
  businessLineId,
  onRangeChange,
  onCreateTask,
  onCreateTaskAt,
  meetLinkBusyTaskId,
  onCreateMeet,
  onSearchChange,
  onTypeFilterChange,
  onBusinessLineChange,
}: {
  tasks: TaskDto[]
  holidays: CampaignNoSendDateDto[]
  loading: boolean
  error: string
  total: number
  truncated: boolean
  holidayError: string
  search: string
  typeFilter: TaskDto['type'] | ''
  businessLines: BusinessLineDto[]
  businessLineId: string
  onRangeChange: (range: CalendarRange) => void
  onCreateTask: () => void
  onCreateTaskAt: (date: Date) => void
  meetLinkBusyTaskId: string
  onCreateMeet: (taskId: string) => Promise<string>
  onSearchChange: (value: string) => void
  onTypeFilterChange: (value: TaskDto['type'] | '') => void
  onBusinessLineChange: (value: string) => void
}) {
  const { t, i18n } = useTranslation()
  const calendarRef = useRef<CalendarRef>(null)
  const [selectedTask, setSelectedTask] = useState<TaskDto | null>(null)
  const [initialCalendarView] = useState<'timeGridDay' | 'timeGridWeek'>(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 720px)').matches ? 'timeGridDay' : 'timeGridWeek')
  const locale = i18n.language
  const isPortuguese = locale.toLowerCase().startsWith('pt')
  const holidayByDate = useMemo(() => new Map(holidays.map((holiday) => [holiday.date, holiday])), [holidays])
  const events = useMemo(() => tasks.map((task) => ({
    id: task.id,
    title: task.title,
    displayTitle: [task.title, task.accountName, task.contactName, task.businessLineName, t(`tasks.types.${task.type}`)].filter(Boolean).join(' · '),
    start: instantToBrowserDateInOperationTimeZone(task.dueAt),
    backgroundColor: TASK_CALENDAR_COLORS[task.type],
    borderColor: TASK_CALENDAR_COLORS[task.type],
    textColor: TASK_CALENDAR_TEXT_COLORS[task.type],
    classNames: [`task-calendar-event--${task.type}`],
    extendedProps: { task },
  })), [t, tasks])

  const classesForDate = useCallback((date: Date) => {
    const holiday = holidayByDate.get(dateKey(date))
    if (holiday) return 'task-calendar-date--holiday'
    if (date.getDay() === 6) return 'task-calendar-date--saturday'
    if (date.getDay() === 0) return 'task-calendar-date--sunday'
    return undefined
  }, [holidayByDate])

  const handleDatesSet = useCallback((range: { start: Date; end: Date }) => {
    onRangeChange({ start: instantFromOperationDateTimeInput(operationDateTimeInputFromBrowserDate(range.start)), end: instantFromOperationDateTimeInput(operationDateTimeInputFromBrowserDate(range.end)) })
  }, [onRangeChange])

  const eventContent = useCallback((info: { timeText: string; event: { title: string; extendedProps: Record<string, unknown> }; view: { type: string } }) => {
    const taskValue: unknown = info.event.extendedProps.task
    if (!isTaskDto(taskValue)) return <strong>{info.event.title}</strong>
    const task = taskValue
    const compact = info.view.type === 'dayGridMonth'
    const timeGrid = info.view.type.startsWith('timeGrid')
    return <div className={`task-calendar-event-content${compact ? ' is-compact' : ''}${timeGrid ? ' is-time-compact' : ''}`} title={String(info.event.extendedProps.displayTitle ?? info.event.title)}>
      <span className="task-calendar-event-time">{info.timeText}</span>
      <strong>{info.event.title}</strong>
      <span className="task-calendar-event-account">{task.accountName}</span>
      {task.businessLineName && <span className="task-calendar-event-line">{task.businessLineName}</span>}
      <span className="task-calendar-event-type">{t(`tasks.types.${task.type}`)}</span>
      {!compact && task.contactName && <span className="task-calendar-event-contact">{task.contactName}</span>}
    </div>
  }, [t])

  const dayHeaderContent = useCallback((info: { date: Date; text: string }) => {
    const holiday = holidayByDate.get(dateKey(info.date))
    return <span className="task-calendar-day-heading">
      <span>{info.text}</span>
      {holiday && <small title={t('tasks.calendar.holidayNamed', { name: holiday.name })}>{holiday.name}</small>}
    </span>
  }, [holidayByDate, t])

  const dayCellContent = useCallback((info: { date: Date; dayNumberText: string; view: { type: string } }) => {
    const holiday = holidayByDate.get(dateKey(info.date))
    return <span className="task-calendar-day-number">
      <span>{info.dayNumberText}</span>
      {holiday && info.view.type === 'dayGridMonth' && <small title={t('tasks.calendar.holidayNamed', { name: holiday.name })}>{holiday.name}</small>}
    </span>
  }, [holidayByDate, t])

  const handleEventClick = useCallback((info: { event: { extendedProps: Record<string, unknown> }; jsEvent: { preventDefault: () => void } }) => {
    info.jsEvent.preventDefault()
    const task = info.event.extendedProps.task
    if (isTaskDto(task)) setSelectedTask(task)
  }, [])

  const handleDateClick = useCallback((info: { date: Date; allDay: boolean }) => {
    const date = new Date(info.date)
    if (info.allDay) date.setHours(9, 0, 0, 0)
    onCreateTaskAt(date)
  }, [onCreateTaskAt])

  const meetingCount = tasks.filter((task) => task.type === 'meeting' || task.type === 'google_meet').length
  const fullCalendarLocale = isPortuguese ? ptBrLocale : 'en'

  return <section className="task-calendar-panel" aria-label={t('tasks.calendar.title')}>
    <header className="task-calendar-summary">
      <div className="task-calendar-summary-title">
        <span className="task-calendar-mark" aria-hidden="true" />
        <div>
          <h3>{t('tasks.calendar.title')}</h3>
          <p>{t('tasks.calendar.description')}</p>
        </div>
      </div>
      <div className="task-calendar-summary-counts" aria-live="polite">
        <span><strong>{total.toLocaleString(locale)}</strong> {t('tasks.calendar.activityCount', { count: total })}</span>
        <span className="task-calendar-summary-meetings"><strong>{meetingCount.toLocaleString(locale)}</strong> {t('tasks.calendar.meetingCount', { count: meetingCount })}</span>
      </div>
    </header>

    <div className="task-calendar-toolbar">
      <div className="task-calendar-filters">
        <SelectField value={businessLineId} onChange={(event) => onBusinessLineChange(event.target.value)} aria-label={t('businessLines.title')}>
          <option value="">{t('businessLines.allLines')}</option>
          {businessLines.map((line) => <option key={line.id} value={line.id}>{line.name}</option>)}
        </SelectField>
        <TextField type="search" value={search} onChange={(event) => onSearchChange(event.target.value)} placeholder={t('tasks.searchHint')} aria-label={t('tasks.search')} />
        <SelectField value={typeFilter} onChange={(event) => onTypeFilterChange(event.target.value as TaskDto['type'] | '')} aria-label={t('tasks.typeLabel')}>
          <option value="">{t('tasks.allTypes')}</option>
          {TASK_TYPES.map((type) => <option key={type} value={type}>{t(`tasks.types.${type}`)}</option>)}
        </SelectField>
      </div>
      <div className="task-calendar-toolbar-actions">
        <p>{t('tasks.calendar.createHint')}</p>
        <Button type="button" className="task-calendar-create" onClick={onCreateTask}><Plus size={16} aria-hidden="true" />{t('tasks.calendar.createTask')}</Button>
      </div>
    </div>

    <div className="task-calendar-legend" aria-label={t('tasks.calendar.legend')}>
      <span><i className="task-calendar-legend-saturday" />{t('tasks.calendar.saturday')}</span>
      <span><i className="task-calendar-legend-sunday" />{t('tasks.calendar.sunday')}</span>
      <span><i className="task-calendar-legend-holiday" />{t('tasks.calendar.holiday')}</span>
      {TASK_TYPES.map((type) => <span className="task-calendar-event-key" key={type}><i style={{ backgroundColor: TASK_CALENDAR_TEXT_COLORS[type] }} />{t(`tasks.types.${type}`)}</span>)}
    </div>

    {holidayError && <WorkspaceState kind="partial" compact message={holidayError} />}
    {error && tasks.length > 0 && <p className="task-calendar-notice is-error" role="alert">{error}</p>}
    {truncated && <p className="task-calendar-notice" role="status">{t('tasks.calendar.truncated', { shown: tasks.length, total })}</p>}
    {loading && tasks.length === 0 && <div className="task-calendar-sk-loading" aria-hidden="true"><span className="skeleton task-cal-sk-bar" /><span className="skeleton task-cal-sk-bar" style={{ width: '55%' }} /></div>}
    {error && tasks.length === 0 ? <p className="task-calendar-empty is-error" role="alert">{error}</p> : null}
    {!loading && !error && total === 0 && <div className="task-calendar-empty" role="status"><CalendarDays size={16} aria-hidden="true" /><span><strong>{t('tasks.calendar.empty')}</strong><small>{t('tasks.calendar.emptyHint')}</small></span></div>}

    <div className="task-calendar-layout" aria-busy={loading}>
      <div className="task-calendar-shell">
      <FullCalendar
        ref={calendarRef}
        plugins={CALENDAR_PLUGINS}
        initialView={initialCalendarView}
        initialDate={instantToBrowserDateInOperationTimeZone(new Date().toISOString())}
        locale={fullCalendarLocale}
        firstDay={1}
        headerToolbar={{ left: 'prev,next today', center: 'title', right: 'timeGridDay,timeGridWeek,dayGridMonth' }}
        events={events}
        datesSet={handleDatesSet}
        dayCellClass={(info: { date: Date }) => classesForDate(info.date)}
        dayHeaderClass={(info: { date: Date }) => classesForDate(info.date)}
        dayCellTopContent={dayCellContent}
        dayHeaderContent={dayHeaderContent}
        eventContent={eventContent}
        eventClick={handleEventClick}
        dateClick={handleDateClick}
        eventDisplay="block"
        eventTimeFormat={{ hour: '2-digit', minute: '2-digit', hour12: false }}
        nowIndicator
        scrollTime="08:00:00"
        slotDuration="00:30:00"
        height="760px"
        dayMaxEvents={4}
        moreLinkClick="day"
        editable={false}
        eventStartEditable={false}
        eventDurationEditable={false}
      />
      </div>
    </div>
    <Modal
      open={selectedTask !== null}
      onOpenChange={(open) => { if (!open) setSelectedTask(null) }}
      title={selectedTask?.title ?? ''}
      description={t('tasks.calendar.taskDetails')}
      closeLabel={t('common.close')}
      className="task-calendar-detail-modal"
    >
      {selectedTask && <div className="task-calendar-detail">
        <div className="task-calendar-detail-meta">
          <span>{t(`tasks.types.${selectedTask.type}`)}</span>
          <span className={`task-calendar-detail-status is-${selectedTask.status}`}>{t(selectedTask.status === 'open' ? 'tasks.calendar.openStatus' : `tasks.status.${selectedTask.status}`)}</span>
        </div>
        <dl>
          <div><dt>{t('tasks.dueAt')}</dt><dd>{formatOperationDateTime(selectedTask.dueAt, locale, { dateStyle: 'full', timeStyle: 'short' })}</dd></div>
          <div><dt>{t('tasks.calendar.account')}</dt><dd>{selectedTask.accountName}</dd></div>
          {selectedTask.contactName && <div><dt>{t('tasks.calendar.contact')}</dt><dd>{selectedTask.contactName}</dd></div>}
          {selectedTask.googleMeetUri && <div><dt>{t('tasks.types.google_meet')}</dt><dd><a href={selectedTask.googleMeetUri} target="_blank" rel="noreferrer">{t('tasks.openGoogleMeet')}</a></dd></div>}
          {selectedTask.businessLineName && <div><dt>{t('businessLines.title')}</dt><dd>{selectedTask.businessLineName}</dd></div>}
          {selectedTask.conversationSummary && <div className="task-calendar-detail-summary"><dt>{t('tasks.conversationSummary')}</dt><dd>{selectedTask.conversationSummary}</dd></div>}
          {selectedTask.completionNote && <div className="task-calendar-detail-summary"><dt>{t('taskCompletion.resultNote')}</dt><dd>{selectedTask.completionNote}</dd></div>}
        </dl>
        {selectedTask.type === 'google_meet' && !selectedTask.googleMeetUri && <div className="task-calendar-meet-retry"><p>{t('tasks.meetLinkFailed')}</p><Button type="button" disabled={meetLinkBusyTaskId === selectedTask.id} onClick={() => void onCreateMeet(selectedTask.id).then((meetingUri) => { if (meetingUri) setSelectedTask((task) => task?.id === selectedTask.id ? { ...task, googleMeetUri: meetingUri } : task) })}>{meetLinkBusyTaskId === selectedTask.id ? t('tasks.creatingMeetLink') : t('tasks.createMeetLink')}</Button></div>}
      </div>}
    </Modal>
  </section>
}
