import { useEffect, useState } from 'react'
import { Plus, Trash2, ChevronDown, ChevronUp, Repeat2, Users, Square, Sparkles } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button, NumericField, SelectField, TextField } from '../components/ui/FormControls'
import { Modal } from '../components/ui/Modal'
import { WorkspaceState } from '../components/ui/WorkspaceState'
import { notifySystemAlert, SYSTEM_ALERT_KIND } from '../components/ui/SystemAlert'
import { api, TASK_TYPES, type FollowUpEnrollmentDto, type FollowUpSequenceDto } from '../lib/api'
import { formatOperationDateTime } from '../lib/dateTime'
import i18n from '../lib/i18n'
import './FollowUpSequencesWorkspace.css'

const SEQUENCE_TASK_TYPES = TASK_TYPES.filter((t) => t !== 'google_meet')
const ACTIONS = ['message', 'task'] as const

type DraftStep = {
  id: string
  delayDays: number
  action: 'message' | 'task'
  taskTitle: string
  taskType: string
}

function newDraftStep(overrides?: Partial<DraftStep>): DraftStep {
  return { id: crypto.randomUUID(), delayDays: 1, action: 'message', taskTitle: '', taskType: 'call', ...overrides }
}

type EnrollmentPanel = { sequenceId: string; enrollments: FollowUpEnrollmentDto[] | null; loading: boolean; error: boolean; total: number }

