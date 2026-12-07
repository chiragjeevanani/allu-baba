import { z } from 'zod'
import { db, lockUser, newId, transaction } from '../db/index.js'
import { attachMedia, publicMediaUrl, releaseMedia, signedMediaUrl } from '../lib/media.js'
import { notify } from '../lib/notify.js'
import { badgesOf, blockedIds, VISIBLE_ACCOUNT } from '../lib/people.js'
import { award, qualifyReferral } from '../lib/points.js'
import { api } from '../lib/route.js'
import { currentSubscription } from './payments.js'
import { badRequest, byId, forbidden, httpsUrl, id, idParams, like, notFound, pageQuery, paginate, paginatePipeline, setting, text } from '../lib/util.js'

const r = api('posts')
export default r.router
const HOUR = 3_600_000

/**
 * The language a post is written in, from its letters: Telugu or Hindi (Devanagari) script, otherwise English.
 * Home shows posts in the member's own language first.
 */
export function languageOf(text) {
  const te = (text.match(/[\u0C00-\u0C7F]/g) ?? []).length
  const hi = (text.match(/[\u0900-\u097F]/g) ?? []).length
  if (!te && !hi) return 'en'
  return te >= hi ? 'te' : 'hi'
}

/** Telugu vowel signs are combining marks (\p{M}), so hashtags must allow them. */
const hashtagsOf = (text) => [...new Set([...text.matchAll(/#([\p{L}\p{M}\p{N}_]{2,50})/gu)].map((m) => m[1].toLowerCase()))].slice(0, 10)

/*
 * The single rule for who can see a post. Feeds, profiles, clubs, search, comments, reactions, saves
 * and media all use it:
 *  - the author's account is active or restricted, and neither person has blocked the other;
 *  - outside clubs, a private author's posts are only for themselves and accepted followers;
 *  - club posts are only in approved clubs that are public or that the viewer is an active member of;
 *  - pending posts are only shown to their author.
 * visibleFilter(viewerId) returns this as a MongoDB filter on posts.
 */
export async function visibleFilter(viewerId, tx = db) {
  const [hiddenAccounts, blocked, privateProfiles, following, publicClubs, memberships] = await Promise.all([
    tx.distinct('users', 'id', { status: { $nin: VISIBLE_ACCOUNT.status.$in } }),
    blockedIds(viewerId, tx),
    tx.distinct('user_profiles', 'user_id', { is_private: true }),
    viewerId ? tx.distinct('follows', 'followee_id', { follower_id: viewerId, status: 'accepted' }) : [],
    tx.distinct('fan_clubs', 'id', { status: 'approved', visibility: 'public' }),
    viewerId ? tx.distinct('fan_club_members', 'club_id', { user_id: viewerId, status: 'active' }) : [],
  ])
  const followed = new Set(following)
  const closed = privateProfiles.filter((p) => p !== viewerId && !followed.has(p))
  const memberClubs = memberships.length ? await tx.distinct('fan_clubs', 'id', { id: { $in: memberships }, status: 'approved' }) : []
  return {
    $and: [
      { author_id: { $nin: [...hiddenAccounts, ...blocked] } },
      { $or: [{ club_id: { $ne: null } }, { author_id: { $nin: closed } }] },
      { $or: [{ club_id: null }, { club_id: { $in: [...publicClubs, ...memberClubs] } }] },
      viewerId ? { $or: [{ status: 'published' }, { status: 'pending', author_id: viewerId }] } : { status: 'published' },
    ],
  }
}

/** Author details shown on posts and comments: card fields, badges, and their star (the one they're the biggest fan of). */
export async function authorsOf(userIds, tx = db) {
  const ids = [...new Set(userIds.filter(Boolean))]
  const [profiles, favourites] = await Promise.all([
    tx.find('user_profiles', { user_id: { $in: ids } }),
    tx.find('user_favourites', { user_id: { $in: ids }, celebrity_id: { $exists: true } }, { sort: { created_at: 1 } }),
  ])
  const firstStar = new Map()
  for (const p of profiles) if (p.fan_of_celebrity_id) firstStar.set(p.user_id, p.fan_of_celebrity_id)
  for (const f of favourites) if (!firstStar.has(f.user_id)) firstStar.set(f.user_id, f.celebrity_id)
  const [stars, badges] = await Promise.all([byId('celebrities', [...firstStar.values()], tx), badgesOf(profiles, tx)])
  return new Map(profiles.map((p) => {
    // The star they're the biggest fan of comes first, then the first star they favourited.
    const star = stars.get(firstStar.get(p.user_id))
    return [p.user_id, {
      id: p.user_id, username: p.username, display_name: p.display_name, city: p.show_city ? p.city : '',
      favourite: star ? { name: star.name, name_te: star.name_te } : null, avatar_url: publicMediaUrl(p.avatar_media_id), ...badges(p),
    }]
  }))
}

/** Turns post documents into what the apps show: author, club, movie, media, counts and the viewer's own state. */
export async function hydratePosts(posts, viewerId, tx = db) {
  if (!posts.length) return []
  const ids = posts.map((p) => p.id)
  const pollIds = posts.filter((p) => p.poll).map((p) => p.id)
  const [authors, clubs, movies, links, reactionCounts, commentCounts, mine, saved, shareCounts, follows, pollCounts, myVotes] = await Promise.all([
    authorsOf(posts.map((p) => p.author_id), tx),
    byId('fan_clubs', posts.map((p) => p.club_id), tx),
    byId('movies', posts.map((p) => p.movie_id), tx),
    tx.find('post_media', { post_id: { $in: ids } }, { sort: { sort_order: 1 } }),
    tx.aggregate('reactions', [{ $match: { post_id: { $in: ids } } }, { $group: { _id: '$post_id', n: { $sum: 1 } } }]),
    tx.aggregate('comments', [{ $match: { post_id: { $in: ids }, status: 'published' } }, { $group: { _id: '$post_id', n: { $sum: 1 } } }]),
    viewerId ? tx.find('reactions', { post_id: { $in: ids }, user_id: viewerId }) : [],
    viewerId ? tx.find('saved_posts', { post_id: { $in: ids }, user_id: viewerId }) : [],
    tx.aggregate('post_shares', [{ $match: { post_id: { $in: ids } } }, { $group: { _id: '$post_id', n: { $sum: 1 } } }]),
    viewerId ? tx.find('follows', { follower_id: viewerId, followee_id: { $in: posts.map((p) => p.author_id) } }) : [],
    pollIds.length ? tx.aggregate('poll_votes', [{ $match: { post_id: { $in: pollIds } } }, { $group: { _id: { post: '$post_id', option: '$option_id' }, n: { $sum: 1 } } }]) : [],
    pollIds.length && viewerId ? tx.find('poll_votes', { post_id: { $in: pollIds }, user_id: viewerId }) : [],
  ])
  const votes = new Map(pollCounts.map((x) => [`${x._id.post}:${x._id.option}`, x.n]))
  const myVote = new Map(myVotes.map((x) => [x.post_id, x.option_id]))
  /** A poll with its vote counts and the viewer's choice. */
  const pollOf = (p) => {
    if (!p.poll) return null
    const options = p.poll.options.map((o) => ({ id: o.id, text: o.text, votes: votes.get(`${p.id}:${o.id}`) ?? 0 }))
    return { question: p.poll.question ?? '', options, total: options.reduce((sum, o) => sum + o.votes, 0), my_vote: myVote.get(p.id) ?? null }
  }
  // The three most used reactions on each post, most used first.
  const byType = await tx.aggregate('reactions', [
    { $match: { post_id: { $in: ids } } },
    { $group: { _id: { post: '$post_id', type: '$type' }, n: { $sum: 1 } } },
    { $sort: { n: -1, '_id.type': 1 } },
  ])
  const topReactions = new Map()
  for (const { _id } of byType) {
    const list = topReactions.get(_id.post) ?? []
    if (list.length < 3) topReactions.set(_id.post, [...list, _id.type])
  }
  const followOf = new Map(follows.map((x) => [x.followee_id, x.status]))
  const media = await byId('media_assets', links.map((l) => l.media_id), tx)
  const count = (rows) => new Map(rows.map((x) => [x._id, x.n]))
  const reactionsOf = count(reactionCounts), commentsOf = count(commentCounts), sharesOf = count(shareCounts)
  const myReaction = new Map(mine.map((x) => [x.post_id, x.type]))
  const savedIds = new Set(saved.map((x) => x.post_id))
  return posts.map((p) => {
    const movie = movies.get(p.movie_id)
    const club = clubs.get(p.club_id)
    return {
      id: p.id, kind: p.kind, body: p.body, link_url: p.link_url ?? null, is_announcement: p.is_announcement, status: p.status, created_at: p.created_at,
      language: p.language ?? languageOf(p.body ?? ''), edited_at: p.edited_at ?? null, poll: pollOf(p), rating: p.rating ?? null,
      is_mine: p.author_id === viewerId,
      author: authors.has(p.author_id) ? { ...authors.get(p.author_id), follow_status: followOf.get(p.author_id) ?? null } : null,
      club: club ? { id: club.id, name: club.name } : null,
      movie: movie ? { id: movie.id, title: movie.title, title_te: movie.title_te, poster: movie.poster_media_id ?? null, poster_url: publicMediaUrl(movie.poster_media_id) } : null,
      media: links.filter((l) => l.post_id === p.id).map((l) => media.get(l.media_id)).filter(Boolean)
        .map((m) => ({ id: m.id, kind: m.kind, width: m.width, height: m.height, url: signedMediaUrl(m.id) })),
      reaction_count: reactionsOf.get(p.id) ?? 0, comment_count: commentsOf.get(p.id) ?? 0, share_count: sharesOf.get(p.id) ?? 0,
      top_reactions: topReactions.get(p.id) ?? [],
      my_reaction: myReaction.get(p.id) ?? null, saved: savedIds.has(p.id),
    }
  })
}

/**
 * Lists posts the viewer can see, matching extra (a filter on posts). order is 'latest' (default),
 * 'popular', 'for_you', 'announcements' or 'saved'.
 */
export async function listPosts(user, query, extra = {}, order = 'latest') {
  const viewerId = user?.id ?? null
  const match = { $and: [await visibleFilter(viewerId), extra] }
  const map = (rows) => hydratePosts(rows, viewerId)
  // Home sends the member's language: posts written in it count as a day newer, so they come first without hiding the rest.
  const sameLanguage = query.language ? { $cond: [{ $eq: [{ $ifNull: ['$language', 'en'] }, query.language] }, 24 * HOUR, 0] } : 0
  if (query.language && order === 'latest') {
    return paginatePipeline('posts', [
      { $match: match },
      { $addFields: { score: { $add: ['$created_at', sameLanguage] } } },
      { $sort: { score: -1, id: 1 } },
      { $project: { score: 0 } },
    ], query, { map })
  }
  if (order === 'latest' || order === 'announcements') {
    const sort = order === 'announcements' ? { is_announcement: -1, created_at: -1, id: 1 } : { created_at: -1, id: 1 }
    return paginate('posts', match, query, { sort, map })
  }
  if (order === 'popular' || order === 'trending') {
    return paginatePipeline('posts', [
      { $match: match },
      { $lookup: { from: 'reactions', localField: 'id', foreignField: 'post_id', as: 'r', pipeline: [{ $project: { _id: 1 } }] } },
      { $lookup: { from: 'comments', localField: 'id', foreignField: 'post_id', as: 'c', pipeline: [{ $match: { status: 'published' } }, { $project: { _id: 1 } }] } },
      { $lookup: { from: 'post_shares', localField: 'id', foreignField: 'post_id', as: 's', pipeline: [{ $project: { _id: 1 } }] } },
      { $addFields: { score: { $add: [{ $size: '$r' }, { $multiply: [2, { $size: '$c' }] }, { $multiply: [3, { $size: '$s' }] }] } } },
      // In the member's language first, then by likes, comments and shares.
      { $addFields: { lang: query.language ? { $cond: [{ $eq: [{ $ifNull: ['$language', 'en'] }, query.language] }, 1, 0] } : 0 } },
      { $sort: { lang: -1, score: -1, created_at: -1, id: 1 } },
      { $project: { r: 0, c: 0, s: 0, score: 0, lang: 0 } },
    ], query, { map })
  }
  // For you: recent posts, boosted by people, stars, movies and clubs the viewer follows.
  const [following, favourites, clubs] = viewerId ? await Promise.all([
    db.distinct('follows', 'followee_id', { follower_id: viewerId, status: 'accepted' }),
    db.find('user_favourites', { user_id: viewerId }),
    db.distinct('fan_club_members', 'club_id', { user_id: viewerId, status: 'active' }),
  ]) : [[], [], []]
  const movies = favourites.map((f) => f.movie_id).filter(Boolean)
  const stars = favourites.map((f) => f.celebrity_id).filter(Boolean)
  const boost = (condition, hours) => ({ $cond: [condition, hours * HOUR, 0] })
  return paginatePipeline('posts', [
    { $match: match },
    {
      $addFields: {
        score: {
          $add: ['$created_at', sameLanguage, boost({ $in: ['$author_id', following] }, 12),
            boost({ $or: [{ $in: ['$movie_id', movies] }, { $in: ['$celebrity_id', stars] }] }, 8), boost({ $in: ['$club_id', clubs] }, 8)],
        },
      },
    },
    { $sort: { score: -1, id: 1 } },
    { $project: { score: 0 } },
  ], query, { map })
}

export async function visiblePost(user, postId, tx = db) {
  const row = await tx.one('posts', { $and: [{ id: postId }, await visibleFilter(user?.id ?? null, tx)] })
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
    const club = await tx.one('fan_clubs', { id: post.club_id })
    const members = await tx.distinct('fan_club_members', 'user_id', { club_id: post.club_id, status: 'active', user_id: { $ne: post.author_id } })
    await notify(tx, members, 'club_announcement', { club: club.name, postId: post.id }, `announcement:${post.id}`)
  }
}

// ── Posts ──
r.get('/posts', {
  summary: 'The feed: for_you (recent posts, boosted by people, clubs and stars you follow), following, latest, popular (7 days) or trending (2 days).',
  paginated: true,
  query: pageQuery.extend({
    feed: z.enum(['for_you', 'following', 'latest', 'popular', 'trending']).default('latest'),
    tag: text(50, 0).optional(), q: text(80, 0).optional(), movie_id: id.optional(), celebrity_id: id.optional(), club_id: id.optional(),
    language: z.enum(['en', 'te', 'hi']).optional(),
  }),
}, async ({ user, query }) => {
  const extra = { $and: [] }
  const tag = query.tag?.replace('#', '').toLowerCase()
  if (tag) extra.$and.push({ id: { $in: await db.distinct('post_hashtags', 'post_id', { tag }) } })
  if (query.q) extra.$and.push({ body: like(query.q) })
  for (const key of ['movie_id', 'celebrity_id', 'club_id']) if (query[key]) extra.$and.push({ [key]: query[key] })
  if (query.feed === 'following') {
    const viewerId = user?.id ?? null
    const [following, favourites, clubs] = await Promise.all([
      db.distinct('follows', 'followee_id', { follower_id: viewerId, status: 'accepted' }),
      db.find('user_favourites', { user_id: viewerId }),
      db.distinct('fan_club_members', 'club_id', { user_id: viewerId, status: 'active' }),
    ])
    extra.$and.push({
      $or: [
        { author_id: { $in: [viewerId, ...following] } }, { club_id: { $in: clubs } },
        { movie_id: { $in: favourites.map((f) => f.movie_id).filter(Boolean) } }, { celebrity_id: { $in: favourites.map((f) => f.celebrity_id).filter(Boolean) } },
      ],
    })
  }
  if (query.feed === 'popular') extra.$and.push({ created_at: { $gt: new Date(Date.now() - 7 * 24 * HOUR) } })
  if (query.feed === 'trending') extra.$and.push({ created_at: { $gt: new Date(Date.now() - 48 * HOUR) } })
  const order = ['popular', 'trending', 'for_you'].includes(query.feed) ? query.feed : query.club_id ? 'announcements' : 'latest'
  return listPosts(user, query, extra.$and.length ? extra : {}, order)
})

r.get('/posts/trending', { summary: 'Hashtags used most in posts that everyone can see, over 7 days' }, async () => {
  const recent = await db.distinct('posts', 'id', { $and: [await visibleFilter(null), { created_at: { $gt: new Date(Date.now() - 7 * 24 * HOUR) } }] })
  const rows = await db.aggregate('post_hashtags', [
    { $match: { post_id: { $in: recent } } },
    { $group: { _id: '$tag', posts: { $sum: 1 } } },
    { $sort: { posts: -1, _id: 1 } }, { $limit: 12 },
    { $project: { _id: 0, tag: '$_id', posts: 1 } },
  ])
  return { items: rows }
})

r.get('/posts/saved', { summary: 'Posts you saved that you can still see', auth: 'member', query: pageQuery, paginated: true }, async ({ user, query }) => {
  const visible = await visibleFilter(user.id)
  return paginatePipeline('saved_posts', [
    { $match: { user_id: user.id } },
    { $lookup: { from: 'posts', localField: 'post_id', foreignField: 'id', as: 'post' } },
    { $unwind: '$post' },
    { $replaceRoot: { newRoot: { $mergeObjects: ['$post', { saved_at: '$created_at' }] } } },
    { $match: visible },
    { $sort: { saved_at: -1, id: 1 } },
  ], query, { map: (rows) => hydratePosts(rows, user.id) })
})

r.post('/posts', {
  summary: 'Create a text, photo, video, link, poll or film review post, optionally in a club', auth: 'contributor', status: 201,
  body: z.object({
    body: text(3000, 0).default(''), link_url: httpsUrl.optional(), media_ids: z.array(id).max(6).default([]),
    club_id: id.optional(), movie_id: id.optional(), celebrity_id: id.optional(), is_announcement: z.boolean().default(false),
    // A poll: a question (or the post text) and two to four answers.
    poll: z.object({ question: text(200, 0).default(''), options: z.array(text(80)).min(2).max(4) }).optional(),
    // A film review: the movie and 1 to 5 stars. The post text is the review.
    rating: z.number().int().min(1).max(5).optional(),
  }).refine((b) => b.body || b.link_url || b.media_ids.length || b.poll, 'Write something, or add a photo, video, link or poll')
    .refine((b) => !b.rating || b.movie_id, 'Choose the movie you are reviewing.')
    .refine((b) => !(b.poll && b.rating), 'A post can be a poll or a review, not both.'),
}, async ({ user, body }) => {
  const postId = await transaction(async (tx) => {
    if (body.is_announcement && !body.club_id) throw badRequest('Only club posts can be announcements.')
    if (body.club_id) {
      const member = await tx.one('fan_club_members', { club_id: body.club_id, user_id: user.id, status: 'active' })
      const approved = member && await tx.exists('fan_clubs', { id: body.club_id, status: 'approved' })
      if (!approved) throw forbidden('Join this club to post in it.')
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
    if (body.rating && !(await tx.exists('movies', { id: body.movie_id }))) throw notFound('Movie')
    const kind = body.poll ? 'poll' : body.rating ? 'review' : hasVideo ? 'video' : media.length ? 'photo' : body.link_url ? 'link' : 'text'
    const poll = body.poll ? { question: body.poll.question, options: body.poll.options.map((text) => ({ id: newId(), text })) } : null
    const words = `${body.body} ${body.link_url ?? ''} ${poll ? [poll.question, ...poll.options.map((o) => o.text)].join(' ') : ''}`
    const status = await initialStatus(tx, words)
    const post = await tx.insert('posts', {
      author_id: user.id, club_id: body.club_id ?? null, movie_id: body.movie_id ?? null, celebrity_id: body.celebrity_id ?? null,
      kind, body: body.body, link_url: body.link_url ?? null, is_announcement: body.is_announcement, status, moderation_note: null,
      language: languageOf(`${body.body} ${poll?.question ?? ''}`), poll, rating: body.rating ?? null, edited_at: null,
    })
    for (const [i, m] of media.entries()) await tx.insert('post_media', { post_id: post.id, media_id: m.id, sort_order: i })
    for (const tag of hashtagsOf(body.body)) await tx.insert('post_hashtags', { post_id: post.id, tag })
    if (status === 'published') await afterPublish(tx, post)
    return post.id
  })
  const [post] = await hydratePosts([await db.one('posts', { id: postId })], user.id)
  return post
})

r.get('/posts/:id', { summary: 'View one post', params: idParams }, async ({ user, params }) => {
  const [post] = await hydratePosts([await visiblePost(user, params.id)], user?.id ?? null)
  return post
})

r.patch('/posts/:id', {
  summary: 'Edit the text or link of your own post. Edited posts are checked again and marked as edited.', auth: 'contributor', params: idParams,
  body: z.object({ body: text(3000, 0).optional(), link_url: httpsUrl.nullable().optional(), rating: z.number().int().min(1).max(5).optional() }),
}, async ({ user, params, body }) => {
  await transaction(async (tx) => {
    const row = await tx.one('posts', { id: params.id, author_id: user.id, status: { $in: ['published', 'pending'] } })
    if (!row) throw notFound('Post')
    const next = { body: body.body ?? row.body, link_url: body.link_url === undefined ? row.link_url : body.link_url }
    const hasMedia = await tx.exists('post_media', { post_id: row.id })
    if (!next.body && !next.link_url && !hasMedia && !row.poll) throw badRequest('Write something, or keep the photo, video or link.')
    if (body.rating && row.kind !== 'review') throw badRequest('Only film reviews have stars.')
    const status = row.status === 'pending' ? 'pending' : await initialStatus(tx, `${next.body} ${next.link_url ?? ''}`)
    const kind = ['photo', 'video', 'poll', 'review'].includes(row.kind) ? row.kind : next.link_url ? 'link' : 'text'
    await tx.update('posts', { id: row.id }, {
      $set: { ...next, kind, status, language: languageOf(next.body), ...(body.rating && { rating: body.rating }), edited_at: new Date() },
    })
    await tx.removeMany('post_hashtags', { post_id: row.id })
    for (const tag of hashtagsOf(next.body)) await tx.insert('post_hashtags', { post_id: row.id, tag })
  })
  const [post] = await hydratePosts([await db.one('posts', { id: params.id })], user.id)
  return post
})

r.put('/posts/:id/vote', {
  summary: 'Vote in a poll, or change your vote', auth: 'member', params: idParams, body: z.object({ option_id: id }),
}, async ({ user, params, body }) => {
  const row = await visiblePost(user, params.id)
  if (!row.poll || row.status !== 'published') throw badRequest('This post has no poll.')
  if (!row.poll.options.some((o) => o.id === body.option_id)) throw badRequest('Choose one of the answers.')
  await db.col('poll_votes').updateOne(
    { post_id: row.id, user_id: user.id },
    { $set: { option_id: body.option_id, updated_at: new Date() }, $setOnInsert: { id: newId(), post_id: row.id, user_id: user.id, created_at: new Date() } },
    { upsert: true },
  )
  const [post] = await hydratePosts([row], user.id)
  return post
})

r.del('/posts/:id', { summary: 'Delete your own post', auth: 'user', params: idParams }, ({ user, params }) => transaction(async (tx) => {
  const row = await tx.change('posts', { id: params.id, author_id: user.id, status: { $in: ['published', 'pending'] } },
    { $set: { status: 'removed', moderation_note: 'Deleted by author' } })
  if (!row) throw notFound('Post')
  for (const m of await tx.find('post_media', { post_id: row.id })) await releaseMedia(tx, m.media_id)
}))

r.post('/posts/:id/shares', {
  summary: 'Counts a share of a post. Each member counts once per post. Guests are not counted.', params: idParams,
}, async ({ user, params }) => {
  await visiblePost(user, params.id)
  if (user) await db.insertIfNew('post_shares', { post_id: params.id, user_id: user.id }, {})
  return { share_count: await db.count('post_shares', { post_id: params.id }) }
})

r.put('/posts/:id/save', { summary: 'Save a post', auth: 'member', params: idParams }, async ({ user, params }) => {
  await visiblePost(user, params.id)
  await db.insertIfNew('saved_posts', { user_id: user.id, post_id: params.id }, {})
})
r.del('/posts/:id/save', { summary: 'Remove a post from your saved list', auth: 'member', params: idParams }, async ({ user, params }) => {
  await db.remove('saved_posts', { user_id: user.id, post_id: params.id })
})

// ── Comments ──
const c = api('comments')
export const commentsRouter = c.router
const nameOf = async (tx, userId) => (await tx.one('user_profiles', { user_id: userId })).display_name

c.get('/posts/:id/comments', { summary: 'Comments on a post, or the replies to one comment', params: idParams, query: pageQuery.extend({ parent_id: id.optional() }), paginated: true }, async ({ user, params, query }) => {
  await visiblePost(user, params.id)
  const viewerId = user?.id ?? null
  const hidden = [...await db.distinct('users', 'id', { status: { $nin: VISIBLE_ACCOUNT.status.$in } }), ...await blockedIds(viewerId)]
  const filter = {
    post_id: params.id, parent_id: query.parent_id ?? null, author_id: { $nin: hidden },
    $or: viewerId ? [{ status: 'published' }, { status: 'pending', author_id: viewerId }] : [{ status: 'published' }],
  }
  return paginate('comments', filter, query, {
    sort: { created_at: 1, id: 1 },
    map: async (rows) => {
      const ids = rows.map((x) => x.id)
      const [authors, replies, reactions, mine] = await Promise.all([
        authorsOf(rows.map((x) => x.author_id)),
        db.aggregate('comments', [{ $match: { parent_id: { $in: ids }, status: 'published' } }, { $group: { _id: '$parent_id', n: { $sum: 1 } } }]),
        db.aggregate('reactions', [{ $match: { comment_id: { $in: ids } } }, { $group: { _id: '$comment_id', n: { $sum: 1 } } }]),
        viewerId ? db.find('reactions', { comment_id: { $in: ids }, user_id: viewerId }) : [],
      ])
      const counted = (list) => new Map(list.map((x) => [x._id, x.n]))
      const replyCount = counted(replies), reactionCount = counted(reactions)
      const myReaction = new Map(mine.map((x) => [x.comment_id, x.type]))
      return rows.map((x) => ({
        id: x.id, parent_id: x.parent_id, body: x.body, status: x.status, created_at: x.created_at, is_mine: x.author_id === viewerId,
        author: authors.get(x.author_id) ?? null, reply_count: replyCount.get(x.id) ?? 0, reaction_count: reactionCount.get(x.id) ?? 0,
        my_reaction: myReaction.get(x.id) ?? null,
      }))
    },
  })
})

c.post('/posts/:id/comments', {
  summary: 'Add a comment or reply', auth: 'contributor', status: 201, params: idParams, body: z.object({ body: text(1000), parent_id: id.optional() }),
}, ({ user, params, body }) => transaction(async (tx) => {
  const post = await visiblePost(user, params.id, tx)
  if (post.status !== 'published') throw badRequest('This post is still being reviewed.')
  let parent = null
  if (body.parent_id) {
    parent = await tx.one('comments', { id: body.parent_id, post_id: post.id, status: 'published' })
    if (!parent) throw notFound('Comment')
    if ((await blockedIds(user.id, tx)).includes(parent.author_id)) throw notFound('Comment')
  }
  const status = await initialStatus(tx, body.body)
  // Replies are one level deep, so a reply to a reply joins the same thread.
  const row = await tx.insert('comments', {
    post_id: post.id, parent_id: parent ? parent.parent_id ?? parent.id : null, author_id: user.id, body: body.body, status, moderation_note: null,
  })
  if (status === 'published') {
    const data = { name: await nameOf(tx, user.id), postId: post.id }
    if (parent && parent.author_id !== user.id) await notify(tx, parent.author_id, 'reply', data, `reply:${row.id}`)
    if (post.author_id !== user.id && post.author_id !== parent?.author_id) await notify(tx, post.author_id, 'comment', data, `comment:${row.id}`)
  }
  return { id: row.id, status: row.status }
}))

c.del('/comments/:id', { summary: 'Delete your own comment', auth: 'user', params: idParams }, async ({ user, params }) => {
  const row = await db.change('comments', { id: params.id, author_id: user.id, status: { $in: ['published', 'pending'] } },
    { $set: { status: 'removed', moderation_note: 'Deleted by author' } })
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
  const comment = await db.one('comments', { id: params.id, status: 'published' })
  if (!comment) throw notFound('Comment')
  return visiblePost(user, comment.post_id)
}
/** A reaction is on a post or a comment. Both fields are stored, so one unique index covers both. */
const reactionKey = (userId, params) => ({ user_id: userId, post_id: params.type === 'post' ? params.id : null, comment_id: params.type === 'comment' ? params.id : null })

x.put('/reactions/:type/:id', {
  summary: 'Add or change your reaction. Animated reactions need a plan that includes them.', auth: 'contributor', params: target,
  body: z.object({ reaction: z.enum([...REACTIONS, ...ANIMATED_REACTIONS]) }),
}, async ({ user, params, body }) => {
  if (ANIMATED_REACTIONS.includes(body.reaction) && !(await currentSubscription(user.id))?.animated_reactions) {
    throw forbidden('Animated reactions are for members.', 'SUBSCRIPTION_REQUIRED')
  }
  const post = await reactionPost(user, params)
  const reactionId = newId()
  await db.change('reactions', reactionKey(user.id, params),
    { $set: { type: body.reaction }, $setOnInsert: { _id: reactionId, id: reactionId, created_at: new Date() } }, { upsert: true })
  if (params.type === 'post' && post.author_id !== user.id) {
    await notify(db, post.author_id, 'like', { name: await nameOf(db, user.id), postId: post.id }, `like:${post.id}:${user.id}`)
  }
})
x.del('/reactions/:type/:id', { summary: 'Remove your reaction', auth: 'member', params: target }, async ({ user, params }) => {
  await db.remove('reactions', reactionKey(user.id, params))
})

// ── Follows and blocks ──
const w = api('follows')
export const followsRouter = w.router

/** Locks two accounts in a fixed order, so a follow and a block cannot cross over. */
async function lockPair(tx, a, b) {
  for (const userId of [a, b].sort()) await lockUser(tx, userId)
}

w.put('/follows/:id', { summary: 'Follow a member, or ask to follow a private account', auth: 'contributor', params: idParams }, ({ user, params }) => transaction(async (tx) => {
  if (params.id === user.id) throw badRequest('You cannot follow yourself.')
  await lockPair(tx, user.id, params.id)
  const other = await tx.one('users', { id: params.id, ...VISIBLE_ACCOUNT })
  if (!other || (await blockedIds(user.id, tx)).includes(params.id)) throw notFound('Profile')
  const profile = await tx.one('user_profiles', { user_id: params.id })
  const status = profile.is_private ? 'pending' : 'accepted'
  const row = await tx.insertIfNew('follows', { follower_id: user.id, followee_id: params.id }, { status })
  if (row) {
    await notify(tx, params.id, status === 'pending' ? 'follow_request' : 'follow', { name: await nameOf(tx, user.id), userId: user.id }, `follow:${user.id}:${status}`)
    return { status }
  }
  return { status: (await tx.one('follows', { follower_id: user.id, followee_id: params.id })).status }
}))
w.del('/follows/:id', { summary: 'Unfollow a member or cancel your request', auth: 'member', params: idParams }, async ({ user, params }) => {
  await db.remove('follows', { follower_id: user.id, followee_id: params.id })
})
w.get('/follows/requests', { summary: 'People waiting to follow you', auth: 'member', query: pageQuery, paginated: true }, ({ user, query }) =>
  paginate('follows', { followee_id: user.id, status: 'pending' }, query, {
    sort: { created_at: 1, follower_id: 1 },
    map: async (rows) => { const a = await authorsOf(rows.map((f) => f.follower_id)); return rows.map((f) => a.get(f.follower_id)).filter(Boolean) },
  }))
w.post('/follows/requests/:id', { summary: 'Accept or decline a follow request', auth: 'member', params: idParams, body: z.object({ accept: z.boolean() }) }, ({ user, params, body }) => transaction(async (tx) => {
  const key = { follower_id: params.id, followee_id: user.id, status: 'pending' }
  const done = body.accept ? await tx.change('follows', key, { $set: { status: 'accepted' } }) : await tx.remove('follows', key)
  if (!done) throw notFound('Follow request')
  if (body.accept) await notify(tx, params.id, 'follow_accepted', { name: await nameOf(tx, user.id), userId: user.id }, `follow_accepted:${user.id}`)
}))

w.get('/follows/blocked', { summary: 'Accounts you blocked', auth: 'user', query: pageQuery, paginated: true }, ({ user, query }) =>
  paginate('blocks', { blocker_id: user.id }, query, {
    sort: { created_at: -1, blocked_id: 1 },
    map: async (rows) => { const a = await authorsOf(rows.map((b) => b.blocked_id)); return rows.map((b) => a.get(b.blocked_id)).filter(Boolean) },
  }))
w.put('/follows/blocked/:id', { summary: 'Block an account. This also removes follows in both directions.', auth: 'user', params: idParams }, ({ user, params }) => transaction(async (tx) => {
  if (params.id === user.id) throw badRequest('You cannot block yourself.')
  await lockPair(tx, user.id, params.id)
  await tx.insertIfNew('blocks', { blocker_id: user.id, blocked_id: params.id }, {})
  await tx.removeMany('follows', { $or: [{ follower_id: user.id, followee_id: params.id }, { follower_id: params.id, followee_id: user.id }] })
}))
w.del('/follows/blocked/:id', { summary: 'Unblock an account', auth: 'user', params: idParams }, async ({ user, params }) => {
  await db.remove('blocks', { blocker_id: user.id, blocked_id: params.id })
})
