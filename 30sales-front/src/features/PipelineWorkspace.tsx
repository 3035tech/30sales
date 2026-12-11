import { Tabs } from '../components/ui/TabList'
import { PaginationPages } from '../components/ui/PaginationPages'
import { Button, CalendarField, CurrencyField, FileField, IconButton, NumericField, SelectField, TextField, TextareaField } from '../components/ui/FormControls'
import { Fragment, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowDown, ArrowUp, CalendarClock, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, CircleDollarSign, CircleX, Clock3, Copy, Download, Eye, FileText, Filter, History, Layers3, LayoutGrid, List, LockKeyhole, Mail, MessageSquarePlus, Paperclip, Phone, Plus, RefreshCw, Save, Send, TrendingUp, Trash2, UserRound, Video } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { WorkspaceState } from '../components/ui/WorkspaceState'
import { Modal } from '../components/ui/Modal'
import { ConfirmDialog } from '../components/ui/ConfirmDialog'
import { handleTabListKeyDown } from '../components/ui/tabs'
import { api, type ActivityDto, type ActivityType, type OpportunityAssigneeDto, type OpportunityAttachmentDto, type OpportunityConversationContextDto, type OpportunityDto, type OpportunityHistoryDto, type OpportunityTimelineTaskDto, type OpportunityPipelineSummaryDto, type OpportunityProposalDto, type OpportunityStage, type PipelineStageDto, type PipelinesDto, type ProposalEditorNode } from '../lib/api'
import { ApiError } from '../lib/api/request'
import { OPERATION_TIME_ZONE, dateTimeInputInOperationTimeZone, formatOperationDate, formatOperationDateTime, instantFromOperationDateTimeInput, operationDateKey, operationDayBoundary } from '../lib/dateTime'
import './Pipeline.css'
import './ActivityTimeline.css'
import { CreatePipelineOpportunityModal } from './CreatePipelineOpportunityModal'

const ProposalRichEditor = lazy(() => import('./ProposalRichEditor').then((module) => ({ default: module.ProposalRichEditor })))

type PipelineView = 'mine' | 'all' | 'unassigned' | 'no_next_action' | 'overdue' | 'stale'
type PipelineMode = 'board' | 'list'
type PipelineSortBy = 'nextActionAt' | 'accountName' | 'contactName' | 'stageChangedAt' | 'opportunityName' | 'stage' | 'ownerName'
type DeadlineFilter = 'any' | 'no_action' | 'overdue' | 'today' | 'next7'
type OpportunityModalTab = 'overview' | 'history' | 'proposals' | 'attachments' | 'edit' | 'move'
const OPPORTUNITY_MODAL_TAB = { overview: 'overview', history: 'history', proposals: 'proposals', attachments: 'attachments', edit: 'edit', move: 'move' } as const satisfies Record<OpportunityModalTab, OpportunityModalTab>
const OPPORTUNITY_MODAL_TAB_ORDER: readonly OpportunityModalTab[] = ['overview', 'history', 'proposals', 'attachments', 'edit', 'move']
const pipelineSortOptions = ['nextActionAt', 'accountName', 'contactName', 'stageChangedAt', 'opportunityName', 'stage', 'ownerName'] as const satisfies readonly PipelineSortBy[]
const deadlineFilters = ['any', 'no_action', 'overdue', 'today', 'next7'] as const satisfies readonly DeadlineFilter[]
const terminal = (stage: OpportunityStage) => stage === 'won' || stage === 'lost'
const activityTypes: ActivityType[] = ['call', 'meeting', 'email', 'message', 'task', 'note', 'research']
const UNASSIGNED_OWNER_VALUE = '__unassigned__'
function isPipelineSortBy(value: string): value is PipelineSortBy { return pipelineSortOptions.some((option) => option === value) }
function isDeadlineFilter(value: string): value is DeadlineFilter { return deadlineFilters.some((option) => option === value) }
function isActivityType(value: string): value is ActivityType { return activityTypes.some((option) => option === value) }
function displayValue(value: string | null | undefined): string | null {
  const normalized = value?.trim()
  return normalized && !['null', 'undefined'].includes(normalized.toLowerCase()) ? normalized : null
}
function localDateTime(value?: string) {
  return dateTimeInputInOperationTimeZone(value ?? new Date().toISOString())
}

