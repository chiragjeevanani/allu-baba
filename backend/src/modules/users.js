import { z } from 'zod'
import { db, isDuplicate, transaction } from '../db/index.js'
import { attachMedia, publicMediaUrl, releaseMedia } from '../lib/media.js'
import { blockedIds, cards, designationOf, followCounts, VISIBLE_ACCOUNT } from '../lib/people.js'
import { award, balanceOf, qualifyReferral } from '../lib/points.js'
import { api } from '../lib/route.js'
import { audit, badRequest, byId, conflict, forbidden, httpsUrl, id, like, notFound, pageQuery, paginatePipeline, setting, text, urlAllowed } from '../lib/util.js'
import { requestOtp, verifyOtp } from './auth.js'
import { currentSubscription } from './payments.js'
import { listPosts } from './social.js'

/** Whether a plan (regular or super) is enough for something that needs the plan 'needs'. Super includes Regular. */
const PLAN_RANK = { regular: 1, super: 2 }
const planIncludes = (have, needs) => Boolean(have) && (PLAN_RANK[have] ?? 1) >= (PLAN_RANK[needs] ?? 1)

const r = api('users')
export default r.router

/** An optional link that must be on the given site. An empty value removes it. */
function social(domains, name) {
  return z.union([z.literal('').transform(() => null), httpsUrl.refine((v) => urlAllowed(v, domains), `Enter ${name} link starting with https://`)]).nullable()
}

const profileFields = {
  display_name: text(60, 2),
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9_.]{3,30}$/, 'Use 3 to 30 letters, numbers, dots or underscores'),
  bio: text(300, 0), city: text(80, 0),
  gender: z.enum(['female', 'male', 'other', 'undisclosed']).nullable(),
  preferred_language: z.string().min(2).max(5),
  interests: z.array(text(40)).max(15),
  avatar_media_id: id.nullable(),
  is_private: z.boolean(), show_city: z.boolean(),
  fan_of_celebrity_id: id,
  designation_id: id.nullable(),
  instagram_url: social(['instagram.com'], 'an Instagram'),
  youtube_url: social(['youtube.com', 'youtu.be'], 'a YouTube'),
}
const favourites = {
  celebrity_ids: z.array(id).max(50), movie_ids: z.array(id).max(50),
  genre_ids: z.array(id).max(20), job_category_ids: z.array(id).max(20),
}
const updateBody = z.object({ ...profileFields, ...favourites }).partial()

/** A favourite is stored with a target such as "movie:<id>", so each one is unique per member. */
export const addFavourite = (tx, userId, type, targetId) =>
  tx.insertIfNew('user_favourites', { user_id: userId, target: `${type}:${targetId}` }, { [`${type}_id`]: targetId })

/** The official club of a star, if it is approved. */
export const officialClub = (tx, celebrityId) => tx.one('fan_clubs', { celebrity_id: celebrityId, is_official: true, status: 'approved' })

/** Joins the official club of the member's star. Banned members stay banned. */
async function joinFanClub(tx, userId, celebrityId) {
  const club = await officialClub(tx, celebrityId)
  if (!club) throw badRequest('Choose a star from the list.', 'NO_FAN_CLUB')
  await tx.insertIfNew('fan_club_members', { club_id: club.id, user_id: userId }, { role: 'member', status: 'active', permissions: [] })
  await addFavourite(tx, userId, 'celebrity', celebrityId)
}

