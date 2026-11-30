import { useState } from 'react'
import { api } from '../api/client'
import ListPage from '../components/ListPage'
import { options } from '../config/resources'
import { useAction } from '../hooks'
import { label } from '../utils/format'

const CHOICES = { post_moderation_mode: ['auto', 'flagged', 'queue'], referral_qualifying_event: ['onboarding', 'first_post'] }

/** Picks the right input from the setting's value. The API checks the value again before saving it. */
function fieldsFor({ key, value }) {
  if (key === 'fotd_rules') return [{ name: 'en', label: 'English', type: 'textarea', rows: 6, required: true, max: 5000 }, { name: 'te', label: 'Telugu', type: 'textarea', rows: 6, required: true, max: 5000 }]
  if (CHOICES[key]) return [{ name: 'value', label: 'Option', type: 'select', required: true, options: options(...CHOICES[key]) }]
  if (typeof value === 'boolean') return [{ name: 'value', label: 'Turned on', type: 'checkbox' }]
  if (typeof value === 'number') return [{ name: 'value', label: 'Value', type: 'number', min: 0, required: true }]
  if (Array.isArray(value)) return [{ name: 'value', label: 'One per line', type: 'lines', rows: 8 }]
  return [{ name: 'value', label: 'Value', max: 200 }]
}
function show({ value }) {
  if (typeof value === 'boolean') return value ? 'On' : 'Off'
  if (Array.isArray(value)) return value.length ? value.join(', ') : 'None'
  if (value && typeof value === 'object') return <span className="clamp">{value.en}</span>
  return value === '' ? 'Not set' : typeof value === 'string' ? label(value) : String(value)
}

export function SettingsPage() {
  return (
    <ListPage title="Platform settings" description="Changes apply right away on every app. Confirm prices and rules with the product owner before turning on paid features." path="/admin/settings" rowKey="key"
      columns={[{ key: 'description', label: 'Setting' }, { key: 'value', label: 'Value', render: show }, { key: 'updated_at', label: 'Changed', type: 'datetime' }]}
      actions={(s) => [{ label: 'Edit', dialog: {
        title: s.description, fields: fieldsFor(s), initial: s.key === 'fotd_rules' ? s.value : { value: s.value }, submitLabel: 'Save', success: 'Setting saved',
        onSubmit: (body) => api.put(`/admin/settings/${s.key}`, { value: s.key === 'fotd_rules' ? body : body.value }),
      } }]} />
  )
}

const blank = () => ({ title: '', message: '', idempotency_key: crypto.randomUUID() })

export function AnnouncementsPage() {
  const [form, setForm] = useState(blank)
  const send = useAction(() => api.post('/admin/announcements', form), 'Announcement sent')
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value })
  return (
    <>
      <header className="page-header"><div><h1>Send an announcement</h1><p>This goes to every member who allows featured notifications. It can’t be taken back.</p></div></header>
      <form className="panel" onSubmit={(e) => { e.preventDefault(); send.mutate(undefined, { onSuccess: () => setForm(blank()) }) }}>
        <div className="field"><label htmlFor="a-title">Title</label><input id="a-title" required minLength={3} maxLength={100} value={form.title} onChange={set('title')} /></div>
        <div className="field"><label htmlFor="a-message">Message</label><textarea id="a-message" rows={4} required minLength={3} maxLength={250} value={form.message} onChange={set('message')} /></div>
        {send.error && <p className="alert" role="alert">{send.error.message}</p>}
        <button className="button primary" disabled={send.isPending}>{send.isPending ? 'Sending…' : 'Send to members'}</button>
      </form>
    </>
  )
}
