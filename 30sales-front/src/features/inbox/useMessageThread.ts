import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api, type ConversationDto, type MessageDto } from '../../lib/api'

export type UseMessageThreadReturn = {
  messages: MessageDto[]
  setMessages: React.Dispatch<React.SetStateAction<MessageDto[]>>
  messagesConversationId: string
  messagesLoading: boolean
  messagesLoadError: boolean
  olderMessagesAvailable: boolean
  olderMessagesOffset: number
  olderMessagesLoading: boolean
  setOlderMessagesLoading: React.Dispatch<React.SetStateAction<boolean>>
  setOlderMessagesAvailable: React.Dispatch<React.SetStateAction<boolean>>
  setOlderMessagesOffset: React.Dispatch<React.SetStateAction<number>>
  setMessagesLoadError: React.Dispatch<React.SetStateAction<boolean>>
  messageSearch: string
  setMessageSearch: React.Dispatch<React.SetStateAction<string>>
  messageSearchDraft: string
  setMessageSearchDraft: React.Dispatch<React.SetStateAction<string>>
  reactionBusyMessageId: string
  setReactionBusyMessageId: React.Dispatch<React.SetStateAction<string>>
  messageReactions: { byMessageId: Map<string, Map<string, number>>; hiddenReactionIds: Set<string> }
  visibleMessages: MessageDto[]
  refreshMessagesRef: React.MutableRefObject<() => void>
}

type UseMessageThreadInput = {
  selectedId: string
  selectedConversation: ConversationDto | undefined
}

export function useMessageThread({
  selectedId,
  selectedConversation: _selectedConversation,
}: UseMessageThreadInput): UseMessageThreadReturn {
  const { t: _t } = useTranslation()

  const [messages, setMessages] = useState<MessageDto[]>([])
  const [messagesConversationId, setMessagesConversationId] = useState('')
  const [messagesLoading, setMessagesLoading] = useState(false)
  const [messagesLoadError, setMessagesLoadError] = useState(false)
  const [olderMessagesAvailable, setOlderMessagesAvailable] = useState(false)
  const [olderMessagesOffset, setOlderMessagesOffset] = useState(0)
  const [olderMessagesLoading, setOlderMessagesLoading] = useState(false)
  const [messageSearch, setMessageSearch] = useState('')
  const [messageSearchDraft, setMessageSearchDraft] = useState('')
  const [reactionBusyMessageId, setReactionBusyMessageId] = useState('')

  const refreshMessagesRef = useRef<() => void>(() => {})

  // Load / reload messages when selected conversation or search changes
  useEffect(() => {
    if (!selectedId) {
      setMessages([])
      setMessagesConversationId('')
      return
    }
    let active = true
    let requestInFlight = false
    let refreshQueued = false
    setMessages([])
    setMessagesConversationId('')
    setOlderMessagesAvailable(false)
    setOlderMessagesOffset(0)
    setMessagesLoadError(false)
    setMessagesLoading(true)

    const loadMessages = async (initial = false) => {
      if (requestInFlight) {
        refreshQueued = true
        return
      }
      requestInFlight = true
      try {
        const result = await api.inbox.messages(selectedId, { limit: 100, search: messageSearch })
        if (active) {
          setMessagesLoadError(false)
          setOlderMessagesAvailable(result.length === 100)
          if (initial) setOlderMessagesOffset(result.length)
          setMessages((current) => {
            const stable =
              current.length === result.length &&
              current.every((message, index) => {
                const next = result[index]
                return (
                  message.id === next?.id &&
                  message.deliveryState === next.deliveryState &&
                  message.bodyText === next.bodyText &&
                  message.transcriptText === next.transcriptText &&
                  message.transcriptionStatus === next.transcriptionStatus &&
                  message.isDeleted === next.isDeleted &&
                  message.isHiddenForUser === next.isHiddenForUser &&
                  message.attachments.length === (next?.attachments.length ?? 0) &&
                  message.attachments.every((a, i) => a.status === next?.attachments[i]?.status)
                )
              })
            if (stable) return current
            return [
              ...new Map([...current, ...result].map((message) => [message.id, message])).values(),
            ].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.id.localeCompare(b.id))
          })
          setMessagesConversationId(selectedId)
        }
      } catch {
        if (active) setMessagesLoadError(true)
      } finally {
        requestInFlight = false
        if (active && initial) setMessagesLoading(false)
        if (active && refreshQueued) {
          refreshQueued = false
          void loadMessages()
        }
      }
    }

    const reloadMessages = () => {
      void loadMessages()
    }
    refreshMessagesRef.current = reloadMessages
    void loadMessages(true)

    return () => {
      active = false
      if (refreshMessagesRef.current === reloadMessages) refreshMessagesRef.current = () => {}
    }
  }, [selectedId, messageSearch])

  // Derived: reaction aggregation
  const messageReactions = useMemo(() => {
    const messagesByExternalId = new Map(
      messages.flatMap((message) =>
        message.externalMessageId ? [[message.externalMessageId, message] as const] : [],
      ),
    )
    const byMessageId = new Map<string, Map<string, number>>()
    const hiddenReactionIds = new Set<string>()
    const latestByActorAndTarget = new Map<string, { target: MessageDto; emoji: string; occurredAt: string; id: string }>()
    for (const reactionMessage of [...messages].sort((left, right) => left.occurredAt.localeCompare(right.occurredAt) || left.id.localeCompare(right.id))) {
      const reaction = reactionMessage.providerMetadata?.evolution?.reaction
      if (!reaction) continue
      const target = messagesByExternalId.get(reaction.targetExternalMessageId)
      if (!target) continue
      hiddenReactionIds.add(reactionMessage.id)
      const author = reactionMessage.providerMetadata?.evolution?.author
      const actor = `${reactionMessage.direction}:${author?.phone ?? author?.name ?? 'direct-contact'}`
      latestByActorAndTarget.set(`${target.id}:${actor}`, { target, emoji: reaction.emoji, occurredAt: reactionMessage.occurredAt, id: reactionMessage.id })
    }
    for (const latest of latestByActorAndTarget.values()) {
      if (!latest.emoji) continue
      const target = latest.target
      const reactions = byMessageId.get(target.id) ?? new Map<string, number>()
      reactions.set(latest.emoji, (reactions.get(latest.emoji) ?? 0) + 1)
      byMessageId.set(target.id, reactions)
    }
    return { byMessageId, hiddenReactionIds }
  }, [messages])

  const visibleMessages = useMemo(
    () => messages.filter((message) => !messageReactions.hiddenReactionIds.has(message.id)),
    [messages, messageReactions],
  )

  return {
    messages,
    setMessages,
    messagesConversationId,
    messagesLoading,
    messagesLoadError,
    olderMessagesAvailable,
    olderMessagesOffset,
    olderMessagesLoading,
    setOlderMessagesLoading,
    setOlderMessagesAvailable,
    setOlderMessagesOffset,
    setMessagesLoadError,
    messageSearch,
    setMessageSearch,
    messageSearchDraft,
    setMessageSearchDraft,
    reactionBusyMessageId,
    setReactionBusyMessageId,
    messageReactions,
    visibleMessages,
    refreshMessagesRef,
  }
}
