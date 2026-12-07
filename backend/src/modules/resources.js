import { z } from 'zod'
import { db, isDuplicate, lock, transaction } from '../db/index.js'
import { attachMedia, publicMediaUrl, releaseMedia } from '../lib/media.js'
import { api } from '../lib/route.js'
import { assertAllowedUrl, audit, badRequest, byId, conflict, domain, httpsUrl, id, like, notFound, pageQuery, paginate, text, where } from '../lib/util.js'
import { LIVE_KINDS, PROFESSIONS, YOUTUBE_DOMAINS } from './content.js'

/*
 * Audited create, read, update and delete for simple admin data. Collection and field names only ever
 * come from these definitions, never from a request. Schemas must not use .default(), because a
 * partial update would then overwrite saved values. DEFAULTS fill in missing values on create instead.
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
const LIVE_BOOKING = { status: { $in: ['held', 'confirmed', 'completed'] } }

/** Artwork needs a note on who owns the rights, as the content rules require. */
const needRights = (field) => (_tx, row) => {
  if (row[field] && !row.image_rights) throw badRequest('Add who owns this image, or the permission to use it.', 'IMAGE_RIGHTS_REQUIRED')
}
const domainsOf = async (tx, collection, recordId) => (await tx.one(collection, { id: recordId }))?.domains ?? []

/*
 * What happens to other records when one is deleted, as the database's foreign keys used to decide:
 * cascade removes them, clear empties the reference, and block refuses the delete while any exist.
 */
