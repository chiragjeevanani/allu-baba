import { z } from 'zod'
import { db, lockUser, transaction } from '../db/index.js'
import { releaseMedia } from '../lib/media.js'
import { notify } from '../lib/notify.js'
import { can, EDITOR_SCOPES } from '../lib/permissions.js'
import { addEntry, balanceOf, rewardReferral } from '../lib/points.js'
import { api } from '../lib/route.js'
import { audit, badRequest, conflict, filters, forbidden, id, idParams, like, notFound, pageQuery, paginate, randomCode, reasonBody, text } from '../lib/util.js'
import { revokeSessions } from './auth.js'

const r = api('admin')
export default r.router

// ── Dashboard ──
const QUEUES = {
  reports: ['reports', "SELECT count(*) AS total FROM reports WHERE status <> 'resolved'"],
  content: ['content', "SELECT (SELECT count(*) FROM posts WHERE status = 'pending') + (SELECT count(*) FROM comments WHERE status = 'pending') AS total"],
  appeals: ['reports', "SELECT count(*) AS total FROM appeals WHERE status = 'open'"],
  clubs: ['clubs', "SELECT count(*) AS total FROM fan_clubs WHERE status = 'pending'"],
  club_admin_requests: ['clubs', "SELECT count(*) AS total FROM club_admin_requests WHERE status = 'pending'"],
  jobs: ['jobs', "SELECT count(*) AS total FROM jobs WHERE status = 'pending'"],
  news: ['news', "SELECT count(*) AS total FROM news_articles WHERE status = 'pending_review'"],
  payment_exceptions: ['payments', 'SELECT count(*) AS total FROM payments WHERE exception IS NOT NULL'],
  refunds: ['payments', "SELECT count(*) AS total FROM refunds WHERE status IN ('requested','failed')"],
  referrals: ['points', "SELECT count(*) AS total FROM referrals WHERE status = 'review'"],
  redemptions: ['points', "SELECT count(*) AS total FROM points_redemptions WHERE status = 'requested'"],
  deletions: ['users', "SELECT count(*) AS total FROM account_deletion_requests WHERE status = 'pending'"],
  grievances: ['grievances', "SELECT count(*) AS total FROM grievances WHERE status IN ('open','in_progress')"],
}
r.get('/admin/dashboard', { summary: 'Work waiting in the queues you can access. Super Admins also see totals.', permission: 'dashboard' }, async ({ user }) => {
  const queues = {}
  for (const [key, [permission, sql]] of Object.entries(QUEUES)) if (can(user, permission)) queues[key] = (await db.one(sql)).total
  const totals = can(user, '*') ? await db.one(
    `SELECT (SELECT count(*) FROM users WHERE status <> 'deleted') AS members,
       (SELECT count(*) FROM users WHERE created_at > now() - interval '7 days') AS new_members,
       (SELECT count(*) FROM posts WHERE status = 'published' AND created_at > now() - interval '7 days') AS posts,
       (SELECT count(DISTINCT user_id) FROM subscriptions WHERE status = 'active' AND starts_at <= now() AND expires_at > now()) AS subscribers,
       (SELECT COALESCE(sum(amount), 0) FROM payments WHERE status = 'paid' AND paid_at > now() - interval '30 days') AS revenue`) : null
  return { queues, totals }
})

// ── Users and roles ──
const maskPhone = (phone) => (phone ? `${phone.slice(0, 3)}••••••${phone.slice(-4)}` : null)

r.get('/admin/users', { summary: 'Search members by name, username or full phone number', permission: 'users', query: pageQuery.extend({ q: text(80, 0).optional(), status: text(20, 0).optional() }), paginated: true }, async ({ query }) => {
  const f = filters().add('u.status = ?', query.status)
  if (/^\+\d{8,15}$/.test(query.q ?? '')) f.add('u.phone = ?', query.q)
  else f.add('(p.display_name ILIKE ? OR p.username ILIKE ?)', like(query.q))
  const page = await paginate(
    `SELECT u.id, u.phone, u.status, u.status_reason, u.restricted_until, u.onboarded_at, u.created_at, p.username, p.display_name, p.city, p.bio,
       COALESCE((SELECT jsonb_agg(jsonb_build_object('role', role, 'scopes', scopes)) FROM user_roles WHERE user_id = u.id), '[]') AS roles,
       (SELECT count(*) FROM reports x WHERE x.subject_user_id = u.id) AS report_count
     FROM users u JOIN user_profiles p ON p.user_id = u.id ${f.sql} ORDER BY u.created_at DESC, u.id`, f.params, query)
  return { ...page, items: page.items.map((u) => ({ ...u, phone: maskPhone(u.phone) })) }
})

