import { Alert } from '@app/lib/alert'
import { useRef, useState } from 'react'
import { api } from '../api/client'
import { GoldCard, Pill, Verified } from '../components/brand'
import PagedList from '../components/PagedList'
import PostCard from '../components/PostCard'
import { Art, Avatar, Button, Icon, Page, Press, Spinner, Txt } from '../components/ui'
import { useApp } from '../context/appContext'
import { useAction, useFormat, useGet, usePaged } from '../hooks'
import { compact, handleOf, shareProfile, shrinkPhoto } from '../utils'

// My Profile and About Me, as the client sent them on 2 Dec 2026. Other members' profiles use the same top part.
// Matches mobile/src/screens/MyProfile.js, so change both together.

const Instagram = () => <span className="social-mark social-instagram"><Icon name="camera" size={15} /></span>
const YouTube = () => <span className="social-mark social-youtube"><Icon name="play" size={14} /></span>

function Stat({ icon, value, label, to }) {
  const inner = (
    <>
      <Icon name={icon} size={22} color="accent" />
      <Txt className="stat-value" color="cream">{value}</Txt>
      <Txt kind="small" lines={1}>{label}</Txt>
    </>
  )
  return to ? <Press to={to} className="stat">{inner}</Press> : <div className="stat">{inner}</div>
}

/** An Instagram or YouTube link that opens the page. On your own profile, a missing one leads to Edit profile. */
function SocialLink({ kind, url }) {
  const { t } = useApp()
  const name = kind === 'instagram' ? 'Instagram' : 'YouTube'
  const handle = url ? handleOf(url).replace(/^@/, '') : ''
  return (
    <Press {...(url ? { href: url, label: `${name} ${handle}` } : { to: '/me/edit', label: t(kind === 'instagram' ? 'me.addInstagram' : 'me.addYouTube') })} className="profile-social-link">
      {kind === 'instagram' ? <Instagram /> : <YouTube />}
      <span className="flex">
        <Txt className="profile-social-name" color="cream" lines={1}>{name}</Txt>
        <Txt className="profile-social-handle" color={url ? 'accent' : 'muted'} lines={1}>{url ? (handle ? `@${handle}` : url.replace(/^https:\/\/(www\.)?/, '')) : t('me.addLink')}</Txt>
      </span>
      <Icon name={url ? 'external-link' : 'plus'} size={16} color="accent" />
    </Press>
  )
}

/** Your plan at a glance, with a link to pay when a payment is due or the plan is about to end. */
function PlanStatus() {
  const { t, user, pick } = useApp()
  const { date } = useFormat()
  const due = (useGet('/payments?limit=10').data?.items ?? []).find((p) => p.can_pay)
  const plan = user.subscription
  const [now] = useState(() => Date.now())
  const endingSoon = plan && new Date(plan.expires_at) - now < 5 * 86400000
  const [title, hint, action, to] = due
    ? [t('me.paymentDue'), t('me.paymentDueHint'), t('payments.pay'), `/payments/${due.id}`]
    : plan
      ? [t('me.planActive', { plan: pick(plan, 'name') }), t(endingSoon ? 'me.planEnding' : 'about.validTill', { date: date(plan.expires_at) }), t('about.renew'), '/membership']
      : [t('about.free'), t('me.freeHint'), t('about.join'), '/membership']
  return (
    <Press to={to} className={`profile-plan${due || endingSoon ? ' due' : ''}`}>
      <Icon name={due ? 'wallet' : 'crown'} size={22} color={due ? 'bad' : 'accent'} />
      <span className="flex">
        <Txt kind="label" color="cream" lines={1}>{title}</Txt>
        <Txt kind="small" color={due || endingSoon ? 'bad' : 'muted'} lines={1}>{hint}</Txt>
      </span>
      <span className="profile-plan-action"><Txt className="profile-plan-action-text" color="onAccent">{action}</Txt></span>
    </Press>
  )
}

