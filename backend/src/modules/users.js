import { z } from 'zod'
import { db, transaction } from '../db/index.js'
import { attachMedia, publicMediaUrl, releaseMedia } from '../lib/media.js'
import { award, balanceOf, qualifyReferral } from '../lib/points.js'
import { api } from '../lib/route.js'
import { audit, badRequest, conflict, filters, httpsUrl, id, like, notFound, pageQuery, paginate, setting, text, urlAllowed } from '../lib/util.js'
import { requestOtp, verifyOtp } from './auth.js'
import { currentSubscription } from './payments.js'
import { listPosts } from './social.js'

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
  instagram_url: social(['instagram.com'], 'an Instagram'),
  youtube_url: social(['youtube.com', 'youtu.be'], 'a YouTube'),
}
const favourites = {
  celebrity_ids: z.array(id).max(50), movie_ids: z.array(id).max(50),
  genre_ids: z.array(id).max(20), job_category_ids: z.array(id).max(20),
}
const updateBody = z.object({ ...profileFields, ...favourites }).partial()

/** Joins the official club of the member's star. Banned members stay banned. */
async function joinFanClub(tx, userId, celebrityId) {
  const club = await tx.one("SELECT id FROM fan_clubs WHERE celebrity_id = $1 AND is_official AND status = 'approved'", [celebrityId])
  if (!club) throw badRequest('Choose a star from the list.', 'NO_FAN_CLUB')
  await tx.query("INSERT INTO fan_club_members (club_id, user_id, status) VALUES ($1,$2,'active') ON CONFLICT DO NOTHING", [club.id, userId])
  await tx.query('INSERT INTO user_favourites (user_id, celebrity_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [userId, celebrityId])
}

async function saveProfile(tx, userId, body) {
  if (body.preferred_language && !(await tx.one('SELECT 1 FROM languages WHERE code = $1 AND ui_enabled', [body.preferred_language]))) {
    throw badRequest('This language is not available yet.')
  }
  if (body.username && await tx.one('SELECT 1 FROM user_profiles WHERE lower(username) = $1 AND user_id <> $2', [body.username, userId])) {
    throw conflict('This username is taken.', 'USERNAME_TAKEN')
  }
  if (body.avatar_media_id !== undefined) {
    const current = await tx.one('SELECT avatar_media_id AS media FROM user_profiles WHERE user_id = $1 FOR UPDATE', [userId])
    if (current.media !== body.avatar_media_id) {
      await attachMedia(tx, userId, body.avatar_media_id, 'avatar')
      await releaseMedia(tx, current.media)
    }
  }
  if (body.fan_of_celebrity_id) {
    const current = await tx.one('SELECT fan_of_celebrity_id AS id FROM user_profiles WHERE user_id = $1', [userId])
    if (current.id !== body.fan_of_celebrity_id) await joinFanClub(tx, userId, body.fan_of_celebrity_id)
  }
  const entries = Object.keys(profileFields).filter((k) => body[k] !== undefined)
  if (entries.length) {
    await tx.query(`UPDATE user_profiles SET ${entries.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE user_id = $1`, [userId, ...entries.map((k) => body[k])])
  }
  for (const [key, column] of [['celebrity_ids', 'celebrity_id'], ['movie_ids', 'movie_id'], ['genre_ids', 'genre_id']]) {
    if (!body[key]) continue
    await tx.query(`DELETE FROM user_favourites WHERE user_id = $1 AND ${column} IS NOT NULL AND NOT (${column} = ANY($2::uuid[]))`, [userId, body[key]])
    await tx.query(`INSERT INTO user_favourites (user_id, ${column}) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`, [userId, body[key]])
  }
  if (body.job_category_ids) {
    await tx.query('DELETE FROM user_job_interests WHERE user_id = $1', [userId])
    await tx.query('INSERT INTO user_job_interests SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING', [userId, body.job_category_ids])
  }
}

const FAVOURITES = `
  COALESCE((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'name_te', c.name_te) ORDER BY c.name)
    FROM user_favourites f JOIN celebrities c ON c.id = f.celebrity_id WHERE f.user_id = u.id), '[]') AS favourite_celebrities,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'name', m.title, 'name_te', m.title_te) ORDER BY m.title)
    FROM user_favourites f JOIN movies m ON m.id = f.movie_id WHERE f.user_id = u.id), '[]') AS favourite_movies,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'name_te', g.name_te) ORDER BY g.name)
    FROM user_favourites f JOIN genres g ON g.id = f.genre_id WHERE f.user_id = u.id), '[]') AS favourite_genres`
const FAN_OF = `(SELECT jsonb_build_object('id', c.id, 'name', c.name, 'name_te', c.name_te,
    'club_id', (SELECT id FROM fan_clubs WHERE celebrity_id = c.id AND is_official AND status = 'approved'))
  FROM celebrities c JOIN user_profiles x ON x.fan_of_celebrity_id = c.id WHERE x.user_id = u.id) AS fan_of`
const COUNTS = `
  (SELECT count(*) FROM follows WHERE followee_id = u.id AND status = 'accepted') AS followers,
  (SELECT count(*) FROM follows WHERE follower_id = u.id AND status = 'accepted') AS following`

async function me(userId) {
  const row = await db.one(
    `SELECT u.id, u.phone, u.status, u.restricted_until, u.onboarded_at, u.referral_code, u.created_at,
       p.username, p.display_name, p.bio, p.city, p.gender, p.avatar_media_id, p.preferred_language, p.interests, p.is_private, p.show_city,
       p.fan_of_celebrity_id, p.instagram_url, p.youtube_url, ${FAN_OF}, ${FAVOURITES}, ${COUNTS},
       (SELECT count(*) FROM posts WHERE author_id = u.id AND status = 'published') AS posts,
       (SELECT count(*) FROM follows WHERE followee_id = u.id AND status = 'pending') AS follow_requests,
       (SELECT count(*) FROM notifications WHERE user_id = u.id AND in_app AND read_at IS NULL) AS unread_notifications,
       COALESCE((SELECT array_agg(category_id) FROM user_job_interests WHERE user_id = u.id), '{}') AS job_category_ids,
       COALESCE((SELECT jsonb_agg(jsonb_build_object('role', role, 'scopes', scopes)) FROM user_roles WHERE user_id = u.id), '[]') AS roles,
       (SELECT created_at FROM account_deletion_requests WHERE user_id = u.id AND status = 'pending') AS deletion_requested_at
     FROM users u JOIN user_profiles p ON p.user_id = u.id WHERE u.id = $1`, [userId])
  return { ...row, avatar_url: publicMediaUrl(row.avatar_media_id), subscription: await currentSubscription(userId), points_balance: await balanceOf(userId) }
}

r.get('/users/me', { summary: 'Your account, profile and counts', auth: 'user' }, async ({ user }) => ({ ...(await me(user.id)), permissions: [...user.permissions] }))

async function recordReferral(tx, user, code) {
  const inviter = await tx.one("SELECT id FROM users WHERE referral_code = $1 AND status = 'active' AND id <> $2", [code.toUpperCase(), user.id])
  if (!inviter) throw badRequest('This referral code is not valid. Check it or leave it blank.', 'INVALID_REFERRAL')
  const s = await tx.one(
    `SELECT EXISTS (SELECT 1 FROM user_sessions x WHERE x.user_id <> $1 AND x.device_hash = me.device_hash) AS shared_device,
            EXISTS (SELECT 1 FROM user_sessions x WHERE x.user_id = $2 AND x.ip_hash = me.ip_hash) AS same_network,
            (SELECT count(*) FROM referrals WHERE inviter_id = $2 AND created_at > now() - interval '1 day') AS today
     FROM user_sessions me WHERE me.id = $3`, [user.id, inviter.id, user.session_id])
  const threshold = await setting('referral_daily_review_threshold', tx)
  const flags = [s.shared_device && 'shared_device', s.same_network && 'same_network', s.today >= threshold && 'high_volume'].filter(Boolean)
  await tx.query('INSERT INTO referrals (inviter_id, invitee_id, status, risk_flags) VALUES ($1,$2,$3,$4)',
    [inviter.id, user.id, flags.length ? 'review' : 'pending', flags])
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
    const done = await tx.one("UPDATE users SET onboarded_at = now(), terms_accepted_at = now(), terms_version = (SELECT value #>> '{}' FROM app_settings WHERE key = 'terms_version') WHERE id = $1 AND onboarded_at IS NULL RETURNING id", [user.id])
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
    if (body.is_private === false) await tx.query("UPDATE follows SET status = 'accepted' WHERE followee_id = $1 AND status = 'pending'", [user.id])
  })
  return me(user.id)
})

