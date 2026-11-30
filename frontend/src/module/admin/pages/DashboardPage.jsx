import { ChevronRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth, useGet } from '../hooks'
import { money, number } from '../utils/format'

const QUEUES = {
  reports: ['Reports to review', 'reports'],
  content: ['Posts and comments to review', 'content'],
  appeals: ['Appeals to decide', 'appeals?status=open'],
  clubs: ['New clubs to approve', 'clubs?status=pending'],
  club_admin_requests: ['Club admin requests', 'club-admin-requests?status=pending'],
  jobs: ['Jobs to approve', 'jobs?status=pending'],
  news: ['News to review', 'news?status=pending_review'],
  payment_exceptions: ['Payments to check', 'payments?exceptions=true'],
  refunds: ['Refunds to handle', 'refunds'],
  referrals: ['Referrals to check', 'referrals?status=review'],
  redemptions: ['Rewards to send', 'redemptions?status=requested'],
  deletions: ['Account deletion requests', 'deletions?status=pending'],
  grievances: ['Grievances and takedowns', 'grievances'],
}

export default function DashboardPage() {
  const { user } = useAuth()
  const { data, error, isPending, refetch } = useGet('/admin/dashboard', { refetchInterval: 60_000 })
  if (isPending) return <div className="state" role="status">Loading…</div>
  if (error) return <div className="state" role="alert"><p>{error.message}</p><button className="button" onClick={() => refetch()}>Try again</button></div>

  const waiting = Object.entries(data.queues).filter(([, count]) => count > 0).sort((a, b) => b[1] - a[1])
  const t = data.totals
  return (
    <>
      <header className="page-header"><div><h1>Namaste, {user.display_name}</h1></div></header>
      {t && (
        <dl className="totals">
          <div><dt>Members</dt><dd>{number(t.members)}</dd></div>
          <div><dt>New members, last 7 days</dt><dd>{number(t.new_members)}</dd></div>
          <div><dt>Posts, last 7 days</dt><dd>{number(t.posts)}</dd></div>
          <div><dt>Active subscribers</dt><dd>{number(t.subscribers)}</dd></div>
          <div><dt>Paid, last 30 days</dt><dd>{money(t.revenue)}</dd></div>
        </dl>
      )}
      <section aria-labelledby="queue-title">
        <h2 id="queue-title">Waiting for you</h2>
        {waiting.length === 0 ? <div className="state">You’re all caught up.</div> : (
          <ul className="queue">
            {waiting.map(([key, count]) => {
              const [text, path] = QUEUES[key]
              return <li key={key}><Link to={`/admin/${path}`}><strong>{number(count)}</strong><span>{text}</span><ChevronRight size={20} aria-hidden="true" /></Link></li>
            })}
          </ul>
        )}
      </section>
    </>
  )
}