const RESOURCES = {
  genres: {
    permission: 'movies', title: 'name', schema: { name: text(60), name_te: opt(60) }, defaults: { name_te: '' },
    onDelete: { cascade: [['movie_genres', 'genre_id'], ['user_favourites', 'genre_id']], clear: [['ott_releases', 'genre_id']] },
  },
  celebrities: {
    permission: 'movies', title: 'name', media: 'photo_media_id', check: needRights('photo_media_id'),
    schema: { name: text(120), name_te: opt(120), profession: z.enum(PROFESSIONS), bio: opt(2000), photo_media_id: optId, image_rights: opt(300), is_active: bool },
    defaults: { name_te: '', bio: '', photo_media_id: null, image_rights: '', is_active: true },
    onDelete: {
      cascade: [['movie_cast', 'celebrity_id'], ['user_favourites', 'celebrity_id']],
      clear: [['fan_clubs', 'celebrity_id'], ['posts', 'celebrity_id'], ['user_profiles', 'fan_of_celebrity_id']],
    },
  },
  movies: {
    permission: 'movies', title: 'title', media: 'poster_media_id', check: needRights('poster_media_id'),
    links: { genre_ids: ['movie_genres', 'genre_id'], cast_ids: ['movie_cast', 'celebrity_id'] },
    schema: {
      title: text(200), title_te: opt(200), synopsis: opt(2000), language, release_date: z.iso.date().nullish(),
      release_status: z.enum(['announced', 'upcoming', 'in_cinemas', 'released', 'postponed']).optional(),
      locations: z.array(text(80)).max(50).optional(), poster_media_id: optId, image_rights: opt(300), is_active: bool,
    },
    defaults: { title_te: '', synopsis: '', release_date: null, release_status: 'announced', locations: [], poster_media_id: null, image_rights: '', is_active: true },
    onDelete: {
      cascade: [['movie_genres', 'movie_id'], ['movie_cast', 'movie_id'], ['user_favourites', 'movie_id'], ['movie_ticket_links', 'movie_id']],
      clear: [['fan_clubs', 'movie_id'], ['posts', 'movie_id'], ['ott_releases', 'movie_id'], ['youtube_videos', 'movie_id']],
    },
  },
  'ticket-providers': {
    collection: 'ticket_providers', permission: 'tickets', title: 'name', media: 'logo_media_id',
    schema: {
      name: text(80), domains, homepage_url: httpsUrl.nullish(), city_url: z.string().trim().max(300).regex(/^(https:\/\/\S+)?$/, 'Enter an https:// link').optional(),
      description: opt(200), logo_media_id: optId, is_active: bool, sort_order: order,
    },
    defaults: { homepage_url: null, city_url: '', description: '', logo_media_id: null, is_active: true, sort_order: 0 },
    // Links outside the approved domains are never shown, so changing the domains can't be refused here.
    onDelete: { cascade: [['movie_ticket_links', 'provider_id']] },
  },
  'ticket-links': {
    collection: 'movie_ticket_links', permission: 'tickets', title: 'url',
    names: { movie: ['movies', 'movie_id', 'title'], provider: ['ticket_providers', 'provider_id', 'name'] },
    schema: { movie_id: id, provider_id: id, url: httpsUrl, city: opt(80), is_active: bool, sort_order: order },
    defaults: { city: '', is_active: true, sort_order: 0 },
    check: async (tx, row) => assertAllowedUrl(row.url, await domainsOf(tx, 'ticket_providers', row.provider_id), 'The booking link'),
  },
  'ott-platforms': {
    collection: 'ott_platforms', permission: 'ott', title: 'name', media: 'logo_media_id',
    schema: { name: text(80), tagline: opt(120), homepage_url: httpsUrl, domains, logo_media_id: optId, is_active: bool, sort_order: order },
    defaults: { tagline: '', logo_media_id: null, is_active: true, sort_order: 0 },
    check: (_tx, row) => assertAllowedUrl(row.homepage_url, row.domains, 'The homepage'),
    onDelete: { block: [['ott_releases', 'platform_id']] },
  },
  'ott-releases': {
    collection: 'ott_releases', permission: 'ott', title: 'title', media: 'poster_media_id',
    names: { platform: ['ott_platforms', 'platform_id', 'name'] },
    schema: {
      platform_id: id, movie_id: optId, title: text(200), title_te: opt(200), content_type: z.enum(['movie', 'series']), language, genre_id: optId,
      release_date: z.iso.date().nullish(), synopsis: opt(1000), status: z.enum(['upcoming', 'released', 'delayed', 'unconfirmed', 'removed']).optional(),
      destination_url: httpsUrl.nullish(), region_note: opt(300), poster_media_id: optId, image_rights: opt(300), is_featured: bool, is_active: bool,
    },
    defaults: {
      movie_id: null, title_te: '', genre_id: null, release_date: null, synopsis: '', status: 'unconfirmed', destination_url: null, region_note: '',
      poster_media_id: null, image_rights: '', is_featured: false, is_active: true,
    },
    virtual: { source_urls: z.array(httpsUrl).max(10).optional() },
    extra: async (rows) => {
      const sources = await db.find('ott_release_sources', { release_id: { $in: rows.map((x) => x.id) } }, { sort: { url: 1 } })
      return rows.map((x) => ({ ...x, source_urls: sources.filter((s) => s.release_id === x.id).map((s) => s.url) }))
    },
    check: async (tx, row) => {
      needRights('poster_media_id')(tx, row)
      if (row.destination_url) assertAllowedUrl(row.destination_url, await domainsOf(tx, 'ott_platforms', row.platform_id), 'The title link')
    },
    after: async (tx, row, body) => {
      if (body.source_urls) {
        await tx.removeMany('ott_release_sources', { release_id: row.id })
        for (const url of new Set(body.source_urls)) await tx.insert('ott_release_sources', { release_id: row.id, url })
      }
      // Without a source, a release can only be shown as unconfirmed.
      if (['upcoming', 'released', 'delayed'].includes(row.status) && !(await tx.exists('ott_release_sources', { release_id: row.id }))) {
        throw badRequest('Add an official source, or set the status to unconfirmed.', 'SOURCE_REQUIRED')
      }
      if (row.status === 'released' && !row.release_date) throw badRequest('Released titles need a release date.')
    },
    onDelete: { cascade: [['ott_release_sources', 'release_id']] },
  },
  'club-categories': {
    collection: 'club_categories', permission: 'clubs', title: 'name', media: 'banner_media_id',
    schema: {
      key: z.string().regex(/^[a-z0-9_]{2,40}$/).optional(), name: text(60), name_te: opt(60), name_hi: opt(60), tagline: opt(120),
      profession: z.enum(PROFESSIONS).nullish(), banner_media_id: optId, club_id: optId, is_active: bool, sort_order: order,
    },
    defaults: { name_te: '', name_hi: '', tagline: '', profession: null, banner_media_id: null, club_id: null, is_active: true, sort_order: 0 },
    onDelete: { clear: [['fan_clubs', 'category_id']] },
  },
  designations: {
    permission: 'settings', title: 'name',
    schema: { key: z.string().regex(/^[a-z0-9_]{2,40}$/).optional(), name: text(60), name_te: opt(60), name_hi: opt(60), subscribers_only: bool, plan: z.enum(['regular', 'super']).nullish(), is_active: bool, sort_order: order },
    // subscribers_only is kept in step with plan for older apps.
    convert: (body) => (body.plan !== undefined ? { ...body, subscribers_only: Boolean(body.plan) } : body),
    defaults: { name_te: '', name_hi: '', plan: null, subscribers_only: false, is_active: true, sort_order: 0 },
    onDelete: { clear: [['user_profiles', 'designation_id']] },
  },
  'job-categories': {
    collection: 'job_categories', permission: 'jobs', title: 'name', schema: { name: text(80), name_te: opt(80), is_active: bool }, defaults: { name_te: '', is_active: true },
    onDelete: { block: [['jobs', 'category_id']], cascade: [['user_job_interests', 'category_id']] },
  },
  'news-sources': {
    collection: 'news_sources', permission: 'news_publish', title: 'name', readPermission: 'news',
    schema: { name: text(100), domains, feed_url: httpsUrl.nullish(), permission_note: opt(500), is_active: bool },
    defaults: { feed_url: null, permission_note: '', is_active: true },
    check: (_tx, row) => row.feed_url && assertAllowedUrl(row.feed_url, row.domains, 'The feed'),
    onDelete: { block: [['news_articles', 'source_id']] },
  },
  'youtube-shortcuts': {
    collection: 'youtube_shortcuts', permission: 'discovery', title: 'title',
    schema: { title: text(80), title_te: opt(80), title_hi: opt(80), url: httpsUrl, language: z.enum(['te', 'hi']).nullish(), is_active: bool, sort_order: order },
    defaults: { title_te: '', title_hi: '', language: null, is_active: true, sort_order: 0 },
    check: (_tx, row) => assertAllowedUrl(row.url, YOUTUBE_DOMAINS, 'The YouTube link'),
  },
  'live-links': {
    collection: 'live_links', permission: 'discovery', title: 'name', media: 'logo_media_id',
    schema: {
      kind: z.enum(LIVE_KINDS), group: opt(80), name: text(120), description: opt(300), url: httpsUrl.nullish(), language: language.nullish(),
      logo_media_id: optId, is_active: bool, sort_order: order,
    },
    defaults: { group: '', description: '', url: null, language: null, logo_media_id: null, is_active: true, sort_order: 0 },
  },
  'youtube-channels': {
    collection: 'youtube_channels', permission: 'discovery', title: 'name',
    schema: { name: text(120), url: httpsUrl, description: opt(500), is_featured: bool, is_active: bool, sort_order: order },
    defaults: { description: '', is_featured: false, is_active: true, sort_order: 0 },
    check: (_tx, row) => assertAllowedUrl(row.url, YOUTUBE_DOMAINS, 'The channel link'),
    onDelete: { cascade: [['youtube_videos', 'channel_id']] },
  },
  'youtube-videos': {
    collection: 'youtube_videos', permission: 'discovery', title: 'title', names: { channel: ['youtube_channels', 'channel_id', 'name'] },
    schema: { channel_id: id, movie_id: optId, title: text(200), url: httpsUrl, language, availability, is_featured: bool, is_active: bool },
    defaults: { movie_id: null, availability: 'available', is_featured: false, is_active: true },
    check: (_tx, row) => assertAllowedUrl(row.url, YOUTUBE_DOMAINS, 'The video link'),
  },
  'tv-channels': {
    collection: 'tv_channels', permission: 'discovery', title: 'name',
    schema: { name: text(120), url: httpsUrl, domains, language, description: opt(500), is_featured: bool, is_active: bool, sort_order: order },
    defaults: { description: '', is_featured: false, is_active: true, sort_order: 0 },
    check: (_tx, row) => assertAllowedUrl(row.url, row.domains, 'The channel link'),
    onDelete: { cascade: [['tv_programmes', 'channel_id']] },
  },
  'tv-programmes': {
    collection: 'tv_programmes', permission: 'discovery', title: 'title', names: { channel: ['tv_channels', 'channel_id', 'name'] },
    schema: { channel_id: id, title: text(200), url: httpsUrl, schedule: opt(200), availability, is_featured: bool, is_active: bool },
    defaults: { schedule: '', availability: 'available', is_featured: false, is_active: true },
    check: async (tx, row) => assertAllowedUrl(row.url, await domainsOf(tx, 'tv_channels', row.channel_id), 'The programme link'),
  },
  'subscription-plans': {
    collection: 'subscription_plans', permission: 'payments', title: 'name', noDelete: true,
    schema: {
      can_post_in_clubs: bool, animated_reactions: bool, can_hide_club_posts: bool, verified_badge: bool,
      key: z.string().regex(/^[a-z0-9_]{2,30}$/), name: text(60), name_te: opt(60), price: z.number().int().min(100), validity_days: z.number().int().min(1).max(3650),
      benefits: z.array(text(200)).max(20).optional(), benefits_te: z.array(text(200)).max(20).optional(),
      fotd_discount_percent: z.number().int().min(0).max(90).optional(), terms: opt(2000), is_active: bool, sort_order: order,
    },
    defaults: {
      can_post_in_clubs: true, animated_reactions: true, can_hide_club_posts: false, verified_badge: true, name_te: '', benefits: [], benefits_te: [], fotd_discount_percent: 0,
      terms: '', is_active: false, sort_order: 0,
    },
    check: (_tx, row) => {
      if (row.is_active && !(row.benefits.length && row.terms)) throw badRequest('Add the benefits and terms before turning this plan on.')
    },
  },
  'fotd-slots': {
    collection: 'fan_of_day_slots', permission: 'payments', title: 'label', sort: { starts_at: -1, id: 1 },
    extra: async (rows) => {
      const booked = new Set(await db.distinct('fan_of_day_bookings', 'slot_id', { slot_id: { $in: rows.map((x) => x.id) }, ...LIVE_BOOKING }))
      return rows.map((x) => ({ ...x, booked: booked.has(x.id) }))
    },
    schema: { slot_date: z.iso.date(), label: text(60).optional(), starts_at: when, ends_at: when, price: z.number().int().min(0), is_active: bool },
    defaults: { label: 'Full day', is_active: true },
    // Times arrive as text and are stored as dates, so they compare and sort correctly.
    convert: (body) => ({ ...body, ...(body.starts_at && { starts_at: new Date(body.starts_at) }), ...(body.ends_at && { ends_at: new Date(body.ends_at) }) }),
    check: async (tx, row, body, before) => {
      const timing = ['starts_at', 'ends_at'].some((k) => body[k] && before && new Date(body[k]).getTime() !== before[k].getTime())
      const changed = timing || (before && body.slot_date && body.slot_date !== before.slot_date)
      if (changed && await tx.exists('fan_of_day_bookings', { slot_id: before.id, ...LIVE_BOOKING })) {
        throw conflict('This slot is booked, so its date and time cannot change. Reschedule the booking first.')
      }
      const starts = new Date(row.starts_at), ends = new Date(row.ends_at)
      if (!(ends > starts)) throw badRequest('The end time must be after the start time.')
      if (row.price > 0 && row.price < 1000) throw badRequest('Paid slots must cost at least ₹10. Use 0 for free slots.')
    },
    onDelete: { block: [['fan_of_day_bookings', 'slot_id']] },
  },
  'points-rewards': {
    collection: 'points_rewards', permission: 'points', title: 'name', noDelete: true,
    schema: { name: text(120), name_te: opt(120), description: opt(500), cost: z.number().int().min(1), is_active: bool }, defaults: { name_te: '', description: '', is_active: false },
  },
  banners: {
    permission: 'settings', title: 'title', media: 'media_id',
    schema: {
      title: text(120), title_te: opt(120), placement: z.enum(['home', 'login', 'tickets', 'clubs', 'logo']).optional(), link_url: httpsUrl.nullish(), media_id: optId,
      starts_at: when.nullish(), ends_at: when.nullish(), is_active: bool, sort_order: order,
    },
    defaults: { title_te: '', placement: 'home', link_url: null, media_id: null, starts_at: null, ends_at: null, is_active: false, sort_order: 0 },
    convert: (body) => ({ ...body, ...(body.starts_at && { starts_at: new Date(body.starts_at) }), ...(body.ends_at && { ends_at: new Date(body.ends_at) }) }),
  },
  // Promo codes for memberships, from the client's notes of 7 Dec 2026. A code gives a percentage or a fixed amount off,
  // and can also set how long the plan lasts (for example ₹1 for 90 days as a trial).
  'promo-codes': {
    collection: 'promo_codes', permission: 'payments', title: 'code', noDelete: true,
    schema: {
      code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,30}$/, 'Use 3 to 30 letters, numbers, - or _.'), description: opt(200),
      percent_off: z.number().int().min(1).max(100).nullish(), amount_off: z.number().int().min(100).nullish(), validity_days: z.number().int().min(1).max(3650).nullish(),
      plan_key: z.string().regex(/^[a-z0-9_]{2,30}$/).nullish(), starts_at: when.nullish(), ends_at: when.nullish(),
      max_uses: z.number().int().min(1).nullish(), is_active: bool,
    },
    defaults: { description: '', percent_off: null, amount_off: null, validity_days: null, plan_key: null, starts_at: null, ends_at: null, max_uses: null, is_active: true },
    convert: (body) => ({ ...body, ...(body.starts_at && { starts_at: new Date(body.starts_at) }), ...(body.ends_at && { ends_at: new Date(body.ends_at) }) }),
    check: async (tx, row) => {
      if (!row.percent_off && !row.amount_off && !row.validity_days) throw badRequest('Give a discount, a fixed amount off or a number of days.')
      if (row.percent_off && row.amount_off) throw badRequest('Use either a percentage or a fixed amount off, not both.')
      if (await tx.exists('promo_codes', { code: row.code, id: { $ne: row.id } })) throw conflict('There is already a promo code with this name.')
    },
    extra: async (rows) => {
      const used = await db.aggregate('subscriptions', [{ $match: { promo_code_id: { $in: rows.map((r) => r.id) }, status: { $ne: 'cancelled' } } }, { $group: { _id: '$promo_code_id', n: { $sum: 1 } } }])
      const count = new Map(used.map((u) => [u._id, u.n]))
      return rows.map((r) => ({ ...r, used: count.get(r.id) ?? 0 }))
    },
  },
  'language-strings': { collection: 'language_strings', permission: 'settings', title: 'key', schema: { language, key: z.string().regex(/^[\w.]{1,80}$/), value: text(1000) } },
  'legal-pages': { collection: 'legal_pages', permission: 'settings', title: 'title', schema: { slug: z.string().regex(/^[a-z-]{2,40}$/), language, title: text(120), body: text(50_000) } },
}

