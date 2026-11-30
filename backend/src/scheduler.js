import { db, transaction } from './db/index.js'
import { cleanMedia } from './lib/media.js'
import { deliverPushes, notify } from './lib/notify.js'
import { expirePoints } from './lib/points.js'
import { log, todayIST } from './lib/util.js'

const DAY = 86_400_000

async function fanOfTheDay() {
  const now = new Date()
  // A lapsed hold frees the slot, so its live_slot key goes too.
  await db.updateMany('fan_of_day_bookings', { status: 'held', hold_expires_at: { $lte: now } },
    { $set: { status: 'lapsed', status_reason: 'Payment window ended' }, $unset: { live_slot: '' } })
  const ended = await db.distinct('fan_of_day_slots', 'id', { ends_at: { $lte: now } })
  if (ended.length) await db.updateMany('fan_of_day_bookings', { status: 'confirmed', slot_id: { $in: ended } }, { $set: { status: 'completed' } })
  const liveSlots = await db.find('fan_of_day_slots', { starts_at: { $lte: now }, ends_at: { $gt: now } }, { projection: { id: 1 } })
  for (const slot of liveSlots) {
    await transaction(async (tx) => {
      const b = await tx.change('fan_of_day_bookings', { slot_id: slot.id, status: 'confirmed', start_notified: false }, { $set: { start_notified: true } })
      if (b) await notify(tx, b.user_id, 'fotd_live', {}, `fotd:${b.id}:live:${b.slot_id}`)
    })
  }
}

async function subscriptions() {
  const now = new Date()
  const soon = await db.find('subscriptions', { status: 'active', starts_at: { $lte: now }, expires_at: { $gte: now, $lte: new Date(now.getTime() + 3 * DAY) } })
  for (const s of soon) {
    const later = await db.exists('subscriptions', { user_id: s.user_id, status: 'active', expires_at: { $gt: s.expires_at } })
    if (later || await db.exists('notifications', { user_id: s.user_id, event_key: `subscription:${s.id}:expiring` })) continue
    const plan = await db.one('subscription_plans', { id: s.plan_id })
    const date = new Date(s.expires_at.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10)
    await notify(db, s.user_id, 'subscription_expiring', { plan: plan?.name, date }, `subscription:${s.id}:expiring`)
  }
  const ending = await db.find('subscriptions', { status: 'active', expires_at: { $lte: now } })
  for (const s of ending) {
    await transaction(async (tx) => {
      const ended = await tx.change('subscriptions', { id: s.id, status: 'active' }, { $set: { status: 'expired' } })
      if (!ended) return
      const renewed = await tx.exists('subscriptions', { user_id: s.user_id, status: 'active', expires_at: { $gt: new Date() } })
      const plan = await tx.one('subscription_plans', { id: s.plan_id })
      if (!renewed) await notify(tx, s.user_id, 'subscription_expired', { plan: plan?.name }, `subscription:${s.id}:expired`)
    })
  }
}

async function jobs() {
  const due = await db.find('jobs', { status: 'approved', deadline: { $lt: todayIST() } })
  for (const j of due) {
    await transaction(async (tx) => {
      if (!await tx.change('jobs', { id: j.id, status: 'approved' }, { $set: { status: 'expired' } })) return
      await notify(tx, j.submitted_by, 'job_closed', { job: j.title, jobId: j.id }, `job:${j.id}:expired`)
    })
  }
}

async function housekeeping() {
  const now = new Date()
  await db.updateMany('users', { status: 'restricted', restricted_until: { $lte: now } }, { $set: { status: 'active', status_reason: null, restricted_until: null } })
  await db.removeMany('otp_challenges', { created_at: { $lt: new Date(now - 2 * DAY) } })
  await db.removeMany('user_sessions', { $or: [{ expires_at: { $lt: new Date(now - 30 * DAY) } }, { revoked_at: { $lt: new Date(now - 30 * DAY) } }] })
}

export const tasks = { fanOfTheDay, subscriptions, jobs, expirePoints, cleanMedia, housekeeping, deliverPushes }

/** Every task is safe to repeat or run on two servers at once. Access never depends on this having run. */
export async function runTasks() {
  for (const [name, task] of Object.entries(tasks)) {
    try { await task() } catch (e) { log('error', 'scheduled task failed', { task: name, error: e.message }) }
  }
}

export function startScheduler() {
  let timer, stopped = false, current = Promise.resolve()
  const loop = () => {
    current = runTasks().finally(() => { if (!stopped) timer = setTimeout(loop, 30_000) })
  }
  loop()
  return () => { stopped = true; clearTimeout(timer); return current }
}
