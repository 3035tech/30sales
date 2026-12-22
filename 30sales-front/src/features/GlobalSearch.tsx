import { useCallback, useEffect, useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { Search, TrendingUp, MessageSquareText, Building2, Users, ArrowRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { api } from '../lib/api/api'
import type { Page } from '../app/navigation'
import './GlobalSearch.css'

type ResultKind = 'opportunity' | 'conversation' | 'account' | 'lead'

interface SearchResult {
  kind: ResultKind
  id: string
  primary: string
  secondary: string | null
}

interface GlobalSearchProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onNavigate: (page: Page, query?: Record<string, string | null | undefined>) => void
}

const GROUP_LIMIT = 4
const DEBOUNCE_MS = 300

export function GlobalSearch({ open, onOpenChange, onNavigate }: GlobalSearchProps) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchResult[]>([])
  const [loading, setLoading] = useState(false)
  const [searched, setSearched] = useState(false)
  const [searchFailed, setSearchFailed] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const requestIdRef = useRef(0)

  useEffect(() => {
    if (!open) {
      setQuery('')
      setResults([])
      setLoading(false)
      setSearched(false)
      setSearchFailed(false)
      setActiveIndex(-1)
      requestIdRef.current += 1
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [open])

  const runSearch = useCallback(async (q: string) => {
    const requestId = ++requestIdRef.current
    setLoading(true)
    setSearched(false)
    setSearchFailed(false)
    try {
      const [oppsResult, convsResult, acctsResult, leadsResult] = await Promise.allSettled([
        api.opportunities.list({ search: q, limit: GROUP_LIMIT }),
        api.inbox.conversations({ search: q, limit: GROUP_LIMIT }),
        api.accounts.listPage({ search: q, limit: GROUP_LIMIT }),
        api.leads.listPage({ search: q, limit: GROUP_LIMIT }),
      ])
      if (requestId !== requestIdRef.current) return
      const all: SearchResult[] = []
      if (oppsResult.status === 'fulfilled') {
        for (const opp of oppsResult.value) {
          all.push({ kind: 'opportunity', id: opp.id, primary: opp.name, secondary: opp.accountName })
        }
      }
      if (convsResult.status === 'fulfilled') {
        for (const conv of convsResult.value.data) {
          const primary = conv.displayName ?? conv.personName ?? conv.accountName ?? '–'
          all.push({ kind: 'conversation', id: conv.id, primary, secondary: conv.lastMessagePreview ?? null })
        }
      }
      if (acctsResult.status === 'fulfilled') {
        for (const acct of acctsResult.value.data) {
          all.push({ kind: 'account', id: acct.id, primary: acct.name, secondary: null })
        }
      }
      if (leadsResult.status === 'fulfilled') {
        for (const lead of leadsResult.value.data) {
          all.push({ kind: 'lead', id: lead.id, primary: lead.accountName, secondary: lead.contactName ?? null })
        }
      }
      setResults(all)
      setSearchFailed([oppsResult, convsResult, acctsResult, leadsResult].every((result) => result.status === 'rejected'))
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false)
        setSearched(true)
      }
    }
  }, [])

  const handleChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value
    setQuery(value)
    setActiveIndex(-1)
    requestIdRef.current += 1
    setSearchFailed(false)
    if (debounceRef.current) clearTimeout(debounceRef.current)
    if (!value.trim()) {
      setResults([])
      setSearched(false)
      setLoading(false)
      return
    }
    setLoading(true)
    debounceRef.current = setTimeout(() => void runSearch(value.trim()), DEBOUNCE_MS)
  }, [runSearch])

  const navigate = useCallback((result: SearchResult) => {
    onOpenChange(false)
    if (result.kind === 'opportunity') {
      onNavigate('pipeline', { opportunityId: result.id })
    } else if (result.kind === 'conversation') {
      onNavigate('inbox', { conversationId: result.id })
    } else if (result.kind === 'account') {
      onNavigate('leads', { search: result.primary })
    } else {
      onNavigate('leads', { search: result.primary })
    }
  }, [onNavigate, onOpenChange])

  const groups: { kind: ResultKind; label: string; icon: React.ReactNode; items: SearchResult[] }[] = [
    { kind: 'opportunity' as const, label: t('globalSearch.groups.opportunities'), icon: <TrendingUp size={12} aria-hidden="true" />, items: results.filter((r) => r.kind === 'opportunity') },
    { kind: 'conversation' as const, label: t('globalSearch.groups.conversations'), icon: <MessageSquareText size={12} aria-hidden="true" />, items: results.filter((r) => r.kind === 'conversation') },
    { kind: 'account' as const, label: t('globalSearch.groups.accounts'), icon: <Building2 size={12} aria-hidden="true" />, items: results.filter((r) => r.kind === 'account') },
    { kind: 'lead' as const, label: t('globalSearch.groups.leads'), icon: <Users size={12} aria-hidden="true" />, items: results.filter((r) => r.kind === 'lead') },
  ].filter((g) => g.items.length > 0)

  let flatIndex = 0
  const indexedGroups = groups.map((group) => ({
    ...group,
    indexedItems: group.items.map((item) => ({ ...item, flatIndex: flatIndex++ })),
  }))
  const totalResults = flatIndex

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((i) => (i + 1) % Math.max(totalResults, 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((i) => (i <= 0 ? totalResults - 1 : i - 1))
    } else if (e.key === 'Enter' && activeIndex >= 0) {
      e.preventDefault()
      const flat = indexedGroups.flatMap((g) => g.indexedItems)
      const target = flat.find((item) => item.flatIndex === activeIndex)
      if (target) navigate(target)
    }
  }, [totalResults, activeIndex, indexedGroups, navigate])

  const hasQuery = query.trim().length > 0

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="gs-overlay" />
        <Dialog.Content className="gs-dialog" aria-label={t('globalSearch.label')} onKeyDown={handleKeyDown}>
          <Dialog.Title className="ui-visually-hidden">{t('globalSearch.label')}</Dialog.Title>
          <div className="gs-input-row">
            <Search size={16} className="gs-search-icon" aria-hidden="true" />
            <input
              className="gs-input"
              type="text"
              autoFocus
              autoComplete="off"
              spellCheck={false}
              placeholder={t('globalSearch.placeholder')}
              value={query}
              onChange={handleChange}
              aria-label={t('globalSearch.placeholder')}
              aria-expanded={hasQuery}
              aria-controls="gs-results"
            />
            {loading && <span className="gs-spinner" aria-hidden="true" />}
            <kbd className="gs-esc">Esc</kbd>
          </div>
          {hasQuery && (
            <div className="gs-body" id="gs-results" role="listbox">
              {!loading && searched && results.length === 0 && (
                <p className="gs-empty">{searchFailed ? t('globalSearch.failed') : t('globalSearch.empty', { query: query.trim() })}</p>
              )}
              {indexedGroups.map((group) => (
                <div key={group.kind} className="gs-group">
                  <div className="gs-group-label">{group.icon}{group.label}</div>
                  {group.indexedItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={item.flatIndex === activeIndex}
                      className={`gs-result${item.flatIndex === activeIndex ? ' gs-result--active' : ''}`}
                      onClick={() => navigate(item)}
                      onMouseEnter={() => setActiveIndex(item.flatIndex)}
                    >
                      <span className="gs-result-primary">{item.primary}</span>
                      {item.secondary && <span className="gs-result-secondary">{item.secondary}</span>}
                      <ArrowRight size={12} className="gs-result-arrow" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              ))}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
