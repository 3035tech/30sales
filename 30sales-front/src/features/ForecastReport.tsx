import { useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../components/ui/FormControls'
import { DataTable, type DataTableColumn } from '../components/ui/DataTable'
import { WorkspaceState } from '../components/ui/WorkspaceState'
import { api, type ForecastReportDto } from '../lib/api'
import { formatOperationDate, formatOperationDateTime, operationCalendarDate } from '../lib/dateTime'
import './ForecastReport.css'

type ForecastGranularity = 'week' | 'month'
type ForecastSortKey = 'periodStart' | 'ownerName' | 'category' | 'currency' | 'amount' | 'opportunityCount'
type ForecastCategory = 'pipeline' | 'best_case' | 'commit' | 'omitted'
type ForecastFilter = { forecastCategory: ForecastCategory; currency: string; expectedCloseFrom: string; expectedCloseTo: string }

function rangeFor(granularity: ForecastGranularity): { from: string; to: string } {
  const today = operationCalendarDate()
  const [year, month, day] = today.split('-').map(Number)
  if (granularity === 'month') return { from: today, to: new Date(Date.UTC(year, month + 11, 0)).toISOString().slice(0, 10) }
  const fromDate = new Date(Date.UTC(year, month - 1, day))
  const monday = new Date(fromDate)
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7))
  const to = new Date(monday)
  to.setUTCDate(to.getUTCDate() + 83)
  return { from: today, to: to.toISOString().slice(0, 10) }
}

function periodBounds(periodStart: string, granularity: ForecastGranularity): { from: string; to: string } {
  const end = new Date(`${periodStart}T00:00:00.000Z`)
  if (granularity === 'week') end.setUTCDate(end.getUTCDate() + 6)
  else end.setUTCMonth(end.getUTCMonth() + 1, 0)
  return { from: periodStart, to: end.toISOString().slice(0, 10) }
}

