import { Tabs } from '../../components/ui/TabList'
import { Button, CheckboxField, NumericField, TextField, TextareaField } from '../../components/ui/FormControls'
import { useState, type FormEvent } from 'react'
import { ChevronLeft, ChevronRight, Megaphone, RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Modal } from '../../components/ui/Modal'
import { WorkspaceState } from '../../components/ui/WorkspaceState'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { CAMPAIGN_DELIVERY_REVIEW_ALREADY_SENT_STATES, CAMPAIGN_DELIVERY_REVIEW_PAGE_SIZE, EMPTY_IDENTIFIER } from '../../lib/inboxConstants'
import { CAMPAIGN_QUEUE_PAGE_SIZE, CAMPAIGN_WORKSPACE_TAB, CAMPAIGN_WORKSPACE_TABS } from '../../lib/campaignConstants'
import { ApiError, CAMPAIGN_DRAFT_STATUS, CAMPAIGN_TIME_ZONE_DEFAULT, api, type CampaignDraftDto, type CampaignDraftPageDto, type CreateCampaignDraftInput, type SdrPreviewChannelDto } from '../../lib/api'
import { PAGINATION_MINIMUM_PAGE_COUNT, PAGINATION_OFFSET_START } from '../../lib/paginationConstants'
import { CampaignAudienceEditor, CampaignHolidayCalendar, CampaignOperationalReadinessModal } from './CampaignManagement'
import './CampaignsWorkspace.css'
import i18n from '../../lib/i18n'

type CampaignTab = (typeof CAMPAIGN_WORKSPACE_TABS)[number]

