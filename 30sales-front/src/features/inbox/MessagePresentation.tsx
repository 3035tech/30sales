import { Modal } from '../../components/ui/Modal'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Check, CheckCheck, ChevronDown, ChevronUp, CircleHelp, CircleX, Clock3, MapPin, MessageSquareText, Phone, PhoneMissed } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/api'
import { operationDateKey } from '../../lib/dateTime'
import { Button } from '../../components/ui/Button'

const messageUrlPattern = /(https?:\/\/[^\s<>"']+)/gi
const MSG_GROUP_THRESHOLD_MS = 5 * 60 * 1000
const MAX_LINK_PREVIEW_CACHE_SIZE = 200
const linkPreviewCache = new Map<string, { url: string; title: string | null; description: string | null; image: string | null } | null>()
function setLinkPreviewCache(url: string, value: { url: string; title: string | null; description: string | null; image: string | null } | null) {
  if (linkPreviewCache.size >= MAX_LINK_PREVIEW_CACHE_SIZE) {
    const oldest = linkPreviewCache.keys().next().value
    if (oldest !== undefined) linkPreviewCache.delete(oldest)
  }
  linkPreviewCache.set(url, value)
}

export function extractFirstUrl(text: string): string | null {
  const match = /https?:\/\/[^\s<>"']+/i.exec(text)
  if (!match) return null
  return match[0].replace(/[.,!?;:)\]}>]+$/, '')
}

export function getGroupClass(message: { direction: string; occurredAt: string }, prev: { direction: string; occurredAt: string } | undefined, next: { direction: string; occurredAt: string } | undefined): string {
  if (message.direction === 'internal') return ''
  const time = new Date(message.occurredAt).getTime()
  const prevGrouped = prev && prev.direction === message.direction && prev.direction !== 'internal' &&
    time - new Date(prev.occurredAt).getTime() < MSG_GROUP_THRESHOLD_MS &&
    operationDateKey(message.occurredAt) === operationDateKey(prev.occurredAt)
  const nextGrouped = next && next.direction === message.direction && next.direction !== 'internal' &&
    new Date(next.occurredAt).getTime() - time < MSG_GROUP_THRESHOLD_MS &&
    operationDateKey(message.occurredAt) === operationDateKey(next.occurredAt)
  if (prevGrouped && nextGrouped) return ' is-group-middle'
  if (prevGrouped) return ' is-group-end'
  if (nextGrouped) return ' is-group-start'
  return ''
}

export function getGroupConversationName(displayName: string | null, fallback: string): string {
  const name = displayName?.trim()
  return name && !name.endsWith('@g.us') ? name : fallback
}

export function InboxConversationAvatar({ conversationId, label, enabled }: { conversationId: string; label: string; enabled: boolean }) {
  const containerRef = useRef<HTMLSpanElement>(null)
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!enabled || !containerRef.current) return
    let active = true
    let objectUrl: string | null = null
    const load = () => {
      void api.inbox.profilePicture(conversationId).then((blob) => {
        if (!active || !blob.type.startsWith('image/')) return
        objectUrl = URL.createObjectURL(blob)
        setImageUrl(objectUrl)
      }).catch(() => undefined)
    }
    if (typeof IntersectionObserver === 'undefined') load()
    else {
      const observer = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) { observer.disconnect(); load() }
      }, { rootMargin: '160px' })
      observer.observe(containerRef.current)
      return () => { active = false; observer.disconnect(); if (objectUrl) URL.revokeObjectURL(objectUrl) }
    }
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [conversationId, enabled])
  return <span ref={containerRef} className="inbox-avatar" aria-label={label}>
    {imageUrl ? <img src={imageUrl} alt="" onError={() => setImageUrl(null)} /> : <MessageSquareText size={17} aria-hidden="true" />}
  </span>
}

export function InboxMessageBody({ text, trailingContent }: { text: string; trailingContent?: ReactNode }) {
  const parts = text.split(messageUrlPattern)
  return <p className="inbox-message-body">{parts.map((part, index) => {
    if (!/^https?:\/\//i.test(part)) return <span key={index}>{part}</span>
    const match = part.match(/^(.*?)([.,!?;:)\]}]*)$/)
    const urlText = match?.[1] ?? part
    const suffix = match?.[2] ?? ''
    try {
      const url = new URL(urlText)
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return <span key={index}>{part}</span>
      return <span key={index}><a href={url.href} target="_blank" rel="noopener noreferrer">{urlText}</a>{suffix}</span>
    } catch {
      return <span key={index}>{part}</span>
    }
  })}{trailingContent && <span className="inbox-inline-message-meta">{trailingContent}</span>}</p>
}

