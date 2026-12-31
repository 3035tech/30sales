import { Button, SelectField } from './FormControls'
import { useId, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { WorkspaceState } from './WorkspaceState'
import { PaginationPages } from './PaginationPages'
import './DataTable.css'

export type DataTableColumn<T, SortKey extends string> = {
  id: SortKey
  key?: string
  label: string
  render: (row: T) => ReactNode
  sortable?: boolean
  className?: string
}

export type DataTableProps<T, SortKey extends string> = {
  rows: T[]
  columns: DataTableColumn<T, SortKey>[]
  getRowId: (row: T) => string
  sort: { key: SortKey; direction: 'asc' | 'desc' }
  onSortChange: (key: SortKey, direction: 'asc' | 'desc') => void
  pagination: { limit: number; offset: number; total: number; hasNextPage: boolean }
  onPageChange: (offset: number) => void
  onPageSizeChange: (limit: number) => void
  filters?: ReactNode
  loading?: boolean
  emptyState: ReactNode
  emptyStateKind?: 'empty' | 'error'
}

export function DataTable<T, SortKey extends string>({ rows, columns, getRowId, sort, onSortChange, pagination, onPageChange, onPageSizeChange, filters, loading = false, emptyState, emptyStateKind = 'empty' }: DataTableProps<T, SortKey>) {
  const { t } = useTranslation()
  const scrollHintId = useId()
  const page = Math.floor(pagination.offset / pagination.limit)
  const firstItem = pagination.total === 0 ? 0 : pagination.offset + 1
  const lastItem = Math.min(pagination.offset + pagination.limit, pagination.total)
  const pageCount = Math.max(1, Math.ceil(pagination.total / pagination.limit))
  const sortableColumns = columns.filter((column) => column.sortable !== false)
  const selectedSortColumn = sortableColumns.find((column) => column.id === sort.key) ?? sortableColumns[0]

  const changeSort = (key: SortKey) => {
    const direction = sort.key === key && sort.direction === 'asc' ? 'desc' : 'asc'
    onSortChange(key, direction)
  }

  const skeletonWidths = ['55%', '42%', '32%', '22%', '18%', '18%', '22%', '28%', '10%']

  return <div className="data-table" aria-busy={loading}>
    {filters && <div className="data-table-filters">
      {filters}
      {!loading && pagination.total > 0 && <span className="data-table-total-top">{t('table.total', { count: pagination.total })}</span>}
    </div>}
    {selectedSortColumn && <div className="data-table-mobile-sort"><label><span>{t('table.sortColumn')}</span><SelectField value={selectedSortColumn.id} disabled={loading} aria-label={t('table.sortBy', { column: selectedSortColumn.label, direction: t(`table.${sort.direction}`) })} onChange={(event) => { const selected = sortableColumns.find((column) => column.id === event.target.value); if (selected && selected.id !== sort.key) onSortChange(selected.id, 'asc') }}>{sortableColumns.map((column) => <option key={column.key ?? column.id} value={column.id}>{column.label}</option>)}</SelectField></label><Button type="button" className="data-table-mobile-sort-direction" disabled={loading} onClick={() => changeSort(selectedSortColumn.id)} aria-label={t('table.sortBy', { column: selectedSortColumn.label, direction: t(`table.${sort.direction === 'asc' ? 'desc' : 'asc'}`) })}>{sort.direction === 'asc' ? <ArrowUp size={15} aria-hidden="true" /> : <ArrowDown size={15} aria-hidden="true" />}</Button></div>}
    {loading && rows.length > 0 && <WorkspaceState kind="stale" compact message={t('table.refreshingResults')} detail={t('table.showingPreviousResults')} />}
    <p id={scrollHintId} className="table-scroll-hint">{t('table.scrollHint')}</p>
    <div className="data-table-scroll" role="region" tabIndex={0} aria-label={t('table.scrollRegion')} aria-describedby={scrollHintId}><table>
      <thead><tr>{columns.map((column) => {
        const active = sort.key === column.id
        const ariaSort = active ? sort.direction === 'asc' ? 'ascending' : 'descending' : 'none'
        const SortIcon = active ? sort.direction === 'asc' ? ArrowUp : ArrowDown : ArrowUpDown
        return <th key={column.key ?? column.id} className={column.className} scope="col" aria-sort={column.sortable === false ? undefined : ariaSort}>{column.sortable === false ? column.label : <Button className="data-table-sort" type="button" disabled={loading} onClick={() => changeSort(column.id)} aria-label={t('table.sortBy', { column: column.label, direction: t(`table.${sort.direction}`) })}>{column.label}<SortIcon size={14} aria-hidden="true" /></Button>}</th>
      })}</tr></thead>
      <tbody>
        {loading && rows.length === 0 ? Array.from({ length: 8 }, (_, i) => <tr key={i} aria-hidden="true">{columns.map((column, colIndex) => <td key={column.key ?? column.id} className={column.className} data-label={column.label}><span className="skeleton" style={{ width: skeletonWidths[colIndex % skeletonWidths.length], height: '14px' }} /></td>)}</tr>) : rows.length === 0 ? <tr><td colSpan={columns.length} className="data-table-state"><WorkspaceState kind={emptyStateKind} showIcon={false} compact>{emptyState}</WorkspaceState></td></tr> : rows.map((row) => <tr key={getRowId(row)}>{columns.map((column) => <td key={column.key ?? column.id} className={column.className} data-label={column.label} data-actions={column.key === 'actions' || column.id === 'actions' ? 'true' : undefined} aria-label={column.label}>{column.render(row)}</td>)}</tr>)}
      </tbody>
    </table></div>
    <footer className="data-table-footer">
      <div className="data-table-footer-summary">
        <span className="data-table-range">{t('table.range', { from: firstItem, to: lastItem, total: pagination.total })}</span>
        <label className="data-table-page-size">{t('table.rowsPerPage')}<SelectField value={pagination.limit} disabled={loading} onChange={(event) => onPageSizeChange(Number(event.target.value))} aria-label={t('table.rowsPerPage')}>
          {[10, 25, 50, 100].map((size) => <option key={size} value={size}>{size}</option>)}
        </SelectField></label>
      </div>
      <div className="data-table-footer-pagination">
        <div className="data-table-page-controls">
          <Button type="button" onClick={() => onPageChange(Math.max(0, pagination.offset - pagination.limit))} disabled={loading || pagination.offset === 0} aria-label={t('table.previous')}><ChevronLeft size={16} /></Button>
          <PaginationPages page={page + 1} pageCount={pageCount} onPageChange={(nextPage) => onPageChange((nextPage - 1) * pagination.limit)} disabled={loading} />
          <Button type="button" onClick={() => onPageChange(pagination.offset + pagination.limit)} disabled={loading || !pagination.hasNextPage} aria-label={t('table.next')}><ChevronRight size={16} /></Button>
        </div>
      </div>
    </footer>
  </div>
}
