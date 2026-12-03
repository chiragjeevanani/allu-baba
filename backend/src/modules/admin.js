import { z } from 'zod'
import { db, lock, lockUser, transaction } from '../db/index.js'
import { releaseMedia } from '../lib/media.js'
import { notify } from '../lib/notify.js'
import { can, EDITOR_SCOPES } from '../lib/permissions.js'
import { VISIBLE_ACCOUNT } from '../lib/people.js'
import { addEntry, balanceOf, rewardReferral } from '../lib/points.js'
import { api } from '../lib/route.js'
import { audit, badRequest, byId, conflict, forbidden, id, idParams, like, notFound, pageQuery, paginate, paginatePipeline, randomCode, reasonBody, text, where } from '../lib/util.js'
import { revokeSessions } from './auth.js'
import { namesOf } from './moderation.js'
import { bookingStatus } from './payments.js'

const r = api('admin')
export default r.router
const DAY = 86_400_000

// ── Dashboard ──
const QUEUES = {
  reports: ['reports', () => db.count('reports', { status: { $ne: 'resolved' } })],
  content: ['content', async () => (await db.count('posts', { status: 'pending' })) + (await db.count('comments', { status: 'pending' }))],
  appeals: ['reports', () => db.count('appeals', { status: 'open' })],
  clubs: ['clubs', () => db.count('fan_clubs', { status: 'pending' })],
  club_admin_requests: ['clubs', () => db.count('club_admin_requests', { status: 'pending' })],
  jobs: ['jobs', () => db.count('jobs', { status: 'pending' })],
  news: ['news', () => db.count('news_articles', { status: 'pending_review' })],
  payment_exceptions: ['payments', () => db.count('payments', { exception: { $ne: null } })],
  refunds: ['payments', () => db.count('refunds', { status: { $in: ['requested', 'failed'] } })],
  referrals: ['points', () => db.count('referrals', { status: 'review' })],
  redemptions: ['points', () => db.count('points_redemptions', { status: 'requested' })],
  deletions: ['users', () => db.count('account_deletion_requests', { status: 'pending' })],
  grievances: ['grievances', () => db.count('grievances', { status: { $in: ['open', 'in_progress'] } })],
}
r.get('/admin/dashboard', { summary: 'Work waiting in the queues you can access. Super Admins also see totals.', permission: 'dashboard' }, async ({ user }) => {
  const queues = {}
  for (const [key, [permission, count]] of Object.entries(QUEUES)) if (can(user, permission)) queues[key] = await count()
  let totals = null
  if (can(user, '*')) {
    const now = new Date()
    const [members, newMembers, posts, subscribers, revenue] = await Promise.all([
      db.count('users', { status: { $ne: 'deleted' } }),
      db.count('users', { created_at: { $gt: new Date(now - 7 * DAY) } }),
      db.count('posts', { status: 'published', created_at: { $gt: new Date(now - 7 * DAY) } }),
      db.distinct('subscriptions', 'user_id', { status: 'active', starts_at: { $lte: now }, expires_at: { $gt: now } }),
      db.aggregate('payments', [{ $match: { status: 'paid', paid_at: { $gt: new Date(now - 30 * DAY) } } }, { $group: { _id: null, total: { $sum: '$amount' } } }]),
    ])
    totals = { members, new_members: newMembers, posts, subscribers: subscribers.length, revenue: revenue[0]?.total ?? 0 }
  }
  return { queues, totals }
})

// ── Users and roles ──
const maskPhone = (phone) => (phone ? `${phone.slice(0, 3)}••••••${phone.slice(-4)}` : null)