export function InboxInlineMessageMeta({ occurredAt, timeLabel, direction, deliveryState, deliveryLabel, isEdited, editedLabel }: {
  occurredAt: string
  timeLabel: string
  direction: 'inbound' | 'outbound'
  deliveryState: 'received' | 'requested' | 'accepted' | 'delivered' | 'read' | 'failed' | 'unknown'
  deliveryLabel: string
  isEdited?: boolean
  editedLabel?: string
}) {
  return <>{isEdited && editedLabel && <span className="inbox-inline-edited">{editedLabel}</span>}<time dateTime={occurredAt}>{timeLabel}</time>{direction === 'outbound' && <span className={`inbox-inline-message-status${deliveryState === 'read' ? ' is-read' : ''}`} aria-label={deliveryLabel} data-delivery-state={deliveryState}>
    {deliveryState === 'requested' ? <Clock3 size={12} aria-hidden="true" /> : deliveryState === 'failed' ? <CircleX size={12} aria-hidden="true" /> : deliveryState === 'unknown' ? <CircleHelp size={12} aria-hidden="true" /> : deliveryState === 'delivered' || deliveryState === 'read' ? <CheckCheck size={13} aria-hidden="true" /> : <Check size={13} aria-hidden="true" />}
    {(deliveryState === 'failed' || deliveryState === 'unknown') && <span>{deliveryLabel}</span>}
  </span>}</>
}

export function InboxTranscript({ id, text }: { id: string; text: string }) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const [canExpand, setCanExpand] = useState(false)
  const textRef = useRef<HTMLSpanElement>(null)
  const transcriptId = `inbox-transcript-${id}`
  useLayoutEffect(() => {
    if (expanded) return
    const element = textRef.current
    if (!element) return
    const measureOverflow = () => {
      if (element.clientWidth > 0) setCanExpand(element.scrollWidth > element.clientWidth + 1)
    }
    measureOverflow()
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(measureOverflow)
      observer.observe(element)
      return () => observer.disconnect()
    }
    window.addEventListener('resize', measureOverflow)
    return () => window.removeEventListener('resize', measureOverflow)
  }, [expanded, text])
  return <div className="inbox-transcript">
    <strong>{t('inbox.transcript')}</strong>
    <span ref={textRef} id={transcriptId} className={`inbox-transcript-text${expanded ? '' : ' is-collapsed'}`}>{text}</span>
    {canExpand && <Button type="button" variant="quiet" className="inbox-transcript-toggle" aria-controls={transcriptId} aria-expanded={expanded} onClick={() => setExpanded((current) => !current)}>
      {expanded ? <><ChevronUp size={14} aria-hidden="true" />{t('inboxTranscript.collapse')}</> : <><ChevronDown size={14} aria-hidden="true" />{t('inboxTranscript.expand')}</>}
    </Button>}
  </div>
}

type InboxPoll = { title: string; options: string[]; resultsStatus?: 'pending' | 'available' | 'unsupported' | 'failed' | 'unavailable'; results?: { updatedAt: string; options: Array<{ name: string; count: number; voters: Array<{ id: string; name: string | null; phone: string | null }> }> } }

export function InboxPollCard({ poll }: { poll: InboxPoll }) {
  const { t } = useTranslation()
  const [votesOpen, setVotesOpen] = useState(false)
  const [visibleVoters, setVisibleVoters] = useState<Record<string, number>>({})
  const results = poll.options.map((name) => poll.results?.options.find((option) => option.name.toLocaleLowerCase() === name.toLocaleLowerCase()) ?? { name, count: 0, voters: [] })
  const totalVotes = results.reduce((sum, option) => sum + option.count, 0)
  const voteLabel = (count: number) => count === 1 ? t('inbox.pollVote') : t('inbox.pollVotes', { count })
  const resultStatusMessage = poll.resultsStatus === 'pending'
    ? t('inbox.pollResultsPending')
    : poll.resultsStatus === 'failed'
      ? t('inbox.pollResultsFailed')
      : poll.results
        ? null
        : poll.resultsStatus === 'unsupported'
          ? t('inbox.pollResultsUnsupported')
          : t('inbox.pollResultsLegacy')
  return <div className="inbox-poll">
    <strong className="inbox-poll-title">{poll.title}</strong>
    {results.map((option) => <div className="inbox-poll-option" key={option.name}>
      <div className="inbox-poll-option-label"><span>{option.name}</span>{poll.results && <strong>{option.count}</strong>}</div>
      {poll.results && <div className="inbox-poll-track" role="meter" aria-label={`${option.name}: ${voteLabel(option.count)}`} aria-valuemin={0} aria-valuemax={Math.max(totalVotes, 1)} aria-valuenow={option.count}><span style={{ width: `${totalVotes ? Math.round(option.count / totalVotes * 100) : 0}%` }} /></div>}
    </div>)}
    {poll.results && <button className="inbox-poll-view-votes" type="button" onClick={() => setVotesOpen(true)}>{t('inbox.pollViewVotes')} · {voteLabel(totalVotes)}</button>}
    {resultStatusMessage && <small role="status" aria-live="polite" className={`inbox-poll-unavailable is-${poll.resultsStatus ?? 'unavailable'}`}>{resultStatusMessage}</small>}
    <Modal open={votesOpen} onOpenChange={setVotesOpen} title={t('inbox.pollViewVotes')} description={poll.title} closeLabel={t('common.close')} className="inbox-poll-votes-modal">
      <div className="inbox-poll-vote-groups">{results.map((option) => <section className="inbox-poll-vote-group" key={option.name}>
        <header><strong>{option.name}</strong><span>{voteLabel(option.count)}</span></header>
        {option.voters.length ? <><ul>{option.voters.slice(0, visibleVoters[option.name] ?? 25).map((voter) => <li key={voter.id}><span className="inbox-poll-voter-avatar" aria-hidden="true">{voter.name?.trim().slice(0, 1).toUpperCase() || '•'}</span><span className="inbox-poll-voter-copy"><strong>{voter.name || t('inbox.pollVoterUnknown')}</strong>{voter.phone && <small>{voter.phone}</small>}</span></li>)}</ul>{(visibleVoters[option.name] ?? 25) < option.voters.length && <button type="button" className="inbox-poll-show-more" onClick={() => setVisibleVoters((current) => ({ ...current, [option.name]: (current[option.name] ?? 25) + 25 }))}>{t('inbox.showMoreVoters')} · {Math.min(25, option.voters.length - (visibleVoters[option.name] ?? 25))}</button>}</> : <p>{t('inbox.pollNoVotes')}</p>}
      </section>)}</div>
    </Modal>
  </div>
}

