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
import { ASSISTANT_AGENT_TYPE, ASSISTANT_AGENT_TYPES, ASSISTANT_REPLY_CONTEXTS, ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH } from '../lib/agentConstants'
import type { BusinessLineDto } from '../lib/api'
import './AssistantSettingsWorkspace.css'

function isWithinLocalWindow(timeZone: string, start: string, end: string, allowedDays?: number[]) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date())
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
    const weekdays: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }
    const day = weekdays[values.weekday ?? '']
    const minute = Number(values.hour) * 60 + Number(values.minute)
    const toMinute = (value: string) => { const [hours, minutes] = value.split(':').map(Number); return hours * 60 + minutes }
    const from = toMinute(start)
    const until = toMinute(end)
    if (day === undefined) return false
    const scheduleDay = from > until && minute < until ? (day + 6) % 7 : day
    if (allowedDays && !allowedDays.includes(scheduleDay)) return false
    if (start === '00:00' && end === '23:59') return true
    return from <= until ? minute >= from && minute < until : minute >= from || minute < until
  } catch { return false }
}

function isChannelInAssistantWindow(channel: ChannelDto) {
  if (!channel.isActive) return false
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: channel.dailyLimitTimeZone, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date())
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
    const weekdays: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }
    const date = `${values.year}-${values.month}-${values.day}`
    const minute = Number(values.hour) * 60 + Number(values.minute)
    const exception = channel.scheduleExceptions.find((item) => item.localDate === date)
    if (exception?.endDayOffset == null && exception) {
      if (!exception.assistantEnabled) return false
      if (exception.startTime === null && exception.endTime === null) return true
      if (exception.startTime === null || exception.endTime === null) return false
      return minute >= toMinutes(exception.startTime) && minute < toMinutes(exception.endTime)
    }
    if (exception && !exception.assistantEnabled) return false
    if (exception?.endDayOffset !== null && exception?.endDayOffset !== undefined && exception.startTime === null && exception.endTime === null) return true
    if (channel.scheduleExceptions.some((item) => {
      if (!item.assistantEnabled || item.endDayOffset == null || item.startTime === null || item.endTime === null) return false
      const elapsedDays = (Date.parse(`${date}T00:00:00.000Z`) - Date.parse(`${item.localDate}T00:00:00.000Z`)) / 86_400_000
      return elapsedDays >= 0 && elapsedDays <= item.endDayOffset && elapsedDays * 1440 + minute >= toMinutes(item.startTime) && elapsedDays * 1440 + minute < item.endDayOffset * 1440 + toMinutes(item.endTime)
    })) return true
    if (exception) return false
    if (channel.assistantScheduleMode === 'always') return true
    if (channel.assistantScheduleMode === 'disabled') return false
    const day = weekdays[values.weekday ?? '']
    if (day === undefined) return false
    const scheduled = channel.businessHours.length === 0 || channel.businessHours.some((entry) => {
      const start = toMinutes(entry.startTime)
      const end = toMinutes(entry.endTime)
      if (entry.dayOfWeek === day) return start < end ? minute >= start && minute < end : minute >= start
      return entry.dayOfWeek === (day + 6) % 7 && start > end && minute < end
    })
    return channel.assistantScheduleMode === 'business_hours' ? scheduled : !scheduled
  } catch { return false }
}

function toMinutes(value: string) {
  const [hours, minutes] = value.split(':').map(Number)
  return hours * 60 + minutes
}

