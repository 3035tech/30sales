import { Tabs } from '../components/ui/TabList'
import { PaginationPages } from '../components/ui/PaginationPages'
import { Button, IconButton, NumericField, SelectField, TextField } from '../components/ui/FormControls'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowDown, ArrowUp, CalendarClock, ChevronLeft, ChevronRight, CircleDollarSign, Clock3, Filter, LayoutGrid, List, Plus, RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { WorkspaceState } from '../components/ui/WorkspaceState'
import { handleTabListKeyDown } from '../components/ui/tabs'
import { api, type OpportunityAssigneeDto, type OpportunityDto, type OpportunityPipelineSummaryDto, type PipelineStageDto, type PipelinesDto } from '../lib/api'
import { formatOperationDate, formatOperationDateTime, operationDayBoundary } from '../lib/dateTime'
import './Pipeline.css'
import './ActivityTimeline.css'
import { CreatePipelineOpportunityModal } from './CreatePipelineOpportunityModal'
import { displayValue } from '../lib/formatters'
import { OpportunityCard, OpportunityContactLinks, terminal } from './pipeline/OpportunityCard'

type PipelineView = 'mine' | 'all' | 'unassigned' | 'no_next_action' | 'overdue' | 'stale'
type PipelineMode = 'board' | 'list'
type PipelineSortBy = 'nextActionAt' | 'accountName' | 'contactName' | 'stageChangedAt' | 'opportunityName' | 'stage' | 'ownerName'
type DeadlineFilter = 'any' | 'no_action' | 'overdue' | 'today' | 'next7'
const pipelineSortOptions = ['nextActionAt', 'accountName', 'contactName', 'stageChangedAt', 'opportunityName', 'stage', 'ownerName'] as const satisfies readonly PipelineSortBy[]
const deadlineFilters = ['any', 'no_action', 'overdue', 'today', 'next7'] as const satisfies readonly DeadlineFilter[]
const PIPELINE_BOARD_PAGE_SIZE = 100
function isPipelineSortBy(value: string): value is PipelineSortBy { return pipelineSortOptions.some((option) => option === value) }
function isDeadlineFilter(value: string): value is DeadlineFilter { return deadlineFilters.some((option) => option === value) }

