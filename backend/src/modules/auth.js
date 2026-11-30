import { z } from 'zod'
import { config } from '../config.js'
import { db, transaction } from '../db/index.js'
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

// ── OTP ──
export async function requestOtp(to, purpose, ip) {
  const o = config.otp
  const ipHash = hmac(`ip:${ip}`)
  const code = generateOtp()
  const challenge = await transaction(async (tx) => {
    // These locks stop parallel requests from slipping past the limits.
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 1))", [ipHash])
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 2))", [to])
    const used = await tx.one(
      `SELECT count(*) FILTER (WHERE phone = $1 AND created_at > now() - interval '1 hour') AS hour,
              count(*) FILTER (WHERE phone = $1) AS day,
              count(*) FILTER (WHERE ip_hash = $2 AND created_at > now() - interval '1 hour') AS ip_hour,
              ceil(extract(epoch FROM max(created_at) FILTER (WHERE phone = $1 AND delivery_status <> 'failed') + make_interval(secs => $3) - now()))::int AS wait
       FROM otp_challenges WHERE (phone = $1 OR ip_hash = $2) AND created_at > now() - interval '1 day'`, [to, ipHash, o.resendSeconds])
    if (used.wait > 0) throw new ApiError(429, 'OTP_COOLDOWN', `Please wait ${used.wait} seconds before asking for another code.`, { retryAfter: used.wait })
    if (used.hour >= o.perPhoneHour || used.day >= o.perPhoneDay || used.ip_hour >= o.perIpHour) {
      throw new ApiError(429, 'OTP_LIMIT', 'Too many codes were requested. Please try again later.')
    }
    await tx.query('UPDATE otp_challenges SET consumed_at = now() WHERE phone = $1 AND purpose = $2 AND consumed_at IS NULL', [to, purpose])
    const row = await tx.one(
      `INSERT INTO otp_challenges (phone, purpose, code_hash, ip_hash, expires_at) VALUES ($1,$2,'',$3, now() + make_interval(mins => $4)) RETURNING id`,
      [to, purpose, ipHash, o.ttlMinutes])
    await tx.query('UPDATE otp_challenges SET code_hash = $2 WHERE id = $1', [row.id, codeHash(row.id, code)])
    return row
  })
  try {
    await sendOtp(to, code)
  } catch {
    await db.query("UPDATE otp_challenges SET delivery_status = 'failed' WHERE id = $1", [challenge.id])
    throw new ApiError(502, 'OTP_DELIVERY_FAILED', 'We could not send a code on WhatsApp. Check that this number uses WhatsApp, then try again.')
  }
  await db.query("UPDATE otp_challenges SET delivery_status = 'sent' WHERE id = $1", [challenge.id])
  return { challengeId: challenge.id, expiresIn: o.ttlMinutes * 60, resendIn: o.resendSeconds }
}

