import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { api, query } from '../api/client'
import { GoldCard, Logo, Pill, Script } from '../components/brand'
import BannerSlider from '../components/BannerSlider'
import PagedList from '../components/PagedList'
import PostCard from '../components/PostCard'
import { Art, Avatar, Button, Empty, Icon, Loading, MenuItem, Page, Press, Problem, TextTabs, Txt } from '../components/ui'
import { useApp } from '../context/appContext'
import { useAction, useDelayed, useGet, useMemberOnly, usePaged, usePlanOnly } from '../hooks'
import { compact } from '../utils'
import { NewsPage } from './CinemaPages'

// Discover, Book Tickets and Clubs from the client's Excel sheet (3 Dec 2026).
// Matches mobile/src/screens/ExploreScreens.js, so change both together.

function Tile({ tone, icon, title, hint, live, to }) {
  const { t } = useApp()
  return (
    <Press to={to} label={title} className={`tile tile-${tone}`}>
      <span className="tile-icon"><Icon name={icon} size={34} color="cream" /></span>
      <span className="flex">
        {live && <span className="tile-live">{t('discover.live')}</span>}
        <Txt className="tile-title" lines={2}>{title}</Txt>
        <Txt className="tile-hint" lines={1}>{hint}</Txt>
      </span>
      <span className="tile-arrow"><Icon name="chevron-right" size={16} /></span>
    </Press>
  )
}

export function DiscoverPage() {
  const { t } = useApp()
  const tiles = [
    ['tv', 'tv', 'LiveTv', '/live/tv', true], ['radio', 'radio', 'LiveRadio', '/live/fm', true], ['news', 'newspaper', 'LiveNews', '/live/news'],
    ['movienews', 'file-text', 'MovieNews', '/movie-news'], ['videos', 'clapperboard', 'MovieVideos', '/watch'], ['movies', 'film', 'Movies', '/movies'],
    ['ott', 'tv-minimal-play', 'OttPlatforms', '/ott'], ['jobs', 'briefcase-business', 'Jobs', '/jobs'],
    ['membership', 'crown', 'Membership', '/membership'], ['referral', 'gift', 'Referral', '/points'],
  ]
  return (
    <Page className="page-flush">
      <div className="discover-hero">
        <span className="discover-logo"><Logo size={26} /></span>
        <div className="discover-hero-text">
          <Txt className="discover-title" color="cream">{t('discover.hero')}</Txt>
          <Script size={22}>{t('discover.heroWith')}</Script>
          <span className="discover-tag"><Txt kind="small" color="onAccent" className="bold">{t('discover.heroTag')}</Txt></span>
        </div>
      </div>
      <div className="tiles">
        {tiles.map(([tone, icon, key, to, live]) => (
          <Tile key={key} tone={tone} icon={icon} live={live} to={to} title={t(`discover.${key}`)} hint={t(`discover.${key}Hint`)} />
        ))}
      </div>
      <div className="discover-more">
        <Txt kind="heading" as="h2" className="padded-x">{t('discover.more')}</Txt>
        <MenuItem icon="trophy" title={t('discover.FanOfTheDay')} detail={t('discover.FanOfTheDayHint')} to="/fan-of-the-day" />
        <MenuItem icon="star" title={t('discover.Celebrities')} detail={t('discover.CelebritiesHint')} to="/stars" />
        <MenuItem icon="newspaper" title={t('discover.News')} detail={t('discover.NewsHint')} to="/news" />
      </div>
    </Page>
  )
}

const Logomark = ({ item, size = 46 }) => <Avatar person={{ display_name: item.name, avatar_url: item.logo_url }} size={size} />

/** Telugu groups first, as in the client's sheet (Hindi first for members reading in Hindi). Channels without a group go last. */
const orderGroups = (items, language) => {
  const rank = (g) => (!g ? 3 : /hindi/i.test(g) ? (language === 'hi' ? 0 : 2) : /telugu/i.test(g) ? (language === 'hi' ? 1 : 0) : 1)
  return [...new Set(items.map((x) => x.group || ''))].sort((a, b) => rank(a) - rank(b))
}

