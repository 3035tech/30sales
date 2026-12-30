import { Fragment, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AlertTriangle, ArrowUpRight, CalendarClock, Check, CheckCircle2, ChevronDown, CircleDollarSign, CircleX, Copy, Download, Eye, FileText, History, Layers3, LayoutGrid, LockKeyhole, Mail, MessageSquarePlus, MessageSquareText, Paperclip, Pencil, Phone, PhoneMissed, Save, Send, Sparkles, TrendingUp, Trash2, UserRound, Video } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { api, TASK_TYPES, type ActivityDto, type ActivityType, type LeadAssigneeDto, type MessageDto, type OpportunityAssigneeDto, type OpportunityAttachmentDto, type OpportunityCommitmentDto, type OpportunityConversationContextDto, type OpportunityDto, type OpportunityHandoffDto, type OpportunityHistoryDto, type OpportunityTimelineTaskDto, type OpportunityProposalDto, type OpportunityStage, type PipelineStageDto, type PipelinesDto, type ProposalEditorNode, type TaskDto } from '../../lib/api'
import { ApiError } from '../../lib/api/request'
import { OPERATION_TIME_ZONE, dateTimeInputInOperationTimeZone, formatOperationDate, formatOperationDateTime, instantFromOperationDateTimeInput, operationDateKey, operationDayBoundary } from '../../lib/dateTime'
import { Button, CalendarField, CurrencyField, FileField, IconButton, NumericField, SelectField, TextField, TextareaField } from '../../components/ui/FormControls'
import { WorkspaceState } from '../../components/ui/WorkspaceState'
import { Modal } from '../../components/ui/Modal'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { Tabs } from '../../components/ui/TabList'
import { displayValue } from '../../lib/formatters'
import { isValidCnpj } from '../../lib/brazilianDocuments'
import { ACCOUNT_BANKS, ACCOUNT_INDUSTRIES, ACCOUNT_PROFILE_EMPTY_VALUE } from '../../lib/accountConstants'

const ProposalRichEditor = lazy(() => import('../ProposalRichEditor').then((module) => ({ default: module.ProposalRichEditor })))

type OpportunityModalTab = 'overview' | 'history' | 'proposals' | 'attachments' | 'edit' | 'move'
const OPPORTUNITY_MODAL_TAB = { overview: 'overview', history: 'history', proposals: 'proposals', attachments: 'attachments', edit: 'edit', move: 'move' } as const satisfies Record<OpportunityModalTab, OpportunityModalTab>
const OPPORTUNITY_MODAL_TAB_ORDER: readonly OpportunityModalTab[] = ['overview', 'history', 'proposals', 'attachments', 'edit', 'move']
export const terminal = (stage: OpportunityStage) => stage === 'won' || stage === 'lost'
const DAY_MS = 86_400_000
function opportunityHealth(opportunity: OpportunityDto): 'attention' | 'risk' | null {
  if (terminal(opportunity.stage)) return null
  const now = Date.now()
  const noNextAction = !opportunity.nextAction
  const lastActivityAge = opportunity.lastActivity
    ? now - new Date(opportunity.lastActivity.occurredAt).getTime()
    : Infinity
  if (noNextAction || lastActivityAge > 14 * DAY_MS) return 'risk'
  const nextActionOverdue = opportunity.nextActionAt ? new Date(opportunity.nextActionAt).getTime() < now : false
  const staleInStage = now - new Date(opportunity.stageChangedAt).getTime() > 7 * DAY_MS
  if (nextActionOverdue || staleInStage) return 'attention'
  return null
}
const activityTypes: ActivityType[] = ['call', 'meeting', 'email', 'message', 'task', 'note', 'research']
const UNASSIGNED_OWNER_VALUE = '__unassigned__'
function isActivityType(value: string): value is ActivityType { return activityTypes.some((option) => option === value) }
function localDateTime(value?: string) {
  return dateTimeInputInOperationTimeZone(value ?? new Date().toISOString())
}

export function OpportunityContactLinks({ email, phone, emailLabel, phoneLabel }: { email: string | null; phone: string | null; emailLabel: string; phoneLabel: string }) {
  const safeEmail = displayValue(email)
  const safePhone = displayValue(phone)
  if (!safeEmail && !safePhone) return null
  const telephone = safePhone?.replace(/[^\d+]/g, '')
  return <span className="pipeline-contact-links">
    {safeEmail && <a href={`mailto:${safeEmail}`} aria-label={emailLabel}><Mail size={13} aria-hidden="true" /><span>{safeEmail}</span></a>}
    {telephone && safePhone && <a href={`tel:${telephone}`} aria-label={phoneLabel}><Phone size={13} aria-hidden="true" /><span>{safePhone}</span></a>}
  </span>
}

function OpportunityProposals({ opportunity, onUpdated }: { opportunity: OpportunityDto; onUpdated: () => void }) {
  const { t, i18n } = useTranslation()
  const [items, setItems] = useState<OpportunityProposalDto[] | null>(null)
  const [amount, setAmount] = useState<number | null>(null)
  const [currency, setCurrency] = useState('BRL')
  const [billingTerm, setBillingTerm] = useState<OpportunityProposalDto['billingTerm']>('monthly')
  const [proposalDocument, setDocument] = useState<ProposalEditorNode>(() => ({ type: 'doc', content: [
    { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: t('proposalEditor.title') }] },
    { type: 'paragraph', content: [{ type: 'text', text: t('proposalEditor.intro') }] },
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: t('proposalEditor.solutionHeading') }] },
    { type: 'paragraph', content: [{ type: 'text', text: '{{opportunity.name}}' }] },
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: t('proposalEditor.scopeHeading') }] },
    { type: 'paragraph' },
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: t('proposalEditor.termsHeading') }] },
    { type: 'paragraph', content: [{ type: 'text', text: `${t('pipeline.proposalAmount')}: {{proposal.amount}}` }] },
    { type: 'paragraph', content: [{ type: 'text', text: `${t('pipeline.proposalBillingTerm')}: {{proposal.billing_term}}` }] },
  ] }))
  const [proposalTemplateVersion, setProposalTemplateVersion] = useState<number | null>(null)
  const [proposalTemplateLoading, setProposalTemplateLoading] = useState(true)
  const [proposalTemplateError, setProposalTemplateError] = useState(false)
  const [sentAt, setSentAt] = useState(localDateTime())
  const [file, setFile] = useState<File | null>(null)
  const [fileValidationError, setFileValidationError] = useState<'tooLarge' | 'invalid' | null>(null)
  const [saving, setSaving] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [previewFailed, setPreviewFailed] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [submitError, setSubmitError] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const load = useCallback(async () => {
    setLoadError(false)
    try { setItems(await api.opportunities.proposals.list(opportunity.id)) }
    catch { setLoadError(true) }
  }, [opportunity.id])
  useEffect(() => {
    let active = true
    setProposalTemplateLoading(true)
    setProposalTemplateError(false)
    void api.opportunities.proposals.template(opportunity.id).then((template) => {
      if (!active) return
      setProposalTemplateVersion(template.version)
      if (template.document) setDocument(template.document)
    }).catch(() => { if (active) { setProposalTemplateVersion(null); setProposalTemplateError(true) } }).finally(() => { if (active) setProposalTemplateLoading(false) })
    return () => { active = false }
  }, [opportunity.id])
  useEffect(() => { void load() }, [load])
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl) }, [previewUrl])
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); if (amount === null || !file) return
    setSaving(true); setSubmitError(false)
    try {
      const proposal = await api.opportunities.proposals.create(opportunity.id, { amount: String(amount), currency, billingTerm, sentAt: instantFromOperationDateTimeInput(sentAt), file })
      setItems((current) => [proposal, ...(current ?? [])]); setFile(null); setAmount(null); if (fileInputRef.current) fileInputRef.current.value = ''; onUpdated()
    } catch { setSubmitError(true) } finally { setSaving(false) }
  }
  const generate = async (event: React.FormEvent) => {
    event.preventDefault(); if (amount === null) return
    setGenerating(true); setSubmitError(false)
    try {
      const proposal = await api.opportunities.proposals.generate(opportunity.id, { amount: String(amount), currency, billingTerm, locale: i18n.resolvedLanguage === 'pt-BR' ? 'pt-BR' : 'en', document: proposalDocument, templateVersion: proposalTemplateVersion })
      setItems((current) => [proposal, ...(current ?? [])]); onUpdated()
    } catch { setSubmitError(true) } finally { setGenerating(false) }
  }
  const preview = async () => {
    if (amount === null) return
    setPreviewLoading(true); setPreviewFailed(false)
    try {
      const blob = await api.opportunities.proposals.preview(opportunity.id, { amount: String(amount), currency, billingTerm, locale: i18n.resolvedLanguage === 'pt-BR' ? 'pt-BR' : 'en', document: proposalDocument, templateVersion: proposalTemplateVersion })
      setPreviewUrl(URL.createObjectURL(blob))
    } catch { setPreviewFailed(true) } finally { setPreviewLoading(false) }
  }
  const download = async (proposal: OpportunityProposalDto) => {
    try { const blob = await api.opportunities.proposals.download(opportunity.id, proposal.id); const url = URL.createObjectURL(blob); const anchor = document.createElement('a'); anchor.href = url; anchor.download = proposal.fileName; anchor.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000) } catch { setSubmitError(true) }
  }
  const markSent = async (proposal: OpportunityProposalDto) => {
    try { const updated = await api.opportunities.proposals.markSent(opportunity.id, proposal.id); setItems((current) => current?.map((item) => item.id === updated.id ? updated : item) ?? [updated]); onUpdated() }
    catch { setSubmitError(true) }
  }
  return <><section className="opportunity-proposals"><h4>{t('pipeline.proposals')}</h4>
    {items === null && !loadError && <p className="opportunity-proposal-state" role="status">{t('pipeline.proposalLoading')}</p>}
    {loadError && <div className="opportunity-proposal-state opportunity-proposal-error" role="alert"><span>{t('pipeline.proposalLoadError')}</span><Button type="button" onClick={() => void load()}>{t('platform.retry')}</Button></div>}
    {items?.length === 0 && <p className="opportunity-proposal-state">{t('pipeline.proposalEmpty')}</p>}
    {items && items.length > 0 && <ol className="opportunity-proposal-list">{items.map((proposal) => <li className="opportunity-proposal-row" key={proposal.id}><span className="opportunity-proposal-main"><strong>{new Intl.NumberFormat(i18n.language, { style: 'currency', currency: proposal.currency }).format(Number(proposal.amount))}</strong><span>{t('pipeline.proposalVersion', { version: proposal.version })} · {t(`pipeline.billingTerms.${proposal.billingTerm}`)} · {t(`proposalEditor.status.${proposal.status}`)}</span><small>{t('pipeline.proposalSentBy', { name: proposal.createdByName })} · {formatOperationDateTime(proposal.sentAt ?? proposal.createdAt, i18n.language)}</small><small className="opportunity-proposal-filename">{proposal.fileName}</small></span><span className="opportunity-proposal-actions"><Button type="button" onClick={() => void download(proposal)}>{t('pipeline.proposalDownload')}</Button>{proposal.status === 'generated' && opportunity.canUpdate && <Button type="button" onClick={() => void markSent(proposal)}>{t('proposalEditor.markSent')}</Button>}</span></li>)}</ol>}
    {submitError && <p className="error" role="alert">{t('pipeline.proposalSaveError')}</p>}{fileValidationError && <p className="error" role="alert">{t(`pipeline.proposalFileErrors.${fileValidationError}`)}</p>}
    {fileValidationError && <p className="error" role="alert">{t(`pipeline.proposalFileErrors.${fileValidationError}`)}</p>}
    {previewFailed && <p className="error" role="alert">{t('proposalEditor.previewError')}</p>}
    {proposalTemplateError && <div className="opportunity-proposal-state opportunity-proposal-error" role="alert"><span>{t('proposalProfile.templateLoadError')}</span><Button type="button" onClick={() => { setProposalTemplateLoading(true); setProposalTemplateError(false); void api.opportunities.proposals.template(opportunity.id).then((template) => { setProposalTemplateVersion(template.version); if (template.document) setDocument(template.document) }).catch(() => setProposalTemplateError(true)).finally(() => setProposalTemplateLoading(false)) }}>{t('platform.retry')}</Button></div>}
    {opportunity.canUpdate && <><form className="opportunity-proposal-form opportunity-proposal-generator" onSubmit={(event) => void generate(event)}><div className="opportunity-proposal-form-heading"><strong>{t('proposalEditor.generatorTitle')}</strong><span>{t('proposalEditor.generatorHint')}</span></div><p className="business-line-template-version" role="status">{proposalTemplateLoading ? t('proposalEditor.templateLoading') : proposalTemplateVersion ? t('proposalEditor.templateVersion', { version: proposalTemplateVersion }) : t('proposalEditor.templateDefault')}</p><div className="opportunity-proposal-fields"><label>{t('pipeline.proposalAmount')}<CurrencyField currency={currency} min={0.01} max={999_999_999_999.99} value={amount} onValueChange={setAmount} required /></label><label>{t('pipeline.proposalCurrency')}<TextField value={currency} onChange={(event) => setCurrency(event.target.value.replace(/[^a-zA-Z]/g, '').slice(0, 3).toUpperCase())} pattern="[A-Za-z]{3}" minLength={3} maxLength={3} required /></label><label>{t('pipeline.proposalBillingTerm')}<SelectField value={billingTerm} onChange={(event) => { if (['monthly', 'quarterly', 'annual', 'one_time'].includes(event.target.value)) setBillingTerm(event.target.value as OpportunityProposalDto['billingTerm']) }}>{(['monthly', 'quarterly', 'annual', 'one_time'] as const).map((term) => <option key={term} value={term}>{t(`pipeline.billingTerms.${term}`)}</option>)}</SelectField></label></div><Suspense fallback={<div className="opp-sk-editor" aria-hidden="true"><span className="skeleton opp-sk-editor-block" /></div>}><ProposalRichEditor initialContent={proposalDocument} onChange={setDocument} /></Suspense><div className="opportunity-proposal-submit-row"><Button type="button" disabled={previewLoading || amount === null} onClick={() => void preview()}>{previewLoading ? t('proposalEditor.previewLoading') : <><Eye size={16} aria-hidden="true" />{t('proposalEditor.preview')}</>}</Button><Button variant="primary" type="submit" disabled={generating || amount === null}>{generating ? t('common.saving') : t('proposalEditor.generate')}</Button></div></form><form className="opportunity-proposal-form" onSubmit={(event) => void submit(event)}><div className="opportunity-proposal-form-heading"><strong>{t('pipeline.proposalAddTitle')}</strong><span>{t('pipeline.proposalAddHint')}</span></div><div className="opportunity-proposal-fields"><label>{t('pipeline.proposalAmount')}<CurrencyField currency={currency} min={0.01} max={999_999_999_999.99} value={amount} onValueChange={setAmount} required /></label><label>{t('pipeline.proposalCurrency')}<TextField value={currency} onChange={(event) => setCurrency(event.target.value.replace(/[^a-zA-Z]/g, '').slice(0, 3).toUpperCase())} pattern="[A-Za-z]{3}" minLength={3} maxLength={3} required /></label><label>{t('pipeline.proposalBillingTerm')}<SelectField value={billingTerm} onChange={(event) => { if (['monthly', 'quarterly', 'annual', 'one_time'].includes(event.target.value)) setBillingTerm(event.target.value as OpportunityProposalDto['billingTerm']) }}>{(['monthly', 'quarterly', 'annual', 'one_time'] as const).map((term) => <option key={term} value={term}>{t(`pipeline.billingTerms.${term}`)}</option>)}</SelectField></label><label>{t('pipeline.proposalSentAt')}<CalendarField mode="datetime-local" value={sentAt} onValueChange={setSentAt} required /></label></div><label className="opportunity-proposal-file-label">{t('pipeline.proposalFile')}<input ref={fileInputRef} type="file" accept="application/pdf,.pdf" required onChange={(event) => { const selected = event.target.files?.[0] ?? null; setFileValidationError(null); if (selected && selected.size > 16 * 1024 * 1024) { setFile(null); setFileValidationError('tooLarge'); event.target.value = ''; return } if (selected && (!selected.name.toLocaleLowerCase().endsWith('.pdf') || (selected.type && selected.type !== 'application/pdf'))) { setFile(null); setFileValidationError('invalid'); event.target.value = ''; return } setFile(selected) }} /><small>{file?.name ?? t('pipeline.proposalFileHint')}</small></label><Button variant="primary" className="opportunity-proposal-submit" type="submit" disabled={saving || amount === null || !file}>{saving ? t('common.saving') : t('pipeline.proposalSave')}</Button></form></>}
  </section><Modal open={previewUrl !== null} onOpenChange={(open) => { if (!open) setPreviewUrl(null) }} title={t('proposalEditor.previewTitle')} description={t('proposalEditor.previewHint')} closeLabel={t('common.close')} className="proposal-preview-modal">{previewUrl && <iframe className="proposal-preview-frame" title={t('proposalEditor.previewTitle')} src={previewUrl} />}</Modal></>
}

