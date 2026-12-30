import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ArrowRight, BarChart3, Bell, Building2, ListTodo, MessageSquareText, TrendingUp, UserRoundCheck, Users, ShieldCheck, Database, CalendarClock, Briefcase, Radio, Bot, Menu, X, ChevronDown, PanelLeftClose, PanelLeftOpen, LogOut, UserRound, Search, Repeat2, FlaskConical } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { WorkspaceState } from './components/ui/WorkspaceState'
import { WorkspaceErrorBoundary } from './components/ui/AppLoadErrorBoundary'
import { Button } from './components/ui/Button'
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRoot, DropdownMenuSeparator, DropdownMenuTrigger } from './components/ui/DropdownMenu'
import { SelectField } from './components/ui/FormControls'
import { Breadcrumbs } from './components/ui/Breadcrumbs'
import { api } from './lib/api/api'
import { formatOperationDateTime } from './lib/dateTime'
import type { BusinessLineDto, SessionDto } from './lib/api/contracts'
import { USER_NOTIFICATION_TYPE } from './lib/api/notificationConstants'
import { breadcrumbGroupKeys, navigationGroupForPage, navigationPageGroups, pagePaths, pagesByPath, pageTranslationKeys, roleDefaultPages, rolePages, type NavigationGroup, type Page } from './app/navigation'
import { useNotifications } from './app/useNotifications'
import { isErrorNotification, notificationTitleKeys } from './app/notifications'
import { setPlatformOrganizationContext } from './lib/api/client'
import i18n, { changeLocale } from './lib/i18n'
import { getOrganizationRoles, ORGANIZATION_PROFILE_UPDATE_ROLES, ORGANIZATION_ROLE, ORGANIZATION_SEGMENT_MANAGEMENT_ROLES, PLATFORM_ROLE } from './lib/authorizationConstants'
import './App.css'
import './polish.css'

const TeamSettings = lazy(() => import('./features/TeamSettings').then((module) => ({ default: module.TeamSettings })))
const LeadsWorkspace = lazy(() => import('./features/LeadsWorkspace').then((module) => ({ default: module.LeadsWorkspace })))
const TasksWorkspace = lazy(() => import('./features/TasksWorkspace').then((module) => ({ default: module.TasksWorkspace })))
const HandoffsWorkspace = lazy(() => import('./features/HandoffsWorkspace').then((module) => ({ default: module.HandoffsWorkspace })))
const PipelineWorkspace = lazy(() => import('./features/PipelineWorkspace').then((module) => ({ default: module.PipelineWorkspace })))
const InboxWorkspace = lazy(() => import('./features/inbox/InboxWorkspace').then((module) => ({ default: module.InboxWorkspace })))
const AuditWorkspace = lazy(() => import('./features/AuditWorkspace').then((module) => ({ default: module.AuditWorkspace })))
const ImportsWorkspace = lazy(() => import('./features/ImportsWorkspace').then((module) => ({ default: module.ImportsWorkspace })))
const TodayWorkspace = lazy(() => import('./features/TodayWorkspace').then((module) => ({ default: module.TodayWorkspace })))
const FunnelReportWorkspace = lazy(() => import('./features/FunnelReportWorkspace').then((module) => ({ default: module.FunnelReportWorkspace })))
const AccountsWorkspace = lazy(() => import('./features/AccountsWorkspace').then((module) => ({ default: module.AccountsWorkspace })))
const CloserQueueWorkspace = lazy(() => import('./features/CloserQueueWorkspace').then((module) => ({ default: module.CloserQueueWorkspace })))
const ChannelsWorkspace = lazy(() => import('./features/ChannelsWorkspace').then((module) => ({ default: module.ChannelsWorkspace })))
const AssistantSettingsWorkspace = lazy(() => import('./features/AssistantSettingsWorkspace').then((module) => ({ default: module.AssistantSettingsWorkspace })))
const AssistantSimulatorWorkspace = lazy(() => import('./features/AssistantSimulatorWorkspace').then((module) => ({ default: module.AssistantSimulatorWorkspace })))
const CloserSlaSettingsWorkspace = lazy(() => import('./features/CloserSlaSettingsWorkspace').then((module) => ({ default: module.CloserSlaSettingsWorkspace })))
const PipelineStagesWorkspace = lazy(() => import('./features/PipelineStagesWorkspace').then((module) => ({ default: module.PipelineStagesWorkspace })))
const PlatformWorkspace = lazy(() => import('./features/PlatformWorkspace').then((module) => ({ default: module.PlatformWorkspace })))
const BusinessLinesWorkspace = lazy(() => import('./features/BusinessLinesWorkspace').then((module) => ({ default: module.BusinessLinesWorkspace })))
const FollowUpSequencesWorkspace = lazy(() => import('./features/FollowUpSequencesWorkspace').then((module) => ({ default: module.FollowUpSequencesWorkspace })))
const PlatformOrganizationPicker = lazy(() => import('./features/PlatformOrganizationPicker').then((module) => ({ default: module.PlatformOrganizationPicker })))
const LoginWorkspace = lazy(() => import('./features/LoginWorkspace').then((module) => ({ default: module.LoginWorkspace })))
const UserProfileWorkspace = lazy(() => import('./features/UserProfileWorkspace').then((module) => ({ default: module.UserProfileWorkspace })))
const GlobalSearch = lazy(() => import('./features/GlobalSearch').then((module) => ({ default: module.GlobalSearch })))