r.patch('/admin/users/:id/profile', {
  summary: 'Correct permitted profile fields, such as an offensive name', permission: 'users', params: idParams,
  body: reasonBody.extend({ display_name: text(60, 2).optional(), bio: text(300, 0).optional(), reset_username: z.boolean().optional(), remove_photo: z.boolean().optional() }),
}, ({ req, params, body }) => transaction(async (tx) => {
  const row = await tx.one('SELECT * FROM user_profiles WHERE user_id = $1 FOR UPDATE', [params.id])
  if (!row) throw notFound('Member')
  if (body.remove_photo) await releaseMedia(tx, row.avatar_media_id)
  await tx.query('UPDATE user_profiles SET display_name = $2, bio = $3, username = $4, avatar_media_id = $5 WHERE user_id = $1',
    [params.id, body.display_name ?? row.display_name, body.bio ?? row.bio, body.reset_username ? `fan_${randomCode(10).toLowerCase()}` : row.username, body.remove_photo ? null : row.avatar_media_id])
  await audit(tx, req, 'user.edit_profile', 'user', params.id, body.reason, { fields: Object.keys(body).filter((k) => k !== 'reason') })
  await notify(tx, params.id, 'account', { message: `Your profile was updated: ${body.reason}` }, `profile_edit:${params.id}:${Date.now()}`)
  return { ok: true }
}))

/** Stops the platform from ever being left without a working Super Admin. Locks them to avoid races. */
async function protectLastSuperAdmin(tx, userId) {
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('super_admins', 0))")
  const admins = await tx.many("SELECT u.id FROM user_roles r JOIN users u ON u.id = r.user_id WHERE r.role = 'super_admin' AND u.status = 'active'")
  if (admins.length === 1 && admins[0].id === userId) throw conflict('This is the only Super Admin. Add another one first.', 'LAST_SUPER_ADMIN')
}

r.post('/admin/users/:id/status', {
  summary: 'Activate, restrict or suspend an account', permission: 'users', params: idParams,
  body: reasonBody.extend({ status: z.enum(['active', 'restricted', 'suspended']), days: z.number().int().min(1).max(365).optional() }),
}, ({ req, user, params, body }) => transaction(async (tx) => {
  if (params.id === user.id) throw forbidden('You cannot change the status of your own account.')
  if (body.status !== 'active') await protectLastSuperAdmin(tx, params.id)
  const until = body.status === 'restricted' && body.days ? new Date(Date.now() + body.days * 86_400_000) : null
  const row = await tx.one("UPDATE users SET status = $2, status_reason = $3, restricted_until = $4 WHERE id = $1 AND status <> 'deleted' RETURNING id", [params.id, body.status, body.reason, until])
  if (!row) throw notFound('Member')
  if (body.status === 'suspended') await revokeSessions(tx, row.id, 'suspended')
  const action = { active: 'restore', restricted: 'restrict', suspended: 'suspend' }[body.status]
  const saved = await tx.one("INSERT INTO moderation_actions (actor_id, subject_user_id, target_type, target_id, action, reason) VALUES ($1,$2,'profile',$2,$3,$4) RETURNING id", [user.id, row.id, action, body.reason])
  await audit(tx, req, `user.${body.status}`, 'user', row.id, body.reason, { days: body.days })
  await notify(tx, row.id, 'moderation', { action, reason: body.reason, actionId: saved.id }, `moderation:${saved.id}`)
  return { status: body.status }
}))

