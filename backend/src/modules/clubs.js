import { z } from 'zod'
import { db, isDuplicate, newId, transaction } from '../db/index.js'
import { attachMedia, publicMediaUrl, releaseMedia } from '../lib/media.js'
import { notify } from '../lib/notify.js'
import { VISIBLE_ACCOUNT } from '../lib/people.js'
import { api } from '../lib/route.js'
import { currentSubscription } from './payments.js'
import { listPosts } from './social.js'
import { audit, badRequest, byId, conflict, forbidden, id, idParams, like, notFound, pageQuery, paginate, paginatePipeline, reasonBody, setting, text, where } from '../lib/util.js'

const r = api('fan-clubs')
export default r.router

export const CLUB_PERMISSIONS = ['publish', 'members', 'content']

// Club names are unique unless a club was rejected, and each star has one official club at most.
// name_key and official_key are only set while those rules apply, and unique indexes enforce them.
export const clubKeys = (club) => (club.status === 'rejected'
  ? { $unset: { name_key: '', official_key: '' } }
  : { $set: { name_key: club.name.toLowerCase(), ...(club.is_official && club.celebrity_id && { official_key: club.celebrity_id }) } })

const SUPER_NOTE = 'Hidden by a super member: '
const ADMIN_NOTE = 'Hidden by a club admin: '
const startsWith = (prefix) => ({ $regex: `^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}` })
const HIDDEN_BY_CLUB = { $or: [{ moderation_note: startsWith(ADMIN_NOTE) }, { moderation_note: startsWith(SUPER_NOTE) }] }

/** The club fields the apps show, with member count and the viewer's membership. */
async function shapeClubs(clubs, viewerId, tx = db) {
  const ids = clubs.map((c) => c.id)
  const [counts, mine, stars] = await Promise.all([
    tx.aggregate('fan_club_members', [{ $match: { club_id: { $in: ids }, status: 'active' } }, { $group: { _id: '$club_id', n: { $sum: 1 } } }]),
    viewerId ? tx.find('fan_club_members', { club_id: { $in: ids }, user_id: viewerId }) : [],
    byId('celebrities', clubs.map((c) => c.celebrity_id), tx),
  ])
  const countOf = new Map(counts.map((x) => [x._id, x.n]))
  return clubs.map((c) => {
    const m = mine.find((x) => x.club_id === c.id)
    return {
      id: c.id, name: c.name, description: c.description, rules: c.rules, category: c.category, celebrity_id: c.celebrity_id ?? null, movie_id: c.movie_id ?? null,
      visibility: c.visibility, status: c.status, is_official: Boolean(c.is_official), review_reason: c.review_reason ?? null, created_at: c.created_at,
      member_count: countOf.get(c.id) ?? 0, membership: m ? { role: m.role, status: m.status, permissions: m.permissions } : null, cover_url: publicMediaUrl(c.cover_media_id),
      // A round picture for lists: the star's photo for a star's club, otherwise the cover.
      photo_url: publicMediaUrl(stars.get(c.celebrity_id)?.photo_media_id ?? c.cover_media_id),
    }
  })
}

async function getClub(user, clubId) {
  const found = await db.one('fan_clubs', { id: clubId, $or: [{ status: 'approved' }, { created_by: user?.id ?? null }] })
  if (!found) throw notFound('Fan club')
  const [row] = await shapeClubs([found], user?.id)
  // Tells the apps which buttons to show. The API checks these again when they're used.
  const plan = user && await currentSubscription(user.id)
  const member = row.membership?.status === 'active'
  const admin = member && row.membership.role === 'admin'
  const required = await setting('club_posting_requires_subscription')
  return { ...row, viewer: { can_post: member && (admin || !required || Boolean(plan?.can_post_in_clubs)), can_hide: member && !admin && Boolean(plan?.can_hide_club_posts) } }
}

