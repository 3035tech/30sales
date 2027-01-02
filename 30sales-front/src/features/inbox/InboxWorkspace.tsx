import { Button, CalendarField, CheckboxField, FormField, IconButton, SelectField, TextField, TextareaField } from '../../components/ui/FormControls'
import { InboxCallMessage, InboxConversationAvatar, InboxEmojiPicker, InboxInlineMessageMeta, InboxLinkPreview, InboxLocationCard, InboxMessageBody, InboxPollCard, InboxTranscript, extractFirstUrl, getGroupClass, getGroupConversationName } from './MessagePresentation'
import { formatAudioTime, InboxAudioPlayer, InboxMediaAttachment } from './MessageMedia'
import { PhoneField } from '../../components/ui/PhoneField'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Archive, ArrowLeft, Ban, BarChart2, BellOff, Bell, Bot, Building2, CalendarClock, Check, CheckCheck, ChevronDown, CircleHelp, CircleX, CirclePlus, ClipboardList, Clock3, Copy, Download, Ellipsis, Eye, Forward, Info, LayoutList, Loader2, Mail, MapPin, MessageSquareText, Mic, Paperclip, Pencil, Phone, Pin, PinOff, RefreshCw, Reply, Send, SlidersHorizontal, Smile, SmilePlus, Sparkles, Square, Sticker, UserRound, UserRoundCheck, UserRoundPlus, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { api, ApiError, INBOX_CONTACT_ERROR_CODE, INBOX_MEDIA_ERROR_CODE, INBOX_SEND_ERROR_CODE, type BusinessLineDto, type ChannelDto, type MessageAttachmentDto, type MessageDto, type PipelineStageDto, type QualificationFactDto } from '../../lib/api'
import { LEAD_QUALIFICATION_FACT_KEY, LEAD_QUALIFICATION_FACT_KEYS, LEAD_QUALIFICATION_FACT_SOURCE, LEAD_QUALIFICATION_FACT_STATE } from '../../lib/leadQualificationConstants'
import { WorkspaceState } from '../../components/ui/WorkspaceState'
import { notifySystemAlert, SYSTEM_ALERT_KIND } from '../../components/ui/SystemAlert'
import { businessMinutesBetween } from '../../lib/businessTime'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { Modal } from '../../components/ui/Modal'
import i18n from '../../lib/i18n'
import { dateTimeInputInOperationTimeZone, formatOperationDate, formatOperationDateTime, instantFromOperationDateTimeInput, operationCalendarDate, operationDateKey, operationDayBoundary } from '../../lib/dateTime'
import { ASSISTANT_CONVERSATION_ASSIST_ERROR, ASSISTANT_CONVERSATION_ASSIST_MAX_QUESTION_LENGTH, ASSISTANT_CONVERSATION_ASSIST_MODE } from '../../lib/agentConstants'
import { INBOX_ATTACHMENT_ACCEPT, INBOX_AUDIO_MIME_PREFIX, INBOX_COMPOSER_MODE, INBOX_COMPOSER_MODES, INBOX_DELIVERY_STATE } from '../../lib/inboxConstants'
import { z } from 'zod'
import './InboxWorkspace.css'
import './InboxAttachments.css'
import { useAudioRecorder } from './useAudioRecorder'
import { useReplySnippets } from './useReplySnippets'
import { useConversationList, INBOX_QUICK_VIEWS } from './useConversationList'
import { useMessageThread } from './useMessageThread'

const INBOX_MEDIA_LIMIT_BYTES = 16 * 1024 * 1024
const INBOX_COMPOSER_EMOJIS = ['😀', '😃', '😄', '😁', '😊', '🙂', '😉', '😍', '🥰', '😘', '😎', '🤔', '😅', '😂', '🤣', '😭', '😮', '😢', '😡', '🙏', '👏', '👍', '👎', '🙌', '💪', '🤝', '❤️', '💙', '🔥', '🎉', '✅', '✨'] as const

function opportunitySummaryAiErrorKey(error: unknown): string {
  if (!(error instanceof ApiError)) return 'unavailable'
  switch (error.code) {
    case ASSISTANT_CONVERSATION_ASSIST_ERROR.historyEmpty: return 'historyEmpty'
    case ASSISTANT_CONVERSATION_ASSIST_ERROR.assistantUnavailable: return 'assistantUnavailable'
    case ASSISTANT_CONVERSATION_ASSIST_ERROR.conversationNotHandedOff: return 'conversationNotHandedOff'
    case ASSISTANT_CONVERSATION_ASSIST_ERROR.conversationOwnerRequired: return 'conversationOwnerRequired'
    case ASSISTANT_CONVERSATION_ASSIST_ERROR.generationFailed: return 'generationFailed'
    default: return 'unavailable'
  }
}


function InboxConversationSearch({ initialValue, resetVersion, onSearch }: { initialValue: string; resetVersion: number; onSearch: (value: string) => void }) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState(initialValue)

  useEffect(() => { setDraft('') }, [resetVersion])
  useEffect(() => { setDraft(initialValue) }, [initialValue])
  useEffect(() => {
    const timer = window.setTimeout(() => onSearch(draft.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [draft, onSearch])

  return <label className="inbox-channel-filter" aria-label={t('inbox.searchConversations')}><span className="inbox-search-input-wrap"><TextField value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={120} placeholder={t('inbox.searchPlaceholder')} />{draft && <IconButton className="inbox-search-clear" label={t('inbox.clearSearch')} onClick={() => { setDraft(''); onSearch('') }}><X size={15} aria-hidden="true" /></IconButton>}</span></label>
}

type InboxWorkspaceProps = {
  initialSearch?: string
  initialConversationId?: string
  onConversationRead?: () => void
  onRealtimeUpdate?: () => void
  isPlatformOrganizationContext?: boolean
  isOrgAdmin?: boolean
  businessLines: BusinessLineDto[]
  currentUserId: string
}

function positionReactionPicker(event: React.SyntheticEvent<HTMLDetailsElement>) {
  const details = event.currentTarget
  if (!details.open) return
  requestAnimationFrame(() => {
    const trigger = details.querySelector('summary')
    const picker = details.querySelector<HTMLElement>('.inbox-message-reaction-picker')
    if (!trigger || !picker || !details.isConnected) return
    const triggerRect = trigger.getBoundingClientRect()
    const pickerRect = picker.getBoundingClientRect()
    const viewport = details.closest<HTMLElement>('.inbox-messages')?.getBoundingClientRect()
    const top = Math.max(8, viewport?.top ?? 8)
    const bottom = Math.min(window.innerHeight - 8, viewport?.bottom ?? window.innerHeight - 8)
    const left = Math.max(8, viewport?.left ?? 8)
    const right = Math.min(window.innerWidth - 8, viewport?.right ?? window.innerWidth - 8)
    const spaceBelow = bottom - triggerRect.bottom - 8
    const spaceAbove = triggerRect.top - top - 8
    const placement = spaceBelow >= pickerRect.height || spaceBelow >= spaceAbove ? 'below' : 'above'
    details.dataset.placement = placement
    details.dataset.align = triggerRect.left + pickerRect.width <= right ? 'left' : 'right'
    picker.style.setProperty('--reaction-picker-max-height', `${Math.max(80, Math.min(238, placement === 'below' ? spaceBelow : spaceAbove))}px`)
    picker.style.setProperty('--reaction-picker-max-width', `${Math.max(120, right - left)}px`)
  })
}

function positionMessageActionMenu(event: React.SyntheticEvent<HTMLDetailsElement>) {
  const details = event.currentTarget
  if (!details.open) return
  requestAnimationFrame(() => {
    const trigger = details.querySelector('summary')
    const menu = details.querySelector<HTMLElement>('.inbox-message-action-menu-items')
    const viewport = details.closest<HTMLElement>('.inbox-messages')?.getBoundingClientRect()
    if (!trigger || !menu || !details.isConnected || !viewport) return
    const triggerRect = trigger.getBoundingClientRect()
    const menuRect = menu.getBoundingClientRect()
    const top = Math.max(8, viewport.top + 8)
    const bottom = Math.min(window.innerHeight - 8, viewport.bottom - 8)
    const left = Math.max(8, viewport.left + 8)
    const right = Math.min(window.innerWidth - 8, viewport.right - 8)
    const spaceBelow = bottom - triggerRect.bottom - 8
    const spaceAbove = triggerRect.top - top - 8
    const placement = spaceBelow >= menuRect.height || spaceBelow >= spaceAbove ? 'below' : 'above'
    const availableHeight = placement === 'below' ? spaceBelow : spaceAbove
    details.dataset.placement = placement
    details.dataset.align = triggerRect.left + menuRect.width <= right ? 'left' : 'right'
    menu.style.setProperty('--message-menu-max-height', `${Math.max(72, Math.min(320, availableHeight))}px`)
    menu.style.setProperty('--message-menu-max-width', `${Math.max(176, right - left)}px`)
  })
}

type InboxMessageProps = {
  message: MessageDto
  prev: MessageDto | undefined
  next: MessageDto | undefined
  reactions: Map<string, number> | undefined
  conversationType: string
  firstUnreadMessageId: string | null
  canSend: boolean
  canDeleteForEveryone: boolean
  canEditMessage: boolean
  selectionMode: boolean
  isSelected: boolean
  retryingAttachmentId: string
  attachmentRetryFailedId: string
  retryingMessageId: string
  reactionBusyMessageId: string
  isCopied: boolean
  loadAttachment: (attachment: MessageAttachmentDto) => Promise<Blob>
  onOpenAttachment: (attachment: MessageAttachmentDto) => void
  onRetryAttachment: (attachment: MessageAttachmentDto) => void
  onRetryMessage: (messageId: string) => void
  onToggleSelection: (id: string) => void
  onReact: (message: MessageDto, emoji: string) => void
  onReply: (message: MessageDto) => void
  onForward: (message: MessageDto) => void
  onEdit: (message: MessageDto) => void
  onCopy: (message: MessageDto) => void
  onInfo: (message: MessageDto) => void
  onStartSelection: (message: MessageDto) => void
  onHide: (message: MessageDto) => void
  onDeleteForEveryone: (message: MessageDto) => void
  onMenuDownload: (attachment: MessageAttachmentDto) => void
}

const InboxMessage = memo(function InboxMessage({
  message, prev, next, reactions, conversationType, firstUnreadMessageId, canSend, canDeleteForEveryone, canEditMessage,
  selectionMode, isSelected, retryingAttachmentId, attachmentRetryFailedId, retryingMessageId,
  reactionBusyMessageId, isCopied, loadAttachment, onOpenAttachment, onRetryAttachment, onRetryMessage,
  onToggleSelection, onReact, onReply, onForward, onEdit, onCopy, onInfo, onStartSelection,
  onHide, onDeleteForEveryone, onMenuDownload,
}: InboxMessageProps) {
  const { t, i18n } = useTranslation()
  const hasTranscriptAudio = Boolean(message.transcriptText && message.attachments.some((a) => a.mediaType === 'audio' || a.mimeType?.toLowerCase().startsWith('audio/')))
  const inlineTextMeta = message.direction !== 'internal' && Boolean(message.bodyText && !message.bodyText.startsWith('📍') && message.attachments.length === 0 && !message.transcriptText && !message.providerMetadata?.evolution?.richContent)
  const showDateSep = !prev || operationDateKey(message.occurredAt) !== operationDateKey(prev.occurredAt)
  const dateKey = operationDateKey(message.occurredAt)
  const today = operationDateKey(new Date().toISOString())
  const yesterday = operationDateKey(operationDayBoundary(-1))
  const dateLabel = dateKey === today ? t('inbox.today') : dateKey === yesterday ? t('inbox.yesterday') : formatOperationDate(dateKey, i18n.language, { dateStyle: 'long' })
  const encryptedReactionType = message.providerMetadata?.evolution?.unsupportedType?.toLowerCase().replace(/[^a-z]/g, '')
  return <>
    {showDateSep && <div className="inbox-date-separator" role="separator"><span>{dateLabel}</span></div>}
    <article data-message-id={message.id} data-direction={message.direction} data-selected={isSelected} className={`inbox-message ${message.direction}${hasTranscriptAudio ? ' has-transcript-audio' : ''}${message.direction === 'internal' && message.actorType === 'assistant' ? ' is-ai-note' : ''}${getGroupClass(message, prev, next)}`}>
      {message.id === firstUnreadMessageId && <div className="inbox-unread-divider">{t("inbox.firstUnread")}</div>}
      <div className="inbox-message-meta">{message.direction === 'internal' && <span className={message.actorType === 'assistant' ? 'inbox-note-ai' : ''}>{t('inboxComposer.internalNoteBy', { name: message.actorName ?? (message.actorType === 'assistant' ? t('inbox.actor.assistant') : t('inbox.actor.user')) })}</span>}<time dateTime={message.occurredAt}>{formatOperationDateTime(message.occurredAt, i18n.language, { timeStyle: 'short' })}</time></div>
      {message.isDeleted || message.isHiddenForUser ? <p className="inbox-message-deleted">{t(message.isHiddenForUser ? 'inbox.messageDeletedForMe' : 'inbox.messageDeleted')}</p> : <>{conversationType === 'group' && message.direction === 'inbound' && message.providerMetadata?.evolution?.author?.name && <small className="inbox-group-author">{message.providerMetadata.evolution.author.name}</small>}{message.providerMetadata?.evolution?.quotedMessage?.bodyText && <blockquote className="inbox-message-quote">{message.providerMetadata.evolution.quotedMessage.bodyText}</blockquote>}{message.providerMetadata?.evolution?.reaction && <small className="inbox-reaction-description" aria-label={t('inbox.reactionSent', { emoji: message.providerMetadata.evolution.reaction.emoji })}>{message.providerMetadata.evolution.reaction.emoji}</small>}{message.providerMetadata?.evolution?.encryptedReaction && <small className="inbox-encrypted-reaction" title={t('inbox.reactionUnavailableHint')}><SmilePlus size={14} aria-hidden="true" />{t('inbox.reactionUnavailable')}</small>}{message.providerMetadata?.evolution?.richContent?.kind === 'card' ? <div className="inbox-rich-card">{message.attachments.filter((a) => a.mediaType === 'image').map((a) => <InboxMediaAttachment key={a.id} attachment={a} label={t('inbox.attachmentPreview')} sent={message.direction === 'outbound'} load={loadAttachment} onOpen={onOpenAttachment} onDownload={onMenuDownload} />)}{message.providerMetadata.evolution.richContent.title && <strong>{message.providerMetadata.evolution.richContent.title}</strong>}{message.providerMetadata.evolution.richContent.body && <p>{message.providerMetadata.evolution.richContent.body}</p>}{message.providerMetadata.evolution.richContent.buttonUrl && /^https?:\/\//i.test(message.providerMetadata.evolution.richContent.buttonUrl) && <a className="inbox-rich-card-action" href={message.providerMetadata.evolution.richContent.buttonUrl} target="_blank" rel="noopener noreferrer">{message.providerMetadata.evolution.richContent.buttonLabel ?? t('inbox.openLink')}</a>}</div> : message.providerMetadata?.evolution?.richContent?.kind === "poll" ? null : message.bodyText && message.bodyText.startsWith('📍') && !message.providerMetadata?.evolution?.reaction ? <InboxLocationCard bodyText={message.bodyText} /> : message.bodyText && !message.providerMetadata?.evolution?.reaction ? <InboxMessageBody text={message.bodyText} trailingContent={inlineTextMeta ? <InboxInlineMessageMeta occurredAt={message.occurredAt} timeLabel={formatOperationDateTime(message.occurredAt, i18n.language, { timeStyle: 'short' })} direction={message.direction === 'inbound' ? 'inbound' : 'outbound'} deliveryState={message.deliveryState} deliveryLabel={t('inbox.delivery.' + message.deliveryState)} isEdited={Boolean(message.providerMetadata?.evolution?.isEdited)} editedLabel={message.providerMetadata?.evolution?.isEdited ? t('inbox.messageEdited') : undefined} /> : undefined} /> : !message.transcriptText && message.attachments.length === 0 && !message.providerMetadata?.evolution?.encryptedReaction && !message.providerMetadata?.evolution?.reaction && (message.providerMetadata?.evolution?.callStatus ? <InboxCallMessage callStatus={message.providerMetadata.evolution.callStatus} /> : <p>{encryptedReactionType === 'encreactionmessage' ? t('inbox.reactionUnavailable') : message.providerMetadata?.evolution?.unsupportedType ? t('inbox.unsupportedMessageType', { type: message.providerMetadata.evolution.unsupportedType }) : t('inbox.nonTextMessage')}</p>)}{message.providerMetadata?.evolution?.richContent?.kind === 'poll' && <InboxPollCard poll={message.providerMetadata.evolution.richContent} />}{message.transcriptText && <InboxTranscript id={message.id} text={message.transcriptText} />}{!message.transcriptText && message.transcriptionStatus && <p className={`inbox-transcript inbox-transcript-status is-${message.transcriptionStatus}`} role="status">{message.transcriptionStatus === 'processing' ? t('inbox.transcriptionProcessing') : t('inbox.transcriptionFailed')}</p>}{message.bodyText && !message.bodyText.startsWith('📍') && message.attachments.length === 0 && extractFirstUrl(message.bodyText) ? <InboxLinkPreview url={extractFirstUrl(message.bodyText)!} /> : null}{message.providerMetadata?.evolution?.isViewOnce && !message.attachments.some((a) => a.mediaType === 'image' || a.mediaType === 'video' || a.mediaType === 'audio' || a.mediaType === 'sticker') && <small className="inbox-view-once-badge" title={t('inbox.viewOnceHint')}><Eye size={12} aria-hidden="true" />{t('inbox.viewOnce')}</small>}{!inlineTextMeta && message.providerMetadata?.evolution?.isEdited && <small className="inbox-message-edited">{t('inbox.messageEdited')}</small>}{message.attachments.map((attachment) => message.providerMetadata?.evolution?.isViewOnce && (attachment.mediaType === 'image' || attachment.mediaType === 'video' || attachment.mediaType === 'audio' || attachment.mediaType === 'sticker') ? <div key={attachment.id} className="inbox-attachment inbox-view-once-placeholder"><Eye size={15} aria-hidden="true" /><span className="inbox-attachment-copy"><strong>{t('inbox.viewOncePlaceholder')}</strong></span></div> : message.providerMetadata?.evolution?.richContent?.kind === 'card' && (attachment.mediaType === 'image' || attachment.mimeType?.toLowerCase().startsWith('image/')) ? null : attachment.status === 'available' && (['image', 'video', 'audio', 'sticker'].includes(attachment.mediaType) || attachment.mimeType?.toLowerCase().startsWith('image/')) ? <InboxMediaAttachment key={attachment.id} attachment={attachment} label={t('inbox.attachmentPreview')} sent={message.direction === 'outbound'} load={loadAttachment} onOpen={onOpenAttachment} onDownload={onMenuDownload} /> : <div className={`inbox-attachment ${attachment.status === 'failed' ? 'is-failed' : ''}`} key={attachment.id}><Paperclip size={15} aria-hidden="true" /><span className="inbox-attachment-copy"><strong>{attachment.fileName ?? t(`inbox.mediaTypes.${attachment.mediaType}`)}</strong><small className={`inbox-attachment-status is-${attachment.status}`}>{attachmentRetryFailedId === attachment.id ? t('inbox.attachmentRetryFailed') : attachment.status === 'available' ? attachment.mimeType ?? t('inbox.attachmentReady') : t(`inbox.attachmentStatus.${attachment.status}`)}</small>{attachment.status === 'failed' && <small className="inbox-attachment-diagnostic">{t('inbox.attachmentFailureDetail', { stage: attachment.lastErrorStage ? t(`inbox.attachmentStage.${attachment.lastErrorStage}`, { defaultValue: attachment.lastErrorStage }) : t('inbox.attachmentUnknownStage'), code: attachment.lastErrorCode ?? 'MEDIA_DOWNLOAD_FAILED', attempts: attachment.attemptCount })}</small>}</span>{attachment.status === 'available' && <IconButton label={t('inbox.downloadAttachment', { name: attachment.fileName ?? t(`inbox.mediaTypes.${attachment.mediaType}`) })} onClick={() => onOpenAttachment(attachment)}><Download size={14} aria-hidden="true" /></IconButton>}{message.direction === 'inbound' && attachment.status === 'failed' && <IconButton className={retryingAttachmentId === attachment.id ? 'is-loading' : ''} label={retryingAttachmentId === attachment.id ? t('inbox.retryingAttachment') : t('inbox.retryAttachment')} disabled={retryingAttachmentId === attachment.id} onClick={() => void onRetryAttachment(attachment)}><RefreshCw size={14} aria-hidden="true" /></IconButton>}</div>)}</>}
      {message.direction === 'outbound' && <div className={`inbox-outbound-status ${message.deliveryState === 'read' ? 'is-read' : ''}`} aria-label={t(`inbox.delivery.${message.deliveryState}`)} data-delivery-state={message.deliveryState} title={message.deliveryState === 'unknown' ? t('inbox.delivery.unknownSince', { date: formatOperationDateTime(message.occurredAt, i18n.language) }) : undefined}>{hasTranscriptAudio && <time dateTime={message.occurredAt}>{formatOperationDateTime(message.occurredAt, i18n.language, { timeStyle: 'short' })}</time>}{message.deliveryState === 'requested' ? <Clock3 size={14} /> : message.deliveryState === 'failed' ? <CircleX size={13} /> : message.deliveryState === 'unknown' ? <CircleHelp size={13} /> : message.deliveryState === 'delivered' || message.deliveryState === 'read' ? <CheckCheck size={12} /> : <Check size={12} />}{(message.deliveryState === 'failed' || message.deliveryState === 'unknown') && <span>{t(`inbox.delivery.${message.deliveryState}`)}</span>}{message.deliveryState === 'failed' && Boolean(message.bodyText) && message.attachments.length === 0 && <button type="button" className={`inbox-retry-message${retryingMessageId === message.id ? ' is-loading' : ''}`} disabled={Boolean(retryingMessageId)} onClick={() => onRetryMessage(message.id)}><RefreshCw size={11} aria-hidden="true" />{retryingMessageId === message.id ? t('inbox.retryingMessage') : t('inbox.retryMessage')}</button>}</div>}
      {hasTranscriptAudio && message.direction === 'inbound' && <div className="inbox-audio-message-footer"><time dateTime={message.occurredAt}>{formatOperationDateTime(message.occurredAt, i18n.language, { timeStyle: 'short' })}</time></div>}
      {reactions && <div className="inbox-message-reactions" role="group" aria-label={t("inbox.messageReactions")}>{[...reactions].map(([emoji, count]) => <span key={emoji} className="inbox-message-reaction" aria-label={t("inbox.messageReactionCount", { emoji, count })}>{emoji}{count > 1 && <small>{count}</small>}</span>)}</div>}
      {!message.isDeleted && !message.isHiddenForUser && message.direction !== "internal" && <div className="inbox-message-actions">{selectionMode ? <button type="button" className={isSelected ? "inbox-message-select is-selected" : "inbox-message-select"} aria-label={isSelected ? t("inbox.deselectMessage") : t("inbox.selectMessage")} aria-pressed={isSelected} onClick={() => onToggleSelection(message.id)}><Check size={16} aria-hidden="true" /></button> : <>{canSend && message.externalMessageId && <details className="inbox-message-reaction-menu" onToggle={positionReactionPicker}><summary aria-label={t("inbox.reactToMessage")}><Smile size={17} aria-hidden="true" /></summary><div className="inbox-message-reaction-picker" role="group" aria-label={t("inbox.reactionOptions")}>{INBOX_COMPOSER_EMOJIS.map((emoji, index) => <button key={index} type="button" disabled={reactionBusyMessageId === message.id} aria-label={t("inbox.sendReaction", { emoji })} onClick={(event) => { const picker = event.currentTarget.closest("details"); if (picker instanceof HTMLDetailsElement) picker.open = false; onReact(message, emoji) }}>{emoji}</button>)}</div></details>}<details className="inbox-message-action-menu" onToggle={positionMessageActionMenu}><summary aria-label={t("inbox.messageActions")}><Ellipsis size={17} aria-hidden="true" /></summary><div className="inbox-message-action-menu-items">{canSend && message.bodyText && <button type="button" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); onReply(message) }}><Reply size={15} aria-hidden="true" />{t("inbox.replyToMessage")}</button>}{canSend && message.bodyText && <button type="button" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); onForward(message) }}><Forward size={15} aria-hidden="true" />{t("inbox.forwardMessage")}</button>}{canSend && canEditMessage && message.direction === 'outbound' && message.bodyText && <button type="button" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); onEdit(message) }}><Pencil size={15} aria-hidden="true" />{t("inbox.editMessage")}</button>}{canDeleteForEveryone && message.direction === 'outbound' && message.externalMessageId && <button type="button" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); onDeleteForEveryone(message) }}><X size={15} aria-hidden="true" />{t("inbox.deleteForEveryone")}</button>}{message.attachments.filter((a) => a.status === "available").map((a) => <button type="button" key={a.id} onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); onMenuDownload(a) }}><Download size={15} aria-hidden="true" />{t("inbox.downloadAttachment", { name: a.fileName ?? t("inbox.attachmentFallback") })}</button>)}<button type="button" disabled={!message.bodyText && !message.transcriptText} onClick={() => void onCopy(message)}>{isCopied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}{isCopied ? t("inbox.messageCopied") : t("inbox.copyMessage")}</button><button type="button" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); onInfo(message) }}><Info size={15} aria-hidden="true" />{t("inbox.messageInfo")}</button><button type="button" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); onStartSelection(message) }}><Check size={15} aria-hidden="true" />{t("inbox.selectionMode")}</button><button type="button" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); onHide(message) }}><X size={15} aria-hidden="true" />{t("inbox.hideMessage")}</button></div></details></>}</div>}
    </article>
  </>
})

