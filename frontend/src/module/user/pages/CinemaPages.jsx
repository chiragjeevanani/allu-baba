import { posterColors } from '@app/theme'
import { useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { youtubeId, youtubeThumb } from '@app/lib/video'
import { api } from '../api/client'
import PagedList from '../components/PagedList'
import PostCard from '../components/PostCard'
import { BrandIcon } from '../components/brand'
import { LinkButton } from '../components/shared'
import { Avatar, Art, Button, Choices, Field, Icon, MenuItem, Notice, Page, Poster, Press, Row, Section, Status, Ticket, Txt } from '../components/ui'
import { useApp } from '../context/appContext'
import { useAction, useDelayed, useFormat, useGet, useLanguages, useMemberOnly, usePaged } from '../hooks'

// Matches mobile/src/screens/CinemaScreens.js, so change both together.

const PATHS = { Ott: '/ott', News: '/news', Watch: '/watch', Jobs: '/jobs', Celebrities: '/stars' }

/** One coloured block in the Discover mosaic. Matches Block in the app. */
function Block({ name, icon, colour, tall, wide }) {
  const { t } = useApp()
  const [background, text] = posterColors[colour]
  return (
    <Press to={PATHS[name]} className={`block${tall ? ' block-tall' : ''}${wide ? ' block-wide' : ''}`} style={{ background, color: text }}>
      <Icon name={icon} size={30} />
      <span className="block-text">
        <Txt kind="heading" style={{ color: text }}>{t(`discover.${name}`)}</Txt>
        <Txt kind="small" style={{ color: text }}>{t(`discover.${name}Hint`)}</Txt>
      </span>
    </Press>
  )
}

export function DiscoverPage() {
  const { t, pick } = useApp()
  const movies = useGet('/movies?limit=12').data?.items ?? []
  return (
    <Page className="discover">
      <div className="padded-x">
        <Ticket tone="accent" to="/tickets" label={t('discover.Tickets')} stub={<Icon name="ticket" size={30} color="onAccent" />}>
          <Txt kind="title" color="onAccent">{t('discover.Tickets')}</Txt>
          <Txt color="onAccent">{t('discover.TicketsHint')}</Txt>
        </Ticket>
      </div>
      {movies.length > 0 && (
        <section className="rail-movies">
          <Row className="rail-head">
            <Txt kind="title" as="h2" className="flex">{t('discover.Movies')}</Txt>
            <Press to="/movies" className="see-all"><Txt kind="label" color="accent">{t('common.seeAll')}</Txt></Press>
          </Row>
          <div className="rail-items">
            {movies.map((movie) => (
              <Press key={movie.id} to={`/movies/${movie.id}`} className="rail-item">
                <Poster url={movie.poster_url} title={pick(movie, 'title')} seed={movie.id} width={124} />
                <Txt kind="label" lines={2}>{pick(movie, 'title')}</Txt>
                <Status value={movie.release_status} />
              </Press>
            ))}
          </div>
        </section>
      )}
      <div className="mosaic">
        <Block name="Ott" icon="tv" colour={2} wide />
        <Row className="mosaic-row">
          <Block name="News" icon="newspaper" colour={3} tall />
          <div className="mosaic-column">
            <Block name="Watch" icon="circle-play" colour={4} />
            <Block name="Jobs" icon="briefcase" colour={5} />
          </div>
        </Row>
        <Block name="Celebrities" icon="star" colour={1} wide />
      </div>
      <div className="padded-x">
        <Ticket tone="red" to="/fan-of-the-day" label={t('discover.FanOfTheDay')} stub={<span className="wiggle"><Icon name="trophy" size={30} color="onRed" /></span>}>
          <Txt kind="title" color="onRed">{t('discover.FanOfTheDay')}</Txt>
          <Txt color="onRed">{t('discover.FanOfTheDayHint')}</Txt>
        </Ticket>
      </div>
    </Page>
  )
}

function SearchHeader({ text, setText, placeholder, children }) {
  return (
    <div>
      <div className="search-box"><Field placeholder={placeholder} value={text} onChange={setText} maxLength={80} type="search" /></div>
      {children}
    </div>
  )
}

function MovieRow({ movie, children }) {
  const { pick } = useApp()
  const { date } = useFormat()
  return (
    <div className="tile">
      <Press to={`/movies/${movie.id}`} className="tile-main">
        <Poster url={movie.poster_url} title={pick(movie, 'title')} />
        <span className="flex">
          <Txt kind="heading">{pick(movie, 'title')}</Txt>
          <Status value={movie.release_status} />
          {movie.release_date && <Txt kind="small" color="muted">{date(movie.release_date)}</Txt>}
          {movie.locations?.length > 0 && <Txt kind="small" color="muted">{movie.locations.join(', ')}</Txt>}
        </span>
      </Press>
      {children}
    </div>
  )
}

/** Each booking site is a marigold ticket stub that opens the provider. */
const TicketLinks = ({ links }) => (
  <div className="links">
    {links.map((link) => (
      <Ticket key={link.id} tone="accent" href={link.url} label={link.provider}>
        <Txt kind="heading" color="onAccent">{link.provider}</Txt>
        {link.city ? <Txt kind="small" color="onAccent">{link.city}</Txt> : null}
      </Ticket>
    ))}
  </div>
)

export function TicketsPage() {
  const { t } = useApp()
  const [text, setText] = useState('')
  const [city, setCity] = useState('')
  const cities = useGet('/tickets/cities').data?.items ?? []
  return (
    <PagedList grid result={usePaged('/tickets', { q: useDelayed(text.trim()), city })} empty={t('tickets.empty')}
      header={
        <SearchHeader text={text} setText={setText} placeholder={t('movies.search')}>
          <Txt kind="small" color="muted" className="note">{t('tickets.note')}</Txt>
          {cities.length > 0 && <Choices scroll optional options={cities.map((c) => ({ id: c, name: c }))} value={city} onChange={setCity} />}
        </SearchHeader>
      }
      renderItem={(movie) => <MovieRow movie={movie}><TicketLinks links={movie.ticket_links} /></MovieRow>} />
  )
}

/** The film languages members can filter movies by. */
const MOVIE_LANGUAGES = ['te', 'hi', 'ta', 'ml', 'kn', 'en']

export function MoviesPage() {
  const { t } = useApp()
  const [text, setText] = useState('')
  const [status, setStatus] = useState('')
  const [movieLanguage, setMovieLanguage] = useState('')
  const statuses = ['in_cinemas', 'upcoming', 'announced', 'released', 'postponed']
  return (
    <PagedList grid result={usePaged('/movies', { q: useDelayed(text.trim()), status, language: movieLanguage })} empty={t('movies.empty')} renderItem={(movie) => <MovieRow movie={movie} />}
      header={
        <SearchHeader text={text} setText={setText} placeholder={t('movies.search')}>
          <Choices scroll optional options={MOVIE_LANGUAGES.map((id) => ({ id, name: t(`movies.lang.${id}`) }))} value={movieLanguage} onChange={setMovieLanguage} />
          <Choices scroll optional options={statuses.map((id) => ({ id, name: t(`status.${id}`) }))} value={status} onChange={setStatus} />
        </SearchHeader>
      } />
  )
}

function FollowButton({ type, item, refresh }) {
  const { t } = useApp()
  const memberOnly = useMemberOnly()
  const path = `/users/me/favourites/${type}/${item.id}`
  const follow = useAction(() => (item.following ? api.del(path) : api.put(path)), { refresh })
  return (
    <Button kind={item.following ? 'secondary' : 'primary'} title={t(item.following ? 'profile.unfollow' : 'profile.follow')} busy={follow.isPending}
      onClick={() => memberOnly(() => follow.mutate())} />
  )
}

/** Recent fan posts about a movie or star, which is where members share reviews. */
function Discussion({ params, createLink }) {
  const { t } = useApp()
  const posts = usePaged('/posts', { ...params, feed: 'latest' })
  return (
    <Section title={t('movies.discussion')}>
      {createLink && <Button kind="secondary" icon="square-pen" title={t('movies.writePost')} to={createLink} />}
      {posts.isSuccess && posts.items.length === 0 && <Txt color="muted">{t('movies.noPosts')}</Txt>}
      <div className="discussion">{posts.items.slice(0, 20).map((post) => <PostCard key={post.id} post={post} />)}</div>
    </Section>
  )
}

export function MoviePage() {
  const { t, pick } = useApp()
  const { date } = useFormat()
  const { id } = useParams()
  const result = useGet(`/movies/${id}`)
  const movie = result.data
  const other = movie && (pick(movie, 'title') === movie.title ? movie.title_te : movie.title)
  return (
    <Page result={result} className="split page-hero">
      {movie && (
        <>
          <div className="split-side">
            <Art url={movie.poster_url} title={pick(movie, 'title')} seed={movie.id} bare fade drift className="hero">
              <span className="hero-text">
                <Txt kind="display" as="h1">{pick(movie, 'title')}</Txt>
                {other ? <Txt kind="heading" color="accent">{other}</Txt> : null}
              </span>
            </Art>
            <Row className="wrap">
              <Status value={movie.release_status} />
              <Txt color="muted">{[date(movie.release_date), ...movie.genres.map((g) => pick(g, 'name'))].filter(Boolean).join(' · ')}</Txt>
            </Row>
            <FollowButton type="movie" item={movie} refresh={['/movies', '/profiles', '/posts']} />
            {movie.synopsis ? <Txt>{movie.synopsis}</Txt> : null}
            {movie.ticket_links.length > 0 && (
              <Section title={t('discover.Tickets')}>
                <Txt kind="small" color="muted">{t('tickets.note')}</Txt>
                <TicketLinks links={movie.ticket_links} />
              </Section>
            )}
            {movie.ott.length > 0 && (
              <Section title={t('discover.Ott')}>
                {movie.ott.map((item) => <MenuItem key={item.id} title={item.platform} detail={t(`status.${item.status}`)} to={`/ott/${item.id}`} />)}
              </Section>
            )}
            {movie.cast_members.length > 0 && (
              <Section title={t('movies.cast')}>
                {movie.cast_members.map((person) => <MenuItem key={person.id} title={pick(person, 'name')} detail={t(`profession.${person.profession}`)} to={`/stars/${person.id}`} />)}
              </Section>
            )}
          </div>
          <Discussion params={{ movie_id: id }} createLink={`/create?movie=${id}`} />
        </>
      )}
    </Page>
  )
}

export function CelebritiesPage() {
  const { t, pick } = useApp()
  const [text, setText] = useState('')
  const [profession, setProfession] = useState('')
  return (
    <PagedList grid result={usePaged('/celebrities', { q: useDelayed(text.trim()), profession })} gap={false} empty={t('celebrities.empty')}
      header={
        <SearchHeader text={text} setText={setText} placeholder={t('celebrities.search')}>
          <Choices scroll optional options={['actor', 'actress', 'director', 'other'].map((id) => ({ id, name: t(`profession.${id}`) }))} value={profession} onChange={setProfession} />
        </SearchHeader>
      }
      renderItem={(person) => <MenuItem icon="star" title={pick(person, 'name')} detail={t(`profession.${person.profession}`)} to={`/stars/${person.id}`} />} />
  )
}

export function CelebrityPage() {
  const { t, pick } = useApp()
  const { id } = useParams()
  const result = useGet(`/celebrities/${id}`)
  const person = result.data
  return (
    <Page result={result} className="split">
      {person && (
        <>
          <div className="split-side">
            <Row className="top gap-16">
              {person.photo_url && <Poster url={person.photo_url} title={pick(person, 'name')} width={112} />}
              <div className="flex">
                <Txt kind="title" as="h1">{pick(person, 'name')}</Txt>
                <Txt color="muted">{t(`profession.${person.profession}`)}</Txt>
                <Txt color="muted">{t('celebrities.followers', { n: person.followers })}</Txt>
              </div>
            </Row>
            <FollowButton type="celebrity" item={person} refresh={['/celebrities', '/profiles', '/posts']} />
            {person.bio ? <Txt>{person.bio}</Txt> : null}
            {person.movies.length > 0 && (
              <Section title={t('discover.Movies')}>
                {person.movies.map((movie) => <MenuItem key={movie.id} title={pick(movie, 'title')} to={`/movies/${movie.id}`} />)}
              </Section>
            )}
          </div>
          <Discussion params={{ celebrity_id: id }} />
        </>
      )}
    </Page>
  )
}

/** Never shows an unconfirmed date as if it were certain. */
function OttDate({ release }) {
  const { t } = useApp()
  const { date } = useFormat()
  if (!release.release_date || release.status === 'removed') return null
  return (
    <Txt kind="small" color={release.is_confirmed ? 'muted' : 'wait'}>
      {release.is_confirmed ? date(release.release_date) : t('ott.tentative', { date: date(release.release_date) })}
    </Txt>
  )
}

function OttRow({ release }) {
  const { t, pick } = useApp()
  return (
    <Press to={`/ott/${release.id}`} className="tile tile-main">
      <Poster url={release.poster_url} title={pick(release, 'title')} />
      <span className="flex">
        <Txt kind="heading">{pick(release, 'title')}</Txt>
        <Txt kind="small" color="muted">{release.platform} · {t(`ott.${release.content_type}`)}</Txt>
        <Status value={release.status} />
        <OttDate release={release} />
      </span>
    </Press>
  )
}

/** The OTT platforms the client listed, each opening its own app or site. */
function OttPlatforms({ platforms }) {
  const { t } = useApp()
  return (
    <div className="ott-grid">
      <Txt kind="heading" as="h2">{t('ott.platforms')}</Txt>
      <div className="ott-cells">
        {platforms.map((p) => (
          <Press key={p.id} href={p.homepage_url} className="ott-card">
            <Avatar person={{ display_name: p.name, avatar_url: p.logo_url }} size={44} />
            <span className="flex">
              <Txt kind="label" color="cream" lines={1}>{p.name}</Txt>
              {p.tagline ? <Txt className="ott-tagline" color="muted" lines={1}>{p.tagline}</Txt> : null}
            </span>
          </Press>
        ))}
      </div>
    </div>
  )
}

export function OttPage() {
  const { t } = useApp()
  const languages = useLanguages()
  const platforms = useGet('/ott-platforms').data?.items ?? []
  const [text, setText] = useState('')
  const [showFilters, setShowFilters] = useState(false)
  const [f, setF] = useState({ platform_id: '', language: '', content_type: '', status: '' })
  const set = (key) => (value) => setF((current) => ({ ...current, [key]: value }))
  const active = Object.values(f).filter(Boolean).length
  const statuses = ['upcoming', 'released', 'delayed', 'unconfirmed', 'removed']
  return (
    <PagedList grid result={usePaged('/ott-releases', { q: useDelayed(text.trim()), ...f })} empty={t('ott.empty')} renderItem={(release) => <OttRow release={release} />}
      header={
        <SearchHeader text={text} setText={setText} placeholder={t('ott.search')}>
          <OttPlatforms platforms={platforms} />
          <Choices scroll options={[{ id: '', name: t('ott.allLanguages') }, { id: 'te', name: t('ott.telugu') }, { id: 'hi', name: t('ott.hindi') }]}
            value={f.language} onChange={set('language')} />
          <Choices scroll optional options={platforms} value={f.platform_id} onChange={set('platform_id')} />
          <div className="search-box">
            <Button kind="secondary" title={active ? t('ott.filtersOn', { n: active }) : t('ott.filters')} aria-expanded={showFilters} onClick={() => setShowFilters(!showFilters)} />
            {showFilters && (
              <>
                <Choices optional label={t('ott.status')} options={statuses.map((id) => ({ id, name: t(`status.${id}`) }))} value={f.status} onChange={set('status')} />
                <Choices optional label={t('ott.type')} options={['movie', 'series'].map((id) => ({ id, name: t(`ott.${id}`) }))} value={f.content_type} onChange={set('content_type')} />
                <Choices optional label={t('profile.language')} options={languages} value={f.language} onChange={set('language')} />
              </>
            )}
          </div>
        </SearchHeader>
      } />
  )
}

export function OttReleasePage() {
  const { t, pick } = useApp()
  const { id } = useParams()
  const result = useGet(`/ott-releases/${id}`)
  const r = result.data
  return (
    <Page result={result}>
      {r && (
        <>
          <Row className="top gap-16">
            <Poster url={r.poster_url} title={pick(r, 'title')} width={112} />
            <div className="flex">
              <Txt kind="title" as="h1">{pick(r, 'title')}</Txt>
              <Txt color="muted">{[r.platform, t(`ott.${r.content_type}`), pick(r, 'genre')].filter(Boolean).join(' · ')}</Txt>
              <Status value={r.status} />
              <OttDate release={r} />
            </div>
          </Row>
          {r.status === 'unconfirmed' && <Notice>{t('ott.unconfirmed')}</Notice>}
          {r.status === 'removed' && <Notice>{t('ott.removed')}</Notice>}
          {r.region_note ? <Notice>{r.region_note}</Notice> : null}
          {r.synopsis ? <Txt>{r.synopsis}</Txt> : null}
          {r.link?.kind === 'title' && <LinkButton kind="primary" url={r.link.url} title={t('ott.openTitle', { platform: r.platform })} />}
          {r.link?.kind === 'homepage' && (
            <Section>
              <LinkButton url={r.link.url} title={t('ott.openHome', { platform: r.platform })} />
              <Txt kind="small" color="muted">{t('ott.homeHint')}</Txt>
            </Section>
          )}
          {r.movie_id && <Button kind="secondary" icon="message-circle" title={t('ott.discussion')} to={`/movies/${r.movie_id}`} />}
          {r.sources.length > 0 && (
            <Section title={t('ott.sources')}>
              {r.sources.map((url) => <LinkButton key={url} url={url} title={url.replace(/^https:\/\/(www\.)?/, '').split('/')[0]} />)}
            </Section>
          )}
          {r.related.length > 0 && <Section title={t('ott.related')}>{r.related.map((item) => <OttRow key={item.id} release={item} />)}</Section>}
        </>
      )}
    </Page>
  )
}

export function NewsPage() {
  const { t, pick } = useApp()
  const { ago } = useFormat()
  const [category, setCategory] = useState('')
  const categories = ['announcement', 'update', 'trailer', 'release_date', 'box_office', 'celebrity', 'industry', 'ott']
  return (
    <PagedList grid result={usePaged('/news', { category })} empty={t('news.empty')}
      header={<Choices scroll optional options={categories.map((id) => ({ id, name: t(`news.${id}`) }))} value={category} onChange={setCategory} />}
      renderItem={(item) => (
        <Press to={`/news/${item.id}`} className="tile">
          <Txt kind="heading">{pick(item, 'title')}</Txt>
          <Txt lines={3}>{pick(item, 'summary')}</Txt>
          <Txt kind="small" color="muted">{t('news.source', { name: item.publisher })} · {ago(item.published_at)}</Txt>
        </Press>
      )} />
  )
}

export function NewsItemPage() {
  const { t, pick } = useApp()
  const { date } = useFormat()
  const { id } = useParams()
  const result = useGet(`/news/${id}`)
  const item = result.data
  return (
    <Page result={result}>
      {item && (
        <>
          <Txt kind="title" as="h1">{pick(item, 'title')}</Txt>
          <Txt color="muted">{t('news.source', { name: item.publisher })} · {date(item.published_at)}</Txt>
          {item.corrected_at && <Notice>{t('news.corrected', { date: date(item.corrected_at) })}</Notice>}
          <Txt className="article">{pick(item, 'summary')}</Txt>
          {/* News written by the ALLU BABA team has no outside source. */}
          {item.source_url && <LinkButton kind="primary" url={item.source_url} title={t('news.read', { name: item.publisher })} />}
          <Button kind="secondary" title={t('news.correction')} to={`/help?type=correction&url=${encodeURIComponent(item.source_url ?? '')}`} />
        </>
      )}
    </Page>
  )
}

const LIVE = { tv: ['watch.tv', 'tv'], ott: ['watch.ott', 'clapperboard'], fm: ['watch.fm', 'radio'] }

/** YouTube shortcuts, then the free live TV, OTT and FM links the client supplies. Everything opens outside ALLU BABA. */
export function WatchPage() {
  const { t, pick, language } = useApp()
  const navigate = useNavigate()
  const shortcuts = useGet(`/youtube/shortcuts?language=${language}`)
  const videos = (useGet(`/youtube/videos?limit=10&language=${language === 'hi' ? 'hi' : 'te'}`).data?.items ?? []).filter((v) => youtubeId(v.url))
  const live = useGet('/live-links').data?.items ?? []
  return (
    <Page result={shortcuts}>
      <Txt color="muted">{t('watch.note')}</Txt>
      {shortcuts.data?.items.length > 0 && (
        <Section title={t('watch.youtube')}>
          <div className="shortcuts">
            {shortcuts.data.items.map((item, index) => {
              const [background, text] = posterColors[1 + (index % (posterColors.length - 1))]
              return (
                <Press key={item.id} href={item.url} className="shortcut" style={{ background, color: text }}>
                  <BrandIcon name="youtube" size={34} />
                  <Txt kind="heading" style={{ color: text }}>{pick(item, 'title')}</Txt>
                </Press>
              )
            })}
          </div>
        </Section>
      )}
      {videos.length > 0 && (
        <Section title={t('watch.videos')}>
          <div className="video-strip">
            {videos.map((video) => (
              <Press key={video.id} label={`${t('player.play')}: ${video.title}`} onClick={() => navigate(`/play/${youtubeId(video.url)}`, { state: { title: video.title } })} className="video-card">
                <span className="video-card-thumb"><img src={youtubeThumb(youtubeId(video.url))} alt="" loading="lazy" /><span className="video-play"><BrandIcon name="youtube" size={40} /></span></span>
                <Txt kind="small" color="cream" lines={2} className="bold">{video.title}</Txt>
              </Press>
            ))}
          </div>
        </Section>
      )}
      {Object.entries(LIVE).map(([kind, [title, icon]]) => {
        // Only channels with a working link, each with its own logo.
        const items = live.filter((item) => item.kind === kind && item.url)
        if (!items.length) return null
        return (
          <Section key={kind} title={t(title)}>
            <div className="live-list">
              {items.map((item) => (
                <Press key={item.id} href={item.url} className="watch">
                  {item.logo_url ? <Avatar person={{ display_name: item.name, avatar_url: item.logo_url }} size={40} /> : <span className="live-icon"><Icon name={icon} color="accent" /></span>}
                  <span className="flex">
                    <Txt kind="label">{item.name}</Txt>
                    {item.description ? <Txt kind="small" color="muted">{item.description}</Txt> : null}
                  </span>
                  <Icon name="external-link" size={18} color="muted" />
                </Press>
              ))}
            </div>
          </Section>
        )
      })}
      {!shortcuts.data?.items.length && !live.length && <Txt color="muted">{t('watch.empty')}</Txt>}
    </Page>
  )
}

/** Plays a YouTube video on the site, with YouTube's own player. Matches PlayerScreen in the app. */
export function PlayerPage() {
  const { t } = useApp()
  const { id } = useParams()
  const title = useLocation().state?.title
  return (
    <Page>
      <div className="player-frame">
        <iframe src={`https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`} title={title ?? 'YouTube'} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
      </div>
      {title ? <Txt kind="label" color="cream">{title}</Txt> : null}
      <Button kind="secondary" icon="external-link" title={t('player.openYouTube')} href={`https://www.youtube.com/watch?v=${id}`} />
    </Page>
  )
}
