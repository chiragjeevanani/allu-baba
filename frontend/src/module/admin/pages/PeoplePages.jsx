import { Link, useParams } from 'react-router-dom'
import { api } from '../api/client'
import ListPage from '../components/ListPage'
import { options } from '../config/resources'
import { useAuth, useGet } from '../hooks'
import { dateTime, label } from '../utils/format'

const reason = { name: 'reason', label: 'Reason', type: 'textarea', required: true, max: 500, hint: 'Saved in the audit log. Members may see it.' }
const permissions = {
  name: 'permissions', label: 'Club admin permissions', type: 'checks',
  options: [{ id: 'publish', name: 'Publish announcements' }, { id: 'members', name: 'Manage members' }, { id: 'content', name: 'Moderate posts' }],
}

export function UsersPage() {
  const { can, user } = useAuth()
  const designations = useGet('/designations').data?.items ?? []
  const roleFields = [
    { name: 'roles', label: 'Staff roles', type: 'checks', options: options('moderator', 'editor', 'super_admin') },
    { name: 'scopes', label: 'Areas the editor can manage', type: 'checks', options: [{ id: 'news', name: 'News' }, { id: 'movies', name: 'Movies and stars' }, { id: 'ott', name: 'OTT' }, { id: 'discovery', name: 'YouTube and TV' }], showIf: (v) => v.roles.includes('editor') },
    reason,
  ]
  return (
    <ListPage title="Members" description="Phone numbers are partly hidden. To find someone by phone, enter the full number, such as +919876543210." path="/admin/users"
      search="Search by name, username or full phone number" filters={[{ name: 'status', label: 'Status', options: ['active', 'restricted', 'suspended', 'deleted'] },
        { name: 'designation_id', label: 'Designation', options: designations.map((d) => d.id), names: Object.fromEntries(designations.map((d) => [d.id, d.name])) }]}
      columns={[
        { key: 'display_name', label: 'Member', render: (u) => <><strong>{u.display_name || 'Not set up yet'}</strong><br /><small>@{u.username}</small></> },
        { key: 'designation', label: 'Designation', render: (u) => u.designation ?? '–' },
        { key: 'phone', label: 'Phone' }, { key: 'roles', label: 'Staff roles', render: (u) => u.roles.map((r) => label(r.role)).join(', ') || '–' },
        { key: 'report_count', label: 'Reports', type: 'number' }, { key: 'status', label: 'Status', type: 'status' }, { key: 'created_at', label: 'Joined', type: 'date' },
      ]}
      details={(u) => [
        ['Member ID', u.id], ['Bio', u.bio], ['City', u.city], ['Editor areas', u.roles.flatMap((r) => r.scopes).map(label).join(', ')], ['Status reason', u.status_reason],
        ['Restricted until', u.restricted_until && dateTime(u.restricted_until)], ['AB coins', <Link key="points" to={`/admin/points-ledger?user_id=${u.id}`}>View AB coins history</Link>],
      ]}
      actions={(u) => u.status === 'deleted' ? [] : [
        u.id !== user.id && { label: 'Status', dialog: {
          title: `Change status for ${u.display_name || u.username}`, initial: { status: u.status },
          intro: 'Restricted members can read but not post. Suspended members are signed out and can’t sign in.',
          fields: [{ name: 'status', label: 'Status', type: 'select', required: true, options: options('active', 'restricted', 'suspended') },
            { name: 'days', label: 'Number of days', type: 'number', min: 1, hint: 'Leave blank for no end date.', showIf: (v) => v.status === 'restricted' }, reason],
          success: 'Status changed', submitLabel: 'Save', onSubmit: (body) => api.post(`/admin/users/${u.id}/status`, body),
        } },
        { label: 'Profile', dialog: {
          title: `Correct the profile of ${u.display_name || u.username}`, initial: { display_name: u.display_name, bio: u.bio }, submitLabel: 'Save', success: 'Profile updated',
          fields: [{ name: 'display_name', label: 'Name', required: true, max: 60 }, { name: 'bio', label: 'Bio', type: 'textarea', max: 300 },
            { name: 'reset_username', label: 'Give them a new random username', type: 'checkbox' }, { name: 'remove_photo', label: 'Remove their photo', type: 'checkbox' }, reason],
          onSubmit: (body) => api.patch(`/admin/users/${u.id}/profile`, body),
        } },
        can('roles') && u.status === 'active' && { label: 'Roles', dialog: {
          title: `Staff roles for ${u.display_name || u.username}`, intro: 'Only give people the access they need. Changes apply right away.', submitLabel: 'Save', success: 'Roles updated',
          initial: { roles: u.roles.map((r) => r.role), scopes: u.roles.flatMap((r) => r.scopes) }, fields: roleFields,
          onSubmit: ({ roles, scopes = [], reason: why }) => api.put(`/admin/users/${u.id}/roles`, { reason: why, roles: roles.map((role) => ({ role, scopes: role === 'editor' ? scopes : [] })) }),
        } },
      ]} />
  )
}

