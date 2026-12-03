import { Alert } from '@app/lib/alert'
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { api } from '../api/client'
import PagedList from '../components/PagedList'
import { Button, Choices, Field, Loading, Notice, Page, Press, Problem, Section, Status, Txt } from '../components/ui'
import { useApp } from '../context/appContext'
import { useAction, useDelayed, useFormat, useGet, useGoBack, useJobCategories, usePaged, usePlanOnly } from '../hooks'
import { inDays } from '../utils'

function JobRow({ job, mine }) {
  const { t, pick } = useApp()
  const { date } = useFormat()
  return (
    <Press to={`/jobs/${job.id}`} className="job">
      <Txt kind="heading">{job.title}</Txt>
      <Txt>{job.organisation}</Txt>
      <Txt kind="small" color="muted">{pick(job, 'category')} · {job.location}</Txt>
      <Txt kind="small" color="muted">{t('jobs.applyBy', { date: date(job.deadline) })}</Txt>
      {mine && <Status value={job.status} />}
      {mine && job.review_reason ? <Txt kind="small">{job.review_reason}</Txt> : null}
    </Press>
  )
}

export function JobsPage() {
  const { t, settings } = useApp()
  const navigate = useNavigate()
  const planOnly = usePlanOnly('job_posting_requires_subscription')
  const categories = useJobCategories()
  const [text, setText] = useState('')
  const [place, setPlace] = useState('')
  const [category, setCategory] = useState('')
  return (
    <PagedList grid result={usePaged('/jobs', { q: useDelayed(text.trim()), location: useDelayed(place.trim()), category_id: category })}
      empty={t('jobs.empty')} renderItem={(job) => <JobRow job={job} />}
      header={
        <div>
          <div className="tools">
            <Field placeholder={t('jobs.search')} value={text} onChange={setText} type="search" maxLength={80} />
            <Field placeholder={t('jobs.location')} value={place} onChange={setPlace} maxLength={80} />
            {settings.job_submissions_enabled && <Button kind="secondary" icon="plus" title={t('jobs.submit')} onClick={() => planOnly(() => navigate('/jobs/new'))} />}
          </div>
          <Choices scroll optional options={categories} value={category} onChange={setCategory} />
        </div>
      } />
  )
}

/** Jobs the member tapped Apply on. */
export function AppliedJobsPage() {
  const { t } = useApp()
  return <PagedList result={usePaged('/jobs/applied')} empty={t('applied.empty')} renderItem={(job) => <JobRow job={job} />} />
}

export function MyJobsPage() {
  const { t } = useApp()
  return <PagedList result={usePaged('/jobs/mine')} empty={t('jobs.noneMine')} renderItem={(job) => <JobRow job={job} mine />} />
}

const Detail = ({ label, value }) => (value ? <div><Txt kind="label">{label}</Txt><Txt>{value}</Txt></div> : null)

export function JobPage() {
  const { t, pick, ready } = useApp()
  const { date } = useFormat()
  const { id } = useParams()
  const result = useGet(`/jobs/${id}`)
  const job = result.data
  const close = useAction(() => api.post(`/jobs/${id}/close`), { refresh: ['/jobs'] })
  const confirmClose = () => Alert.alert(t('jobs.close'), t('jobs.closeHint'), [
    { text: t('common.cancel'), style: 'cancel' }, { text: t('jobs.close'), style: 'destructive', onPress: () => close.mutate() },
  ])
  const applyUrl = job?.apply_value && { email: `mailto:${job.apply_value}`, phone: `tel:${job.apply_value.replace(/[\s-]/g, '')}`, url: job.apply_value }[job.apply_method]
  return (
    <Page result={result}>
      {job && (
        <>
          <Txt kind="title" as="h1">{job.title}</Txt>
          <Txt color="muted">{job.organisation} · {job.location}</Txt>
          {job.is_mine && <Status value={job.status} />}
          {job.is_mine && job.review_reason ? <Notice>{job.review_reason}</Notice> : null}
          <Detail label={t('jobs.category')} value={pick(job, 'category')} />
          <Detail label={t('jobs.description')} value={job.description} />
          <Detail label={t('jobs.experience')} value={job.experience} />
          <Detail label={t('jobs.eligibility')} value={job.eligibility} />
          <Detail label={t('jobs.pay')} value={job.compensation} />
          <Detail label={t('jobs.deadline')} value={date(job.deadline)} />
          <Notice>{t('jobs.safety')}</Notice>
          {job.status === 'approved' && (
            <Section title={t('jobs.apply')}>
              {job.contact_locked ? (
                <>
                  <Notice>{t('jobs.locked')}</Notice>
                  <Button icon="crown" title={t('membership.see')} to="/membership" />
                </>
              ) : (
                <>
                  <Txt>{job.apply_value}</Txt>
                  {/* Kept in Jobs Applied, so members can keep track. */}
                  <Button icon="external-link" title={t(`jobs.apply.${job.apply_method}`)} href={applyUrl}
                    onClick={() => ready && !job.is_mine && api.post(`/jobs/${job.id}/applied`).catch(() => {})} />
                </>
              )}
            </Section>
          )}
          {job.is_mine ? (
            <>
              {['pending', 'correction_requested'].includes(job.status) && <Button title={t('jobs.edit')} to={`/jobs/${id}/edit`} />}
              {['pending', 'correction_requested', 'approved'].includes(job.status) && <Button kind="danger" title={t('jobs.close')} busy={close.isPending} onClick={confirmClose} />}
            </>
          ) : <Button kind="secondary" icon="flag" title={t('jobs.report')} to={`/report/job/${id}`} />}
        </>
      )}
    </Page>
  )
}