export function InboxWorkspace({ initialSearch = '', initialConversationId = '', onConversationRead, onRealtimeUpdate, isPlatformOrganizationContext = false, isOrgAdmin = false, businessLines, currentUserId }: InboxWorkspaceProps) {
  const { t } = useTranslation()
  const [searchParams, setSearchParams] = useSearchParams()
  const globalBusinessLineId = searchParams.get('businessLineId') ?? ''
  const [selectedId, setSelectedId] = useState(initialConversationId)
  const [groupParticipants, setGroupParticipants] = useState<Awaited<ReturnType<typeof api.inbox.groupParticipants>> | null>(null)
  const [groupParticipantsLoading, setGroupParticipantsLoading] = useState(false)
  const [groupParticipantsFailed, setGroupParticipantsFailed] = useState(false)
  const [attachmentPreview, setAttachmentPreview] = useState<{ url: string; mimeType: string; name: string } | null>(null)
  const [retryingAttachmentId, setRetryingAttachmentId] = useState('')
  const [attachmentRetryFailedId, setAttachmentRetryFailedId] = useState('')
  const [retryingMessageId, setRetryingMessageId] = useState('')
  const [presenceState, setPresenceState] = useState<'composing' | 'recording' | null>(null)
  const presenceTimerRef = useRef<number | null>(null)
  useEffect(() => {
    setPresenceState(null)
    if (presenceTimerRef.current !== null) window.clearTimeout(presenceTimerRef.current)
    presenceTimerRef.current = null
  }, [selectedId])
  useEffect(() => { setReplyTarget(null); setEditingMessage(null); setSelectionMode(false); setSelectedMessageIds([]); setForwardSource(null); setForwardStatus(''); setMessageInfo(null) }, [selectedId])
  useEffect(() => { attachmentBlobCacheRef.current.clear() }, [selectedId])
  useEffect(() => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      if (selectedId) next.set('conversationId', selectedId)
      else next.delete('conversationId')
      return next
    }, { replace: true })
  }, [selectedId, setSearchParams])
  useEffect(() => () => { if (attachmentPreview) URL.revokeObjectURL(attachmentPreview.url) }, [attachmentPreview])
  const [messageDraft, setMessageDraft] = useState('')
  const [replyTarget, setReplyTarget] = useState<MessageDto | null>(null)
  const [editingMessage, setEditingMessage] = useState<MessageDto | null>(null)
  const [copiedMessageId, setCopiedMessageId] = useState('')
  const [messageInfo, setMessageInfo] = useState<MessageDto | null>(null)
  const [selectionMode, setSelectionMode] = useState(false)
  const [selectedMessageIds, setSelectedMessageIds] = useState<string[]>([])
  const [bulkDeletingMessages, setBulkDeletingMessages] = useState(false)
  const [pendingHideAction, setPendingHideAction] = useState<{ kind: 'single'; message: MessageDto } | { kind: 'selected' } | { kind: 'everyone'; message: MessageDto } | null>(null)
  const [pendingConversationControl, setPendingConversationControl] = useState<'release' | 'resolve' | null>(null)
  const [forwardSource, setForwardSource] = useState<MessageDto | null>(null)
  const [forwardTargetId, setForwardTargetId] = useState('')
  const [forwardingMessage, setForwardingMessage] = useState(false)
  const [forwardStatus, setForwardStatus] = useState('')
  const [mediaDraft, setMediaDraft] = useState<File | null>(null)
  const [contactMode, setContactMode] = useState(false)
  const [contactDraft, setContactDraft] = useState({ fullName: '', phoneNumber: '', organization: '', email: '', url: '' })
  const [locationModalOpen, setLocationModalOpen] = useState(false)
  const [locationDraft, setLocationDraft] = useState({ latitude: '', longitude: '', name: '', address: '' })
  const [locationSending, setLocationSending] = useState(false)
  const [locationError, setLocationError] = useState('')
  const [pollModalOpen, setPollModalOpen] = useState(false)
  const [pollDraft, setPollDraft] = useState<{ title: string; options: string[] }>({ title: '', options: ['', ''] })
  const [pollSending, setPollSending] = useState(false)
  const [pollSendError, setPollSendError] = useState('')
  const [interactiveModalOpen, setInteractiveModalOpen] = useState(false)
  const [interactiveKind, setInteractiveKind] = useState<'buttons' | 'list'>('buttons')
  const [interactiveDraft, setInteractiveDraft] = useState({ bodyText: '', footer: '', buttons: ['', ''], buttonText: '', sections: [{ title: '', rows: [{ title: '', description: '' }] }] })
  const [interactiveSending, setInteractiveSending] = useState(false)
  const [interactiveSendError, setInteractiveSendError] = useState('')
  const attachmentBlobCacheRef = useRef<Map<string, Promise<Blob>>>(new Map())
  const attachmentInputRef = useRef<HTMLInputElement>(null)
  const stickerInputRef = useRef<HTMLInputElement>(null)
  const conversationQueueRef = useRef<HTMLElement>(null)
  const conversationItemsRef = useRef<HTMLDivElement>(null)
  const messagesContainerRef = useRef<HTMLDivElement>(null)
  const messageScrollPositionsRef = useRef<Map<string, { top: number; atBottom: boolean }>>(new Map())
  const messageScrollRestoreKeyRef = useRef('')
  const isAtBottomRef = useRef(true)
  const [showScrollButton, setShowScrollButton] = useState(false)
  const [scrollAwayCount, setScrollAwayCount] = useState(0)
  const prevMessageCountRef = useRef(0)
  const saveMessageScrollPosition = useCallback((conversationId: string, search: string, container: HTMLDivElement) => {
    const atBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 80
    messageScrollPositionsRef.current.set(`${conversationId}:${search}`, { top: container.scrollTop, atBottom })
  }, [])
  const conversationThreadRef = useRef<HTMLElement>(null)
  const messageDraftRef = useRef<HTMLTextAreaElement>(null)
  const draftsByConversationRef = useRef<Map<string, string>>(new Map())
  const messageDraftLiveRef = useRef('')
  const preEditDraftRef = useRef('')
  const composerEmojiPickerRef = useRef<HTMLDetailsElement>(null)
  const [composerMode, setComposerMode] = useState<(typeof INBOX_COMPOSER_MODES)[number]>(INBOX_COMPOSER_MODE.reply)
  const [tagDraft, setTagDraft] = useState('')
  const [tagColor, setTagColor] = useState('#dbeafe')
  const [tags, setTags] = useState<Array<{ id: string; name: string; color: string }>>([])
  const [tagBusy, setTagBusy] = useState(false)
  const [messageKey, setMessageKey] = useState(() => crypto.randomUUID())
  const [sendingMessage, setSendingMessage] = useState(false)
  const typingIdleTimerRef = useRef<number | null>(null)
  const typingPresenceConversationRef = useRef('')
  const typingPresenceLastSentAtRef = useRef(0)
  const typingPresenceQueueRef = useRef(Promise.resolve())
  const [unknownDeliveryPending, setUnknownDeliveryPending] = useState(false)
  const [draftingReply, setDraftingReply] = useState(false)
  const [assistantConsultOpen, setAssistantConsultOpen] = useState(false)
  const [assistantConsultMode, setAssistantConsultMode] = useState<(typeof ASSISTANT_CONVERSATION_ASSIST_MODE)[keyof typeof ASSISTANT_CONVERSATION_ASSIST_MODE]>(ASSISTANT_CONVERSATION_ASSIST_MODE.summary)
  const [assistantQuestion, setAssistantQuestion] = useState('')
  const [assistantQuestionValidationAttempted, setAssistantQuestionValidationAttempted] = useState(false)
  const [assistantConsultResult, setAssistantConsultResult] = useState<Awaited<ReturnType<typeof api.agents.assistConversation>> | null>(null)
  const [assistantConsultError, setAssistantConsultError] = useState<'owner_required' | 'generic' | ''>('')
  const [assistantConsultLoading, setAssistantConsultLoading] = useState(false)
  const [messageSendError, setMessageSendError] = useState('')
  const [channels, setChannels] = useState<ChannelDto[]>([])
  const channelMap = useMemo(() => new Map(channels.map((ch) => [ch.id, ch])), [channels])
  const [assignees, setAssignees] = useState<Array<{ id: string; name: string; role: string }>>([])
  const [assigneeTarget, setAssigneeTarget] = useState('')
  const [controlling, setControlling] = useState(false)
  const [whatsappBlockDialogOpen, setWhatsappBlockDialogOpen] = useState(false)
  const [whatsappBlockSaving, setWhatsappBlockSaving] = useState(false)
  const [conversationActionSaving, setConversationActionSaving] = useState(false)
  const [controlError, setControlError] = useState('')
  const loadMoreConversationsRef = useRef<HTMLDivElement>(null)
  const [contactContextOpen, setContactContextOpen] = useState(false)
  const [reconcileOpen, setReconcileOpen] = useState(false)
  const [contactDetailsEditOpen, setContactDetailsEditOpen] = useState(false)
  const [contactNameDraft, setContactNameDraft] = useState('')
  const [contactEmailDraft, setContactEmailDraft] = useState('')
  const [contactDetailsSaving, setContactDetailsSaving] = useState(false)
  const [contactDetailsError, setContactDetailsError] = useState('')
  const [leadSearch, setLeadSearch] = useState('')
  const [leadOptions, setLeadOptions] = useState<Array<{ id: string; accountName: string; contactName: string | null; phone: string | null }>>([])

  const [reconcileLeadId, setReconcileLeadId] = useState('')
  const [reconcileLead, setReconcileLead] = useState<{ id: string; accountName: string; contactName: string | null; phone: string | null } | null>(null)
  const [leadSearchLoading, setLeadSearchLoading] = useState(false)
  const [leadSearchFailed, setLeadSearchFailed] = useState(false)
  const [confirmedName, setConfirmedName] = useState('')
  const [confirmedPhone, setConfirmedPhone] = useState('')
  const [markAsPrimary, setMarkAsPrimary] = useState(false)
  const [markAsInterested, setMarkAsInterested] = useState(false)
  const [reconciling, setReconciling] = useState(false)
  const [reconcileError, setReconcileError] = useState('')
  const [reconcilePhoneCheck, setReconcilePhoneCheck] = useState<{ phone: string; status: 'checking' | 'available' | 'not-whatsapp' | 'failed' } | null>(null)
  const [reconcilePhoneCheckAttempt, setReconcilePhoneCheckAttempt] = useState(0)
  const [opportunityOpen, setOpportunityOpen] = useState(false)
  const [opportunityRequestKey, setOpportunityRequestKey] = useState('')
  const [opportunitySummary, setOpportunitySummary] = useState('')
  const [opportunityFacts, setOpportunityFacts] = useState<string[]>([])
  const [opportunityUnknowns, setOpportunityUnknowns] = useState<string[]>([])
  const [opportunityNextAction, setOpportunityNextAction] = useState('')
  const [opportunityDueAt, setOpportunityDueAt] = useState('')
  const [opportunityDueAtMinimum, setOpportunityDueAtMinimum] = useState('')
  const [opportunityGenerating, setOpportunityGenerating] = useState(false)
  const [opportunitySaving, setOpportunitySaving] = useState(false)
  const [opportunityCompanyName, setOpportunityCompanyName] = useState('')
  const [opportunityStages, setOpportunityStages] = useState<PipelineStageDto[]>([])
  const [opportunityStageKey, setOpportunityStageKey] = useState('')
  const [opportunityError, setOpportunityError] = useState('')
  const [followUpOpen, setFollowUpOpen] = useState(false)
  const [followUpRequestKey, setFollowUpRequestKey] = useState('')
  const [followUpTitle, setFollowUpTitle] = useState('')
  const [followUpDueAt, setFollowUpDueAt] = useState('')
  const [followUpAssigneeId, setFollowUpAssigneeId] = useState('')
  const [followUpAssignees, setFollowUpAssignees] = useState<Array<{ id: string; name: string; role: string }>>([])
  const [followUpAssigneesLoading, setFollowUpAssigneesLoading] = useState(false)
  const [followUpAssigneesFailed, setFollowUpAssigneesFailed] = useState(false)
  const followUpAssigneesRequestRef = useRef(0)
  const [followUpSummary, setFollowUpSummary] = useState('')
  const [followUpSummaryLoading, setFollowUpSummaryLoading] = useState(false)
  const [followUpSummaryError, setFollowUpSummaryError] = useState<'owner_required' | 'generic' | ''>('')
  const [followUpSaving, setFollowUpSaving] = useState(false)
  const [followUpError, setFollowUpError] = useState('')
  const [qualPanelOpen, setQualPanelOpen] = useState(false)
  const [qualLeadId, setQualLeadId] = useState('')
  const [qualFacts, setQualFacts] = useState<QualificationFactDto[] | null>(null)
  const [qualLoading, setQualLoading] = useState(false)
  const [qualAddOpen, setQualAddOpen] = useState(false)
  const [qualAddSaving, setQualAddSaving] = useState(false)
  const [qualAddError, setQualAddError] = useState('')
  const [qualAddFactKey, setQualAddFactKey] = useState<string>(LEAD_QUALIFICATION_FACT_KEY.need)
  const [qualAddValue, setQualAddValue] = useState('')
  const [qualAddEvidence, setQualAddEvidence] = useState('')
  const selectedIdRef = useRef(selectedId)
  selectedIdRef.current = selectedId
  const skipUnreadAutoSelect = useRef(false)
  const unreadOnlyRef = useRef(false)
  const { messages, setMessages, messagesConversationId, messagesLoading, messagesLoadError, setMessagesLoadError, olderMessagesAvailable, olderMessagesOffset, olderMessagesLoading, setOlderMessagesLoading, setOlderMessagesAvailable, setOlderMessagesOffset, messageSearch, setMessageSearch, messageSearchDraft, setMessageSearchDraft, reactionBusyMessageId, setReactionBusyMessageId, messageReactions, visibleMessages, refreshMessagesRef } = useMessageThread({ selectedId, selectedConversation: undefined })
  const { conversations, conversationTotal, loading, error, loadingMoreConversations, loadMoreConversationsError, businessLineFilter, setBusinessLineFilter, channelFilter, setChannelFilter, tagFilter, setTagFilter, statusFilter, setStatusFilter, ownerFilter, setOwnerFilter, setDebouncedSearch, searchResetVersion, unreadOnly, setUnreadOnly, archivedOnly, setArchivedOnly, conversationSort, setConversationSort, quickView, hasConversationFilters, activeAdvancedFilterCount, applyQuickView, clearConversationFilters, refresh, refreshRef, loadMoreConversations, clockNow, mobilePane, setMobilePane, filtersOpen, setFiltersOpen } = useConversationList({ initialSearch, initialConversationId, globalBusinessLineId, setSelectedId, onRealtimeUpdate, refreshMessagesRef, selectedIdRef, unreadOnlyRef, skipUnreadAutoSelect, conversationItemsRef, loadMoreConversationsRef, setPresenceState, presenceTimerRef })
  const selected = useMemo(() => conversations.find((conversation) => conversation.id === selectedId), [conversations, selectedId])
  const handleAudioMediaReady = useCallback((file: File) => { setMediaDraft(file) }, [])
  const handleAudioError = useCallback((msg: string) => { setMessageSendError(msg) }, [])
  const { audioRecording, audioRecordingWaveform, audioRecordingDuration, startAudioRecording, stopAudioRecording, cancelAudioRecording } = useAudioRecorder(handleAudioMediaReady, handleAudioError, messageDraft.trim())
  useEffect(() => () => { cancelAudioRecording() }, [selectedId, cancelAudioRecording])
  const { quickRepliesOpen, setQuickRepliesOpen, quickRepliesContainerRef, quickRepliesKeyboardOpenRef, resolveSnippetVars, insertQuickReply, openReplySnippetEditor, saveReplySnippet, deleteReplySnippet, replySnippets, replySnippetsCanManage, replySnippetsLoading, replySnippetsFailed, setReplySnippetsRetry, replySnippetManagerOpen, setReplySnippetManagerOpen, replySnippetFormOpen, setReplySnippetFormOpen, setReplySnippetEditing, replySnippetDeleteTarget, setReplySnippetDeleteTarget, replySnippetSaving, replySnippetError, setReplySnippetError, replySnippetForm, setReplySnippetForm } = useReplySnippets({ businessLineId: selected?.businessLineId ?? undefined, selectedPersonName: selected?.personName ?? undefined, selectedAccountName: selected?.accountName ?? undefined, selectedId, messageDraftRef: messageDraftRef as React.RefObject<HTMLTextAreaElement>, messageDraftLiveRef, draftsByConversationRef, setMessageDraft })
  useEffect(() => { setQuickRepliesOpen(false) }, [composerMode, setQuickRepliesOpen])
  const openMenusRef = useRef(new Set<HTMLDetailsElement>())
  const readCursorKey = useRef('')
  const onConversationReadRef = useRef(onConversationRead)
  onConversationReadRef.current = onConversationRead
  const onRealtimeUpdateRef = useRef(onRealtimeUpdate)
  onRealtimeUpdateRef.current = onRealtimeUpdate
  messageDraftLiveRef.current = messageDraft

  useEffect(() => {
    const handleMenuToggle = (event: Event) => {
      const target = event.target
      if (!(target instanceof HTMLDetailsElement)) return
      const cls = target.className
      if (!cls.includes('inbox-message-action-menu') && !cls.includes('inbox-message-reaction-menu') && !cls.includes('inbox-composer-emoji-picker')) return
      if (target.open) openMenusRef.current.add(target)
      else openMenusRef.current.delete(target)
    }
    const closeMenusOutside = (event: PointerEvent) => {
      if (openMenusRef.current.size === 0) return
      const target = event.target
      if (!(target instanceof Node)) return
      openMenusRef.current.forEach((menu) => {
        if (!menu.contains(target)) menu.open = false
      })
    }
    const closeMenusOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || openMenusRef.current.size === 0) return
      openMenusRef.current.forEach((menu) => { menu.open = false })
      event.preventDefault()
      event.stopPropagation()
    }
    document.addEventListener('toggle', handleMenuToggle, true)
    document.addEventListener('pointerdown', closeMenusOutside)
    document.addEventListener('keydown', closeMenusOnEscape, true)
    return () => {
      document.removeEventListener('toggle', handleMenuToggle, true)
      document.removeEventListener('pointerdown', closeMenusOutside)
      document.removeEventListener('keydown', closeMenusOnEscape, true)
    }
  }, [])

  const refreshAfterConversationRead = (conversationId: string) => {
    if (selectedIdRef.current === conversationId && unreadOnlyRef.current) skipUnreadAutoSelect.current = true
    void refreshRef.current(true)
    onConversationReadRef.current?.()
  }

  useEffect(() => {
    if (messagesConversationId !== selectedId || messages.length === 0) return
    const container = messagesContainerRef.current
    if (!container) return
    const restoreKey = `${selectedId}:${messageSearch}`
    if (messageScrollRestoreKeyRef.current !== restoreKey) {
      const savedPosition = messageScrollPositionsRef.current.get(restoreKey)
      if (savedPosition?.atBottom) container.scrollTop = container.scrollHeight
      else if (savedPosition) container.scrollTop = Math.min(savedPosition.top, Math.max(0, container.scrollHeight - container.clientHeight))
      else if (!messageSearch && selected?.firstUnreadMessageId) {
        const unreadMessage = container.querySelector<HTMLElement>(`[data-message-id="${selected.firstUnreadMessageId}"]`)
        if (unreadMessage) container.scrollTop = Math.max(0, unreadMessage.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop - 24)
        else container.scrollTop = container.scrollHeight
      } else container.scrollTop = container.scrollHeight
      messageScrollRestoreKeyRef.current = restoreKey
    }
    saveMessageScrollPosition(selectedId, messageSearch, container)
    const atBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 80
    isAtBottomRef.current = atBottom
    setShowScrollButton(!atBottom)
    const frame = window.requestAnimationFrame(() => markVisibleMessagesRead())
    return () => window.cancelAnimationFrame(frame)
  }, [messagesConversationId, selectedId])

  useEffect(() => { api.inbox.channels().then(setChannels).catch(() => setChannels([])) }, [])
  useEffect(() => { api.inbox.tags().then(setTags).catch(() => setTags([])) }, [])
  useEffect(() => { api.inbox.assignees().then(setAssignees).catch(() => setAssignees([])) }, [])
  useEffect(() => { isAtBottomRef.current = true; setShowScrollButton(false); setScrollAwayCount(0); prevMessageCountRef.current = 0; messageScrollRestoreKeyRef.current = '' }, [selectedId, messageSearch])
  useEffect(() => {
    const id = selectedId
    return () => {
      if (!id) return
      const draft = messageDraftLiveRef.current
      if (draft.trim()) draftsByConversationRef.current.set(id, draft)
      else draftsByConversationRef.current.delete(id)
    }
  }, [selectedId])
  useEffect(() => { setMessageDraft(''); setMessageSearchDraft(''); setMessageSearch(''); setMediaDraft(null); setContactMode(false); setContactDraft({ fullName: '', phoneNumber: '', organization: '', email: '', url: '' }); setLocationModalOpen(false); setLocationDraft({ latitude: '', longitude: '', name: '', address: '' }); setLocationError(''); setPollModalOpen(false); setPollDraft({ title: '', options: ['', ''] }); setPollSendError(''); setInteractiveModalOpen(false); setInteractiveKind('buttons'); setInteractiveDraft({ bodyText: '', footer: '', buttons: ['', ''], buttonText: '', sections: [{ title: '', rows: [{ title: '', description: '' }] }] }); setInteractiveSendError(''); setMessageKey(crypto.randomUUID()); setMessageSendError(''); setUnknownDeliveryPending(false); setComposerMode(INBOX_COMPOSER_MODE.reply); setEditingMessage(null) }, [selectedId])
  useEffect(() => {
    if (!selectedId) return
    const meetDraftKey = `30sales:meet-draft:${selectedId}`
    const meetDraft = sessionStorage.getItem(meetDraftKey)
    if (meetDraft) {
      sessionStorage.removeItem(meetDraftKey)
      draftsByConversationRef.current.set(selectedId, meetDraft)
      messageDraftLiveRef.current = meetDraft
      setComposerMode(INBOX_COMPOSER_MODE.reply)
      setMessageDraft(meetDraft)
      return
    }
    setMessageDraft(draftsByConversationRef.current.get(selectedId) ?? '')
  }, [selectedId])
  useEffect(() => {
    const count = messages.length
    if (count > prevMessageCountRef.current && !isAtBottomRef.current) {
      setScrollAwayCount((n) => n + count - prevMessageCountRef.current)
      setShowScrollButton(true)
    }
    prevMessageCountRef.current = count
  }, [messages.length])
  const markVisibleMessagesRead = () => {
    const container = messagesContainerRef.current
    if (!selectedId || messagesConversationId !== selectedId || document.visibilityState !== 'visible' || !container) return
    const bounds = container.getBoundingClientRect()
    const visibleInbound = [...container.querySelectorAll<HTMLElement>('.inbox-message[data-direction="inbound"][data-message-id]')]
      .filter((message) => { const rect = message.getBoundingClientRect(); return rect.bottom > bounds.top && rect.top < bounds.bottom })
    const lastVisible = visibleInbound.at(-1)?.dataset.messageId
    if (!lastVisible) return
    const cursor = `${selectedId}:${lastVisible}`
    if (readCursorKey.current === cursor) return
    readCursorKey.current = cursor
    // Advance only through an inbound message present in the rendered viewport.
    // Asking the server for its latest message could mark a concurrent arrival as read
    // before the client has loaded or displayed it.
    api.inbox.markRead(selectedId, lastVisible).then(() => {
      refreshAfterConversationRead(selectedId)
    }).catch(() => {
      if (readCursorKey.current === cursor) readCursorKey.current = ''
      if (selectedIdRef.current === selectedId) notifySystemAlert(SYSTEM_ALERT_KIND.warning, t('inbox.readFailed'))
    })
  }
  useEffect(() => {
    let active = true
    setGroupParticipants(null)
    setGroupParticipantsFailed(false)
    if (!selected || selected.conversationType !== 'group') { setGroupParticipantsLoading(false); return () => { active = false } }
    setGroupParticipantsLoading(true)
    void api.inbox.groupParticipants(selected.id).then((result) => { if (active) setGroupParticipants(result) }).catch(() => { if (active) setGroupParticipantsFailed(true) }).finally(() => { if (active) setGroupParticipantsLoading(false) })
    return () => { active = false }
  }, [selected?.id, selected?.conversationType])
  useEffect(() => { setAssistantConsultOpen(false); setAssistantConsultResult(null); setAssistantConsultError('') }, [selectedId])
  const conversationEmptyMessage = quickView === 'awaiting' || quickView === 'awaitingMine' ? t('inbox.noAwaitingHumanReplies') : hasConversationFilters ? t('inbox.noMatchingConversations') : t('inbox.empty')
  const awaitingReplyBusinessMinutes = (since: string, channelId: string | null) => {
    const channel = channelMap.get(channelId ?? '')
    if (!channel) return null
    return businessMinutesBetween(new Date(since), new Date(clockNow), channel.businessHours, channel.dailyLimitTimeZone, channel.scheduleExceptions)
  }
  const awaitingReplyStatus = (since: string, channelId: string | null): 'waiting' | 'attention' | 'overdue' => {
    const channel = channelMap.get(channelId ?? '')
    const minutes = awaitingReplyBusinessMinutes(since, channelId)
    if (!channel || minutes === null) return 'waiting'
    return minutes >= channel.responseSlaOverdueMinutes ? 'overdue' : minutes >= channel.responseSlaAttentionMinutes ? 'attention' : 'waiting'
  }
  const conversationReplyStatuses = useMemo(() => {
    const map = new Map<string, 'waiting' | 'attention' | 'overdue'>()
    for (const conversation of conversations) {
      if (!conversation.awaitingHumanReplySince || conversation.replyAssessmentPending) continue
      const channel = channelMap.get(conversation.channelId ?? '')
      if (!channel) { map.set(conversation.id, 'waiting'); continue }
      const minutes = businessMinutesBetween(new Date(conversation.awaitingHumanReplySince), new Date(clockNow), channel.businessHours, channel.dailyLimitTimeZone, channel.scheduleExceptions)
      if (minutes === null) { map.set(conversation.id, 'waiting'); continue }
      map.set(conversation.id, minutes >= channel.responseSlaOverdueMinutes ? 'overdue' : minutes >= channel.responseSlaAttentionMinutes ? 'attention' : 'waiting')
    }
    return map
  }, [conversations, channelMap, clockNow])
  const formatAwaitingReplyDuration = (since: string, channelId: string | null) => {
    const minutes = awaitingReplyBusinessMinutes(since, channelId)
    if (minutes === null) return null
    const total = Math.max(0, Math.round(minutes))
    const hours = Math.floor(total / 60)
    const remainder = total % 60
    const format = (value: number, unit: 'hour' | 'minute') => new Intl.NumberFormat(i18n.language, { style: 'unit', unit, unitDisplay: 'short' }).format(value)
    return hours ? `${format(hours, 'hour')}${remainder ? ` ${format(remainder, 'minute')}` : ''}` : format(remainder, 'minute')
  }
  const awaitingReplyLabel = (since: string, channelId: string | null) => {
    const duration = formatAwaitingReplyDuration(since, channelId)
    if (duration === null) return t('inbox.awaitingReplyNoHours')
    const status = awaitingReplyStatus(since, channelId)
    return t(status === 'overdue' ? 'inbox.awaitingReplyOverdue' : status === 'attention' ? 'inbox.awaitingReplyAttention' : 'inbox.awaitingReplyElapsed', { duration })
  }
  const canManageSelected = Boolean(selected && (isPlatformOrganizationContext || isOrgAdmin || selected.ownerUserId === currentUserId))
  const canSend = Boolean(selected && canManageSelected && selected.automationMode === 'human' && selected.replyAvailable)
  const queueTypingPresence = (conversationId: string, state: 'composing' | 'paused') => {
    typingPresenceQueueRef.current = typingPresenceQueueRef.current
      .catch(() => undefined)
      .then(async () => { await api.inbox.setTypingPresence(conversationId, state).catch(() => undefined) })
  }
  const stopTypingPresence = (conversationId = typingPresenceConversationRef.current) => {
    if (typingIdleTimerRef.current !== null) window.clearTimeout(typingIdleTimerRef.current)
    typingIdleTimerRef.current = null
    if (!conversationId || conversationId !== typingPresenceConversationRef.current) return
    typingPresenceConversationRef.current = ''
    typingPresenceLastSentAtRef.current = 0
    queueTypingPresence(conversationId, 'paused')
  }
  const updateTypingPresence = (draft: string) => {
    if (!draft.trim() || composerMode !== INBOX_COMPOSER_MODE.reply || !canSend || contactMode || !selectedId) {
      stopTypingPresence()
      return
    }
    const now = Date.now()
    if (typingPresenceConversationRef.current !== selectedId || now - typingPresenceLastSentAtRef.current >= 8000) {
      typingPresenceConversationRef.current = selectedId
      typingPresenceLastSentAtRef.current = now
      queueTypingPresence(selectedId, 'composing')
    }
    if (typingIdleTimerRef.current !== null) window.clearTimeout(typingIdleTimerRef.current)
    typingIdleTimerRef.current = window.setTimeout(() => stopTypingPresence(selectedId), 2500)
  }
  useEffect(() => () => stopTypingPresence(), [selectedId])
  const canAddNote = canManageSelected
  const canEditTags = canManageSelected
  useEffect(() => { if (selected) setAssigneeTarget(selected.ownerUserId ?? assignees[0]?.id ?? '') }, [selected?.id, selected?.ownerUserId, assignees])
  useEffect(() => { setQualPanelOpen(false); setQualLeadId(''); setQualFacts(null); setQualAddOpen(false); setQualAddFactKey(LEAD_QUALIFICATION_FACT_KEY.need); setQualAddValue(''); setQualAddEvidence(''); setQualAddError('') }, [selectedId])
  useEffect(() => {
    if (!qualPanelOpen || qualLeadId || !selected?.accountName) return
    let active = true
    api.leads.listPage({ search: selected.accountName, limit: 10 })
      .then((result) => {
        if (!active) return
        const match = result.data.find((lead) => lead.accountName.toLowerCase() === selected.accountName!.toLowerCase())
        if (match) setQualLeadId(match.id)
      })
      .catch(() => {})
    return () => { active = false }
  }, [qualPanelOpen, qualLeadId, selectedId, selected?.accountName])
  useEffect(() => {
    if (!qualLeadId) return
    let active = true
    setQualLoading(true)
    setQualFacts(null)
    api.leads.qualificationFacts(qualLeadId, { limit: 25 })
      .then((result) => { if (active) setQualFacts(result.data) })
      .catch(() => { if (active) setQualFacts([]) })
      .finally(() => { if (active) setQualLoading(false) })
    return () => { active = false }
  }, [qualLeadId])
  const addInlineQualFact = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!qualLeadId || !qualAddValue.trim() || !qualAddEvidence.trim()) return
    setQualAddSaving(true); setQualAddError('')
    try {
      const created = await api.leads.addQualificationFact(qualLeadId, { factKey: qualAddFactKey, value: qualAddValue.trim(), state: LEAD_QUALIFICATION_FACT_STATE.confirmed, source: LEAD_QUALIFICATION_FACT_SOURCE.manual, evidence: qualAddEvidence.trim() })
      setQualFacts((current) => current ? [created, ...current] : [created])
      setQualAddOpen(false); setQualAddFactKey(LEAD_QUALIFICATION_FACT_KEY.need); setQualAddValue(''); setQualAddEvidence('')
    } catch { setQualAddError(t('leadQualification.saveFailed')) }
    finally { setQualAddSaving(false) }
  }
  const updateWhatsappBlock = async () => {
    if (!selected) return
    setWhatsappBlockSaving(true)
    try {
      await api.inbox.setWhatsappContactBlocked(selected.id, !selected.whatsappBlocked)
      setWhatsappBlockDialogOpen(false)
      await refresh(true)
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t(selected.whatsappBlocked ? 'inbox.whatsappUnblocked' : 'inbox.whatsappBlocked'))
    } catch {
      notifySystemAlert(SYSTEM_ALERT_KIND.error, t('inbox.whatsappBlockFailed'))
    } finally {
      setWhatsappBlockSaving(false)
    }
  }
  const toggleArchived = async () => {
    if (!selected || conversationActionSaving) return
    setConversationActionSaving(true)
    const wasArchived = selected.providerArchived
    try {
      await api.inbox.setArchived(selected.id, !wasArchived)
      await refresh()
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t(wasArchived ? 'inbox.unarchived' : 'inbox.archived'))
    } catch {
      notifySystemAlert(SYSTEM_ALERT_KIND.error, t('inbox.archiveFailed'))
    } finally {
      setConversationActionSaving(false)
    }
  }
  const togglePinned = async () => {
    if (!selected || conversationActionSaving) return
    setConversationActionSaving(true)
    const wasPinned = selected.providerPinned
    try {
      await api.inbox.setPinned(selected.id, !wasPinned)
      await refresh(true)
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t(wasPinned ? 'inbox.unpinned' : 'inbox.pinned'))
    } catch {
      notifySystemAlert(SYSTEM_ALERT_KIND.error, t('inbox.pinFailed'))
    } finally {
      setConversationActionSaving(false)
    }
  }
  const toggleMuted = async () => {
    if (!selected || conversationActionSaving) return
    setConversationActionSaving(true)
    const wasMuted = selected.isMuted
    try {
      await api.inbox.setMuted(selected.id, !wasMuted)
      await refresh(true)
      notifySystemAlert(SYSTEM_ALERT_KIND.success, t(wasMuted ? 'inbox.unmuted' : 'inbox.muted'))
    } catch {
      notifySystemAlert(SYSTEM_ALERT_KIND.error, t('inbox.muteFailed'))
    } finally {
      setConversationActionSaving(false)
    }
  }
  const controlConversation = async (action: 'claim' | 'release' | 'assign' | 'resolve' | 'reopen' | 'restoreReplyAssessment') => {
    if (!selected) return
    setControlling(true)
    setControlError('')
    try {
      if (action === 'claim') await api.inbox.claim(selected.id)
      else if (action === 'release') await api.inbox.release(selected.id)
      else if (action === 'assign') await api.inbox.assign(selected.id, assigneeTarget)
      else if (action === 'resolve' || action === 'reopen') await api.inbox.setStatus(selected.id, action === 'resolve' ? 'resolved' : 'open')
      else if (action === 'restoreReplyAssessment') await api.inbox.restoreReplyAssessment(selected.id)
      await refresh()
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'ASSISTANT_AGENT_DISABLED') {
        setControlError(t('inbox.assistantNotEnabled'))
      } else if (caught instanceof ApiError && caught.status === 409) {
        await refresh(true)
        notifySystemAlert(SYSTEM_ALERT_KIND.warning, t('inbox.controlConflict'))
      } else {
        setControlError(t('inbox.controlFailed'))
      }
    } finally {
      setControlling(false)
    }
  }
  const insertComposerEmoji = useCallback((emoji: string) => {
    const textarea = messageDraftRef.current
    if (!textarea) return
    const start = textarea.selectionStart ?? textarea.value.length
    const end = textarea.selectionEnd ?? start
    const nextDraft = `${textarea.value.slice(0, start)}${emoji}${textarea.value.slice(end)}`
    if (nextDraft.length > 4096) return
    setMessageDraft(nextDraft)
    setMessageSendError('')
    composerEmojiPickerRef.current && (composerEmojiPickerRef.current.open = false)
    window.requestAnimationFrame(() => {
      textarea.focus()
      const cursor = start + emoji.length
      textarea.setSelectionRange(cursor, cursor)
    })
  }, [])
  const sendStickerMessage = async (file: File) => {
    if (!selected || !canSend) return
    setSendingMessage(true); setMessageSendError('')
    try {
      const message = await api.inbox.sendStickerMessage(selected.id, file)
      setMessages((current) => current.some((item) => item.id === message.id) ? current : [...current, message])
      await refresh(true)
      setMessageKey(crypto.randomUUID())
    } catch (error) {
      if (error instanceof ApiError && error.code === 'STICKER_MUST_BE_WEBP') setMessageSendError(t('inboxComposer.stickerTypeMismatch'))
      else if (error instanceof ApiError && error.code === 'MEDIA_TOO_LARGE') setMessageSendError(t('inboxComposer.stickerTooLarge'))
      else setMessageSendError(t('inbox.sendFailed'))
    } finally { setSendingMessage(false) }
  }
  const sendLocationMessage = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!selected || !canSend) return
    const lat = parseFloat(locationDraft.latitude)
    const lon = parseFloat(locationDraft.longitude)
    if (Number.isNaN(lat) || lat < -90 || lat > 90 || Number.isNaN(lon) || lon < -180 || lon > 180) {
      setLocationError(t('formControls.invalidNumber'))
      return
    }
    setLocationSending(true); setLocationError('')
    try {
      const message = await api.inbox.sendLocationMessage(selected.id, { latitude: lat, longitude: lon, ...(locationDraft.name.trim() ? { name: locationDraft.name.trim() } : {}), ...(locationDraft.address.trim() ? { address: locationDraft.address.trim() } : {}), idempotencyKey: crypto.randomUUID() })
      setMessages((current) => current.some((item) => item.id === message.id) ? current : [...current, message])
      await refresh(true)
      setLocationModalOpen(false); setLocationDraft({ latitude: '', longitude: '', name: '', address: '' })
    } catch {
      setLocationError(t('inbox.sendFailed'))
    } finally { setLocationSending(false) }
  }
  const autodetectLocation = () => {
    if (!navigator.geolocation) return
    navigator.geolocation.getCurrentPosition(
      (pos) => setLocationDraft((d) => ({ ...d, latitude: String(pos.coords.latitude), longitude: String(pos.coords.longitude) })),
      () => {},
    )
  }
  const sendPollMessage = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!selected || !canSend || pollSending) return
    const title = pollDraft.title.trim()
    const options = pollDraft.options.map((o) => o.trim()).filter(Boolean)
    if (!title || options.length < 2) return
    setPollSending(true)
    setPollSendError('')
    try {
      const message = await api.inbox.sendPollMessage(selected.id, { title, options, idempotencyKey: crypto.randomUUID() })
      setMessages((current) => current.some((item) => item.id === message.id) ? current : [...current, message])
      await refresh(true)
      setPollModalOpen(false)
      setPollDraft({ title: '', options: ['', ''] })
    } catch { setPollSendError(t('inboxComposer.pollSendFailed')) }
    finally { setPollSending(false) }
  }
  const sendInteractiveMessage = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!selected || !canSend || interactiveSending) return
    let input: Parameters<typeof api.inbox.sendInteractiveMessage>[1]
    if (interactiveKind === 'buttons') {
      const buttons = interactiveDraft.buttons.map((b) => b.trim()).filter(Boolean)
      if (!interactiveDraft.bodyText.trim() || buttons.length < 1) return
      input = { kind: 'buttons', bodyText: interactiveDraft.bodyText.trim(), footer: interactiveDraft.footer.trim() || undefined, buttons, idempotencyKey: crypto.randomUUID() }
    } else {
      const sections = interactiveDraft.sections
        .map((s) => ({ title: s.title.trim() || undefined, rows: s.rows.filter((r) => r.title.trim()).map((r) => ({ title: r.title.trim(), description: r.description.trim() || undefined })) }))
        .filter((s) => s.rows.length > 0)
      if (!interactiveDraft.bodyText.trim() || !interactiveDraft.buttonText.trim() || sections.length === 0) return
      input = { kind: 'list', bodyText: interactiveDraft.bodyText.trim(), buttonText: interactiveDraft.buttonText.trim(), footer: interactiveDraft.footer.trim() || undefined, sections, idempotencyKey: crypto.randomUUID() }
    }
    setInteractiveSending(true)
    setInteractiveSendError('')
    try {
      const message = await api.inbox.sendInteractiveMessage(selected.id, input)
      setMessages((current) => current.some((item) => item.id === message.id) ? current : [...current, message])
      await refresh(true)
      setInteractiveModalOpen(false)
      setInteractiveDraft({ bodyText: '', footer: '', buttons: ['', ''], buttonText: '', sections: [{ title: '', rows: [{ title: '', description: '' }] }] })
    } catch { setInteractiveSendError(t('inboxComposer.interactiveSendFailed')) }
    finally { setInteractiveSending(false) }
  }
  const sendMessage = async (event: React.FormEvent) => {
    event.preventDefault()
    stopTypingPresence()
    if (editingMessage) {
      if (!selected || !canSend || !messageDraft.trim()) return
      setSendingMessage(true); setMessageSendError('')
      try {
        await api.inbox.editMessage(selected.id, editingMessage.id, { bodyText: messageDraft.trim() })
        setMessages((current) => current.map((m) => m.id === editingMessage.id ? { ...m, bodyText: messageDraft.trim() } : m))
        setEditingMessage(null); setMessageDraft(''); messageDraftLiveRef.current = ''; draftsByConversationRef.current.delete(selected.id)
      } catch {
        setMessageSendError(t('inbox.editMessageFailed'))
      } finally { setSendingMessage(false) }
      return
    }
    if (!selected || (composerMode === INBOX_COMPOSER_MODE.reply ? !canSend : !canAddNote) || (!contactMode && !messageDraft.trim() && !mediaDraft) || (contactMode && (!contactDraft.fullName.trim() || !contactDraft.phoneNumber.trim())) || (composerMode === INBOX_COMPOSER_MODE.note && mediaDraft) || (mediaDraft?.type.startsWith(INBOX_AUDIO_MIME_PREFIX) && messageDraft.trim())) return
    setSendingMessage(true); setMessageSendError('')
    try {
      const message = composerMode === INBOX_COMPOSER_MODE.reply
        ? contactMode
          ? await api.inbox.sendContactMessage(selected.id, { fullName: contactDraft.fullName.trim(), phoneNumber: contactDraft.phoneNumber.trim(), ...(contactDraft.organization.trim() ? { organization: contactDraft.organization.trim() } : {}), ...(contactDraft.email.trim() ? { email: contactDraft.email.trim() } : {}), ...(contactDraft.url.trim() ? { url: contactDraft.url.trim() } : {}), idempotencyKey: messageKey })
          : mediaDraft
          ? await api.inbox.sendMediaMessage(selected.id, { bodyText: messageDraft, idempotencyKey: messageKey, file: mediaDraft })
          : await api.inbox.sendMessage(selected.id, { bodyText: messageDraft, idempotencyKey: messageKey, ...(replyTarget ? { targetMessageId: replyTarget.id } : {}) })
        : await api.inbox.addNote(selected.id, { bodyText: messageDraft, idempotencyKey: messageKey })
      setMessages((current) => current.some((item) => item.id === message.id) ? current : [...current, message])
      if (composerMode === INBOX_COMPOSER_MODE.reply) await refresh(true)
      if (composerMode === INBOX_COMPOSER_MODE.reply && message.deliveryState === INBOX_DELIVERY_STATE.unknown) {
        setUnknownDeliveryPending(true)
        setMessageSendError(t('inboxRetry.deliveryUnknown'))
      } else {
        setMessageDraft(''); messageDraftLiveRef.current = ''; draftsByConversationRef.current.delete(selected.id); setReplyTarget(null); setMediaDraft(null); setContactMode(false); setContactDraft({ fullName: '', phoneNumber: '', organization: '', email: '', url: '' }); setMessageKey(crypto.randomUUID())
        if (composerMode === INBOX_COMPOSER_MODE.reply && message.deliveryState === INBOX_DELIVERY_STATE.failed) setMessageSendError(t('inbox.deliveryFailed'))
      }
    } catch (error) {
      if (error instanceof ApiError && error.code === INBOX_MEDIA_ERROR_CODE.unsupportedType) setMessageSendError(t('inboxComposer.mediaUnsupported'))
      else if (error instanceof ApiError && error.code === INBOX_MEDIA_ERROR_CODE.invalidContent) setMessageSendError(t('inboxComposer.mediaInvalid'))
      else if (error instanceof ApiError && error.code === INBOX_MEDIA_ERROR_CODE.tooLarge) setMessageSendError(t('inboxComposer.mediaTooLarge'))
      else if (error instanceof ApiError && error.code === INBOX_MEDIA_ERROR_CODE.audioCaptionUnsupported) setMessageSendError(t('inboxComposer.audioCaptionUnsupported'))
      else if (error instanceof ApiError && error.code === INBOX_CONTACT_ERROR_CODE.invalidPhone) setMessageSendError(t('inbox.contactReconciliation.invalidPhone'))
      else if (error instanceof ApiError && error.code === INBOX_SEND_ERROR_CODE.dailyChannelLimitReached) setMessageSendError(t('inbox.dailyChannelLimitReached'))
      else if (error instanceof ApiError && error.code === INBOX_SEND_ERROR_CODE.channelConnectionUnavailable) setMessageSendError(t('inbox.channelConnectionUnavailable'))
      else setMessageSendError(t('inbox.sendFailed'))
    } finally { setSendingMessage(false) }
  }
  const sendReaction = async (target: MessageDto, emoji: string) => {
    if (!selected || !canSend || !target.externalMessageId || reactionBusyMessageId) return
    setReactionBusyMessageId(target.id)
    try {
      const reaction = await api.inbox.sendMessage(selected.id, { bodyText: emoji, idempotencyKey: crypto.randomUUID(), targetMessageId: target.id, mode: 'reaction' })
      setMessages((current) => current.some((item) => item.id === reaction.id) ? current : [...current, reaction])
      await refresh(true)
    } catch {
      setMessageSendError(t('inbox.reactionFailed'))
    } finally {
      setReactionBusyMessageId('')
    }
  }
  const sendReactionImplRef = useRef(sendReaction)
  sendReactionImplRef.current = sendReaction
  const stableSendReaction = useCallback((target: MessageDto, emoji: string) => { void sendReactionImplRef.current(target, emoji) }, [])
  const stableOnReply = useCallback((message: MessageDto) => { setComposerMode(INBOX_COMPOSER_MODE.reply); setReplyTarget(message); setMessageSendError('') }, [])
  const stableOnEdit = useCallback((message: MessageDto) => { preEditDraftRef.current = messageDraftLiveRef.current; setComposerMode(INBOX_COMPOSER_MODE.reply); setEditingMessage(message); setReplyTarget(null); setMessageDraft(message.bodyText ?? ''); messageDraftLiveRef.current = message.bodyText ?? ''; setMessageSendError(''); messageDraftRef.current?.focus() }, [])
  const stableOnForward = useCallback((message: MessageDto) => { setForwardSource(message); setForwardTargetId(''); setForwardStatus('') }, [])
  const stableOnInfo = useCallback((message: MessageDto) => setMessageInfo(message), [])
  const stableOnStartSelection = useCallback((message: MessageDto) => { setSelectionMode(true); setSelectedMessageIds([message.id]) }, [])
  const stableOnHide = useCallback((message: MessageDto) => setPendingHideAction({ kind: 'single', message }), [])
  const stableOnDeleteForEveryone = useCallback((message: MessageDto) => setPendingHideAction({ kind: 'everyone', message }), [])
  const hideMessage = async (target: MessageDto) => {
    if (!selected) return
    try {
      await api.inbox.hideMessage(selected.id, target.id)
      setMessages((current) => current.map((message) => message.id === target.id ? { ...message, bodyText: null, transcriptText: null, attachments: [], providerMetadata: null, externalMessageId: null, isHiddenForUser: true } : message))
    } catch {
      setMessageSendError(t('inbox.hideMessageFailed'))
    }
  }
  const copyMessage = useCallback(async (target: MessageDto) => {
    const content = target.bodyText ?? target.transcriptText
    if (!content) return
    try {
      await navigator.clipboard.writeText(content)
      setCopiedMessageId(target.id)
      window.setTimeout(() => setCopiedMessageId((current) => current === target.id ? '' : current), 1800)
    } catch {
      setMessageSendError(t('inbox.copyMessageFailed'))
    }
  }, [t])
  const toggleMessageSelection = useCallback((messageId: string) => setSelectedMessageIds((current) => current.includes(messageId) ? current.filter((id) => id !== messageId) : [...current, messageId]), [])
  const copySelectedMessages = async () => {
    const text = messages.filter((message) => selectedMessageIds.includes(message.id)).map((message) => message.bodyText ?? message.transcriptText).filter((value): value is string => Boolean(value)).join('\n\n')
    if (!text) return
    try { await navigator.clipboard.writeText(text); setSelectionMode(false); setSelectedMessageIds([]) }
    catch { setMessageSendError(t('inbox.copyMessageFailed')) }
  }
  const hideSelectedMessages = async () => {
    if (!selected || selectedMessageIds.length === 0) return
    setBulkDeletingMessages(true)
    const results = await Promise.allSettled(selectedMessageIds.map((messageId) => api.inbox.hideMessage(selected.id, messageId)))
    const hiddenIds = new Set(selectedMessageIds.filter((_, index) => results[index]?.status === 'fulfilled'))
    setMessages((current) => current.map((message) => hiddenIds.has(message.id) ? { ...message, bodyText: null, transcriptText: null, attachments: [], providerMetadata: null, externalMessageId: null, isHiddenForUser: true } : message))
    setSelectedMessageIds((current) => current.filter((id) => !hiddenIds.has(id)))
    if (results.some((result) => result.status === 'rejected')) setMessageSendError(t('inbox.hideSelectedFailed'))
    else { setSelectionMode(false); setSelectedMessageIds([]) }
    setBulkDeletingMessages(false)
  }
  const confirmHideAction = async () => {
    if (pendingHideAction?.kind === 'single') await hideMessage(pendingHideAction.message)
    else if (pendingHideAction?.kind === 'selected') await hideSelectedMessages()
    else if (pendingHideAction?.kind === 'everyone' && selected) {
      try {
        await api.inbox.deleteMessageForEveryone(selected.id, pendingHideAction.message.id)
        setMessages((current) => current.map((message) => message.id === pendingHideAction.message.id ? { ...message, bodyText: null, transcriptText: null, attachments: [], providerMetadata: null, externalMessageId: null, isDeleted: true } : message))
      } catch {
        setMessageSendError(t('inbox.deleteForEveryoneFailed'))
      }
    }
  }
  const sendForwardedMessage = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!forwardSource?.bodyText?.trim() || !forwardTargetId || forwardingMessage || forwardStatus) return
    setForwardingMessage(true)
    try {
      const sent = await api.inbox.sendMessage(forwardTargetId, { bodyText: forwardSource.bodyText, idempotencyKey: crypto.randomUUID() })
      setForwardStatus(sent.deliveryState === 'failed' ? t('inbox.deliveryFailed') : sent.deliveryState === 'unknown' ? t('inbox.deliveryUnknown') : t('inbox.forwardSent'))
      await refresh(true)
    } catch { setForwardStatus(t('inbox.forwardUnconfirmed')) }
    finally { setForwardingMessage(false) }
  }
  const draftReplyWithAssistant = async () => {
    if (!selected || !canSend || draftingReply || mediaDraft) return
    setDraftingReply(true); setMessageSendError('')
    try {
      const result = await api.agents.draftConversationReply(selected.id)
      setComposerMode(INBOX_COMPOSER_MODE.reply); setMessageDraft(result.draftText)
    } catch (error) {
      setMessageSendError(error instanceof ApiError && error.code === 'LEAD_REPLY_REQUIRED' ? t('inboxComposer.aiDraftWaitingReply') : error instanceof ApiError && error.code === 'CONVERSATION_OWNER_REQUIRED' ? t('inboxComposer.aiDraftOwnerRequired') : t('inboxComposer.aiDraftFailed'))
    } finally {
      setDraftingReply(false)
    }
  }
  const lastNonInternalMessage = !messagesLoading ? [...messages].reverse().find(m => m.direction !== 'internal') : undefined
  const noUnansweredLeadMessage = lastNonInternalMessage !== undefined && lastNonInternalMessage.direction !== 'inbound'
  const runAssistantConsult = async (mode: typeof assistantConsultMode, question?: string) => {
    const questionMissing = mode === ASSISTANT_CONVERSATION_ASSIST_MODE.question && !question?.trim()
    if (questionMissing) setAssistantQuestionValidationAttempted(true)
    if (!selected || !canSend || assistantConsultLoading || questionMissing) return
    setAssistantConsultLoading(true); setAssistantConsultError('')
    try {
      const result = await api.agents.assistConversation(selected.id, { mode, question: mode === ASSISTANT_CONVERSATION_ASSIST_MODE.question ? question?.trim() : undefined })
      setAssistantConsultResult(result)
    } catch (error) { setAssistantConsultError(error instanceof ApiError && error.code === 'CONVERSATION_OWNER_REQUIRED' ? 'owner_required' : 'generic') }
    finally { setAssistantConsultLoading(false) }
  }
  const consultAssistant = (event: React.FormEvent) => {
    event.preventDefault()
    void runAssistantConsult(assistantConsultMode, assistantQuestion)
  }
  const selectMedia = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0] ?? null
    event.currentTarget.value = ''
    if (!file) return
    if (file.size > INBOX_MEDIA_LIMIT_BYTES) { setMessageSendError(t('inboxComposer.mediaTooLarge')); return }
    if (contactMode) { setContactMode(false); setContactDraft({ fullName: '', phoneNumber: '', organization: '', email: '', url: '' }) }
    setMediaDraft(file)
    setMessageSendError(file.type.startsWith(INBOX_AUDIO_MIME_PREFIX) && messageDraft.trim() ? t('inboxComposer.audioCaptionUnsupported') : '')
  }
  const addTag = async () => {
    if (!selected || !canEditTags || !tagDraft.trim()) return
    setTagBusy(true)
    try {
      await api.inbox.addTag(selected.id, tagDraft.trim(), tagColor)
      setTagDraft('')
      setTagColor('#dbeafe')
      const nextTags = await api.inbox.tags()
      setTags(nextTags)
      await refresh()
    } catch { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('inboxComposer.tagFailed')) }
    finally { setTagBusy(false) }
  }
  const openContactReconciliation = () => {
    if (!selected) return
    setLeadSearch(''); setLeadOptions([]); setReconcileLeadId(''); setReconcileLead(null); setLeadSearchFailed(false); setConfirmedName(selected.personName ?? ''); setConfirmedPhone(selected.personPhone ?? ''); setMarkAsPrimary(false); setMarkAsInterested(false); setReconcileError(''); setReconcileOpen(true)
  }
  const openContactDetailsEdit = () => {
    if (!selected) return
    setContactNameDraft(selected.personName ?? '')
    setContactEmailDraft(selected.personEmail ?? '')
    setContactDetailsError('')
    setContactDetailsEditOpen(true)
  }
  const saveContactDetails = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!selected || contactNameDraft.trim().length < 2) return
    setContactDetailsSaving(true)
    setContactDetailsError('')
    try {
      await api.inbox.updateContactDetails(selected.id, { name: contactNameDraft.trim(), email: contactEmailDraft.trim() })
      setContactDetailsEditOpen(false)
      await refresh()
    } catch (error) {
      if (error instanceof ApiError && error.code === 'CONTACT_SHARED_ACROSS_BUSINESS_LINES') {
        const names = Array.isArray(error.data.businessLineNames) && (error.data.businessLineNames as string[]).length > 0
          ? (error.data.businessLineNames as string[]).join('", "')
          : null
        setContactDetailsError(names ? t('inbox.contactNameEdit.contactSharedAcrossLines', { names }) : t('inbox.contactNameEdit.contactSharedAcrossLinesGeneric'))
      } else {
        setContactDetailsError(error instanceof ApiError && error.code === 'PERMISSION_DENIED' ? t('inbox.contactNameEdit.permissionDenied') : t('inbox.contactNameEdit.failed'))
      }
    } finally {
      setContactDetailsSaving(false)
    }
  }
  const openOpportunityCreation = async () => {
    if (!selected) return
    setOpportunityRequestKey(crypto.randomUUID())
    setLeadSearch(''); setLeadOptions([]); setReconcileLeadId(''); setReconcileLead(null)
    setOpportunitySummary(''); setOpportunityFacts([]); setOpportunityUnknowns([]); setOpportunityNextAction(''); setOpportunityDueAt(''); setOpportunityDueAtMinimum(dateTimeInputInOperationTimeZone(new Date(Date.now() + 60_000).toISOString())); setOpportunityCompanyName(selected.accountName ?? ''); setOpportunityStages([]); setOpportunityStageKey(''); setOpportunityError(''); setOpportunityOpen(true)
    try {
      const result = await api.opportunities.pipelineStages.list()
      const open = result.stages.filter((s) => s.isActive && s.stage !== 'won' && s.stage !== 'lost')
      setOpportunityStages(open)
      if (open.length) setOpportunityStageKey(open[0]!.key)
    } catch { /* stage select stays hidden; backend falls back to first stage */ }
  }
  const openFollowUp = () => {
    if (!selected) return
    const requestId = ++followUpAssigneesRequestRef.current
    setFollowUpRequestKey(crypto.randomUUID())
    setFollowUpTitle(t('inbox.followUp.defaultTitle')); setFollowUpDueAt(''); setFollowUpAssigneeId(currentUserId); setFollowUpAssignees([]); setFollowUpAssigneesLoading(true); setFollowUpAssigneesFailed(false); setFollowUpSummary(''); setFollowUpSummaryError(''); setFollowUpError(''); setFollowUpOpen(true)
    void api.inbox.followUpAssignees(selected.id).then((result) => { if (requestId === followUpAssigneesRequestRef.current) setFollowUpAssignees(result) }).catch(() => { if (requestId === followUpAssigneesRequestRef.current) setFollowUpAssigneesFailed(true) }).finally(() => { if (requestId === followUpAssigneesRequestRef.current) setFollowUpAssigneesLoading(false) })
  }
  useEffect(() => {
    if ((!reconcileOpen && !opportunityOpen) || leadSearch.trim().length < 2) { setLeadOptions([]); setLeadSearchLoading(false); setLeadSearchFailed(false); return }
    let active = true
    setLeadSearchLoading(true); setLeadSearchFailed(false)
    const timer = window.setTimeout(() => { void api.leads.listPage({ businessLineId: selected?.businessLineId ?? undefined, search: leadSearch.trim(), limit: 10, offset: 0 }).then((result) => { if (active) setLeadOptions(result.data.map((lead) => ({ id: lead.id, accountName: lead.accountName, contactName: lead.contactName, phone: lead.phone }))) }).catch(() => { if (active) { setLeadOptions([]); setLeadSearchFailed(true) } }).finally(() => { if (active) setLeadSearchLoading(false) }) }, 250)
    return () => { active = false; window.clearTimeout(timer) }
  }, [reconcileOpen, opportunityOpen, leadSearch, selected?.businessLineId])
  useEffect(() => {
    if (!reconcileOpen || !confirmedPhone || !selected?.channelId) { setReconcilePhoneCheck(null); return }
    const phone = confirmedPhone
    const channelId = selected.channelId
    setReconcilePhoneCheck({ phone, status: 'checking' })
    let active = true
    const timeout = window.setTimeout(() => {
      void api.channels.checkWhatsappNumber(channelId, phone)
        .then((result) => { if (active) setReconcilePhoneCheck({ phone, status: result.exists ? 'available' : 'not-whatsapp' }) })
        .catch(() => { if (active) setReconcilePhoneCheck({ phone, status: 'failed' }) })
    }, 500)
    return () => { active = false; window.clearTimeout(timeout) }
  }, [reconcileOpen, confirmedPhone, selected?.channelId, reconcilePhoneCheckAttempt])
  const generateFollowUpSummary = async () => {
    if (!selected || (!isPlatformOrganizationContext && !isOrgAdmin && selected.ownerUserId !== currentUserId && selected.automationMode !== 'assistant')) return
    setFollowUpSummaryLoading(true); setFollowUpSummaryError('')
    try {
      const result = await api.agents.assistConversation(selected.id, { mode: ASSISTANT_CONVERSATION_ASSIST_MODE.summary })
      setFollowUpSummary(result.summary)
    } catch (error) { setFollowUpSummaryError(error instanceof ApiError && error.code === 'CONVERSATION_OWNER_REQUIRED' ? 'owner_required' : 'generic') }
    finally { setFollowUpSummaryLoading(false) }
  }
  const generateOpportunityContext = async () => {
    if (!selected) return
    setOpportunityGenerating(true); setOpportunityError('')
    try {
      const result = await api.agents.assistConversation(selected.id, { mode: ASSISTANT_CONVERSATION_ASSIST_MODE.summary })
      setOpportunitySummary(result.summary); setOpportunityFacts(result.confirmedFacts); setOpportunityUnknowns(result.unknowns); setOpportunityNextAction(result.nextStep)
    } catch (error) { setOpportunityError(t(`inbox.opportunityCreation.aiErrors.${opportunitySummaryAiErrorKey(error)}`)) }
    finally { setOpportunityGenerating(false) }
  }
  const saveOpportunityFromConversation = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!selected || (!reconcileLeadId && !selected.personName) || !opportunitySummary.trim() || !opportunityNextAction.trim() || !opportunityDueAt) return
    if (new Date(instantFromOperationDateTimeInput(opportunityDueAt)).getTime() <= Date.now()) {
      setOpportunityError(t('inbox.opportunityCreation.dueAtPast'))
      return
    }
    setOpportunitySaving(true); setOpportunityError('')
    try {
      await api.inbox.createOpportunity(selected.id, { requestKey: opportunityRequestKey || crypto.randomUUID(), ...(reconcileLeadId ? { leadId: reconcileLeadId } : {}), ...(opportunityCompanyName.trim() ? { companyName: opportunityCompanyName.trim() } : {}), createOpportunity: true, ...(opportunityStageKey ? { pipelineStageKey: opportunityStageKey } : {}), summary: opportunitySummary.trim(), confirmedFacts: opportunityFacts, unknowns: opportunityUnknowns, nextAction: opportunityNextAction.trim(), nextActionAt: instantFromOperationDateTimeInput(opportunityDueAt) })
      setOpportunityOpen(false); await refresh()
    } catch (error) { setOpportunityError(error instanceof ApiError && error.code === 'CONVERSATION_OPPORTUNITY_CONFLICT' ? t('inbox.opportunityCreation.conflict') : t('inbox.opportunityCreation.failed')) }
    finally { setOpportunitySaving(false) }
  }
  const saveFollowUp = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!selected || !followUpTitle.trim() || !followUpDueAt) return
    setFollowUpSaving(true); setFollowUpError('')
    try {
      await api.inbox.createFollowUp(selected.id, { requestKey: followUpRequestKey || crypto.randomUUID(), title: followUpTitle.trim(), dueAt: instantFromOperationDateTimeInput(followUpDueAt), ...(followUpAssigneeId ? { assignedToUserId: followUpAssigneeId } : {}), ...(followUpSummary.trim() ? { conversationSummary: followUpSummary.trim() } : {}) })
      setFollowUpOpen(false)
      await refresh()
    } catch (error) {
      setFollowUpError(error instanceof ApiError && error.code === 'LEAD_NOT_FOUND' ? t('inbox.followUp.leadMissing') : error instanceof ApiError && error.code === 'LEAD_SELECTION_REQUIRED' ? t('inbox.followUp.multipleLeads') : error instanceof ApiError && error.code === 'FOLLOW_UP_ASSIGNEE_UNAVAILABLE' ? t('inbox.followUp.assigneeUnavailable') : t('inbox.followUp.failed'))
    } finally { setFollowUpSaving(false) }
  }
  const saveContactReconciliation = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!selected || !reconcileLeadId) return
    setReconciling(true); setReconcileError('')
    try {
      await api.inbox.reconcileContact(selected.id, { leadId: reconcileLeadId, ...(confirmedName.trim() ? { name: confirmedName.trim() } : {}), ...(confirmedPhone.trim() ? { phone: confirmedPhone.trim() } : {}), isPrimary: markAsPrimary, isInterested: markAsInterested })
      setReconcileOpen(false)
      await refresh()
    } catch (error) {
      const messageKey = error instanceof ApiError && error.code === INBOX_CONTACT_ERROR_CODE.invalidPhone
        ? 'inbox.contactReconciliation.invalidPhone'
        : error instanceof ApiError && error.code === INBOX_CONTACT_ERROR_CODE.changedConcurrently
          ? 'inbox.contactReconciliation.changedConcurrently'
          : 'inbox.contactReconciliation.failed'
      setReconcileError(t(messageKey))
    }
    finally { setReconciling(false) }
  }
  const removeTag = async (tagId: string) => {
    if (!selected || !canEditTags) return
    setTagBusy(true)
    try {
      await api.inbox.removeTag(selected.id, tagId)
      await refresh()
    } catch { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('inboxComposer.tagFailed')) }
    finally { setTagBusy(false) }
  }
  const handleMessagesScroll = () => {
    markVisibleMessagesRead()
    const container = messagesContainerRef.current
    if (!container) return
    if (selectedId && messagesConversationId === selectedId) saveMessageScrollPosition(selectedId, messageSearch, container)
    const atBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 80
    isAtBottomRef.current = atBottom
    if (atBottom) { setShowScrollButton(false); setScrollAwayCount(0) } else setShowScrollButton(true)
  }
  const selectConversation = (conversationId: string) => {
    const container = messagesContainerRef.current
    if (container && selectedId && messagesConversationId === selectedId) saveMessageScrollPosition(selectedId, messageSearch, container)
    setSelectedId(conversationId)
    setMobilePane('thread')
    if (window.matchMedia('(max-width: 760px)').matches) window.requestAnimationFrame(() => conversationThreadRef.current?.focus())
  }