r.get('/admin/users', {
  summary: 'Search members by name, username or full phone number, and filter by status or designation', permission: 'users', paginated: true,
  query: pageQuery.extend({ q: text(80, 0).optional(), status: text(20, 0).optional(), designation_id: id.optional() }),
}, async ({ query }) => {
  const match = where({ status: query.status })
  if (query.designation_id) match.$and = [{ id: { $in: await db.distinct('user_profiles', 'user_id', { designation_id: query.designation_id }) } }]
  if (/^\+\d{8,15}$/.test(query.q ?? '')) match.phone = query.q
  else if (query.q) {
    const q = like(query.q)
    match.id = { $in: await db.distinct('user_profiles', 'user_id', { $or: [{ display_name: q }, { username: q }] }) }
  }
  return paginate('users', match, query, {
    map: async (rows) => {
      const ids = rows.map((u) => u.id)
      const [profiles, roles] = await Promise.all([db.find('user_profiles', { user_id: { $in: ids } }), db.find('user_roles', { user_id: { $in: ids } })])
      const designations = await byId('designations', profiles.map((p) => p.designation_id))
      return Promise.all(rows.map(async (u) => {
        const p = profiles.find((x) => x.user_id === u.id) ?? {}
        return {
          id: u.id, phone: maskPhone(u.phone), status: u.status, status_reason: u.status_reason ?? null, restricted_until: u.restricted_until ?? null,
          onboarded_at: u.onboarded_at ?? null, created_at: u.created_at, username: p.username, display_name: p.display_name, city: p.city, bio: p.bio,
          designation: designations.get(p.designation_id)?.name ?? null,
          roles: roles.filter((x) => x.user_id === u.id).map((x) => ({ role: x.role, scopes: x.scopes ?? [] })),
          report_count: await db.count('reports', { subject_user_id: u.id }),
        }
      }))
    },
  })
})

r.patch('/admin/users/:id/profile', {
  summary: 'Correct permitted profile fields, such as an offensive name', permission: 'users', params: idParams,
  body: reasonBody.extend({ display_name: text(60, 2).optional(), bio: text(300, 0).optional(), reset_username: z.boolean().optional(), remove_photo: z.boolean().optional() }),
}, ({ req, params, body }) => transaction(async (tx) => {
  const row = await tx.change('user_profiles', { user_id: params.id }, { $inc: { lock_version: 1 } })
  if (!row) throw notFound('Member')
  if (body.remove_photo) await releaseMedia(tx, row.avatar_media_id)
  const username = body.reset_username ? `fan_${randomCode(10).toLowerCase()}` : row.username
  await tx.update('user_profiles', { user_id: params.id }, {
    $set: { display_name: body.display_name ?? row.display_name, bio: body.bio ?? row.bio, username, username_lower: username.toLowerCase(), avatar_media_id: body.remove_photo ? null : row.avatar_media_id },
  })
  await audit(tx, req, 'user.edit_profile', 'user', params.id, body.reason, { fields: Object.keys(body).filter((k) => k !== 'reason') })
  await notify(tx, params.id, 'account', { message: `Your profile was updated: ${body.reason}` }, `profile_edit:${params.id}:${Date.now()}`)
  return { ok: true }
}))

/** Stops the platform from ever being left without a working Super Admin. The lock stops two changes racing. */
async function protectLastSuperAdmin(tx, userId) {
  await lock(tx, 'super_admins')
  const holders = await tx.distinct('user_roles', 'user_id', { role: 'super_admin' })
  const admins = await tx.distinct('users', 'id', { id: { $in: holders }, status: 'active' })
  if (admins.length === 1 && admins[0] === userId) throw conflict('This is the only Super Admin. Add another one first.', 'LAST_SUPER_ADMIN')
}

