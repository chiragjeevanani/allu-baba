import crypto from 'node:crypto'
import { z } from 'zod'
import { config } from '../config.js'
import { db } from '../db/index.js'

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message)
    Object.assign(this, { status, code, details })
  }
}
export const badRequest = (message, code = 'BAD_REQUEST', details) => new ApiError(400, code, message, details)
export const forbidden = (message = 'You do not have permission to do this.', code = 'FORBIDDEN') => new ApiError(403, code, message)
export const notFound = (what = 'Item') => new ApiError(404, 'NOT_FOUND', `${what} not found.`)
export const conflict = (message, code = 'CONFLICT') => new ApiError(409, code, message)

// ── Crypto ──
export const hmac = (value, secret = config.HASH_SECRET) => crypto.createHmac('sha256', secret).update(value).digest('hex')
export const randomToken = () => crypto.randomBytes(32).toString('base64url')
export const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b))
  return x.length === y.length && crypto.timingSafeEqual(x, y)
}
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const randomCode = (length = 8) => Array.from({ length }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('')

// ── Validation building blocks ──
export const id = z.uuid()
export const idParams = z.object({ id })
export const text = (max, min = 1) => z.string().trim().min(min).max(max)
export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).max(500).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
})
export const reasonBody = z.object({ reason: text(500, 3) })
export const httpsUrl = z.string().trim().max(1000).refine((v) => {
  try { const u = new URL(v); return u.protocol === 'https:' && !u.username && !u.password } catch { return false }
}, 'Enter a full https:// link')
export const domain = z.string().trim().toLowerCase().regex(/^([a-z0-9-]+\.)+[a-z]{2,}$/, 'Enter a domain such as example.com')

/** True when the URL is https and its host is one of the domains or a subdomain of one. */
export function urlAllowed(url, domains) {
  try {
    const u = new URL(url)
    const host = u.hostname.toLowerCase()
    return u.protocol === 'https:' && !u.username && !u.password && (!u.port || u.port === '443') &&
      domains.some((d) => host === d.toLowerCase() || host.endsWith(`.${d.toLowerCase()}`))
  } catch {
    return false
  }
}
export function assertAllowedUrl(url, domains, label) {
  if (!urlAllowed(url, domains)) throw badRequest(`${label} must be an https link on: ${domains.join(', ')}.`, 'UNAUTHORIZED_DESTINATION')
}

const pageOf = (rows, { page, limit }) => ({ items: rows.slice(0, limit), page, limit, hasMore: rows.length > limit })

/**
 * Lists one page of a collection, reading one extra document to work out hasMore.
 * map(items) can add related data to just this page, such as counts or names.
 */
export async function paginate(name, filter, { page, limit }, { sort = { created_at: -1, id: 1 }, projection, map, tx = db } = {}) {
  const rows = await tx.find(name, filter, { sort, projection, skip: (page - 1) * limit, limit: Number(limit) + 1 })
  const result = pageOf(rows, { page, limit })
  if (map) result.items = await map(result.items)
  return result
}

/** Like paginate, for an aggregation pipeline. Appends its own $skip and $limit. */
export async function paginatePipeline(name, pipeline, { page, limit }, { map, tx = db } = {}) {
  const rows = await tx.aggregate(name, [...pipeline, { $skip: (page - 1) * limit }, { $limit: Number(limit) + 1 }])
  const result = pageOf(rows, { page, limit })
  if (map) result.items = await map(result.items)
  return result
}

/** Builds a filter from conditions, leaving out any whose value is undefined, null or ''. Use value() to mark the value. */
export function where(conditions) {
  return Object.fromEntries(Object.entries(conditions).filter(([, v]) => v !== undefined && v !== null && v !== ''))
}
/** A case-insensitive "contains" match for search boxes, or undefined when there is nothing to search for. */
export const like = (q) => (q ? { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } : undefined)

/** Today's date in India, as YYYY-MM-DD. Dates without a time are stored this way. */
export const todayIST = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)
/** The start of today in India, as a moment in time. */
export const startOfTodayIST = () => new Date(`${todayIST()}T00:00:00+05:30`)

/** Puts related documents next to each item: byId('users', ids) returns a Map from id to document. */
export async function byId(name, ids, tx = db, projection) {
  const unique = [...new Set(ids.filter(Boolean))]
  if (!unique.length) return new Map()
  return new Map((await tx.find(name, { id: { $in: unique } }, { projection })).map((d) => [d.id, d]))
}

export async function setting(key, tx = db) {
  return (await tx.one('app_settings', { key }))?.value
}

export async function audit(tx, req, action, targetType, targetId, reason = '', meta = {}) {
  await tx.insert('audit_logs', {
    actor_id: req?.user?.id ?? null, action, target_type: targetType, target_id: targetId == null ? null : String(targetId), reason, meta,
  })
}

/** Structured logs. Callers must never pass OTPs, tokens, phone numbers or payment secrets. */
export const log = (level, msg, extra = {}) => {
  if (config.isTest && level !== 'error') return
  console[level === 'error' ? 'error' : 'log'](JSON.stringify({ level, time: new Date().toISOString(), msg, ...extra }))
}

/** Calls an external provider with a hard timeout. Never includes the request body in errors. */
export async function callProvider(name, url, options = {}) {
  let response
  try {
    response = await fetch(url, { ...options, signal: AbortSignal.timeout(10_000) })
  } catch (e) {
    throw new ApiError(502, 'PROVIDER_UNAVAILABLE', `${name} is not responding. Please try again.`, { cause: e.name })
  }
  const body = await response.json().catch(() => ({}))
  if (!response.ok) {
    log('warn', 'provider rejected request', { provider: name, status: response.status })
    const error = new ApiError(502, 'PROVIDER_ERROR', `${name} could not complete the request.`)
    Object.assign(error, { providerStatus: response.status, providerBody: body })
    throw error
  }
  return body
}