function getDisplayHost(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' }
}

type LinkPreviewData = { url: string; title: string | null; description: string | null; image: string | null }

export function InboxLinkPreview({ url }: { url: string }) {
  const cached = linkPreviewCache.get(url)
  const [preview, setPreview] = useState<LinkPreviewData | null | undefined>(
    linkPreviewCache.has(url) ? (cached ?? null) : undefined,
  )
  useEffect(() => {
    if (linkPreviewCache.has(url)) return
    let active = true
    api.inbox.linkPreview(url)
      .then((result) => { if (!active) return; setLinkPreviewCache(url, result); setPreview(result) })
      .catch(() => { if (!active) return; setLinkPreviewCache(url, null); setPreview(null) })
    return () => { active = false }
  }, [url])
  if (!preview?.title) return null
  if (!preview.url.startsWith('http://') && !preview.url.startsWith('https://')) return null
  const host = getDisplayHost(preview.url)
  return <a className="inbox-link-preview" href={preview.url} target="_blank" rel="noopener noreferrer">
    {preview.image && <img className="inbox-link-preview-image" src={preview.image} alt="" loading="lazy" />}
    <div className="inbox-link-preview-body">
      {host && <small className="inbox-link-preview-url">{host}</small>}
      <strong className="inbox-link-preview-title">{preview.title}</strong>
      {preview.description && <p className="inbox-link-preview-desc">{preview.description}</p>}
    </div>
  </a>
}

export function InboxLocationCard({ bodyText }: { bodyText: string }) {
  const { t } = useTranslation()
  const address = bodyText.replace(/^📍\s*/, '')
  const mapsUrl = `https://maps.google.com/?q=${encodeURIComponent(address)}`
  return <a className="inbox-location-card" href={mapsUrl} target="_blank" rel="noopener noreferrer" aria-label={t('inbox.locationMessage')}>
    <MapPin size={16} aria-hidden="true" />
    <span>{address}</span>
  </a>
}

export function InboxCallMessage({ callStatus }: { callStatus: string }) {
  const { t } = useTranslation()
  const isMissed = callStatus === 'missed' || callStatus === 'rejected'
  const label = t(`inbox.call.${callStatus}`, { defaultValue: t('inbox.call.received') })
  return <p className="inbox-call-message">
    {isMissed ? <PhoneMissed size={15} aria-hidden="true" /> : <Phone size={15} aria-hidden="true" />}
    <span>{label}</span>
  </p>
}

export function InboxEmojiPicker({ onEmojiSelect }: { onEmojiSelect: (emoji: string) => void }) {
  const containerRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    let picker: HTMLElement | null = null
    void import('emoji-picker-element').then(({ Picker }) => {
      if (!containerRef.current) return
      picker = new Picker() as unknown as HTMLElement
      container.appendChild(picker)
      const handleClick = (event: Event) => {
        const emoji = (event as CustomEvent<{ unicode?: string }>).detail.unicode
        if (emoji) onEmojiSelect(emoji)
      }
      picker.addEventListener('emoji-click', handleClick)
    })
    return () => {
      if (picker && container.contains(picker)) picker.remove()
    }
  // onEmojiSelect is stable (useCallback at call site), intentionally no dep
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return <div ref={containerRef} className="inbox-emoji-picker-element" />
}
