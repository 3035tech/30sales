import { Tabs } from '../components/ui/TabList'
import { Button, CheckboxField, IconButton, NumericField, SelectField, TextareaField, TextField } from '../components/ui/FormControls'
import { useEffect, useState } from 'react'
import { Bot, Link2, Pencil, Plus, RotateCcw, Save, Sparkles, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { WorkspaceState } from '../components/ui/WorkspaceState'
import { notifySystemAlert, SYSTEM_ALERT_KIND } from '../components/ui/SystemAlert'
import { ConfirmDialog } from '../components/ui/ConfirmDialog'
import { Modal } from '../components/ui/Modal'
import { handleTabListKeyDown } from '../components/ui/tabs'
import { ApiError, api, type AssistantProfileDto, type AssistantSettingsDto, type ChannelDto } from '../lib/api'
import { ASSISTANT_AGENT_TYPE, ASSISTANT_AGENT_TYPES, ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH } from '../lib/agentConstants'
import type { BusinessLineDto } from '../lib/api'
import './AssistantSettingsWorkspace.css'

export function AssistantSettingsWorkspace() {
  const { t, i18n } = useTranslation()
  const [searchParams, setSearchParams] = useSearchParams()
  const [settings, setSettings] = useState<AssistantSettingsDto | null>(null)
  const [businessLines, setBusinessLines] = useState<BusinessLineDto[]>([])
  const [businessLineId, setBusinessLineId] = useState<string | null>(null)
  const [enabled, setEnabled] = useState(false)
  const [model, setModel] = useState('claude-haiku-5-5')
  const [transcribeAudio, setTranscribeAudio] = useState(false)
  const [systemPrompt, setSystemPrompt] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [profiles, setProfiles] = useState<AssistantProfileDto[]>([])
  const [lineChannels, setLineChannels] = useState<ChannelDto[]>([])
  const [lineChannelsLoadFailed, setLineChannelsLoadFailed] = useState(false)
  const [profileDraft, setProfileDraft] = useState<Omit<AssistantProfileDto, 'id' | 'availableModels' | 'updatedAt'> | null>(null)
  const [profileEditingId, setProfileEditingId] = useState<string | null>(null)
  const [profileSaving, setProfileSaving] = useState(false)
  const [profilePreviewing, setProfilePreviewing] = useState(false)
  const [profilePreview, setProfilePreview] = useState('')
  const [profilePreviewError, setProfilePreviewError] = useState('')
  const [profileError, setProfileError] = useState('')
  const [profileToDelete, setProfileToDelete] = useState<AssistantProfileDto | null>(null)
  const [profileToAssign, setProfileToAssign] = useState<AssistantProfileDto | null>(null)
  const [assignmentChannelId, setAssignmentChannelId] = useState('')
  const [profileAssignmentSaving, setProfileAssignmentSaving] = useState(false)
  const [profilesLoading, setProfilesLoading] = useState(false)
  const [activeSettingsTab, setActiveSettingsTab] = useState<'general' | 'profiles'>('general')

  useEffect(() => {
    const selectedBusinessLineId = searchParams.get('businessLineId')
    setBusinessLineId(selectedBusinessLineId)
    if (!selectedBusinessLineId) setActiveSettingsTab('general')
  }, [searchParams])

  useEffect(() => {
    let active = true
    api.businessLines.list().then((result) => { if (active) setBusinessLines(result.data.filter((line) => line.status === 'active')) }).catch(() => undefined)
    setLoading(true)
    setSettings(null)
    setError('')
    api.agents.getAssistantSettings(businessLineId ?? undefined).then((result) => {
      if (!active) return
      setSettings(result)
      setEnabled(result.enabled)
      setModel(result.model)
      setTranscribeAudio(result.transcribeAudio)
      setSystemPrompt(result.systemPrompt)
    }).catch(() => { if (active) setError(t('assistantSettings.loadFailed')) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [businessLineId, t])

  useEffect(() => {
    let active = true
    setProfiles([])
    setLineChannels([])
    setLineChannelsLoadFailed(false)
    setProfileDraft(null)
    setProfileEditingId(null)
    setProfileToAssign(null)
    setAssignmentChannelId('')
    setProfileError('')
    if (!businessLineId) return () => { active = false }
    setProfilesLoading(true)
    Promise.allSettled([api.agents.listAssistantProfiles(businessLineId), api.channels.list(businessLineId)] as const)
      .then(([profileResult, channelResult]) => {
        if (!active) return
        if (profileResult.status === 'fulfilled') setProfiles(profileResult.value)
        else setProfileError(t('assistantSettings.profilesLoadFailed'))
        if (channelResult.status === 'fulfilled') setLineChannels(channelResult.value)
        else setLineChannelsLoadFailed(true)
      })
      .finally(() => { if (active) setProfilesLoading(false) })
    return () => { active = false }
  }, [businessLineId, t])

  const startProfile = (profile?: AssistantProfileDto) => {
    setProfileEditingId(profile?.id ?? null)
    setProfileDraft(profile ? { businessLineId: profile.businessLineId, direction: profile.direction, agentType: profile.agentType, replyContext: profile.replyContext, name: profile.name, enabled: profile.enabled, model: profile.model, transcribeAudio: profile.transcribeAudio, systemPrompt: profile.systemPrompt, outreachWindowStart: profile.outreachWindowStart, outreachWindowEnd: profile.outreachWindowEnd, outreachTimeZone: profile.outreachTimeZone, outreachDailyFirstContactLimit: profile.outreachDailyFirstContactLimit, outreachAllowSaturday: profile.outreachAllowSaturday, outreachAllowSunday: profile.outreachAllowSunday, outreachRespectHolidayCalendar: profile.outreachRespectHolidayCalendar, firstContactMessageVariants: profile.firstContactMessageVariants } : { businessLineId: businessLineId ?? '', direction: 'inbound', agentType: ASSISTANT_AGENT_TYPE.reply, replyContext: 'inbound', name: '', enabled: false, model: settings?.model ?? 'claude-haiku-5-5', transcribeAudio: false, systemPrompt: '', outreachWindowStart: '09:00', outreachWindowEnd: '17:00', outreachTimeZone: 'America/Sao_Paulo', outreachDailyFirstContactLimit: 60, outreachAllowSaturday: false, outreachAllowSunday: false, outreachRespectHolidayCalendar: true, firstContactMessageVariants: [] })
    setProfileError('')
    setProfilePreview('')
    setProfilePreviewError('')
  }

  const updateProfileDraft = (updates: Partial<NonNullable<typeof profileDraft>>) => {
    setProfileDraft((current) => current ? { ...current, ...updates } : current)
    setProfilePreview('')
    setProfilePreviewError('')
  }

  const previewProfile = async () => {
    if (!profileDraft || profileDraft.systemPrompt.trim().length < 100 || profilePreviewing) return
    setProfilePreviewing(true)
    setProfilePreviewError('')
    setProfilePreview('')
    try {
      const result = await api.agents.previewAssistantProfile({ businessLineId: profileDraft.businessLineId, direction: profileDraft.direction, locale: i18n.language.startsWith('pt') ? 'pt-BR' : 'en', model: profileDraft.model, systemPrompt: profileDraft.systemPrompt })
      setProfilePreview(result.replyText)
    } catch (requestError) {
      setProfilePreviewError(requestError instanceof ApiError && requestError.code === 'ASSISTANT_RUNTIME_NOT_CONFIGURED' ? t('assistantSettings.runtimeMissing') : t('assistantSettings.profilePreviewFailed'))
    } finally {
      setProfilePreviewing(false)
    }
  }

  const saveProfile = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!profileDraft) return
    setProfileSaving(true)
    setProfileError('')
    try {
      const result = profileEditingId
        ? await api.agents.updateAssistantProfile(profileEditingId, profileDraft)
        : await api.agents.createAssistantProfile(profileDraft)
      setProfiles((current) => [...current.filter((profile) => profile.id !== result.id), result].sort((left, right) => left.direction.localeCompare(right.direction) || left.name.localeCompare(right.name)))
      setProfileDraft(null)
      setProfileEditingId(null)
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t('assistantSettings.profileSaved'))
    } catch (requestError) {
      notifySystemAlert(SYSTEM_ALERT_KIND.error, requestError instanceof ApiError && requestError.code === 'ASSISTANT_PROFILE_CONTEXT_IN_USE' ? t('assistantSettings.profileContextInUse') : requestError instanceof ApiError && requestError.code === 'ASSISTANT_REPLY_SCHEDULE_OVERLAP' ? t('assistantSettings.replyScheduleOverlap') : requestError instanceof ApiError && requestError.code === 'ASSISTANT_RUNTIME_NOT_CONFIGURED' ? t('assistantSettings.runtimeMissing') : requestError instanceof ApiError && requestError.code === 'ASSISTANT_TRANSCRIPTION_NOT_CONFIGURED' ? t('assistantSettings.transcriptionMissing') : requestError instanceof ApiError && requestError.status === 409 ? t('assistantSettings.profileNameConflict') : profileDraft.enabled && profileDraft.systemPrompt.trim().length < 100 ? t('assistantSettings.promptRequired') : t('assistantSettings.profileSaveFailed'))
    } finally { setProfileSaving(false) }
  }

  const deleteProfile = async () => {
    const profile = profileToDelete
    if (!profile) return
    setProfileToDelete(null)
    setProfileError('')
    try {
      await api.agents.deleteAssistantProfile(profile.id)
      setProfiles((current) => current.filter((item) => item.id !== profile.id))
      if (profileEditingId === profile.id) { setProfileDraft(null); setProfileEditingId(null) }
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t('assistantSettings.profileDeleted'))
    } catch (requestError) {
      notifySystemAlert(SYSTEM_ALERT_KIND.error, requestError instanceof ApiError && requestError.status === 409 ? t('assistantSettings.profileInUse') : t('assistantSettings.profileDeleteFailed'))
    }
  }

  const startProfileAssignment = (profile: AssistantProfileDto) => {
    setProfileToAssign(profile)
    setAssignmentChannelId('')
  }

  const assignProfileToChannel = async () => {
    if (!profileToAssign || !assignmentChannelId) return
    const targetChannel = lineChannels.find((channel) => channel.id === assignmentChannelId)
    if (!targetChannel) return
    setProfileAssignmentSaving(true)
    try {
      const updatedChannel = await api.channels.update(targetChannel.id, profileToAssign.direction === 'inbound'
        ? profileToAssign.replyContext === 'prospecting' ? { outboundReplyAssistantProfileId: profileToAssign.id } : profileToAssign.replyContext === 'campaign' ? { campaignReplyAssistantProfileId: profileToAssign.id } : { inboundAssistantProfileId: profileToAssign.id }
        : { outboundAssistantProfileId: profileToAssign.id })
      setLineChannels((current) => current.map((channel) => channel.id === updatedChannel.id ? updatedChannel : channel))
      setProfileToAssign(null)
      setAssignmentChannelId('')
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t('assistantSettings.profileAssigned'))
    } catch (error) {
      notifySystemAlert(SYSTEM_ALERT_KIND.error, error instanceof ApiError && error.code === 'ASSISTANT_REPLY_SCHEDULE_OVERLAP' ? t('assistantSettings.replyScheduleOverlap') : t('assistantSettings.profileAssignmentFailed'))
    } finally {
      setProfileAssignmentSaving(false)
    }
  }

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    setSaving(true)
    setError('')
    try {
      const result = await api.agents.saveAssistantSettings({ businessLineId, enabled, model, transcribeAudio, systemPrompt })
      setSettings(result)
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t('assistantSettings.saved'))
    } catch (requestError) {
      notifySystemAlert(SYSTEM_ALERT_KIND.error, enabled && systemPrompt.trim().length < 100 ? t('assistantSettings.promptRequired') : requestError instanceof ApiError && requestError.code === 'ASSISTANT_TRANSCRIPTION_NOT_CONFIGURED' ? t('assistantSettings.transcriptionMissing') : requestError instanceof ApiError && requestError.code === 'ASSISTANT_RUNTIME_NOT_CONFIGURED' ? t('assistantSettings.runtimeMissing') : t('assistantSettings.saveFailed'))
    } finally { setSaving(false) }
  }

  const resetToOrganizationDefault = async () => {
    if (!businessLineId) return
    setSaving(true)
    setError('')
    try {
      const result = await api.agents.resetBusinessLineSettings(businessLineId)
      setSettings(result)
      setEnabled(result.enabled)
      setModel(result.model)
      setTranscribeAudio(result.transcribeAudio)
      setSystemPrompt(result.systemPrompt)
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t('assistantSettings.saved'))
    } catch {
      notifySystemAlert(SYSTEM_ALERT_KIND.error, t('assistantSettings.resetFailed'))
    } finally {
      setSaving(false)
    }
  }

  const assignmentTargetChannel = lineChannels.find((channel) => channel.id === assignmentChannelId)
  const assignmentTargetProfileId = assignmentTargetChannel && profileToAssign?.direction === 'inbound'
    ? profileToAssign.replyContext === 'prospecting' ? assignmentTargetChannel.outboundReplyAssistantProfileId : profileToAssign.replyContext === 'campaign' ? assignmentTargetChannel.campaignReplyAssistantProfileId : assignmentTargetChannel.inboundAssistantProfileId
    : assignmentTargetChannel?.outboundAssistantProfileId ?? null
  const assignmentTargetProfile = profiles.find((profile) => profile.id === assignmentTargetProfileId)
  const compatibleAssignmentChannels = profileToAssign ? lineChannels.filter((channel) => {
    const supportsDirection = profileToAssign.direction === 'outbound' || profileToAssign.replyContext !== 'inbound' ? channel.operationMode !== 'inbound' : channel.operationMode !== 'outbound'
    const assignedProfileId = profileToAssign.direction === 'inbound' ? profileToAssign.replyContext === 'prospecting' ? channel.outboundReplyAssistantProfileId : profileToAssign.replyContext === 'campaign' ? channel.campaignReplyAssistantProfileId : channel.inboundAssistantProfileId : channel.outboundAssistantProfileId
    return supportsDirection && assignedProfileId !== profileToAssign.id
  }) : []

  return <section className="assistant-settings-page">
    <header className="assistant-settings-heading"><div><p className="eyebrow">{t('assistantSettings.eyebrow')}</p><h2>{t('assistantSettings.title')}</h2><p className="muted">{t('assistantSettings.description')}</p></div></header>
    {!loading && settings && <label className="assistant-settings-scope"><span><strong>{t('assistantSettings.scope')}</strong><SelectField value={businessLineId ?? ''} onChange={(event) => { const nextLineId = event.target.value; setBusinessLineId(nextLineId || null); setSearchParams((current) => { const next = new URLSearchParams(current); if (nextLineId) next.set('businessLineId', nextLineId); else next.delete('businessLineId'); return next }) }}><option value="">{t('assistantSettings.organizationDefault')}</option>{businessLines.map((line) => <option key={line.id} value={line.id}>{line.name}</option>)}</SelectField><small>{settings.inherited ? t('assistantSettings.inherited') : t('assistantSettings.scopeHint')}</small></span></label>}
    <Tabs className="assistant-settings-tabs" role="tablist" aria-label={t('assistantSettings.tabsLabel')} onKeyDown={handleTabListKeyDown}>
      <Button type="button" role="tab" id="assistant-settings-tab-general" aria-selected={activeSettingsTab === 'general'} aria-controls="assistant-settings-panel-general" tabIndex={activeSettingsTab === 'general' ? 0 : -1} className={activeSettingsTab === 'general' ? 'is-active' : ''} onClick={() => setActiveSettingsTab('general')}>{t('assistantSettings.generalTab')}</Button>
      <Button type="button" role="tab" id="assistant-settings-tab-profiles" aria-selected={activeSettingsTab === 'profiles'} aria-controls="assistant-settings-panel-profiles" tabIndex={activeSettingsTab === 'profiles' ? 0 : -1} className={activeSettingsTab === 'profiles' ? 'is-active' : ''} onClick={() => setActiveSettingsTab('profiles')}>{t('assistantSettings.profilesTab')}</Button>
    </Tabs>
    <section id="assistant-settings-panel-general" role="tabpanel" aria-labelledby="assistant-settings-tab-general" className="assistant-settings-tab-panel" hidden={activeSettingsTab !== 'general'}>
    {loading ? <WorkspaceState kind="loading" message={t('common.loading')} /> : !settings ? <WorkspaceState kind="error" message={error || t('assistantSettings.loadFailed')} /> : <form className="assistant-settings-panel" onSubmit={save}>
      <label className="assistant-settings-model"><Bot size={20} /><span><strong>{t('assistantSettings.model')}</strong><SelectField value={model} onChange={(event) => setModel(event.target.value)}>{settings.availableModels.map((option) => <option key={option.id} value={option.id}>{option.name} · {option.provider}</option>)}</SelectField><small>{t('assistantSettings.modelHint')}</small></span></label>
      <label className="assistant-settings-toggle"><CheckboxField checked={enabled} onChange={(event) => setEnabled(event.target.checked)} /><span><strong>{t('assistantSettings.enabled')}</strong><small>{t('assistantSettings.enabledHint')}</small></span></label>
      <label className="assistant-settings-toggle"><CheckboxField checked={transcribeAudio} onChange={(event) => setTranscribeAudio(event.target.checked)} /><span><strong>{t('assistantSettings.transcribeAudio')}</strong><small>{t('assistantSettings.transcribeAudioHint')}</small></span></label>
      <label className="assistant-settings-prompt"><span><strong>{t('assistantSettings.prompt')}</strong><small>{t('assistantSettings.promptHint')}</small></span><TextareaField value={systemPrompt} onChange={(event) => setSystemPrompt(event.target.value)} maxLength={ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH} rows={16} /></label>
      <div className="assistant-settings-footer"><span>{t('assistantSettings.characters', { count: systemPrompt.length })}</span><div className="assistant-settings-actions">{businessLineId && !settings.inherited && <Button type="button" disabled={saving} onClick={resetToOrganizationDefault}><RotateCcw size={15} />{t('assistantSettings.resetToDefault')}</Button>}<Button className="primary" type="submit" disabled={saving}>{saving ? t('assistantSettings.saving') : <><Save size={15} />{t('assistantSettings.save')}</>}</Button></div></div>
      {error && <WorkspaceState kind="error" compact message={error} />}
      <p className="assistant-settings-runtime">{t(settings?.runtimeAvailable ? 'assistantSettings.runtimeReady' : 'assistantSettings.runtimeMissing')}</p>
      {transcribeAudio && <p className="assistant-settings-runtime">{t(settings.transcriptionAvailable ? 'assistantSettings.transcriptionReady' : 'assistantSettings.transcriptionMissing')}</p>}
    </form>}
    </section>
    {businessLineId ? <section id="assistant-settings-panel-profiles" role="tabpanel" aria-labelledby="assistant-settings-tab-profiles" className="assistant-settings-tab-panel assistant-profile-panel" hidden={activeSettingsTab !== 'profiles'}>
      <header><div><h3>{t('assistantSettings.profilesTitle')}</h3><p>{t('assistantSettings.profilesDescription')}</p></div><Button type="button" className="primary" onClick={() => startProfile()}><Plus size={16} />{t('assistantSettings.newProfile')}</Button></header>
      <ol className="assistant-profile-steps" aria-label={t('assistantSettings.profileSetupSteps')}>
        <li><span className="assistant-profile-step-number">1</span><div><strong>{t('assistantSettings.profileStepCreateTitle')}</strong><p>{t('assistantSettings.profileStepCreateHint')}</p></div></li>
        <li><span className="assistant-profile-step-number">2</span><div><strong>{t('assistantSettings.profileStepAssignTitle')}</strong><p>{t('assistantSettings.profileStepAssignHint')}</p></div></li>
        <li><span className="assistant-profile-step-number">3</span><div><strong>{t('assistantSettings.profileStepRunTitle')}</strong><p>{t('assistantSettings.profileStepRunHint')}</p></div></li>
      </ol>
      {!profilesLoading && profiles.length > 0 && <section className="assistant-agent-overview" aria-labelledby="assistant-agent-overview-title">
        <div className="assistant-agent-overview-heading"><div><h4 id="assistant-agent-overview-title">{t('assistantSettings.agentOverviewTitle')}</h4><p>{t('assistantSettings.agentOverviewDescription')}</p></div><span>{t('assistantSettings.agentOverviewCounts', { active: profiles.filter((profile) => profile.enabled).length, total: profiles.length })}</span></div>
        <ul>{profiles.map((profile) => {
          const assignedChannels = lineChannels.filter((channel) => profile.direction === 'inbound' ? (profile.replyContext === 'prospecting' ? channel.outboundReplyAssistantProfileId : profile.replyContext === 'campaign' ? channel.campaignReplyAssistantProfileId : channel.inboundAssistantProfileId) === profile.id : channel.outboundAssistantProfileId === profile.id)
          const schedule = profile.agentType === ASSISTANT_AGENT_TYPE.firstContact
            ? t('assistantSettings.agentOverviewOutreachSchedule', { start: profile.outreachWindowStart, end: profile.outreachWindowEnd, timeZone: profile.outreachTimeZone, limit: profile.outreachDailyFirstContactLimit })
            : profile.agentType === ASSISTANT_AGENT_TYPE.followUp ? t('assistantSettings.agentOverviewFollowUpSchedule') : t('assistantSettings.agentOverviewReplySchedule')
          const workDays = profile.agentType === ASSISTANT_AGENT_TYPE.firstContact
            ? t('assistantSettings.agentOverviewOutreachDays', { saturday: t(profile.outreachAllowSaturday ? 'assistantSettings.allowSaturday' : 'assistantSettings.blockSaturday'), sunday: t(profile.outreachAllowSunday ? 'assistantSettings.allowSunday' : 'assistantSettings.blockSunday'), holidays: t(profile.outreachRespectHolidayCalendar ? 'assistantSettings.respectHolidays' : 'assistantSettings.allowHolidays') })
            : profile.agentType === ASSISTANT_AGENT_TYPE.followUp ? t('assistantSettings.agentOverviewFollowUpUnavailable') : t('assistantSettings.agentOverviewReplyContext')
          return <li key={profile.id}>
            <div className="assistant-agent-overview-name"><strong>{profile.name}</strong><span className={`assistant-profile-status${profile.enabled ? ' is-enabled' : ''}`}>{profile.enabled ? t('assistantSettings.enabled') : t('assistantSettings.disabled')}</span><small>{t(profile.agentType === ASSISTANT_AGENT_TYPE.firstContact ? 'assistantSettings.firstContactAgent' : profile.agentType === ASSISTANT_AGENT_TYPE.followUp ? 'assistantSettings.followUpAgent' : 'assistantSettings.replyAgent')}</small></div>
            <div className="assistant-agent-overview-details"><span>{schedule}</span><span>{workDays}</span><span>{assignedChannels.length ? assignedChannels.map((channel) => `${channel.displayName} · ${channel.phoneNumber}`).join(', ') : t('assistantSettings.profileNotAssigned')}</span></div>
          </li>
        })}</ul>
      </section>}
      {profileError && <WorkspaceState kind="error" compact message={profileError} />}
      {profilesLoading && <WorkspaceState kind="loading" compact message={t('common.loading')} />}
      {!profilesLoading && !profileError && profiles.length === 0 && !profileDraft && <p className="assistant-profile-empty">{t('assistantSettings.profilesEmpty')}</p>}
      {lineChannelsLoadFailed && <WorkspaceState kind="error" compact message={t('assistantSettings.profileAssignmentsLoadFailed')} />}
      <div className="assistant-profile-list">{profiles.map((profile) => {
        const assignedChannels = lineChannels.filter((channel) => profile.direction === 'inbound' ? (profile.replyContext === 'prospecting' ? channel.outboundReplyAssistantProfileId : profile.replyContext === 'campaign' ? channel.campaignReplyAssistantProfileId : channel.inboundAssistantProfileId) === profile.id : channel.outboundAssistantProfileId === profile.id)
        return <article className="assistant-profile-card" key={profile.id}><div className="assistant-profile-card-info"><div className="assistant-profile-card-heading"><strong>{profile.name}</strong><span className={`assistant-profile-status${profile.enabled ? ' is-enabled' : ''}`}>{profile.enabled ? t('assistantSettings.enabled') : t('assistantSettings.disabled')}</span></div><span>{t(profile.agentType === ASSISTANT_AGENT_TYPE.firstContact ? 'assistantSettings.firstContactAgent' : profile.agentType === ASSISTANT_AGENT_TYPE.followUp ? 'assistantSettings.followUpAgent' : 'assistantSettings.replyAgent')}</span><div className="assistant-profile-assigned"><strong>{t('assistantSettings.profileAssignedNumbers')}</strong><div className="assistant-profile-assigned-list">{lineChannelsLoadFailed ? <span className="assistant-profile-assigned-empty">{t('assistantSettings.profileAssignmentsUnavailable')}</span> : assignedChannels.length ? assignedChannels.map((channel) => <span className="assistant-profile-assigned-number" key={channel.id}>{channel.displayName} · {channel.phoneNumber}</span>) : <span className="assistant-profile-assigned-empty">{t('assistantSettings.profileNotAssigned')}</span>}</div></div></div><div className="assistant-profile-actions"><Button type="button" onClick={() => startProfileAssignment(profile)} disabled={lineChannelsLoadFailed}><Link2 size={15} />{t(assignedChannels.length ? 'assistantSettings.assignAnotherNumber' : 'assistantSettings.assignNumber')}</Button><IconButton label={t('assistantSettings.editProfile', { name: profile.name })} onClick={() => startProfile(profile)}><Pencil size={15} /></IconButton><IconButton label={t('assistantSettings.deleteProfile', { name: profile.name })} onClick={() => setProfileToDelete(profile)}><Trash2 size={15} /></IconButton></div></article>
      })}</div>
      <Modal open={profileDraft !== null} onOpenChange={(open) => { if (!open) { setProfileDraft(null); setProfileEditingId(null) } }} title={t(profileEditingId ? 'assistantSettings.editProfileTitle' : 'assistantSettings.newProfile')} closeLabel={t('common.close')} className="assistant-profile-modal">
      {profileDraft && <form className="assistant-profile-editor" onSubmit={(event) => void saveProfile(event)}>
        <label className="assistant-profile-name"><span>{t('assistantSettings.profileName')}</span><TextField required minLength={2} maxLength={120} value={profileDraft.name} placeholder={t('assistantSettings.profileNamePlaceholder')} disabled={profilePreviewing} onChange={(event) => updateProfileDraft({ name: event.target.value })} /></label>
        <label className="assistant-profile-direction"><span>{t('assistantSettings.agentType')}</span><SelectField value={profileDraft.agentType} disabled={profilePreviewing} onChange={(event) => {
          const agentType = ASSISTANT_AGENT_TYPES.find((candidate) => candidate === event.target.value)
          if (agentType) updateProfileDraft({ agentType, direction: agentType === ASSISTANT_AGENT_TYPE.reply ? 'inbound' : 'outbound', replyContext: agentType === ASSISTANT_AGENT_TYPE.reply ? profileDraft.replyContext : 'inbound', enabled: agentType === ASSISTANT_AGENT_TYPE.followUp ? false : profileDraft.enabled })
        }}><option value={ASSISTANT_AGENT_TYPE.firstContact}>{t('assistantSettings.firstContactAgent')}</option><option value={ASSISTANT_AGENT_TYPE.followUp}>{t('assistantSettings.followUpAgent')}</option><option value={ASSISTANT_AGENT_TYPE.reply}>{t('assistantSettings.replyAgent')}</option></SelectField><small>{t(profileDraft.agentType === ASSISTANT_AGENT_TYPE.firstContact ? 'assistantSettings.firstContactAgentDescription' : profileDraft.agentType === ASSISTANT_AGENT_TYPE.followUp ? 'assistantSettings.followUpAgentDescription' : 'assistantSettings.replyAgentDescription')}</small></label>
        {profileDraft.agentType === ASSISTANT_AGENT_TYPE.reply && <label><span>{t('assistantSettings.replyContext')}</span><SelectField value={profileDraft.replyContext} disabled={profilePreviewing} onChange={(event) => updateProfileDraft({ replyContext: event.target.value as typeof profileDraft.replyContext })}><option value="inbound">{t('assistantSettings.replyInbound')}</option><option value="prospecting">{t('assistantSettings.replyProspecting')}</option><option value="campaign">{t('assistantSettings.replyCampaign')}</option></SelectField></label>}
        <label className="assistant-profile-model"><span>{t('assistantSettings.model')}</span><SelectField value={profileDraft.model} disabled={profilePreviewing} onChange={(event) => updateProfileDraft({ model: event.target.value })}>{(settings?.availableModels ?? []).map((option) => <option key={option.id} value={option.id}>{option.name} · {option.provider}</option>)}</SelectField></label>
        <label className="assistant-profile-check"><CheckboxField checked={profileDraft.enabled} disabled={profilePreviewing} onChange={(event) => updateProfileDraft({ enabled: event.target.checked })} />{t('assistantSettings.enabled')}</label>
        <label className="assistant-profile-check"><CheckboxField checked={profileDraft.transcribeAudio} disabled={profilePreviewing} onChange={(event) => updateProfileDraft({ transcribeAudio: event.target.checked })} />{t('assistantSettings.transcribeAudio')}</label>
        {(profileDraft.agentType === ASSISTANT_AGENT_TYPE.firstContact || profileDraft.agentType === ASSISTANT_AGENT_TYPE.reply) && <fieldset className="assistant-profile-outreach"><legend>{t(profileDraft.agentType === ASSISTANT_AGENT_TYPE.firstContact ? 'assistantSettings.firstContactSchedule' : 'assistantSettings.replySchedule')}</legend><p>{t(profileDraft.agentType === ASSISTANT_AGENT_TYPE.firstContact ? 'assistantSettings.firstContactScheduleHint' : 'assistantSettings.replyScheduleHint')}</p><div className="assistant-profile-outreach-fields"><label><span>{t('assistantSettings.outreachStart')}</span><TextField type="time" value={profileDraft.outreachWindowStart} disabled={profilePreviewing} onChange={(event) => updateProfileDraft({ outreachWindowStart: event.target.value })} /></label><label><span>{t('assistantSettings.outreachEnd')}</span><TextField type="time" value={profileDraft.outreachWindowEnd} disabled={profilePreviewing} onChange={(event) => updateProfileDraft({ outreachWindowEnd: event.target.value })} /></label>{profileDraft.agentType === ASSISTANT_AGENT_TYPE.firstContact && <label><span>{t('assistantSettings.outreachDailyLimit')}</span><NumericField mode="integer" min={1} value={profileDraft.outreachDailyFirstContactLimit} disabled={profilePreviewing} onValueChange={(value) => updateProfileDraft({ outreachDailyFirstContactLimit: Math.max(1, value ?? 1) })} /></label>}</div><div className="assistant-profile-outreach-flags"><label><CheckboxField checked={profileDraft.outreachAllowSaturday} disabled={profilePreviewing} onChange={(event) => updateProfileDraft({ outreachAllowSaturday: event.target.checked })} />{t('assistantSettings.allowSaturday')}</label><label><CheckboxField checked={profileDraft.outreachAllowSunday} disabled={profilePreviewing} onChange={(event) => updateProfileDraft({ outreachAllowSunday: event.target.checked })} />{t('assistantSettings.allowSunday')}</label><label><CheckboxField checked={profileDraft.outreachRespectHolidayCalendar} disabled={profilePreviewing} onChange={(event) => updateProfileDraft({ outreachRespectHolidayCalendar: event.target.checked })} />{t('assistantSettings.respectHolidays')}</label></div><label className="assistant-profile-timezone"><span>{t('assistantSettings.outreachTimeZone')}</span><TextField required value={profileDraft.outreachTimeZone} disabled={profilePreviewing} onChange={(event) => updateProfileDraft({ outreachTimeZone: event.target.value })} /><small>{t('assistantSettings.outreachTimeZoneHint')}</small></label></fieldset>}
        {profileDraft.agentType === ASSISTANT_AGENT_TYPE.firstContact && <label className="assistant-profile-prompt"><span>{t('assistantSettings.messageVariants')}</span><small>{t('assistantSettings.messageVariantsHint')}</small><TextareaField maxLength={20000} rows={5} value={profileDraft.firstContactMessageVariants.join('\n---\n')} disabled={profilePreviewing} onChange={(event) => updateProfileDraft({ firstContactMessageVariants: event.target.value.split(/\n---\n/).map((value) => value.trim()).filter(Boolean).slice(0, 20) })} /><small>{t('assistantSettings.messageVariantsCount', { count: profileDraft.firstContactMessageVariants.length })}</small></label>}
        {profileDraft.agentType === ASSISTANT_AGENT_TYPE.followUp && <p className="assistant-profile-feature-pending">{t('assistantSettings.followUpUnavailable')}</p>}
        <label className="assistant-profile-prompt"><span>{t('assistantSettings.prompt')}</span><small>{t('assistantSettings.profilePromptHint')}</small><TextareaField required={profileDraft.enabled} minLength={profileDraft.enabled ? 100 : undefined} maxLength={ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH} rows={12} value={profileDraft.systemPrompt} disabled={profilePreviewing} onChange={(event) => updateProfileDraft({ systemPrompt: event.target.value })} /><small className="assistant-profile-prompt-count">{t('assistantSettings.profilePromptCount', { count: profileDraft.systemPrompt.length })}</small></label>
        <div className="assistant-profile-preview-scenario"><Bot size={16} aria-hidden="true" /><p>{t(profileDraft.direction === 'inbound' ? 'assistantSettings.profilePreviewScenarioInbound' : 'assistantSettings.profilePreviewScenarioOutbound')}</p></div>
        {profilePreview && <section className="assistant-profile-preview" aria-live="polite"><h4><Sparkles size={15} aria-hidden="true" />{t('assistantSettings.profilePreviewResult')}</h4><p>{profilePreview}</p></section>}
        {profilePreviewError && <div className="assistant-profile-preview-error"><WorkspaceState kind="error" compact message={profilePreviewError} /></div>}
        <footer><div className="assistant-profile-preview-action"><Button type="button" disabled={profilePreviewing || profileDraft.systemPrompt.trim().length < 100} onClick={() => void previewProfile()}><Sparkles size={15} />{profilePreviewing ? t('assistantSettings.profilePreviewing') : t('assistantSettings.testProfilePrompt')}</Button><small>{t('assistantSettings.profilePreviewHint')}</small></div><Button type="submit" className="primary" disabled={profileSaving || profilePreviewing}>{profileSaving ? t('assistantSettings.saving') : <><Save size={15} />{t('assistantSettings.saveProfile')}</>}</Button></footer>
      </form>}
      </Modal>
      <Modal open={profileToAssign !== null} onOpenChange={(open) => { if (!open && !profileAssignmentSaving) { setProfileToAssign(null); setAssignmentChannelId('') } }} title={t('assistantSettings.assignNumberTitle')} closeLabel={t('common.close')} className="assistant-profile-assign-modal">
        {profileToAssign && <div className="assistant-profile-assign-form">
          <p>{t('assistantSettings.assignNumberHint', { profile: profileToAssign.name, direction: t(`assistantSettings.${profileToAssign.direction}`) })}</p>
          {compatibleAssignmentChannels.length ? <label><span>{t('assistantSettings.profileAssignmentChannel')}</span><SelectField value={assignmentChannelId} onChange={(event) => setAssignmentChannelId(event.target.value)}><option value="">{t('assistantSettings.selectProfileNumber')}</option>{compatibleAssignmentChannels.map((channel) => {
            const assignedProfileId = profileToAssign.direction === 'inbound' ? profileToAssign.replyContext === 'prospecting' ? channel.outboundReplyAssistantProfileId : profileToAssign.replyContext === 'campaign' ? channel.campaignReplyAssistantProfileId : channel.inboundAssistantProfileId : channel.outboundAssistantProfileId
            const assignedProfile = profiles.find((profile) => profile.id === assignedProfileId)
            return <option key={channel.id} value={channel.id}>{channel.displayName} · {channel.phoneNumber}{assignedProfile ? ` · ${t('assistantSettings.replacesProfile', { profile: assignedProfile.name })}` : ''}</option>
          })}</SelectField></label> : <p className="assistant-profile-assign-empty">{t('assistantSettings.noCompatibleProfileNumbers')}</p>}
          {assignmentTargetProfile && profileToAssign && assignmentTargetProfile.id !== profileToAssign.id && <p className="assistant-profile-assign-warning">{t('assistantSettings.profileWillBeReplaced', { profile: assignmentTargetProfile.name })}</p>}
          <footer><Button type="button" onClick={() => void assignProfileToChannel()} className="primary" disabled={!assignmentChannelId || profileAssignmentSaving}>{profileAssignmentSaving ? t('assistantSettings.assigningNumber') : assignmentTargetProfile ? t('assistantSettings.replaceAndAssign') : t('assistantSettings.assignNumber')}</Button></footer>
        </div>}
      </Modal>
    </section> : <section id="assistant-settings-panel-profiles" role="tabpanel" aria-labelledby="assistant-settings-tab-profiles" className="assistant-settings-tab-panel" hidden={activeSettingsTab !== 'profiles'}><WorkspaceState kind="empty" message={t('assistantSettings.profilesNeedLine')} /></section>}
    <ConfirmDialog open={profileToDelete !== null} onOpenChange={(open) => { if (!open) setProfileToDelete(null) }} title={t('common.confirmAction')} description={profileToDelete ? t('assistantSettings.deleteProfileConfirm', { name: profileToDelete.name }) : ''} confirmLabel={t('assistantSettings.deleteProfile', { name: profileToDelete?.name ?? '' })} cancelLabel={t('common.cancel')} closeLabel={t('common.close')} destructive onConfirm={deleteProfile} />
  </section>
}
