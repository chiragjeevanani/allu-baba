import { db, lockUser, transaction } from '../db/index.js'
import { badRequest, setting } from './util.js'
import { notify } from './notify.js'

export const balanceOf = async (userId, tx = db) =>
  (await tx.one('SELECT COALESCE(sum(delta), 0) AS balance FROM points_ledger WHERE user_id = $1', [userId])).balance

/**
 * Adds one ledger entry. Returns null when the reference was already used, so retries never pay twice.
 * The user row is locked first, so two requests cannot spend the same points.
 */
export async function addEntry(tx, { userId, type, delta, reference, reason, ruleKey, actorId, reversesId, expiresAt, allowNegative }) {
  await lockUser(tx, userId)
  if (delta < 0 && !allowNegative && (await balanceOf(userId, tx)) + delta < 0) {
    throw badRequest('There are not enough points for this.', 'INSUFFICIENT_POINTS')
  }
  const row = await tx.one(
    `INSERT INTO points_ledger (user_id, entry_type, delta, rule_key, reference, reason, reverses_id, actor_id, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (user_id, reference) DO NOTHING RETURNING *`,
    [userId, type, delta, ruleKey, reference, reason, reversesId, actorId, expiresAt])
  if (row) await notify(tx, userId, 'points', { delta: delta > 0 ? `+${delta}` : delta, reason }, `points:${row.id}`)
  return row
}

/** Awards a configured rule if it is active, the account is in good standing and the daily limit allows it. */
export async function award(tx, userId, ruleKey, subject) {
  const rule = await tx.one('SELECT * FROM points_rules WHERE key = $1 AND is_active AND points > 0', [ruleKey])
  if (!rule) return null
  if ((await lockUser(tx, userId))?.status !== 'active') return null
  const { used } = await tx.one(
    `SELECT count(*) AS used FROM points_ledger WHERE user_id = $1 AND rule_key = $2 AND entry_type = 'earned'
       AND created_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'`, [userId, ruleKey])
  if (used >= rule.daily_limit) return null
  return addEntry(tx, {
    userId, type: 'earned', delta: rule.points, ruleKey, reference: `${ruleKey}:${subject}`, reason: rule.description,
    expiresAt: rule.expiry_days ? new Date(Date.now() + rule.expiry_days * 86_400_000) : null,
  })
}

/** Settles a referral when the invited user completes the configured qualifying event. */
export async function qualifyReferral(tx, inviteeId, event) {
  if ((await setting('referral_qualifying_event', tx)) !== event) return
  const referral = await tx.one('SELECT * FROM referrals WHERE invitee_id = $1 AND qualified_at IS NULL FOR UPDATE', [inviteeId])
  if (!referral || !['pending', 'review'].includes(referral.status)) return
  await tx.query('UPDATE referrals SET qualified_at = now() WHERE id = $1', [referral.id])
  // Flagged referrals stay in review until an admin decides.
  if (referral.status === 'pending') await rewardReferral(tx, referral)
}

export async function rewardReferral(tx, referral) {
  await tx.query("UPDATE referrals SET status = 'rewarded' WHERE id = $1", [referral.id])
  await award(tx, referral.inviter_id, 'referral_rewarded', referral.id)
  await notify(tx, referral.inviter_id, 'referral', { status: 'rewarded' }, `referral:${referral.id}:rewarded`)
}

/**
 * Expires points. Spending uses the oldest points first, so the expired amount is whatever is left
 * of the points past their expiry date after all earlier debits.
 */
export async function expirePoints() {
  const users = await db.many(
    `SELECT user_id FROM points_ledger GROUP BY user_id
     HAVING COALESCE(sum(delta) FILTER (WHERE delta > 0 AND expires_at <= now()), 0) > COALESCE(-sum(delta) FILTER (WHERE delta < 0), 0)`)
  for (const { user_id: userId } of users) {
    await transaction(async (tx) => {
      await lockUser(tx, userId)
      const t = await tx.one(
        `SELECT COALESCE(sum(delta) FILTER (WHERE delta > 0 AND expires_at <= now()), 0) AS due,
                COALESCE(-sum(delta) FILTER (WHERE delta < 0), 0) AS used, sum(delta) AS balance
         FROM points_ledger WHERE user_id = $1`, [userId])
      const amount = Math.min(t.due - t.used, t.balance)
      if (amount > 0) {
        await addEntry(tx, { userId, type: 'expired', delta: -amount, reference: `expiry:${t.due}:${t.used}`, reason: 'Points expired' })
      }
    })
  }
}