for (const [path, def] of Object.entries(RESOURCES)) {
  const { collection = path, permission, readPermission = permission, title, schema, virtual = {}, links = {}, media, check, after, extra, names = {}, defaults = {}, convert = (b) => b } = def
  const fields = Object.keys(schema)
  const linkSchema = Object.fromEntries(Object.keys(links).map((k) => [k, z.array(id).max(100).optional()]))
  const create = z.strictObject({ ...schema, ...virtual, ...linkSchema })
  const update = create.partial()
  const params = z.object({ id })
  const url = `/admin/${path}`
  const name = path.replaceAll('-', ' ')

  /** Adds linked ids, names of related records, media links and anything extra, as the admin panel expects. */
  const present = async (rows) => {
    let out = rows
    for (const [key, [join, field]] of Object.entries(links)) {
      const all = await db.find(join, { movie_id: { $in: out.map((x) => x.id) } })
      out = out.map((x) => ({ ...x, [key]: all.filter((l) => l.movie_id === x.id).map((l) => l[field]) }))
    }
    for (const [key, [from, field, label]] of Object.entries(names)) {
      const found = await byId(from, out.map((x) => x[field]))
      out = out.map((x) => ({ ...x, [key]: found.get(x[field])?.[label] ?? null }))
    }
    if (extra) out = await extra(out)
    return out.map((x) => (media ? { ...x, media_url: publicMediaUrl(x[media]) } : x))
  }
  const saveLinks = async (tx, rowId, body) => {
    for (const [key, [join, field]] of Object.entries(links)) {
      if (!body[key]) continue
      await tx.removeMany(join, { movie_id: rowId })
      for (const linked of new Set(body[key])) await tx.insert(join, { movie_id: rowId, [field]: linked })
    }
  }
  const finish = async (tx, req, action, row, body) => {
    await saveLinks(tx, row.id, body)
    await after?.(tx, row, body)
    await audit(tx, req, `${collection}.${action}`, collection, row.id, '', { fields: Object.keys(body) })
    return row
  }
  const fieldsOf = (body) => convert(Object.fromEntries(fields.filter((k) => body[k] !== undefined).map((k) => [k, body[k]])))
  /** Saves, turning a duplicate into a clear message instead of a server error. */
  const save = async (work) => {
    try {
      const row = await transaction(work)
      return (await present([row]))[0]
    } catch (e) {
      if (isDuplicate(e)) throw conflict(`This ${name.replace(/s$/, '')} already exists.`, 'DUPLICATE')
      throw e
    }
  }

  r.get(url, { summary: `List ${name}`, permission: readPermission, query: pageQuery.extend({ q: text(80, 0).optional() }), paginated: true }, ({ query }) =>
    paginate(collection, where({ [title]: like(query.q) }), query, { sort: def.sort ?? { [title]: 1, id: 1 }, map: present }))

  r.post(url, { summary: `Add to ${name}`, permission, status: 201, body: create }, ({ req, user, body }) => save(async (tx) => {
    if (media) await attachMedia(tx, user.id, body[media], 'catalogue')
    const row = await tx.insert(collection, { ...defaults, ...fieldsOf(body) })
    await check?.(tx, row, body, null)
    return finish(tx, req, 'create', row, body)
  }))

  r.patch(`${url}/:id`, { summary: `Edit ${name}`, permission, params, body: update }, ({ req, user, params: p, body }) => save(async (tx) => {
    await lock(tx, `${collection}:${p.id}`)
    const before = await tx.one(collection, { id: p.id })
    if (!before) throw notFound()
    if (media && body[media] !== undefined && body[media] !== before[media]) {
      await attachMedia(tx, user.id, body[media], 'catalogue')
      await releaseMedia(tx, before[media])
    }
    // Checks run on the merged record, so changing just one field cannot get around a rule.
    await check?.(tx, { ...before, ...body }, body, before)
    const set = fieldsOf(body)
    const row = Object.keys(set).length ? await tx.change(collection, { id: p.id }, { $set: set }) : before
    return finish(tx, req, 'update', row, body)
  }))

  if (!def.noDelete) {
    r.del(`${url}/:id`, { summary: `Delete from ${name}. Refused while the item is in use.`, permission, params }, ({ req, params: p }) => transaction(async (tx) => {
      const row = await tx.one(collection, { id: p.id })
      if (!row) throw notFound()
      const { block = [], cascade = [], clear = [] } = def.onDelete ?? {}
      for (const [other, field] of block) {
        if (await tx.exists(other, { [field]: p.id })) throw conflict(`This ${name.replace(/s$/, '')} is still in use, so it cannot be deleted.`, 'IN_USE')
      }
      for (const [other, field] of cascade) await tx.removeMany(other, { [field]: p.id })
      for (const [other, field] of clear) await tx.updateMany(other, { [field]: p.id }, { $set: { [field]: null } })
      await tx.remove(collection, { id: p.id })
      if (media) await releaseMedia(tx, row[media])
      await audit(tx, req, `${collection}.delete`, collection, p.id, '', { title: row[title] })
    }))
  }
}

