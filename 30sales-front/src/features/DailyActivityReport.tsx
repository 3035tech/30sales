import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, SelectField, TextField } from '../components/ui/FormControls'
import { Tabs } from '../components/ui/TabList'
import { WorkspaceState } from '../components/ui/WorkspaceState'
import { ChartNoAxesCombined, ChevronDown, SlidersHorizontal } from 'lucide-react'
import { api, type ChannelDto, type DailyActivityReportDto, type MonthlyContactTrendDto, type CampaignNoSendDateDto, type TeamMemberDto } from '../lib/api'
import { formatOperationDate, operationCalendarDate } from '../lib/dateTime'
import './DailyActivityReport.css'

type Draft = { ownerUserId: string; dailyGoal: string; monthlyGoal: string }

export function DailyActivityReport({ organizationId, businessLineId, date, canManage }: { organizationId: string; businessLineId?: string; date: string; canManage: boolean }) {
  const { t, i18n } = useTranslation()
  const [activity, setActivity] = useState<DailyActivityReportDto | null>(null)
  const [view, setView] = useState<'day' | 'month'>('day')
  const [month, setMonth] = useState(date.slice(0, 7))
  const [monthlyTrend, setMonthlyTrend] = useState<MonthlyContactTrendDto | null>(null)
  const [holidayCalendar, setHolidayCalendar] = useState<CampaignNoSendDateDto[]>([])
  const [holidayCalendarUnavailable, setHolidayCalendarUnavailable] = useState(false)
  const [monthlyLoading, setMonthlyLoading] = useState(false)
  const [monthlyError, setMonthlyError] = useState(false)
  const [monthlyRetry, setMonthlyRetry] = useState(0)
  const [selectedOwners, setSelectedOwners] = useState<string[]>([])
  const [hoveredDay, setHoveredDay] = useState<number | null>(null)
  const [chartWidth, setChartWidth] = useState(860)
  const chartContainerRef = useRef<HTMLDivElement>(null)
  const [channels, setChannels] = useState<ChannelDto[]>([])
  const [members, setMembers] = useState<TeamMemberDto[]>([])
  const [lineMembers, setLineMembers] = useState<Record<string, Array<{ userId: string; name: string }>>>({})
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [savingIds, setSavingIds] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [settingsError, setSettingsError] = useState(false)
  const [saveErrors, setSaveErrors] = useState<Record<string, string>>({})
  const [savedIds, setSavedIds] = useState<string[]>([])
  const [settingsOpen, setSettingsOpen] = useState(false)
  const filteredChannels = useMemo(() => channels.filter((channel) => !businessLineId || channel.businessLineId === businessLineId), [channels, businessLineId])
  const totals = useMemo(() => activity?.points.reduce((sum, point) => ({
    newConversationsToday: sum.newConversationsToday + point.newConversationsToday,
    messagesExchangedToday: sum.messagesExchangedToday + point.messagesExchangedToday,
    outboundAudioDurationMsToday: sum.outboundAudioDurationMsToday + point.outboundAudioDurationMsToday,
    outboundAudioCountToday: sum.outboundAudioCountToday + point.outboundAudioCountToday,
    outboundAudioDurationCountToday: sum.outboundAudioDurationCountToday + point.outboundAudioDurationCountToday,
    contactsToday: sum.contactsToday + point.contactsToday,
    contactsThisMonth: sum.contactsThisMonth + point.contactsThisMonth,
  }), { newConversationsToday: 0, messagesExchangedToday: 0, outboundAudioDurationMsToday: 0, outboundAudioCountToday: 0, outboundAudioDurationCountToday: 0, contactsToday: 0, contactsThisMonth: 0 }) ?? { newConversationsToday: 0, messagesExchangedToday: 0, outboundAudioDurationMsToday: 0, outboundAudioCountToday: 0, outboundAudioDurationCountToday: 0, contactsToday: 0, contactsThisMonth: 0 }, [activity])
  const audioMinutesFormatter = useMemo(() => new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 }), [i18n.language])
  const dateLabel = formatOperationDate(date, i18n.language, { dateStyle: 'long' })

  const refresh = useCallback(async () => {
    setLoading(true); setError(false); setSettingsError(false)
    const reportRequest = api.reports.dailyActivity('team', date, businessLineId)
    const channelRequest = canManage ? api.channels.list(businessLineId) : null
    const [reportResult, channelResult] = await Promise.allSettled([reportRequest, ...(channelRequest ? [channelRequest] : [])])
    if (reportResult.status === 'fulfilled') setActivity(reportResult.value)
    else setError(true)
    if (canManage && channelResult?.status === 'fulfilled') {
      const channelData = channelResult.value
      setChannels(channelData)
      setDrafts(Object.fromEntries(channelData.map((channel) => [channel.id, { ownerUserId: channel.activityOwnerUserId ?? '', dailyGoal: channel.dailyContactGoal?.toString() ?? '', monthlyGoal: channel.monthlyContactGoal?.toString() ?? '' }])))
      const [team, ...lineResults] = await Promise.allSettled([
        api.team.listMembers(organizationId),
        ...[...new Set(channelData.flatMap((channel) => channel.businessLineId ? [channel.businessLineId] : []))].map(async (id) => [id, await api.businessLines.members(id)] as const),
      ])
      if (team.status === 'fulfilled' && !team.value.error) setMembers(team.value.data ?? [])
      else setSettingsError(true)
      setLineMembers(Object.fromEntries(lineResults.flatMap((result) => result.status === 'fulfilled' && result.value[1].data ? [[result.value[0], result.value[1].data]] : [])))
      setSettingsError((current) => current || lineResults.some((result) => result.status === 'rejected'))
    } else if (canManage) setSettingsError(true)
    setLoading(false)
  }, [businessLineId, canManage, date, organizationId])

  useEffect(() => { void refresh() }, [refresh])

  useEffect(() => {
    if (view !== 'month') return
    let active = true
    setMonthlyLoading(true)
    setMonthlyError(false)
    void api.reports.monthlyContactTrend(month, businessLineId).then((result) => {
      if (!active) return
      setMonthlyTrend(result)
      setSelectedOwners((current) => {
        const availableOwners = result.series.map((series) => series.seriesId)
        const retainedSelection = current.filter((id) => availableOwners.includes(id))
        return retainedSelection.length ? retainedSelection : availableOwners
      })
    }).catch(() => { if (active) setMonthlyError(true) }).finally(() => { if (active) setMonthlyLoading(false) })
    return () => { active = false }
  }, [businessLineId, month, monthlyRetry, view])

  useEffect(() => {
    if (view !== 'month') return
    let active = true
    void api.campaigns.listNoSendDates().then((dates) => { if (active) { setHolidayCalendar(dates); setHolidayCalendarUnavailable(false) } }).catch(() => { if (active) { setHolidayCalendar([]); setHolidayCalendarUnavailable(true) } })
    return () => { active = false }
  }, [view])

  const saveChannel = async (channel: ChannelDto) => {
    const draft = drafts[channel.id]
    if (!draft) return
    const submittedDraft = { ...draft }
    const parseGoal = (value: string) => {
      if (!value.trim()) return null
      const parsed = Number(value)
      return Number.isInteger(parsed) && parsed >= 1 && parsed <= 10000 ? parsed : Number.NaN
    }
    const dailyContactGoal = parseGoal(draft.dailyGoal)
    const monthlyContactGoal = parseGoal(draft.monthlyGoal)
    if (Number.isNaN(dailyContactGoal) || Number.isNaN(monthlyContactGoal)) { setSaveErrors((current) => ({ ...current, [channel.id]: t('dailyActivity.goalValidation') })); return }
    setSavingIds((current) => current.includes(channel.id) ? current : [...current, channel.id])
    setSaveErrors((current) => { const next = { ...current }; delete next[channel.id]; return next })
    setSavedIds((current) => current.filter((id) => id !== channel.id))
    try {
      const updated = await api.channels.update(channel.id, { activityOwnerUserId: submittedDraft.ownerUserId || null, dailyContactGoal, monthlyContactGoal })
      setChannels((current) => current.map((item) => item.id === channel.id ? updated : item))
      setDrafts((current) => {
        const currentDraft = current[channel.id]
        if (!currentDraft || currentDraft.ownerUserId !== submittedDraft.ownerUserId || currentDraft.dailyGoal !== submittedDraft.dailyGoal || currentDraft.monthlyGoal !== submittedDraft.monthlyGoal) return current
        return { ...current, [channel.id]: { ownerUserId: updated.activityOwnerUserId ?? '', dailyGoal: updated.dailyContactGoal?.toString() ?? '', monthlyGoal: updated.monthlyContactGoal?.toString() ?? '' } }
      })
      setSavedIds((current) => current.includes(channel.id) ? current : [...current, channel.id])
      try { setActivity(await api.reports.dailyActivity('team', date, businessLineId)); setError(false) }
      catch { setError(true) }
    } catch { setSaveErrors((current) => ({ ...current, [channel.id]: t('dailyActivity.saveFailed') })) }
    finally { setSavingIds((current) => current.filter((id) => id !== channel.id)) }
  }

  const setDraft = (channelId: string, patch: Partial<Draft>) => setDrafts((current) => ({ ...current, [channelId]: { ...current[channelId], ...patch } }))
  const markDraftEdited = (channelId: string) => {
    setSaveErrors((current) => { const next = { ...current }; delete next[channelId]; return next })
    setSavedIds((current) => current.filter((id) => id !== channelId))
  }

  const progress = (value: number, goal: number | null, label: string) => <div className="daily-activity-progress"><div className="daily-activity-value"><strong>{value}</strong><span>{goal === null ? t('dailyActivity.goalMissing') : t('dailyActivity.ofGoal', { goal })}</span></div>{goal !== null && <><div className="daily-activity-track" role="progressbar" aria-label={label} aria-valuenow={Math.min(value, goal)} aria-valuemin={0} aria-valuemax={goal}><i style={{ width: `${Math.min(100, value / goal * 100)}%` }} /></div><small>{t('dailyActivity.goalProgress', { percent: Math.min(100, Math.round(value / goal * 100)), remaining: Math.max(0, goal - value) })}</small></>}</div>

  const activeMonthlyTrend = monthlyTrend?.month === month ? monthlyTrend : null
  const orderedMonthlySeries = [...(activeMonthlyTrend?.series ?? [])].sort((left, right) => (left.ownerName ?? left.channelName ?? '').localeCompare(right.ownerName ?? right.channelName ?? '', i18n.language) || left.seriesId.localeCompare(right.seriesId))
  const monthlySeries = orderedMonthlySeries.filter((series) => selectedOwners.includes(series.seriesId))
  const selectedDailyContactGoal = monthlySeries.length > 0 && monthlySeries.every((series) => series.dailyContactGoal !== null)
    ? monthlySeries.reduce((sum, series) => sum + (series.dailyContactGoal ?? 0), 0)
    : null
  const monthlyMetrics = [
    { key: 'newConversations', label: t('dailyActivity.newConversationsToday'), axisLabel: t('dailyActivity.chartUnits.newConversations'), audio: false },
    { key: 'messagesSent', label: t('dailyActivity.messagesExchangedToday'), axisLabel: t('dailyActivity.chartUnits.messagesSent'), audio: false },
    { key: 'outboundAudioDurationMs', label: t('dailyActivity.outboundAudioToday'), axisLabel: t('dailyActivity.chartUnits.audioMinutes'), audio: true },
    { key: 'contactsToday', label: t('dailyActivity.contactsToday'), axisLabel: t('dailyActivity.chartUnits.contactsToday'), audio: false },
    { key: 'contactsThisMonth', label: t('dailyActivity.contactsThisMonth'), axisLabel: t('dailyActivity.chartUnits.contactsThisMonth'), audio: false },
  ] as const
  type MonthlyMetricKey = typeof monthlyMetrics[number]['key']
  const metricValue = (point: MonthlyContactTrendDto['series'][number]['points'][number], key: MonthlyMetricKey) => key === 'outboundAudioDurationMs' ? point[key] / 60000 : point[key]
  const daysInMonth = activeMonthlyTrend?.series[0]?.points.length ?? 31
  const monthCalendar = useMemo(() => {
    const holidaysByDate = new Map(holidayCalendar.map((holiday) => [holiday.date, holiday.name]))
    return Array.from({ length: daysInMonth }, (_, index) => {
      const date = new Date(`${month}-${String(index + 1).padStart(2, '0')}T12:00:00Z`)
      const weekday = date.getUTCDay()
      return { day: index + 1, weekday: new Intl.DateTimeFormat(i18n.language, { weekday: 'long', timeZone: 'UTC' }).format(date), weekend: weekday === 0 || weekday === 6, weekendKind: weekday === 6 ? 'saturday' : weekday === 0 ? 'sunday' : null, holiday: holidaysByDate.get(`${month}-${String(index + 1).padStart(2, '0')}`) ?? null }
    })
  }, [daysInMonth, holidayCalendar, i18n.language, month])
  const chartHeight = 320
  useEffect(() => {
    if (view !== 'month') return
    const element = chartContainerRef.current
    if (!element) return
    const updateWidth = () => setChartWidth(Math.max(860, Math.round(element.clientWidth)))
    updateWidth()
    const observer = new ResizeObserver(updateWidth)
    observer.observe(element)
    return () => observer.disconnect()
  }, [view, activeMonthlyTrend])
  const chartMargin = { top: 20, right: 24, bottom: 66, left: 74 }
  const plotWidth = chartWidth - chartMargin.left - chartMargin.right
  const plotHeight = chartHeight - chartMargin.top - chartMargin.bottom
  const trendColors = ['#0072b2', '#d55e00', '#009e73', '#cc79a7', '#a05a00', '#6a3d9a', '#006d77', '#c2185b']
  const trendDashPatterns = ['', '7 4', '2 3', '10 3 2 3', '4 4']
  const seriesLabel = (series: MonthlyContactTrendDto['series'][number]) => series.ownerName ?? series.channelName ?? t('dailyActivity.channelOnly')
  const seriesChannelLabel = (series: MonthlyContactTrendDto['series'][number]) => series.channels.length ? series.channels.map((channel) => `${channel.channelName} (${channel.phoneNumber})`).join(' · ') : series.channelName ?? t('dailyActivity.channelOnly')
  const chartDay = (event: PointerEvent<SVGSVGElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect()
    const svgX = (event.clientX - bounds.left) / bounds.width * chartWidth
    const dayIndex = Math.round((svgX - chartMargin.left) / plotWidth * Math.max(1, daysInMonth - 1))
    setHoveredDay(Math.max(0, Math.min(daysInMonth - 1, dayIndex)))
  }
  const monthLabel = new Intl.DateTimeFormat(i18n.language, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T12:00:00Z`))
  const setTrendView = (next: 'day' | 'month') => setView(next)
  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const next = event.key === 'Home' || event.key === 'ArrowLeft' ? 'day' : 'month'
    setTrendView(next)
    document.getElementById(`daily-activity-tab-${next}`)?.focus()
  }

  return <section className="daily-activity-report" aria-labelledby="daily-activity-report-title" aria-busy={loading}>
    <header className="daily-activity-report-heading"><div><h3 id="daily-activity-report-title">{t('dailyActivity.teamTitle')}</h3><p>{t('dailyActivity.teamHint')}</p><time dateTime={date}>{dateLabel}</time></div><Button type="button" onClick={() => void refresh()} aria-busy={loading}>{t('dailyActivity.refresh')}</Button></header>
    <Tabs aria-label={t('dailyActivity.viewLabel')}>
      <button id="daily-activity-tab-day" type="button" role="tab" aria-selected={view === 'day'} aria-controls="daily-activity-panel-day" tabIndex={view === 'day' ? 0 : -1} onClick={() => setTrendView('day')} onKeyDown={onTabKeyDown}>{t('dailyActivity.dayView')}</button>
      <button id="daily-activity-tab-month" type="button" role="tab" aria-selected={view === 'month'} aria-controls="daily-activity-panel-month" tabIndex={view === 'month' ? 0 : -1} onClick={() => setTrendView('month')} onKeyDown={onTabKeyDown}>{t('dailyActivity.monthView')}</button>
    </Tabs>
    {view === 'month' ? <div id="daily-activity-panel-month" role="tabpanel" aria-labelledby="daily-activity-tab-month" className="daily-monthly-panel">
      <div className="daily-monthly-controls"><label>{t('dailyActivity.monthFilter')}<TextField type="month" value={month} max={operationCalendarDate().slice(0, 7)} onChange={(event) => { if (/^\d{4}-(0[1-9]|1[0-2])$/.test(event.target.value)) setMonth(event.target.value) }} /></label>
        <fieldset className="daily-monthly-owner-filter"><legend>{t('dailyActivity.compareOwners')}</legend><div>{orderedMonthlySeries.map((series, index) => { const ownerId = series.seriesId; const selected = selectedOwners.includes(ownerId); const color = trendColors[index % trendColors.length]; const dash = trendDashPatterns[index % trendDashPatterns.length]; return <Button key={ownerId} type="button" className={`daily-monthly-owner${selected ? ' is-selected' : ''}`} aria-pressed={selected} aria-label={`${seriesLabel(series)} · ${seriesChannelLabel(series)} · ${t('dailyActivity.channelCount', { count: series.channelCount })}`} onClick={() => setSelectedOwners((current) => selected ? current.filter((id) => id !== ownerId) : [...current, ownerId])}><svg aria-hidden="true" viewBox="0 0 24 8"><line x1="1" x2="23" y1="4" y2="4" stroke={color} strokeWidth="2" strokeDasharray={dash || undefined} strokeLinecap="round" /></svg><span className="daily-monthly-owner-copy"><strong>{seriesLabel(series)} · {t('dailyActivity.channelCount', { count: series.channelCount })}</strong><small className="daily-monthly-owner-channels">{seriesChannelLabel(series)}</small></span></Button> })}</div></fieldset>
      </div>
      {monthlyLoading && !activeMonthlyTrend ? <div className="daily-monthly-charts dar-mo-sk" aria-hidden="true">{Array.from({ length: 3 }, (_, i) => <div key={i} className="daily-monthly-chart-section"><div className="daily-monthly-chart-heading"><div><span className="skeleton dar-mo-sk-title" style={{ width: `${[65, 80, 55][i]}%` }} /><span className="skeleton dar-mo-sk-sub" style={{ width: `${[82, 70, 90][i]}%` }} /></div><span className="skeleton dar-mo-sk-total" /></div><div className="daily-monthly-chart-scroll dar-mo-sk-chart" /></div>)}</div> : monthlyError && !activeMonthlyTrend ? <WorkspaceState kind="error" message={t('dailyActivity.monthLoadFailed')}><Button type="button" onClick={() => setMonthlyRetry((current) => current + 1)}>{t('platform.retry')}</Button></WorkspaceState> : activeMonthlyTrend?.series.length ? selectedOwners.length === 0 ? <WorkspaceState kind="empty" compact message={t('dailyActivity.selectOwner')} /> : <>
        {monthlyError && <p role="alert" className="daily-activity-save-error">{t('dailyActivity.monthLoadFailed')} <Button type="button" onClick={() => setMonthlyRetry((current) => current + 1)}>{t('platform.retry')}</Button></p>}
        <div id="daily-monthly-calendar-legend" className="daily-monthly-calendar-legend" role="group" aria-label={t('dailyActivity.calendarLegend')}><span><i className="is-saturday" aria-hidden="true" />{t('dailyActivity.saturday')}</span><span><i className="is-sunday" aria-hidden="true" />{t('dailyActivity.sunday')}</span><span><i className="is-holiday" aria-hidden="true" />{t('dailyActivity.nationalHoliday')}</span></div>
        {holidayCalendarUnavailable && <p className="daily-monthly-calendar-note" role="status">{t('dailyActivity.calendarUnavailable')}</p>}
        <div ref={chartContainerRef} className="daily-monthly-charts">{monthlyMetrics.map((metric) => {
          const max = Math.max(1, ...monthlySeries.flatMap((series) => series.points.filter((point) => point.date <= series.throughDate).map((point) => metricValue(point, metric.key))), metric.key === 'messagesSent' ? selectedDailyContactGoal ?? 0 : 0)
          const yMax = metric.audio ? Math.ceil(max) : Math.max(4, Math.ceil(max / 4) * 4)
          const total = metric.key === 'contactsThisMonth'
            ? monthlySeries.reduce((sum, series) => sum + (series.points.filter((point) => point.date <= series.throughDate).at(-1)?.contactsThisMonth ?? 0), 0)
            : monthlySeries.reduce((sum, series) => sum + series.points.filter((point) => point.date <= series.throughDate).reduce((value, point) => value + metricValue(point, metric.key), 0), 0)
          const formattedTotal = metric.audio ? audioMinutesFormatter.format(total) : new Intl.NumberFormat(i18n.language).format(total)
          const summaryLabel = metric.key === 'contactsToday' ? t('dailyActivity.contactDaysTotal') : metric.key === 'contactsThisMonth' ? t('dailyActivity.monthEndContacts') : metric.audio ? t('dailyActivity.minutes') : t('dailyActivity.periodTotal')
          const tickStep = yMax / 4
          return <section className="daily-monthly-chart-section" key={metric.key}>
            <div className="daily-monthly-chart-heading"><div><h4>{t('dailyActivity.monthlyMetricTitle', { metric: metric.label, month: monthLabel })}</h4><p>{t('dailyActivity.monthlyMetricHint')}</p>{metric.key === 'messagesSent' && selectedDailyContactGoal !== null && <span id="daily-monthly-goal-legend" className="daily-monthly-goal-legend"><i aria-hidden="true" />{t('dailyActivity.dailyContactGoal')}: {new Intl.NumberFormat(i18n.language).format(selectedDailyContactGoal)}</span>}</div><strong>{formattedTotal} {summaryLabel}</strong></div>
            <div className="daily-monthly-chart-scroll" role="img" aria-describedby={metric.key === 'messagesSent' && selectedDailyContactGoal !== null ? 'daily-monthly-calendar-legend daily-monthly-goal-legend' : 'daily-monthly-calendar-legend'} aria-label={t('dailyActivity.metricChartDescription', { metric: metric.label, month: monthLabel, count: monthlySeries.length, owners: monthlySeries.map(seriesLabel).join(', ') })}><svg viewBox={`0 0 ${chartWidth} ${chartHeight}`} preserveAspectRatio="none" aria-hidden="true" onPointerMove={chartDay} onPointerLeave={() => setHoveredDay(null)}>
              {monthCalendar.map((item) => { if (!item.weekend && !item.holiday) return null; const interval = plotWidth / Math.max(1, daysInMonth - 1); const x = chartMargin.left + (item.day - 1) / Math.max(1, daysInMonth - 1) * plotWidth; const bandX = Math.max(chartMargin.left, x - interval * .42); return <g key={`calendar-${item.day}`}><rect x={bandX} y={chartMargin.top} width={Math.min(interval * .84, chartWidth - chartMargin.right - bandX)} height={plotHeight} className={item.holiday ? 'daily-monthly-calendar-band is-holiday' : `daily-monthly-calendar-band is-${item.weekendKind}`}><title>{item.holiday ?? item.weekday}</title></rect></g> })}
              {Array.from({ length: 5 }, (_, tick) => { const value = tickStep * tick; const y = chartMargin.top + plotHeight - tick * plotHeight / 4; return <g key={tick}><line x1={chartMargin.left} x2={chartWidth - chartMargin.right} y1={y} y2={y} className="daily-monthly-grid" /><text x={chartMargin.left - 10} y={y + 4} textAnchor="end" className="daily-monthly-axis-label">{metric.audio ? audioMinutesFormatter.format(value) : Math.round(value)}</text></g> })}
              {Array.from({ length: daysInMonth }, (_, index) => { const x = chartMargin.left + index / Math.max(1, daysInMonth - 1) * plotWidth; return <g key={index}><line x1={x} x2={x} y1={chartMargin.top} y2={chartMargin.top + plotHeight} className="daily-monthly-day-grid" /><text x={x} y={chartMargin.top + plotHeight + 19} textAnchor="middle" className="daily-monthly-axis-label daily-monthly-day-label">{index + 1}</text></g> })}
              {metric.key === 'messagesSent' && selectedDailyContactGoal !== null && <line x1={chartMargin.left} x2={chartWidth - chartMargin.right} y1={chartMargin.top + plotHeight - selectedDailyContactGoal / yMax * plotHeight} y2={chartMargin.top + plotHeight - selectedDailyContactGoal / yMax * plotHeight} className="daily-monthly-goal-line"><title>{t('dailyActivity.dailyContactGoal')}: {selectedDailyContactGoal}</title></line>}
              <text x={chartMargin.left + plotWidth / 2} y={chartHeight - 10} textAnchor="middle" className="daily-monthly-axis-title">{t('dailyActivity.xAxisTitle')}</text>
              <text x="17" y={chartMargin.top + plotHeight / 2} textAnchor="middle" className="daily-monthly-axis-title" transform={`rotate(-90 17 ${chartMargin.top + plotHeight / 2})`}>{metric.axisLabel}</text>
              {monthlySeries.map((series) => { const index = orderedMonthlySeries.indexOf(series); const visiblePoints = series.points.filter((point) => point.date <= series.throughDate); const points = visiblePoints.map((point) => { const day = Number(point.date.slice(-2)) - 1; return `${chartMargin.left + day / Math.max(1, daysInMonth - 1) * plotWidth},${chartMargin.top + plotHeight - metricValue(point, metric.key) / yMax * plotHeight}` }).join(' '); const metricTotal = metric.key === 'contactsThisMonth' ? visiblePoints.at(-1)?.contactsThisMonth ?? 0 : visiblePoints.reduce((sum, point) => sum + metricValue(point, metric.key), 0); return <polyline key={series.seriesId} points={points} fill="none" stroke={trendColors[index % trendColors.length]} strokeDasharray={trendDashPatterns[index % trendDashPatterns.length] || undefined} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round"><title>{t('dailyActivity.metricSeriesDescription', { name: `${seriesLabel(series)} · ${seriesChannelLabel(series)}`, count: metric.audio ? audioMinutesFormatter.format(metricTotal) : new Intl.NumberFormat(i18n.language).format(metricTotal), metric: metric.label })}</title></polyline> })}
              {hoveredDay !== null && <g pointerEvents="none"><line x1={chartMargin.left + hoveredDay / Math.max(1, daysInMonth - 1) * plotWidth} x2={chartMargin.left + hoveredDay / Math.max(1, daysInMonth - 1) * plotWidth} y1={chartMargin.top} y2={chartMargin.top + plotHeight} className="daily-monthly-hover-guide" /><g transform={`translate(${Math.min(chartWidth - chartMargin.right - 244, Math.max(chartMargin.left, chartMargin.left + hoveredDay / Math.max(1, daysInMonth - 1) * plotWidth + 12))} ${chartMargin.top + 8})`}><rect width="232" height={49 + monthlySeries.length * 21 + (metric.key === 'messagesSent' && selectedDailyContactGoal !== null ? 21 : 0)} rx="7" className="daily-monthly-tooltip" /><text x="12" y="19" className="daily-monthly-tooltip-title">{t('dailyActivity.tooltipDayWeekday', { day: hoveredDay + 1, weekday: monthCalendar[hoveredDay]?.weekday })}</text>{(monthCalendar[hoveredDay]?.holiday || monthCalendar[hoveredDay]?.weekend) && <text x="12" y="39" className="daily-monthly-tooltip-calendar">{monthCalendar[hoveredDay]?.holiday ?? t('dailyActivity.weekendDay')}</text>}{monthlySeries.map((series, index) => { const point = series.points[hoveredDay]; const visible = point && point.date <= series.throughDate; const value = point ? metricValue(point, metric.key) : 0; return <g key={series.seriesId} transform={`translate(12 ${58 + index * 21})`}><line x1="0" x2="15" y1="-4" y2="-4" stroke={trendColors[orderedMonthlySeries.indexOf(series) % trendColors.length]} strokeWidth="2" strokeDasharray={trendDashPatterns[orderedMonthlySeries.indexOf(series) % trendDashPatterns.length] || undefined} /><text x="22" y="0" className="daily-monthly-tooltip-label">{seriesLabel(series)}: {visible ? metric.audio ? `${audioMinutesFormatter.format(value)} ${t('dailyActivity.minutes')}` : new Intl.NumberFormat(i18n.language).format(value) : '—'}</text></g> })}{metric.key === 'messagesSent' && selectedDailyContactGoal !== null && <g transform={`translate(12 ${58 + monthlySeries.length * 21})`}><line x1="0" x2="15" y1="-4" y2="-4" className="daily-monthly-tooltip-goal-mark" /><text x="22" y="0" className="daily-monthly-tooltip-label">{t('dailyActivity.dailyContactGoal')}: {new Intl.NumberFormat(i18n.language).format(selectedDailyContactGoal)}</text></g>}</g></g>}
            </svg></div>
            <details className="daily-monthly-data"><summary>{t('dailyActivity.showDataTable')}</summary><div className="daily-monthly-table-scroll" role="region" tabIndex={0} aria-label={t('dailyActivity.showDataTable')}><table><thead><tr><th scope="col">{t('dailyActivity.seller')}</th><th scope="col">{t('dailyActivity.monthDay')}</th><th scope="col">{metric.label}</th></tr></thead><tbody>{monthlySeries.flatMap((series) => series.points.filter((point) => point.date <= series.throughDate).map((point) => <tr key={`${series.seriesId}-${point.date}`}><th scope="row">{seriesLabel(series)}<small className="daily-monthly-table-channels">{seriesChannelLabel(series)}</small></th><td>{new Intl.DateTimeFormat(i18n.language, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${point.date}T12:00:00Z`))}</td><td>{metric.audio ? `${audioMinutesFormatter.format(metricValue(point, metric.key))} ${t('dailyActivity.minutes')}` : new Intl.NumberFormat(i18n.language).format(metricValue(point, metric.key))}</td></tr>))}</tbody></table></div></details>
          </section>
        })}</div>
      </> : <WorkspaceState kind="empty" compact message={t('dailyActivity.monthNoData')} detail={t('dailyActivity.monthNoDataHint')} />}
    </div> : <div id="daily-activity-panel-day" role="tabpanel" aria-labelledby="daily-activity-tab-day">
    {loading && !activity ? <div className="daily-act-report-sk" aria-hidden="true"><div className="daily-activity-totals">{Array.from({ length: 5 }, (_, i) => <article key={i}><span className="skeleton daily-act-sk-label" style={{ width: `${[75, 65, 80, 70, 60][i]}%` }} /><span className="skeleton daily-act-sk-value" style={{ width: '50%' }} /><span className="skeleton daily-act-sk-hint" style={{ width: `${[55, 70, 50, 65, 55][i]}%` }} /></article>)}</div><div className="daily-activity-table-wrap"><table><thead><tr>{Array.from({ length: 7 }, (_, i) => <th key={i} scope="col"><span className="skeleton" style={{ display: 'block', height: '11px', width: `${[70, 55, 65, 60, 70, 60, 65][i]}%`, borderRadius: '3px' }} /></th>)}</tr></thead><tbody>{Array.from({ length: 3 }, (_, i) => <tr key={i}>{Array.from({ length: 7 }, (_, j) => <td key={j}><span className="skeleton" style={{ display: 'block', height: '14px', width: `${[65, 50, 40, 40, 45, 40, 45][j]}%`, borderRadius: '3px' }} /></td>)}</tr>)}</tbody></table></div></div> : error && !activity ? <WorkspaceState kind="error" message={t('dailyActivity.loadFailed')}><Button type="button" onClick={() => void refresh()}>{t('platform.retry')}</Button></WorkspaceState> : <>
      {error && <p role="alert" className="daily-activity-save-error">{t('dailyActivity.loadFailed')}</p>}
      {activity?.points.length ? <>
        <div className="daily-activity-totals" role="group" aria-label={t('dailyActivity.teamTotals')}><article><span>{t('dailyActivity.newConversationsToday')}</span><strong>{totals.newConversationsToday}</strong><small>{t('dailyActivity.newConversationsHint')}</small></article><article><span>{t('dailyActivity.messagesExchangedToday')}</span><strong>{totals.messagesExchangedToday}</strong><small>{t('dailyActivity.messagesExchangedHint')}</small></article><article className="daily-activity-audio-total"><span>{t('dailyActivity.outboundAudioToday')}</span><strong>{audioMinutesFormatter.format(totals.outboundAudioDurationMsToday / 60000)} {t('dailyActivity.minutes')}</strong><small>{totals.outboundAudioCountToday === 0 ? t('dailyActivity.noAudioSent') : t('dailyActivity.audioCoverage', { known: totals.outboundAudioDurationCountToday, total: totals.outboundAudioCountToday })}</small></article><article><span>{t('dailyActivity.contactsToday')}</span><strong>{totals.contactsToday}</strong><small>{t('dailyActivity.contactsTodayHint')}</small></article><article><span>{t('dailyActivity.contactsThisMonth')}</span><strong>{totals.contactsThisMonth}</strong><small>{t('dailyActivity.contactsThisMonthHint')}</small></article></div>
        <p id="daily-activity-table-scroll-hint" className="table-scroll-hint">{t('table.scrollHint')}</p><div className="daily-activity-table-wrap" role="region" tabIndex={0} aria-label={t('dailyActivity.teamTitle')} aria-describedby="daily-activity-table-scroll-hint"><table><thead><tr><th scope="col">{t('dailyActivity.sellerOrChannel')}</th><th scope="col">{t('dailyActivity.number')}</th><th scope="col">{t('dailyActivity.newConversationsToday')}</th><th scope="col">{t('dailyActivity.messagesExchangedToday')}</th><th scope="col">{t('dailyActivity.outboundAudioToday')}</th><th scope="col">{t('dailyActivity.contactsToday')}</th><th scope="col">{t('dailyActivity.contactsThisMonth')}</th></tr></thead><tbody>{activity.points.map((point) => <tr key={point.channelId}><th scope="row">{point.ownerName ?? t('dailyActivity.channelOnly')}</th><td>{point.channelName}<small>{point.phoneNumber}</small></td><td className="daily-activity-count">{point.newConversationsToday}</td><td className="daily-activity-count">{point.messagesExchangedToday}</td><td className="daily-activity-count">{audioMinutesFormatter.format(point.outboundAudioDurationMsToday / 60000)} {t('dailyActivity.minutes')}<small>{point.outboundAudioCountToday === 0 ? t('dailyActivity.noAudioSent') : t('dailyActivity.audioCoverage', { known: point.outboundAudioDurationCountToday, total: point.outboundAudioCountToday })}</small></td><td>{progress(point.contactsToday, point.dailyContactGoal, t('dailyActivity.contactsToday'))}</td><td>{progress(point.contactsThisMonth, point.monthlyContactGoal, t('dailyActivity.contactsThisMonth'))}</td></tr>)}</tbody></table></div>
      </> : <WorkspaceState kind="empty" compact message={t('dailyActivity.noTeamData')} detail={t('dailyActivity.noTeamDataHint')} />}
        {canManage && <section className={`daily-activity-settings${settingsOpen ? ' is-open' : ''}`}>
          <Button type="button" variant="quiet" className="daily-activity-settings-trigger" aria-expanded={settingsOpen} aria-controls="daily-activity-settings-panel" onClick={() => setSettingsOpen((open) => !open)}>
            <span className="daily-activity-settings-icon"><SlidersHorizontal size={19} aria-hidden="true" /></span>
            <span className="daily-activity-settings-copy"><strong>{t('dailyActivity.settingsTitle')}</strong><small>{t('dailyActivity.settingsHint')}</small></span>
            <span className="daily-activity-settings-action">{t('dailyActivity.settingsAction')}</span>
            <span className="daily-activity-settings-count">{t('dailyActivity.settingsChannelCount', { count: filteredChannels.length })}</span>
            <ChevronDown size={18} aria-hidden="true" className="daily-activity-settings-chevron" />
          </Button>
          <div id="daily-activity-settings-panel" className="daily-activity-settings-panel" hidden={!settingsOpen}>{settingsError && <p role="alert" className="daily-activity-save-error">{t('dailyActivity.settingsLoadFailed')}</p>}<div className="daily-activity-channel-settings">{filteredChannels.map((channel) => {
        const draft = drafts[channel.id] ?? { ownerUserId: '', dailyGoal: '', monthlyGoal: '' }
        const people = channel.businessLineId ? lineMembers[channel.businessLineId] ?? [] : members.map((member) => ({ userId: member.user.id, name: member.user.name }))
        return <div className="daily-activity-channel-setting" key={channel.id}><div className="daily-activity-channel-label"><strong>{channel.displayName}</strong><span>{channel.phoneNumber}</span></div><label>{t('dailyActivity.owner')}<SelectField value={draft.ownerUserId} onChange={(event) => { markDraftEdited(channel.id); setDraft(channel.id, { ownerUserId: event.target.value }) }}><option value="">{t('dailyActivity.unassignedOwner')}</option>{people.map((person) => <option key={person.userId} value={person.userId}>{person.name}</option>)}</SelectField></label><label>{t('dailyActivity.dailyContactGoal')}<TextField type="text" inputMode="numeric" pattern="[0-9]{0,5}" maxLength={5} value={draft.dailyGoal} aria-label={t('dailyActivity.dailyContactGoal')} onChange={(event) => { markDraftEdited(channel.id); setDraft(channel.id, { dailyGoal: event.target.value.replace(/\D/g, '').slice(0, 5) }) }} /></label><label>{t('dailyActivity.monthlyContactGoal')}<TextField type="text" inputMode="numeric" pattern="[0-9]{0,5}" maxLength={5} value={draft.monthlyGoal} aria-label={t('dailyActivity.monthlyContactGoal')} onChange={(event) => { markDraftEdited(channel.id); setDraft(channel.id, { monthlyGoal: event.target.value.replace(/\D/g, '').slice(0, 5) }) }} /></label><div className="daily-activity-save-control"><Button variant="primary" type="button" disabled={savingIds.includes(channel.id) || (!saveErrors[channel.id] && draft.ownerUserId === (channel.activityOwnerUserId ?? '') && draft.dailyGoal === (channel.dailyContactGoal?.toString() ?? '') && draft.monthlyGoal === (channel.monthlyContactGoal?.toString() ?? ''))} onClick={() => void saveChannel(channel)}>{savingIds.includes(channel.id) ? t('common.saving') : t('dailyActivity.save')}</Button><div className="daily-activity-save-feedback" aria-live="polite">{saveErrors[channel.id] ? <p role="alert" className="daily-activity-save-error">{saveErrors[channel.id]}</p> : savedIds.includes(channel.id) ? <p role="status" className="daily-activity-save-success">{t('dailyActivity.saved')}</p> : null}</div></div></div>
      })}{filteredChannels.length === 0 && <WorkspaceState kind="empty" compact message={t('dailyActivity.noChannels')} detail={t('dailyActivity.noChannelsHint')} />}</div></div>
        </section>}
      <section className="daily-activity-definition" aria-labelledby="daily-activity-definition-title">
        <h4 className="daily-activity-definition-heading" id="daily-activity-definition-title"><ChartNoAxesCombined size={17} aria-hidden="true" />{t('dailyActivity.definitionTitle')}</h4>
        <ul><li>{t('dailyActivity.definitionConversations')}</li><li>{t('dailyActivity.definitionMessages')}</li><li>{t('dailyActivity.definitionContacts')}</li><li>{t('dailyActivity.definitionAudio')}</li></ul>
      </section>
    </>}
    </div>}
  </section>
}
