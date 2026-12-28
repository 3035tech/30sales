import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Bot, Check, ChevronDown, FlaskConical, MessageSquarePlus, Mic, Plus, Send, Sparkles, Trash2, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { Button, CheckboxField, IconButton, SelectField, TextareaField } from '../components/ui/FormControls'
import { notifySystemAlert, SYSTEM_ALERT_KIND } from '../components/ui/SystemAlert'
import { WorkspaceState } from '../components/ui/WorkspaceState'
import { api, type AssistantProfileDto, type AssistantSimulationEvaluation, type AssistantSimulationSessionDto, type BusinessLineDto } from '../lib/api'
import { useAudioRecorder } from './inbox/useAudioRecorder'
import './AssistantSimulatorWorkspace.css'

type SimMessage = { id: string; role: 'user' | 'assistant'; content: string }
type SimSession = { id: string; profileId: string; businessLineId: string; title: string; opening: string; messages: SimMessage[]; createdAt: string; observations: string; evaluation?: AssistantSimulationEvaluation; evaluationMessageCount?: number; evaluationObservations?: string; approvedPromptChanges: number[]; promptRevision?: { previousPrompt: string; appliedUpdatedAt: string } }
const emojiChoices = ['🙂', '👋', '😊', '🙏', '👍', '🤔', '💬', '❤️']
const makeId = () => crypto.randomUUID()
const promptChangesSectionTitle = '## Aprendizados aprovados de simulações'
const profilePrompt = (profile: AssistantProfileDto) => `${profile.systemPrompt}${profile.objectionPlaybook.length ? '\n\n## Objeções e como tratá-las:\n' + profile.objectionPlaybook.map((entry) => `- Situação: "${entry.trigger}"\n  Como tratar: ${entry.handling}`).join('\n') : ''}`
const legacySessionKey = (organizationId: string, lineId: string) => `30sales:assistant-simulator:${organizationId}:${lineId}`
const legacySessionSchema = z.object({ id: z.string().uuid(), profileId: z.string().uuid(), businessLineId: z.string().uuid(), title: z.string(), opening: z.string(), createdAt: z.string(), messages: z.array(z.object({ id: z.string().uuid(), role: z.enum(['user', 'assistant']), content: z.string(), kind: z.literal('evaluation').optional() })), observations: z.string().default(''), evaluation: z.object({ overallRating: z.enum(['strong', 'mixed', 'needs_work']), summary: z.string(), strengths: z.array(z.string()), improvements: z.array(z.object({ issue: z.string(), evidence: z.string(), recommendation: z.string() })), suggestedReplies: z.array(z.object({ leadMessage: z.string(), originalReply: z.string(), suggestedReply: z.string(), reason: z.string() })), observationAssessment: z.string(), promptChanges: z.array(z.object({ title: z.string(), evidence: z.string(), instruction: z.string() })).default([]) }).optional(), evaluationMessageCount: z.number().int().optional(), evaluationObservations: z.string().optional(), approvedPromptChanges: z.array(z.number().int()).default([]), promptRevision: z.object({ previousPrompt: z.string(), appliedUpdatedAt: z.string() }).optional() })
const fromSessionDto = (session: AssistantSimulationSessionDto): SimSession => ({ id: session.id, profileId: session.assistantProfileId, businessLineId: session.businessLineId, ...session.state })
const sessionPayload = (session: SimSession) => ({ businessLineId: session.businessLineId, assistantProfileId: session.profileId, state: { title: session.title, opening: session.opening, createdAt: session.createdAt, messages: session.messages, observations: session.observations, evaluation: session.evaluation, evaluationMessageCount: session.evaluationMessageCount, evaluationObservations: session.evaluationObservations, approvedPromptChanges: session.approvedPromptChanges, promptRevision: session.promptRevision } })
function readLegacySessions(organizationId: string, businessLineId: string): SimSession[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(legacySessionKey(organizationId, businessLineId)) ?? '[]')
    if (!Array.isArray(raw)) return []
    return raw.flatMap((value) => {
      const parsed = legacySessionSchema.safeParse(value)
      if (!parsed.success) return []
      return [{ ...parsed.data, messages: parsed.data.messages.filter((message) => !message.kind).map(({ id, role, content }) => ({ id, role, content })) }]
    })
  } catch { return [] }
}