const formatDate = (value: string | null) => value ? formatOperationDateTime(value, i18n.language) : t('inbox.noMessagesYet')
  const formatConversationListTimestamp = (value: string): string => {
    const messageDate = operationDateKey(value)
    const today = operationCalendarDate()
    if (messageDate === today) return formatOperationDateTime(value, i18n.language, { hour: '2-digit', minute: '2-digit' })
    if (messageDate === operationCalendarDate(-1)) return t('inbox.yesterday')
    const daysAgo = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${messageDate}T00:00:00Z`)) / 86_400_000
    if (daysAgo > 0 && daysAgo < 7) return formatOperationDate(messageDate, i18n.language, { weekday: 'short' })
    return formatOperationDate(messageDate, i18n.language, { dateStyle: 'short' })
  }
  const openAttachment = useCallback(async (attachment: MessageAttachmentDto) => {
    try {
      const content = await api.inbox.downloadAttachment(attachment.id)
      const url = URL.createObjectURL(content)
      const mimeType = attachment.mimeType ?? content.type
      const name = attachment.fileName ?? t('inbox.attachmentFallback')
      if (mimeType.startsWith('image/') || mimeType === 'application/pdf' || mimeType.startsWith('video/') || mimeType.startsWith('audio/')) {
        setAttachmentPreview({ url, mimeType, name })
        return
      }
      const link = document.createElement('a')
      link.href = url; link.download = name; link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('inbox.attachmentDownloadFailed')) }
  }, [t])
  const downloadAttachment = useCallback(async (attachment: MessageAttachmentDto) => {
    try {
      const content = await api.inbox.downloadAttachment(attachment.id)
      const url = URL.createObjectURL(content)
      const link = document.createElement('a')
      link.href = url
      link.download = attachment.fileName ?? t('inbox.attachmentFallback')
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch { notifySystemAlert(SYSTEM_ALERT_KIND.error, t('inbox.attachmentDownloadFailed')) }
  }, [t])
  const loadAttachment = useCallback((attachment: MessageAttachmentDto) => {
    const cache = attachmentBlobCacheRef.current
    const cached = cache.get(attachment.id)
    if (cached) return cached
    const promise = api.inbox.downloadAttachment(attachment.id)
    cache.set(attachment.id, promise)
    return promise
  }, [])
  const retryAttachment = useCallback(async (attachment: MessageAttachmentDto) => {
    setRetryingAttachmentId(attachment.id)
    setAttachmentRetryFailedId('')
    try {
      await api.inbox.retryAttachment(attachment.id)
      refreshMessagesRef.current()
    } catch {
      // Refresh first — the attachment may already be available (NOT_RETRYABLE means backend processed it
      // successfully while the UI still showed the stale failed state). If it's still failed after
      // refresh the user sees the failed card again with the retry button.
      refreshMessagesRef.current()
      setAttachmentRetryFailedId(attachment.id)
    } finally {
      setRetryingAttachmentId('')
    }
  }, [])
  const retryMessage = useCallback(async (messageId: string) => {
    if (!selectedIdRef.current) return
    setRetryingMessageId(messageId)
    try {
      const updated = await api.inbox.retryMessage(selectedIdRef.current, messageId)
      setMessages((current) => current.map((m) => m.id === messageId ? { ...m, ...updated } : m))
    } catch {
      refreshMessagesRef.current()
    } finally {
      setRetryingMessageId('')
    }
  }, [])

  const groupConversationName = selected?.conversationType === 'group' ? getGroupConversationName(selected.displayName, t('inbox.groupConversation')) : ''

  return <section className={`inbox-page${contactContextOpen ? '' : ' inbox-context-collapsed'} inbox-mobile-${mobilePane}`}>
    <header className="inbox-heading"><div><h2>{t('inbox.title')}</h2></div>
      <Button className="refresh" disabled={sendingMessage} onClick={() => void refresh()} aria-label={t('inbox.refresh')}><RefreshCw size={16} /></Button>
    </header>
    {error && <WorkspaceState kind="error" compact message={error} />}
    <div className="inbox-layout">
      <aside id="inbox-contact-context" className="inbox-contact-panel" aria-label={t('inbox.leadDetails')}>
        {!selected ? <WorkspaceState kind="empty" compact message={t('inbox.selectConversation')} /> : <>
          <div className="inbox-contact-panel-header"><div className="inbox-contact-panel-header-main"><div className="inbox-contact-identity"><span><UserRound size={21} /></span><div><h3>{selected.conversationType === 'group' ? groupConversationName : selected.personName ?? t('inbox.unknownContact')}</h3><p className={!presenceState && selected.conversationType !== 'group' && !selected.accountName ? 'is-unlinked' : undefined}>{presenceState === 'composing' ? <><span className="inbox-typing-dots" aria-hidden="true"><i /><i /><i /></span>{t('inbox.presenceTyping')}</> : presenceState === 'recording' ? t('inbox.presenceRecording') : selected.conversationType === 'group' ? t('inbox.groupConversation') : selected.accountName ?? t('inbox.noCompany')}</p></div></div><IconButton label={t('common.close')} onClick={() => setContactContextOpen(false)}><X size={17} aria-hidden="true" /></IconButton></div>{canManageSelected && <Button type="button" variant="primary" className="inbox-create-opportunity-action" onClick={openOpportunityCreation}><CirclePlus size={16} aria-hidden="true" />{t('inbox.opportunityCreation.action')}</Button>}</div>
          {selected.conversationType === 'group' && <section className="inbox-contact-section inbox-group-participants"><h4>{t('inbox.groupParticipants')}</h4>{groupParticipantsLoading ? <p>{t('inbox.groupParticipantsLoading')}</p> : groupParticipantsFailed ? <p role="status">{t('inbox.groupParticipantsFailed')}</p> : groupParticipants?.supported ? <>{groupParticipants.stale && <p role="status">{t('inbox.groupParticipantsCached')}</p>}<ul>{groupParticipants.participants.map((participant) => <li key={participant.id}><span className="inbox-group-participant-copy"><span>{participant.name && !participant.name.includes('@') ? participant.name : participant.phone ?? t('inbox.groupParticipantUnknown')}</span>{participant.phone && participant.name && !participant.name.includes('@') && <small>{participant.phone}</small>}</span>{participant.isAdmin && <small>{t('inbox.groupParticipantAdmin')}</small>}</li>)}</ul></> : groupParticipants && !groupParticipants.supported ? <p>{t('inbox.groupParticipantsUnsupported')}</p> : null}</section>}
          <section className="inbox-contact-section"><h4>{t('inbox.contactDetails')}</h4><dl>
            <div><dt><Mail size={14} />{t('inbox.email')}</dt><dd>{selected.personEmail ?? '—'}</dd></div>
            <div><dt><Phone size={14} />{t('inbox.phone')}</dt><dd>{selected.personPhone ?? '—'}</dd></div>
            <div><dt><Building2 size={14} />{t('inbox.company')}</dt><dd>{selected.accountName ?? '—'}</dd></div>
          </dl></section>
          {selected.conversationType !== 'group' && <Button type="button" onClick={openContactDetailsEdit}><Pencil size={15} aria-hidden="true" />{t('inbox.contactNameEdit.action')}</Button>}
          {selected.conversationType === 'direct' && selected.channelProvider === 'evolution' && (canManageSelected || selected.automationMode === 'assistant') && <Button type="button" disabled={whatsappBlockSaving} onClick={() => setWhatsappBlockDialogOpen(true)}><Ban size={15} aria-hidden="true" />{t(selected.whatsappBlocked ? 'inbox.whatsappUnblockAction' : 'inbox.whatsappBlockAction')}</Button>}
          <Button type="button" title={selected.providerArchived ? t('inbox.unarchiveHint') : t('inbox.archiveHint')} disabled={conversationActionSaving} onClick={() => void toggleArchived()}>{selected.providerArchived ? <><Archive size={15} aria-hidden="true" />{t('inbox.unarchiveAction')}</> : <><Archive size={15} aria-hidden="true" />{t('inbox.archiveAction')}</>}</Button>
          <Button type="button" title={selected.providerPinned ? t('inbox.unpinHint') : t('inbox.pinHint')} disabled={conversationActionSaving} onClick={() => void togglePinned()}>{selected.providerPinned ? <><PinOff size={15} aria-hidden="true" />{t('inbox.unpinAction')}</> : <><Pin size={15} aria-hidden="true" />{t('inbox.pinAction')}</>}</Button>
          <Button type="button" title={selected.isMuted ? t('inbox.unmuteHint') : t('inbox.muteHint')} disabled={conversationActionSaving} onClick={() => void toggleMuted()}>{selected.isMuted ? <><Bell size={15} aria-hidden="true" />{t('inbox.unmuteAction')}</> : <><BellOff size={15} aria-hidden="true" />{t('inbox.muteAction')}</>}</Button>
          {selected && <Button type="button" onClick={openContactReconciliation}><UserRoundCheck size={15} aria-hidden="true" />{t('inbox.contactReconciliation.action')}</Button>}
          {selected.conversationType === 'direct' && (canManageSelected || selected.automationMode === 'assistant') && <Button type="button" onClick={openFollowUp}><CalendarClock size={15} aria-hidden="true" />{t('inbox.followUp.action')}</Button>}
          <section className="inbox-contact-section"><h4>{t('inbox.leadContext')}</h4><dl>
            <div><dt>{t('inbox.leadStatus')}</dt><dd>{selected.lead ? t(`leadStatuses.${selected.lead.status}`, { defaultValue: selected.lead.status }) : <span className='inbox-commercial-link-status'>{t('inbox.noLead')}</span>}</dd></div>
            <div><dt>{t('inbox.leadSource')}</dt><dd>{selected.lead ? t(`leads.sources.${selected.lead.source}`, { defaultValue: selected.lead.source }) : '—'}</dd></div>
            <div><dt><CalendarClock size={14} />{t('inbox.nextAction')}</dt><dd>{selected.lead?.nextActionAt ? formatDate(selected.lead.nextActionAt) : <span className='inbox-commercial-link-status is-missing-action'>{t('inbox.noScheduledNextAction')}</span>}</dd></div>
            <div><dt>{t('inbox.owner')}</dt><dd>{selected.ownerName ?? t('inbox.unassigned')}</dd></div>
            <div><dt>{t('inbox.channel')}</dt><dd>{selected.channelName ?? selected.provider}</dd></div>
            <div><dt>{t('inbox.statusLabel')}</dt><dd>{t(`inbox.status.${selected.status}`)}</dd></div>
          </dl></section>
          {selected.conversationType === 'direct' && selected.accountName && <section className="inbox-qual-checklist">
            <Button type="button" className="inbox-qual-toggle" aria-expanded={qualPanelOpen} onClick={() => setQualPanelOpen((open) => !open)}><ChevronDown size={14} aria-hidden="true" />{t('inbox.inboxQualification.toggle', { count: qualFacts?.length ?? 0 })}</Button>
            {qualPanelOpen && <div className="inbox-qual-content">{qualLoading ? <p className="inbox-qual-status">{t('common.loading')}</p> : !qualLeadId ? <p className="inbox-qual-status">{t('inbox.inboxQualification.leadNotLinked')}</p> : qualFacts && qualFacts.length === 0 && !qualAddOpen ? <p className="inbox-qual-status">{t('leadQualification.empty')}</p> : <ul className="inbox-qual-list">{qualFacts?.map((fact) => <li key={fact.id} className={`inbox-qual-fact inbox-qual-fact--${fact.state}`}><span className="inbox-qual-state-icon" aria-label={t(`leadQualification.states.${fact.state}`)}>{fact.state === 'confirmed' ? '✓' : fact.state === 'unknown' ? '?' : '~'}</span><span className="inbox-qual-fact-body"><strong>{t(`leadQualification.keys.${fact.factKey}`, { defaultValue: fact.factKey })}</strong>{fact.value && <span>{fact.value}</span>}</span></li>)}</ul>}
              {qualLeadId && canManageSelected && (qualAddOpen
                ? <form className="inbox-qual-add-form" onSubmit={(e) => void addInlineQualFact(e)}>
                    <SelectField value={qualAddFactKey} onChange={(e) => setQualAddFactKey(e.target.value)}>{LEAD_QUALIFICATION_FACT_KEYS.map((key) => <option key={key} value={key}>{t(`leadQualification.keys.${key}`)}</option>)}</SelectField>
                    <TextField value={qualAddValue} onChange={(e) => setQualAddValue(e.target.value)} placeholder={t('leadQualification.value')} maxLength={2000} required />
                    <TextField value={qualAddEvidence} onChange={(e) => setQualAddEvidence(e.target.value)} placeholder={t('leadQualification.evidence')} maxLength={2000} required />
                    {qualAddError && <p className="inbox-qual-error" role="alert">{qualAddError}</p>}
                    <div className="inbox-qual-add-actions"><Button type="submit" disabled={qualAddSaving}>{qualAddSaving ? t('common.saving') : t('leadQualification.save')}</Button><Button type="button" onClick={() => { setQualAddOpen(false); setQualAddError('') }}>{t('common.cancel')}</Button></div>
                  </form>
                : <Button type="button" className="inbox-qual-add-trigger" onClick={() => setQualAddOpen(true)}><CirclePlus size={13} aria-hidden="true" />{t('inbox.inboxQualification.addFact')}</Button>)}
            </div>}
          </section>}
          {selected.assistantQualification && <section className="inbox-qualification" aria-label={t('assistantQualification.title')}><header><ClipboardList size={17} /><strong>{t('assistantQualification.title')}</strong><span>{t(`assistantQualification.intents.${selected.assistantQualification.intent}`)}</span></header><p>{selected.assistantQualification.summary}</p><div className="inbox-qualification-columns"><div><strong>{t('assistantQualification.confirmed')}</strong>{selected.assistantQualification.confirmedFacts.length ? <ul>{selected.assistantQualification.confirmedFacts.map((fact, index) => <li key={`${index}-${fact}`}>{fact}</li>)}</ul> : <p>{t('assistantQualification.none')}</p>}</div><div><strong>{t('assistantQualification.unknowns')}</strong>{selected.assistantQualification.unknowns.length ? <ul>{selected.assistantQualification.unknowns.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ul> : <p>{t('assistantQualification.none')}</p>}</div></div><div className="inbox-qualification-next"><strong>{t('assistantQualification.nextStep')}</strong><p>{selected.assistantQualification.nextStep}</p></div><small>{t('assistantQualification.updated', { date: new Date(selected.assistantQualification.updatedAt).toLocaleString(i18n.language) })}</small></section>}
          <div className="inbox-tag-manager"><strong>{t('inboxComposer.tagsLabel')}</strong><div className="inbox-tag-list">{selected.tags.map((tag) => <span key={tag.id} className={`inbox-tag-origin-${tag.origin} inbox-tag-sync-${tag.providerSyncState}`} title={tag.origin === 'local' ? t('inboxComposer.tagLocal') : tag.providerSyncState === 'provider_accepted' ? t('inboxComposer.tagProviderAccepted') : tag.providerSyncState === 'failed' ? t('inboxComposer.tagSyncFailed') : t('inboxComposer.tagWhatsapp')} style={{ '--tag-color': tag.color } as React.CSSProperties}>{tag.name}{canEditTags && <IconButton label={t('inboxComposer.removeTag', { name: tag.name })} disabled={tagBusy} onClick={() => void removeTag(tag.id)}><X size={12} aria-hidden="true" /></IconButton>}</span>)}</div>{canEditTags && <div className="inbox-tag-create"><TextField value={tagDraft} onChange={(event) => setTagDraft(event.target.value)} maxLength={32} placeholder={t('inboxComposer.tagPlaceholder')} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void addTag() } }} /><label className="inbox-tag-color"><span>{t('inboxComposer.tagColor')}</span><input type="color" value={tagColor} onChange={(event) => setTagColor(event.target.value)} aria-label={t('inboxComposer.tagColor')} /></label><Button type="button" disabled={tagBusy || tagDraft.trim().length < 2} onClick={() => void addTag()}>{tagBusy ? t('common.saving') : t('inboxComposer.addTag')}</Button></div>}</div>
        </>}
      </aside>
      <section ref={conversationThreadRef} className="inbox-thread" aria-label={t('inbox.thread')} tabIndex={-1}>
        {!selected ? <WorkspaceState kind={loading ? 'loading' : 'empty'} message={loading ? t('common.loading') : t('inbox.selectConversation')} detail={t('inbox.readOnly')} /> : <>
          <header className="inbox-thread-heading"><div><Button type="button" className="inbox-mobile-queue-nav" onClick={() => { setMobilePane('queue'); window.requestAnimationFrame(() => conversationQueueRef.current?.focus()) }}><ArrowLeft size={15} />{t('inbox.conversationList')}</Button><strong>{selected.conversationType === 'group' ? groupConversationName : selected.personName ?? selected.accountName ?? t('inbox.unknownContact')}</strong><span>{selected.conversationType === 'group' ? t('inbox.groupConversation') : selected.personPhone ?? selected.channelName ?? selected.provider}</span><small>{t('inbox.owner')}: {selected.ownerName ?? t('inbox.unassigned')}</small><span className={`inbox-mode-indicator inbox-mode-indicator--${selected.automationMode}`} role="status">{selected.automationMode === 'human' ? <UserRound size={14} aria-hidden="true" /> : <Bot size={14} aria-hidden="true" />}{t(`inbox.modes.${selected.automationMode}`)}</span>{selected.awaitingHumanReplySince && <small className={`inbox-waiting-indicator ${selected.replyAssessmentPending ? 'inbox-assessment-pending' : ''}`}><Clock3 size={13} aria-hidden="true" />{selected.replyAssessmentPending ? t('inbox.replyAssessmentPending') : selected.replyAssessmentDelayed ? t('inbox.replyAssessmentDelayed', { status: awaitingReplyLabel(selected.awaitingHumanReplySince, selected.channelId) }) : awaitingReplyLabel(selected.awaitingHumanReplySince, selected.channelId)}</small>}{selected.replyAssessmentUncertain && <small className="inbox-waiting-indicator inbox-assessment-uncertain"><Clock3 size={13} aria-hidden="true" />{t('inbox.replyAssessmentUncertain')}</small>}{presenceState === 'composing' && <small role="status" aria-label={t("inbox.presenceTyping")}><span className="inbox-typing-dots" aria-hidden="true"><i /><i /><i /></span></small>}{presenceState === 'recording' && <small>{t("inbox.presenceRecording")}</small>}</div><div className="inbox-control-actions">
          <Button type="button" variant="quiet" className="inbox-context-toggle inbox-lead-details-action" aria-controls="inbox-contact-context" aria-expanded={contactContextOpen} onClick={() => setContactContextOpen((open) => !open)}><UserRound size={15} />{t('inbox.leadDetails')}</Button>
            {(!selected.ownerUserId || selected.ownerUserId === currentUserId || isPlatformOrganizationContext || isOrgAdmin) && assignees.length > 0 && <><label className="inbox-assignee-select"><span>{t('inbox.assignTo')}</span><SelectField value={assigneeTarget} onChange={(event) => setAssigneeTarget(event.target.value)} disabled={controlling}><option value="" disabled>{t('inbox.selectAssignee')}</option>{assignees.map((assignee) => <option key={assignee.id} value={assignee.id}>{assignee.name}</option>)}</SelectField></label><Button type="button" disabled={controlling || !assigneeTarget} onClick={() => void controlConversation('assign')}><UserRoundCheck size={15} aria-hidden="true" />{t('inbox.assign')}</Button></>}
            {!selected.ownerUserId && <Button type="button" variant="primary" disabled={controlling} onClick={() => void controlConversation('claim')}><UserRoundPlus size={15} aria-hidden="true" />{controlling ? t('inbox.claiming') : t('inbox.claim')}</Button>}
            {canManageSelected && selected.automationMode !== 'assistant' && (selected.ownerUserId === currentUserId || isPlatformOrganizationContext) && <Button type="button" className="inbox-release-action" disabled={controlling} onClick={() => setPendingConversationControl('release')}><Sparkles size={15} aria-hidden="true" />{t('inbox.release')}</Button>}
            {canManageSelected && selected.replyAssessmentCanRestore && <IconButton className="inbox-icon-action" label={t('inbox.replyAssessmentRestore')} disabled={controlling} onClick={() => void controlConversation('restoreReplyAssessment')}><Clock3 size={16} aria-hidden="true" /></IconButton>}{canManageSelected && selected.status !== 'resolved' && <IconButton className="inbox-icon-action inbox-icon-action-resolve" label={t('inbox.resolve')} disabled={controlling} onClick={() => setPendingConversationControl('resolve')}><CheckCheck size={16} aria-hidden="true" /></IconButton>}
            {canManageSelected && selected.status === 'resolved' && <IconButton className="inbox-icon-action" label={t('inbox.reopen')} disabled={controlling} onClick={() => void controlConversation('reopen')}><RefreshCw size={16} aria-hidden="true" /></IconButton>}
            <span className="tag">{t(`inbox.status.${selected.status}`)}</span>{controlError && <p className="inbox-control-error" role="alert">{controlError}</p>}</div></header>
          <form className="inbox-message-search" onSubmit={(event) => { event.preventDefault(); setMessageSearch(messageSearchDraft.trim()) }}><label htmlFor="inbox-message-search">{t('inboxSearch.label')}</label><span className="inbox-search-input-wrap"><TextField id="inbox-message-search" value={messageSearchDraft} onChange={(event) => setMessageSearchDraft(event.target.value)} maxLength={200} placeholder={t('inboxSearch.placeholder')} />{messageSearchDraft && <button type="button" className="inbox-search-clear" aria-label={t('inbox.clearSearch')} onClick={() => { setMessageSearchDraft(''); setMessageSearch('') }}><X size={15} aria-hidden="true" /></button>}</span><Button type="submit" disabled={messagesLoading}>{t('inboxSearch.search')}</Button>{messageSearch && <Button type="button" onClick={() => { setMessageSearchDraft(''); setMessageSearch('') }}>{t('inboxSearch.clear')}</Button>}</form>
          <div className="inbox-messages-container">{selectionMode && <div className="inbox-selection-toolbar" role="toolbar" aria-label={t('inbox.selectionMode')}><strong>{t('inbox.selectedCount', { count: selectedMessageIds.length })}</strong><Button type="button" disabled={!messages.some((message) => selectedMessageIds.includes(message.id) && Boolean(message.bodyText || message.transcriptText))} onClick={() => void copySelectedMessages()}><Copy size={14} />{t('inbox.copySelected')}</Button><Button type="button" disabled={!selectedMessageIds.length || bulkDeletingMessages} onClick={() => setPendingHideAction({ kind: "selected" })}><X size={14} />{t('inbox.deleteSelected')}</Button><Button type="button" onClick={() => { setSelectionMode(false); setSelectedMessageIds([]) }}>{t('inbox.cancelSelection')}</Button></div>}<div ref={messagesContainerRef} className="inbox-messages" onScroll={handleMessagesScroll} role="log" aria-label={t('inbox.thread')} aria-relevant="additions text" aria-atomic="false">
            {messagesLoading ? [{w:180,d:'inbound'},{w:150,d:'outbound'},{w:220,d:'inbound'},{w:165,d:'outbound'},{w:160,d:'inbound'},{w:195,d:'outbound'}].map(({w,d},i) => <div key={i} className={`inbox-message ${d} inbox-message--skeleton`} aria-hidden="true"><span className="skeleton inbox-skeleton-bubble" style={{width:w}} /></div>) : messagesLoadError && messages.length === 0 ? <div className="inbox-message-state"><WorkspaceState kind="error" compact message={t('inbox.messagesFailed')}><Button type="button" onClick={() => refreshMessagesRef.current()}>{t('platform.retry')}</Button></WorkspaceState></div> : <>{messagesLoadError && <WorkspaceState kind="error" compact message={t('inbox.messagesFailed')} detail={t('table.resultsRetained')}><Button type="button" onClick={() => refreshMessagesRef.current()}>{t('platform.retry')}</Button></WorkspaceState>}{messages.length === 0 ? <div className="inbox-message-state"><WorkspaceState kind="empty" compact message={messageSearch ? t('inboxSearch.empty') : t('inbox.noMessagesYet')} detail={messageSearch ? undefined : t('inbox.emptyMessagesHint')} /></div> : <>{olderMessagesAvailable && <div className="inbox-load-older"><Button type="button" disabled={olderMessagesLoading} onClick={async () => { const beforeHeight = messagesContainerRef.current?.scrollHeight ?? 0; setOlderMessagesLoading(true); try { const older = await api.inbox.messages(selected.id, { limit: 100, offset: olderMessagesOffset, search: messageSearch }); setMessages((current) => [...new Map([...older, ...current].map((message) => [message.id, message])).values()].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.id.localeCompare(b.id))); setOlderMessagesAvailable(older.length === 100); setOlderMessagesOffset((current) => current + older.length); requestAnimationFrame(() => { const node = messagesContainerRef.current; if (node) node.scrollTop += node.scrollHeight - beforeHeight }) } catch { setMessagesLoadError(true) } finally { setOlderMessagesLoading(false) } }}>{olderMessagesLoading ? t('inbox.loadingOlderMessages') : t('inbox.loadOlderMessages')}</Button></div>}{visibleMessages.map((message, index) => <InboxMessage key={message.id} message={message} prev={visibleMessages[index - 1]} next={visibleMessages[index + 1]} reactions={messageReactions.byMessageId.get(message.id)} conversationType={selected.conversationType} firstUnreadMessageId={selected.firstUnreadMessageId ?? null} canSend={canSend} canDeleteForEveryone={selected.channelProvider === 'evolution'} canEditMessage={selected.channelProvider === 'evolution'} selectionMode={selectionMode} isSelected={selectedMessageIds.includes(message.id)} retryingAttachmentId={retryingAttachmentId} attachmentRetryFailedId={attachmentRetryFailedId} retryingMessageId={retryingMessageId} reactionBusyMessageId={reactionBusyMessageId} isCopied={copiedMessageId === message.id} loadAttachment={loadAttachment} onOpenAttachment={openAttachment} onRetryAttachment={retryAttachment} onRetryMessage={retryMessage} onToggleSelection={toggleMessageSelection} onReact={stableSendReaction} onReply={stableOnReply} onForward={stableOnForward} onEdit={stableOnEdit} onCopy={copyMessage} onInfo={stableOnInfo} onStartSelection={stableOnStartSelection} onHide={stableOnHide} onDeleteForEveryone={stableOnDeleteForEveryone} onMenuDownload={downloadAttachment} />)}{presenceState === 'composing' && <div className="inbox-typing-indicator" role="status" aria-label={t('inbox.presenceTyping')}><span className="inbox-typing-dots inbox-typing-dots--lg" aria-hidden="true"><i /><i /><i /></span></div>}</>}</>}
          </div>{showScrollButton && <button type="button" className="inbox-scroll-to-bottom" aria-label={t('inbox.scrollToBottom')} onClick={() => { const c = messagesContainerRef.current; if (c) c.scrollTop = c.scrollHeight; setShowScrollButton(false); setScrollAwayCount(0) }}><ChevronDown size={17} aria-hidden="true" />{scrollAwayCount > 0 && <span className="inbox-scroll-to-bottom-badge">{scrollAwayCount}</span>}</button>}</div>
          <form className="inbox-composer" onSubmit={sendMessage}>
            <div className="inbox-composer-header"><div className="inbox-composer-modes" role="group" aria-label={t('inboxComposer.composerMode')}><Button type="button" className={composerMode === INBOX_COMPOSER_MODE.reply ? 'active reply-active' : ''} aria-pressed={composerMode === INBOX_COMPOSER_MODE.reply} onClick={() => { setComposerMode(INBOX_COMPOSER_MODE.reply); setMessageSendError(''); messageDraftRef.current?.focus() }} disabled={sendingMessage || Boolean(editingMessage)}><MessageSquareText size={15} aria-hidden="true" />{t('inboxComposer.replyMode')}</Button><Button type="button" className={composerMode === INBOX_COMPOSER_MODE.note ? 'active note-active' : ''} aria-pressed={composerMode === INBOX_COMPOSER_MODE.note} onClick={() => { setComposerMode(INBOX_COMPOSER_MODE.note); setMessageSendError(''); messageDraftRef.current?.focus() }} disabled={sendingMessage || Boolean(mediaDraft) || contactMode || Boolean(editingMessage)}><ClipboardList size={15} aria-hidden="true" />{t('inboxComposer.noteMode')}</Button></div><span className={`inbox-composer-visibility ${composerMode === INBOX_COMPOSER_MODE.note ? 'is-private' : ''}`}>{t(composerMode === INBOX_COMPOSER_MODE.note ? 'inboxComposer.noteVisibility' : 'inboxComposer.replyVisibility')}</span></div>
            {composerMode === INBOX_COMPOSER_MODE.reply && !canSend && <p className="inbox-composer-notice" role="status">{t('inbox.replyUnavailable')}</p>}
            {composerMode === INBOX_COMPOSER_MODE.note && !canAddNote && <p className="inbox-composer-notice is-private" role="status">{t('inboxComposer.noteUnavailable')}</p>}
            {replyTarget && composerMode === INBOX_COMPOSER_MODE.reply && <div className="inbox-reply-target"><span><strong>{t('inbox.replyingTo')}</strong>{replyTarget.bodyText != null ? (replyTarget.bodyText.length > 100 ? replyTarget.bodyText.slice(0, 100) + '…' : replyTarget.bodyText) : t('inbox.nonTextMessage')}</span><IconButton label={t('inbox.cancelReply')} onClick={() => setReplyTarget(null)}><X size={14} /></IconButton></div>}
            {editingMessage && composerMode === INBOX_COMPOSER_MODE.reply && <div className="inbox-reply-target"><span><strong>{t('inbox.editingMessage')}</strong>{editingMessage.bodyText != null ? (editingMessage.bodyText.length > 100 ? editingMessage.bodyText.slice(0, 100) + '…' : editingMessage.bodyText) : ''}</span><IconButton label={t('inbox.cancelEdit')} onClick={() => { setEditingMessage(null); setMessageDraft(preEditDraftRef.current); messageDraftLiveRef.current = preEditDraftRef.current }}><X size={14} /></IconButton></div>}
            <TextareaField ref={messageDraftRef} value={messageDraft} onBlur={() => stopTypingPresence()} onChange={(event) => { const draft = event.target.value; messageDraftLiveRef.current = draft; if (selectedId) { if (draft) draftsByConversationRef.current.set(selectedId, draft); else draftsByConversationRef.current.delete(selectedId) } setMessageDraft(draft); updateTypingPresence(draft); setMessageSendError(mediaDraft?.type.startsWith(INBOX_AUDIO_MIME_PREFIX) && draft.trim() ? t('inboxComposer.audioCaptionUnsupported') : '') }} onKeyDown={(event) => { if (event.key === '/' && !messageDraft.trim() && composerMode === INBOX_COMPOSER_MODE.reply && !quickRepliesOpen && canSend && !contactMode && !sendingMessage) { event.preventDefault(); quickRepliesKeyboardOpenRef.current = true; setQuickRepliesOpen(true); return } if (event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return; event.preventDefault(); event.currentTarget.form?.requestSubmit() }} maxLength={4096} placeholder={t(composerMode === INBOX_COMPOSER_MODE.note ? 'inboxComposer.notePlaceholder' : 'inbox.replyPlaceholder')} disabled={(composerMode === INBOX_COMPOSER_MODE.reply ? !canSend : !canAddNote) || sendingMessage || contactMode} aria-label={t(composerMode === INBOX_COMPOSER_MODE.note ? 'inboxComposer.notePlaceholder' : 'inbox.replyPlaceholder')} />
            {composerMode === INBOX_COMPOSER_MODE.reply && <div className="inbox-composer-tools" role="toolbar" aria-label={t('inboxComposer.replyTools')}><details ref={composerEmojiPickerRef} className="inbox-composer-emoji-picker" onKeyDown={(event) => { if (event.key === 'Escape') { composerEmojiPickerRef.current && (composerEmojiPickerRef.current.open = false); event.preventDefault(); event.stopPropagation() } }}><summary aria-label={t('inboxComposer.insertEmoji')}><Smile size={17} aria-hidden="true" /></summary><InboxEmojiPicker onEmojiSelect={insertComposerEmoji} /></details>{composerMode === INBOX_COMPOSER_MODE.reply && <div className="inbox-quick-replies" ref={quickRepliesContainerRef}><Button type="button" className="inbox-quick-reply-trigger" aria-haspopup="true" id="inbox-quick-replies-trigger" aria-expanded={quickRepliesOpen} aria-controls="inbox-quick-reply-options" disabled={!canSend || sendingMessage || contactMode || Boolean(editingMessage)} onClick={() => setQuickRepliesOpen((open) => !open)}><Reply size={14} aria-hidden="true" />{t('inboxComposer.quickReplies')}</Button>{quickRepliesOpen && <div id="inbox-quick-reply-options" className="inbox-quick-reply-options" role="group" aria-label={t('inboxComposer.quickReplies')} onKeyDown={(event) => { if (event.key === 'Escape') { setQuickRepliesOpen(false); document.getElementById('inbox-quick-replies-trigger')?.focus() } }}>{replySnippetsLoading ? <span className="inbox-quick-reply-status">{t('inboxComposer.quickSnippetLoading')}</span> : replySnippetsFailed ? <span className="inbox-quick-reply-status" role="alert">{t('inboxComposer.quickSnippetLoadFailed')}<Button type="button" onClick={() => setReplySnippetsRetry((current) => current + 1)}>{t('inboxComposer.quickSnippetRetry')}</Button></span> : replySnippets.length ? replySnippets.map((snippet) => <Button type="button" key={snippet.id} title={resolveSnippetVars(snippet.bodyText)} onClick={() => insertQuickReply(snippet.bodyText)}><span>{snippet.title}</span><small>{t(`inboxComposer.quickSnippetCategories.${snippet.category}`)}</small></Button>) : <span className="inbox-quick-reply-status">{t('inboxComposer.quickSnippetEmpty')}</span>}{replySnippetsCanManage && <Button type="button" className="inbox-quick-reply-manage" onClick={() => { setReplySnippetManagerOpen(true); setQuickRepliesOpen(false); setReplySnippetError('') }}><Pencil size={14} aria-hidden="true" />{t('inboxComposer.quickSnippetManage')}</Button>}</div>}</div>}<input ref={attachmentInputRef} type="file" accept={INBOX_ATTACHMENT_ACCEPT} hidden onChange={selectMedia} /><Button type="button" className="inbox-media-action" disabled={!canSend || sendingMessage || draftingReply || contactMode || Boolean(mediaDraft) || Boolean(editingMessage) || noUnansweredLeadMessage} title={noUnansweredLeadMessage ? t('inboxComposer.aiDraftWaitingReply') : undefined} onClick={() => void draftReplyWithAssistant()}>{draftingReply ? <Loader2 size={15} className="inbox-spin" aria-hidden="true" /> : <Sparkles size={15} aria-hidden="true" />}{draftingReply ? t('inboxComposer.aiDrafting') : t('inboxComposer.aiDraft')}</Button><Button type="button" className="inbox-media-action" disabled={!canSend || assistantConsultLoading || contactMode || Boolean(editingMessage)} onClick={() => { setAssistantConsultMode(ASSISTANT_CONVERSATION_ASSIST_MODE.summary); setAssistantQuestion(''); setAssistantQuestionValidationAttempted(false); setAssistantConsultResult(null); setAssistantConsultError(''); setAssistantConsultOpen(true) }}><MessageSquareText size={15} />{t('inboxComposer.aiConsult')}</Button><IconButton className="inbox-media-action" disabled={!canSend || sendingMessage || draftingReply || contactMode || Boolean(mediaDraft) || Boolean(editingMessage)} onClick={() => attachmentInputRef.current?.click()} label={t('inboxComposer.attachFile')}><Paperclip size={17} aria-hidden="true" /></IconButton><IconButton className={`inbox-media-action${audioRecording ? ' is-recording' : ''}`} disabled={!canSend || sendingMessage || draftingReply || contactMode || Boolean(mediaDraft) || Boolean(editingMessage)} onClick={() => audioRecording ? stopAudioRecording() : void startAudioRecording()} aria-pressed={audioRecording} label={t(audioRecording ? 'inboxComposer.stopAudioRecording' : 'inboxComposer.sendAudio')}>{audioRecording ? <Square size={16} aria-hidden="true" /> : <Mic size={17} aria-hidden="true" />}</IconButton><Button type="button" className="inbox-media-action" disabled={!canSend || sendingMessage || draftingReply || Boolean(mediaDraft) || Boolean(editingMessage)} onClick={() => { setContactMode((active) => !active); setContactDraft({ fullName: '', phoneNumber: '', organization: '', email: '', url: '' }); setMessageDraft(''); setMessageSendError('') }}><UserRound size={15} />{t(contactMode ? 'inboxComposer.cancelContact' : 'inboxComposer.attachContact')}</Button><input ref={stickerInputRef} type="file" accept="image/webp" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void sendStickerMessage(file); event.currentTarget.value = '' }} /><IconButton className="inbox-media-action" disabled={!canSend || sendingMessage || draftingReply || contactMode || Boolean(mediaDraft) || Boolean(editingMessage)} onClick={() => stickerInputRef.current?.click()} label={t('inboxComposer.attachSticker')}><Sticker size={17} aria-hidden="true" /></IconButton><IconButton className="inbox-media-action" disabled={!canSend || sendingMessage || draftingReply || contactMode || Boolean(mediaDraft) || Boolean(editingMessage)} onClick={() => { setLocationModalOpen(true); setLocationError('') }} label={t('inboxComposer.insertLocation')}><MapPin size={17} aria-hidden="true" /></IconButton>{selected?.channelProvider === 'evolution' && <IconButton className="inbox-media-action" disabled={!canSend || sendingMessage || draftingReply || contactMode || Boolean(mediaDraft) || Boolean(editingMessage)} onClick={() => { setPollModalOpen(true); setPollSendError('') }} label={t('inboxComposer.createPoll')}><BarChart2 size={17} aria-hidden="true" /></IconButton>}{selected?.channelProvider === 'evolution' && <IconButton className="inbox-media-action" disabled={!canSend || sendingMessage || draftingReply || contactMode || Boolean(mediaDraft) || Boolean(editingMessage)} onClick={() => { setInteractiveModalOpen(true); setInteractiveSendError('') }} label={t('inboxComposer.createInteractive')}><LayoutList size={17} aria-hidden="true" /></IconButton>}{mediaDraft && <span className="inbox-media-selection"><span>{mediaDraft.type.startsWith(INBOX_AUDIO_MIME_PREFIX) ? <Mic size={14} /> : <Paperclip size={14} />}{mediaDraft.name}</span><small>{(mediaDraft.size / 1024 / 1024).toFixed(1)} MiB</small><IconButton label={t('inboxComposer.removeAttachment')} disabled={sendingMessage} onClick={() => { setMediaDraft(null); setMessageSendError('') }}><X size={15} /></IconButton></span>}</div>}
            {audioRecording && <div className="inbox-audio-recording" role="status" aria-label={t('inboxComposer.audioRecordingInProgress')}><span className="inbox-audio-recording-live"><i aria-hidden="true" />{t('inboxComposer.audioRecordingInProgress')}</span><div className="inbox-audio-waveform" aria-hidden="true">{audioRecordingWaveform.map((height, index) => <span key={index} style={{ height: `${height}%` }} />)}</div><time>{formatAudioTime(audioRecordingDuration)}</time></div>}
            {mediaDraft?.type.startsWith(INBOX_AUDIO_MIME_PREFIX) && <div className="inbox-audio-preview"><span>{t("inbox.audioPreview")}</span><InboxAudioPlayer file={mediaDraft} label={mediaDraft.name} compact /></div>}
            {contactMode && <div className="inbox-contact-draft"><label>{t('inboxComposer.contactName')}<TextField required maxLength={160} value={contactDraft.fullName} onChange={(event) => setContactDraft((current) => ({ ...current, fullName: event.target.value }))} /></label><label>{t('inboxComposer.contactPhone')}<PhoneField required value={contactDraft.phoneNumber} onValueChange={(value) => setContactDraft((current) => ({ ...current, phoneNumber: value }))} placeholder="+55 11 99999-0000" requireInternational /></label><label>{t('inboxComposer.contactOrganization')}<TextField maxLength={160} value={contactDraft.organization} onChange={(event) => setContactDraft((current) => ({ ...current, organization: event.target.value }))} /></label><label>{t('inboxComposer.contactEmail')}<TextField type="email" maxLength={254} value={contactDraft.email} onChange={(event) => setContactDraft((current) => ({ ...current, email: event.target.value }))} /></label><label>{t('inboxComposer.contactUrl')}<TextField type="url" maxLength={2048} value={contactDraft.url} onChange={(event) => setContactDraft((current) => ({ ...current, url: event.target.value }))} placeholder="https://" /></label></div>}
            {messageSendError && <div className="inbox-send-error" role="status"><p>{messageSendError}</p>{unknownDeliveryPending && <Button type="button" disabled={sendingMessage} onClick={() => { setMessageKey(crypto.randomUUID()); setUnknownDeliveryPending(false); setMessageSendError('') }}>{t('inboxRetry.prepareResend')}</Button>}</div>}
            <div className={`inbox-composer-submit ${composerMode === INBOX_COMPOSER_MODE.note ? 'is-private' : ''}`}><small>{contactMode ? '' : `${messageDraft.length}/4096`}</small><Button type="submit" variant="primary" disabled={editingMessage ? (!canSend || sendingMessage || !messageDraft.trim()) : (composerMode === INBOX_COMPOSER_MODE.reply ? !canSend : !canAddNote) || sendingMessage || unknownDeliveryPending || (!contactMode && !messageDraft.trim() && !mediaDraft) || (contactMode && (!contactDraft.fullName.trim() || !contactDraft.phoneNumber.trim())) || (mediaDraft?.type.startsWith(INBOX_AUDIO_MIME_PREFIX) && Boolean(messageDraft.trim()))}>{sendingMessage ? t('inbox.sending') : editingMessage ? t('inbox.saveEdit') : t(composerMode === INBOX_COMPOSER_MODE.note ? 'inboxComposer.addNote' : 'inbox.send')}{sendingMessage ? <Loader2 size={15} className="inbox-spin" aria-hidden="true" /> : <Send size={15} aria-hidden="true" />}</Button></div>
          </form>
          <Modal open={locationModalOpen} onOpenChange={setLocationModalOpen} title={t('inboxComposer.locationModalTitle')} closeLabel={t('inboxComposer.locationCancel')} className="inbox-location-modal">
            <form className="inbox-location-form" onSubmit={(event) => void sendLocationMessage(event)}>
              <label>{t('inboxComposer.locationLatitude')}<TextField required value={locationDraft.latitude} onChange={(event) => setLocationDraft((d) => ({ ...d, latitude: event.target.value }))} placeholder="-23.5505" /></label>
              <label>{t('inboxComposer.locationLongitude')}<TextField required value={locationDraft.longitude} onChange={(event) => setLocationDraft((d) => ({ ...d, longitude: event.target.value }))} placeholder="-46.6333" /></label>
              <label>{t('inboxComposer.locationName')}<TextField maxLength={160} value={locationDraft.name} onChange={(event) => setLocationDraft((d) => ({ ...d, name: event.target.value }))} /></label>
              <label>{t('inboxComposer.locationAddress')}<TextField maxLength={500} value={locationDraft.address} onChange={(event) => setLocationDraft((d) => ({ ...d, address: event.target.value }))} /></label>
              {navigator.geolocation && <Button type="button" onClick={autodetectLocation}><MapPin size={14} aria-hidden="true" />{t('inboxComposer.locationAutodetect')}</Button>}
              {locationError && <p className="inbox-location-error" role="alert">{locationError}</p>}
              <Button type="submit" variant="primary" disabled={locationSending || !locationDraft.latitude.trim() || !locationDraft.longitude.trim()}>{locationSending ? t('inbox.sending') : t('inboxComposer.locationSend')}{locationSending && <Loader2 size={14} className="inbox-spin" aria-hidden="true" />}</Button>
            </form>
          </Modal>
          <Modal open={pollModalOpen} onOpenChange={(open) => { if (!open) { setPollModalOpen(false); setPollDraft({ title: '', options: ['', ''] }); setPollSendError('') } }} title={t('inboxComposer.pollModalTitle')} closeLabel={t('common.close')} className="inbox-poll-modal">
            <form className="inbox-poll-form" onSubmit={(event) => void sendPollMessage(event)}>
              <label>{t('inboxComposer.pollQuestion')}<TextField required maxLength={255} value={pollDraft.title} onChange={(event) => setPollDraft((d) => ({ ...d, title: event.target.value }))} placeholder={t('inboxComposer.pollQuestionPlaceholder')} /></label>
              {pollDraft.options.map((option, i) => (
                <div key={i} className="inbox-poll-option">
                  <label>{t('inboxComposer.pollOptionLabel', { n: i + 1 })}<TextField required={i < 2} maxLength={100} value={option} onChange={(event) => setPollDraft((d) => { const options = [...d.options]; options[i] = event.target.value; return { ...d, options } })} placeholder={t('inboxComposer.pollOptionPlaceholder')} /></label>
                  {pollDraft.options.length > 2 && <IconButton type="button" label={t('inboxComposer.pollRemoveOption')} onClick={() => setPollDraft((d) => ({ ...d, options: d.options.filter((_, j) => j !== i) }))}><X size={14} /></IconButton>}
                </div>
              ))}
              {pollDraft.options.length < 12 && <Button type="button" onClick={() => setPollDraft((d) => ({ ...d, options: [...d.options, ''] }))}>{t('inboxComposer.pollAddOption')}</Button>}
              {pollSendError && <p className="inbox-poll-error" role="alert">{pollSendError}</p>}
              <Button type="submit" variant="primary" disabled={pollSending || !pollDraft.title.trim() || pollDraft.options.filter((o) => o.trim()).length < 2}>{pollSending ? t('inbox.sending') : t('inboxComposer.pollSend')}{pollSending && <Loader2 size={14} className="inbox-spin" aria-hidden="true" />}</Button>
            </form>
          </Modal>
          <Modal open={interactiveModalOpen} onOpenChange={(open) => { if (!open) { setInteractiveModalOpen(false); setInteractiveDraft({ bodyText: '', footer: '', buttons: ['', ''], buttonText: '', sections: [{ title: '', rows: [{ title: '', description: '' }] }] }); setInteractiveSendError('') } }} title={t('inboxComposer.interactiveModalTitle')} closeLabel={t('common.close')} className="inbox-poll-modal">
            <form className="inbox-poll-form" onSubmit={(event) => void sendInteractiveMessage(event)}>
              <div className="inbox-interactive-kind-toggle" role="group" aria-label={t('inboxComposer.interactiveKindLabel')}>
                <Button type="button" variant={interactiveKind === 'buttons' ? 'primary' : undefined} onClick={() => setInteractiveKind('buttons')}>{t('inboxComposer.interactiveKindButtons')}</Button>
                <Button type="button" variant={interactiveKind === 'list' ? 'primary' : undefined} onClick={() => setInteractiveKind('list')}>{t('inboxComposer.interactiveKindList')}</Button>
              </div>
              <label>{t('inboxComposer.interactiveBodyText')}<TextField required maxLength={1024} value={interactiveDraft.bodyText} onChange={(event) => setInteractiveDraft((d) => ({ ...d, bodyText: event.target.value }))} placeholder={t('inboxComposer.interactiveBodyTextPlaceholder')} /></label>
              {interactiveKind === 'list' && <label>{t('inboxComposer.interactiveButtonText')}<TextField required maxLength={20} value={interactiveDraft.buttonText} onChange={(event) => setInteractiveDraft((d) => ({ ...d, buttonText: event.target.value }))} placeholder={t('inboxComposer.interactiveButtonTextPlaceholder')} /></label>}
              <label>{t('inboxComposer.interactiveFooter')}<TextField maxLength={60} value={interactiveDraft.footer} onChange={(event) => setInteractiveDraft((d) => ({ ...d, footer: event.target.value }))} placeholder={t('inboxComposer.interactiveFooterPlaceholder')} /></label>
              {interactiveKind === 'buttons' && <>
                {interactiveDraft.buttons.map((btn, i) => (
                  <div key={i} className="inbox-poll-option">
                    <label>{t('inboxComposer.interactiveButtonLabel', { n: i + 1 })}<TextField required={i === 0} maxLength={20} value={btn} onChange={(event) => setInteractiveDraft((d) => { const buttons = [...d.buttons]; buttons[i] = event.target.value; return { ...d, buttons } })} placeholder={t('inboxComposer.interactiveButtonPlaceholder')} /></label>
                    {interactiveDraft.buttons.length > 1 && <IconButton type="button" label={t('inboxComposer.interactiveRemoveButton')} onClick={() => setInteractiveDraft((d) => ({ ...d, buttons: d.buttons.filter((_, j) => j !== i) }))}><X size={14} /></IconButton>}
                  </div>
                ))}
                {interactiveDraft.buttons.length < 3 && <Button type="button" onClick={() => setInteractiveDraft((d) => ({ ...d, buttons: [...d.buttons, ''] }))}>{t('inboxComposer.interactiveAddButton')}</Button>}
              </>}
              {interactiveKind === 'list' && <>
                {interactiveDraft.sections.map((section, si) => (
                  <div key={si} className="inbox-interactive-section">
                    <div className="inbox-interactive-section-header">
                      <label>{t('inboxComposer.interactiveSectionTitle', { n: si + 1 })}<TextField maxLength={24} value={section.title} onChange={(event) => setInteractiveDraft((d) => { const sections = d.sections.map((s, idx) => idx === si ? { ...s, title: event.target.value } : s); return { ...d, sections } })} placeholder={t('inboxComposer.interactiveSectionTitlePlaceholder')} /></label>
                      {interactiveDraft.sections.length > 1 && <IconButton type="button" label={t('inboxComposer.interactiveRemoveSection')} onClick={() => setInteractiveDraft((d) => ({ ...d, sections: d.sections.filter((_, idx) => idx !== si) }))}><X size={14} /></IconButton>}
                    </div>
                    {section.rows.map((row, ri) => (
                      <div key={ri} className="inbox-poll-option inbox-interactive-row">
                        <div>
                          <label>{t('inboxComposer.interactiveRowTitle', { n: ri + 1 })}<TextField required={si === 0 && ri === 0} maxLength={24} value={row.title} onChange={(event) => setInteractiveDraft((d) => { const sections = d.sections.map((s, idx) => idx === si ? { ...s, rows: s.rows.map((r, ridx) => ridx === ri ? { ...r, title: event.target.value } : r) } : s); return { ...d, sections } })} placeholder={t('inboxComposer.interactiveRowTitlePlaceholder')} /></label>
                          <label>{t('inboxComposer.interactiveRowDescription', { n: ri + 1 })}<TextField maxLength={72} value={row.description} onChange={(event) => setInteractiveDraft((d) => { const sections = d.sections.map((s, idx) => idx === si ? { ...s, rows: s.rows.map((r, ridx) => ridx === ri ? { ...r, description: event.target.value } : r) } : s); return { ...d, sections } })} placeholder={t('inboxComposer.interactiveRowDescriptionPlaceholder')} /></label>
                        </div>
                        {section.rows.length > 1 && <IconButton type="button" label={t('inboxComposer.interactiveRemoveRow')} onClick={() => setInteractiveDraft((d) => { const sections = d.sections.map((s, idx) => idx === si ? { ...s, rows: s.rows.filter((_, ridx) => ridx !== ri) } : s); return { ...d, sections } })}><X size={14} /></IconButton>}
                      </div>
                    ))}
                    {section.rows.length < 10 && <Button type="button" onClick={() => setInteractiveDraft((d) => { const sections = d.sections.map((s, idx) => idx === si ? { ...s, rows: [...s.rows, { title: '', description: '' }] } : s); return { ...d, sections } })}>{t('inboxComposer.interactiveAddRow')}</Button>}
                  </div>
                ))}
                {interactiveDraft.sections.length < 10 && <Button type="button" onClick={() => setInteractiveDraft((d) => ({ ...d, sections: [...d.sections, { title: '', rows: [{ title: '', description: '' }] }] }))}>{t('inboxComposer.interactiveAddSection')}</Button>}
              </>}
              {interactiveSendError && <p className="inbox-poll-error" role="alert">{interactiveSendError}</p>}
              <Button type="submit" variant="primary" disabled={interactiveSending || !interactiveDraft.bodyText.trim() || (interactiveKind === 'buttons' && interactiveDraft.buttons.filter((b) => b.trim()).length < 1) || (interactiveKind === 'list' && (!interactiveDraft.buttonText.trim() || interactiveDraft.sections.every((s) => s.rows.every((r) => !r.title.trim()))))}>{interactiveSending ? t('inbox.sending') : t('inboxComposer.interactiveSend')}{interactiveSending && <Loader2 size={14} className="inbox-spin" aria-hidden="true" />}</Button>
            </form>
          </Modal>
        </>}
      </section>

      <aside ref={conversationQueueRef} className="inbox-conversations" aria-label={t('inbox.conversationList')} tabIndex={-1}>
        <div className="inbox-conversation-list-heading"><span>{t('inbox.conversationCount', { count: conversationTotal })}</span></div>
        <div className="inbox-conversation-filters"><InboxConversationSearch initialValue={initialSearch.trim()} resetVersion={searchResetVersion} onSearch={setDebouncedSearch} /><Button type="button" className={`inbox-filter-toggle ${activeAdvancedFilterCount > 0 ? 'is-open' : ''}`} aria-expanded={filtersOpen} onClick={() => setFiltersOpen((open) => !open)}><SlidersHorizontal size={16} aria-hidden="true" /><span>{t('inbox.showFilters')}</span>{activeAdvancedFilterCount > 0 && <span className="inbox-filter-count">{activeAdvancedFilterCount}</span>}</Button>
        </div>
        <Modal open={filtersOpen} onOpenChange={setFiltersOpen} title={t('inbox.showFilters')} closeLabel={t('common.close')} className="inbox-filters-modal">
          <div className="inbox-advanced-filters"><label className="inbox-channel-filter">{t('inboxQuickViews.label')}<SelectField aria-label={t('inboxQuickViews.label')} value={quickView} onChange={(event) => { const view = INBOX_QUICK_VIEWS.find((candidate) => candidate === event.target.value); if (view) applyQuickView(view); }}><option value="all">{t('inboxQuickViews.all')}</option>{INBOX_QUICK_VIEWS.filter((view) => view !== 'all').map((view) => <option key={view} value={view} disabled={(view === 'mine' || view === 'awaitingMine') && !currentUserId}>{t(`inboxQuickViews.${view}`)}</option>)}</SelectField></label><label className="inbox-channel-filter">{t('inbox.sortConversations')}<SelectField value={conversationSort} aria-label={t('inbox.sortConversations')} onChange={(event) => { const nextSort = event.target.value; if (nextSort === 'priority' || nextSort === 'newest' || nextSort === 'oldest') setConversationSort(nextSort) }}><option value="priority">{t('inbox.conversationSort.priority')}</option><option value="newest">{t('inbox.conversationSort.newest')}</option><option value="oldest">{t('inbox.conversationSort.oldest')}</option></SelectField></label><label className="inbox-channel-filter">{t('businessLines.title')}<SelectField value={businessLineFilter} onChange={(event) => { const nextLineId = event.target.value; setBusinessLineFilter(nextLineId); setChannelFilter(''); setSearchParams((current) => { const next = new URLSearchParams(current); if (nextLineId) next.set('businessLineId', nextLineId); else next.delete('businessLineId'); return next }) }}><option value="">{t('businessLines.allLines')}</option>{businessLines.map((line) => <option key={line.id} value={line.id}>{line.name}</option>)}</SelectField></label>
            <label className="inbox-channel-filter">{t('inbox.filterStatus')}<SelectField value={statusFilter} onChange={(event) => { setStatusFilter((['open','pending','resolved','snoozed'] as const).find((status) => status === event.target.value) ?? ''); }}><option value="">{t('inbox.allStatuses')}</option>{(['open','pending','resolved','snoozed'] as const).map((status) => <option key={status} value={status}>{t(`inbox.status.${status}`)}</option>)}</SelectField></label>
            <label className="inbox-channel-filter">{t('inbox.filterOwner')}<SelectField value={ownerFilter} onChange={(event) => { setOwnerFilter(event.target.value); }}><option value="">{t('inbox.allOwners')}</option><option value="unassigned">{t('inbox.unassigned')}</option>{assignees.map((assignee) => <option key={assignee.id} value={assignee.id}>{assignee.name}</option>)}</SelectField></label>
            <label className="inbox-channel-filter">{t('channels.inboxFilter')}<SelectField value={channelFilter} onChange={(event) => { setChannelFilter(event.target.value); }} disabled={sendingMessage}><option value="">{t('channels.allInboxChannels')}</option>{channels.filter((channel) => !businessLineFilter || channel.businessLineId === businessLineFilter).map((channel) => <option key={channel.id} value={channel.id}>{channel.displayName} · {channel.phoneNumber}</option>)}</SelectField></label>
            <label className="inbox-channel-filter"><span className="inbox-tag-filter-label"><span style={{ background: tags.find((tag) => tag.id === tagFilter)?.color ?? undefined }} aria-hidden="true" />{t('inboxComposer.tagFilter')}</span><SelectField value={tagFilter} onChange={(event) => { setTagFilter(event.target.value); }} disabled={sendingMessage}><option value="">{t('inboxComposer.allTags')}</option>{tags.map((tag) => <option key={tag.id} value={tag.id}>{tag.name}</option>)}</SelectField></label>
            <label className="inbox-unread-filter"><CheckboxField checked={unreadOnly} onChange={(event) => { setUnreadOnly(event.target.checked); }} />{t('inbox.unreadOnly')}</label>
            <label className="inbox-unread-filter"><CheckboxField checked={archivedOnly} onChange={(event) => { setArchivedOnly(event.target.checked); }} />{t('inbox.archivedOnly')}</label>
            {hasConversationFilters && <Button type="button" className="inbox-clear-all-filters" onClick={() => { clearConversationFilters(); setFiltersOpen(false) }}>{t('inbox.clearConversationFilters')}</Button>}
          </div>
        </Modal>
        <div ref={conversationItemsRef} className="inbox-conversation-items">
        {loading && conversations.length > 0 && <WorkspaceState kind="stale" compact message={t('table.refreshingResults')} detail={t('table.showingPreviousResults')} />}
        {error && conversations.length > 0 && <WorkspaceState kind="error" compact message={error} detail={t('table.resultsRetained')}><Button type="button" onClick={() => void refresh()}>{t('platform.retry')}</Button></WorkspaceState>}
        {loading && conversations.length === 0 ? Array.from({ length: 8 }, (_, i) => <div key={i} className="inbox-conversation inbox-conversation--skeleton" aria-hidden="true"><span className="skeleton inbox-avatar" /><span className="inbox-conversation-copy"><span className="skeleton inbox-skeleton-name" style={{ width: `${[62,72,55,68,78,60,74,65][i]}%` }} /><span className="skeleton inbox-skeleton-line" style={{ width: `${[82,70,88,76,85,73,80,78][i]}%` }} /></span></div>) : conversations.length === 0 ? error ? <WorkspaceState kind="error" compact message={error}><Button type="button" onClick={() => void refresh()}>{t('platform.retry')}</Button></WorkspaceState> : <WorkspaceState kind="empty" compact message={conversationEmptyMessage} detail={hasConversationFilters ? t('inbox.noMatchesHint') : t('inbox.emptyHint')}>{hasConversationFilters && <Button type="button" onClick={clearConversationFilters}>{t('inbox.clearConversationFilters')}</Button>}</WorkspaceState> : conversations.map((conversation) => {
          const label = conversation.conversationType === 'group' ? getGroupConversationName(conversation.displayName, t('inbox.groupConversation')) : conversation.personName ?? conversation.accountName ?? t('inbox.unknownContact')
          const replyStatus = conversation.awaitingHumanReplySince ? conversationReplyStatuses.get(conversation.id) ?? 'waiting' : null
          return <Button key={conversation.id} className={`inbox-conversation ${conversation.id === selectedId ? 'selected' : ''} ${conversation.unread ? 'unread' : ''} ${replyStatus ? `is-awaiting-reply is-response-${replyStatus}` : ''}`} onClick={() => selectConversation(conversation.id)} aria-pressed={conversation.id === selectedId}>
            <InboxConversationAvatar conversationId={conversation.id} label={label} enabled={conversation.provider === 'evolution' && (conversation.conversationType === 'direct' || conversation.conversationType === 'group')} /><span className="inbox-conversation-copy"><span className="inbox-conversation-topline"><strong title={label}>{label}</strong>{conversation.providerPinned && <Pin size={11} className="inbox-conversation-pin" aria-label={t('inbox.providerPinned')} />}{conversation.providerArchived && <Archive size={11} className="inbox-conversation-archived" aria-label={t('inbox.providerArchived')} />}{conversation.isMuted && <BellOff size={11} className="inbox-conversation-muted" aria-label={t('inbox.muted')} />}{conversation.lastMessageAt && <time dateTime={conversation.lastMessageAt}>{formatConversationListTimestamp(conversation.lastMessageAt)}</time>}</span><span className="inbox-conversation-meta"><small>{conversation.conversationType === 'group' ? conversation.lastMessageAuthorName ?? conversation.lastMessageAuthorPhone ?? t('inbox.groupConversation') : conversation.personPhone ?? '—'}</small>{conversation.channelName && <small className="inbox-conversation-channel" title={conversation.channelName}>{conversation.channelName}</small>}</span><span className="inbox-conversation-preview">{conversation.lastMessageDirection === 'outbound' && <span className={`inbox-list-ticks ${conversation.lastMessageDeliveryState === 'read' ? 'is-read' : ''}`} aria-label={t(`inbox.delivery.${conversation.lastMessageDeliveryState ?? 'unknown'}`)}>{conversation.lastMessageDeliveryState === 'requested' ? <Clock3 size={13} /> : conversation.lastMessageDeliveryState === 'delivered' || conversation.lastMessageDeliveryState === 'read' ? <CheckCheck size={14} /> : <Check size={14} />}</span>}<span className="inbox-conversation-preview-text">{conversation.lastMessagePreviewKind === 'encrypted_reaction' ? t('inbox.encryptedReactionPreview') : conversation.lastMessagePreview ?? (conversation.lastMessagePreviewKind === 'non_text' ? t('inbox.mediaPreview') : t('inbox.noMessagesYet'))}</span></span>{conversation.awaitingHumanReplySince && <small className={`inbox-waiting-indicator ${conversation.replyAssessmentPending ? 'inbox-assessment-pending' : ''}`}><Clock3 size={13} aria-hidden="true" />{conversation.replyAssessmentPending ? t('inbox.replyAssessmentPending') : conversation.replyAssessmentDelayed ? t('inbox.replyAssessmentDelayed', { status: awaitingReplyLabel(conversation.awaitingHumanReplySince, conversation.channelId) }) : awaitingReplyLabel(conversation.awaitingHumanReplySince, conversation.channelId)}</small>}{conversation.replyAssessmentUncertain && <small className="inbox-waiting-indicator inbox-assessment-uncertain"><Clock3 size={13} aria-hidden="true" />{t('inbox.replyAssessmentUncertain')}</small>}</span>{conversation.unread && !conversation.isMuted && <span className="inbox-unread-indicator" aria-label={t('inbox.unread')} />}
          </Button>
        })}
        {loadingMoreConversations && Array.from({ length: 2 }, (_, i) => <div key={i} className="inbox-conversation inbox-conversation--skeleton" aria-hidden="true"><span className="skeleton inbox-avatar" /><span className="inbox-conversation-copy"><span className="skeleton inbox-skeleton-name" style={{ width: `${[65, 80][i]}%` }} /><span className="skeleton inbox-skeleton-line" style={{ width: `${[80, 68][i]}%` }} /><span className="skeleton inbox-skeleton-line" style={{ width: '50%' }} /></span></div>)}
        {loadMoreConversationsError && <WorkspaceState kind="error" compact message={t('inbox.loadMoreConversationsFailed')}><Button type="button" onClick={() => void loadMoreConversations(true)}>{t('platform.retry')}</Button></WorkspaceState>}
        {!loading && conversations.length > 0 && <div className="inbox-conversation-load-status" aria-live="polite">{t('inbox.loadedConversationCount', { loaded: conversations.length, total: conversationTotal })}</div>}
        <div ref={loadMoreConversationsRef} className="inbox-conversation-load-sentinel" aria-hidden="true" />
        </div>
      </aside>

    </div>
    <Modal open={reconcileOpen} onOpenChange={setReconcileOpen} title={t('inbox.contactReconciliation.title')} description={t('inbox.contactReconciliation.description')} closeLabel={t('common.close')}>
      <form className="inbox-contact-reconcile-form" onSubmit={saveContactReconciliation}>
        <label>{t('inbox.contactReconciliation.lead')}<TextField value={leadSearch} onChange={(event) => { setLeadSearch(event.target.value); setReconcileLeadId(''); setReconcileLead(null) }} maxLength={120} placeholder={t('inbox.contactReconciliation.search')} /></label>
        {leadSearchLoading && <div className="inbox-contact-reconcile-options inbx-sk-search" aria-hidden="true">{Array.from({ length: 3 }, (_, i) => <span key={i} className="skeleton inbx-sk-option" style={{ width: `${[72, 90, 60][i]}%` }} />)}</div>}
        {leadSearchFailed && <WorkspaceState kind="error" compact message={t('inbox.contactReconciliation.searchFailed')} />}
        {!leadSearchLoading && !leadSearchFailed && leadSearch.trim().length >= 2 && leadOptions.length === 0 && <WorkspaceState kind="empty" compact message={t('inbox.contactReconciliation.noResults')} />}
        {leadOptions.length > 0 && <div className="inbox-contact-reconcile-options" role="group" aria-label={t('inbox.contactReconciliation.results')}>{leadOptions.map((lead) => <Button key={lead.id} type="button" className={reconcileLeadId === lead.id ? 'active' : ''} aria-pressed={reconcileLeadId === lead.id} onClick={() => { setReconcileLeadId(lead.id); setReconcileLead(lead) }}>{lead.accountName} · {lead.contactName ?? t('inbox.unknownContact')}</Button>)}</div>}
        {reconcileLead && <p className="inbox-contact-reconcile-selected"><strong>{t('inbox.contactReconciliation.selectedLead')}:</strong> {reconcileLead.accountName} · {reconcileLead.contactName ?? t('inbox.unknownContact')}</p>}
        <label>{t('inbox.contactReconciliation.name')}<TextField value={confirmedName} onChange={(event) => setConfirmedName(event.target.value)} maxLength={160} /></label>
        <label>{t('inbox.contactReconciliation.phone')}<PhoneField value={confirmedPhone} onValueChange={setConfirmedPhone} placeholder="+55 11 99999-0000" requireInternational /></label>
        {confirmedPhone && reconcilePhoneCheck && <div className="lead-start-conversation-number-check" role="status"><p className={`form-hint${reconcilePhoneCheck.phone === confirmedPhone && reconcilePhoneCheck.status === 'not-whatsapp' ? ' is-warning' : ''}`}>{reconcilePhoneCheck.phone !== confirmedPhone || reconcilePhoneCheck.status === 'checking' ? t('leads.startConversationNumberChecking') : reconcilePhoneCheck.status === 'available' ? t('inbox.contactReconciliation.phoneOnWhatsapp') : reconcilePhoneCheck.status === 'not-whatsapp' ? t('leads.startConversationNumberNoWhatsapp') : t('inbox.contactReconciliation.phoneCheckFailed')}</p>{reconcilePhoneCheck.phone === confirmedPhone && reconcilePhoneCheck.status === 'failed' && <Button type="button" onClick={() => setReconcilePhoneCheckAttempt((n) => n + 1)}>{t('leads.startConversationNumberRetry')}</Button>}</div>}
        <div className="inbox-contact-reconcile-flags"><label><CheckboxField checked={markAsPrimary} onChange={(event) => setMarkAsPrimary(event.target.checked)} />{t('inbox.contactReconciliation.markPrimary')}</label><label><CheckboxField checked={markAsInterested} onChange={(event) => setMarkAsInterested(event.target.checked)} />{t('inbox.contactReconciliation.markInterested')}</label></div>
        {reconcileError && <WorkspaceState kind="error" compact message={reconcileError} />}
        <Button type="submit" disabled={reconciling || !reconcileLeadId || confirmedName.trim().length < 2}>{reconciling ? t('common.saving') : t('inbox.contactReconciliation.save')}</Button>
      </form>
    </Modal>
    <Modal open={contactDetailsEditOpen} onOpenChange={setContactDetailsEditOpen} title={t('inbox.contactNameEdit.title')} description={t('inbox.contactNameEdit.description')} closeLabel={t('common.close')} className="inbox-contact-edit-modal">
      <form className="inbox-contact-reconcile-form" onSubmit={saveContactDetails}>
        <label>{t('inbox.contactNameEdit.name')}<TextField value={contactNameDraft} onChange={(event) => { setContactNameDraft(event.target.value); setContactDetailsError('') }} maxLength={160} minLength={2} required /></label>
        <label>{t('inbox.contactNameEdit.email')}<TextField type="email" value={contactEmailDraft} onChange={(event) => { setContactEmailDraft(event.target.value); setContactDetailsError('') }} maxLength={254} /></label>
        {contactDetailsError && <WorkspaceState kind="error" message={contactDetailsError} />}
        <Button type="submit" disabled={contactDetailsSaving || contactNameDraft.trim().length < 2}>{contactDetailsSaving ? t('common.saving') : t('inbox.contactNameEdit.save')}</Button>
      </form>
    </Modal>
    <Modal open={opportunityOpen} onOpenChange={setOpportunityOpen} title={t('inbox.opportunityCreation.title')} description={t('inbox.opportunityCreation.description')} closeLabel={t('common.close')} className="inbox-opportunity-create-modal">
      <form className="inbox-contact-reconcile-form" onSubmit={(event) => void saveOpportunityFromConversation(event)}>
        <label>{t('inbox.contactReconciliation.lead')}<TextField value={leadSearch} onChange={(event) => { setLeadSearch(event.target.value); setReconcileLeadId(''); setReconcileLead(null) }} maxLength={120} placeholder={t('inbox.contactReconciliation.search')} /></label>
        {leadSearchLoading && <div className="inbox-contact-reconcile-options inbx-sk-search" aria-hidden="true">{Array.from({ length: 3 }, (_, i) => <span key={i} className="skeleton inbx-sk-option" style={{ width: `${[72, 90, 60][i]}%` }} />)}</div>}
        {leadSearchFailed && <WorkspaceState kind="error" compact message={t('inbox.contactReconciliation.searchFailed')} />}
        {!leadSearchLoading && !leadSearchFailed && leadSearch.trim().length >= 2 && leadOptions.length === 0 && <WorkspaceState kind="empty" compact message={t('inbox.contactReconciliation.noResults')} />}
        {leadOptions.length > 0 && <div className="inbox-contact-reconcile-options" role="group" aria-label={t('inbox.contactReconciliation.results')}>{leadOptions.map((lead) => <Button key={lead.id} type="button" className={reconcileLeadId === lead.id ? 'active' : ''} aria-pressed={reconcileLeadId === lead.id} onClick={() => { setReconcileLeadId(lead.id); setReconcileLead(lead); setOpportunityError('') }}>{lead.accountName} · {lead.contactName ?? t('inbox.unknownContact')}</Button>)}</div>}
        {reconcileLead && <p className="inbox-contact-reconcile-selected"><strong>{t('inbox.contactReconciliation.selectedLead')}:</strong> {reconcileLead.accountName} · {reconcileLead.contactName ?? t('inbox.unknownContact')}</p>}
        {!reconcileLeadId && selected?.personName && <p className="inbox-opportunity-no-lead-hint">{t('inbox.opportunityCreation.noLeadHint')}</p>}
        {!reconcileLeadId && selected?.personName && <label>{t('inbox.opportunityCreation.companyOptional')}<TextField value={opportunityCompanyName} onChange={(event) => setOpportunityCompanyName(event.target.value)} maxLength={160} placeholder={t('inbox.opportunityCreation.companyPlaceholder')} /></label>}
        {!reconcileLeadId && !selected?.personName && <p className="inbox-opportunity-no-person-hint">{t('inbox.opportunityCreation.noPersonHint')}</p>}
        <Button type="button" disabled={opportunityGenerating || (!reconcileLeadId && !selected?.personName)} onClick={() => void generateOpportunityContext()}><Sparkles size={15} />{opportunityGenerating ? t('inbox.opportunityCreation.generating') : t('inbox.opportunityCreation.generate')}</Button>
        <FormField label={t('inbox.opportunityCreation.summary')}><TextareaField value={opportunitySummary} onChange={(event) => { setOpportunitySummary(event.target.value); setOpportunityError('') }} maxLength={8000} /></FormField>
        {opportunityFacts.length > 0 && <div><strong>{t('inbox.opportunityCreation.facts')}</strong><ul>{opportunityFacts.map((fact, index) => <li key={`${index}-${fact}`}>{fact}</li>)}</ul></div>}
        {opportunityUnknowns.length > 0 && <div><strong>{t('inbox.opportunityCreation.unknowns')}</strong><p className="inbox-opportunity-unknowns-hint">{t('inbox.opportunityCreation.unknownsHint')}</p><ul>{opportunityUnknowns.map((fact, index) => <li key={`${index}-${fact}`}>{fact}</li>)}</ul></div>}
        {opportunityStages.length > 0 && <label>{t('inbox.opportunityCreation.stage')}<SelectField value={opportunityStageKey} onChange={(event) => setOpportunityStageKey(event.target.value)}>{opportunityStages.map((stage) => <option key={stage.key} value={stage.key}>{stage.isSystem ? t(`opportunityStages.${stage.stage}`) : stage.name}</option>)}</SelectField></label>}
        <FormField label={t('inbox.opportunityCreation.nextAction')} required><TextField value={opportunityNextAction} onChange={(event) => { setOpportunityNextAction(event.target.value); setOpportunityError('') }} maxLength={240} required /></FormField>
        <FormField label={t('inbox.opportunityCreation.dueAt')} required><CalendarField mode="datetime-local" min={opportunityDueAtMinimum} value={opportunityDueAt} onValueChange={(value) => { setOpportunityDueAt(value); setOpportunityError('') }} required /></FormField>
        {opportunityError && <WorkspaceState kind="error" compact message={opportunityError} />}
        <Button type="submit" disabled={opportunitySaving || (!reconcileLeadId && !selected?.personName) || opportunitySummary.trim().length < 10 || opportunityNextAction.trim().length < 3 || !opportunityDueAt}>{opportunitySaving ? t('common.saving') : t('inbox.opportunityCreation.save')}</Button>
      </form>
    </Modal>
    <Modal open={followUpOpen} onOpenChange={(open) => { if (!followUpSaving) { if (!open) followUpAssigneesRequestRef.current += 1; setFollowUpOpen(open) } }} title={t('inbox.followUp.title')} description={t('inbox.followUp.description')} closeLabel={t('common.close')} className="inbox-follow-up-modal">
      <form className="inbox-contact-reconcile-form inbox-follow-up-form" onSubmit={(event) => void saveFollowUp(event)}>
        <p className="inbox-follow-up-note"><MessageSquareText size={17} aria-hidden="true" /><span>{t('inbox.followUp.noOpportunity')}</span></p>
        <div className="inbox-follow-up-fields">
          <FormField label={t('inbox.followUp.actionLabel')} required><TextField value={followUpTitle} onChange={(event) => setFollowUpTitle(event.target.value)} minLength={2} maxLength={240} required /></FormField>
          <FormField label={t('inbox.followUp.dueAt')} required><CalendarField mode="datetime-local" value={followUpDueAt} onValueChange={setFollowUpDueAt} required /></FormField>
          <FormField label={t('inbox.followUp.assignee')} hint={t(followUpAssigneesLoading ? 'inbox.followUp.loadingAssignees' : 'inbox.followUp.assigneeHint')}><SelectField value={followUpAssigneeId} onChange={(event) => setFollowUpAssigneeId(event.target.value)} disabled={followUpAssigneesLoading || followUpSaving} aria-busy={followUpAssigneesLoading}><option value={currentUserId}>{followUpAssignees.find((assignee) => assignee.id === currentUserId)?.name ?? t('inbox.followUp.currentUser')}</option>{followUpAssignees.filter((assignee) => assignee.id !== currentUserId).map((assignee) => <option key={assignee.id} value={assignee.id}>{assignee.name}</option>)}</SelectField></FormField>
        </div>
        {followUpAssigneesFailed && <WorkspaceState kind="error" compact message={t('inbox.followUp.assigneesLoadFailed')} />}
        <section className="inbox-follow-up-summary" aria-label={t('inbox.followUp.summaryLabel')}>
          <div className="inbox-follow-up-summary-heading"><div><strong>{t('inbox.followUp.summaryLabel')}</strong><small>{t('inbox.followUp.summaryHint')}</small></div>{(canManageSelected || selected?.automationMode === 'assistant') && <Button type="button" disabled={followUpSummaryLoading} onClick={() => void generateFollowUpSummary()}>{followUpSummaryLoading ? <Loader2 size={14} className="inbox-spin" aria-hidden="true" /> : <Sparkles size={14} aria-hidden="true" />}{followUpSummaryLoading ? t('inbox.followUp.generatingSummary') : t('inbox.followUp.generateSummary')}</Button>}</div>
          <TextareaField aria-label={t('inbox.followUp.summaryLabel')} value={followUpSummary} onChange={(event) => setFollowUpSummary(event.target.value)} maxLength={8000} rows={4} />
        </section>
        {followUpSummaryError && <WorkspaceState kind="error" compact message={t(followUpSummaryError === 'owner_required' ? 'inbox.followUp.summaryOwnerRequired' : 'inbox.followUp.summaryFailed')} />}
        {followUpError && <WorkspaceState kind="error" compact message={followUpError} />}
        <div className="inbox-contact-reconcile-actions"><Button type="button" disabled={followUpSaving || followUpSummaryLoading} onClick={() => setFollowUpOpen(false)}>{t('common.cancel')}</Button><Button type="submit" variant="primary" disabled={followUpSaving || followUpSummaryLoading || !followUpTitle.trim() || !followUpDueAt}>{followUpSaving ? t('common.saving') : t('inbox.followUp.save')}</Button></div>
      </form>
    </Modal>
    <Modal open={replySnippetManagerOpen} onOpenChange={(open) => { setReplySnippetManagerOpen(open); if (!open) { setReplySnippetEditing(null); setReplySnippetFormOpen(false); setReplySnippetError('') } }} title={t('inboxComposer.quickSnippetManage')} description={t('inboxComposer.quickSnippetManageHint')} closeLabel={t('common.close')} className="inbox-quick-snippet-modal">
      <div className="inbox-quick-snippet-manager">
        {!replySnippetFormOpen && <Button type="button" variant="primary" onClick={() => openReplySnippetEditor()}>{t('inboxComposer.quickSnippetAdd')}</Button>}
        {replySnippetError && <p className="ui-field-error" role="alert">{replySnippetError}</p>}
        {replySnippetFormOpen ? <form onSubmit={(event) => { event.preventDefault(); void saveReplySnippet(selected?.businessLineId ?? '') }} className="inbox-quick-snippet-form">
          <label>{t('inboxComposer.quickSnippetTitle')}<TextField required minLength={2} maxLength={80} value={replySnippetForm.title} onChange={(event) => setReplySnippetForm((current) => ({ ...current, title: event.target.value }))} /></label>
          <label>{t('inboxComposer.quickSnippetCategory')}<SelectField value={replySnippetForm.category} onChange={(event) => { const parsed = z.enum(['general', 'presentation', 'qualification', 'pricing', 'scheduling', 'follow_up']).safeParse(event.target.value); if (parsed.success) setReplySnippetForm((current) => ({ ...current, category: parsed.data })) }}>{(['general', 'presentation', 'qualification', 'pricing', 'scheduling', 'follow_up'] as const).map((category) => <option key={category} value={category}>{t(`inboxComposer.quickSnippetCategories.${category}`)}</option>)}</SelectField></label>
          <label>{t('inboxComposer.quickSnippetBody')}<TextareaField required maxLength={4096} rows={5} value={replySnippetForm.bodyText} onChange={(event) => setReplySnippetForm((current) => ({ ...current, bodyText: event.target.value }))} /><small className="inbox-quick-snippet-var-hint">{t('inboxComposer.quickSnippetVariableHint')}</small></label>
          <div className="inbox-quick-snippet-actions"><Button type="button" disabled={replySnippetSaving} onClick={() => { setReplySnippetEditing(null); setReplySnippetFormOpen(false); setReplySnippetForm({ title: '', category: 'general', bodyText: '' }); setReplySnippetError('') }}>{t('inboxComposer.quickSnippetCancel')}</Button><Button type="submit" variant="primary" disabled={replySnippetSaving}>{replySnippetSaving ? t('common.saving') : t('inboxComposer.quickSnippetSave')}</Button></div>
        </form> : null}
        <div className="inbox-quick-snippet-list">{replySnippets.map((snippet) => <article key={snippet.id}><div><strong>{snippet.title}</strong><small>{t(`inboxComposer.quickSnippetCategories.${snippet.category}`)}</small><p>{snippet.bodyText}</p></div><div className="inbox-quick-snippet-actions"><Button type="button" onClick={() => openReplySnippetEditor(snippet)}>{t('inboxComposer.quickSnippetEdit')}</Button><Button type="button" variant="danger" onClick={() => setReplySnippetDeleteTarget(snippet)}>{t('inboxComposer.quickSnippetDelete')}</Button></div></article>)}</div>
      </div>
    </Modal>
    <ConfirmDialog open={replySnippetDeleteTarget !== null} title={t('inboxComposer.quickSnippetDeleteTitle')} description={t('inboxComposer.quickSnippetDeleteConfirm', { title: replySnippetDeleteTarget?.title ?? '' })} confirmLabel={t('inboxComposer.quickSnippetDelete')} pendingLabel={t('common.saving')} cancelLabel={t('common.cancel')} closeLabel={t('common.close')} destructive onOpenChange={(open) => { if (!open) setReplySnippetDeleteTarget(null) }} onConfirm={deleteReplySnippet} />
    <Modal open={assistantConsultOpen} onOpenChange={setAssistantConsultOpen} title={t('inboxComposer.assistantConsult.title')} description={t('inboxComposer.assistantConsult.description')} closeLabel={t('common.close')} className="inbox-assistant-consult-modal">
      <form className="inbox-contact-reconcile-form" onSubmit={consultAssistant}>
        <div className="inbox-composer-modes" role="group" aria-label={t('inboxComposer.assistantConsult.modes')}>
          <Button type="button" className={assistantConsultMode === ASSISTANT_CONVERSATION_ASSIST_MODE.summary ? 'active' : ''} aria-pressed={assistantConsultMode === ASSISTANT_CONVERSATION_ASSIST_MODE.summary} disabled={assistantConsultLoading || !canSend} onClick={() => { setAssistantConsultMode(ASSISTANT_CONVERSATION_ASSIST_MODE.summary); setAssistantQuestionValidationAttempted(false); setAssistantConsultResult(null); setAssistantConsultError(''); void runAssistantConsult(ASSISTANT_CONVERSATION_ASSIST_MODE.summary) }}>{assistantConsultLoading && assistantConsultMode === ASSISTANT_CONVERSATION_ASSIST_MODE.summary && <Loader2 size={14} className="inbox-spin" aria-hidden="true" />}{t(assistantConsultLoading && assistantConsultMode === ASSISTANT_CONVERSATION_ASSIST_MODE.summary ? 'inboxComposer.assistantConsult.loading' : 'inboxComposer.assistantConsult.summarize')}</Button>
          <Button type="button" className={assistantConsultMode === ASSISTANT_CONVERSATION_ASSIST_MODE.question ? 'active' : ''} aria-pressed={assistantConsultMode === ASSISTANT_CONVERSATION_ASSIST_MODE.question} disabled={assistantConsultLoading} onClick={() => { setAssistantConsultMode(ASSISTANT_CONVERSATION_ASSIST_MODE.question); setAssistantConsultResult(null); setAssistantConsultError('') }}>{t('inboxComposer.assistantConsult.ask')}</Button>
        </div>
        {assistantConsultMode === ASSISTANT_CONVERSATION_ASSIST_MODE.question && <label>{t('inboxComposer.assistantConsult.question')}<TextareaField value={assistantQuestion} onChange={(event) => { setAssistantQuestion(event.target.value); setAssistantConsultError('') }} maxLength={ASSISTANT_CONVERSATION_ASSIST_MAX_QUESTION_LENGTH} hint={t('inboxComposer.assistantConsult.questionHint', { count: ASSISTANT_CONVERSATION_ASSIST_MAX_QUESTION_LENGTH })} error={assistantQuestionValidationAttempted && !assistantQuestion.trim() ? t('inboxComposer.assistantConsult.questionRequired') : undefined} /></label>}
        {assistantConsultError && <div className="inbox-assistant-consult-error"><WorkspaceState kind="error" compact message={t(assistantConsultError === 'owner_required' ? 'inboxComposer.assistantConsult.ownerRequired' : 'inboxComposer.assistantConsult.failed')} />{assistantConsultError === 'generic' && <Button type="button" disabled={assistantConsultLoading || !canSend} onClick={() => void runAssistantConsult(assistantConsultMode, assistantQuestion)}>{t('inboxComposer.assistantConsult.retry')}</Button>}</div>}
        {assistantConsultResult && <section className="inbox-assistant-consult-result" aria-live="polite"><h3>{t(assistantConsultMode === ASSISTANT_CONVERSATION_ASSIST_MODE.summary ? 'inboxComposer.assistantConsult.summaryResult' : 'inboxComposer.assistantConsult.answerResult')}</h3><p>{assistantConsultResult.answerText}</p><div><strong>{t('inboxComposer.assistantConsult.confirmed')}</strong>{assistantConsultResult.confirmedFacts.length ? <ul>{assistantConsultResult.confirmedFacts.map((fact) => <li key={fact}>{fact}</li>)}</ul> : <p>{t('inboxComposer.assistantConsult.none')}</p>}</div><div><strong>{t('inboxComposer.assistantConsult.unknowns')}</strong>{assistantConsultResult.unknowns.length ? <ul>{assistantConsultResult.unknowns.map((item) => <li key={item}>{item}</li>)}</ul> : <p>{t('inboxComposer.assistantConsult.none')}</p>}</div><div><strong>{t('inboxComposer.assistantConsult.nextStep')}</strong><p>{assistantConsultResult.nextStep}</p></div></section>}
        <Button type="submit" disabled={!canSend || assistantConsultLoading}>{assistantConsultLoading && <Loader2 size={14} className="inbox-spin" aria-hidden="true" />}{assistantConsultLoading ? t('inboxComposer.assistantConsult.loading') : t('inboxComposer.assistantConsult.run')}</Button>
      </form>
    </Modal>
    <Modal open={messageInfo !== null} onOpenChange={(open) => { if (!open) setMessageInfo(null) }} title={t('inbox.messageInfoTitle')} closeLabel={t('common.close')} className="inbox-message-info-modal">
      {messageInfo && <dl className="inbox-message-info-list"><div><dt>{t('inbox.messageDirection')}</dt><dd>{t(messageInfo.direction === 'inbound' ? 'inbox.actor.contact' : messageInfo.direction === 'internal' ? 'inbox.actor.user' : 'inbox.actor.user')}</dd></div><div><dt>{t('inbox.messageSentAt')}</dt><dd><time dateTime={messageInfo.occurredAt}>{formatOperationDateTime(messageInfo.occurredAt, i18n.language, { dateStyle: 'long', timeStyle: 'short' })}</time></dd></div><div><dt>{t('inbox.messageDelivery')}</dt><dd>{t(`inbox.delivery.${messageInfo.deliveryState}`)}</dd></div><div><dt>{t('inbox.messageType')}</dt><dd>{messageInfo.attachments.length ? messageInfo.attachments.map((attachment) => attachment.fileName ?? t(`inbox.mediaTypes.${attachment.mediaType}`)).join(', ') : messageInfo.transcriptText ? t('inbox.mediaTypes.audio') : t('inbox.messageTextType')}</dd></div></dl>}
    </Modal>
    <Modal open={forwardSource !== null} onOpenChange={(open) => { if (!open) { setForwardSource(null); setForwardTargetId(''); setForwardStatus('') } }} title={t('inbox.forwardMessage')} description={t('inbox.forwardDescription')} closeLabel={t('common.close')} className="inbox-forward-message-modal">
      {forwardSource && <form className="inbox-forward-form" onSubmit={sendForwardedMessage}><label>{t('inbox.forwardSelectConversation')}<SelectField value={forwardTargetId} onChange={(event) => setForwardTargetId(event.target.value)} required><option value="">{t('inbox.forwardSelectConversation')}</option>{conversations.filter((conversation) => conversation.id !== selectedId && conversation.ownerUserId === currentUserId && conversation.replyAvailable).map((conversation) => <option key={conversation.id} value={conversation.id}>{conversation.displayName ?? conversation.personName ?? conversation.personPhone ?? conversation.accountName ?? t('inbox.unknownContact')}</option>)}</SelectField></label>{!conversations.some((conversation) => conversation.id !== selectedId && conversation.ownerUserId === currentUserId && conversation.replyAvailable) && <p className="inbox-forward-hint" role="status">{t('inbox.forwardNoDestinations')}</p>}<blockquote>{forwardSource.bodyText}</blockquote>{forwardStatus && <p className={forwardStatus === t('inbox.forwardFailed') || forwardStatus === t('inbox.forwardUnconfirmed') || forwardStatus === t('inbox.deliveryFailed') ? 'inbox-forward-error' : 'inbox-forward-success'} role="status">{forwardStatus}</p>}{!forwardStatus && <Button type="submit" disabled={!forwardTargetId || forwardingMessage}>{forwardingMessage && <Loader2 size={14} className="inbox-spin" aria-hidden="true" />}{forwardingMessage ? t('inbox.forwardSending') : t('inbox.forwardConfirm')}</Button>}</form>}
    </Modal>
    <Modal open={attachmentPreview !== null} onOpenChange={(open) => { if (!open) setAttachmentPreview(null) }} title={attachmentPreview?.name ?? t('inbox.attachmentFallback')} description={t('inbox.attachmentPreview')} closeLabel={t('common.close')} className="inbox-attachment-preview-modal">
      {attachmentPreview?.mimeType.startsWith('image/') && <img src={attachmentPreview.url} alt={attachmentPreview.name} />}
      {attachmentPreview?.mimeType === 'application/pdf' && <iframe src={attachmentPreview.url} title={attachmentPreview.name} />}
      {attachmentPreview?.mimeType.startsWith('video/') && <video src={attachmentPreview.url} controls />}
      {attachmentPreview?.mimeType.startsWith('audio/') && <InboxAudioPlayer src={attachmentPreview.url} label={attachmentPreview.name} />}
      {attachmentPreview && <a href={attachmentPreview.url} download={attachmentPreview.name}>{t('inbox.download')}</a>}
    </Modal>
    <ConfirmDialog open={whatsappBlockDialogOpen} title={t(selected?.whatsappBlocked ? 'inbox.whatsappUnblockAction' : 'inbox.whatsappBlockAction')} description={t(selected?.whatsappBlocked ? 'inbox.whatsappUnblockConfirm' : 'inbox.whatsappBlockConfirm')} confirmLabel={t(selected?.whatsappBlocked ? 'inbox.whatsappUnblockAction' : 'inbox.whatsappBlockAction')} pendingLabel={t('common.saving')} cancelLabel={t('common.cancel')} closeLabel={t('common.close')} destructive={!selected?.whatsappBlocked} onOpenChange={(open) => { if (!open && !whatsappBlockSaving) setWhatsappBlockDialogOpen(false) }} onConfirm={updateWhatsappBlock} />
    <ConfirmDialog open={pendingConversationControl === 'release'} title={t('inbox.release')} description={t('inbox.releaseConfirm')} confirmLabel={t('inbox.release')} pendingLabel={t('common.saving')} cancelLabel={t('common.cancel')} closeLabel={t('common.close')} onOpenChange={(open) => { if (!open) setPendingConversationControl(null) }} onConfirm={() => controlConversation('release')} />
    <ConfirmDialog open={pendingConversationControl === 'resolve'} title={t('inbox.resolve')} description={t('inbox.resolveConfirm')} confirmLabel={t('inbox.resolve')} pendingLabel={t('common.saving')} cancelLabel={t('common.cancel')} closeLabel={t('common.close')} destructive onOpenChange={(open) => { if (!open) setPendingConversationControl(null) }} onConfirm={() => controlConversation('resolve')} />
    <ConfirmDialog open={pendingHideAction !== null} title={pendingHideAction?.kind === 'everyone' ? t('inbox.deleteForEveryone') : t('inbox.hideMessage')} description={pendingHideAction?.kind === 'selected' ? t('inbox.hideSelectedConfirm', { count: selectedMessageIds.length }) : pendingHideAction?.kind === 'everyone' ? t('inbox.deleteForEveryoneConfirm') : t('inbox.hideMessageConfirm')} confirmLabel={pendingHideAction?.kind === 'selected' ? t('inbox.deleteSelected') : pendingHideAction?.kind === 'everyone' ? t('inbox.deleteForEveryone') : t('inbox.hideMessage')} pendingLabel={t('common.saving')} cancelLabel={t('common.cancel')} closeLabel={t('common.close')} destructive onOpenChange={(open) => { if (!open) setPendingHideAction(null) }} onConfirm={confirmHideAction} />
  </section>
}
