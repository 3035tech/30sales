import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from './Button'
import { Modal } from './Modal'
import { notifySystemAlert, SYSTEM_ALERT_KIND } from './SystemAlert'
import './ConfirmDialog.css'

type ConfirmDialogProps = {
  open: boolean
  title: string
  description: string
  confirmLabel: string
  pendingLabel?: string
  cancelLabel: string
  closeLabel: string
  onOpenChange: (open: boolean) => void
  onConfirm: () => void | boolean | Promise<void | boolean>
  destructive?: boolean
}

export function ConfirmDialog({ open, title, description, confirmLabel, pendingLabel, cancelLabel, closeLabel, onOpenChange, onConfirm, destructive = false }: ConfirmDialogProps) {
  const { t } = useTranslation()
  const [saving, setSaving] = useState(false)

  const confirmSelection = async () => {
    setSaving(true)
    try {
      const confirmed = await onConfirm()
      if (confirmed !== false) onOpenChange(false)
    } catch {
      notifySystemAlert(SYSTEM_ALERT_KIND.error, t('errors.requestFailed'))
    } finally {
      setSaving(false)
    }
  }

  return <Modal open={open} onOpenChange={(nextOpen) => { if (!saving) onOpenChange(nextOpen) }} title={title} description={description} closeLabel={closeLabel} className="ui-confirm-dialog">
    <div className="ui-confirm-actions">
      <Button type="button" disabled={saving} onClick={() => onOpenChange(false)}>{cancelLabel}</Button>
      <Button type="button" variant={destructive ? 'danger' : 'primary'} disabled={saving} onClick={() => void confirmSelection()}>{saving && pendingLabel ? pendingLabel : confirmLabel}</Button>
    </div>
  </Modal>
}
