import jwt from 'jsonwebtoken'
import { config } from '../config.js'
import { db } from '../db/index.js'
import { ApiError, forbidden } from '../lib/util.js'
import { can, permissionsFor } from '../lib/permissions.js'

export const signAccess = (userId, sessionId) =>
  jwt.sign({ sid: sessionId }, config.JWT_SECRET, { subject: userId, expiresIn: config.session.accessMinutes * 60, issuer: 'allu-baba', algorithm: 'HS256' })

/**
 * Loads the caller. The session, account status and roles are read from the database on every
 * request, so a suspension, logout or role change takes effect at once.
 */
const lastSeen = new Map()

export async function authenticate(req, _res, next) {
  const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]
  if (!token) return next()
  let claims
  try {
    claims = jwt.verify(token, config.JWT_SECRET, { issuer: 'allu-baba', algorithms: ['HS256'] })
  } catch {
    throw new ApiError(401, 'TOKEN_INVALID', 'Your session has expired. Please sign in again.')
  }
  const session = await db.one('user_sessions', { id: claims.sid, user_id: claims.sub, revoked_at: null, expires_at: { $gt: new Date() } })
  const account = session && await db.one('users', { id: claims.sub })
  if (!account || account.status === 'deleted') throw new ApiError(401, 'SESSION_ENDED', 'Your session has ended. Please sign in again.')
  const [profile, roles] = await Promise.all([db.one('user_profiles', { user_id: account.id }), db.find('user_roles', { user_id: account.id })])
  const user = {
    id: account.id, status: account.status, restricted_until: account.restricted_until, onboarded_at: account.onboarded_at, created_at: account.created_at,
    session_id: session.id, client: session.client, language: profile?.preferred_language ?? 'en',
    roles: roles.map((r) => ({ role: r.role, scopes: r.scopes ?? [] })),
  }
  if (user.status === 'suspended') throw forbidden('This account is suspended.', 'ACCOUNT_SUSPENDED')
  if (user.status === 'restricted' && user.restricted_until && user.restricted_until <= new Date()) user.status = 'active'
  user.permissions = permissionsFor(user.roles)
  req.user = user
  const seen = lastSeen.get(user.id) ?? 0
  if (Date.now() - seen > 120_000) {
    lastSeen.set(user.id, Date.now())
    db.update('users', { id: user.id }, { $set: { last_seen_at: new Date() } }).catch(() => {})
    if (lastSeen.size > 50_000) lastSeen.clear()
  }
  next()
}

/**
 * level: 'public' | 'user' (signed in) | 'member' (finished onboarding) | 'contributor' (member who is not restricted)
 * permission: staff permission. Also requires a session created by the admin portal.
 */
export const authorize = (level, permission) => (req, _res, next) => {
  if (level === 'public' && !permission) return next()
  if (!req.user) throw new ApiError(401, 'AUTH_REQUIRED', 'Please sign in to continue.')
  if (permission) {
    if (req.user.client !== 'admin' || !can(req.user, permission)) throw forbidden()
    return next()
  }
  if (level !== 'user' && !req.user.onboarded_at) throw forbidden('Finish setting up your profile first.', 'ONBOARDING_REQUIRED')
  if (level === 'contributor' && req.user.status !== 'active') throw forbidden('Your account is restricted, so you cannot do this right now.', 'ACCOUNT_RESTRICTED')
  next()
}
