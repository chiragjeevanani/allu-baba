import { Alert } from '@app/lib/alert'
import { useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import PagedList from '../components/PagedList'
import PostCard from '../components/PostCard'
import { PersonRow } from '../components/shared'
import { Art, Button, Choices, Empty, Field, FileButton, Icon, Loading, Notice, Page, Press, Problem, Row, Status, Txt } from '../components/ui'
import { useApp } from '../context/appContext'
import { useAction, useDelayed, useGet, useGoBack, useMemberOnly, usePaged, usePlanOnly } from '../hooks'
import { shrinkPhoto } from '../utils'

function Members({ club }) {
  const { t } = useApp()
  return (
    <Row className="members">
      {club.visibility === 'private' && <Icon name="lock" size={14} color="muted" />}
      {club.is_official && <Icon name="badge-check" size={15} color="accent" />}
      <Txt kind="small" color="muted">{t('club.members', { n: club.member_count })}</Txt>
      {club.status !== 'approved' && <Status value={club.status} />}
    </Row>
  )
}

/** The first club in the list, as a large poster. */
const FeaturedClub = ({ club }) => (
  <Press to={`/clubs/${club.id}`} label={club.name} className="featured">
    <Art url={club.cover_url} title={club.name} seed={club.id} bare fade drift className="featured-art">
      <span className="overlay">
        <Txt kind="display" lines={3}>{club.name}</Txt>
        <Txt lines={2}>{club.description}</Txt>
        <Members club={club} />
      </span>
    </Art>
  </Press>
)

const ClubCard = ({ club }) => (
  <Press to={`/clubs/${club.id}`} label={club.name} className="club-card">
    <Art url={club.cover_url} title={club.name} seed={club.id} bare fade className="club-card-art">
      <span className="club-card-text">
        <Txt kind="heading" lines={3}>{club.name}</Txt>
        <Members club={club} />
      </span>
    </Art>
  </Press>
)

export function ClubsPage() {
  const { t, ready } = useApp()
  const navigate = useNavigate()
  const planOnly = usePlanOnly('club_creation_requires_subscription')
  const [text, setText] = useState('')
  const [filter, setFilter] = useState('')
  const q = useDelayed(text.trim())
  const params = filter === 'mine' ? { q, mine: 'true' } : { q, category: filter }
  const filters = [...(ready ? ['mine'] : []), 'celebrity', 'film', 'topic']
  const result = usePaged('/fan-clubs', params)
  const [featured, ...rest] = result.items
  return (
    <PagedList result={{ ...result, items: rest }} gap={false} itemsClass="club-grid" empty={featured ? null : t('club.empty')} renderItem={(club) => <ClubCard club={club} />} header={
      <div>
        <div className="tools tools-12">
          <Field placeholder={t('club.search')} value={text} onChange={setText} type="search" maxLength={80} />
          <Button kind="secondary" icon="plus" title={t('club.create')} onClick={() => planOnly(() => navigate('/clubs/new'))} />
        </div>
        <Choices scroll optional options={filters.map((id) => ({ id, name: t(`club.${id}`) }))} value={filter} onChange={setFilter} />
        {featured && <FeaturedClub club={featured} />}
        {rest.length > 0 && <Txt kind="title" as="h2" className="more">{t('club.more')}</Txt>}
      </div>
    } />
  )
}

function ClubHeader({ club }) {
  const { t } = useApp()
  const navigate = useNavigate()
  const memberOnly = useMemberOnly()
  const { membership } = club
  const isMember = membership?.status === 'active'
  const isAdmin = isMember && membership.role === 'admin'
  const refresh = ['/fan-clubs', '/posts', '/profiles']
  const join = useAction(() => api.put(`/fan-clubs/${club.id}/membership`), { refresh })
  const leave = useAction(() => api.del(`/fan-clubs/${club.id}/membership`), { refresh })
  const confirmLeave = () => Alert.alert(t('club.leave'), t(isAdmin ? 'club.leaveAdmin' : 'club.leaveHint'), [
    { text: t('common.cancel'), style: 'cancel' }, { text: t('club.leave'), style: 'destructive', onPress: () => leave.mutate() },
  ])
  return (
    <div className="club-header">
      <Art url={club.cover_url} title={club.name} seed={club.id} bare fade drift className="club-cover">
        <span className="overlay">
          <Txt kind="display" as="h1" lines={3}>{club.name}</Txt>
          <Row>
            <Icon name={club.visibility === 'private' ? 'lock' : 'globe'} size={16} color="ink" />
            <Txt kind="small">{t(`club.${club.visibility}`)} · {t('club.members', { n: club.member_count })}</Txt>
          </Row>
        </span>
      </Art>
      <div className="club-body">
        {club.is_official && <Row><Icon name="badge-check" size={18} color="accent" /><Txt kind="label" color="accent">{t('club.official')}</Txt></Row>}
        {club.status !== 'approved' && (
          <div><Status value={club.status} />{club.review_reason && <Txt color="muted">{club.review_reason}</Txt>}</div>
        )}
        <Txt>{club.description}</Txt>
        {club.rules ? <div><Txt kind="label">{t('club.rules')}</Txt><Txt color="muted">{club.rules}</Txt></div> : null}
        {club.status === 'approved' && (
          <>
            {(!membership || membership.status === 'rejected') && (
              <Button title={t(club.visibility === 'private' ? 'club.ask' : 'club.join')} busy={join.isPending} onClick={() => memberOnly(() => join.mutate())} />
            )}
            {membership?.status === 'pending' && <Button kind="secondary" title={t('club.cancelAsk')} busy={leave.isPending} onClick={() => leave.mutate()} />}
            {membership?.status === 'banned' && <Txt color="bad">{t('club.banned')}</Txt>}
            {isMember && club.viewer?.can_post && <Button icon="square-pen" title={t('club.post')} to={`/create?club=${club.id}`} />}
            {isMember && !club.viewer?.can_post && (
              <>
                <Notice>{t('club.postMembers')}</Notice>
                <Button icon="crown" title={t('membership.see')} to="/membership" />
              </>
            )}
            <Row className="wrap">
              {isMember && <Button kind="secondary" title={t('club.memberList')} to={`/clubs/${club.id}/members`} />}
              {isAdmin && membership.permissions.includes('content') && <Button kind="secondary" title={t('club.hiddenPosts')} to={`/clubs/${club.id}/hidden`} />}
              {isMember && !isAdmin && <Button kind="secondary" title={t('club.becomeAdmin')} to={`/clubs/${club.id}/admin-request`} />}
              {isMember && <Button kind="secondary" title={t('club.leave')} busy={leave.isPending} onClick={confirmLeave} />}
              {!isAdmin && <Button kind="secondary" icon="flag" title={t('report.title')} onClick={() => memberOnly(() => navigate(`/report/club/${club.id}`))} />}
            </Row>
          </>
        )}
      </div>
    </div>
  )
}

export function ClubPage() {
  const { t } = useApp()
  const { id } = useParams()
  const result = useGet(`/fan-clubs/${id}`)
  const club = result.data
  // The server decides who can read the posts. This only avoids a request that would come back empty.
  const canRead = club?.status === 'approved' && (club.visibility === 'public' || club.membership?.status === 'active')
  const posts = usePaged('/posts', { club_id: id, feed: 'latest' }, { enabled: Boolean(canRead) })
  if (result.isPending) return <Loading />
  if (result.error) return <Problem error={result.error} onRetry={result.refetch} />
  if (!canRead) return <Page className="page-flush"><ClubHeader club={club} />{club.status === 'approved' && <Empty text={t('club.locked')} />}</Page>
  return <PagedList result={posts} gap={false} renderItem={(post) => <PostCard post={post} club={club} />} header={<ClubHeader club={club} />} empty={t('club.noPosts')} />
}

export function CreateClubPage() {
  const { t, pick } = useApp()
  const navigate = useNavigate()
  // Groups started from a main group's page (such as Hero) start in that group.
  const [params] = useSearchParams()
  const categories = useGet('/club-categories').data?.items ?? []
  const [form, setForm] = useState({ name: '', description: '', rules: '', category_id: params.get('category') ?? '', visibility: 'public' })
  const [cover, setCover] = useState(null)
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }))
  const upload = useAction(async (file) => api.upload(await shrinkPhoto(file), 'club_cover'), { onSuccess: setCover })
  const create = useAction(() => api.post('/fan-clubs', {
    ...form,
    // Groups under a main group with stars (Hero, Director…) are star clubs; the rest are topic clubs.
    category: categories.find((c) => c.id === form.category_id)?.profession ? 'celebrity' : 'topic',
    ...(cover && { cover_media_id: cover.id }),
  }), {
    refresh: ['/fan-clubs'],
    onSuccess: (club) => {
      navigate(`/clubs/${club.id}`, { replace: true })
      Alert.alert(t('club.sent'), t('club.sentHint'))
    },
  })
  const choices = (keys) => keys.map((id) => ({ id, name: t(`club.${id}`) }))
  return (
    <Page>
      <Txt color="muted">{t('club.createHint')}</Txt>
      <Field label={t('club.name')} value={form.name} onChange={set('name')} maxLength={80} />
      <Field label={t('club.description')} value={form.description} onChange={set('description')} multiline maxLength={1000} hint={t('club.descriptionHint')} />
      <Field label={t('club.rules')} value={form.rules} onChange={set('rules')} multiline maxLength={2000} hint={t('common.optional')} />
      <Choices label={t('club.mainGroup')} options={categories.map((c) => ({ id: c.id, name: pick(c, 'name') }))} value={form.category_id} onChange={set('category_id')} />
      <Choices label={t('club.privacy')} options={choices(['public', 'private'])} value={form.visibility} onChange={set('visibility')} />
      {cover && <img src={cover.url} alt="" className="cover" />}
      <Txt kind="small" color="muted">{t('club.coverNeeded')}</Txt>
      <FileButton kind="secondary" icon="image" title={t('club.cover')} busy={upload.isPending} accept="image/jpeg,image/png,image/webp" onFiles={([file]) => upload.mutate(file)} />
      <Button title={t('club.submit')} busy={create.isPending} disabled={upload.isPending || !cover || !form.category_id || form.name.trim().length < 3 || form.description.trim().length < 10} onClick={() => create.mutate()} />
    </Page>
  )
}

