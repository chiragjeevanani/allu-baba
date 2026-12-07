import { z } from 'zod'
import { db } from '../db/index.js'
import { publicMediaUrl } from '../lib/media.js'
import { api } from '../lib/route.js'
import { byId, id, idParams, like, notFound, pageQuery, paginate, paginatePipeline, text, urlAllowed, where } from '../lib/util.js'

/** tv and news are channels, fm is radio, ott is free streaming, and website is a film news website. */
export const LIVE_KINDS = ['tv', 'news', 'fm', 'ott', 'website']
/** Kinds of stars. Club categories use these to list the top stars of each kind. */
export const PROFESSIONS = ['actor', 'actress', 'director', 'music_director', 'singer', 'dancer', 'producer', 'comedian', 'villain', 'other']

const search = pageQuery.extend({ q: text(80, 0).optional() })
/** Matches the name or Telugu name, for search boxes. */
const named = (q, field, teField) => { const m = like(q); return m ? { $or: [{ [field]: m }, { [teField]: m }] } : {} }

// ── Catalogue ──
const c = api('catalogue')
export const catalogueRouter = c.router
const toCelebrity = (x, following) => ({ id: x.id, name: x.name, name_te: x.name_te, profession: x.profession, following, photo_url: publicMediaUrl(x.photo_media_id) })
const toMovie = (m, extra = {}) => ({
  id: m.id, title: m.title, title_te: m.title_te, language: m.language, release_date: m.release_date ?? null, release_status: m.release_status,
  ...extra, poster_url: publicMediaUrl(m.poster_media_id),
})
/** Which of these the viewer follows. */
async function followed(viewerId, type, ids) {
  if (!viewerId) return new Set()
  return new Set(await db.distinct('user_favourites', `${type}_id`, { user_id: viewerId, [`${type}_id`]: { $in: ids } }))
}

c.get('/languages', { summary: 'Content languages. ui_enabled marks the ones the apps are translated into.' }, async () => ({
  items: (await db.find('languages', {}, { sort: { sort_order: 1 } })).map(({ id: _id, created_at: _c, ...l }) => l),
}))
c.get('/genres', { summary: 'Genres' }, async () => ({
  items: (await db.find('genres', {}, { sort: { name: 1 } })).map((g) => ({ id: g.id, name: g.name, name_te: g.name_te })),
}))

c.get('/celebrities', {
  summary: 'Search actors, actresses and directors. fan_club=true lists only stars with an official fan club, for signing up.', paginated: true,
  query: search.extend({ profession: z.enum(PROFESSIONS).optional(), fan_club: z.enum(['true']).optional() }),
}, async ({ user, query }) => {
  const filter = { is_active: true, ...where({ profession: query.profession }), ...named(query.q, 'name', 'name_te') }
  if (query.fan_club) filter.id = { $in: await db.distinct('fan_clubs', 'celebrity_id', { is_official: true, status: 'approved' }) }
  return paginate('celebrities', filter, query, {
    sort: { name: 1, id: 1 },
    map: async (rows) => { const f = await followed(user?.id, 'celebrity', rows.map((x) => x.id)); return rows.map((x) => toCelebrity(x, f.has(x.id))) },
  })
})
c.get('/celebrities/:id', { summary: 'Celebrity details, films and follower count', params: idParams }, async ({ user, params }) => {
  const row = await db.one('celebrities', { id: params.id, is_active: true })
  if (!row) throw notFound('Celebrity')
  const [following, followers, castIn] = await Promise.all([
    followed(user?.id, 'celebrity', [row.id]), db.count('user_favourites', { celebrity_id: row.id }), db.distinct('movie_cast', 'movie_id', { celebrity_id: row.id }),
  ])
  const movies = await db.aggregate('movies', [
    { $match: { id: { $in: castIn }, is_active: true } },
    { $addFields: { undated: { $cond: [{ $eq: [{ $ifNull: ['$release_date', null] }, null] }, 1, 0] } } },
    { $sort: { undated: -1, release_date: -1, id: 1 } }, { $limit: 50 },
  ])
  return {
    ...toCelebrity(row, following.has(row.id)), bio: row.bio, followers,
    movies: movies.map((m) => ({ id: m.id, title: m.title, title_te: m.title_te, release_date: m.release_date ?? null, poster_url: publicMediaUrl(m.poster_media_id) })),
  }
})

/** Movies sorted newest first, with undated ones at the top as they are usually just announced. */
const newestFirst = (match) => [
  { $match: match },
  { $addFields: { undated: { $cond: [{ $eq: [{ $ifNull: ['$release_date', null] }, null] }, 1, 0] } } },
  { $sort: { undated: -1, release_date: -1, title: 1, id: 1 } },
]

