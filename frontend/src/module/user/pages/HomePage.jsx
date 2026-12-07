import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import { GoldCard, Logo, Pill, Verified } from '../components/brand'
import PagedList from '../components/PagedList'
import PostCard from '../components/PostCard'
import { Avatar, Icon, MenuItem, Press, Txt } from '../components/ui'
import { useApp } from '../context/appContext'
import { useAction, useGet, useMemberOnly, usePaged } from '../hooks'

// The home page the client sent on 2 Dec 2026. Matches mobile/src/screens/HomeScreen.js, so change both together.

const FEEDS = [['following', 'house'], ['latest', 'zap'], ['popular', 'trophy'], ['trending', 'flame'], ['tags', 'hash']]
const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

function TopButton({ icon, label, count, gold, ...props }) {
  return (
    <Press {...props} label={count ? `${label}, ${count}` : label} className={`top-button${gold ? ' top-button-gold' : ''}`}>
      <Icon name={icon} size={21} color={gold ? 'accent' : 'cream'} />
      {count ? <span className="top-count">{count}</span> : null}
    </Press>
  )
}

/** Today's Fan of the Day, in a dark glass card on the banners. */
function FanCard() {
  const { t, pick } = useApp()
  const fan = useGet('/fan-of-the-day').data?.items?.[0]
  const tag = fan?.fan_of && `#${pick(fan.fan_of, 'name').replace(/[^\p{L}\p{M}\p{N}]/gu, '')}Fan`
  return (
    <div className="fan-card">
      <div className="fan-card-title"><span className="wiggle"><Icon name="star" size={13} color="accent" /></span><Txt className="fan-card-label" color="cream" lines={1}>{t('discover.FanOfTheDay')}</Txt></div>
      {fan ? (
        <div className="fan-card-person">
          {/* The client asked for the photo to open the fan's Instagram. Without one it opens their profile. */}
          <Press {...(fan.instagram_url ? { href: fan.instagram_url, label: `Instagram, ${fan.display_name}` } : { to: `/u/${fan.user_id}`, label: fan.display_name })} className="fan-card-ring">
            <Avatar person={fan} size={34} />
            {fan.instagram_url ? <span className="fan-card-insta"><Icon name="camera" size={9} /></span> : null}
          </Press>
          <Press to={`/u/${fan.user_id}`} className="flex fan-card-who">
            <Txt className="fan-card-name" color="cream" lines={1}>{fan.display_name}</Txt>
            {tag ? <Txt className="fan-card-tag" color="muted" lines={1}>{tag}</Txt> : null}
          </Press>
        </div>
      ) : null}
      <Pill on title={fan ? t('home.viewWall') : t('home.bookDay')} to="/fan-of-the-day" className="fan-card-button" />
    </div>
  )
}