export function AssistantSettingsWorkspace() {
  const { t, i18n } = useTranslation()
  const [searchParams, setSearchParams] = useSearchParams()
  const [settings, setSettings] = useState<AssistantSettingsDto | null>(null)
  const [businessLines, setBusinessLines] = useState<BusinessLineDto[]>([])
  const [businessLinesLoading, setBusinessLinesLoading] = useState(true)
  const [businessLinesLoadFailed, setBusinessLinesLoadFailed] = useState(false)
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
  const [profileEditorTab, setProfileEditorTab] = useState<'profile' | 'schedule' | 'instructions' | 'playbook'>('profile')
  const [profileEditingId, setProfileEditingId] = useState<string | null>(null)
  const [profileSaving, setProfileSaving] = useState(false)
  const [profilePreviewing, setProfilePreviewing] = useState(false)
  const [profilePreview, setProfilePreview] = useState('')
  const [profilePreviewError, setProfilePreviewError] = useState('')
  const [profileError, setProfileError] = useState('')
  const [profileToDelete, setProfileToDelete] = useState<AssistantProfileDto | null>(null)
  const [profileChannelToUnassign, setProfileChannelToUnassign] = useState<{ profile: AssistantProfileDto; channel: ChannelDto } | null>(null)
  const [profileToAssign, setProfileToAssign] = useState<AssistantProfileDto | null>(null)
  const [assignmentChannelId, setAssignmentChannelId] = useState('')
  const [profileAssignmentSaving, setProfileAssignmentSaving] = useState(false)
  const [profilesLoading, setProfilesLoading] = useState(false)
  const [activeSettingsTab, setActiveSettingsTab] = useState<'general' | 'profiles'>('profiles')
  const [profileLineFilter, setProfileLineFilter] = useState('')
  const [profileTypeFilter, setProfileTypeFilter] = useState('')
  const [profileEnabledFilter, setProfileEnabledFilter] = useState('')

  useEffect(() => {
    const selectedBusinessLineId = searchParams.get('businessLineId')
    setBusinessLineId(selectedBusinessLineId)
  }, [searchParams])

  useEffect(() => {
    let active = true
    api.businessLines.list().then((result) => { if (active) setBusinessLines(result.data) }).catch(() => { if (active) setBusinessLinesLoadFailed(true) }).finally(() => { if (active) setBusinessLinesLoading(false) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    let active = true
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
    setProfileError(businessLinesLoadFailed ? t('assistantSettings.profilesLoadFailed') : '')
    if (!businessLines.length) {
      if (!businessLinesLoading) setProfilesLoading(false)
      return () => { active = false }
    }
    setProfilesLoading(true)
    Promise.all(businessLines.map(async (line) => {
      const [profileResult, channelResult] = await Promise.allSettled([api.agents.listAssistantProfiles(line.id), api.channels.list(line.id)] as const)
      return { profileResult, channelResult }
    })).then((results) => {
        if (!active) return
        setProfiles(results.flatMap(({ profileResult }) => profileResult.status === 'fulfilled' ? profileResult.value : []))
        setLineChannels(results.flatMap(({ channelResult }) => channelResult.status === 'fulfilled' ? channelResult.value : []))
        if (results.some(({ profileResult }) => profileResult.status === 'rejected')) setProfileError(t('assistantSettings.profilesLoadFailed'))
        if (results.some(({ channelResult }) => channelResult.status === 'rejected')) setLineChannelsLoadFailed(true)
      })
      .finally(() => { if (active) setProfilesLoading(false) })
    return () => { active = false }
  }, [businessLines, businessLinesLoadFailed, businessLinesLoading, t])

  const startProfile = (profile?: AssistantProfileDto, targetBusinessLineId?: string) => {
    setProfileEditorTab('profile')
    setProfileEditingId(profile?.id ?? null)
    setProfileDraft(profile ? { businessLineId: profile.businessLineId, direction: profile.direction, agentType: profile.agentType, replyContext: profile.replyContext, outreachMode: 'random', name: profile.name, enabled: profile.enabled, model: profile.model, transcribeAudio: profile.transcribeAudio, systemPrompt: profile.systemPrompt, outreachWindowStart: profile.outreachWindowStart, outreachWindowEnd: profile.outreachWindowEnd, outreachTimeZone: profile.outreachTimeZone, outreachDailyFirstContactLimit: profile.outreachDailyFirstContactLimit, outreachAllowSaturday: profile.outreachAllowSaturday, outreachAllowSunday: profile.outreachAllowSunday, outreachRespectHolidayCalendar: profile.outreachRespectHolidayCalendar, firstContactMessageVariants: profile.firstContactMessageVariants, objectionPlaybook: profile.objectionPlaybook } : { businessLineId: targetBusinessLineId ?? businessLines.find((line) => line.id === businessLineId && line.status === 'active')?.id ?? businessLines.find((line) => line.status === 'active')?.id ?? '', direction: 'inbound', agentType: ASSISTANT_AGENT_TYPE.reply, replyContext: 'inbound', outreachMode: 'random', name: '', enabled: false, model: settings?.model ?? 'claude-haiku-5-5', transcribeAudio: false, systemPrompt: '', outreachWindowStart: '09:00', outreachWindowEnd: '17:00', outreachTimeZone: 'America/Sao_Paulo', outreachDailyFirstContactLimit: 60, outreachAllowSaturday: false, outreachAllowSunday: false, outreachRespectHolidayCalendar: true, firstContactMessageVariants: [], objectionPlaybook: [] })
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
    if (!profileDraft || profileDraft.systemPrompt.trim().length < 100 || profileDraft.systemPrompt.length > ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH || profilePreviewing) return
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
    if (!profileDraft?.businessLineId) { setProfileError(t('assistantSettings.profilesNeedLine')); return }
    if (profileDraft.agentType !== ASSISTANT_AGENT_TYPE.firstContact && profileDraft.systemPrompt.length > ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH) { setProfileError(t('assistantSettings.profilePromptTooLong', { count: profileDraft.systemPrompt.length - ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH })); return }
    setProfileSaving(true)
    setProfileError('')
    try {
      const result = profileEditingId
        ? await api.agents.updateAssistantProfile(profileEditingId, { ...profileDraft, systemPrompt: profileDraft.agentType === ASSISTANT_AGENT_TYPE.firstContact ? '' : profileDraft.systemPrompt })
        : await api.agents.createAssistantProfile({ ...profileDraft, systemPrompt: profileDraft.agentType === ASSISTANT_AGENT_TYPE.firstContact ? '' : profileDraft.systemPrompt })
      setProfiles((current) => [...current.filter((profile) => profile.id !== result.id), result].sort((left, right) => left.direction.localeCompare(right.direction) || left.name.localeCompare(right.name)))
      setProfileDraft(null)
      setProfileEditingId(null)
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t('assistantSettings.profileSaved'))
    } catch (requestError) {
      const errorMessage = requestError instanceof ApiError && requestError.code === 'ASSISTANT_PROFILE_CONTEXT_IN_USE' ? t('assistantSettings.profileContextInUse') : requestError instanceof ApiError && requestError.code === 'ASSISTANT_RUNTIME_NOT_CONFIGURED' ? t('assistantSettings.runtimeMissing') : requestError instanceof ApiError && requestError.code === 'ASSISTANT_TRANSCRIPTION_NOT_CONFIGURED' ? t('assistantSettings.transcriptionMissing') : requestError instanceof ApiError && requestError.code === 'ASSISTANT_PROMPT_CONTEXT_LIMIT' ? t('assistantSettings.promptContextLimit') : requestError instanceof ApiError && requestError.code === 'ASSISTANT_PROMPT_VALIDATION_UNAVAILABLE' ? t('assistantSettings.promptValidationUnavailable') : requestError instanceof ApiError && requestError.status === 409 ? t('assistantSettings.profileNameConflict') : profileDraft.enabled && profileDraft.agentType !== ASSISTANT_AGENT_TYPE.firstContact && profileDraft.systemPrompt.trim().length < 100 ? t('assistantSettings.promptRequired') : t('assistantSettings.profileSaveFailed')
      setProfileError(errorMessage)
      notifySystemAlert(SYSTEM_ALERT_KIND.error, errorMessage)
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

  const unassignProfileFromChannel = async () => {
    const target = profileChannelToUnassign
    if (!target) return
    const { channel } = target
    const update = {
      ...(channel.inboundAssistantProfileId === target.profile.id ? { inboundAssistantProfileId: null } : {}),
      ...(channel.campaignReplyAssistantProfileId === target.profile.id ? { campaignReplyAssistantProfileId: null } : {}),
      ...(channel.outboundReplyAssistantProfileId === target.profile.id ? { outboundReplyAssistantProfileId: null } : {}),
      ...(channel.outboundAssistantProfileId === target.profile.id ? { outboundAssistantProfileId: null } : {}),
    }
    try {
      const updatedChannel = await api.channels.update(channel.id, update)
      setLineChannels((current) => current.map((item) => item.id === updatedChannel.id ? updatedChannel : item))
      setProfileChannelToUnassign(null)
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t('assistantSettings.profileUnassigned'))
    } catch {
      notifySystemAlert(SYSTEM_ALERT_KIND.error, t('assistantSettings.profileUnassignFailed'))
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
      notifySystemAlert(SYSTEM_ALERT_KIND.error, t('assistantSettings.profileAssignmentFailed'))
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
      notifySystemAlert(SYSTEM_ALERT_KIND.error, requestError instanceof ApiError && requestError.code === 'ASSISTANT_PROMPT_CONTEXT_LIMIT' ? t('assistantSettings.promptContextLimit') : requestError instanceof ApiError && requestError.code === 'ASSISTANT_PROMPT_VALIDATION_UNAVAILABLE' ? t('assistantSettings.promptValidationUnavailable') : enabled && systemPrompt.trim().length < 100 ? t('assistantSettings.promptRequired') : requestError instanceof ApiError && requestError.code === 'ASSISTANT_TRANSCRIPTION_NOT_CONFIGURED' ? t('assistantSettings.transcriptionMissing') : requestError instanceof ApiError && requestError.code === 'ASSISTANT_RUNTIME_NOT_CONFIGURED' ? t('assistantSettings.runtimeMissing') : t('assistantSettings.saveFailed'))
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
  const compatibleAssignmentChannels = profileToAssign ? lineChannels.filter((channel) => channel.businessLineId === profileToAssign.businessLineId && (() => {
    const supportsDirection = profileToAssign.replyContext === 'inbox_sales' || (profileToAssign.direction === 'outbound' || profileToAssign.replyContext !== 'inbound' ? channel.operationMode !== 'inbound' : channel.operationMode !== 'outbound')
    const assignedProfileId = profileToAssign.direction === 'inbound' ? profileToAssign.replyContext === 'prospecting' ? channel.outboundReplyAssistantProfileId : profileToAssign.replyContext === 'campaign' ? channel.campaignReplyAssistantProfileId : channel.inboundAssistantProfileId : channel.outboundAssistantProfileId
    return supportsDirection && assignedProfileId !== profileToAssign.id
  })()) : []
  const visibleProfiles = profiles.filter((profile) => (!profileLineFilter || profile.businessLineId === profileLineFilter)
    && (!profileTypeFilter || profile.agentType === profileTypeFilter)
    && (profileEnabledFilter === '' || profile.enabled === (profileEnabledFilter === 'enabled')))
  const profilePromptLength = profileDraft?.systemPrompt.length ?? 0
  const profilePromptOverLimit = profilePromptLength > ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH
  const formatPromptCount = (count: number) => new Intl.NumberFormat(i18n.language).format(count)
  const profileEditorTabs: Array<'profile' | 'schedule' | 'instructions' | 'playbook'> = ['profile', 'schedule', 'instructions']
  if (profileDraft?.agentType === ASSISTANT_AGENT_TYPE.reply) profileEditorTabs.push('playbook')

  return <section className="assistant-settings-page">
    <header className="assistant-settings-heading"><div><p className="eyebrow">{t('assistantSettings.eyebrow')}</p><h2>{t('assistantSettings.title')}</h2><p className="muted">{t('assistantSettings.description')}</p></div></header>
    <Tabs className="assistant-settings-tabs" role="tablist" aria-label={t('assistantSettings.tabsLabel')} onKeyDown={handleTabListKeyDown}>
      <Button type="button" role="tab" id="assistant-settings-tab-profiles" aria-selected={activeSettingsTab === 'profiles'} aria-controls="assistant-settings-panel-profiles" tabIndex={activeSettingsTab === 'profiles' ? 0 : -1} className={activeSettingsTab === 'profiles' ? 'is-active' : ''} onClick={() => setActiveSettingsTab('profiles')}>{t('assistantSettings.profilesTab')}</Button>
      <Button type="button" role="tab" id="assistant-settings-tab-general" aria-selected={activeSettingsTab === 'general'} aria-controls="assistant-settings-panel-general" tabIndex={activeSettingsTab === 'general' ? 0 : -1} className={activeSettingsTab === 'general' ? 'is-active' : ''} onClick={() => setActiveSettingsTab('general')}>{t('assistantSettings.generalTab')}</Button>
    </Tabs>
    <section id="assistant-settings-panel-general" role="tabpanel" aria-labelledby="assistant-settings-tab-general" className="assistant-settings-tab-panel" hidden={activeSettingsTab !== 'general'}>
    {!loading && settings && <label className="assistant-settings-scope"><span><strong>{t('assistantSettings.scope')}</strong><SelectField value={businessLineId ?? ''} onChange={(event) => { const nextLineId = event.target.value; setBusinessLineId(nextLineId || null); setSearchParams((current) => { const next = new URLSearchParams(current); if (nextLineId) next.set('businessLineId', nextLineId); else next.delete('businessLineId'); return next }) }}><option value="">{t('assistantSettings.organizationDefault')}</option>{businessLines.map((line) => <option key={line.id} value={line.id}>{line.name}</option>)}</SelectField><small>{settings.inherited ? t('assistantSettings.inherited') : t('assistantSettings.scopeHint')}</small></span></label>}
    {loading ? <div className="assistant-settings-panel ast-sk-panel" aria-hidden="true">
      <div className="assistant-settings-model ast-sk-model"><span className="skeleton ast-sk-icon" /><span><span className="skeleton ast-sk-label" /><span className="skeleton ast-sk-select" /></span></div>
      {Array.from({ length: 2 }, (_, i) => <div key={i} className="assistant-settings-toggle ast-sk-toggle"><span className="skeleton ast-sk-checkbox" /><span><span className="skeleton ast-sk-label" style={{ width: `${[65, 80][i]}%` }} /><span className="skeleton ast-sk-desc" style={{ width: `${[82, 72][i]}%` }} /></span></div>)}
      <div><span className="skeleton ast-sk-label" /><span className="skeleton ast-sk-textarea" /></div>
    </div> : !settings ? <WorkspaceState kind="error" message={error || t('assistantSettings.loadFailed')} /> : <form className="assistant-settings-panel" onSubmit={save}>
      <label className="assistant-settings-model"><Bot size={20} /><span><strong>{t('assistantSettings.model')}</strong><SelectField value={model} onChange={(event) => setModel(event.target.value)}>{settings.availableModels.map((option) => <option key={option.id} value={option.id}>{option.name} · {option.provider}</option>)}</SelectField><small>{t('assistantSettings.modelHint')}</small></span></label>
      <label className="assistant-settings-toggle"><CheckboxField checked={enabled} onChange={(event) => setEnabled(event.target.checked)} /><span><strong>{t('assistantSettings.enabled')}</strong><small>{t('assistantSettings.enabledHint')}</small></span></label>
      <label className="assistant-settings-toggle"><CheckboxField checked={transcribeAudio} onChange={(event) => setTranscribeAudio(event.target.checked)} /><span><strong>{t('assistantSettings.transcribeAudio')}</strong><small>{t('assistantSettings.transcribeAudioHint')}</small></span></label>
      <label className="assistant-settings-prompt"><span><strong>{t('assistantSettings.prompt')}</strong><small>{t('assistantSettings.promptHint')}</small></span><TextareaField value={systemPrompt} onChange={(event) => setSystemPrompt(event.target.value)} maxLength={ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH} rows={16} /></label>
      <div className="assistant-settings-footer"><span>{t('assistantSettings.characters', { count: systemPrompt.length })}</span><div className="assistant-settings-actions">{businessLineId && !settings.inherited && <Button type="button" disabled={saving} onClick={resetToOrganizationDefault}><RotateCcw size={15} />{t('assistantSettings.resetToDefault')}</Button>}<Button variant="primary" type="submit" disabled={saving}>{saving ? t('assistantSettings.saving') : <><Save size={15} />{t('assistantSettings.save')}</>}</Button></div></div>
      {error && <WorkspaceState kind="error" compact message={error} />}
      <p className="assistant-settings-runtime">{t(settings?.runtimeAvailable ? 'assistantSettings.runtimeReady' : 'assistantSettings.runtimeMissing')}</p>
      {transcribeAudio && <p className="assistant-settings-runtime">{t(settings.transcriptionAvailable ? 'assistantSettings.transcriptionReady' : 'assistantSettings.transcriptionMissing')}</p>}
    </form>}
    </section>
    <section id="assistant-settings-panel-profiles" role="tabpanel" aria-labelledby="assistant-settings-tab-profiles" className="assistant-settings-tab-panel assistant-profile-panel" hidden={activeSettingsTab !== 'profiles'}>
      <header><div><h3>{t('assistantSettings.agentOverviewTitle')}</h3><p>{t('assistantSettings.agentOverviewDescription')}</p></div><div className="assistant-profile-header-actions">{!profilesLoading && !businessLinesLoading && <span className="assistant-agent-count">{t('assistantSettings.agentOverviewCounts', { active: profiles.filter((profile) => profile.enabled).length, total: profiles.length })}</span>}<Button type="button" variant="primary" onClick={() => startProfile()} disabled={!businessLines.some((line) => line.status === 'active')}><Plus size={16} />{t('assistantSettings.newProfile')}</Button></div></header>
      {profileError && <WorkspaceState kind="error" compact message={profileError} />}
      {(profilesLoading || businessLinesLoading) && <div className="assistant-profile-list ast-sk-profile-list" aria-hidden="true">{Array.from({ length: 3 }, (_, i) => <div key={i} className="assistant-profile-card"><div className="assistant-profile-card-info"><div className="assistant-profile-card-heading"><span className="skeleton ast-sk-profile-name" style={{ width: `${[65, 80, 55][i]}%` }} /><span className="skeleton ast-sk-profile-status" /></div><span className="skeleton ast-sk-profile-sub" style={{ width: `${[80, 68, 85][i]}%` }} /></div></div>)}</div>}
      {!profilesLoading && !businessLinesLoading && !profileError && profiles.length === 0 && !profileDraft && <p className="assistant-profile-empty">{t('assistantSettings.profilesEmpty')}</p>}
      {lineChannelsLoadFailed && <WorkspaceState kind="error" compact message={t('assistantSettings.profileAssignmentsLoadFailed')} />}
      {!profilesLoading && !businessLinesLoading && profiles.length > 0 && <div className="assistant-profile-filters">
        <label><span>{t('assistantSettings.filterBusinessLine')}</span><SelectField value={profileLineFilter} onChange={(event) => setProfileLineFilter(event.target.value)}><option value="">{t('assistantSettings.filterAllLines')}</option>{businessLines.map((line) => <option key={line.id} value={line.id}>{line.name}</option>)}</SelectField></label>
        <label><span>{t('assistantSettings.filterAgentType')}</span><SelectField value={profileTypeFilter} onChange={(event) => setProfileTypeFilter(event.target.value)}><option value="">{t('assistantSettings.filterAllTypes')}</option>{ASSISTANT_AGENT_TYPES.map((type) => <option key={type} value={type}>{t(type === ASSISTANT_AGENT_TYPE.firstContact ? 'assistantSettings.firstContactAgent' : 'assistantSettings.replyAgent')}</option>)}</SelectField></label>
        <label><span>{t('assistantSettings.filterStatus')}</span><SelectField value={profileEnabledFilter} onChange={(event) => setProfileEnabledFilter(event.target.value)}><option value="">{t('assistantSettings.filterAllStatuses')}</option><option value="enabled">{t('assistantSettings.enabled')}</option><option value="disabled">{t('assistantSettings.disabled')}</option></SelectField></label>
      </div>}
      {!profilesLoading && !businessLinesLoading && profiles.length > 0 && visibleProfiles.length === 0 && <p className="assistant-profile-empty">{t('assistantSettings.noAgentsMatchFilters')}</p>}
      {!profilesLoading && !businessLinesLoading && <div className="assistant-profile-groups">{businessLines.filter((line) => !profileLineFilter || line.id === profileLineFilter).map((line) => {
        const lineProfiles = visibleProfiles.filter((profile) => profile.businessLineId === line.id)
        if (!lineProfiles.length) return null
        return <section className="assistant-profile-group" key={line.id} aria-labelledby={`assistant-line-${line.id}`}><header><div><h4 id={`assistant-line-${line.id}`}>{line.name}</h4><span>{t('assistantSettings.agentOverviewProfiles', { count: lineProfiles.length })}</span></div></header><div className="assistant-profile-list">{lineProfiles.map((profile) => {
          const assignedChannels = lineChannels.filter((channel) => channel.businessLineId === line.id && [channel.inboundAssistantProfileId, channel.campaignReplyAssistantProfileId, channel.outboundReplyAssistantProfileId, channel.outboundAssistantProfileId].includes(profile.id))
          const inboxSalesAgent = profile.agentType === ASSISTANT_AGENT_TYPE.reply && profile.replyContext === 'inbox_sales'
          const inSchedule = inboxSalesAgent || profile.agentType === ASSISTANT_AGENT_TYPE.firstContact
            ? isWithinLocalWindow(profile.outreachTimeZone, profile.outreachWindowStart, profile.outreachWindowEnd, [1, 2, 3, 4, 5, ...(profile.outreachAllowSaturday ? [6] : []), ...(profile.outreachAllowSunday ? [0] : [])])
            : profile.agentType === ASSISTANT_AGENT_TYPE.reply && assignedChannels.some(isChannelInAssistantWindow)
          const scheduleStatus = inboxSalesAgent ? t('assistantSettings.replyInboxSalesSchedule') : !assignedChannels.length ? t('assistantSettings.agentOverviewUnassigned') : inSchedule ? t('assistantSettings.agentWindowOpen') : t('assistantSettings.agentWindowClosed')
          const schedule = inboxSalesAgent ? t('assistantSettings.replyInboxSalesHint') : profile.agentType === ASSISTANT_AGENT_TYPE.firstContact ? t('assistantSettings.agentOverviewOutreachSchedule', { start: profile.outreachWindowStart, end: profile.outreachWindowEnd, timeZone: profile.outreachTimeZone, limit: profile.outreachDailyFirstContactLimit }) : t('assistantSettings.agentOverviewReplySchedule')
          return <article className="assistant-profile-card" key={profile.id}>
            <div className="assistant-profile-card-info">
              <div className="assistant-profile-card-heading"><strong>{profile.name}</strong><span className={`assistant-profile-status${profile.enabled ? ' is-enabled' : ''}`}>{profile.enabled ? t('assistantSettings.enabled') : t('assistantSettings.disabled')}</span>{profile.enabled && <span className={`assistant-profile-window${inSchedule ? ' is-open' : ''}`}>{scheduleStatus}</span>}</div>
              <span>{t(inboxSalesAgent ? 'assistantSettings.replyInboxSales' : profile.agentType === ASSISTANT_AGENT_TYPE.firstContact ? 'assistantSettings.firstContactAgent' : 'assistantSettings.replyAgent')} · {schedule}</span>
              <div className="assistant-profile-assigned"><strong>{t('assistantSettings.profileAssignedNumbers')}</strong><div className="assistant-profile-assigned-list">{inboxSalesAgent ? <span className="assistant-profile-assigned-empty">{t('assistantSettings.profileDedicatedToLine')}</span> : lineChannelsLoadFailed ? <span className="assistant-profile-assigned-empty">{t('assistantSettings.profileAssignmentsUnavailable')}</span> : assignedChannels.length ? assignedChannels.map((channel) => <span className="assistant-profile-assigned-number" key={channel.id}>{channel.displayName} · {channel.phoneNumber}<span className={`assistant-channel-health${channel.isActive && channel.isConfigured && channel.connectionStatus === 'connected' ? ' is-connected' : ''}`}>{t(channel.isActive && channel.isConfigured && channel.connectionStatus === 'connected' ? 'assistantSettings.channelConnected' : channel.connectionStatus === 'connecting' ? 'assistantSettings.channelConnecting' : channel.connectionStatus === 'disconnected' ? 'assistantSettings.channelDisconnected' : 'assistantSettings.channelUnknown')}</span><Button type="button" onClick={() => setProfileChannelToUnassign({ profile, channel })}>{t('assistantSettings.unassignNumber')}</Button></span>) : <span className="assistant-profile-assigned-empty">{t('assistantSettings.profileNotAssigned')}</span>}</div></div>
            </div>
            <div className="assistant-profile-actions">{!inboxSalesAgent && <Button type="button" onClick={() => startProfileAssignment(profile)} disabled={lineChannelsLoadFailed}><Link2 size={15} />{t(assignedChannels.length ? 'assistantSettings.assignAnotherNumber' : 'assistantSettings.assignNumber')}</Button>}<Button type="button" onClick={() => startProfile(profile)}><Pencil size={15} />{t('assistantSettings.editProfileShort')}</Button><IconButton label={t('assistantSettings.deleteProfile', { name: profile.name })} onClick={() => setProfileToDelete(profile)}><Trash2 size={15} /></IconButton></div>
          </article>
        })}</div></section>
      })}</div>}
      <Modal open={profileDraft !== null} onOpenChange={(open) => { if (!open) { setProfileDraft(null); setProfileEditingId(null) } }} title={t(profileEditingId ? 'assistantSettings.editProfileTitle' : 'assistantSettings.newProfile')} closeLabel={t('common.close')} className="assistant-profile-modal">
      {profileDraft && <form className="assistant-profile-editor" onSubmit={(event) => void saveProfile(event)}>
        <Tabs className="assistant-profile-editor-tabs" aria-label={t('assistantSettings.profileEditorSections')} onKeyDown={handleTabListKeyDown}>
          {profileEditorTabs.map((tab) => <Button key={tab} type="button" id={`assistant-profile-tab-${tab}`} role="tab" aria-controls={`assistant-profile-panel-${tab}`} aria-selected={profileEditorTab === tab} tabIndex={profileEditorTab === tab ? 0 : -1} className={profileEditorTab === tab ? 'is-active' : ''} onClick={() => setProfileEditorTab(tab)}>{t(`assistantSettings.profileEditorTab${tab === 'profile' ? 'Profile' : tab === 'schedule' ? 'Schedule' : tab === 'instructions' ? profileDraft.agentType === ASSISTANT_AGENT_TYPE.firstContact ? 'Opening' : 'Instructions' : 'Playbook'}`)}</Button>)}
        </Tabs>
        <section id="assistant-profile-panel-profile" role="tabpanel" aria-labelledby="assistant-profile-tab-profile" tabIndex={0} hidden={profileEditorTab !== 'profile'} className="assistant-profile-editor-panel">
        <div className="assistant-profile-identity-grid">
        <label className="assistant-profile-line"><span>{t('assistantSettings.businessLine')}</span><SelectField value={profileDraft.businessLineId} disabled={Boolean(profileEditingId) || profilePreviewing} onChange={(event) => updateProfileDraft({ businessLineId: event.target.value })}>{businessLines.filter((line) => line.status === 'active').map((line) => <option key={line.id} value={line.id}>{line.name}</option>)}</SelectField></label>
        <label className="assistant-profile-name"><span>{t('assistantSettings.profileName')}</span><TextField required minLength={2} maxLength={120} value={profileDraft.name} placeholder={t('assistantSettings.profileNamePlaceholder')} disabled={profilePreviewing} onChange={(event) => updateProfileDraft({ name: event.target.value })} /></label>
        <label className="assistant-profile-direction"><span>{t('assistantSettings.agentType')}</span><SelectField value={profileDraft.agentType === ASSISTANT_AGENT_TYPE.followUp ? ASSISTANT_AGENT_TYPE.reply : profileDraft.agentType} disabled={profilePreviewing} onChange={(event) => {
          const agentType = ASSISTANT_AGENT_TYPES.find((candidate) => candidate === event.target.value)
          if (agentType) { setProfileEditorTab('profile'); updateProfileDraft({ agentType, direction: agentType === ASSISTANT_AGENT_TYPE.reply ? 'inbound' : 'outbound', replyContext: agentType === ASSISTANT_AGENT_TYPE.reply ? profileDraft.replyContext : 'inbound', systemPrompt: agentType === ASSISTANT_AGENT_TYPE.firstContact ? '' : profileDraft.systemPrompt }) }
        }}><option value={ASSISTANT_AGENT_TYPE.firstContact}>{t('assistantSettings.firstContactAgent')}</option><option value={ASSISTANT_AGENT_TYPE.reply}>{t('assistantSettings.replyAgent')}</option></SelectField><small>{t(profileDraft.agentType === ASSISTANT_AGENT_TYPE.firstContact ? 'assistantSettings.firstContactAgentDescription' : 'assistantSettings.replyAgentDescription')}</small></label>
        {profileDraft.agentType === ASSISTANT_AGENT_TYPE.reply && <label className="assistant-profile-context"><span>{t('assistantSettings.replyContext')}</span><SelectField value={profileDraft.replyContext} disabled={profilePreviewing} onChange={(event) => updateProfileDraft({ replyContext: event.target.value as typeof profileDraft.replyContext })}>{ASSISTANT_REPLY_CONTEXTS.map((context) => <option key={context} value={context}>{t(`assistantSettings.reply${context === 'inbound' ? 'Inbound' : context === 'prospecting' ? 'Prospecting' : context === 'campaign' ? 'Campaign' : 'InboxSales'}`)}</option>)}</SelectField>{profileDraft.replyContext === 'inbox_sales' && <small>{t('assistantSettings.replyInboxSalesHint')}</small>}</label>}
        <div className="assistant-profile-options assistant-profile-agent-options">
          <label className="assistant-profile-model"><span>{t('assistantSettings.model')}</span><SelectField value={profileDraft.model} disabled={profilePreviewing} onChange={(event) => updateProfileDraft({ model: event.target.value })}>{(settings?.availableModels ?? []).map((option) => <option key={option.id} value={option.id}>{option.name} · {option.provider}</option>)}</SelectField></label>
          <label className="assistant-profile-check assistant-profile-enabled"><CheckboxField checked={profileDraft.enabled} disabled={profilePreviewing} onChange={(event) => updateProfileDraft({ enabled: event.target.checked })} />{t('assistantSettings.enabled')}</label>
          <label className="assistant-profile-check assistant-profile-transcribe"><CheckboxField checked={profileDraft.transcribeAudio} disabled={profilePreviewing} onChange={(event) => updateProfileDraft({ transcribeAudio: event.target.checked })} />{t('assistantSettings.transcribeAudio')}</label>
        </div>
        </div>
        </section>
        <section id="assistant-profile-panel-schedule" role="tabpanel" aria-labelledby="assistant-profile-tab-schedule" tabIndex={0} hidden={profileEditorTab !== 'schedule'} className="assistant-profile-editor-panel">
        {(profileDraft.agentType === ASSISTANT_AGENT_TYPE.firstContact || profileDraft.agentType === ASSISTANT_AGENT_TYPE.reply) && <fieldset className="assistant-profile-outreach"><legend>{t(profileDraft.agentType === ASSISTANT_AGENT_TYPE.firstContact ? 'assistantSettings.firstContactSchedule' : 'assistantSettings.replySchedule')}</legend><p>{t(profileDraft.agentType === ASSISTANT_AGENT_TYPE.firstContact ? 'assistantSettings.firstContactScheduleHint' : 'assistantSettings.replyScheduleHint')}</p><div className="assistant-profile-outreach-fields"><label><span>{t('assistantSettings.outreachStart')}</span><TextField type="time" value={profileDraft.outreachWindowStart} disabled={profilePreviewing} onChange={(event) => updateProfileDraft({ outreachWindowStart: event.target.value })} /></label><label><span>{t('assistantSettings.outreachEnd')}</span><TextField type="time" value={profileDraft.outreachWindowEnd} disabled={profilePreviewing} onChange={(event) => updateProfileDraft({ outreachWindowEnd: event.target.value })} /></label>{profileDraft.agentType === ASSISTANT_AGENT_TYPE.firstContact && <label><span>{t('assistantSettings.outreachDailyLimit')}</span><NumericField mode="integer" min={1} max={2147483647} value={profileDraft.outreachDailyFirstContactLimit} disabled={profilePreviewing} onValueChange={(value) => updateProfileDraft({ outreachDailyFirstContactLimit: Math.max(1, value ?? 1) })} /></label>}</div><div className="assistant-profile-outreach-flags"><label><CheckboxField checked={profileDraft.outreachAllowSaturday} disabled={profilePreviewing} onChange={(event) => updateProfileDraft({ outreachAllowSaturday: event.target.checked })} />{t('assistantSettings.allowSaturday')}</label><label><CheckboxField checked={profileDraft.outreachAllowSunday} disabled={profilePreviewing} onChange={(event) => updateProfileDraft({ outreachAllowSunday: event.target.checked })} />{t('assistantSettings.allowSunday')}</label><label><CheckboxField checked={profileDraft.outreachRespectHolidayCalendar} disabled={profilePreviewing} onChange={(event) => updateProfileDraft({ outreachRespectHolidayCalendar: event.target.checked })} />{t('assistantSettings.respectHolidays')}</label></div></fieldset>}
        </section>
        <section id="assistant-profile-panel-instructions" role="tabpanel" aria-labelledby="assistant-profile-tab-instructions" tabIndex={0} hidden={profileEditorTab !== 'instructions'} className="assistant-profile-editor-panel">
        {profileDraft.agentType === ASSISTANT_AGENT_TYPE.firstContact && <label className="assistant-profile-prompt"><span>{t('assistantSettings.messageVariants')}</span><small>{t('assistantSettings.messageVariantsHint')}</small><TextareaField maxLength={20000} rows={3} value={profileDraft.firstContactMessageVariants.join('\n---\n')} disabled={profilePreviewing} onChange={(event) => updateProfileDraft({ firstContactMessageVariants: event.target.value.split(/\n---\n/).map((value) => value.trim()).filter(Boolean).slice(0, 2) })} /><small>{t('assistantSettings.messageVariantsCount', { count: profileDraft.firstContactMessageVariants.length })}</small></label>}
        {profileDraft.agentType === ASSISTANT_AGENT_TYPE.firstContact ? <p className="assistant-profile-feature-pending">{t('assistantSettings.firstContactTemplateOnly')}</p> : <>
          <label className="assistant-profile-prompt"><span>{t('assistantSettings.prompt')}</span><small>{t('assistantSettings.profilePromptHint')}</small><TextareaField required={profileDraft.enabled} minLength={profileDraft.enabled ? 100 : undefined} maxLength={ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH} rows={6} value={profileDraft.systemPrompt} error={profilePromptOverLimit ? t('assistantSettings.profilePromptTooLong', { count: formatPromptCount(profilePromptLength - ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH) }) : undefined} disabled={profilePreviewing} onChange={(event) => updateProfileDraft({ systemPrompt: event.target.value })} /><small role="status" aria-live="polite" className={`assistant-profile-prompt-count${profilePromptOverLimit ? ' is-over-limit' : ''}`}>{profilePromptOverLimit ? t('assistantSettings.profilePromptOverLimitCount', { current: formatPromptCount(profilePromptLength), limit: formatPromptCount(ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH), excess: formatPromptCount(profilePromptLength - ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH) }) : t('assistantSettings.profilePromptCount', { current: formatPromptCount(profilePromptLength), limit: formatPromptCount(ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH), remaining: formatPromptCount(ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH - profilePromptLength) })}</small></label>
          <div className="assistant-profile-preview-scenario"><Bot size={16} aria-hidden="true" /><p>{t(profileDraft.direction === 'inbound' ? 'assistantSettings.profilePreviewScenarioInbound' : 'assistantSettings.profilePreviewScenarioOutbound')}</p></div>
          {profilePreview && <section className="assistant-profile-preview" aria-live="polite"><h4><Sparkles size={15} aria-hidden="true" />{t('assistantSettings.profilePreviewResult')}</h4><p>{profilePreview}</p></section>}
          {profilePreviewError && <div className="assistant-profile-preview-error"><WorkspaceState kind="error" compact message={profilePreviewError} /></div>}
        </>}
        </section>
        {profileDraft.agentType === ASSISTANT_AGENT_TYPE.reply && <section id="assistant-profile-panel-playbook" role="tabpanel" aria-labelledby="assistant-profile-tab-playbook" tabIndex={0} hidden={profileEditorTab !== 'playbook'} className="assistant-profile-editor-panel">
          <fieldset className="assistant-profile-objection-playbook"><legend>{t('assistantSettings.objectionPlaybook')}</legend><p>{t('assistantSettings.objectionPlaybookHint')}</p>{profileDraft.objectionPlaybook.map((entry, index) => <div key={index} className="assistant-profile-objection-entry"><div className="assistant-profile-objection-entry-header"><span>{t('assistantSettings.objectionPlaybookEntry', { index: index + 1 })}</span><IconButton type="button" label={t('assistantSettings.objectionPlaybookRemove', { index: index + 1 })} disabled={profilePreviewing} onClick={() => updateProfileDraft({ objectionPlaybook: profileDraft.objectionPlaybook.filter((_, i) => i !== index) })}><Trash2 size={14} /></IconButton></div><label><span>{t('assistantSettings.objectionPlaybookTrigger')}</span><TextField maxLength={200} value={entry.trigger} placeholder={t('assistantSettings.objectionPlaybookTriggerPlaceholder')} disabled={profilePreviewing} onChange={(event) => updateProfileDraft({ objectionPlaybook: profileDraft.objectionPlaybook.map((e, i) => i === index ? { ...e, trigger: event.target.value } : e) })} /></label><label><span>{t('assistantSettings.objectionPlaybookHandling')}</span><TextareaField maxLength={500} rows={3} value={entry.handling} placeholder={t('assistantSettings.objectionPlaybookHandlingPlaceholder')} disabled={profilePreviewing} onChange={(event) => updateProfileDraft({ objectionPlaybook: profileDraft.objectionPlaybook.map((e, i) => i === index ? { ...e, handling: event.target.value } : e) })} /></label></div>)}<div className="assistant-profile-objection-actions">{profileDraft.objectionPlaybook.length < 10 ? <Button type="button" disabled={profilePreviewing} onClick={() => updateProfileDraft({ objectionPlaybook: [...profileDraft.objectionPlaybook, { trigger: '', handling: '' }] })}><Plus size={14} />{t('assistantSettings.objectionPlaybookAdd')}</Button> : <small>{t('assistantSettings.objectionPlaybookMax')}</small>}{profileDraft.objectionPlaybook.length > 0 && <small>{t('assistantSettings.objectionPlaybookCount', { count: profileDraft.objectionPlaybook.length })}</small>}</div></fieldset>
        </section>}
        <footer>{profileDraft.agentType !== ASSISTANT_AGENT_TYPE.firstContact && <div className="assistant-profile-preview-action"><Button type="button" disabled={profilePreviewing || profileDraft.systemPrompt.trim().length < 100 || profileDraft.systemPrompt.length > ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH} onClick={() => void previewProfile()}><Sparkles size={15} />{profilePreviewing ? t('assistantSettings.profilePreviewing') : t('assistantSettings.testProfilePrompt')}</Button><small>{t('assistantSettings.profilePreviewHint')}</small></div>}<Button type="submit" variant="primary" disabled={profileSaving || profilePreviewing || (profileDraft.agentType !== ASSISTANT_AGENT_TYPE.firstContact && profileDraft.systemPrompt.length > ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH)}>{profileSaving ? t('assistantSettings.saving') : <><Save size={15} />{t('assistantSettings.saveProfile')}</>}</Button></footer>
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
          <footer><Button type="button" onClick={() => void assignProfileToChannel()} variant="primary" disabled={!assignmentChannelId || profileAssignmentSaving}>{profileAssignmentSaving ? t('assistantSettings.assigningNumber') : assignmentTargetProfile ? t('assistantSettings.replaceAndAssign') : t('assistantSettings.assignNumber')}</Button></footer>
        </div>}
      </Modal>
    </section>
    <ConfirmDialog open={profileToDelete !== null} onOpenChange={(open) => { if (!open) setProfileToDelete(null) }} title={t('common.confirmAction')} description={profileToDelete ? t('assistantSettings.deleteProfileConfirm', { name: profileToDelete.name }) : ''} confirmLabel={t('assistantSettings.deleteProfile', { name: profileToDelete?.name ?? '' })} pendingLabel={t('common.saving')} cancelLabel={t('common.cancel')} closeLabel={t('common.close')} destructive onConfirm={deleteProfile} />
    <ConfirmDialog open={profileChannelToUnassign !== null} onOpenChange={(open) => { if (!open) setProfileChannelToUnassign(null) }} title={t('common.confirmAction')} description={profileChannelToUnassign ? t('assistantSettings.unassignNumberConfirm', { channel: `${profileChannelToUnassign.channel.displayName} · ${profileChannelToUnassign.channel.phoneNumber}` }) : ''} confirmLabel={t('assistantSettings.unassignNumber')} pendingLabel={t('common.saving')} cancelLabel={t('common.cancel')} closeLabel={t('common.close')} destructive onConfirm={unassignProfileFromChannel} />
  </section>
}