/** Confirms that the caller is an active admin of this exact club, with the permission needed. */
async function requireClubAdmin(tx, user, clubId, permission) {
  const member = await tx.one('fan_club_members', { club_id: clubId, user_id: user.id, role: 'admin', status: 'active', permissions: permission })
  const club = member && await tx.one('fan_clubs', { id: clubId, status: 'approved' })
  if (!club) throw forbidden('You do not have permission to manage this in the club.')
  return club
}

/** An active member of an approved club, or null. */
async function activeMember(tx, clubId, userId) {
  const member = await tx.one('fan_club_members', { club_id: clubId, user_id: userId, status: 'active' })
  return member && await tx.exists('fan_clubs', { id: clubId, status: 'approved' }) ? member : null
}

/** Clubs sorted by member count, most first. */
const byMembers = (match) => [
  { $match: match },
  { $lookup: { from: 'fan_club_members', localField: 'id', foreignField: 'club_id', as: 'm', pipeline: [{ $match: { status: 'active' } }, { $project: { _id: 1 } }] } },
  { $addFields: { member_total: { $size: '$m' } } },
  { $sort: { member_total: -1, name: 1, id: 1 } },
  { $project: { m: 0, member_total: 0 } },
]

r.get('/fan-clubs', {
  summary: 'Browse clubs, or only the ones you belong to', paginated: true,
  query: pageQuery.extend({
    q: text(80, 0).optional(), category: z.enum(['celebrity', 'film', 'topic']).optional(), category_id: id.optional(), mine: z.enum(['true', 'false']).optional(),
  }),
}, async ({ user, query }) => {
  const q = like(query.q)
  const match = { $and: [where({ category: query.category, category_id: query.category_id }), q ? { $or: [{ name: q }, { description: q }] } : {}] }
  if (query.mine === 'true') {
    const joined = user ? await db.distinct('fan_club_members', 'club_id', { user_id: user.id, status: { $in: ['active', 'pending'] } }) : []
    match.$and.push({ $or: [{ status: { $ne: 'suspended' }, created_by: user?.id ?? null }, { status: 'approved', id: { $in: joined } }] })
  } else {
    match.$and.push({ status: 'approved' })
  }
  return paginatePipeline('fan_clubs', byMembers(match), query, { map: (rows) => shapeClubs(rows, user?.id) })
})

// ── Club categories: Hero, Heroine, Director and so on. Each has its own club, and the clubs of that kind of star. ──
const ONLINE = 5 * 60_000

/** Members, posts and members active in the last 5 minutes, across a category's clubs. */
async function categoryStats(clubIds) {
  const members = await db.distinct('fan_club_members', 'user_id', { club_id: { $in: clubIds }, status: 'active' })
  const [posts, online] = await Promise.all([
    db.count('posts', { club_id: { $in: clubIds }, status: 'published' }),
    db.count('users', { id: { $in: members }, last_seen_at: { $gt: new Date(Date.now() - ONLINE) } }),
  ])
  return { member_count: members.length, post_count: posts, online_count: online }
}
const shapeCategory = (c) => ({
  id: c.id, key: c.key ?? null, name: c.name, name_te: c.name_te ?? '', name_hi: c.name_hi ?? '', tagline: c.tagline ?? '',
  profession: c.profession ?? null, club_id: c.club_id ?? null, banner_url: publicMediaUrl(c.banner_media_id),
})

r.get('/club-categories', { summary: 'Club categories, such as Hero or Movie Lovers, with member counts' }, async () => {
  const categories = await db.find('club_categories', { is_active: true }, { sort: { sort_order: 1, name: 1 } })
  const clubs = await db.find('fan_clubs', { category_id: { $in: categories.map((c) => c.id) }, status: 'approved' }, { projection: { id: 1, category_id: 1 } })
  const counts = await db.aggregate('fan_club_members', [
    { $match: { club_id: { $in: clubs.map((c) => c.id) }, status: 'active' } },
    { $group: { _id: '$club_id', users: { $addToSet: '$user_id' } } },
  ])
  const usersOf = new Map(counts.map((x) => [x._id, x.users]))
  return {
    items: categories.map((c) => {
      const members = new Set(clubs.filter((club) => club.category_id === c.id).flatMap((club) => usersOf.get(club.id) ?? []))
      return { ...shapeCategory(c), member_count: members.size }
    }),
  }
})

