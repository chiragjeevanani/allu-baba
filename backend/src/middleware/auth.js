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
export async function authenticate(req, _res, next) {
  const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]
  if (!token) return next()
  let claims
  try {
    claims = jwt.verify(token, config.JWT_SECRET, { issuer: 'allu-baba', algorithms: ['HS256'] })
  } catch {
    throw new ApiError(401, 'TOKEN_INVALID', 'Your session has expired. Please sign in again.')
  }
  const user = await db.one(
    `SELECT u.id, u.status, u.restricted_until, u.onboarded_at, u.created_at, s.id AS session_id, s.client, p.preferred_language AS language,
       COALESCE((SELECT jsonb_agg(jsonb_build_object('role', r.role, 'scopes', r.scopes)) FROM user_roles r WHERE r.user_id = u.id), '[]') AS roles
     FROM user_sessions s JOIN users u ON u.id = s.user_id JOIN user_profiles p ON p.user_id = u.id
     WHERE s.id = $1 AND u.id = $2 AND s.revoked_at IS NULL AND s.expires_at > now()`, [claims.sid, claims.sub])
  if (!user || user.status === 'deleted') throw new ApiError(401, 'SESSION_ENDED', 'Your session has ended. Please sign in again.')
  if (user.status === 'suspended') throw forbidden('This account is suspended.', 'ACCOUNT_SUSPENDED')
  if (user.status === 'restricted' && user.restricted_until && user.restricted_until <= new Date()) user.status = 'active'
  user.permissions = permissionsFor(user.roles)
  req.user = user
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
