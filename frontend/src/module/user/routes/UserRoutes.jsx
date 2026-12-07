import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { Button, Empty } from '../components/ui'
import { useApp } from '../context/appContext'
import UserLayout from '../layouts/UserLayout'
import * as Account from '../pages/AccountPages'
import { LoginPage } from '../pages/AuthPages'
import * as Cinema from '../pages/CinemaPages'
import * as Clubs from '../pages/ClubPages'
import * as Fotd from '../pages/FanOfTheDayPages'
import * as Feed from '../pages/FeedPages'
import * as Jobs from '../pages/JobPages'
import { HomePage } from '../pages/HomePage'
import * as Profiles from '../pages/ProfilePages'
import { EditProfilePage } from '../pages/ProfileForm'
import * as Me from '../pages/MyProfile'
import * as Explore from '../pages/ExplorePages'

function NotFound() {
  const { t } = useApp()
  return <Empty text={t('web.notFound')}><Button title={t('web.home')} to="/" /></Empty>
}

/*
 * path, page, title key, options:
 *   tab: one of the app's five tabs, with the tab bar and no back arrow
 *   member: guests must sign in first. The API checks this too.
 *   layout: the desktop width: form (default), feed, grid or split. Phones always look like the app.
 */
const feed = { layout: 'feed' }
const grid = { layout: 'grid' }
const split = { layout: 'split' }
const member = { member: true }
const ROUTES = [
  ['/', <HomePage />, 'ALLU BABA', { tab: true, ...feed }],
  ['/clubs', <Explore.ClubCategoriesPage />, 'clubs.title', { tab: true, ...grid }],
  ['/clubs/mine', <Clubs.ClubsPage />, 'club.mine', grid],
  ['/club-categories/:id', <Explore.ClubCategoryPage />, 'screen.club', feed],
  ['/discover', <Explore.DiscoverPage />, 'tabs.Discover', { tab: true, ...grid }],
  ['/live/:kind', <Explore.LivePage />, ({ kind }) => ({ tv: 'discover.LiveTv', news: 'discover.LiveNews', fm: 'discover.LiveRadio' })[kind] ?? 'discover.LiveTv'],
  ['/movie-news', <Explore.MovieNewsPage />, 'discover.MovieNews'],
  ['/alerts', <Account.NotificationsPage />, 'tabs.Alerts', feed],
  ['/me', <Profiles.MePage />, 'me.title', feed],
  ['/me/about', <Me.AboutMePage />, 'me.about', member],
  ['/me/posts', <Me.MyPostsPage />, 'about.posts', { ...member, ...feed }],
  ['/me/videos', <Me.MyVideosPage />, 'about.videos', { ...member, ...feed }],
  ['/me/achievements', <Me.AchievementsPage />, 'about.achievements', member],
  ['/login', <LoginPage />, 'ALLU BABA'],

  ['/posts/:id', <Feed.PostPage />, 'screen.post', feed],
  ['/create', <Feed.CreatePostPage />, 'create.title', member],
  ['/search', <Feed.SearchPage />, 'screen.search', feed],
  ['/saved', <Feed.SavedPage />, 'post.saved', { ...member, ...feed }],
  ['/report/:type/:id', <Feed.ReportPage />, 'report.title', member],

  ['/u/:id', <Profiles.ProfilePage />, 'screen.profile', feed],
  ['/u/:id/followers', <Profiles.PeoplePage key="followers" kind="followers" />, 'screen.people', feed],
  ['/u/:id/following', <Profiles.PeoplePage key="following" kind="following" />, 'screen.people', feed],
  ['/me/edit', <EditProfilePage />, 'profile.edit', member],
  ['/me/requests', <Profiles.FollowRequestsPage />, 'profile.requests', { ...member, ...feed }],
  ['/me/blocked', <Profiles.BlockedPage />, 'people.blocked', { ...member, ...feed }],

  ['/clubs/new', <Clubs.CreateClubPage />, 'club.create', member],
  ['/clubs/:id', <Clubs.ClubPage />, 'screen.club', feed],
  ['/clubs/:id/members', <Clubs.ClubMembersPage />, 'club.memberList', { ...member, ...feed }],
  ['/clubs/:id/hidden', <Clubs.HiddenPostsPage />, 'club.hiddenPosts', { ...member, ...feed }],
  ['/clubs/:id/admin-request', <Clubs.ClubAdminRequestPage />, 'club.becomeAdmin', member],
  ['/clubs/:id/posts/:postId/hide', <Clubs.HidePostPage />, 'club.hidePost', member],

  ['/tickets', <Explore.BookTicketsPage />, 'tabs.Tickets', { tab: true, ...grid }],
  ['/movies', <Cinema.MoviesPage />, 'discover.Movies', grid],
  ['/movies/:id', <Cinema.MoviePage />, 'screen.movie', split],
  ['/stars', <Cinema.CelebritiesPage />, 'discover.Celebrities', grid],
  ['/stars/:id', <Cinema.CelebrityPage />, 'screen.celebrity', split],
  ['/ott', <Cinema.OttPage />, 'discover.Ott', grid],
  ['/ott/:id', <Cinema.OttReleasePage />, 'discover.Ott'],
  ['/news', <Cinema.NewsPage />, 'discover.News', grid],
  ['/news/:id', <Cinema.NewsItemPage />, 'discover.News'],
  ['/watch', <Cinema.WatchPage />, 'discover.Watch', grid],
  ['/play/:id', <Cinema.PlayerPage />, 'player.title'],

  ['/jobs', <Jobs.JobsPage />, 'discover.Jobs', grid],
  ['/jobs/new', <Jobs.NewJobPage />, 'jobs.submit', member],
  ['/jobs/mine', <Jobs.MyJobsPage />, 'jobs.mine', { ...member, ...feed }],
  ['/jobs/applied', <Jobs.AppliedJobsPage />, 'about.applied', { ...member, ...feed }],
  ['/jobs/:id', <Jobs.JobPage />, 'screen.job'],
  ['/jobs/:id/edit', <Jobs.EditJobPage />, 'jobs.submit', member],

  ['/fan-of-the-day', <Fotd.FanOfTheDayPage />, 'discover.FanOfTheDay'],
  ['/fan-of-the-day/bookings', <Fotd.BookingsPage />, 'fotd.mine', { ...member, ...feed }],
  ['/fan-of-the-day/:id', <Fotd.BookSlotPage />, 'fotd.book', member],

  ['/payments', <Account.PaymentsPage />, 'payments.title', { ...member, ...feed }],
  ['/payments/:id', <Account.PaymentPage />, 'screen.payment', member],
  ['/membership', <Account.MembershipPage />, 'membership.title', member],
  ['/points', <Account.PointsPage />, 'points.title', member],
  ['/points/history', <Account.PointsHistoryPage />, 'points.history', { ...member, ...feed }],

  ['/settings', <Account.SettingsPage />, 'settings.title'],
  ['/settings/notifications', <Account.NotificationSettingsPage />, 'notify.title', member],
  ['/settings/devices', <Account.SessionsPage />, 'settings.devices', member],
  ['/settings/decisions', <Account.DecisionsPage />, 'decisions.title', { ...member, ...feed }],
  ['/settings/decisions/:id/appeal', <Account.AppealPage />, 'decisions.appeal', member],
  ['/settings/delete', <Account.DeleteAccountPage />, 'delete.title', member],
  ['/help', <Account.HelpPage />, 'grievance.title'],
  ['/legal/:slug', <Account.LegalPage />, ({ slug }) => (slug === 'terms' ? 'legal.terms' : 'legal.privacy')],
  ['*', <NotFound />, 'web.notFound'],
]

const router = createBrowserRouter([
  { element: <UserLayout />, children: ROUTES.map(([path, element, title, options]) => ({ path, element, handle: { title, ...options } })) },
])

export default function UserRoutes() {
  return <RouterProvider router={router} />
}