r.put('/admin/users/:id/roles', {
  summary: "Set a member's staff roles. Editors also need the areas they may manage.", permission: 'roles', params: idParams,
  body: reasonBody.extend({ roles: z.array(z.object({ role: z.enum(['moderator', 'editor', 'super_admin']), scopes: z.array(z.enum(EDITOR_SCOPES)).default([]) })).max(3) }),
}, ({ req, user, params, body }) => transaction(async (tx) => {
  if (new Set(body.roles.map((x) => x.role)).size !== body.roles.length) throw badRequest('Each role can only be added once.')
  if (body.roles.some((x) => x.role === 'editor' && !x.scopes.length)) throw badRequest('Choose at least one area for the editor.')
  if (!body.roles.some((x) => x.role === 'super_admin')) await protectLastSuperAdmin(tx, params.id)
  if (!(await tx.one("SELECT 1 FROM users WHERE id = $1 AND status = 'active' FOR UPDATE", [params.id]))) throw badRequest('Only active members can have staff roles.')
  await tx.query('DELETE FROM user_roles WHERE user_id = $1', [params.id])
  for (const x of body.roles) {
    await tx.query('INSERT INTO user_roles (user_id, role, scopes, granted_by) VALUES ($1,$2,$3,$4)', [params.id, x.role, x.role === 'editor' ? x.scopes : [], user.id])
  }
  if (!body.roles.length) await tx.query("UPDATE user_sessions SET revoked_at = now(), revoke_reason = 'role_removed' WHERE user_id = $1 AND client = 'admin' AND revoked_at IS NULL", [params.id])
  await audit(tx, req, 'user.set_roles', 'user', params.id, body.reason, { roles: body.roles })
  return { roles: body.roles }
}))

r.get('/admin/moderators', { summary: 'People who can be assigned reports', permission: 'reports' }, async () => ({
  items: await db.many(
    `SELECT DISTINCT p.user_id AS id, p.display_name AS name FROM user_roles r JOIN user_profiles p ON p.user_id = r.user_id JOIN users u ON u.id = r.user_id
     WHERE r.role IN ('moderator','super_admin') AND u.status = 'active' ORDER BY name`),
}))

// ── Account deletion ──
const RETAINED = 'Payment, refund, subscription, booking and points records, and the security audit history. None of these include the name, phone number or profile.'

r.get('/admin/deletions', { summary: 'Account deletion requests', permission: 'users', query: pageQuery.extend({ status: text(20, 0).optional() }), paginated: true }, ({ query }) => paginate(
  `SELECT d.*, p.display_name AS member, (SELECT count(*) FROM payments x WHERE x.user_id = d.user_id) AS payment_count,
     (SELECT count(*) FROM payments x LEFT JOIN refunds rf ON rf.payment_id = x.id WHERE x.user_id = d.user_id
        AND (x.status IN ('created','pending','disputed') OR x.exception IS NOT NULL OR rf.status IN ('requested','processing','failed'))) AS open_payments
   FROM account_deletion_requests d JOIN user_profiles p ON p.user_id = d.user_id
   WHERE ($1::text IS NULL OR d.status = $1) ORDER BY (d.status = 'pending') DESC, d.created_at, d.id`, [query.status || null], query))