const ACTIONS = { active: ['remove', 'ban'], pending: ['approve', 'reject'], banned: ['unban'] }

export function ClubMembersPage() {
  const { t } = useApp()
  const { id } = useParams()
  const club = useGet(`/fan-clubs/${id}`)
  const membership = club.data?.membership
  const canManage = membership?.role === 'admin' && membership.permissions.includes('members')
  const [status, setStatus] = useState('active')
  const members = usePaged(`/fan-clubs/${id}/members`, { status })
  const act = useAction(({ userId, action }) => api.post(`/fan-clubs/${id}/members/${userId}`, { action }), { refresh: ['/fan-clubs'] })
  const confirm = (member, action) => Alert.alert(t(`club.${action}`), member.display_name, [
    { text: t('common.cancel'), style: 'cancel' }, { text: t(`club.${action}`), onPress: () => act.mutate({ userId: member.id, action }) },
  ])
  return (
    <PagedList result={members} gap={false} empty={t('people.empty')}
      header={canManage && <Choices scroll options={['active', 'pending', 'banned'].map((key) => ({ id: key, name: t(`club.list.${key}`) }))} value={status} onChange={setStatus} />}
      renderItem={(member) => (
        <div>
          <PersonRow person={member}>{member.role === 'admin' && <Txt kind="small" color="accent">{t('club.admin')}</Txt>}</PersonRow>
          {canManage && member.role !== 'admin' && (
            <Row className="person-actions">
              {ACTIONS[status].map((action) => <Button key={action} kind="secondary" title={t(`club.${action}`)} disabled={act.isPending} onClick={() => confirm(member, action)} />)}
            </Row>
          )}
        </div>
      )} />
  )
}

