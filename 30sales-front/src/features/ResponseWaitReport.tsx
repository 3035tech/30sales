import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../components/ui/FormControls'
import { WorkspaceState } from '../components/ui/WorkspaceState'
import { api, type ResponseWaitReportDto } from '../lib/api'
import { formatOperationDate } from '../lib/dateTime'
import './ResponseWaitReport.css'

function durationLabel(minutes: number | null, locale: string) {
  if (minutes === null) return '—'
  const total = Math.max(0, Math.round(minutes))
  const hours = Math.floor(total / 60)
  const remainder = total % 60
  const formatter = (value: number, unit: 'hour' | 'minute') => new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short' }).format(value)
  return hours ? `${formatter(hours, 'hour')}${remainder ? ` ${formatter(remainder, 'minute')}` : ''}` : formatter(remainder, 'minute')
}

export function ResponseWaitReport({ from, to, businessLineId }: { from: string; to: string; businessLineId?: string }) {
  const { t, i18n } = useTranslation()
  const [report, setReport] = useState<ResponseWaitReportDto | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  const [sort, setSort] = useState<{ key: 'attendantName' | 'phoneNumber' | 'answeredCount' | 'averageWaitMinutes' | 'medianWaitMinutes' | 'waitingCount' | 'attentionCount' | 'overdueCount' | 'averageCurrentWaitMinutes' | 'oldestCurrentWaitMinutes'; descending: boolean }>({ key: 'attendantName', descending: false })
  useEffect(() => {
    let active = true
    setLoading(true)
    setError(false)
    void api.reports.responseWait(from, to, businessLineId).then((result) => { if (active) setReport(result) }).catch(() => { if (active) setError(true) }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [from, to, businessLineId, retry])

  const rows = report?.rows ?? []
  const activeRows = rows.filter((row) => !row.noBusinessHours)
  const sortedRows = [...activeRows].sort((left, right) => {
    const a = left[sort.key] ?? -1
    const b = right[sort.key] ?? -1
    const comparison = typeof a === 'string' && typeof b === 'string' ? a.localeCompare(b, i18n.language) : Number(a) - Number(b)
    return sort.descending ? -comparison : comparison
  })
  const answered = activeRows.reduce((sum, row) => sum + row.answeredCount, 0)
  const waiting = activeRows.reduce((sum, row) => sum + row.waitingCount, 0)
  const attention = activeRows.reduce((sum, row) => sum + row.attentionCount, 0)
  const overdue = activeRows.reduce((sum, row) => sum + row.overdueCount, 0)
  const unconfigured = rows.filter((row) => row.noBusinessHours)
  const tableHintId = 'response-wait-table-hint'
  return <section className="funnel-report-panel response-wait-report" aria-labelledby="response-wait-title" aria-busy={loading}>
    <div className="funnel-report-panel-head"><div><h3 id="response-wait-title">{t('responseWait.title')}</h3><p>{t('responseWait.description')}</p><p>{t('responseWait.period', { from: formatOperationDate(from, i18n.language), to: formatOperationDate(to, i18n.language) })}</p></div><Button type="button" onClick={() => setRetry((value) => value + 1)} aria-busy={loading}>{t('funnelReport.refresh')}</Button></div>
    {error && <p role="alert" className="daily-activity-save-error">{t('responseWait.loadFailed')}</p>}
    {loading && !report && <div aria-hidden="true" className="rwr-skeleton">
      <div className="funnel-report-metrics rwr-sk-metrics">{Array.from({ length: 4 }, (_, i) => <article key={i}><span className="skeleton rwr-sk-label" style={{ width: `${[72, 60, 68, 55][i]}%` }} /><strong className="skeleton rwr-sk-value" /></article>)}</div>
      <div className="rwr-sk-rows">{Array.from({ length: 4 }, (_, i) => <div key={i} className="rwr-sk-row"><span className="skeleton rwr-sk-cell" style={{ width: `${[80, 68, 85, 72][i]}%` }} /></div>)}</div>
    </div>}
    {report && <>
      <div className="funnel-report-metrics"><article><span>{t('responseWait.answered')}</span><strong>{answered}</strong></article><article><span>{t('responseWait.pending')}</span><strong>{waiting}</strong><small>{t('responseWait.currentOldestHint')}</small></article><article><span>{t('responseWait.attention')}</span><strong>{attention}</strong></article><article><span>{t('responseWait.overdue')}</span><strong>{overdue}</strong></article></div>
      {unconfigured.length > 0 && <p className="response-wait-warning" role="note">{t('responseWait.noHours', { numbers: unconfigured.map((row) => `${row.channelName} (${row.phoneNumber})`).join(', ') })}</p>}
      {sortedRows.length ? <><p id={tableHintId} className="table-scroll-hint">{t('responseWait.tableHint')}</p><div className="pipeline-value-table-wrap" role="region" tabIndex={0} aria-label={t('responseWait.title')} aria-describedby={tableHintId}><table><thead><tr>{([{ label: 'attendant', key: 'attendantName' }, { label: 'number', key: 'phoneNumber' }, { label: 'answeredCount', key: 'answeredCount' }, { label: 'averageWait', key: 'averageWaitMinutes' }, { label: 'medianWait', key: 'medianWaitMinutes' }, { label: 'waitingCount', key: 'waitingCount' }, { label: 'attentionCount', key: 'attentionCount' }, { label: 'overdueCount', key: 'overdueCount' }, { label: 'averageCurrent', key: 'averageCurrentWaitMinutes' }, { label: 'oldestCurrent', key: 'oldestCurrentWaitMinutes' }] as const).map(({ label, key }) => <th scope="col" key={key} aria-sort={sort.key === key ? (sort.descending ? 'descending' : 'ascending') : 'none'}><Button type="button" onClick={() => setSort((current) => ({ key, descending: current.key === key ? !current.descending : false }))}>{t(`responseWait.columns.${label}`)}</Button></th>)}</tr></thead><tbody>{sortedRows.map((row) => <tr key={`${row.channelId}:${row.attendantUserId ?? 'unassigned'}`}><th scope="row">{row.attendantName ?? t('responseWait.unassigned')}</th><td>{row.channelName}<small>{row.phoneNumber}<br />{t('responseWait.slaThresholds', { attention: row.attentionThresholdMinutes, overdue: row.overdueThresholdMinutes })}</small></td><td>{row.answeredCount}</td><td>{durationLabel(row.averageWaitMinutes, i18n.language)}</td><td>{durationLabel(row.medianWaitMinutes, i18n.language)}</td><td>{row.waitingCount}</td><td>{row.attentionCount}</td><td>{row.overdueCount}</td><td>{durationLabel(row.averageCurrentWaitMinutes, i18n.language)}</td><td>{durationLabel(row.oldestCurrentWaitMinutes, i18n.language)}</td></tr>)}</tbody></table></div></> : !unconfigured.length && <p className="stage-aging-empty">{t('responseWait.empty')}</p>}
      <p className="funnel-report-definition">{t('responseWait.definition')}</p>
    </>}
  </section>
}