r.post('/admin/deletions/:id/complete', {
  summary: 'Permanently de-identify an account after checking what must be kept. Cannot be undone.', permission: 'users', params: idParams, body: reasonBody,
}, ({ req, user, params, body }) => transaction(async (tx) => {
  const ref = await tx.one('SELECT user_id FROM account_deletion_requests WHERE id = $1', [params.id])
  if (!ref) throw notFound('Deletion request')
  const userId = ref.user_id
  await protectLastSuperAdmin(tx, userId)
  await lockUser(tx, userId)
  const request = await tx.one("SELECT * FROM account_deletion_requests WHERE id = $1 AND status = 'pending' FOR UPDATE", [params.id])
  if (!request) throw conflict('This request is no longer pending.')
  const open = await tx.one(
    `SELECT 1 FROM payments p LEFT JOIN refunds rf ON rf.payment_id = p.id WHERE p.user_id = $1
       AND (p.status IN ('created','pending','disputed') OR p.exception IS NOT NULL OR rf.status IN ('requested','processing','failed')) LIMIT 1`, [userId])
  if (open) throw conflict('Settle open payments, refunds and disputes first.', 'OPEN_PAYMENTS')

  const { phone } = await tx.one('SELECT phone FROM users WHERE id = $1', [userId])
  await tx.query("UPDATE fan_of_day_bookings SET status = 'cancelled', status_reason = 'Account deleted' WHERE user_id = $1 AND status IN ('held','confirmed')", [userId])
  await tx.query("UPDATE fan_of_day_bookings SET message = '' WHERE user_id = $1", [userId])
  await tx.query("UPDATE subscriptions SET status = 'cancelled' WHERE user_id = $1 AND status IN ('pending','active')", [userId])
  await tx.query(
    `UPDATE jobs SET status = CASE WHEN status IN ('pending','approved','correction_requested') THEN 'closed' ELSE status END,
       organisation = 'Removed', description = 'Removed', apply_method = 'email', apply_value = 'removed' WHERE submitted_by = $1`, [userId])
  await tx.query("UPDATE media_assets SET status = 'removed' WHERE owner_id = $1 AND purpose IN ('avatar','post')", [userId])
  // Evidence is cleared here. The report, its decision and the moderation history remain.
  await tx.query("UPDATE reports SET evidence = '{}' WHERE subject_user_id = $1", [userId])
  await tx.query("UPDATE reports SET details = '' WHERE reporter_id = $1", [userId])
  await tx.query("UPDATE grievances SET name = 'Deleted', contact = 'Deleted', description = 'Deleted', content_url = '' WHERE user_id = $1 AND status IN ('resolved','rejected')", [userId])
  await tx.query('DELETE FROM posts WHERE author_id = $1', [userId])
  await tx.query("UPDATE comments SET body = '', status = 'removed', moderation_note = 'Deleted by author' WHERE author_id = $1", [userId])
  for (const [table, column] of [
    ['reactions', 'user_id'], ['saved_posts', 'user_id'], ['follows', 'follower_id'], ['follows', 'followee_id'], ['blocks', 'blocker_id'], ['blocks', 'blocked_id'],
    ['user_favourites', 'user_id'], ['user_job_interests', 'user_id'], ['fan_club_members', 'user_id'], ['club_admin_requests', 'user_id'],
    ['notifications', 'user_id'], ['notification_preferences', 'user_id'], ['user_roles', 'user_id'], ['user_sessions', 'user_id'],
  ]) await tx.query(`DELETE FROM ${table} WHERE ${column} = $1`, [userId])
  await tx.query('DELETE FROM otp_challenges WHERE phone = $1', [phone])
  await tx.query(
    `UPDATE user_profiles SET username = $2, display_name = 'Deleted member', bio = '', city = '', gender = NULL, avatar_media_id = NULL, interests = '{}', is_private = true, show_city = false,
       fan_of_celebrity_id = NULL, instagram_url = NULL, youtube_url = NULL WHERE user_id = $1`,
    [userId, `deleted_${randomCode(12).toLowerCase()}`])
  await tx.query("UPDATE users SET phone = NULL, status = 'deleted', status_reason = NULL, deleted_at = now() WHERE id = $1", [userId])
  await tx.query("UPDATE account_deletion_requests SET status = 'completed', reason = '', retained_records = $2, processed_by = $3, processed_at = now() WHERE id = $1", [request.id, RETAINED, user.id])
  await audit(tx, req, 'account.deleted', 'user', userId, body.reason, { retained: RETAINED })
  return { status: 'completed', retained_records: RETAINED }
}))

// ── Points and referrals ──
r.get('/admin/points-rules', { summary: 'Rules for earning points', permission: 'points' }, async () => ({ items: await db.many('SELECT * FROM points_rules ORDER BY key') }))
r.patch('/admin/points-rules/:key', {
  summary: 'Change a points rule. Points already earned do not change.', permission: 'points', params: z.object({ key: text(60) }),
  body: z.object({ points: z.number().int().min(0).max(100_000), daily_limit: z.number().int().min(1).max(1000), expiry_days: z.number().int().min(1).max(3650).nullable(), is_active: z.boolean() }),
}, ({ req, params, body }) => transaction(async (tx) => {
  const row = await tx.one('UPDATE points_rules SET points = $2, daily_limit = $3, expiry_days = $4, is_active = $5 WHERE key = $1 RETURNING *', [params.key, body.points, body.daily_limit, body.expiry_days, body.is_active])
  if (!row) throw notFound('Rule')
  await audit(tx, req, 'points_rule.update', 'points_rule', params.key, '', body)
  return row
}))

