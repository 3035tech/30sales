import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { api, type ConversationDto } from '../../lib/api'
import { INBOX_REALTIME_REFRESH_INTERVAL_MS } from '../../lib/inboxConstants'
import { z } from 'zod'

const inboxStreamUpdateSchema = z.object({ conversationId: z.string().uuid() }).passthrough()
const inboxPresenceEventSchema = z
  .object({
    conversationId: z.string().uuid(),
    state: z.enum(['composing', 'recording', 'paused', 'available', 'unavailable']),
  })
  .passthrough()

export type InboxQuickView = 'all' | 'mine' | 'unassigned' | 'unread' | 'open' | 'awaiting' | 'awaitingMine'
export type InboxConversationSort = 'priority' | 'newest' | 'oldest'

export const INBOX_QUICK_VIEWS = [
  'all', 'mine', 'unassigned', 'unread', 'open', 'awaiting', 'awaitingMine',
] as const

function sortInboxConversations(conversations: ConversationDto[], sort: InboxConversationSort): ConversationDto[] {
  return [...conversations].sort((left, right) => {
    if (sort === 'priority') {
      const waitingDifference =
        Number(Boolean(right.awaitingHumanReplySince)) - Number(Boolean(left.awaitingHumanReplySince))
      if (waitingDifference) return waitingDifference
      if (left.awaitingHumanReplySince && right.awaitingHumanReplySince) {
        const waitDifference =
          Date.parse(left.awaitingHumanReplySince) - Date.parse(right.awaitingHumanReplySince)
        if (waitDifference) return waitDifference
      }
    }
    const leftActivity = Date.parse(left.lastMessageAt ?? left.createdAt)
    const rightActivity = Date.parse(right.lastMessageAt ?? right.createdAt)
    const activityDifference =
      sort === 'oldest' ? leftActivity - rightActivity : rightActivity - leftActivity
    if (activityDifference) return activityDifference
    return sort === 'oldest' ? left.id.localeCompare(right.id) : right.id.localeCompare(left.id)
  })
}

const PAGE_SIZE = 50

type UseConversationListInput = {
  initialSearch: string
  initialConversationId: string
  globalBusinessLineId: string
  setSelectedId: React.Dispatch<React.SetStateAction<string>>
  /**
   * Called when a real-time update arrives so the parent can propagate it upward.
   */
  onRealtimeUpdate?: () => void
  /**
   * Ref to the callback that refreshes the message thread.
   */
  refreshMessagesRef: React.MutableRefObject<() => void>
  /**
   * Ref to the currently selected conversation id (always current, stable ref).
   */
  selectedIdRef: React.MutableRefObject<string>
  /**
   * Ref to the unreadOnly filter value (always current, stable ref).
   */
  unreadOnlyRef: React.MutableRefObject<boolean>
  /**
   * Ref to the skip-unread-auto-select flag.
   */
  skipUnreadAutoSelect: React.MutableRefObject<boolean>
  /**
   * Ref to the conversation items container for scroll reset on filter change.
   */
  conversationItemsRef: React.RefObject<HTMLDivElement | null>
  /**
   * Ref to the load-more sentinel element for intersection observer.
   */
  loadMoreConversationsRef: React.RefObject<HTMLDivElement | null>
  /**
   * Setter for presenceState (owned by parent since it's also shown in the thread header).
   */
  setPresenceState: React.Dispatch<React.SetStateAction<'composing' | 'recording' | null>>
  presenceTimerRef: React.MutableRefObject<number | null>
}

