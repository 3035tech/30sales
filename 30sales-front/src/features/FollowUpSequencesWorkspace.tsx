import { useEffect, useState } from 'react'
import { Plus, Trash2, ChevronDown, ChevronUp, Repeat2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button, NumericField, SelectField, TextareaField, TextField } from '../components/ui/FormControls'
import { Modal } from '../components/ui/Modal'
import { WorkspaceState } from '../components/ui/WorkspaceState'
import { notifySystemAlert, SYSTEM_ALERT_KIND } from '../components/ui/SystemAlert'
import { api, type FollowUpSequenceDto, type FollowUpSequenceStepDto } from '../lib/api'
import './FollowUpSequencesWorkspace.css'

const TASK_TYPES = ['general', 'follow_up', 'call', 'meeting', 'email', 'message', 'research'] as const
const ACTIONS = ['message', 'task'] as const

type DraftStep = {
  id: string
  delayDays: number
  action: 'message' | 'task'
  messageTemplate: string
  taskTitle: string
  taskType: string
}

function newDraftStep(overrides?: Partial<DraftStep>): DraftStep {
  return { id: crypto.randomUUID(), delayDays: 1, action: 'message', messageTemplate: '', taskTitle: '', taskType: 'call', ...overrides }
}

export function FollowUpSequencesWorkspace() {
  const { t } = useTranslation()
  const [sequences, setSequences] = useState<FollowUpSequenceDto[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

  const [name, setName] = useState('')
  const [steps, setSteps] = useState<DraftStep[]>([newDraftStep()])

  const load = () => {
    setLoadError(false); setLoading(true)
    api.followUps.listSequences()
      .then((result) => setSequences(result))
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false))
  }

  useEffect(() => { load() }, [])

  const openCreate = () => { setName(''); setSteps([newDraftStep()]); setCreateOpen(true) }

  const addStep = () => setSteps((prev) => [...prev, newDraftStep({ delayDays: prev.at(-1)?.delayDays ?? 1 })])
  const removeStep = (id: string) => setSteps((prev) => prev.length > 1 ? prev.filter((s) => s.id !== id) : prev)
  const updateStep = (id: string, patch: Partial<DraftStep>) => setSteps((prev) => prev.map((s) => s.id === id ? { ...s, ...patch } : s))

  const createSequence = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!name.trim() || steps.some((s) => (s.action === 'message' && !s.messageTemplate.trim()) || (s.action === 'task' && !s.taskTitle.trim()))) return
    setBusy(true)
    try {
      const created = await api.followUps.createSequence({
        name: name.trim(),
        steps: steps.map((s, i) => ({
          stepOrder: i + 1,
          delayDays: s.delayDays,
          action: s.action,
          messageTemplate: s.action === 'message' ? s.messageTemplate.trim() : undefined,
          taskTitle: s.action === 'task' ? s.taskTitle.trim() : undefined,
          taskType: s.action === 'task' ? s.taskType : undefined,
        })),
      })
      setSequences((prev) => [created, ...prev])
      setCreateOpen(false)
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t('followUpSequences.createSuccess'))
    } catch {
      notifySystemAlert(SYSTEM_ALERT_KIND.error, t('followUpSequences.createFailed'))
    } finally {
      setBusy(false)
    }
  }

  const deleteSequence = async (id: string) => {
    setDeletingId(id)
    try {
      await api.followUps.deleteSequence(id)
      setSequences((prev) => prev.filter((s) => s.id !== id))
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t('followUpSequences.deleteSuccess'))
    } catch {
      notifySystemAlert(SYSTEM_ALERT_KIND.error, t('followUpSequences.deleteFailed'))
    } finally {
      setDeletingId(null); setConfirmDeleteId(null)
    }
  }

  if (loading) return <WorkspaceState kind="loading" message={t('common.loading')} />
  if (loadError) return <WorkspaceState kind="error" message={t('errors.loadFailed')}><Button onClick={load}>{t('platform.retry')}</Button></WorkspaceState>

  return (
    <div className="fus-workspace">
      <div className="fus-header">
        <h1><Repeat2 size={20} aria-hidden="true" />{t('followUpSequences.title')}</h1>
        <Button variant="primary" onClick={openCreate}><Plus size={15} aria-hidden="true" />{t('followUpSequences.create')}</Button>
      </div>

      {sequences.length === 0
        ? <WorkspaceState kind="empty" message={t('followUpSequences.empty')} />
        : <ul className="fus-list">
            {sequences.map((seq) => (
              <li key={seq.id} className="fus-item">
                <div className="fus-item-header">
                  <button type="button" className="fus-item-toggle" onClick={() => setExpandedId((id) => id === seq.id ? null : seq.id)} aria-expanded={expandedId === seq.id}>
                    {expandedId === seq.id ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
                    <strong>{seq.name}</strong>
                    <span className="fus-step-count">{t('followUpSequences.stepCount', { count: seq.steps.length })}</span>
                  </button>
                  <Button variant="ghost" disabled={deletingId === seq.id} onClick={() => setConfirmDeleteId(seq.id)} aria-label={t('followUpSequences.delete')}><Trash2 size={14} aria-hidden="true" /></Button>
                </div>
                {expandedId === seq.id && (
                  <ol className="fus-steps">
                    {seq.steps.sort((a, b) => a.stepOrder - b.stepOrder).map((step, i) => (
                      <li key={step.id} className="fus-step">
                        <span className="fus-step-num">{i + 1}</span>
                        <div>
                          <strong>{t(`followUpSequences.actions.${step.action}`)}</strong>
                          <small>{t('followUpSequences.afterDays', { count: step.delayDays })}</small>
                          {step.action === 'message' && step.messageTemplate && <p className="fus-step-preview">{step.messageTemplate}</p>}
                          {step.action === 'task' && step.taskTitle && <p className="fus-step-preview">{step.taskTitle} · {t(`taskTypes.${step.taskType}`)}</p>}
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </li>
            ))}
          </ul>
      }

      <Modal open={createOpen} onOpenChange={setCreateOpen} title={t('followUpSequences.createTitle')} description={t('followUpSequences.createDescription')} closeLabel={t('common.cancel')}>
        <form className="fus-create-form" onSubmit={(event) => void createSequence(event)}>
          <label>{t('followUpSequences.nameLabel')}<TextField value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={100} required /></label>

          <fieldset className="fus-steps-builder">
            <legend>{t('followUpSequences.stepsLabel')}</legend>
            {steps.map((step, i) => (
              <div key={step.id} className="fus-step-draft">
                <div className="fus-step-draft-header">
                  <span className="fus-step-num">{i + 1}</span>
                  <label className="fus-inline-label">{t('followUpSequences.stepDelayDays')}<NumericField value={step.delayDays} onValueChange={(v) => updateStep(step.id, { delayDays: v ?? 1 })} min={1} max={365} required /></label>
                  <label className="fus-inline-label">{t('followUpSequences.stepAction')}<SelectField value={step.action} onChange={(e) => updateStep(step.id, { action: e.target.value as 'message' | 'task' })}>{ACTIONS.map((a) => <option key={a} value={a}>{t(`followUpSequences.actions.${a}`)}</option>)}</SelectField></label>
                  {steps.length > 1 && <Button type="button" variant="ghost" onClick={() => removeStep(step.id)} aria-label={t('common.remove')}><Trash2 size={13} /></Button>}
                </div>
                {step.action === 'message' && <label className="fus-template-label">{t('followUpSequences.stepMessage')}<TextareaField value={step.messageTemplate} onChange={(e) => updateStep(step.id, { messageTemplate: e.target.value })} rows={3} maxLength={2000} required /></label>}
                {step.action === 'task' && <div className="fus-task-fields"><label>{t('followUpSequences.stepTaskTitle')}<TextField value={step.taskTitle} onChange={(e) => updateStep(step.id, { taskTitle: e.target.value })} minLength={1} maxLength={200} required /></label><label>{t('followUpSequences.stepTaskType')}<SelectField value={step.taskType} onChange={(e) => updateStep(step.id, { taskType: e.target.value })}>{TASK_TYPES.map((tt) => <option key={tt} value={tt}>{t(`taskTypes.${tt}`)}</option>)}</SelectField></label></div>}
              </div>
            ))}
            {steps.length < 20 && <Button type="button" onClick={addStep}><Plus size={14} aria-hidden="true" />{t('followUpSequences.addStep')}</Button>}
          </fieldset>

          <div className="fus-form-actions">
            <Button type="button" onClick={() => setCreateOpen(false)}>{t('common.cancel')}</Button>
            <Button type="submit" variant="primary" disabled={busy}>{busy ? t('common.saving') : t('followUpSequences.create')}</Button>
          </div>
        </form>
      </Modal>

      {confirmDeleteId && (
        <Modal open={!!confirmDeleteId} onOpenChange={(open) => { if (!open) setConfirmDeleteId(null) }} title={t('followUpSequences.confirmDeleteTitle')} description={t('followUpSequences.confirmDeleteDescription')} closeLabel={t('common.cancel')}>
          <div className="fus-confirm-actions">
            <Button onClick={() => setConfirmDeleteId(null)}>{t('common.cancel')}</Button>
            <Button variant="destructive" disabled={!!deletingId} onClick={() => void deleteSequence(confirmDeleteId)}>{t('common.delete')}</Button>
          </div>
        </Modal>
      )}
    </div>
  )
}