/** The banners from the admin panel slide by on their own, under the logo and the top buttons. */
function Hero({ onMenu }) {
  const { t, banners: allBanners, ready, pick } = useApp()
  const banners = allBanners.filter((b) => (b.placement ?? 'home') === 'home')
  const memberOnly = useMemberOnly()
  const navigate = useNavigate()
  const track = useRef(null)
  const [index, setIndex] = useState(0)
  const alerts = usePaged('/notifications', {}, { enabled: ready, refetchInterval: 120_000 })
  const unread = (ready && alerts.data?.pages[0]?.unread) || 0

  useEffect(() => {
    if (banners.length < 2 || reduced()) return undefined
    const timer = setTimeout(() => {
      const next = (index + 1) % banners.length
      track.current?.scrollTo({ left: next * track.current.clientWidth, behavior: 'smooth' })
      setIndex(next)
    }, 5000)
    return () => clearTimeout(timer)
  }, [index, banners.length])

  const banner = banners[index]
  return (
    <div className="home-hero">
      {banners.length ? (
        <div className="hero-track" ref={track} onScroll={(e) => setIndex(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}>
          {banners.map((b, i) => {
            const label = `${pick(b, 'title')}. ${t('home.banner', { n: i + 1, total: banners.length })}`
            const picture = b.image_url ? <img src={b.image_url} alt="" /> : <span className="hero-empty" />
            return b.link_url
              ? <Press key={b.id} href={b.link_url} label={label} className="hero-slide">{picture}</Press>
              : <div key={b.id} className="hero-slide" role="img" aria-label={label}>{picture}</div>
          })}
        </div>
      ) : <span className="hero-empty" />}
      <span className="hero-shade" aria-hidden="true" />
      <div className="top-row">
        <TopButton icon="menu" label={t('home.menu')} onClick={onMenu} />
        <span className="flex" />
        <TopButton icon="search" label={t('screen.search')} to="/search" />
        <TopButton icon="bell" label={t('tabs.Alerts')} count={unread > 99 ? '99+' : unread || null} onClick={() => memberOnly(() => navigate('/alerts'))} />
        <TopButton icon="crown" gold label={t('home.premium')} onClick={() => memberOnly(() => navigate('/membership'))} />
      </div>
      <div className="hero-logo"><Logo size={44} tagline="Fans • Connect • Celebrate" /></div>
      <div className="hero-fan"><FanCard /></div>
      {banner ? (
        <div className="hero-foot" aria-hidden="true">
          <span className="banner-title"><Txt className="banner-title-text" color="cream" lines={1}>{pick(banner, 'title')}</Txt></span>
          <span className="dots">{banners.map((b, i) => <span key={b.id} className={`dot${i === index ? ' dot-on' : ''}`} />)}</span>
        </div>
      ) : null}
    </div>
  )
}

/** Every approved club, biggest first, with Join or Following under each. */
/**
 * Moves a sideways list along by itself, one item every few seconds, and back to the start at the end.
 * It stops while the pointer is over it and for a while after someone scrolls it by hand.
 */
function useAutoScroll(count, step) {
  const ref = useRef(null)
  useEffect(() => {
    const box = ref.current
    if (!box || count < 4 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined
    let pausedUntil = 0
    const pause = () => { pausedUntil = Date.now() + 8000 }
    const timer = setInterval(() => {
      if (Date.now() < pausedUntil || box.matches(':hover')) return
      const max = box.scrollWidth - box.clientWidth
      if (max <= 0) return
      box.scrollTo({ left: box.scrollLeft + step > max + 1 ? 0 : Math.min(box.scrollLeft + step, max), behavior: 'smooth' })
    }, 2800)
    box.addEventListener('touchstart', pause, { passive: true })
    box.addEventListener('wheel', pause, { passive: true })
    return () => { clearInterval(timer); box.removeEventListener('touchstart', pause); box.removeEventListener('wheel', pause) }
  }, [count, step])
  return ref
}

/** Every approved club, biggest first, with Join or Following under each. Moves along by itself. */
function ClubStrip() {
  const { t, ready } = useApp()
  const memberOnly = useMemberOnly()
  const clubs = useGet('/fan-clubs?limit=15').data?.items ?? []
  const [busy, setBusy] = useState(null)
  const strip = useAutoScroll(clubs.length, 100)
  const join = useAction((id) => api.put(`/fan-clubs/${id}/membership`), { refresh: ['/fan-clubs', '/posts'], onSuccess: () => setBusy(null) })
  if (!clubs.length) return null
  return (
    <section className="home-section">
      <div className="section-head">
        <Icon name="users-round" size={19} color="cream" />
        <Txt kind="label" color="cream" className="flex" as="h2">{t('home.allClubs')}</Txt>
        <Press to="/clubs" className="view-all"><Txt kind="small" color="cream" className="bold">{t('home.viewAll')}</Txt><Icon name="arrow-right" size={16} color="cream" /></Press>
      </div>
      <div className="club-strip" ref={strip}>
        {clubs.map((club) => {
          const status = ready ? club.membership?.status : null
          return (
            <div key={club.id} className="club-bubble">
              <Press to={`/clubs/${club.id}`} className="club-bubble-tap">
                <span className="club-ring">
                  <Avatar person={{ display_name: club.name, avatar_url: club.photo_url }} size={62} />
                  {club.is_official && <span className="club-seal"><Verified size={18} label={t('club.official')} /></span>}
                </span>
                <Txt className="club-bubble-name" color="cream" lines={2}>{club.name}</Txt>
              </Press>
              {status === 'active' ? <Pill on small icon="check" title={t('home.joined')} to={`/clubs/${club.id}`} className="club-pill" />
                : status === 'pending' ? <Pill small title={t('home.requested')} to={`/clubs/${club.id}`} className="club-pill" />
                  : <Pill small title={t('home.join')} busy={busy === club.id && join.isPending} className="club-pill"
                    onClick={() => memberOnly(() => { setBusy(club.id); join.mutate(club.id) })} />}
            </div>
          )
        })}
      </div>
    </section>
  )
}

function FeedTabs({ feed, onChange }) {
  const { t } = useApp()
  return (
    <div className="feed-tabs" role="tablist">
      {FEEDS.map(([id, icon]) => (
        <Press key={id} role="tab" aria-selected={feed === id} onClick={() => onChange(id)} className={`feed-tab${feed === id ? ' feed-tab-on' : ''}`}>
          <Icon name={icon} size={17} />
          <Txt kind="small" className={feed === id ? 'bold' : undefined}>{t(`feed.${id}`)}</Txt>
        </Press>
      ))}
    </div>
  )
}

/** The box to start a post, about the member's own star. */
function Composer() {
  const { t, user, ready, pick } = useApp()
  const navigate = useNavigate()
  const memberOnly = useMemberOnly()
  const star = ready && user.fan_of ? pick(user.fan_of, 'name') : t('home.cinema')
  // Browsers only open a file picker after a direct click, so the photo and video buttons open the editor.
  const open = () => memberOnly(() => navigate('/create'))
  return (
    <GoldCard className="composer">
      <span className="avatar-ring">{ready ? <Avatar person={user} size={40} /> : <span className="guest-face"><Icon name="user" size={20} color="accent" /></span>}</span>
      <Press onClick={() => open()} className="composer-text"><Txt kind="small" color="muted" lines={1}>{t('home.composer', { star })}</Txt></Press>
      <Press label={t('home.addPhoto')} onClick={() => open('photo')} className="composer-icon"><Icon name="image" size={21} color="ink" /></Press>
      <Press label={t('home.addVideo')} onClick={() => open('video')} className="composer-icon"><Icon name="clapperboard" size={21} color="ink" /></Press>
      <Pill on title={t('home.post')} onClick={() => open()} className="composer-post" />
    </GoldCard>
  )
}

const PERKS = [['pencil', 'home.perkPost'], ['shield-check', 'home.perkVerified'], ['smile', 'home.perkEmoji'], ['ticket', 'home.perkTicket'], ['bell', 'home.perkJobs']]

/** The offer to go premium, between the posts, for members without a plan. */
export function PremiumCard() {
  const { t } = useApp()
  const navigate = useNavigate()
  const memberOnly = useMemberOnly()
  return (
    <GoldCard className="premium">
      <div className="premium-head">
        <span className="wiggle"><Icon name="crown" size={28} color="accent" /></span>
        <Txt kind="small" color="cream" className="flex bold">{t('home.premiumTitle')}</Txt>
        <Pill on title={t('home.subscribe')} onClick={() => memberOnly(() => navigate('/membership'))} />
      </div>
      <div className="perks">
        {PERKS.map(([icon, key]) => (
          <div key={key} className="perk"><Icon name={icon} size={22} color="accent" /><Txt className="perk-text" color="cream">{t(key)}</Txt></div>
        ))}
      </div>
    </GoldCard>
  )
}

// In the order of the "Three Lines" menu in the client's Excel sheet (3 Dec 2026), then the extras. Matches MENU in the app's HomeScreen.js.
const MENU = [
  ['user', 'me.title', '/me'], ['ticket', 'discover.Tickets', '/tickets'], ['tv', 'discover.LiveTv', '/live/tv'],
  ['radio', 'discover.LiveRadio', '/live/fm'], ['file-text', 'discover.MovieNews', '/movie-news'], ['tv-minimal-play', 'discover.OttPlatforms', '/ott'],
  ['clapperboard', 'discover.MovieVideos', '/watch'], ['film', 'discover.Movies', '/movies'], ['briefcase-business', 'discover.Jobs', '/jobs'],
  ['users-round', 'tabs.Clubs', '/clubs'], ['trophy', 'discover.FanOfTheDay', '/fan-of-the-day'], ['crown', 'membership.title', '/membership'],
  ['coins', 'points.title', '/points'], ['bell', 'tabs.Alerts', '/alerts'], ['settings', 'settings.title', '/settings'],
  ['life-buoy', 'grievance.title', '/help'], ['star', 'discover.Celebrities', '/stars'], ['newspaper', 'discover.News', '/news'],
  ['bookmark', 'post.saved', '/saved'],
]

/** The menu behind the button at the top left. */
function Menu({ onClose }) {
  const { t, user, ready } = useApp()
  useEffect(() => {
    const close = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [onClose])
  return (
    <div className="menu-wrap" role="dialog" aria-modal="true" aria-label={t('home.menu')}>
      <nav className="side-menu">
        <Press to={ready ? '/me' : '/login'} onClick={onClose} className="menu-me">
          <span className="avatar-ring"><Avatar person={ready ? user : null} size={52} /></span>
          <span className="flex">
            <Txt kind="label" color="cream" lines={1}>{ready ? user.display_name : t('auth.signIn')}</Txt>
            {ready ? <Txt kind="small" color="accent" lines={1}>{user.designation ? user.designation.name : `@${user.username}`}</Txt> : null}
          </span>
        </Press>
        <div className="side-menu-list">
          {MENU.map(([icon, title, to]) => <MenuItem key={to} icon={icon} title={t(title)} to={to} onClick={onClose} />)}
        </div>
      </nav>
      <button type="button" className="menu-shade" aria-label={t('common.close')} onClick={onClose} />
    </div>
  )
}

export function HomePage() {
  const { t, ready, user, settings, language } = useApp()
  const memberOnly = useMemberOnly()
  // Kept in the address, so going back to Home shows the same feed.
  const [params, setParams] = useSearchParams()
  const [menu, setMenu] = useState(false)
  const chosen = params.get('feed')
  const feed = FEEDS.some(([id]) => id === chosen) && (chosen !== 'following' || ready) ? chosen : ready ? 'following' : 'latest'
  const tags = useGet('/posts/trending').data?.items ?? []
  const activeTag = feed === 'tags' ? params.get('tag') ?? tags[0]?.tag : null
  // Posts in the member's language come first (the client's notes of 7 Dec 2026).
  const result = usePaged('/posts', feed === 'tags' ? { feed: 'latest', tag: activeTag ?? '', language } : { feed, language })
  const offerPremium = Boolean(settings.subscriptions_enabled) && !(ready && user.subscription)
  const choose = (next) => (next === 'following' && !ready ? memberOnly(() => {}) : setParams({ feed: next }, { replace: true }))

  const renderItem = (post, index) => (
    <>
      <PostCard post={post} />
      {index === 0 && offerPremium && <PremiumCard />}
    </>
  )
  return (
    <>
      <PagedList result={result} gap={false} renderItem={renderItem}
        empty={feed === 'tags' && !tags.length ? t('feed.noTags') : t(feed === 'following' ? 'feed.emptyFollowing' : 'feed.empty')}
        header={
          <div className="home-header">
            <Hero onMenu={() => setMenu(true)} />
            <ClubStrip />
            <FeedTabs feed={feed} onChange={choose} />
            {feed === 'tags' && tags.length > 0 && (
              <div className="tag-strip">
                {tags.map((x) => <Pill key={x.tag} on={x.tag === activeTag} title={`#${x.tag}`} onClick={() => setParams({ feed: 'tags', tag: x.tag }, { replace: true })} />)}
              </div>
            )}
            <Composer />
          </div>
        } />
      {menu && <Menu onClose={() => setMenu(false)} />}
    </>
  )
}
