import { Button, IconButton, SelectField, TextField } from '../components/ui/FormControls'
import { notifySystemAlert, SYSTEM_ALERT_KIND } from '../components/ui/SystemAlert'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRight, Check, Clock3, ListTodo, MessageCircle, RefreshCw, Search, ShieldAlert, UserRoundCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { DataTable, type DataTableColumn } from '../components/ui/DataTable'
import { WorkspaceState } from '../components/ui/WorkspaceState'
import { api, type CloserEventDto, type CloserQueueItemDto, type CloserSlaNotificationDto, type HandoffDto } from '../lib/api'

import './CloserQueueWorkspace.css'
import { formatOperationDateTime } from '../lib/dateTime'
import './CloserEventActions.css'
import './CloserSlaNotifications.css'

const CLOSER_QUEUE_WORK_KINDS = ['handoff', 'awaiting_first_activity', 'lead_reply', 'overdue', 'no_action', 'task', 'unread_conversation'] as const
type WorkKind = typeof CLOSER_QUEUE_WORK_KINDS[number]
const CLOSER_QUEUE_EVENT_FILTER = 'conversation_events' as const
const CLOSER_QUEUE_TASK_FILTER = 'open_tasks' as const
const CLOSER_QUEUE_UNREAD_FILTER = 'unread_conversations' as const
type WorkFilter = WorkKind | typeof CLOSER_QUEUE_EVENT_FILTER | typeof CLOSER_QUEUE_TASK_FILTER | typeof CLOSER_QUEUE_UNREAD_FILTER | ''
function isWorkKind(value: string): value is WorkKind { return CLOSER_QUEUE_WORK_KINDS.some((kind) => kind === value) }
type SortKey = 'priority' | 'account' | 'event' | 'deadline'
type WorkItem = CloserQueueItemDto & { title: string; context: string }
type CloserEventActionInput = { action: 'snooze' | 'resolve' | 'reassign'; snoozedUntil?: string; assignedToUserId?: string }

function CloserEventActions({ event, assignees, acceptingId, eventAssignId, eventAssignTarget, onAction, onAssignmentChange }: { event: CloserEventDto; assignees: Array<{ id: string; name: string }>; acceptingId: string; eventAssignId: string; eventAssignTarget: string; onAction: (event: CloserEventDto, input: CloserEventActionInput) => Promise<void>; onAssignmentChange: (eventId: string, targetUserId: string) => void }) {
  const { t } = useTranslation()
  return <div className="closer-event-actions">
    <IconButton label={t('closerEventActions.snoozeOneHour')} disabled={acceptingId === event.id} onClick={() => void onAction(event, { action: 'snooze', snoozedUntil: new Date(Date.now() + 60 * 60 * 1000).toISOString() })}><Clock3 size={15} /></IconButton>
    <IconButton label={t('closerEventActions.resolveEvent')} disabled={acceptingId === event.id} onClick={() => void onAction(event, { action: 'resolve' })}><Check size={15} /></IconButton>
    <SelectField aria-label={t('closerEventActions.reassignEvent')} value={eventAssignId === event.id ? eventAssignTarget : ''} disabled={acceptingId === event.id} onChange={(change) => onAssignmentChange(event.id, change.target.value)}>
      <option value="">{t('closerEventActions.reassignEvent')}</option>
      {assignees.filter((assignee) => assignee.id !== event.assignedToUserId).map((assignee) => <option key={assignee.id} value={assignee.id}>{assignee.name}</option>)}
    </SelectField>
    {eventAssignId === event.id && eventAssignTarget && <IconButton label={t('closerEventActions.confirmReassign')} disabled={acceptingId === event.id} onClick={() => void onAction(event, { action: 'reassign', assignedToUserId: eventAssignTarget })}><UserRoundCheck size={15} /></IconButton>}
  </div>
}

