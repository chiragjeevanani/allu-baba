import { Alert } from '@app/lib/alert'
import { useNavigate, useParams } from 'react-router-dom'
import { api } from '../api/client'
import PagedList from '../components/PagedList'
import PostCard from '../components/PostCard'
import { PersonRow } from '../components/shared'
import { Avatar, Button, Empty, Icon, Loading, MenuItem, Page, Press, Problem, Row, Txt } from '../components/ui'
import { useApp } from '../context/appContext'
import { useAction, useGet, useGoBack, useMemberOnly, usePaged } from '../hooks'

const renderPost = (post) => <PostCard post={post} />

function Count({ value, label, to }) {
  const content = <><Txt kind="heading">{value}</Txt><Txt kind="small" color="muted">{label}</Txt></>
  return to ? <Press to={to} className="count">{content}</Press> : <div className="count">{content}</div>
}

function ProfileHeader({ profile, children }) {
  const { t, pick } = useApp()
  const people = (kind) => (profile.can_view ? `/u/${profile.id}/${kind}` : undefined)
  const favourites = [...(profile.favourite_celebrities ?? []), ...(profile.favourite_movies ?? []), ...(profile.favourite_genres ?? [])].map((item) => pick(item, 'name'))
  const interests = [...favourites, ...(profile.interests ?? [])]
  const links = [
    ['instagram', profile.links?.instagram ?? profile.instagram_url, 'camera'],
    ['youtube', profile.links?.youtube ?? profile.youtube_url, 'circle-play'],
  ].filter(([, url]) => url)
  return (
    <div className="profile-header">
      <Row className="profile-top">
        <Avatar person={profile} size={76} />
        <div className="flex">
          <Txt kind="title" as="h1">{profile.display_name}</Txt>
          <Txt color="muted">@{profile.username}</Txt>
          {profile.city ? <Txt color="muted">{profile.city}</Txt> : null}
        </div>
      </Row>
      {profile.plan && (
        <Row><Icon name="crown" size={18} color="wait" /><Txt kind="small" color="wait">{t('profile.plan', { plan: pick(profile.plan, 'name') })}</Txt></Row>
      )}
      {profile.fan_of && (
        <Press to={profile.fan_of.club_id ? `/clubs/${profile.fan_of.club_id}` : undefined} disabled={!profile.fan_of.club_id} className="fan-of">
          <Icon name="star" size={18} color="onAccent" />
          <Txt kind="label" color="onAccent">{t('profile.fanOf', { name: pick(profile.fan_of, 'name') })}</Txt>
        </Press>
      )}
      {profile.bio ? <Txt>{profile.bio}</Txt> : null}
      {links.length > 0 && (
        <Row className="wrap">
          {links.map(([name, url, icon]) => <Button key={name} kind="secondary" icon={icon} title={t(`profile.${name}`)} href={url} />)}
        </Row>
      )}
      <Row className="counts">
        <Count value={profile.posts} label={t('profile.posts')} />
        <Count value={profile.followers} label={t('profile.followers')} to={people('followers')} />
        <Count value={profile.following} label={t('profile.following')} to={people('following')} />
      </Row>
      {interests.length > 0 && <div><Txt kind="label">{t('profile.favourites')}</Txt><Txt color="muted">{interests.join(', ')}</Txt></div>}
      {profile.clubs?.length > 0 && (
        <div>
          <Txt kind="label">{t('tabs.Clubs')}</Txt>
          {profile.clubs.map((club) => <Press key={club.id} to={`/clubs/${club.id}`} className="profile-club"><Txt color="accent">{club.name}</Txt></Press>)}
        </div>
      )}
      {children}
    </div>
  )
}

