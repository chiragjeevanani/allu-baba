import { z } from 'zod'
import { db } from '../db/index.js'
import { publicMediaUrl } from '../lib/media.js'
import { api } from '../lib/route.js'
import { filters, id, idParams, like, notFound, pageQuery, paginate, text, urlAllowed } from '../lib/util.js'

const search = pageQuery.extend({ q: text(80, 0).optional() })
const withImage = (column, key) => ({ [column]: media, ...row }) => ({ ...row, [key]: publicMediaUrl(media) })
const mapPage = (page, fn) => ({ ...page, items: page.items.map(fn) })

// ── Catalogue ──
const c = api('catalogue')
export const catalogueRouter = c.router
const toCelebrity = withImage('photo_media_id', 'photo_url')
const toMovie = withImage('poster_media_id', 'poster_url')

c.get('/languages', { summary: 'Content languages. ui_enabled marks the ones the apps are translated into.' }, async () => ({ items: await db.many('SELECT * FROM languages ORDER BY sort_order') }))
c.get('/genres', { summary: 'Genres' }, async () => ({ items: await db.many('SELECT * FROM genres ORDER BY name') }))

c.get('/celebrities', {
  summary: 'Search actors, actresses and directors. fan_club=true lists only stars with an official fan club, for signing up.', paginated: true,
  query: search.extend({ profession: z.enum(['actor', 'actress', 'director', 'other']).optional(), fan_club: z.enum(['true']).optional() }),
}, async ({ user, query }) => {
  const f = filters([user?.id ?? null]).raw('c.is_active').add('(c.name ILIKE ? OR c.name_te ILIKE ?)', like(query.q)).add('c.profession = ?', query.profession)
  if (query.fan_club) f.raw("EXISTS (SELECT 1 FROM fan_clubs x WHERE x.celebrity_id = c.id AND x.is_official AND x.status = 'approved')")
  return mapPage(await paginate(
    `SELECT c.id, c.name, c.name_te, c.profession, c.photo_media_id, EXISTS (SELECT 1 FROM user_favourites f WHERE f.user_id = $1 AND f.celebrity_id = c.id) AS following
     FROM celebrities c ${f.sql} ORDER BY c.name, c.id`, f.params, query), toCelebrity)
})
c.get('/celebrities/:id', { summary: 'Celebrity details, films and follower count', params: idParams }, async ({ user, params }) => {
  const row = await db.one(
    `SELECT c.id, c.name, c.name_te, c.profession, c.bio, c.photo_media_id,
       EXISTS (SELECT 1 FROM user_favourites f WHERE f.user_id = $1 AND f.celebrity_id = c.id) AS following,
       (SELECT count(*) FROM user_favourites f WHERE f.celebrity_id = c.id) AS followers
     FROM celebrities c WHERE c.id = $2 AND c.is_active`, [user?.id ?? null, params.id])
  if (!row) throw notFound('Celebrity')
  const movies = await db.many(
    `SELECT m.id, m.title, m.title_te, m.release_date, m.poster_media_id FROM movies m JOIN movie_cast x ON x.movie_id = m.id
     WHERE x.celebrity_id = $1 AND m.is_active ORDER BY m.release_date DESC NULLS FIRST, m.id LIMIT 50`, [row.id])
  return { ...toCelebrity(row), movies: movies.map(toMovie) }
})

c.get('/movies', {
  summary: 'Search movies', paginated: true,
  query: search.extend({ language: text(5, 0).optional(), status: z.enum(['announced', 'upcoming', 'in_cinemas', 'released', 'postponed']).optional() }),
}, async ({ user, query }) => {
  const f = filters([user?.id ?? null]).raw('m.is_active').add('(m.title ILIKE ? OR m.title_te ILIKE ?)', like(query.q))
    .add('m.language = ?', query.language).add('m.release_status = ?', query.status)
  return mapPage(await paginate(
    `SELECT m.id, m.title, m.title_te, m.language, m.release_date, m.release_status, m.poster_media_id,
       EXISTS (SELECT 1 FROM user_favourites f WHERE f.user_id = $1 AND f.movie_id = m.id) AS following
     FROM movies m ${f.sql} ORDER BY m.release_date DESC NULLS FIRST, m.title, m.id`, f.params, query), toMovie)
})

/** Links are checked again when shown, so removing a domain from a provider hides its old links at once. */
async function ticketLinks(movieId, city) {
  const rows = await db.many(
    `SELECT l.id, l.url, l.city, p.name AS provider, p.domains FROM movie_ticket_links l JOIN ticket_providers p ON p.id = l.provider_id
     WHERE l.movie_id = $1 AND l.is_active AND p.is_active AND ($2::text IS NULL OR l.city = '' OR lower(l.city) = lower($2))
     ORDER BY l.sort_order, p.sort_order, p.name`, [movieId, city || null])
  return rows.filter((l) => urlAllowed(l.url, l.domains)).map(({ domains: _domains, ...l }) => l)
}