export function CloserQueueWorkspace({ onOpenPipeline, onOpenInbox, onOpenTask }: { userId: string; onOpenPipeline: () => void; onOpenInbox: (conversationId: string) => void; onOpenTask: (taskId: string) => void }) {
  const { t, i18n } = useTranslation()
  const dateLabel = (value: string) => formatOperationDateTime(value, i18n.language)
  const elapsedSince = (value: string) => { const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60_000)); if (minutes < 60) return t('closerQueue.elapsed.minutes', { count: minutes }); const hours = Math.floor(minutes / 60); if (hours < 24) return t('closerQueue.elapsed.hours', { count: hours }); return t('closerQueue.elapsed.days', { days: Math.floor(hours / 24), hours: hours % 24 }) }
  const [searchParams, setSearchParams] = useSearchParams()
  const businessLineId = searchParams.get('businessLineId') ?? undefined
  const [queuePage, setQueuePage] = useState<Awaited<ReturnType<typeof api.closerEvents.queue>> | null>(null)
  const [slaNotifications, setSlaNotifications] = useState<CloserSlaNotificationDto[]>([])
  const [eventAssignees, setEventAssignees] = useState<Array<{ id: string; name: string }>>([])
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const savedKindFilter = searchParams.get('queueKind') ?? ''
  const kindFilter: WorkFilter = savedKindFilter === '' || savedKindFilter === CLOSER_QUEUE_EVENT_FILTER || savedKindFilter === CLOSER_QUEUE_TASK_FILTER || savedKindFilter === CLOSER_QUEUE_UNREAD_FILTER || isWorkKind(savedKindFilter) ? savedKindFilter : ''
  const [sortKey, setSortKey] = useState<SortKey>('priority')
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc')
  const [limit, setLimit] = useState(25)
  const [offset, setOffset] = useState(0)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [queueLoadFailed, setQueueLoadFailed] = useState(false)
  const [summaryLoadFailed, setSummaryLoadFailed] = useState(false)
  const [error, setError] = useState('')
  const [partial, setPartial] = useState(false)
  const [acceptingId, setAcceptingId] = useState('')
  const [eventAssignTarget, setEventAssignTarget] = useState('')
  const [eventAssignId, setEventAssignId] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date | null>(null)
  const queueLoadInProgressRef = useRef(false)
  const pendingRefreshRef = useRef(false)
  const hasLoadedQueueRef = useRef(false)
  const mountedRef = useRef(true)
  const requestRefresh = useCallback(() => {
    if (queueLoadInProgressRef.current) {
      pendingRefreshRef.current = true
      return
    }
    setRefresh((version) => version + 1)
  }, [])

  const updateQueueFilters = (kind: WorkFilter) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      if (kind) next.set('queueKind', kind)
      else next.delete('queueKind')
      return next
    }, { replace: true })
    setOffset(0)
  }

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query), 250)
    return () => window.clearTimeout(timer)
  }, [query])

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  useEffect(() => {
    const refreshIfVisible = () => {
      if (document.visibilityState === 'visible') requestRefresh()
    }
    const interval = window.setInterval(refreshIfVisible, 30_000)
    document.addEventListener('visibilitychange', refreshIfVisible)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', refreshIfVisible)
    }
  }, [requestRefresh])

  useEffect(() => {
    let active = true
    Promise.allSettled([api.closerEvents.assignees(), api.closerEvents.slaNotifications()]).then(([assigneeResult, notificationResult]) => {
      if (!active) return
      if (assigneeResult.status === 'fulfilled') setEventAssignees(assigneeResult.value)
      if (notificationResult.status === 'fulfilled') setSlaNotifications(notificationResult.value)
    })
    return () => { active = false }
  }, [refresh])

  useEffect(() => {
    let active = true
    let completed = false
    if (queueLoadInProgressRef.current) {
      pendingRefreshRef.current = true
      return () => { active = false }
    }
    queueLoadInProgressRef.current = true
    if (!hasLoadedQueueRef.current) setLoading(true)
    else setRefreshing(true)
    setError(''); setPartial(false); setQueueLoadFailed(false)
    api.closerEvents.queue({ businessLineId, kind: kindFilter || undefined, search: debouncedQuery, sortBy: sortKey, sortDirection, limit, offset }).then((page) => {
      if (!active) return
      setQueuePage(page)
      setLastRefreshedAt(new Date())
      setSummaryLoadFailed(page.summaryUnavailable)
      setPartial(page.partial)
      setQueueLoadFailed(page.queueUnavailable)
      setError(page.queueUnavailable ? t('closerQueue.loadFailed') : '')
    }).catch(() => {
      if (!active) return
      setSummaryLoadFailed(true)
      setQueueLoadFailed(true)
      setError(t('closerQueue.loadFailed'))
    }).finally(() => {
      completed = true
      queueLoadInProgressRef.current = false
      if (active) {
        hasLoadedQueueRef.current = true
        setLoading(false)
        setRefreshing(false)
      }
      if (pendingRefreshRef.current && mountedRef.current) {
        pendingRefreshRef.current = false
        requestRefresh()
      }
    })
    return () => { active = false; if (!completed) queueLoadInProgressRef.current = false }
  }, [businessLineId, kindFilter, debouncedQuery, sortKey, sortDirection, limit, offset, refresh, t, requestRefresh])

  const acceptHandoff = async (handoff: HandoffDto) => {
    setAcceptingId(handoff.id)
    try {
      const accepted = await api.handoffs.accept(handoff.id)
      requestRefresh()
      if (accepted.conversationId) onOpenInbox(accepted.conversationId)
    }
    catch { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('closerQueue.acceptFailed')) }
    finally { setAcceptingId('') }
  }
  const openEvent = async (event: CloserEventDto) => {
    setAcceptingId(event.id)
    try {
      if (event.status !== 'acknowledged') await api.closerEvents.act(event.id, { action: 'acknowledge' })
      onOpenInbox(event.conversationId)
    } catch { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('closerQueue.eventActionFailed')) }
    finally { setAcceptingId('') }
  }
  const actOnEvent = async (event: CloserEventDto, input: CloserEventActionInput) => {
    setAcceptingId(event.id)
    try {
      await api.closerEvents.act(event.id, input)
      setEventAssignTarget(''); setEventAssignId(''); requestRefresh()
    } catch { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('closerQueue.eventActionFailed')) }
    finally { setAcceptingId('') }
  }
  const openSlaNotification = async (notification: CloserSlaNotificationDto) => {
    setAcceptingId(notification.id)
    try {
      await api.closerEvents.readSlaNotification(notification.id)
      setSlaNotifications((current) => current.filter((item) => item.id !== notification.id))
      onOpenInbox(notification.conversationId)
    } catch { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('closerQueue.eventActionFailed')) }
    finally { setAcceptingId('') }
  }

  const items: WorkItem[] = (queuePage?.data ?? []).map((item) => {
    const title = item.titleText ?? (item.titleKey ? t(item.titleKey) : item.event ? t(`closerEventTypes.${item.event.eventType}`) : '')
    const contextParts = [item.contextPrefix, item.contextText ?? (item.contextKey ? item.contextKey === 'closerQueue.waitingElapsed' && item.waitingSince ? t(item.contextKey, { duration: elapsedSince(item.waitingSince) }) : item.contextKey === 'closerQueue.unreadConversationContext' && item.conversationStatus ? t(item.contextKey, { status: t(`inbox.status.${item.conversationStatus}`) }) : item.contextKey === 'closerQueue.overdueContext' && item.contextDate ? t(item.contextKey, { date: dateLabel(item.contextDate) }) : t(item.contextKey) : ''), item.contextDate && item.contextKey !== 'closerQueue.overdueContext' ? dateLabel(item.contextDate) : null].filter(Boolean)
    return { ...item, title, context: contextParts.join(' · ') }
  })

  const columns: DataTableColumn<WorkItem, SortKey>[] = [
    { id: 'priority', label: t('closerQueue.columns.priority'), render: (item) => <span className={`closer-priority closer-priority-${item.event?.priority ?? item.kind}`}>{item.event?.priority === 'urgent' ? <ShieldAlert size={14} /> : item.task ? <ListTodo size={14} /> : item.conversation ? <MessageCircle size={14} /> : item.kind === 'handoff' || item.kind === 'lead_reply' ? <UserRoundCheck size={14} /> : <Clock3 size={14} />}{item.event ? t(`closerEventKinds.${item.event.eventType}`) : t(`closerQueue.kinds.${item.kind}`)}</span> },
    { id: 'account', label: t('closerQueue.columns.accountContact'), render: (item) => <div className="closer-account-cell"><strong>{item.accountName}</strong><small>{item.contactName}</small>{item.ownerName && <small>{t('closerQueue.owner', { name: item.ownerName })}</small>}</div> },
    { id: 'event', label: t('closerQueue.columns.context'), render: (item) => {
      const event = item.event
      return <div className="closer-event-cell">
        <strong>{item.title}</strong><p>{item.context}</p>
        {item.conversation && <small>{dateLabel(item.conversation.lastMessageAt ?? item.conversation.createdAt)}</small>}
        {event?.eventType === 'interpretation_failure' && <small className="closer-interpretation-reason">{t('closerEventActions.interpretationFailureReason', { reason: event.summary })}</small>}
        {event?.status === 'acknowledged' && <small>{t('closerQueue.acknowledged')}</small>}
        {item.handoff && item.handoff.confirmedFacts.length > 0 && <small>{t('closerQueue.confirmedFacts', { facts: item.handoff.confirmedFacts.join(' · ') })}</small>}
        {item.handoff && item.handoff.unknowns.length > 0 && <small className="closer-unknowns">{t('closerQueue.openQuestions', { questions: item.handoff.unknowns.join(' · ') })}</small>}
        {event && <CloserEventActions event={event} assignees={eventAssignees} acceptingId={acceptingId} eventAssignId={eventAssignId} eventAssignTarget={eventAssignTarget} onAction={actOnEvent} onAssignmentChange={(eventId, targetUserId) => { setEventAssignId(eventId); setEventAssignTarget(targetUserId) }} />}
        <IconButton className="closer-item-action" disabled={Boolean(acceptingId)} label={item.task ? t('closerQueue.openTask') : item.conversation ? t('closerQueue.openConversation') : item.handoff ? (item.handoff.status === 'requested' ? acceptingId === item.handoff.id ? t('closerQueue.accepting') : t('closerQueue.acceptAction') : item.handoff.conversationId ? t('closerQueue.openConversation') : t('closerQueue.openPipeline')) : event ? (acceptingId === event.id ? t('common.loading') : t('closerQueue.openConversation')) : t('closerQueue.openPipeline')} onClick={() => item.task ? onOpenTask(item.task.id) : item.conversation ? onOpenInbox(item.conversation.id) : item.handoff ? item.handoff.status === 'requested' ? void acceptHandoff(item.handoff) : item.handoff.conversationId ? onOpenInbox(item.handoff.conversationId) : onOpenPipeline() : event ? void openEvent(event) : onOpenPipeline()}><ArrowRight size={15} /></IconButton>
      </div>
    } },
    { id: 'deadline', label: t('closerQueue.columns.deadline'), render: (item) => <span className="closer-deadline">{item.deadline ? <>{dateLabel(item.deadline)}{item.kind === 'overdue' && <small>{t(item.task ? 'tasks.overdue' : 'closerSlaSettings.overdue')}</small>}</> : '—'}</span> },
  ]
  const summaryValue = (value: number) => !hasLoadedQueueRef.current || queueLoadFailed || summaryLoadFailed ? '—' : value
  const handoffCount = queuePage?.summary.handoffs ?? 0
  const waitingFirstActivityCount = queuePage?.summary.waitingFirstActivity ?? 0
  const replyCount = queuePage?.summary.replies ?? 0
  const overdueCount = queuePage?.summary.overdue ?? 0
  const noActionCount = queuePage?.summary.noAction ?? 0
  const openTaskCount = queuePage?.summary.openTasks ?? 0
  const unreadConversationCount = queuePage?.summary.unreadConversations ?? 0
  const actionItemCount = queuePage?.summary.actionItems ?? 0
  const emptyState = <div><strong>{error || (!kindFilter && unreadConversationCount > 0 ? t('closerQueue.emptyWithUnread') : t('closerQueue.empty'))}</strong></div>

  return <section className="closer-queue-page">
    <header className="closer-queue-heading"><div><p className="eyebrow">{t('closerQueue.eyebrow')}</p><h2>{t('closerQueue.title')}</h2><p className="muted">{t('closerQueue.description')}</p></div>{lastRefreshedAt && <span className="workspace-last-refreshed" aria-live="polite">{t('common.updatedAt', { time: formatOperationDateTime(lastRefreshedAt, i18n.language, { timeStyle: 'short' }) })}</span>}<Button className={`refresh${refreshing ? ' is-refreshing' : ''}`} aria-busy={refreshing ? 'true' : undefined} type="button" onClick={requestRefresh} aria-label={t('closerQueue.refresh')}><RefreshCw size={16} /></Button></header>
    {slaNotifications.length > 0 && <section className="closer-sla-notifications" aria-label={t('closerSlaSettings.notifications.title')}><h3>{t('closerSlaSettings.notifications.title')}</h3>{slaNotifications.map((notification) => <article key={notification.id}><div><strong>{t(`closerSlaSettings.notifications.${notification.notificationType === 'closer_event_sla_escalated' ? 'escalated' : 'overdue'}`)}</strong><span>{notification.accountName ?? notification.summary}</span><small>{t(`closerEventTypes.${notification.eventType}`)} · {dateLabel(notification.dueAt)}</small></div><Button type="button" disabled={Boolean(acceptingId)} onClick={() => void openSlaNotification(notification)}>{t('closerQueue.openConversation')}<ArrowRight size={13} /></Button></article>)}</section>}
    <div className="closer-queue-focus">
      <div className="closer-queue-focus-copy">
        <div><h3>{t('closerQueue.actionHeading')}</h3><span className="closer-action-count">{summaryValue(actionItemCount)}</span></div>
        <p>{t('closerQueue.actionHint')}</p>
      </div>
      <Button
        type="button"
        className={`closer-unread-link${kindFilter === CLOSER_QUEUE_UNREAD_FILTER ? ' is-active' : ''}`}
        aria-pressed={kindFilter === CLOSER_QUEUE_UNREAD_FILTER}
        onClick={() => updateQueueFilters(kindFilter === CLOSER_QUEUE_UNREAD_FILTER ? '' : CLOSER_QUEUE_UNREAD_FILTER)}
      >
        <MessageCircle size={16} />
        <span>{t('closerQueue.unreadCountLabel', { count: summaryValue(unreadConversationCount) })}</span>
        <ArrowRight size={15} />
      </Button>
    </div>
    <div className="closer-queue-summary" role="group" aria-label={t('closerQueue.summary.label')}>
      <Button type="button" className={`summary-handoffs${kindFilter === 'handoff' ? ' is-active' : ''}`} aria-pressed={kindFilter === 'handoff'} onClick={() => updateQueueFilters(kindFilter === 'handoff' ? '' : 'handoff')}><span><UserRoundCheck size={15} />{t('closerQueue.summary.handoffs')}</span><strong>{summaryValue(handoffCount)}</strong></Button>
      <Button type="button" className={`summary-replies${kindFilter === CLOSER_QUEUE_EVENT_FILTER ? ' is-active' : ''}`} aria-pressed={kindFilter === CLOSER_QUEUE_EVENT_FILTER} onClick={() => updateQueueFilters(kindFilter === CLOSER_QUEUE_EVENT_FILTER ? '' : CLOSER_QUEUE_EVENT_FILTER)}><span><MessageCircle size={15} />{t('closerEventActions.eventsSummary')}</span><strong>{summaryValue(replyCount)}</strong></Button>
      <Button type="button" className={kindFilter === CLOSER_QUEUE_TASK_FILTER ? 'summary-tasks is-active' : 'summary-tasks'} aria-pressed={kindFilter === CLOSER_QUEUE_TASK_FILTER} onClick={() => updateQueueFilters(kindFilter === CLOSER_QUEUE_TASK_FILTER ? '' : CLOSER_QUEUE_TASK_FILTER)}><span><ListTodo size={15} />{t('closerQueue.summary.openTasks')}</span><strong>{summaryValue(openTaskCount)}</strong></Button>
      <Button type="button" className={`summary-overdue${kindFilter === 'overdue' ? ' is-active' : ''}`} aria-pressed={kindFilter === 'overdue'} onClick={() => updateQueueFilters(kindFilter === 'overdue' ? '' : 'overdue')}><span><Clock3 size={15} />{t('closerQueue.summary.overdue')}</span><strong>{summaryValue(overdueCount)}</strong></Button>
      <Button type="button" className={`summary-waiting${kindFilter === 'awaiting_first_activity' ? ' is-active' : ''}`} aria-pressed={kindFilter === 'awaiting_first_activity'} onClick={() => updateQueueFilters(kindFilter === 'awaiting_first_activity' ? '' : 'awaiting_first_activity')}><span><Clock3 size={15} />{t('closerQueue.summary.waitingFirstActivity')}</span><strong>{summaryValue(waitingFirstActivityCount)}</strong></Button>
      <Button type="button" className={kindFilter === 'no_action' ? 'is-active' : ''} aria-pressed={kindFilter === 'no_action'} onClick={() => updateQueueFilters(kindFilter === 'no_action' ? '' : 'no_action')}><span><ShieldAlert size={15} />{t('closerQueue.summary.noAction')}</span><strong>{summaryValue(noActionCount)}</strong></Button>
    </div>
    {error && items.length > 0 && <WorkspaceState kind="error" compact message={error} detail={t('table.resultsRetained')} />}
    {partial && <WorkspaceState kind="partial" compact message={t('closerQueue.partial')} />}
    {refreshing && <WorkspaceState kind="stale" compact message={t('table.refreshingResults')} detail={t('table.showingPreviousResults')} />}
    <DataTable rows={items} columns={columns} getRowId={(item) => item.id} sort={{ key: sortKey, direction: sortDirection }} onSortChange={(key, direction) => { setSortKey(key); setSortDirection(direction); setOffset(0) }} pagination={{ limit, offset, total: queuePage?.pagination.total ?? 0, hasNextPage: queuePage?.pagination.hasNextPage ?? false }} onPageChange={setOffset} onPageSizeChange={(size) => { setLimit(size); setOffset(0) }} loading={loading} emptyState={emptyState} emptyStateKind={error ? 'error' : 'empty'} filters={<>
      <label className="closer-queue-search"><Search size={15} /><TextField type="search" value={query} onChange={(event) => { setQuery(event.target.value); setOffset(0) }} placeholder={t('closerQueue.search')} aria-label={t('closerQueue.search')} /></label>
      <label className="closer-queue-filter">{t('closerQueue.filterLabel')}<SelectField value={kindFilter} onChange={(event) => { const value = event.target.value; if (value === '' || value === CLOSER_QUEUE_EVENT_FILTER || value === CLOSER_QUEUE_TASK_FILTER || value === CLOSER_QUEUE_UNREAD_FILTER || isWorkKind(value)) updateQueueFilters(value) }}><option value="">{t('closerQueue.allTypes')}</option><option value={CLOSER_QUEUE_EVENT_FILTER}>{t('closerEventActions.eventsFilter')}</option><option value={CLOSER_QUEUE_TASK_FILTER}>{t('closerQueue.summary.openTasks')}</option><option value={CLOSER_QUEUE_UNREAD_FILTER}>{t('closerQueue.summary.unreadConversations')}</option>{CLOSER_QUEUE_WORK_KINDS.filter((kind) => kind !== 'lead_reply' && kind !== 'task' && kind !== 'unread_conversation').map((kind) => <option key={kind} value={kind}>{t(`closerQueue.kinds.${kind}`)}</option>)}</SelectField></label>
    </>} />
  </section>
}