export function PipelineWorkspace({ onPrepareInbox, onOpenTask, onOpenConversation, canManageTasks = false, currentUserId }: { onPrepareInbox: (conversationId: string, draftText: string) => void; onOpenTask: (taskId: string) => void; onOpenConversation: (conversationId: string) => void; canManageTasks?: boolean; currentUserId?: string }) {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const opportunityId = searchParams.get('opportunityId') ?? undefined
  const [view, setView] = useState<PipelineView>(() => { const requested = searchParams.get('view'); return ['mine', 'all', 'unassigned', 'no_next_action', 'overdue', 'stale'].includes(requested ?? '') ? requested as PipelineView : 'mine' })
  const [mode, setMode] = useState<PipelineMode>(() => {
    const saved = localStorage.getItem('pipeline_view_mode')
    return saved === 'list' ? 'list' : 'board'
  })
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
      const pageQuery = { ...listFilters, pipelineId, view, opportunityId, search: debouncedSearch || undefined, sortBy, sortDirection }
      const [page, settings, nextSummary] = await Promise.all([
        api.opportunities.listPage({ ...pageQuery, limit: mode === 'board' ? PIPELINE_BOARD_PAGE_SIZE : pageSize, offset: mode === 'list' ? pageOffset : 0 }),
        api.opportunities.pipelineStages.list(pipelineId),
        api.opportunities.summary({ ...listFilters, pipelineId, view, search: debouncedSearch || undefined }).then((result) => ({ result, failed: false as const })).catch(() => ({ result: null, failed: true as const })),
      ])
      let loadedOpportunities = page.data
      let hasNextPage = page.pagination.hasNextPage
      while (mode === 'board' && hasNextPage && revision === requestRevision.current) {
        const nextPage = await api.opportunities.listPage({ ...pageQuery, limit: PIPELINE_BOARD_PAGE_SIZE, offset: loadedOpportunities.length })
        loadedOpportunities = [...loadedOpportunities, ...nextPage.data]
        hasNextPage = nextPage.pagination.hasNextPage
      }
      if (revision === requestRevision.current) { pipelinesRef.current = pipelineData; setPipelines(pipelineData); selectedPipelineIdRef.current = pipelineId; setSelectedPipelineId(pipelineId); setOpportunities(mode === 'board' ? loadedOpportunities : page.data); setTotal(page.pagination.total); setHasMore(mode === 'board' ? false : page.pagination.hasNextPage); setStageSettings(settings); setSummary(nextSummary.result); setSummaryFailed(nextSummary.failed); if (nextSummary.result) setViewCounts(nextSummary.result.viewCounts) }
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
    <header className="leads-heading"><div><h2>{t('pipeline.title')}</h2></div><div className="pipeline-header-actions"><div className="pipeline-mode-toggle" role="group" aria-label={t('pipelineWorklist.mode')}><Button type="button" className={mode === 'board' ? 'selected' : ''} aria-pressed={mode === 'board'} onClick={() => { setMode('board'); localStorage.setItem('pipeline_view_mode', 'board') }}><LayoutGrid size={15} />{t('pipelineWorklist.boardMode')}</Button><Button type="button" className={mode === 'list' ? 'selected' : ''} aria-pressed={mode === 'list'} onClick={() => { setMode('list'); localStorage.setItem('pipeline_view_mode', 'list') }}><List size={15} />{t('pipelineWorklist.listMode')}</Button></div>{pipelines && <label className="pipeline-select-label">{t('pipeline.selectPipeline')}<SelectField value={selectedPipelineId} onChange={(event) => { const nextPipeline = visiblePipelines.find((item) => item.id === event.target.value); if (!nextPipeline) return; selectedPipelineIdRef.current = nextPipeline.id; setSelectedPipelineId(nextPipeline.id); updateBusinessLineFilter(nextPipeline.businessLineId ?? 'all'); setStageFilter(''); setPageOffset(0) }}>{visiblePipelines.map((item) => <option key={item.id} value={item.id}>{item.name}{item.isDefault ? ` · ${t('pipeline.defaultPipeline')}` : ''}</option>)}</SelectField></label>}<Button type="button" disabled={!selectedPipeline} onClick={() => setCreateOpportunityOpen(true)}><Plus size={15} />{t('opportunityCreate.add')}</Button>{stageSettings.canManage && <Button type="button" onClick={() => navigate('/settings/pipeline')}>{t('pipelineStageSettings.openSettings')}</Button>}<Button className="refresh" onClick={() => void refresh(true)} aria-label={t('pipeline.refresh')}><RefreshCw size={16} /></Button></div></header>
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
    {loading && opportunities.length === 0 ? <div className="pipeline-board pipeline-sk-board" aria-hidden="true">{Array.from({ length: 3 }, (_, col) => <div key={col} className="pipeline-column"><header><h3 className="skeleton pipeline-sk-col-title" /><span className="skeleton pipeline-sk-col-badge" /></header>{Array.from({ length: 3 }, (_, i) => <div key={i} className="skeleton pipeline-sk-card" />)}</div>)}</div> : opportunities.length === 0 ? <WorkspaceState kind={error ? 'error' : 'empty'} message={error || (hasActiveFilters ? t('pipeline.emptySearch') : t('pipeline.empty'))} detail={error || hasActiveFilters ? undefined : t('pipeline.emptyHint')}>{error && <Button type="button" onClick={() => void refresh()}>{t('platform.retry')}</Button>}</WorkspaceState> : mode === 'list' ? <CompactOpportunityTable opportunities={opportunities} stages={stageSettings.stages} pipelines={pipelines?.pipelines ?? []} canManagePipeline={pipelines?.canManage ?? false} canManageTasks={canManageTasks} currentUserId={currentUserId} assignableClosers={assignableClosers} onUpdated={() => void refresh()} onOpenTask={onOpenTask} onOpenConversation={onOpenConversation} sortBy={sortBy} sortDirection={sortDirection} onSort={(key) => { if (key === sortBy) setSortDirection((direction) => direction === 'asc' ? 'desc' : 'asc'); else { setSortBy(key); setSortDirection('asc') } }} /> : <>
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
      {activeStages.map((stage) => <PipelineColumn key={stage.key} stage={stage} count={stageCounts[stage.key] ?? 0} opportunities={opportunitiesByStage[stage.isSystem ? stage.stage : stage.key] ?? []} allStages={activeStages} pipelines={pipelines?.pipelines ?? []} canManagePipeline={pipelines?.canManage ?? false} canManageTasks={canManageTasks} currentUserId={currentUserId} assignableClosers={assignableClosers} onUpdated={() => void refresh()} onPrepareInbox={onPrepareInbox} onOpenTask={onOpenTask} onOpenConversation={onOpenConversation} onDrop={(opportunityId, stageKey) => setDropEvent({ opportunityId, stageKey })} onDropHandled={() => setDropEvent(null)} dropEvent={dropEvent} />)}
      </div>
    </>}
    {mode === 'board' && hasMore && <Button className="pipeline-load-more" onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? t('common.loading') : t('pipeline.loadMore')}</Button>}
    {mode === 'list' && <footer className="pipeline-list-footer"><div className="pipeline-list-footer-summary"><span>{t('table.range', { from: total ? pageOffset + 1 : 0, to: pageOffset + opportunities.length, total })}</span><label>{t('table.rowsPerPage')}<SelectField value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPageOffset(0) }}><option value={10}>10</option><option value={25}>25</option><option value={50}>50</option><option value={100}>100</option></SelectField></label></div>{total > pageSize && <nav className="pipeline-page-navigation" aria-label={t('pipelineWorklist.pagination')}><Button type="button" aria-label={t('table.previous')} disabled={pageOffset === 0 || loading} onClick={() => setPageOffset((offset) => Math.max(0, offset - pageSize))}><ChevronLeft size={16} aria-hidden="true" /></Button><PaginationPages page={Math.floor(pageOffset / pageSize) + 1} pageCount={Math.ceil(total / pageSize)} onPageChange={(page) => setPageOffset((page - 1) * pageSize)} disabled={loading} /><form onSubmit={(event) => { event.preventDefault(); const page = pageInput; const pageCount = Math.ceil(total / pageSize); if (page !== null && Number.isInteger(page) && page >= 1 && page <= pageCount) setPageOffset((page - 1) * pageSize) }}><label>{t('pipelineWorklist.goToPage')}<NumericField mode="integer" min={1} max={Math.ceil(total / pageSize)} value={pageInput} onValueChange={setPageInput} /></label><Button type="submit">{t('pipelineWorklist.go')}</Button></form><Button type="button" aria-label={t('table.next')} disabled={!hasMore || loading} onClick={() => setPageOffset((offset) => offset + pageSize)}><ChevronRight size={16} aria-hidden="true" /></Button></nav>}</footer>}
    <p className="pipeline-note"><Clock3 size={14} />{t('pipeline.staleRule')}</p>
    <CreatePipelineOpportunityModal open={createOpportunityOpen} onOpenChange={setCreateOpportunityOpen} pipeline={selectedPipeline} stages={stageSettings.stages} onCreated={() => void refresh()} />
  </section>
}