const FIELDS = ['category_id', 'title', 'organisation', 'description', 'location', 'experience', 'eligibility', 'compensation', 'apply_value', 'deadline']

function JobForm({ job }) {
  const { t } = useApp()
  const { date } = useFormat()
  const goBack = useGoBack()
  const categories = useJobCategories()
  const [form, setForm] = useState({ ...Object.fromEntries(FIELDS.map((key) => [key, job?.[key] ?? ''])), apply_method: job?.apply_method ?? 'email' })
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }))
  const save = useAction(() => (job ? api.put(`/jobs/${job.id}`, form) : api.post('/jobs', form)), {
    refresh: ['/jobs'],
    onSuccess: () => {
      goBack()
      Alert.alert(t('jobs.sent'), t('jobs.sentHint'))
    },
  })
  const deadlines = [7, 15, 30, 60, 90].map(inDays)
  if (form.deadline && !deadlines.includes(form.deadline)) deadlines.unshift(form.deadline)
  const complete = form.category_id && form.deadline && form.title.trim().length >= 5 && form.description.trim().length >= 30 &&
    form.organisation.trim().length >= 2 && form.location.trim().length >= 2 && form.apply_value.trim().length >= 5
  const inputType = { email: 'email', phone: 'tel', url: 'url' }[form.apply_method]
  const optional = t('common.optional')
  return (
    <Page>
      <Txt color="muted">{t('jobs.formHint')}</Txt>
      <Choices label={t('jobs.category')} options={categories} value={form.category_id} onChange={set('category_id')} />
      <Field label={t('jobs.title')} value={form.title} onChange={set('title')} maxLength={120} />
      <Field label={t('jobs.organisation')} value={form.organisation} onChange={set('organisation')} maxLength={120} />
      <Field label={t('jobs.description')} value={form.description} onChange={set('description')} multiline maxLength={4000} hint={t('jobs.descriptionHint')} />
      <Field label={t('jobs.location')} value={form.location} onChange={set('location')} maxLength={120} />
      <Field label={t('jobs.experience')} value={form.experience} onChange={set('experience')} maxLength={200} hint={optional} />
      <Field label={t('jobs.eligibility')} value={form.eligibility} onChange={set('eligibility')} multiline maxLength={500} hint={optional} />
      <Field label={t('jobs.pay')} value={form.compensation} onChange={set('compensation')} maxLength={200} hint={optional} />
      <Choices label={t('jobs.deadline')} options={deadlines.map((d) => ({ id: d, name: date(d) }))} value={form.deadline} onChange={set('deadline')} />
      <Choices label={t('jobs.apply')} options={['email', 'phone', 'url'].map((id) => ({ id, name: t(`jobs.method.${id}`) }))} value={form.apply_method} onChange={set('apply_method')} />
      <Field label={t(`jobs.method.${form.apply_method}`)} value={form.apply_value} onChange={set('apply_value')} type={inputType} autoCapitalize="none" maxLength={300}
        placeholder={form.apply_method === 'url' ? 'https://' : undefined} />
      <Button title={t('jobs.send')} busy={save.isPending} disabled={!complete} onClick={() => save.mutate()} />
    </Page>
  )
}

export const NewJobPage = () => <JobForm />

export function EditJobPage() {
  const { id } = useParams()
  const job = useGet(`/jobs/${id}`)
  if (job.isPending) return <Loading />
  if (job.error) return <Problem error={job.error} onRetry={job.refetch} />
  return <JobForm job={job.data} />
}