export function PipelineWorkspace({ onPrepareInbox }: { onPrepareInbox: (conversationId: string, draftText: string) => void }) {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const opportunityId = searchParams.get('opportunityId') ?? undefined
  const [view, setView] = useState<PipelineView>(() => { const requested = searchParams.get('view'); return ['mine', 'all', 'unassigned', 'no_next_action', 'overdue', 'stale'].includes(requested ?? '') ? requested as PipelineView : 'mine' })
  const [mode, setMode] = useState<PipelineMode>('board')
  const [opportunities, setOpportunities] = useState<OpportunityDto[]>([])
  const [summary, setSummary] = useState<OpportunityPipelineSummaryDto | null>(null)
  const [viewCounts, setViewCounts] = useState<Partial<Record<PipelineView, number>>>({})
  const [summaryFailed, setSummaryFailed] = useState(false)
  const [pipelines, setPipelines] = useState<PipelinesDto | null>(null)
  const [selectedPipelineId, setSelectedPipelineId] = useState('')
  const pipelinesRef = useRef<PipelinesDto | null>(null)
  const selectedPipelineIdRef = useRef('')
  const selectedBusinessLineId = searchParams.get('businessLineId') ?? 'all'
  const forecastCategoryParam = searchParams.get('forecastCategory')
  const forecastCategory = ['pipeline', 'best_case', 'commit', 'omitted'].includes(forecastCategoryParam ?? '') ? forecastCategoryParam as 'pipeline' | 'best_case' | 'commit' | 'omitted' : undefined
  const expectedCloseFrom = searchParams.get('expectedCloseFrom') ?? undefined
  const expectedCloseTo = searchParams.get('expectedCloseTo') ?? undefined
  const forecastCurrency = searchParams.get('forecastCurrency') ?? undefined
  const lossCategoryParam = searchParams.get('lossReasonCategory')
  const lossReasonCategory = ['timing', 'competitor', 'price', 'fit', 'priority', 'product', 'no_decision_maker', 'no_response', 'other', 'uncategorized'].includes(lossCategoryParam ?? '') ? lossCategoryParam as 'timing' | 'competitor' | 'price' | 'fit' | 'priority' | 'product' | 'no_decision_maker' | 'no_response' | 'other' | 'uncategorized' : undefined
  const closedAfter = searchParams.get('closedAfter') ?? undefined
  const closedBefore = searchParams.get('closedBefore') ?? undefined
  const [total, setTotal] = useState(0)
  const [pageSize, setPageSize] = useState(50)
  const [pageOffset, setPageOffset] = useState(0)
  const [pageInput, setPageInput] = useState<number | null>(1)
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [sortBy, setSortBy] = useState<PipelineSortBy>('nextActionAt')
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc')
  const [stageFilter, setStageFilter] = useState(searchParams.get('stage') ?? '')
  const [ownerFilter, setOwnerFilter] = useState(searchParams.get('assignedToUserId') ?? '')
  const [deadlineFilter, setDeadlineFilter] = useState<DeadlineFilter>('any')
  const [assignableClosers, setAssignableClosers] = useState<OpportunityAssigneeDto[] | null>(null)
  const visibleAssignees = assignableClosers?.filter((closer) => selectedBusinessLineId === 'all' || closer.businessLineIds.includes(selectedBusinessLineId)) ?? null
  const [stageSettings, setStageSettings] = useState<{ stages: PipelineStageDto[]; canManage: boolean }>({ stages: [], canManage: false })
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [error, setError] = useState('')
  const [dropEvent, setDropEvent] = useState<{ opportunityId: string; stageKey: string } | null>(null)
  const [createOpportunityOpen, setCreateOpportunityOpen] = useState(false)
  const requestRevision = useRef(0)
  const pipelineBoardRef = useRef<HTMLDivElement>(null)
  const pipelineStageHeaderTrackRef = useRef<HTMLDivElement>(null)
  const updateBusinessLineFilter = (businessLineId: string) => {
    setSearchParams((current) => { const next = new URLSearchParams(current); if (businessLineId && businessLineId !== 'all') next.set('businessLineId', businessLineId); else next.delete('businessLineId'); return next })
  }
  const clearOpportunitySeed = () => { if (!opportunityId) return; const next = new URLSearchParams(searchParams); next.delete('opportunityId'); setSearchParams(next) }
  useEffect(() => { const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250); return () => window.clearTimeout(timer) }, [search])
  useEffect(() => { setPageOffset(0) }, [debouncedSearch, view, stageFilter, ownerFilter, deadlineFilter, pageSize, sortBy, sortDirection, selectedBusinessLineId])
  useEffect(() => { setPageInput(Math.floor(pageOffset / pageSize) + 1) }, [pageOffset, pageSize, total])
  const selectedStage = stageSettings.stages.find((stage) => stage.key === stageFilter && stage.isActive)
  const deadlineRange = useMemo(() => {
    if (deadlineFilter === 'any') return {}
    if (deadlineFilter === 'no_action') return { noNextAction: true }
    const now = new Date().toISOString()
    if (deadlineFilter === 'overdue') return { dueBefore: now }
    if (deadlineFilter === 'next7') return { dueAfter: now, dueBefore: operationDayBoundary(7) }
    return { dueAfter: now, dueBefore: operationDayBoundary(1) }
  }, [deadlineFilter])
  const listFilters = useMemo(() => ({
    stage: selectedStage?.stage,
    pipelineStageKey: selectedStage?.isSystem ? undefined : selectedStage?.key,
    assignedToUserId: ownerFilter || undefined,
    lossReasonCategory,
    closedAfter,
    closedBefore,
    forecastCategory,
    expectedCloseFrom,
    expectedCloseTo,
    currency: forecastCurrency,
    ...deadlineRange,
  }), [deadlineRange, forecastCategory, expectedCloseFrom, expectedCloseTo, forecastCurrency, lossReasonCategory, closedAfter, closedBefore, ownerFilter, selectedStage?.isSystem, selectedStage?.key, selectedStage?.stage])
  const refresh = useCallback(async (reloadPipelines = false) => {
    const revision = ++requestRevision.current
    setLoading(true); setLoadingMore(false); setError('')
    try {
      const pipelineData = reloadPipelines || !pipelinesRef.current
        ? await api.opportunities.pipelines.list()
        : pipelinesRef.current
      const scopedPipelines = selectedBusinessLineId === 'all' ? pipelineData.pipelines : pipelineData.pipelines.filter((item) => item.businessLineId === selectedBusinessLineId)
      const preferredPipeline = scopedPipelines.find((item) => item.id === selectedPipelineIdRef.current) ?? scopedPipelines.find((item) => item.id === pipelineData.defaultPipelineId) ?? scopedPipelines[0]
      if (!preferredPipeline) throw new Error('No pipeline is available in this business line.')
      const pipelineId = preferredPipeline.id
      const [page, settings, nextSummary] = await Promise.all([
        api.opportunities.listPage({ ...listFilters, pipelineId, view, opportunityId, search: debouncedSearch || undefined, sortBy, sortDirection, limit: pageSize, offset: mode === 'list' ? pageOffset : 0 }),
        api.opportunities.pipelineStages.list(pipelineId),
        api.opportunities.summary({ ...listFilters, pipelineId, view, search: debouncedSearch || undefined }).then((result) => ({ result, failed: false as const })).catch(() => ({ result: null, failed: true as const })),
      ])
      if (revision === requestRevision.current) { pipelinesRef.current = pipelineData; setPipelines(pipelineData); selectedPipelineIdRef.current = pipelineId; setSelectedPipelineId(pipelineId); setOpportunities(page.data); setTotal(page.pagination.total); setHasMore(page.pagination.hasNextPage); setStageSettings(settings); setSummary(nextSummary.result); setSummaryFailed(nextSummary.failed); if (nextSummary.result) setViewCounts(nextSummary.result.viewCounts) }
    }
    catch { if (revision === requestRevision.current) setError(t('errors.loadPipeline')) }
    finally { if (revision === requestRevision.current) setLoading(false) }
  }, [debouncedSearch, deadlineRange, listFilters, mode, opportunityId, pageOffset, pageSize, selectedBusinessLineId, sortBy, sortDirection, view, t])
  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => {
    if (!pipelines) { setAssignableClosers(null); return }
    api.opportunities.assignees().then(setAssignableClosers).catch(() => setAssignableClosers(null))
  }, [pipelines?.canManage])
  const loadMore = async () => {
    const revision = requestRevision.current
    setLoadingMore(true); setError('')
    try { const page = await api.opportunities.listPage({ ...listFilters, pipelineId: selectedPipelineId, view, opportunityId, search: debouncedSearch || undefined, sortBy, sortDirection, limit: pageSize, offset: opportunities.length }); if (revision === requestRevision.current) { setOpportunities((current) => [...current, ...page.data]); setHasMore(page.pagination.hasNextPage) } }
    catch { if (revision === requestRevision.current) setError(t('errors.loadPipeline')) }
    finally { if (revision === requestRevision.current) setLoadingMore(false) }
  }
  const visiblePipelines = (pipelines?.pipelines ?? []).filter((pipeline) => selectedBusinessLineId === 'all' || pipeline.businessLineId === selectedBusinessLineId)
  const selectedPipeline = visiblePipelines.find((pipeline) => pipeline.id === selectedPipelineId) ?? null
  const stageCounts = useMemo(() => Object.fromEntries(stageSettings.stages.map((stage) => [stage.key, summary?.stageCounts.filter((item) => stage.isSystem ? item.stage === stage.stage : item.pipelineStageKey === stage.key).reduce((totalCount, item) => totalCount + item.count, 0) ?? 0])), [stageSettings.stages, summary])
  const stageValueSummaries = useMemo(() => Object.fromEntries(stageSettings.stages.map((stage) => {
    const values = (summary?.stageValuesByCurrency ?? []).filter((item) => stage.isSystem ? item.stage === stage.stage : item.pipelineStageKey === stage.key).sort((first, second) => first.currency.localeCompare(second.currency))
    const label = values.map((item) => new Intl.NumberFormat(i18n.language, { style: 'currency', currency: item.currency, maximumFractionDigits: 2 }).format(Number(item.amount))).join(' · ')
    return [stage.key, label]
  })), [i18n.language, stageSettings.stages, summary])
  const activeStages = stageSettings.stages.filter((stage) => stage.isActive)
  const opportunitiesByStage = useMemo(() => {
    const map: Record<string, OpportunityDto[]> = {}
    for (const opp of opportunities) {
      const key = opp.stage === 'custom' ? (opp.pipelineStageKey ?? '') : opp.stage
      ;(map[key] ??= []).push(opp)
    }
    return map
  }, [opportunities])
  const hasAdvancedFilters = Boolean(forecastCategory || lossReasonCategory || closedAfter || closedBefore)
  const hasActiveFilters = Boolean(search || stageFilter || ownerFilter || deadlineFilter !== 'any' || hasAdvancedFilters)
  const hasReadOnlyOpportunities = view === 'all' && opportunities.some((opportunity) => !opportunity.canUpdate)
  const activeStageKeys = activeStages.map((stage) => stage.key).join('|')
  const syncPipelineStageHeaderScroll = useCallback(() => {
    const board = pipelineBoardRef.current
    const headerTrack = pipelineStageHeaderTrackRef.current
    if (!board || !headerTrack) return
    headerTrack.style.transform = `translate3d(-${board.scrollLeft}px, 0, 0)`
  }, [])
  const syncPipelineStageHeaderLayout = useCallback(() => {
    const board = pipelineBoardRef.current
    const headerTrack = pipelineStageHeaderTrackRef.current
    if (!board || !headerTrack) return
    const columns = Array.from(board.children).filter((child): child is HTMLElement => child instanceof HTMLElement && child.classList.contains('pipeline-column'))
    const columnWidths = columns.map((column) => column.getBoundingClientRect().width)
    if (columnWidths.length) headerTrack.style.gridTemplateColumns = columnWidths.map((width) => `${width}px`).join(' ')
    headerTrack.style.columnGap = getComputedStyle(board).columnGap
    syncPipelineStageHeaderScroll()
  }, [syncPipelineStageHeaderScroll])
  useLayoutEffect(() => {
    const board = pipelineBoardRef.current
    if (!board) return
    syncPipelineStageHeaderLayout()
    const observer = new ResizeObserver(syncPipelineStageHeaderLayout)
    observer.observe(board)
    Array.from(board.children).forEach((column) => observer.observe(column))
    return () => observer.disconnect()
  }, [activeStageKeys, opportunities.length, syncPipelineStageHeaderLayout])
  const clearFilters = () => { setSearch(''); setStageFilter(''); setOwnerFilter(''); setDeadlineFilter('any'); setSearchParams((current) => { const next = new URLSearchParams(current); for (const key of ['stage', 'assignedToUserId', 'forecastCategory', 'forecastCurrency', 'expectedCloseFrom', 'expectedCloseTo', 'lossReasonCategory', 'closedAfter', 'closedBefore', 'opportunityId']) next.delete(key); return next }); }

  return <section className="leads-page pipeline-page">
    <header className="leads-heading"><div><h2>{t('pipeline.title')}</h2></div><div className="pipeline-header-actions"><div className="pipeline-mode-toggle" role="group" aria-label={t('pipelineWorklist.mode')}><Button type="button" className={mode === 'board' ? 'selected' : ''} aria-pressed={mode === 'board'} onClick={() => setMode('board')}><LayoutGrid size={15} />{t('pipelineWorklist.boardMode')}</Button><Button type="button" className={mode === 'list' ? 'selected' : ''} aria-pressed={mode === 'list'} onClick={() => setMode('list')}><List size={15} />{t('pipelineWorklist.listMode')}</Button></div>{pipelines && <label className="pipeline-select-label">{t('pipeline.selectPipeline')}<SelectField value={selectedPipelineId} onChange={(event) => { const nextPipeline = visiblePipelines.find((item) => item.id === event.target.value); if (!nextPipeline) return; selectedPipelineIdRef.current = nextPipeline.id; setSelectedPipelineId(nextPipeline.id); updateBusinessLineFilter(nextPipeline.businessLineId ?? 'all'); setStageFilter(''); setPageOffset(0) }}>{visiblePipelines.map((item) => <option key={item.id} value={item.id}>{item.name}{item.isDefault ? ` · ${t('pipeline.defaultPipeline')}` : ''}</option>)}</SelectField></label>}<Button type="button" disabled={!selectedPipeline} onClick={() => setCreateOpportunityOpen(true)}><Plus size={15} />{t('opportunityCreate.add')}</Button>{stageSettings.canManage && <Button type="button" onClick={() => navigate('/settings/pipeline')}>{t('pipelineStageSettings.openSettings')}</Button>}<Button className="refresh" onClick={() => void refresh(true)} aria-label={t('pipeline.refresh')}><RefreshCw size={16} /></Button></div></header>
    {hasAdvancedFilters && <div className="pipeline-filter-summary" role="status"><div className="pipeline-filter-summary-copy"><Filter size={15} aria-hidden="true" /><div><strong>{t('pipeline.filterApplied')}</strong><span>{forecastCategory ? t('pipeline.forecastFilter', { category: t(`pipeline.forecastCategories.${forecastCategory}`), from: expectedCloseFrom ? formatOperationDate(expectedCloseFrom, i18n.language) : '', to: expectedCloseTo ? formatOperationDate(expectedCloseTo, i18n.language) : '', currency: forecastCurrency ?? '' }) : lossReasonCategory ? t('pipeline.lossFilter', { category: t(`pipeline.lossReasonCategories.${lossReasonCategory}`) }) : t('pipelineWorklist.closedPeriodFilter', { from: closedAfter ? formatOperationDate(closedAfter, i18n.language) : '', to: closedBefore ? formatOperationDate(closedBefore, i18n.language) : '' })}</span></div></div><Button type="button" onClick={clearFilters}>{t('pipelineWorklist.clearFilters')}</Button></div>}
    {summaryFailed && <WorkspaceState kind="error" compact message={t('errors.loadPipeline')}><Button type="button" onClick={() => void refresh()}>{t('platform.retry')}</Button></WorkspaceState>}
    <Tabs className="pipeline-views" role="tablist" aria-label={t('pipeline.views')} onKeyDown={handleTabListKeyDown}>
      {(['mine', 'all', 'unassigned', 'no_next_action', 'overdue', 'stale'] as const).map((item) => <Button key={item} role="tab" aria-selected={view === item} tabIndex={view === item ? 0 : -1} className={`${view === item ? 'selected' : ''}${item === 'overdue' && (viewCounts[item] ?? 0) > 0 ? ' has-overdue' : ''}`} onClick={() => { setView(item); setPageOffset(0); if (opportunityId) clearOpportunitySeed() }}>{t(`pipeline.viewsList.${item}`)}{viewCounts[item] !== undefined && <span className="pipeline-view-count">{viewCounts[item]}</span>}</Button>)}
    </Tabs>
    <div className="pipeline-list-controls"><label>{t('pipeline.search')}<TextField type="search" value={search} onChange={(event) => { setSearch(event.target.value); if (opportunityId) clearOpportunitySeed() }} placeholder={t('pipelineWorklist.searchHint')} /></label>{mode === 'board' && <><label>{t('pipeline.sortBy')}<SelectField value={sortBy} onChange={(event) => { if (isPipelineSortBy(event.target.value)) setSortBy(event.target.value) }}><option value="nextActionAt">{t('pipeline.sort.nextActionAt')}</option><option value="accountName">{t('pipeline.sort.accountName')}</option><option value="contactName">{t('pipeline.sort.contactName')}</option><option value="stageChangedAt">{t('pipeline.sort.stageChangedAt')}</option><option value="opportunityName">{t('pipelineWorklist.sort.opportunity')}</option><option value="stage">{t('pipelineWorklist.sort.stage')}</option><option value="ownerName">{t('pipelineWorklist.sort.owner')}</option></SelectField></label><IconButton label={t(sortDirection === 'asc' ? 'pipeline.sortDescending' : 'pipeline.sortAscending')} onClick={() => setSortDirection((direction) => direction === 'asc' ? 'desc' : 'asc')}>{sortDirection === 'asc' ? <ArrowUp size={15} /> : <ArrowDown size={15} />}</IconButton></>}
      <label>{t('pipelineWorklist.filterStage')}<SelectField value={stageFilter} onChange={(event) => { const value = event.target.value; const next = stageSettings.stages.find((stage) => stage.key === value && stage.isActive); if (value && !next) return; setStageFilter(next?.key ?? ''); if (opportunityId) clearOpportunitySeed(); if (next?.stage === 'won' || next?.stage === 'lost') setView('all') }}><option value="">{t('pipelineWorklist.allStages')}</option>{stageSettings.stages.filter((stage) => stage.isActive).map((stage) => <option key={stage.key} value={stage.key}>{stage.isSystem ? t(`opportunityStages.${stage.stage}`) : stage.name}</option>)}</SelectField></label>{visibleAssignees && <label>{t('pipelineWorklist.filterOwner')}<SelectField value={ownerFilter} onChange={(event) => { const value = event.target.value; if (value && value !== 'unassigned' && !visibleAssignees.some((closer) => closer.id === value)) return; setOwnerFilter(value); if (value) setView('all'); if (opportunityId) clearOpportunitySeed() }}><option value="">{t('pipelineWorklist.allOwners')}</option><option value="unassigned">{t('pipeline.unassignedOwner')}</option>{visibleAssignees.map((closer) => <option key={closer.id} value={closer.id}>{closer.name}</option>)}</SelectField></label>}<label>{t('pipelineWorklist.filterDeadline')}<SelectField value={deadlineFilter} onChange={(event) => { if (!isDeadlineFilter(event.target.value)) return; setDeadlineFilter(event.target.value); if (opportunityId) clearOpportunitySeed() }}><option value="any">{t('pipelineWorklist.deadline.any')}</option><option value="no_action">{t('pipelineWorklist.deadline.noAction')}</option><option value="overdue">{t('pipelineWorklist.deadline.overdue')}</option><option value="today">{t('pipelineWorklist.deadline.today')}</option><option value="next7">{t('pipelineWorklist.deadline.next7')}</option></SelectField></label>{hasActiveFilters && <Button type="button" onClick={clearFilters}>{t('pipelineWorklist.clearFilters')}</Button>}
    </div>
    {error && opportunities.length > 0 && <WorkspaceState kind="error" compact message={error} detail={t('table.resultsRetained')}><Button type="button" onClick={() => void refresh()}>{t('platform.retry')}</Button></WorkspaceState>}
    {loading && opportunities.length > 0 && <WorkspaceState kind="stale" compact message={t('table.refreshingResults')} detail={t('table.showingPreviousResults')} />}
    {hasReadOnlyOpportunities && <p className="pipeline-readonly-hint" role="status">{t('pipelineWorklist.readOnlyHint')}</p>}
    {loading && opportunities.length === 0 ? <WorkspaceState kind="loading" message={t('common.loading')} /> : opportunities.length === 0 ? <WorkspaceState kind={error ? 'error' : 'empty'} message={error || (hasActiveFilters ? t('pipeline.emptySearch') : t('pipeline.empty'))} detail={error || hasActiveFilters ? undefined : t('pipeline.emptyHint')}>{error && <Button type="button" onClick={() => void refresh()}>{t('platform.retry')}</Button>}</WorkspaceState> : mode === 'list' ? <CompactOpportunityTable opportunities={opportunities} stages={stageSettings.stages} pipelines={pipelines?.pipelines ?? []} canManagePipeline={pipelines?.canManage ?? false} assignableClosers={assignableClosers} onUpdated={() => void refresh()} sortBy={sortBy} sortDirection={sortDirection} onSort={(key) => { if (key === sortBy) setSortDirection((direction) => direction === 'asc' ? 'desc' : 'asc'); else { setSortBy(key); setSortDirection('asc') } }} /> : <>
      <p className="pipeline-board-range" role="status"><span>{t('pipelineWorklist.boardRange', { shown: opportunities.length, total })}</span><span className="pipeline-stage-value-hint">{t('pipelineWorklist.stageValueHint')}</span></p>
      <p className="pipeline-drag-hint">{t('pipeline.dragHint')}</p>
      <div className="pipeline-stage-header-sticky">
        <div className="pipeline-stage-header-track" ref={pipelineStageHeaderTrackRef}>
          {activeStages.map((stage) => {
            const count = stageCounts[stage.key] ?? 0
            const value = stageValueSummaries[stage.key]
            const stageName = stage.isSystem ? t(`opportunityStages.${stage.stage}`) : stage.name ?? t('pipelineWorklist.untitledStage')
            const valueLabel = value || (count > 0 ? t('pipelineWorklist.stageValueUnpriced') : '')
            return <div className="pipeline-stage-header" key={stage.key}><div className="pipeline-stage-header-content"><div className="pipeline-stage-header-title-row"><h3 id={`pipeline-stage-${stage.key}`}>{stageName}</h3><span className="pipeline-stage-header-count">{count}</span></div>{count > 0 && <div className={`pipeline-stage-value${stage.stage === 'lost' ? ' is-lost' : stage.stage === 'won' ? ' is-won' : ''}`} title={t('pipelineWorklist.stageValueTooltip', { value: valueLabel })} aria-label={t('pipelineWorklist.stageValueAria', { stage: stageName, value: valueLabel })}><CircleDollarSign size={14} aria-hidden="true" /><span>{valueLabel}</span></div>}</div></div>
          })}
        </div>
      </div>
      <div className="pipeline-board" ref={pipelineBoardRef} onScroll={syncPipelineStageHeaderScroll}>
      {activeStages.map((stage) => <PipelineColumn key={stage.key} stage={stage} count={stageCounts[stage.key] ?? 0} opportunities={opportunitiesByStage[stage.isSystem ? stage.stage : stage.key] ?? []} allStages={activeStages} pipelines={pipelines?.pipelines ?? []} canManagePipeline={pipelines?.canManage ?? false} assignableClosers={assignableClosers} onUpdated={() => void refresh()} onPrepareInbox={onPrepareInbox} onDrop={(opportunityId, stageKey) => setDropEvent({ opportunityId, stageKey })} onDropHandled={() => setDropEvent(null)} dropEvent={dropEvent} />)}
      </div>
    </>}
    {mode === 'board' && hasMore && <Button className="pipeline-load-more" onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? t('common.loading') : t('pipeline.loadMore')}</Button>}
    {mode === 'list' && <footer className="pipeline-list-footer"><div className="pipeline-list-footer-summary"><span>{t('table.range', { from: total ? pageOffset + 1 : 0, to: pageOffset + opportunities.length, total })}</span><label>{t('table.rowsPerPage')}<SelectField value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPageOffset(0) }}><option value={10}>10</option><option value={25}>25</option><option value={50}>50</option><option value={100}>100</option></SelectField></label></div>{total > pageSize && <nav className="pipeline-page-navigation" aria-label={t('pipelineWorklist.pagination')}><Button type="button" aria-label={t('table.previous')} disabled={pageOffset === 0 || loading} onClick={() => setPageOffset((offset) => Math.max(0, offset - pageSize))}><ChevronLeft size={16} aria-hidden="true" /></Button><PaginationPages page={Math.floor(pageOffset / pageSize) + 1} pageCount={Math.ceil(total / pageSize)} onPageChange={(page) => setPageOffset((page - 1) * pageSize)} disabled={loading} /><form onSubmit={(event) => { event.preventDefault(); const page = pageInput; const pageCount = Math.ceil(total / pageSize); if (page !== null && Number.isInteger(page) && page >= 1 && page <= pageCount) setPageOffset((page - 1) * pageSize) }}><label>{t('pipelineWorklist.goToPage')}<NumericField mode="integer" min={1} max={Math.ceil(total / pageSize)} value={pageInput} onValueChange={setPageInput} /></label><Button type="submit">{t('pipelineWorklist.go')}</Button></form><Button type="button" aria-label={t('table.next')} disabled={!hasMore || loading} onClick={() => setPageOffset((offset) => offset + pageSize)}><ChevronRight size={16} aria-hidden="true" /></Button></nav>}</footer>}
    <p className="pipeline-note"><Clock3 size={14} />{t('pipeline.staleRule')}</p>
    <CreatePipelineOpportunityModal open={createOpportunityOpen} onOpenChange={setCreateOpportunityOpen} pipeline={selectedPipeline} stages={stageSettings.stages} onCreated={() => void refresh()} />
  </section>
}

