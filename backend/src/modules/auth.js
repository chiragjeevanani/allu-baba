import { z } from 'zod'
import { config } from '../config.js'
import { db, lock, newId, transaction } from '../db/index.js'
import { api } from '../lib/route.js'
import { ApiError, audit, badRequest, forbidden, hmac, id, idParams, log, notFound, randomCode, randomToken, safeEqual, text } from '../lib/util.js'
import { signAccess } from '../middleware/auth.js'
import { generateOtp, sendOtp } from '../providers/whatsapp.js'

const r = api('auth')
export default r.router

const phone = z.string().transform((v) => v.replace(/[\s()-]/g, '')).transform((v) => (/^[6-9]\d{9}$/.test(v) ? `+91${v}` : v))
  .refine((v) => /^\+[1-9]\d{7,14}$/.test(v) && (!v.startsWith('+91') || /^\+91[6-9]\d{9}$/.test(v)), 'Enter a valid mobile number')
const clientOf = (req) => (['android', 'web', 'admin'].includes(req.get('x-client')) ? req.get('x-client') : 'android')
const cookieName = (client) => `ab_rt_${client}`
const codeHash = (challengeId, code) => hmac(`otp:${challengeId}:${code}`)
const HOUR = 3_600_000

// ── OTP ──
export async function requestOtp(to, purpose, ip) {
  const o = config.otp
  const ipHash = hmac(`ip:${ip}`)
  const code = generateOtp()
  const challenge = await transaction(async (tx) => {
    // These locks stop parallel requests from slipping past the limits.
    await lock(tx, `otp-ip:${ipHash}`)
    await lock(tx, `otp-phone:${to}`)
    const now = Date.now()
    const recent = await tx.find('otp_challenges', { $or: [{ phone: to }, { ip_hash: ipHash }], created_at: { $gt: new Date(now - 24 * HOUR) } })
    const mine = recent.filter((c) => c.phone === to)
    const hour = mine.filter((c) => c.created_at > new Date(now - HOUR)).length
    const ipHour = recent.filter((c) => c.ip_hash === ipHash && c.created_at > new Date(now - HOUR)).length
    const last = Math.max(0, ...mine.filter((c) => c.delivery_status !== 'failed').map((c) => c.created_at.getTime()))
    const wait = last ? Math.ceil((last + o.resendSeconds * 1000 - now) / 1000) : 0
    if (wait > 0) throw new ApiError(429, 'OTP_COOLDOWN', `Please wait ${wait} seconds before asking for another code.`, { retryAfter: wait })
    if (hour >= o.perPhoneHour || mine.length >= o.perPhoneDay || ipHour >= o.perIpHour) {
      throw new ApiError(429, 'OTP_LIMIT', 'Too many codes were requested. Please try again later.')
    }
    await tx.updateMany('otp_challenges', { phone: to, purpose, consumed_at: null }, { $set: { consumed_at: new Date() } })
    const challengeId = newId()
    return tx.insert('otp_challenges', {
      id: challengeId, phone: to, purpose, code_hash: codeHash(challengeId, code), ip_hash: ipHash, attempts: 0,
      delivery_status: 'pending', expires_at: new Date(now + o.ttlMinutes * 60_000), consumed_at: null,
    })
  })
  try {
    await sendOtp(to, code)
  } catch {
    await db.update('otp_challenges', { id: challenge.id }, { $set: { delivery_status: 'failed' } })
    throw new ApiError(502, 'OTP_DELIVERY_FAILED', 'We could not send a code on WhatsApp. Check that this number uses WhatsApp, then try again.')
  }
  await db.update('otp_challenges', { id: challenge.id }, { $set: { delivery_status: 'sent' } })
  return { challengeId: challenge.id, expiresIn: o.ttlMinutes * 60, resendIn: o.resendSeconds }
}