c.get('/movies', {
  summary: 'Search movies', paginated: true,
  query: search.extend({ language: text(5, 0).optional(), status: z.enum(['announced', 'upcoming', 'in_cinemas', 'released', 'postponed']).optional() }),
}, async ({ user, query }) => {
  const match = { is_active: true, ...where({ language: query.language, release_status: query.status }), ...named(query.q, 'title', 'title_te') }
  return paginatePipeline('movies', newestFirst(match), query, {
    map: async (rows) => { const f = await followed(user?.id, 'movie', rows.map((m) => m.id)); return rows.map((m) => toMovie(m, { following: f.has(m.id) })) },
  })
})

/** Links are checked again when shown, so removing a domain from a provider hides its old links at once. */
async function ticketLinks(movieId, city) {
  const providers = await db.find('ticket_providers', { is_active: true })
  const links = await db.find('movie_ticket_links', { movie_id: movieId, is_active: true, provider_id: { $in: providers.map((p) => p.id) } })
  const providerOf = new Map(providers.map((p) => [p.id, p]))
  return links
    .filter((l) => !city || l.city === '' || l.city.toLowerCase() === city.toLowerCase())
    .sort((a, b) => a.sort_order - b.sort_order || providerOf.get(a.provider_id).sort_order - providerOf.get(b.provider_id).sort_order
      || providerOf.get(a.provider_id).name.localeCompare(providerOf.get(b.provider_id).name))
    .filter((l) => urlAllowed(l.url, providerOf.get(l.provider_id).domains))
    .map((l) => ({ id: l.id, url: l.url, city: l.city, provider: providerOf.get(l.provider_id).name }))
}

c.get('/movies/:id', { summary: 'Movie details, cast, genres, ticket links and OTT listings', params: idParams }, async ({ user, params }) => {
  const m = await db.one('movies', { id: params.id, is_active: true })
  if (!m) throw notFound('Movie')
  const [following, followers, genreIds, castIds, ott, platforms] = await Promise.all([
    followed(user?.id, 'movie', [m.id]), db.count('user_favourites', { movie_id: m.id }),
    db.distinct('movie_genres', 'genre_id', { movie_id: m.id }), db.distinct('movie_cast', 'celebrity_id', { movie_id: m.id }),
    db.find('ott_releases', { movie_id: m.id, is_active: true }), db.find('ott_platforms', { is_active: true }),
  ])
  const [genres, cast] = await Promise.all([
    db.find('genres', { id: { $in: genreIds } }, { sort: { name: 1 } }), db.find('celebrities', { id: { $in: castIds }, is_active: true }, { sort: { name: 1 } }),
  ])
  const platformOf = new Map(platforms.map((p) => [p.id, p]))
  return {
    ...toMovie(m, { synopsis: m.synopsis, locations: m.locations, following: following.has(m.id), followers }),
    genres: genres.map((g) => ({ id: g.id, name: g.name, name_te: g.name_te })),
    cast_members: cast.map((x) => ({ id: x.id, name: x.name, name_te: x.name_te, profession: x.profession })),
    ott: ott.filter((o) => platformOf.has(o.platform_id)).map((o) => ({ id: o.id, platform: platformOf.get(o.platform_id).name, status: o.status }))
      .sort((a, b) => a.platform.localeCompare(b.platform)),
    ticket_links: await ticketLinks(m.id),
  }
})