r.get('/club-categories/:id', {
  summary: "A category page: stats, its own club, the top stars' official clubs and the most popular member clubs", params: idParams,
}, async ({ user, params }) => {
  const category = await db.one('club_categories', { id: params.id, is_active: true })
  if (!category) throw notFound('Club category')
  const clubs = await db.find('fan_clubs', { category_id: category.id, status: 'approved' })
  const [stats, [own], ranked] = await Promise.all([
    categoryStats(clubs.map((c) => c.id)),
    category.club_id ? shapeClubs(await db.find('fan_clubs', { id: category.club_id, status: 'approved' }), user?.id) : [[]],
    db.aggregate('fan_clubs', byMembers({ id: { $in: clubs.map((c) => c.id).filter((c) => c !== category.club_id) } })),
  ])
  const shaped = await shapeClubs(ranked, user?.id)
  const stars = await byId('celebrities', shaped.map((c) => c.celebrity_id))
  const top = shaped.filter((c) => c.is_official && c.celebrity_id).map((c) => ({ ...c, star: { id: c.celebrity_id, name: stars.get(c.celebrity_id)?.name, name_te: stars.get(c.celebrity_id)?.name_te ?? '' } }))
  return { ...shapeCategory(category), ...stats, club: own ?? null, top, groups: shaped.filter((c) => !c.is_official) }
})

r.get('/club-categories/:id/posts', { summary: "Recent posts in a category's clubs that you can see", params: idParams, query: pageQuery, paginated: true }, async ({ user, params, query }) => {
  const clubIds = await db.distinct('fan_clubs', 'id', { category_id: params.id, status: 'approved' })
  return listPosts(user, query, { club_id: { $in: clubIds } })
})

r.get('/fan-clubs/:id', { summary: 'View a club. Posts in private clubs are only shown to members.', params: idParams }, ({ user, params }) => getClub(user, params.id))

r.post('/fan-clubs', {
  summary: 'Request a new club. A Super Admin must approve it.', auth: 'contributor', limit: 'strict', status: 201,
  body: z.object({
    name: text(80, 3), description: text(1000, 10), rules: text(2000, 0).default(''), category: z.enum(['celebrity', 'film', 'topic']),
    category_id: id.optional(), celebrity_id: id.optional(), movie_id: id.optional(), visibility: z.enum(['public', 'private']).default('public'),
    cover_media_id: id.optional(),
  }),
}, async ({ user, body }) => {
  if (await setting('club_creation_requires_subscription') && !(await currentSubscription(user.id))) {
    throw forbidden('Become a member to create a fan club.', 'SUBSCRIPTION_REQUIRED')
  }
  if (body.category_id && !(await db.exists('club_categories', { id: body.category_id, is_active: true }))) throw notFound('Club category')
  let club
  try {
    club = await transaction(async (tx) => {
      if (await tx.exists('fan_clubs', { name_key: body.name.toLowerCase() })) throw conflict('A club with this name already exists.', 'CLUB_EXISTS')
      if (await tx.count('fan_clubs', { created_by: user.id, status: 'pending' }) >= 3) throw conflict('You already have 3 clubs waiting for approval.')
      await attachMedia(tx, user.id, body.cover_media_id, 'club_cover')
      return tx.insert('fan_clubs', {
        name: body.name, name_key: body.name.toLowerCase(), description: body.description, rules: body.rules, category: body.category,
        category_id: body.category_id ?? null, celebrity_id: body.celebrity_id ?? null, movie_id: body.movie_id ?? null, visibility: body.visibility, cover_media_id: body.cover_media_id ?? null,
        status: 'pending', is_official: false, review_reason: null, reviewed_by: null, reviewed_at: null, created_by: user.id,
      })
    })
  } catch (e) {
    if (isDuplicate(e)) throw conflict('A club with this name already exists.', 'CLUB_EXISTS')
    throw e
  }
  return getClub(user, club.id)
})

