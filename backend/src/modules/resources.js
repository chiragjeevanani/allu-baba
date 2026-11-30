import { z } from 'zod'
import { transaction, db } from '../db/index.js'
import { attachMedia, publicMediaUrl, releaseMedia } from '../lib/media.js'
import { api } from '../lib/route.js'
import { assertAllowedUrl, audit, badRequest, conflict, domain, filters, httpsUrl, id, like, notFound, pageQuery, paginate, text } from '../lib/util.js'
import { YOUTUBE_DOMAINS } from './content.js'

/*
 * Audited create, read, update and delete for simple admin data. Table and column names only ever
 * come from these definitions, never from a request. Schemas must not use .default(), because a
 * partial update would then overwrite saved values. The database provides defaults instead.
 */
const r = api('admin')
export default r.router

const bool = z.boolean().optional()
const order = z.number().int().min(0).max(9999).optional()
const opt = (max) => text(max, 0).optional()
const optId = id.nullish()
const domains = z.array(domain).min(1).max(20)
const language = z.string().min(2).max(5)
const availability = z.enum(['available', 'region_restricted', 'unavailable']).optional()
const when = z.iso.datetime({ offset: true })

/** Artwork needs a note on who owns the rights, as the content rules require. */
const needRights = (column) => (_tx, row) => {
  if (row[column] && !row.image_rights) throw badRequest('Add who owns this image, or the permission to use it.', 'IMAGE_RIGHTS_REQUIRED')
}
const channelDomains = async (tx, row) => (await tx.one('SELECT domains FROM tv_channels WHERE id = $1', [row.channel_id]))?.domains ?? []