async function saveProfile(tx, userId, body) {
  if (body.preferred_language && !(await tx.exists('languages', { code: body.preferred_language, ui_enabled: true }))) {
    throw badRequest('This language is not available yet.')
  }
  if (body.username && await tx.exists('user_profiles', { username_lower: body.username, user_id: { $ne: userId } })) {
    throw conflict('This username is taken.', 'USERNAME_TAKEN')
  }
  const current = await tx.one('user_profiles', { user_id: userId })
  if (body.avatar_media_id !== undefined && current.avatar_media_id !== body.avatar_media_id) {
    await attachMedia(tx, userId, body.avatar_media_id, 'avatar')
    await releaseMedia(tx, current.avatar_media_id)
  }
  if (body.fan_of_celebrity_id && current.fan_of_celebrity_id !== body.fan_of_celebrity_id) await joinFanClub(tx, userId, body.fan_of_celebrity_id)
  if (body.designation_id && body.designation_id !== current.designation_id) {
    const designation = await tx.one('designations', { id: body.designation_id, is_active: true })
    if (!designation) throw badRequest('Choose a designation from the list.')
    const needs = designation.plan ?? (designation.subscribers_only ? 'regular' : null)
    if (needs && !planIncludes((await currentSubscription(userId, tx))?.key, needs)) {
      throw forbidden(needs === 'super' ? 'Only Super members can choose this designation.' : 'Only members with a plan can choose this designation.', 'SUBSCRIPTION_REQUIRED')
    }
  }
  const set = Object.fromEntries(Object.keys(profileFields).filter((k) => body[k] !== undefined).map((k) => [k, body[k]]))
  if (set.username) set.username_lower = set.username.toLowerCase()
  if (Object.keys(set).length) {
    try {
      await tx.update('user_profiles', { user_id: userId }, { $set: set })
    } catch (e) {
      if (isDuplicate(e)) throw conflict('This username is taken.', 'USERNAME_TAKEN')
      throw e
    }
  }
  // The star a member is the biggest fan of always stays a favourite.
  const fanOfId = body.fan_of_celebrity_id ?? current.fan_of_celebrity_id
  if (body.celebrity_ids && fanOfId) body.celebrity_ids = [...new Set([...body.celebrity_ids, fanOfId])]
  for (const [key, type] of [['celebrity_ids', 'celebrity'], ['movie_ids', 'movie'], ['genre_ids', 'genre']]) {
    if (!body[key]) continue
    await tx.removeMany('user_favourites', { user_id: userId, [`${type}_id`]: { $exists: true, $nin: body[key] } })
    for (const targetId of body[key]) await addFavourite(tx, userId, type, targetId)
  }
  if (body.job_category_ids) {
    await tx.removeMany('user_job_interests', { user_id: userId })
    for (const categoryId of new Set(body.job_category_ids)) await tx.insertIfNew('user_job_interests', { user_id: userId, category_id: categoryId }, {})
  }
}

/** Favourite stars, movies and genres, each as { id, name, name_te }, sorted by name. */
async function favouritesOf(userId, tx = db) {
  const rows = await tx.find('user_favourites', { user_id: userId })
  const pick = async (type, collection, nameField, nameTeField) => {
    const found = await byId(collection, rows.map((f) => f[`${type}_id`]), tx)
    return [...found.values()].map((x) => ({ id: x.id, name: x[nameField], name_te: x[nameTeField] ?? '' })).sort((a, b) => a.name.localeCompare(b.name))
  }
  return {
    favourite_celebrities: await pick('celebrity', 'celebrities', 'name', 'name_te'),
    favourite_movies: await pick('movie', 'movies', 'title', 'title_te'),
    favourite_genres: await pick('genre', 'genres', 'name', 'name_te'),
  }
}

/** The star a member is the biggest fan of, with their official club. */
async function fanOf(profile, tx = db) {
  if (!profile.fan_of_celebrity_id) return null
  const star = await tx.one('celebrities', { id: profile.fan_of_celebrity_id })
  if (!star) return null
  const club = await officialClub(tx, star.id)
  return { id: star.id, name: star.name, name_te: star.name_te, club_id: club?.id ?? null }
}