r.put('/users/me/favourites/:type/:id', {
  summary: 'Follow an actor, director or movie', auth: 'member', params: z.object({ type: z.enum(['celebrity', 'movie']), id }),
}, async ({ user, params }) => {
  await db.query(`INSERT INTO user_favourites (user_id, ${params.type}_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [user.id, params.id])
})
r.del('/users/me/favourites/:type/:id', {
  summary: 'Unfollow an actor, director or movie', auth: 'member', params: z.object({ type: z.enum(['celebrity', 'movie']), id }),
}, async ({ user, params }) => {
  await db.query(`DELETE FROM user_favourites WHERE user_id = $1 AND ${params.type}_id = $2`, [user.id, params.id])
})

// ── Account deletion ──
r.post('/users/me/deletion/otp', { summary: 'Send a WhatsApp code to confirm account deletion', auth: 'user', limit: 'strict' }, async ({ req, user }) => {
  const { phone } = await db.one('SELECT phone FROM users WHERE id = $1', [user.id])
  return requestOtp(phone, 'delete_account', req.ip)
})
r.post('/users/me/deletion', {
  summary: 'Request account deletion, confirmed with a WhatsApp code', auth: 'user', limit: 'strict',
  body: z.object({ challengeId: id, code: z.string().regex(/^\d{6}$/), reason: text(500, 0).default('') }),
}, async ({ req, user, body }) => {
  const verified = await verifyOtp(body.challengeId, body.code, 'delete_account')
  await transaction(async (tx) => {
    if (!(await tx.one('SELECT 1 FROM users WHERE id = $1 AND phone = $2', [user.id, verified]))) throw badRequest('This code is for a different account.')
    if (!(await tx.one('INSERT INTO account_deletion_requests (user_id, reason) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING id', [user.id, body.reason]))) {
      throw conflict('You have already asked to delete this account.')
    }
    await audit(tx, req, 'account.deletion_requested', 'user', user.id)
  })
  return { status: 'pending' }
})
r.del('/users/me/deletion', { summary: 'Cancel your pending deletion request', auth: 'user' }, ({ req, user }) => transaction(async (tx) => {
  const row = await tx.one("UPDATE account_deletion_requests SET status = 'cancelled', processed_at = now() WHERE user_id = $1 AND status = 'pending' RETURNING id", [user.id])
  if (!row) throw notFound('Deletion request')
  await audit(tx, req, 'account.deletion_cancelled', 'user', user.id)
}))

// ── Public profiles ──
const p = api('profiles')
export const profilesRouter = p.router
const profileParams = z.object({ id: z.string().min(3).max(40) })
const NOT_BLOCKED = 'NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = $1 AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = $1))'
const CARD = `u.id, p.username, p.display_name, p.avatar_media_id, p.bio, p.is_private, CASE WHEN p.show_city THEN p.city ELSE '' END AS city,
  (SELECT status FROM follows WHERE follower_id = $1 AND followee_id = u.id) AS follow_status`
const toCard = ({ avatar_media_id: avatar, ...row }) => ({ ...row, avatar_url: publicMediaUrl(avatar) })

/** Finds a profile by id or username. Blocked and inactive accounts look as if they do not exist. */
async function findProfile(viewer, ref) {
  const row = await db.one(
    `SELECT ${CARD}, u.created_at, ${COUNTS},
       (SELECT count(*) FROM posts x WHERE x.author_id = u.id AND x.status = 'published' AND x.club_id IS NULL) AS posts
     FROM users u JOIN user_profiles p ON p.user_id = u.id
     WHERE (u.id::text = $2 OR lower(p.username) = lower($2)) AND u.status IN ('active','restricted') AND u.onboarded_at IS NOT NULL AND ${NOT_BLOCKED}`,
    [viewer?.id ?? null, ref])
  if (!row) throw notFound('Profile')
  const isMe = row.id === viewer?.id
  return { ...toCard(row), is_me: isMe, can_view: isMe || !row.is_private || row.follow_status === 'accepted' }
}

p.get('/profiles', { summary: 'Search for members', query: pageQuery.extend({ q: text(60, 0).optional() }), paginated: true }, async ({ user, query }) => {
  const f = filters([user?.id ?? null]).raw("u.status IN ('active','restricted') AND u.onboarded_at IS NOT NULL").raw(NOT_BLOCKED)
    .add('(p.display_name ILIKE ? OR p.username ILIKE ?)', like(query.q))
  const page = await paginate(`SELECT ${CARD} FROM users u JOIN user_profiles p ON p.user_id = u.id ${f.sql} ORDER BY p.display_name, u.id`, f.params, query)
  return { ...page, items: page.items.map(toCard) }
})

p.get('/profiles/:id', { summary: 'View a profile by id or username. Private profiles show limited details.', params: profileParams }, async ({ user, params }) => {
  const profile = await findProfile(user, params.id)
  if (!profile.can_view) return { ...profile, bio: '', city: '' }
  const extra = await db.one(
    `SELECT ${FAVOURITES}, ${FAN_OF}, (SELECT jsonb_build_object('instagram', instagram_url, 'youtube', youtube_url) FROM user_profiles WHERE user_id = u.id) AS links,
       (SELECT interests FROM user_profiles WHERE user_id = u.id) AS interests,
       COALESCE((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) ORDER BY c.name) FROM fan_club_members m JOIN fan_clubs c ON c.id = m.club_id
         WHERE m.user_id = u.id AND m.status = 'active' AND c.status = 'approved' AND (c.visibility = 'public' OR u.id = $2
           OR EXISTS (SELECT 1 FROM fan_club_members v WHERE v.club_id = c.id AND v.user_id = $2 AND v.status = 'active'))), '[]') AS clubs
     FROM users u WHERE u.id = $1`, [profile.id, user?.id ?? null])
  const subscription = await currentSubscription(profile.id)
  return { ...profile, ...extra, plan: subscription && { name: subscription.name, name_te: subscription.name_te } }
})

p.get('/profiles/:id/posts', { summary: "A member's posts that you are allowed to see", params: profileParams, query: pageQuery, paginated: true }, async ({ user, params, query }) => {
  const profile = await findProfile(user, params.id)
  return listPosts(user, query, (f) => f.add('p.author_id = ?', profile.id).raw('p.club_id IS NULL'))
})

for (const [name, mine, theirs] of [['followers', 'followee_id', 'follower_id'], ['following', 'follower_id', 'followee_id']]) {
  p.get(`/profiles/:id/${name}`, { summary: `List ${name}. Hidden when the profile is private.`, params: profileParams, query: pageQuery, paginated: true }, async ({ user, params, query }) => {
    const profile = await findProfile(user, params.id)
    if (!profile.can_view) return { items: [], page: query.page, limit: query.limit, hasMore: false }
    const page = await paginate(
      `SELECT ${CARD} FROM follows f JOIN users u ON u.id = f.${theirs} JOIN user_profiles p ON p.user_id = u.id
       WHERE f.${mine} = $2 AND f.status = 'accepted' AND u.status IN ('active','restricted') AND ${NOT_BLOCKED} ORDER BY f.created_at DESC, u.id`,
      [user?.id ?? null, profile.id], query)
    return { ...page, items: page.items.map(toCard) }
  })
}