/** Live TV, Live News and Live Radio: channels in groups. Channels without a link yet are shown greyed out. */
export function LivePage() {
  const { t, language } = useApp()
  const { kind } = useParams()
  const result = useGet(`/live-links?kind=${kind}`)
  const items = result.data?.items ?? []
  const groups = orderGroups(items, language)
  return (
    <Page result={result}>
      <Txt kind="small" color="muted">{t('live.note')}</Txt>
      {items.length === 0 && <Empty text={t('live.empty')} />}
      {groups.map((group) => (
        <section key={group} className="live-group">
          {group ? <Txt kind="heading" as="h2">{group}</Txt> : null}
          {/* The client's notes: channels in a sideways row for each group. */}
          <div className="live-strip">
            {items.filter((x) => (x.group || '') === group).map((item) => (
              <Press key={item.id} href={item.url ?? undefined} disabled={!item.url} label={item.url ? item.name : `${item.name}, ${t('live.noLink')}`}
                className={`live-tile${item.url ? '' : ' live-off'}`}>
                <Logomark item={item} size={54} />
                <Txt className="live-name" color="cream" lines={2}>{item.name}</Txt>
                {item.url
                  ? <span className="live-badge"><span className="live-dot" />{t('discover.live')}</span>
                  : <Txt className="live-soon" color="muted" lines={1}>{t('live.soon')}</Txt>}
              </Press>
            ))}
          </div>
        </section>
      ))}
    </Page>
  )
}

/** Film news: the film news websites the client chose, and the team's news. */
export function MovieNewsPage() {
  const { t, language } = useApp()
  const [tab, setTab] = useState('websites')
  const sites = useGet('/live-links?kind=website')
  const items = sites.data?.items ?? []
  const tabs = <TextTabs options={['websites', 'articles'].map((id) => ({ id, name: t(`movienews.${id}`) }))} value={tab} onChange={setTab} />
  if (tab === 'articles') return <>{tabs}<NewsPage /></>
  const groups = orderGroups(items, language)
  return (
    <>
      {tabs}
      <Page result={sites}>
        {groups.map((group) => (
          <section key={group} className="live-group">
            {group ? <Txt kind="heading" as="h2">{group}</Txt> : null}
            {items.filter((x) => (x.group || '') === group).map((site, i) => (
              <GoldCard key={site.id} className="site">
                <Txt className="site-number" color="accent">{i + 1}</Txt>
                <Logomark item={site} size={40} />
                <Txt kind="label" color="cream" className="flex" lines={1}>{site.name}</Txt>
                <Pill title={t('movienews.visit')} href={site.url} />
              </GoldCard>
            ))}
          </section>
        ))}
      </Page>
    </>
  )
}

// The client wants a poster tap to go straight to booking: the link for the chosen city first, BookMyShow before
// other sites, and the movie page only when there is no link at all.
const bookingLink = (movie, city) => {
  const score = (l) => (city && l.city === city ? 2 : l.city ? -1 : 0) + (/bookmyshow/i.test(l.provider) ? 1 : 0)
  return [...(movie.ticket_links ?? [])].sort((a, b) => score(b) - score(a))[0]?.url
}