function CompactOpportunityTable({ opportunities, stages, pipelines, canManagePipeline, assignableClosers, onUpdated, sortBy, sortDirection, onSort }: { opportunities: OpportunityDto[]; stages: PipelineStageDto[]; pipelines: PipelinesDto['pipelines']; canManagePipeline: boolean; assignableClosers: OpportunityAssigneeDto[] | null; onUpdated: () => void; sortBy: PipelineSortBy; sortDirection: 'asc' | 'desc'; onSort: (key: PipelineSortBy) => void }) {
  const { t, i18n } = useTranslation()
  const stageLabel = (opportunity: OpportunityDto) => {
    if (opportunity.stage === 'custom') return displayValue(stages.find((stage) => stage.key === opportunity.pipelineStageKey)?.name) ?? t('pipelineStageSettings.custom')
    return t(`opportunityStages.${opportunity.stage}`)
  }
  const dateLabel = (value: string | null) => value ? formatOperationDateTime(value, i18n.language, { dateStyle: 'medium' }) : t('pipeline.actionMissing')
  const columns: Array<{ key: PipelineSortBy; title: string }> = [
    { key: 'opportunityName', title: t('pipelineWorklist.sort.opportunity') },
    { key: 'accountName', title: t('pipelineWorklist.sort.account') },
    { key: 'contactName', title: t('pipelineWorklist.sort.contact') },
    { key: 'stage', title: t('pipelineWorklist.sort.stage') },
    { key: 'ownerName', title: t('pipelineWorklist.sort.owner') },
    { key: 'nextActionAt', title: t('pipelineWorklist.sort.nextAction') },
  ]
  return <div className="pipeline-table-scroll"><table className="pipeline-compact-table"><thead><tr>{columns.map((column) => <th key={column.key} aria-sort={sortBy === column.key ? sortDirection === 'asc' ? 'ascending' : 'descending' : 'none'}><Button type="button" onClick={() => onSort(column.key)}>{column.title}{sortBy === column.key && (sortDirection === 'asc' ? <ArrowUp size={13} /> : <ArrowDown size={13} />)}</Button></th>)}</tr></thead><tbody>{opportunities.map((opportunity) => <CompactOpportunityRow key={opportunity.id} opportunity={opportunity} columns={columns} stageLabel={stageLabel(opportunity)} assignableClosers={assignableClosers} stages={stages} pipelines={pipelines} canManagePipeline={canManagePipeline} onUpdated={onUpdated} dateLabel={dateLabel} />)}</tbody></table></div>
}

