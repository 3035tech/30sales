import { Button } from './Button'
import { useTranslation } from 'react-i18next'
import './PaginationPages.css'

type PaginationPagesProps = {
  page: number
  pageCount: number
  onPageChange: (page: number) => void
  disabled?: boolean
}

export function PaginationPages({ page, pageCount, onPageChange, disabled = false }: PaginationPagesProps) {
  const { t } = useTranslation()
  const pages: Array<number | 'ellipsis-left' | 'ellipsis-right'> = pageCount <= 7
    ? Array.from({ length: pageCount }, (_, index) => index + 1)
    : page <= 4
      ? [1, 2, 3, 4, 5, 'ellipsis-right', pageCount]
      : page >= pageCount - 3
        ? [1, 'ellipsis-left', pageCount - 4, pageCount - 3, pageCount - 2, pageCount - 1, pageCount]
        : [1, 'ellipsis-left', page - 1, page, page + 1, 'ellipsis-right', pageCount]

  return <div className="ui-pagination-pages" role="group" aria-label={t('table.pageNumbers')}>
    {pages.map((item) => typeof item === 'number'
      ? <Button key={item} type="button" className="ui-pagination-page" aria-label={t('table.goToPage', { page: item })} aria-current={item === page ? 'page' : undefined} disabled={disabled || item === page} onClick={() => onPageChange(item)}>{item}</Button>
      : <span key={item} className="ui-pagination-ellipsis" aria-hidden="true">…</span>)}
  </div>
}
