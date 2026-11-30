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
  rules: await db.many('SELECT key, description, description_te, points, daily_limit, expiry_days FROM points_rules WHERE is_active AND points > 0 ORDER BY key'),
  rewards: await db.many('SELECT id, name, name_te, description, cost FROM points_rewards WHERE is_active ORDER BY cost'),
}))
p.get('/points/history', { summary: 'Your points history', auth: 'member', query: pageQuery, paginated: true }, ({ user, query }) =>
  paginate('SELECT id, entry_type, delta, reason, expires_at, created_at FROM points_ledger WHERE user_id = $1 ORDER BY created_at DESC, id', [user.id], query))
p.post('/points/redemptions', {
  summary: 'Spend points on a reward. Staff complete the request.', auth: 'contributor', limit: 'strict', status: 201,
  body: z.object({ reward_id: id, idempotency_key: text(100, 8) }),
}, ({ user, body }) => transaction(async (tx) => {
  await lockUser(tx, user.id)
  const reference = `redeem:${body.idempotency_key}`
  const previous = await tx.one('SELECT r.id, r.status, r.cost FROM points_redemptions r JOIN points_ledger l ON l.id = r.ledger_id WHERE l.user_id = $1 AND l.reference = $2', [user.id, reference])
  if (previous) return previous
  const reward = await tx.one('SELECT * FROM points_rewards WHERE id = $1 AND is_active', [body.reward_id])
  if (!reward) throw notFound('Reward')
  const entry = await addEntry(tx, { userId: user.id, type: 'redeemed', delta: -reward.cost, reference, reason: reward.name })
  return tx.one('INSERT INTO points_redemptions (user_id, reward_id, ledger_id, cost) VALUES ($1,$2,$3,$4) RETURNING id, status, cost', [user.id, reward.id, entry.id, reward.cost])
}))

// ── Referrals ──
const f = api('referrals')
export const referralsRouter = f.router
f.get('/referrals', { summary: 'Your code and the status of people you invited', auth: 'member', query: pageQuery, paginated: true }, async ({ user, query }) => ({
  code: (await db.one('SELECT referral_code FROM users WHERE id = $1', [user.id])).referral_code,
  totals: await db.one("SELECT count(*) AS invited, count(*) FILTER (WHERE status = 'rewarded') AS rewarded FROM referrals WHERE inviter_id = $1", [user.id]),
  // Inviters see "pending" while a referral is in review, so the fraud checks stay private.
  ...await paginate(
    `SELECT r.id, x.display_name AS name, CASE WHEN r.status = 'review' THEN 'pending' ELSE r.status END AS status, r.created_at
     FROM referrals r JOIN user_profiles x ON x.user_id = r.invitee_id WHERE r.inviter_id = $1 ORDER BY r.created_at DESC, r.id`, [user.id], query),
}))

// ── Notifications ──
const n = api('notifications')
export const notificationsRouter = n.router
n.get('/notifications', { summary: 'Your notifications', auth: 'user', query: pageQuery, paginated: true }, async ({ user, query }) => ({
  unread: (await db.one('SELECT count(*) AS total FROM notifications WHERE user_id = $1 AND in_app AND read_at IS NULL', [user.id])).total,
  ...await paginate('SELECT id, category, type, title, body, data, read_at, created_at FROM notifications WHERE user_id = $1 AND in_app ORDER BY created_at DESC, id', [user.id], query),
}))
n.post('/notifications/read', { summary: 'Mark one notification as read, or all of them', auth: 'user', body: z.object({ id: id.optional() }) }, async ({ user, body }) => {
  await db.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL AND ($2::uuid IS NULL OR id = $2)', [user.id, body.id ?? null])
})
n.get('/notifications/preferences', { summary: 'Your notification choices. Essential messages cannot be turned off.', auth: 'user' }, async ({ user }) => {
  const saved = Object.fromEntries((await db.many('SELECT * FROM notification_preferences WHERE user_id = $1', [user.id])).map((x) => [x.category, x]))
  return { items: Object.entries(CATEGORIES).map(([category, { essential }]) => ({ category, essential, in_app: essential || (saved[category]?.in_app ?? true), push: essential || (saved[category]?.push ?? true) })) }
})
n.put('/notifications/preferences/:category', {
  summary: 'Change one notification choice', auth: 'user', params: z.object({ category: z.enum(Object.keys(CATEGORIES)) }), body: z.object({ in_app: z.boolean(), push: z.boolean() }),
}, async ({ user, params, body }) => {
  if (CATEGORIES[params.category].essential) throw badRequest('These messages are essential, so they cannot be turned off.')
  await db.query(`INSERT INTO notification_preferences VALUES ($1,$2,$3,$4) ON CONFLICT (user_id, category) DO UPDATE SET in_app = EXCLUDED.in_app, push = EXCLUDED.push`,
    [user.id, params.category, body.in_app, body.push])
})
n.put('/notifications/device', { summary: "Register this device's Firebase token", auth: 'user', body: z.object({ token: text(4096, 20) }) }, async ({ user, body }) => {
  // A shared phone belongs to whoever signed in last, so nobody gets another person's alerts.
  await db.query('INSERT INTO device_tokens (token, user_id, session_id) VALUES ($1,$2,$3) ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, session_id = EXCLUDED.session_id',
    [body.token, user.id, user.session_id])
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
  const asset = await db.one("SELECT * FROM media_assets WHERE id = $1 AND status <> 'removed'", [params.id])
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
s.get('/app/bootstrap', { summary: 'Public settings, languages, active banners and text changes, for when an app starts' }, async () => ({
  settings: Object.fromEntries((await db.many('SELECT key, value FROM app_settings WHERE is_public')).map((x) => [x.key, x.value])),
  languages: await db.many('SELECT code, name, native_name FROM languages WHERE ui_enabled ORDER BY sort_order'),
  banners: (await db.many(
    'SELECT id, title, title_te, link_url, media_id FROM banners WHERE is_active AND (starts_at IS NULL OR starts_at <= now()) AND (ends_at IS NULL OR ends_at > now()) ORDER BY sort_order, id LIMIT 10'))
    .map(({ media_id: media, ...b }) => ({ ...b, image_url: publicMediaUrl(media) })),
  strings: (await db.many('SELECT language, key, value FROM language_strings')).reduce((all, x) => { (all[x.language] ??= {})[x.key] = x.value; return all }, {}),
}))
s.get('/app/legal/:slug', {
  summary: 'A legal page. Falls back to English if there is no translation.',
  params: z.object({ slug: text(40) }), query: z.object({ language: text(5).default('en') }),
}, async ({ params, query }) => {
  const row = await db.one("SELECT slug, language, title, body, updated_at FROM legal_pages WHERE slug = $1 AND language IN ($2, 'en') ORDER BY (language = $2) DESC LIMIT 1", [params.slug, query.language])
  if (!row) throw notFound('Page')
  return row
})