/** Book Tickets: popular movies, then the booking apps for your city. Booking happens on their own sites. */
export function BookTicketsPage() {
  const { t, pick, user, ready } = useApp()
  const [city, setCity] = useState(ready && user.city ? user.city : '')
  const cities = useGet('/tickets/cities').data?.items ?? []
  const movies = useGet(`/tickets${query({ limit: 20, city: city || undefined })}`)
  const providers = useGet(`/tickets/providers${query({ city: city || undefined })}`).data?.items ?? []
  const allCities = [...new Set([...(user?.city ? [user.city] : []), ...cities])]
  return (
    <Page className="page-flush">
      {/* The client's notes: smaller, like Home, with the pictures from the admin panel and no search box. */}
      <div className="ticket-head">
        <Txt className="ticket-title" color="cream" as="h1">{t('tickets.title')}</Txt>
        <Txt kind="small" color="muted">{t('tickets.subtitle')}</Txt>
      </div>
      <BannerSlider placement="tickets" className="banner-slider-inset" />
      {allCities.length > 0 && (
        <div className="city-row">
          <Pill on={!city} title={t('tickets.allCities')} onClick={() => setCity('')} />
          {allCities.map((c) => <Pill key={c} on={c === city} icon="map-pin" title={c} onClick={() => setCity(c)} />)}
        </div>
      )}
      <div className="section-head">
        <Txt kind="heading" as="h2" className="flex">{t('tickets.popular')}</Txt>
        <Press to="/movies" className="view-all"><Txt kind="small" color="accent" className="bold">{t('home.viewAll')}</Txt><Icon name="arrow-right" size={16} color="accent" /></Press>
      </div>
      {movies.isPending ? <Loading /> : (
        <div className="poster-row">
          {(movies.data?.items ?? []).map((movie) => (
            <Press key={movie.id} {...(bookingLink(movie, city) ? { href: bookingLink(movie, city) } : { to: `/movies/${movie.id}` })} className="poster-card"><Art url={movie.poster_url} title={pick(movie, 'title')} seed={movie.id} className="poster-art" /></Press>
          ))}
          {movies.data?.items?.length === 0 && <Txt color="muted">{t('tickets.empty')}</Txt>}
        </div>
      )}
      <div className="section-head"><Txt kind="heading" as="h2">{t('tickets.sites')}</Txt></div>
      <div className="providers">
        {providers.map((p) => (
          <Press key={p.id} href={p.url ?? undefined} disabled={!p.url} className="provider">
            <span className="provider-logo">{p.logo_url ? <img src={p.logo_url} alt="" /> : <Txt className="provider-initial" color="onAccent">{p.name.charAt(0)}</Txt>}</span>
            <span className="flex"><Txt kind="label" color="cream">{p.name}</Txt><Txt kind="small" color="muted" lines={2}>{p.description}</Txt></span>
            <Icon name="external-link" size={18} color="accent" />
          </Press>
        ))}
      </div>
      <Txt kind="small" color="muted" className="padded">{t('tickets.note')}</Txt>
    </Page>
  )
}

/** The Clubs tab: search, then the categories such as Hero and Movie Lovers. */
export function ClubCategoriesPage() {
  const { t, pick } = useApp()
  const navigate = useNavigate()
  const planOnly = usePlanOnly('club_creation_requires_subscription')
  const [text, setText] = useState('')
  const q = useDelayed(text.trim())
  const categories = useGet('/club-categories')
  const found = usePaged('/fan-clubs', { q }, { enabled: q.length >= 2 })
  const header = (
    <div className="clubs-header">
      <div className="clubs-brand">
        <Logo size={30} tagline="Fans • Connect • Celebrate" />
        <span className="flex"><Txt kind="title" color="cream" as="h1">{t('clubs.title')}</Txt><Txt kind="small" color="muted">{t('clubs.subtitle')}</Txt></span>
      </div>
      <label className="pill-search pill-search-flush">
        <Icon name="search" size={20} color="muted" />
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={t('clubs.search')} aria-label={t('clubs.search')} />
      </label>
      <div className="club-actions">
        <Pill icon="users-round" title={t('club.mine')} to="/clubs/mine" />
        <Pill icon="plus" title={t('club.create')} onClick={() => planOnly(() => navigate('/clubs/new'))} />
      </div>
      {q.length < 2 && <BannerSlider placement="clubs" className="banner-slider-clubs" />}
    </div>
  )
  if (q.length >= 2) {
    return (
      <PagedList result={found} header={header} empty={t('club.empty')} renderItem={(club) => (
        <Press to={`/clubs/${club.id}`} className="group-row">
          <Art url={club.photo_url} title={club.name} seed={club.id} bare className="group-art" />
          <span className="flex"><Txt kind="label" color="cream">{club.name}</Txt><Txt kind="small" color="muted">{t(club.member_count === 1 ? 'clubs.member' : 'clubs.members', { n: compact(club.member_count) })}</Txt></span>
          <Icon name="chevron-right" size={18} color="muted" />
        </Press>
      )} />
    )
  }
  return (
    <Page result={categories} className="page-flush">
      {header}
      <div className="categories">
        {(categories.data?.items ?? []).map((c) => (
          <Press key={c.id} to={`/club-categories/${c.id}`} className="category">
            <Art url={c.banner_url} title={pick(c, 'name')} seed={c.key ?? c.id} bare className="category-art" />
            <Txt className="category-name" color="cream" lines={1}>{pick(c, 'name')}</Txt>
            <Txt className="category-members" color="muted" lines={1}>{t(c.member_count === 1 ? 'clubs.member' : 'clubs.members', { n: compact(c.member_count) })}</Txt>
          </Press>
        ))}
      </div>
    </Page>
  )
}

