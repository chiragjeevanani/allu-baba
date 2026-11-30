import { useEffect } from 'react'
import { Navigate, NavLink, Outlet, ScrollRestoration, useLocation, useMatches } from 'react-router-dom'
import { query } from '../api/client'
import DialogHost from '../components/DialogHost'
import { FanOfTheDayBanner, LanguageChoice } from '../components/shared'
import { Avatar, Button, Icon, IconButton, Loading, Press, Problem, Row, Section, Txt } from '../components/ui'
import { useApp } from '../context/appContext'
import { useGet, useGoBack, usePaged } from '../hooks'
import { OnboardingPage } from '../pages/AuthPages'
import { displayClass, video } from '../utils'

const TABS = [['/', 'Home', 'house'], ['/clubs', 'Clubs', 'users-round'], ['/discover', 'Discover', 'compass'], ['/alerts', 'Alerts', 'bell'], ['/me', 'Me', 'user']]
const MENU = [
  ['/', 'tabs.Home', 'house'], ['/search', 'screen.search', 'search'], ['/clubs', 'tabs.Clubs', 'users-round'], ['/alerts', 'tabs.Alerts', 'bell'], ['/me', 'tabs.Me', 'user'],
  null,
  ['/tickets', 'discover.Tickets', 'ticket'], ['/ott', 'discover.Ott', 'tv'], ['/news', 'discover.News', 'newspaper'], ['/watch', 'discover.Watch', 'circle-play'],
  ['/jobs', 'discover.Jobs', 'briefcase'], ['/fan-of-the-day', 'discover.FanOfTheDay', 'trophy'], ['/movies', 'discover.Movies', 'clapperboard'], ['/stars', 'discover.Celebrities', 'star'],
]

const Badge = ({ count }) => (count > 0 ? <span className="badge">{count > 99 ? '99+' : count}</span> : null)

/** The app's top bar. On desktop it becomes the page heading. */
function AppBar({ title, isTab, isHome, plain }) {
  const { t } = useApp()
  const goBack = useGoBack()
  const brand = title === 'ALLU BABA'
  return (
    <header className={`appbar${isTab || plain ? ' appbar-no-back' : ''}`}>
      {!isTab && !plain && <IconButton icon="arrow-left" size={24} color="cream" label={t('common.back')} onClick={goBack} />}
      <span className={`appbar-title ${displayClass(title)}${brand ? ' appbar-brand' : ''}${!isTab && !plain ? ' appbar-small' : ''}`}>
        {isHome ? <><span className="mobile-only">{title}</span><span className="desktop-only">{t('tabs.Home')}</span></> : title}
      </span>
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
  const { t } = useApp()
  return (
    <nav className="tabbar" aria-label={t('web.menu')}>
      {TABS.map(([to, name, icon]) => (
        <NavLink key={to} to={to} end className="tab">
          <span className="pill"><Icon name={icon} size={22} /></span>
          <span className="tab-label">{t(`tabs.${name}`)}</span>
          {name === 'Alerts' && <Badge count={unread} />}
        </NavLink>
      ))}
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
        <AppBar title={title} isTab={tab} isHome={pathname === '/' && !onboarding} plain={onboarding} />
        <main id="content" tabIndex={-1} className="main">{onboarding ? <OnboardingPage /> : <Outlet />}</main>
        {tab && <TabBar unread={unread} />}
      </div>
      {rail && <Rail />}
      <DialogHost />
      <ScrollRestoration />
    </div>
  )
}