const RESOURCES = {
  genres: { permission: 'movies', title: 'name', schema: { name: text(60), name_te: opt(60) } },
  celebrities: {
    permission: 'movies', title: 'name', media: 'photo_media_id', check: needRights('photo_media_id'),
    schema: { name: text(120), name_te: opt(120), profession: z.enum(['actor', 'actress', 'director', 'other']), bio: opt(2000), photo_media_id: optId, image_rights: opt(300), is_active: bool },
  },
  movies: {
    permission: 'movies', title: 'title', media: 'poster_media_id', check: needRights('poster_media_id'),
    links: { genre_ids: ['movie_genres', 'genre_id'], cast_ids: ['movie_cast', 'celebrity_id'] },
    schema: {
      title: text(200), title_te: opt(200), synopsis: opt(2000), language, release_date: z.iso.date().nullish(),
      release_status: z.enum(['announced', 'upcoming', 'in_cinemas', 'released', 'postponed']).optional(),
      locations: z.array(text(80)).max(50).optional(), poster_media_id: optId, image_rights: opt(300), is_active: bool,
    },
  },
  'ticket-providers': { table: 'ticket_providers', permission: 'tickets', title: 'name', schema: { name: text(80), domains, is_active: bool, sort_order: order } },
  'ticket-links': {
    table: 'movie_ticket_links', permission: 'tickets', title: 'url',
    extra: ', (SELECT title FROM movies m WHERE m.id = t.movie_id) AS movie, (SELECT name FROM ticket_providers p WHERE p.id = t.provider_id) AS provider',
    schema: { movie_id: id, provider_id: id, url: httpsUrl, city: opt(80), is_active: bool, sort_order: order },
    check: async (tx, row) => assertAllowedUrl(row.url, (await tx.one('SELECT domains FROM ticket_providers WHERE id = $1', [row.provider_id]))?.domains ?? [], 'The booking link'),
  },
  'ott-platforms': {
    table: 'ott_platforms', permission: 'ott', title: 'name',
    schema: { name: text(80), homepage_url: httpsUrl, domains, is_active: bool, sort_order: order },
    check: (_tx, row) => assertAllowedUrl(row.homepage_url, row.domains, 'The homepage'),
  },
  'ott-releases': {
    table: 'ott_releases', permission: 'ott', title: 'title', media: 'poster_media_id',
    extra: `, (SELECT name FROM ott_platforms p WHERE p.id = t.platform_id) AS platform,
      COALESCE((SELECT array_agg(url ORDER BY url) FROM ott_release_sources s WHERE s.release_id = t.id), '{}') AS source_urls`,
    schema: {
      platform_id: id, movie_id: optId, title: text(200), title_te: opt(200), content_type: z.enum(['movie', 'series']), language, genre_id: optId,
      release_date: z.iso.date().nullish(), synopsis: opt(1000), status: z.enum(['upcoming', 'released', 'delayed', 'unconfirmed', 'removed']).optional(),
      destination_url: httpsUrl.nullish(), region_note: opt(300), poster_media_id: optId, image_rights: opt(300), is_featured: bool, is_active: bool,
    },
    virtual: { source_urls: z.array(httpsUrl).max(10).optional() },
    check: async (tx, row) => {
      needRights('poster_media_id')(tx, row)
      if (row.destination_url) assertAllowedUrl(row.destination_url, (await tx.one('SELECT domains FROM ott_platforms WHERE id = $1', [row.platform_id]))?.domains ?? [], 'The title link')
    },
    after: async (tx, row, body) => {
      if (body.source_urls) {
        await tx.query('DELETE FROM ott_release_sources WHERE release_id = $1', [row.id])
        await tx.query('INSERT INTO ott_release_sources (release_id, url) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING', [row.id, body.source_urls])
      }
      // Without a source, a release can only be shown as unconfirmed.
      if (['upcoming', 'released', 'delayed'].includes(row.status) && !(await tx.one('SELECT 1 FROM ott_release_sources WHERE release_id = $1', [row.id]))) {
        throw badRequest('Add an official source, or set the status to unconfirmed.', 'SOURCE_REQUIRED')
      }
      if (row.status === 'released' && !row.release_date) throw badRequest('Released titles need a release date.')
    },
  },
  'job-categories': { table: 'job_categories', permission: 'jobs', title: 'name', schema: { name: text(80), name_te: opt(80), is_active: bool } },
  'news-sources': {
    table: 'news_sources', permission: 'news_publish', title: 'name', readPermission: 'news',
    schema: { name: text(100), domains, feed_url: httpsUrl.nullish(), permission_note: opt(500), is_active: bool },
    check: (_tx, row) => row.feed_url && assertAllowedUrl(row.feed_url, row.domains, 'The feed'),
  },
  'youtube-shortcuts': {
    table: 'youtube_shortcuts', permission: 'discovery', title: 'title',
    schema: { title: text(80), title_te: opt(80), url: httpsUrl, is_active: bool, sort_order: order },
    check: (_tx, row) => assertAllowedUrl(row.url, YOUTUBE_DOMAINS, 'The YouTube link'),
  },
  'live-links': {
    table: 'live_links', permission: 'discovery', title: 'name',
    schema: { kind: z.enum(['tv', 'ott', 'fm']), name: text(120), description: opt(300), url: httpsUrl, language: language.nullish(), is_active: bool, sort_order: order },
  },
  'youtube-channels': {
    table: 'youtube_channels', permission: 'discovery', title: 'name',
    schema: { name: text(120), url: httpsUrl, description: opt(500), is_featured: bool, is_active: bool, sort_order: order },
    check: (_tx, row) => assertAllowedUrl(row.url, YOUTUBE_DOMAINS, 'The channel link'),
  },
  'youtube-videos': {
    table: 'youtube_videos', permission: 'discovery', title: 'title', extra: ', (SELECT name FROM youtube_channels c WHERE c.id = t.channel_id) AS channel',
    schema: { channel_id: id, movie_id: optId, title: text(200), url: httpsUrl, language, availability, is_featured: bool, is_active: bool },
    check: (_tx, row) => assertAllowedUrl(row.url, YOUTUBE_DOMAINS, 'The video link'),
  },
  'tv-channels': {
    table: 'tv_channels', permission: 'discovery', title: 'name',
    schema: { name: text(120), url: httpsUrl, domains, language, description: opt(500), is_featured: bool, is_active: bool, sort_order: order },
    check: (_tx, row) => assertAllowedUrl(row.url, row.domains, 'The channel link'),
  },
  'tv-programmes': {
    table: 'tv_programmes', permission: 'discovery', title: 'title', extra: ', (SELECT name FROM tv_channels c WHERE c.id = t.channel_id) AS channel',
    schema: { channel_id: id, title: text(200), url: httpsUrl, schedule: opt(200), availability, is_featured: bool, is_active: bool },
    check: async (tx, row) => assertAllowedUrl(row.url, await channelDomains(tx, row), 'The programme link'),
  },
  'subscription-plans': {
    table: 'subscription_plans', permission: 'payments', title: 'name', noDelete: true,
    schema: {
      can_post_in_clubs: bool, animated_reactions: bool, can_hide_club_posts: bool,
      key: z.string().regex(/^[a-z0-9_]{2,30}$/), name: text(60), name_te: opt(60), price: z.number().int().min(100), validity_days: z.number().int().min(1).max(3650),
      benefits: z.array(text(200)).max(20).optional(), benefits_te: z.array(text(200)).max(20).optional(),
      fotd_discount_percent: z.number().int().min(0).max(90).optional(), terms: opt(2000), is_active: bool, sort_order: order,
    },
    check: (_tx, row) => {
      if (row.is_active && !(row.benefits.length && row.terms)) throw badRequest('Add the benefits and terms before turning this plan on.')
    },
  },
  'fotd-slots': {
    table: 'fan_of_day_slots', permission: 'payments', title: 'label', orderBy: 't.starts_at DESC',
    extra: ", EXISTS (SELECT 1 FROM fan_of_day_bookings b WHERE b.slot_id = t.id AND b.status IN ('held','confirmed','completed')) AS booked",
    schema: { slot_date: z.iso.date(), label: text(60).optional(), starts_at: when, ends_at: when, price: z.number().int().min(0), is_active: bool },
    check: async (tx, row, body, before) => {
      const timing = ['starts_at', 'ends_at'].some((k) => body[k] && before && new Date(body[k]).getTime() !== before[k].getTime())
      const changed = timing || (before && body.slot_date && body.slot_date !== before.slot_date)
      if (changed && await tx.one("SELECT 1 FROM fan_of_day_bookings WHERE slot_id = $1 AND status IN ('held','confirmed','completed')", [before.id])) {
        throw conflict('This slot is booked, so its date and time cannot change. Reschedule the booking first.')
      }
      const starts = new Date(row.starts_at), ends = new Date(row.ends_at)
      if (!(ends > starts)) throw badRequest('The end time must be after the start time.')
      if (row.price > 0 && row.price < 1000) throw badRequest('Paid slots must cost at least ₹10. Use 0 for free slots.')
    },
  },
  'points-rewards': { table: 'points_rewards', permission: 'points', title: 'name', noDelete: true, schema: { name: text(120), name_te: opt(120), description: opt(500), cost: z.number().int().min(1), is_active: bool } },
  banners: {
    permission: 'settings', title: 'title', media: 'media_id',
    schema: { title: text(120), title_te: opt(120), link_url: httpsUrl.nullish(), media_id: optId, starts_at: when.nullish(), ends_at: when.nullish(), is_active: bool, sort_order: order },
  },
  'language-strings': { table: 'language_strings', permission: 'settings', title: 'key', schema: { language, key: z.string().regex(/^[\w.]{1,80}$/), value: text(1000) } },
  'legal-pages': { table: 'legal_pages', permission: 'settings', title: 'title', schema: { slug: z.string().regex(/^[a-z-]{2,40}$/), language, title: text(120), body: text(50_000) } },
}