export function DeletionsPage() {
  return (
    <ListPage title="Account deletion requests" description="Settle open payments first. Completing a request removes personal data and can’t be undone." path="/admin/deletions"
      filters={[{ name: 'status', label: 'Status', options: ['pending', 'cancelled', 'completed'] }]} emptyText="There are no deletion requests here."
      columns={[
        { key: 'member', label: 'Member' }, { key: 'payment_count', label: 'Payments', type: 'number' }, { key: 'open_payments', label: 'Open payments', type: 'number' },
        { key: 'status', label: 'Status', type: 'status' }, { key: 'created_at', label: 'Requested', type: 'datetime' },
      ]}
      details={(d) => [['Member’s reason', d.reason], ['Records kept', d.retained_records], ['Completed', d.status === 'completed' && dateTime(d.processed_at)]]}
      actions={(d) => d.status !== 'pending' || d.open_payments > 0 ? [] : [{ label: 'Delete account', danger: true, dialog: {
        title: `Permanently delete ${d.member}’s account?`,
        intro: 'This removes their phone number, profile, posts, messages to other fans and staff roles, and signs them out. Payment, points and audit records are kept without their personal details. Check first that nothing else must be kept by law.',
        fields: [{ ...reason, label: 'What you checked', hint: 'Saved in the audit log.' }], success: 'Account deleted', onSubmit: (body) => api.post(`/admin/deletions/${d.id}/complete`, body),
      } }]} />
  )
}

export function ClubsPage() {
  const change = (club, status, text, intro, danger) => ({
    label: text, danger, dialog: { title: `${text} ${club.name}?`, intro, fields: [reason], success: 'Club updated', onSubmit: (body) => api.post(`/admin/clubs/${club.id}/status`, { ...body, status }) },
  })
  return (
    <ListPage title="Fan clubs" description="New clubs go live only after you approve them. Members can only choose stars that have an official club when they sign up." path="/admin/clubs" search="Search clubs"
      create={() => ({
        title: 'Add an official club', submitLabel: 'Create club', success: 'Official club created',
        intro: 'Each star can have one official club. Members who chose this star join it straight away.',
        fields: [
          { name: 'celebrity_id', label: 'Star', type: 'remote', source: '/admin/options/celebrities', required: true },
          { name: 'name', label: 'Club name', required: true, max: 80, hint: 'For example, “Arjun Velluri Fans”.' },
          { name: 'description', label: 'Description', type: 'textarea', required: true, max: 1000 },
          { name: 'rules', label: 'Rules', type: 'textarea', max: 2000 },
          { name: 'cover_media_id', label: 'Cover picture', type: 'media', nullable: true },
        ],
        onSubmit: (body) => api.post('/admin/clubs', body),
      })}
      filters={[{ name: 'status', label: 'Status', options: ['pending', 'approved', 'rejected', 'suspended'] }]}
      columns={[
        { key: 'name', label: 'Club', render: (c) => <>{c.status === 'approved' ? <Link to={`/admin/clubs/${c.id}`}>{c.name}</Link> : c.name}{c.is_official && <><br /><small>Official club</small></>}</> }, { key: 'visibility', label: 'Privacy', type: 'label' },
        { key: 'creator', label: 'Requested by' }, { key: 'member_count', label: 'Members', type: 'number' }, { key: 'status', label: 'Status', type: 'status' }, { key: 'created_at', label: 'Created', type: 'date' },
      ]}
      details={(c) => [['Description', c.description], ['Rules', c.rules], ['Category', label(c.category)], ['Cover', c.cover_url && <img key="cover" src={c.cover_url} alt="Club cover" className="detail-image" />], ['Review reason', c.review_reason]]}
      actions={(c) => ({
        pending: [change(c, 'approved', 'Approve', 'The club goes live and its creator becomes a club admin.'), change(c, 'rejected', 'Reject', 'The creator will see your reason.', true)],
        approved: [change(c, 'suspended', 'Suspend', 'The club and its posts are hidden until you bring it back.', true)],
        suspended: [change(c, 'approved', 'Bring back', 'Members can use the club again.')],
      }[c.status] ?? [])} />
  )
}

