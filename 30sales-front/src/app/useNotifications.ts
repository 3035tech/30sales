import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../lib/api/api'
import type { UserNotificationDto } from '../lib/api/contracts'
import { USER_NOTIFICATION_TYPE } from '../lib/api/notificationConstants'
import type { Page } from './navigation'

export function useNotifications({
  organizationId,
  onNavigate,
}: {
  organizationId: string | null | undefined
  onNavigate: (page: Page, query?: Record<string, string | null | undefined>) => void
}) {
  const [notifications, setNotifications] = useState<UserNotificationDto[]>([])
  const [notificationToast, setNotificationToast] = useState<UserNotificationDto | null>(null)
  const [notificationToastQueue, setNotificationToastQueue] = useState<UserNotificationDto[]>([])
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0)
  const [unreadConversationCount, setUnreadConversationCount] = useState(0)
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const [notificationsError, setNotificationsError] = useState(false)
  const [notificationsActionError, setNotificationsActionError] = useState(false)
  const [notificationOpenError, setNotificationOpenError] = useState(false)
  const [notificationsLoading, setNotificationsLoading] = useState(false)
  const [markingNotificationsRead, setMarkingNotificationsRead] = useState(false)
  const notificationMenuRef = useRef<HTMLDivElement>(null)
  const notificationsLoadedRef = useRef(false)
  const notificationIdsRef = useRef<Set<string>>(new Set())
  const notificationRefreshRevision = useRef(0)
  const unreadConversationRefreshRevision = useRef(0)
  const notificationScopeRevision = useRef(0)
  const notificationRequestId = useRef(0)
  const notificationRequestsInFlight = useRef(new Map<string, number>())
  const requestNotificationRefreshRef = useRef<() => void>(() => {})
  const requestUnreadConversationRefreshRef = useRef<() => void>(() => {})
  const onNavigateRef = useRef(onNavigate)
  onNavigateRef.current = onNavigate

  const clearNotificationScope = useCallback(() => {
    notificationScopeRevision.current += 1
    notificationRefreshRevision.current += 1
    unreadConversationRefreshRevision.current += 1
    notificationRequestsInFlight.current.clear()
    notificationsLoadedRef.current = false
    notificationIdsRef.current = new Set()
    setNotifications([])
    setNotificationToast(null)
    setNotificationToastQueue([])
    setUnreadNotificationCount(0)
    setUnreadConversationCount(0)
    setNotificationsOpen(false)
    setNotificationsError(false)
    setNotificationsActionError(false)
    setNotificationOpenError(false)
    setNotificationsLoading(false)
    setMarkingNotificationsRead(false)
  }, [])

  useEffect(() => {
    if (!notificationsOpen) return
    const closeOnOutsidePress = (event: PointerEvent) => {
      if (event.target instanceof Node && !notificationMenuRef.current?.contains(event.target)) setNotificationsOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setNotificationsOpen(false)
      notificationMenuRef.current?.querySelector('button')?.focus()
    }
    document.addEventListener('pointerdown', closeOnOutsidePress)
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePress)
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [notificationsOpen])

  useEffect(() => {
    if (!organizationId) return
    let active = true
    const refreshUnreadConversations = () => {
      const revision = ++unreadConversationRefreshRevision.current
      api.inbox.unreadCount().then(({ count }) => {
        if (active && revision === unreadConversationRefreshRevision.current) setUnreadConversationCount(count)
      }).catch(() => {})
    }
    requestUnreadConversationRefreshRef.current = refreshUnreadConversations
    const refresh = () => {
      if (!organizationId || document.visibilityState !== 'visible') return
      refreshUnreadConversations()
      if (notificationRequestsInFlight.current.has(organizationId)) return
      const requestId = ++notificationRequestId.current
      notificationRequestsInFlight.current.set(organizationId, requestId)
      const revision = ++notificationRefreshRevision.current
      if (!notificationsLoadedRef.current) setNotificationsLoading(true)
      api.notifications.list(50).then((page) => {
        if (active && revision === notificationRefreshRevision.current) {
          if (notificationsLoadedRef.current) {
            const newNotifications = page.data.filter((notification) => !notificationIdsRef.current.has(notification.id)).reverse()
            if (newNotifications.length > 0) setNotificationToastQueue((queue) => [...queue, ...newNotifications])
          }
          notificationIdsRef.current = new Set(page.data.map((notification) => notification.id))
          setNotifications(page.data); setUnreadNotificationCount(page.unreadCount); setNotificationsError(false); notificationsLoadedRef.current = true
        }
      }).catch(() => { if (active && revision === notificationRefreshRevision.current) setNotificationsError(true) }).finally(() => {
        if (notificationRequestsInFlight.current.get(organizationId) === requestId) notificationRequestsInFlight.current.delete(organizationId)
        if (active && revision === notificationRefreshRevision.current) setNotificationsLoading(false)
      })
    }
    requestNotificationRefreshRef.current = refresh
    refresh()
    const interval = window.setInterval(refresh, 60_000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      active = false
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', refresh)
      requestNotificationRefreshRef.current = () => {}
      requestUnreadConversationRefreshRef.current = () => {}
    }
  }, [organizationId])

  useEffect(() => {
    if (notificationToast || notificationToastQueue.length === 0) return
    setNotificationToast(notificationToastQueue[0])
    setNotificationToastQueue((queue) => queue.slice(1))
  }, [notificationToast, notificationToastQueue])

  useEffect(() => {
    if (!notificationToast) return
    const timeout = window.setTimeout(() => setNotificationToast(null), notificationToast.notificationType === USER_NOTIFICATION_TYPE.inboxNewMessage ? 9000 : 7000)
    return () => window.clearTimeout(timeout)
  }, [notificationToast])

  const markAllNotificationsRead = async () => {
    if (markingNotificationsRead || unreadNotificationCount === 0) return
    const scopeRevision = notificationScopeRevision.current
    setMarkingNotificationsRead(true)
    setNotificationsActionError(false)
    try {
      await api.notifications.markAllRead()
      if (scopeRevision !== notificationScopeRevision.current) return
      notificationRefreshRevision.current += 1
      setNotifications([])
      setNotificationToast(null)
      setNotificationToastQueue([])
      setUnreadNotificationCount(0)
      setNotificationsError(false)
      notificationsLoadedRef.current = true
    } catch { if (scopeRevision === notificationScopeRevision.current) setNotificationsActionError(true) }
    finally { setMarkingNotificationsRead(false) }
  }

  const openNotification = async (notification: UserNotificationDto) => {
    const scopeRevision = notificationScopeRevision.current
    setNotificationOpenError(false)
    const isQuotaNotification = notification.notificationType === USER_NOTIFICATION_TYPE.assistantOpenAiQuotaExhausted || notification.notificationType === USER_NOTIFICATION_TYPE.assistantAnthropicQuotaExhausted
    if (isQuotaNotification) {
      setNotificationsOpen(false)
      onNavigateRef.current('assistant', { businessLineId: null })
      try { await api.notifications.markRead(notification.id); if (scopeRevision !== notificationScopeRevision.current) return; notificationRefreshRevision.current += 1; setNotifications((items) => items.filter((item) => item.id !== notification.id)); setUnreadNotificationCount((count) => Math.max(0, count - 1)) } catch { if (scopeRevision === notificationScopeRevision.current) setNotificationOpenError(true) }
      return
    }
    const hasDestination = Boolean(notification.taskId || notification.handoffId || notification.opportunityId || notification.channelId || notification.conversationId)
    if (!hasDestination) { setNotificationOpenError(true); return }
    setNotificationsOpen(false)
    if (notification.taskId) onNavigateRef.current('tasks', { businessLineId: null, taskId: notification.taskId })
    else if (notification.handoffId) onNavigateRef.current('handoffs', { businessLineId: null, handoffId: notification.handoffId, status: notification.notificationType === 'handoff_returned' ? 'returned' : 'accepted' })
    else if (notification.opportunityId) onNavigateRef.current('pipeline', { businessLineId: null, opportunityId: notification.opportunityId })
    else if (notification.channelId) onNavigateRef.current('channels', { businessLineId: null })
    else if (notification.conversationId) onNavigateRef.current('inbox', { businessLineId: null, conversationId: notification.conversationId })
    try {
      await api.notifications.markRead(notification.id)
      if (scopeRevision !== notificationScopeRevision.current) return
      notificationRefreshRevision.current += 1
      setNotifications((items) => items.filter((item) => item.id !== notification.id))
      setUnreadNotificationCount((count) => Math.max(0, count - 1))
    } catch { if (scopeRevision === notificationScopeRevision.current) setNotificationOpenError(true) }
  }

  return {
    notifications,
    notificationToast,
    setNotificationToast,
    unreadNotificationCount,
    unreadConversationCount,
    notificationsOpen,
    setNotificationsOpen,
    notificationsError,
    notificationsActionError,
    notificationOpenError,
    notificationsLoading,
    markingNotificationsRead,
    notificationMenuRef,
    requestNotificationRefreshRef,
    requestUnreadConversationRefreshRef,
    clearNotificationScope,
    markAllNotificationsRead,
    openNotification,
  }
}
