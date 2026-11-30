import { db, transaction } from './db/index.js'
import { cleanMedia } from './lib/media.js'
import { deliverPushes, notify } from './lib/notify.js'
import { expirePoints } from './lib/points.js'
import { log } from './lib/util.js'
import { TODAY } from './modules/publishing.js'

async function fanOfTheDay() {
  await db.query("UPDATE fan_of_day_bookings SET status = 'lapsed', status_reason = 'Payment window ended' WHERE status = 'held' AND hold_expires_at <= now()")
  await db.query("UPDATE fan_of_day_bookings b SET status = 'completed' FROM fan_of_day_slots s WHERE s.id = b.slot_id AND b.status = 'confirmed' AND s.ends_at <= now()")
  await transaction(async (tx) => {
    const live = await tx.many(
      `UPDATE fan_of_day_bookings b SET start_notified = true FROM fan_of_day_slots s
       WHERE s.id = b.slot_id AND b.status = 'confirmed' AND NOT b.start_notified AND s.starts_at <= now() AND s.ends_at > now() RETURNING b.id, b.user_id, b.slot_id`)
    for (const b of live) await notify(tx, b.user_id, 'fotd_live', {}, `fotd:${b.id}:live:${b.slot_id}`)
  })
}

async function subscriptions() {
  const soon = await db.many(
    `SELECT s.id, s.user_id, p.name, to_char(s.expires_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS date FROM subscriptions s JOIN subscription_plans p ON p.id = s.plan_id
     WHERE s.status = 'active' AND s.starts_at <= now() AND s.expires_at BETWEEN now() AND now() + interval '3 days'
       AND NOT EXISTS (SELECT 1 FROM subscriptions x WHERE x.user_id = s.user_id AND x.status = 'active' AND x.expires_at > s.expires_at)
       AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = s.user_id AND n.event_key = 'subscription:' || s.id || ':expiring')`)
  for (const s of soon) await notify(db, s.user_id, 'subscription_expiring', { plan: s.name, date: s.date }, `subscription:${s.id}:expiring`)
  await transaction(async (tx) => {
    const ended = await tx.many(
      "UPDATE subscriptions s SET status = 'expired' FROM subscription_plans p WHERE p.id = s.plan_id AND s.status = 'active' AND s.expires_at <= now() RETURNING s.id, s.user_id, p.name")
    for (const s of ended) {
      const renewed = await tx.one("SELECT 1 FROM subscriptions WHERE user_id = $1 AND status = 'active' AND expires_at > now()", [s.user_id])
      if (!renewed) await notify(tx, s.user_id, 'subscription_expired', { plan: s.name }, `subscription:${s.id}:expired`)
    }
  })
}

const jobs = () => transaction(async (tx) => {
  const ended = await tx.many(`UPDATE jobs SET status = 'expired' WHERE status = 'approved' AND deadline < ${TODAY} RETURNING id, title, submitted_by`)
  for (const j of ended) await notify(tx, j.submitted_by, 'job_closed', { job: j.title, jobId: j.id }, `job:${j.id}:expired`)
})

async function housekeeping() {
  await db.query("UPDATE users SET status = 'active', status_reason = NULL, restricted_until = NULL WHERE status = 'restricted' AND restricted_until <= now()")
  await db.query("DELETE FROM otp_challenges WHERE created_at < now() - interval '2 days'")
  await db.query("DELETE FROM user_sessions WHERE expires_at < now() - interval '30 days' OR revoked_at < now() - interval '30 days'")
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
