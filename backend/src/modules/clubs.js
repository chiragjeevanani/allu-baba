import { z } from 'zod'
import { db, transaction } from '../db/index.js'
import { attachMedia, publicMediaUrl, releaseMedia } from '../lib/media.js'
import { notify } from '../lib/notify.js'
import { api } from '../lib/route.js'
import { currentSubscription } from './payments.js'
import { audit, badRequest, conflict, filters, forbidden, id, idParams, like, notFound, pageQuery, paginate, reasonBody, setting, text } from '../lib/util.js'

const r = api('fan-clubs')
export default r.router

export const CLUB_PERMISSIONS = ['publish', 'members', 'content']
const CLUB = `SELECT c.id, c.name, c.description, c.rules, c.category, c.celebrity_id, c.movie_id, c.cover_media_id, c.visibility, c.status, c.is_official, c.review_reason, c.created_at,
  (SELECT count(*) FROM fan_club_members m WHERE m.club_id = c.id AND m.status = 'active') AS member_count,
  (SELECT jsonb_build_object('role', m.role, 'status', m.status, 'permissions', m.permissions) FROM fan_club_members m WHERE m.club_id = c.id AND m.user_id = $1) AS membership
  FROM fan_clubs c`
const toClub = ({ cover_media_id: cover, ...c }) => ({ ...c, cover_url: publicMediaUrl(cover) })

const SUPER_NOTE = 'Hidden by a super member: '
const ADMIN_NOTE = 'Hidden by a club admin: '

async function getClub(user, clubId) {
  const row = await db.one(`${CLUB} WHERE c.id = $2 AND (c.status = 'approved' OR c.created_by = $1)`, [user?.id ?? null, clubId])
  if (!row) throw notFound('Fan club')
  // Tells the apps which buttons to show. The API checks these again when they're used.
  const plan = user && await currentSubscription(user.id)
  const member = row.membership?.status === 'active'
  const admin = member && row.membership.role === 'admin'
  const required = await setting('club_posting_requires_subscription')
  return { ...toClub(row), viewer: { can_post: member && (admin || !required || Boolean(plan?.can_post_in_clubs)), can_hide: member && !admin && Boolean(plan?.can_hide_club_posts) } }
}

/** Confirms that the caller is an active admin of this exact club, with the permission needed. */
async function requireClubAdmin(tx, user, clubId, permission) {
  const row = await tx.one(
    `SELECT c.name FROM fan_club_members m JOIN fan_clubs c ON c.id = m.club_id WHERE m.club_id = $1 AND m.user_id = $2
       AND m.role = 'admin' AND m.status = 'active' AND $3 = ANY(m.permissions) AND c.status = 'approved'`, [clubId, user.id, permission])
  if (!row) throw forbidden('You do not have permission to manage this in the club.')
  return row
}

r.get('/fan-clubs', {
  summary: 'Browse clubs, or only the ones you belong to', paginated: true,
  query: pageQuery.extend({ q: text(80, 0).optional(), category: z.enum(['celebrity', 'film', 'topic']).optional(), mine: z.enum(['true', 'false']).optional() }),
}, async ({ user, query }) => {
  const f = filters([user?.id ?? null]).add('(c.name ILIKE ? OR c.description ILIKE ?)', like(query.q)).add('c.category = ?', query.category)
  if (query.mine === 'true') f.raw("((c.status <> 'suspended' AND c.created_by = $1) OR (c.status = 'approved' AND EXISTS (SELECT 1 FROM fan_club_members m WHERE m.club_id = c.id AND m.user_id = $1 AND m.status IN ('active','pending'))))")
  else f.raw("c.status = 'approved'")
  const page = await paginate(`${CLUB} ${f.sql} ORDER BY member_count DESC, c.name, c.id`, f.params, query)
  return { ...page, items: page.items.map(toClub) }
})

r.get('/fan-clubs/:id', { summary: 'View a club. Posts in private clubs are only shown to members.', params: idParams }, ({ user, params }) => getClub(user, params.id))

