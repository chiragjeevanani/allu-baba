import { db } from '../db/index.js'
import { publicMediaUrl } from './media.js'

// Shared ways to look up members, so every list shows people and respects blocks in the same way.

/** People the viewer has blocked or who have blocked the viewer. Both directions hide each other. */
export async function blockedIds(viewerId, tx = db) {
  if (!viewerId) return []
  const rows = await tx.find('blocks', { $or: [{ blocker_id: viewerId }, { blocked_id: viewerId }] })
  return [...new Set(rows.map((b) => (b.blocker_id === viewerId ? b.blocked_id : b.blocker_id)))]
}

/** Accounts that can be seen at all: active or restricted, and finished signing up. */
export const VISIBLE_ACCOUNT = { status: { $in: ['active', 'restricted'] }, onboarded_at: { $ne: null } }

/**
 * Member cards for the given ids, in the same order. Each has id, username, display_name, avatar_url, bio,
 * is_private, city (empty when hidden) and the viewer's follow_status.
 */
export async function cards(userIds, viewerId, tx = db) {
  const ids = [...new Set(userIds.filter(Boolean))]
  if (!ids.length) return []
  const [profiles, follows] = await Promise.all([
    tx.find('user_profiles', { user_id: { $in: ids } }),
    viewerId ? tx.find('follows', { follower_id: viewerId, followee_id: { $in: ids } }) : [],
  ])
  const badges = await badgesOf(profiles, tx)
  const profileOf = new Map(profiles.map((p) => [p.user_id, p]))
  const followOf = new Map(follows.map((f) => [f.followee_id, f.status]))
  return userIds.map((id) => profileOf.get(id)).filter(Boolean).map((p) => card(p, followOf.get(p.user_id), badges(p)))
}

export const card = (p, followStatus = null, badges = {}) => ({
  id: p.user_id, username: p.username, display_name: p.display_name, avatar_url: publicMediaUrl(p.avatar_media_id), bio: p.bio,
  is_private: p.is_private, city: p.show_city ? p.city : '', follow_status: followStatus ?? null,
  designation: badges.designation ?? null, verified: Boolean(badges.verified),
})

const shapeDesignation = (d) => ({ id: d.id, name: d.name, name_te: d.name_te ?? '', name_hi: d.name_hi ?? '' })

/** A designation by id, as { id, name, name_te, name_hi }, or null. */
export async function designationOf(designationId, tx = db) {
  const row = designationId && await tx.one('designations', { id: designationId })
  return row ? shapeDesignation(row) : null
}

/**
 * For the given profiles, returns profile => { designation, verified }. Verified fans have an active plan
 * that includes the verified fan tag.
 */
export async function badgesOf(profiles, tx = db) {
  const userIds = profiles.map((p) => p.user_id)
  const now = new Date()
  const [designations, subscriptions] = await Promise.all([
    tx.find('designations', { id: { $in: [...new Set(profiles.map((p) => p.designation_id).filter(Boolean))] } }),
    tx.find('subscriptions', { user_id: { $in: userIds }, status: 'active', starts_at: { $lte: now }, expires_at: { $gt: now } }),
  ])
  const badgePlans = new Set(await tx.distinct('subscription_plans', 'id', { id: { $in: subscriptions.map((x) => x.plan_id) }, verified_badge: true }))
  const verified = new Set(subscriptions.filter((x) => badgePlans.has(x.plan_id)).map((x) => x.user_id))
  const designationOfId = new Map(designations.map((d) => [d.id, shapeDesignation(d)]))
  return (p) => ({ designation: designationOfId.get(p.designation_id) ?? null, verified: verified.has(p.user_id) })
}

/** Follower and following counts. */
export async function followCounts(userId, tx = db) {
  const [followers, following] = await Promise.all([
    tx.count('follows', { followee_id: userId, status: 'accepted' }),
    tx.count('follows', { follower_id: userId, status: 'accepted' }),
  ])
  return { followers, following }
}