r.post('/admin/users/:id/status', {
  summary: 'Activate, restrict or suspend an account', permission: 'users', params: idParams,
  body: reasonBody.extend({ status: z.enum(['active', 'restricted', 'suspended']), days: z.number().int().min(1).max(365).optional() }),
}, ({ req, user, params, body }) => transaction(async (tx) => {
  if (params.id === user.id) throw forbidden('You cannot change the status of your own account.')
  if (body.status !== 'active') await protectLastSuperAdmin(tx, params.id)
  const until = body.status === 'restricted' && body.days ? new Date(Date.now() + body.days * DAY) : null
  const row = await tx.change('users', { id: params.id, status: { $ne: 'deleted' } }, { $set: { status: body.status, status_reason: body.reason, restricted_until: until } })
  if (!row) throw notFound('Member')
  if (body.status === 'suspended') await revokeSessions(tx, row.id, 'suspended')
  const action = { active: 'restore', restricted: 'restrict', suspended: 'suspend' }[body.status]
  const saved = await tx.insert('moderation_actions', { report_id: null, actor_id: user.id, subject_user_id: row.id, target_type: 'profile', target_id: row.id, action, reason: body.reason })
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
  const target = await lockUser(tx, params.id)
  if (target?.status !== 'active') throw badRequest('Only active members can have staff roles.')
  await tx.removeMany('user_roles', { user_id: params.id })
  for (const x of body.roles) await tx.insert('user_roles', { user_id: params.id, role: x.role, scopes: x.role === 'editor' ? x.scopes : [], granted_by: user.id })
  if (!body.roles.length) {
    await tx.updateMany('user_sessions', { user_id: params.id, client: 'admin', revoked_at: null }, { $set: { revoked_at: new Date(), revoke_reason: 'role_removed' } })
  }
  await audit(tx, req, 'user.set_roles', 'user', params.id, body.reason, { roles: body.roles })
  return { roles: body.roles }
}))

r.get('/admin/moderators', { summary: 'People who can be assigned reports', permission: 'reports' }, async () => {
  const holders = await db.distinct('user_roles', 'user_id', { role: { $in: ['moderator', 'super_admin'] } })
  const active = await db.distinct('users', 'id', { id: { $in: holders }, status: 'active' })
  const people = await db.find('user_profiles', { user_id: { $in: active } }, { sort: { display_name: 1 } })
  return { items: people.map((p) => ({ id: p.user_id, name: p.display_name })) }
})

// ── Account deletion ──
const RETAINED = 'Payment, refund, subscription, booking and points records, and the security audit history. None of these include the name, phone number or profile.'

/** Payments that must be settled before an account can be deleted. */
async function openPayments(userId, tx = db) {
  const payments = await tx.find('payments', { user_id: userId })
  const refunds = await tx.find('refunds', { payment_id: { $in: payments.map((p) => p.id) } })
  return payments.filter((p) => ['created', 'pending', 'disputed'].includes(p.status) || p.exception != null
    || refunds.some((x) => x.payment_id === p.id && ['requested', 'processing', 'failed'].includes(x.status)))
}

r.get('/admin/deletions', { summary: 'Account deletion requests', permission: 'users', query: pageQuery.extend({ status: text(20, 0).optional() }), paginated: true }, ({ query }) =>
  paginatePipeline('account_deletion_requests', [
    { $match: where({ status: query.status }) },
    { $addFields: { waiting: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] } } },
    { $sort: { waiting: -1, created_at: 1, id: 1 } },
    { $project: { waiting: 0, pending_key: 0 } },
  ], query, {
    map: async (rows) => {
      const names = await namesOf(rows.map((d) => d.user_id))
      return Promise.all(rows.map(async (d) => ({
        ...d, member: names.get(d.user_id), payment_count: await db.count('payments', { user_id: d.user_id }), open_payments: (await openPayments(d.user_id)).length,
      })))
    },
  }))