for (const [path, def] of Object.entries(RESOURCES)) {
  const { table = path, permission, readPermission = permission, title, schema, virtual = {}, links = {}, media, check, after, extra = '' } = def
  const columns = Object.keys(schema)
  const linkSchema = Object.fromEntries(Object.keys(links).map((k) => [k, z.array(id).max(100).optional()]))
  const create = z.strictObject({ ...schema, ...virtual, ...linkSchema })
  const update = create.partial()
  const params = z.object({ id })
  const linkSql = Object.entries(links).map(([key, [join, col]]) => `, COALESCE((SELECT array_agg(${col}) FROM ${join} WHERE movie_id = t.id), '{}') AS ${key}`).join('')
  const select = `SELECT t.*${extra}${linkSql} FROM ${table} t`
  const present = (row) => (media ? { ...row, media_url: publicMediaUrl(row[media]) } : row)
  const url = `/admin/${path}`
  const name = path.replaceAll('-', ' ')

  const saveLinks = async (tx, rowId, body) => {
    for (const [key, [join, col]] of Object.entries(links)) {
      if (!body[key]) continue
      await tx.query(`DELETE FROM ${join} WHERE movie_id = $1`, [rowId])
      await tx.query(`INSERT INTO ${join} (movie_id, ${col}) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`, [rowId, body[key]])
    }
  }
  const finish = async (tx, req, action, row, body) => {
    await saveLinks(tx, row.id, body)
    await after?.(tx, row, body)
    await audit(tx, req, `${table}.${action}`, table, row.id, '', { fields: Object.keys(body) })
    return present(await tx.one(`${select} WHERE t.id = $1`, [row.id]))
  }

  r.get(url, { summary: `List ${name}`, permission: readPermission, query: pageQuery.extend({ q: text(80, 0).optional() }), paginated: true }, async ({ query }) => {
    const f = filters().add(`t.${title} ILIKE ?`, like(query.q))
    const page = await paginate(`${select} ${f.sql} ORDER BY ${def.orderBy ?? `t.${title}`}, t.id`, f.params, query)
    return { ...page, items: page.items.map(present) }
  })

  r.post(url, { summary: `Add to ${name}`, permission, status: 201, body: create }, ({ req, user, body }) => transaction(async (tx) => {
    const keys = columns.filter((k) => body[k] !== undefined)
    if (media) await attachMedia(tx, user.id, body[media], 'catalogue')
    const row = await tx.one(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`, keys.map((k) => body[k]))
    await check?.(tx, row, body, null)
    return finish(tx, req, 'create', row, body)
  }))

  r.patch(`${url}/:id`, { summary: `Edit ${name}`, permission, params, body: update }, ({ req, user, params: p, body }) => transaction(async (tx) => {
    const before = await tx.one(`SELECT * FROM ${table} WHERE id = $1 FOR UPDATE`, [p.id])
    if (!before) throw notFound()
    if (media && body[media] !== undefined && body[media] !== before[media]) {
      await attachMedia(tx, user.id, body[media], 'catalogue')
      await releaseMedia(tx, before[media])
    }
    // Checks run on the merged row, so changing just one field cannot get around a rule.
    await check?.(tx, { ...before, ...body }, body, before)
    const keys = columns.filter((k) => body[k] !== undefined)
    const row = keys.length
      ? await tx.one(`UPDATE ${table} SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING *`, [p.id, ...keys.map((k) => body[k])])
      : before
    return finish(tx, req, 'update', row, body)
  }))

  if (!def.noDelete) {
    r.del(`${url}/:id`, { summary: `Delete from ${name}. Refused while the item is in use.`, permission, params }, ({ req, params: p }) => transaction(async (tx) => {
      const row = await tx.one(`DELETE FROM ${table} WHERE id = $1 RETURNING *`, [p.id])
      if (!row) throw notFound()
      if (media) await releaseMedia(tx, row[media])
      await audit(tx, req, `${table}.delete`, table, p.id, '', { title: row[title] })
    }))
  }
}

/** Short id and name lists for dropdowns in the admin panel. */
const OPTIONS = {
  movies: 'SELECT id, title AS name FROM movies', celebrities: 'SELECT id, name FROM celebrities', genres: 'SELECT id, name FROM genres',
  'ott-platforms': 'SELECT id, name FROM ott_platforms', 'ticket-providers': 'SELECT id, name FROM ticket_providers',
  'youtube-channels': 'SELECT id, name FROM youtube_channels', 'tv-channels': 'SELECT id, name FROM tv_channels',
  'news-sources': 'SELECT id, name FROM news_sources', languages: 'SELECT code AS id, name FROM languages',
  'fotd-slots': `SELECT s.id, s.slot_date || ' · ' || s.label AS name FROM fan_of_day_slots s WHERE s.is_active AND s.starts_at > now()
    AND NOT EXISTS (SELECT 1 FROM fan_of_day_bookings b WHERE b.slot_id = s.id AND b.status IN ('held','confirmed','completed'))`,
}
r.get('/admin/options/:name', {
  summary: 'Names for admin dropdowns', permission: 'dashboard', params: z.object({ name: z.enum(Object.keys(OPTIONS)) }),
}, async ({ params }) => ({ items: await db.many(`SELECT * FROM (${OPTIONS[params.name]}) o ORDER BY name LIMIT 1000`) }))