async function me(userId) {
  const [u, p] = await Promise.all([db.one('users', { id: userId }), db.one('user_profiles', { user_id: userId })])
  const [favs, fan, counts, posts, requests, unread, interests, roles, deletion] = await Promise.all([
    favouritesOf(userId), fanOf(p), followCounts(userId),
    db.count('posts', { author_id: userId, status: 'published' }),
    db.count('follows', { followee_id: userId, status: 'pending' }),
    db.count('notifications', { user_id: userId, in_app: true, read_at: null }),
    db.find('user_job_interests', { user_id: userId }),
    db.find('user_roles', { user_id: userId }),
    db.one('account_deletion_requests', { user_id: userId, status: 'pending' }),
  ])
  return {
    id: u.id, phone: u.phone, status: u.status, restricted_until: u.restricted_until, onboarded_at: u.onboarded_at, referral_code: u.referral_code, created_at: u.created_at,
    username: p.username, display_name: p.display_name, bio: p.bio, city: p.city, gender: p.gender, avatar_media_id: p.avatar_media_id,
    preferred_language: p.preferred_language, interests: p.interests, is_private: p.is_private, show_city: p.show_city,
    fan_of_celebrity_id: p.fan_of_celebrity_id, designation_id: p.designation_id ?? null, designation: await designationOf(p.designation_id),
    instagram_url: p.instagram_url, youtube_url: p.youtube_url, fan_of: fan, ...favs, ...counts,
    posts, follow_requests: requests, unread_notifications: unread, job_category_ids: interests.map((i) => i.category_id),
    roles: roles.map((x) => ({ role: x.role, scopes: x.scopes ?? [] })), deletion_requested_at: deletion?.created_at ?? null,
    avatar_url: publicMediaUrl(p.avatar_media_id), subscription: await currentSubscription(userId), points_balance: await balanceOf(userId),
  }
}

r.get('/users/me', { summary: 'Your account, profile and counts', auth: 'user' }, async ({ user }) => ({ ...(await me(user.id)), permissions: [...user.permissions] }))

async function recordReferral(tx, user, code) {
  const inviter = await tx.one('users', { referral_code: code.toUpperCase(), status: 'active', id: { $ne: user.id } })
  if (!inviter) throw badRequest('This referral code is not valid. Check it or leave it blank.', 'INVALID_REFERRAL')
  const mine = await tx.one('user_sessions', { id: user.session_id })
  const [sharedDevice, sameNetwork, today] = await Promise.all([
    mine?.device_hash ? tx.exists('user_sessions', { user_id: { $ne: user.id }, device_hash: mine.device_hash }) : false,
    mine?.ip_hash ? tx.exists('user_sessions', { user_id: inviter.id, ip_hash: mine.ip_hash }) : false,
    tx.count('referrals', { inviter_id: inviter.id, created_at: { $gt: new Date(Date.now() - 86_400_000) } }),
  ])
  const threshold = await setting('referral_daily_review_threshold', tx)
  const flags = [sharedDevice && 'shared_device', sameNetwork && 'same_network', today >= threshold && 'high_volume'].filter(Boolean)
  await tx.insert('referrals', {
    inviter_id: inviter.id, invitee_id: user.id, status: flags.length ? 'review' : 'pending', risk_flags: flags, qualified_at: null, decision_reason: null, decided_by: null,
  })
}

r.post('/users/me/onboarding', {
  summary: "Finish signing up. Members join their star's official fan club. An optional referral code can only be used here.", auth: 'user',
  body: updateBody.extend({
    display_name: profileFields.display_name, preferred_language: profileFields.preferred_language,
    gender: z.enum(['female', 'male', 'other', 'undisclosed'], 'Choose an option'), fan_of_celebrity_id: z.uuid('Choose the star you are the biggest fan of'),
    accept_terms: z.literal(true, 'Accept the terms to continue'), referral_code: z.string().trim().max(20).optional(),
  }),
}, async ({ user, body }) => {
  await transaction(async (tx) => {
    const now = new Date()
    const done = await tx.change('users', { id: user.id, onboarded_at: null },
      { $set: { onboarded_at: now, terms_accepted_at: now, terms_version: await setting('terms_version', tx) } })
    if (!done) throw conflict('Your profile is already set up.')
    await saveProfile(tx, user.id, body)
    if (body.referral_code) await recordReferral(tx, user, body.referral_code)
    await award(tx, user.id, 'profile_completed', user.id)
    await qualifyReferral(tx, user.id, 'onboarding')
  })
  return me(user.id)
})

r.patch('/users/me', { summary: 'Update your profile, privacy and cinema favourites', auth: 'member', body: updateBody }, async ({ user, body }) => {
  await transaction(async (tx) => {
    await saveProfile(tx, user.id, body)
    // Opening a private account accepts everyone who was waiting.
    if (body.is_private === false) await tx.updateMany('follows', { followee_id: user.id, status: 'pending' }, { $set: { status: 'accepted' } })
  })
  return me(user.id)
})

