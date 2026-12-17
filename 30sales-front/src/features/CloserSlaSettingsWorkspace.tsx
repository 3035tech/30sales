import { Button, CheckboxField, NumericField } from '../components/ui/FormControls'
import { useEffect, useState } from 'react'
import { Save } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { WorkspaceState } from '../components/ui/WorkspaceState'
import { notifySystemAlert, SYSTEM_ALERT_KIND } from '../components/ui/SystemAlert'
import { api, type CloserEventSlaSettingsDto } from '../lib/api'
import './CloserSlaSettingsWorkspace.css'

export function CloserSlaSettingsWorkspace() {
  const { t } = useTranslation()
  const [settings, setSettings] = useState<CloserEventSlaSettingsDto | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    api.closerEvents.slaSettings().then((result) => { if (active) setSettings(result) })
      .catch(() => { if (active) setError(t('closerSlaSettings.loadFailed')) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [t])

  const updateTarget = (eventType: CloserEventSlaSettingsDto['policies'][number]['eventType'], targetMinutes: number | null) => {
    setSettings((current) => current ? { ...current, policies: current.policies.map((policy) => policy.eventType === eventType ? { ...policy, targetMinutes, escalateToManagers: targetMinutes === null ? false : policy.escalateToManagers } : policy) } : current)
  }

  const updateEscalation = (eventType: CloserEventSlaSettingsDto['policies'][number]['eventType'], escalateToManagers: boolean) => {
    setSettings((current) => current ? { ...current, policies: current.policies.map((policy) => policy.eventType === eventType ? { ...policy, escalateToManagers } : policy) } : current)
  }

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!settings) return
    setSaving(true); setError('')
    try {
      const result = await api.closerEvents.saveSlaSettings({ policies: settings.policies })
      setSettings(result); notifySystemAlert(SYSTEM_ALERT_KIND.success, t('closerSlaSettings.saved'))
    } catch { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('closerSlaSettings.saveFailed')) }
    finally { setSaving(false) }
  }

  return <section className="closer-sla-page">
    <header><p className="eyebrow">{t('closerSlaSettings.eyebrow')}</p><h2>{t('closerSlaSettings.title')}</h2><p className="muted">{t('closerSlaSettings.description')}</p><p className="closer-sla-scope-hint">{t('closerSlaSettings.scopeHint')}</p></header>
    {loading ? <div className="closer-sla-panel closer-sla-sk-panel" aria-hidden="true">
      {Array.from({ length: 3 }, (_, i) => <div key={i} className="closer-sla-row">
        <div className="closer-sla-event"><span className="skeleton cls-sk-name" style={{ width: `${[65, 80, 55][i]}%` }} /><span className="skeleton cls-sk-desc" style={{ width: `${[82, 70, 90][i]}%` }} /></div>
        <div className="closer-sla-control"><div><span className="skeleton cls-sk-label" /><span className="skeleton cls-sk-input" /></div><div><span className="skeleton cls-sk-label" /><span className="skeleton cls-sk-check" /></div></div>
      </div>)}
    </div> : settings ? <form className="closer-sla-panel" onSubmit={(event) => void save(event)}>
      {settings.policies.map((policy) => <div className="closer-sla-row" key={policy.eventType}>
        <div className="closer-sla-event"><strong>{t(`closerSlaSettings.eventTypes.${policy.eventType}`)}</strong><small>{t(`closerSlaSettings.eventDescriptions.${policy.eventType}`)}</small></div>
        <div className="closer-sla-control">
          <label className="closer-sla-target"><span>{t('closerSlaSettings.targetLabel')}</span><span className="closer-sla-target-input"><NumericField aria-label={`${t(`closerSlaSettings.eventTypes.${policy.eventType}`)} · ${t('closerSlaSettings.targetLabel')}`} mode="integer" min={1} max={10080} step={1} disabled={!settings.canManage || saving} value={policy.targetMinutes} placeholder={t('closerSlaSettings.disabled')} onValueChange={(value) => updateTarget(policy.eventType, value)} /><span>{t('closerSlaSettings.minutes')}</span></span></label>
          <label className="closer-sla-escalation"><span className="closer-sla-checkbox-label"><CheckboxField checked={policy.escalateToManagers} disabled={!settings.canManage || saving || policy.targetMinutes === null} onChange={(event) => updateEscalation(policy.eventType, event.target.checked)} />{t('closerSlaSettings.escalateToManagers')}</span></label>
        </div>
      </div>)}
      {!settings.canManage && <p className="notice">{t('closerSlaSettings.managerOnly')}</p>}
      {settings.canManage && <div className="closer-sla-footer"><Button variant="primary" type="submit" disabled={saving}>{saving ? t('closerSlaSettings.saving') : <><Save size={15} />{t('closerSlaSettings.save')}</>}</Button></div>}
      {error && <WorkspaceState kind="error" compact message={error} />}
    </form> : <WorkspaceState kind="error" message={error || t('closerSlaSettings.loadFailed')} />}
  </section>
}
