import { z } from 'zod'
import { db, transaction } from '../db/index.js'
import { attachMedia, publicMediaUrl, releaseMedia, signedMediaUrl } from '../lib/media.js'
import { notify } from '../lib/notify.js'
import { award, qualifyReferral } from '../lib/points.js'
import { api } from '../lib/route.js'
import { currentSubscription } from './payments.js'
import { badRequest, filters, forbidden, httpsUrl, id, idParams, like, notFound, pageQuery, paginate, setting, text } from '../lib/util.js'

const r = api('posts')
export default r.router

/*
 * The single rule for who can see a post. Feeds, profiles, clubs, search, comments, reactions, saves
 * and media all use it. $1 is always the viewer's id, or null for a guest. p is the post.
 */
export const VISIBLE = `
  EXISTS (SELECT 1 FROM users au JOIN user_profiles ap ON ap.user_id = au.id WHERE au.id = p.author_id AND au.status IN ('active','restricted')
    AND (p.club_id IS NOT NULL OR au.id = $1 OR NOT ap.is_private
      OR EXISTS (SELECT 1 FROM follows vf WHERE vf.follower_id = $1 AND vf.followee_id = au.id AND vf.status = 'accepted')))
  AND NOT EXISTS (SELECT 1 FROM blocks vb WHERE (vb.blocker_id = $1 AND vb.blocked_id = p.author_id) OR (vb.blocker_id = p.author_id AND vb.blocked_id = $1))
  AND (p.club_id IS NULL OR EXISTS (SELECT 1 FROM fan_clubs vc WHERE vc.id = p.club_id AND vc.status = 'approved' AND (vc.visibility = 'public'
      OR EXISTS (SELECT 1 FROM fan_club_members vm WHERE vm.club_id = vc.id AND vm.user_id = $1 AND vm.status = 'active'))))
  AND (p.status = 'published' OR (p.status = 'pending' AND p.author_id = $1))`

const AUTHOR = (column) => `(SELECT jsonb_build_object('id', x.user_id, 'username', x.username, 'display_name', x.display_name, 'avatar', x.avatar_media_id,
  'city', CASE WHEN x.show_city THEN x.city ELSE '' END,
  'favourite', (SELECT jsonb_build_object('name', c.name, 'name_te', c.name_te) FROM user_favourites f JOIN celebrities c ON c.id = f.celebrity_id WHERE f.user_id = x.user_id ORDER BY f.created_at LIMIT 1))
  FROM user_profiles x WHERE x.user_id = ${column}) AS author`
const toAuthor = ({ avatar, ...a }) => ({ ...a, avatar_url: publicMediaUrl(avatar) })

const POST = `SELECT p.id, p.kind, p.body, p.link_url, p.is_announcement, p.status, p.created_at, p.author_id = $1 AS is_mine, ${AUTHOR('p.author_id')},
  (SELECT jsonb_build_object('id', c.id, 'name', c.name) FROM fan_clubs c WHERE c.id = p.club_id) AS club,
  (SELECT jsonb_build_object('id', m.id, 'title', m.title, 'title_te', m.title_te, 'poster', m.poster_media_id) FROM movies m WHERE m.id = p.movie_id) AS movie,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'width', a.width, 'height', a.height) ORDER BY pm.sort_order)
    FROM post_media pm JOIN media_assets a ON a.id = pm.media_id WHERE pm.post_id = p.id), '[]') AS media,
  (SELECT count(*) FROM reactions x WHERE x.post_id = p.id) AS reaction_count,
  (SELECT count(*) FROM comments x WHERE x.post_id = p.id AND x.status = 'published') AS comment_count,
  (SELECT type FROM reactions x WHERE x.post_id = p.id AND x.user_id = $1) AS my_reaction,
  EXISTS (SELECT 1 FROM saved_posts s WHERE s.post_id = p.id AND s.user_id = $1) AS saved
  FROM posts p`