/** The top of a profile: photo, badge, logo, name, stats, fan clubs and social links. */
export function ProfileHero({ profile, actions }) {
  const { t, pick, user } = useApp()
  const input = useRef(null)
  const mine = profile.is_me
  const upload = useAction(async (file) => {
    const media = await api.upload(await shrinkPhoto(file, 1024), 'avatar')
    return api.patch('/users/me', { avatar_media_id: media.id })
  }, { refresh: ['/profiles', '/posts'] })
  const people = (kind) => (profile.can_view ? `/u/${profile.id}/${kind}` : undefined)
  const instagram = profile.links?.instagram
  const youtube = profile.links?.youtube
  const clubs = profile.clubs ?? []
  const badge = profile.designation ? pick(profile.designation, 'name') : t('me.trueFan')

  return (
    <div className="profile-hero">
      {profile.avatar_url ? <img src={profile.avatar_url} alt="" className="profile-back" /> : null}
      <span className="profile-shade" />
      <div className="profile-top">
        <span className="profile-ring">
          <Avatar person={profile} size={84} />
          {mine && (
            <Press label={t('me.changePhoto')} onClick={() => input.current.click()} className="profile-camera">
              {upload.isPending ? <Spinner /> : <Icon name="camera" size={16} color="cream" />}
            </Press>
          )}
        </span>
        {/* On phones the browser asks whether to take a photo or pick one from the gallery. */}
        {mine && (
          <input ref={input} type="file" hidden accept="image/*"
            onChange={(e) => { const [file] = e.target.files; e.target.value = ''; if (file) upload.mutate(file) }} />
        )}
        <div className="profile-right">
          <div className="profile-name-row">
            <h1 className="profile-name txt">{profile.display_name}</h1>
            {profile.verified && <Verified size={18} label={t('post.verified')} />}
          </div>
          <Txt kind="small" color="muted" lines={1}>@{profile.username}</Txt>
          <div className="profile-place-row">
            <span className="profile-badge"><Icon name="crown" size={13} color="accent" /><Txt className="profile-badge-text" color="accent" lines={1}>{badge}</Txt></span>
            {profile.city ? <span className="profile-place"><Icon name="map-pin" size={13} color="cream" /><Txt kind="small" color="cream" lines={1}>{profile.city}</Txt></span> : null}
            {mine && user?.status === 'active' && <span className="profile-active"><span className="profile-active-dot" /><Txt className="profile-active-text" color="good">{t('me.active')}</Txt></span>}
          </div>
        </div>
      </div>

      {profile.bio ? <Txt className="profile-quote" color="cream" lines={3}>“{profile.bio}”</Txt> : null}

      <GoldCard className="profile-stats">
        <Stat icon="square-pen" value={compact(profile.posts)} label={t('profile.posts')} />
        <Stat icon="users-round" value={compact(profile.followers)} label={t('profile.followers')} to={people('followers')} />
        <Stat icon="user-check" value={compact(profile.following)} label={t('profile.following')} to={people('following')} />
        {mine
          ? <Stat icon="coins" value={compact(user?.points_balance ?? 0)} label={t('me.coins')} to="/points" />
          : <Stat icon="star" value={clubs.length} label={t('me.clubs')} />}
      </GoldCard>

      {mine && <PlanStatus />}

      {(instagram || youtube || mine) && (
        <div className="profile-social-row">
          {instagram ? <SocialLink kind="instagram" url={instagram} /> : mine ? <SocialLink kind="instagram" /> : null}
          {youtube ? <SocialLink kind="youtube" url={youtube} /> : mine ? <SocialLink kind="youtube" /> : null}
        </div>
      )}

      {clubs.length > 0 && (
        <GoldCard className="profile-clubs">
          <div className="profile-clubs-head">
            <Icon name="users-round" size={18} color="accent" />
            <Txt kind="label" color="cream" className="flex" as="h2">{t(mine ? 'me.myClubs' : 'me.theirClubs')}</Txt>
            {mine && <Press to="/clubs" className="view-all"><Txt kind="small" color="accent" className="bold">{t('home.viewAll')}</Txt><Icon name="arrow-right" size={16} color="accent" /></Press>}
          </div>
          <div className="profile-club-list">
            {clubs.map((club) => (
              <Press key={club.id} to={`/clubs/${club.id}`} className="profile-club">
                <Art url={club.photo_url} title={club.name} seed={club.id} bare className="profile-club-art" />
                <Txt className="profile-club-name" color="cream" lines={2}>{club.name}</Txt>
              </Press>
            ))}
          </div>
        </GoldCard>
      )}
      {actions}
    </div>
  )
}

/** The buttons under your own profile. */
export function MyActions({ profile }) {
  const { t } = useApp()
  const share = () => shareProfile(t, profile).then((copied) => copied && Alert.alert(t('web.copied')))
  return (
    <div className="profile-actions">
      <Button icon="pencil" title={t('profile.edit')} to="/me/edit" className="profile-action" />
      <Button kind="secondary" icon="share-2" title={t('me.share')} onClick={share} className="profile-action profile-share" />
    </div>
  )
}