export function ClubMembersPage() {
  const { id } = useParams()
  const path = `/admin/clubs/${id}/members`
  const save = (member, body) => api.put(`${path}/${member.id}`, body)
  return (
    <ListPage title="Club members" description="Choose the club’s admins and what each one can do." path={path}
      columns={[
        { key: 'display_name', label: 'Member', render: (m) => <>{m.display_name} <small>@{m.username}</small></> }, { key: 'role', label: 'Role', type: 'label' },
        { key: 'permissions', label: 'Permissions', type: 'list' }, { key: 'status', label: 'Status', type: 'status' },
      ]}
      actions={(m) => [
        m.status === 'active' && { label: m.role === 'admin' ? 'Permissions' : 'Make admin', dialog: {
          title: `Club admin: ${m.display_name}`, initial: { permissions: m.permissions }, fields: [permissions, reason], submitLabel: 'Save', success: 'Club admin saved',
          onSubmit: (body) => save(m, { ...body, role: 'admin' }),
        } },
        m.role === 'admin' && { label: 'Remove as admin', danger: true, dialog: { title: `Remove ${m.display_name} as a club admin?`, intro: 'They stay in the club as a member.', fields: [reason], success: 'Removed as admin', onSubmit: (body) => save(m, { ...body, role: 'member' }) } },
        { label: 'Remove', danger: true, dialog: {
          title: `Remove ${m.display_name} from the club?`, intro: m.status === 'banned' ? 'This also clears their ban, so they can join again.' : 'They can join or ask to join again.',
          fields: [reason], success: 'Removed from the club', onSubmit: (body) => save(m, { ...body, role: 'removed' }),
        } },
      ]}>
      <p><Link to="/admin/clubs">Back to fan clubs</Link></p>
    </ListPage>
  )
}

export function ClubAdminRequestsPage() {
  const decide = (row, approve) => ({
    label: approve ? 'Approve' : 'Reject', danger: !approve,
    dialog: {
      title: approve ? `Make ${row.member} an admin of ${row.club}?` : `Reject ${row.member}’s request?`, intro: row.message, initial: { permissions: ['publish', 'members', 'content'] },
      fields: approve ? [permissions, reason] : [reason], success: approve ? 'Club admin added' : 'Request rejected',
      onSubmit: (body) => api.post(`/admin/club-admin-requests/${row.id}/decision`, { ...body, approve }),
    },
  })
  return (
    <ListPage title="Club admin requests" description="Being a paid subscriber never makes someone a club admin." path="/admin/club-admin-requests"
      filters={[{ name: 'status', label: 'Status', options: ['pending', 'approved', 'rejected'] }]} emptyText="There are no requests here."
      columns={[{ key: 'member', label: 'Member' }, { key: 'club', label: 'Club' }, { key: 'message', label: 'Message' }, { key: 'status', label: 'Status', type: 'status' }, { key: 'created_at', label: 'Sent', type: 'datetime' }]}
      actions={(row) => row.status === 'pending' ? [decide(row, true), decide(row, false)] : []} />
  )
}