// ── Ticket Hub ──
const t = api('tickets')
export const ticketsRouter = t.router
t.get('/tickets', { summary: 'Movies with authorized booking links. Booking happens on the provider site.', query: search.extend({ city: text(80, 0).optional(), language: text(5, 0).optional() }), paginated: true }, async ({ query }) => {
  const providers = await db.distinct('ticket_providers', 'id', { is_active: true })
  const city = query.city && { $in: ['', ...await db.distinct('movie_ticket_links', 'city', { city: { $regex: `^${query.city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' } })] }
  const withLinks = await db.distinct('movie_ticket_links', 'movie_id', { is_active: true, provider_id: { $in: providers }, ...(city && { city }) })
  const match = { is_active: true, id: { $in: withLinks }, ...where({ language: query.language }), ...named(query.q, 'title', 'title_te') }
  return paginate('movies', match, query, {
    sort: { release_date: -1, id: 1 },
    map: (rows) => Promise.all(rows.map(async (m) => toMovie(m, { locations: m.locations, ticket_links: await ticketLinks(m.id, query.city) }))),
  })
})
/** A city as booking sites write it in links, such as "hyderabad". */
const citySlug = (city) => city.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
t.get('/tickets/providers', {
  summary: 'Booking apps and sites. With a city, links open that city where the site supports it.', query: z.object({ city: text(80, 0).optional() }),
}, async ({ query }) => ({
  items: (await db.find('ticket_providers', { is_active: true }, { sort: { sort_order: 1, name: 1 } })).map((p) => {
    const cityUrl = query.city && p.city_url?.includes('{city}') ? p.city_url.replace('{city}', citySlug(query.city)) : null
    const url = [cityUrl, p.homepage_url].find((u) => u && urlAllowed(u, p.domains)) ?? null
    return { id: p.id, name: p.name, description: p.description ?? '', logo_url: publicMediaUrl(p.logo_media_id), url }
  }),
}))
t.get('/tickets/cities', { summary: 'Cities that have booking links' }, async () => {
  const providers = await db.distinct('ticket_providers', 'id', { is_active: true })
  const cities = await db.distinct('movie_ticket_links', 'city', { is_active: true, provider_id: { $in: providers }, city: { $ne: '' } })
  return { items: cities.sort() }
})

// ── OTT Hub ──
const o = api('ott')
export const ottRouter = o.router
o.get('/ott-platforms', { summary: 'OTT platforms' }, async () => ({
  items: (await db.find('ott_platforms', { is_active: true }, { sort: { sort_order: 1, name: 1 } }))
    .map((p) => ({ id: p.id, name: p.name, tagline: p.tagline ?? '', homepage_url: p.homepage_url, logo_url: publicMediaUrl(p.logo_media_id) })),
}))

/** OTT releases as the apps show them, with platform, genre and the safest link available. */
async function toOtt(rows) {
  const [platforms, genres] = await Promise.all([byId('ott_platforms', rows.map((x) => x.platform_id)), byId('genres', rows.map((x) => x.genre_id))])
  return rows.map((row) => {
    const p = platforms.get(row.platform_id)
    const g = genres.get(row.genre_id)
    // Only a title-specific link suggests availability. Otherwise the app gets the homepage, clearly labelled.
    const titleLink = row.status === 'removed' || !urlAllowed(row.destination_url, p.domains) ? null : row.destination_url
    return {
      id: row.id, title: row.title, title_te: row.title_te, content_type: row.content_type, language: row.language, release_date: row.release_date ?? null,
      synopsis: row.synopsis, status: row.status, region_note: row.region_note, is_featured: row.is_featured, movie_id: row.movie_id ?? null,
      platform_id: p.id, platform: p.name, genre: g?.name ?? null, genre_te: g?.name_te ?? null, poster_url: publicMediaUrl(row.poster_media_id),
      is_confirmed: !['unconfirmed', 'removed'].includes(row.status),
      link: titleLink ? { url: titleLink, kind: 'title' } : urlAllowed(p.homepage_url, p.domains) ? { url: p.homepage_url, kind: 'homepage' } : null,
    }
  })
}
const livePlatforms = () => db.distinct('ott_platforms', 'id', { is_active: true })

o.get('/ott-releases', {
  summary: 'Search and filter OTT releases. Use is_confirmed, not the date, to tell whether a release is confirmed.', paginated: true,
  query: search.extend({
    platform_id: id.optional(), language: text(5, 0).optional(), content_type: z.enum(['movie', 'series']).optional(),
    status: z.enum(['upcoming', 'released', 'delayed', 'unconfirmed', 'removed']).optional(), movie_id: id.optional(), featured: z.enum(['true']).optional(),
  }),
}, async ({ query }) => {
  const match = {
    is_active: true, platform_id: { $in: (await livePlatforms()).filter((p) => !query.platform_id || p === query.platform_id) },
    ...where({ language: query.language, content_type: query.content_type, movie_id: query.movie_id }), ...named(query.q, 'title', 'title_te'),
    status: query.status ?? { $ne: 'removed' }, ...(query.featured && { is_featured: true }),
  }
  return paginate('ott_releases', match, query, { sort: { is_featured: -1, release_date: -1, title: 1, id: 1 }, map: toOtt })
})
o.get('/ott-releases/:id', { summary: 'OTT release with sources and related listings', params: idParams }, async ({ params }) => {
  const platforms = await livePlatforms()
  const row = await db.one('ott_releases', { id: params.id, is_active: true, platform_id: { $in: platforms } })
  if (!row) throw notFound('OTT release')
  const [shaped] = await toOtt([row])
  const related = row.movie_id ? await db.find('ott_releases', { movie_id: row.movie_id, id: { $ne: row.id }, is_active: true, platform_id: { $in: platforms } }, { limit: 10 }) : []
  return {
    ...shaped,
    sources: (await db.find('ott_release_sources', { release_id: row.id }, { sort: { url: 1 } })).map((s) => s.url),
    related: await toOtt(related),
  }
})

// ── YouTube and TV ──
const y = api('youtube')
export const youtubeRouter = y.router
export const YOUTUBE_DOMAINS = ['youtube.com', 'youtu.be']
const discovery = search.extend({ language: text(5, 0).optional(), channel_id: id.optional() })

y.get('/youtube/channels', { summary: 'Official YouTube channels', query: search, paginated: true }, ({ query }) =>
  paginate('youtube_channels', { is_active: true, ...where({ name: like(query.q) }) }, query, {
    sort: { is_featured: -1, sort_order: 1, name: 1, id: 1 },
    map: (rows) => rows.map((x) => ({ id: x.id, name: x.name, url: x.url, description: x.description, is_featured: x.is_featured })),
  }))
y.get('/youtube/videos', { summary: 'Official YouTube videos that are still available', query: discovery.extend({ movie_id: id.optional() }), paginated: true }, async ({ query }) => {
  const channels = await db.find('youtube_channels', { is_active: true })
  const match = {
    is_active: true, availability: { $ne: 'unavailable' }, channel_id: { $in: channels.map((x) => x.id).filter((x) => !query.channel_id || x === query.channel_id) },
    ...where({ title: like(query.q), language: query.language, movie_id: query.movie_id }),
  }
  return paginate('youtube_videos', match, query, {
    sort: { is_featured: -1, created_at: -1, id: 1 },
    map: (rows) => rows.map((v) => ({
      id: v.id, title: v.title, url: v.url, language: v.language, availability: v.availability, is_featured: v.is_featured, movie_id: v.movie_id ?? null,
      channel: channels.find((x) => x.id === v.channel_id)?.name, created_at: v.created_at,
    })),
  })
})

y.get('/youtube/shortcuts', {
  summary: 'Tiles that open YouTube on a topic, such as the latest trailers. With language, the tiles for that language (Telugu for English), plus tiles for every language.',
  query: z.object({ language: z.enum(['en', 'te', 'hi']).optional() }),
}, async ({ query }) => {
  const rows = (await db.find('youtube_shortcuts', { is_active: true }, { sort: { sort_order: 1, title: 1 } })).filter((s) => urlAllowed(s.url, YOUTUBE_DOMAINS))
  // The client's notes: YouTube links follow the member's language. English readers get the Telugu tiles.
  const wanted = query.language === 'hi' ? 'hi' : query.language ? 'te' : null
  const mine = wanted ? rows.filter((s) => !s.language || s.language === wanted) : rows
  return { items: (mine.length ? mine : rows).map((s) => ({ id: s.id, title: s.title, title_te: s.title_te, title_hi: s.title_hi ?? '', url: s.url, language: s.language ?? null })) }
})

const live = api('live')
export const liveRouter = live.router
live.get('/live-links', {
  summary: 'Live TV and news channels, radio, free OTT and film news websites, in groups. A link may be missing until the team adds it.',
  query: z.object({ kind: z.enum(LIVE_KINDS).optional(), language: text(5, 0).optional() }),
}, async ({ query }) => ({
  items: (await db.find('live_links', { is_active: true, ...where({ kind: query.kind, language: query.language }) }, { sort: { kind: 1, group: 1, sort_order: 1, name: 1 } }))
    .map((x) => ({
      id: x.id, kind: x.kind, group: x.group ?? '', name: x.name, description: x.description, url: x.url ?? null, language: x.language ?? null,
      logo_url: publicMediaUrl(x.logo_media_id),
    })),
}))

const tv = api('tv')
export const tvRouter = tv.router
tv.get('/tv/channels', { summary: 'TV channels with official links', query: search.extend({ language: text(5, 0).optional() }), paginated: true }, ({ query }) =>
  paginate('tv_channels', { is_active: true, ...where({ name: like(query.q), language: query.language }) }, query, {
    sort: { is_featured: -1, sort_order: 1, name: 1, id: 1 },
    map: (rows) => rows.map((x) => ({
      id: x.id, name: x.name, url: urlAllowed(x.url, x.domains) ? x.url : null, language: x.language, description: x.description, is_featured: x.is_featured,
    })),
  }))
tv.get('/tv/programmes', { summary: 'TV programmes with official links', query: discovery, paginated: true }, async ({ query }) => {
  const channels = await db.find('tv_channels', { is_active: true, ...where({ language: query.language }) })
  const match = {
    is_active: true, availability: { $ne: 'unavailable' }, channel_id: { $in: channels.map((x) => x.id).filter((x) => !query.channel_id || x === query.channel_id) },
    ...where({ title: like(query.q) }),
  }
  return paginate('tv_programmes', match, query, {
    sort: { is_featured: -1, title: 1, id: 1 },
    map: (rows) => rows.map((p) => {
      const channel = channels.find((x) => x.id === p.channel_id)
      return {
        id: p.id, title: p.title, url: urlAllowed(p.url, channel.domains) ? p.url : null, schedule: p.schedule, availability: p.availability,
        is_featured: p.is_featured, channel: channel.name,
      }
    }),
  })
})
