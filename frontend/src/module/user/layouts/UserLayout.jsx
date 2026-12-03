import { useEffect } from 'react'
import { Navigate, NavLink, Outlet, ScrollRestoration, useLocation, useMatches, useNavigate } from 'react-router-dom'
import { query } from '../api/client'
import DialogHost from '../components/DialogHost'
import { FanOfTheDayBanner, LanguageChoice } from '../components/shared'
import { Avatar, Button, Icon, IconButton, Loading, Press, Problem, Row, Section, Txt } from '../components/ui'
import { useApp } from '../context/appContext'
import { useGet, useGoBack, useMemberOnly, usePaged } from '../hooks'
import { OnboardingPage } from '../pages/ProfileForm'
import { displayClass, shareProfile, video } from '../utils'

// Create is the big button in the middle. It opens the post editor.
const TABS = [['/', 'Home', 'house'], ['/clubs', 'Clubs', 'users-round'], [null, 'Create', 'plus'], ['/tickets', 'Tickets', 'ticket'], ['/discover', 'Discover', 'compass']]
const MENU = [
  ['/', 'tabs.Home', 'house'], ['/search', 'screen.search', 'search'], ['/clubs', 'tabs.Clubs', 'users-round'], ['/tickets', 'tabs.Tickets', 'ticket'], ['/discover', 'tabs.Discover', 'compass'],
  ['/alerts', 'tabs.Alerts', 'bell'], ['/me', 'me.title', 'user'],
  null,
  ['/live/tv', 'discover.LiveTv', 'tv'], ['/live/fm', 'discover.LiveRadio', 'radio'], ['/movie-news', 'discover.MovieNews', 'newspaper'], ['/ott', 'discover.Ott', 'tv-minimal-play'], ['/news', 'discover.News', 'newspaper'], ['/watch', 'discover.Watch', 'circle-play'],
  ['/jobs', 'discover.Jobs', 'briefcase'], ['/fan-of-the-day', 'discover.FanOfTheDay', 'trophy'], ['/movies', 'discover.Movies', 'clapperboard'], ['/stars', 'discover.Celebrities', 'star'],
]

const Badge = ({ count }) => (count > 0 ? <span className="badge">{count > 99 ? '99+' : count}</span> : null)

/** The app's top bar. On desktop it becomes the page heading. */
function AppBar({ title, isTab, isHome, isMe, plain }) {
  const { t, user, ready } = useApp()
  const goBack = useGoBack()
  const brand = title === 'ALLU BABA'
  return (
    <header className={`appbar${isTab || plain ? ' appbar-no-back' : ''}`}>
      {!isTab && !plain && <IconButton icon="arrow-left" size={24} color="cream" label={t('common.back')} onClick={goBack} />}
      {isMe && <span className="appbar-crown"><Icon name="crown" size={24} color="accent" /></span>}
      {title === t('me.about') && <span className="appbar-crown-end"><Icon name="crown" size={24} color="accent" /></span>}
      <span className={`appbar-title ${displayClass(title)}${brand ? ' appbar-brand' : ''}${!isTab && !plain ? ' appbar-small' : ''}`}>
        {isHome ? <><span className="mobile-only">{title}</span><span className="desktop-only">{t('tabs.Home')}</span></> : title}
      </span>
      {isMe && ready && (
        <Row className="appbar-actions">
          <IconButton icon="share-2" color="cream" label={t('me.share')} onClick={() => shareProfile(t, user)} />
          <IconButton icon="settings" color="cream" label={t('me.about')} to="/me/about" />
        </Row>
      )}
      {isHome && (
        <Row className="appbar-actions mobile-only">
          <IconButton icon="search" color="cream" label={t('screen.search')} to="/search" />
          <IconButton icon="plus" filled size={26} label={t('screen.createPost')} to="/create" />
        </Row>
      )}
    </header>
  )
}

function TabBar({ unread }) {
  const { t, user, ready } = useApp()
  const navigate = useNavigate()
  const memberOnly = useMemberOnly()
  return (
    <nav className="tabbar" aria-label={t('web.menu')}>
      {TABS.map(([to, name, icon]) => (to === null ? (
        <Press key={name} onClick={() => memberOnly(() => navigate('/create'))} className="tab tab-create">
          <span className="create-ring"><Icon name="plus" size={32} color="accent" /></span>
          <span className="tab-label">{t(`tabs.${name}`)}</span>
        </Press>
      ) : (
        <NavLink key={to} to={to} end className="tab" aria-label={name === 'Me' && unread ? `${t('tabs.Me')}, ${unread}` : undefined}>
          <span className="tab-box">
            <span className="tab-icon">
              {name === 'Me' && ready ? <span className="tab-me"><Avatar person={user} size={28} /></span> : <Icon name={icon} size={24} />}
              {name === 'Me' && unread > 0 && <span className="tab-dot" />}
            </span>
            <span className="tab-label">{t(`tabs.${name}`)}</span>
            <span className="tab-underline" />
          </span>
        </NavLink>
      )))}
    </nav>
  )
}