c.get('/movies/:id', { summary: 'Movie details, cast, genres, ticket links and OTT listings', params: idParams }, async ({ user, params }) => {
  const row = await db.one(
    `SELECT m.id, m.title, m.title_te, m.synopsis, m.language, m.release_date, m.release_status, m.locations, m.poster_media_id,
       EXISTS (SELECT 1 FROM user_favourites f WHERE f.user_id = $1 AND f.movie_id = m.id) AS following,
       (SELECT count(*) FROM user_favourites f WHERE f.movie_id = m.id) AS followers,
       COALESCE((SELECT jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'name_te', g.name_te) ORDER BY g.name) FROM movie_genres x JOIN genres g ON g.id = x.genre_id WHERE x.movie_id = m.id), '[]') AS genres,
       COALESCE((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'name_te', s.name_te, 'profession', s.profession) ORDER BY s.name) FROM movie_cast x JOIN celebrities s ON s.id = x.celebrity_id WHERE x.movie_id = m.id AND s.is_active), '[]') AS cast_members,
       COALESCE((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'platform', p.name, 'status', o.status) ORDER BY p.name) FROM ott_releases o JOIN ott_platforms p ON p.id = o.platform_id WHERE o.movie_id = m.id AND o.is_active AND p.is_active), '[]') AS ott
     FROM movies m WHERE m.id = $2 AND m.is_active`, [user?.id ?? null, params.id])
  if (!row) throw notFound('Movie')
  return { ...toMovie(row), ticket_links: await ticketLinks(row.id) }
})

// ── Ticket Hub ──
const t = api('tickets')
export const ticketsRouter = t.router
t.get('/tickets', { summary: 'Movies with authorized booking links. Booking happens on the provider site.', query: search.extend({ city: text(80, 0).optional(), language: text(5, 0).optional() }), paginated: true }, async ({ query }) => {
  const f = filters().raw('m.is_active').add('(m.title ILIKE ? OR m.title_te ILIKE ?)', like(query.q)).add('m.language = ?', query.language)
  if (query.city) f.add("EXISTS (SELECT 1 FROM movie_ticket_links l JOIN ticket_providers p ON p.id = l.provider_id WHERE l.movie_id = m.id AND l.is_active AND p.is_active AND (l.city = '' OR lower(l.city) = lower(?)))", query.city)
  else f.raw('EXISTS (SELECT 1 FROM movie_ticket_links l JOIN ticket_providers p ON p.id = l.provider_id WHERE l.movie_id = m.id AND l.is_active AND p.is_active)')
  const page = await paginate(
    `SELECT m.id, m.title, m.title_te, m.language, m.release_date, m.release_status, m.locations, m.poster_media_id FROM movies m ${f.sql} ORDER BY m.release_date DESC NULLS LAST, m.id`, f.params, query)
  return { ...page, items: await Promise.all(page.items.map(async (m) => ({ ...toMovie(m), ticket_links: await ticketLinks(m.id, query.city) }))) }
})
t.get('/tickets/cities', { summary: 'Cities that have booking links' }, async () => ({
  items: (await db.many("SELECT DISTINCT l.city FROM movie_ticket_links l JOIN ticket_providers p ON p.id = l.provider_id WHERE l.is_active AND p.is_active AND l.city <> '' ORDER BY l.city")).map((x) => x.city),
}))

// ── OTT Hub ──
const o = api('ott')
export const ottRouter = o.router
o.get('/ott-platforms', { summary: 'OTT platforms' }, async () => ({ items: await db.many('SELECT id, name, homepage_url FROM ott_platforms WHERE is_active ORDER BY sort_order, name') }))

const OTT = `SELECT o.id, o.title, o.title_te, o.content_type, o.language, o.release_date, o.synopsis, o.status, o.destination_url, o.region_note, o.is_featured, o.movie_id, o.poster_media_id,
  p.id AS platform_id, p.name AS platform, p.homepage_url, p.domains, g.name AS genre, g.name_te AS genre_te
  FROM ott_releases o JOIN ott_platforms p ON p.id = o.platform_id LEFT JOIN genres g ON g.id = o.genre_id`
