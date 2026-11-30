import { X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { api } from '../api/client'
import { useAction, useGet } from '../hooks'
import { toLocalInput } from '../utils/format'

/*
 * Field types: text (default), textarea, number, rupees, date, datetime, select, remote, remoteMany,
 * checks, checkbox, lines (one item per line) and media.
 * nullable: an empty value is sent as null. showIf(values) hides fields that do not apply.
 */
function toForm(field, value) {
  switch (field.type) {
    case 'checkbox': return Boolean(value)
    case 'lines': return (value ?? []).join('\n')
    case 'checks': case 'remoteMany': return value ?? []
    case 'rupees': return value === undefined || value === null ? '' : String(value / 100)
    case 'datetime': return toLocalInput(value)
    default: return value ?? ''
  }
}

function toApi(field, value) {
  const empty = field.nullable ? null : undefined
  switch (field.type) {
    case 'checkbox': case 'checks': case 'remoteMany': return value
    case 'lines': return value.split('\n').map((s) => s.trim()).filter(Boolean)
    case 'number': return value === '' ? empty : Number(value)
    case 'rupees': return value === '' ? empty : Math.round(Number(value) * 100)
    case 'datetime': return value === '' ? empty : new Date(value).toISOString()
    case 'select': case 'remote': case 'date': return value === '' ? empty : value
    default: return value === '' && field.nullable ? null : value
  }
}

function RemoteOptions({ source, children }) {
  const { data, isPending, error } = useGet(source)
  return children(data?.items ?? [], isPending ? 'Loading…' : error ? 'Could not load the list' : null)
}

function MediaInput({ id, value, preview, onChange, onBusy }) {
  const [state, setState] = useState({ url: preview, error: null, busy: false })
  async function choose(event) {
    const file = event.target.files[0]
    if (!file) return
    setState((s) => ({ ...s, busy: true, error: null }))
    onBusy(true)
    try {
      const media = await api.upload(file)
      onChange(media.id)
      setState({ url: media.url, error: null, busy: false })
    } catch (error) {
      setState((s) => ({ ...s, error: error.message, busy: false }))
    } finally {
      onBusy(false)
    }
  }
  return (
    <div className="media-input">
      {value && state.url && <img src={state.url} alt="Current" />}
      <div>
        <input id={id} type="file" accept="image/jpeg,image/png,image/webp" onChange={choose} disabled={state.busy} />
        {state.busy && <p className="hint">Uploading…</p>}
        {state.error && <p className="field-error" role="alert">{state.error}</p>}
        {value && !state.busy && <button type="button" className="link" onClick={() => onChange('')}>Remove image</button>}
      </div>
    </div>
  )
}

function Field({ field, value, values, preview, onChange, onBusy }) {
  const id = useId()
  const hint = field.hint && <p className="hint" id={`${id}-hint`}>{field.hint}</p>
  const common = { id, value, required: field.required, 'aria-describedby': hint ? `${id}-hint` : undefined, onChange: (e) => onChange(e.target.value) }

  if (field.type === 'checkbox') {
    return (
      <div className="field">
        <label className="check"><input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />{field.label}</label>
        {hint}
      </div>
    )
  }
  const toggle = (item) => onChange(value.includes(item) ? value.filter((v) => v !== item) : [...value, item])
  const checks = (options, note) => (
    <fieldset className="field checks">
      <legend>{field.label}</legend>
      {note && <p className="hint">{note}</p>}
      <div className="check-list">
        {options.map((o) => <label className="check" key={o.id}><input type="checkbox" checked={value.includes(o.id)} onChange={() => toggle(o.id)} />{o.name}</label>)}
      </div>
      {hint}
    </fieldset>
  )
  if (field.type === 'checks') return checks(field.options)
  if (field.type === 'remoteMany') return <RemoteOptions source={field.source}>{checks}</RemoteOptions>

  const select = (options, note) => (
    <select {...common}>
      <option value="">{note ?? (field.required ? 'Choose one' : 'None')}</option>
      {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
    </select>
  )
  let input
  if (field.type === 'textarea' || field.type === 'lines') input = <textarea rows={field.rows ?? 4} maxLength={field.max} {...common} />
  else if (field.type === 'select') input = select(typeof field.options === 'function' ? field.options(values) : field.options)
  else if (field.type === 'remote') input = <RemoteOptions source={field.source}>{select}</RemoteOptions>
  else if (field.type === 'media') input = <MediaInput id={id} value={value} preview={preview} onChange={onChange} onBusy={onBusy} />
  else {
    const type = { number: 'number', rupees: 'number', date: 'date', datetime: 'datetime-local' }[field.type] ?? (field.url ? 'url' : 'text')
    input = <input type={type} maxLength={type === 'text' || type === 'url' ? field.max : undefined} min={field.min} step={field.type === 'rupees' ? '0.01' : undefined} {...common} />
  }
  return (
    <div className="field">
      <label htmlFor={id}>{field.label}{!field.required && field.type !== 'media' && <span className="optional"> (optional)</span>}</label>
      {input}
      {hint}
    </div>
  )
}

export default function FormDialog({ title, intro, fields = [], initial = {}, submitLabel = 'Save', danger, success, onSubmit, onClose }) {
  const ref = useRef(null)
  const titleId = useId()
  const [values, setValues] = useState(() => Object.fromEntries(fields.map((f) => [f.name, toForm(f, initial[f.name] ?? f.initial)])))
  const [uploading, setUploading] = useState(false)
  const action = useAction(onSubmit, success)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog.open) dialog.showModal()
    return () => dialog.close()
  }, [])

  const visible = fields.filter((f) => !f.showIf || f.showIf(values))
  function submit(event) {
    event.preventDefault()
    const body = Object.fromEntries(visible.map((f) => [f.name, toApi(f, values[f.name])]).filter(([, v]) => v !== undefined))
    action.mutate(body, { onSuccess: onClose })
  }
  // Escape and Close must not hide a request that is still running.
  const busy = action.isPending || uploading

  return (
    <dialog ref={ref} className="dialog" aria-labelledby={titleId} onCancel={(e) => { e.preventDefault(); if (!busy) onClose() }}>
      <form onSubmit={submit}>
        <header>
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="icon-button" onClick={onClose} disabled={busy} aria-label="Close"><X size={20} /></button>
        </header>
        <div className="dialog-body">
          {intro && <div className="intro">{intro}</div>}
          {visible.map((field) => (
            <Field key={field.name} field={field} value={values[field.name]} values={values} preview={initial.media_url} onBusy={setUploading}
              onChange={(v) => setValues((current) => ({ ...current, [field.name]: v }))} />
          ))}
          {action.error && <p className="alert" role="alert">{action.error.message}</p>}
        </div>
        <footer>
          <button type="button" className="button" onClick={onClose} disabled={busy}>Cancel</button>
          <button className={`button ${danger ? 'danger' : 'primary'}`} disabled={busy}>{action.isPending ? 'Saving…' : submitLabel}</button>
        </footer>
      </form>
    </dialog>
  )
}
