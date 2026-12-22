import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api, ApiError, type LeadDto, type PipelineStageDto, type PipelinesDto } from '../lib/api'
import { instantFromOperationDateTimeInput } from '../lib/dateTime'
import { Button, CalendarField, CurrencyField, SelectField, TextField } from '../components/ui/FormControls'
import { Modal } from '../components/ui/Modal'
import { notifySystemAlert, SYSTEM_ALERT_KIND } from '../components/ui/SystemAlert'
import './CreatePipelineOpportunityModal.css'

type Mode = 'existing' | 'new'
type Props = { open: boolean; onOpenChange: (open: boolean) => void; pipeline: PipelinesDto['pipelines'][number] | null; stages: PipelineStageDto[]; onCreated: () => void }
const localDate = () => { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}` }

export function CreatePipelineOpportunityModal({ open, onOpenChange, pipeline, stages, onCreated }: Props) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<Mode>('existing')
  // existing-lead fields
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [leads, setLeads] = useState<LeadDto[]>([])
  const [leadId, setLeadId] = useState('')
  const [loadingLeads, setLoadingLeads] = useState(false)
  // new-lead fields
  const [contactName, setContactName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [companyName, setCompanyName] = useState('')
  // shared fields
  const [stageKey, setStageKey] = useState('')
  const [name, setName] = useState('')
  const [nextAction, setNextAction] = useState('')
  const [nextActionDate, setNextActionDate] = useState(localDate())
  const [nextActionTime, setNextActionTime] = useState('09:00')
  const [estimatedCloseDate, setEstimatedCloseDate] = useState('')
  const [forecastCategory, setForecastCategory] = useState<'pipeline' | 'best_case' | 'commit' | 'omitted'>('pipeline')
  const [amount, setAmount] = useState<number | null>(null)
  const [currency, setCurrency] = useState('BRL')
  const [planInterest, setPlanInterest] = useState('')
  const [sourceOrigin, setSourceOrigin] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const openStages = useMemo(() => stages.filter((stage) => stage.isActive && stage.stage !== 'won' && stage.stage !== 'lost'), [stages])

  useEffect(() => { const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250); return () => window.clearTimeout(timer) }, [search])

  useEffect(() => {
    if (!open || !pipeline || mode !== 'existing') return
    let cancelled = false
    setLoadingLeads(true); setError('')
    void api.leads.listPage({ businessLineId: pipeline.businessLineId ?? undefined, search: debouncedSearch || undefined, limit: 100, offset: 0 })
      .then((page) => { if (!cancelled) setLeads(page.data) })
      .catch(() => { if (!cancelled) setError(t('opportunityCreate.leadsLoadFailed')) })
      .finally(() => { if (!cancelled) setLoadingLeads(false) })
    return () => { cancelled = true }
  }, [open, pipeline?.id, pipeline?.businessLineId, debouncedSearch, mode, t])

  useEffect(() => { if (openStages.length && !openStages.some((stage) => stage.key === stageKey)) setStageKey(openStages[0]!.key) }, [openStages, stageKey])

  const reset = () => {
    setMode('existing'); setSearch(''); setLeadId(''); setContactName(''); setPhone(''); setEmail(''); setCompanyName('')
    setName(''); setNextAction(''); setNextActionDate(localDate()); setNextActionTime('09:00'); setEstimatedCloseDate('')
    setForecastCategory('pipeline'); setAmount(null); setCurrency('BRL'); setPlanInterest(''); setSourceOrigin(''); setError('')
  }
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!pipeline || !stageKey) return
    setSaving(true); setError('')
    try {
      const nextActionAt = instantFromOperationDateTimeInput(`${nextActionDate}T${nextActionTime}`)
      if (mode === 'existing') {
        if (!leadId) return
        await api.opportunities.create({ leadId, pipelineId: pipeline.id, pipelineStageKey: stageKey, name: name.trim(), nextAction: nextAction.trim(), nextActionAt, estimatedCloseDate, forecastCategory, ...(amount !== null ? { amount: amount.toFixed(2), currency } : {}), ...(planInterest ? { planInterest: planInterest as 'starter' | 'pro' | 'enterprise' } : {}), ...(sourceOrigin ? { sourceOrigin: sourceOrigin as 'outbound_whatsapp' | 'referral' | 'direct_contact' } : {}) })
      } else {
        if (!contactName.trim()) return
        await api.leads.createWithOpportunity({ contactName: contactName.trim(), phone: phone.trim() || undefined, email: email.trim() || undefined, companyName: companyName.trim() || undefined, pipelineId: pipeline.id, pipelineStageKey: stageKey, opportunityName: name.trim(), nextAction: nextAction.trim(), nextActionAt, estimatedCloseDate, forecastCategory, ...(amount !== null ? { amount: amount.toFixed(2), currency } : {}), ...(sourceOrigin ? { sourceOrigin: sourceOrigin as 'outbound_whatsapp' | 'referral' | 'direct_contact' } : {}) })
      }
      reset(); onOpenChange(false); notifySystemAlert(SYSTEM_ALERT_KIND.success, t('opportunityCreate.created')); onCreated()
    } catch (cause) {
      const code = cause instanceof ApiError ? cause.code : undefined
      if (mode === 'existing') {
        setError(code === 'OPPORTUNITY_ALREADY_EXISTS' ? t('opportunityCreate.duplicate') : code === 'LEAD_PIPELINE_MISMATCH' ? t('opportunityCreate.leadPipelineMismatch') : t('opportunityCreate.saveFailed'))
      } else {
        setError(code === 'PIPELINE_NOT_FOUND' ? t('opportunityCreate.pipelineNotFound') : code === 'BUSINESS_LINE_FORBIDDEN' ? t('opportunityCreate.businessLineForbidden') : code === 'PERMISSION_DENIED' || code === 'MEMBERSHIP_REQUIRED' ? t('opportunityCreate.permissionDenied') : t('opportunityCreate.saveFailed'))
      }
    } finally { setSaving(false) }
  }

  return <Modal open={open} onOpenChange={(value) => { if (!value) reset(); onOpenChange(value) }} title={t('opportunityCreate.title')} description={t('opportunityCreate.description')} closeLabel={t('common.close')} className="pipeline-create-opportunity-modal">
    <form className="pipeline-create-opportunity-form" onSubmit={(event) => void submit(event)}>
      <div className="pipeline-create-opportunity-mode">
        <button type="button" className={mode === 'existing' ? 'is-active' : ''} onClick={() => { setMode('existing'); setContactName(''); setPhone(''); setEmail(''); setCompanyName(''); setError('') }}>{t('opportunityCreate.modeExisting')}</button>
        <button type="button" className={mode === 'new' ? 'is-active' : ''} onClick={() => { setMode('new'); setSearch(''); setLeadId(''); setError('') }}>{t('opportunityCreate.modeNew')}</button>
      </div>

      {mode === 'existing' ? <>
        <label>{t('opportunityCreate.lead')}<TextField type="search" value={search} onChange={(event) => { setSearch(event.target.value); setLeadId('') }} placeholder={t('opportunityCreate.searchLead')} /></label>
        <label>{t('opportunityCreate.selectLead')}<SelectField value={leadId} required disabled={loadingLeads || Boolean(error)} onChange={(event) => { setLeadId(event.target.value); const selected = leads.find((lead) => lead.id === event.target.value); if (selected && !name) setName(selected.accountName) }}><option value="">{loadingLeads ? t('common.loading') : t('opportunityCreate.chooseLead')}</option>{leads.map((lead) => <option key={lead.id} value={lead.id}>{lead.accountName}{lead.contactName ? ` · ${lead.contactName}` : ''}</option>)}</SelectField>{error === t('opportunityCreate.leadsLoadFailed') && <small role="alert">{error}</small>}{!loadingLeads && !error && leads.length === 0 && <small>{t(debouncedSearch ? 'opportunityCreate.noSearchResults' : 'opportunityCreate.noLeads')}</small>}</label>
      </> : <>
        <div className="pipeline-create-opportunity-grid">
          <label>{t('opportunityCreate.newContactName')}<TextField value={contactName} onChange={(e) => { setContactName(e.target.value); if (!name) setName(e.target.value.trim()) }} required minLength={2} maxLength={160} /></label>
          <label>{t('opportunityCreate.newPhone')}<TextField type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={40} /></label>
          <label>{t('opportunityCreate.newEmail')}<TextField type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} /></label>
          <label>{t('opportunityCreate.newCompanyName')}<TextField value={companyName} onChange={(e) => setCompanyName(e.target.value)} maxLength={160} placeholder={t('opportunityCreate.newCompanyNameHint')} /></label>
        </div>
      </>}

      <div className="pipeline-create-opportunity-grid">
        <label>{t('opportunityCreate.name')}<TextField value={name} onChange={(event) => setName(event.target.value)} required minLength={2} maxLength={160} /></label>
        <label>{t('opportunityCreate.stage')}<SelectField value={stageKey} required onChange={(event) => setStageKey(event.target.value)}>{openStages.map((stage) => <option key={stage.key} value={stage.key}>{stage.isSystem ? t(`opportunityStages.${stage.stage}`) : stage.name}</option>)}</SelectField></label>
        <label>{t('opportunityCreate.nextAction')}<TextField value={nextAction} onChange={(event) => setNextAction(event.target.value)} required minLength={3} maxLength={500} /></label>
        <label>{t('opportunityCreate.nextActionDate')}<CalendarField mode="date" value={nextActionDate} onValueChange={setNextActionDate} required /></label>
        <label>{t('opportunityCreate.nextActionTime')}<TextField type="time" value={nextActionTime} onChange={(event) => setNextActionTime(event.target.value)} required /></label>
        <label>{t('opportunityCreate.closeDate')}<CalendarField mode="date" value={estimatedCloseDate} min={localDate()} onValueChange={setEstimatedCloseDate} required /></label>
        <label>{t('opportunityCreate.forecast')}<SelectField value={forecastCategory} onChange={(event) => setForecastCategory(event.target.value as typeof forecastCategory)}><option value="pipeline">{t('pipeline.forecastCategories.pipeline')}</option><option value="best_case">{t('pipeline.forecastCategories.best_case')}</option><option value="commit">{t('pipeline.forecastCategories.commit')}</option><option value="omitted">{t('pipeline.forecastCategories.omitted')}</option></SelectField></label>
        {mode === 'existing' && <label>{t('opportunityCreate.planInterest')}<SelectField value={planInterest} onChange={(event) => setPlanInterest(event.target.value)}><option value="">{t('opportunityCreate.optional')}</option><option value="starter">Starter</option><option value="pro">Pro</option><option value="enterprise">Enterprise</option></SelectField></label>}
        <label>{t('opportunityCreate.source')}<SelectField value={sourceOrigin} onChange={(event) => setSourceOrigin(event.target.value)}><option value="">{t('opportunityCreate.optional')}</option><option value="outbound_whatsapp">{t('opportunityCreate.sources.outbound_whatsapp')}</option><option value="referral">{t('opportunityCreate.sources.referral')}</option><option value="direct_contact">{t('opportunityCreate.sources.direct_contact')}</option></SelectField></label>
        <div className="pipeline-create-opportunity-value"><label>{t('opportunityCreate.amount')}<CurrencyField value={amount} currency={currency} onValueChange={setAmount} min={0.01} /></label><label>{t('opportunityCreate.currency')}<SelectField value={currency} onChange={(event) => setCurrency(event.target.value)}><option value="BRL">BRL</option><option value="USD">USD</option><option value="EUR">EUR</option></SelectField></label></div>
      </div>
      {error && <p className="pipeline-create-opportunity-error" role="alert">{error}</p>}
      <footer><Button type="button" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button><Button type="submit" disabled={saving || (mode === 'existing' && (loadingLeads || !openStages.length))}>{saving ? t('common.saving') : t('opportunityCreate.save')}</Button></footer>
    </form>
  </Modal>
}