r.post('/admin/deletions/:id/complete', {
  summary: 'Permanently de-identify an account after checking what must be kept. Cannot be undone.', permission: 'users', params: idParams, body: reasonBody,
}, ({ req, user, params, body }) => transaction(async (tx) => {
  const ref = await tx.one('account_deletion_requests', { id: params.id })
  if (!ref) throw notFound('Deletion request')
  const userId = ref.user_id
  await protectLastSuperAdmin(tx, userId)
  const account = await lockUser(tx, userId)
  const request = await tx.one('account_deletion_requests', { id: params.id, status: 'pending' })
  if (!request) throw conflict('This request is no longer pending.')
  if ((await openPayments(userId, tx)).length) throw conflict('Settle open payments, refunds and disputes first.', 'OPEN_PAYMENTS')

  await tx.updateMany('fan_of_day_bookings', { user_id: userId, status: { $in: ['held', 'confirmed'] } }, bookingStatus('cancelled', null, { status_reason: 'Account deleted' }))
  await tx.updateMany('fan_of_day_bookings', { user_id: userId }, { $set: { message: '' } })
  await tx.updateMany('subscriptions', { user_id: userId, status: { $in: ['pending', 'active'] } }, { $set: { status: 'cancelled' } })
  await tx.updateMany('jobs', { submitted_by: userId, status: { $in: ['pending', 'approved', 'correction_requested'] } }, { $set: { status: 'closed' } })
  await tx.updateMany('jobs', { submitted_by: userId }, { $set: { organisation: 'Removed', description: 'Removed', apply_method: 'email', apply_value: 'removed' } })
  await tx.updateMany('media_assets', { owner_id: userId, purpose: { $in: ['avatar', 'post'] } }, { $set: { status: 'removed' } })
  // Evidence is cleared here. The report, its decision and the moderation history remain.
  await tx.updateMany('reports', { subject_user_id: userId }, { $set: { evidence: {} } })
  await tx.updateMany('reports', { reporter_id: userId }, { $set: { details: '' } })
  await tx.updateMany('grievances', { user_id: userId, status: { $in: ['resolved', 'rejected'] } }, { $set: { name: 'Deleted', contact: 'Deleted', description: 'Deleted', content_url: '' } })
  // Their posts go completely, with everything attached to them, as the database used to do on its own.
  const postIds = await tx.distinct('posts', 'id', { author_id: userId })
  const commentsOnPosts = await tx.distinct('comments', 'id', { post_id: { $in: postIds } })
  await tx.removeMany('reactions', { $or: [{ post_id: { $in: postIds } }, { comment_id: { $in: commentsOnPosts } }] })
  for (const collection of ['post_media', 'post_hashtags', 'saved_posts', 'comments']) await tx.removeMany(collection, { post_id: { $in: postIds } })
  await tx.removeMany('posts', { id: { $in: postIds } })
  await tx.updateMany('comments', { author_id: userId }, { $set: { body: '', status: 'removed', moderation_note: 'Deleted by author' } })
  for (const [collection, field] of [
    ['reactions', 'user_id'], ['saved_posts', 'user_id'], ['job_applications', 'user_id'], ['follows', 'follower_id'], ['follows', 'followee_id'], ['blocks', 'blocker_id'], ['blocks', 'blocked_id'],
    ['user_favourites', 'user_id'], ['user_job_interests', 'user_id'], ['fan_club_members', 'user_id'], ['club_admin_requests', 'user_id'],
    ['notifications', 'user_id'], ['notification_preferences', 'user_id'], ['user_roles', 'user_id'], ['device_tokens', 'user_id'], ['user_sessions', 'user_id'],
  ]) await tx.removeMany(collection, { [field]: userId })
  if (account.phone) await tx.removeMany('otp_challenges', { phone: account.phone })
  const username = `deleted_${randomCode(12).toLowerCase()}`
  await tx.update('user_profiles', { user_id: userId }, {
    $set: {
      username, username_lower: username, display_name: 'Deleted member', bio: '', city: '', gender: null, avatar_media_id: null, interests: [], is_private: true,
      show_city: false, fan_of_celebrity_id: null, instagram_url: null, youtube_url: null,
    },
  })
  await tx.update('users', { id: userId }, { $set: { phone: null, status: 'deleted', status_reason: null, deleted_at: new Date() } })
  await tx.update('account_deletion_requests', { id: request.id }, {
    $set: { status: 'completed', reason: '', retained_records: RETAINED, processed_by: user.id, processed_at: new Date() }, $unset: { pending_key: '' },
  })
  await audit(tx, req, 'account.deleted', 'user', userId, body.reason, { retained: RETAINED })
  return { status: 'completed', retained_records: RETAINED }
}))

