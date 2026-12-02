import { Alert } from '@app/lib/alert'
import { useNavigate, useParams } from 'react-router-dom'
import { api } from '../api/client'
import PagedList from '../components/PagedList'
import PostCard from '../components/PostCard'
import { PersonRow } from '../components/shared'
import { Avatar, Button, Empty, Loading, MenuItem, Page, Problem, Row, Txt } from '../components/ui'
import { useApp } from '../context/appContext'
import { shareProfile } from '../utils'
import { MyActions, ProfileHero } from './MyProfile'
import { useAction, useGet, useGoBack, useMemberOnly, usePaged } from '../hooks'

const renderPost = (post) => <PostCard post={post} />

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
      <div className="profile-actions">
        <Button kind={profile.follow_status ? 'secondary' : 'primary'} title={t(followText)} busy={follow.isPending} onClick={() => memberOnly(() => follow.mutate())} className="profile-action" />
        <Button kind="secondary" icon="share-2" title={t('me.share')} className="profile-action profile-share"
          onClick={() => shareProfile(t, profile).then((copied) => copied && Alert.alert(t('web.copied')))} />
      </div>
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
  const header = <ProfileHero profile={profile.data} actions={children ?? (profile.data.is_me ? <MyActions profile={profile.data} /> : <div className="profile-others"><OtherActions profile={profile.data} /></div>)} />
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
  // Everything else moved to About Me, behind the gear at the top.
  return <Profile id={user.id} />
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