const EMPTY_BUSINESS_LINES: BusinessLineDto[] = []
export default function App() {
  const { t } = useTranslation()
  const location = useLocation()
  const navigate = useNavigate()
  const [current, setCurrent] = useState<SessionDto | null>(null)
  const [businessLinesResult, setBusinessLinesResult] = useState<{ organizationId: string; data: BusinessLineDto[]; failed: boolean } | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const page = pagesByPath[location.pathname] ?? 'home'
  const activeRole = current?.activeOrganizationRole ?? ''
  const activeRoles = useMemo(() => getOrganizationRoles(activeRole), [activeRole])
  const canViewAllBusinessLines = useMemo(() => activeRoles.some((role) => ORGANIZATION_SEGMENT_MANAGEMENT_ROLES.some((managerRole) => managerRole === role)), [activeRoles])
  const canManageSegments = useMemo(() => activeRoles.some((role) => ORGANIZATION_SEGMENT_MANAGEMENT_ROLES.some((managementRole) => managementRole === role)), [activeRoles])
  const canUpdateAccountProfile = useMemo(() => activeRoles.some((role) => ORGANIZATION_PROFILE_UPDATE_ROLES.some((updateRole) => updateRole === role)), [activeRoles])
  const activeDefaultPage = useMemo(() => activeRoles.map((role) => roleDefaultPages[role]).find((defaultPage) => defaultPage !== undefined) ?? 'home', [activeRoles])
  const allowedPages = useMemo(() => [...new Set(activeRoles.flatMap((role) => rolePages[role] ?? []))], [activeRoles])
  const canViewPage = useCallback((target: Page) => target === 'profile' || Boolean(current?.platformOrganizationContext || allowedPages.includes(target)), [current?.platformOrganizationContext, allowedPages])
  const canViewCurrentPage = canViewPage(page)
  const breadcrumbItems = page === 'home'
    ? []
    : [
      { label: t('common.breadcrumbRoot'), href: pagePaths[activeDefaultPage] },
      { label: t(breadcrumbGroupKeys[page] ?? 'common.navGroups.daily') },
      ...(page === 'pipelineStages' ? [{ label: t('common.pipelineNav'), href: pagePaths.pipeline }] : []),
    ]
  const searchParams = new URLSearchParams(location.search)
  const businessLinesOrganizationId = current?.activeOrganizationId ?? current?.platformOrganization?.id ?? ''
  const businessLinesLoaded = !businessLinesOrganizationId || businessLinesResult?.organizationId === businessLinesOrganizationId
  const allBusinessLines = businessLinesResult?.organizationId === businessLinesOrganizationId ? businessLinesResult.data : EMPTY_BUSINESS_LINES
  const businessLines = useMemo(() => allBusinessLines.filter((line) => line.status === 'active'), [allBusinessLines])
  const businessLinesLoadFailed = businessLinesResult?.organizationId === businessLinesOrganizationId && businessLinesResult.failed
  const leadSearchSeed = page === 'leads' ? searchParams.get('search') ?? '' : ''
  const inboxSearchSeed = page === 'inbox' ? searchParams.get('search') ?? '' : ''
  const inboxConversationSeed = page === 'inbox' ? searchParams.get('conversationId') ?? '' : ''
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [navigationCollapsed, setNavigationCollapsed] = useState(false)
  const [expandedNavigationGroups, setExpandedNavigationGroups] = useState<Set<NavigationGroup>>(() => new Set(Object.keys(navigationPageGroups) as NavigationGroup[]))
  const [changingOrganization, setChangingOrganization] = useState(false)
  const [organizationSwitchError, setOrganizationSwitchError] = useState(false)
  const activeBusinessLineId = searchParams.get('businessLineId') ?? ''
  useEffect(() => {
    const activeGroup = navigationGroupForPage(page)
    if (activeGroup) setExpandedNavigationGroups((groups) => groups.has(activeGroup) ? groups : new Set(groups).add(activeGroup))
  }, [page])

  const toggleNavigationGroup = (group: NavigationGroup) => {
    setExpandedNavigationGroups((groups) => {
      const nextGroups = new Set(groups)
      if (nextGroups.has(group)) nextGroups.delete(group)
      else nextGroups.add(group)
      return nextGroups
    })
  }

  const navigateToPage = useCallback((targetPage: Page, query: Record<string, string | null | undefined> = {}, options: { replace?: boolean } = {}) => {
    const params = new URLSearchParams()
    const lineId = query.businessLineId === undefined ? activeBusinessLineId : query.businessLineId ?? ''
    if (lineId) params.set('businessLineId', lineId)
    Object.entries(query).forEach(([key, value]) => { if (value) params.set(key, value) })
    const queryString = params.toString()
    navigate({ pathname: pagePaths[targetPage], search: queryString ? `?${queryString}` : '' }, options)
    setMobileMenuOpen(false)
  }, [activeBusinessLineId, navigate])

  const { notifications, notificationToast, setNotificationToast, unreadNotificationCount, unreadConversationCount, notificationsOpen, setNotificationsOpen, notificationsError, notificationsActionError, notificationOpenError, notificationsLoading, markingNotificationsRead, notificationMenuRef, requestNotificationRefreshRef, requestUnreadConversationRefreshRef, clearNotificationScope, markAllNotificationsRead, openNotification } = useNotifications({ organizationId: current?.activeOrganizationId, onNavigate: navigateToPage })

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stableOnConversationRead = useCallback(() => requestUnreadConversationRefreshRef.current(), [])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stableOnRealtimeUpdate = useCallback(() => requestUnreadConversationRefreshRef.current(), [])

  useEffect(() => {
    api.session.get().then((session) => {
      if (!session.platformOrganizationContext) setPlatformOrganizationContext(null)
      setCurrent(session)
    }).catch(() => setError('authRequired')).finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    if (!businessLinesOrganizationId) return
    let active = true
    api.businessLines.list().then((result) => { if (active) setBusinessLinesResult({ organizationId: businessLinesOrganizationId, data: result.data, failed: false }) })
      .catch(() => { if (active) setBusinessLinesResult({ organizationId: businessLinesOrganizationId, data: [], failed: true }) })
    return () => { active = false }
  }, [businessLinesOrganizationId])

  useEffect(() => {
    if (businessLinesLoaded && activeBusinessLineId && !businessLines.some((line) => line.id === activeBusinessLineId)) {
      const params = new URLSearchParams(location.search)
      params.delete('businessLineId')
      navigate({ pathname: location.pathname, search: params.toString() ? `?${params}` : '' }, { replace: true })
    }
  }, [activeBusinessLineId, businessLines, businessLinesLoaded, location.pathname, location.search, navigate])

  useEffect(() => {
    if (!businessLinesLoaded || canViewAllBusinessLines || activeBusinessLineId || businessLines.length === 0) return
    const params = new URLSearchParams(location.search)
    params.set('businessLineId', businessLines[0].id)
    navigate({ pathname: location.pathname, search: `?${params}` }, { replace: true })
  }, [activeBusinessLineId, businessLines, businessLinesLoaded, canViewAllBusinessLines, location.pathname, location.search, navigate])

  useEffect(() => {
    if (!businessLinesLoaded || !canViewAllBusinessLines || activeBusinessLineId || businessLines.length === 0) return
    const storageKey = `lastBusinessLineId_${businessLinesOrganizationId}`
    const stored = localStorage.getItem(storageKey)
    if (stored && businessLines.some((line) => line.id === stored)) {
      const params = new URLSearchParams(location.search)
      params.set('businessLineId', stored)
      navigate({ pathname: location.pathname, search: `?${params}` }, { replace: true })
    }
  }, [activeBusinessLineId, businessLines, businessLinesLoaded, businessLinesOrganizationId, canViewAllBusinessLines, location.pathname, location.search, navigate])

  useEffect(() => {
    if (!activeBusinessLineId || !businessLinesOrganizationId) return
    localStorage.setItem(`lastBusinessLineId_${businessLinesOrganizationId}`, activeBusinessLineId)
  }, [activeBusinessLineId, businessLinesOrganizationId])

  useEffect(() => {
    if (!current) return
    if (location.pathname === '/platform' && current.user.platformRole === PLATFORM_ROLE.superAdmin) return
    if (!pagesByPath[location.pathname] || !canViewCurrentPage) navigate(pagePaths[activeDefaultPage], { replace: true })
  }, [activeDefaultPage, canViewCurrentPage, current, location.pathname, navigate])

  useEffect(() => {
    if (!mobileMenuOpen) return
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setMobileMenuOpen(false) }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [mobileMenuOpen])

  useEffect(() => {
    if (!current?.activeOrganizationId) return
    const handler = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === 'k') {
        event.preventDefault()
        setSearchOpen((open) => !open)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [current?.activeOrganizationId])

  const chooseOrganization = async (organizationId: string) => {
    if (organizationId === current?.activeOrganizationId || changingOrganization) return
    setChangingOrganization(true)
    setOrganizationSwitchError(false)
    try {
      if (current?.platformOrganizationContext) setPlatformOrganizationContext(null)
      const result = await api.auth.setActiveOrganization(organizationId)
      if (result.error) throw new Error('Organization switch failed')
      const refreshedSession = await api.session.get()
      setCurrent(refreshedSession)
      clearNotificationScope()
      const defaultRoles = getOrganizationRoles(refreshedSession.activeOrganizationRole)
      const defaultPage = defaultRoles.map((role) => roleDefaultPages[role]).find((candidate) => candidate !== undefined) ?? 'home'
      navigateToPage(defaultPage, {}, { replace: true })
      setMobileMenuOpen(false)
    } catch {
      if (current?.platformOrganizationContext && current.platformOrganization) setPlatformOrganizationContext(current.platformOrganization.id)
      setOrganizationSwitchError(true)
    } finally {
      setChangingOrganization(false)
    }
  }

  const openPlatformOrganization = async (organizationId: string): Promise<boolean> => {
    if (changingOrganization) return false
    setChangingOrganization(true)
    setOrganizationSwitchError(false)
    const previousPlatformOrganizationId = current?.platformOrganizationContext ? current.platformOrganization?.id ?? null : null
    try {
      await api.platform.accessOrganization(organizationId)
      setPlatformOrganizationContext(organizationId)
      const refreshedSession = await api.session.get()
      if (!refreshedSession.platformOrganizationContext || refreshedSession.activeOrganizationId !== organizationId) throw new Error('Company context was not authorized')
      setCurrent(refreshedSession)
      clearNotificationScope()
      navigate(pagePaths.home, { replace: true })
      return true
    } catch {
      setPlatformOrganizationContext(previousPlatformOrganizationId)
      setOrganizationSwitchError(true)
      return false
    } finally {
      setChangingOrganization(false)
    }
  }

  const returnToPlatformConsole = () => {
    clearNotificationScope()
    setPlatformOrganizationContext(null)
    navigate('/platform')
    setMobileMenuOpen(false)
    void api.session.get().then(setCurrent).catch(() => setOrganizationSwitchError(true))
  }

  const activeOrganization = current?.organizations.find((organization) => organization.id === current.activeOrganizationId) ?? current?.platformOrganization ?? null
  const toggleLocale = () => { void changeLocale(i18n.language === 'pt-BR' ? 'en' : 'pt-BR') }

  const chooseBusinessLine = (businessLineId: string) => {
    const params = new URLSearchParams(location.search)
    if (businessLineId) params.set('businessLineId', businessLineId)
    else params.delete('businessLineId')
    navigate({ pathname: location.pathname, search: params.toString() ? `?${params}` : '' })
  }

  if (loading) return <main className="access-shell">
    <section className="access-card access-loading" aria-label={t('common.workspace')}>
      <div className="access-brand"><img src="/brand-kit/logos/logo-default.svg" alt="30Sales" /></div>
      <WorkspaceState kind="loading" compact message={t('common.loading')} />
    </section>
  </main>

  if (error || !current) return <main className="access-shell">
    <section className="access-card" aria-labelledby="access-title">
      <div className="access-brand"><img src="/brand-kit/logos/logo-default.svg" alt="30Sales" /></div>
      <p className="eyebrow">{t('home.accessEyebrow')}</p>
      <Suspense fallback={<WorkspaceState kind="loading" compact message={t('common.loading')} />}><LoginWorkspace onError={setError} twoFactorChallenge={location.pathname === '/two-factor'} /></Suspense>
      {error !== 'authRequired' && error && <p className="access-error" role="alert">{error}</p>}
    </section>
  </main>

  const isPlatformAdmin = current.user.platformRole === PLATFORM_ROLE.superAdmin
  const hasActiveMembership = current.activeOrganizationId !== null && current.organizations.some((organization) => organization.id === current.activeOrganizationId)
  if (isPlatformAdmin && (location.pathname === '/platform' || (!hasActiveMembership && !current.platformOrganizationContext))) return <Suspense fallback={<WorkspaceState kind="loading" compact message={t('common.loading')} />}><PlatformWorkspace user={current.user} organizations={current.organizations} activeOrganizationId={current.platformOrganizationContext ? current.platformOrganization?.id ?? null : null} activeOrganizationName={current.platformOrganizationContext ? current.platformOrganization?.name ?? '' : ''} platformOrganizationContext={current.platformOrganizationContext} onOpenOrganization={(organizationId) => void chooseOrganization(organizationId)} onSelectOrganization={openPlatformOrganization} onSignOut={async () => { setPlatformOrganizationContext(null); await api.auth.signOut(); window.location.reload() }} /></Suspense>

  if (!current.activeOrganizationId) return <main className="access-shell">
    <section className="access-card" aria-labelledby="access-title">
      <div className="access-brand"><img src="/brand-kit/logos/logo-default.svg" alt="30Sales" /></div>
      <p className="eyebrow">{t('home.chooseEyebrow')}</p>
      <h1 id="access-title">{t('home.chooseTitle')}</h1>
      <p className="muted">{t('home.chooseHint')}</p>
      <div className="org-list">{current.organizations.map((organization) => <Button key={organization.id} onClick={() => void chooseOrganization(organization.id)} disabled={changingOrganization}>
        <Building2 size={18} aria-hidden="true" /><span>{organization.name}<small>{organization.slug}</small></span><ArrowRight size={17} aria-hidden="true" />
      </Button>)}</div>
      {organizationSwitchError && <p className="access-error" role="alert">{t('errors.requestFailed')}</p>}
    </section>
  </main>

  return <main className={`shell${navigationCollapsed ? ' navigation-collapsed' : ''}`}>
    <aside className="rail">
      <div className="rail-brand-row"><div className="brand"><img className="brand-wordmark" src="/brand-kit/logos/logo-default.svg" alt="30Sales" /></div>
        <Button className="desktop-nav-toggle" type="button" aria-label={t(navigationCollapsed ? 'common.expandSidebar' : 'common.collapseSidebar')} aria-controls="primary-navigation" aria-expanded={!navigationCollapsed} onClick={() => setNavigationCollapsed((collapsed) => !collapsed)}>
          {navigationCollapsed ? <PanelLeftOpen size={18} aria-hidden="true" /> : <PanelLeftClose size={18} aria-hidden="true" />}
        </Button>
      </div>
      <Button className="mobile-nav-toggle" type="button" aria-label={t(mobileMenuOpen ? 'common.closeNavigation' : 'common.openNavigation')} aria-controls="primary-navigation" aria-expanded={mobileMenuOpen} onClick={() => setMobileMenuOpen((open) => !open)}>
        {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
      </Button>
      <nav id="primary-navigation" className={`nav-items ${mobileMenuOpen ? 'open' : ''}`} aria-label={t('common.workspace')} onClick={() => setMobileMenuOpen(false)}>
        {navigationPageGroups.daily.some(canViewPage) && <div className="nav-group" role="group" aria-label={t('common.navGroups.daily')}>
          <Button className={`nav-group-toggle ${navigationGroupForPage(page) === 'daily' ? 'current' : ''}`} data-compact-label="R" title={t('common.navGroups.daily')} aria-expanded={expandedNavigationGroups.has('daily')} aria-controls="nav-group-daily" onClick={(event) => { event.stopPropagation(); toggleNavigationGroup('daily') }}><span>{t('common.navGroups.daily')}</span><ChevronDown size={15} aria-hidden="true" /></Button>
          <div className="nav-group-links" id="nav-group-daily" hidden={!expandedNavigationGroups.has('daily')}>
            {canViewPage('home') && <Button className={`nav ${page === 'home' ? 'active' : ''}`} aria-current={page === 'home' ? 'page' : undefined} onMouseEnter={() => void import('./features/TodayWorkspace')} onClick={() => navigateToPage('home')}><CalendarClock size={18} />{t('common.home')}</Button>}
            {canViewPage('tasks') && <Button className={`nav ${page === 'tasks' ? 'active' : ''}`} aria-current={page === 'tasks' ? 'page' : undefined} onMouseEnter={() => void import('./features/TasksWorkspace')} onClick={() => navigateToPage('tasks')}><ListTodo size={18} />{t('common.tasksNav')}</Button>}
          </div>
        </div>}
        {navigationPageGroups.customers.some(canViewPage) && <div className="nav-group" role="group" aria-label={t('common.navGroups.customers')}>
          <Button className={`nav-group-toggle ${navigationGroupForPage(page) === 'customers' ? 'current' : ''}`} data-compact-label="C" title={t('common.navGroups.customers')} aria-expanded={expandedNavigationGroups.has('customers')} aria-controls="nav-group-customers" onClick={(event) => { event.stopPropagation(); toggleNavigationGroup('customers') }}><span>{t('common.navGroups.customers')}</span><ChevronDown size={15} aria-hidden="true" /></Button>
          <div className="nav-group-links" id="nav-group-customers" hidden={!expandedNavigationGroups.has('customers')}>
            {canViewPage('inbox') && <Button className={`nav ${page === 'inbox' ? 'active' : ''}`} aria-current={page === 'inbox' ? 'page' : undefined} aria-label={unreadConversationCount > 0 ? `${t('common.inboxNav')}, ${t('common.unreadConversations', { count: unreadConversationCount })}` : undefined} onMouseEnter={() => void import('./features/inbox/InboxWorkspace')} onClick={() => navigateToPage('inbox')}><MessageSquareText size={18} />{t('common.inboxNav')}{unreadConversationCount > 0 && <span className="nav-count" aria-hidden="true">{unreadConversationCount > 99 ? '99+' : unreadConversationCount}</span>}</Button>}
            {canViewPage('leads') && <Button className={`nav ${page === 'leads' ? 'active' : ''}`} aria-current={page === 'leads' ? 'page' : undefined} onMouseEnter={() => void import('./features/LeadsWorkspace')} onClick={() => navigateToPage('leads')}><Users size={18} />{t('common.leadsNav')}</Button>}
            {canViewPage('accounts') && <Button className={`nav ${page === 'accounts' ? 'active' : ''}`} aria-current={page === 'accounts' ? 'page' : undefined} onClick={() => navigateToPage('accounts')}><Building2 size={18} />{t('common.accountsNav')}</Button>}
          </div>
        </div>}
        {navigationPageGroups.sales.some(canViewPage) && <div className="nav-group" role="group" aria-label={t('common.navGroups.sales')}>
          <Button className={`nav-group-toggle ${navigationGroupForPage(page) === 'sales' ? 'current' : ''}`} data-compact-label="V" title={t('common.navGroups.sales')} aria-expanded={expandedNavigationGroups.has('sales')} aria-controls="nav-group-sales" onClick={(event) => { event.stopPropagation(); toggleNavigationGroup('sales') }}><span>{t('common.navGroups.sales')}</span><ChevronDown size={15} aria-hidden="true" /></Button>
          <div className="nav-group-links" id="nav-group-sales" hidden={!expandedNavigationGroups.has('sales')}>
            {canViewPage('closerQueue') && <Button className={`nav ${page === 'closerQueue' ? 'active' : ''}`} aria-current={page === 'closerQueue' ? 'page' : undefined} onClick={() => navigateToPage('closerQueue')}><Briefcase size={18} />{t('common.closerQueueNav')}</Button>}
            {canViewPage('handoffs') && <Button className={`nav ${page === 'handoffs' ? 'active' : ''}`} aria-current={page === 'handoffs' ? 'page' : undefined} onMouseEnter={() => void import('./features/HandoffsWorkspace')} onClick={() => navigateToPage('handoffs')}><UserRoundCheck size={18} />{t('common.handoffsNav')}</Button>}
            {canViewPage('pipeline') && <Button className={`nav ${page === 'pipeline' ? 'active' : ''}`} aria-current={page === 'pipeline' ? 'page' : undefined} onMouseEnter={() => void import('./features/PipelineWorkspace')} onClick={() => navigateToPage('pipeline')}><TrendingUp size={18} />{t('common.pipelineNav')}</Button>}
          </div>
        </div>}
        {navigationPageGroups.actions.some(canViewPage) && <div className="nav-group" role="group" aria-label={t('common.navGroups.actions')}>
          <Button className={`nav-group-toggle ${navigationGroupForPage(page) === 'actions' ? 'current' : ''}`} data-compact-label="A" title={t('common.navGroups.actions')} aria-expanded={expandedNavigationGroups.has('actions')} aria-controls="nav-group-actions" onClick={(event) => { event.stopPropagation(); toggleNavigationGroup('actions') }}><span>{t('common.navGroups.actions')}</span><ChevronDown size={15} aria-hidden="true" /></Button>
          <div className="nav-group-links" id="nav-group-actions" hidden={!expandedNavigationGroups.has('actions')}>
            {canViewPage('simulator') && <Button className={`nav ${page === 'simulator' ? 'active' : ''}`} aria-current={page === 'simulator' ? 'page' : undefined} onMouseEnter={() => void import('./features/AssistantSimulatorWorkspace')} onClick={() => navigateToPage('simulator')}><FlaskConical size={18} />{t('common.assistantSimulatorNav')}</Button>}
          </div>
        </div>}
        {navigationPageGroups.configuration.some(canViewPage) && <div className="nav-group" role="group" aria-label={t('common.navGroups.configuration')}>
          <Button className={`nav-group-toggle ${navigationGroupForPage(page) === 'configuration' ? 'current' : ''}`} data-compact-label="⚙" title={t('common.navGroups.configuration')} aria-expanded={expandedNavigationGroups.has('configuration')} aria-controls="nav-group-configuration" onClick={(event) => { event.stopPropagation(); toggleNavigationGroup('configuration') }}><span>{t('common.navGroups.configuration')}</span><ChevronDown size={15} aria-hidden="true" /></Button>
          <div className="nav-group-links" id="nav-group-configuration" hidden={!expandedNavigationGroups.has('configuration')}>
            {canViewPage('channels') && <Button className={`nav ${page === 'channels' ? 'active' : ''}`} aria-current={page === 'channels' ? 'page' : undefined} onClick={() => navigateToPage('channels')}><Radio size={18} />{t('common.channelsNav')}</Button>}
            {canViewPage('assistant') && <Button className={`nav ${page === 'assistant' ? 'active' : ''}`} aria-current={page === 'assistant' ? 'page' : undefined} onClick={() => navigateToPage('assistant')}><Bot size={18} />{t('assistantSettings.nav')}</Button>}
            {canViewPage('closerSla') && <Button className={`nav ${page === 'closerSla' ? 'active' : ''}`} aria-current={page === 'closerSla' ? 'page' : undefined} onClick={() => navigateToPage('closerSla')}><CalendarClock size={18} />{t('closerSlaSettings.nav')}</Button>}
            {canViewPage('pipelineStages') && <Button className={`nav ${page === 'pipelineStages' ? 'active' : ''}`} aria-current={page === 'pipelineStages' ? 'page' : undefined} onClick={() => navigateToPage('pipelineStages')}><TrendingUp size={18} />{t('pipelineStageSettings.nav')}</Button>}
            {canViewPage('businessLines') && <Button className={`nav ${page === 'businessLines' ? 'active' : ''}`} aria-current={page === 'businessLines' ? 'page' : undefined} onClick={() => navigateToPage('businessLines')}><Briefcase size={18} />{t('businessLines.title')}</Button>}
            {canViewPage('followUpSequences') && <Button className={`nav ${page === 'followUpSequences' ? 'active' : ''}`} aria-current={page === 'followUpSequences' ? 'page' : undefined} onMouseEnter={() => void import('./features/FollowUpSequencesWorkspace')} onClick={() => navigateToPage('followUpSequences')}><Repeat2 size={18} />{t('followUpSequences.nav')}</Button>}
          </div>
        </div>}
        {navigationPageGroups.management.some(canViewPage) || isPlatformAdmin ? <div className="nav-group" role="group" aria-label={t('common.navGroups.management')}>
          <Button className={`nav-group-toggle ${navigationGroupForPage(page) === 'management' ? 'current' : ''}`} data-compact-label="G" title={t('common.navGroups.management')} aria-expanded={expandedNavigationGroups.has('management')} aria-controls="nav-group-management" onClick={(event) => { event.stopPropagation(); toggleNavigationGroup('management') }}><span>{t('common.navGroups.management')}</span><ChevronDown size={15} aria-hidden="true" /></Button>
          <div className="nav-group-links" id="nav-group-management" hidden={!expandedNavigationGroups.has('management')}>
            {canViewPage('reports') && <Button className={`nav ${page === 'reports' ? 'active' : ''}`} aria-current={page === 'reports' ? 'page' : undefined} onClick={() => navigateToPage('reports')}><BarChart3 size={18} />{t('funnelReport.nav')}</Button>}
            {canViewPage('audit') && <Button className={`nav ${page === 'audit' ? 'active' : ''}`} aria-current={page === 'audit' ? 'page' : undefined} onClick={() => navigateToPage('audit')}><ShieldCheck size={18} />{t('common.auditNav')}</Button>}
            {canViewPage('imports') && <Button className={`nav ${page === 'imports' ? 'active' : ''}`} aria-current={page === 'imports' ? 'page' : undefined} onClick={() => navigateToPage('imports')}><Database size={18} />{t('common.importsNav')}</Button>}
            {canViewPage('team') && <Button className={`nav ${page === 'team' ? 'active' : ''}`} aria-current={page === 'team' ? 'page' : undefined} onClick={() => navigateToPage('team')}><Users size={18} />{t('common.teamNav')}</Button>}
            {isPlatformAdmin && <Button className="nav" type="button" onClick={returnToPlatformConsole}><ShieldCheck size={18} />{t('platform.nav')}</Button>}
          </div>
        </div> : null}
      </nav>
      <div className="rail-bottom">
        <Button className={`rail-profile-trigger ${page === 'profile' ? 'active' : ''}`} type="button" aria-label={`${t('userProfile.nav')}: ${current?.user.name ?? t('common.account')}`} title={t('userProfile.nav')} aria-current={page === 'profile' ? 'page' : undefined} onClick={() => navigateToPage('profile')}>
          <span className="avatar">{current?.user.name.slice(0, 1) ?? 'S'}</span>
          <span className="rail-profile-copy"><strong>{current?.user.name ?? t('common.account')}</strong><small>{current?.user.email ?? t('common.secureAccess')}</small></span>
        </Button>
      </div>
    </aside>
    <section className="main">
      {notificationToast && <div className={`notification-toast${isErrorNotification(notificationToast.notificationType) ? ' is-error' : ''}`} role={isErrorNotification(notificationToast.notificationType) ? 'alert' : 'status'}>{notificationToast.taskId ? <ListTodo size={18} /> : notificationToast.notificationType === USER_NOTIFICATION_TYPE.inboxNewMessage ? <MessageSquareText size={18} /> : <Bell size={17} />}<Button type="button" className="notification-toast-content" onClick={() => { void openNotification(notificationToast); setNotificationToast(null) }}><strong>{t(notificationTitleKeys[notificationToast.notificationType])}</strong><small className="notification-toast-contact">{notificationToast.taskId ? [notificationToast.taskTitle ?? notificationToast.summary, notificationToast.contactName, notificationToast.accountName].filter(Boolean).join(' · ') : [(notificationToast.contactName ?? notificationToast.accountName ?? notificationToast.summary) || t('systemNotifications.unknownContact'), notificationToast.contactPhone].filter(Boolean).join(' · ')}</small>{notificationToast.notificationType === USER_NOTIFICATION_TYPE.inboxNewMessage && <small className="notification-message-preview">{notificationToast.messagePreview ?? t('systemNotifications.noTextPreview')}</small>}</Button><Button type="button" aria-label={t('common.close')} onClick={() => setNotificationToast(null)}><X size={15} /></Button></div>}
      <header>
        <div className="ui-visually-hidden"><span className="eyebrow">{t(`${pageTranslationKeys[page]}.eyebrow`)}</span><h1>{t(`${pageTranslationKeys[page]}.title`)}</h1></div>
        <div className="account">
          {current?.activeOrganizationId && <button type="button" className="gs-trigger" aria-label={t('globalSearch.label')} onClick={() => setSearchOpen(true)}><Search size={14} aria-hidden="true" /><span className="gs-trigger-label">{t('globalSearch.openButton')}</span><kbd>{navigator.platform?.startsWith('Mac') ? '⌘' : 'Ctrl'}K</kbd></button>}
          <Button type="button" className="language-toggle" onClick={toggleLocale} aria-label={t('common.languageToggleLabel')} title={t('common.languageToggleLabel')}>{i18n.language === 'pt-BR' ? '🇺🇸' : '🇧🇷'}</Button>
          {current?.activeOrganizationId && <div className="notification-menu" ref={notificationMenuRef}>
            <Button className="notification-trigger" type="button" aria-label={t('systemNotifications.open', { count: unreadNotificationCount })} aria-expanded={notificationsOpen} aria-controls="system-notifications-panel" onClick={() => setNotificationsOpen((open) => !open)}>
              <Bell size={18} />{unreadNotificationCount > 0 && <span className="notification-count">{unreadNotificationCount > 99 ? '99+' : unreadNotificationCount}</span>}
            </Button>
            {notificationsOpen && <section className="notification-panel" id="system-notifications-panel" aria-label={t('systemNotifications.title')}>
              <div className="notification-panel-heading"><div className="notification-heading-copy"><strong>{t('systemNotifications.title')}</strong><span>{t('systemNotifications.unread', { count: unreadNotificationCount })}</span></div>{unreadNotificationCount > 0 && <Button className="notification-mark-all" type="button" disabled={markingNotificationsRead} onClick={() => void markAllNotificationsRead()}>{markingNotificationsRead ? t('systemNotifications.markingAllRead') : t('systemNotifications.markAllRead')}</Button>}</div>
              {notificationsActionError && <WorkspaceState kind="error" compact message={t('systemNotifications.markAllFailed')} />}
              {notificationOpenError && <WorkspaceState kind="error" compact message={t('systemNotifications.openFailed')} />}
              {notificationsError && notifications.length > 0 && <WorkspaceState kind="error" compact message={t('systemNotifications.loadFailed')} detail={t('table.resultsRetained')}><Button type="button" onClick={() => requestNotificationRefreshRef.current()}>{t('platform.retry')}</Button></WorkspaceState>}
              {notificationsLoading && notifications.length === 0 ? <div aria-hidden="true">{Array.from({ length: 4 }, (_, i) => <div key={i} className="notification-skeleton-item"><span className="skeleton notification-sk-title" style={{ width: `${[65, 80, 55, 72][i]}%` }} /><span className="skeleton notification-sk-sub" style={{ width: `${[50, 60, 45, 58][i]}%` }} /></div>)}</div> : notifications.length === 0 ? notificationsError ? <WorkspaceState kind="error" compact message={t('systemNotifications.loadFailed')}><Button type="button" onClick={() => requestNotificationRefreshRef.current()}>{t('platform.retry')}</Button></WorkspaceState> : <WorkspaceState kind="empty" compact message={t('systemNotifications.empty')} /> : notifications.map((notification) => <Button className="notification-item" key={notification.id} type="button" onClick={() => void openNotification(notification)}>
                <span className={`notification-item-title${notification.notificationType === USER_NOTIFICATION_TYPE.inboxNewMessage || notification.notificationType === USER_NOTIFICATION_TYPE.conversationAssigned ? ' is-inbox' : isErrorNotification(notification.notificationType) ? ' is-error' : ''}`}>{t(notificationTitleKeys[notification.notificationType])}</span>
                <span>{notification.taskId ? [notification.taskTitle ?? notification.summary, notification.contactName, notification.accountName].filter(Boolean).join(' · ') : notification.notificationType === 'inbox_new_message' || notification.notificationType === USER_NOTIFICATION_TYPE.handoffRequested ? [(notification.contactName ?? notification.accountName ?? notification.summary) || t('systemNotifications.unknownContact'), notification.contactPhone].filter(Boolean).join(' · ') : notification.notificationType === 'conversation_assigned' ? [notification.contactName, notification.accountName].filter(Boolean).join(' · ') || notification.summary : notification.handoffId ? [notification.contactName, notification.accountName, notification.summary].filter(Boolean).join(' · ') : notification.opportunityId ? [notification.contactName, notification.accountName, notification.summary].filter(Boolean).join(' · ') : notification.accountName ?? notification.summary}</span>
                {notification.notificationType === USER_NOTIFICATION_TYPE.inboxNewMessage && <span className="notification-message-preview">{notification.messagePreview ?? t('systemNotifications.noTextPreview')}</span>}
                <small>{notification.eventType ? `${t(`closerEventTypes.${notification.eventType}`)} · ` : ''}{formatOperationDateTime(notification.dueAt ?? notification.createdAt, i18n.language, { dateStyle: 'short', timeStyle: 'short' })}</small>
                <span className="notification-open">{notification.channelId ? t('systemNotifications.openChannels') : notification.taskId ? t('systemNotifications.openTask') : notification.handoffId ? t('systemNotifications.openHandoff') : notification.opportunityId ? t('systemNotifications.openOpportunity') : t('systemNotifications.openConversation')} <ArrowRight size={13} /></span>
              </Button>)}
            </section>}
          </div>}
          {activeOrganization && <div className="workspace-selector-wrap">
            {isPlatformAdmin
              ? <Suspense fallback={<WorkspaceState kind="loading" compact message={t('common.loading')} />}><PlatformOrganizationPicker activeOrganizationId={activeOrganization.id} activeOrganizationName={activeOrganization.name} platformOrganizationContext={current.platformOrganizationContext} disabled={changingOrganization} onSelectOrganization={openPlatformOrganization} /></Suspense>
              : <div className="workspace workspace-selector"><Building2 size={16} /><SelectField className="ui-select" aria-label={t('common.activeOrganization')} value={activeOrganization.id} disabled={changingOrganization || current.organizations.length < 2} onChange={(event) => void chooseOrganization(event.target.value)}>
                {current.organizations.map((organization) => <option key={organization.id} value={organization.id}>{organization.name}</option>)}
              </SelectField></div>}
            {organizationSwitchError && <span className="workspace-error" role="alert">{t('errors.requestFailed')}</span>}
          </div>}
          {activeOrganization && businessLinesLoaded && businessLines.length > 0 && <div className="workspace workspace-selector business-line-global-selector"><Briefcase size={16} aria-hidden="true" /><SelectField className="ui-select" aria-label={t('businessLines.currentLine')} value={activeBusinessLineId} onChange={(event) => chooseBusinessLine(event.target.value)}>{canViewAllBusinessLines && <option value="">{t('businessLines.allLines')}</option>}{businessLines.map((line) => <option key={line.id} value={line.id}>{line.name}</option>)}</SelectField></div>}
          <DropdownMenuRoot>
            <DropdownMenuTrigger asChild><Button className="avatar small profile-avatar" type="button" aria-label={t('common.userMenu')} title={t('common.userMenu')}>{current?.user.name.slice(0, 1) ?? 'S'}</Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" aria-label={t('common.userMenu')}>
              <DropdownMenuLabel>{current?.user.name ?? t('common.account')}<br />{current?.user.email}</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => navigateToPage('profile')}><UserRound size={16} aria-hidden="true" /><span>{t('userProfile.nav')}</span></DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => { setPlatformOrganizationContext(null); void api.auth.signOut().then(() => window.location.reload()).catch(() => setError(t('errors.requestFailed'))) }}><LogOut size={16} aria-hidden="true" /><span>{t('common.signOut')}</span></DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenuRoot>
        </div>
      </header>
      <div className={`content${page === 'inbox' ? ' content-inbox' : ''}${page === 'pipeline' ? ' content-pipeline' : ''}`} key={current?.activeOrganizationId ?? 'no-organization'}>
        <div className="content-context-row"><Breadcrumbs items={breadcrumbItems} label={t('common.breadcrumbLabel')} />{current.platformOrganizationContext && activeOrganization && <div className="platform-context-banner" role="status" aria-label={t('platform.contextBanner', { company: activeOrganization.name })}><ShieldCheck size={15} aria-hidden="true" /><span>{activeOrganization.name}</span><Button type="button" onClick={returnToPlatformConsole} aria-label={t('platform.returnToCompanies')} title={t('platform.returnToCompanies')}><ArrowRight size={16} aria-hidden="true" /></Button></div>}</div>
        {page === 'home' && canViewPage('businessLines') && businessLinesLoaded && !businessLinesLoadFailed && businessLines.length === 0 && <section className="business-line-first-run" aria-labelledby="business-line-first-run-title">
          <span className="business-line-first-run-icon"><Briefcase size={20} aria-hidden="true" /></span>
          <div><h2 id="business-line-first-run-title">{t(allBusinessLines.length === 0 ? 'businessLines.homeSetupTitle' : 'businessLines.homeInactiveTitle')}</h2><p>{t(allBusinessLines.length === 0 ? 'businessLines.homeSetupDescription' : 'businessLines.homeInactiveDescription')}</p></div>
          <Button type="button" onClick={() => navigateToPage('businessLines')}>{t(allBusinessLines.length === 0 ? 'businessLines.homeSetupAction' : 'businessLines.homeInactiveAction')}<ArrowRight size={15} aria-hidden="true" /></Button>
        </section>}
        <div key={page} className="workspace-transition">
        <WorkspaceErrorBoundary>
        <Suspense fallback={<WorkspaceState kind="loading" compact message={t('common.loading')} />}>
        {page === 'profile' ? <UserProfileWorkspace user={current.user} onUserNameUpdated={(name) => setCurrent((session) => session ? { ...session, user: { ...session.user, name } } : session)} />
          : page === 'closerSla' ? <CloserSlaSettingsWorkspace />
          : page === 'pipelineStages' ? <PipelineStagesWorkspace onBack={() => navigateToPage('pipeline')} />
          : page === 'team' && current?.activeOrganizationId ? <TeamSettings organizationId={current.activeOrganizationId} canManageTeam={Boolean(current.platformOrganizationContext || activeRoles.some((role) => role === ORGANIZATION_ROLE.owner || role === ORGANIZATION_ROLE.admin))} isSuperAdmin={current.user.platformRole === PLATFORM_ROLE.superAdmin} />
          : page === 'businessLines' && current?.activeOrganizationId ? <BusinessLinesWorkspace organizationId={current.activeOrganizationId} />
          : page === 'followUpSequences' ? <FollowUpSequencesWorkspace />
          : page === 'closerQueue' ? <CloserQueueWorkspace userId={current.user.id} onOpenPipeline={() => navigateToPage('pipeline')} onOpenInbox={(conversationId) => navigateToPage('inbox', { conversationId })} onOpenTask={(taskId) => navigateToPage('tasks', { taskId })} />
          : page === 'channels' ? <ChannelsWorkspace organizationId={current?.activeOrganizationId ?? ''} />
          : page === 'assistant' ? <AssistantSettingsWorkspace />
          : page === 'simulator' ? <AssistantSimulatorWorkspace organizationId={current?.activeOrganizationId ?? ''} />
          : page === 'inbox' ? <InboxWorkspace initialSearch={inboxSearchSeed} initialConversationId={inboxConversationSeed} onConversationRead={stableOnConversationRead} onRealtimeUpdate={stableOnRealtimeUpdate} isPlatformOrganizationContext={current?.platformOrganizationContext ?? false} isOrgAdmin={activeRoles.some((role) => role === ORGANIZATION_ROLE.owner || role === ORGANIZATION_ROLE.admin)} businessLines={businessLines} currentUserId={current?.user.id ?? ''} />
          : page === 'leads' ? <LeadsWorkspace initialSearch={leadSearchSeed} currentUserId={current?.user.id} currentUserName={current?.user.name ?? ''} isPlatformAdmin={current?.user.platformRole === PLATFORM_ROLE.superAdmin && current.platformOrganizationContext} onSearchInbox={(search) => navigateToPage('inbox', { businessLineId: null, search })} onOpenInbox={(conversationId) => navigateToPage('inbox', { conversationId })} businessLines={businessLines} />
          : page === 'accounts' ? <AccountsWorkspace onOpenLeads={(name) => navigateToPage('leads', { search: name })} canManageSegments={canManageSegments} canUpdateProfile={canUpdateAccountProfile} />
            : page === 'tasks' ? <TasksWorkspace canManageTasks={current.platformOrganizationContext || activeRoles.some((role) => role === ORGANIZATION_ROLE.owner || role === ORGANIZATION_ROLE.admin || role === ORGANIZATION_ROLE.manager)} onOpenInbox={(conversationId) => navigateToPage('inbox', { conversationId })} />
            : page === 'handoffs' ? <HandoffsWorkspace onOpenInbox={(conversationId) => navigateToPage('inbox', { conversationId })} />
              : page === 'pipeline' ? <PipelineWorkspace currentUserId={current.user.id} canManageTasks={Boolean(current.platformOrganizationContext || activeRoles.some((role) => role === ORGANIZATION_ROLE.owner || role === ORGANIZATION_ROLE.admin || role === ORGANIZATION_ROLE.manager))} onPrepareInbox={(conversationId, draftText) => { sessionStorage.setItem(`30sales:meet-draft:${conversationId}`, draftText); navigateToPage('inbox', { conversationId }) }} onOpenTask={(taskId) => navigateToPage('tasks', { taskId })} onOpenConversation={(conversationId) => navigateToPage('inbox', { conversationId })} />
              : page === 'reports' && current?.activeOrganizationId ? <FunnelReportWorkspace organizationId={current.activeOrganizationId} canManageActivity={activeRoles.some((role) => ORGANIZATION_SEGMENT_MANAGEMENT_ROLES.some((managementRole) => managementRole === role))} onOpenPipeline={({ ownerId, stageKey, view, forecast, loss }) => navigateToPage('pipeline', { businessLineId: activeBusinessLineId, assignedToUserId: ownerId === undefined ? undefined : ownerId ?? 'unassigned', view, stage: stageKey ?? (loss ? 'lost' : undefined), forecastCategory: forecast?.forecastCategory, forecastCurrency: forecast?.currency, expectedCloseFrom: forecast?.expectedCloseFrom, expectedCloseTo: forecast?.expectedCloseTo, lossReasonCategory: loss?.lossReasonCategory, closedAfter: loss?.closedAfter, closedBefore: loss?.closedBefore })} />
                : page === 'audit' ? <AuditWorkspace />
                  : page === 'imports' ? <ImportsWorkspace />
            : <TodayWorkspace userId={current.user.id} navigate={navigateToPage} allowedPages={current.platformOrganizationContext ? Object.keys(pagePaths) as Page[] : allowedPages} />}
        </Suspense>
        </WorkspaceErrorBoundary>
        </div>
      </div>
    </section>
    {searchOpen && current?.activeOrganizationId && (
      <Suspense fallback={null}>
        <GlobalSearch open={searchOpen} onOpenChange={setSearchOpen} onNavigate={navigateToPage} />
      </Suspense>
    )}
  </main>
}
