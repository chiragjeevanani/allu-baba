import { db, lockUser, transaction } from '../db/index.js'
import { badRequest, setting, startOfTodayIST } from './util.js'
import { notify } from './notify.js'

/** The ledger's totals for one user: balance, plus earned points past expiry (due) and everything spent (used). */
async function totals(userId, tx = db) {
  const [t] = await tx.aggregate('points_ledger', [
    { $match: { user_id: userId } },
    {
      $group: {
        _id: null,
        balance: { $sum: '$delta' },
        due: { $sum: { $cond: [{ $and: [{ $gt: ['$delta', 0] }, { $ne: ['$expires_at', null] }, { $lte: ['$expires_at', '$$NOW'] }] }, '$delta', 0] } },
        used: { $sum: { $cond: [{ $lt: ['$delta', 0] }, { $multiply: ['$delta', -1] }, 0] } },
      },
    },
  ])
  return { balance: t?.balance ?? 0, due: t?.due ?? 0, used: t?.used ?? 0 }
}

export const balanceOf = async (userId, tx = db) => (await totals(userId, tx)).balance

/**
 * Adds one ledger entry. Returns null when the reference was already used, so retries never pay twice.
 * The user is locked first, so two requests cannot spend the same points.
 */
export async function addEntry(tx, { userId, type, delta, reference, reason, ruleKey, actorId, reversesId, expiresAt, allowNegative }) {
  await lockUser(tx, userId)
  if (delta < 0 && !allowNegative && (await balanceOf(userId, tx)) + delta < 0) {
    throw badRequest('There are not enough points for this.', 'INSUFFICIENT_POINTS')
  }
  const row = await tx.insertIfNew('points_ledger', { user_id: userId, reference }, {
    entry_type: type, delta, rule_key: ruleKey ?? null, reason, reverses_id: reversesId ?? null, actor_id: actorId ?? null, expires_at: expiresAt ?? null,
  })
  if (row) await notify(tx, userId, 'points', { delta: delta > 0 ? `+${delta}` : delta, reason }, `points:${row.id}`)
  return row
}

/** Awards a configured rule if it is active, the account is in good standing and the daily limit allows it. */
export async function award(tx, userId, ruleKey, subject) {
  const rule = await tx.one('points_rules', { key: ruleKey, is_active: true, points: { $gt: 0 } })
  if (!rule) return null
  if ((await lockUser(tx, userId))?.status !== 'active') return null
  const used = await tx.count('points_ledger', { user_id: userId, rule_key: ruleKey, entry_type: 'earned', created_at: { $gte: startOfTodayIST() } })
  if (used >= rule.daily_limit) return null
  return addEntry(tx, {
    userId, type: 'earned', delta: rule.points, ruleKey, reference: `${ruleKey}:${subject}`, reason: rule.description,
    expiresAt: rule.expiry_days ? new Date(Date.now() + rule.expiry_days * 86_400_000) : null,
  })
}

/** Settles a referral when the invited user completes the configured qualifying event. */
export async function qualifyReferral(tx, inviteeId, event) {
  if ((await setting('referral_qualifying_event', tx)) !== event) return
  // Setting qualified_at claims the referral, so it is only settled once.
  const referral = await tx.change('referrals', { invitee_id: inviteeId, qualified_at: null }, { $set: { qualified_at: new Date() } })
  if (!referral || !['pending', 'review'].includes(referral.status)) return
  // Flagged referrals stay in review until an admin decides.
  if (referral.status === 'pending') await rewardReferral(tx, referral)
}

export async function rewardReferral(tx, referral) {
  await tx.update('referrals', { id: referral.id }, { $set: { status: 'rewarded' } })
  await award(tx, referral.inviter_id, 'referral_rewarded', referral.id)
  await notify(tx, referral.inviter_id, 'referral', { status: 'rewarded' }, `referral:${referral.id}:rewarded`)
}

/**
 * Expires points. Spending uses the oldest points first, so the expired amount is whatever is left
 * of the points past their expiry date after all earlier debits.
 */
export async function expirePoints() {
  const candidates = await db.distinct('points_ledger', 'user_id', { delta: { $gt: 0 }, expires_at: { $lte: new Date() } })
  for (const userId of candidates) {
    await transaction(async (tx) => {
      await lockUser(tx, userId)
      const t = await totals(userId, tx)
      const amount = Math.min(t.due - t.used, t.balance)
      if (amount > 0) {
        await addEntry(tx, { userId, type: 'expired', delta: -amount, reference: `expiry:${t.due}:${t.used}`, reason: 'Points expired' })
      }
    })
  }
}