r.put('/fan-clubs/:id/membership', { summary: 'Join a public club, or ask to join a private one', auth: 'member', params: idParams }, ({ user, params }) => transaction(async (tx) => {
  const club = await tx.one('fan_clubs', { id: params.id, status: 'approved' })
  if (!club) throw notFound('Fan club')
  const status = club.visibility === 'public' ? 'active' : 'pending'
  const current = await tx.one('fan_club_members', { club_id: club.id, user_id: user.id })
  if (current?.status === 'banned') throw forbidden('You cannot join this club.')
  if (current?.status === 'active' || current?.status === status) return { status: current.status }
  let row
  if (current) {
    row = await tx.change('fan_club_members', { club_id: club.id, user_id: user.id, status: { $in: ['pending', 'rejected'] } }, { $set: { status } })
    if (!row) throw conflict('Your membership has just changed. Please refresh.')
  } else {
    row = await tx.insert('fan_club_members', { club_id: club.id, user_id: user.id, role: 'member', status, permissions: [] })
  }
  if (status === 'pending') {
    const admins = await tx.distinct('fan_club_members', 'user_id', { club_id: club.id, role: 'admin', status: 'active', permissions: 'members' })
    const { display_name: name } = await tx.one('user_profiles', { user_id: user.id })
    await notify(tx, admins, 'club_join_request', { name, club: club.name, clubId: club.id }, `join:${club.id}:${user.id}:${row.updated_at.getTime()}`)
  }
  return { status }
}))

r.del('/fan-clubs/:id/membership', { summary: 'Leave a club or cancel your join request', auth: 'member', params: idParams }, ({ req, user, params }) => transaction(async (tx) => {
  // Bans stay on record, so leaving and rejoining cannot get around them.
  const row = await tx.one('fan_club_members', { club_id: params.id, user_id: user.id, status: { $in: ['active', 'pending'] } })
  if (!row) throw notFound('Membership')
  await tx.remove('fan_club_members', { club_id: params.id, user_id: user.id })
  if (row.role === 'admin') await audit(tx, req, 'club.admin_left', 'club', params.id)
}))

r.get('/fan-clubs/:id/members', {
  summary: 'List members. Private lists need membership. Pending and banned lists need the members permission.',
  auth: 'member', params: idParams, query: pageQuery.extend({ status: z.enum(['active', 'pending', 'banned']).default('active') }), paginated: true,
}, async ({ user, params, query }) => {
  const club = await getClub(user, params.id)
  if (query.status !== 'active') await requireClubAdmin(db, user, params.id, 'members')
  else if (club.visibility === 'private' && club.membership?.status !== 'active') throw forbidden('Only members can see this list.')
  return paginatePipeline('fan_club_members', [
    { $match: { club_id: params.id, status: query.status } },
    { $lookup: { from: 'users', localField: 'user_id', foreignField: 'id', as: 'account' } },
    { $match: { 'account.status': VISIBLE_ACCOUNT.status } },
    { $sort: { role: 1, created_at: 1, user_id: 1 } },
    { $project: { account: 0 } },
  ], query, {
    map: async (rows) => {
      const profiles = new Map((await db.find('user_profiles', { user_id: { $in: rows.map((m) => m.user_id) } })).map((p) => [p.user_id, p]))
      return rows.map((m) => {
        const p = profiles.get(m.user_id)
        return { role: m.role, status: m.status, permissions: m.permissions, id: m.user_id, username: p?.username, display_name: p?.display_name, avatar_url: publicMediaUrl(p?.avatar_media_id) }
      })
    },
  })
})