function OpportunityAttachments({ opportunity, canAdd }: { opportunity: OpportunityDto; canAdd: boolean }) {
  const { t, i18n } = useTranslation()
  const [attachments, setAttachments] = useState<OpportunityAttachmentDto[] | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [uploadError, setUploadError] = useState(false)
  const [fileError, setFileError] = useState<'invalid' | 'tooLarge' | null>(null)
  const [downloadError, setDownloadError] = useState(false)
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  const [attachmentToDelete, setAttachmentToDelete] = useState<OpportunityAttachmentDto | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState(false)
  const load = useCallback(() => { setLoadError(false); return api.opportunities.attachments.list(opportunity.id).then(setAttachments).catch(() => setLoadError(true)) }, [opportunity.id])
  useEffect(() => { void load() }, [load])
  const upload = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!file) return
    setBusy(true); setUploadError(false)
    try { const added = await api.opportunities.attachments.add(opportunity.id, file); setAttachments((current) => [added, ...(current ?? [])]); setFile(null); setFileError(null); if (fileInputRef.current) fileInputRef.current.value = '' }
    catch { setUploadError(true) }
    finally { setBusy(false) }
  }
  const download = async (attachment: OpportunityAttachmentDto) => {
    setDownloadingId(attachment.id); setDownloadError(false)
    try { const blob = await api.opportunities.attachments.download(opportunity.id, attachment.id); const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = attachment.fileName; document.body.append(link); link.click(); link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000) }
    catch { setDownloadError(true) }
    finally { setDownloadingId(null) }
  }
  const deleteAttachment = async () => {
    if (!attachmentToDelete) return
    setDeletingId(attachmentToDelete.id); setDeleteError(false)
    try {
      await api.opportunities.attachments.delete(opportunity.id, attachmentToDelete.id)
      setAttachments((current) => current?.filter((item) => item.id !== attachmentToDelete.id) ?? null)
      setAttachmentToDelete(null)
    } catch { setDeleteError(true); return false }
    finally { setDeletingId(null) }
  }
  return <section className="opportunity-attachments">
    <header><div><h3>{t('pipeline.attachments.title')}</h3><p>{t('pipeline.attachments.hint')}</p></div><Paperclip size={18} aria-hidden="true" /></header>
    {canAdd && <form className="opportunity-attachment-upload" onSubmit={(event) => void upload(event)}><label>{t('pipeline.attachments.chooseFile')}<FileField ref={fileInputRef} accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png" onChange={(event) => { const selected = event.target.files?.[0] ?? null; setFileError(null); if (selected && selected.size > 15 * 1024 * 1024) { setFile(null); setFileError('tooLarge'); event.target.value = ''; return } const extension = selected?.name.match(/\.(pdf|jpe?g|png)$/i)?.[1]?.toLowerCase(); const expectedType = extension === 'pdf' ? 'application/pdf' : extension === 'png' ? 'image/png' : extension ? 'image/jpeg' : null; if (selected && (!selected.size || !expectedType || selected.type && selected.type !== expectedType)) { setFile(null); setFileError('invalid'); event.target.value = ''; return } setFile(selected) }} /><small>{file?.name ?? t('pipeline.attachments.fileHint')}</small></label><Button variant="primary" type="submit" disabled={!file || busy}>{busy ? t('common.saving') : t('pipeline.attachments.add')}</Button></form>}
    {fileError && <p className="error" role="alert">{t(`pipeline.attachments.errors.${fileError}`)}</p>}
    {uploadError && <p className="error" role="alert">{t('pipeline.attachments.uploadFailed')}</p>}
    {loadError && <p className="error" role="alert">{t('pipeline.attachments.failed')} <Button type="button" onClick={() => void load()}>{t('platform.retry')}</Button></p>}
    {downloadError && <p className="error" role="alert">{t('pipeline.attachments.downloadFailed')}</p>}
    {attachments === null && !loadError ? <ul className="opp-sk-attach-list" aria-hidden="true">{Array.from({ length: 2 }, (_, i) => <li key={i} className="opp-sk-attach-item"><div><span className="skeleton opp-sk-attach-name" style={{ width: `${[80, 65][i]}%` }} /><span className="skeleton opp-sk-attach-sub" style={{ width: `${[50, 60][i]}%` }} /></div><span className="skeleton opp-sk-attach-btn" /></li>)}</ul> : attachments && attachments.length === 0 ? <p className="opportunity-attachments-empty">{t('pipeline.attachments.empty')}</p> : attachments && <ul aria-busy={Boolean(deletingId)}>{attachments.map((attachment) => <li key={attachment.id}><div><strong>{attachment.fileName}</strong><small>{new Intl.NumberFormat(i18n.language).format(attachment.fileSize / 1024)} KB · {attachment.createdByName} · {formatOperationDateTime(attachment.createdAt, i18n.language)}</small></div><div className="opportunity-attachment-actions"><Button type="button" aria-label={t('pipeline.attachments.downloadFile', { fileName: attachment.fileName })} disabled={downloadingId === attachment.id || deletingId === attachment.id} onClick={() => void download(attachment)}><Download size={15} aria-hidden="true" />{downloadingId === attachment.id ? t('common.loading') : t('pipeline.attachments.download')}</Button>{canAdd && <IconButton type="button" className="ui-button-danger" label={t('pipeline.attachments.deleteFile', { fileName: attachment.fileName })} disabled={Boolean(deletingId) || downloadingId === attachment.id} onClick={() => { setDeleteError(false); setAttachmentToDelete(attachment) }}><Trash2 size={15} aria-hidden="true" /></IconButton>}</div></li>)}</ul>}
    <ConfirmDialog open={attachmentToDelete !== null} onOpenChange={(open) => { if (!open && !deletingId) { setAttachmentToDelete(null); setDeleteError(false) } }} title={t('pipeline.attachments.deleteTitle')} description={t(deleteError ? 'pipeline.attachments.deleteFailed' : 'pipeline.attachments.deleteConfirm', { fileName: attachmentToDelete?.fileName ?? '' })} confirmLabel={t('pipeline.attachments.delete')} pendingLabel={t('pipeline.attachments.deleting')} cancelLabel={t('common.cancel')} closeLabel={t('common.close')} destructive onConfirm={deleteAttachment} />
  </section>
}