function toOtt({ domains, destination_url: url, homepage_url: home, ...row }) {
  // Only a title-specific link suggests availability. Otherwise the app gets the homepage, clearly labelled.
  const titleLink = row.status === 'removed' || !urlAllowed(url, domains) ? null : url
  return {
    ...toMovie(row),
    is_confirmed: !['unconfirmed', 'removed'].includes(row.status),
    link: titleLink ? { url: titleLink, kind: 'title' } : urlAllowed(home, domains) ? { url: home, kind: 'homepage' } : null,
  }
}
o.get('/ott-releases', {
  summary: 'Search and filter OTT releases. Use is_confirmed, not the date, to tell whether a release is confirmed.', paginated: true,
  query: search.extend({
    platform_id: id.optional(), language: text(5, 0).optional(), content_type: z.enum(['movie', 'series']).optional(),
    status: z.enum(['upcoming', 'released', 'delayed', 'unconfirmed', 'removed']).optional(), movie_id: id.optional(), featured: z.enum(['true']).optional(),
  }),
}, async ({ query }) => {
  const f = filters().raw('o.is_active').raw('p.is_active').add('(o.title ILIKE ? OR o.title_te ILIKE ?)', like(query.q))
    .add('o.platform_id = ?', query.platform_id).add('o.language = ?', query.language).add('o.content_type = ?', query.content_type)
    .add('o.status = ?', query.status).add('o.movie_id = ?', query.movie_id)
  if (query.featured) f.raw('o.is_featured')
  if (!query.status) f.raw("o.status <> 'removed'")
  return mapPage(await paginate(`${OTT} ${f.sql} ORDER BY o.is_featured DESC, o.release_date DESC NULLS LAST, o.title, o.id`, f.params, query), toOtt)
})
o.get('/ott-releases/:id', { summary: 'OTT release with sources and related listings', params: idParams }, async ({ params }) => {
  const row = await db.one(`${OTT} WHERE o.id = $1 AND o.is_active AND p.is_active`, [params.id])
  if (!row) throw notFound('OTT release')
  return {
    ...toOtt(row),
    sources: (await db.many('SELECT url FROM ott_release_sources WHERE release_id = $1 ORDER BY url', [row.id])).map((s) => s.url),
    related: row.movie_id ? (await db.many(`${OTT} WHERE o.movie_id = $1 AND o.id <> $2 AND o.is_active AND p.is_active LIMIT 10`, [row.movie_id, row.id])).map(toOtt) : [],
  }
})

// ── YouTube and TV ──
const y = api('youtube')
export const youtubeRouter = y.router
export const YOUTUBE_DOMAINS = ['youtube.com', 'youtu.be']
const discovery = search.extend({ language: text(5, 0).optional(), channel_id: id.optional() })

y.get('/youtube/channels', { summary: 'Official YouTube channels', query: search, paginated: true }, ({ query }) => {
  const f = filters().raw('is_active').add('name ILIKE ?', like(query.q))
  return paginate(`SELECT id, name, url, description, is_featured FROM youtube_channels ${f.sql} ORDER BY is_featured DESC, sort_order, name, id`, f.params, query)
})
y.get('/youtube/videos', { summary: 'Official YouTube videos that are still available', query: discovery.extend({ movie_id: id.optional() }), paginated: true }, ({ query }) => {
  const f = filters().raw('v.is_active').raw('c.is_active').raw("v.availability <> 'unavailable'")
    .add('v.title ILIKE ?', like(query.q)).add('v.language = ?', query.language).add('v.channel_id = ?', query.channel_id).add('v.movie_id = ?', query.movie_id)
  return paginate(
    `SELECT v.id, v.title, v.url, v.language, v.availability, v.is_featured, v.movie_id, c.name AS channel, v.created_at
     FROM youtube_videos v JOIN youtube_channels c ON c.id = v.channel_id ${f.sql} ORDER BY v.is_featured DESC, v.created_at DESC, v.id`, f.params, query)
})

y.get('/youtube/shortcuts', { summary: 'Tiles that open YouTube on a topic, such as the latest trailers' }, async () => ({
  items: (await db.many('SELECT id, title, title_te, url FROM youtube_shortcuts WHERE is_active ORDER BY sort_order, title')).filter((s) => urlAllowed(s.url, YOUTUBE_DOMAINS)),
}))

const live = api('live')
export const liveRouter = live.router
live.get('/live-links', { summary: 'Free live TV, OTT and FM links', query: z.object({ kind: z.enum(['tv', 'ott', 'fm']).optional() }) }, async ({ query }) => ({
  items: await db.many(
    'SELECT id, kind, name, description, url, language FROM live_links WHERE is_active AND ($1::text IS NULL OR kind = $1) ORDER BY kind, sort_order, name', [query.kind ?? null]),
}))

const tv = api('tv')
export const tvRouter = tv.router
tv.get('/tv/channels', { summary: 'TV channels with official links', query: search.extend({ language: text(5, 0).optional() }), paginated: true }, async ({ query }) => {
  const f = filters().raw('is_active').add('name ILIKE ?', like(query.q)).add('language = ?', query.language)
  const page = await paginate(`SELECT id, name, url, domains, language, description, is_featured FROM tv_channels ${f.sql} ORDER BY is_featured DESC, sort_order, name, id`, f.params, query)
  return mapPage(page, ({ domains, ...row }) => ({ ...row, url: urlAllowed(row.url, domains) ? row.url : null }))
})
tv.get('/tv/programmes', { summary: 'TV programmes with official links', query: discovery, paginated: true }, async ({ query }) => {
  const f = filters().raw('p.is_active').raw('c.is_active').raw("p.availability <> 'unavailable'")
    .add('p.title ILIKE ?', like(query.q)).add('c.language = ?', query.language).add('p.channel_id = ?', query.channel_id)
  const page = await paginate(
    `SELECT p.id, p.title, p.url, p.schedule, p.availability, p.is_featured, c.name AS channel, c.domains FROM tv_programmes p JOIN tv_channels c ON c.id = p.channel_id ${f.sql}
     ORDER BY p.is_featured DESC, p.title, p.id`, f.params, query)
  return mapPage(page, ({ domains, ...row }) => ({ ...row, url: urlAllowed(row.url, domains) ? row.url : null }))
})
