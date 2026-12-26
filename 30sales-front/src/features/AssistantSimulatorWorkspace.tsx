import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Bot, Check, ChevronDown, FlaskConical, MessageSquarePlus, Mic, Plus, Send, Sparkles, Trash2, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { Button, IconButton, SelectField, TextareaField } from '../components/ui/FormControls'
import { WorkspaceState } from '../components/ui/WorkspaceState'
import { api, type AssistantProfileDto, type BusinessLineDto } from '../lib/api'
import { useAudioRecorder } from './inbox/useAudioRecorder'
import './AssistantSimulatorWorkspace.css'

type SimMessage = { id: string; role: 'user' | 'assistant'; content: string; kind?: 'evaluation' }
type SimSession = { id: string; profileId: string; businessLineId: string; title: string; opening: string; messages: SimMessage[]; createdAt: string }
const emojiChoices = ['🙂', '👋', '😊', '🙏', '👍', '🤔', '💬', '❤️']
const makeId = () => crypto.randomUUID()
const sessionKey = (organizationId: string, lineId: string) => `30sales:assistant-simulator:${organizationId}:${lineId}`
const profilePrompt = (profile: AssistantProfileDto) => `${profile.systemPrompt}${profile.objectionPlaybook.length ? '\n\n## Objeções e como tratá-las:\n' + profile.objectionPlaybook.map((entry) => `- Situação: "${entry.trigger}"\n  Como tratar: ${entry.handling}`).join('\n') : ''}`
const simSessionSchema = z.object({ id: z.string(), profileId: z.string(), businessLineId: z.string(), title: z.string(), opening: z.string(), createdAt: z.string(), messages: z.array(z.object({ id: z.string(), role: z.enum(['user', 'assistant']), content: z.string(), kind: z.literal('evaluation').optional() })) })

function readSessions(key: string): SimSession[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    if (!Array.isArray(raw)) return []
    return raw.flatMap((value) => { const parsed = simSessionSchema.safeParse(value); return parsed.success ? [parsed.data] : [] })
  } catch { return [] }
}