r.get('/admin/points-ledger', { summary: 'Points ledger, optionally for one member', permission: 'points', query: pageQuery.extend({ user_id: id.optional() }), paginated: true }, async ({ query }) => {
  const f = filters().add('l.user_id = ?', query.user_id)
  const page = await paginate(
    `SELECT l.*, p.display_name AS member, ap.display_name AS actor, EXISTS (SELECT 1 FROM points_ledger x WHERE x.reverses_id = l.id) AS reversed
     FROM points_ledger l JOIN user_profiles p ON p.user_id = l.user_id LEFT JOIN user_profiles ap ON ap.user_id = l.actor_id ${f.sql} ORDER BY l.created_at DESC, l.id`, f.params, query)
  return query.user_id ? { ...page, balance: await balanceOf(query.user_id) } : page
})
r.post('/admin/points-adjustments', {
  summary: 'Add or remove points, with a reason', permission: 'points', status: 201,
  body: reasonBody.extend({ user_id: id, delta: z.number().int().min(-100_000).max(100_000).refine((v) => v !== 0, 'Enter a number other than 0'), idempotency_key: text(100, 8) }),
}, ({ req, user, body }) => transaction(async (tx) => {
  if (!(await lockUser(tx, body.user_id))) throw notFound('Member')
  const entry = await addEntry(tx, { userId: body.user_id, type: 'adjusted', delta: body.delta, reference: `adjust:${body.idempotency_key}`, reason: body.reason, actorId: user.id })
  if (!entry) throw conflict('This adjustment has already been made.')
  await audit(tx, req, 'points.adjust', 'user', body.user_id, body.reason, { delta: body.delta })
  return entry
}))

/** Points returned to a member never carry the original expiry date. */
async function reverse(tx, entry, user, reason) {
  const row = await addEntry(tx, {
    userId: entry.user_id, type: 'adjusted', delta: -entry.delta, reference: `reversal:${entry.id}`, reason, actorId: user.id, reversesId: entry.id, allowNegative: true,
  })
  if (!row) throw conflict('This entry has already been reversed.')
  return row
}
r.post('/admin/points-ledger/:id/reverse', { summary: 'Correct an entry by adding an opposite one. Entries are never edited.', permission: 'points', status: 201, params: idParams, body: reasonBody },
  ({ req, user, params, body }) => transaction(async (tx) => {
    const entry = await tx.one('SELECT * FROM points_ledger WHERE id = $1', [params.id])
    if (!entry) throw notFound('Entry')
    if (entry.reverses_id) throw conflict('A reversal cannot be reversed. Make an adjustment instead.')
    if (entry.entry_type === 'redeemed') throw conflict('Reject the redemption to return these points.')
    const row = await reverse(tx, entry, user, body.reason)
    await audit(tx, req, 'points.reverse', 'points_ledger', entry.id, body.reason, { delta: row.delta })
    return row
  }))

r.get('/admin/redemptions', { summary: 'Reward requests', permission: 'points', query: pageQuery.extend({ status: text(20, 0).optional() }), paginated: true }, ({ query }) => paginate(
  `SELECT d.*, w.name AS reward, p.display_name AS member FROM points_redemptions d JOIN points_rewards w ON w.id = d.reward_id JOIN user_profiles p ON p.user_id = d.user_id
   WHERE ($1::text IS NULL OR d.status = $1) ORDER BY (d.status = 'requested') DESC, d.created_at, d.id`, [query.status || null], query))
r.post('/admin/redemptions/:id/decision', { summary: 'Mark a reward as sent, or reject it and return the points', permission: 'points', params: idParams, body: reasonBody.extend({ approve: z.boolean() }) },
  ({ req, user, params, body }) => transaction(async (tx) => {
    const row = await tx.one("UPDATE points_redemptions SET status = $2, note = $3, processed_by = $4 WHERE id = $1 AND status = 'requested' RETURNING *",
      [params.id, body.approve ? 'fulfilled' : 'rejected', body.reason, user.id])
    if (!row) throw conflict('This request has already been handled.')
    if (!body.approve) await reverse(tx, await tx.one('SELECT * FROM points_ledger WHERE id = $1', [row.ledger_id]), user, body.reason)
    await audit(tx, req, `redemption.${row.status}`, 'redemption', row.id, body.reason)
    return { status: row.status }
  }))

r.get('/admin/referrals', { summary: 'Referrals and why any were flagged', permission: 'points', query: pageQuery.extend({ status: text(20, 0).optional() }), paginated: true }, ({ query }) => paginate(
  `SELECT f.*, i.display_name AS inviter, v.display_name AS invitee FROM referrals f JOIN user_profiles i ON i.user_id = f.inviter_id JOIN user_profiles v ON v.user_id = f.invitee_id
   WHERE ($1::text IS NULL OR f.status = $1) ORDER BY (f.status = 'review') DESC, f.created_at DESC, f.id`, [query.status || null], query))