r.post('/fan-clubs', {
  summary: 'Request a new club. A Super Admin must approve it.', auth: 'contributor', limit: 'strict', status: 201,
  body: z.object({
    name: text(80, 3), description: text(1000, 10), rules: text(2000, 0).default(''), category: z.enum(['celebrity', 'film', 'topic']),
    celebrity_id: id.optional(), movie_id: id.optional(), visibility: z.enum(['public', 'private']).default('public'), cover_media_id: id.optional(),
  }),
}, async ({ user, body }) => {
  const club = await transaction(async (tx) => {
    if (await tx.one("SELECT 1 FROM fan_clubs WHERE lower(name) = lower($1) AND status <> 'rejected'", [body.name])) throw conflict('A club with this name already exists.', 'CLUB_EXISTS')
    const { pending } = await tx.one("SELECT count(*) AS pending FROM fan_clubs WHERE created_by = $1 AND status = 'pending'", [user.id])
    if (pending >= 3) throw conflict('You already have 3 clubs waiting for approval.')
    await attachMedia(tx, user.id, body.cover_media_id, 'club_cover')
    return tx.one(
      `INSERT INTO fan_clubs (name, description, rules, category, celebrity_id, movie_id, visibility, cover_media_id, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [body.name, body.description, body.rules, body.category, body.celebrity_id, body.movie_id, body.visibility, body.cover_media_id, user.id])
  })
  return getClub(user, club.id)
})

r.put('/fan-clubs/:id/membership', { summary: 'Join a public club, or ask to join a private one', auth: 'member', params: idParams }, ({ user, params }) => transaction(async (tx) => {
  const club = await tx.one("SELECT id, name, visibility FROM fan_clubs WHERE id = $1 AND status = 'approved' FOR SHARE", [params.id])
  if (!club) throw notFound('Fan club')
  const status = club.visibility === 'public' ? 'active' : 'pending'
  const current = await tx.one('SELECT status FROM fan_club_members WHERE club_id = $1 AND user_id = $2 FOR UPDATE', [club.id, user.id])
  if (current?.status === 'banned') throw forbidden('You cannot join this club.')
  if (current?.status === 'active' || current?.status === status) return { status: current.status }
  const row = await tx.one(
    `INSERT INTO fan_club_members (club_id, user_id, status) VALUES ($1,$2,$3)
     ON CONFLICT (club_id, user_id) DO UPDATE SET status = EXCLUDED.status WHERE fan_club_members.status IN ('pending','rejected') RETURNING updated_at`, [club.id, user.id, status])
  if (!row) throw conflict('Your membership has just changed. Please refresh.')
  if (status === 'pending') {
    const admins = await tx.many("SELECT user_id FROM fan_club_members WHERE club_id = $1 AND role = 'admin' AND status = 'active' AND 'members' = ANY(permissions)", [club.id])
    const { display_name: name } = await tx.one('SELECT display_name FROM user_profiles WHERE user_id = $1', [user.id])
    await notify(tx, admins.map((x) => x.user_id), 'club_join_request', { name, club: club.name, clubId: club.id }, `join:${club.id}:${user.id}:${row.updated_at.getTime()}`)
  }
  return { status }
}))

r.del('/fan-clubs/:id/membership', { summary: 'Leave a club or cancel your join request', auth: 'member', params: idParams }, ({ req, user, params }) => transaction(async (tx) => {
  // Bans stay on record, so leaving and rejoining cannot get around them.
  const row = await tx.one("DELETE FROM fan_club_members WHERE club_id = $1 AND user_id = $2 AND status IN ('active','pending') RETURNING role", [params.id, user.id])
  if (!row) throw notFound('Membership')
  if (row.role === 'admin') await audit(tx, req, 'club.admin_left', 'club', params.id)
}))

r.get('/fan-clubs/:id/members', {
  summary: 'List members. Private lists need membership. Pending and banned lists need the members permission.',
  auth: 'member', params: idParams, query: pageQuery.extend({ status: z.enum(['active', 'pending', 'banned']).default('active') }), paginated: true,
}, async ({ user, params, query }) => {
  const club = await getClub(user, params.id)
  if (query.status !== 'active') await requireClubAdmin(db, user, params.id, 'members')
  else if (club.visibility === 'private' && club.membership?.status !== 'active') throw forbidden('Only members can see this list.')
  const page = await paginate(
    `SELECT m.role, m.status, m.permissions, p.user_id AS id, p.username, p.display_name, p.avatar_media_id
     FROM fan_club_members m JOIN user_profiles p ON p.user_id = m.user_id JOIN users u ON u.id = m.user_id
     WHERE m.club_id = $1 AND m.status = $2 AND u.status IN ('active','restricted') ORDER BY m.role, m.created_at, m.user_id`, [params.id, query.status], query)
  return { ...page, items: page.items.map(({ avatar_media_id: av, ...m }) => ({ ...m, avatar_url: publicMediaUrl(av) })) }
})

r.post('/fan-clubs/:id/members/:userId', {
  summary: 'Accept, decline, remove, ban or unban a member. Club admins cannot act on other admins.', auth: 'contributor',
  params: z.object({ id, userId: id }), body: z.object({ action: z.enum(['approve', 'reject', 'remove', 'ban', 'unban']), reason: text(300, 0).default('') }),
}, ({ req, user, params, body }) => transaction(async (tx) => {
  const club = await requireClubAdmin(tx, user, params.id, 'members')
  const from = { approve: ['pending'], reject: ['pending'], remove: ['active'], ban: ['active', 'pending'], unban: ['banned'] }[body.action]
  const to = { approve: 'active', reject: 'rejected', ban: 'banned' }[body.action]
  const keys = [params.id, params.userId, from]
  const match = "WHERE club_id = $1 AND user_id = $2 AND status = ANY($3) AND role = 'member'"
  const row = to
    ? await tx.one(`UPDATE fan_club_members SET status = $4 ${match} RETURNING updated_at`, [...keys, to])
    : await tx.one(`DELETE FROM fan_club_members ${match} RETURNING updated_at`, keys)
  if (!row) throw conflict('This member cannot be changed that way.')
  if (body.action === 'approve' || body.action === 'reject') {
    await notify(tx, params.userId, body.action === 'approve' ? 'club_joined' : 'club_join_rejected', { club: club.name, clubId: params.id }, `member:${params.id}:${params.userId}:${row.updated_at.getTime()}`)
  }
  await audit(tx, req, `club.member_${body.action}`, 'club', params.id, body.reason, { userId: params.userId })
  return { status: to ?? 'none' }
}))

r.post('/fan-clubs/:id/posts/:postId/moderate', {
  summary: 'Hide or restore a post in your club', auth: 'contributor', params: z.object({ id, postId: id }), body: reasonBody.extend({ action: z.enum(['hide', 'restore']) }),
}, ({ req, user, params, body }) => transaction(async (tx) => {
  await requireClubAdmin(tx, user, params.id, 'content')
  // Club admins can restore what club admins or super members hid, never a platform moderator's decision.
  const row = body.action === 'hide'
    ? await tx.one("UPDATE posts SET status = 'hidden', moderation_note = $3 WHERE id = $1 AND club_id = $2 AND status = 'published' RETURNING author_id", [params.postId, params.id, ADMIN_NOTE + body.reason])
    : await tx.one("UPDATE posts SET status = 'published', moderation_note = NULL WHERE id = $1 AND club_id = $2 AND status = 'hidden' AND (moderation_note LIKE $3 OR moderation_note LIKE $4) RETURNING author_id",
      [params.postId, params.id, `${ADMIN_NOTE}%`, `${SUPER_NOTE}%`])
  if (!row) throw notFound('Post')
  const action = await tx.one("INSERT INTO moderation_actions (actor_id, subject_user_id, target_type, target_id, action, reason) VALUES ($1,$2,'post',$3,$4,$5) RETURNING id",
    [user.id, row.author_id, params.postId, body.action, body.reason])
  await notify(tx, row.author_id, 'moderation', { action: body.action, reason: body.reason, actionId: action.id }, `moderation:${action.id}`)
  await audit(tx, req, `club.post_${body.action}`, 'post', params.postId, body.reason, { clubId: params.id })
  return { ok: true }
}))

r.post('/fan-clubs/:id/posts/:postId/super-hide', {
  summary: "Super members can hide other members' posts in their clubs. The author is told and can appeal, and club admins can restore it.", auth: 'contributor',
  limit: 'strict', params: z.object({ id, postId: id }), body: reasonBody,
}, ({ req, user, params, body }) => transaction(async (tx) => {
  if (!(await currentSubscription(user.id, tx))?.can_hide_club_posts) throw forbidden('Only super members can hide posts.', 'SUBSCRIPTION_REQUIRED')
  const member = await tx.one(
    "SELECT m.role FROM fan_club_members m JOIN fan_clubs c ON c.id = m.club_id WHERE m.club_id = $1 AND m.user_id = $2 AND m.status = 'active' AND c.status = 'approved'", [params.id, user.id])
  if (!member) throw forbidden('Join this club first.')
  const { today } = await tx.one(
    "SELECT count(*) AS today FROM moderation_actions WHERE actor_id = $1 AND action = 'super_hide' AND created_at > now() - interval '1 day'", [user.id])
  if (today >= await setting('super_hide_daily_limit', tx)) throw forbidden('You have hidden the most posts allowed today.', 'HIDE_LIMIT')
  // Super members can't hide their own posts, a club admin's posts or a staff member's posts.
  const row = await tx.one(
    `UPDATE posts p SET status = 'hidden', moderation_note = $4 WHERE p.id = $1 AND p.club_id = $2 AND p.status = 'published' AND p.author_id <> $3
       AND NOT EXISTS (SELECT 1 FROM fan_club_members m WHERE m.club_id = p.club_id AND m.user_id = p.author_id AND m.role = 'admin')
       AND NOT EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = p.author_id) RETURNING author_id`, [params.postId, params.id, user.id, SUPER_NOTE + body.reason])
  if (!row) throw forbidden('You cannot hide this post.')
  const action = await tx.one("INSERT INTO moderation_actions (actor_id, subject_user_id, target_type, target_id, action, reason) VALUES ($1,$2,'post',$3,'super_hide',$4) RETURNING id",
    [user.id, row.author_id, params.postId, body.reason])
  await notify(tx, row.author_id, 'moderation', { action: 'hide', reason: body.reason, actionId: action.id }, `moderation:${action.id}`)
  await audit(tx, req, 'club.post_super_hide', 'post', params.postId, body.reason, { clubId: params.id })
  return { ok: true }
}))

r.get('/fan-clubs/:id/hidden-posts', { summary: 'Posts hidden by club admins or super members', auth: 'contributor', params: idParams, query: pageQuery, paginated: true }, async ({ user, params, query }) => {
  await requireClubAdmin(db, user, params.id, 'content')
  return paginate(
    `SELECT p.id, p.body, p.kind, p.moderation_note, p.created_at, x.display_name AS author FROM posts p JOIN user_profiles x ON x.user_id = p.author_id
     WHERE p.club_id = $1 AND p.status = 'hidden' AND (p.moderation_note LIKE $2 OR p.moderation_note LIKE $3) ORDER BY p.created_at DESC, p.id`, [params.id, `${ADMIN_NOTE}%`, `${SUPER_NOTE}%`], query)
})

r.post('/fan-clubs/:id/admin-requests', { summary: 'Ask to become a club admin. A Super Admin decides.', auth: 'contributor', limit: 'strict', status: 201, params: idParams, body: z.object({ message: text(500, 0).default('') }) },
  async ({ user, params, body }) => {
    const member = await db.one(
      `SELECT m.role FROM fan_club_members m JOIN fan_clubs c ON c.id = m.club_id WHERE m.club_id = $1 AND m.user_id = $2 AND m.status = 'active' AND c.status = 'approved'`, [params.id, user.id])
    if (!member) throw forbidden('Join this club first.')
    if (member.role === 'admin') throw conflict('You are already an admin of this club.')
    const row = await db.one('INSERT INTO club_admin_requests (club_id, user_id, message) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id, status', [params.id, user.id, body.message])
    if (!row) throw conflict('Your request is already waiting for review.')
    return row
  })

// ── Super Admin ──
const a = api('admin')
export const clubsAdminRouter = a.router

a.post('/admin/clubs', {
  summary: "Create a star's official fan club. Fans who chose this star join it straight away.", permission: 'clubs', status: 201,
  body: z.object({ celebrity_id: id, name: text(80, 3), description: text(1000, 10), rules: text(2000, 0).default(''), cover_media_id: id.nullish() }),
}, ({ req, user, body }) => transaction(async (tx) => {
  if (!(await tx.one('SELECT 1 FROM celebrities WHERE id = $1', [body.celebrity_id]))) throw notFound('Celebrity')
  if (body.cover_media_id) await attachMedia(tx, user.id, body.cover_media_id, 'catalogue')
  const club = await tx.one(
    `INSERT INTO fan_clubs (name, description, rules, category, celebrity_id, cover_media_id, visibility, status, is_official, created_by, reviewed_by, reviewed_at)
     VALUES ($1,$2,$3,'celebrity',$4,$5,'public','approved',true,$6,$6,now()) RETURNING id`,
    [body.name, body.description, body.rules, body.celebrity_id, body.cover_media_id ?? null, user.id])
  const joined = await tx.many(
    `INSERT INTO fan_club_members (club_id, user_id, status) SELECT $1, p.user_id, 'active' FROM user_profiles p JOIN users u ON u.id = p.user_id
     WHERE p.fan_of_celebrity_id = $2 AND u.status <> 'deleted' ON CONFLICT DO NOTHING RETURNING user_id`, [club.id, body.celebrity_id])
  await audit(tx, req, 'club.create_official', 'club', club.id, '', { celebrityId: body.celebrity_id, joined: joined.length })
  return { id: club.id, joined: joined.length }
}))

a.get('/admin/clubs', { summary: 'List clubs of any status', permission: 'clubs', query: pageQuery.extend({ status: text(20, 0).optional(), q: text(80, 0).optional() }), paginated: true }, async ({ query }) => {
  const f = filters().add('c.status = ?', query.status).add('c.name ILIKE ?', like(query.q))
  const page = await paginate(
    `SELECT c.*, p.display_name AS creator, (SELECT count(*) FROM fan_club_members m WHERE m.club_id = c.id AND m.status = 'active') AS member_count
     FROM fan_clubs c JOIN user_profiles p ON p.user_id = c.created_by ${f.sql} ORDER BY (c.status = 'pending') DESC, c.created_at DESC, c.id`, f.params, query)
  return { ...page, items: page.items.map((c) => ({ ...c, cover_url: publicMediaUrl(c.cover_media_id) })) }
})

const setAdmin = (tx, clubId, userId, permissions) => tx.query(
  `INSERT INTO fan_club_members (club_id, user_id, role, status, permissions) VALUES ($1,$2,'admin','active',$3)
   ON CONFLICT (club_id, user_id) DO UPDATE SET role = 'admin', status = 'active', permissions = EXCLUDED.permissions`, [clubId, userId, permissions])

a.post('/admin/clubs/:id/status', {
  summary: 'Approve, reject, suspend or reinstate a club. Approving a new one makes its creator a club admin.', permission: 'clubs',
  params: idParams, body: reasonBody.extend({ status: z.enum(['approved', 'rejected', 'suspended']) }),
}, ({ req, user, params, body }) => transaction(async (tx) => {
  const club = await tx.one('SELECT * FROM fan_clubs WHERE id = $1 FOR UPDATE', [params.id])
  if (!club) throw notFound('Fan club')
  const allowed = { pending: ['approved', 'rejected'], approved: ['suspended'], suspended: ['approved'], rejected: [] }[club.status]
  if (!allowed.includes(body.status)) throw conflict(`A club that is ${club.status} cannot be changed to ${body.status}.`)
  await tx.query('UPDATE fan_clubs SET status = $2, review_reason = $3, reviewed_by = $4, reviewed_at = now() WHERE id = $1', [club.id, body.status, body.reason, user.id])
  if (club.status === 'pending') {
    if (body.status === 'approved') await setAdmin(tx, club.id, club.created_by, CLUB_PERMISSIONS)
    else await releaseMedia(tx, club.cover_media_id)
    if (body.status === 'rejected') await tx.query('UPDATE fan_clubs SET cover_media_id = NULL WHERE id = $1', [club.id])
    await notify(tx, club.created_by, body.status === 'approved' ? 'club_approved' : 'club_rejected', { club: club.name, clubId: club.id, reason: body.reason }, `club:${club.id}:${body.status}`)
  }
  await audit(tx, req, `club.${body.status}`, 'club', club.id, body.reason)
  return { status: body.status }
}))

a.get('/admin/clubs/:id/members', { summary: 'List club members and their permissions', permission: 'clubs', params: idParams, query: pageQuery, paginated: true }, ({ params, query }) => paginate(
  `SELECT m.user_id AS id, m.role, m.status, m.permissions, p.display_name, p.username FROM fan_club_members m JOIN user_profiles p ON p.user_id = m.user_id
   WHERE m.club_id = $1 ORDER BY m.role, m.created_at, m.user_id`, [params.id], query))

a.put('/admin/clubs/:id/members/:userId', {
  summary: 'Make someone a club admin, set their permissions, or make them a member again', permission: 'clubs',
  params: z.object({ id, userId: id }),
  body: reasonBody.extend({ role: z.enum(['member', 'admin', 'removed']), permissions: z.array(z.enum(CLUB_PERMISSIONS)).default([]) }),
}, ({ req, params, body }) => transaction(async (tx) => {
  const club = await tx.one('SELECT name, status FROM fan_clubs WHERE id = $1', [params.id])
  if (!club) throw notFound('Fan club')
  if (body.role === 'admin') {
    if (club.status !== 'approved') throw conflict('Approve the club first.')
    if (!body.permissions.length) throw badRequest('Choose at least one permission.')
    if (!(await tx.one("SELECT 1 FROM users WHERE id = $1 AND status = 'active' AND onboarded_at IS NOT NULL", [params.userId]))) throw badRequest('This account cannot be a club admin.')
    await setAdmin(tx, params.id, params.userId, body.permissions)
  } else {
    const row = body.role === 'member'
      ? await tx.one("UPDATE fan_club_members SET role = 'member', permissions = '{}' WHERE club_id = $1 AND user_id = $2 AND status = 'active' RETURNING user_id", [params.id, params.userId])
      : await tx.one('DELETE FROM fan_club_members WHERE club_id = $1 AND user_id = $2 RETURNING user_id', [params.id, params.userId])
    if (!row) throw notFound('Member')
  }
  await audit(tx, req, `club.member_${body.role}`, 'club', params.id, body.reason, { userId: params.userId, permissions: body.permissions })
  await notify(tx, params.userId, 'club_admin', { club: club.name, clubId: params.id }, `club_role:${params.id}:${params.userId}:${Date.now()}`)
  return { ok: true }
}))

a.get('/admin/club-admin-requests', { summary: 'List requests to become a club admin', permission: 'clubs', query: pageQuery.extend({ status: text(20, 0).optional() }), paginated: true }, ({ query }) => paginate(
  `SELECT q.*, c.name AS club, p.display_name AS member FROM club_admin_requests q JOIN fan_clubs c ON c.id = q.club_id JOIN user_profiles p ON p.user_id = q.user_id
   WHERE ($1::text IS NULL OR q.status = $1) ORDER BY q.created_at DESC, q.id`, [query.status || null], query))

a.post('/admin/club-admin-requests/:id/decision', {
  summary: 'Approve or reject a club admin request', permission: 'clubs', params: idParams,
  body: reasonBody.extend({ approve: z.boolean(), permissions: z.array(z.enum(CLUB_PERMISSIONS)).default(CLUB_PERMISSIONS) }),
}, ({ req, user, params, body }) => transaction(async (tx) => {
  if (body.approve && !body.permissions.length) throw badRequest('Choose at least one permission.')
  const row = await tx.one("UPDATE club_admin_requests SET status = $2, review_reason = $3, reviewed_by = $4, reviewed_at = now() WHERE id = $1 AND status = 'pending' RETURNING *",
    [params.id, body.approve ? 'approved' : 'rejected', body.reason, user.id])
  if (!row) throw conflict('This request has already been handled.')
  if (body.approve) {
    const eligible = await tx.one(
      `SELECT c.name FROM fan_club_members m JOIN fan_clubs c ON c.id = m.club_id JOIN users u ON u.id = m.user_id
       WHERE m.club_id = $1 AND m.user_id = $2 AND m.status = 'active' AND c.status = 'approved' AND u.status = 'active'`, [row.club_id, row.user_id])
    if (!eligible) throw conflict('This person is no longer an active member, or the club is not live.')
    await setAdmin(tx, row.club_id, row.user_id, body.permissions)
    await notify(tx, row.user_id, 'club_admin', { club: eligible.name, clubId: row.club_id }, `club_admin_request:${row.id}`)
  }
  await audit(tx, req, body.approve ? 'club.admin_approved' : 'club.admin_rejected', 'club', row.club_id, body.reason, { userId: row.user_id })
  return { status: row.status }
}))