const ABOUT = [
  [['award', 'about.membership', 'about.membershipHint', '/membership'], ['coins', 'about.coins', 'about.coinsHint', '/points']],
  [['bookmark', 'about.saved', 'about.savedHint', '/saved'], ['send', 'about.posts', 'about.postsHint', '/me/posts'],
    ['circle-play', 'about.videos', 'about.videosHint', '/me/videos'], ['trophy', 'about.achievements', 'about.achievementsHint', '/me/achievements']],
  [['briefcase-business', 'about.applied', 'about.appliedHint', '/jobs/applied'], ['megaphone', 'about.posted', 'about.postedHint', '/jobs/mine'],
    ['user-plus', 'about.requests', 'about.requestsHint', '/me/requests'], ['settings', 'about.settings', 'about.settingsHint', '/settings']],
]

/** About Me: your membership, then everything about your account, in groups. */
export function AboutMePage() {
  const { t, user, signOut } = useApp()
  const { date } = useFormat()
  const leave = useAction(() => signOut())
  const plan = user.subscription
  return (
    <Page>
      <GoldCard className="about-premium">
        <span className="about-laurel"><span className="wiggle"><Icon name="crown" size={40} color="accent" /></span></span>
        <span className="flex">
          <Txt className="about-premium-title" color="accent">{plan ? t('about.premium') : t('about.free')}</Txt>
          <Txt kind="small" color="cream">{plan ? t('about.validTill', { date: date(plan.expires_at) }) : t('about.freeHint')}</Txt>
        </span>
        <Pill title={t(plan ? 'about.renew' : 'about.join')} to="/membership" className="about-renew" />
      </GoldCard>
      {ABOUT.map((group) => (
        <GoldCard key={group[0][3]} className="about-group">
          {group.map(([icon, title, hint, to]) => (
            <Press key={to} to={to} className="about-row">
              <Icon name={icon} size={30} color="accent" />
              <span className="flex">
                <Txt kind="label" color="cream">{t(title)}</Txt>
                <Txt kind="small" color={to === '/points' ? 'accent' : 'muted'} lines={2}>{t(hint, { n: (user.points_balance ?? 0).toLocaleString('en-IN') })}</Txt>
              </span>
              <Icon name="chevron-right" size={20} color="cream" />
            </Press>
          ))}
        </GoldCard>
      ))}
      <Press onClick={() => leave.mutate()} className="about-logout">
        {leave.isPending ? <Spinner /> : <Icon name="log-out" size={22} color="cream" />}
        <Txt kind="label" color="cream">{t('about.logout')}</Txt>
      </Press>
    </Page>
  )
}

const renderPost = (post) => <PostCard post={post} />

export function MyPostsPage() {
  const { t, user } = useApp()
  return <PagedList result={usePaged(`/profiles/${user.id}/posts`)} gap={false} renderItem={renderPost} empty={t('profile.noPosts')} />
}

export function MyVideosPage() {
  const { t, user } = useApp()
  return <PagedList result={usePaged(`/profiles/${user.id}/posts`, { kind: 'video' })} gap={false} renderItem={renderPost} empty={t('videos.empty')} />
}

/** Badges worked out from what the member has done. */
export function AchievementsPage() {
  const { t, user } = useApp()
  const profile = useGet(`/profiles/${user.id}`).data
  const bookings = usePaged('/fan-of-the-day/bookings').data?.pages.flatMap((p) => p.items) ?? []
  const list = [
    ['party-popper', 'ach.joined', true],
    ['square-pen', 'ach.firstPost', user.posts >= 1],
    ['flame', 'ach.posts10', user.posts >= 10],
    ['users-round', 'ach.club', (profile?.clubs?.length ?? 0) > 0],
    ['star', 'ach.followers10', user.followers >= 10],
    ['badge-check', 'ach.verified', Boolean(user.subscription?.verified_badge)],
    ['coins', 'ach.coins', (user.points_balance ?? 0) >= 500],
    ['trophy', 'ach.fotd', bookings.some((b) => ['confirmed', 'completed'].includes(b.status))],
  ]
  const earned = list.filter(([, , on]) => on).length
  return (
    <Page>
      <Txt kind="label" color="accent">{t('ach.earned', { n: earned, total: list.length })}</Txt>
      <div className="achievements">
        {list.map(([icon, key, on]) => (
          <GoldCard key={key} className={`achievement${on ? '' : ' achievement-locked'}`}>
            <span className={`medal${on ? ' medal-on' : ''}`}><Icon name={on ? icon : 'lock'} size={26} color={on ? 'onAccent' : 'muted'} /></span>
            <Txt kind="label" color={on ? 'cream' : 'muted'} className="centered">{t(key)}</Txt>
            <Txt kind="small" color="muted" className="centered">{t(`${key}Hint`)}</Txt>
          </GoldCard>
        ))}
      </div>
    </Page>
  )
}