export function AssistantSimulatorWorkspace({ organizationId }: { organizationId: string }) {
  const { t, i18n } = useTranslation()
  const [lines, setLines] = useState<BusinessLineDto[]>([])
  const [lineId, setLineId] = useState('')
  const [profiles, setProfiles] = useState<AssistantProfileDto[]>([])
  const [profileId, setProfileId] = useState('')
  const [sessions, setSessions] = useState<SimSession[]>([])
  const [activeId, setActiveId] = useState('')
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [sessionSync, setSessionSync] = useState<'idle' | 'loading' | 'saving' | 'saved' | 'error'>('loading')
  const [sending, setSending] = useState(false)
  const [transcribing, setTranscribing] = useState(false)
  const [evaluating, setEvaluating] = useState(false)
  const [applyingPrompt, setApplyingPrompt] = useState(false)
  const [deletingSessionId, setDeletingSessionId] = useState('')
  const [reviewOpen, setReviewOpen] = useState(false)
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [openingVisible, setOpeningVisible] = useState(true)
  const scrollRef = useRef<HTMLDivElement>(null)
  const loadedSessionLine = useRef('')
  const saveQueue = useRef<Promise<void>>(Promise.resolve())
  const sessionFingerprints = useRef(new Map<string, string>())
  const replyProfiles = useMemo(() => profiles.filter((profile) => profile.agentType === 'reply'), [profiles])
  const activeSession = sessions.find((session) => session.id === activeId) ?? null
  const activeProfile = activeSession ? profiles.find((profile) => profile.id === activeSession.profileId) : replyProfiles.find((profile) => profile.id === profileId)
  const openerTemplate = profiles.find((profile) => profile.agentType === 'first_contact')?.firstContactMessageVariants[0] || t('assistantSimulator.openingDefault')
  const openerGreeting = new Date().getHours() < 12 ? 'Bom dia' : 'Boa tarde'
  const opener = openerTemplate.replaceAll('{{first_name}}', t('assistantSimulator.sampleLead')).replaceAll('{{company_name}}', t('assistantSimulator.sampleCompany')).replaceAll('{{business_line}}', lines.find((line) => line.id === lineId)?.name ?? '').replaceAll('{{sender_name}}', t('assistantSimulator.sampleSender')).replaceAll('{{greeting}}', openerGreeting)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    void api.businessLines.list().then((result) => {
      if (cancelled) return
      const active = result.data.filter((line) => line.status === 'active')
      const selectedLineId = active.some((line) => line.id === lineId) ? lineId : active[0]?.id ?? ''
      if (selectedLineId && selectedLineId !== lineId) {
        loadedSessionLine.current = ''
        setSessions([])
        setActiveId('')
      }
      setLines(active)
      setLineId(selectedLineId)
      setLoading(false)
    }).catch(() => { if (!cancelled) { setError(t('assistantSimulator.businessLineLoadFailed')); setLoading(false) } })
    return () => { cancelled = true }
  }, [organizationId, t])

  useEffect(() => {
    if (!lineId) { setProfiles([]); return }
    setProfiles([])
    setProfileId('')
    let cancelled = false
    setError('')
    void api.agents.listAssistantProfiles(lineId).then((result) => {
      if (cancelled) return
      setProfiles(result)
      const replies = result.filter((profile) => profile.agentType === 'reply')
      setProfileId((current) => replies.some((profile) => profile.id === current) ? current : replies[0]?.id ?? '')
    }).catch(() => { if (!cancelled) setError(t('assistantSimulator.profilesLoadFailed')) })
    return () => { cancelled = true }
  }, [lineId, organizationId, t])

  useEffect(() => {
    if (!lineId) { setSessions([]); loadedSessionLine.current = ''; setSessionSync('idle'); return }
    let cancelled = false
    loadedSessionLine.current = ''
    sessionFingerprints.current.clear()
    setSessions([])
    setActiveId('')
    setSessionSync('loading')
    void api.agents.listSimulatorSessions(lineId).then(async (result) => {
      if (cancelled) return
      const existing = result.map(fromSessionDto)
      const existingIds = new Set(existing.map((session) => session.id))
      const localLegacy = readLegacySessions(organizationId, lineId)
      const legacy = localLegacy.filter((session) => !existingIds.has(session.id))
      const migrated = await Promise.all(legacy.map(async (session) => fromSessionDto(await api.agents.saveSimulatorSession(session.id, sessionPayload(session)))))
      if (localLegacy.length) { try { localStorage.removeItem(legacySessionKey(organizationId, lineId)) } catch { /* Database copy is already durable. */ } }
      const loaded = [...existing, ...migrated].sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      for (const session of loaded) sessionFingerprints.current.set(session.id, JSON.stringify(sessionPayload(session)))
      setSessions(loaded)
      setActiveId(loaded[0]?.id ?? '')
      loadedSessionLine.current = lineId
      setSessionSync('saved')
    }).catch(() => { if (!cancelled) { loadedSessionLine.current = lineId; setSessionSync('error'); notifySystemAlert(SYSTEM_ALERT_KIND.error, t('assistantSimulator.sessionsLoadFailed')) } })
    return () => { cancelled = true }
  }, [lineId, organizationId, t])

  useEffect(() => {
    if (!lineId || loadedSessionLine.current !== lineId) return
    const changed = sessions.filter((session) => sessionFingerprints.current.get(session.id) !== JSON.stringify(sessionPayload(session)))
    if (!changed.length) return
    const timer = window.setTimeout(() => {
      setSessionSync('saving')
      saveQueue.current = saveQueue.current.then(async () => {
        const saved = await Promise.all(changed.map(async (session) => ({ session, result: await api.agents.saveSimulatorSession(session.id, sessionPayload(session)) })))
        for (const item of saved) sessionFingerprints.current.set(item.session.id, JSON.stringify(sessionPayload(item.session)))
        setSessionSync('saved')
      }).catch(() => {
        setSessionSync('error')
        notifySystemAlert(SYSTEM_ALERT_KIND.error, t('assistantSimulator.sessionSaveFailed'))
      })
    }, 500)
    return () => window.clearTimeout(timer)
  }, [sessions, lineId, organizationId, t])

  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight }, [activeSession?.messages.length, sending, evaluating])

  const addSession = () => {
    if (!profileId) return
    const session: SimSession = { id: makeId(), profileId, businessLineId: lineId, title: t('assistantSimulator.newSessionTitle'), opening: opener, createdAt: new Date().toISOString(), messages: [{ id: makeId(), role: 'assistant', content: opener }], observations: '', approvedPromptChanges: [] }
    setSessions((current) => [session, ...current])
    setActiveId(session.id)
    setDraft('')
    setOpeningVisible(true)
    setError('')
  }

  const deleteSession = (id: string) => {
    if (deletingSessionId) return
    if (loadedSessionLine.current === lineId) {
      setDeletingSessionId(id)
      saveQueue.current = saveQueue.current.then(async () => {
        await api.agents.deleteSimulatorSession(id)
        sessionFingerprints.current.delete(id)
        setSessions((current) => current.filter((session) => session.id !== id))
        setActiveId((current) => current === id ? '' : current)
        setSessionSync('saved')
        notifySystemAlert(SYSTEM_ALERT_KIND.success, t('assistantSimulator.sessionDeleted'))
      }).catch(() => {
        setSessionSync('error')
        notifySystemAlert(SYSTEM_ALERT_KIND.error, t('assistantSimulator.sessionDeleteFailed'))
      }).finally(() => setDeletingSessionId(''))
    }
  }

  const updateSession = useCallback((id: string, transform: (session: SimSession) => SimSession) => setSessions((current) => current.map((session) => session.id === id ? transform(session) : session)), [])
  const sendText = async (content: string) => {
    const text = content.trim()
    if (!activeSession || !activeProfile || !text || sending || evaluating) return
    const userMessage: SimMessage = { id: makeId(), role: 'user', content: text }
    const nextMessages = [...activeSession.messages, userMessage]
    const title = activeSession.title === t('assistantSimulator.newSessionTitle') ? text.slice(0, 64) : activeSession.title
    updateSession(activeSession.id, (session) => ({ ...session, title, messages: nextMessages }))
    setDraft('')
    setSending(true)
    setError('')
    try {
      const result = await api.agents.simulateAssistantConversation({ businessLineId: activeSession.businessLineId, action: 'reply', locale: i18n.resolvedLanguage === 'en' ? 'en' : 'pt-BR', model: activeProfile.model, systemPrompt: profilePrompt(activeProfile), messages: nextMessages.map(({ role, content: messageContent }) => ({ role, content: messageContent })) })
      if (result.action !== 'reply') throw new Error('Unexpected simulator response.')
      updateSession(activeSession.id, (session) => ({ ...session, messages: [...session.messages, { id: makeId(), role: 'assistant', content: result.text }] }))
    } catch {
      updateSession(activeSession.id, (session) => ({ ...session, messages: session.messages.filter((message) => message.id !== userMessage.id) }))
      setDraft(text)
      setError(t('assistantSimulator.simulationFailed'))
    }
    finally { setSending(false) }
  }

  const onAudioReady = async (file: File) => {
    setTranscribing(true)
    setError('')
    try {
      const result = await api.agents.transcribeSimulatorAudio(file)
      await sendText(`🎙️ ${t('assistantSimulator.audioLeadLabel')}: ${result.text}`)
    } catch { setError(t('assistantSimulator.audioFailed')) }
    finally { setTranscribing(false) }
  }
  const audio = useAudioRecorder((file) => { void onAudioReady(file) }, (message) => {
    if (message.startsWith('inboxComposer.audioRecordingUnavailable')) setError(t('assistantSimulator.audioUnavailable'))
    else if (message.startsWith('inboxComposer.mediaTooLarge')) setError(t('assistantSimulator.audioTooLarge'))
    else setError(t('assistantSimulator.audioRecordingFailed'))
  }, '')
  useEffect(() => () => { audio.cancelAudioRecording() }, [activeId, audio.cancelAudioRecording])

  const evaluate = async () => {
    if (!activeSession || !activeProfile || activeSession.messages.length < 3 || evaluating) return
    setReviewOpen(true)
    setEvaluating(true)
    setError('')
    try {
      const result = await api.agents.simulateAssistantConversation({ businessLineId: activeSession.businessLineId, action: 'evaluate', locale: i18n.resolvedLanguage === 'en' ? 'en' : 'pt-BR', model: activeProfile.model, systemPrompt: profilePrompt(activeProfile), observations: activeSession.observations, messages: activeSession.messages.map(({ role, content }) => ({ role, content })) })
      if (result.action !== 'evaluate') throw new Error('Unexpected simulator response.')
      updateSession(activeSession.id, (session) => ({ ...session, evaluation: result.evaluation, evaluationMessageCount: session.messages.length, evaluationObservations: session.observations, approvedPromptChanges: [] }))
    } catch { setError(t('assistantSimulator.evaluationFailed')) }
    finally { setEvaluating(false) }
  }

  const applyApprovedPromptChanges = async () => {
    if (!activeSession || !activeProfile || !activeSession.evaluation || !activeSession.approvedPromptChanges?.length || applyingPrompt) return
    setApplyingPrompt(true)
    setError('')
    try {
      const freshProfiles = await api.agents.listAssistantProfiles(activeSession.businessLineId)
      const freshProfile = freshProfiles.find((profile) => profile.id === activeProfile.id)
      if (!freshProfile || freshProfile.updatedAt !== activeProfile.updatedAt) {
        setProfiles(freshProfiles)
        notifySystemAlert(SYSTEM_ALERT_KIND.error, t('assistantSimulator.profileChanged'))
        return
      }
      const selected = activeSession.approvedPromptChanges.map((index) => activeSession.evaluation?.promptChanges[index]).filter((item): item is NonNullable<typeof item> => Boolean(item))
      const additions = selected.filter((item) => !freshProfile.systemPrompt.includes(item.instruction))
      if (!additions.length) { notifySystemAlert(SYSTEM_ALERT_KIND.info, t('assistantSimulator.promptChangesAlreadyPresent')); return }
      const sectionTitle = promptChangesSectionTitle
      const newInstructions = additions.map((item) => `- ${item.title}: ${item.instruction}`).join('\n')
      const existingSectionIndex = freshProfile.systemPrompt.lastIndexOf(sectionTitle)
      const nextPrompt = existingSectionIndex >= 0
        ? `${freshProfile.systemPrompt.slice(0, existingSectionIndex).trim()}\n\n${sectionTitle}\n${freshProfile.systemPrompt.slice(existingSectionIndex + sectionTitle.length).trim()}\n${newInstructions}`
        : `${freshProfile.systemPrompt.trim()}\n\n${sectionTitle}\n${newInstructions}`
      const updated = await api.agents.updateAssistantProfile(freshProfile.id, {
        businessLineId: freshProfile.businessLineId,
        direction: freshProfile.direction,
        agentType: freshProfile.agentType,
        replyContext: freshProfile.replyContext,
        name: freshProfile.name,
        enabled: freshProfile.enabled,
        model: freshProfile.model,
        transcribeAudio: freshProfile.transcribeAudio,
        systemPrompt: nextPrompt,
        expectedUpdatedAt: freshProfile.updatedAt,
        firstContactMessageVariants: freshProfile.firstContactMessageVariants,
        objectionPlaybook: freshProfile.objectionPlaybook,
        outreachMode: freshProfile.outreachMode,
        outreachWindowStart: freshProfile.outreachWindowStart,
        outreachWindowEnd: freshProfile.outreachWindowEnd,
        outreachTimeZone: freshProfile.outreachTimeZone,
        outreachDailyFirstContactLimit: freshProfile.outreachDailyFirstContactLimit,
        outreachAllowSaturday: freshProfile.outreachAllowSaturday,
        outreachAllowSunday: freshProfile.outreachAllowSunday,
        outreachRespectHolidayCalendar: freshProfile.outreachRespectHolidayCalendar,
      })
      setProfiles((current) => current.map((profile) => profile.id === updated.id ? updated : profile))
      updateSession(activeSession.id, (session) => ({ ...session, approvedPromptChanges: [], promptRevision: { previousPrompt: freshProfile.systemPrompt, appliedUpdatedAt: updated.updatedAt } }))
      setError('')
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t('assistantSimulator.promptApplied'))
    } catch {
      notifySystemAlert(SYSTEM_ALERT_KIND.error, t('assistantSimulator.promptApplyFailed'))
    } finally { setApplyingPrompt(false) }
  }

  const restorePreviousPrompt = async () => {
    if (!activeSession?.promptRevision || !activeProfile || applyingPrompt) return
    setApplyingPrompt(true)
    setError('')
    try {
      const freshProfiles = await api.agents.listAssistantProfiles(activeSession.businessLineId)
      const freshProfile = freshProfiles.find((profile) => profile.id === activeProfile.id)
      if (!freshProfile || freshProfile.updatedAt !== activeSession.promptRevision.appliedUpdatedAt) {
        setProfiles(freshProfiles)
        notifySystemAlert(SYSTEM_ALERT_KIND.error, t('assistantSimulator.profileChanged'))
        return
      }
      const updated = await api.agents.updateAssistantProfile(freshProfile.id, {
        businessLineId: freshProfile.businessLineId,
        direction: freshProfile.direction,
        agentType: freshProfile.agentType,
        replyContext: freshProfile.replyContext,
        name: freshProfile.name,
        enabled: freshProfile.enabled,
        model: freshProfile.model,
        transcribeAudio: freshProfile.transcribeAudio,
        systemPrompt: activeSession.promptRevision.previousPrompt,
        expectedUpdatedAt: freshProfile.updatedAt,
        firstContactMessageVariants: freshProfile.firstContactMessageVariants,
        objectionPlaybook: freshProfile.objectionPlaybook,
        outreachMode: freshProfile.outreachMode,
        outreachWindowStart: freshProfile.outreachWindowStart,
        outreachWindowEnd: freshProfile.outreachWindowEnd,
        outreachTimeZone: freshProfile.outreachTimeZone,
        outreachDailyFirstContactLimit: freshProfile.outreachDailyFirstContactLimit,
        outreachAllowSaturday: freshProfile.outreachAllowSaturday,
        outreachAllowSunday: freshProfile.outreachAllowSunday,
        outreachRespectHolidayCalendar: freshProfile.outreachRespectHolidayCalendar,
      })
      setProfiles((current) => current.map((profile) => profile.id === updated.id ? updated : profile))
      updateSession(activeSession.id, (session) => ({ ...session, promptRevision: undefined, approvedPromptChanges: [] }))
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t('assistantSimulator.promptRestored'))
    } catch { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('assistantSimulator.promptRestoreFailed')) }
    finally { setApplyingPrompt(false) }
  }

  const evaluationIsCurrent = activeSession?.evaluation !== undefined
    && activeSession.evaluationMessageCount === activeSession.messages.length
    && activeSession.evaluationObservations === activeSession.observations

  if (loading) return <WorkspaceState kind="loading" message={t('common.loading')} />
  if (!lines.length) return <WorkspaceState kind="empty" message={t('assistantSimulator.noBusinessLines')} />

  return <section className="assistant-simulator-page">
    <header className="assistant-simulator-page-heading"><div><span><FlaskConical size={16} />{t('assistantSimulator.pageLabel')}</span><h1>{t('assistantSimulator.title')}</h1><p>{t('assistantSimulator.subtitle')}</p></div><div className="assistant-simulator-safety"><span aria-hidden="true" />{t('assistantSimulator.simulationOnly')}</div></header>
    <main className="assistant-simulator" aria-label={t('assistantSimulator.title')}>
    <aside className="assistant-simulator-sessions">
      <div className="assistant-simulator-sessions-head"><div><span>{t('assistantSimulator.conversations')}</span><small>{t('assistantSimulator.modelCostHint')}</small></div><IconButton label={t('assistantSimulator.newSession')} onClick={addSession} disabled={!profileId || sessionSync === 'loading'}><Plus size={17} /></IconButton></div>
      <div className="assistant-simulator-session-tools">
        <label><span>{t('assistantSimulator.businessLine')}</span><SelectField value={lineId} onChange={(event) => { setProfileId(''); setLineId(event.target.value) }}>{lines.map((line) => <option key={line.id} value={line.id}>{line.name}</option>)}</SelectField></label>
        <label><span>{t('assistantSimulator.agent')}</span><SelectField value={profileId} onChange={(event) => setProfileId(event.target.value)} disabled={!replyProfiles.length}><option value="">{replyProfiles.length ? t('assistantSimulator.selectAgent') : t('assistantSimulator.noAgents')}</option>{replyProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}</SelectField></label>
      </div>
      <div className="assistant-simulator-session-list" aria-label={t('assistantSimulator.title')}>
        {sessionSync !== 'idle' && <p className={`assistant-simulator-session-sync is-${sessionSync}`} role="status">{t(`assistantSimulator.session${sessionSync[0].toUpperCase()}${sessionSync.slice(1)}`)}</p>}
        {sessions.map((session) => <div className={`assistant-simulator-session${session.id === activeId ? ' is-active' : ''}`} key={session.id}><Button type="button" className="assistant-simulator-session-open" onClick={() => { setActiveId(session.id); setError('') }} disabled={Boolean(deletingSessionId)}><MessageSquarePlus size={16} /><span>{session.title}</span><small>{session.messages.length - 1}</small></Button><IconButton label={`${t('assistantSimulator.deleteSession')}: ${session.title}`} onClick={() => deleteSession(session.id)} disabled={Boolean(deletingSessionId)}><Trash2 size={15} /></IconButton></div>)}
        {!sessions.length && <p className="assistant-simulator-list-empty">{t('assistantSimulator.emptyHint')}</p>}
      </div>
    </aside>
    <section className="assistant-simulator-chat">
      {!activeSession ? <div className="assistant-simulator-welcome"><span className="assistant-simulator-mark"><FlaskConical size={24} /></span><h2>{t('assistantSimulator.emptyTitle')}</h2><p>{t('assistantSimulator.emptyHint')}</p><Button type="button" variant="primary" onClick={addSession} disabled={!profileId}><Plus size={16} />{t('assistantSimulator.newSession')}</Button>{!replyProfiles.length && <small>{t('assistantSimulator.noAgents')}</small>}</div> : <>
        <header className="assistant-simulator-chat-header"><div><span>{activeSession.title}</span><small><Bot size={14} />{activeProfile?.name ?? t('assistantSimulator.agentUnavailable')}</small></div><Button type="button" onClick={() => activeSession.evaluation ? setReviewOpen((open) => !open) : void evaluate()} disabled={evaluating || sending || activeSession.messages.length < 3 || !activeProfile}><Sparkles size={16} />{evaluating ? t('assistantSimulator.evaluating') : activeSession.evaluation ? t('assistantSimulator.openReview') : t('assistantSimulator.evaluate')}</Button></header>
        <div className={`assistant-simulator-opening${openingVisible ? '' : ' is-collapsed'}`}><Button type="button" aria-expanded={openingVisible} aria-label={t('assistantSimulator.toggleOpening')} onClick={() => setOpeningVisible((visible) => !visible)}><ChevronDown size={15} /></Button><div><strong>{t('assistantSimulator.opening')}</strong>{openingVisible && <span>{activeSession.opening}</span>}</div></div>
        <div className="assistant-simulator-messages" ref={scrollRef} aria-live="polite">{activeSession.messages.map((message) => <article className={`assistant-simulator-message is-${message.role}`} key={message.id}><span>{message.role === 'assistant' ? <Bot size={14} /> : null}{message.role === 'assistant' ? t('assistantSimulator.agentRole') : t('assistantSimulator.you')}</span><p>{message.content}</p></article>)}{sending && <div className="assistant-simulator-working" role="status"><span /><span /><span />{t('assistantSimulator.agentRole')}</div>}
          {reviewOpen && <section className="assistant-simulator-review" aria-label={t('assistantSimulator.evaluationTitle')}><header><div><span><Sparkles size={16} />{t('assistantSimulator.evaluationTitle')}</span><p>{t('assistantSimulator.observationsHint')}</p></div><IconButton label={t('common.close')} onClick={() => setReviewOpen(false)}><X size={16} /></IconButton></header>
            <label className="assistant-simulator-observations"><span>{t('assistantSimulator.observationsLabel')}</span><TextareaField value={activeSession.observations} onChange={(event) => updateSession(activeSession.id, (session) => ({ ...session, observations: event.target.value }))} maxLength={4000} rows={3} placeholder={t('assistantSimulator.observationsPlaceholder')} aria-label={t('assistantSimulator.observationsLabel')} /></label>
            {activeSession.evaluation && <div className="assistant-simulator-evaluation-result"><div className={`assistant-simulator-rating is-${activeSession.evaluation.overallRating}`}>{t(`assistantSimulator.rating.${activeSession.evaluation.overallRating}`)}</div><p className="assistant-simulator-evaluation-summary">{activeSession.evaluation.summary}</p>{!evaluationIsCurrent && <p className="assistant-simulator-stale">{t('assistantSimulator.evaluationStale')}</p>}
              {!!activeSession.evaluation.strengths.length && <section><h3>{t('assistantSimulator.strengths')}</h3><ul>{activeSession.evaluation.strengths.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ul></section>}
              {!!activeSession.evaluation.improvements.length && <section><h3>{t('assistantSimulator.improvements')}</h3>{activeSession.evaluation.improvements.map((item, index) => <article key={`${index}-${item.issue}`}><strong>{item.issue}</strong><blockquote>{item.evidence}</blockquote><p>{item.recommendation}</p></article>)}</section>}
              {!!activeSession.evaluation.suggestedReplies.length && <section><h3>{t('assistantSimulator.suggestedReplies')}</h3>{activeSession.evaluation.suggestedReplies.map((item, index) => <article key={`${index}-${item.leadMessage}`}><small>{t('assistantSimulator.leadMessage')}</small><blockquote>{item.leadMessage}</blockquote><small>{t('assistantSimulator.originalReply')}</small><blockquote>{item.originalReply}</blockquote><small>{t('assistantSimulator.suggestedReply')}</small><p>{item.suggestedReply}</p><small>{item.reason}</small></article>)}</section>}
              {!!activeSession.evaluation.promptChanges.length && <section><h3>{t('assistantSimulator.promptChanges')}</h3><p className="assistant-simulator-prompt-change-hint">{t('assistantSimulator.promptChangesHint')}</p>{activeSession.evaluation.promptChanges.map((item, index) => <article className="assistant-simulator-prompt-change" key={`${index}-${item.title}`}><label><CheckboxField checked={activeSession.approvedPromptChanges?.includes(index) ?? false} disabled={applyingPrompt} onChange={(event) => updateSession(activeSession.id, (session) => ({ ...session, approvedPromptChanges: event.target.checked ? [...new Set([...(session.approvedPromptChanges ?? []), index])] : (session.approvedPromptChanges ?? []).filter((approved) => approved !== index) }))} /><strong>{item.title}</strong></label><blockquote>{item.evidence}</blockquote><p>{item.instruction}</p></article>)}</section>}
              <section><h3>{t('assistantSimulator.observationAssessment')}</h3><p>{activeSession.evaluation.observationAssessment}</p></section>
            </div>}
            <div className="assistant-simulator-review-actions">{activeSession.promptRevision && <Button type="button" onClick={() => void restorePreviousPrompt()} disabled={applyingPrompt}><X size={15} />{applyingPrompt ? t('assistantSimulator.applyingPrompt') : t('assistantSimulator.restorePrompt')}</Button>}{activeSession.evaluation?.promptChanges.length ? <Button type="button" variant="primary" onClick={() => void applyApprovedPromptChanges()} disabled={applyingPrompt || !activeSession.approvedPromptChanges?.length || !evaluationIsCurrent}><Check size={15} />{applyingPrompt ? t('assistantSimulator.applyingPrompt') : t('assistantSimulator.applyPromptChanges')}</Button> : null}<Button type="button" onClick={() => void evaluate()} disabled={evaluating || sending}>{evaluating ? t('assistantSimulator.evaluating') : activeSession.evaluation ? t('assistantSimulator.reevaluate') : t('assistantSimulator.generateEvaluation')}</Button></div>
          </section>}
        </div>
        {error && <p className="assistant-simulator-error" role="alert">{error}</p>}
        <form className="assistant-simulator-composer" onSubmit={(event) => { event.preventDefault(); void sendText(draft) }}>
          {emojiOpen && <div className="assistant-simulator-emoji-list" role="group" aria-label={t('assistantSimulator.emoji')}>{emojiChoices.map((emoji) => <Button type="button" key={emoji} onClick={() => { setDraft((value) => `${value}${emoji}`); setEmojiOpen(false) }}>{emoji}</Button>)}</div>}
          <TextareaField value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void sendText(draft) } }} placeholder={t('assistantSimulator.draftPlaceholder')} maxLength={16000} rows={3} disabled={sending || transcribing || evaluating || audio.audioRecording} aria-label={t('assistantSimulator.draftPlaceholder')} />
          <div className="assistant-simulator-composer-actions"><Button type="button" onClick={() => setEmojiOpen((open) => !open)} aria-label={t('assistantSimulator.emoji')} disabled={audio.audioRecording || evaluating}>🙂<span>{t('assistantSimulator.emoji')}</span></Button>{audio.audioRecording ? <><span className="assistant-simulator-recording-indicator" aria-live="polite"><i />{t('assistantSimulator.recording')} {Math.floor(audio.audioRecordingDuration / 60)}:{String(Math.floor(audio.audioRecordingDuration % 60)).padStart(2, '0')}</span><Button type="button" onClick={audio.cancelAudioRecording} aria-label={t('assistantSimulator.cancelRecording')}><X size={15} /><span>{t('common.cancel')}</span></Button><Button type="button" className="is-recording" onClick={audio.stopAudioRecording}><Check size={15} />{t('assistantSimulator.stop')}</Button></> : <Button type="button" onClick={() => void audio.startAudioRecording()} disabled={sending || transcribing || evaluating || !activeProfile?.transcribeAudio} title={!activeProfile?.transcribeAudio ? t('assistantSimulator.audioTranscriptionOff') : undefined}><Mic size={15} /><span>{t('assistantSimulator.record')}</span></Button>}<span className="assistant-simulator-cost-note">{t('assistantSimulator.keyboardHint')}</span><Button type="submit" variant="primary" disabled={!draft.trim() || sending || transcribing || evaluating || audio.audioRecording || !activeProfile}><Send size={15} /><span>{t('assistantSimulator.send')}</span></Button></div>
        </form>
      </>}
      {error && !activeSession && <p className="assistant-simulator-error" role="alert">{error}</p>}
    </section>
    </main>
  </section>
}
