import { Tabs } from '../components/ui/TabList'
import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Archive, ArrowRight, BriefcaseBusiness, Check, Pause, Play, Plus, RefreshCw, Save, Users } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { PhoneField } from '../components/ui/PhoneField'
import { Button, CheckboxField, FileField, SelectField, TextField, TextareaField } from '../components/ui/FormControls'
import { Modal } from '../components/ui/Modal'
import { WorkspaceState } from '../components/ui/WorkspaceState'
import { ProposalRichEditor } from './ProposalRichEditor'
import { notifySystemAlert, SYSTEM_ALERT_KIND } from '../components/ui/SystemAlert'
import { api, type BusinessLineDto, type BusinessLineProposalProfileDto, type ProposalEditorNode, type TeamMemberDto } from '../lib/api'
import { isValidCnpj, isValidCpf } from '../lib/brazilianDocuments'
import './BusinessLinesWorkspace.css'

function slugFromName(name: string): string {
  return name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80)
}

type BusinessLineSetupStep = 'team' | 'pipelineStages' | 'assistant' | 'channels' | 'leads'
type BusinessLineSetupStatus = { team: boolean; pipeline: boolean; assistant: boolean; channel: boolean; leads: boolean; leadsApplicable: boolean }
type BusinessLineTab = 'overview' | 'team' | 'details' | 'proposals'
const EMPTY_PROPOSAL_PROFILE: BusinessLineProposalProfileDto = { issuerName: null, issuerRepresentative: null, issuerRepresentativeTaxId: null, issuerStateRegistration: null, issuerCityRegistration: null, issuerWebsite: null, issuerTaxId: null, issuerEmail: null, issuerPhone: null, issuerAddress: null, hasLogo: false, logoMimeType: null }
const DEFAULT_PROPOSAL_TEMPLATE: ProposalEditorNode = { type: 'doc', content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '{{business_line.issuer_legal_name}}' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'Proposta comercial para {{company.name}}' }] }, { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Objeto e escopo' }] }, { type: 'paragraph', content: [{ type: 'text', text: '{{opportunity.name}}' }] }, { type: 'paragraph' }, { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Investimento e condições' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'Valor: {{proposal.amount}} · Periodicidade: {{proposal.billing_term}}' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'Representante: {{business_line.issuer_representative}} · CNPJ: {{business_line.issuer_tax_id}}' }] }] }