r.post('/fan-clubs/:id/members/:userId', {
  summary: 'Accept, decline, remove, ban or unban a member. Club admins cannot act on other admins.', auth: 'contributor',
  params: z.object({ id, userId: id }), body: z.object({ action: z.enum(['approve', 'reject', 'remove', 'ban', 'unban']), reason: text(300, 0).default('') }),
}, ({ req, user, params, body }) => transaction(async (tx) => {
  const club = await requireClubAdmin(tx, user, params.id, 'members')
  const from = { approve: ['pending'], reject: ['pending'], remove: ['active'], ban: ['active', 'pending'], unban: ['banned'] }[body.action]
  const to = { approve: 'active', reject: 'rejected', ban: 'banned' }[body.action]
  const match = { club_id: params.id, user_id: params.userId, status: { $in: from }, role: 'member' }
  let changedAt
  if (to) {
    const row = await tx.change('fan_club_members', match, { $set: { status: to } })
    changedAt = row?.updated_at
  } else if (await tx.remove('fan_club_members', match)) {
    changedAt = new Date()
  }
  if (!changedAt) throw conflict('This member cannot be changed that way.')
  if (body.action === 'approve' || body.action === 'reject') {
    await notify(tx, params.userId, body.action === 'approve' ? 'club_joined' : 'club_join_rejected', { club: club.name, clubId: params.id }, `member:${params.id}:${params.userId}:${changedAt.getTime()}`)
  }
  await audit(tx, req, `club.member_${body.action}`, 'club', params.id, body.reason, { userId: params.userId })
  return { status: to ?? 'none' }
}))

/** Records a decision on a post so it can be appealed, and tells the author. */
async function recordPostAction(tx, actorId, authorId, postId, action, reason, notifyAs = action) {
  const row = await tx.insert('moderation_actions', {
    report_id: null, actor_id: actorId, subject_user_id: authorId, target_type: 'post', target_id: postId, action, reason,
  })
  await notify(tx, authorId, 'moderation', { action: notifyAs, reason, actionId: row.id }, `moderation:${row.id}`)
  return row
}

r.post('/fan-clubs/:id/posts/:postId/moderate', {
  summary: 'Hide or restore a post in your club', auth: 'contributor', params: z.object({ id, postId: id }), body: reasonBody.extend({ action: z.enum(['hide', 'restore']) }),
}, ({ req, user, params, body }) => transaction(async (tx) => {
  await requireClubAdmin(tx, user, params.id, 'content')
  // Club admins can restore what club admins or super members hid, never a platform moderator's decision.
  const row = body.action === 'hide'
    ? await tx.change('posts', { id: params.postId, club_id: params.id, status: 'published' }, { $set: { status: 'hidden', moderation_note: ADMIN_NOTE + body.reason } })
    : await tx.change('posts', { id: params.postId, club_id: params.id, status: 'hidden', ...HIDDEN_BY_CLUB }, { $set: { status: 'published', moderation_note: null } })
  if (!row) throw notFound('Post')
  await recordPostAction(tx, user.id, row.author_id, params.postId, body.action, body.reason)
  await audit(tx, req, `club.post_${body.action}`, 'post', params.postId, body.reason, { clubId: params.id })
  return { ok: true }
}))

r.post('/fan-clubs/:id/posts/:postId/super-hide', {
  summary: "Super members can hide other members' posts in their clubs. The author is told and can appeal, and club admins can restore it.", auth: 'contributor',
  limit: 'strict', params: z.object({ id, postId: id }), body: reasonBody,
}, ({ req, user, params, body }) => transaction(async (tx) => {
  if (!(await currentSubscription(user.id, tx))?.can_hide_club_posts) throw forbidden('Only super members can hide posts.', 'SUBSCRIPTION_REQUIRED')
  if (!(await activeMember(tx, params.id, user.id))) throw forbidden('Join this club first.')
  const today = await tx.count('moderation_actions', { actor_id: user.id, action: 'super_hide', created_at: { $gt: new Date(Date.now() - 86_400_000) } })
  if (today >= await setting('super_hide_daily_limit', tx)) throw forbidden('You have hidden the most posts allowed today.', 'HIDE_LIMIT')
  // Super members can't hide their own posts, a club admin's posts or a staff member's posts.
  const post = await tx.one('posts', { id: params.postId, club_id: params.id, status: 'published', author_id: { $ne: user.id } })
  const protectedAuthor = post && (await tx.exists('fan_club_members', { club_id: params.id, user_id: post.author_id, role: 'admin' })
    || await tx.exists('user_roles', { user_id: post.author_id }))
  if (!post || protectedAuthor) throw forbidden('You cannot hide this post.')
  const row = await tx.change('posts', { id: post.id, status: 'published' }, { $set: { status: 'hidden', moderation_note: SUPER_NOTE + body.reason } })
  if (!row) throw forbidden('You cannot hide this post.')
  await recordPostAction(tx, user.id, row.author_id, params.postId, 'super_hide', body.reason, 'hide')
  await audit(tx, req, 'club.post_super_hide', 'post', params.postId, body.reason, { clubId: params.id })
  return { ok: true }
}))