function CompactOpportunityTable({ opportunities, stages, pipelines, canManagePipeline, canManageTasks, currentUserId, assignableClosers, onUpdated, onOpenTask, onOpenConversation, sortBy, sortDirection, onSort }: { opportunities: OpportunityDto[]; stages: PipelineStageDto[]; pipelines: PipelinesDto['pipelines']; canManagePipeline: boolean; canManageTasks: boolean; currentUserId?: string; assignableClosers: OpportunityAssigneeDto[] | null; onUpdated: () => void; onOpenTask: (taskId: string) => void; onOpenConversation: (conversationId: string) => void; sortBy: PipelineSortBy; sortDirection: 'asc' | 'desc'; onSort: (key: PipelineSortBy) => void }) {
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
  return <div className="pipeline-table-scroll"><table className="pipeline-compact-table"><thead><tr>{columns.map((column) => <th key={column.key} aria-sort={sortBy === column.key ? sortDirection === 'asc' ? 'ascending' : 'descending' : 'none'}><Button type="button" onClick={() => onSort(column.key)}>{column.title}{sortBy === column.key && (sortDirection === 'asc' ? <ArrowUp size={13} /> : <ArrowDown size={13} />)}</Button></th>)}</tr></thead><tbody>{opportunities.map((opportunity) => <CompactOpportunityRow key={opportunity.id} opportunity={opportunity} columns={columns} stageLabel={stageLabel(opportunity)} assignableClosers={assignableClosers} stages={stages} pipelines={pipelines} canManagePipeline={canManagePipeline} canManageTasks={canManageTasks} currentUserId={currentUserId} onUpdated={onUpdated} onOpenTask={onOpenTask} onOpenConversation={onOpenConversation} dateLabel={dateLabel} />)}</tbody></table></div>
}