export function BusinessLinesWorkspace({ organizationId }: { organizationId: string }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [lines, setLines] = useState<BusinessLineDto[]>([])
  const [members, setMembers] = useState<TeamMemberDto[]>([])
  const [selectedLineId, setSelectedLineId] = useState('')
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([])
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [description, setDescription] = useState('')
  const [slugEdited, setSlugEdited] = useState(false)
  const [loading, setLoading] = useState(true)
  const [membersLoading, setMembersLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [teamLoadError, setTeamLoadError] = useState(false)
  const [membersError, setMembersError] = useState(false)
  const [editName, setEditName] = useState('')
  const [editSlug, setEditSlug] = useState('')
  const [editDescription, setEditDescription] = useState('')
  const [proposalProfile, setProposalProfile] = useState<BusinessLineProposalProfileDto>(EMPTY_PROPOSAL_PROFILE)
  const [proposalDocumentValidationAttempted, setProposalDocumentValidationAttempted] = useState(false)
  const [proposalCpfTouched, setProposalCpfTouched] = useState(false)
  const [proposalCnpjTouched, setProposalCnpjTouched] = useState(false)
  const [proposalProfileLoading, setProposalProfileLoading] = useState(false)
  const [proposalProfileError, setProposalProfileError] = useState(false)
  const [proposalTemplateDocument, setProposalTemplateDocument] = useState<ProposalEditorNode>(DEFAULT_PROPOSAL_TEMPLATE)
  const [proposalTemplateVersion, setProposalTemplateVersion] = useState<number | null>(null)
  const [proposalTemplateLoading, setProposalTemplateLoading] = useState(false)
  const [proposalTemplateError, setProposalTemplateError] = useState(false)
  const [setupStatus, setSetupStatus] = useState<BusinessLineSetupStatus | null>(null)
  const [setupLoading, setSetupLoading] = useState(false)
  const [setupRetry, setSetupRetry] = useState(0)
  const [activeTab, setActiveTab] = useState<BusinessLineTab>('overview')
  const [createOpen, setCreateOpen] = useState(false)

  const selectedLine = useMemo(() => lines.find((line) => line.id === selectedLineId) ?? null, [lines, selectedLineId])

  const refresh = async () => {
    setLoading(true)
    setLoadError(false)
    const [linesResult, membersResult] = await Promise.allSettled([api.businessLines.list(), api.team.listMembers(organizationId)])
    setLoading(false)
    if (linesResult.status === 'rejected') setLoadError(true)
    else {
      const nextLines = linesResult.value.data
      setLines(nextLines)
      if (!nextLines.some((line) => line.id === selectedLineId)) setSelectedLineId(nextLines[0]?.id ?? '')
    }
    if (membersResult.status === 'rejected' || membersResult.value.error) setTeamLoadError(true)
    else { setTeamLoadError(false); setMembers(membersResult.value.data ?? []) }
  }

  useEffect(() => { void refresh() }, [organizationId])

  useEffect(() => {
    if (!selectedLineId) { setSelectedMemberIds([]); return }
    const line = lines.find((item) => item.id === selectedLineId)
    if (line) { setEditName(line.name); setEditSlug(line.slug); setEditDescription(line.description ?? '') }
    let active = true
    setMembersLoading(true)
    setMembersError(false)
    api.businessLines.members(selectedLineId).then((result) => {
      if (!active) return
      setMembersError(false)
      setSelectedMemberIds(result.data.map((member) => member.userId))
    }).catch(() => { if (active) setMembersError(true) }).finally(() => { if (active) setMembersLoading(false) })
    return () => { active = false }
  }, [selectedLineId, lines])

  useEffect(() => {
    if (!selectedLineId) { setProposalProfile(EMPTY_PROPOSAL_PROFILE); setProposalDocumentValidationAttempted(false); setProposalCpfTouched(false); setProposalCnpjTouched(false); return }
    let active = true
    setProposalProfileLoading(true)
    setProposalProfileError(false)
    setProposalDocumentValidationAttempted(false)
    setProposalCpfTouched(false)
    setProposalCnpjTouched(false)
    api.businessLines.proposalProfile(selectedLineId).then((profile) => { if (active) setProposalProfile(profile) })
      .catch(() => { if (active) setProposalProfileError(true) })
      .finally(() => { if (active) setProposalProfileLoading(false) })
    return () => { active = false }
  }, [selectedLineId])

  useEffect(() => {
    if (!selectedLineId) { setProposalTemplateDocument(DEFAULT_PROPOSAL_TEMPLATE); setProposalTemplateVersion(null); return }
    let active = true
    setProposalTemplateLoading(true)
    setProposalTemplateError(false)
    api.businessLines.proposalTemplate(selectedLineId).then((template) => {
      if (!active) return
      if (template.document) setProposalTemplateDocument(template.document)
      else setProposalTemplateDocument(DEFAULT_PROPOSAL_TEMPLATE)
      setProposalTemplateVersion(template.version)
    }).catch(() => { if (active) setProposalTemplateError(true) }).finally(() => { if (active) setProposalTemplateLoading(false) })
    return () => { active = false }
  }, [selectedLineId])

  useEffect(() => {
    if (!selectedLineId || !selectedLine) { setSetupStatus(null); return }
    let active = true
    setSetupLoading(true)
    void Promise.all([api.opportunities.pipelines.list(), api.agents.getAssistantSettings(selectedLineId), api.channels.list(selectedLineId), api.leads.listPage({ businessLineId: selectedLineId, limit: 1, offset: 0 })])
      .then(([pipelineResult, assistant, channels, leads]) => {
        if (!active) return
        const leadsApplicable = channels.some((channel) => channel.operationMode !== 'inbound')
        setSetupStatus({
          team: selectedMemberIds.length > 0,
          pipeline: pipelineResult.pipelines.some((pipeline) => pipeline.businessLineId === selectedLineId),
          assistant: assistant.enabled && assistant.systemPrompt.trim().length > 0,
          channel: channels.some((channel) => channel.isActive && channel.isConfigured),
          leads: leads.pagination.total > 0,
          leadsApplicable,
        })
      })
      .catch(() => { if (active) setSetupStatus(null) })
      .finally(() => { if (active) setSetupLoading(false) })
    return () => { active = false }
  }, [selectedLineId, selectedLine, selectedMemberIds, setupRetry])

  const openSetupStep = (step: BusinessLineSetupStep) => {
    if (!selectedLine) return
    if (step === 'team') {
      setActiveTab('team')
      window.setTimeout(() => document.getElementById('business-line-team-heading')?.focus({ preventScroll: true }), 0)
      return
    }
    const paths: Record<Exclude<BusinessLineSetupStep, 'team'>, string> = { pipelineStages: '/settings/pipeline-stages', assistant: '/settings/assistant', channels: '/settings/channels', leads: '/leads' }
    navigate({ pathname: paths[step], search: `?businessLineId=${encodeURIComponent(selectedLine.id)}` })
  }

  const createLine = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    try {
      const createdLine = await api.businessLines.create({ name: name.trim(), slug: slug.trim(), description: description.trim() || undefined })
      setName(''); setSlug(''); setDescription(''); setSlugEdited(false)
      setLines((current) => [...current, createdLine].sort((left, right) => left.name.localeCompare(right.name)))
      setSelectedLineId(createdLine.id)
      setActiveTab('overview')
      setCreateOpen(false)
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t('businessLines.saved'))
    } catch { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('businessLines.createFailed')) }
    finally { setBusy(false) }
  }

  const saveMembers = async () => {
    if (!selectedLine) return
    setBusy(true)
    try {
      const result = await api.businessLines.setMembers(selectedLine.id, selectedMemberIds)
      setLines((current) => current.map((line) => line.id === selectedLine.id ? { ...line, memberCount: result.data.length } : line))
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t('businessLines.saved'))
    } catch { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('businessLines.membersSaveFailed')) }
    finally { setBusy(false) }
  }

  const saveLineDetails = async () => {
    if (!selectedLine) return
    setBusy(true)
    try {
      const updated = await api.businessLines.update(selectedLine.id, { name: editName.trim(), slug: editSlug.trim(), description: editDescription.trim() })
      setLines((current) => current.map((line) => line.id === updated.id ? updated : line).sort((left, right) => left.name.localeCompare(right.name)))
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t('businessLines.saved'))
    } catch { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('businessLines.updateFailed')) }
    finally { setBusy(false) }
  }

  const saveProposalProfile = async () => {
    if (!selectedLine) return
    setProposalDocumentValidationAttempted(true)
    if ((proposalProfile.issuerRepresentativeTaxId && !isValidCpf(proposalProfile.issuerRepresentativeTaxId)) || (proposalProfile.issuerTaxId && !isValidCnpj(proposalProfile.issuerTaxId))) return
    setBusy(true)
    try {
      const saved = await api.businessLines.updateProposalProfile(selectedLine.id, {
        issuerName: proposalProfile.issuerName?.trim() || null,
        issuerRepresentative: proposalProfile.issuerRepresentative?.trim() || null,
        issuerRepresentativeTaxId: proposalProfile.issuerRepresentativeTaxId?.replace(/\D/g, '').slice(0, 11) || null,
        issuerStateRegistration: proposalProfile.issuerStateRegistration?.trim() || null,
        issuerCityRegistration: proposalProfile.issuerCityRegistration?.trim() || null,
        issuerWebsite: proposalProfile.issuerWebsite?.trim() || null,
        issuerTaxId: proposalProfile.issuerTaxId?.replace(/\D/g, '').slice(0, 14) || null,
        issuerEmail: proposalProfile.issuerEmail?.trim() || null,
        issuerPhone: proposalProfile.issuerPhone?.replace(/[^+0-9]/g, '') || null,
        issuerAddress: proposalProfile.issuerAddress?.trim() || null,
      })
      setProposalProfile(saved)
      setProposalProfileError(false)
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t('proposalProfile.saved'))
    } catch { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('proposalProfile.saveError')) }
    finally { setBusy(false) }
  }

  const publishProposalTemplate = async () => {
    if (!selectedLine) return
    setBusy(true)
    try {
      const template = await api.businessLines.publishProposalTemplate(selectedLine.id, proposalTemplateDocument)
      setProposalTemplateDocument(template.document ?? DEFAULT_PROPOSAL_TEMPLATE)
      setProposalTemplateVersion(template.version)
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t('proposalProfile.templatePublished', { version: template.version }))
    } catch { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('proposalProfile.templatePublishError')) }
    finally { setBusy(false) }
  }

  const changeStatus = async (status: 'active' | 'paused' | 'archived') => {
    if (!selectedLine) return
    setBusy(true)
    try {
      const updated = await api.businessLines.update(selectedLine.id, { status })
      setLines((current) => current.map((line) => line.id === updated.id ? updated : line))
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t('businessLines.saved'))
    } catch { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('businessLines.statusUpdateFailed')) }
    finally { setBusy(false) }
  }

  const toggleMember = (userId: string) => setSelectedMemberIds((current) => current.includes(userId) ? current.filter((id) => id !== userId) : [...current, userId])
  const setupSteps = setupStatus ? [
    { key: 'team', step: 'team' as const, ready: setupStatus.team, optional: false },
    { key: 'pipeline', step: 'pipelineStages' as const, ready: setupStatus.pipeline, optional: false },
    { key: 'assistant', step: 'assistant' as const, ready: setupStatus.assistant, optional: false },
    { key: 'channel', step: 'channels' as const, ready: setupStatus.channel, optional: false },
    { key: 'leads', step: 'leads' as const, ready: setupStatus.leads, optional: !setupStatus.leadsApplicable && !setupStatus.leads },
  ] : []
  const nextStepIndex = setupSteps.findIndex((item) => !item.ready && !item.optional)
  const businessLineTabs: BusinessLineTab[] = ['overview', 'team', 'details', 'proposals']
  const tabLabels: Record<BusinessLineTab, string> = { overview: t('businessLines.overviewTab'), team: t('businessLines.teamTab'), details: t('businessLines.detailsTab'), proposals: t('proposalProfile.tab') }
  const handleTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const tabs = businessLineTabs
    const index = tabs.indexOf(activeTab)
    const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index - 1 + tabs.length) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1
    if (next < 0) return
    event.preventDefault()
    setActiveTab(tabs[next])
    window.setTimeout(() => document.getElementById(`business-line-tab-${tabs[next]}`)?.focus(), 0)
  }

  return <div className="business-lines-page">
    <div className="section-head"><div><p className="eyebrow">{t('businessLines.eyebrow')}</p><h2>{t('businessLines.title')}</h2><p className="muted">{t('businessLines.description')}</p></div><div className="business-line-page-actions"><Button variant="primary" type="button" onClick={() => setCreateOpen(true)}><Plus size={16} />{t('businessLines.createLineAction')}</Button><Button className="refresh" type="button" onClick={() => void refresh()} aria-label={t('businessLines.refresh')}><RefreshCw size={16} /></Button></div></div>
    {loading && lines.length === 0 ? <div aria-hidden="true">
      <div className="business-lines-panel business-line-context"><span className="skeleton blw-sk-icon" /><span className="skeleton blw-sk-label" /><span className="skeleton blw-sk-select" /><span className="skeleton blw-sk-count" /></div>
      <div className="business-line-tabs blw-sk-tabs">{Array.from({ length: 3 }, (_, i) => <span key={i} className="skeleton blw-sk-tab" />)}</div>
      <div className="business-lines-panel blw-sk-panel">{Array.from({ length: 5 }, (_, i) => <span key={i} className="skeleton blw-sk-field" style={{ width: `${[60, 85, 70, 75, 55][i]}%` }} />)}</div>
    </div> : loadError && lines.length === 0 ? <WorkspaceState kind="error" message={t('businessLines.loadFailed')}><Button type="button" onClick={() => void refresh()}>{t('platform.retry')}</Button></WorkspaceState> : lines.length === 0 ? <section className="business-lines-panel business-lines-empty"><span className="card-icon"><BriefcaseBusiness size={20} /></span><h3>{t('businessLines.createFirstTitle')}</h3><p>{t('businessLines.modelDescription')}</p><Button variant="primary" type="button" onClick={() => setCreateOpen(true)}><Plus size={16} />{t('businessLines.createFirstLine')}</Button></section> : <>
      <section className="business-line-context business-lines-panel" aria-label={t('businessLines.currentLine')}><span className="business-line-context-icon"><BriefcaseBusiness size={18} /></span><label htmlFor="business-line-selector">{t('businessLines.currentLine')}</label><SelectField id="business-line-selector" value={selectedLineId} onChange={(event) => setSelectedLineId(String(event.target.value))}>{lines.map((line) => <option key={line.id} value={line.id}>{line.name} · {t(`businessLines.status.${line.status}`)}</option>)}</SelectField><span className="business-line-context-count">{t('businessLines.lineCount', { count: lines.length })}</span></section>
      {selectedLine && <>
        <Tabs className="business-line-tabs" role="tablist" aria-label={t('businessLines.lineSettingsTabs')} onKeyDown={handleTabKeyDown}>{businessLineTabs.map((tab) => <Button key={tab} id={`business-line-tab-${tab}`} type="button" role="tab" aria-selected={activeTab === tab} aria-controls="business-line-panel" tabIndex={activeTab === tab ? 0 : -1} className={`business-line-tab${activeTab === tab ? ' is-active' : ''}`} onClick={() => setActiveTab(tab)}>{tab === 'overview' ? <ArrowRight size={16} /> : tab === 'team' ? <Users size={16} /> : <BriefcaseBusiness size={16} />}{tabLabels[tab]}</Button>)}</Tabs>
        <section className="business-lines-panel business-line-tab-panel" id="business-line-panel" role="tabpanel" aria-labelledby={`business-line-tab-${activeTab}`}>
          {activeTab === 'overview' && <div className="business-line-onboarding"><div className="panel-heading"><span className="card-icon"><ArrowRight size={18} /></span><div><h3>{t('businessLines.setupTitle')}</h3><p>{t('businessLines.setupHint', { name: selectedLine.name })}</p></div></div>{setupLoading ? <ol className="business-line-setup-steps blw-sk-setup-list" aria-hidden="true">{Array.from({ length: 3 }, (_, i) => <li key={i}><span className="skeleton blw-sk-setup-icon" /><span className="skeleton blw-sk-setup-name" style={{ width: `${[65, 80, 55][i]}%` }} /><span className="skeleton blw-sk-setup-btn" /></li>)}</ol> : setupStatus ? <ol className="business-line-setup-steps">{setupSteps.map((item, index) => <li key={item.key} className={`${item.ready ? 'is-ready' : ''}${item.optional ? ' is-optional' : ''}${index === nextStepIndex ? ' is-next' : ''}`} aria-current={index === nextStepIndex ? 'step' : undefined}><span className="business-line-setup-icon">{item.ready ? <Check size={15} /> : <span aria-hidden="true">{index + 1}</span>}</span><span>{t(`businessLines.setupSteps.${item.key}`)}{item.optional && <small className="business-line-optional-label">{t('businessLines.optionalStep')}</small>}</span><Button type="button" onClick={() => openSetupStep(item.step)}>{item.ready ? t('businessLines.reviewStep') : item.optional ? t('businessLines.addOptionalStep') : t('businessLines.configureStep')}<ArrowRight size={14} /></Button></li>)}</ol> : <WorkspaceState kind="error" compact message={t('businessLines.setupStatusUnavailable')}><Button type="button" onClick={() => setSetupRetry((current) => current + 1)}>{t('platform.retry')}</Button></WorkspaceState>}<p className="business-line-setup-note">{t('businessLines.setupNote')}</p></div>}
          {activeTab === 'details' && <div className="business-line-details-form"><div className="panel-heading"><span className="card-icon"><BriefcaseBusiness size={18} /></span><div><h3>{t('businessLines.detailsTitle')}</h3><p>{t('businessLines.detailsHint')}</p></div></div><div className="business-line-create-form"><label>{t('businessLines.name')}<TextField value={editName} minLength={2} maxLength={100} required onChange={(event) => setEditName(event.target.value)} /></label><label>{t('businessLines.slug')}<TextField value={editSlug} pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength={80} required onChange={(event) => setEditSlug(event.target.value)} /></label><label className="business-line-description">{t('businessLines.descriptionField')}<TextareaField value={editDescription} maxLength={500} onChange={(event) => setEditDescription(event.target.value)} /></label><Button variant="primary" type="button" disabled={busy || selectedLine.status === 'archived'} onClick={() => void saveLineDetails()}><Save size={16} />{t('businessLines.saveDetails')}</Button></div><div className="business-line-lifecycle">{selectedLine.status === 'active' ? <Button type="button" disabled={busy || (selectedLine.isDefault && lines.filter((line) => line.status === 'active').length < 2)} onClick={() => void changeStatus('paused')}><Pause size={16} />{t('businessLines.pause')}</Button> : selectedLine.status === 'paused' ? <><Button variant="primary" type="button" disabled={busy} onClick={() => void changeStatus('active')}><Play size={16} />{t('businessLines.activate')}</Button><Button className="danger" type="button" disabled={busy || selectedLine.isDefault} onClick={() => void changeStatus('archived')}><Archive size={16} />{t('businessLines.archive')}</Button></> : <span>{t('businessLines.archivedHint')}</span>}</div></div>}
          {activeTab === 'team' && <><div className="panel-heading"><span className="card-icon"><Users size={18} /></span><div><h3 id="business-line-team-heading" tabIndex={-1}>{t('businessLines.membersTitle', { name: selectedLine.name })}</h3><p>{t('businessLines.membersHint')}</p></div><Button variant="primary" className="business-line-save" type="button" disabled={busy || membersLoading || membersError} onClick={() => void saveMembers()}><Save size={16} />{busy ? t('businessLines.saving') : t('businessLines.saveMembers')}</Button></div>{teamLoadError ? <WorkspaceState kind="error" message={t('businessLines.organizationMembersLoadFailed')}><Button type="button" onClick={() => void refresh()}>{t('platform.retry')}</Button></WorkspaceState> : membersLoading ? <div className="business-line-member-grid" aria-hidden="true">{Array.from({ length: 4 }, (_, i) => <div key={i} className="business-line-member blw-sk-member-item"><span className="skeleton blw-sk-member-check" /><span className="blw-sk-member-info"><span className="skeleton blw-sk-member-name" style={{ width: `${[72, 60, 80, 65][i]}%` }} /><span className="skeleton blw-sk-member-sub" style={{ width: `${[55, 68, 48, 60][i]}%` }} /></span></div>)}</div> : membersError ? <WorkspaceState kind="error" message={t('businessLines.membersLoadFailed')}><Button type="button" onClick={() => void refresh()}>{t('platform.retry')}</Button></WorkspaceState> : members.length === 0 ? <WorkspaceState kind="empty" message={t('businessLines.noOrganizationMembers')} /> : <div className="business-line-member-grid">{members.map((member) => <label className="business-line-member" key={member.user.id}><CheckboxField checked={selectedMemberIds.includes(member.user.id)} onChange={() => toggleMember(member.user.id)} /><span><strong>{member.user.name}</strong><small>{member.user.email} · {member.role}</small></span></label>)}</div>}</>}
          {activeTab === 'proposals' && <div className="business-line-details-form"><div className="panel-heading"><span className="card-icon"><BriefcaseBusiness size={18} /></span><div><h3>{t('proposalProfile.title')}</h3><p>{t('proposalProfile.description')}</p></div></div>{proposalProfileLoading ? <div className="blw-sk-panel" aria-hidden="true"><span className="skeleton blw-sk-field" /><span className="skeleton blw-sk-field" /><span className="skeleton blw-sk-field" /><span className="skeleton blw-sk-field" /></div> : proposalProfileError ? <WorkspaceState kind="error" compact message={t('proposalProfile.loadError')}><Button type="button" onClick={() => { setProposalProfileError(false); setProposalProfileLoading(true); void api.businessLines.proposalProfile(selectedLine.id).then(setProposalProfile).catch(() => setProposalProfileError(true)).finally(() => setProposalProfileLoading(false)) }}>{t('platform.retry')}</Button></WorkspaceState> : <form className="business-line-proposal-profile-form" onSubmit={(event) => { event.preventDefault(); void saveProposalProfile() }}><label>{t('proposalProfile.issuerName')}<TextField maxLength={120} value={proposalProfile.issuerName ?? ''} onChange={(event) => setProposalProfile((current) => ({ ...current, issuerName: event.target.value || null }))} /></label><label>{t('proposalProfile.issuerRepresentative')}<TextField maxLength={160} value={proposalProfile.issuerRepresentative ?? ''} onChange={(event) => setProposalProfile((current) => ({ ...current, issuerRepresentative: event.target.value || null }))} /></label><label>{t('proposalProfile.issuerRepresentativeTaxId')}<TextField inputMode="numeric" pattern="[0-9]{11}" minLength={11} maxLength={11} value={proposalProfile.issuerRepresentativeTaxId?.replace(/\D/g, '').slice(0, 11) ?? ''} error={(proposalCpfTouched || proposalDocumentValidationAttempted) && proposalProfile.issuerRepresentativeTaxId && !isValidCpf(proposalProfile.issuerRepresentativeTaxId) ? t('formControls.invalidFormat') : undefined} onBlur={() => setProposalCpfTouched(true)} onInvalid={() => setProposalDocumentValidationAttempted(true)} onChange={(event) => setProposalProfile((current) => ({ ...current, issuerRepresentativeTaxId: event.target.value || null }))} /></label><label>{t('proposalProfile.issuerTaxId')}<TextField inputMode="numeric" pattern="[0-9]{14}" minLength={14} maxLength={14} value={proposalProfile.issuerTaxId?.replace(/\D/g, '').slice(0, 14) ?? ''} error={(proposalCnpjTouched || proposalDocumentValidationAttempted) && proposalProfile.issuerTaxId && !isValidCnpj(proposalProfile.issuerTaxId) ? t('formControls.invalidFormat') : undefined} onBlur={() => setProposalCnpjTouched(true)} onInvalid={() => setProposalDocumentValidationAttempted(true)} onChange={(event) => setProposalProfile((current) => ({ ...current, issuerTaxId: event.target.value || null }))} /></label><label>{t('proposalProfile.issuerStateRegistration')}<TextField maxLength={40} value={proposalProfile.issuerStateRegistration ?? ''} onChange={(event) => setProposalProfile((current) => ({ ...current, issuerStateRegistration: event.target.value || null }))} /></label><label>{t('proposalProfile.issuerCityRegistration')}<TextField maxLength={40} value={proposalProfile.issuerCityRegistration ?? ''} onChange={(event) => setProposalProfile((current) => ({ ...current, issuerCityRegistration: event.target.value || null }))} /></label><label>{t('proposalProfile.issuerEmail')}<TextField type="email" maxLength={254} value={proposalProfile.issuerEmail ?? ''} onChange={(event) => setProposalProfile((current) => ({ ...current, issuerEmail: event.target.value || null }))} /></label><label>{t('proposalProfile.issuerPhone')}<PhoneField value={proposalProfile.issuerPhone ?? ''} onValueChange={(issuerPhone) => setProposalProfile((current) => ({ ...current, issuerPhone: issuerPhone || null }))} /></label><label>{t('proposalProfile.issuerWebsite')}<TextField type="url" maxLength={254} value={proposalProfile.issuerWebsite ?? ''} onChange={(event) => setProposalProfile((current) => ({ ...current, issuerWebsite: event.target.value || null }))} /></label><label className="business-line-proposal-profile-address">{t('proposalProfile.issuerAddress')}<TextareaField maxLength={500} value={proposalProfile.issuerAddress ?? ''} onChange={(event) => setProposalProfile((current) => ({ ...current, issuerAddress: event.target.value || null }))} /></label><div className="business-line-proposal-profile-address"><strong>{t('proposalProfile.logo')}</strong><FileField accept="image/png,image/jpeg" aria-label={t('proposalProfile.logo')} onChange={(event) => { const file = event.target.files?.[0]; if (!file) return; if (file.size > 2 * 1024 * 1024) { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('proposalProfile.logoTooLarge')); return } setBusy(true); void api.businessLines.uploadProposalLogo(selectedLine.id, file).then(setProposalProfile).then(() => notifySystemAlert(SYSTEM_ALERT_KIND.success, t('proposalProfile.logoSaved'))).catch(() => notifySystemAlert(SYSTEM_ALERT_KIND.error, t('proposalProfile.logoError'))).finally(() => setBusy(false)) }} />{proposalProfile.hasLogo && <Button type="button" disabled={busy} onClick={() => { setBusy(true); void api.businessLines.removeProposalLogo(selectedLine.id).then(setProposalProfile).catch(() => notifySystemAlert(SYSTEM_ALERT_KIND.error, t('proposalProfile.logoError'))).finally(() => setBusy(false)) }}>{t('proposalProfile.removeLogo')}</Button>}</div><Button variant="primary" type="submit" disabled={busy || selectedLine.status === 'archived'}><Save size={16} />{busy ? t('businessLines.saving') : t('proposalProfile.save')}</Button></form>}</div>}
          {activeTab === 'proposals' && <div className="business-line-details-form business-line-template-editor"><div className="panel-heading"><span className="card-icon"><BriefcaseBusiness size={18} /></span><div><h3>{t('proposalProfile.templateTitle')}</h3><p>{t('proposalProfile.templateDescription')}</p></div></div>{proposalTemplateVersion !== null && <p className="business-line-template-version">{t('proposalProfile.templateVersion', { version: proposalTemplateVersion })}</p>}{proposalTemplateLoading ? <div className="blw-sk-editor" aria-hidden="true"><span className="skeleton blw-sk-editor-block" /></div> : proposalTemplateError ? <WorkspaceState kind="error" compact message={t('proposalProfile.templateLoadError')}><Button type="button" onClick={() => { setProposalTemplateError(false); setProposalTemplateLoading(true); void api.businessLines.proposalTemplate(selectedLine.id).then((template) => { setProposalTemplateDocument(template.document ?? DEFAULT_PROPOSAL_TEMPLATE); setProposalTemplateVersion(template.version) }).catch(() => setProposalTemplateError(true)).finally(() => setProposalTemplateLoading(false)) }}>{t('platform.retry')}</Button></WorkspaceState> : <><ProposalRichEditor key={`${selectedLine.id}-${proposalTemplateVersion ?? 'default'}`} initialContent={proposalTemplateDocument} onChange={setProposalTemplateDocument} /><Button variant="primary" type="button" disabled={busy || selectedLine.status === 'archived'} onClick={() => void publishProposalTemplate()}><Save size={16} />{t('proposalProfile.publishTemplate')}</Button></>}</div>}
        </section>
      </>}
    </>}
    <Modal open={createOpen} onOpenChange={setCreateOpen} title={t(lines.length ? 'businessLines.createTitle' : 'businessLines.createFirstTitle')} description={t('businessLines.createHint')} closeLabel={t('common.close')} className="business-line-create-modal"><form className="business-line-create-form" onSubmit={(event) => void createLine(event)}><label>{t('businessLines.name')}<TextField id="business-line-name" value={name} minLength={2} maxLength={100} required onChange={(event) => { setName(event.target.value); if (!slugEdited) setSlug(slugFromName(event.target.value)) }} /></label><label>{t('businessLines.slug')}<TextField value={slug} pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength={80} required onChange={(event) => { setSlug(event.target.value); setSlugEdited(true) }} /><small>{t('businessLines.slugHint')}</small></label><label className="business-line-description">{t('businessLines.descriptionField')}<TextareaField value={description} maxLength={500} onChange={(event) => setDescription(event.target.value)} /></label><Button variant="primary" disabled={busy}><BriefcaseBusiness size={16} />{busy ? t('businessLines.creating') : t('businessLines.create')}</Button></form></Modal>
  </div>
}