export function AssistantSimulatorWorkspace({ organizationId }: { organizationId: string }) {
  const { t } = useTranslation()
  const [lines, setLines] = useState<BusinessLineDto[]>([])
  const [lineId, setLineId] = useState('')
  const [profiles, setProfiles] = useState<AssistantProfileDto[]>([])
  const [profileId, setProfileId] = useState('')
  const [sessions, setSessions] = useState<SimSession[]>([])
  const [activeId, setActiveId] = useState('')
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [transcribing, setTranscribing] = useState(false)
  const [evaluating, setEvaluating] = useState(false)
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [openingVisible, setOpeningVisible] = useState(true)
  const scrollRef = useRef<HTMLDivElement>(null)
  const loadedStorageKey = useRef('')
  const key = sessionKey(organizationId, lineId)
  const replyProfiles = useMemo(() => profiles.filter((profile) => profile.agentType === 'reply'), [profiles])
  const activeSession = sessions.find((session) => session.id === activeId) ?? null
  const activeProfile = activeSession ? profiles.find((profile) => profile.id === activeSession.profileId) : replyProfiles.find((profile) => profile.id === profileId)
  const openerTemplate = profiles.find((profile) => profile.agentType === 'first_contact')?.firstContactMessageVariants[0] || t('assistantSimulator.openingDefault')
  const opener = openerTemplate.replaceAll('{{first_name}}', t('assistantSimulator.sampleLead')).replaceAll('{{company_name}}', t('assistantSimulator.sampleCompany')).replaceAll('{{business_line}}', lines.find((line) => line.id === lineId)?.name ?? '')

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    void api.businessLines.list().then((result) => {
      if (cancelled) return
      const active = result.data.filter((line) => line.status === 'active')
      const selectedLineId = active.some((line) => line.id === lineId) ? lineId : active[0]?.id ?? ''
      if (selectedLineId && selectedLineId !== lineId) {
        const selectedKey = sessionKey(organizationId, selectedLineId)
        loadedStorageKey.current = selectedKey
        setSessions(readSessions(selectedKey))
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
    if (lineId && loadedStorageKey.current === key) {
      try { localStorage.setItem(key, JSON.stringify(sessions)) } catch { /* Current session remains usable if local storage is unavailable. */ }
    }
  }, [key, lineId, sessions])

  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight }, [activeSession?.messages.length, sending, evaluating])

  const addSession = () => {
    if (!profileId) return
    const session: SimSession = { id: makeId(), profileId, businessLineId: lineId, title: t('assistantSimulator.newSessionTitle'), opening: opener, createdAt: new Date().toISOString(), messages: [{ id: makeId(), role: 'assistant', content: opener }] }
    setSessions((current) => [session, ...current])
    setActiveId(session.id)
    setDraft('')
    setOpeningVisible(true)
    setError('')
  }

  const updateSession = useCallback((id: string, transform: (session: SimSession) => SimSession) => setSessions((current) => current.map((session) => session.id === id ? transform(session) : session)), [])
  const sendText = async (content: string) => {
    const text = content.trim()
    if (!activeSession || !activeProfile || !text || sending || evaluating) return
    const userMessage: SimMessage = { id: makeId(), role: 'user', content: text }
    const nextMessages = [...activeSession.messages.filter((message) => !message.kind), userMessage]
    const title = activeSession.title === t('assistantSimulator.newSessionTitle') ? text.slice(0, 64) : activeSession.title
    updateSession(activeSession.id, (session) => ({ ...session, title, messages: nextMessages }))
    setDraft('')
    setSending(true)
    setError('')
    try {
      const result = await api.agents.simulateAssistantConversation({ businessLineId: activeSession.businessLineId, action: 'reply', model: activeProfile.model, systemPrompt: profilePrompt(activeProfile), messages: nextMessages.map(({ role, content: messageContent }) => ({ role, content: messageContent })) })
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
    if (!activeSession || !activeProfile || activeSession.messages.filter((message) => !message.kind).length < 3 || evaluating) return
    setEvaluating(true)
    setError('')
    try {
      const result = await api.agents.simulateAssistantConversation({ businessLineId: activeSession.businessLineId, action: 'evaluate', model: activeProfile.model, systemPrompt: profilePrompt(activeProfile), messages: activeSession.messages.filter((message) => !message.kind).map(({ role, content }) => ({ role, content })) })
      updateSession(activeSession.id, (session) => ({ ...session, messages: [...session.messages, { id: makeId(), role: 'assistant', content: result.text, kind: 'evaluation' }] }))
    } catch { setError(t('assistantSimulator.simulationFailed')) }
    finally { setEvaluating(false) }
  }

  if (loading) return <WorkspaceState kind="loading" message={t('common.loading')} />
  if (!lines.length) return <WorkspaceState kind="empty" message={t('assistantSimulator.noBusinessLines')} />

  return <section className="assistant-simulator-page">
    <header className="assistant-simulator-page-heading"><div><span><FlaskConical size={16} />{t('assistantSimulator.pageLabel')}</span><h1>{t('assistantSimulator.title')}</h1><p>{t('assistantSimulator.subtitle')}</p></div><div className="assistant-simulator-safety"><span aria-hidden="true" />{t('assistantSimulator.simulationOnly')}</div></header>
    <main className="assistant-simulator" aria-label={t('assistantSimulator.title')}>
    <aside className="assistant-simulator-sessions">
      <div className="assistant-simulator-sessions-head"><div><span>{t('assistantSimulator.conversations')}</span><small>{t('assistantSimulator.modelCostHint')}</small></div><IconButton label={t('assistantSimulator.newSession')} onClick={addSession} disabled={!profileId}><Plus size={17} /></IconButton></div>
      <div className="assistant-simulator-session-tools">
        <label><span>{t('assistantSimulator.businessLine')}</span><SelectField value={lineId} onChange={(event) => { const nextLineId = event.target.value; const nextKey = sessionKey(organizationId, nextLineId); loadedStorageKey.current = nextKey; setSessions(readSessions(nextKey)); setActiveId(''); setProfileId(''); setLineId(nextLineId) }}>{lines.map((line) => <option key={line.id} value={line.id}>{line.name}</option>)}</SelectField></label>
        <label><span>{t('assistantSimulator.agent')}</span><SelectField value={profileId} onChange={(event) => setProfileId(event.target.value)} disabled={!replyProfiles.length}><option value="">{replyProfiles.length ? t('assistantSimulator.selectAgent') : t('assistantSimulator.noAgents')}</option>{replyProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}</SelectField></label>
      </div>
      <div className="assistant-simulator-session-list" aria-label={t('assistantSimulator.title')}>
        {sessions.map((session) => <div className={`assistant-simulator-session${session.id === activeId ? ' is-active' : ''}`} key={session.id}><Button type="button" className="assistant-simulator-session-open" onClick={() => { setActiveId(session.id); setError('') }}><MessageSquarePlus size={16} /><span>{session.title}</span><small>{session.messages.filter((message) => !message.kind).length - 1}</small></Button><IconButton label={`${t('assistantSimulator.deleteSession')}: ${session.title}`} onClick={() => { setSessions((current) => current.filter((item) => item.id !== session.id)); if (activeId === session.id) setActiveId('') }}><Trash2 size={15} /></IconButton></div>)}
        {!sessions.length && <p className="assistant-simulator-list-empty">{t('assistantSimulator.emptyHint')}</p>}
      </div>
    </aside>
    <section className="assistant-simulator-chat">
      {!activeSession ? <div className="assistant-simulator-welcome"><span className="assistant-simulator-mark"><FlaskConical size={24} /></span><h2>{t('assistantSimulator.emptyTitle')}</h2><p>{t('assistantSimulator.emptyHint')}</p><Button type="button" variant="primary" onClick={addSession} disabled={!profileId}><Plus size={16} />{t('assistantSimulator.newSession')}</Button>{!replyProfiles.length && <small>{t('assistantSimulator.noAgents')}</small>}</div> : <>
        <header className="assistant-simulator-chat-header"><div><span>{activeSession.title}</span><small><Bot size={14} />{activeProfile?.name ?? t('assistantSimulator.agentUnavailable')}</small></div><Button type="button" onClick={() => void evaluate()} disabled={evaluating || sending || activeSession.messages.filter((message) => !message.kind).length < 3 || !activeProfile}><Sparkles size={16} />{evaluating ? t('assistantSimulator.evaluating') : t('assistantSimulator.evaluate')}</Button></header>
        <div className={`assistant-simulator-opening${openingVisible ? '' : ' is-collapsed'}`}><Button type="button" aria-expanded={openingVisible} aria-label={t('assistantSimulator.toggleOpening')} onClick={() => setOpeningVisible((visible) => !visible)}><ChevronDown size={15} /></Button><div><strong>{t('assistantSimulator.opening')}</strong>{openingVisible && <span>{activeSession.opening}</span>}</div></div>
        <div className="assistant-simulator-messages" ref={scrollRef} aria-live="polite">{activeSession.messages.map((message) => <article className={`assistant-simulator-message is-${message.role}${message.kind ? ' is-evaluation' : ''}`} key={message.id}><span>{message.kind ? <Sparkles size={14} /> : message.role === 'assistant' ? <Bot size={14} /> : null}{message.kind ? t('assistantSimulator.evaluationTitle') : message.role === 'assistant' ? t('assistantSimulator.agentRole') : t('assistantSimulator.you')}</span><p>{message.content}</p></article>)}{(sending || evaluating || transcribing) && <div className="assistant-simulator-working" role="status"><span /><span /><span />{transcribing ? t('assistantSimulator.transcribing') : evaluating ? t('assistantSimulator.evaluating') : t('assistantSimulator.agentRole')}</div>}</div>
        {error && <p className="assistant-simulator-error" role="alert">{error}</p>}
        <form className="assistant-simulator-composer" onSubmit={(event) => { event.preventDefault(); void sendText(draft) }}>
          {emojiOpen && <div className="assistant-simulator-emoji-list" role="group" aria-label={t('assistantSimulator.emoji')}>{emojiChoices.map((emoji) => <Button type="button" key={emoji} onClick={() => { setDraft((value) => `${value}${emoji}`); setEmojiOpen(false) }}>{emoji}</Button>)}</div>}
          <TextareaField value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void sendText(draft) } }} placeholder={t('assistantSimulator.draftPlaceholder')} maxLength={16000} rows={3} disabled={sending || transcribing || evaluating || audio.audioRecording} aria-label={t('assistantSimulator.draftPlaceholder')} />
          <div className="assistant-simulator-composer-actions"><Button type="button" onClick={() => setEmojiOpen((open) => !open)} aria-label={t('assistantSimulator.emoji')} disabled={audio.audioRecording || evaluating}>🙂<span>{t('assistantSimulator.emoji')}</span></Button>{audio.audioRecording ? <><span className="assistant-simulator-recording-indicator" aria-live="polite"><i />{t('assistantSimulator.recording')} {Math.floor(audio.audioRecordingDuration / 60)}:{String(Math.floor(audio.audioRecordingDuration % 60)).padStart(2, '0')}</span><Button type="button" onClick={audio.cancelAudioRecording} aria-label={t('assistantSimulator.cancelRecording')}><X size={15} /><span>{t('common.cancel')}</span></Button><Button type="button" className="is-recording" onClick={audio.stopAudioRecording}><Check size={15} />{t('assistantSimulator.stop')}</Button></> : <Button type="button" onClick={() => void audio.startAudioRecording()} disabled={sending || transcribing || evaluating || !activeProfile?.transcribeAudio} title={!activeProfile?.transcribeAudio ? t('assistantSimulator.audioTranscriptionOff') : undefined}><Mic size={15} /><span>{t('assistantSimulator.record')}</span></Button>}<span className="assistant-simulator-cost-note">{t('assistantSimulator.keyboardHint')}</span><Button type="submit" variant="primary" disabled={!draft.trim() || sending || transcribing || evaluating || audio.audioRecording || !activeProfile}><Send size={15} /><span>{t('assistantSimulator.send')}</span></Button></div>
        </form>
      </>}
      {error && !activeSession && <p className="assistant-simulator-error" role="alert">{error}</p>}
    </section>
    </main>
  </section>
}