r.put('/users/me/favourites/:type/:id', {
  summary: 'Follow an actor, director or movie', auth: 'member', params: z.object({ type: z.enum(['celebrity', 'movie']), id }),
}, async ({ user, params }) => {
  await addFavourite(db, user.id, params.type, params.id)
})
r.del('/users/me/favourites/:type/:id', {
  summary: 'Unfollow an actor, director or movie', auth: 'member', params: z.object({ type: z.enum(['celebrity', 'movie']), id }),
}, async ({ user, params }) => {
  await db.remove('user_favourites', { user_id: user.id, target: `${params.type}:${params.id}` })
})

// ── Account deletion ──
r.post('/users/me/deletion/otp', { summary: 'Send a WhatsApp code to confirm account deletion', auth: 'user', limit: 'strict' }, async ({ req, user }) => {
  const { phone } = await db.one('users', { id: user.id })
  return requestOtp(phone, 'delete_account', req.ip)
})
r.post('/users/me/deletion', {
  summary: 'Request account deletion, confirmed with a WhatsApp code', auth: 'user', limit: 'strict',
  body: z.object({ challengeId: id, code: z.string().regex(/^\d{6}$/), reason: text(500, 0).default('') }),
}, async ({ req, user, body }) => {
  const verified = await verifyOtp(body.challengeId, body.code, 'delete_account')
  await transaction(async (tx) => {
    if (!(await tx.exists('users', { id: user.id, phone: verified }))) throw badRequest('This code is for a different account.')
    // pending_key is only set while the request is pending, so a member has at most one pending request.
    const added = await tx.insertIfNew('account_deletion_requests', { pending_key: user.id }, {
      user_id: user.id, reason: body.reason, status: 'pending', retained_records: null, processed_by: null, processed_at: null,
    })
    if (!added) throw conflict('You have already asked to delete this account.')
    await audit(tx, req, 'account.deletion_requested', 'user', user.id)
  })
  return { status: 'pending' }
})
r.del('/users/me/deletion', { summary: 'Cancel your pending deletion request', auth: 'user' }, ({ req, user }) => transaction(async (tx) => {
  const row = await tx.change('account_deletion_requests', { user_id: user.id, status: 'pending' },
    { $set: { status: 'cancelled', processed_at: new Date() }, $unset: { pending_key: '' } })
  if (!row) throw notFound('Deletion request')
  await audit(tx, req, 'account.deletion_cancelled', 'user', user.id)
}))

// ── Public profiles ──
const p = api('profiles')
export const profilesRouter = p.router
const profileParams = z.object({ id: z.string().min(3).max(40) })

/** Finds a profile by id or username. Blocked and inactive accounts look as if they do not exist. */
async function findProfile(viewer, ref) {
  const profile = await db.one('user_profiles', { $or: [{ user_id: ref }, { username_lower: ref.toLowerCase() }] })
  const account = profile && await db.one('users', { id: profile.user_id, ...VISIBLE_ACCOUNT })
  if (!account || (await blockedIds(viewer?.id)).includes(account.id)) throw notFound('Profile')
  const [view] = await cards([account.id], viewer?.id)
  const [counts, posts] = await Promise.all([
    followCounts(account.id),
    db.count('posts', { author_id: account.id, status: 'published', club_id: null }),
  ])
  const isMe = account.id === viewer?.id
  return {
    ...view, created_at: account.created_at, ...counts, posts, is_me: isMe, can_view: isMe || !view.is_private || view.follow_status === 'accepted',
    _profile: profile,
  }
}
const withoutInternal = ({ _profile, ...rest }) => rest

/** Members that the viewer can see, as an aggregation that starts from user_profiles. */
async function visiblePeople(viewerId, match = {}) {
  return [
    { $match: { ...match, user_id: { $nin: await blockedIds(viewerId) } } },
    { $lookup: { from: 'users', localField: 'user_id', foreignField: 'id', as: 'account' } },
    { $match: { 'account.status': VISIBLE_ACCOUNT.status, 'account.onboarded_at': VISIBLE_ACCOUNT.onboarded_at } },
  ]
}