function CompactOpportunityRow({ opportunity, columns, stageLabel, assignableClosers, stages, pipelines, canManagePipeline, onUpdated, dateLabel }: { opportunity: OpportunityDto; columns: Array<{ key: PipelineSortBy; title: string }>; stageLabel: string; assignableClosers: OpportunityAssigneeDto[] | null; stages: PipelineStageDto[]; pipelines: PipelinesDto['pipelines']; canManagePipeline: boolean; onUpdated: () => void; dateLabel: (value: string | null) => string }) {
  const { t, i18n } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const safeAmount = displayValue(opportunity.amount)
  const numericAmount = safeAmount && Number.isFinite(Number(safeAmount)) ? Number(safeAmount) : null
  const currency = displayValue(opportunity.currency)?.toUpperCase()
  const amountLabel = numericAmount !== null ? new Intl.NumberFormat(i18n.language, { style: 'currency', currency: currency && /^[A-Z]{3}$/.test(currency) ? currency : 'BRL', maximumFractionDigits: 0 }).format(numericAmount) : null
  const activitySubject = displayValue(opportunity.lastActivity?.subject)
  const activityResult = displayValue(opportunity.lastActivity?.result)
  const actionOverdue = Boolean(opportunity.nextActionAt && new Date(opportunity.nextActionAt).getTime() < Date.now() && !terminal(opportunity.stage))
  const nextActionLabel = opportunity.nextActionAt
    ? `${actionOverdue ? `${t('pipeline.viewsList.overdue')} · ` : ''}${displayValue(opportunity.nextAction) ?? t('pipeline.actionMissing')} · ${dateLabel(opportunity.nextActionAt)}`
    : t('pipeline.actionMissing')
  return <tr>
    <td data-label={columns[0].title}><details className="pipeline-compact-details" onToggle={(event) => setExpanded(event.currentTarget.open)}><summary><span>{displayValue(opportunity.name) ?? t('pipeline.unknownOpportunity')}</span>{amountLabel && <small className="pipeline-compact-value">{amountLabel}</small>}</summary>{expanded && <div className="pipeline-compact-expanded"><OpportunityCard opportunity={opportunity} stages={stages} pipelines={pipelines} canManagePipeline={canManagePipeline} assignableClosers={assignableClosers} onUpdated={onUpdated} /></div>}</details></td>
    <td data-label={columns[1].title}>{displayValue(opportunity.accountName) ?? '—'}</td>
    <td data-label={columns[2].title}><span className="pipeline-compact-contact">{displayValue(opportunity.contactName) ?? t('pipelineWorklist.unknownContact')}</span><OpportunityContactLinks email={opportunity.contactEmail} phone={opportunity.contactPhone} emailLabel={t('pipeline.contactEmailLink', { email: displayValue(opportunity.contactEmail) ?? '' })} phoneLabel={t('pipeline.contactPhoneLink', { phone: displayValue(opportunity.contactPhone) ?? '' })} /></td>
    <td data-label={columns[3].title}><span className={opportunity.stage === 'won' ? 'pipeline-stage-pill won' : opportunity.stage === 'lost' ? 'pipeline-stage-pill lost' : 'pipeline-stage-pill'}>{stageLabel}</span></td>
    <td data-label={columns[4].title}>{displayValue(opportunity.ownerName) ?? t('pipeline.unassignedOwner')}</td>
    <td data-label={columns[5].title}><span className={`pipeline-compact-next-action${actionOverdue ? ' overdue' : !opportunity.nextActionAt ? ' missing' : ''}`} title={nextActionLabel}>{opportunity.nextActionAt ? <CalendarClock size={14} aria-hidden="true" /> : <AlertTriangle size={14} aria-hidden="true" />}<span>{nextActionLabel}</span></span><small className="pipeline-compact-secondary">{opportunity.lastActivity ? `${t(`activityTypes.${opportunity.lastActivity.type}`)}${activitySubject ? ` · ${activitySubject}` : ''} · ${formatOperationDateTime(opportunity.lastActivity.occurredAt, i18n.language, { dateStyle: 'short', timeStyle: 'short' })}` : t('pipeline.noInteractions')}</small>{activityResult && <small className="pipeline-compact-secondary">{t('pipeline.activityResult')}: {activityResult}</small>}</td>
  </tr>
}

