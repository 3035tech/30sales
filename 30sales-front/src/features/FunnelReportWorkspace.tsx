import { Tabs } from '../components/ui/TabList'
import { Button, CalendarField } from '../components/ui/FormControls'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { AlertTriangle, RefreshCw, TrendingDown, TrendingUp } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { WorkspaceState } from '../components/ui/WorkspaceState'
import { api, ASSISTANT_RUN_OPERATION, ASSISTANT_RUN_STATUS, OPPORTUNITY_STAGE, type AiUsageReportDto, type FunnelReportDto, type LeadStatus } from '../lib/api'
import './FunnelReportWorkspace.css'
import './HandoffReport.css'
import './LeadFunnelReport.css'
import './AiUsageReport.css'
import { DailyActivityReport } from './DailyActivityReport'
import { ResponseWaitReport } from './ResponseWaitReport'
import { ForecastReport } from './ForecastReport'
import { formatOperationDate, formatOperationDateTime, operationCalendarDate, operationDateBoundary } from '../lib/dateTime'

const REPORT_TAB = {
  overview: 'overview',
  activity: 'activity',
  leads: 'leads',
  pipeline: 'pipeline',
  ai: 'ai',
  responseWait: 'responseWait',
  forecast: 'forecast',
} as const
type ReportTab = typeof REPORT_TAB[keyof typeof REPORT_TAB]
type PipelineReportView = 'all' | 'no_next_action' | 'overdue'
type ForecastReportFilter = { forecastCategory: 'pipeline' | 'best_case' | 'commit' | 'omitted'; currency: string; expectedCloseFrom: string; expectedCloseTo: string }
type LossReportFilter = { lossReasonCategory: 'timing' | 'competitor' | 'price' | 'fit' | 'priority' | 'product' | 'no_decision_maker' | 'no_response' | 'other' | 'uncategorized'; closedAfter: string; closedBefore: string }
const reportTabs: ReportTab[] = Object.values(REPORT_TAB)

const leadStatuses: LeadStatus[] = ['new', 'researching', 'ready', 'queued', 'contacting', 'responded', 'converted_to_sdr', 'invalid_contact', 'no_channel', 'out_of_profile', 'duplicate_review', 'no_response', 'paused', 'do_not_contact']
const salesMetrics = [
  { key: 'leads', label: 'leadsCreated', className: 'leads', read: (day: FunnelReportDto['salesTrend'][number]) => day.leadsCreated },
  { key: 'opportunities', label: 'opportunitiesCreated', className: 'opportunities', read: (day: FunnelReportDto['salesTrend'][number]) => day.opportunitiesCreated },
  { key: 'won', label: 'won', className: 'won', read: (day: FunnelReportDto['salesTrend'][number]) => day.won },
  { key: 'lost', label: 'lost', className: 'lost', read: (day: FunnelReportDto['salesTrend'][number]) => day.lost },
] as const
const cohortMetrics = [
  { key: 'responded', label: 'responded', count: (cohort: FunnelReportDto['leadCohorts'][number]) => cohort.respondedCount, rate: (cohort: FunnelReportDto['leadCohorts'][number]) => cohort.respondedRate, className: 'responded' },
  { key: 'convertedToSdr', label: 'convertedToSdr', count: (cohort: FunnelReportDto['leadCohorts'][number]) => cohort.convertedToSdrCount, rate: (cohort: FunnelReportDto['leadCohorts'][number]) => cohort.convertedToSdrRate, className: 'converted-to-sdr' },
  { key: 'opportunity', label: 'opportunity', count: (cohort: FunnelReportDto['leadCohorts'][number]) => cohort.opportunityCount, rate: (cohort: FunnelReportDto['leadCohorts'][number]) => cohort.opportunityRate, className: 'opportunity' },
] as const
type FunnelSection = 'overview' | 'leads' | 'pipeline'
function reportSectionForTab(tab: ReportTab): FunnelSection | null {
  if (tab === REPORT_TAB.overview || tab === REPORT_TAB.leads || tab === REPORT_TAB.pipeline) return tab
  return null
}
function mergeFunnelSection(previous: FunnelReportDto | null, incoming: FunnelReportDto, section: FunnelSection): FunnelReportDto {
  const base = previous ?? incoming
  if (section === 'overview') return { ...base, from: incoming.from, to: incoming.to, currentOpenCount: incoming.currentOpenCount, openWithoutValueCount: incoming.openWithoutValueCount, openWithoutNextActionCount: incoming.openWithoutNextActionCount, overdueNextActionCount: incoming.overdueNextActionCount, createdInPeriodCount: incoming.createdInPeriodCount, wonInPeriodCount: incoming.wonInPeriodCount, lostInPeriodCount: incoming.lostInPeriodCount, wonAmountByCurrency: incoming.wonAmountByCurrency, acceptedHandoffsInPeriodCount: incoming.acceptedHandoffsInPeriodCount, firstActivityCount: incoming.firstActivityCount, pendingFirstActivityCount: incoming.pendingFirstActivityCount, averageMinutesToFirstActivity: incoming.averageMinutesToFirstActivity, salesTrend: incoming.salesTrend, sellerPerformance: incoming.sellerPerformance, generatedAt: incoming.generatedAt }
  if (section === 'leads') return { ...base, from: incoming.from, to: incoming.to, leadCountsByStatus: incoming.leadCountsByStatus, leadsCreatedInPeriodCount: incoming.leadsCreatedInPeriodCount, leadCohorts: incoming.leadCohorts, generatedAt: incoming.generatedAt }
  return { ...base, from: incoming.from, to: incoming.to, currentStages: incoming.currentStages, stageAging: incoming.stageAging, pipelineValues: incoming.pipelineValues, forecastValues: incoming.forecastValues, lossReasons: incoming.lossReasons, generatedAt: incoming.generatedAt }
}
function emptyFunnelReport(from: string, to: string): FunnelReportDto {
  return { from, to, currentOpenCount: 0, openWithoutValueCount: 0, openWithoutNextActionCount: 0, overdueNextActionCount: 0, currentStages: [], stageAging: [], pipelineValues: [], forecastValues: [], createdInPeriodCount: 0, wonInPeriodCount: 0, lostInPeriodCount: 0, wonAmountByCurrency: [], lossReasons: [], acceptedHandoffsInPeriodCount: 0, firstActivityCount: 0, pendingFirstActivityCount: 0, averageMinutesToFirstActivity: null, leadCountsByStatus: [], leadsCreatedInPeriodCount: 0, salesTrend: [], leadCohorts: [], sellerPerformance: [], generatedAt: '' }
}
function durationLabel(minutes: number, locale: string) {
  const totalMinutes = Math.max(0, Math.round(minutes))
  const hours = Math.floor(totalMinutes / 60)
  const remainder = totalMinutes % 60
  const format = (value: number, unit: 'hour' | 'minute') => new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short' }).format(value)
  return hours ? `${format(hours, 'hour')}${remainder ? ` ${format(remainder, 'minute')}` : ''}` : format(remainder, 'minute')
}