/** A category page: banner, stats, its own club, then Top stars, Popular Groups or Recent posts. */
export function ClubCategoryPage() {
  const { t, pick, ready } = useApp()
  const memberOnly = useMemberOnly()
  const planOnly = usePlanOnly('club_creation_requires_subscription')
  const navigate = useNavigate()
  const { id } = useParams()
  const [tab, setTab] = useState('top')
  const result = useGet(`/club-categories/${id}`)
  const posts = usePaged(`/club-categories/${id}/posts`, {}, { enabled: tab === 'recent' })
  const join = useAction((clubId) => api.put(`/fan-clubs/${clubId}/membership`), { refresh: [`/club-categories/${id}`, '/fan-clubs'] })
  if (result.isPending) return <Loading />
  if (result.error) return <Problem error={result.error} onRetry={result.refetch} />
  const c = result.data
  const joined = ready && c.club?.membership?.status === 'active'
  const header = (
    <div>
      <div className="cat-hero" style={c.banner_url ? { backgroundImage: `url(${c.banner_url})` } : undefined}>
        <Script size={30}>{t('clubs.categoryClub', { name: pick(c, 'name') })}</Script>
        {c.tagline ? <Txt kind="small" color="cream" className="bold">{c.tagline}</Txt> : null}
      </div>
      <div className="cat-body">
        <GoldCard className="cat-stats">
          {[['users-round', compact(c.member_count), 'clubs.membersLabel'], ['square-pen', compact(c.post_count), 'clubs.posts'], ['circle', compact(c.online_count), 'clubs.online']].map(([icon, value, label], i) => (
            <div key={label} className="stat">
              <Icon name={icon} size={20} color={i === 2 ? 'good' : 'accent'} />
              <Txt className="stat-value" color="cream">{value}</Txt>
              <Txt kind="small" color="muted">{t(label)}</Txt>
            </div>
          ))}
        </GoldCard>
        {c.club && (
          joined
            ? <Button icon="check" title={t('clubs.joined')} to={`/clubs/${c.club.id}`} />
            : <Button icon="users-round" title={t('clubs.join')} busy={join.isPending} onClick={() => memberOnly(() => join.mutate(c.club.id))} />
        )}
        <Pill icon="plus" title={t('clubs.startGroup')} onClick={() => planOnly(() => navigate(`/clubs/new?category=${c.id}`))} className="start-group" />
        <TextTabs options={['top', 'groups', 'recent'].map((x) => ({ id: x, name: t(`clubs.${x}`) }))} value={tab} onChange={setTab} />
      </div>
    </div>
  )
  if (tab === 'recent') return <PagedList result={posts} gap={false} header={header} renderItem={(post) => <PostCard post={post} />} empty={t('club.noPosts')} />
  const list = tab === 'top' ? c.top : c.groups
  return (
    <Page className="page-flush">
      {header}
      {list.length === 0 && <Empty text={t(tab === 'top' ? 'clubs.noTop' : 'clubs.noGroups')} />}
      {tab === 'top' ? (
        <div className="star-grid">
          {list.map((club) => (
            <Press key={club.id} to={`/clubs/${club.id}`} className="star-tile">
              <Art url={club.photo_url} title={pick(club.star, 'name')} seed={club.id} bare className="star-art" />
              <Txt className="star-name" color="cream" lines={1}>{pick(club.star, 'name')}</Txt>
              <Txt className="star-members" color="muted">{t(club.member_count === 1 ? 'clubs.member' : 'clubs.members', { n: compact(club.member_count) })}</Txt>
            </Press>
          ))}
        </div>
      ) : (
        <div>
          {list.map((club) => (
            <Press key={club.id} to={`/clubs/${club.id}`} className="group-row">
              <Art url={club.photo_url} title={club.name} seed={club.id} bare className="group-art" />
              <span className="flex"><Txt kind="label" color="cream">{club.name}</Txt><Txt kind="small" color="muted">{t(club.member_count === 1 ? 'clubs.member' : 'clubs.members', { n: compact(club.member_count) })}</Txt></span>
              <Icon name="chevron-right" size={18} color="muted" />
            </Press>
          ))}
        </div>
      )}
    </Page>
  )
}
