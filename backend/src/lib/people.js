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
  const profileOf = new Map(profiles.map((p) => [p.user_id, p]))
  const followOf = new Map(follows.map((f) => [f.followee_id, f.status]))
  return userIds.map((id) => profileOf.get(id)).filter(Boolean).map((p) => card(p, followOf.get(p.user_id)))
}

export const card = (p, followStatus = null) => ({
  id: p.user_id, username: p.username, display_name: p.display_name, avatar_url: publicMediaUrl(p.avatar_media_id), bio: p.bio,
  is_private: p.is_private, city: p.show_city ? p.city : '', follow_status: followStatus ?? null,
})

/** Follower and following counts. */
export async function followCounts(userId, tx = db) {
  const [followers, following] = await Promise.all([
    tx.count('follows', { followee_id: userId, status: 'accepted' }),
    tx.count('follows', { follower_id: userId, status: 'accepted' }),
  ])
  return { followers, following }
}