/** Short id and name lists for dropdowns in the admin panel. */
const OPTIONS = {
  movies: () => db.find('movies', {}, { projection: { id: 1, title: 1 } }).then((rows) => rows.map((x) => ({ id: x.id, name: x.title }))),
  celebrities: () => db.find('celebrities', {}, { projection: { id: 1, name: 1 } }),
  genres: () => db.find('genres', {}, { projection: { id: 1, name: 1 } }),
  'ott-platforms': () => db.find('ott_platforms', {}, { projection: { id: 1, name: 1 } }),
  'club-categories': () => db.find('club_categories', {}, { projection: { id: 1, name: 1 } }),
  clubs: () => db.find('fan_clubs', { status: 'approved' }, { projection: { id: 1, name: 1 } }),
  'ticket-providers': () => db.find('ticket_providers', {}, { projection: { id: 1, name: 1 } }),
  'youtube-channels': () => db.find('youtube_channels', {}, { projection: { id: 1, name: 1 } }),
  'tv-channels': () => db.find('tv_channels', {}, { projection: { id: 1, name: 1 } }),
  'news-sources': () => db.find('news_sources', {}, { projection: { id: 1, name: 1 } }),
  languages: () => db.find('languages', {}, { projection: { code: 1, name: 1 } }).then((rows) => rows.map((x) => ({ id: x.code, name: x.name }))),
  'fotd-slots': async () => {
    const booked = await db.distinct('fan_of_day_bookings', 'slot_id', LIVE_BOOKING)
    const slots = await db.find('fan_of_day_slots', { is_active: true, starts_at: { $gt: new Date() }, id: { $nin: booked } })
    return slots.map((s) => ({ id: s.id, name: `${s.slot_date} · ${s.label}` }))
  },
}
r.get('/admin/options/:name', {
  summary: 'Names for admin dropdowns', permission: 'dashboard', params: z.object({ name: z.enum(Object.keys(OPTIONS)) }),
}, async ({ params }) => ({
  items: (await OPTIONS[params.name]()).map((x) => ({ id: x.id, name: x.name })).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 1000),
}))