const toPost = (row) => ({ ...row, author: toAuthor(row.author), movie: row.movie && { ...row.movie, poster_url: publicMediaUrl(row.movie.poster) }, media: row.media.map((m) => ({ ...m, url: signedMediaUrl(m.id) })) })

export async function listPosts(user, query, build, order = 'p.created_at DESC, p.id', join = '') {
  const f = filters([user?.id ?? null]).raw(VISIBLE)
  build?.(f)
  const page = await paginate(`${POST} ${join} ${f.sql} ORDER BY ${order}`, f.params, query)
  return { ...page, items: page.items.map(toPost) }
}

export async function visiblePost(user, postId, tx = db) {
  const row = await tx.one(`SELECT p.id, p.author_id, p.club_id, p.status FROM posts p WHERE p.id = $2 AND ${VISIBLE}`, [user?.id ?? null, postId])
  if (!row) throw notFound('Post')
  return row
}

/** Returns published or pending, using the configured moderation mode and blocked words. */
async function initialStatus(tx, body) {
  const mode = await setting('post_moderation_mode', tx)
  if (mode === 'queue') return 'pending'
  if (mode === 'auto') return 'published'
  const words = await setting('blocked_words', tx)
  const lower = body.toLowerCase()
  return words.some((w) => w.trim() && lower.includes(w.trim().toLowerCase())) ? 'pending' : 'published'
}

/** Work that should only happen once a post is live. Also used when a moderator approves a post. */
export async function afterPublish(tx, post) {
  await award(tx, post.author_id, 'post_published', post.id)
  await qualifyReferral(tx, post.author_id, 'first_post')
  if (post.club_id && post.is_announcement) {
    const club = await tx.one('SELECT name FROM fan_clubs WHERE id = $1', [post.club_id])
    const members = await tx.many("SELECT user_id FROM fan_club_members WHERE club_id = $1 AND status = 'active' AND user_id <> $2", [post.club_id, post.author_id])
    await notify(tx, members.map((m) => m.user_id), 'club_announcement', { club: club.name, postId: post.id }, `announcement:${post.id}`)
  }
}

// ── Posts ──
r.get('/posts', {
  summary: 'The feed: for_you (recent posts, boosted by people, clubs and stars you follow), following, latest or popular.', paginated: true,
  query: pageQuery.extend({
    feed: z.enum(['for_you', 'following', 'latest', 'popular']).default('latest'),
    tag: text(50, 0).optional(), q: text(80, 0).optional(), movie_id: id.optional(), celebrity_id: id.optional(), club_id: id.optional(),
  }),
}, ({ user, query }) => {
  const build = (f) => {
    f.add('EXISTS (SELECT 1 FROM post_hashtags h WHERE h.post_id = p.id AND h.tag = ?)', query.tag?.replace('#', '').toLowerCase())
      .add('p.body ILIKE ?', like(query.q)).add('p.movie_id = ?', query.movie_id).add('p.celebrity_id = ?', query.celebrity_id).add('p.club_id = ?', query.club_id)
    if (query.feed === 'following') {
      f.raw(`(p.author_id = $1 OR EXISTS (SELECT 1 FROM follows x WHERE x.follower_id = $1 AND x.followee_id = p.author_id AND x.status = 'accepted')
        OR EXISTS (SELECT 1 FROM fan_club_members x WHERE x.user_id = $1 AND x.club_id = p.club_id AND x.status = 'active')
        OR EXISTS (SELECT 1 FROM user_favourites x WHERE x.user_id = $1 AND (x.movie_id = p.movie_id OR x.celebrity_id = p.celebrity_id)))`)
    }
    if (query.feed === 'popular') f.raw("p.created_at > now() - interval '7 days'")
  }
  const order = {
    popular: `((SELECT count(*) FROM reactions x WHERE x.post_id = p.id) + 2 * (SELECT count(*) FROM comments x WHERE x.post_id = p.id AND x.status = 'published')) DESC, p.created_at DESC, p.id`,
    for_you: `p.created_at
      + CASE WHEN EXISTS (SELECT 1 FROM follows x WHERE x.follower_id = $1 AND x.followee_id = p.author_id AND x.status = 'accepted') THEN interval '12 hours' ELSE interval '0' END
      + CASE WHEN EXISTS (SELECT 1 FROM user_favourites x WHERE x.user_id = $1 AND (x.movie_id = p.movie_id OR x.celebrity_id = p.celebrity_id)) THEN interval '8 hours' ELSE interval '0' END
      + CASE WHEN EXISTS (SELECT 1 FROM fan_club_members x WHERE x.user_id = $1 AND x.club_id = p.club_id AND x.status = 'active') THEN interval '8 hours' ELSE interval '0' END DESC, p.id`,
  }[query.feed] ?? (query.club_id ? 'p.is_announcement DESC, p.created_at DESC, p.id' : undefined)
  return listPosts(user, query, build, order)
})