function CompactOpportunityRow({ opportunity, columns, stageLabel, assignableClosers, stages, pipelines, canManagePipeline, canManageTasks, currentUserId, onUpdated, onOpenTask, onOpenConversation, dateLabel }: { opportunity: OpportunityDto; columns: Array<{ key: PipelineSortBy; title: string }>; stageLabel: string; assignableClosers: OpportunityAssigneeDto[] | null; stages: PipelineStageDto[]; pipelines: PipelinesDto['pipelines']; canManagePipeline: boolean; canManageTasks: boolean; currentUserId?: string; onUpdated: () => void; onOpenTask: (taskId: string) => void; onOpenConversation: (conversationId: string) => void; dateLabel: (value: string | null) => string }) {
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
  <td data-label={columns[0].title}><details className="pipeline-compact-details" onToggle={(event) => setExpanded(event.currentTarget.open)}><summary><span>{displayValue(opportunity.name) ?? t('pipeline.unknownOpportunity')}</span>{amountLabel && <small className="pipeline-compact-value">{amountLabel}</small>}</summary>{expanded && <div className="pipeline-compact-expanded"><OpportunityCard opportunity={opportunity} stages={stages} pipelines={pipelines} canManagePipeline={canManagePipeline} canManageTasks={canManageTasks} currentUserId={currentUserId} assignableClosers={assignableClosers} onUpdated={onUpdated} onOpenTask={onOpenTask} onOpenConversation={onOpenConversation} /></div>}</details></td>
    <td data-label={columns[1].title}>{displayValue(opportunity.accountName) ?? '—'}</td>
    <td data-label={columns[2].title}><span className="pipeline-compact-contact">{displayValue(opportunity.contactName) ?? t('pipelineWorklist.unknownContact')}</span><OpportunityContactLinks email={opportunity.contactEmail} phone={opportunity.contactPhone} emailLabel={t('pipeline.contactEmailLink', { email: displayValue(opportunity.contactEmail) ?? '' })} phoneLabel={t('pipeline.contactPhoneLink', { phone: displayValue(opportunity.contactPhone) ?? '' })} /></td>
    <td data-label={columns[3].title}><span className={opportunity.stage === 'won' ? 'pipeline-stage-pill won' : opportunity.stage === 'lost' ? 'pipeline-stage-pill lost' : 'pipeline-stage-pill'}>{stageLabel}</span></td>
    <td data-label={columns[4].title}>{displayValue(opportunity.ownerName) ?? t('pipeline.unassignedOwner')}</td>
    <td data-label={columns[5].title}><span className={`pipeline-compact-next-action${actionOverdue ? ' overdue' : !opportunity.nextActionAt ? ' missing' : ''}`} title={nextActionLabel}>{opportunity.nextActionAt ? <CalendarClock size={14} aria-hidden="true" /> : <AlertTriangle size={14} aria-hidden="true" />}<span>{nextActionLabel}</span></span><small className="pipeline-compact-secondary">{opportunity.lastActivity ? `${t(`activityTypes.${opportunity.lastActivity.type}`)}${activitySubject ? ` · ${activitySubject}` : ''} · ${formatOperationDateTime(opportunity.lastActivity.occurredAt, i18n.language, { dateStyle: 'short', timeStyle: 'short' })}` : t('pipeline.noInteractions')}</small>{activityResult && <small className="pipeline-compact-secondary">{t('pipeline.activityResult')}: {activityResult}</small>}</td>
  </tr>
}

function PipelineColumn({ stage, count, opportunities, allStages, pipelines, canManagePipeline, canManageTasks, currentUserId, assignableClosers, onUpdated, onPrepareInbox, onOpenTask, onOpenConversation, onDrop, onDropHandled, dropEvent }: { stage: PipelineStageDto; count: number; opportunities: OpportunityDto[]; allStages: PipelineStageDto[]; pipelines: PipelinesDto['pipelines']; canManagePipeline: boolean; canManageTasks: boolean; currentUserId?: string; assignableClosers: OpportunityAssigneeDto[] | null; onUpdated: () => void; onPrepareInbox: (conversationId: string, draftText: string) => void; onOpenTask: (taskId: string) => void; onOpenConversation: (conversationId: string) => void; onDrop: (opportunityId: string, stageKey: string) => void; onDropHandled: () => void; dropEvent: { opportunityId: string; stageKey: string } | null }) {
  const { t } = useTranslation()
  const [dragOver, setDragOver] = useState(false)
  return <section className={`pipeline-column${dragOver ? ' drag-over' : ''}`} aria-labelledby={`pipeline-stage-${stage.key}`} onDragOver={(event) => { event.preventDefault(); setDragOver(true) }} onDragLeave={(event) => { const target = event.relatedTarget; if (!(target instanceof Node && event.currentTarget.contains(target))) setDragOver(false) }} onDrop={(event) => { event.preventDefault(); setDragOver(false); const opportunityId = event.dataTransfer.getData('text/opportunity-id'); if (opportunityId) onDrop(opportunityId, stage.key) }}>
    <div className="pipeline-column-cards">
      {opportunities.map((opportunity) => <OpportunityCard key={opportunity.id} opportunity={opportunity} stages={allStages} pipelines={pipelines} canManagePipeline={canManagePipeline} canManageTasks={canManageTasks} currentUserId={currentUserId} assignableClosers={assignableClosers} onUpdated={onUpdated} onPrepareInbox={onPrepareInbox} onOpenTask={onOpenTask} onOpenConversation={onOpenConversation} drop={dropEvent} onDropHandled={onDropHandled} />)}
      {count === 0 && <WorkspaceState kind="empty" compact message={t('pipeline.noDeals')} />}
      {count > 0 && opportunities.length === 0 && <WorkspaceState kind="stale" compact message={t('pipelineWorklist.stageNotLoaded')} />}
    </div>
  </section>
}