/** Checks a code and uses it up. Returns the verified phone number. */
export async function verifyOtp(challengeId, code, purpose) {
  // The attempt is counted and committed before the code is compared, so failures and races always count.
  const row = await db.one(
    `UPDATE otp_challenges SET attempts = attempts + 1
     WHERE id = $1 AND purpose = $2 AND consumed_at IS NULL AND expires_at > now() AND attempts < $3 AND delivery_status = 'sent'
     RETURNING phone, code_hash, attempts`, [challengeId, purpose, config.otp.maxAttempts])
  if (!row) throw badRequest('This code has expired or was tried too many times. Please ask for a new one.', 'OTP_EXPIRED')
  if (!safeEqual(row.code_hash, codeHash(challengeId, code))) {
    throw badRequest('That code is not correct.', 'OTP_INCORRECT', { attemptsLeft: config.otp.maxAttempts - row.attempts })
  }
  const used = await db.one('UPDATE otp_challenges SET consumed_at = now() WHERE id = $1 AND consumed_at IS NULL RETURNING id', [challengeId])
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

r.post('/auth/otp/verify', {
  summary: 'Check the code and sign in. Creates an account for a new number, except on the admin portal.', limit: 'strict',
  body: z.object({ challengeId: id, code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code'), deviceId: text(100).optional(), deviceName: text(100).optional() }),
}, async ({ req, res, body }) => {
  const client = clientOf(req)
  const verified = await verifyOtp(body.challengeId, body.code, 'login')
  const refreshToken = randomToken()
  const result = await transaction(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 2))', [verified])
    let user = await tx.one('SELECT id, status, onboarded_at FROM users WHERE phone = $1', [verified])
    if (client === 'admin') {
      const staff = user && await tx.one('SELECT 1 FROM user_roles WHERE user_id = $1', [user.id])
      if (!staff) throw forbidden('This number does not have admin access.', 'NOT_STAFF')
    }
    if (!user) {
      user = await tx.one('INSERT INTO users (phone, referral_code) VALUES ($1, $2) RETURNING id, status, onboarded_at', [verified, randomCode()])
      await tx.query('INSERT INTO user_profiles (user_id, username) VALUES ($1, $2)', [user.id, `fan_${randomCode(10).toLowerCase()}`])
    }
    if (user.status === 'suspended') throw forbidden('This account is suspended.', 'ACCOUNT_SUSPENDED')
    const session = await tx.one(
      `INSERT INTO user_sessions (user_id, client, token_hash, device_hash, device_name, ip_hash, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6, now() + make_interval(days => $7)) RETURNING id`,
      [user.id, client, hmac(refreshToken), body.deviceId ? hmac(`device:${body.deviceId}`) : null, body.deviceName, hmac(`ip:${req.ip}`), config.session.refreshDays[client]])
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
  const rotated = await db.one(
    `UPDATE user_sessions s SET token_hash = $2, previous_hash = token_hash, rotated_at = now(), last_used_at = now()
     FROM users u WHERE u.id = s.user_id AND s.token_hash = $1 AND s.client = $3 AND s.revoked_at IS NULL AND s.expires_at > now()
       AND u.status IN ('active','restricted') RETURNING s.id, s.user_id`, [hash, hmac(next), client])
  if (rotated) return sendTokens(res, client, rotated.user_id, rotated.id, next)

  const old = await db.one('SELECT id, user_id, rotated_at FROM user_sessions WHERE previous_hash = $1 AND client = $2 AND revoked_at IS NULL AND expires_at > now()', [hash, client])
  if (old) {
    // Two tabs may refresh at the same moment. That gets an access token only, never another refresh token.
    if (Date.now() - old.rotated_at.getTime() < config.session.graceSeconds * 1000) return sendTokens(res, client, old.user_id, old.id, null)
    // Any later use of a replaced token suggests it was stolen, so the session ends.
    await db.query("UPDATE user_sessions SET revoked_at = now(), revoke_reason = 'token_reuse' WHERE id = $1", [old.id])
    log('warn', 'refresh token reuse', { sessionId: old.id })
  }
  throw new ApiError(401, 'SESSION_ENDED', 'Your session has ended. Please sign in again.')
})

export async function revokeSessions(tx, userId, reason, exceptId = null) {
  const rows = await tx.many(
    'UPDATE user_sessions SET revoked_at = now(), revoke_reason = $2 WHERE user_id = $1 AND revoked_at IS NULL AND ($3::uuid IS NULL OR id <> $3) RETURNING id', [userId, reason, exceptId])
  await tx.query('DELETE FROM device_tokens WHERE session_id = ANY($1::uuid[])', [rows.map((s) => s.id)])
}

r.post('/auth/logout', { summary: 'Sign out of this device', auth: 'user' }, async ({ req, res, user }) => {
  await transaction(async (tx) => {
    await tx.query("UPDATE user_sessions SET revoked_at = now(), revoke_reason = 'logout' WHERE id = $1", [user.session_id])
    await tx.query('DELETE FROM device_tokens WHERE session_id = $1', [user.session_id])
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

r.get('/auth/sessions', { summary: 'List your signed-in devices', auth: 'user' }, async ({ user }) => ({
  items: await db.many(
    `SELECT id, client, device_name, created_at, last_used_at, id = $2 AS current FROM user_sessions
     WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now() ORDER BY last_used_at DESC`, [user.id, user.session_id]),
}))

r.del('/auth/sessions/:id', { summary: 'Sign out of one device', auth: 'user', params: idParams }, ({ user, params }) => transaction(async (tx) => {
  const row = await tx.one("UPDATE user_sessions SET revoked_at = now(), revoke_reason = 'logout' WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL RETURNING id", [params.id, user.id])
  if (!row) throw notFound('Session')
  await tx.query('DELETE FROM device_tokens WHERE session_id = $1', [params.id])
}))
