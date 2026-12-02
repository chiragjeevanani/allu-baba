import { useEffect, useRef } from 'react'
import { useApp } from '../context/appContext'
import { Button, Empty, Loading, Problem, Spinner } from './ui'

/**
 * A list for usePaged() that loads more near the end. Phones always get one column, like the app.
 * grid turns it into columns on wide screens. itemsClass styles the items, such as the club grid.
 */
export default function PagedList({ result, renderItem, header, empty, emptyAction, padded, gap = true, grid, itemsClass }) {
  const { t } = useApp()
  const end = useRef(null)
  const { items, isPending, error, refetch, fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError } = result
  const canLoad = hasNextPage && !isFetchingNextPage && !isFetchNextPageError

  useEffect(() => {
    if (!canLoad) return undefined
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) fetchNextPage() }, { rootMargin: '600px' })
    observer.observe(end.current)
    return () => observer.disconnect()
  }, [canLoad, fetchNextPage])

  let body
  if (isPending) body = <Loading />
  else if (error && !result.data) body = <Problem error={error} onRetry={refetch} />
  // empty={null} shows nothing, for lists whose first item is shown above them.
  else if (!items.length) body = empty === null ? null : <Empty text={empty}>{emptyAction}</Empty>
  else {
    body = (
      <div className={['items', gap && 'items-gap', grid && 'items-grid', itemsClass].filter(Boolean).join(' ')}>
        {items.map((item, index) => <div key={item.id} className="item-cell">{renderItem(item, index)}</div>)}
      </div>
    )
  }
  return (
    <div className={`list${padded ? ' list-padded' : ''}`}>
      {header}
      {body}
      <div ref={end} />
      {isFetchingNextPage && <div className="list-footer"><Spinner /></div>}
      {isFetchNextPageError && <div className="list-footer"><Button kind="secondary" title={t('common.retry')} onClick={() => fetchNextPage()} /></div>}
    </div>
  )
}