r.post('/admin/referrals/:id/decision', { summary: 'Approve or reject a flagged referral. The reward is only given once the friend qualifies.', permission: 'points', params: idParams, body: reasonBody.extend({ approve: z.boolean() }) },
  ({ req, user, params, body }) => transaction(async (tx) => {
    const row = await tx.one("SELECT * FROM referrals WHERE id = $1 AND status = 'review' FOR UPDATE", [params.id])
    if (!row) throw conflict('This referral is not waiting for review.')
    const status = !body.approve ? 'rejected' : row.qualified_at ? 'rewarded' : 'pending'
    await tx.query('UPDATE referrals SET status = $2, decision_reason = $3, decided_by = $4 WHERE id = $1', [row.id, status, body.reason, user.id])
    if (status === 'rewarded') await rewardReferral(tx, row)
    if (status === 'rejected') await notify(tx, row.inviter_id, 'referral', { status }, `referral:${row.id}:rejected`)
    await audit(tx, req, `referral.${status}`, 'referral', row.id, body.reason)
    return { status }
  }))

// ── Settings, announcements and audit ──
// Every setting has a type, so a mistake in the admin panel cannot break the apps.
const SETTINGS = {
  subscriptions_enabled: z.boolean(), fotd_enabled: z.boolean(), fotd_rules: z.object({ en: text(5000), te: text(5000) }),
  fotd_cancel_cutoff_hours: z.number().int().min(0).max(720), fotd_min_account_age_days: z.number().int().min(0).max(365),
  post_moderation_mode: z.enum(['auto', 'flagged', 'queue']), blocked_words: z.array(text(60)).max(500), job_submissions_enabled: z.boolean(),
  referral_qualifying_event: z.enum(['onboarding', 'first_post']), referral_daily_review_threshold: z.number().int().min(1).max(1000),
  appeals_enabled: z.boolean(), terms_version: text(40), support_contact: text(200, 0),
}
r.get('/admin/settings', { summary: 'Platform settings', permission: 'settings' }, async () => ({ items: await db.many('SELECT * FROM app_settings ORDER BY key') }))
r.put('/admin/settings/:key', {
  summary: 'Change a setting', permission: 'settings', params: z.object({ key: z.enum(Object.keys(SETTINGS)) }), body: z.object({ value: z.unknown() }),
}, ({ req, params, body }) => transaction(async (tx) => {
  const value = SETTINGS[params.key].parse(body.value)
  const before = await tx.one('SELECT value FROM app_settings WHERE key = $1 FOR UPDATE', [params.key])
  const row = await tx.one('UPDATE app_settings SET value = $2 WHERE key = $1 RETURNING *', [params.key, JSON.stringify(value)])
  await audit(tx, req, 'setting.update', 'setting', params.key, '', { before: before.value, after: value })
  return row
}))

r.post('/admin/announcements', {
  summary: 'Send featured content to members who allow these notifications', permission: 'settings', limit: 'strict',
  body: z.object({ title: text(100, 3), message: text(250, 3), idempotency_key: text(100, 8) }),
}, ({ req, body }) => transaction(async (tx) => {
  const users = await tx.many("SELECT id FROM users WHERE status IN ('active','restricted') AND onboarded_at IS NOT NULL")
  await notify(tx, users.map((u) => u.id), 'featured', { title: body.title, message: body.message }, `featured:${body.idempotency_key}`)
  await audit(tx, req, 'announcement.send', 'announcement', body.idempotency_key, body.title)
  return { ok: true }
}))

r.get('/admin/audit-logs', {
  summary: 'Search the audit log', permission: 'audit', paginated: true,
  query: pageQuery.extend({ q: text(60, 0).optional(), target_id: text(60, 0).optional() }),
}, ({ query }) => {
  const f = filters().add('l.action ILIKE ?', like(query.q)).add('l.target_id = ?', query.target_id)
  return paginate(`SELECT l.*, p.display_name AS actor FROM audit_logs l LEFT JOIN user_profiles p ON p.user_id = l.actor_id ${f.sql} ORDER BY l.created_at DESC, l.id`, f.params, query)
})