export function ForecastReport({ businessLineId, refreshKey, onOpenPipeline }: {
  businessLineId?: string
  refreshKey: number
  onOpenPipeline: (filter: { ownerId?: string | null; view: 'all'; forecast?: ForecastFilter }) => void
}) {
  const { t, i18n } = useTranslation()
  const summaryScrollHintId = useId()
  const [granularity, setGranularity] = useState<ForecastGranularity>('week')
  const [reportData, setReportData] = useState<ForecastReportDto | null>(null)
  const [reportQueryKey, setReportQueryKey] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [offset, setOffset] = useState(0)
  const [limit, setLimit] = useState(25)
  const [sort, setSort] = useState<{ key: ForecastSortKey; direction: 'asc' | 'desc' }>({ key: 'periodStart', direction: 'asc' })
  const range = useMemo(() => rangeFor(granularity), [granularity, refreshKey])
  const queryKey = JSON.stringify([range.from, range.to, granularity, businessLineId ?? null, offset, limit, sort.key, sort.direction])
  const report = reportQueryKey === queryKey ? reportData : null
  const periodLabel = (value: string) => formatOperationDate(value, i18n.language, granularity === 'month'
    ? { month: 'long', year: 'numeric' }
    : { day: '2-digit', month: 'short', year: 'numeric' })

  useEffect(() => {
    let active = true
    setLoading(true)
    setError(false)
    void api.reports.forecast({ ...range, granularity, businessLineId, offset, limit, sortBy: sort.key, sortDirection: sort.direction })
      .then((result) => { if (active) { setReportData(result); setReportQueryKey(queryKey) } })
      .catch(() => { if (active) setError(true) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [businessLineId, granularity, limit, offset, queryKey, range, refreshKey, sort.direction, sort.key])

  const money = (currency: string, amount: string) => new Intl.NumberFormat(i18n.language, { style: 'currency', currency }).format(Number(amount))
  const columns: DataTableColumn<ForecastReportDto['rows'][number], ForecastSortKey>[] = [
    { id: 'periodStart', label: t('funnelReport.forecast.columns.period'), render: (row) => periodLabel(row.periodStart) },
    { id: 'ownerName', label: t('funnelReport.forecast.columns.owner'), render: (row) => row.ownerName ?? t('funnelReport.forecast.unassigned') },
    { id: 'category', label: t('funnelReport.forecastValue.category'), render: (row) => t(`funnelReport.forecastValue.categories.${row.category}`) },
    { id: 'currency', label: t('funnelReport.pipelineValue.currency'), render: (row) => row.currency ?? '—' },
    { id: 'amount', label: t('funnelReport.pipelineValue.amount'), render: (row) => row.currency && row.amount !== null ? money(row.currency, row.amount) : '—' },
    { id: 'opportunityCount', label: t('funnelReport.forecast.columns.opportunities'), render: (row) => {
      if (!row.currency || row.amount === null) return row.opportunityCount
      const currency = row.currency
      return <Button type="button" className="forecast-drilldown" aria-label={t('funnelReport.forecast.drilldown', { count: row.opportunityCount, owner: row.ownerName ?? t('funnelReport.forecast.unassigned'), category: t(`funnelReport.forecastValue.categories.${row.category}`), period: periodLabel(row.periodStart), currency })} onClick={() => {
        const bounds = periodBounds(row.periodStart, granularity)
        onOpenPipeline({ ownerId: row.ownerUserId, view: 'all', forecast: { forecastCategory: row.category, currency, expectedCloseFrom: bounds.from < range.from ? range.from : bounds.from, expectedCloseTo: bounds.to > range.to ? range.to : bounds.to } })
      }}>{row.opportunityCount}</Button>
    } },
  ]
  const summaryRows = report?.summary.byCategoryCurrency ?? []

  return <div className="forecast-report">
    <section className="funnel-report-panel forecast-report-panel">
      <header className="forecast-report-heading">
        <div><h3>{t('funnelReport.forecast.title')}</h3><p>{t('funnelReport.forecast.hint', { from: formatOperationDate(range.from, i18n.language), to: formatOperationDate(range.to, i18n.language) })}</p></div>
        <div className="forecast-period-switch" role="group" aria-label={t('funnelReport.forecast.period')}>
          <Button type="button" aria-pressed={granularity === 'week'} disabled={loading} onClick={() => { setGranularity('week'); setOffset(0) }}>{t('funnelReport.forecast.weekly')}</Button>
          <Button type="button" aria-pressed={granularity === 'month'} disabled={loading} onClick={() => { setGranularity('month'); setOffset(0) }}>{t('funnelReport.forecast.monthly')}</Button>
        </div>
      </header>
      {report && <div className="forecast-report-metrics">
        <article><span>{t('funnelReport.forecast.opportunities')}</span><strong>{report.summary.opportunityCount}</strong></article>
        <article><span>{t('funnelReport.forecast.valued')}</span><strong>{report.summary.valuedOpportunityCount}</strong></article>
        <article><span>{t('funnelReport.forecast.withoutValue')}</span><strong>{report.summary.unvaluedOpportunityCount}</strong></article>
      </div>}
      {error && report && <WorkspaceState kind="error" compact message={t('funnelReport.forecast.loadFailed')} detail={t('table.resultsRetained')} />}
      {report && summaryRows.length > 0 && <div className="forecast-summary-wrap"><h4>{t('funnelReport.forecast.totals')}</h4><p id={summaryScrollHintId} className="table-scroll-hint">{t('table.scrollHint')}</p><div className="pipeline-value-table-wrap" role="region" tabIndex={0} aria-label={t('funnelReport.forecast.totals')} aria-describedby={summaryScrollHintId}><table><thead><tr><th scope="col">{t('funnelReport.forecastValue.category')}</th><th scope="col">{t('funnelReport.pipelineValue.currency')}</th><th scope="col">{t('funnelReport.pipelineValue.amount')}</th><th scope="col">{t('funnelReport.forecast.columns.opportunities')}</th></tr></thead><tbody>{summaryRows.map((row) => <tr key={`${row.category}:${row.currency ?? 'none'}`}><th scope="row">{t(`funnelReport.forecastValue.categories.${row.category}`)}</th><td>{row.currency ?? '—'}</td><td>{row.currency && row.amount !== null ? money(row.currency, row.amount) : '—'}</td><td>{row.opportunityCount}</td></tr>)}</tbody></table></div></div>}
      {report?.generatedAt && <p className="forecast-updated">{t('funnelReport.forecast.updatedAt', { value: formatOperationDateTime(report.generatedAt, i18n.language, { dateStyle: 'short', timeStyle: 'short' }) })}</p>}
    </section>
    <section className="funnel-report-panel forecast-report-panel forecast-detail-panel">
      <header className="forecast-detail-heading"><div><h3>{t('funnelReport.forecast.breakdownTitle')}</h3><p>{t('funnelReport.forecast.breakdownHint')}</p></div></header>
      <DataTable rows={report?.rows ?? []} columns={columns} getRowId={(row) => `${row.periodStart}:${row.ownerUserId ?? 'unassigned'}:${row.category}:${row.currency ?? 'none'}`} sort={sort} onSortChange={(key, direction) => { setSort({ key, direction }); setOffset(0) }} pagination={report?.pagination ?? { offset, limit, total: 0, hasNextPage: false }} onPageChange={setOffset} onPageSizeChange={(value) => { setLimit(value); setOffset(0) }} loading={loading} emptyState={error ? t('funnelReport.forecast.loadFailed') : t('funnelReport.forecast.empty')} emptyStateKind={error ? 'error' : 'empty'} />
    </section>
  </div>
}