export function FollowUpSequencesWorkspace() {
  const { t } = useTranslation()
  const [sequences, setSequences] = useState<FollowUpSequenceDto[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [expandedTab, setExpandedTab] = useState<'steps' | 'enrollments'>('steps')
  const [enrollmentPanels, setEnrollmentPanels] = useState<Map<string, EnrollmentPanel>>(new Map())
  const [stoppingEnrollmentId, setStoppingEnrollmentId] = useState<string | null>(null)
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

  const loadEnrollments = async (sequenceId: string) => {
    setEnrollmentPanels((prev) => { const next = new Map(prev); next.set(sequenceId, { sequenceId, enrollments: null, loading: true, error: false, total: 0 }); return next })
    try {
      const result = await api.followUps.listEnrollments({ sequenceId, limit: 25, offset: 0 })
      setEnrollmentPanels((prev) => { const next = new Map(prev); next.set(sequenceId, { sequenceId, enrollments: result.data, loading: false, error: false, total: result.pagination.total }); return next })
    } catch {
      setEnrollmentPanels((prev) => { const next = new Map(prev); next.set(sequenceId, { sequenceId, enrollments: null, loading: false, error: true, total: 0 }); return next })
    }
  }

  const switchToEnrollments = (sequenceId: string) => {
    setExpandedTab('enrollments')
    if (!enrollmentPanels.has(sequenceId)) void loadEnrollments(sequenceId)
  }

  const stopEnrollment = async (enrollmentId: string, sequenceId: string) => {
    setStoppingEnrollmentId(enrollmentId)
    try {
      await api.followUps.stopEnrollment(enrollmentId)
      setEnrollmentPanels((prev) => {
        const panel = prev.get(sequenceId)
        if (!panel) return prev
        const next = new Map(prev)
        next.set(sequenceId, { ...panel, enrollments: panel.enrollments?.map((e) => e.id === enrollmentId ? { ...e, status: 'stopped' as const } : e) ?? null, total: panel.total })
        return next
      })
    } catch { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('followUpSequences.stopEnrollmentFailed')) }
    finally { setStoppingEnrollmentId(null) }
  }

  const openCreate = () => { setName(''); setSteps([newDraftStep()]); setCreateOpen(true) }

  const addStep = () => setSteps((prev) => [...prev, newDraftStep({ delayDays: prev.at(-1)?.delayDays ?? 1, action: 'message' })])
  const removeStep = (id: string) => setSteps((prev) => prev.length > 1 ? prev.filter((s) => s.id !== id) : prev)
  const updateStep = (id: string, patch: Partial<DraftStep>) => setSteps((prev) => prev.map((s) => s.id === id ? { ...s, ...patch } : s))

  const createSequence = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!name.trim() || steps.some((s) => s.action === 'task' && !s.taskTitle.trim())) return
    setBusy(true)
    try {
      const created = await api.followUps.createSequence({
        name: name.trim(),
        steps: steps.map((s, i) => ({
          stepOrder: i + 1,
          delayDays: s.delayDays,
          action: s.action,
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
        <div className="fus-header-text">
          <h1><Repeat2 size={20} aria-hidden="true" />{t('followUpSequences.title')}</h1>
          <p className="fus-header-desc">{t('followUpSequences.headerDesc')}</p>
        </div>
        <Button variant="primary" onClick={openCreate}><Plus size={15} aria-hidden="true" />{t('followUpSequences.create')}</Button>
      </div>

      {sequences.length === 0
        ? <WorkspaceState kind="empty" message={t('followUpSequences.empty')} />
        : <ul className="fus-list">
            {sequences.map((seq) => (
              <li key={seq.id} className="fus-item">
                <div className="fus-item-header">
                  <button type="button" className="fus-item-toggle" onClick={() => { const next = expandedId === seq.id ? null : seq.id; setExpandedId(next); if (next) setExpandedTab('steps') }} aria-expanded={expandedId === seq.id}>
                    {expandedId === seq.id ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
                    <strong>{seq.name}</strong>
                    <span className="fus-step-count">{t('followUpSequences.stepCount', { count: seq.steps.length })}</span>
                  </button>
                  <Button variant="quiet" disabled={deletingId === seq.id} onClick={() => setConfirmDeleteId(seq.id)} aria-label={t('followUpSequences.delete')}><Trash2 size={14} aria-hidden="true" /></Button>
                </div>
                {expandedId === seq.id && (
                  <div className="fus-expanded">
                    <div className="fus-tabs" role="tablist">
                      <button type="button" role="tab" aria-selected={expandedTab === 'steps'} className={expandedTab === 'steps' ? 'is-active' : ''} onClick={() => setExpandedTab('steps')}>{t('followUpSequences.tabSteps')}</button>
                      <button type="button" role="tab" aria-selected={expandedTab === 'enrollments'} className={expandedTab === 'enrollments' ? 'is-active' : ''} onClick={() => switchToEnrollments(seq.id)}><Users size={13} aria-hidden="true" />{t('followUpSequences.tabEnrollments')}</button>
                    </div>
                    {expandedTab === 'steps' && (
                      <ol className="fus-steps">
                        {seq.steps.sort((a, b) => a.stepOrder - b.stepOrder).map((step, i, arr) => (
                          <li key={step.id} className="fus-step">
                            <div className="fus-step-spine">
                              <span className="fus-step-num">{i + 1}</span>
                              {i < arr.length - 1 && <span className="fus-step-line" aria-hidden="true" />}
                            </div>
                            <div className="fus-step-content">
                              <div className="fus-step-meta">
                                <strong>{t(`followUpSequences.actions.${step.action}`)}</strong>
                                <span className="fus-step-delay">{t('followUpSequences.afterDays', { count: step.delayDays })}</span>
                              </div>
                              {step.action === 'message' && (
                                <p className="fus-step-preview fus-step-preview-ai">
                                  <Sparkles size={11} aria-hidden="true" />{t('followUpSequences.aiMessageShort')}
                                </p>
                              )}
                              {step.action === 'task' && step.taskTitle && (
                                <p className="fus-step-preview">{step.taskTitle} · {t(`taskTypes.${step.taskType}`)}</p>
                              )}
                            </div>
                          </li>
                        ))}
                      </ol>
                    )}
                    {expandedTab === 'enrollments' && (() => {
                      const panel = enrollmentPanels.get(seq.id)
                      if (!panel || panel.loading) return <WorkspaceState kind="loading" compact message={t('common.loading')} />
                      if (panel.error) return <WorkspaceState kind="error" compact message={t('followUpSequences.enrollmentsLoadFailed')}><Button onClick={() => void loadEnrollments(seq.id)}>{t('platform.retry')}</Button></WorkspaceState>
                      if (!panel.enrollments || panel.enrollments.length === 0) return <WorkspaceState kind="empty" compact message={t('followUpSequences.enrollmentsEmpty')} />
                      return (
                        <ul className="fus-enrollments">
                          {panel.enrollments.map((enrollment) => (
                            <li key={enrollment.id} className="fus-enrollment">
                              <div className="fus-enrollment-info">
                                <strong>{enrollment.accountName}</strong>
                                {enrollment.contactName && <small>{enrollment.contactName}</small>}
                                <div className="fus-enrollment-row">
                                  <span className={`fus-enrollment-status is-${enrollment.status}`}>{t(`followUpSequences.enrollmentStatuses.${enrollment.status}`)}</span>
                                  <span className="fus-enrollment-progress">{t('followUpSequences.enrollmentProgress', { current: enrollment.currentStep, total: enrollment.totalSteps })}</span>
                                  {enrollment.nextStepAt && <span className="fus-enrollment-next">{t('followUpSequences.enrollmentNextStep', { date: formatOperationDateTime(enrollment.nextStepAt, i18n.language, { dateStyle: 'medium' }) })}</span>}
                                </div>
                              </div>
                              {enrollment.status === 'active' && (
                                <Button type="button" variant="quiet" disabled={stoppingEnrollmentId === enrollment.id} aria-busy={stoppingEnrollmentId === enrollment.id} aria-label={t('followUpSequences.stopEnrollmentFor', { account: enrollment.accountName })} onClick={() => void stopEnrollment(enrollment.id, seq.id)}>
                                  <Square size={13} aria-hidden="true" />{t('followUpSequences.stopEnrollment')}
                                </Button>
                              )}
                            </li>
                          ))}
                          {panel.total > (panel.enrollments?.length ?? 0) && (
                            <li className="fus-enrollments-more"><small>{t('followUpSequences.enrollmentsMore', { count: panel.total - (panel.enrollments?.length ?? 0) })}</small></li>
                          )}
                        </ul>
                      )
                    })()}
                  </div>
                )}
              </li>
            ))}
          </ul>
      }

      <Modal open={createOpen} onOpenChange={setCreateOpen} title={t('followUpSequences.createTitle')} description={t('followUpSequences.createDescription')} closeLabel={t('common.cancel')} className="fus-create-modal">
        <form className="fus-create-form" onSubmit={(event) => void createSequence(event)}>
          <label className="fus-field-label">
            {t('followUpSequences.nameLabel')}
            <TextField value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={100} required placeholder={t('followUpSequences.namePlaceholder')} />
          </label>

          <div className="fus-steps-builder">
            <p className="fus-steps-legend">{t('followUpSequences.stepsLabel')}</p>
            {steps.map((step, i) => (
              <div key={step.id} className="fus-step-draft">
                <div className="fus-step-draft-header">
                  <span className="fus-step-num fus-step-num-draft">{i + 1}</span>
                  <label className="fus-inline-label">
                    {t('followUpSequences.stepAction')}
                    <SelectField value={step.action} onChange={(e) => updateStep(step.id, { action: e.target.value as 'message' | 'task' })}>
                      {ACTIONS.map((a) => <option key={a} value={a}>{t(`followUpSequences.actions.${a}`)}</option>)}
                    </SelectField>
                  </label>
                  <label className="fus-inline-label">
                    {t('followUpSequences.stepDelayDays')}
                    <NumericField value={step.delayDays} onValueChange={(v) => updateStep(step.id, { delayDays: v ?? 1 })} mode="integer" min={1} max={365} required />
                  </label>
                  {steps.length > 1 && (
                    <Button type="button" variant="quiet" className="fus-remove-step" onClick={() => removeStep(step.id)} aria-label={t('common.remove')}>
                      <Trash2 size={13} />
                    </Button>
                  )}
                </div>
                {step.action === 'message' && (
                  <div className="fus-ai-message-info">
                    <Sparkles size={13} aria-hidden="true" />
                    <span>{t('followUpSequences.aiMessageInfo')}</span>
                  </div>
                )}
                {step.action === 'task' && (
                  <div className="fus-task-fields">
                    <label>
                      {t('followUpSequences.stepTaskTitle')}
                      <TextField value={step.taskTitle} onChange={(e) => updateStep(step.id, { taskTitle: e.target.value })} minLength={1} maxLength={200} required />
                    </label>
                    <label>
                      {t('followUpSequences.stepTaskType')}
                      <SelectField value={step.taskType} onChange={(e) => updateStep(step.id, { taskType: e.target.value })}>
                        {SEQUENCE_TASK_TYPES.map((tt) => <option key={tt} value={tt}>{t(`taskTypes.${tt}`)}</option>)}
                      </SelectField>
                    </label>
                  </div>
                )}
              </div>
            ))}
            {steps.length < 20 && (
              <Button type="button" variant="quiet" className="fus-add-step-btn" onClick={addStep}>
                <Plus size={14} aria-hidden="true" />{t('followUpSequences.addStep')}
              </Button>
            )}
          </div>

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
            <Button variant="danger" disabled={!!deletingId} onClick={() => void deleteSequence(confirmDeleteId)}>{t('common.delete')}</Button>
          </div>
        </Modal>
      )}
    </div>
  )
}