export function HidePostPage() {
  const { t } = useApp()
  const goBack = useGoBack()
  const { id, postId } = useParams()
  const asSuper = useSearchParams()[0].get('super') === '1'
  const [reason, setReason] = useState('')
  // Super members use their own route, which tells the author and lets them appeal.
  const path = asSuper ? `/fan-clubs/${id}/posts/${postId}/super-hide` : `/fan-clubs/${id}/posts/${postId}/moderate`
  const hide = useAction(() => api.post(path, { action: 'hide', reason: reason.trim() }), { refresh: ['/posts', '/fan-clubs'], onSuccess: goBack })
  return (
    <Page>
      {asSuper && <Notice>{t('club.superHideHint')}</Notice>}
      <Field label={t('common.reason')} value={reason} onChange={setReason} multiline maxLength={400} hint={t('club.reasonHint')} autoFocus />
      <Button title={t('club.hidePost')} busy={hide.isPending} disabled={reason.trim().length < 3} onClick={() => hide.mutate()} />
    </Page>
  )
}

export function HiddenPostsPage() {
  const { t } = useApp()
  const { id } = useParams()
  const restore = useAction((postId) => api.post(`/fan-clubs/${id}/posts/${postId}/moderate`, { action: 'restore', reason: 'Restored by a club admin' }), { refresh: ['/posts', '/fan-clubs'] })
  return (
    <PagedList result={usePaged(`/fan-clubs/${id}/hidden-posts`)} empty={t('club.noHidden')} renderItem={(post) => (
      <div className="club-body">
        <Txt kind="label">{post.author}</Txt>
        {post.body ? <Txt>{post.body}</Txt> : null}
        <Txt kind="small" color="muted">{post.moderation_note}</Txt>
        <Button kind="secondary" title={t('club.restore')} disabled={restore.isPending} onClick={() => restore.mutate(post.id)} />
      </div>
    )} />
  )
}

export function ClubAdminRequestPage() {
  const { t } = useApp()
  const goBack = useGoBack()
  const { id } = useParams()
  const [message, setMessage] = useState('')
  const send = useAction(() => api.post(`/fan-clubs/${id}/admin-requests`, { message: message.trim() }), {
    onSuccess: () => {
      goBack()
      Alert.alert(t('club.adminSent'))
    },
  })
  return (
    <Page>
      <Txt color="muted">{t('club.adminHint')}</Txt>
      <Field label={t('club.adminWhy')} value={message} onChange={setMessage} multiline maxLength={500} hint={t('common.optional')} />
      <Button title={t('common.send')} busy={send.isPending} onClick={() => send.mutate()} />
    </Page>
  )
}