p.get('/designations', { summary: 'What members can call themselves, such as Fan or Verified Actor. plan is the plan needed (regular or super; Super includes Regular).' }, async () => ({
  items: (await db.find('designations', { is_active: true }, { sort: { sort_order: 1, name: 1 } }))
    .map((d) => ({ id: d.id, name: d.name, name_te: d.name_te ?? '', name_hi: d.name_hi ?? '', subscribers_only: Boolean(d.plan ?? d.subscribers_only), plan: d.plan ?? (d.subscribers_only ? 'regular' : null) })),
}))

p.get('/profiles', {
  summary: 'Search for members, optionally by designation', paginated: true,
  query: pageQuery.extend({ q: text(60, 0).optional(), designation_id: id.optional() }),
}, async ({ user, query }) => {
  const q = like(query.q)
  const match = { ...(q && { $or: [{ display_name: q }, { username: q }] }), ...(query.designation_id && { designation_id: query.designation_id }) }
  const pipeline = await visiblePeople(user?.id, match)
  return paginatePipeline('user_profiles', [...pipeline, { $sort: { display_name: 1, user_id: 1 } }, { $project: { user_id: 1 } }], query,
    { map: (rows) => cards(rows.map((x) => x.user_id), user?.id) })
})

p.get('/profiles/:id', { summary: 'View a profile by id or username. Private profiles show limited details.', params: profileParams }, async ({ user, params }) => {
  const profile = await findProfile(user, params.id)
  if (!profile.can_view) return { ...withoutInternal(profile), bio: '', city: '' }
  const own = profile._profile
  const memberships = await db.find('fan_club_members', { user_id: profile.id, status: 'active' })
  const clubs = await db.find('fan_clubs', { id: { $in: memberships.map((m) => m.club_id) }, status: 'approved' }, { sort: { name: 1 } })
  // Private clubs only show to the member themselves and to other members of that club.
  const viewerClubs = user ? new Set((await db.find('fan_club_members', { user_id: user.id, status: 'active' })).map((m) => m.club_id)) : new Set()
  const shown = clubs.filter((c) => c.visibility === 'public' || profile.id === user?.id || viewerClubs.has(c.id))
  const stars = await byId('celebrities', shown.map((c) => c.celebrity_id))
  const subscription = await currentSubscription(profile.id)
  return {
    ...withoutInternal(profile), ...(await favouritesOf(profile.id)), fan_of: await fanOf(own),
    links: { instagram: own.instagram_url ?? null, youtube: own.youtube_url ?? null }, interests: own.interests,
    // A picture for each club: the star's photo for a star's club, otherwise the cover.
    clubs: shown.map((c) => ({ id: c.id, name: c.name, is_official: Boolean(c.is_official), photo_url: publicMediaUrl(stars.get(c.celebrity_id)?.photo_media_id ?? c.cover_media_id) })),
    plan: subscription && { name: subscription.name, name_te: subscription.name_te },
  }
})

p.get('/profiles/:id/posts', {
  summary: "A member's posts that you are allowed to see. kind=video lists only their videos.", params: profileParams, paginated: true,
  query: pageQuery.extend({ kind: z.enum(['video', 'photo', 'text', 'link']).optional() }),
}, async ({ user, params, query }) => {
  const profile = await findProfile(user, params.id)
  return listPosts(user, query, { author_id: profile.id, club_id: null, ...(query.kind && { kind: query.kind }) })
})

for (const [name, mine, theirs] of [['followers', 'followee_id', 'follower_id'], ['following', 'follower_id', 'followee_id']]) {
  p.get(`/profiles/:id/${name}`, { summary: `List ${name}. Hidden when the profile is private.`, params: profileParams, query: pageQuery, paginated: true }, async ({ user, params, query }) => {
    const profile = await findProfile(user, params.id)
    if (!profile.can_view) return { items: [], page: query.page, limit: query.limit, hasMore: false }
    const blocked = await blockedIds(user?.id)
    return paginatePipeline('follows', [
      { $match: { [mine]: profile.id, status: 'accepted', [theirs]: { $nin: blocked } } },
      { $lookup: { from: 'users', localField: theirs, foreignField: 'id', as: 'account' } },
      { $match: { 'account.status': VISIBLE_ACCOUNT.status } },
      { $sort: { created_at: -1, [theirs]: 1 } },
      { $project: { person: `$${theirs}` } },
    ], query, { map: (rows) => cards(rows.map((x) => x.person), user?.id) })
  })
}
