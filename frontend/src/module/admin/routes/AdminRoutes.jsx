import { Link, Route, Routes } from 'react-router-dom'
import { ITEMS } from '../config/navigation'
import { useAuth } from '../hooks'
import AdminLayout from '../layouts/AdminLayout'
import DashboardPage from '../pages/DashboardPage'
import LoginPage from '../pages/LoginPage'
import { AppealsPage, AuditLogPage, ContentPage, GrievancesPage, ModerationHistoryPage, ReportsPage } from '../pages/ModerationPages'
import { BookingsPage, PaymentEventsPage, PaymentsPage, PointsLedgerPage, PointsRulesPage, RedemptionsPage, ReferralsPage, RefundsPage, SubscriptionsPage } from '../pages/MoneyPages'
import { ClubAdminRequestsPage, ClubMembersPage, ClubsPage, DeletionsPage, UsersPage } from '../pages/PeoplePages'
import { JobsPage, NewsPage } from '../pages/PublishingPages'
import ResourcePage from '../pages/ResourcePage'
import { AnnouncementsPage, SettingsPage } from '../pages/SettingsPages'

const PAGES = {
  '': DashboardPage,
  reports: ReportsPage, content: ContentPage, appeals: AppealsPage, 'moderation-history': ModerationHistoryPage, grievances: GrievancesPage,
  users: UsersPage, deletions: DeletionsPage, clubs: ClubsPage, 'club-admin-requests': ClubAdminRequestsPage,
  'fotd-bookings': BookingsPage, jobs: JobsPage, news: NewsPage,
  payments: PaymentsPage, refunds: RefundsPage, subscriptions: SubscriptionsPage, 'payment-events': PaymentEventsPage,
  'points-ledger': PointsLedgerPage, referrals: ReferralsPage, redemptions: RedemptionsPage, 'points-rules': PointsRulesPage,
  announcements: AnnouncementsPage, settings: SettingsPage, 'audit-log': AuditLogPage,
}

function Message({ children }) {
  return <div className="state"><p>{children}</p><Link to="/admin">Go to the dashboard</Link></div>
}

export default function AdminRoutes() {
  const { status, can, retry } = useAuth()
  if (status === 'loading') return <div className="state full" role="status">Loading…</div>
  if (status === 'error') return <div className="state full" role="alert"><p>The server could not be reached.</p><button className="button" onClick={retry}>Try again</button></div>
  if (status === 'signed_out') return <LoginPage />

  const guard = (permission, page) => (can(permission) ? page : <Message>You don’t have access to this page.</Message>)
  return (
    <Routes>
      <Route element={<AdminLayout />}>
        {ITEMS.map(({ path, permission, resource }) => {
          const Page = PAGES[path]
          return <Route key={path} index={path === ''} path={path || undefined} element={guard(permission, resource ? <ResourcePage name={path} permission={permission} /> : <Page />)} />
        })}
        <Route path="clubs/:id" element={guard('clubs', <ClubMembersPage />)} />
        <Route path="*" element={<Message>This page doesn’t exist.</Message>} />
      </Route>
    </Routes>
  )
}
