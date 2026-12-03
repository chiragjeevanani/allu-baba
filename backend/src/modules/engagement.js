import multer from 'multer'
import { z } from 'zod'
import { config } from '../config.js'
import { db, lockUser, transaction } from '../db/index.js'
import { publicMediaUrl, saveUpload, signatureValid } from '../lib/media.js'
import { CATEGORIES } from '../lib/notify.js'
import { addEntry, balanceOf } from '../lib/points.js'
import { api } from '../lib/route.js'
import { ApiError, badRequest, forbidden, id, idParams, notFound, pageQuery, paginate, text } from '../lib/util.js'
import { storage } from '../providers/storage.js'

// ── Points ──
const p = api('points')
export const pointsRouter = p.router
p.get('/points', { summary: 'Your balance, ways to earn and available rewards', auth: 'member' }, async ({ user }) => ({
  balance: await balanceOf(user.id),
  rules: (await db.find('points_rules', { is_active: true, points: { $gt: 0 } }, { sort: { key: 1 } }))
    .map((x) => ({ key: x.key, description: x.description, description_te: x.description_te, points: x.points, daily_limit: x.daily_limit, expiry_days: x.expiry_days })),
  rewards: (await db.find('points_rewards', { is_active: true }, { sort: { cost: 1 } }))
    .map((x) => ({ id: x.id, name: x.name, name_te: x.name_te, description: x.description, cost: x.cost })),
}))
p.get('/points/history', { summary: 'Your points history', auth: 'member', query: pageQuery, paginated: true }, ({ user, query }) =>
  paginate('points_ledger', { user_id: user.id }, query, {
    map: (rows) => rows.map((x) => ({ id: x.id, entry_type: x.entry_type, delta: x.delta, reason: x.reason, expires_at: x.expires_at, created_at: x.created_at })),
  }))
p.post('/points/redemptions', {
  summary: 'Spend points on a reward. Staff complete the request.', auth: 'contributor', limit: 'strict', status: 201,
  body: z.object({ reward_id: id, idempotency_key: text(100, 8) }),
}, ({ user, body }) => transaction(async (tx) => {
  await lockUser(tx, user.id)
  const reference = `redeem:${body.idempotency_key}`
  const spent = await tx.one('points_ledger', { user_id: user.id, reference })
  const previous = spent && await tx.one('points_redemptions', { ledger_id: spent.id })
  if (previous) return { id: previous.id, status: previous.status, cost: previous.cost }
  const reward = await tx.one('points_rewards', { id: body.reward_id, is_active: true })
  if (!reward) throw notFound('Reward')
  const entry = await addEntry(tx, { userId: user.id, type: 'redeemed', delta: -reward.cost, reference, reason: reward.name })
  const row = await tx.insert('points_redemptions', { user_id: user.id, reward_id: reward.id, ledger_id: entry.id, cost: reward.cost, status: 'requested', note: '', processed_by: null })
  return { id: row.id, status: row.status, cost: row.cost }
}))

// ── Referrals ──
const f = api('referrals')
export const referralsRouter = f.router
f.get('/referrals', { summary: 'Your code and the status of people you invited', auth: 'member', query: pageQuery, paginated: true }, async ({ user, query }) => ({
  code: (await db.one('users', { id: user.id })).referral_code,
  totals: {
    invited: await db.count('referrals', { inviter_id: user.id }),
    rewarded: await db.count('referrals', { inviter_id: user.id, status: 'rewarded' }),
  },
  // Inviters see "pending" while a referral is in review, so the fraud checks stay private.
  ...await paginate('referrals', { inviter_id: user.id }, query, {
    map: async (rows) => {
      const names = new Map((await db.find('user_profiles', { user_id: { $in: rows.map((r) => r.invitee_id) } })).map((x) => [x.user_id, x.display_name]))
      return rows.map((r) => ({ id: r.id, name: names.get(r.invitee_id), status: r.status === 'review' ? 'pending' : r.status, created_at: r.created_at }))
    },
  }),
}))