export function FunnelReportWorkspace({ organizationId, canManageActivity, onOpenPipeline }: { organizationId: string; canManageActivity: boolean; onOpenPipeline: (filter: { ownerId?: string | null; stageKey?: string; view: PipelineReportView; forecast?: ForecastReportFilter; loss?: LossReportFilter }) => void }) {
  const { t, i18n } = useTranslation()
  const [searchParams, setSearchParams] = useSearchParams()
  const businessLineId = searchParams.get('businessLineId') ?? undefined
  const [today] = useState(() => operationCalendarDate())
  const [initialRange] = useState(() => operationCalendarDate(-29))
  const validDateParam = (value: string | null, fallback: string) => {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value > today) return fallback
    const parsed = new Date(`${value}T00:00:00.000Z`)
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : fallback
  }
  const initialTo = validDateParam(searchParams.get('to'), today)
  const requestedFrom = validDateParam(searchParams.get('from'), initialRange)
  const initialFrom = requestedFrom <= initialTo ? requestedFrom : initialRange <= initialTo ? initialRange : initialTo
  const [from, setFrom] = useState(initialFrom)
  const [to, setTo] = useState(initialTo)
  const [reportData, setReportData] = useState<FunnelReportDto | null>(null)
  const [reportDataKey, setReportDataKey] = useState<string | null>(null)
  const [loadedReportSections, setLoadedReportSections] = useState<Set<FunnelSection>>(() => new Set())
  const [childRefreshKey, setChildRefreshKey] = useState(0)
  const [aiUsageData, setAiUsageData] = useState<AiUsageReportDto | null>(null)
  const [aiUsageQueryKey, setAiUsageQueryKey] = useState<string | null>(null)
  const [aiUsageUnavailable, setAiUsageUnavailable] = useState(false)
  const initialTab = reportTabs.includes(searchParams.get('reportTab') as ReportTab) ? searchParams.get('reportTab') as ReportTab : REPORT_TAB.overview
  const [activeTab, setActiveTab] = useState<ReportTab>(initialTab)
  const reportTabParam = searchParams.get('reportTab')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date | null>(null)
  const requestVersion = useRef(0)
  const reportQueryKey = JSON.stringify([organizationId, businessLineId ?? null, from, to])

  useEffect(() => {
    const nextTab = reportTabs.includes(reportTabParam as ReportTab) ? reportTabParam as ReportTab : REPORT_TAB.overview
    setActiveTab((current) => current === nextTab ? current : nextTab)
  }, [reportTabParam])

  const selectReportTab = (tab: ReportTab) => {
    setActiveTab(tab)
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      next.set('reportTab', tab)
      return next
    }, { replace: true })
  }

  const refresh = async () => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      next.set('from', from)
      next.set('to', to)
      next.set('reportTab', activeTab)
      return next
    }, { replace: true })
    const version = ++requestVersion.current
    const queryKey = JSON.stringify([organizationId, businessLineId ?? null, from, to])
    if (activeTab === REPORT_TAB.activity || activeTab === REPORT_TAB.responseWait) {
      setLoading(false); setError('')
      return
    }
    if (activeTab === REPORT_TAB.forecast) {
      setLoading(false); setError(''); setChildRefreshKey((current) => current + 1)
      return
    }
    setLoading(true); setError('')
    if (activeTab === REPORT_TAB.ai) {
      try {
        const result = await api.reports.aiUsage(from, to, businessLineId)
        if (version !== requestVersion.current) return
        setAiUsageData(result); setAiUsageQueryKey(queryKey); setAiUsageUnavailable(false)
      } catch {
        if (version !== requestVersion.current) return
        setAiUsageData(null); setAiUsageQueryKey(queryKey); setAiUsageUnavailable(true)
      }
      setLoading(false)
      return
    }
    const section = reportSectionForTab(activeTab)
    if (!section) return
    if (version !== requestVersion.current) return
    try {
      const result = await api.reports.funnel(from, to, businessLineId, section)
      if (version !== requestVersion.current) return
      const sameQuery = reportDataKey === queryKey
      setReportData((current) => mergeFunnelSection(sameQuery ? current : null, result, section))
      setReportDataKey(queryKey)
      setLoadedReportSections((current) => new Set([...(sameQuery ? current : []), section]))
      setLastRefreshedAt(new Date())
    }
    catch { setError(t('funnelReport.loadFailed')) }
    setLoading(false)
  }
  const refreshRef = useRef(refresh)
  useEffect(() => { refreshRef.current = refresh })
  useEffect(() => {
    const section = reportSectionForTab(activeTab)
    const queryKey = JSON.stringify([organizationId, businessLineId ?? null, from, to])
    if (activeTab === REPORT_TAB.forecast) {
      setLoading(false)
      setError('')
      return
    }
    if (activeTab === REPORT_TAB.ai && aiUsageQueryKey === queryKey) {
      setLoading(false)
      setError('')
      return
    }
    if (section && reportDataKey === queryKey && loadedReportSections.has(section)) {
      setLoading(false)
      setError('')
      return
    }
    void refreshRef.current()
    return () => { requestVersion.current += 1 }
  }, [activeTab, businessLineId, organizationId])
  const report = reportDataKey === reportQueryKey ? reportData : activeTab === REPORT_TAB.ai ? emptyFunnelReport(from, to) : null
  const reportSection = reportSectionForTab(activeTab)
  const currentReportSectionLoaded = reportSection !== null && reportDataKey === reportQueryKey && loadedReportSections.has(reportSection)
  const aiUsage = aiUsageQueryKey === reportQueryKey ? aiUsageData : null
  const aiUsageUnavailableForQuery = aiUsageQueryKey === reportQueryKey && aiUsageUnavailable
  const closedCount = (report?.wonInPeriodCount ?? 0) + (report?.lostInPeriodCount ?? 0)
  const winRate = report && closedCount ? Math.round((report.wonInPeriodCount / closedCount) * 100) : null
  const pendingOpportunityCount = (report?.openWithoutNextActionCount ?? 0) + (report?.overdueNextActionCount ?? 0)
  const pendingOpportunityRate = report?.currentOpenCount ? Math.round((pendingOpportunityCount / report.currentOpenCount) * 100) : 0
  const currentLeadCount = useMemo(() => report?.leadCountsByStatus.reduce((total, item) => total + item.count, 0) ?? 0, [report])
  const money = (currency: string, amount: string) => new Intl.NumberFormat(i18n.language, { style: 'currency', currency, maximumFractionDigits: 0 }).format(Number(amount))
  const dateLabel = (value: string) => formatOperationDate(value, i18n.language)
  const aiDays = useMemo(() => Object.values((aiUsage?.points ?? []).reduce<Record<string, { date: string; generations: number; transcriptions: number; failures: number; pending: number; latencyTotal: number; latencyCount: number; cost: number; pricedRuns: number; unpricedRuns: number }>>((days, point) => {
    const day = days[point.date] ?? { date: point.date, generations: 0, transcriptions: 0, failures: 0, pending: 0, latencyTotal: 0, latencyCount: 0, cost: 0, pricedRuns: 0, unpricedRuns: 0 }
    if (point.status === ASSISTANT_RUN_STATUS.completed) {
      if (point.operation === ASSISTANT_RUN_OPERATION.replyGeneration) day.generations += point.runCount
      else day.transcriptions += point.runCount
      day.unpricedRuns += point.unpricedRunCount
      if (point.estimatedCostUsd !== null) { day.cost += Number(point.estimatedCostUsd); day.pricedRuns += point.runCount - point.unpricedRunCount }
    }
    if (point.status === ASSISTANT_RUN_STATUS.failed) day.failures += point.runCount
    if (point.status === ASSISTANT_RUN_STATUS.started) day.pending += point.runCount
    if (point.averageLatencyMs !== null && point.latencySampleCount > 0) { day.latencyTotal += point.averageLatencyMs * point.latencySampleCount; day.latencyCount += point.latencySampleCount }
    days[point.date] = day
    return days
  }, {})).sort((left, right) => left.date.localeCompare(right.date)), [aiUsage])
  const maxAiRuns = useMemo(() => Math.max(1, ...aiDays.map((day) => day.generations + day.transcriptions + day.failures + day.pending)), [aiDays])
  const maxSalesEvents = useMemo(() => Math.max(1, ...report?.salesTrend.flatMap((day) => [day.leadsCreated, day.opportunitiesCreated, day.won, day.lost]) ?? []), [report])
  const stageAgingRows = useMemo(() => (report?.stageAging ?? []).map((item) => ({ ...item, label: item.stage === OPPORTUNITY_STAGE.custom ? item.pipelineStageName ?? item.pipelineStageKey ?? t(`opportunityStages.${item.stage}`) : t(`opportunityStages.${item.stage}`) })), [report, t])
  const stageSnapshotRows = useMemo(() => (report?.currentStages ?? []).map((item) => ({ ...item, label: item.stage === OPPORTUNITY_STAGE.custom ? item.pipelineStageName ?? item.pipelineStageKey ?? t(`opportunityStages.${item.stage}`) : t(`opportunityStages.${item.stage}`) })), [report, t])
  const pipelineValueRows = useMemo(() => (report?.pipelineValues ?? []).map((item) => ({ ...item, label: item.stage === OPPORTUNITY_STAGE.custom ? item.pipelineStageName ?? item.pipelineStageKey ?? t(`opportunityStages.${item.stage}`) : t(`opportunityStages.${item.stage}`) })), [report, t])
  const selectAdjacentReportTab = (current: ReportTab, direction: -1 | 1) => {
    const index = reportTabs.indexOf(current)
    return reportTabs[(index + direction + reportTabs.length) % reportTabs.length]
  }
  const handleReportTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, tab: ReportTab) => {
    let nextTab: ReportTab | null = null
    if (event.key === 'ArrowRight') nextTab = selectAdjacentReportTab(tab, 1)
    if (event.key === 'ArrowLeft') nextTab = selectAdjacentReportTab(tab, -1)
    if (event.key === 'Home') nextTab = reportTabs[0]
    if (event.key === 'End') nextTab = reportTabs[reportTabs.length - 1]
    if (!nextTab) return
    event.preventDefault()
    selectReportTab(nextTab)
    document.getElementById(`funnel-report-tab-${nextTab}`)?.focus()
  }
  const handleRefresh = () => {
    if (activeTab === REPORT_TAB.activity || activeTab === REPORT_TAB.responseWait || activeTab === REPORT_TAB.forecast) {
      setChildRefreshKey((current) => current + 1)
      return
    }
    void refresh()
  }

  return <section className="leads-page funnel-report-page">
    <header className="leads-heading"><div><p className="eyebrow">{t('funnelReport.eyebrow')}</p><h2>{t('funnelReport.title')}</h2><p className="muted">{t('funnelReport.description')}</p></div>{lastRefreshedAt && <span className="workspace-last-refreshed" aria-live="polite">{t('common.updatedAt', { time: formatOperationDateTime(lastRefreshedAt, i18n.language, { timeStyle: 'short' }) })}</span>}<Button className="refresh" onClick={handleRefresh} aria-label={t('funnelReport.refresh')}><RefreshCw size={16} /></Button></header>
    {activeTab !== REPORT_TAB.activity && activeTab !== REPORT_TAB.forecast && <form className="funnel-report-filter" onSubmit={(event) => { event.preventDefault(); if (activeTab === REPORT_TAB.responseWait) setChildRefreshKey((current) => current + 1); else void refresh() }}><label>{t('funnelReport.from')}<CalendarField mode="date" value={from} max={to} onValueChange={(value) => setFrom(value)} required /></label><label>{t('funnelReport.to')}<CalendarField mode="date" value={to} min={from} max={today} onValueChange={(value) => setTo(value)} required /></label><Button variant="primary">{t('funnelReport.apply')}</Button></form>}
    <p className="funnel-report-scope" role="note">{t(businessLineId ? 'funnelReport.lineScope' : 'funnelReport.portfolioScope')}</p>
    <Tabs className="funnel-report-tabs" role="tablist" aria-label={t('funnelReport.sections')} aria-orientation="horizontal">
      {reportTabs.map((tab) => <Button key={tab} id={`funnel-report-tab-${tab}`} type="button" role="tab" aria-controls={`funnel-report-panel-${tab}`} aria-selected={activeTab === tab} tabIndex={activeTab === tab ? 0 : -1} onKeyDown={(event) => handleReportTabKeyDown(event, tab)} onClick={() => selectReportTab(tab)}>{t(`funnelReport.tabs.${tab}`)}</Button>)}
    </Tabs>
    {error && report && <WorkspaceState kind="error" compact message={error} detail={t('table.resultsRetained')} />}
    {loading && report && <WorkspaceState kind="stale" compact message={t('table.refreshingResults')} detail={t('table.showingPreviousResults')} />}
    <div id={`funnel-report-panel-${REPORT_TAB.activity}`} className="funnel-report-tab-panel" role="tabpanel" aria-labelledby={`funnel-report-tab-${REPORT_TAB.activity}`} tabIndex={0} hidden={activeTab !== REPORT_TAB.activity}>
      {activeTab === REPORT_TAB.activity && <DailyActivityReport key={childRefreshKey} organizationId={organizationId} businessLineId={businessLineId} date={today} canManage={canManageActivity} />}
    </div>
    <div id={`funnel-report-panel-${REPORT_TAB.responseWait}`} className="funnel-report-tab-panel" role="tabpanel" aria-labelledby={`funnel-report-tab-${REPORT_TAB.responseWait}`} tabIndex={0} hidden={activeTab !== REPORT_TAB.responseWait}>
      {activeTab === REPORT_TAB.responseWait && <ResponseWaitReport key={childRefreshKey} from={from} to={to} businessLineId={businessLineId} />}
    </div>
    <div id={`funnel-report-panel-${REPORT_TAB.forecast}`} className="funnel-report-tab-panel" role="tabpanel" aria-labelledby={`funnel-report-tab-${REPORT_TAB.forecast}`} tabIndex={0} hidden={activeTab !== REPORT_TAB.forecast}>
      {activeTab === REPORT_TAB.forecast && <ForecastReport businessLineId={businessLineId} refreshKey={childRefreshKey} onOpenPipeline={onOpenPipeline} />}
    </div>
    {loading && !report && activeTab !== REPORT_TAB.forecast ? <div aria-hidden="true">
      <div className="funnel-report-metrics funnel-sk-metrics">{Array.from({ length: 5 }, (_, i) => <article key={i}><span className="skeleton funnel-sk-label" style={{ width: `${[72, 60, 68, 55, 65][i]}%` }} /><strong className="skeleton funnel-sk-value" /></article>)}</div>
      <div className="funnel-report-panel funnel-sk-panel"><div className="funnel-report-panel-head"><div><span className="skeleton funnel-sk-panel-title" /><span className="skeleton funnel-sk-panel-sub" /></div></div><div className="funnel-sk-table">{Array.from({ length: 4 }, (_, i) => <div key={i} className="funnel-sk-row"><span className="skeleton funnel-sk-cell" style={{ width: `${[80, 68, 85, 72][i]}%` }} /></div>)}</div></div>
    </div> : report && <>
      <div id={`funnel-report-panel-${REPORT_TAB.overview}`} className="funnel-report-tab-panel" role="tabpanel" aria-labelledby={`funnel-report-tab-${REPORT_TAB.overview}`} tabIndex={0} hidden={activeTab !== REPORT_TAB.overview || !currentReportSectionLoaded}>
      <div className="funnel-report-metrics">
        <article><span>{t('funnelReport.currentOpen')}</span><strong>{report.currentOpenCount}</strong><small>{t('funnelReport.currentOpenHint')}</small></article>
        <article><span><TrendingUp size={15} />{t('funnelReport.won')}</span><strong>{report.wonInPeriodCount}</strong><small>{report.wonAmountByCurrency.length ? report.wonAmountByCurrency.map((item) => money(item.currency, item.amount)).join(' · ') : t('funnelReport.noWonValue')}</small></article>
        <article><span><TrendingDown size={15} />{t('funnelReport.lost')}</span><strong>{report.lostInPeriodCount}</strong><small>{winRate === null ? t('funnelReport.noDecisions') : t('funnelReport.winRate', { rate: winRate })}</small></article>
        <article className={pendingOpportunityCount ? 'risk' : ''}><span><AlertTriangle size={15} />{t('funnelReport.needsAttention')}</span><strong>{pendingOpportunityCount}</strong><small>{t('funnelReport.pendingOpportunityRate', { rate: pendingOpportunityRate })}</small><div className="report-risk-drilldowns"><Button type="button" disabled={!report.openWithoutNextActionCount} onClick={() => onOpenPipeline({ view: 'no_next_action' })}>{t('funnelReport.sellerPerformance.missingAction')} · {report.openWithoutNextActionCount}</Button><Button type="button" disabled={!report.overdueNextActionCount} onClick={() => onOpenPipeline({ view: 'overdue' })}>{t('funnelReport.sellerPerformance.overdue')} · {report.overdueNextActionCount}</Button></div></article>
        <article><span>{t('leadFunnelReport.created')}</span><strong>{report.leadsCreatedInPeriodCount}</strong><small>{t('leadFunnelReport.createdHint')}</small></article>
      </div>
      <section className="funnel-report-panel seller-performance-panel"><div className="funnel-report-panel-head"><div><h3>{t('funnelReport.sellerPerformance.title')}</h3><p>{t('funnelReport.sellerPerformance.hint')}</p></div><span>{report.sellerPerformance.length}</span></div>{report.sellerPerformance.length ? <div className="pipeline-value-table-wrap"><table><thead><tr><th scope="col">{t('funnelReport.sellerPerformance.seller')}</th><th scope="col">{t('funnelReport.sellerPerformance.open')}</th><th scope="col">{t('funnelReport.sellerPerformance.missingAction')}</th><th scope="col">{t('funnelReport.sellerPerformance.overdue')}</th><th scope="col">{t('funnelReport.sellerPerformance.won')}</th><th scope="col">{t('funnelReport.sellerPerformance.lost')}</th><th scope="col">{t('funnelReport.sellerPerformance.actions')}</th></tr></thead><tbody>{[...report.sellerPerformance].sort((left, right) => right.openCount - left.openCount || right.wonInPeriodCount - left.wonInPeriodCount || (left.ownerName ?? '').localeCompare(right.ownerName ?? '', i18n.language)).map((seller) => <tr key={seller.ownerUserId ?? 'unassigned'}><th scope="row">{seller.ownerName ?? t('pipeline.unassignedOwner')}</th><td>{seller.openCount}</td><td><Button type="button" disabled={!seller.openWithoutNextActionCount} aria-label={`${seller.ownerName ?? t('pipeline.unassignedOwner')} · ${t('funnelReport.sellerPerformance.missingAction')}`} onClick={() => onOpenPipeline({ ownerId: seller.ownerUserId, view: 'no_next_action' })}>{seller.openWithoutNextActionCount}</Button></td><td><Button type="button" disabled={!seller.overdueNextActionCount} aria-label={`${seller.ownerName ?? t('pipeline.unassignedOwner')} · ${t('funnelReport.sellerPerformance.overdue')}`} onClick={() => onOpenPipeline({ ownerId: seller.ownerUserId, view: 'overdue' })}>{seller.overdueNextActionCount}</Button></td><td>{seller.wonInPeriodCount}</td><td>{seller.lostInPeriodCount}</td><td><Button type="button" onClick={() => onOpenPipeline({ ownerId: seller.ownerUserId, view: 'all' })}>{t('funnelReport.sellerPerformance.openPipeline')}</Button></td></tr>)}</tbody></table></div> : <p className="stage-aging-empty">{t('funnelReport.sellerPerformance.empty')}</p>}</section>
      <section className="funnel-report-panel sales-trend-panel"><div className="funnel-report-panel-head"><div><h3>{t('funnelReport.salesTrendTitle')}</h3><p>{t('funnelReport.salesTrendHint')}</p></div><span>{report.salesTrend.reduce((sum, day) => sum + day.leadsCreated + day.opportunitiesCreated + day.won + day.lost, 0)}</span></div>{report.salesTrend.length ? <><div className="sales-trend-chart" aria-hidden="true">{report.salesTrend.map((day) => <div className="sales-trend-row" key={day.date}><time dateTime={day.date}>{new Intl.DateTimeFormat(i18n.language, { day: '2-digit', month: 'short' }).format(new Date(`${day.date}T12:00:00`))}</time><div className="sales-trend-metrics">{salesMetrics.map((metric) => { const value = metric.read(day); return <span className={`sales-trend-metric ${metric.className}`} key={metric.key}><i style={{ width: `${(value / maxSalesEvents) * 100}%` }} /><b>{value}</b></span> })}</div></div>)}</div><div className="sales-trend-legend">{salesMetrics.map((metric) => <span className={metric.className} key={metric.key}><i />{t(`funnelReport.salesTrendColumns.${metric.label}`)}</span>)}</div><div className="sr-only"><table><caption>{t('funnelReport.salesTrendAccessible')}</caption><thead><tr><th scope="col">{t('funnelReport.aiUsageColumns.date')}</th>{salesMetrics.map((metric) => <th scope="col" key={metric.key}>{t(`funnelReport.salesTrendColumns.${metric.label}`)}</th>)}</tr></thead><tbody>{report.salesTrend.map((day) => <tr key={day.date}><th scope="row">{dateLabel(day.date)}</th><td>{day.leadsCreated}</td><td>{day.opportunitiesCreated}</td><td>{day.won}</td><td>{day.lost}</td></tr>)}</tbody></table></div></> : <p className="ai-usage-empty">{t('funnelReport.salesTrendEmpty')}</p>}</section>
      <section className="funnel-report-panel handoff-report-panel"><div><h3>{t('handoffFirstActivity.title')}</h3><p>{t('handoffFirstActivity.description')}</p></div><strong>{report.averageMinutesToFirstActivity === null ? '—' : durationLabel(report.averageMinutesToFirstActivity, i18n.language)}</strong><small>{t('handoffFirstActivity.breakdown', { tracked: report.firstActivityCount, accepted: report.acceptedHandoffsInPeriodCount, pending: report.pendingFirstActivityCount })}</small></section>
      <p className="funnel-report-definition">{t('funnelReport.definitions', { from: dateLabel(report.from), to: dateLabel(report.to), created: report.createdInPeriodCount })}</p>
      {report.generatedAt && <p className="funnel-report-updated">{t('funnelReport.updatedAt', { value: formatOperationDateTime(report.generatedAt, i18n.language, { dateStyle: 'short', timeStyle: 'short' }) })}</p>}
      </div>
      <div id={`funnel-report-panel-${REPORT_TAB.leads}`} className="funnel-report-tab-panel" role="tabpanel" aria-labelledby={`funnel-report-tab-${REPORT_TAB.leads}`} tabIndex={0} hidden={activeTab !== REPORT_TAB.leads || !currentReportSectionLoaded}>
      <section className="funnel-report-panel lead-cohort-panel"><div className="funnel-report-panel-head"><div><h3>{t('funnelReport.cohortTitle')}</h3><p>{t('funnelReport.cohortHint')}</p></div><span>{report.leadCohorts.reduce((sum, cohort) => sum + cohort.leadCount, 0)}</span></div>{report.leadCohorts.length ? <><div className="cohort-chart" aria-hidden="true">{report.leadCohorts.map((cohort) => <div className="cohort-row" key={cohort.date}><div className="cohort-label"><time dateTime={cohort.date}>{dateLabel(cohort.date)}</time><small>{t('funnelReport.cohortAge', { days: cohort.ageDays })} · n={cohort.leadCount}</small></div><div className="cohort-rates">{cohortMetrics.map((metric) => <span className={metric.className} key={metric.key}><i style={{ width: `${metric.rate(cohort)}%` }} /><b>{metric.rate(cohort).toFixed(1)}%</b><small>{metric.count(cohort)}</small></span>)}</div></div>)}</div><div className="cohort-legend">{cohortMetrics.map((metric) => <span className={metric.className} key={metric.key}><i />{t(`funnelReport.cohortColumns.${metric.label}`)}</span>)}</div><div className="sr-only"><table><caption>{t('funnelReport.cohortAccessible')}</caption><thead><tr><th scope="col">{t('funnelReport.aiUsageColumns.date')}</th><th scope="col">{t('funnelReport.cohortColumns.population')}</th>{cohortMetrics.map((metric) => <th scope="col" key={metric.key}>{t(`funnelReport.cohortColumns.${metric.label}`)}</th>)}<th scope="col">{t('funnelReport.cohortColumns.age')}</th></tr></thead><tbody>{report.leadCohorts.map((cohort) => <tr key={cohort.date}><th scope="row">{dateLabel(cohort.date)}</th><td>{cohort.leadCount}</td>{cohortMetrics.map((metric) => <td key={metric.key}>{metric.count(cohort)} ({metric.rate(cohort).toFixed(1)}%)</td>)}<td>{cohort.ageDays}</td></tr>)}</tbody></table></div></> : <p className="ai-usage-empty">{t('funnelReport.cohortEmpty')}</p>}</section>
      <section className="funnel-report-panel"><div className="funnel-report-panel-head"><div><h3>{t('leadFunnelReport.title')}</h3><p>{t('leadFunnelReport.hint')}</p></div><span>{currentLeadCount}</span></div><div className="funnel-stage-list">{leadStatuses.map((status) => { const count = report.leadCountsByStatus.find((item) => item.status === status)?.count ?? 0; const width = currentLeadCount ? Math.max((count / currentLeadCount) * 100, count ? 3 : 0) : 0; return <div className="funnel-stage-row" key={status}><span>{t(`leadStatuses.${status}`)}</span><div className="funnel-stage-track"><i style={{ width: `${width}%` }} /></div><strong>{count}</strong></div> })}</div></section>
      </div>
      <div id={`funnel-report-panel-${REPORT_TAB.ai}`} className="funnel-report-tab-panel" role="tabpanel" aria-labelledby={`funnel-report-tab-${REPORT_TAB.ai}`} tabIndex={0} hidden={activeTab !== REPORT_TAB.ai}>
      <section className="funnel-report-panel ai-usage-panel"><div className="funnel-report-panel-head"><div><h3>{t('funnelReport.aiUsageTitle')}</h3><p>{t('funnelReport.aiUsageHint')}</p><p>{t('funnelReport.aiUsagePeriod', { from: dateLabel(from), to: dateLabel(to) })}</p></div><span>{aiUsage ? aiDays.reduce((sum, day) => sum + day.generations + day.transcriptions, 0) : '—'}</span></div>{aiUsage && aiDays.length ? <><div className="ai-usage-chart" aria-hidden="true"><div className="ai-usage-legend"><span><i />{t('funnelReport.aiUsageRuns')}</span><span><i />{t('funnelReport.aiUsageFailures')}</span></div>
        {aiDays.map((day) => <div className="ai-usage-row" key={day.date}><time dateTime={day.date}>{formatOperationDate(day.date, i18n.language, { day: '2-digit', month: 'short' })}</time><div className="ai-usage-track"><i style={{ width: `${((day.generations + day.transcriptions) / maxAiRuns) * 100}%` }} /><b style={{ width: `${(day.failures / maxAiRuns) * 100}%` }} /></div><span>{t('funnelReport.aiUsageCounts', { generations: day.generations, transcriptions: day.transcriptions, failures: day.failures, pending: day.pending })}</span><small>{day.latencyCount ? t('funnelReport.aiUsageLatency', { value: Math.round(day.latencyTotal / day.latencyCount) }) : '—'} · {day.pricedRuns ? new Intl.NumberFormat(i18n.language, { style: 'currency', currency: 'USD', maximumFractionDigits: 4 }).format(day.cost) : '—'}{day.unpricedRuns > 0 ? ` · ${t('funnelReport.aiUsageUnpriced', { count: day.unpricedRuns })}` : ''}</small></div>)}
      </div><div className="sr-only"><table><caption>{t('funnelReport.aiUsageAccessible')}</caption><thead><tr>{['date', 'generations', 'transcriptions', 'failures', 'pending', 'latency', 'cost'].map((key) => <th key={key} scope="col">{t(`funnelReport.aiUsageColumns.${key}`)}</th>)}</tr></thead><tbody>{aiDays.map((day) => <tr key={day.date}><th scope="row">{dateLabel(day.date)}</th><td>{day.generations}</td><td>{day.transcriptions}</td><td>{day.failures}</td><td>{day.pending}</td><td>{day.latencyCount ? Math.round(day.latencyTotal / day.latencyCount) : '—'}</td><td>{day.pricedRuns ? day.cost.toFixed(10) : '—'}{day.unpricedRuns > 0 ? ` · ${t('funnelReport.aiUsageUnpriced', { count: day.unpricedRuns })}` : ''}</td></tr>)}</tbody></table></div></> : <p className="ai-usage-empty">{t(aiUsageUnavailableForQuery ? 'funnelReport.aiUsageUnavailable' : aiUsage ? 'funnelReport.aiUsageEmpty' : loading ? 'funnelReport.aiUsageLoading' : 'funnelReport.aiUsageApply')}</p>}</section>
      </div>
      <div id={`funnel-report-panel-${REPORT_TAB.pipeline}`} className="funnel-report-tab-panel" role="tabpanel" aria-labelledby={`funnel-report-tab-${REPORT_TAB.pipeline}`} tabIndex={0} hidden={activeTab !== REPORT_TAB.pipeline || !currentReportSectionLoaded}>
      <section className="funnel-report-panel"><div className="funnel-report-panel-head"><div><h3>{t('funnelReport.lossReasons.title')}</h3><p>{t('funnelReport.lossReasons.hint')}</p></div><span>{report.lossReasons.reduce((sum, row) => sum + row.count, 0)}</span></div>{report.lossReasons.length ? <div className="pipeline-value-table-wrap"><table><thead><tr><th scope="col">{t('pipeline.lossReasonCategory')}</th><th scope="col">{t('funnelReport.sellerPerformance.lost')}</th></tr></thead><tbody>{report.lossReasons.map((row) => <tr key={row.category}><th scope="row"><Button type="button" onClick={() => onOpenPipeline({ view: 'all', loss: { lossReasonCategory: row.category, closedAfter: operationDateBoundary(from), closedBefore: operationDateBoundary(to, 1) } })}>{t(`pipeline.lossReasonCategories.${row.category}`)}</Button></th><td>{row.count}</td></tr>)}</tbody></table></div> : <p className="stage-aging-empty">{t('funnelReport.lossReasons.empty')}</p>}</section><section className="funnel-report-panel"><div className="funnel-report-panel-head"><div><h3>{t('funnelReport.forecastValue.title')}</h3><p>{t('funnelReport.forecastValue.hint')}</p></div><span>{report.forecastValues.reduce((sum, row) => sum + row.opportunityCount, 0)}</span></div>{report.forecastValues.length ? <div className="pipeline-value-table-wrap"><table><thead><tr><th scope="col">{t('funnelReport.pipelineValue.currency')}</th><th scope="col">{t('funnelReport.forecastValue.category')}</th><th scope="col">{t('funnelReport.pipelineValue.amount')}</th><th scope="col">{t('funnelReport.pipelineValue.opportunities')}</th></tr></thead><tbody>{report.forecastValues.map((row) => <tr key={`${row.category}:${row.currency}`}><td>{row.currency}</td><th scope="row"><Button type="button" onClick={() => onOpenPipeline({ view: 'all', forecast: { forecastCategory: row.category, currency: row.currency, expectedCloseFrom: from, expectedCloseTo: to } })}>{t(`funnelReport.forecastValue.categories.${row.category}`)}</Button></th><td>{money(row.currency, row.amount)}</td><td>{row.opportunityCount}</td></tr>)}</tbody></table></div> : <p className="stage-aging-empty">{t('funnelReport.forecastValue.empty')}</p>}</section><section className="funnel-report-panel"><div className="funnel-report-panel-head"><div><h3>{t('funnelReport.stageSnapshot')}</h3><p>{t('funnelReport.stageSnapshotHint')}</p></div><span>{report.currentOpenCount}</span></div>{stageSnapshotRows.length ? <div className="funnel-stage-list">{stageSnapshotRows.map((stage) => { const width = report.currentOpenCount ? Math.max((stage.count / report.currentOpenCount) * 100, stage.count ? 3 : 0) : 0; return <div className="funnel-stage-row" key={`${stage.stage}:${stage.pipelineStageKey ?? stage.stage}:${stage.pipelineStageName ?? ''}`}><Button type="button" className="funnel-stage-drilldown" disabled={!stage.count} aria-label={stage.label} onClick={() => onOpenPipeline({ view: "all", stageKey: stage.pipelineStageKey ?? stage.stage })}>{stage.label}</Button><div className="funnel-stage-track"><i style={{ width: `${width}%` }} /></div><strong>{stage.count}</strong></div> })}</div> : <p className="stage-aging-empty">{t('funnelReport.stageSnapshotEmpty')} <Button type="button" className="text-button" onClick={() => onOpenPipeline({ view: 'all' })}>{t('funnelReport.sellerPerformance.openPipeline')}</Button></p>}</section><section className="funnel-report-panel stage-aging-panel"><div className="funnel-report-panel-head"><div><h3>{t('funnelReport.stageAging.title')}</h3><p>{t('funnelReport.stageAging.hint')}</p></div><span>{stageAgingRows.reduce((total, row) => total + row.upTo7DaysCount + row.days8To14Count + row.days15To30Count + row.over30DaysCount, 0)}</span></div>{stageAgingRows.length ? <><p id="stage-aging-scroll-hint" className="table-scroll-hint">{t('funnelReport.stageAging.scrollHint')}</p><div className="stage-aging-table-wrap" role="region" tabIndex={0} aria-label={t('funnelReport.stageAging.title')} aria-describedby="stage-aging-scroll-hint"><table><thead><tr><th scope="col">{t('funnelReport.stageAging.stage')}</th><th scope="col">{t('funnelReport.stageAging.upTo7Days')}</th><th scope="col">{t('funnelReport.stageAging.days8To14')}</th><th scope="col">{t('funnelReport.stageAging.days15To30')}</th><th scope="col">{t('funnelReport.stageAging.over30Days')}</th></tr></thead><tbody>{stageAgingRows.map((row) => <tr key={`${row.stage}:${row.pipelineStageKey ?? row.stage}:${row.pipelineStageName ?? ''}`}><th scope="row">{row.label}</th><td>{row.upTo7DaysCount}</td><td>{row.days8To14Count}</td><td>{row.days15To30Count}</td><td className={row.over30DaysCount ? 'stage-aging-risk' : ''}>{row.over30DaysCount}</td></tr>)}</tbody></table></div></> : <p className="stage-aging-empty">{t('funnelReport.stageAging.empty')}</p>}</section><section className="funnel-report-panel pipeline-value-panel"><div className="funnel-report-panel-head"><div><h3>{t('funnelReport.pipelineValue.title')}</h3><p>{t('funnelReport.pipelineValue.hint', { unvalued: report.openWithoutValueCount })}</p></div><span>{pipelineValueRows.reduce((total, row) => total + row.opportunityCount, 0)}</span></div>{pipelineValueRows.length ? <><p id="pipeline-value-table-scroll-hint" className="table-scroll-hint">{t('table.scrollHint')}</p><div className="pipeline-value-table-wrap" role="region" tabIndex={0} aria-label={t('funnelReport.pipelineValue.title')} aria-describedby="pipeline-value-table-scroll-hint"><table><thead><tr><th scope="col">{t('funnelReport.pipelineValue.stage')}</th><th scope="col">{t('funnelReport.pipelineValue.currency')}</th><th scope="col">{t('funnelReport.pipelineValue.amount')}</th><th scope="col">{t('funnelReport.pipelineValue.opportunities')}</th></tr></thead><tbody>{pipelineValueRows.map((row) => <tr key={`${row.stage}:${row.pipelineStageKey ?? row.stage}:${row.pipelineStageName ?? ''}:${row.currency}`}><th scope="row">{row.label}</th><td>{row.currency}</td><td>{money(row.currency, row.amount)}</td><td>{row.opportunityCount}</td></tr>)}</tbody></table></div></> : <p className="stage-aging-empty">{t('funnelReport.pipelineValue.empty')}</p>}</section>
      </div>
    </>}
    {!loading && !report && error && <WorkspaceState kind="error" message={error} />}
  </section>
}