export function OpportunityCard({ opportunity, stages: availableStages, pipelines, canManagePipeline, canManageTasks = false, currentUserId, assignableClosers, onUpdated, onPrepareInbox = () => undefined, onOpenTask, onOpenConversation, drop, onDropHandled }: { opportunity: OpportunityDto; stages: PipelineStageDto[]; pipelines: PipelinesDto['pipelines']; canManagePipeline: boolean; canManageTasks?: boolean; currentUserId?: string; assignableClosers: OpportunityAssigneeDto[] | null; onUpdated: () => void; onPrepareInbox?: (conversationId: string, draftText: string) => void; onOpenTask?: (taskId: string) => void; onOpenConversation?: (conversationId: string) => void; drop?: { opportunityId: string; stageKey: string } | null; onDropHandled?: () => void }) {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState(false)
  const [meetBusy, setMeetBusy] = useState(false)
  const [scheduleBusy, setScheduleBusy] = useState(false)
  const [scheduleStart, setScheduleStart] = useState(localDateTime(new Date(Date.now() + 60 * 60_000).toISOString()))
  const [scheduleEnd, setScheduleEnd] = useState(localDateTime(new Date(Date.now() + 90 * 60_000).toISOString()))
  const scheduleIdempotencyKey = useRef(crypto.randomUUID())
  const [meetError, setMeetError] = useState(false)
  const [meetErrorCode, setMeetErrorCode] = useState<string | null>(null)
  const [googleStatus, setGoogleStatus] = useState<Awaited<ReturnType<typeof api.googleCalendar.status>> | null>(null)
  const [googleStatusError, setGoogleStatusError] = useState(false)
  const [meetLink, setMeetLink] = useState('')
  const [meetLinks, setMeetLinks] = useState<Array<{ id: string; meetingUri: string; calendarEventId: string | null; scheduledStartAt: string | null; scheduledEndAt: string | null; timeZone: string | null; createdAt: string }>>([])
  const [meetCopied, setMeetCopied] = useState(false)
  const [meetConversations, setMeetConversations] = useState<Array<{ id: string; displayName: string | null; provider: string }>>([])
  const [meetConversationId, setMeetConversationId] = useState('')
  const [meetConversationsError, setMeetConversationsError] = useState(false)
  const [activeTab, setActiveTab] = useState<OpportunityModalTab>(OPPORTUNITY_MODAL_TAB.overview)
  const [conversationContexts, setConversationContexts] = useState<OpportunityConversationContextDto[] | null>(null)
  const [conversationContextExpanded, setConversationContextExpanded] = useState(true)
  const [contextsLoading, setContextsLoading] = useState(false)
  const [contextsError, setContextsError] = useState(false)
  const [commitmentTasks, setCommitmentTasks] = useState<Awaited<ReturnType<typeof api.opportunities.commitments>> | null>(null)
  const [taskToEdit, setTaskToEdit] = useState<OpportunityCommitmentDto | null>(null)
  const [taskToComplete, setTaskToComplete] = useState<OpportunityCommitmentDto | null>(null)
  const [taskToCancel, setTaskToCancel] = useState<OpportunityCommitmentDto | null>(null)
  const [taskAssignees, setTaskAssignees] = useState<LeadAssigneeDto[] | null>(null)
  const [taskEditTitle, setTaskEditTitle] = useState('')
  const [taskEditType, setTaskEditType] = useState<TaskDto['type']>('general')
  const [taskEditDueAt, setTaskEditDueAt] = useState('')
  const [taskFollowUpTitle, setTaskFollowUpTitle] = useState('')
  const [taskFollowUpDueAt, setTaskFollowUpDueAt] = useState('')
  const [taskCompletionResult, setTaskCompletionResult] = useState<NonNullable<TaskDto['completionResult']>>('completed')
  const [taskCompletionNote, setTaskCompletionNote] = useState('')
  const [taskEditSubmitAttempted, setTaskEditSubmitAttempted] = useState(false)
  const [taskEditSaving, setTaskEditSaving] = useState(false)
  const [taskActionBusyId, setTaskActionBusyId] = useState<string | null>(null)
  const [taskActionError, setTaskActionError] = useState(false)
  const [commitmentsLoading, setCommitmentsLoading] = useState(false)
  const [commitmentsError, setCommitmentsError] = useState(false)
  const [briefingText, setBriefingText] = useState<string | null>(null)
  const [briefingLoading, setBriefingLoading] = useState(false)
  const [briefingError, setBriefingError] = useState(false)
  const [editing, setEditing] = useState(false)
  const currentKey = opportunity.stage === 'custom' ? opportunity.pipelineStageKey ?? '' : opportunity.stage
  const [targetKey, setTargetKey] = useState(currentKey)
  const [targetPipelineId, setTargetPipelineId] = useState(opportunity.pipelineId)
  const [targetStages, setTargetStages] = useState(availableStages)
  const [transferLoading, setTransferLoading] = useState(false)
  const selectedStage = targetStages.find((item) => item.key === targetKey)
  const targetStage = selectedStage?.stage ?? opportunity.stage
  const [nextAction, setNextAction] = useState(opportunity.nextAction ?? '')
  const [nextActionAt, setNextActionAt] = useState(localDateTime(opportunity.nextActionAt ?? undefined))
  const [amount, setAmount] = useState<number | null>(opportunity.amount === null ? null : Number(opportunity.amount))
  const [estimatedCloseDate, setEstimatedCloseDate] = useState(opportunity.estimatedCloseDate ?? '')
  const [forecastCategory, setForecastCategory] = useState(opportunity.forecastCategory)
  const [currency, setCurrency] = useState(opportunity.currency ?? 'BRL')
  const [closedAt, setClosedAt] = useState(localDateTime(opportunity.closedAt ?? undefined))
  const [lossReason, setLossReason] = useState(opportunity.lossReason ?? '')
  const [lossReasonCategory, setLossReasonCategory] = useState<'timing' | 'competitor' | 'price' | 'fit' | 'priority' | 'product' | 'no_decision_maker' | 'no_response' | 'other'>(opportunity.lossReasonCategory ?? 'other')
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [companyContextEditing, setCompanyContextEditing] = useState(false)
  const [companyContextSaving, setCompanyContextSaving] = useState(false)
  const [companyContextError, setCompanyContextError] = useState(false)
  const [companyContextSaved, setCompanyContextSaved] = useState(false)
  const [companyNameDraft, setCompanyNameDraft] = useState(opportunity.accountName)
  const [companyLegalNameDraft, setCompanyLegalNameDraft] = useState(opportunity.accountLegalName ?? '')
  const [companyTaxIdDraft, setCompanyTaxIdDraft] = useState(opportunity.accountTaxId ?? '')
  const [companyIndustryDraft, setCompanyIndustryDraft] = useState<(typeof ACCOUNT_INDUSTRIES)[number] | typeof ACCOUNT_PROFILE_EMPTY_VALUE>(opportunity.accountIndustry ?? ACCOUNT_PROFILE_EMPTY_VALUE)
  const [companyPrimaryBankDraft, setCompanyPrimaryBankDraft] = useState<(typeof ACCOUNT_BANKS)[number] | typeof ACCOUNT_PROFILE_EMPTY_VALUE>(ACCOUNT_BANKS.find((bank) => bank === opportunity.accountPrimaryBank) ?? ACCOUNT_PROFILE_EMPTY_VALUE)
  const [companyStudentCountDraft, setCompanyStudentCountDraft] = useState<number | null>(opportunity.accountStudentCount)
  const [companyEmployeeCountDraft, setCompanyEmployeeCountDraft] = useState<number | null>(opportunity.accountEmployeeCount)
  const [companyUsedSystemDraft, setCompanyUsedSystemDraft] = useState(opportunity.accountUsedSystemBefore === null ? '' : String(opportunity.accountUsedSystemBefore))
  const [companyPreviousSystemDraft, setCompanyPreviousSystemDraft] = useState(opportunity.accountPreviousSystemName ?? '')
  const [companyTaxIdTouched, setCompanyTaxIdTouched] = useState(false)
  const [companyContextSubmitAttempted, setCompanyContextSubmitAttempted] = useState(false)
  const [nextActionFormOpen, setNextActionFormOpen] = useState(false)
  const [nextActionSaved, setNextActionSaved] = useState(false)
  const [nextActionSaveError, setNextActionSaveError] = useState('')
  const [nextActionSaving, setNextActionSaving] = useState(false)
  const [nextActionDraft, setNextActionDraft] = useState('')
  const [nextActionAtDraft, setNextActionAtDraft] = useState('')
  const [pendingDropKey, setPendingDropKey] = useState<string | null>(null)
  const [history, setHistory] = useState<OpportunityHistoryDto[] | null>(null)
  const [activities, setActivities] = useState<ActivityDto[] | null>(null)
  const [timelineTasks, setTimelineTasks] = useState<OpportunityTimelineTaskDto[] | null>(null)
  const [timelineProposals, setTimelineProposals] = useState<OpportunityProposalDto[] | null>(null)
  const [timelineConversationMessages, setTimelineConversationMessages] = useState<Array<{ message: MessageDto; conversationId: string; conversationName: string | null }> | null>(null)
  const [timelineHandoffs, setTimelineHandoffs] = useState<OpportunityHandoffDto[] | null>(null)
  const [activityToDelete, setActivityToDelete] = useState<ActivityDto | null>(null)
  const [activityDeleting, setActivityDeleting] = useState(false)
  const [timelineLoading, setTimelineLoading] = useState(false)
  const [timelineError, setTimelineError] = useState(false)
  const [timelineRail, setTimelineRail] = useState<{ top: number; height: number } | null>(null)
  const timelineListRef = useRef<HTMLOListElement>(null)
  const [activityFormOpen, setActivityFormOpen] = useState(false)
  const [quickActivityMode, setQuickActivityMode] = useState(false)
  const [focusActivityForm, setFocusActivityForm] = useState(false)
  const activityFormRef = useRef<HTMLFormElement>(null)
  const [activityType, setActivityType] = useState<ActivityType>('call')
  const [activitySubject, setActivitySubject] = useState('')
  const [activityDetails, setActivityDetails] = useState('')
  const [activityResult, setActivityResult] = useState('')
  const [activityOccurredAt, setActivityOccurredAt] = useState(localDateTime())
  const [activitySaving, setActivitySaving] = useState(false)
  const [ownerSaving, setOwnerSaving] = useState(false)
  const [ownerDraft, setOwnerDraft] = useState(opportunity.ownerUserId ?? UNASSIGNED_OWNER_VALUE)
  const opportunityBusinessLineId = pipelines.find((pipeline) => pipeline.id === opportunity.pipelineId)?.businessLineId
  const opportunityClosers = opportunityBusinessLineId ? assignableClosers?.filter((closer) => closer.businessLineIds.includes(opportunityBusinessLineId)) ?? [] : []
  const currentOwnerIsEligible = Boolean(opportunity.ownerUserId && opportunityClosers.some((closer) => closer.id === opportunity.ownerUserId))
  const allowedStages = targetStages
  const canEditDetails = opportunity.canEditDetails
  const canMove = (opportunity.stage === 'lost' ? canEditDetails : opportunity.canUpdate && !terminal(opportunity.stage)) && (targetPipelineId === opportunity.pipelineId || canManagePipeline && pipelines.length > 1)
  const toggleCompanyContextEdit = () => {
    setCompanyNameDraft(opportunity.accountName)
    setCompanyLegalNameDraft(opportunity.accountLegalName ?? '')
    setCompanyTaxIdDraft(opportunity.accountTaxId ?? '')
    setCompanyIndustryDraft(opportunity.accountIndustry ?? ACCOUNT_PROFILE_EMPTY_VALUE)
    setCompanyPrimaryBankDraft(ACCOUNT_BANKS.find((bank) => bank === opportunity.accountPrimaryBank) ?? ACCOUNT_PROFILE_EMPTY_VALUE)
    setCompanyStudentCountDraft(opportunity.accountStudentCount)
    setCompanyEmployeeCountDraft(opportunity.accountEmployeeCount)
    setCompanyUsedSystemDraft(opportunity.accountUsedSystemBefore === null ? '' : String(opportunity.accountUsedSystemBefore))
    setCompanyPreviousSystemDraft(opportunity.accountPreviousSystemName ?? '')
    setCompanyContextEditing((editing) => !editing)
    setCompanyContextError(false)
    setCompanyContextSaved(false)
    setCompanyTaxIdTouched(false)
    setCompanyContextSubmitAttempted(false)
  }
  const saveCompanyContext = async (event: React.FormEvent) => {
    event.preventDefault()
    setCompanyContextSubmitAttempted(true)
    if (companyTaxIdDraft && !isValidCnpj(companyTaxIdDraft)) return
    setCompanyContextSaving(true); setCompanyContextError(false)
    try {
      await api.accounts.updateProfile(opportunity.accountId, {
        ...(companyNameDraft.trim() && companyNameDraft.trim() !== opportunity.accountName ? { name: companyNameDraft.trim() } : {}),
        legalName: companyLegalNameDraft.trim() || null,
        taxId: companyTaxIdDraft.replace(/\D/g, '') || null,
        industry: companyIndustryDraft === ACCOUNT_PROFILE_EMPTY_VALUE ? null : companyIndustryDraft,
        primaryBank: companyPrimaryBankDraft === ACCOUNT_PROFILE_EMPTY_VALUE ? null : companyPrimaryBankDraft,
        studentCount: companyStudentCountDraft,
        employeeCount: companyEmployeeCountDraft,
        usedSystemBefore: companyUsedSystemDraft === '' ? null : companyUsedSystemDraft === 'true',
        previousSystemName: companyUsedSystemDraft === 'true' ? companyPreviousSystemDraft.trim() || null : null,
      })
      setCompanyContextEditing(false)
      setCompanyContextSaved(true)
      onUpdated()
    } catch { setCompanyContextError(true) }
    finally { setCompanyContextSaving(false) }
  }
  const dueAt = opportunity.nextActionAt ? new Date(opportunity.nextActionAt) : null
  const health = opportunityHealth(opportunity)
  const overdue = Boolean(dueAt && dueAt.getTime() < Date.now() && !terminal(opportunity.stage))
  const stale = Date.now() - new Date(opportunity.stageChangedAt).getTime() > 7 * 86400000 && !terminal(opportunity.stage)
  const formatDate = (value: string) => formatOperationDateTime(value, i18n.language)
  const loadConversationContexts = useCallback(async () => {
    setContextsLoading(true)
    setContextsError(false)
    try { setConversationContexts(await api.opportunities.conversationContexts(opportunity.id)) }
    catch { setContextsError(true) }
    finally { setContextsLoading(false) }
  }, [opportunity.id])
  const loadCommitmentActivities = useCallback(async () => {
    setCommitmentsLoading(true)
    setCommitmentsError(false)
    try { setCommitmentTasks(await api.opportunities.commitments(opportunity.id)) }
    catch { setCommitmentsError(true) }
    finally { setCommitmentsLoading(false) }
  }, [opportunity.id])
  const openTaskEditor = (task: OpportunityCommitmentDto) => {
    setTaskActionError(false)
    setTaskEditSubmitAttempted(false)
    setTaskToEdit(task)
    setTaskEditTitle(task.title)
    setTaskEditType(task.type)
    setTaskEditDueAt(localDateTime(task.dueAt))
  }
  const saveTaskEdit = async (event: React.FormEvent) => {
    event.preventDefault()
    setTaskEditSubmitAttempted(true)
    if (!taskToEdit || taskEditTitle.trim().length < 2 || !taskEditDueAt) return
    setTaskEditSaving(true)
    setTaskActionError(false)
    try {
      const updated = await api.tasks.update(taskToEdit.id, { title: taskEditTitle.trim(), type: taskEditType, dueAt: instantFromOperationDateTimeInput(taskEditDueAt) })
      setCommitmentTasks((current) => current?.map((task) => task.id === updated.id ? { ...task, title: updated.title, type: updated.type, dueAt: updated.dueAt } : task) ?? null)
      setTaskToEdit(null)
      onUpdated()
    } catch { setTaskActionError(true) }
    finally { setTaskEditSaving(false) }
  }
  const completeOpportunityTask = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!taskToComplete) return
    if (taskFollowUpTitle.trim().length < 2 || !taskFollowUpDueAt) return
    setTaskActionBusyId(taskToComplete.id)
    setTaskActionError(false)
    try {
      await api.tasks.complete(taskToComplete.id, { result: taskCompletionResult, resultNote: taskCompletionNote.trim() || undefined, followUp: { title: taskFollowUpTitle.trim(), dueAt: instantFromOperationDateTimeInput(taskFollowUpDueAt) } })
      setCommitmentTasks(null)
      setTaskToComplete(null)
      setTaskFollowUpTitle('')
      setTaskFollowUpDueAt('')
      setTaskCompletionNote('')
      setTaskCompletionResult('completed')
      onUpdated()
    } catch { setTaskActionError(true); return false }
    finally { setTaskActionBusyId(null) }
  }
  const assignOpportunityTask = async (task: OpportunityCommitmentDto, assignedToUserId: string) => {
    setTaskActionBusyId(task.id)
    setTaskActionError(false)
    try {
      const updated = await api.tasks.assign(task.id, assignedToUserId || null)
      setCommitmentTasks((current) => current?.map((item) => item.id === updated.id ? { ...item, assignedToUserId: updated.assignedToUserId, assignedToName: updated.assignedToName } : item) ?? null)
      onUpdated()
    } catch { setTaskActionError(true) }
    finally { setTaskActionBusyId(null) }
  }
  const rescheduleOpportunityTaskForTomorrow = async (task: OpportunityCommitmentDto) => {
    const tomorrowAtNine = `${dateTimeInputInOperationTimeZone(operationDayBoundary(1)).slice(0, 10)}T09:00`
    setTaskActionBusyId(task.id)
    setTaskActionError(false)
    try {
      const updated = await api.tasks.update(task.id, { title: task.title, type: task.type, dueAt: instantFromOperationDateTimeInput(tomorrowAtNine) })
      setCommitmentTasks((current) => current?.map((item) => item.id === updated.id ? { ...item, dueAt: updated.dueAt } : item) ?? null)
      onUpdated()
    } catch { setTaskActionError(true) }
    finally { setTaskActionBusyId(null) }
  }
  const cancelOpportunityTask = async () => {
    if (!taskToCancel) return
    setTaskActionBusyId(taskToCancel.id)
    setTaskActionError(false)
    try {
      await api.tasks.cancel(taskToCancel.id)
      setCommitmentTasks((current) => current?.filter((item) => item.id !== taskToCancel.id) ?? null)
      setTaskToCancel(null)
      onUpdated()
    } catch { setTaskActionError(true); return false }
    finally { setTaskActionBusyId(null) }
  }
  useEffect(() => {
    if (open && activeTab === OPPORTUNITY_MODAL_TAB.overview && conversationContextExpanded && conversationContexts === null && !contextsLoading && !contextsError) void loadConversationContexts()
  }, [activeTab, open, conversationContextExpanded, conversationContexts, contextsLoading, contextsError, loadConversationContexts])
  useEffect(() => {
    if (open && activeTab === OPPORTUNITY_MODAL_TAB.overview && commitmentTasks === null && !commitmentsLoading && !commitmentsError) void loadCommitmentActivities()
  }, [activeTab, commitmentTasks, commitmentsError, commitmentsLoading, loadCommitmentActivities, open])
  useEffect(() => {
    if (open && canManageTasks && taskAssignees === null) void api.leads.assignees().then(setTaskAssignees).catch(() => setTaskAssignees([]))
  }, [canManageTasks, open, taskAssignees])
  const generateBriefing = useCallback(async () => {
    setBriefingLoading(true)
    setBriefingError(false)
    try { const result = await api.agents.generateOpportunityBriefing(opportunity.id); setBriefingText(result.briefingText) }
    catch { setBriefingError(true) }
    finally { setBriefingLoading(false) }
  }, [opportunity.id])
  const selectTargetPipeline = async (nextPipelineId: string) => {
    setTransferLoading(true); setTargetPipelineId(nextPipelineId); setTargetKey(''); setError('')
    try { const result = await api.opportunities.pipelineStages.list(nextPipelineId); const activeStages = result.stages.filter((stage) => stage.isActive); setTargetStages(activeStages); const firstOpen = activeStages.find((stage) => stage.stage !== 'won' && stage.stage !== 'lost'); if (firstOpen) setTargetKey(firstOpen.key) }
    catch { setError(t('errors.loadPipeline')) } finally { setTransferLoading(false) }
  }

  const beginTerminalTransition = (stage: 'won' | 'lost') => {
    const terminalStage = availableStages.find((item) => item.isActive && item.stage === stage)
    if (!terminalStage || !canMove) return
    setTargetKey(terminalStage.key)
    setTargetPipelineId(opportunity.pipelineId)
    setTargetStages(availableStages)
    setError('')
    setEditing(true)
    setActiveTab(OPPORTUNITY_MODAL_TAB.move)
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setSaving(true); setError('')
    const ownerChanged = activeTab === OPPORTUNITY_MODAL_TAB.edit && assignableClosers !== null && ownerDraft !== (opportunity.ownerUserId ?? UNASSIGNED_OWNER_VALUE)
    try {
      await api.opportunities.transition(opportunity.id, {
        expectedPipelineId: opportunity.pipelineId, pipelineId: targetPipelineId, expectedStage: opportunity.stage, expectedPipelineStageKey: opportunity.stage === 'custom' ? opportunity.pipelineStageKey ?? undefined : undefined, stage: targetStage, pipelineStageKey: targetStage === 'custom' ? selectedStage?.key : undefined, reason: reason.trim() || undefined,
        nextAction: terminal(targetStage) ? undefined : nextAction.trim(), nextActionAt: terminal(targetStage) ? undefined : instantFromOperationDateTimeInput(nextActionAt),
        amount: targetStage === 'won' && amount !== null ? String(amount) : !terminal(targetStage) && amount !== null ? String(amount) : undefined, currency: targetStage === 'won' || (!terminal(targetStage) && amount !== null) ? currency : undefined,
        closedAt: targetStage === 'won' ? instantFromOperationDateTimeInput(closedAt) : undefined,
        estimatedCloseDate: terminal(targetStage) ? undefined : estimatedCloseDate || null,
        forecastCategory: terminal(targetStage) ? undefined : forecastCategory,
        lossReason: targetStage === 'lost' ? lossReason.trim() : undefined,
        lossReasonCategory: targetStage === 'lost' ? lossReasonCategory : undefined,
        ownerUserId: ownerChanged ? ownerDraft === UNASSIGNED_OWNER_VALUE ? null : ownerDraft : undefined,
      })
      setEditing(false); setActiveTab(OPPORTUNITY_MODAL_TAB.overview); onUpdated()
    } catch { setError(t('errors.updateOpportunity')) }
    finally { setSaving(false) }
  }
  const loadTimeline = useCallback(async () => {
    if ((history !== null && activities !== null && timelineTasks !== null && timelineProposals !== null && timelineConversationMessages !== null && timelineHandoffs !== null) || timelineLoading) return
    setTimelineLoading(true); setTimelineError(false)
    try {
      const [stageHistory, activityList, taskList, proposalList, inboxConversations, handoffList] = await Promise.all([api.opportunities.history(opportunity.id), api.opportunities.activities.list(opportunity.id), api.opportunities.timelineTasks(opportunity.id), api.opportunities.proposals.list(opportunity.id), api.opportunities.inboxConversations(opportunity.id).catch(() => [] as Array<{ id: string; displayName: string | null; provider: string }>), api.opportunities.handoffs(opportunity.id).catch(() => [] as OpportunityHandoffDto[])])
      setHistory(stageHistory); setActivities(activityList); setTimelineTasks(taskList); setTimelineProposals(proposalList); setTimelineHandoffs(handoffList)
      const allMessages: Array<{ message: MessageDto; conversationId: string; conversationName: string | null }> = []
      if (inboxConversations.length > 0) {
        const msgResults = await Promise.allSettled(inboxConversations.map((conv) => api.inbox.messages(conv.id, { limit: 20 }).then((msgs) => ({ conversationId: conv.id, conversationName: conv.displayName, messages: msgs }))))
        for (const r of msgResults) {
          if (r.status === 'fulfilled') {
            for (const msg of r.value.messages) {
              if (!msg.isDeleted && !msg.isHiddenForUser) allMessages.push({ message: msg, conversationId: r.value.conversationId, conversationName: r.value.conversationName })
            }
          }
        }
      }
      setTimelineConversationMessages(allMessages)
    } catch { setTimelineError(true) }
    finally { setTimelineLoading(false) }
  }, [activities, history, opportunity.id, timelineConversationMessages, timelineHandoffs, timelineLoading, timelineProposals, timelineTasks])
  useEffect(() => {
    if (open && activeTab === OPPORTUNITY_MODAL_TAB.history && (history === null || activities === null || timelineTasks === null || timelineProposals === null || timelineConversationMessages === null || timelineHandoffs === null) && !timelineLoading && !timelineError) void loadTimeline()
  }, [activeTab, activities, history, timelineTasks, timelineProposals, timelineConversationMessages, loadTimeline, open, timelineError, timelineLoading])
  const openActivityForm = () => {
    setQuickActivityMode(false)
    setActiveTab(OPPORTUNITY_MODAL_TAB.history)
    setActivityFormOpen(true)
    setFocusActivityForm(true)
  }
  const openQuickActivity = (type: ActivityType, subject: string, defaultResult = '') => {
    setQuickActivityMode(true)
    setActivityType(type)
    setActivitySubject(subject)
    setActivityDetails('')
    setActivityResult(defaultResult)
    setActivityOccurredAt(localDateTime())
    setActiveTab(OPPORTUNITY_MODAL_TAB.history)
    setActivityFormOpen(true)
    setFocusActivityForm(true)
  }
  useEffect(() => {
    if (!focusActivityForm || activities === null || activeTab !== OPPORTUNITY_MODAL_TAB.history) return
    activityFormRef.current?.scrollIntoView({ block: 'center' })
    activityFormRef.current?.querySelector('input')?.focus()
    setFocusActivityForm(false)
  }, [activities, activeTab, focusActivityForm])
  const submitActivity = async (event: React.FormEvent) => {
    event.preventDefault(); setActivitySaving(true); setError('')
    try {
      const activity = await api.opportunities.activities.create(opportunity.id, { type: activityType, subject: activitySubject.trim(), details: activityDetails.trim() || undefined, result: activityResult.trim() || undefined, occurredAt: instantFromOperationDateTimeInput(activityOccurredAt) })
      setActivities((current) => [activity, ...(current ?? [])]); setActivitySubject(''); setActivityDetails(''); setActivityResult(''); setActivityOccurredAt(localDateTime()); setActivityFormOpen(false); setQuickActivityMode(false); onUpdated()
    } catch { setError(t('errors.createActivity')) }
    finally { setActivitySaving(false) }
  }
  const openNextActionForm = () => {
    setNextActionDraft(opportunity.nextAction ?? '')
    setNextActionAtDraft(localDateTime(opportunity.nextActionAt ?? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()))
    setNextActionSaved(false)
    setNextActionSaveError('')
    setNextActionFormOpen(true)
  }
  const saveNextAction = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (nextActionDraft.trim().length < 3 || !nextActionAtDraft) return
    setNextActionSaving(true)
    setNextActionSaveError('')
    try {
      await api.opportunities.updateNextAction(opportunity.id, { expectedUpdatedAt: opportunity.updatedAt, nextAction: nextActionDraft.trim(), nextActionAt: instantFromOperationDateTimeInput(nextActionAtDraft) })
      setNextActionFormOpen(false)
      setNextActionSaved(true)
      onUpdated()
    } catch {
      setNextActionSaveError(t('pipeline.nextActionSaveFailed'))
    } finally {
      setNextActionSaving(false)
    }
  }
  const createMeetLink = async () => {
    setMeetBusy(true)
    setMeetError(false); setMeetErrorCode(null)
    setMeetCopied(false)
    try { const result = await api.googleCalendar.createMeeting(opportunity.id); setMeetLink(result.meetingUri); setMeetLinks((links) => [{ ...result, calendarEventId: null, scheduledStartAt: null, scheduledEndAt: null, timeZone: null }, ...links]) }
    catch (error) { setMeetError(true); setMeetErrorCode(error instanceof ApiError ? error.code : null) }
    finally { setMeetBusy(false) }
  }
  const scheduleMeet = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setScheduleBusy(true); setMeetError(false); setMeetErrorCode(null)
    try {
      const result = await api.googleCalendar.scheduleMeeting({ opportunityId: opportunity.id, idempotencyKey: scheduleIdempotencyKey.current, startAt: instantFromOperationDateTimeInput(scheduleStart), endAt: instantFromOperationDateTimeInput(scheduleEnd), timeZone: OPERATION_TIME_ZONE })
      setMeetLink(result.meetingUri); setMeetLinks((links) => [result, ...links.filter((link) => link.id !== result.id)]); scheduleIdempotencyKey.current = crypto.randomUUID()
    } catch (error) { setMeetError(true); setMeetErrorCode(error instanceof ApiError ? error.code : null) }
    finally { setScheduleBusy(false) }
  }
  useEffect(() => {
    if (!open) return
    let active = true
    setMeetError(false); setMeetErrorCode(null)
    setMeetCopied(false)
    setScheduleStart(localDateTime(new Date(Date.now() + 60 * 60_000).toISOString()))
    setScheduleEnd(localDateTime(new Date(Date.now() + 90 * 60_000).toISOString()))
    setGoogleStatus(null); setGoogleStatusError(false)
    void api.googleCalendar.status().then((status) => { if (active) setGoogleStatus(status) }).catch(() => { if (active) setGoogleStatusError(true) })
    void api.googleCalendar.meetings(opportunity.id).then((links) => { if (active) { setMeetLinks(links); setMeetLink(links[0]?.meetingUri ?? '') } }).catch(() => { if (active) setMeetError(true) })
    void api.opportunities.inboxConversations(opportunity.id).then((items) => { if (active) setMeetConversations(items) }).catch(() => { if (active) setMeetConversationsError(true) })
    return () => { active = false }
  }, [open, opportunity.id])
  const copyMeetLink = async () => {
    try { await navigator.clipboard.writeText(meetLink); setMeetCopied(true) }
    catch { setMeetError(true) }
  }
  const currentMeetLink = meetLinks.find((link) => link.meetingUri === meetLink)
  const canCreateMeet = googleStatus?.configured === true && googleStatus.connected && googleStatus.canCreateMeet
  const canScheduleMeet = canCreateMeet && googleStatus?.canScheduleMeeting === true
  const cancelActivityForm = () => {
    setActivitySubject(''); setActivityDetails(''); setActivityResult(''); setActivityOccurredAt(localDateTime()); setActivityFormOpen(false); setQuickActivityMode(false)
  }
  const deleteActivity = async () => {
    if (!activityToDelete) return
    setActivityDeleting(true); setError('')
    try {
      await api.opportunities.activities.delete(opportunity.id, activityToDelete.id)
      setActivities((current) => current?.filter((item) => item.id !== activityToDelete.id) ?? null)
      setActivityToDelete(null)
      onUpdated()
    } catch { setError(t('pipeline.activityDeleteFailed')) }
    finally { setActivityDeleting(false) }
  }
  const assignOwner = async (ownerUserId: string) => {
    const nextOwner = ownerUserId || UNASSIGNED_OWNER_VALUE
    setOwnerDraft(nextOwner)
    setOwnerSaving(true); setError('')
    try { await api.opportunities.assignOwner(opportunity.id, ownerUserId || null); onUpdated() }
    catch { setOwnerDraft(opportunity.ownerUserId ?? UNASSIGNED_OWNER_VALUE); setError(t('opportunityAssignment.failed')) }
    finally { setOwnerSaving(false) }
  }
  const timeline = [
    ...(activities ?? []).map((item) => ({ ...item, kind: 'activity' as const, timestamp: item.occurredAt })),
    ...(history ?? []).map((item) => ({ ...item, kind: 'stage' as const, timestamp: item.occurredAt })),
    ...(timelineTasks ?? []).map((item) => ({ ...item, kind: 'task' as const, timestamp: item.createdAt })),
    ...(timelineProposals ?? []).map((item) => ({ ...item, kind: 'proposal' as const, timestamp: item.sentAt ?? item.createdAt })),
    ...(timelineConversationMessages ?? []).map((item) => ({ ...item.message, kind: 'message' as const, timestamp: item.message.occurredAt, conversationId: item.conversationId, conversationName: item.conversationName })),
    ...(timelineHandoffs ?? []).flatMap((item) => {
      const events: Array<OpportunityHandoffDto & { kind: 'handoff'; event: 'requested' | 'accepted' | 'returned'; timestamp: string }> = [{ ...item, kind: 'handoff' as const, event: 'requested' as const, timestamp: item.requestedAt }]
      if (item.acceptedAt) events.push({ ...item, kind: 'handoff' as const, event: 'accepted' as const, timestamp: item.acceptedAt })
      if (item.returnedAt) events.push({ ...item, kind: 'handoff' as const, event: 'returned' as const, timestamp: item.returnedAt })
      return events
    }),
  ].sort((left, right) => new Date(right.timestamp).getTime() - new Date(left.timestamp).getTime())
  const measureTimelineRail = useCallback(() => {
    const list = timelineListRef.current
    const frame = list?.parentElement
    const markers = list?.querySelectorAll<HTMLElement>('.timeline-marker')
    if (!list || !frame || !markers?.length) { setTimelineRail(null); return }
    const frameTop = frame.getBoundingClientRect().top
    const firstMarker = markers[0].getBoundingClientRect()
    const lastMarker = markers[markers.length - 1].getBoundingClientRect()
    const top = firstMarker.top + firstMarker.height / 2 - frameTop
    const bottom = lastMarker.top + lastMarker.height / 2 - frameTop
    setTimelineRail((current) => current && Math.abs(current.top - top) < 0.5 && Math.abs(current.height - (bottom - top)) < 0.5 ? current : { top, height: Math.max(0, bottom - top) })
  }, [])
  useLayoutEffect(() => {
    if (activeTab !== OPPORTUNITY_MODAL_TAB.history || !timeline.length) return
    const list = timelineListRef.current
    if (!list) return
    measureTimelineRail()
    const observer = new ResizeObserver(measureTimelineRail)
    observer.observe(list)
    window.addEventListener('resize', measureTimelineRail)
    return () => { observer.disconnect(); window.removeEventListener('resize', measureTimelineRail) }
  }, [activeTab, measureTimelineRail, timeline.length])
  const onProposalRecorded = () => {
    onUpdated()
    if (activities !== null) void api.opportunities.activities.list(opportunity.id).then(setActivities).catch(() => setError(t('errors.loadOpportunityHistory')))
    if (timelineProposals !== null) void api.opportunities.proposals.list(opportunity.id).then(setTimelineProposals).catch(() => setError(t('errors.loadOpportunityHistory')))
  }
  const opportunityName = displayValue(opportunity.name) ?? t('pipeline.unknownOpportunity')
  const accountName = displayValue(opportunity.accountName)
  const contactName = displayValue(opportunity.contactName)
  const stageLabel = opportunity.stage === 'custom' ? displayValue(availableStages.find((item) => item.key === opportunity.pipelineStageKey)?.name) ?? t('pipelineStageSettings.custom') : t(`opportunityStages.${opportunity.stage}`)
  const safeAmount = displayValue(opportunity.amount)
  const numericAmount = safeAmount && Number.isFinite(Number(safeAmount)) ? Number(safeAmount) : null
  const displayCurrency = displayValue(opportunity.currency)?.toUpperCase()
  const safeNextAction = displayValue(opportunity.nextAction)
  const latestActivitySubject = displayValue(opportunity.lastActivity?.subject)
  const latestActivityResult = displayValue(opportunity.lastActivity?.result)
  const modalDescription = [accountName, contactName].filter((value): value is string => Boolean(value)).join(' · ')

  useEffect(() => {
    if (!drop || drop.opportunityId !== opportunity.id) return
    if (drop.stageKey === currentKey || !(opportunity.canUpdate || opportunity.stage === 'lost' && opportunity.canEditDetails)) { onDropHandled?.(); return }
    const nextStage = availableStages.find((item) => item.key === drop.stageKey)
    if (!nextStage?.isActive) { onDropHandled?.(); return }
    setPendingDropKey(drop.stageKey); setTargetKey(drop.stageKey); setEditing(true); setActiveTab(OPPORTUNITY_MODAL_TAB.move); setOpen(true)
    onDropHandled?.()
  }, [availableStages, currentKey, drop, onDropHandled, opportunity.canEditDetails, opportunity.canUpdate, opportunity.id, opportunity.stage])

  const details = <article className={`opportunity-card opportunity-card-detail${overdue ? ' at-risk' : ''}`}>
    <div className="opportunity-summary-highlights">
      <span className="pipeline-stage-pill opportunity-detail-stage"><Layers3 size={14} aria-hidden="true" />{stageLabel}</span>
      {numericAmount !== null && <strong className="opportunity-summary-value"><CircleDollarSign size={17} aria-hidden="true" />{new Intl.NumberFormat(i18n.language, { style: 'currency', currency: displayCurrency && /^[A-Z]{3}$/.test(displayCurrency) ? displayCurrency : 'BRL' }).format(numericAmount)}</strong>}
      {stale && <span className="stale-flag">{t('pipeline.stale')}</span>}
    </div>
    {opportunity.estimatedCloseDate && <small className="opportunity-estimated-close">{t('pipeline.estimatedCloseDate')}: {formatOperationDate(opportunity.estimatedCloseDate, i18n.language)}</small>}
    {opportunity.canUpdate && <div className="opportunity-meet-action">
      {!googleStatus && <div className="opportunity-meet-connection is-warning" role={googleStatusError ? 'alert' : 'status'}><AlertTriangle size={20} aria-hidden="true" /><div><strong>{t(googleStatusError ? 'pipeline.meet.connectionCheckFailed' : 'pipeline.meet.connectionChecking')}</strong><span>{t(googleStatusError ? 'pipeline.meet.connectionCheckHint' : 'pipeline.meet.connectionWait')}</span></div></div>}
      {googleStatus && (!googleStatus.configured || !canCreateMeet || !canScheduleMeet) && <div className="opportunity-meet-connection is-warning" role="status"><AlertTriangle size={20} aria-hidden="true" /><div><strong>{t(!googleStatus.configured ? 'pipeline.meet.connectionNotConfigured' : !googleStatus.connected ? 'pipeline.meet.connectionRequired' : !canCreateMeet ? 'pipeline.meet.meetPermissionRequired' : 'pipeline.meet.calendarPermissionRequired')}</strong><span>{t('pipeline.meet.connectionHint')}</span></div></div>}
      <Button type="button" disabled={!canCreateMeet || meetBusy || scheduleBusy} onClick={() => void createMeetLink()}><Video size={15} aria-hidden="true" />{meetBusy ? t('pipeline.meet.creating') : meetLink ? t('pipeline.meet.createAnother') : t('pipeline.meet.create')}</Button>
      <form className="opportunity-meet-schedule" onSubmit={(event) => void scheduleMeet(event)}><strong>{t('pipeline.meet.scheduleTitle')}</strong><small>{t('pipeline.meet.scheduleHint', { timeZone: OPERATION_TIME_ZONE })}</small><div><label>{t('pipeline.meet.startAt')}<CalendarField mode="datetime-local" value={scheduleStart} onValueChange={setScheduleStart} required min={localDateTime()} disabled={scheduleBusy || !canScheduleMeet} /></label><label>{t('pipeline.meet.endAt')}<CalendarField mode="datetime-local" value={scheduleEnd} onValueChange={setScheduleEnd} required min={scheduleStart} disabled={scheduleBusy || !canScheduleMeet} /></label></div><Button variant="primary" type="submit" disabled={!canScheduleMeet || scheduleBusy || meetBusy || !scheduleStart || !scheduleEnd}>{scheduleBusy ? t('pipeline.meet.scheduling') : t('pipeline.meet.schedule')}</Button></form>
      {meetLink && <>{currentMeetLink?.scheduledStartAt && <small>{formatOperationDateTime(currentMeetLink.scheduledStartAt, i18n.language)} · {currentMeetLink.timeZone}</small>}<div className="opportunity-meet-link"><a href={meetLink} target="_blank" rel="noreferrer">{meetLink}</a><Button type="button" onClick={() => void copyMeetLink()} aria-label={t('pipeline.meet.copy')}><Copy size={14} aria-hidden="true" />{meetCopied ? <><Check size={14} aria-hidden="true" />{t('pipeline.meet.copied')}</> : t('pipeline.meet.copy')}</Button></div></>}
      {meetLinks.length > 1 && <ul className="opportunity-meet-history">{meetLinks.slice(1).map((link) => <li key={link.id}><a href={link.meetingUri} target="_blank" rel="noreferrer">{link.meetingUri}</a><small>{link.scheduledStartAt ? formatOperationDateTime(link.scheduledStartAt, i18n.language) : formatDate(link.createdAt)}</small></li>)}</ul>}
      {meetLink && meetConversations.length > 0 && <div className="opportunity-meet-send"><SelectField aria-label={t('pipeline.meet.selectConversation')} value={meetConversationId} onChange={(event) => setMeetConversationId(event.target.value)}><option value="">{t('pipeline.meet.selectConversation')}</option>{meetConversations.map((conversation) => <option key={conversation.id} value={conversation.id}>{conversation.displayName ?? t('inbox.unknownContact')} · {conversation.provider}</option>)}</SelectField><Button type="button" disabled={!meetConversationId} onClick={() => { const scheduled = meetLinks.find((link) => link.meetingUri === meetLink && link.scheduledStartAt); const when = scheduled?.scheduledStartAt ? ` ${formatOperationDateTime(scheduled.scheduledStartAt, i18n.language, { dateStyle: 'short', timeStyle: 'short' })}.` : ''; onPrepareInbox(meetConversationId, `${t('pipeline.meet.messageIntro')}${when} ${meetLink}`) }}><Send size={14} aria-hidden="true" />{t('pipeline.meet.prepareMessage')}</Button></div>}
      {meetConversationsError && <p className="error" role="alert">{t('pipeline.meet.conversationsError')}</p>}
      {meetError && <p className="error" role="alert">{t(`pipeline.meet.errors.${meetErrorCode ?? 'generic'}`)}</p>}
    </div>}
    {(opportunity.planInterest || opportunity.sourceOrigin) && <div className="opportunity-summary-highlights">
      {opportunity.planInterest && <span className="pipeline-stage-pill">{t(`opportunityPlanInterests.${opportunity.planInterest}`)}</span>}
      {opportunity.sourceOrigin && <span className="pipeline-stage-pill">{t(`opportunitySourceOrigins.${opportunity.sourceOrigin}`)}</span>}
    </div>}
    <div className={`opportunity-next${overdue || !opportunity.nextActionAt ? ' overdue' : ''}`}>
      {opportunity.nextActionAt && safeNextAction ? <><CalendarClock size={17} /><span><small className="opportunity-next-label">{t('pipeline.nextAction')}{overdue ? ` · ${t('pipeline.viewsList.overdue')}` : ''}</small><strong>{safeNextAction}</strong><small>{t('pipeline.nextActionAt')}: {formatDate(opportunity.nextActionAt)}</small></span></> : <><AlertTriangle size={17} /><span><small className="opportunity-next-label">{t('pipeline.nextAction')}</small><strong>{t('pipeline.actionMissing')}</strong><small>{t('pipeline.addNextAction')}</small></span></>}
    </div>
    {opportunity.canUpdate && !terminal(opportunity.stage) && <Button type="button" className="opportunity-next-action-shortcut" aria-expanded={nextActionFormOpen} onClick={() => nextActionFormOpen ? setNextActionFormOpen(false) : openNextActionForm()}><CalendarClock size={15} aria-hidden="true" />{t(nextActionFormOpen ? 'pipeline.cancelNextAction' : safeNextAction ? 'pipeline.editNextAction' : 'pipeline.scheduleNextAction')}</Button>}
    {nextActionSaved && <p className="opportunity-next-action-success" role="status">{t('pipeline.nextActionSaved')}</p>}
    {nextActionFormOpen && <form className="opportunity-next-action-form" onSubmit={(event) => void saveNextAction(event)}>
      <label>{t('pipeline.nextAction')}<TextField value={nextActionDraft} onChange={(event) => setNextActionDraft(event.target.value)} minLength={3} maxLength={500} required /></label>
      <label>{t('pipeline.nextActionAt')}<CalendarField mode="datetime-local" value={nextActionAtDraft} onValueChange={setNextActionAtDraft} required /></label>
      {nextActionSaveError && <p className="form-error" role="alert">{nextActionSaveError}</p>}
      <Button type="submit" variant="primary" disabled={nextActionSaving}>{nextActionSaving ? t('common.saving') : t('pipeline.saveNextAction')}<Save size={14} aria-hidden="true" /></Button>
    </form>}
    <section className="opportunity-commitments opportunity-linked-tasks"><h4>{t('pipeline.commitmentsTitle')}</h4>
      {commitmentsLoading && <div className="opp-sk-commits" aria-hidden="true">{Array.from({ length: 2 }, (_, i) => <article key={i} className="opp-sk-commit-item"><span className="skeleton opp-sk-commit-meta" style={{ width: `${[65, 50][i]}%` }} /><span className="skeleton opp-sk-commit-title" style={{ width: `${[80, 70][i]}%` }} /></article>)}</div>}
      {commitmentsError && <WorkspaceState kind="error" compact message={t('pipeline.commitmentsLoadFailed')}><Button onClick={() => void loadCommitmentActivities()}>{t('platform.retry')}</Button></WorkspaceState>}
      {taskActionError && !taskToEdit && !taskToComplete && !taskToCancel && <p className="error" role="alert">{t('tasks.updateFailed')}</p>}
      {!commitmentsLoading && !commitmentsError && commitmentTasks?.map((task) => { const canManageTask = canManageTasks || task.assignedToUserId === currentUserId; const overdue = new Date(task.dueAt).getTime() < Date.now(); return <article key={task.id} className={`opportunity-commitment-item${overdue ? ' is-overdue' : ''}`}><div className="opportunity-commitment-copy"><span className="opportunity-commitment-meta"><span className="opportunity-commitment-type">{t(`tasks.types.${task.type}`)}</span><span aria-hidden="true">·</span><span className={overdue ? 'opportunity-commitment-due overdue' : 'opportunity-commitment-due'}>{overdue && <AlertTriangle size={13} aria-hidden="true" />}{overdue && `${t('tasks.overdue')} · `}{formatDate(task.dueAt)}</span></span><strong>{task.title}</strong>{task.assignedToName && <small>{t('pipeline.commitmentAssignedTo', { name: task.assignedToName })}</small>}</div><div className="opportunity-commitment-actions"><div className="opportunity-commitment-primary-actions">{task.sourceConversationId && onOpenConversation && <Button type="button" onClick={() => { const conversationId = task.sourceConversationId; if (conversationId) onOpenConversation(conversationId) }}><MessageSquareText size={14} aria-hidden="true" />{t('tasks.openConversation')}</Button>}{onOpenTask && <Button type="button" className="opportunity-commitment-open" onClick={() => onOpenTask(task.id)}><ArrowUpRight size={14} aria-hidden="true" />{t('tasks.openTask')}</Button>}</div><div className="opportunity-commitment-secondary-actions">{canManageTasks && taskAssignees && <SelectField className="task-owner-select" aria-label={t('tasks.assignFor', { title: task.title })} value={task.assignedToUserId ?? ''} disabled={Boolean(taskActionBusyId)} onChange={(event) => void assignOpportunityTask(task, event.target.value)}><option value="">{t('tasks.unassigned')}</option>{taskAssignees.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</SelectField>}{canManageTask && <>{overdue && <Button type="button" disabled={Boolean(taskActionBusyId)} onClick={() => void rescheduleOpportunityTaskForTomorrow(task)}><CalendarClock size={14} aria-hidden="true" />{taskActionBusyId === task.id ? t('tasks.reschedulingTomorrow') : t('tasks.rescheduleTomorrow')}</Button>}<IconButton label={t('tasks.editFor', { title: task.title })} disabled={Boolean(taskActionBusyId) || taskEditSaving} onClick={() => openTaskEditor(task)}><Pencil size={15} aria-hidden="true" /></IconButton><IconButton className="task-cancel" label={t('tasks.cancelFor', { title: task.title })} disabled={Boolean(taskActionBusyId) || taskEditSaving} onClick={() => { setTaskActionError(false); setTaskToCancel(task) }}><Trash2 size={15} aria-hidden="true" /></IconButton><IconButton className="task-complete" label={t('tasks.completeFor', { title: task.title })} disabled={Boolean(taskActionBusyId) || taskEditSaving} onClick={() => { setTaskActionError(false); setTaskCompletionResult('completed'); setTaskCompletionNote(''); setTaskFollowUpTitle(task.title); setTaskFollowUpDueAt(`${dateTimeInputInOperationTimeZone(operationDayBoundary(1)).slice(0, 10)}T09:00`); setTaskToComplete(task) }}><Check size={16} aria-hidden="true" /></IconButton></>}</div></div></article> })}
      {!commitmentsLoading && !commitmentsError && commitmentTasks?.length === 0 && <p className="opportunity-context-empty">{t('pipeline.commitmentsEmpty')}</p>}
    </section>
    <div className="opportunity-summary-meta">
      <div className="opportunity-summary-contact"><strong><UserRound size={14} aria-hidden="true" />{contactName ?? t('pipelineWorklist.unknownContact')}</strong><OpportunityContactLinks email={opportunity.contactEmail} phone={opportunity.contactPhone} emailLabel={t('pipeline.contactEmailLink', { email: displayValue(opportunity.contactEmail) ?? '' })} phoneLabel={t('pipeline.contactPhoneLink', { phone: displayValue(opportunity.contactPhone) ?? '' })} /></div>
      {!terminal(opportunity.stage) && assignableClosers && (canManagePipeline || opportunity.ownerUserId === null) ? <label className="opportunity-owner-picker">{t('opportunityAssignment.assignCloser')}<SelectField aria-label={t('opportunityAssignment.assignCloserFor', { opportunity: opportunityName })} value={opportunity.ownerUserId ?? UNASSIGNED_OWNER_VALUE} disabled={ownerSaving} onChange={(event) => void assignOwner(event.target.value === UNASSIGNED_OWNER_VALUE ? '' : event.target.value)}>{opportunity.ownerUserId && !currentOwnerIsEligible && <option value={opportunity.ownerUserId} disabled>{t('opportunityAssignment.currentOutsideLine', { name: displayValue(opportunity.ownerName) ?? t('pipeline.unassignedOwner') })}</option>}<option value={UNASSIGNED_OWNER_VALUE} disabled={!canManagePipeline}>{t('pipeline.unassignedOwner')}</option>{opportunityClosers.map((closer) => <option key={closer.id} value={closer.id}>{closer.name}</option>)}</SelectField></label> : <div className="opportunity-owner-fallback"><small>{t('opportunityAssignment.assignCloser')}</small><strong>{displayValue(opportunity.ownerName) ?? t('pipeline.unassignedOwner')}</strong></div>}
      <p className="opportunity-person opportunity-created-by">{opportunity.createdByType === 'human' ? t('pipeline.createdBy', { name: displayValue(opportunity.createdByName) ?? t('pipeline.unknownCreator') }) : t(`pipeline.creationModes.${opportunity.createdByType}`)}</p>
    </div>
    <section className="opportunity-company-context" aria-labelledby={`opportunity-${opportunity.id}-company-context-title`}>
      <div className="opportunity-company-context-heading"><div><h4 id={`opportunity-${opportunity.id}-company-context-title`}>{t('pipeline.companyContext')}</h4><small>{t('pipeline.companyContextHint')}</small></div>{canEditDetails && <Button type="button" variant="quiet" disabled={companyContextSaving} onClick={toggleCompanyContextEdit}>{t(companyContextEditing ? 'pipeline.cancelCompanyContext' : 'pipeline.editCompanyContext')}</Button>}</div>
      {companyContextSaved && <p className="opportunity-company-context-status" role="status">{t('pipeline.companyContextSaved')}</p>}
      {!companyContextEditing ? <dl className="opportunity-company-context-grid">
        <div><dt>{t('accountProfileFields.legalName')}</dt><dd>{displayValue(opportunity.accountLegalName) ?? t('accountProfileFields.notProvided')}</dd></div>
        <div><dt>{t('accountProfileFields.taxId')}</dt><dd>{displayValue(opportunity.accountTaxId) ?? t('accountProfileFields.notProvided')}</dd></div>
        <div><dt>{t('accountProfileFields.studentCount')}</dt><dd>{opportunity.accountStudentCount === null ? t('accountProfileFields.notProvided') : opportunity.accountStudentCount.toLocaleString(i18n.language)}</dd></div>
        <div><dt>{t('accountProfileFields.employeeCount')}</dt><dd>{opportunity.accountEmployeeCount === null ? t('accountProfileFields.notProvided') : opportunity.accountEmployeeCount.toLocaleString(i18n.language)}</dd></div>
        <div><dt>{t('accountProfileFields.industry')}</dt><dd>{opportunity.accountIndustry ? t(`accountProfileFields.industries.${opportunity.accountIndustry}`) : t('accountProfileFields.notProvided')}</dd></div>
        <div><dt>{t('accountProfileFields.primaryBank')}</dt><dd>{opportunity.accountPrimaryBank && ACCOUNT_BANKS.some((bank) => bank === opportunity.accountPrimaryBank) ? t(`accountProfileFields.banks.${opportunity.accountPrimaryBank}`) : t('accountProfileFields.notProvided')}</dd></div>
        <div><dt>{t('accountProfileFields.usedSystemBefore')}</dt><dd>{opportunity.accountUsedSystemBefore === null ? t('accountProfileFields.notProvided') : t(opportunity.accountUsedSystemBefore ? 'accountProfileFields.usedSystemYes' : 'accountProfileFields.usedSystemNo')}{opportunity.accountPreviousSystemName ? ` · ${opportunity.accountPreviousSystemName}` : ''}</dd></div>
      </dl> : <form className="opportunity-company-context-form" onSubmit={(event) => void saveCompanyContext(event)}>
        <label>{t('accountProfileFields.name')}<TextField disabled={companyContextSaving} value={companyNameDraft} onChange={(event) => setCompanyNameDraft(event.target.value)} maxLength={240} required /></label>
        <label>{t('accountProfileFields.legalName')}<TextField disabled={companyContextSaving} value={companyLegalNameDraft} onChange={(event) => setCompanyLegalNameDraft(event.target.value)} maxLength={240} /></label>
        <label>{t('accountProfileFields.taxId')}<TextField inputMode="numeric" disabled={companyContextSaving} value={companyTaxIdDraft} onChange={(event) => setCompanyTaxIdDraft(event.target.value.replace(/\D/g, '').slice(0, 14))} onBlur={() => setCompanyTaxIdTouched(true)} maxLength={14} error={(companyTaxIdTouched || companyContextSubmitAttempted) && companyTaxIdDraft && !isValidCnpj(companyTaxIdDraft) ? t('formControls.invalidFormat') : undefined} /></label>
        <label>{t('accountProfileFields.studentCount')}<NumericField mode="integer" min={0} max={10000000} disabled={companyContextSaving} value={companyStudentCountDraft} onValueChange={setCompanyStudentCountDraft} /></label>
        <label>{t('accountProfileFields.employeeCount')}<NumericField mode="integer" min={0} max={10000000} disabled={companyContextSaving} value={companyEmployeeCountDraft} onValueChange={setCompanyEmployeeCountDraft} /></label>
        <label>{t('accountProfileFields.industry')}<SelectField disabled={companyContextSaving} value={companyIndustryDraft} onChange={(event) => setCompanyIndustryDraft(ACCOUNT_INDUSTRIES.find((industry) => industry === event.target.value) ?? ACCOUNT_PROFILE_EMPTY_VALUE)}><option value={ACCOUNT_PROFILE_EMPTY_VALUE}>{t('accountProfileFields.notProvided')}</option>{ACCOUNT_INDUSTRIES.map((industry) => <option key={industry} value={industry}>{t(`accountProfileFields.industries.${industry}`)}</option>)}</SelectField></label>
        <label>{t('accountProfileFields.primaryBank')}<SelectField disabled={companyContextSaving} value={companyPrimaryBankDraft} onChange={(event) => setCompanyPrimaryBankDraft(ACCOUNT_BANKS.find((bank) => bank === event.target.value) ?? ACCOUNT_PROFILE_EMPTY_VALUE)}><option value={ACCOUNT_PROFILE_EMPTY_VALUE}>{t('accountProfileFields.notProvided')}</option>{ACCOUNT_BANKS.map((bank) => <option key={bank} value={bank}>{t(`accountProfileFields.banks.${bank}`)}</option>)}</SelectField></label>
        <label>{t('accountProfileFields.usedSystemBefore')}<SelectField disabled={companyContextSaving} value={companyUsedSystemDraft} onChange={(event) => setCompanyUsedSystemDraft(event.target.value)}><option value="">{t('accountProfileFields.notProvided')}</option><option value="true">{t('accountProfileFields.usedSystemYes')}</option><option value="false">{t('accountProfileFields.usedSystemNo')}</option></SelectField></label>
        {companyUsedSystemDraft === 'true' && <label>{t('accountProfileFields.previousSystemName')}<TextField disabled={companyContextSaving} value={companyPreviousSystemDraft} onChange={(event) => setCompanyPreviousSystemDraft(event.target.value)} maxLength={240} /></label>}
        {companyContextError && <p className="form-error" role="alert">{t('pipeline.companyContextSaveFailed')}</p>}
        <Button type="submit" variant="primary" disabled={companyContextSaving}>{companyContextSaving ? t('common.saving') : t('pipeline.saveCompanyContext')}<Save size={14} aria-hidden="true" /></Button>
      </form>}
    </section>
    <div className="opportunity-last-activity"><History size={14} aria-hidden="true" /><span><strong>{t('pipeline.latestInteraction')}</strong>{opportunity.lastActivity ? <><small>{t(`activityTypes.${opportunity.lastActivity.type}`)}{latestActivitySubject ? ` · ${latestActivitySubject}` : ''}</small>{latestActivityResult && <small>{t('pipeline.activityResult')}: {latestActivityResult}</small>}<small>{formatOperationDateTime(opportunity.lastActivity.occurredAt, i18n.language)}</small></> : <small>{t('pipeline.noInteractions')}</small>}</span></div>
    <div className="opportunity-briefing">
      <div className="opportunity-briefing-header">
        <span className="opportunity-briefing-title"><Sparkles size={14} aria-hidden="true" />{t('pipeline.generateBriefing')}</span>
        <Button type="button" onClick={() => void generateBriefing()} aria-busy={briefingLoading} disabled={briefingLoading}>{briefingLoading ? t('pipeline.briefingGenerating') : briefingText ? t('pipeline.briefingRegenerate') : t('pipeline.generateBriefing')}</Button>
      </div>
      {briefingError && <p className="opportunity-briefing-error" role="alert">{t('pipeline.briefingError')}</p>}
      {briefingText && <div className="opportunity-briefing-panel"><pre>{briefingText}</pre></div>}
    </div>
    <section className="opportunity-context-section">
      <button type="button" className="opportunity-context-toggle" aria-expanded={conversationContextExpanded} aria-controls={`opportunity-${opportunity.id}-context`} onClick={() => setConversationContextExpanded((expanded) => !expanded)}><span>{t('pipeline.conversationContext')}</span><ChevronDown size={15} aria-hidden="true" /></button>
      {conversationContextExpanded && <div id={`opportunity-${opportunity.id}-context`} className="opportunity-context-content">
        {contextsLoading && <div className="opp-sk-contexts" aria-hidden="true">{Array.from({ length: 2 }, (_, i) => <span key={i} className="opp-sk-ctx-item"><span className="skeleton opp-sk-ctx-date" /><span className="skeleton opp-sk-ctx-line" style={{ width: `${[85, 70][i]}%` }} /><span className="skeleton opp-sk-ctx-line" style={{ width: `${[72, 85][i]}%` }} /></span>)}</div>}
        {contextsError && <WorkspaceState kind="error" compact message={t('pipeline.contextLoadFailed')}><Button onClick={() => void loadConversationContexts()}>{t('platform.retry')}</Button></WorkspaceState>}
        {conversationContexts?.length === 0 && <p className="opportunity-context-empty">{t('pipeline.noConversationContext')}</p>}
        {conversationContexts?.map((context) => <article key={context.conversationId} className="opportunity-conversation-context-item"><small>{formatDate(context.capturedAt)}</small><p>{context.summary}</p>{context.confirmedFacts.length > 0 && <div><strong>{t('pipeline.confirmedFacts')}</strong><ul>{context.confirmedFacts.map((fact, index) => <li key={`${context.conversationId}-fact-${index}`}>{fact}</li>)}</ul></div>}{context.unknowns.length > 0 && <div><strong>{t('pipeline.openQuestions')}</strong><ul>{context.unknowns.map((unknown, index) => <li key={`${context.conversationId}-unknown-${index}`}>{unknown}</li>)}</ul></div>}</article>)}
      </div>}
    </section>
    {opportunity.lossReason && <p className="opportunity-loss">{t('pipeline.lossReason')}: {opportunity.lossReasonCategory ? `${t(`pipeline.lossReasonCategories.${opportunity.lossReasonCategory}`)} · ` : ''}{opportunity.lossReason}</p>}
    {canEditDetails && <Button className="opportunity-edit" onClick={() => { setTargetKey(currentKey); setTargetPipelineId(opportunity.pipelineId); setTargetStages(availableStages); setOwnerDraft(opportunity.ownerUserId ?? UNASSIGNED_OWNER_VALUE); setEditing(true); setActiveTab(OPPORTUNITY_MODAL_TAB.edit) }}><Save size={14} />{t('pipeline.editDetails')}</Button>}
    {canMove && <div className="opportunity-terminal-actions">
      <Button className="opportunity-edit" onClick={() => { setTargetKey(currentKey); setTargetPipelineId(opportunity.pipelineId); setTargetStages(availableStages); setEditing(true); setActiveTab(OPPORTUNITY_MODAL_TAB.move) }}><TrendingUp size={14} />{t('pipeline.advance')}</Button>
      {availableStages.some((stage) => stage.isActive && stage.stage === 'won') && <Button className="opportunity-mark-won" onClick={() => beginTerminalTransition('won')}><CheckCircle2 size={14} aria-hidden="true" />{t('pipeline.markWon')}</Button>}
      {availableStages.some((stage) => stage.isActive && stage.stage === 'lost') && <Button className="opportunity-mark-lost" onClick={() => beginTerminalTransition('lost')}><CircleX size={14} aria-hidden="true" />{t('pipeline.markLost')}</Button>}
    </div>}
    {opportunity.canUpdate && <Button className="opportunity-history-toggle" onClick={openActivityForm}><MessageSquarePlus size={14} />{t('pipeline.logActivity')}</Button>}
    {error && !editing && <p className="error">{error}</p>}
  </article>
  const moveForm = editing && (activeTab === OPPORTUNITY_MODAL_TAB.edit ? canEditDetails : canMove) ? <form className={`opportunity-transition${activeTab === OPPORTUNITY_MODAL_TAB.edit ? ' is-editing-details' : ''}`} onSubmit={submit}>
    {activeTab === OPPORTUNITY_MODAL_TAB.edit && !terminal(opportunity.stage) && assignableClosers && (canManagePipeline || opportunity.ownerUserId === null) && <label className="opportunity-owner-picker">{t('opportunityAssignment.assignCloser')}<SelectField aria-label={t('opportunityAssignment.assignCloserFor', { opportunity: opportunityName })} value={ownerDraft} disabled={saving || ownerSaving} onChange={(event) => setOwnerDraft(event.target.value)}>{opportunity.ownerUserId && !currentOwnerIsEligible && <option value={opportunity.ownerUserId} disabled>{t('opportunityAssignment.currentOutsideLine', { name: displayValue(opportunity.ownerName) ?? t('pipeline.unassignedOwner') })}</option>}<option value={UNASSIGNED_OWNER_VALUE} disabled={!canManagePipeline}>{t('pipeline.unassignedOwner')}</option>{opportunityClosers.map((closer) => <option key={closer.id} value={closer.id}>{closer.name}</option>)}</SelectField></label>}
      {activeTab === OPPORTUNITY_MODAL_TAB.move && canManagePipeline && pipelines.length > 1 && <label>{t('pipeline.selectPipeline')}<SelectField value={targetPipelineId} disabled={transferLoading} onChange={(event) => void selectTargetPipeline(event.target.value)}>{pipelines.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</SelectField></label>}
      <div className="pipeline-transition-stage-row">
        {activeTab === OPPORTUNITY_MODAL_TAB.move && <label>{t('pipeline.nextStage')}<SelectField value={targetKey} onChange={(event) => setTargetKey(event.target.value)}>{!targetKey && <option value="">{t('pipeline.selectStage')}</option>}{allowedStages.map((stage) => <option key={stage.key} value={stage.key}>{stage.key === currentKey ? t('pipeline.keepStage') + ' · ' : ''}{stage.isSystem ? t(`opportunityStages.${stage.stage}`) : stage.name}</option>)}</SelectField></label>}
        {!terminal(targetStage) && <label>{t('pipeline.nextAction')}<TextField value={nextAction} onChange={(event) => setNextAction(event.target.value)} minLength={3} maxLength={500} required /></label>}
      </div>
      {targetStage === 'won' ? <div className="pipeline-conditional pipeline-conditional-triple"><label>{t('pipeline.amount')}<CurrencyField currency={currency} min={0.01} max={999_999_999_999.99} value={amount} onValueChange={setAmount} required /></label><label>{t('pipeline.currency')}<TextField value={currency} onChange={(event) => setCurrency(event.target.value.replace(/[^a-zA-Z]/g, '').slice(0, 3).toUpperCase())} pattern="[A-Za-z]{3}" minLength={3} maxLength={3} required /></label><label>{t('pipeline.closedAt')}<CalendarField mode="datetime-local" value={closedAt} onValueChange={setClosedAt} required /></label></div> : targetStage === 'lost' ? <div className="pipeline-loss-fields"><label>{t('pipeline.lossReasonCategory')}<SelectField value={lossReasonCategory} onChange={(event) => { if (['timing', 'competitor', 'price', 'fit', 'priority', 'product', 'no_decision_maker', 'no_response', 'other'].includes(event.target.value)) setLossReasonCategory(event.target.value as typeof lossReasonCategory) }}>{(['timing', 'competitor', 'price', 'fit', 'priority', 'product', 'no_decision_maker', 'no_response', 'other'] as const).map((category) => <option key={category} value={category}>{t(`pipeline.lossReasonCategories.${category}`)}</option>)}</SelectField></label><label>{t('pipeline.lossReason')}<TextareaField value={lossReason} onChange={(event) => setLossReason(event.target.value)} minLength={3} maxLength={1000} required /></label></div> : <div className="pipeline-conditional pipeline-conditional-estimated"><label>{t('pipeline.nextActionAt')}<CalendarField mode="datetime-local" value={nextActionAt} onValueChange={setNextActionAt} required /></label><label>{t('pipeline.estimatedCloseDate')}<CalendarField mode="date" value={estimatedCloseDate} onValueChange={setEstimatedCloseDate} required /></label><label>{t('pipeline.forecastCategory')}<SelectField value={forecastCategory} onChange={(event) => { if (['pipeline', 'best_case', 'commit', 'omitted'].includes(event.target.value)) setForecastCategory(event.target.value as typeof forecastCategory) }}>{(['pipeline', 'best_case', 'commit', 'omitted'] as const).map((category) => <option key={category} value={category}>{t(`pipeline.forecastCategories.${category}`)}</option>)}</SelectField></label><label>{t('pipeline.estimatedAmount')}<CurrencyField currency={currency} min={0.01} max={999_999_999_999.99} value={amount} onValueChange={setAmount} /></label><label>{t('pipeline.currency')}<TextField value={currency} onChange={(event) => setCurrency(event.target.value.replace(/[^a-zA-Z]/g, '').slice(0, 3).toUpperCase())} pattern="[A-Za-z]{3}" minLength={3} maxLength={3} /></label></div>}
      {terminal(targetStage) && activeTab !== OPPORTUNITY_MODAL_TAB.edit && <p className="opportunity-terminal-warning" role="note"><LockKeyhole size={15} aria-hidden="true" />{t('pipeline.terminalLockNotice')}</p>}
      <label>{opportunity.stage === 'lost' && targetStage !== 'lost' ? t('pipeline.reopenReason') : targetStage === opportunity.stage ? t('pipeline.updateReason') : t('pipeline.transitionNote')}<TextareaField value={reason} onChange={(event) => setReason(event.target.value)} minLength={targetStage === opportunity.stage || opportunity.stage === 'lost' && targetStage !== 'lost' ? 3 : undefined} maxLength={1000} required={targetStage === opportunity.stage || opportunity.stage === 'lost' && targetStage !== 'lost'} /></label>
      {targetPipelineId !== opportunity.pipelineId && targetStages.filter((stage) => stage.stage !== 'won' && stage.stage !== 'lost').length === 0 && <p className="pipeline-stage-required-hint">{t('pipelineStageSettings.addStageBeforeMove')}</p>}
      {error && <p className="error">{error}</p>}<Button variant="primary" disabled={saving || transferLoading || !targetKey}>{saving ? t('common.saving') : targetStage === 'won' ? t('pipeline.confirmWon') : targetStage === 'lost' ? t('pipeline.confirmLost') : t(activeTab === OPPORTUNITY_MODAL_TAB.edit ? 'pipeline.saveOpportunityDetails' : 'pipeline.saveTransition')}<Save size={14} /></Button>
    </form> : null
  const timelineContent = activities !== null && <div className="opportunity-timeline">
      {opportunity.canUpdate && <>
        <Button className="opportunity-edit opportunity-log-activity" aria-expanded={activityFormOpen} onClick={() => { if (activityFormOpen) cancelActivityForm(); else openActivityForm() }}><MessageSquarePlus size={14} />{t('pipeline.logActivity')}</Button>
        <div className="pipeline-quick-activities" role="group" aria-label={t('pipeline.quickActivities')}>
          <Button type="button" onClick={() => openQuickActivity('call', t('pipeline.quickCall'))}><Phone size={14} />{t('pipeline.quickCall')}</Button>
          <Button type="button" onClick={() => openQuickActivity('meeting', t('pipeline.quickMeeting'))}><CalendarClock size={14} />{t('pipeline.quickMeeting')}</Button>
          <Button type="button" onClick={() => openQuickActivity('call', t('pipeline.quickNoResponse'), t('pipeline.quickNoResponse'))}><PhoneMissed size={14} />{t('pipeline.quickNoResponse')}</Button>
          <Button type="button" onClick={() => openQuickActivity('email', t('pipeline.quickEmail'))}><Mail size={14} />{t('pipeline.quickEmail')}</Button>
          <Button type="button" onClick={() => openQuickActivity('message', t('pipeline.quickMessage'))}><Send size={14} />{t('pipeline.quickMessage')}</Button>
        </div>
        {activityFormOpen && <form ref={activityFormRef} className="activity-form" onSubmit={submitActivity}>
        <strong>{t('pipeline.logActivity')}</strong>
      <div className={`activity-form-fields${quickActivityMode ? ' is-quick' : ''}`}>{!quickActivityMode && <label>{t('pipeline.activityType')}<SelectField value={activityType} onChange={(event) => { if (isActivityType(event.target.value)) setActivityType(event.target.value) }}>{activityTypes.map((type) => <option key={type} value={type}>{t(`activityTypes.${type}`)}</option>)}</SelectField></label>}<label>{t('pipeline.activitySubject')}<TextField value={activitySubject} onChange={(event) => setActivitySubject(event.target.value)} minLength={2} maxLength={240} required /></label>{!quickActivityMode && <label>{t('pipeline.occurredAt')}<CalendarField mode="datetime-local" value={activityOccurredAt} onValueChange={(value) => setActivityOccurredAt(value)} required /></label>}<label>{t('pipeline.activityResult')}<TextField value={activityResult} onChange={(event) => setActivityResult(event.target.value)} maxLength={1000} required={quickActivityMode} /></label>{!quickActivityMode && <label className="activity-details-field">{t('pipeline.activityDetails')}<TextareaField value={activityDetails} onChange={(event) => setActivityDetails(event.target.value)} maxLength={5000} /></label>}</div>
        {error && <p className="error">{error}</p>}<div className="activity-form-actions"><Button type="button" disabled={activitySaving} onClick={cancelActivityForm}>{t('common.cancel')}</Button><Button variant="primary" disabled={activitySaving}>{activitySaving ? t('common.saving') : t('pipeline.saveActivity')}</Button></div>
      </form>}
      </>}
      {timeline.length === 0 ? <p className="activity-empty">{t('pipeline.noTimeline')}</p> : <div className="opportunity-history-visual">
        {timelineRail && <span className="opportunity-history-track" aria-hidden="true" style={{ top: timelineRail.top, height: timelineRail.height }} />}
        <ol ref={timelineListRef} className="opportunity-history opportunity-visual-timeline">{timeline.map((item, index) => {
        const itemDay = operationDateKey(item.timestamp)
        const previousDay = index > 0 ? operationDateKey(timeline[index - 1].timestamp) : null
        const title = item.kind === 'stage' ? item.fromStage ? `${item.fromStage === 'custom' ? displayValue(item.fromPipelineStageName) ?? t('pipelineStageSettings.custom') : t(`opportunityStages.${item.fromStage}`)} → ${item.toStage === 'custom' ? displayValue(item.toPipelineStageName) ?? t('pipelineStageSettings.custom') : t(`opportunityStages.${item.toStage}`)}` : t('pipeline.opportunityCreated') : item.kind === 'task' ? `${t('tasks.lead')} · ${item.title}` : item.kind === 'proposal' ? `${t('pipeline.proposalVersion', { version: item.version })} · ${new Intl.NumberFormat(i18n.language, { style: 'currency', currency: item.currency }).format(Number(item.amount))}` : item.kind === 'message' ? t(`pipeline.timelineMessage.${item.direction}`) : item.kind === 'handoff' ? t(`pipeline.timelineHandoff.${item.event}`) : `${t(`activityTypes.${item.type}`)}${displayValue(item.subject) ? ` · ${displayValue(item.subject)}` : ''}`
        const details = displayValue(item.kind === 'stage' ? item.reason : item.kind === 'task' ? `${item.status === 'open' ? t('tasks.openStatus') : item.status === 'completed' ? t('taskCompletion.results.completed') : t('tasks.status.cancelled')} · ${t('tasks.dueAt')}: ${formatDate(item.dueAt)}` : item.kind === 'proposal' ? t(`pipeline.billingTerms.${item.billingTerm}`) : item.kind === 'message' ? (item.bodyText ?? item.transcriptText ?? t('pipeline.timelineMessage.media')) : item.kind === 'handoff' ? (item.event === 'returned' ? item.returnReason : item.event === 'requested' ? item.reason : null) : item.details)
        const actorName = item.kind === 'handoff' ? (item.event === 'accepted' ? (displayValue(item.closerName) ?? t('pipeline.unknownCreator')) : item.requestedByAgent ? t('pipeline.creationModes.ai') : (displayValue(item.requestedByName) ?? t('pipeline.unknownCreator'))) : displayValue(item.kind === 'proposal' ? item.createdByName : item.actorName) ?? t('pipeline.unknownCreator')
        const result = item.kind === 'activity' ? displayValue(item.result) : null
        const metaLine = item.kind === 'message' && item.conversationName ? `${actorName} · ${item.conversationName} · ${formatDate(item.timestamp)}` : `${actorName} · ${formatDate(item.timestamp)}`
        return <Fragment key={`${item.kind}-${item.id}-${item.kind === 'handoff' ? item.event : ''}`}>{itemDay !== previousDay && <li className="opportunity-history-date" role="presentation"><span>{formatOperationDateTime(item.timestamp, i18n.language, { dateStyle: 'full' })}</span></li>}<li className={`timeline-event timeline-event-${item.kind}${item.kind === 'handoff' ? ` timeline-event-handoff-${item.event}` : ''}`}><span className="timeline-marker" aria-hidden="true"/><span>{title}</span>{item.kind === 'activity' && opportunity.canUpdate && <IconButton className="pipeline-activity-delete" label={t('pipeline.deleteActivity')} disabled={activityDeleting} onClick={() => setActivityToDelete(item)}><Trash2 size={14} aria-hidden="true" /></IconButton>}<small>{metaLine}</small>{details && <p>{details}</p>}{result && <p><strong>{t('pipeline.activityResult')}:</strong> {result}</p>}{item.kind === 'message' && <button type="button" className="timeline-view-conv" onClick={() => onPrepareInbox(item.conversationId, '')}>{t('pipeline.timelineMessage.openConversation')}</button>}</li></Fragment>
      })}</ol>
      </div>}
    </div>
  const availableModalTabs = OPPORTUNITY_MODAL_TAB_ORDER.filter((tab) => tab === OPPORTUNITY_MODAL_TAB.edit ? canEditDetails : tab !== OPPORTUNITY_MODAL_TAB.move || canMove)
  useEffect(() => { if ((!canMove && activeTab === OPPORTUNITY_MODAL_TAB.move) || (!canEditDetails && activeTab === OPPORTUNITY_MODAL_TAB.edit)) setActiveTab(OPPORTUNITY_MODAL_TAB.overview) }, [activeTab, canMove, canEditDetails])
  const tabTitle = (tab: OpportunityModalTab) => t(`pipeline.tabs.${tab}`)
  const activateModalTab = (tab: OpportunityModalTab) => {
    if (tab === OPPORTUNITY_MODAL_TAB.edit || tab === OPPORTUNITY_MODAL_TAB.move && !editing) {
      setTargetKey(currentKey)
      setTargetPipelineId(opportunity.pipelineId)
      setTargetStages(availableStages)
      setEditing(true)
    }
    setActiveTab(tab)
  }
  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const currentIndex = availableModalTabs.indexOf(activeTab)
    const nextIndex = event.key === 'ArrowRight' ? (currentIndex + 1) % availableModalTabs.length : event.key === 'ArrowLeft' ? (currentIndex - 1 + availableModalTabs.length) % availableModalTabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? availableModalTabs.length - 1 : -1
    if (nextIndex < 0) return
    event.preventDefault()
    const nextTab = availableModalTabs[nextIndex]
    activateModalTab(nextTab)
    window.requestAnimationFrame(() => document.getElementById(`opportunity-${opportunity.id}-tab-${nextTab}`)?.focus())
  }
  const amountLabel = numericAmount !== null ? new Intl.NumberFormat(i18n.language, { style: 'currency', currency: displayCurrency && /^[A-Z]{3}$/.test(displayCurrency) ? displayCurrency : 'BRL', maximumFractionDigits: 0 }).format(numericAmount) : null
  const nextActionLabel = opportunity.nextActionAt
    ? `${overdue ? `${t('pipeline.viewsList.overdue')} · ` : ''}${opportunity.nextAction ?? t('pipeline.actionMissing')} · ${formatDate(opportunity.nextActionAt)}`
    : t('pipeline.actionMissing')
  return <>
    <article className={`opportunity-card opportunity-card-compact${overdue ? ' at-risk' : ''}`} draggable={(opportunity.canUpdate || opportunity.stage === 'lost' && opportunity.canEditDetails) && opportunity.stage !== 'won'} onDragStart={(event) => { if ((event.target as HTMLElement).closest('button')) { event.preventDefault(); return } const card = event.currentTarget; const rect = card.getBoundingClientRect(); const ghost = card.cloneNode(true) as HTMLElement; ghost.style.cssText = `position:fixed;top:-1000px;left:-1000px;width:${rect.width}px;transform:rotate(-2deg) scale(1.03);box-shadow:0 18px 36px #0f172a35;border-radius:10px;opacity:.98`; document.body.append(ghost); event.dataTransfer.setDragImage(ghost, Math.min(36, rect.width / 2), 24); window.setTimeout(() => ghost.remove(), 0); card.classList.add('is-dragging'); event.dataTransfer.setData('text/opportunity-id', opportunity.id); event.dataTransfer.effectAllowed = 'move' }} onDragEnd={(event) => event.currentTarget.classList.remove('is-dragging')}>
      <Button type="button" className="opportunity-card-open" onClick={() => setOpen(true)}>
        <span className="opportunity-card-top"><strong>{opportunityName}</strong>{health && <span className={`opportunity-health-badge opportunity-health-badge--${health}`} role="img" aria-label={t(`pipeline.health.${health}`)}></span>}</span>
        <span className="opportunity-card-compact-meta">{[accountName, contactName ?? t('pipelineWorklist.unknownContact')].filter(Boolean).join(' · ')}</span>
        <span className="opportunity-card-owner"><UserRound size={12} aria-hidden="true" />{opportunity.ownerName ?? t('pipeline.unassignedOwner')}</span>
        <span className="opportunity-card-compact-footer"><span className="pipeline-stage-pill">{stageLabel}</span>{amountLabel && <strong className="opportunity-value">{amountLabel}</strong>}</span>
        <span className={`opportunity-card-compact-action${overdue ? ' overdue' : !opportunity.nextActionAt ? ' missing' : ''}`} title={nextActionLabel}>
          {opportunity.nextActionAt ? <CalendarClock size={14} aria-hidden="true" /> : <AlertTriangle size={14} aria-hidden="true" />}
          <span>{nextActionLabel}</span>
        </span>
      </Button>
      {canMove && <IconButton className="opportunity-card-move-stage" label={t('pipeline.tabs.move')} onClick={() => { setOpen(true); setActiveTab(OPPORTUNITY_MODAL_TAB.move) }}><TrendingUp size={15} aria-hidden="true" /></IconButton>}
      {opportunity.canUpdate && <div className="opportunity-card-quick-actions" role="group" aria-label={t('pipeline.quickActivities')}>
        <IconButton label={t('pipeline.quickCall')} onClick={() => { setOpen(true); openQuickActivity('call', t('pipeline.quickCall')) }}><Phone size={14} aria-hidden="true" /></IconButton>
        <IconButton label={t('pipeline.quickMeeting')} onClick={() => { setOpen(true); openQuickActivity('meeting', t('pipeline.quickMeeting')) }}><CalendarClock size={14} aria-hidden="true" /></IconButton>
        <IconButton label={t('pipeline.quickNoResponse')} onClick={() => { setOpen(true); openQuickActivity('call', t('pipeline.quickNoResponse'), t('pipeline.quickNoResponse')) }}><PhoneMissed size={14} aria-hidden="true" /></IconButton>
        <IconButton label={t('pipeline.quickEmail')} onClick={() => { setOpen(true); openQuickActivity('email', t('pipeline.quickEmail')) }}><Mail size={14} aria-hidden="true" /></IconButton>
      </div>}
    </article>
    <Modal open={open} onOpenChange={(nextOpen) => { setOpen(nextOpen); if (!nextOpen) { setPendingDropKey(null); setEditing(false); setTargetKey(currentKey); setTargetPipelineId(opportunity.pipelineId); setTargetStages(availableStages); setActiveTab(OPPORTUNITY_MODAL_TAB.overview) } }} title={opportunityName} description={modalDescription || undefined} closeLabel={t('common.close')} className="pipeline-opportunity-modal">
      {pendingDropKey && <p className="pipeline-drop-confirmation">{t('pipeline.dropConfirmation', { stage: availableStages.find((item) => item.key === pendingDropKey)?.name ?? t(`opportunityStages.${targetStage}`) })}</p>}
      <Tabs className="opportunity-modal-tabs" role="tablist" aria-label={t('pipeline.tabsLabel')} onKeyDown={handleTabKeyDown}>
        {availableModalTabs.map((tab) => <Button key={tab} type="button" id={`opportunity-${opportunity.id}-tab-${tab}`} role="tab" aria-selected={activeTab === tab} aria-controls={`opportunity-${opportunity.id}-panel`} tabIndex={activeTab === tab ? 0 : -1} className={activeTab === tab ? 'is-active' : ''} onClick={() => activateModalTab(tab)}>{tab === OPPORTUNITY_MODAL_TAB.overview ? <LayoutGrid size={15} aria-hidden="true" /> : tab === OPPORTUNITY_MODAL_TAB.history ? <History size={15} aria-hidden="true" /> : tab === OPPORTUNITY_MODAL_TAB.proposals ? <FileText size={15} aria-hidden="true" /> : tab === OPPORTUNITY_MODAL_TAB.attachments ? <Paperclip size={15} aria-hidden="true" /> : tab === OPPORTUNITY_MODAL_TAB.edit ? <Save size={15} aria-hidden="true" /> : <TrendingUp size={15} aria-hidden="true" />}{tabTitle(tab)}</Button>)}
      </Tabs>
      <section key={activeTab} className="opportunity-modal-panel" id={`opportunity-${opportunity.id}-panel`} role="tabpanel" aria-labelledby={`opportunity-${opportunity.id}-tab-${activeTab}`} tabIndex={0}>
        {activeTab === OPPORTUNITY_MODAL_TAB.overview && details}
        {activeTab === OPPORTUNITY_MODAL_TAB.history && (timelineLoading ? <div className="opp-sk-timeline" aria-hidden="true">{Array.from({ length: 3 }, (_, i) => <div key={i} className="opp-sk-tl-row"><span className="skeleton opp-sk-tl-dot" /><div><span className="skeleton opp-sk-tl-title" style={{ width: `${[72, 60, 80][i]}%` }} /><span className="skeleton opp-sk-tl-meta" style={{ width: `${[55, 68, 48][i]}%` }} /></div></div>)}</div> : timelineError ? <WorkspaceState kind="error" compact message={t('errors.loadOpportunityHistory')}><Button onClick={() => void loadTimeline()}>{t('platform.retry')}</Button></WorkspaceState> : timelineContent)}
        {activeTab === OPPORTUNITY_MODAL_TAB.proposals && <OpportunityProposals opportunity={opportunity} onUpdated={onProposalRecorded} />}
        {activeTab === OPPORTUNITY_MODAL_TAB.attachments && <OpportunityAttachments opportunity={opportunity} canAdd={canEditDetails} />}
        {activeTab === OPPORTUNITY_MODAL_TAB.edit && <div className="opportunity-move-panel">{moveForm}</div>}
        {activeTab === OPPORTUNITY_MODAL_TAB.move && <div className="opportunity-move-panel">{moveForm}</div>}
      </section>
    </Modal>
    <Modal open={taskToEdit !== null} onOpenChange={(nextOpen) => { if (!nextOpen && !taskEditSaving) { setTaskToEdit(null); setTaskActionError(false); setTaskEditSubmitAttempted(false) } }} title={t('tasks.edit')} description={t('tasks.editHint')} closeLabel={t('common.close')} className="task-edit-modal">
      <form className="task-edit-form" onSubmit={(event) => void saveTaskEdit(event)}>
        <label>{t('tasks.action')}<TextField value={taskEditTitle} onChange={(event) => { setTaskEditTitle(event.target.value); setTaskActionError(false) }} maxLength={240} error={taskEditSubmitAttempted && taskEditTitle.trim().length < 2 ? t('formControls.minimumLength', { count: 2 }) : undefined} disabled={taskEditSaving} /></label>
        <label>{t('tasks.typeLabel')}<SelectField value={taskEditType} onChange={(event) => setTaskEditType(TASK_TYPES.find((type) => type === event.target.value) ?? 'general')} disabled={taskEditSaving}>{TASK_TYPES.map((type) => <option key={type} value={type}>{t(`tasks.types.${type}`)}</option>)}</SelectField></label>
        <label>{t('tasks.dueAt')}<CalendarField mode="datetime-local" value={taskEditDueAt} onValueChange={setTaskEditDueAt} required disabled={taskEditSaving} /></label>
        {taskActionError && <p className="form-error" role="alert">{t('tasks.updateFailed')}</p>}
        <div className="task-edit-actions"><Button type="button" disabled={taskEditSaving} onClick={() => { setTaskToEdit(null); setTaskActionError(false); setTaskEditSubmitAttempted(false) }}>{t('common.cancel')}</Button><Button type="submit" variant="primary" disabled={taskEditSaving}>{taskEditSaving ? t('common.saving') : t('tasks.saveChanges')}</Button></div>
      </form>
    </Modal>
    <Modal open={taskToComplete !== null} onOpenChange={(nextOpen) => { if (!nextOpen && !taskActionBusyId) { setTaskToComplete(null); setTaskActionError(false) } }} title={t('tasks.complete')} description={t('taskCompletion.followUpRequired')} closeLabel={t('common.close')} className="opportunity-task-completion-modal">
      <form className="opportunity-task-completion-form" onSubmit={(event) => void completeOpportunityTask(event)}>
        <p className="task-completion-task-title">{taskToComplete?.title}</p>
        <label>{t('taskCompletion.result')}<SelectField value={taskCompletionResult} onChange={(event) => setTaskCompletionResult(event.target.value as NonNullable<TaskDto['completionResult']>)} disabled={Boolean(taskActionBusyId)}><option value="completed">{t('taskCompletion.results.completed')}</option><option value="contacted">{t('taskCompletion.results.contacted')}</option><option value="no_response">{t('taskCompletion.results.no_response')}</option><option value="follow_up">{t('taskCompletion.results.follow_up')}</option></SelectField></label>
        <label>{t('taskCompletion.resultNote')}<TextareaField value={taskCompletionNote} onChange={(event) => setTaskCompletionNote(event.target.value)} maxLength={2000} disabled={Boolean(taskActionBusyId)} /></label>
        <section className="task-follow-up"><header><CalendarClock size={17} aria-hidden="true" /><div><h5>{t('taskCompletion.nextTask')}</h5><p>{t('taskCompletion.followUpRequired')}</p></div></header><div className="task-follow-up-fields"><label>{t('taskCompletion.followUpTitle')}<TextField value={taskFollowUpTitle} onChange={(event) => setTaskFollowUpTitle(event.target.value)} minLength={2} maxLength={240} required disabled={Boolean(taskActionBusyId)} /></label><label>{t('taskCompletion.followUpDueAt')}<CalendarField mode="datetime-local" value={taskFollowUpDueAt} onValueChange={setTaskFollowUpDueAt} min={dateTimeInputInOperationTimeZone(new Date().toISOString())} required disabled={Boolean(taskActionBusyId)} /></label></div></section>
        {taskActionError && <p className="form-error" role="alert">{t('errors.completeTask')}</p>}
        <div className="task-edit-actions"><Button type="button" disabled={Boolean(taskActionBusyId)} onClick={() => { setTaskToComplete(null); setTaskActionError(false) }}>{t('common.cancel')}</Button><Button type="submit" variant="primary" disabled={Boolean(taskActionBusyId) || taskFollowUpTitle.trim().length < 2 || !taskFollowUpDueAt}>{taskActionBusyId ? t('common.saving') : t('taskCompletion.saveResult')}</Button></div>
      </form>
    </Modal>
    <ConfirmDialog open={taskToCancel !== null} onOpenChange={(nextOpen) => { if (!nextOpen && !taskActionBusyId) { setTaskToCancel(null); setTaskActionError(false) } }} title={t('tasks.cancelTask')} description={t(taskActionError ? 'tasks.updateFailed' : 'tasks.cancelConfirm', { title: taskToCancel?.title ?? '' })} confirmLabel={t('tasks.cancelTask')} pendingLabel={t('common.saving')} cancelLabel={t('common.cancel')} closeLabel={t('common.close')} destructive onConfirm={cancelOpportunityTask} />
    <ConfirmDialog open={activityToDelete !== null} onOpenChange={(open) => { if (!open && !activityDeleting) setActivityToDelete(null) }} title={t('pipeline.deleteActivity')} description={t('pipeline.deleteActivityConfirm', { subject: activityToDelete?.subject ?? '' })} confirmLabel={activityDeleting ? t('pipeline.deletingActivity') : t('pipeline.deleteActivity')} cancelLabel={t('common.cancel')} closeLabel={t('common.close')} destructive onConfirm={deleteActivity} />
  </>
}