function OpportunityContactLinks({ email, phone, emailLabel, phoneLabel }: { email: string | null; phone: string | null; emailLabel: string; phoneLabel: string }) {
  const safeEmail = displayValue(email)
  const safePhone = displayValue(phone)
  if (!safeEmail && !safePhone) return null
  const telephone = safePhone?.replace(/[^\d+]/g, '')
  return <span className="pipeline-contact-links">
    {safeEmail && <a href={`mailto:${safeEmail}`} aria-label={emailLabel}><Mail size={13} aria-hidden="true" /><span>{safeEmail}</span></a>}
    {telephone && safePhone && <a href={`tel:${telephone}`} aria-label={phoneLabel}><Phone size={13} aria-hidden="true" /><span>{safePhone}</span></a>}
  </span>
}

function PipelineColumn({ stage, count, opportunities, allStages, pipelines, canManagePipeline, assignableClosers, onUpdated, onPrepareInbox, onDrop, onDropHandled, dropEvent }: { stage: PipelineStageDto; count: number; opportunities: OpportunityDto[]; allStages: PipelineStageDto[]; pipelines: PipelinesDto['pipelines']; canManagePipeline: boolean; assignableClosers: OpportunityAssigneeDto[] | null; onUpdated: () => void; onPrepareInbox: (conversationId: string, draftText: string) => void; onDrop: (opportunityId: string, stageKey: string) => void; onDropHandled: () => void; dropEvent: { opportunityId: string; stageKey: string } | null }) {
  const { t } = useTranslation()
  const [dragOver, setDragOver] = useState(false)
  return <section className={`pipeline-column${dragOver ? ' drag-over' : ''}`} aria-labelledby={`pipeline-stage-${stage.key}`} onDragOver={(event) => { event.preventDefault(); setDragOver(true) }} onDragLeave={(event) => { const target = event.relatedTarget; if (!(target instanceof Node && event.currentTarget.contains(target))) setDragOver(false) }} onDrop={(event) => { event.preventDefault(); setDragOver(false); const opportunityId = event.dataTransfer.getData('text/opportunity-id'); if (opportunityId) onDrop(opportunityId, stage.key) }}>
    <div className="pipeline-column-cards">
      {opportunities.map((opportunity) => <OpportunityCard key={opportunity.id} opportunity={opportunity} stages={allStages} pipelines={pipelines} canManagePipeline={canManagePipeline} assignableClosers={assignableClosers} onUpdated={onUpdated} onPrepareInbox={onPrepareInbox} drop={dropEvent} onDropHandled={onDropHandled} />)}
      {count === 0 && <p className="pipeline-column-empty">{t('pipeline.noDeals')}</p>}
      {count > 0 && opportunities.length === 0 && <p className="pipeline-column-empty pipeline-column-more">{t('pipelineWorklist.stageNotLoaded')}</p>}
    </div>
  </section>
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
    {opportunity.canUpdate && <><form className="opportunity-proposal-form opportunity-proposal-generator" onSubmit={(event) => void generate(event)}><div className="opportunity-proposal-form-heading"><strong>{t('proposalEditor.generatorTitle')}</strong><span>{t('proposalEditor.generatorHint')}</span></div><p className="business-line-template-version" role="status">{proposalTemplateLoading ? t('proposalEditor.templateLoading') : proposalTemplateVersion ? t('proposalEditor.templateVersion', { version: proposalTemplateVersion }) : t('proposalEditor.templateDefault')}</p><div className="opportunity-proposal-fields"><label>{t('pipeline.proposalAmount')}<CurrencyField currency={currency} min={0.01} max={999_999_999_999.99} value={amount} onValueChange={setAmount} required /></label><label>{t('pipeline.proposalCurrency')}<TextField value={currency} onChange={(event) => setCurrency(event.target.value.replace(/[^a-zA-Z]/g, '').slice(0, 3).toUpperCase())} pattern="[A-Za-z]{3}" minLength={3} maxLength={3} required /></label><label>{t('pipeline.proposalBillingTerm')}<SelectField value={billingTerm} onChange={(event) => { if (['monthly', 'quarterly', 'annual', 'one_time'].includes(event.target.value)) setBillingTerm(event.target.value as OpportunityProposalDto['billingTerm']) }}>{(['monthly', 'quarterly', 'annual', 'one_time'] as const).map((term) => <option key={term} value={term}>{t(`pipeline.billingTerms.${term}`)}</option>)}</SelectField></label></div><Suspense fallback={<WorkspaceState kind="loading" compact message={t('proposalEditor.editorLoading')} />}><ProposalRichEditor initialContent={proposalDocument} onChange={setDocument} /></Suspense><div className="opportunity-proposal-submit-row"><Button type="button" disabled={previewLoading || amount === null} onClick={() => void preview()}>{previewLoading ? t('proposalEditor.previewLoading') : <><Eye size={16} aria-hidden="true" />{t('proposalEditor.preview')}</>}</Button><Button className="primary" type="submit" disabled={generating || amount === null}>{generating ? t('common.saving') : t('proposalEditor.generate')}</Button></div></form><form className="opportunity-proposal-form" onSubmit={(event) => void submit(event)}><div className="opportunity-proposal-form-heading"><strong>{t('pipeline.proposalAddTitle')}</strong><span>{t('pipeline.proposalAddHint')}</span></div><div className="opportunity-proposal-fields"><label>{t('pipeline.proposalAmount')}<CurrencyField currency={currency} min={0.01} max={999_999_999_999.99} value={amount} onValueChange={setAmount} required /></label><label>{t('pipeline.proposalCurrency')}<TextField value={currency} onChange={(event) => setCurrency(event.target.value.replace(/[^a-zA-Z]/g, '').slice(0, 3).toUpperCase())} pattern="[A-Za-z]{3}" minLength={3} maxLength={3} required /></label><label>{t('pipeline.proposalBillingTerm')}<SelectField value={billingTerm} onChange={(event) => { if (['monthly', 'quarterly', 'annual', 'one_time'].includes(event.target.value)) setBillingTerm(event.target.value as OpportunityProposalDto['billingTerm']) }}>{(['monthly', 'quarterly', 'annual', 'one_time'] as const).map((term) => <option key={term} value={term}>{t(`pipeline.billingTerms.${term}`)}</option>)}</SelectField></label><label>{t('pipeline.proposalSentAt')}<CalendarField mode="datetime-local" value={sentAt} onValueChange={setSentAt} required /></label></div><label className="opportunity-proposal-file-label">{t('pipeline.proposalFile')}<input ref={fileInputRef} type="file" accept="application/pdf,.pdf" required onChange={(event) => { const selected = event.target.files?.[0] ?? null; setFileValidationError(null); if (selected && selected.size > 16 * 1024 * 1024) { setFile(null); setFileValidationError('tooLarge'); event.target.value = ''; return } if (selected && (!selected.name.toLocaleLowerCase().endsWith('.pdf') || (selected.type && selected.type !== 'application/pdf'))) { setFile(null); setFileValidationError('invalid'); event.target.value = ''; return } setFile(selected) }} /><small>{file?.name ?? t('pipeline.proposalFileHint')}</small></label><Button className="primary opportunity-proposal-submit" type="submit" disabled={saving || amount === null || !file}>{saving ? t('common.saving') : t('pipeline.proposalSave')}</Button></form></>}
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
  return <section className="opportunity-attachments">
    <header><div><h3>{t('pipeline.attachments.title')}</h3><p>{t('pipeline.attachments.hint')}</p></div><Paperclip size={18} aria-hidden="true" /></header>
    {canAdd && <form className="opportunity-attachment-upload" onSubmit={(event) => void upload(event)}><label>{t('pipeline.attachments.chooseFile')}<FileField ref={fileInputRef} accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png" onChange={(event) => { const selected = event.target.files?.[0] ?? null; setFileError(null); if (selected && selected.size > 15 * 1024 * 1024) { setFile(null); setFileError('tooLarge'); event.target.value = ''; return } const extension = selected?.name.match(/\.(pdf|jpe?g|png)$/i)?.[1]?.toLowerCase(); const expectedType = extension === 'pdf' ? 'application/pdf' : extension === 'png' ? 'image/png' : extension ? 'image/jpeg' : null; if (selected && (!selected.size || !expectedType || selected.type && selected.type !== expectedType)) { setFile(null); setFileError('invalid'); event.target.value = ''; return } setFile(selected) }} /><small>{file?.name ?? t('pipeline.attachments.fileHint')}</small></label><Button className="primary" type="submit" disabled={!file || busy}>{busy ? t('common.saving') : t('pipeline.attachments.add')}</Button></form>}
    {fileError && <p className="error" role="alert">{t(`pipeline.attachments.errors.${fileError}`)}</p>}
    {uploadError && <p className="error" role="alert">{t('pipeline.attachments.uploadFailed')}</p>}
    {loadError && <p className="error" role="alert">{t('pipeline.attachments.failed')} <Button type="button" onClick={() => void load()}>{t('platform.retry')}</Button></p>}
    {downloadError && <p className="error" role="alert">{t('pipeline.attachments.downloadFailed')}</p>}
    {attachments === null && !loadError ? <WorkspaceState kind="loading" compact message={t('common.loading')} /> : attachments && attachments.length === 0 ? <p className="opportunity-attachments-empty">{t('pipeline.attachments.empty')}</p> : attachments && <ul>{attachments.map((attachment) => <li key={attachment.id}><div><strong>{attachment.fileName}</strong><small>{new Intl.NumberFormat(i18n.language).format(attachment.fileSize / 1024)} KB · {attachment.createdByName} · {formatOperationDateTime(attachment.createdAt, i18n.language)}</small></div><Button type="button" aria-label={t('pipeline.attachments.downloadFile', { fileName: attachment.fileName })} disabled={downloadingId === attachment.id} onClick={() => void download(attachment)}><Download size={15} aria-hidden="true" />{downloadingId === attachment.id ? t('common.loading') : t('pipeline.attachments.download')}</Button></li>)}</ul>}
  </section>
}

function OpportunityCard({ opportunity, stages: availableStages, pipelines, canManagePipeline, assignableClosers, onUpdated, onPrepareInbox = () => undefined, drop, onDropHandled }: { opportunity: OpportunityDto; stages: PipelineStageDto[]; pipelines: PipelinesDto['pipelines']; canManagePipeline: boolean; assignableClosers: OpportunityAssigneeDto[] | null; onUpdated: () => void; onPrepareInbox?: (conversationId: string, draftText: string) => void; drop?: { opportunityId: string; stageKey: string } | null; onDropHandled?: () => void }) {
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
  const [commitmentsLoading, setCommitmentsLoading] = useState(false)
  const [commitmentsError, setCommitmentsError] = useState(false)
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
  const dueAt = opportunity.nextActionAt ? new Date(opportunity.nextActionAt) : null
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
  useEffect(() => {
    if (open && activeTab === OPPORTUNITY_MODAL_TAB.overview && conversationContextExpanded && conversationContexts === null && !contextsLoading && !contextsError) void loadConversationContexts()
  }, [activeTab, open, conversationContextExpanded, conversationContexts, contextsLoading, contextsError, loadConversationContexts])
  useEffect(() => {
    if (open && activeTab === OPPORTUNITY_MODAL_TAB.overview && conversationContextExpanded && commitmentTasks === null && !commitmentsLoading && !commitmentsError) void loadCommitmentActivities()
  }, [activeTab, commitmentTasks, commitmentsError, commitmentsLoading, conversationContextExpanded, loadCommitmentActivities, open])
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
    if ((history !== null && activities !== null && timelineTasks !== null && timelineProposals !== null) || timelineLoading) return
    setTimelineLoading(true); setTimelineError(false)
    try {
      const [stageHistory, activityList, taskList, proposalList] = await Promise.all([api.opportunities.history(opportunity.id), api.opportunities.activities.list(opportunity.id), api.opportunities.timelineTasks(opportunity.id), api.opportunities.proposals.list(opportunity.id)])
      setHistory(stageHistory); setActivities(activityList); setTimelineTasks(taskList); setTimelineProposals(proposalList)
    } catch { setTimelineError(true) }
    finally { setTimelineLoading(false) }
  }, [activities, history, opportunity.id, timelineLoading, timelineProposals, timelineTasks])
  useEffect(() => {
    if (open && activeTab === OPPORTUNITY_MODAL_TAB.history && (history === null || activities === null || timelineTasks === null || timelineProposals === null) && !timelineLoading && !timelineError) void loadTimeline()
  }, [activeTab, activities, history, timelineTasks, timelineProposals, loadTimeline, open, timelineError, timelineLoading])
  const openActivityForm = () => {
    setQuickActivityMode(false)
    setActiveTab(OPPORTUNITY_MODAL_TAB.history)
    setActivityFormOpen(true)
    setFocusActivityForm(true)
  }
  const openQuickActivity = (type: ActivityType, subject: string) => {
    setQuickActivityMode(true)
    setActivityType(type)
    setActivitySubject(subject)
    setActivityDetails('')
    setActivityResult('')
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
      <form className="opportunity-meet-schedule" onSubmit={(event) => void scheduleMeet(event)}><strong>{t('pipeline.meet.scheduleTitle')}</strong><small>{t('pipeline.meet.scheduleHint', { timeZone: OPERATION_TIME_ZONE })}</small><div><label>{t('pipeline.meet.startAt')}<CalendarField mode="datetime-local" value={scheduleStart} onValueChange={setScheduleStart} required min={localDateTime()} disabled={scheduleBusy || !canScheduleMeet} /></label><label>{t('pipeline.meet.endAt')}<CalendarField mode="datetime-local" value={scheduleEnd} onValueChange={setScheduleEnd} required min={scheduleStart} disabled={scheduleBusy || !canScheduleMeet} /></label></div><Button className="primary" type="submit" disabled={!canScheduleMeet || scheduleBusy || meetBusy || !scheduleStart || !scheduleEnd}>{scheduleBusy ? t('pipeline.meet.scheduling') : t('pipeline.meet.schedule')}</Button></form>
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
    {opportunity.canUpdate && !terminal(opportunity.stage) && <Button type="button" className="opportunity-next-action-shortcut" aria-expanded={nextActionFormOpen} onClick={() => nextActionFormOpen ? setNextActionFormOpen(false) : openNextActionForm()}><CalendarClock size={15} aria-hidden="true" />{t(nextActionFormOpen ? 'pipeline.cancelNextAction' : 'pipeline.scheduleNextAction')}</Button>}
    {nextActionSaved && <p className="opportunity-next-action-success" role="status">{t('pipeline.nextActionSaved')}</p>}
    {nextActionFormOpen && <form className="opportunity-next-action-form" onSubmit={(event) => void saveNextAction(event)}>
      <label>{t('pipeline.nextAction')}<TextField value={nextActionDraft} onChange={(event) => setNextActionDraft(event.target.value)} minLength={3} maxLength={500} required /></label>
      <label>{t('pipeline.nextActionAt')}<CalendarField mode="datetime-local" value={nextActionAtDraft} onValueChange={setNextActionAtDraft} required /></label>
      {nextActionSaveError && <p className="form-error" role="alert">{nextActionSaveError}</p>}
      <Button type="submit" className="primary" disabled={nextActionSaving}>{nextActionSaving ? t('common.saving') : t('pipeline.saveNextAction')}<Save size={14} aria-hidden="true" /></Button>
    </form>}
    <div className="opportunity-summary-meta">
      <div className="opportunity-summary-contact"><strong><UserRound size={14} aria-hidden="true" />{contactName ?? t('pipelineWorklist.unknownContact')}</strong><OpportunityContactLinks email={opportunity.contactEmail} phone={opportunity.contactPhone} emailLabel={t('pipeline.contactEmailLink', { email: displayValue(opportunity.contactEmail) ?? '' })} phoneLabel={t('pipeline.contactPhoneLink', { phone: displayValue(opportunity.contactPhone) ?? '' })} /></div>
      {!terminal(opportunity.stage) && assignableClosers && (canManagePipeline || opportunity.ownerUserId === null) ? <label className="opportunity-owner-picker">{t('opportunityAssignment.assignCloser')}<SelectField aria-label={t('opportunityAssignment.assignCloserFor', { opportunity: opportunityName })} value={opportunity.ownerUserId ?? UNASSIGNED_OWNER_VALUE} disabled={ownerSaving} onChange={(event) => void assignOwner(event.target.value === UNASSIGNED_OWNER_VALUE ? '' : event.target.value)}>{opportunity.ownerUserId && !currentOwnerIsEligible && <option value={opportunity.ownerUserId} disabled>{t('opportunityAssignment.currentOutsideLine', { name: displayValue(opportunity.ownerName) ?? t('pipeline.unassignedOwner') })}</option>}<option value={UNASSIGNED_OWNER_VALUE} disabled={!canManagePipeline}>{t('pipeline.unassignedOwner')}</option>{opportunityClosers.map((closer) => <option key={closer.id} value={closer.id}>{closer.name}</option>)}</SelectField></label> : <div className="opportunity-owner-fallback"><small>{t('opportunityAssignment.assignCloser')}</small><strong>{displayValue(opportunity.ownerName) ?? t('pipeline.unassignedOwner')}</strong></div>}
      <p className="opportunity-person opportunity-created-by">{opportunity.createdByType === 'human' ? t('pipeline.createdBy', { name: displayValue(opportunity.createdByName) ?? t('pipeline.unknownCreator') }) : t(`pipeline.creationModes.${opportunity.createdByType}`)}</p>
    </div>
    <div className="opportunity-last-activity"><History size={14} aria-hidden="true" /><span><strong>{t('pipeline.latestInteraction')}</strong>{opportunity.lastActivity ? <><small>{t(`activityTypes.${opportunity.lastActivity.type}`)}{latestActivitySubject ? ` · ${latestActivitySubject}` : ''}</small>{latestActivityResult && <small>{t('pipeline.activityResult')}: {latestActivityResult}</small>}<small>{formatOperationDateTime(opportunity.lastActivity.occurredAt, i18n.language)}</small></> : <small>{t('pipeline.noInteractions')}</small>}</span></div>
    <section className="opportunity-context-section">
      <button type="button" className="opportunity-context-toggle" aria-expanded={conversationContextExpanded} aria-controls={`opportunity-${opportunity.id}-context`} onClick={() => setConversationContextExpanded((expanded) => !expanded)}><span>{t('pipeline.conversationContext')}</span><ChevronDown size={15} aria-hidden="true" /></button>
      {conversationContextExpanded && <div id={`opportunity-${opportunity.id}-context`} className="opportunity-context-content">
        {contextsLoading && <WorkspaceState kind="loading" compact message={t('pipeline.contextLoading')} />}
        {contextsError && <WorkspaceState kind="error" compact message={t('pipeline.contextLoadFailed')}><Button onClick={() => void loadConversationContexts()}>{t('platform.retry')}</Button></WorkspaceState>}
        {conversationContexts?.length === 0 && <p className="opportunity-context-empty">{t('pipeline.noConversationContext')}</p>}
        {conversationContexts?.map((context) => <article key={context.conversationId} className="opportunity-conversation-context-item"><small>{formatDate(context.capturedAt)}</small><p>{context.summary}</p>{context.confirmedFacts.length > 0 && <div><strong>{t('pipeline.confirmedFacts')}</strong><ul>{context.confirmedFacts.map((fact, index) => <li key={`${context.conversationId}-fact-${index}`}>{fact}</li>)}</ul></div>}{context.unknowns.length > 0 && <div><strong>{t('pipeline.openQuestions')}</strong><ul>{context.unknowns.map((unknown, index) => <li key={`${context.conversationId}-unknown-${index}`}>{unknown}</li>)}</ul></div>}</article>)}
        <section className="opportunity-commitments"><h4>{t('pipeline.commitmentsTitle')}</h4>{commitmentsLoading && <WorkspaceState kind="loading" compact message={t('pipeline.contextLoading')} />}{commitmentsError && <WorkspaceState kind="error" compact message={t('pipeline.commitmentsLoadFailed')}><Button onClick={() => void loadCommitmentActivities()}>{t('platform.retry')}</Button></WorkspaceState>}{!commitmentsLoading && !commitmentsError && commitmentTasks?.map((task) => <article key={task.id}><span>{t(`tasks.types.${task.type}`)} · {formatDate(task.dueAt)}</span><strong>{task.title}</strong>{task.assignedToName && <small>{t('pipeline.commitmentAssignedTo', { name: task.assignedToName })}</small>}</article>)}{!commitmentsLoading && !commitmentsError && commitmentTasks?.length === 0 && <p className="opportunity-context-empty">{t('pipeline.commitmentsEmpty')}</p>}</section>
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
      {error && <p className="error">{error}</p>}<Button className="primary" disabled={saving || transferLoading || !targetKey}>{saving ? t('common.saving') : targetStage === 'won' ? t('pipeline.confirmWon') : targetStage === 'lost' ? t('pipeline.confirmLost') : t(activeTab === OPPORTUNITY_MODAL_TAB.edit ? 'pipeline.saveOpportunityDetails' : 'pipeline.saveTransition')}<Save size={14} /></Button>
    </form> : null
  const timelineContent = activities !== null && <div className="opportunity-timeline">
      {opportunity.canUpdate && <>
        <Button className="opportunity-edit opportunity-log-activity" aria-expanded={activityFormOpen} onClick={() => { if (activityFormOpen) cancelActivityForm(); else openActivityForm() }}><MessageSquarePlus size={14} />{t('pipeline.logActivity')}</Button>
        <div className="pipeline-quick-activities" role="group" aria-label={t('pipeline.quickActivities')}>
          <Button type="button" onClick={() => openQuickActivity('call', t('pipeline.quickCall'))}><Phone size={14} />{t('pipeline.quickCall')}</Button>
          <Button type="button" onClick={() => openQuickActivity('meeting', t('pipeline.quickMeeting'))}><CalendarClock size={14} />{t('pipeline.quickMeeting')}</Button>
          <Button type="button" onClick={() => openQuickActivity('message', t('pipeline.quickMessage'))}><Mail size={14} />{t('pipeline.quickMessage')}</Button>
        </div>
        {activityFormOpen && <form ref={activityFormRef} className="activity-form" onSubmit={submitActivity}>
        <strong>{t('pipeline.logActivity')}</strong>
      <div className={`activity-form-fields${quickActivityMode ? ' is-quick' : ''}`}>{!quickActivityMode && <label>{t('pipeline.activityType')}<SelectField value={activityType} onChange={(event) => { if (isActivityType(event.target.value)) setActivityType(event.target.value) }}>{activityTypes.map((type) => <option key={type} value={type}>{t(`activityTypes.${type}`)}</option>)}</SelectField></label>}<label>{t('pipeline.activitySubject')}<TextField value={activitySubject} onChange={(event) => setActivitySubject(event.target.value)} minLength={2} maxLength={240} required /></label>{!quickActivityMode && <label>{t('pipeline.occurredAt')}<CalendarField mode="datetime-local" value={activityOccurredAt} onValueChange={(value) => setActivityOccurredAt(value)} required /></label>}<label>{t('pipeline.activityResult')}<TextField value={activityResult} onChange={(event) => setActivityResult(event.target.value)} maxLength={1000} required={quickActivityMode} /></label>{!quickActivityMode && <label className="activity-details-field">{t('pipeline.activityDetails')}<TextareaField value={activityDetails} onChange={(event) => setActivityDetails(event.target.value)} maxLength={5000} /></label>}</div>
        {error && <p className="error">{error}</p>}<div className="activity-form-actions"><Button type="button" disabled={activitySaving} onClick={cancelActivityForm}>{t('common.cancel')}</Button><Button className="primary" disabled={activitySaving}>{activitySaving ? t('common.saving') : t('pipeline.saveActivity')}</Button></div>
      </form>}
      </>}
      {timeline.length === 0 ? <p className="activity-empty">{t('pipeline.noTimeline')}</p> : <div className="opportunity-history-visual">
        {timelineRail && <span className="opportunity-history-track" aria-hidden="true" style={{ top: timelineRail.top, height: timelineRail.height }} />}
        <ol ref={timelineListRef} className="opportunity-history opportunity-visual-timeline">{timeline.map((item, index) => {
        const itemDay = operationDateKey(item.timestamp)
        const previousDay = index > 0 ? operationDateKey(timeline[index - 1].timestamp) : null
        const title = item.kind === 'stage' ? item.fromStage ? `${item.fromStage === 'custom' ? displayValue(item.fromPipelineStageName) ?? t('pipelineStageSettings.custom') : t(`opportunityStages.${item.fromStage}`)} → ${item.toStage === 'custom' ? displayValue(item.toPipelineStageName) ?? t('pipelineStageSettings.custom') : t(`opportunityStages.${item.toStage}`)}` : t('pipeline.opportunityCreated') : item.kind === 'task' ? `${t('tasks.lead')} · ${item.title}` : item.kind === 'proposal' ? `${t('pipeline.proposalVersion', { version: item.version })} · ${new Intl.NumberFormat(i18n.language, { style: 'currency', currency: item.currency }).format(Number(item.amount))}` : `${t(`activityTypes.${item.type}`)}${displayValue(item.subject) ? ` · ${displayValue(item.subject)}` : ''}`
        const details = displayValue(item.kind === 'stage' ? item.reason : item.kind === 'task' ? `${item.status === 'open' ? t('tasks.openStatus') : item.status === 'completed' ? t('taskCompletion.results.completed') : t('tasks.status.cancelled')} · ${t('tasks.dueAt')}: ${formatDate(item.dueAt)}` : item.kind === 'proposal' ? t(`pipeline.billingTerms.${item.billingTerm}`) : item.details)
        const actorName = displayValue(item.kind === 'proposal' ? item.createdByName : item.actorName) ?? t('pipeline.unknownCreator')
        const result = item.kind === 'activity' ? displayValue(item.result) : null
        return <Fragment key={`${item.kind}-${item.id}`}>{itemDay !== previousDay && <li className="opportunity-history-date" role="presentation"><span>{formatOperationDateTime(item.timestamp, i18n.language, { dateStyle: 'full' })}</span></li>}<li className={`timeline-event timeline-event-${item.kind}`}><span className="timeline-marker" aria-hidden="true"/><span>{title}</span>{item.kind === 'activity' && opportunity.canUpdate && <IconButton className="pipeline-activity-delete" label={t('pipeline.deleteActivity')} disabled={activityDeleting} onClick={() => setActivityToDelete(item)}><Trash2 size={14} aria-hidden="true" /></IconButton>}<small>{actorName} · {formatDate(item.timestamp)}</small>{details && <p>{details}</p>}{result && <p><strong>{t('pipeline.activityResult')}:</strong> {result}</p>}</li></Fragment>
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
        <span className="opportunity-card-top"><strong>{opportunityName}</strong>{stale && <span className="stale-flag">{t('pipeline.stale')}</span>}</span>
        <span className="opportunity-card-compact-meta">{[accountName, contactName ?? t('pipelineWorklist.unknownContact')].filter(Boolean).join(' · ')}</span>
        <span className="opportunity-card-owner"><UserRound size={12} aria-hidden="true" />{opportunity.ownerName ?? t('pipeline.unassignedOwner')}</span>
        <span className="opportunity-card-compact-footer"><span className="pipeline-stage-pill">{stageLabel}</span>{amountLabel && <strong className="opportunity-value">{amountLabel}</strong>}</span>
        <span className={`opportunity-card-compact-action${overdue ? ' overdue' : !opportunity.nextActionAt ? ' missing' : ''}`} title={nextActionLabel}>
          {opportunity.nextActionAt ? <CalendarClock size={14} aria-hidden="true" /> : <AlertTriangle size={14} aria-hidden="true" />}
          <span>{nextActionLabel}</span>
        </span>
      </Button>
      {opportunity.canUpdate && <IconButton className="opportunity-card-log-activity" label={t('pipeline.logActivity')} onClick={() => { setOpen(true); setActiveTab(OPPORTUNITY_MODAL_TAB.history); setQuickActivityMode(false); setActivityFormOpen(false) }}><MessageSquarePlus size={15} aria-hidden="true" /></IconButton>}
    </article>
    <Modal open={open} onOpenChange={(nextOpen) => { setOpen(nextOpen); if (!nextOpen) { setPendingDropKey(null); setEditing(false); setTargetKey(currentKey); setTargetPipelineId(opportunity.pipelineId); setTargetStages(availableStages); setActiveTab(OPPORTUNITY_MODAL_TAB.overview) } }} title={opportunityName} description={modalDescription || undefined} closeLabel={t('common.close')} className="pipeline-opportunity-modal">
      {pendingDropKey && <p className="pipeline-drop-confirmation">{t('pipeline.dropConfirmation', { stage: availableStages.find((item) => item.key === pendingDropKey)?.name ?? t(`opportunityStages.${targetStage}`) })}</p>}
      <Tabs className="opportunity-modal-tabs" role="tablist" aria-label={t('pipeline.tabsLabel')} onKeyDown={handleTabKeyDown}>
        {availableModalTabs.map((tab) => <Button key={tab} type="button" id={`opportunity-${opportunity.id}-tab-${tab}`} role="tab" aria-selected={activeTab === tab} aria-controls={`opportunity-${opportunity.id}-panel`} tabIndex={activeTab === tab ? 0 : -1} className={activeTab === tab ? 'is-active' : ''} onClick={() => activateModalTab(tab)}>{tab === OPPORTUNITY_MODAL_TAB.overview ? <LayoutGrid size={15} aria-hidden="true" /> : tab === OPPORTUNITY_MODAL_TAB.history ? <History size={15} aria-hidden="true" /> : tab === OPPORTUNITY_MODAL_TAB.proposals ? <FileText size={15} aria-hidden="true" /> : tab === OPPORTUNITY_MODAL_TAB.attachments ? <Paperclip size={15} aria-hidden="true" /> : tab === OPPORTUNITY_MODAL_TAB.edit ? <Save size={15} aria-hidden="true" /> : <TrendingUp size={15} aria-hidden="true" />}{tabTitle(tab)}</Button>)}
      </Tabs>
      <section key={activeTab} className="opportunity-modal-panel" id={`opportunity-${opportunity.id}-panel`} role="tabpanel" aria-labelledby={`opportunity-${opportunity.id}-tab-${activeTab}`} tabIndex={0}>
        {activeTab === OPPORTUNITY_MODAL_TAB.overview && details}
        {activeTab === OPPORTUNITY_MODAL_TAB.history && (timelineLoading ? <WorkspaceState kind="loading" compact message={t('pipeline.timelineLoading')} /> : timelineError ? <WorkspaceState kind="error" compact message={t('errors.loadOpportunityHistory')}><Button onClick={() => void loadTimeline()}>{t('platform.retry')}</Button></WorkspaceState> : timelineContent)}
        {activeTab === OPPORTUNITY_MODAL_TAB.proposals && <OpportunityProposals opportunity={opportunity} onUpdated={onProposalRecorded} />}
        {activeTab === OPPORTUNITY_MODAL_TAB.attachments && <OpportunityAttachments opportunity={opportunity} canAdd={canEditDetails} />}
        {activeTab === OPPORTUNITY_MODAL_TAB.edit && <div className="opportunity-move-panel">{moveForm}</div>}
        {activeTab === OPPORTUNITY_MODAL_TAB.move && <div className="opportunity-move-panel">{moveForm}</div>}
      </section>
    </Modal>
    <ConfirmDialog open={activityToDelete !== null} onOpenChange={(open) => { if (!open && !activityDeleting) setActivityToDelete(null) }} title={t('pipeline.deleteActivity')} description={t('pipeline.deleteActivityConfirm', { subject: activityToDelete?.subject ?? '' })} confirmLabel={activityDeleting ? t('pipeline.deletingActivity') : t('pipeline.deleteActivity')} cancelLabel={t('common.cancel')} closeLabel={t('common.close')} destructive onConfirm={deleteActivity} />
  </>
}