// ── Notifications ──
const n = api('notifications')
export const notificationsRouter = n.router
n.get('/notifications', { summary: 'Your notifications', auth: 'user', query: pageQuery, paginated: true }, async ({ user, query }) => ({
  unread: await db.count('notifications', { user_id: user.id, in_app: true, read_at: null }),
  ...await paginate('notifications', { user_id: user.id, in_app: true }, query, {
    map: (rows) => rows.map((x) => ({ id: x.id, category: x.category, type: x.type, title: x.title, body: x.body, data: x.data, read_at: x.read_at, created_at: x.created_at })),
  }),
}))
n.post('/notifications/read', { summary: 'Mark one notification as read, or all of them', auth: 'user', body: z.object({ id: id.optional() }) }, async ({ user, body }) => {
  await db.updateMany('notifications', { user_id: user.id, read_at: null, ...(body.id && { id: body.id }) }, { $set: { read_at: new Date() } })
})
n.get('/notifications/preferences', { summary: 'Your notification choices. Essential messages cannot be turned off.', auth: 'user' }, async ({ user }) => {
  const saved = Object.fromEntries((await db.find('notification_preferences', { user_id: user.id })).map((x) => [x.category, x]))
  return { items: Object.entries(CATEGORIES).map(([category, { essential }]) => ({ category, essential, in_app: essential || (saved[category]?.in_app ?? true), push: essential || (saved[category]?.push ?? true) })) }
})
n.put('/notifications/preferences/:category', {
  summary: 'Change one notification choice', auth: 'user', params: z.object({ category: z.enum(Object.keys(CATEGORIES)) }), body: z.object({ in_app: z.boolean(), push: z.boolean() }),
}, async ({ user, params, body }) => {
  if (CATEGORIES[params.category].essential) throw badRequest('These messages are essential, so they cannot be turned off.')
  await db.change('notification_preferences', { user_id: user.id, category: params.category },
    { $set: { in_app: body.in_app, push: body.push }, $setOnInsert: { created_at: new Date() } }, { upsert: true })
})
n.put('/notifications/device', { summary: "Register this device's Firebase token", auth: 'user', body: z.object({ token: text(4096, 20) }) }, async ({ user, body }) => {
  // A shared phone belongs to whoever signed in last, so nobody gets another person's alerts.
  await db.change('device_tokens', { token: body.token },
    { $set: { user_id: user.id, session_id: user.session_id }, $setOnInsert: { created_at: new Date() } }, { upsert: true })
})

// ── Media ──
const m = api('media')
export const mediaRouter = m.router
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: Math.max(config.MAX_IMAGE_MB, config.MAX_VIDEO_MB) * 1024 * 1024, files: 1, fields: 2, fieldSize: 100 } })
let uploading = 0
const MAX_PARALLEL_UPLOADS = 6 // uploads are held in memory, so this limits memory use
const uploadSlot = (_req, res, next) => {
  if (uploading >= MAX_PARALLEL_UPLOADS) throw new ApiError(503, 'UPLOADS_BUSY', 'Too many uploads right now. Please try again in a moment.')
  uploading++
  res.once('close', () => { uploading-- })
  next()
}

m.post('/media', {
  summary: 'Upload a file, then attach the returned id. Unused uploads are deleted after a day.', auth: 'user', limit: 'strict', status: 201,
  before: [uploadSlot, upload.single('file')],
  multipart: { type: 'object', required: ['file', 'purpose'], properties: { file: { type: 'string', format: 'binary' }, purpose: { type: 'string', enum: ['avatar', 'post', 'club_cover', 'catalogue'] } } },
}, async ({ req, user }) => {
  const purpose = z.enum(['avatar', 'post', 'club_cover', 'catalogue']).parse(req.body?.purpose)
  if (!req.file) throw badRequest('Choose a file to upload.')
  if (purpose === 'catalogue') {
    if (user.client !== 'admin' || !user.permissions.size) throw forbidden()
  } else if (purpose !== 'avatar' && (user.status !== 'active' || !user.onboarded_at)) {
    throw forbidden('You cannot upload this right now.')
  }
  return saveUpload(user.id, purpose, req.file.buffer)
})