/** Checks a code and uses it up. Returns the verified phone number. */
export async function verifyOtp(challengeId, code, purpose) {
  // The attempt is counted and saved before the code is compared, so failures and races always count.
  const row = await db.change('otp_challenges', {
    id: challengeId, purpose, consumed_at: null, expires_at: { $gt: new Date() }, attempts: { $lt: config.otp.maxAttempts }, delivery_status: 'sent',
  }, { $inc: { attempts: 1 } })
  if (!row) throw badRequest('This code has expired or was tried too many times. Please ask for a new one.', 'OTP_EXPIRED')
  if (!safeEqual(row.code_hash, codeHash(challengeId, code))) {
    throw badRequest('That code is not correct.', 'OTP_INCORRECT', { attemptsLeft: config.otp.maxAttempts - row.attempts })
  }
  const used = await db.change('otp_challenges', { id: challengeId, consumed_at: null }, { $set: { consumed_at: new Date() } })
  if (!used) throw badRequest('This code has already been used.', 'OTP_EXPIRED')
  return row.phone
}

r.post('/auth/otp/request', { summary: 'Send a sign-in code on WhatsApp', limit: 'strict', body: z.object({ phone }) },
  ({ req, body }) => requestOtp(body.phone, 'login', req.ip))

// ── Sessions ──
function sendTokens(res, client, userId, sessionId, refreshToken, extra = {}) {
  const tokens = { accessToken: signAccess(userId, sessionId), expiresIn: config.session.accessMinutes * 60, ...extra }
  if (!refreshToken) return tokens
  if (client === 'android') return { ...tokens, refreshToken }
  // Browsers keep the refresh token in a cookie that page scripts cannot read.
  res.cookie(cookieName(client), refreshToken, {
    httpOnly: true, secure: config.isProduction, sameSite: 'strict', path: '/api/v1/auth', maxAge: config.session.refreshDays[client] * 86_400_000,
  })
  return tokens
}

/** A new account with an empty profile. The username can be changed later. */
export async function createAccount(tx, phoneNumber) {
  const user = await tx.insert('users', {
    phone: phoneNumber, status: 'active', status_reason: null, restricted_until: null, referral_code: randomCode(),
    terms_accepted_at: null, terms_version: null, onboarded_at: null, deleted_at: null,
  })
  const username = `fan_${randomCode(10).toLowerCase()}`
  await tx.insert('user_profiles', {
    user_id: user.id, username, username_lower: username, display_name: '', bio: '', city: '', gender: null, avatar_media_id: null,
    preferred_language: 'en', interests: [], is_private: false, show_city: true, fan_of_celebrity_id: null, instagram_url: null, youtube_url: null,
  })
  return user
}

