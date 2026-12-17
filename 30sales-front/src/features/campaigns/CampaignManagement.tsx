import { Button, CalendarField, CheckboxField, IconButton, NumericField, SelectField, TextField } from '../../components/ui/FormControls'
import { PaginationPages } from '../../components/ui/PaginationPages'
import { Modal } from '../../components/ui/Modal'
import { WorkspaceState } from '../../components/ui/WorkspaceState'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { CAMPAIGN_AUDIENCE_MAX_LEADS, CAMPAIGN_AUDIENCE_PAGE_SIZE, CAMPAIGN_NO_SEND_DATE_MAX, api as campaignsApi, type CampaignAudiencePreviewDto, type CampaignDraftDto, type CampaignNoSendDateDto, type CampaignOperationalReadinessDto } from '../../lib/api'
import { PAGINATION_MINIMUM_PAGE_COUNT, PAGINATION_OFFSET_START } from '../../lib/paginationConstants'
import i18n from '../../lib/i18n'
import { formatOperationDateTime } from '../../lib/dateTime'
import './CampaignManagement.css'

export function CampaignAudienceEditor({ draft, onClose, onSaved }: { draft: CampaignDraftDto; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation()
  const [preview, setPreview] = useState<CampaignAudiencePreviewDto | null>(null)
  const [selectedLeadIds, setSelectedLeadIds] = useState<Set<string>>(new Set())
  const [offset, setOffset] = useState(0)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [source, setSource] = useState('')
  const [autoSelectCount, setAutoSelectCount] = useState<number | null>(5)
  const [autoSelectedCount, setAutoSelectedCount] = useState<number | null>(null)
  const [autoSelecting, setAutoSelecting] = useState(false)
  const loadRevision = useRef(0)
  const load = useCallback(async (nextOffset = 0, initialize = false) => {
    const revision = ++loadRevision.current
    setLoading(true); setError('')
    try {
      const result = await campaignsApi.campaigns.previewAudience(draft.id, { limit: CAMPAIGN_AUDIENCE_PAGE_SIZE, offset: nextOffset, search, status: status || undefined, source: source || undefined })
      if (revision !== loadRevision.current) return
      setPreview(result); setOffset(nextOffset)
      if (initialize) setSelectedLeadIds(new Set(result.selectedLeadIds))
    } catch { if (revision === loadRevision.current) setError(t('campaignAudience.loadFailed')) }
    finally { if (revision === loadRevision.current) setLoading(false) }
  }, [draft.id, search, source, status, t])
  useEffect(() => { void load(0, true) }, [load])
  const toggleLead = (leadId: string, checked: boolean) => {
    setSelectedLeadIds((current) => {
      const next = new Set(current)
      if (checked) { if (next.size < CAMPAIGN_AUDIENCE_MAX_LEADS) next.add(leadId) }
      else next.delete(leadId)
      return next
    })
    setSaved(false)
    setAutoSelectedCount(null)
  }
  const save = async () => {
    setSaving(true); setError(''); setSaved(false)
    try {
      await campaignsApi.campaigns.saveAudience(draft.id, [...selectedLeadIds])
      setSaved(true); onSaved(); await load(offset, true)
    } catch { await load(offset); setError(t('campaignAudience.saveFailed')) }
    finally { setSaving(false) }
  }
  const autoSelect = async () => {
    const target = autoSelectCount
    if (target === null || !Number.isInteger(target) || target < 1 || target > CAMPAIGN_AUDIENCE_MAX_LEADS) return
    setAutoSelecting(true); setError(''); setSaved(false)
    try {
      const selected = new Set<string>()
      let nextOffset = 0
      let hasNextPage = true
      while (selected.size < target && hasNextPage) {
        const page = await campaignsApi.campaigns.previewAudience(draft.id, { limit: CAMPAIGN_AUDIENCE_PAGE_SIZE, offset: nextOffset, search, status: status || undefined, source: source || undefined })
        for (const lead of page.leads) {
          if (lead.blockers.length === 0) selected.add(lead.leadId)
          if (selected.size >= target) break
        }
        hasNextPage = page.pagination.hasNextPage
        nextOffset += CAMPAIGN_AUDIENCE_PAGE_SIZE
      }
      setSelectedLeadIds(selected)
      setAutoSelectedCount(selected.size)
      await load(offset)
    } catch { setError(t('campaignAudience.loadFailed')) }
    finally { setAutoSelecting(false) }
  }
  const pageCount = Math.max(PAGINATION_MINIMUM_PAGE_COUNT, Math.ceil((preview?.pagination.total ?? 0) / CAMPAIGN_AUDIENCE_PAGE_SIZE))
  return <Modal open onOpenChange={(open) => { if (!open) onClose() }} title={t('campaignAudience.title', { campaign: draft.name })} description={t('campaignAudience.description')} closeLabel={t('common.close')} className="campaign-audience-modal">
    {error && <WorkspaceState kind="error" compact message={error}><Button type="button" onClick={() => void load(offset)}>{t('sdrPreview.retry')}</Button></WorkspaceState>}
    {saved && <p className="campaign-audience-saved" role="status">{t('campaignAudience.saved')}</p>}
    {autoSelectedCount !== null && <p className="campaign-audience-auto-status" role="status">{t('campaignAudience.autoSelected', { count: autoSelectedCount })}</p>}
    {preview && <div className="campaign-audience-summary"><strong>{t('campaignAudience.selectionCount', { count: selectedLeadIds.size + preview.restrictedSelectedCount, max: CAMPAIGN_AUDIENCE_MAX_LEADS })}</strong><span>{t('campaignAudience.totalLeads', { count: preview.pagination.total })}</span><span>{t('campaignAudience.eligibleOnPage', { count: preview.pageSummary.eligible })}</span><span>{t('campaignAudience.excludedOnPage', { count: preview.pageSummary.excluded })}</span>{preview.restrictedSelectedCount > 0 && <span>{t('campaignAudience.restrictedSelectedCount', { count: preview.restrictedSelectedCount })}</span>}</div>}
    <form className="campaign-audience-filters" onSubmit={(event) => { event.preventDefault(); void load(0) }}>
      <label>{t('campaignAudience.search')}<TextField type="search" value={search} maxLength={120} placeholder={t('campaignAudience.searchPlaceholder')} disabled={autoSelecting} onChange={(event) => setSearch(event.target.value)} /></label>
      <label>{t('campaignAudience.status')}<SelectField value={status} disabled={autoSelecting} onChange={(event) => setStatus(event.target.value)}><option value="">{t('campaignAudience.allStatuses')}</option>{['new','researching','ready','queued','contacting','responded','converted_to_sdr','invalid_contact','no_channel','out_of_profile','duplicate_review','no_response','paused','do_not_contact'].map((item) => <option key={item} value={item}>{t(`leadStatuses.${item}`)}</option>)}</SelectField></label>
      <label>{t('campaignAudience.source')}<SelectField value={source} disabled={autoSelecting} onChange={(event) => setSource(event.target.value)}><option value="">{t('campaignAudience.allSources')}</option>{['manual','import','whatsapp','referral'].map((item) => <option key={item} value={item}>{t(`leads.sources.${item}`)}</option>)}</SelectField></label>
      <Button type="submit" disabled={loading || autoSelecting}>{t('campaignAudience.applyFilters')}</Button>
    </form>
    {loading && !preview ? <ul className="campaign-audience-list cam-sk-aud-list" aria-hidden="true">{Array.from({ length: 3 }, (_, i) => <li key={i}><span className="cam-sk-aud-info"><span className="skeleton cam-sk-aud-name" style={{ width: `${[80, 65, 75][i]}%` }} /><span className="skeleton cam-sk-aud-line" style={{ width: `${[60, 72, 55][i]}%` }} /><span className="skeleton cam-sk-aud-line" style={{ width: `${[45, 55, 50][i]}%` }} /></span><span className="skeleton cam-sk-aud-badge" /></li>)}</ul> : preview && <>
      {preview.leads.length === 0 ? <WorkspaceState kind="empty" message={t('campaignAudience.empty')} /> : <ul className="campaign-audience-list">{preview.leads.map((lead) => {
        const checked = selectedLeadIds.has(lead.leadId)
        const unavailableAtLimit = !checked && selectedLeadIds.size + (preview.restrictedSelectedCount ?? 0) >= CAMPAIGN_AUDIENCE_MAX_LEADS
        return <li key={lead.leadId} className={lead.blockers.length ? 'is-excluded' : 'is-eligible'}>
          <label><CheckboxField checked={checked} disabled={saving || autoSelecting || (lead.blockers.length > 0 && !checked) || unavailableAtLimit} onChange={(event) => toggleLead(lead.leadId, event.target.checked)} /><span className="campaign-audience-lead"><strong>{lead.accountName}</strong><span>{lead.contactName ?? t('leadContacts.noPrimary')} · {lead.phone ?? t('leadContacts.noChannel')}</span><small>{t(`leadStatuses.${lead.status}`)} · {t(`leads.sources.${lead.source}`)}</small></span></label>
          {lead.blockers.length === 0 ? <span className="campaign-audience-eligible">{t('campaignAudience.eligible')}</span> : <ul>{lead.blockers.map((blocker) => <li key={blocker}>{t(`sdrReadiness.blockers.${blocker}`)}</li>)}</ul>}
        </li>
      })}</ul>}
      <div className="sdr-preview-pagination"><Button type="button" aria-label={t('table.previous')} disabled={offset === PAGINATION_OFFSET_START || loading || autoSelecting} onClick={() => void load(Math.max(PAGINATION_OFFSET_START, offset - CAMPAIGN_AUDIENCE_PAGE_SIZE))}><ChevronLeft size={16} aria-hidden="true" /></Button><PaginationPages page={Math.floor(offset / CAMPAIGN_AUDIENCE_PAGE_SIZE) + 1} pageCount={pageCount} onPageChange={(page) => void load((page - 1) * CAMPAIGN_AUDIENCE_PAGE_SIZE)} disabled={loading || autoSelecting} /><Button type="button" aria-label={t('table.next')} disabled={!preview.pagination.hasNextPage || loading || autoSelecting} onClick={() => void load(offset + CAMPAIGN_AUDIENCE_PAGE_SIZE)}><ChevronRight size={16} aria-hidden="true" /></Button></div>
      <div className="campaign-audience-actions"><div className="campaign-audience-auto-select"><label>{t('campaignAudience.autoSelectCount')}<NumericField value={autoSelectCount} onValueChange={setAutoSelectCount} mode="integer" min={1} max={CAMPAIGN_AUDIENCE_MAX_LEADS} required aria-label={t('campaignAudience.autoSelectCount')} /></label><Button type="button" disabled={saving || loading || autoSelecting || autoSelectCount === null || autoSelectCount < 1 || autoSelectCount > CAMPAIGN_AUDIENCE_MAX_LEADS} onClick={() => void autoSelect()}>{autoSelecting ? t('campaignAudience.autoSelecting') : t('campaignAudience.autoSelect')}</Button></div><p className="form-hint">{t('campaignAudience.autoSelectHint')} {t('campaignAudience.noSend')}</p><Button type="button" variant="primary" disabled={saving || loading || autoSelecting} onClick={() => void save()}>{saving ? t('common.saving') : t('campaignAudience.save')}</Button></div>
    </>}
  </Modal>
}

export function CampaignOperationalReadinessModal({ draft, onClose }: { draft: CampaignDraftDto; onClose: () => void }) {
  const { t } = useTranslation()
  const [readiness, setReadiness] = useState<CampaignOperationalReadinessDto | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const load = useCallback(async () => {
    setLoading(true); setError(false)
    try { setReadiness(await campaignsApi.campaigns.operationalReadiness(draft.id)) }
    catch { setError(true) }
    finally { setLoading(false) }
  }, [draft.id])
  useEffect(() => { void load() }, [load])
  return <Modal open onOpenChange={(open) => { if (!open) onClose() }} title={t('campaignDrafts.readinessTitle', { campaign: draft.name })} description={t('campaignDrafts.readinessDescription')} closeLabel={t('common.close')} className="campaign-readiness-modal">
    {loading && !readiness ? <dl className="campaign-readiness-list cam-sk-ready-list" aria-hidden="true">{Array.from({ length: 5 }, (_, i) => <div key={i}><span className="skeleton cam-sk-ready-dt" style={{ width: `${[65, 80, 72, 60, 70][i]}%` }} /><span className="skeleton cam-sk-ready-dd" style={{ width: `${[45, 55, 50, 60, 48][i]}%` }} /></div>)}</dl> : error ? <WorkspaceState kind="error" compact message={t('campaignDrafts.readinessFailed')}><Button onClick={() => void load()}>{t('campaignDrafts.retryReadiness')}</Button></WorkspaceState> : readiness && <>
      <p className="campaign-readiness-checked">{t('campaignDrafts.checkedAt', { date: formatOperationDateTime(readiness.checkedAt, i18n.language) })}</p>
      <dl className="campaign-readiness-list">
        <div><dt>{t('campaignDrafts.audience')}</dt><dd>{t('campaignAudience.savedCount', { count: readiness.audienceCount })}</dd></div>
        <div><dt>{t('campaignDrafts.channelActive')}</dt><dd>{t(readiness.channel.active ? 'campaignDrafts.enabled' : 'campaignDrafts.disabled')}</dd></div>
        <div><dt>{t('campaignDrafts.channelConfigured')}</dt><dd>{t(readiness.channel.configured ? 'campaignDrafts.configured' : 'campaignDrafts.notConfigured')}</dd></div>
        <div><dt>{t('campaignDrafts.channelHealth')}</dt><dd>{readiness.channel.health ? t(`channels.health.${readiness.channel.health}`) : t('campaignDrafts.healthNotChecked')}</dd></div>
        <div><dt>{t('campaignDrafts.quota')}</dt><dd>{t('campaignFirstContactPolicy.channelQuotaStatus', { used: readiness.quota.channelUsed, reserved: readiness.quota.channelReserved, channelLimit: readiness.quota.channelLimit, remaining: readiness.quota.channelRemaining })}</dd></div>
      </dl>
      <section className="campaign-readiness-first-contact" aria-label={t('campaignFirstContactPolicy.title')}>
        <h3>{t('campaignFirstContactPolicy.title')}</h3>
        <ul>{readiness.firstContactPolicies.map((policy) => <li key={policy.channelId}>
          <strong>{policy.channelName} · {policy.channelPhoneNumber}</strong>
          <span>{policy.profileName ?? t('campaignFirstContactPolicy.legacyAssistant')}</span>
          <span>{t('campaignFirstContactPolicy.profileWindow', { start: policy.startsAt, end: policy.endsAt, timeZone: policy.timeZone })}</span>
          <span>{policy.dailyLimit === null ? t('campaignFirstContactPolicy.noProfileDailyLimit') : t('campaignFirstContactPolicy.profileDailyLimit', { used: policy.dailyUsed, limit: policy.dailyLimit, remaining: Math.max(0, policy.dailyLimit - policy.dailyUsed) })}</span>
          <span>{policy.profileEnabled !== null && <>{t(policy.profileEnabled ? 'campaignFirstContactPolicy.profileEnabled' : 'campaignFirstContactPolicy.profileDisabled')} · </>}{t(policy.allowSaturday ? 'campaignFirstContactPolicy.saturdayAllowed' : 'campaignFirstContactPolicy.saturdayBlocked')} · {t(policy.allowSunday ? 'campaignFirstContactPolicy.sundayAllowed' : 'campaignFirstContactPolicy.sundayBlocked')} · {t(policy.respectHolidayCalendar ? 'campaignFirstContactPolicy.holidaysBlocked' : 'campaignFirstContactPolicy.holidaysAllowed')}</span>
          <span className={policy.canSendNow ? 'campaign-policy-open' : 'campaign-policy-waiting'}>{t(policy.canSendNow ? 'campaignFirstContactPolicy.availableNow' : `campaignFirstContactPolicy.blocked.${policy.blockedReason ?? 'outside_window'}`, { name: policy.holidayName ?? '' })}</span>
        </li>)}</ul>
      </section>
      <WorkspaceState kind="partial" compact message={t(readiness.canQueue ? 'campaignFirstContactPolicy.queueReady' : 'campaignFirstContactPolicy.queueBlocked')} detail={t(readiness.canQueue ? 'campaignFirstContactPolicy.queueReadyHint' : 'campaignFirstContactPolicy.queueBlockedHint')} />
    </>}
  </Modal>
}

export function CampaignHolidayCalendar() {
  const { t, i18n } = useTranslation()
  const [dates, setDates] = useState<CampaignNoSendDateDto[]>([])
  const [date, setDate] = useState('')
  const [name, setName] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const refresh = useCallback(async () => {
    setLoading(true); setError('')
    try { setDates(await campaignsApi.campaigns.listNoSendDates()) }
    catch { setError(t('campaignDrafts.calendarLoadFailed')) }
    finally { setLoading(false) }
  }, [t])
  useEffect(() => { void refresh() }, [refresh])
  const addDate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setSaving(true); setError('')
    try { const created = await campaignsApi.campaigns.addNoSendDate({ date, name }); setDates((current) => [...current, created].sort((left, right) => left.date.localeCompare(right.date))); setDate(''); setName('') }
    catch { setError(t('campaignDrafts.calendarSaveFailed')) }
    finally { setSaving(false) }
  }
  const removeDate = async (id: string) => {
    setSaving(true); setError('')
    try { await campaignsApi.campaigns.deleteNoSendDate(id); setDates((current) => current.filter((item) => item.id !== id)) }
    catch { setError(t('campaignDrafts.calendarSaveFailed')) }
    finally { setSaving(false) }
  }
  return <section className="campaign-holiday-calendar" aria-labelledby="campaign-holiday-calendar-title">
    <div className="campaign-holiday-calendar-heading"><div><CalendarDays size={18} /><div><strong id="campaign-holiday-calendar-title">{t('campaignDrafts.calendarTitle')}</strong><p>{t('campaignDrafts.calendarDescription')}</p></div></div></div>
    {error && <WorkspaceState kind="error" compact message={error}><Button type="button" onClick={() => void refresh()}>{t('sdrPreview.retry')}</Button></WorkspaceState>}
    <form className="campaign-holiday-calendar-form" onSubmit={(event) => void addDate(event)}>
      <label>{t('campaignDrafts.calendarDate')}<CalendarField mode="date" value={date} onValueChange={setDate} required /></label>
      <label>{t('campaignDrafts.calendarName')}<TextField value={name} onChange={(event) => setName(event.target.value)} minLength={2} maxLength={100} required /></label>
      <Button type="submit" variant="primary" disabled={saving || loading || dates.filter((item) => item.scope === 'organization').length >= CAMPAIGN_NO_SEND_DATE_MAX}>{t('campaignDrafts.addCalendarDate')}</Button>
    </form>
    {loading ? <ul className="campaign-holiday-calendar-list cam-sk-cal-list" aria-hidden="true">{Array.from({ length: 3 }, (_, i) => <li key={i}><span className="skeleton cam-sk-cal-date" /><span className="skeleton cam-sk-cal-name" style={{ width: `${[65, 80, 55][i]}%` }} /><span className="skeleton cam-sk-cal-scope" /></li>)}</ul> : dates.length === 0 ? <WorkspaceState kind="empty" compact message={t('campaignDrafts.calendarEmpty')} /> : <ul className="campaign-holiday-calendar-list">{dates.map((item) => <li key={item.id}><time dateTime={item.date}>{new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${item.date}T00:00:00.000Z`))}</time><strong>{item.name}</strong><span>{t(item.scope === 'national' ? 'campaignDrafts.nationalHoliday' : 'campaignDrafts.organizationDate')}</span>{item.scope === 'organization' && <IconButton label={t('campaignDrafts.removeCalendarDate', { name: item.name })} disabled={saving} onClick={() => void removeDate(item.id)}><Trash2 size={15} /></IconButton>}</li>)}</ul>}
  </section>
}