m.get('/media/:id', {
  summary: 'Get a file. Post media needs the signed link returned with the post.', params: idParams,
  query: z.object({ exp: z.string().max(20).optional(), sig: z.string().max(100).optional() }),
}, async ({ req, res, params, query }) => {
  const asset = await db.one('media_assets', { id: params.id, status: { $ne: 'removed' } })
  if (!asset || (!asset.is_public && !signatureValid(asset.id, query.exp, query.sig))) throw notFound('File')
  res.set({
    'Content-Type': asset.mime, 'X-Content-Type-Options': 'nosniff', 'Accept-Ranges': 'bytes', 'Cross-Origin-Resource-Policy': 'cross-origin',
    'Content-Security-Policy': "default-src 'none'", 'Cache-Control': asset.is_public ? 'public, max-age=86400' : 'private, max-age=3600',
  })
  // Android's video player asks for byte ranges.
  let range
  const ranges = req.range(asset.size_bytes)
  if (ranges === -1) { res.set('Content-Range', `bytes */${asset.size_bytes}`).status(416).end(); return }
  if (Array.isArray(ranges) && ranges.type === 'bytes' && ranges.length === 1) {
    range = { start: ranges[0].start, end: ranges[0].end }
    res.status(206).set('Content-Range', `bytes ${range.start}-${range.end}/${asset.size_bytes}`)
  }
  const stream = await storage.stream(asset.storage_key, range)
  res.set('Content-Length', String(range ? range.end - range.start + 1 : asset.size_bytes))
  stream.on('error', () => res.destroy())
  res.on('close', () => stream.destroy())
  stream.pipe(res)
  // Wait until the response ends, so the route helper does not try to send its own.
  await new Promise((resolve) => res.once('close', resolve))
})

// ── App settings ──
const s = api('app')
export const appRouter = s.router
s.get('/app/bootstrap', { summary: 'Public settings, languages, active banners and text changes, for when an app starts' }, async () => {
  const now = new Date()
  return {
    settings: Object.fromEntries((await db.find('app_settings', { is_public: true })).map((x) => [x.key, x.value])),
    languages: (await db.find('languages', { ui_enabled: true }, { sort: { sort_order: 1 } })).map((l) => ({ code: l.code, name: l.name, native_name: l.native_name })),
    banners: (await db.find('banners', {
      is_active: true, $and: [{ $or: [{ starts_at: null }, { starts_at: { $lte: now } }] }, { $or: [{ ends_at: null }, { ends_at: { $gt: now } }] }],
    }, { sort: { sort_order: 1, id: 1 }, limit: 30 }))
      .map((b) => ({ id: b.id, title: b.title, title_te: b.title_te, placement: b.placement ?? 'home', link_url: b.link_url ?? null, image_url: publicMediaUrl(b.media_id) })),
    strings: (await db.find('language_strings')).reduce((all, x) => { (all[x.language] ??= {})[x.key] = x.value; return all }, {}),
  }
})
s.get('/app/legal/:slug', {
  summary: 'A legal page. Falls back to English if there is no translation.',
  params: z.object({ slug: text(40) }), query: z.object({ language: text(5).default('en') }),
}, async ({ params, query }) => {
  const row = await db.one('legal_pages', { slug: params.slug, language: query.language }) ?? await db.one('legal_pages', { slug: params.slug, language: 'en' })
  if (!row) throw notFound('Page')
  return { slug: row.slug, language: row.language, title: row.title, body: row.body, updated_at: row.updated_at }
})
