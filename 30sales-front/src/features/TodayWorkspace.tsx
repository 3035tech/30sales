import { Button } from '../components/ui/FormControls'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRight, CalendarClock, CheckCircle2, Clock3, MessageCircle, RefreshCw, Target, UserRoundCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { api, type ChannelDto, type HandoffDto, type LeadDto, type OpportunityDto, type TaskDto } from '../lib/api'
import { WorkspaceState } from '../components/ui/WorkspaceState'
import type { Page } from '../app/navigation'
import './TodayWorkspace.css'
import './TodayWorkspaceOverrides.css'
import './TodayActivity.css'
import { formatOperationDateTime, operationDayBoundary } from '../lib/dateTime'
import { businessMinutesBetween } from '../lib/businessTime'
import { displayValue } from '../lib/formatters'

type Navigate = (page: Page, query?: Record<string, string | null | undefined>) => void
type TodayData = { overdue: TaskDto[]; dueToday: TaskDto[]; handoffs: HandoffDto[]; responded: LeadDto[]; unassignedResponded: LeadDto[]; opportunities: OpportunityDto[] }
type TodayAvailability = { overdue: boolean; dueToday: boolean; handoffs: boolean; responded: boolean; unassignedResponded: boolean; opportunities: boolean }
const noTodayData: TodayData = { overdue: [], dueToday: [], handoffs: [], responded: [], unassignedResponded: [], opportunities: [] }
const noTodayAvailability: TodayAvailability = { overdue: false, dueToday: false, handoffs: false, responded: false, unassignedResponded: false, opportunities: false }
const isOpen = (opportunity: OpportunityDto) => opportunity.stage !== 'won' && opportunity.stage !== 'lost'
function TodayActivityMetric({ label, value, valueLabel, hint, goal, tone = 'daily', showGoalHint = true, emphasis = false }: { label: string; value: number; valueLabel?: string; hint?: string; goal: number | null; tone?: 'daily' | 'monthly'; showGoalHint?: boolean; emphasis?: boolean }) {
  const { t } = useTranslation()
  const progress = goal === null ? null : Math.min(100, value / goal * 100)
  return <div className={`today-activity-metric${tone === 'monthly' ? ' monthly' : ''}${emphasis ? ' emphasis' : ''}`}>
    <div><span>{label}</span><strong>{valueLabel ?? value}{goal !== null ? ` / ${goal}` : ''}</strong></div>
    {goal !== null ? <>
      <div className="today-activity-track" role="progressbar" aria-label={label} aria-valuenow={Math.min(value, goal)} aria-valuemin={0} aria-valuemax={goal}><i style={{ width: `${progress}%` }} /></div>
      <small>{t('dailyActivity.goalProgress', { percent: Math.round(progress ?? 0), remaining: Math.max(0, goal - value) })}</small>
    </> : hint ? <small>{hint}</small> : showGoalHint ? <small>{t('dailyActivity.goalMissing')}</small> : null}
  </div>
}

