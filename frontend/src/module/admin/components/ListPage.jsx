import { keepPreviousData } from '@tanstack/react-query'
import { ChevronDown, ChevronLeft, ChevronRight, Plus, Search } from 'lucide-react'
import { Fragment, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { query } from '../api/client'
import { useGet } from '../hooks'
import { date, dateTime, label, money, number } from '../utils/format'
import FormDialog from './FormDialog'
import Status from './Status'

function Cell({ column, row }) {
  if (column.render) return column.render(row)
  const value = row[column.key]
  switch (column.type) {
    case 'status': return <Status value={value} />
    case 'money': return <span className="num">{money(value)}</span>
    case 'number': return <span className="num">{number(value)}</span>
    case 'date': return <span className="nowrap">{date(value)}</span>
    case 'datetime': return <span className="nowrap">{dateTime(value)}</span>
    case 'bool': return value ? 'Yes' : 'No'
    case 'label': return label(value)
    case 'list': return value?.length ? value.map(label).join(', ') : '–'
    default: return value === null || value === undefined || value === '' ? '–' : String(value)
  }
}

function Details({ items }) {
  return (
    <dl className="details">
      {items.filter(([, value]) => value !== null && value !== undefined && value !== '').map(([name, value]) => (
        <Fragment key={name}><dt>{name}</dt><dd>{value}</dd></Fragment>
      ))}
    </dl>
  )
}

/**
 * A searchable, filterable list with row actions.
 * actions(row) returns [{ label, danger, dialog }], where dialog is the props for FormDialog.
 * details(row) returns [name, value] pairs, shown when a row is opened.
 */
export default function ListPage({ title, description, path, columns, search, filters = [], params: fixed, create, actions, details, rowKey = 'id', emptyText = 'Nothing here right now.', children }) {
  const [params, setParams] = useSearchParams()
  const [dialog, setDialog] = useState(null)
  const [open, setOpen] = useState(null)
  const [term, setTerm] = useState(params.get('q') ?? '')
  const page = Math.max(1, Number(params.get('page')) || 1)

  const values = { ...fixed, page, ...(search && { q: params.get('q') ?? '' }) }
  for (const f of filters) values[f.name] = params.get(f.name) ?? f.initial ?? ''
  const { data, error, isPending, isFetching, refetch } = useGet(path + query(values), { placeholderData: keepPreviousData })

  const update = (changes) => setParams((current) => {
    const next = new URLSearchParams(current)
    // Empty values are left out of the URL. Filters with a default are always required, so they are never empty.
    for (const [key, value] of Object.entries(changes)) value === '' ? next.delete(key) : next.set(key, value)
    return next
  }, { replace: true })

  useEffect(() => {
    if (term === (params.get('q') ?? '')) return
    const timer = setTimeout(() => update({ q: term, page: '' }), 350)
    return () => clearTimeout(timer)
    // Only typing should start this timer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [term])

  const rows = data?.items ?? []
  const span = columns.length + (actions ? 1 : 0) + (details ? 1 : 0)

  return (
    <>
      <header className="page-header">
        <div><h1>{title}</h1>{description && <p>{description}</p>}</div>
        {create && <button className="button primary" onClick={() => setDialog({ key: Date.now(), ...create() })}><Plus size={18} />{create().title}</button>}
      </header>
      {children}
      {(search || filters.length > 0) && (
        <div className="toolbar">
          {search && (
            <label className="search"><Search size={18} aria-hidden="true" />
              <input type="search" value={term} placeholder={search} aria-label={search} onChange={(e) => setTerm(e.target.value)} />
            </label>
          )}
          {filters.map((f) => (
            <label key={f.name} className="filter">{f.label}
              <select value={values[f.name]} onChange={(e) => update({ [f.name]: e.target.value, page: '' })}>
                {!f.required && <option value="">All</option>}
                {f.options.map((o) => <option key={o} value={o}>{f.names?.[o] ?? label(o)}</option>)}
              </select>
            </label>
          ))}
        </div>
      )}

      {error ? (
        <div className="state" role="alert"><p>{error.message}</p><button className="button" onClick={() => refetch()}>Try again</button></div>
      ) : isPending ? (
        <div className="state" role="status">Loading…</div>
      ) : (
        <div className={`table-wrap${isFetching ? ' is-fetching' : ''}`}>
          <table>
            <thead>
              <tr>
                {details && <th className="toggle"><span className="sr-only">Details</span></th>}
                {columns.map((c) => <th key={c.key} className={['money', 'number'].includes(c.type) ? 'num' : undefined}>{c.label}</th>)}
                {actions && <th><span className="sr-only">Actions</span></th>}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={span} className="empty">{values.q ? `No results for “${values.q}”.` : emptyText}</td></tr>}
              {rows.map((row) => {
                const key = row[rowKey]
                const isOpen = open === key
                return (
                  <Fragment key={key}>
                    <tr className={isOpen ? 'is-open' : undefined}>
                      {details && (
                        <td className="toggle">
                          <button className="icon-button" aria-expanded={isOpen} aria-label={isOpen ? 'Hide details' : 'Show details'} onClick={() => setOpen(isOpen ? null : key)}>
                            <ChevronDown size={18} className={isOpen ? 'flip' : undefined} />
                          </button>
                        </td>
                      )}
                      {columns.map((c) => <td key={c.key} className={['money', 'number'].includes(c.type) ? 'num' : undefined}><Cell column={c} row={row} /></td>)}
                      {actions && (
                        <td className="row-actions">
                          {actions(row).filter(Boolean).map((a) => (
                            <button key={a.label} className={`button small${a.danger ? ' danger-text' : ''}`}
                              onClick={() => setDialog({ key: `${key}:${a.label}`, danger: a.danger, submitLabel: a.label, ...a.dialog })}>{a.label}</button>
                          ))}
                        </td>
                      )}
                    </tr>
                    {isOpen && <tr className="detail-row"><td colSpan={span}><Details items={details(row)} /></td></tr>}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {data && (page > 1 || data.hasMore) && (
        <nav className="pager" aria-label="Pages">
          <button className="button small" disabled={page === 1} onClick={() => update({ page: String(page - 1) })}><ChevronLeft size={16} />Previous</button>
          <span>Page {page}</span>
          <button className="button small" disabled={!data.hasMore} onClick={() => update({ page: String(page + 1) })}>Next<ChevronRight size={16} /></button>
        </nav>
      )}
      {dialog && <FormDialog {...dialog} key={dialog.key} onClose={() => setDialog(null)} />}
    </>
  )
}