r.get('/fan-clubs/:id/hidden-posts', { summary: 'Posts hidden by club admins or super members', auth: 'contributor', params: idParams, query: pageQuery, paginated: true }, async ({ user, params, query }) => {
  await requireClubAdmin(db, user, params.id, 'content')
  return paginate('posts', { club_id: params.id, status: 'hidden', ...HIDDEN_BY_CLUB }, query, {
    map: async (rows) => {
      const names = new Map((await db.find('user_profiles', { user_id: { $in: rows.map((p) => p.author_id) } })).map((p) => [p.user_id, p.display_name]))
      return rows.map((p) => ({ id: p.id, body: p.body, kind: p.kind, moderation_note: p.moderation_note, created_at: p.created_at, author: names.get(p.author_id) }))
    },
  })
})

r.post('/fan-clubs/:id/admin-requests', { summary: 'Ask to become a club admin. A Super Admin decides.', auth: 'contributor', limit: 'strict', status: 201, params: idParams, body: z.object({ message: text(500, 0).default('') }) },
  async ({ user, params, body }) => {
    const member = await activeMember(db, params.id, user.id)
    if (!member) throw forbidden('Join this club first.')
    if (member.role === 'admin') throw conflict('You are already an admin of this club.')
    // pending_key is only set while the request waits, so each member has one pending request per club.
    const row = await db.insertIfNew('club_admin_requests', { pending_key: `${params.id}:${user.id}` }, {
      club_id: params.id, user_id: user.id, message: body.message, status: 'pending', review_reason: null, reviewed_by: null, reviewed_at: null,
    })
    if (!row) throw conflict('Your request is already waiting for review.')
    return { id: row.id, status: row.status }
  })

// ── Super Admin ──
const a = api('admin')
export const clubsAdminRouter = a.router

a.post('/admin/clubs', {
  summary: "Create a star's official fan club. Fans who chose this star join it straight away.", permission: 'clubs', status: 201,
  body: z.object({ celebrity_id: id, name: text(80, 3), description: text(1000, 10), rules: text(2000, 0).default(''), cover_media_id: id.nullish() }),
}, async ({ req, user, body }) => {
  try {
    return await transaction(async (tx) => {
      if (!(await tx.exists('celebrities', { id: body.celebrity_id }))) throw notFound('Celebrity')
      if (await tx.exists('fan_clubs', { official_key: body.celebrity_id })) throw conflict('This star already has an official club.')
      if (await tx.exists('fan_clubs', { name_key: body.name.toLowerCase() })) throw conflict('A club with this name already exists.', 'CLUB_EXISTS')
      if (body.cover_media_id) await attachMedia(tx, user.id, body.cover_media_id, 'catalogue')
      const now = new Date()
      const club = await tx.insert('fan_clubs', {
        name: body.name, name_key: body.name.toLowerCase(), official_key: body.celebrity_id, description: body.description, rules: body.rules, category: 'celebrity',
        celebrity_id: body.celebrity_id, movie_id: null, cover_media_id: body.cover_media_id ?? null, visibility: 'public', status: 'approved', is_official: true,
        review_reason: null, reviewed_by: user.id, reviewed_at: now, created_by: user.id,
      })
      const fans = await tx.distinct('user_profiles', 'user_id', { fan_of_celebrity_id: body.celebrity_id })
      const active = await tx.distinct('users', 'id', { id: { $in: fans }, status: { $ne: 'deleted' } })
      let joined = 0
      for (const userId of active) {
        if (await tx.insertIfNew('fan_club_members', { club_id: club.id, user_id: userId }, { role: 'member', status: 'active', permissions: [] })) joined += 1
      }
      await audit(tx, req, 'club.create_official', 'club', club.id, '', { celebrityId: body.celebrity_id, joined })
      return { id: club.id, joined }
    })
  } catch (e) {
    if (isDuplicate(e)) throw conflict('This star already has an official club, or the name is taken.')
    throw e
  }
})