export type UseConversationListReturn = {
  conversations: ConversationDto[]
  setConversations: React.Dispatch<React.SetStateAction<ConversationDto[]>>
  conversationTotal: number
  loading: boolean
  error: string
  loadingMoreConversations: boolean
  loadMoreConversationsError: boolean
  // filter state
  businessLineFilter: string
  setBusinessLineFilter: React.Dispatch<React.SetStateAction<string>>
  channelFilter: string
  setChannelFilter: React.Dispatch<React.SetStateAction<string>>
  tagFilter: string
  setTagFilter: React.Dispatch<React.SetStateAction<string>>
  statusFilter: string
  setStatusFilter: React.Dispatch<React.SetStateAction<string>>
  ownerFilter: string
  setOwnerFilter: React.Dispatch<React.SetStateAction<string>>
  mineOnly: boolean
  setMineOnly: React.Dispatch<React.SetStateAction<boolean>>
  debouncedSearch: string
  setDebouncedSearch: React.Dispatch<React.SetStateAction<string>>
  searchResetVersion: number
  setSearchResetVersion: React.Dispatch<React.SetStateAction<number>>
  unreadOnly: boolean
  setUnreadOnly: React.Dispatch<React.SetStateAction<boolean>>
  awaitingHumanReplyOnly: boolean
  setAwaitingHumanReplyOnly: React.Dispatch<React.SetStateAction<boolean>>
  archivedOnly: boolean
  setArchivedOnly: React.Dispatch<React.SetStateAction<boolean>>
  conversationSort: InboxConversationSort
  setConversationSort: React.Dispatch<React.SetStateAction<InboxConversationSort>>
  conversationIdFilter: string
  setConversationIdFilter: React.Dispatch<React.SetStateAction<string>>
  quickView: InboxQuickView
  hasConversationFilters: boolean
  activeAdvancedFilterCount: number
  applyQuickView: (view: InboxQuickView) => void
  clearConversationFilters: () => void
  refresh: (quiet?: boolean) => Promise<void>
  refreshRef: React.MutableRefObject<(quiet?: boolean) => Promise<void>>
  loadMoreConversations: (retry?: boolean) => Promise<void>
  filtersRef: React.MutableRefObject<{
    conversationIdFilter: string
    businessLineFilter: string
    channelFilter: string
    tagFilter: string
    statusFilter: string
    ownerFilter: string
    mineOnly: boolean
    debouncedSearch: string
    unreadOnly: boolean
    awaitingHumanReplyOnly: boolean
    archivedOnly: boolean
    conversationSort: InboxConversationSort
  }>
  clockNow: number
  mobilePane: 'queue' | 'thread'
  setMobilePane: React.Dispatch<React.SetStateAction<'queue' | 'thread'>>
  filtersOpen: boolean
  setFiltersOpen: React.Dispatch<React.SetStateAction<boolean>>
}