function OtherActions({ profile }) {
  const { t } = useApp()
  const goBack = useGoBack()
  const navigate = useNavigate()
  const memberOnly = useMemberOnly()
  const refresh = ['/profiles', '/posts']
  const follow = useAction(() => (profile.follow_status ? api.del(`/follows/${profile.id}`) : api.put(`/follows/${profile.id}`)), { refresh })
  const block = useAction(() => api.put(`/follows/blocked/${profile.id}`), { refresh: [...refresh, '/follows', '/fan-of-the-day'], onSuccess: goBack })
  const confirmBlock = () => Alert.alert(t('profile.block'), t('profile.blockHint'), [
    { text: t('common.cancel'), style: 'cancel' }, { text: t('profile.block'), style: 'destructive', onPress: () => block.mutate() },
  ])
  const followText = { accepted: 'profile.unfollow', pending: 'profile.requested' }[profile.follow_status] ?? 'profile.follow'
  return (
    <>
      <Button kind={profile.follow_status ? 'secondary' : 'primary'} title={t(followText)} busy={follow.isPending} onClick={() => memberOnly(() => follow.mutate())} />
      <Row className="wrap">
        <Button kind="secondary" title={t('profile.block')} onClick={() => memberOnly(confirmBlock)} />
        <Button kind="secondary" icon="flag" title={t('report.title')} onClick={() => memberOnly(() => navigate(`/report/profile/${profile.id}`))} />
      </Row>
    </>
  )
}

function Profile({ id, children }) {
  const { t } = useApp()
  const profile = useGet(`/profiles/${id}`)
  const posts = usePaged(`/profiles/${id}/posts`, {}, { enabled: Boolean(profile.data?.can_view) })
  if (profile.isPending) return <Loading />
  if (profile.error) return <Problem error={profile.error} onRetry={profile.refetch} />
  const header = <ProfileHeader profile={profile.data}>{children ?? (!profile.data.is_me && <OtherActions profile={profile.data} />)}</ProfileHeader>
  if (!profile.data.can_view) return <Page className="page-flush">{header}<Empty text={t('profile.private')} /></Page>
  return <PagedList result={posts} gap={false} renderItem={renderPost} header={header} empty={t('profile.noPosts')} />
}

export function ProfilePage() {
  const { id } = useParams()
  return <Profile key={id} id={id} />
}

export function MePage() {
  const { t, user, ready } = useApp()
  if (!ready) {
    return (
      <Page className="page-flush">
        <Empty text={t('auth.guest')}><Button title={t('auth.signIn')} to="/login" /></Empty>
        <MenuItem icon="settings" title={t('settings.title')} to="/settings" />
      </Page>
    )
  }
  return (
    <Profile id={user.id}>
      <Button kind="secondary" icon="square-pen" title={t('profile.edit')} to="/me/edit" />
      <div className="profile-menu">
        <MenuItem icon="users-round" title={t('profile.requests')} to="/me/requests" />
        <MenuItem icon="bookmark" title={t('post.saved')} to="/saved" />
        <MenuItem icon="crown" title={t('membership.title')} to="/membership" />
        <MenuItem icon="gift" title={t('points.title')} to="/points" />
        <MenuItem icon="briefcase" title={t('jobs.mine')} to="/jobs/mine" />
        <MenuItem icon="settings" title={t('settings.title')} to="/settings" />
      </div>
    </Profile>
  )
}

export function PeoplePage({ kind }) {
  const { t } = useApp()
  const { id } = useParams()
  return <PagedList result={usePaged(`/profiles/${id}/${kind}`)} gap={false} empty={t('people.empty')} renderItem={(person) => <PersonRow person={person} />} />
}

export function FollowRequestsPage() {
  const { t } = useApp()
  const answer = useAction(({ id, accept }) => api.post(`/follows/requests/${id}`, { accept }), { refresh: ['/follows/requests', '/profiles'] })
  return (
    <PagedList result={usePaged('/follows/requests')} gap={false} empty={t('people.noRequests')} renderItem={(person) => (
      <div>
        <PersonRow person={person} />
        <Row className="person-actions">
          <Button title={t('common.accept')} disabled={answer.isPending} onClick={() => answer.mutate({ id: person.id, accept: true })} />
          <Button kind="secondary" title={t('common.decline')} disabled={answer.isPending} onClick={() => answer.mutate({ id: person.id, accept: false })} />
        </Row>
      </div>
    )} />
  )
}

export function BlockedPage() {
  const { t } = useApp()
  const unblock = useAction((id) => api.del(`/follows/blocked/${id}`), { refresh: ['/follows/blocked', '/posts', '/profiles'] })
  return (
    <PagedList result={usePaged('/follows/blocked')} gap={false} padded empty={t('people.noBlocked')} renderItem={(person) => (
      <Row className="blocked">
        <Avatar person={person} />
        <Txt className="flex">{person.display_name}</Txt>
        <Button kind="secondary" title={t('profile.unblock')} disabled={unblock.isPending} onClick={() => unblock.mutate(person.id)} />
      </Row>
    )} />
  )
}