a.get('/admin/clubs', { summary: 'List clubs of any status', permission: 'clubs', query: pageQuery.extend({ status: text(20, 0).optional(), q: text(80, 0).optional() }), paginated: true }, ({ query }) =>
  paginatePipeline('fan_clubs', [
    { $match: where({ status: query.status, name: like(query.q) }) },
    { $addFields: { waiting: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] } } },
    { $sort: { waiting: -1, created_at: -1, id: 1 } },
    { $project: { waiting: 0 } },
  ], query, {
    map: async (rows) => {
      const [shaped, creators] = await Promise.all([shapeClubs(rows, null), db.find('user_profiles', { user_id: { $in: rows.map((c) => c.created_by) } })])
      return rows.map(({ name_key: _n, official_key: _o, ...c }, i) => ({
        ...c, is_official: Boolean(c.is_official), member_count: shaped[i].member_count, cover_url: shaped[i].cover_url,
        creator: creators.find((p) => p.user_id === c.created_by)?.display_name,
      }))
    },
  }))

const setAdmin = async (tx, clubId, userId, permissions) => {
  const memberId = newId()
  await tx.change('fan_club_members', { club_id: clubId, user_id: userId },
    { $set: { role: 'admin', status: 'active', permissions, updated_at: new Date() }, $setOnInsert: { _id: memberId, id: memberId, created_at: new Date() } }, { upsert: true })
}

a.post('/admin/clubs/:id/status', {
  summary: 'Approve, reject, suspend or reinstate a club. Approving a new one makes its creator a club admin.', permission: 'clubs',
  params: idParams, body: reasonBody.extend({ status: z.enum(['approved', 'rejected', 'suspended']) }),
}, ({ req, user, params, body }) => transaction(async (tx) => {
  const club = await tx.change('fan_clubs', { id: params.id }, { $inc: { lock_version: 1 } })
  if (!club) throw notFound('Fan club')
  const allowed = { pending: ['approved', 'rejected'], approved: ['suspended'], suspended: ['approved'], rejected: [] }[club.status]
  if (!allowed.includes(body.status)) throw conflict(`A club that is ${club.status} cannot be changed to ${body.status}.`)
  const keys = clubKeys({ ...club, status: body.status })
  await tx.update('fan_clubs', { id: club.id }, {
    ...keys, $set: { ...keys.$set, status: body.status, review_reason: body.reason, reviewed_by: user.id, reviewed_at: new Date() },
  })
  if (club.status === 'pending') {
    if (body.status === 'approved') await setAdmin(tx, club.id, club.created_by, CLUB_PERMISSIONS)
    else await releaseMedia(tx, club.cover_media_id)
    if (body.status === 'rejected') await tx.update('fan_clubs', { id: club.id }, { $set: { cover_media_id: null } })
    await notify(tx, club.created_by, body.status === 'approved' ? 'club_approved' : 'club_rejected', { club: club.name, clubId: club.id, reason: body.reason }, `club:${club.id}:${body.status}`)
  }
  await audit(tx, req, `club.${body.status}`, 'club', club.id, body.reason)
  return { status: body.status }
}))

a.get('/admin/clubs/:id/members', { summary: 'List club members and their permissions', permission: 'clubs', params: idParams, query: pageQuery, paginated: true }, ({ params, query }) =>
  paginate('fan_club_members', { club_id: params.id }, query, {
    sort: { role: 1, created_at: 1, user_id: 1 },
    map: async (rows) => {
      const people = new Map((await db.find('user_profiles', { user_id: { $in: rows.map((m) => m.user_id) } })).map((p) => [p.user_id, p]))
      return rows.map((m) => ({ id: m.user_id, role: m.role, status: m.status, permissions: m.permissions, display_name: people.get(m.user_id)?.display_name, username: people.get(m.user_id)?.username }))
    },
  }))