export function CampaignsWorkspace({ businessLineFilter, onOpenInbox }: { businessLineFilter: string; onOpenInbox: (conversationId: string) => void }) {
  const { t } = useTranslation()
  const formatCampaignCount = (value: number) => new Intl.NumberFormat(i18n.language).format(value)
  const [campaignDraftsOpen, setCampaignDraftsOpen] = useState(false)
  const [campaignTab, setCampaignTab] = useState<CampaignTab>(() => {
    const savedTab = window.sessionStorage.getItem('30sales-campaign-workspace-tab')
    return CAMPAIGN_WORKSPACE_TABS.includes(savedTab as CampaignTab) ? savedTab as CampaignTab : CAMPAIGN_WORKSPACE_TAB.campaigns
  })
  const [campaignAudienceDraft, setCampaignAudienceDraft] = useState<CampaignDraftDto | null>(null)
  const [campaignReadinessDraft, setCampaignReadinessDraft] = useState<CampaignDraftDto | null>(null)
  const [campaignDrafts, setCampaignDrafts] = useState<CampaignDraftPageDto | null>(null)
  const [campaignPerformance, setCampaignPerformance] = useState<Awaited<ReturnType<typeof api.campaigns.performance>> | null>(null)
  const [campaignLeadPerformance, setCampaignLeadPerformance] = useState<Awaited<ReturnType<typeof api.campaigns.performanceLeads>> | null>(null)
  const [campaignPerformanceDraftId, setCampaignPerformanceDraftId] = useState('')
  const [campaignPerformanceLoadingId, setCampaignPerformanceLoadingId] = useState('')
  const [campaignPerformanceError, setCampaignPerformanceError] = useState(false)
  const [campaignLeadPerformanceLoading, setCampaignLeadPerformanceLoading] = useState(false)
  const [campaignLeadPerformanceError, setCampaignLeadPerformanceError] = useState(false)
  const [campaignDeliveryReview, setCampaignDeliveryReview] = useState<Awaited<ReturnType<typeof api.campaigns.listDeliveryReview>> | null>(null)
  const [campaignReviewLoading, setCampaignReviewLoading] = useState(false)
  const [campaignReviewError, setCampaignReviewError] = useState('')
  const [campaignReviewSavingId, setCampaignReviewSavingId] = useState('')
  const [campaignDeliveryToRetry, setCampaignDeliveryToRetry] = useState('')
  const [campaignReviewOffset, setCampaignReviewOffset] = useState(0)
  const [campaignPendingReplies, setCampaignPendingReplies] = useState<Awaited<ReturnType<typeof api.campaigns.pendingReplies>> | null>(null)
  const [campaignPendingRepliesLoading, setCampaignPendingRepliesLoading] = useState(false)
  const [campaignPendingRepliesError, setCampaignPendingRepliesError] = useState(false)
  const [campaignPendingRepliesOffset, setCampaignPendingRepliesOffset] = useState(0)
  const [campaignChannels, setCampaignChannels] = useState<SdrPreviewChannelDto[]>([])
  const [campaignDraftsLoading, setCampaignDraftsLoading] = useState(false)
  const [campaignDraftSaving, setCampaignDraftSaving] = useState(false)
  const [campaignStartingId, setCampaignStartingId] = useState('')
  const [campaignStartedCount, setCampaignStartedCount] = useState<number | null>(null)
  const [campaignDraftError, setCampaignDraftError] = useState('')
  const [campaignDraftForm, setCampaignDraftForm] = useState<CreateCampaignDraftInput>({ name: '', openingMessage: '', channelId: '', channelIds: [], windowStart: '09:00', windowEnd: '17:00', timeZone: CAMPAIGN_TIME_ZONE_DEFAULT, dailyMessageLimit: 50, minimumDelaySeconds: 30, allowSaturday: false, allowSunday: false, respectHolidayCalendar: true })
  const loadCampaignDrafts = async (offset = 0) => {
    setCampaignDraftsLoading(true); setCampaignDraftError('')
    try { setCampaignDrafts(await api.campaigns.listDrafts({ limit: 25, offset })) }
    catch { setCampaignDraftError(t('campaignDrafts.loadFailed')) }
    finally { setCampaignDraftsLoading(false) }
  }
  const openCampaignDrafts = async () => {
    setCampaignDraftsOpen(true); setCampaignDraftsLoading(true); setCampaignDraftError('')
    try {
      const [channels, drafts] = await Promise.all([api.leads.sdrPreviewChannels(), api.campaigns.listDrafts({ limit: 25, offset: 0 })])
      const firstConfigured = channels.find((channel) => channel.isActive && channel.isConfigured)
      setCampaignChannels(channels); setCampaignDrafts(drafts)
      setCampaignDraftForm((current) => current.channelIds.length ? current : { ...current, channelId: firstConfigured?.id ?? '', channelIds: firstConfigured ? [firstConfigured.id] : [] })
    } catch { setCampaignDraftError(t('campaignDrafts.loadFailed')) }
    finally { setCampaignDraftsLoading(false) }
  }
  const createCampaignDraft = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setCampaignDraftSaving(true); setCampaignDraftError('')
    try {
      await api.campaigns.createDraft({ ...campaignDraftForm, channelId: campaignDraftForm.channelIds[0] ?? '', channelIds: campaignDraftForm.channelIds })
      setCampaignDraftForm((current) => ({ ...current, name: '' }))
      await loadCampaignDrafts(0)
    } catch (error) { setCampaignDraftError(error instanceof ApiError && error.code === 'CAMPAIGN_CHANNELS_MUST_SHARE_BUSINESS_LINE' ? t('campaignDrafts.crossLineChannels') : t('campaignDrafts.saveFailed')) }
    finally { setCampaignDraftSaving(false) }
  }
  const startCampaign = async (draft: CampaignDraftDto) => {
    setCampaignStartingId(draft.id); setCampaignDraftError(''); setCampaignStartedCount(null)
    try {
      const result = await api.campaigns.startDraft(draft.id)
      setCampaignStartedCount(result.queuedCount)
      await loadCampaignDrafts(campaignDrafts?.pagination.offset ?? 0)
    } catch (error) {
      setCampaignDraftError(error instanceof ApiError && error.code === 'CAMPAIGN_AUDIENCE_LEAD_INELIGIBLE' ? t('campaignDrafts.ineligible') : error instanceof ApiError && error.code === 'CAMPAIGN_NOT_READY' ? t('campaignDrafts.notReady') : t('campaignDrafts.startFailed'))
    } finally { setCampaignStartingId('') }
  }
  const changeCampaignStatus = async (draft: CampaignDraftDto, action: 'pause' | 'resume') => {
    setCampaignStartingId(draft.id); setCampaignDraftError('')
    try {
      if (action === 'pause') await api.campaigns.pauseDraft(draft.id)
      else await api.campaigns.resumeDraft(draft.id)
      await loadCampaignDrafts(campaignDrafts?.pagination.offset ?? 0)
    } catch { setCampaignDraftError(t('campaignDrafts.statusChangeFailed')) }
    finally { setCampaignStartingId('') }
  }

  const loadCampaignPerformance = async (campaignDraftId: string) => {
    setCampaignPerformanceDraftId(campaignDraftId); setCampaignPerformanceLoadingId(campaignDraftId); setCampaignPerformanceError(false); setCampaignLeadPerformance(null); setCampaignLeadPerformanceError(false)
    void loadCampaignPerformanceLeads(campaignDraftId, 0)
    try { setCampaignPerformance(await api.campaigns.performance(campaignDraftId)) }
    catch { setCampaignPerformance(null); setCampaignPerformanceError(true) }
    finally { setCampaignPerformanceLoadingId('') }
  }

  const loadCampaignPerformanceLeads = async (campaignDraftId: string, offset: number) => {
    setCampaignLeadPerformanceLoading(true); setCampaignLeadPerformanceError(false)
    try { setCampaignLeadPerformance(await api.campaigns.performanceLeads(campaignDraftId, { limit: 25, offset })) }
    catch { setCampaignLeadPerformance(null); setCampaignLeadPerformanceError(true) }
    finally { setCampaignLeadPerformanceLoading(false) }
  }

  const loadCampaignDeliveryReview = async (offset = 0) => {
    setCampaignReviewOffset(offset)
    setCampaignReviewError('')
    setCampaignReviewLoading(true)
    try { setCampaignDeliveryReview(await api.campaigns.listDeliveryReview({ limit: 25, offset })) }
    catch { setCampaignReviewError(t('campaignDrafts.reviewLoadFailed')) }
    finally { setCampaignReviewLoading(false) }
  }

  const loadCampaignPendingReplies = async (offset = 0) => {
    setCampaignPendingRepliesOffset(offset); setCampaignPendingRepliesLoading(true); setCampaignPendingRepliesError(false)
    try { setCampaignPendingReplies(await api.campaigns.pendingReplies({ limit: CAMPAIGN_QUEUE_PAGE_SIZE, offset })) }
    catch { setCampaignPendingReplies(null); setCampaignPendingRepliesError(true) }
    finally { setCampaignPendingRepliesLoading(false) }
  }

  const confirmCampaignDelivery = async (outboxEventId: string) => {
    setCampaignReviewSavingId(outboxEventId)
    try {
      await api.campaigns.confirmDeliverySent(outboxEventId)
      await loadCampaignDeliveryReview(campaignReviewOffset)
    } catch { setCampaignReviewError(t('campaignDrafts.reviewConfirmFailed')) }
    finally { setCampaignReviewSavingId('') }
  }

  const retryCampaignDelivery = async () => {
    const outboxEventId = campaignDeliveryToRetry
    if (!outboxEventId) return
    setCampaignDeliveryToRetry('')
    setCampaignReviewSavingId(outboxEventId)
    try {
      await api.campaigns.confirmDeliveryNotSent(outboxEventId)
      await loadCampaignDeliveryReview(campaignReviewOffset)
    } catch { setCampaignReviewError(t('campaignDrafts.retryNotSentFailed')) }
    finally { setCampaignReviewSavingId('') }
  }

  const selectCampaignTab = (tab: CampaignTab) => {
    setCampaignTab(tab)
    window.sessionStorage.setItem('30sales-campaign-workspace-tab', tab)
    if (tab === CAMPAIGN_WORKSPACE_TAB.deliveryReview && !campaignDeliveryReview && !campaignReviewLoading) void loadCampaignDeliveryReview()
    if (tab === CAMPAIGN_WORKSPACE_TAB.pendingReplies && !campaignPendingReplies && !campaignPendingRepliesLoading) void loadCampaignPendingReplies()
  }

  const handleCampaignTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const tabs = CAMPAIGN_WORKSPACE_TABS
    const index = tabs.indexOf(campaignTab)
    const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length
    const nextTab = tabs[nextIndex]
    selectCampaignTab(nextTab)
    document.getElementById(`campaign-tab-${nextTab}`)?.focus()
  }



  return <>
    <Button type="button" onClick={() => void openCampaignDrafts()}><Megaphone size={16} />{t('campaignDrafts.open')}</Button>
    <Modal open={campaignDraftsOpen} onOpenChange={(open) => { setCampaignDraftsOpen(open); if (!open) { setCampaignDraftError(''); setCampaignDrafts(null); setCampaignChannels([]) } }} title={t('campaignDrafts.title')} description={t('campaignDrafts.description')} closeLabel={t('common.close')} className="campaign-drafts-modal">
      {campaignDraftError && <WorkspaceState kind="error" compact message={campaignDraftError}><Button type="button" onClick={() => void loadCampaignDrafts(campaignDrafts?.pagination.offset ?? 0)}>{t('sdrPreview.retry')}</Button></WorkspaceState>}
      {campaignDraftsLoading && !campaignDrafts ? <WorkspaceState kind="loading" compact message={t('common.loading')} /> : <>
      <Tabs className="campaign-workspace-tabs" role="tablist" aria-label={t('campaignDrafts.sections')}>
        <Button type="button" role="tab" id={`campaign-tab-${CAMPAIGN_WORKSPACE_TAB.campaigns}`} aria-controls={`campaign-panel-${CAMPAIGN_WORKSPACE_TAB.campaigns}`} aria-selected={campaignTab === CAMPAIGN_WORKSPACE_TAB.campaigns} tabIndex={campaignTab === CAMPAIGN_WORKSPACE_TAB.campaigns ? 0 : -1} className={campaignTab === CAMPAIGN_WORKSPACE_TAB.campaigns ? 'selected' : ''} onKeyDown={handleCampaignTabKeyDown} onClick={() => selectCampaignTab(CAMPAIGN_WORKSPACE_TAB.campaigns)}>{t('campaignDrafts.campaignsTab')}</Button>
        <Button type="button" role="tab" id={`campaign-tab-${CAMPAIGN_WORKSPACE_TAB.calendar}`} aria-controls={`campaign-panel-${CAMPAIGN_WORKSPACE_TAB.calendar}`} aria-selected={campaignTab === CAMPAIGN_WORKSPACE_TAB.calendar} tabIndex={campaignTab === CAMPAIGN_WORKSPACE_TAB.calendar ? 0 : -1} className={campaignTab === CAMPAIGN_WORKSPACE_TAB.calendar ? 'selected' : ''} onKeyDown={handleCampaignTabKeyDown} onClick={() => selectCampaignTab(CAMPAIGN_WORKSPACE_TAB.calendar)}>{t('campaignDrafts.calendarTab')}</Button>
        <Button type="button" role="tab" id={`campaign-tab-${CAMPAIGN_WORKSPACE_TAB.deliveryReview}`} aria-controls={`campaign-panel-${CAMPAIGN_WORKSPACE_TAB.deliveryReview}`} aria-selected={campaignTab === CAMPAIGN_WORKSPACE_TAB.deliveryReview} tabIndex={campaignTab === CAMPAIGN_WORKSPACE_TAB.deliveryReview ? 0 : -1} className={campaignTab === CAMPAIGN_WORKSPACE_TAB.deliveryReview ? 'selected' : ''} onKeyDown={handleCampaignTabKeyDown} onClick={() => selectCampaignTab(CAMPAIGN_WORKSPACE_TAB.deliveryReview)}>{t('campaignDrafts.deliveryReview')}</Button>
        <Button type="button" role="tab" id={`campaign-tab-${CAMPAIGN_WORKSPACE_TAB.pendingReplies}`} aria-controls={`campaign-panel-${CAMPAIGN_WORKSPACE_TAB.pendingReplies}`} aria-selected={campaignTab === CAMPAIGN_WORKSPACE_TAB.pendingReplies} tabIndex={campaignTab === CAMPAIGN_WORKSPACE_TAB.pendingReplies ? 0 : -1} className={campaignTab === CAMPAIGN_WORKSPACE_TAB.pendingReplies ? 'selected' : ''} onKeyDown={handleCampaignTabKeyDown} onClick={() => selectCampaignTab(CAMPAIGN_WORKSPACE_TAB.pendingReplies)}>{t('campaignPendingReplies.title')}</Button>
      </Tabs>
      <div role="tabpanel" id={`campaign-panel-${CAMPAIGN_WORKSPACE_TAB.campaigns}`} aria-labelledby={`campaign-tab-${CAMPAIGN_WORKSPACE_TAB.campaigns}`} hidden={campaignTab !== CAMPAIGN_WORKSPACE_TAB.campaigns}>
        <form className="campaign-draft-form" onSubmit={(event) => void createCampaignDraft(event)}>
          <div className="campaign-draft-form-heading"><strong>{t('campaignDrafts.newDraft')}</strong><p>{t('campaignDrafts.formHint')}</p></div>
          <label>{t('campaignDrafts.name')}<TextField value={campaignDraftForm.name} onChange={(event) => setCampaignDraftForm((current) => ({ ...current, name: event.target.value }))} minLength={2} maxLength={120} required /></label>
          <fieldset className="campaign-channel-options"><legend>{t('campaignDrafts.channels')}</legend><p className="form-hint">{t('campaignDrafts.channelsHint')}</p>{campaignChannels.map((channel) => { const selectedLineId = campaignChannels.find((candidate) => candidate.id === campaignDraftForm.channelIds[0])?.businessLineId; const belongsToAnotherLine = campaignDraftForm.channelIds.length > 0 && selectedLineId !== channel.businessLineId; return <label key={channel.id}><CheckboxField checked={campaignDraftForm.channelIds.includes(channel.id)} disabled={!channel.isActive || !channel.isConfigured || belongsToAnotherLine} onChange={(event) => setCampaignDraftForm((current) => { const nextIds = event.target.checked ? [...current.channelIds, channel.id] : current.channelIds.filter((id) => id !== channel.id); return { ...current, channelIds: nextIds, channelId: nextIds[0] ?? '' } })} /><span>{channel.displayName} · {channel.phoneNumber}{channel.businessLineName ? ` · ${t('campaignDrafts.channelBusinessLine', { name: channel.businessLineName })}` : ''}{!channel.isActive ? ` · ${t('sdrPreview.channelInactive')}` : !channel.isConfigured ? ` · ${t('sdrPreview.channelUnconfigured')}` : ''}</span></label> })}</fieldset>
          {campaignChannels.length === 0 && <p className="form-hint">{t('sdrPreview.noChannels')}</p>}
          <label>{t('campaignDrafts.openingMessage')}<TextareaField value={campaignDraftForm.openingMessage} onChange={(event) => setCampaignDraftForm((current) => ({ ...current, openingMessage: event.target.value }))} minLength={1} maxLength={4096} rows={4} required /></label>
          <div className="campaign-draft-fields">
            <label>{t('campaignDrafts.windowStart')}<TextField type="time" value={campaignDraftForm.windowStart} onChange={(event) => setCampaignDraftForm((current) => ({ ...current, windowStart: event.target.value }))} required /></label>
            <label>{t('campaignDrafts.windowEnd')}<TextField type="time" value={campaignDraftForm.windowEnd} onChange={(event) => setCampaignDraftForm((current) => ({ ...current, windowEnd: event.target.value }))} required /></label>
            <label>{t('campaignDrafts.dailyLimit')}<NumericField mode="integer" min={1} max={500} value={campaignDraftForm.dailyMessageLimit} onValueChange={(value) => setCampaignDraftForm((current) => ({ ...current, dailyMessageLimit: value ?? 0 }))} required /></label>
            <label>{t('campaignDrafts.minimumDelay')}<NumericField mode="integer" min={5} max={300} value={campaignDraftForm.minimumDelaySeconds} onValueChange={(value) => setCampaignDraftForm((current) => ({ ...current, minimumDelaySeconds: value ?? 0 }))} required /></label>
          </div>
          <fieldset className="campaign-channel-options">
            <legend>{t('campaignDrafts.allowedDays')}</legend>
            <label><CheckboxField checked={campaignDraftForm.allowSaturday} onChange={(event) => setCampaignDraftForm((current) => ({ ...current, allowSaturday: event.target.checked }))} /><span>{t('campaignDrafts.allowSaturday')}</span></label>
            <label><CheckboxField checked={campaignDraftForm.allowSunday} onChange={(event) => setCampaignDraftForm((current) => ({ ...current, allowSunday: event.target.checked }))} /><span>{t('campaignDrafts.allowSunday')}</span></label>
            <label><CheckboxField checked={campaignDraftForm.respectHolidayCalendar} onChange={(event) => setCampaignDraftForm((current) => ({ ...current, respectHolidayCalendar: event.target.checked }))} /><span>{t('campaignDrafts.respectHolidayCalendar')}</span></label>
            <p className="form-hint">{t('campaignDrafts.allowedDaysHint')}</p>
          </fieldset>
          <label>{t('campaignDrafts.timeZone')}<TextField value={campaignDraftForm.timeZone} onChange={(event) => setCampaignDraftForm((current) => ({ ...current, timeZone: event.target.value }))} maxLength={80} required /></label>
          <Button type="submit" variant="primary" disabled={campaignDraftSaving || campaignDraftForm.channelIds.length === 0}>{campaignDraftSaving ? t('common.saving') : t('campaignDrafts.saveDraft')}</Button>
          <p className="form-hint">{t('campaignDrafts.draftOnly')}</p>
        </form>
        <section className="campaign-draft-list" aria-label={t('campaignDrafts.savedDrafts')}>
          <div className="campaign-draft-list-heading"><div><strong>{t('campaignDrafts.savedDrafts')}</strong><span>{t('campaignDrafts.count', { count: campaignDrafts?.pagination.total ?? 0 })}</span></div></div>
          <p className="form-hint">{t('campaignDrafts.pauseHint')}</p>
          {campaignStartedCount !== null && <p className="success-message" role="status">{t('campaignDrafts.started', { count: campaignStartedCount })}</p>}
          {!campaignDraftsLoading && campaignDrafts?.data.length === 0 ? <WorkspaceState kind="empty" message={t('campaignDrafts.empty')} /> : <ul>{campaignDrafts?.data.map((draft) => <li key={draft.id}>
            <div><strong>{draft.name}</strong><span>{draft.channelLabels.join(', ')}</span><small>{t('campaignDrafts.schedule', { start: draft.windowStart, end: draft.windowEnd, timeZone: draft.timeZone })}</small><small>{t('campaignDrafts.sendingDaysSummary', { days: [t('campaignDrafts.weekdays'), ...(draft.allowSaturday ? [t('campaignDrafts.saturday')] : []), ...(draft.allowSunday ? [t('campaignDrafts.sunday')] : [])].join(', '), holidayPolicy: t(draft.respectHolidayCalendar ? 'campaignDrafts.holidaysBlocked' : 'campaignDrafts.holidaysAllowed') })}</small></div>
            <div><span>{t('campaignDrafts.dailyLimitValue', { count: draft.dailyMessageLimit })}</span><span>{t('campaignDrafts.delayValue', { count: draft.minimumDelaySeconds })}</span><span>{t('campaignAudience.savedCount', { count: draft.audienceLeadCount })}</span><b>{t(`campaignDrafts.status.${draft.status}`)}</b>
              <Button type="button" onClick={() => setCampaignReadinessDraft(draft)}>{t('campaignDrafts.checkReadiness')}</Button>
              {draft.status !== CAMPAIGN_DRAFT_STATUS.draft && <Button type="button" onClick={() => { if (campaignPerformanceDraftId === draft.id) { setCampaignPerformance(null); setCampaignLeadPerformance(null); setCampaignPerformanceDraftId('') } else void loadCampaignPerformance(draft.id) }}>{campaignPerformanceLoadingId === draft.id ? t('common.loading') : t('campaignPerformanceReport.performance')}</Button>}
              <Button type="button" onClick={() => setCampaignAudienceDraft(draft)} disabled={draft.status !== CAMPAIGN_DRAFT_STATUS.draft}>{t('campaignAudience.select')}</Button>
              {draft.status === CAMPAIGN_DRAFT_STATUS.active && <Button type="button" disabled={campaignStartingId !== ''} onClick={() => void changeCampaignStatus(draft, 'pause')}>{campaignStartingId === draft.id ? t('common.saving') : t('campaignDrafts.pause')}</Button>}
              {draft.status === CAMPAIGN_DRAFT_STATUS.paused && <Button type="button" variant="primary" disabled={campaignStartingId !== ''} onClick={() => void changeCampaignStatus(draft, 'resume')}>{campaignStartingId === draft.id ? t('common.saving') : t('campaignDrafts.resume')}</Button>}
              {draft.status === CAMPAIGN_DRAFT_STATUS.draft && <Button type="button" variant="primary" disabled={draft.audienceLeadCount === 0 || campaignStartingId !== ''} onClick={() => void startCampaign(draft)}>{campaignStartingId === draft.id ? t('common.saving') : t('campaignDrafts.start')}</Button>}
            </div>
            {campaignPerformanceDraftId === draft.id && <div className="campaign-performance" role="region" aria-label={t('campaignPerformanceReport.performance')}>
              {campaignPerformanceLoadingId === draft.id ? <WorkspaceState kind="loading" compact message={t('common.loading')} /> : campaignPerformanceError ? <WorkspaceState kind="error" compact message={t('campaignPerformanceReport.performanceFailed')}><Button type="button" onClick={() => void loadCampaignPerformance(draft.id)}>{t('campaignPerformanceReport.retry')}</Button></WorkspaceState> : campaignPerformance && <>
                <header className="campaign-performance-heading"><strong>{t('campaignPerformanceReport.performanceTotal', { count: formatCampaignCount(campaignPerformance.total) })}</strong><p>{t('campaignPerformanceReport.attributionHint')}</p></header>
                <div className="campaign-performance-channels">{campaignPerformance.channels.map((channel) => <section className="campaign-channel-results" key={channel.channelId} aria-label={channel.channelLabel}>
                  <h4>{channel.channelLabel}</h4>
                  <dl className="campaign-metric-grid">
                    <div><dt>{t('campaignPerformanceReport.queuedLabel')}</dt><dd>{formatCampaignCount(channel.queued)}</dd></div>
                    <div><dt>{t('campaignPerformanceReport.processingLabel')}</dt><dd>{formatCampaignCount(channel.processing)}</dd></div>
                    <div><dt>{t('campaignPerformanceReport.sentLabel')}</dt><dd>{formatCampaignCount(channel.sent)}</dd></div>
                    <div><dt>{t('campaignPerformanceReport.deliveredLabel')}</dt><dd>{formatCampaignCount(channel.delivered)}</dd></div>
                    <div className="campaign-metric-outcome"><dt>{t('campaignPerformanceReport.respondedLabel')}</dt><dd>{formatCampaignCount(channel.replied)}</dd></div>
                    <div className="campaign-metric-outcome"><dt>{t('campaignPerformanceReport.meetingsLabel')}</dt><dd>{formatCampaignCount(channel.meetings)}</dd></div>
                    <div className="campaign-metric-outcome"><dt>{t('campaignPerformanceReport.opportunitiesCreatedLabel')}</dt><dd>{formatCampaignCount(channel.opportunitiesCreated)}</dd></div>
                    <div className="campaign-metric-outcome"><dt>{t('campaignPerformanceReport.wonCountLabel')}</dt><dd>{formatCampaignCount(channel.won)}</dd></div>
                    <div><dt>{t('campaignPerformanceReport.reviewLabel')}</dt><dd>{formatCampaignCount(channel.needsReview)}</dd></div>
                  </dl>
                </section>)}</div>
                <section className="campaign-performance-leads" aria-label={t('campaignPerformanceReport.leadAssignments')}>
                  <h4>{t('campaignPerformanceReport.leadAssignments')}</h4>
                  {campaignLeadPerformanceLoading ? <WorkspaceState kind="loading" compact message={t('common.loading')} /> : campaignLeadPerformanceError ? <WorkspaceState kind="error" compact message={t('campaignPerformanceReport.leadsFailed')}><Button type="button" onClick={() => void loadCampaignPerformanceLeads(draft.id, 0)}>{t('campaignPerformanceReport.retry')}</Button></WorkspaceState> : campaignLeadPerformance && (campaignLeadPerformance.data.length === 0 ? <WorkspaceState kind="empty" compact message={t('campaignPerformanceReport.leadsEmpty')} /> : <>
                    <ul>{campaignLeadPerformance.data.map((item) => <li key={item.leadId}>
                      <div className="campaign-lead-identity"><strong>{item.accountName}</strong><span>{item.contactName ?? t('campaignPerformanceReport.unknownContact')}{item.phone ? ` · ${item.phone}` : ''}</span>{item.opportunityStage && <small>{t('campaignPerformanceReport.currentOpportunity', { stage: item.opportunityStage === 'custom' ? item.opportunityStageLabel ?? t('opportunityStages.custom') : t(`opportunityStages.${item.opportunityStage}`) })}</small>}{item.opportunityStage && !item.opportunityCreatedAfterCampaign && <small className="campaign-preexisting-opportunity">{t('campaignPerformanceReport.preexistingOpportunity')}</small>}</div>
                      <div className="campaign-lead-outcomes"><span className="campaign-lead-delivery">{item.inProgress ? t('campaignPerformanceReport.outbox.processing') : t(`campaignPerformanceReport.outbox.${item.outboxStatus}`)}<small>{item.deliveryState ? t(`campaignPerformanceReport.delivery.${item.deliveryState}`) : t('campaignPerformanceReport.noMessage')}</small></span><div className="campaign-outcome-badges">{item.replied && <span>{t('campaignPerformanceReport.repliedLabel')}</span>}{item.meetingAfterCampaign && <span>{t('campaignPerformanceReport.meetingLabel')}</span>}{item.opportunityCreatedAfterCampaign && <span>{t('campaignPerformanceReport.opportunityCreatedLabel')}</span>}{item.wonAfterCampaign && <span className="is-won">{t('campaignPerformanceReport.wonLabel')}</span>}</div>{item.replied && item.conversationId && <Button type="button" onClick={() => item.conversationId && onOpenInbox(item.conversationId)}>{t('campaignPerformanceReport.openConversation')}</Button>}</div>
                    </li>)}</ul>
                    <div className="campaign-performance-pagination"><Button type="button" aria-label={t('table.previous')} disabled={campaignLeadPerformanceLoading || campaignLeadPerformance.pagination.offset === PAGINATION_OFFSET_START} onClick={() => void loadCampaignPerformanceLeads(draft.id, Math.max(PAGINATION_OFFSET_START, campaignLeadPerformance.pagination.offset - campaignLeadPerformance.pagination.limit))}><ChevronLeft size={16} aria-hidden="true" /></Button><span>{t('table.page', { page: Math.floor(campaignLeadPerformance.pagination.offset / campaignLeadPerformance.pagination.limit) + 1, pages: Math.max(PAGINATION_MINIMUM_PAGE_COUNT, Math.ceil(campaignLeadPerformance.pagination.total / campaignLeadPerformance.pagination.limit)) })}</span><Button type="button" aria-label={t('table.next')} disabled={campaignLeadPerformanceLoading || !campaignLeadPerformance.pagination.hasNextPage} onClick={() => void loadCampaignPerformanceLeads(draft.id, campaignLeadPerformance.pagination.offset + campaignLeadPerformance.pagination.limit)}><ChevronRight size={16} aria-hidden="true" /></Button></div>
                  </>)}
                </section>
              </>}
            </div>}
          </li>)}</ul>}
          {campaignDrafts && <div className="sdr-preview-pagination"><Button type="button" aria-label={t('table.previous')} disabled={campaignDrafts.pagination.offset === PAGINATION_OFFSET_START || campaignDraftsLoading} onClick={() => void loadCampaignDrafts(Math.max(PAGINATION_OFFSET_START, campaignDrafts.pagination.offset - campaignDrafts.pagination.limit))}><ChevronLeft size={16} aria-hidden="true" /></Button><span>{t('table.page', { page: Math.floor(campaignDrafts.pagination.offset / campaignDrafts.pagination.limit) + 1, pages: Math.max(PAGINATION_MINIMUM_PAGE_COUNT, Math.ceil(campaignDrafts.pagination.total / campaignDrafts.pagination.limit)) })}</span><Button type="button" aria-label={t('table.next')} disabled={!campaignDrafts.pagination.hasNextPage || campaignDraftsLoading} onClick={() => void loadCampaignDrafts(campaignDrafts.pagination.offset + campaignDrafts.pagination.limit)}><ChevronRight size={16} aria-hidden="true" /></Button></div>}
        </section>
      </div>
      <div role="tabpanel" id={`campaign-panel-${CAMPAIGN_WORKSPACE_TAB.calendar}`} aria-labelledby={`campaign-tab-${CAMPAIGN_WORKSPACE_TAB.calendar}`} hidden={campaignTab !== CAMPAIGN_WORKSPACE_TAB.calendar}><CampaignHolidayCalendar /></div>
      <div role="tabpanel" id={`campaign-panel-${CAMPAIGN_WORKSPACE_TAB.pendingReplies}`} aria-labelledby={`campaign-tab-${CAMPAIGN_WORKSPACE_TAB.pendingReplies}`} hidden={campaignTab !== CAMPAIGN_WORKSPACE_TAB.pendingReplies}>
        <section className="campaign-delivery-review" aria-label={t('campaignPendingReplies.title')}>
          <div className="campaign-draft-form-heading"><strong>{t('campaignPendingReplies.title')}</strong><Button type="button" disabled={campaignPendingRepliesLoading} onClick={() => void loadCampaignPendingReplies(campaignPendingRepliesOffset)}><RefreshCw size={15} aria-hidden="true" />{t('campaignPendingReplies.refresh')}</Button></div>
          {campaignPendingRepliesError ? <WorkspaceState kind="error" compact message={t('campaignPendingReplies.loadFailed')}><Button type="button" disabled={campaignPendingRepliesLoading} onClick={() => void loadCampaignPendingReplies(campaignPendingRepliesOffset)}>{t('sdrPreview.retry')}</Button></WorkspaceState> : campaignPendingRepliesLoading ? <WorkspaceState kind="loading" compact message={t('common.loading')} /> : !campaignPendingReplies || campaignPendingReplies.data.length === PAGINATION_OFFSET_START ? <WorkspaceState kind="empty" message={t('campaignPendingReplies.empty')} /> : <>
            <ul>{campaignPendingReplies.data.map((item) => <li key={`${item.campaignDraftId}:${item.conversationId}`}><div><strong>{item.accountName} · {item.contactName ?? t('campaignPerformanceReport.unknownContact')}</strong><span>{item.campaignName} · {item.channelLabel}</span>{item.replyPreview && <small>{item.replyPreview}</small>}<small>{t('campaignPendingReplies.owner', { name: item.ownerName ?? t('leadAssignment.unassigned') })} · {t(item.hasOpenTask ? 'campaignPendingReplies.taskExists' : 'campaignPendingReplies.noTask')} · {new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(item.repliedAt))}</small></div><Button type="button" onClick={() => onOpenInbox(item.conversationId)}>{t('campaignPerformanceReport.openConversation')}</Button></li>)}</ul>
            <div className="sdr-preview-pagination"><Button type="button" aria-label={t('table.previous')} disabled={campaignPendingRepliesLoading || campaignPendingRepliesOffset === PAGINATION_OFFSET_START} onClick={() => void loadCampaignPendingReplies(Math.max(PAGINATION_OFFSET_START, campaignPendingRepliesOffset - CAMPAIGN_QUEUE_PAGE_SIZE))}><ChevronLeft size={16} aria-hidden="true" /></Button><span>{t('table.page', { page: Math.floor(campaignPendingRepliesOffset / CAMPAIGN_QUEUE_PAGE_SIZE) + 1, pages: Math.max(PAGINATION_MINIMUM_PAGE_COUNT, Math.ceil(campaignPendingReplies.pagination.total / CAMPAIGN_QUEUE_PAGE_SIZE)) })}</span><Button type="button" aria-label={t('table.next')} disabled={campaignPendingRepliesLoading || !campaignPendingReplies.pagination.hasNextPage} onClick={() => void loadCampaignPendingReplies(campaignPendingRepliesOffset + CAMPAIGN_QUEUE_PAGE_SIZE)}><ChevronRight size={16} aria-hidden="true" /></Button></div>
          </>}
        </section>
      </div>
      <div role="tabpanel" id={`campaign-panel-${CAMPAIGN_WORKSPACE_TAB.deliveryReview}`} aria-labelledby={`campaign-tab-${CAMPAIGN_WORKSPACE_TAB.deliveryReview}`} hidden={campaignTab !== CAMPAIGN_WORKSPACE_TAB.deliveryReview}>
        <section className="campaign-delivery-review" aria-label={t('campaignDrafts.deliveryReview')}>
          <p className="form-hint">{t('campaignDrafts.reviewSafety')}</p>
          {campaignReviewError && <WorkspaceState kind="error" compact message={campaignReviewError}><Button type="button" disabled={campaignReviewLoading} onClick={() => void loadCampaignDeliveryReview(campaignReviewOffset)}>{t('sdrPreview.retry')}</Button></WorkspaceState>}
          {!campaignReviewError && (campaignReviewLoading ? <WorkspaceState kind="loading" compact message={t('common.loading')} /> : !campaignDeliveryReview || campaignDeliveryReview.data.length === PAGINATION_OFFSET_START ? <WorkspaceState kind="empty" message={t('campaignDrafts.reviewEmpty')} /> : <><ul>{campaignDeliveryReview.data.map((item) => <li key={item.outboxEventId}><div><strong>{item.campaignName} · {item.accountName || t('campaignDrafts.unknownLead')}</strong><span>{item.contactName ?? '—'} · {item.phone ?? '—'}</span><small>{t('campaignDrafts.reviewState', { state: item.deliveryState ?? t('campaignDrafts.noMessage'), attempts: item.attempts })}</small></div><div className="campaign-review-actions"><Button type="button" variant="primary" disabled={!item.leadId || !item.deliveryState || campaignReviewSavingId !== EMPTY_IDENTIFIER} onClick={() => void confirmCampaignDelivery(item.outboxEventId)}>{campaignReviewSavingId === item.outboxEventId ? t('common.saving') : t('campaignDrafts.confirmSent')}</Button><Button type="button" disabled={!item.leadId || CAMPAIGN_DELIVERY_REVIEW_ALREADY_SENT_STATES.includes(item.deliveryState ?? '') || campaignReviewSavingId !== EMPTY_IDENTIFIER} onClick={() => setCampaignDeliveryToRetry(item.outboxEventId)}>{campaignReviewSavingId === item.outboxEventId ? t('common.saving') : t('campaignDrafts.confirmNotSent')}</Button></div></li>)}</ul><div className="sdr-preview-pagination"><Button type="button" aria-label={t('table.previous')} disabled={campaignReviewLoading || campaignReviewOffset === PAGINATION_OFFSET_START} onClick={() => void loadCampaignDeliveryReview(Math.max(PAGINATION_OFFSET_START, campaignReviewOffset - CAMPAIGN_DELIVERY_REVIEW_PAGE_SIZE))}><ChevronLeft size={16} aria-hidden="true" /></Button><span>{t('table.page', { page: Math.floor(campaignReviewOffset / CAMPAIGN_DELIVERY_REVIEW_PAGE_SIZE) + 1, pages: Math.max(PAGINATION_MINIMUM_PAGE_COUNT, Math.ceil(campaignDeliveryReview.pagination.total / CAMPAIGN_DELIVERY_REVIEW_PAGE_SIZE)) })}</span><Button type="button" aria-label={t('table.next')} disabled={campaignReviewLoading || !campaignDeliveryReview.pagination.hasNextPage} onClick={() => void loadCampaignDeliveryReview(campaignReviewOffset + CAMPAIGN_DELIVERY_REVIEW_PAGE_SIZE)}><ChevronRight size={16} aria-hidden="true" /></Button></div></>)}
        </section>
      </div>
      </>}
    </Modal>
    {campaignAudienceDraft && <CampaignAudienceEditor draft={campaignAudienceDraft} onClose={() => setCampaignAudienceDraft(null)} onSaved={() => void loadCampaignDrafts(campaignDrafts?.pagination.offset ?? 0)} />}
    {campaignReadinessDraft && <CampaignOperationalReadinessModal draft={campaignReadinessDraft} onClose={() => setCampaignReadinessDraft(null)} />}
    <ConfirmDialog open={campaignDeliveryToRetry !== ''} onOpenChange={(open) => { if (!open) setCampaignDeliveryToRetry('') }} title={t('common.confirmAction')} description={t('campaignDrafts.retryNotSentConfirm')} confirmLabel={t('campaignDrafts.confirmNotSent')} cancelLabel={t('common.cancel')} closeLabel={t('common.close')} destructive onConfirm={retryCampaignDelivery} />
  </>
}