/** Desktop only. */
function Sidebar({ unread }) {
  const { t, ready, user } = useApp()
  return (
    <aside className="sidebar">
      <Press to="/" className="sidebar-brand display">ALLU BABA</Press>
      <Button kind="gold" icon="plus" title={t('screen.createPost')} to="/create" />
      <nav aria-label={t('web.menu')}>
        {MENU.map((item) => {
          if (!item) return <hr key="line" />
          const [to, label, icon] = item
          return (
            <NavLink key={to} to={to} end={to === '/'} className="sidebar-link">
              <Icon name={icon} size={21} /><span className="sidebar-text">{t(label)}</span>
              {to === '/alerts' && <Badge count={unread} />}
            </NavLink>
          )
        })}
      </nav>
      {ready ? (
        <Press to="/me" className="sidebar-account">
          <Avatar person={user} size={38} />
          <span className="flex"><Txt kind="label" lines={1}>{user.display_name}</Txt><Txt kind="small" lines={1}>@{user.username}</Txt></span>
        </Press>
      ) : <Button kind="secondary" title={t('auth.signIn')} to="/login" />}
    </aside>
  )
}

/** Very wide screens only. */
function Rail() {
  const { t, ready } = useApp()
  const trending = useGet('/posts/trending').data?.items ?? []
  return (
    <aside className="rail">
      <FanOfTheDayBanner />
      <div className="rail-panel">
        <Section title={t('web.trending')}>
          {trending.length === 0 && <Txt color="muted">{t('web.noTrending')}</Txt>}
          {trending.map((x) => <Press key={x.tag} to={`/search${query({ tag: x.tag })}`} className="rail-tag"><Txt color="accent">#{x.tag}</Txt></Press>)}
        </Section>
      </div>
      {!ready && <LanguageChoice />}
      <div className="rail-links">
        {[['/legal/terms', 'legal.terms'], ['/legal/privacy', 'legal.privacy'], ['/help', 'grievance.title']].map(([to, label]) => (
          <Press key={to} to={to}><Txt kind="small" color="muted">{t(label)}</Txt></Press>
        ))}
      </div>
    </aside>
  )
}

export default function UserLayout() {
  const { t, status, user, ready, retry } = useApp()
  const { pathname, search } = useLocation()
  const match = useMatches().at(-1)
  const handle = match?.handle ?? {}
  // Shares its data with the Alerts page, so this doesn't send extra requests.
  const alerts = usePaged('/notifications', {}, { enabled: ready, refetchInterval: 120_000 })
  const unread = (ready && alerts.data?.pages[0]?.unread) || 0

  useEffect(() => { video.play(null) }, [pathname]) // stops a video when leaving its page

  if (status === 'loading') return <div className="full"><Loading /></div>
  if (status === 'error') return <div className="full"><Problem error={{ status: 0 }} onRetry={retry} /></div>

  const onboarding = status === 'signed_in' && !user.onboarded_at && !pathname.startsWith('/legal/')
  const { tab, member, layout = 'form' } = onboarding ? {} : handle
  if (member && !ready && !onboarding) return <Navigate to={`/login${query({ next: pathname + search })}`} replace />
  const key = onboarding ? 'ALLU BABA' : typeof handle.title === 'function' ? handle.title(match.params) : handle.title
  const title = key === 'ALLU BABA' ? key : t(key ?? 'web.notFound')
  const rail = layout === 'feed' && !onboarding

  return (
    <div className={`shell${onboarding ? ' shell-plain' : ''}${rail ? ' shell-rail' : ''}`}>
      <title>{title === 'ALLU BABA' ? title : `${title} · ALLU BABA`}</title>
      <a className="skip" href="#content">{t('web.skip')}</a>
      {!onboarding && <Sidebar unread={unread} />}
      <div className={`column layout-${layout}`}>
        {/* Home and signing up draw their own headers. */}
        {!onboarding && pathname !== '/' && <AppBar title={title} isTab={tab} isMe={pathname === '/me'} plain={false} />}
        <main id="content" tabIndex={-1} className="main">{onboarding ? <OnboardingPage /> : <Outlet />}</main>
        {tab && <TabBar unread={unread} />}
      </div>
      {rail && <Rail />}
      <DialogHost />
      <ScrollRestoration />
    </div>
  )
}