export function TodayWorkspace({ navigate, userId, allowedPages }: { navigate: Navigate; userId: string; allowedPages: readonly Page[] }) {
  const { t, i18n } = useTranslation()
  const [searchParams] = useSearchParams()
  const businessLineId = searchParams.get('businessLineId') ?? undefined
  const canViewPage = (page: Page) => allowedPages.includes(page)
  const tasksEnabled = canViewPage('tasks')
  const leadsEnabled = canViewPage('leads')
  const handoffsEnabled = canViewPage('handoffs')
  const pipelineEnabled = canViewPage('pipeline')
  const reportsEnabled = canViewPage('reports')
  const [data, setData] = useState<TodayData>(noTodayData)
  const [availability, setAvailability] = useState<TodayAvailability>(noTodayAvailability)
  const [hasLoaded, setHasLoaded] = useState(false)
  const [loading, setLoading] = useState(true)
  const [partial, setPartial] = useState(false)
  const [failed, setFailed] = useState(false)
  const [activity, setActivity] = useState<Awaited<ReturnType<typeof api.reports.dailyActivity>> | null>(null)
  const [activityLoading, setActivityLoading] = useState(true)
  const [activityFailed, setActivityFailed] = useState(false)
  const [waitingForMyReply, setWaitingForMyReply] = useState(0)
  const [waitingForMyReplyLoaded, setWaitingForMyReplyLoaded] = useState(false)
  const [oldestWaitingSince, setOldestWaitingSince] = useState<string | null>(null)
  const [waitingChannel, setWaitingChannel] = useState<ChannelDto | null>(null)
  const [clockNow, setClockNow] = useState(() => Date.now())
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date | null>(null)
  const refreshRevision = useRef(0)
  useEffect(() => { const timer = window.setInterval(() => setClockNow(Date.now()), 30_000); return () => window.clearInterval(timer) }, [])

  const refresh = useCallback(async () => {
    const revision = ++refreshRevision.current
    setLoading(true); setPartial(false); setFailed(false)
    const today = operationDayBoundary()
    const loadIfAllowed = <T,>(allowed: boolean, load: () => Promise<T>): Promise<T | null> => allowed ? load() : Promise.resolve(null)
    const [overdueResult, dueTodayResult, handoffsResult, respondedResult, unassignedRespondedResult, opportunitiesResult, waitingResult, waitingChannelsResult] = await Promise.allSettled([
      loadIfAllowed(tasksEnabled, () => api.tasks.list({ businessLineId, to: today, assignedToUserId: userId, status: 'open', limit: 100 })),
      loadIfAllowed(tasksEnabled, () => api.tasks.list({ businessLineId, from: today, to: operationDayBoundary(1), assignedToUserId: userId, status: 'open', limit: 100 })),
      loadIfAllowed(handoffsEnabled, () => api.handoffs.list('requested', { businessLineId })),
      loadIfAllowed(leadsEnabled, () => api.leads.list({ businessLineId, status: 'responded', assignedToUserId: userId, limit: 100 })),
      loadIfAllowed(leadsEnabled, () => api.leads.list({ businessLineId, status: 'responded', assignedToUserId: 'unassigned', limit: 100 })),
      loadIfAllowed(pipelineEnabled, () => api.opportunities.list({ businessLineId, view: 'mine', limit: 100 })),
      loadIfAllowed(canViewPage('inbox'), () => api.inbox.conversations({ businessLineId, mineOnly: true, awaitingHumanReplyOnly: true, limit: 1 })),
      loadIfAllowed(canViewPage('inbox'), () => api.inbox.channels()),
    ] as const)
    const value = <T,>(result: PromiseSettledResult<T | null>): T | null => result.status === 'fulfilled' ? result.value : null
    const overdue = value(overdueResult), dueToday = value(dueTodayResult), handoffs = value(handoffsResult), responded = value(respondedResult), unassignedResponded = value(unassignedRespondedResult), opportunities = value(opportunitiesResult)
    const waiting = value(waitingResult)
    const waitingChannels = value(waitingChannelsResult)
    if (revision !== refreshRevision.current) return
    if (waiting) {
      setWaitingForMyReply(waiting.pagination.total)
      setOldestWaitingSince(waiting.data[0]?.awaitingHumanReplySince ?? null)
      const oldestChannelId = waiting.data[0]?.channelId
      setWaitingChannel(waitingChannels?.find((channel) => channel.id === oldestChannelId) ?? null)
    }
    if (canViewPage('inbox')) setWaitingForMyReplyLoaded(waiting !== null)
    const nextAvailability: TodayAvailability = { overdue: overdue !== null, dueToday: dueToday !== null, handoffs: handoffs !== null, responded: responded !== null, unassignedResponded: unassignedResponded !== null, opportunities: opportunities !== null }
    const loaded = Object.values(nextAvailability).filter(Boolean).length + Number(waiting !== null) + Number(waitingChannels !== null)
    const requested = Number(tasksEnabled) * 2 + Number(handoffsEnabled) + Number(leadsEnabled) * 2 + Number(pipelineEnabled) + Number(canViewPage('inbox')) * 2
    const loadedRequested = loaded
    setPartial(loadedRequested > 0 && loadedRequested < requested); setFailed(requested > 0 && loadedRequested === 0); setHasLoaded(true); setAvailability(nextAvailability)
    setData((previous) => ({
      overdue: tasksEnabled ? overdue ?? previous.overdue : [],
      dueToday: tasksEnabled ? dueToday ?? previous.dueToday : [],
      handoffs: handoffsEnabled ? handoffs ?? previous.handoffs : [],
      responded: leadsEnabled ? responded ?? previous.responded : [],
      unassignedResponded: leadsEnabled ? unassignedResponded ?? previous.unassignedResponded : [],
      opportunities: pipelineEnabled ? opportunities ?? previous.opportunities : [],
    }))
    setLoading(false)
    setLastRefreshedAt(new Date())
  }, [businessLineId, handoffsEnabled, leadsEnabled, pipelineEnabled, tasksEnabled, userId])

  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => {
    let active = true
    setActivityLoading(true); setActivityFailed(false)
    if (!reportsEnabled) { setActivity(null); setActivityLoading(false); setActivityFailed(false); return () => { active = false } }
    void api.reports.dailyActivity('mine', undefined, businessLineId)
      .then((result) => { if (active) setActivity(result) })
      .catch(() => { if (active) setActivityFailed(true) })
      .finally(() => { if (active) setActivityLoading(false) })
    return () => { active = false }
  }, [businessLineId, reportsEnabled])
  const riskyDeals = data.opportunities.filter((item) => isOpen(item) && (
    (item.nextActionAt != null && new Date(item.nextActionAt).getTime() < Date.now()) ||
    Date.now() - new Date(item.stageChangedAt).getTime() > 7 * 86400000
  ))
  const dateLabel = (value: string) => formatOperationDateTime(value, i18n.language)
  const greeting = formatOperationDateTime(new Date(), i18n.language, { weekday: 'long', day: 'numeric', month: 'long' })
  const greetingSummaryParts = hasLoaded && !failed ? [
    ...(canViewPage('tasks') && availability.overdue && data.overdue.length > 0 ? [t('today.summaryOverdue', { count: data.overdue.length })] : []),
    ...(canViewPage('leads') && availability.responded && data.responded.length > 0 ? [t('today.summaryResponded', { count: data.responded.length })] : []),
    ...(canViewPage('handoffs') && availability.handoffs && data.handoffs.length > 0 ? [t('today.summaryHandoffs', { count: data.handoffs.length })] : []),
  ] : []
  const lastRefreshedLabel = lastRefreshedAt ? formatOperationDateTime(lastRefreshedAt, i18n.language, { timeStyle: 'short' }) : null
  const totalDueCount = data.overdue.length + data.dueToday.length
  const shownDueCount = Math.min(data.overdue.length, 3) + Math.min(data.dueToday.length, 3)
  const showMetric = (available: boolean, value: number) => loading && !hasLoaded || failed || !available ? '—' : value
  const metricDescription = (available: boolean, value: number) => loading && !hasLoaded || failed || !available ? t('today.metricsUnavailable') : t('today.taskCount', { count: value })
  const oldestWaitingLabel = oldestWaitingSince && waitingChannel ? (() => {
    const minutes = businessMinutesBetween(new Date(oldestWaitingSince), new Date(clockNow), waitingChannel.businessHours, waitingChannel.dailyLimitTimeZone, waitingChannel.scheduleExceptions)
    if (minutes === null) return t('today.waitingHoursUnavailable')
    const total = Math.max(0, Math.round(minutes))
    const hours = Math.floor(total / 60), remainder = total % 60
    const format = (value: number, unit: 'hour' | 'minute') => new Intl.NumberFormat(i18n.language, { style: 'unit', unit, unitDisplay: 'short' }).format(value)
    return hours ? `${format(hours, 'hour')}${remainder ? ` ${format(remainder, 'minute')}` : ''}` : format(remainder, 'minute')
  })() : oldestWaitingSince ? t('today.waitingHoursUnavailable') : null
  const metrics = [
    ...(canViewPage('tasks') ? [
      { key: 'overdue', label: t('today.overdue'), value: data.overdue.length, available: availability.overdue, page: 'tasks' as const, className: availability.overdue && data.overdue.length > 0 ? ' overdue' : '' },
      { key: 'dueToday', label: t('today.dueToday'), value: data.dueToday.length, available: availability.dueToday, page: 'tasks' as const, className: '' },
    ] : []),
    ...(canViewPage('handoffs') ? [{ key: 'handoffs', label: t('today.newHandoffs'), value: data.handoffs.length, available: availability.handoffs, page: (canViewPage('closerQueue') ? 'closerQueue' : 'handoffs') as Page, className: '' }] : []),
    ...(canViewPage('leads') ? [
      { key: 'responded', label: t('today.leadReplies'), value: data.responded.length, available: availability.responded, page: 'leads' as const, className: '' },
      { key: 'unassigned', label: t('leadAssignment.unassignedLeads'), value: data.unassignedResponded.length, available: availability.unassignedResponded, page: 'leads' as const, className: availability.unassignedResponded && data.unassignedResponded.length > 0 ? ' unassigned' : '' },
    ] : []),
    ...(canViewPage('pipeline') ? [{ key: 'opportunities', label: t('today.dealsAtRisk'), value: riskyDeals.length, available: availability.opportunities, page: 'pipeline' as const, className: '' }] : []),
    ...(canViewPage('inbox') ? [{ key: 'waitingForMyReply', label: t('today.waitingForMyReply'), value: waitingForMyReply, available: waitingForMyReplyLoaded, page: 'inbox' as const, className: waitingForMyReplyLoaded && waitingForMyReply > 0 ? ' overdue' : '' }] : []),
  ]
  const salesQueueItems = [
    ...(tasksEnabled ? [...data.overdue.slice(0, 2), ...data.dueToday.slice(0, 2)].map((item) => ({ key: `task-${item.id}`, title: item.title, subtitle: `${displayValue(item.accountName) ?? '—'} · ${item.assignedToName ?? t('tasks.unassigned')}`, action: 'tasks' as const, query: { taskId: item.id } })) : []),
    ...(canViewPage('handoffs') ? data.handoffs.slice(0, 2).map((item) => ({ key: `handoff-${item.id}`, title: displayValue(item.accountName) ?? '—', subtitle: `${displayValue(item.contactName) ?? t('leadContacts.noPrimary')} · ${t('today.handoffWaiting')}`, action: (canViewPage('closerQueue') ? 'closerQueue' : 'handoffs') as Page, query: canViewPage('closerQueue') ? { queueKind: 'handoff' } : { handoffId: item.id } })) : []),
    ...(canViewPage('leads') ? data.unassignedResponded.slice(0, 2).map((item) => ({ key: `unassigned-${item.id}`, title: displayValue(item.accountName) ?? '—', subtitle: `${displayValue(item.contactName) ?? t('leadContacts.noPrimary')} · ${t('leadAssignment.unassignedLead')}`, action: 'leads' as const, query: { search: displayValue(item.accountName) ?? undefined } })) : []),
    ...(canViewPage('leads') ? data.responded.slice(0, 2).map((item) => ({ key: `lead-${item.id}`, title: displayValue(item.accountName) ?? '—', subtitle: `${displayValue(item.contactName) ?? t('leadContacts.noPrimary')} · ${t('today.leadResponded')}`, action: 'leads' as const, query: { search: displayValue(item.accountName) ?? undefined } })) : []),
    ...(canViewPage('pipeline') ? riskyDeals.slice(0, 2).map((item) => ({ key: `deal-${item.id}`, title: displayValue(item.name) ?? '—', subtitle: [displayValue(item.accountName), displayValue(item.nextAction) ?? t('today.missingNextAction')].filter(Boolean).join(' · '), action: 'pipeline' as const, query: { opportunityId: item.id } })) : []),
  ].slice(0, 6)
  const queuePages = ['handoffs', 'leads', 'pipeline'].filter((page) => canViewPage(page as Page))
  const queueIsUnavailable = (canViewPage('handoffs') && !availability.handoffs) || (canViewPage('leads') && (!availability.responded || !availability.unassignedResponded)) || (canViewPage('pipeline') && !availability.opportunities)

  return <section className="today-page">
    <header className="today-heading">
      <div>
        <p className="eyebrow">{t('today.eyebrow')}</p>
        <h2>{t('today.title')}</h2>
        <p className="muted">{greeting}{greetingSummaryParts.length > 0 ? ` · ${greetingSummaryParts.join(' · ')}` : ` · ${t('today.description')}`}</p>
      </div>
      <div className="today-heading-actions">
        {lastRefreshedLabel && <span className="today-last-refreshed" aria-live="polite">{t('today.updatedAt', { time: lastRefreshedLabel })}</span>}
        <Button className={`refresh${loading && hasLoaded ? ' is-refreshing' : ''}`} aria-busy={loading && hasLoaded ? 'true' : undefined} onClick={() => void refresh()} aria-label={t('today.refresh')}><RefreshCw size={16} /></Button>
      </div>
    </header>
    {failed && <WorkspaceState kind="error" compact message={t('today.loadFailed')} />}
    {partial && <WorkspaceState kind="partial" compact message={t('today.partial')} />}
    {loading && hasLoaded && <WorkspaceState kind="stale" compact message={t('table.refreshingResults')} detail={t('table.showingPreviousResults')} />}
    {metrics.length > 0 && <div className="today-metrics">{metrics.map((metric) => <Button key={metric.key} onClick={() => metric.key === 'waitingForMyReply' ? navigate('inbox', { queue: 'awaitingMine' }) : navigate(metric.page)} className={`today-metric${metric.className}`}><span>{metric.label}</span><ArrowRight size={12} className="today-metric-arrow" aria-hidden="true" /><strong>{showMetric(metric.available, metric.value)}</strong><small>{metric.available ? metric.key === 'handoffs' ? t('today.waitingCloser') : metric.key === 'responded' ? t('today.awaitQualification') : metric.key === 'unassigned' ? t('leadAssignment.distribute') : metric.key === 'opportunities' ? t('today.riskRule') : metric.key === 'waitingForMyReply' ? oldestWaitingLabel ? t('today.oldestWaitingReply', { duration: oldestWaitingLabel }) : t('today.openWaitingReplies') : metricDescription(metric.available, metric.value) : t('today.metricsUnavailable')}</small></Button>)}</div>}
    {metrics.length === 0 && !reportsEnabled && canViewPage('channels') && <section className="today-panel today-role-landing"><header><div><span className="today-icon blue"><UserRoundCheck size={16} /></span><h3>{t('common.channelsNav')}</h3></div><Button onClick={() => navigate('channels')}>{t('common.channelsNav')}<ArrowRight size={14} /></Button></header><p className="muted">{t('today.description')}</p></section>}
    <div className="today-columns">
      {canViewPage('tasks') && <section className="today-panel"><header><div><span className="today-icon red"><Clock3 size={16} /></span><h3>{t('today.attentionNow')}</h3></div><Button onClick={() => navigate('tasks')}>{t('today.openQueue')}{availability.overdue && availability.dueToday && totalDueCount > shownDueCount && <span className="today-queue-count">{totalDueCount}</span>}<ArrowRight size={14} /></Button></header>
        {loading && !hasLoaded ? <ul aria-hidden="true">{Array.from({ length: 3 }, (_, i) => <li key={i} className="today-li--skeleton"><span className="skeleton today-sk-icon" /><div><span className="skeleton today-sk-title" style={{ width: `${[65, 80, 55][i]}%` }} /><span className="skeleton today-sk-sub" style={{ width: `${[50, 60, 45][i]}%` }} /></div><span className="skeleton today-sk-time" /></li>)}</ul> : failed ? <WorkspaceState kind="error" compact message={t('today.metricsUnavailable')} /> : (!availability.overdue || !availability.dueToday) && data.overdue.length + data.dueToday.length === 0 ? <WorkspaceState kind="partial" compact message={t('today.partial')} /> : data.overdue.length + data.dueToday.length === 0 ? <WorkspaceState kind="empty" compact message={t('today.nothingDue')} detail={t('today.nothingDueHint')} /> : <ul>{[...data.overdue.slice(0, 3).map((task) => ({ task, overdue: true })), ...data.dueToday.slice(0, 3).map((task) => ({ task, overdue: false }))].map(({ task, overdue }) => <li key={task.id} className={overdue ? 'is-overdue' : ''}><span className="today-list-icon"><CalendarClock size={15} /></span><div><strong>{task.title}</strong><span>{[displayValue(task.accountName), displayValue(task.contactName) ?? t('leadContacts.noPrimary')].filter(Boolean).join(' · ')}</span></div><time>{dateLabel(task.dueAt)}</time></li>)}</ul>}
      </section>}
      {queuePages.length > 0 && <section className="today-panel today-sales-queue"><header><div><span className="today-icon blue"><UserRoundCheck size={16} /></span><h3>{t('today.salesQueue')}</h3></div></header>
        {loading && !hasLoaded ? <ul aria-hidden="true">{Array.from({ length: 3 }, (_, i) => <li key={i} className="today-li--skeleton"><span className="skeleton today-sk-icon" /><div><span className="skeleton today-sk-title" style={{ width: `${[75, 55, 70][i]}%` }} /><span className="skeleton today-sk-sub" style={{ width: `${[55, 45, 60][i]}%` }} /></div><span className="skeleton today-sk-btn" /></li>)}</ul> : failed ? <WorkspaceState kind="error" compact message={t('today.metricsUnavailable')} /> : queueIsUnavailable && salesQueueItems.length === 0 ? <WorkspaceState kind="partial" compact message={t('today.partial')} /> : <ul>
          {salesQueueItems.map((item) => <li key={item.key}><span className="today-list-icon"><MessageCircle size={15} /></span><div><strong>{item.title}</strong><span>{item.subtitle}</span></div><Button aria-label={t('today.openItem')} onClick={() => navigate(item.action, item.query)}><ArrowRight size={15} /></Button></li>)}
          {salesQueueItems.length === 0 && <li className="today-empty"><CheckCircle2 size={20} /><strong>{t('today.queueClear')}</strong><span>{t('today.queueClearHint')}</span></li>}
        </ul>}
      </section>}
    </div>
    {canViewPage('pipeline') && <p className="today-footnote">{availability.opportunities ? t('today.scopeNote', { count: data.opportunities.length }) : t('today.metricsUnavailable')}</p>}
    {canViewPage('reports') && <section className="today-activity" aria-labelledby="today-activity-title">
      <header><div><Target size={18} /><div><h3 id="today-activity-title">{t('dailyActivity.title')}</h3><p>{t('dailyActivity.subtitle')}</p></div></div></header>
      {activityLoading && !activity ? <div className="today-activity-list today-act-skeleton" aria-hidden="true"><article><div className="today-activity-channel"><span className="skeleton today-act-sk-name" /><span className="skeleton today-act-sk-phone" /></div><div className="today-activity-metrics">{Array.from({ length: 5 }, (_, i) => <div key={i} className="today-activity-metric"><span className="skeleton today-act-sk-label" /><span className="skeleton today-act-sk-value" style={{ width: `${[55, 45, 50, 60, 50][i]}%` }} /></div>)}</div></article></div> : activityFailed ? <WorkspaceState kind="error" compact message={t('dailyActivity.loadFailed')} /> : activity && activity.points.length ? <div className="today-activity-list">{activity.points.map((point) => <article key={point.channelId}>
        <div className="today-activity-channel"><strong>{point.channelName}</strong><span>{point.phoneNumber}</span></div>
        <div className="today-activity-metrics"><TodayActivityMetric label={t('dailyActivity.newConversationsToday')} value={point.newConversationsToday} goal={null} showGoalHint={false} emphasis /><TodayActivityMetric label={t('dailyActivity.messagesExchangedToday')} value={point.messagesExchangedToday} goal={null} showGoalHint={false} /><TodayActivityMetric label={t('dailyActivity.outboundAudioToday')} value={point.outboundAudioDurationMsToday} valueLabel={`${new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 }).format(point.outboundAudioDurationMsToday / 60000)} ${t('dailyActivity.minutes')}`} hint={point.outboundAudioCountToday === 0 ? t('dailyActivity.noAudioSent') : t('dailyActivity.audioCoverage', { known: point.outboundAudioDurationCountToday, total: point.outboundAudioCountToday })} goal={null} showGoalHint={false} /><TodayActivityMetric label={t('dailyActivity.contactsToday')} value={point.contactsToday} goal={point.dailyContactGoal} /><TodayActivityMetric label={t('dailyActivity.contactsThisMonth')} value={point.contactsThisMonth} goal={point.monthlyContactGoal} tone="monthly" /></div>
      </article>)}</div> : <WorkspaceState kind="empty" compact message={t('dailyActivity.unassigned')} detail={t('dailyActivity.unassignedHint')} />}
      {activity?.points.length ? <p className="today-activity-definition">{t('dailyActivity.contactsTodayHint')}</p> : null}
    </section>}
  </section>
}