export function useConversationList({
  initialSearch,
  initialConversationId,
  globalBusinessLineId,
  setSelectedId,
  onRealtimeUpdate,
  refreshMessagesRef,
  selectedIdRef,
  unreadOnlyRef,
  skipUnreadAutoSelect,
  conversationItemsRef,
  loadMoreConversationsRef,
  setPresenceState,
  presenceTimerRef,
}: UseConversationListInput): UseConversationListReturn {
  const { t } = useTranslation()
  const [, setSearchParams] = useSearchParams()

  const [conversations, setConversations] = useState<ConversationDto[]>([])
  const [conversationTotal, setConversationTotal] = useState(0)
  const [hasMoreConversations, setHasMoreConversations] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [loadingMoreConversations, setLoadingMoreConversations] = useState(false)
  const [loadMoreConversationsError, setLoadMoreConversationsError] = useState(false)
  const [offset, setOffset] = useState(0)

  // Filter state
  const [businessLineFilter, setBusinessLineFilter] = useState(globalBusinessLineId)
  const [channelFilter, setChannelFilter] = useState('')
  const [tagFilter, setTagFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState<ConversationDto['status'] | ''>('')
  const [ownerFilter, setOwnerFilter] = useState('')
  const [mineOnly, setMineOnly] = useState(() => new URLSearchParams(window.location.search).get('queue') === 'awaitingMine')
  const [debouncedSearch, setDebouncedSearch] = useState(initialSearch.trim())
  const [searchResetVersion, setSearchResetVersion] = useState(0)
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [awaitingHumanReplyOnly, setAwaitingHumanReplyOnly] = useState(
    () => new URLSearchParams(window.location.search).get('queue') === 'awaitingMine',
  )
  const [archivedOnly, setArchivedOnly] = useState(false)
  const [conversationSort, setConversationSort] = useState<InboxConversationSort>('newest')
  const [conversationIdFilter, setConversationIdFilter] = useState(initialConversationId)

  // UI state
  const [clockNow, setClockNow] = useState(() => Date.now())
  const [mobilePane, setMobilePane] = useState<'queue' | 'thread'>(() =>
    initialConversationId ? 'thread' : 'queue',
  )
  const [filtersOpen, setFiltersOpen] = useState(false)

  // Internal refs
  const refreshSequence = useRef(0)
  const loadMoreRequestRef = useRef(false)
  const filtersMountedRef = useRef(false)
  const onRealtimeUpdateRef = useRef(onRealtimeUpdate)
  onRealtimeUpdateRef.current = onRealtimeUpdate

  // filtersRef — stabilizes filter values for async callbacks
  const filtersRef = useRef({
    conversationIdFilter,
    businessLineFilter,
    channelFilter,
    tagFilter,
    statusFilter,
    ownerFilter,
    mineOnly,
    debouncedSearch,
    unreadOnly,
    awaitingHumanReplyOnly,
    archivedOnly,
    conversationSort,
  })
  filtersRef.current = {
    conversationIdFilter,
    businessLineFilter,
    channelFilter,
    tagFilter,
    statusFilter,
    ownerFilter,
    mineOnly,
    debouncedSearch,
    unreadOnly,
    awaitingHumanReplyOnly,
    archivedOnly,
    conversationSort,
  }

  const refreshRef = useRef<(quiet?: boolean) => Promise<void>>(async () => {})

  // Keep unreadOnly in its ref (parent also has this ref; we share via input prop)
  unreadOnlyRef.current = unreadOnly

  // Clock ticker
  useEffect(() => {
    const timer = window.setInterval(() => setClockNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  // Sync global business line from search params
  useEffect(() => {
    setBusinessLineFilter(globalBusinessLineId)
    setChannelFilter('')
  }, [globalBusinessLineId])

  // Sync initialConversationId prop — skip if URL was updated by our own selectedId sync
  useEffect(() => {
    if (initialConversationId === selectedIdRef.current) return
    setConversationIdFilter(initialConversationId)
    setSelectedId(initialConversationId)
    setMobilePane(initialConversationId ? 'thread' : 'queue')
  }, [initialConversationId, setSelectedId])

  // Scroll conversation list to top on filter change
  useEffect(() => {
    if (conversationItemsRef.current) conversationItemsRef.current.scrollTop = 0
  }, [
    conversationIdFilter, businessLineFilter, channelFilter, tagFilter,
    statusFilter, ownerFilter, mineOnly, debouncedSearch,
    unreadOnly, awaitingHumanReplyOnly, archivedOnly, conversationSort,
    conversationItemsRef,
  ])

  const refresh = useCallback(
    async (quiet = false) => {
      const sequence = ++refreshSequence.current
      loadMoreRequestRef.current = false
      setLoadingMoreConversations(false)
      setLoadMoreConversationsError(false)
      if (!quiet) {
        setLoading(true)
        setError('')
      }
      const {
        conversationIdFilter,
        businessLineFilter,
        channelFilter,
        tagFilter,
        statusFilter,
        ownerFilter,
        mineOnly,
        debouncedSearch,
        unreadOnly,
        awaitingHumanReplyOnly,
        archivedOnly,
        conversationSort,
      } = filtersRef.current
      try {
        const result = await api.inbox.conversations({
          conversationId: conversationIdFilter || undefined,
          businessLineId: businessLineFilter || undefined,
          channelId: channelFilter || undefined,
          tagId: tagFilter || undefined,
          status: statusFilter || undefined,
          ownerUserId: ownerFilter || undefined,
          mineOnly,
          search: debouncedSearch || undefined,
          unreadOnly,
          awaitingHumanReplyOnly,
          archivedOnly,
          sort: conversationSort,
          limit: PAGE_SIZE,
          offset: 0,
        })
        if (sequence !== refreshSequence.current) return
        setConversations((current) => {
          if (!quiet) return result.data
          const conversationsById = new Map(
            [...current, ...result.data].map((conversation) => [conversation.id, conversation]),
          )
          return sortInboxConversations([...conversationsById.values()], conversationSort)
        })
        setConversationTotal(result.pagination.total)
        setHasMoreConversations(result.pagination.hasNextPage)
        if (quiet) setOffset((current) => Math.max(current, result.data.length))
        else setOffset(result.data.length)
        setSelectedId((current) => {
          if (quiet) return current
          if (result.data.some((conversation) => conversation.id === current)) {
            skipUnreadAutoSelect.current = false
            return current
          }
          if (skipUnreadAutoSelect.current) {
            skipUnreadAutoSelect.current = false
            return ''
          }
          return result.data[0]?.id ?? ''
        })
      } catch {
        if (sequence !== refreshSequence.current || quiet) return
        setError(t('inbox.loadFailed'))
      } finally {
        if (sequence === refreshSequence.current) setLoading(false)
      }
    },
    [t, skipUnreadAutoSelect, setSelectedId],
  )
  refreshRef.current = refresh

  const loadMoreConversations = useCallback(
    async (retry = false) => {
      if (
        loading ||
        loadingMoreConversations ||
        loadMoreRequestRef.current ||
        error ||
        (loadMoreConversationsError && !retry) ||
        !hasMoreConversations
      )
        return
      const sequence = refreshSequence.current
      const nextOffset = offset
      loadMoreRequestRef.current = true
      setLoadMoreConversationsError(false)
      setLoadingMoreConversations(true)
      const {
        conversationIdFilter,
        businessLineFilter,
        channelFilter,
        tagFilter,
        statusFilter,
        ownerFilter,
        mineOnly,
        debouncedSearch,
        unreadOnly,
        awaitingHumanReplyOnly,
        archivedOnly,
        conversationSort,
      } = filtersRef.current
      try {
        const result = await api.inbox.conversations({
          conversationId: conversationIdFilter || undefined,
          businessLineId: businessLineFilter || undefined,
          channelId: channelFilter || undefined,
          tagId: tagFilter || undefined,
          status: statusFilter || undefined,
          ownerUserId: ownerFilter || undefined,
          mineOnly,
          search: debouncedSearch || undefined,
          unreadOnly,
          awaitingHumanReplyOnly,
          archivedOnly,
          sort: conversationSort,
          limit: PAGE_SIZE,
          offset: nextOffset,
        })
        if (sequence !== refreshSequence.current) return
        setOffset(nextOffset + result.data.length)
        setConversations((current) => {
          const existingIds = new Set(current.map((conversation) => conversation.id))
          const additions = result.data.filter((conversation) => !existingIds.has(conversation.id))
          return [...current, ...additions]
        })
        setConversationTotal(result.pagination.total)
        setHasMoreConversations(result.pagination.hasNextPage)
      } catch {
        if (sequence === refreshSequence.current) setLoadMoreConversationsError(true)
      } finally {
        if (sequence === refreshSequence.current) {
          loadMoreRequestRef.current = false
          setLoadingMoreConversations(false)
        }
      }
    },
    [loading, loadingMoreConversations, error, loadMoreConversationsError, offset, hasMoreConversations],
  )

  // Intersection observer for infinite scroll sentinel
  useEffect(() => {
    const sentinel = loadMoreConversationsRef.current
    const root = conversationItemsRef.current
    if (
      !sentinel ||
      !root ||
      loading ||
      loadingMoreConversations ||
      error ||
      loadMoreConversationsError ||
      !hasMoreConversations
    )
      return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMoreConversations()
      },
      { root, rootMargin: '160px 0px' },
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [
    loading, loadingMoreConversations, error, loadMoreConversationsError,
    offset, hasMoreConversations, conversationTotal, loadMoreConversations,
    loadMoreConversationsRef, conversationItemsRef,
  ])

  // Initial load
  useEffect(() => {
    void refresh()
  }, [refresh])

  // Re-fetch on filter changes (skip on mount since refresh() above handles it)
  useEffect(() => {
    if (!filtersMountedRef.current) {
      filtersMountedRef.current = true
      return
    }
    void refresh()
  }, [
    conversationIdFilter, businessLineFilter, channelFilter, tagFilter,
    statusFilter, ownerFilter, mineOnly, debouncedSearch,
    unreadOnly, awaitingHumanReplyOnly, archivedOnly, conversationSort, refresh,
  ])

  // SSE / polling for real-time updates
  useEffect(() => {
    let active = true
    let stream: EventSource | null = null

    const refreshOnConnect = () => {
      if (document.visibilityState !== 'visible') return
      onRealtimeUpdateRef.current?.()
      void refreshRef.current(true)
      refreshMessagesRef.current()
    }

    const safetyRefresh = window.setInterval(() => {
      if (stream && stream.readyState === EventSource.OPEN) return
      refreshOnConnect()
    }, INBOX_REALTIME_REFRESH_INTERVAL_MS)

    const refreshOnConversationUpdate = (event: Event) => {
      if (document.visibilityState !== 'visible') return
      onRealtimeUpdateRef.current?.()
      void refreshRef.current(true)
      try {
        if (!(event instanceof MessageEvent) || typeof event.data !== 'string') return
        const parsed: unknown = JSON.parse(event.data)
        const update = inboxStreamUpdateSchema.safeParse(parsed)
        if (update.success && update.data.conversationId === selectedIdRef.current) {
          refreshMessagesRef.current()
        }
      } catch {
        /* Ignore malformed event data; the next update will retry the refresh. */
      }
    }

    const refreshOnReturn = () => {
      if (document.visibilityState === 'visible') refreshOnConnect()
    }

    document.addEventListener('visibilitychange', refreshOnReturn)

    void api.inbox
      .subscribe()
      .then((connection) => {
        if (!active) {
          connection.close()
          return
        }
        stream = connection
        stream.addEventListener('ready', refreshOnConnect)
        stream.addEventListener('conversation.updated', refreshOnConversationUpdate)
        stream.addEventListener('conversation.presence', (event) => {
          try {
            if (!(event instanceof MessageEvent) || typeof event.data !== 'string') return
            const parsed: unknown = JSON.parse(event.data)
            const presence = inboxPresenceEventSchema.safeParse(parsed)
            if (!presence.success || presence.data.conversationId !== selectedIdRef.current) return
            if (presenceTimerRef.current !== null) window.clearTimeout(presenceTimerRef.current)
            const nextState =
              presence.data.state === 'composing' || presence.data.state === 'recording'
                ? presence.data.state
                : null
            setPresenceState(nextState)
            if (nextState) {
              presenceTimerRef.current = window.setTimeout(() => setPresenceState(null), 10000)
            }
          } catch {
            /* Ignore malformed transient presence data. */
          }
        })
      })
      .catch(refreshOnConnect)

    return () => {
      active = false
      stream?.close()
      window.clearInterval(safetyRefresh)
      if (presenceTimerRef.current !== null) window.clearTimeout(presenceTimerRef.current)
      document.removeEventListener('visibilitychange', refreshOnReturn)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Derived values
  const hasConversationFilters = Boolean(
    conversationIdFilter || businessLineFilter || channelFilter || tagFilter ||
    statusFilter || ownerFilter || mineOnly || unreadOnly || awaitingHumanReplyOnly || archivedOnly || debouncedSearch,
  )
  const activeAdvancedFilterCount = [
    businessLineFilter, channelFilter, tagFilter, statusFilter, ownerFilter,
    unreadOnly ? 'unread' : '', conversationIdFilter,
    mineOnly ? 'mine' : '', awaitingHumanReplyOnly ? 'awaiting' : '',
    archivedOnly ? 'archived' : '',
    conversationSort !== 'newest' ? conversationSort : '',
  ].filter(Boolean).length

  const quickView: InboxQuickView =
    awaitingHumanReplyOnly && mineOnly
      ? 'awaitingMine'
      : awaitingHumanReplyOnly
      ? 'awaiting'
      : statusFilter === 'open'
      ? 'open'
      : unreadOnly
      ? 'unread'
      : mineOnly
      ? 'mine'
      : ownerFilter === 'unassigned'
      ? 'unassigned'
      : 'all'

  const applyQuickView = (view: InboxQuickView) => {
    setUnreadOnly(view === 'unread')
    setAwaitingHumanReplyOnly(view === 'awaiting' || view === 'awaitingMine')
    setMineOnly(view === 'mine' || view === 'awaitingMine')
    setOwnerFilter(view === 'unassigned' ? 'unassigned' : '')
    setStatusFilter(view === 'open' ? 'open' : '')
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      next.delete('queue')
      return next
    })
  }

  const clearConversationFilters = () => {
    setConversationIdFilter('')
    setDebouncedSearch('')
    setSearchResetVersion((version) => version + 1)
    setStatusFilter('')
    setOwnerFilter('')
    setMineOnly(false)
    setUnreadOnly(false)
    setAwaitingHumanReplyOnly(false)
    setArchivedOnly(false)
    setBusinessLineFilter('')
    setChannelFilter('')
    setTagFilter('')
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      next.delete('queue')
      return next
    })
  }

  return {
    conversations,
    setConversations,
    conversationTotal,
    loading,
    error,
    loadingMoreConversations,
    loadMoreConversationsError,
    businessLineFilter,
    setBusinessLineFilter,
    channelFilter,
    setChannelFilter,
    tagFilter,
    setTagFilter,
    statusFilter: statusFilter as string,
    setStatusFilter: setStatusFilter as React.Dispatch<React.SetStateAction<string>>,
    ownerFilter,
    setOwnerFilter,
    mineOnly,
    setMineOnly,
    debouncedSearch,
    setDebouncedSearch,
    searchResetVersion,
    setSearchResetVersion,
    unreadOnly,
    setUnreadOnly,
    awaitingHumanReplyOnly,
    setAwaitingHumanReplyOnly,
    archivedOnly,
    setArchivedOnly,
    conversationSort,
    setConversationSort,
    conversationIdFilter,
    setConversationIdFilter,
    quickView,
    hasConversationFilters,
    activeAdvancedFilterCount,
    applyQuickView,
    clearConversationFilters,
    refresh,
    refreshRef,
    loadMoreConversations,
    filtersRef,
    clockNow,
    mobilePane,
    setMobilePane,
    filtersOpen,
    setFiltersOpen,
  }
}