r.post('/auth/otp/verify', {
  summary: 'Check the code and sign in. Creates an account for a new number, except on the admin portal.', limit: 'strict',
  body: z.object({ challengeId: id, code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code'), deviceId: text(100).optional(), deviceName: text(100).optional() }),
}, async ({ req, res, body }) => {
  const client = clientOf(req)
  const verified = await verifyOtp(body.challengeId, body.code, 'login')
  const refreshToken = randomToken()
  const result = await transaction(async (tx) => {
    await lock(tx, `otp-phone:${verified}`)
    let user = await tx.one('users', { phone: verified })
    if (client === 'admin') {
      const staff = user && await tx.exists('user_roles', { user_id: user.id })
      if (!staff) throw forbidden('This number does not have admin access.', 'NOT_STAFF')
    }
    if (!user) user = await createAccount(tx, verified)
    if (user.status === 'suspended') throw forbidden('This account is suspended.', 'ACCOUNT_SUSPENDED')
    const session = await tx.insert('user_sessions', {
      user_id: user.id, client, token_hash: hmac(refreshToken), previous_hash: null, rotated_at: null,
      device_hash: body.deviceId ? hmac(`device:${body.deviceId}`) : null, device_name: body.deviceName ?? null, ip_hash: hmac(`ip:${req.ip}`),
      last_used_at: new Date(), expires_at: new Date(Date.now() + config.session.refreshDays[client] * 86_400_000), revoked_at: null, revoke_reason: null,
    })
    await audit(tx, { user }, 'auth.login', 'session', session.id, '', { client })
    return { user, session }
  })
  return sendTokens(res, client, result.user.id, result.session.id, refreshToken, { onboarded: Boolean(result.user.onboarded_at) })
})

r.post('/auth/refresh', {
  summary: 'Get a new access token and replace the refresh token. Browsers send the token in a cookie.',
  body: z.object({ refreshToken: z.string().max(200).optional() }),
}, async ({ req, res, body }) => {
  const client = clientOf(req)
  const token = client === 'android' ? body.refreshToken : req.cookies[cookieName(client)]
  if (!token) throw new ApiError(401, 'AUTH_REQUIRED', 'Please sign in to continue.')
  const hash = hmac(token)
  const next = randomToken()
  const now = new Date()
  const current = await db.one('user_sessions', { token_hash: hash, client, revoked_at: null, expires_at: { $gt: now } })
  const owner = current && await db.one('users', { id: current.user_id, status: { $in: ['active', 'restricted'] } })
  // Matching the old hash makes the swap happen once, even if two requests race.
  const rotated = owner && await db.change('user_sessions', { id: current.id, token_hash: hash },
    { $set: { token_hash: hmac(next), previous_hash: hash, rotated_at: now, last_used_at: now } })
  if (rotated) return sendTokens(res, client, rotated.user_id, rotated.id, next)

  const old = await db.one('user_sessions', { previous_hash: hash, client, revoked_at: null, expires_at: { $gt: now } })
  if (old) {
    // Two tabs may refresh at the same moment. That gets an access token only, never another refresh token.
    if (Date.now() - old.rotated_at.getTime() < config.session.graceSeconds * 1000) return sendTokens(res, client, old.user_id, old.id, null)
    // Any later use of a replaced token suggests it was stolen, so the session ends.
    await db.update('user_sessions', { id: old.id }, { $set: { revoked_at: new Date(), revoke_reason: 'token_reuse' } })
    log('warn', 'refresh token reuse', { sessionId: old.id })
  }
  throw new ApiError(401, 'SESSION_ENDED', 'Your session has ended. Please sign in again.')
})

export async function revokeSessions(tx, userId, reason, exceptId = null) {
  const open = await tx.find('user_sessions', { user_id: userId, revoked_at: null, ...(exceptId && { id: { $ne: exceptId } }) }, { projection: { id: 1 } })
  const ids = open.map((s) => s.id)
  if (!ids.length) return
  await tx.updateMany('user_sessions', { id: { $in: ids } }, { $set: { revoked_at: new Date(), revoke_reason: reason } })
  await tx.removeMany('device_tokens', { session_id: { $in: ids } })
}

r.post('/auth/logout', { summary: 'Sign out of this device', auth: 'user' }, async ({ req, res, user }) => {
  await transaction(async (tx) => {
    await tx.update('user_sessions', { id: user.session_id }, { $set: { revoked_at: new Date(), revoke_reason: 'logout' } })
    await tx.removeMany('device_tokens', { session_id: user.session_id })
  })
  res.clearCookie(cookieName(clientOf(req)), { path: '/api/v1/auth' })
})

r.post('/auth/logout-all', { summary: 'Sign out of every device', auth: 'user' }, async ({ req, res, user }) => {
  await transaction(async (tx) => {
    await revokeSessions(tx, user.id, 'logout_all')
    await audit(tx, req, 'auth.logout_all', 'user', user.id)
  })
  res.clearCookie(cookieName(clientOf(req)), { path: '/api/v1/auth' })
})

r.get('/auth/sessions', { summary: 'List your signed-in devices', auth: 'user' }, async ({ user }) => {
  const rows = await db.find('user_sessions', { user_id: user.id, revoked_at: null, expires_at: { $gt: new Date() } }, { sort: { last_used_at: -1 } })
  return {
    items: rows.map((s) => ({ id: s.id, client: s.client, device_name: s.device_name, created_at: s.created_at, last_used_at: s.last_used_at, current: s.id === user.session_id })),
  }
})

r.del('/auth/sessions/:id', { summary: 'Sign out of one device', auth: 'user', params: idParams }, ({ user, params }) => transaction(async (tx) => {
  const row = await tx.change('user_sessions', { id: params.id, user_id: user.id, revoked_at: null }, { $set: { revoked_at: new Date(), revoke_reason: 'logout' } })
  if (!row) throw notFound('Session')
  await tx.removeMany('device_tokens', { session_id: params.id })
}))