a.put('/admin/clubs/:id/members/:userId', {
  summary: 'Make someone a club admin, set their permissions, or make them a member again', permission: 'clubs',
  params: z.object({ id, userId: id }),
  body: reasonBody.extend({ role: z.enum(['member', 'admin', 'removed']), permissions: z.array(z.enum(CLUB_PERMISSIONS)).default([]) }),
}, ({ req, params, body }) => transaction(async (tx) => {
  const club = await tx.one('fan_clubs', { id: params.id })
  if (!club) throw notFound('Fan club')
  if (body.role === 'admin') {
    if (club.status !== 'approved') throw conflict('Approve the club first.')
    if (!body.permissions.length) throw badRequest('Choose at least one permission.')
    if (!(await tx.exists('users', { id: params.userId, status: 'active', onboarded_at: { $ne: null } }))) throw badRequest('This account cannot be a club admin.')
    await setAdmin(tx, params.id, params.userId, body.permissions)
  } else {
    const done = body.role === 'member'
      ? await tx.change('fan_club_members', { club_id: params.id, user_id: params.userId, status: 'active' }, { $set: { role: 'member', permissions: [] } })
      : await tx.remove('fan_club_members', { club_id: params.id, user_id: params.userId })
    if (!done) throw notFound('Member')
  }
  await audit(tx, req, `club.member_${body.role}`, 'club', params.id, body.reason, { userId: params.userId, permissions: body.permissions })
  await notify(tx, params.userId, 'club_admin', { club: club.name, clubId: params.id }, `club_role:${params.id}:${params.userId}:${Date.now()}`)
  return { ok: true }
}))

a.get('/admin/club-admin-requests', { summary: 'List requests to become a club admin', permission: 'clubs', query: pageQuery.extend({ status: text(20, 0).optional() }), paginated: true }, ({ query }) =>
  paginate('club_admin_requests', where({ status: query.status }), query, {
    map: async (rows) => {
      const [clubs, people] = await Promise.all([byId('fan_clubs', rows.map((q) => q.club_id)), db.find('user_profiles', { user_id: { $in: rows.map((q) => q.user_id) } })])
      return rows.map(({ pending_key: _p, ...q }) => ({ ...q, club: clubs.get(q.club_id)?.name, member: people.find((p) => p.user_id === q.user_id)?.display_name }))
    },
  }))

a.post('/admin/club-admin-requests/:id/decision', {
  summary: 'Approve or reject a club admin request', permission: 'clubs', params: idParams,
  body: reasonBody.extend({ approve: z.boolean(), permissions: z.array(z.enum(CLUB_PERMISSIONS)).default(CLUB_PERMISSIONS) }),
}, ({ req, user, params, body }) => transaction(async (tx) => {
  if (body.approve && !body.permissions.length) throw badRequest('Choose at least one permission.')
  const row = await tx.change('club_admin_requests', { id: params.id, status: 'pending' },
    { $set: { status: body.approve ? 'approved' : 'rejected', review_reason: body.reason, reviewed_by: user.id, reviewed_at: new Date() }, $unset: { pending_key: '' } })
  if (!row) throw conflict('This request has already been handled.')
  if (body.approve) {
    const member = await activeMember(tx, row.club_id, row.user_id)
    const club = member && await tx.one('fan_clubs', { id: row.club_id })
    const active = member && await tx.exists('users', { id: row.user_id, status: 'active' })
    if (!club || !active) throw conflict('This person is no longer an active member, or the club is not live.')
    await setAdmin(tx, row.club_id, row.user_id, body.permissions)
    await notify(tx, row.user_id, 'club_admin', { club: club.name, clubId: row.club_id }, `club_admin_request:${row.id}`)
  }
  await audit(tx, req, body.approve ? 'club.admin_approved' : 'club.admin_rejected', 'club', row.club_id, body.reason, { userId: row.user_id })
  return { status: row.status }
}))