// ── Points and referrals ──
r.get('/admin/points-rules', { summary: 'Rules for earning points', permission: 'points' }, async () => ({ items: await db.find('points_rules', {}, { sort: { key: 1 } }) }))
r.patch('/admin/points-rules/:key', {
  summary: 'Change a points rule. Points already earned do not change.', permission: 'points', params: z.object({ key: text(60) }),
  body: z.object({ points: z.number().int().min(0).max(100_000), daily_limit: z.number().int().min(1).max(1000), expiry_days: z.number().int().min(1).max(3650).nullable(), is_active: z.boolean() }),
}, ({ req, params, body }) => transaction(async (tx) => {
  const row = await tx.change('points_rules', { key: params.key }, { $set: body })
  if (!row) throw notFound('Rule')
  await audit(tx, req, 'points_rule.update', 'points_rule', params.key, '', body)
  return row
}))

r.get('/admin/points-ledger', { summary: 'Points ledger, optionally for one member', permission: 'points', query: pageQuery.extend({ user_id: id.optional() }), paginated: true }, async ({ query }) => {
  const page = await paginate('points_ledger', where({ user_id: query.user_id }), query, {
    map: async (rows) => {
      const [names, reversed] = await Promise.all([
        namesOf(rows.flatMap((x) => [x.user_id, x.actor_id])), db.distinct('points_ledger', 'reverses_id', { reverses_id: { $in: rows.map((x) => x.id) } }),
      ])
      return rows.map((x) => ({ ...x, member: names.get(x.user_id), actor: names.get(x.actor_id) ?? null, reversed: reversed.includes(x.id) }))
    },
  })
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
    const entry = await tx.one('points_ledger', { id: params.id })
    if (!entry) throw notFound('Entry')
    if (entry.reverses_id) throw conflict('A reversal cannot be reversed. Make an adjustment instead.')
    if (entry.entry_type === 'redeemed') throw conflict('Reject the redemption to return these points.')
    const row = await reverse(tx, entry, user, body.reason)
    await audit(tx, req, 'points.reverse', 'points_ledger', entry.id, body.reason, { delta: row.delta })
    return row
  }))

r.get('/admin/redemptions', { summary: 'Reward requests', permission: 'points', query: pageQuery.extend({ status: text(20, 0).optional() }), paginated: true }, ({ query }) =>
  paginatePipeline('points_redemptions', [
    { $match: where({ status: query.status }) },
    { $addFields: { waiting: { $cond: [{ $eq: ['$status', 'requested'] }, 1, 0] } } },
    { $sort: { waiting: -1, created_at: 1, id: 1 } },
    { $project: { waiting: 0 } },
  ], query, {
    map: async (rows) => {
      const [rewards, names] = await Promise.all([byId('points_rewards', rows.map((d) => d.reward_id)), namesOf(rows.map((d) => d.user_id))])
      return rows.map((d) => ({ ...d, reward: rewards.get(d.reward_id)?.name, member: names.get(d.user_id) }))
    },
  }))
r.post('/admin/redemptions/:id/decision', { summary: 'Mark a reward as sent, or reject it and return the points', permission: 'points', params: idParams, body: reasonBody.extend({ approve: z.boolean() }) },
  ({ req, user, params, body }) => transaction(async (tx) => {
    const row = await tx.change('points_redemptions', { id: params.id, status: 'requested' },
      { $set: { status: body.approve ? 'fulfilled' : 'rejected', note: body.reason, processed_by: user.id } })
    if (!row) throw conflict('This request has already been handled.')
    if (!body.approve) await reverse(tx, await tx.one('points_ledger', { id: row.ledger_id }), user, body.reason)
    await audit(tx, req, `redemption.${row.status}`, 'redemption', row.id, body.reason)
    return { status: row.status }
  }))