r.get('/posts/trending', { summary: 'Hashtags used most in posts that everyone can see, over 7 days' }, async () => ({
  items: await db.many(
    `SELECT h.tag, count(*) AS posts FROM post_hashtags h JOIN posts p ON p.id = h.post_id
     WHERE p.created_at > now() - interval '7 days' AND ${VISIBLE} GROUP BY h.tag ORDER BY posts DESC, h.tag LIMIT 12`, [null]),
}))

r.get('/posts/saved', { summary: 'Posts you saved that you can still see', auth: 'member', query: pageQuery, paginated: true }, ({ user, query }) =>
  listPosts(user, query, null, 'sv.created_at DESC, p.id', 'JOIN saved_posts sv ON sv.post_id = p.id AND sv.user_id = $1'))

r.post('/posts', {
  summary: 'Create a text, photo, video or link post, optionally in a club', auth: 'contributor', status: 201,
  body: z.object({
    body: text(3000, 0).default(''), link_url: httpsUrl.optional(), media_ids: z.array(id).max(6).default([]),
    club_id: id.optional(), movie_id: id.optional(), celebrity_id: id.optional(), is_announcement: z.boolean().default(false),
  }).refine((b) => b.body || b.link_url || b.media_ids.length, 'Write something, or add a photo, video or link'),
}, async ({ user, body }) => {
  const postId = await transaction(async (tx) => {
    if (body.is_announcement && !body.club_id) throw badRequest('Only club posts can be announcements.')
    if (body.club_id) {
      const member = await tx.one(
        `SELECT m.role, m.permissions FROM fan_club_members m JOIN fan_clubs c ON c.id = m.club_id
         WHERE m.club_id = $1 AND m.user_id = $2 AND m.status = 'active' AND c.status = 'approved'`, [body.club_id, user.id])
      if (!member) throw forbidden('Join this club to post in it.')
      if (body.is_announcement && !(member.role === 'admin' && member.permissions.includes('publish'))) throw forbidden('You cannot publish announcements in this club.')
      // Club admins can always post. Everyone else needs a plan that includes posting in clubs.
      if (member.role !== 'admin' && await setting('club_posting_requires_subscription', tx) && !(await currentSubscription(user.id, tx))?.can_post_in_clubs) {
        throw forbidden('Become a member to post in fan clubs.', 'SUBSCRIPTION_REQUIRED')
      }
    }
    const media = []
    for (const m of body.media_ids) media.push(await attachMedia(tx, user.id, m, 'post'))
    const hasVideo = media.some((m) => m.kind === 'video')
    if (hasVideo && media.length > 1) throw badRequest('Add either one video or up to six photos.')
    const kind = hasVideo ? 'video' : media.length ? 'photo' : body.link_url ? 'link' : 'text'
    const status = await initialStatus(tx, `${body.body} ${body.link_url ?? ''}`)
    const post = await tx.one(
      `INSERT INTO posts (author_id, club_id, movie_id, celebrity_id, kind, body, link_url, is_announcement, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [user.id, body.club_id, body.movie_id, body.celebrity_id, kind, body.body, body.link_url, body.is_announcement, status])
    for (const [i, m] of media.entries()) await tx.query('INSERT INTO post_media VALUES ($1,$2,$3)', [post.id, m.id, i])
    // Telugu vowel signs are combining marks (\p{M}), so hashtags must allow them.
    const tags = [...new Set([...body.body.matchAll(/#([\p{L}\p{M}\p{N}_]{2,50})/gu)].map((m) => m[1].toLowerCase()))].slice(0, 10)
    for (const tag of tags) await tx.query('INSERT INTO post_hashtags VALUES ($1,$2)', [post.id, tag])
    if (status === 'published') await afterPublish(tx, post)
    return post.id
  })
  return toPost(await db.one(`${POST} WHERE p.id = $2`, [user.id, postId]))
})

r.get('/posts/:id', { summary: 'View one post', params: idParams }, async ({ user, params }) => {
  const row = await db.one(`${POST} WHERE p.id = $2 AND ${VISIBLE}`, [user?.id ?? null, params.id])
  if (!row) throw notFound('Post')
  return toPost(row)
})

r.del('/posts/:id', { summary: 'Delete your own post', auth: 'user', params: idParams }, ({ user, params }) => transaction(async (tx) => {
  const row = await tx.one("UPDATE posts SET status = 'removed', moderation_note = 'Deleted by author' WHERE id = $1 AND author_id = $2 AND status IN ('published','pending') RETURNING id", [params.id, user.id])
  if (!row) throw notFound('Post')
  for (const m of await tx.many('SELECT media_id FROM post_media WHERE post_id = $1', [row.id])) await releaseMedia(tx, m.media_id)
}))

r.put('/posts/:id/save', { summary: 'Save a post', auth: 'member', params: idParams }, async ({ user, params }) => {
  await visiblePost(user, params.id)
  await db.query('INSERT INTO saved_posts (user_id, post_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [user.id, params.id])
})
r.del('/posts/:id/save', { summary: 'Remove a post from your saved list', auth: 'member', params: idParams }, async ({ user, params }) => {
  await db.query('DELETE FROM saved_posts WHERE user_id = $1 AND post_id = $2', [user.id, params.id])
})

// ── Comments ──
const c = api('comments')
export const commentsRouter = c.router
const nameOf = async (tx, userId) => (await tx.one('SELECT display_name FROM user_profiles WHERE user_id = $1', [userId])).display_name

c.get('/posts/:id/comments', { summary: 'Comments on a post, or the replies to one comment', params: idParams, query: pageQuery.extend({ parent_id: id.optional() }), paginated: true }, async ({ user, params, query }) => {
  await visiblePost(user, params.id)
  const f = filters([user?.id ?? null]).add('c.post_id = ?', params.id)
    .raw("(c.status = 'published' OR (c.status = 'pending' AND c.author_id = $1))")
    .raw("EXISTS (SELECT 1 FROM users x WHERE x.id = c.author_id AND x.status IN ('active','restricted'))")
    .raw('NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = $1 AND b.blocked_id = c.author_id) OR (b.blocker_id = c.author_id AND b.blocked_id = $1))')
  if (query.parent_id) f.add('c.parent_id = ?', query.parent_id)
  else f.raw('c.parent_id IS NULL')
  const page = await paginate(
    `SELECT c.id, c.parent_id, c.body, c.status, c.created_at, c.author_id = $1 AS is_mine, ${AUTHOR('c.author_id')},
       (SELECT count(*) FROM comments x WHERE x.parent_id = c.id AND x.status = 'published') AS reply_count,
       (SELECT count(*) FROM reactions x WHERE x.comment_id = c.id) AS reaction_count,
       (SELECT type FROM reactions x WHERE x.comment_id = c.id AND x.user_id = $1) AS my_reaction
     FROM comments c ${f.sql} ORDER BY c.created_at, c.id`, f.params, query)
  return { ...page, items: page.items.map((row) => ({ ...row, author: toAuthor(row.author) })) }
})

c.post('/posts/:id/comments', {
  summary: 'Add a comment or reply', auth: 'contributor', status: 201, params: idParams, body: z.object({ body: text(1000), parent_id: id.optional() }),
}, ({ user, params, body }) => transaction(async (tx) => {
  const post = await visiblePost(user, params.id, tx)
  if (post.status !== 'published') throw badRequest('This post is still being reviewed.')
  let parent = null
  if (body.parent_id) {
    parent = await tx.one("SELECT id, parent_id, author_id FROM comments WHERE id = $1 AND post_id = $2 AND status = 'published'", [body.parent_id, post.id])
    if (!parent) throw notFound('Comment')
    if (await tx.one('SELECT 1 FROM blocks WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1)', [user.id, parent.author_id])) throw notFound('Comment')
  }
  const status = await initialStatus(tx, body.body)
  // Replies are one level deep, so a reply to a reply joins the same thread.
  const row = await tx.one('INSERT INTO comments (post_id, parent_id, author_id, body, status) VALUES ($1,$2,$3,$4,$5) RETURNING id, status',
    [post.id, parent ? parent.parent_id ?? parent.id : null, user.id, body.body, status])
  if (status === 'published') {
    const data = { name: await nameOf(tx, user.id), postId: post.id }
    if (parent && parent.author_id !== user.id) await notify(tx, parent.author_id, 'reply', data, `reply:${row.id}`)
    if (post.author_id !== user.id && post.author_id !== parent?.author_id) await notify(tx, post.author_id, 'comment', data, `comment:${row.id}`)
  }
  return row
}))

c.del('/comments/:id', { summary: 'Delete your own comment', auth: 'user', params: idParams }, async ({ user, params }) => {
  const row = await db.one("UPDATE comments SET status = 'removed', moderation_note = 'Deleted by author' WHERE id = $1 AND author_id = $2 AND status IN ('published','pending') RETURNING id", [params.id, user.id])
  if (!row) throw notFound('Comment')
})

// ── Reactions ──
const x = api('reactions')
export const reactionsRouter = x.router
const target = z.object({ type: z.enum(['post', 'comment']), id })
export const REACTIONS = ['like', 'love', 'whistle', 'fire']
export const ANIMATED_REACTIONS = ['blockbuster', 'clap', 'starstruck']

async function reactionPost(user, params) {
  if (params.type === 'post') return visiblePost(user, params.id)
  const comment = await db.one("SELECT post_id, author_id FROM comments WHERE id = $1 AND status = 'published'", [params.id])
  if (!comment) throw notFound('Comment')
  return visiblePost(user, comment.post_id)
}

x.put('/reactions/:type/:id', {
  summary: 'Add or change your reaction. Animated reactions need a plan that includes them.', auth: 'contributor', params: target,
  body: z.object({ reaction: z.enum([...REACTIONS, ...ANIMATED_REACTIONS]) }),
}, async ({ user, params, body }) => {
  if (ANIMATED_REACTIONS.includes(body.reaction) && !(await currentSubscription(user.id))?.animated_reactions) {
    throw forbidden('Animated reactions are for members.', 'SUBSCRIPTION_REQUIRED')
  }
  const post = await reactionPost(user, params)
  await db.query(`INSERT INTO reactions (user_id, ${params.type}_id, type) VALUES ($1,$2,$3) ON CONFLICT (user_id, ${params.type}_id) DO UPDATE SET type = EXCLUDED.type`,
    [user.id, params.id, body.reaction])
  if (params.type === 'post' && post.author_id !== user.id) {
    await notify(db, post.author_id, 'like', { name: await nameOf(db, user.id), postId: post.id }, `like:${post.id}:${user.id}`)
  }
})
x.del('/reactions/:type/:id', { summary: 'Remove your reaction', auth: 'member', params: target }, async ({ user, params }) => {
  await db.query(`DELETE FROM reactions WHERE user_id = $1 AND ${params.type}_id = $2`, [user.id, params.id])
})

// ── Follows and blocks ──
const w = api('follows')
export const followsRouter = w.router

w.put('/follows/:id', { summary: 'Follow a member, or ask to follow a private account', auth: 'contributor', params: idParams }, ({ user, params }) => transaction(async (tx) => {
  if (params.id === user.id) throw badRequest('You cannot follow yourself.')
  // Locking both accounts in a fixed order stops a follow and a block from crossing over.
  await tx.query('SELECT id FROM users WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [[user.id, params.id]])
  const other = await tx.one(
    `SELECT p.is_private FROM users u JOIN user_profiles p ON p.user_id = u.id WHERE u.id = $1 AND u.status IN ('active','restricted') AND u.onboarded_at IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = $1 AND b.blocked_id = $2) OR (b.blocker_id = $2 AND b.blocked_id = $1))`, [params.id, user.id])
  if (!other) throw notFound('Profile')
  const status = other.is_private ? 'pending' : 'accepted'
  const row = await tx.one('INSERT INTO follows VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING status', [user.id, params.id, status])
  if (row) await notify(tx, params.id, status === 'pending' ? 'follow_request' : 'follow', { name: await nameOf(tx, user.id), userId: user.id }, `follow:${user.id}:${status}`)
  return row ?? tx.one('SELECT status FROM follows WHERE follower_id = $1 AND followee_id = $2', [user.id, params.id])
}))
w.del('/follows/:id', { summary: 'Unfollow a member or cancel your request', auth: 'member', params: idParams }, async ({ user, params }) => {
  await db.query('DELETE FROM follows WHERE follower_id = $1 AND followee_id = $2', [user.id, params.id])
})
w.get('/follows/requests', { summary: 'People waiting to follow you', auth: 'member', query: pageQuery, paginated: true }, async ({ user, query }) => {
  const page = await paginate(`SELECT ${AUTHOR('f.follower_id')} FROM follows f WHERE f.followee_id = $1 AND f.status = 'pending' ORDER BY f.created_at, f.follower_id`, [user.id], query)
  return { ...page, items: page.items.map((row) => toAuthor(row.author)) }
})
w.post('/follows/requests/:id', { summary: 'Accept or decline a follow request', auth: 'member', params: idParams, body: z.object({ accept: z.boolean() }) }, ({ user, params, body }) => transaction(async (tx) => {
  const row = await tx.one(body.accept
    ? "UPDATE follows SET status = 'accepted' WHERE follower_id = $1 AND followee_id = $2 AND status = 'pending' RETURNING status"
    : "DELETE FROM follows WHERE follower_id = $1 AND followee_id = $2 AND status = 'pending' RETURNING status", [params.id, user.id])
  if (!row) throw notFound('Follow request')
  if (body.accept) await notify(tx, params.id, 'follow_accepted', { name: await nameOf(tx, user.id), userId: user.id }, `follow_accepted:${user.id}`)
}))

w.get('/follows/blocked', { summary: 'Accounts you blocked', auth: 'user', query: pageQuery, paginated: true }, async ({ user, query }) => {
  const page = await paginate(`SELECT ${AUTHOR('b.blocked_id')} FROM blocks b WHERE b.blocker_id = $1 ORDER BY b.created_at DESC, b.blocked_id`, [user.id], query)
  return { ...page, items: page.items.map((row) => toAuthor(row.author)) }
})
w.put('/follows/blocked/:id', { summary: 'Block an account. This also removes follows in both directions.', auth: 'user', params: idParams }, ({ user, params }) => transaction(async (tx) => {
  if (params.id === user.id) throw badRequest('You cannot block yourself.')
  await tx.query('SELECT id FROM users WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [[user.id, params.id]])
  await tx.query('INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [user.id, params.id])
  await tx.query('DELETE FROM follows WHERE (follower_id = $1 AND followee_id = $2) OR (follower_id = $2 AND followee_id = $1)', [user.id, params.id])
}))
w.del('/follows/blocked/:id', { summary: 'Unblock an account', auth: 'user', params: idParams }, async ({ user, params }) => {
  await db.query('DELETE FROM blocks WHERE blocker_id = $1 AND blocked_id = $2', [user.id, params.id])
})