r.get('/admin/referrals', { summary: 'Referrals and why any were flagged', permission: 'points', query: pageQuery.extend({ status: text(20, 0).optional() }), paginated: true }, ({ query }) =>
  paginatePipeline('referrals', [
    { $match: where({ status: query.status }) },
    { $addFields: { waiting: { $cond: [{ $eq: ['$status', 'review'] }, 1, 0] } } },
    { $sort: { waiting: -1, created_at: -1, id: 1 } },
    { $project: { waiting: 0 } },
  ], query, {
    map: async (rows) => {
      const names = await namesOf(rows.flatMap((f) => [f.inviter_id, f.invitee_id]))
      return rows.map((f) => ({ ...f, inviter: names.get(f.inviter_id), invitee: names.get(f.invitee_id) }))
    },
  }))
r.post('/admin/referrals/:id/decision', { summary: 'Approve or reject a flagged referral. The reward is only given once the friend qualifies.', permission: 'points', params: idParams, body: reasonBody.extend({ approve: z.boolean() }) },
  ({ req, user, params, body }) => transaction(async (tx) => {
    const row = await tx.one('referrals', { id: params.id, status: 'review' })
    if (!row) throw conflict('This referral is not waiting for review.')
    const status = !body.approve ? 'rejected' : row.qualified_at ? 'rewarded' : 'pending'
    // Matching the status makes the decision happen once, even if two admins act at the same moment.
    if (!(await tx.change('referrals', { id: row.id, status: 'review' }, { $set: { status, decision_reason: body.reason, decided_by: user.id } }))) {
      throw conflict('This referral is not waiting for review.')
    }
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
  club_posting_requires_subscription: z.boolean(), super_hide_daily_limit: z.number().int().min(0).max(500),
  job_posting_requires_subscription: z.boolean(), job_contact_requires_subscription: z.boolean(), job_alerts_require_subscription: z.boolean(), club_creation_requires_subscription: z.boolean(),
  fotd_subscription_discount_percent: z.number().int().min(0).max(90),
}
r.get('/admin/settings', { summary: 'Platform settings', permission: 'settings' }, async () => ({ items: await db.find('app_settings', {}, { sort: { key: 1 } }) }))
r.put('/admin/settings/:key', {
  summary: 'Change a setting', permission: 'settings', params: z.object({ key: z.enum(Object.keys(SETTINGS)) }), body: z.object({ value: z.unknown() }),
}, ({ req, params, body }) => transaction(async (tx) => {
  const value = SETTINGS[params.key].parse(body.value)
  const before = await tx.one('app_settings', { key: params.key })
  const row = await tx.change('app_settings', { key: params.key }, { $set: { value } })
  if (!row) throw notFound('Setting')
  await audit(tx, req, 'setting.update', 'setting', params.key, '', { before: before?.value, after: value })
  return row
}))

r.post('/admin/announcements', {
  summary: 'Send featured content to members who allow these notifications', permission: 'settings', limit: 'strict',
  body: z.object({ title: text(100, 3), message: text(250, 3), idempotency_key: text(100, 8) }),
}, ({ req, body }) => transaction(async (tx) => {
  const users = await tx.distinct('users', 'id', VISIBLE_ACCOUNT)
  await notify(tx, users, 'featured', { title: body.title, message: body.message }, `featured:${body.idempotency_key}`)
  await audit(tx, req, 'announcement.send', 'announcement', body.idempotency_key, body.title)
  return { ok: true }
}))

r.get('/admin/audit-logs', {
  summary: 'Search the audit log', permission: 'audit', paginated: true,
  query: pageQuery.extend({ q: text(60, 0).optional(), target_id: text(60, 0).optional() }),
}, ({ query }) => paginate('audit_logs', where({ action: like(query.q), target_id: query.target_id }), query, {
  map: async (rows) => {
    const names = await namesOf(rows.map((x) => x.actor_id))
    return rows.map((x) => ({ ...x, actor: names.get(x.actor_id) ?? null }))
  },
}))
