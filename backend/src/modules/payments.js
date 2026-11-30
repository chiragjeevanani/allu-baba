import express from 'express'
import { z } from 'zod'
import { config } from '../config.js'
import { db, lockUser, transaction } from '../db/index.js'
import { publicMediaUrl } from '../lib/media.js'
import { notify } from '../lib/notify.js'
import { api } from '../lib/route.js'
import { ApiError, audit, badRequest, conflict, forbidden, idParams, log, notFound, pageQuery, paginate, reasonBody, setting, text } from '../lib/util.js'
import { gateway, mockPayments, paymentsAvailable } from '../providers/payment.js'

const r = api('payments')
export default r.router
const idempotencyKey = z.string().trim().min(8).max(100)

// ── Creating an order ──
/**
 * prepare(tx) validates the purchase, reserves what is being bought and returns { amount, description, expiresAt, link }.
 * link(tx, paymentId) ties the reservation to the payment in the same transaction.
 * Sending the same key again returns the first payment instead of creating another.
 */
async function startPayment(user, key, purpose, prepare) {
  const provider = gateway()
  const started = await transaction(async (tx) => {
    await lockUser(tx, user.id)
    const existing = await tx.one('SELECT * FROM payments WHERE user_id = $1 AND idempotency_key = $2', [user.id, key])
    if (existing) {
      if (existing.purpose !== purpose) throw conflict('This idempotency key was used for a different payment.')
      return { payment: existing, existing: true }
    }
    const order = await prepare(tx)
    const payment = await tx.one(
      'INSERT INTO payments (user_id, purpose, amount, provider, idempotency_key) VALUES ($1,$2,$3,$4,$5) RETURNING *',
      [user.id, purpose, order.amount, provider.name, key])
    await order.link(tx, payment.id)
    return { payment, order }
  })
  if (started.existing) return publicPayment(started.payment)
  // The gateway is called outside the transaction, so a slow gateway never holds database locks.
  try {
    const { amount, currency, id } = started.payment
    const remote = await provider.createOrder({ id, amount, currency, description: started.order.description, expiresAt: started.order.expiresAt })
    return publicPayment(await db.one("UPDATE payments SET status = 'pending', provider_order_id = $2, checkout_url = $3 WHERE id = $1 RETURNING *", [id, remote.orderId, remote.checkoutUrl]))
  } catch (e) {
    await transaction(async (tx) => {
      await tx.query("UPDATE payments SET status = 'failed' WHERE id = $1 AND status = 'created'", [started.payment.id])
      await tx.query("UPDATE fan_of_day_bookings SET status = 'lapsed', status_reason = 'Payment could not be started' WHERE payment_id = $1 AND status = 'held'", [started.payment.id])
    })
    throw e
  }
}
const publicPayment = (p) => ({ payment_id: p.id, status: p.status, amount: p.amount, currency: p.currency, checkout_url: p.status === 'pending' ? p.checkout_url : null })

// ── Applying gateway events ──
const flag = (tx, paymentId, message) => tx.query('UPDATE payments SET exception = $2 WHERE id = $1', [paymentId, message])

async function activateSubscription(tx, payment) {
  const sub = await tx.one(
    "SELECT s.*, p.name FROM subscriptions s JOIN subscription_plans p ON p.id = s.plan_id WHERE s.payment_id = $1 AND s.status = 'pending' FOR UPDATE OF s", [payment.id])
  if (!sub) return 'The purchased subscription is not pending.'
  const latest = await tx.one("SELECT plan_id, expires_at FROM subscriptions WHERE user_id = $1 AND status = 'active' AND expires_at > now() ORDER BY expires_at DESC LIMIT 1", [payment.user_id])
  if (latest && latest.plan_id !== sub.plan_id) return 'The member already has a different active plan. Refund or fix this manually.'
  // A renewal starts when the current period ends, so no paid days are lost.
  await tx.query(
    `UPDATE subscriptions SET status = 'active', starts_at = COALESCE($2::timestamptz, now()),
       expires_at = COALESCE($2::timestamptz, now()) + make_interval(days => validity_days) WHERE id = $1`, [sub.id, latest?.expires_at ?? null])
  await notify(tx, payment.user_id, 'subscription_active', { plan: sub.name }, `subscription:${sub.id}:active`)
}

async function activateBooking(tx, payment) {
  const ref = await tx.one('SELECT id FROM fan_of_day_bookings WHERE payment_id = $1', [payment.id])
  const booking = ref && await lockBooking(tx, ref.id)
  if (!booking || !['held', 'lapsed'].includes(booking.status)) return 'The booking can no longer be confirmed. Refund or rebook it.'
  if (booking.ends_at <= new Date()) return 'Payment arrived after the slot ended. Refund or rebook it.'
  // A late payment may still take the slot, but only if nobody else has it. Stale holds are cleared first.
  await tx.query("UPDATE fan_of_day_bookings SET status = 'lapsed' WHERE slot_id = $1 AND status = 'held' AND hold_expires_at <= now() AND id <> $2", [booking.slot_id, booking.id])
  const taken = await tx.one("SELECT 1 FROM fan_of_day_bookings WHERE slot_id = $1 AND id <> $2 AND status IN ('held','confirmed','completed')", [booking.slot_id, booking.id])
  if (taken) return 'Payment arrived after the hold ended and another member has the slot. Refund or rebook it.'
  await tx.query("UPDATE fan_of_day_bookings SET status = 'confirmed', hold_expires_at = NULL, status_reason = NULL WHERE id = $1", [booking.id])
  await notify(tx, payment.user_id, 'fotd_confirmed', { date: booking.slot_date }, `fotd:${booking.id}:confirmed`)
}

async function completeRefund(tx, payment) {
  await tx.query("UPDATE payments SET status = 'refunded', exception = NULL WHERE id = $1", [payment.id])
  await tx.query("UPDATE refunds SET status = 'processed' WHERE payment_id = $1", [payment.id])
  await tx.query("UPDATE subscriptions SET status = 'refunded' WHERE payment_id = $1 AND status IN ('pending','active')", [payment.id])
  await tx.query("UPDATE fan_of_day_bookings SET status = 'refunded' WHERE payment_id = $1 AND status <> 'completed'", [payment.id])
  await notify(tx, payment.user_id, 'refund', { status: 'processed' }, `refund:${payment.id}:processed`)
}

async function transition(tx, event, payment) {
  if (event.type === 'ignored') return 'ignored'
  if (event.type === 'paid') {
    if (event.amount !== payment.amount || event.currency !== payment.currency) {
      await flag(tx, payment.id, `The gateway reported ${event.amount} ${event.currency}, but ${payment.amount} ${payment.currency} was expected. Nothing was activated.`)
      return 'amount_mismatch'
    }
    if (!event.providerPaymentId) {
      await flag(tx, payment.id, 'The gateway reported a payment without a payment ID. Nothing was activated.')
      return 'missing_payment_id'
    }
    if (payment.provider_payment_id && payment.provider_payment_id !== event.providerPaymentId) {
      await flag(tx, payment.id, 'A second payment was made for the same order. Check the gateway and refund the extra payment.')
      return 'second_payment'
    }
    // Pending, failed and cancelled orders can still be paid late. Anything else has been handled already.
    if (!['created', 'pending', 'failed', 'cancelled'].includes(payment.status)) return 'already_processed'
    await tx.query("UPDATE payments SET status = 'paid', provider_payment_id = $2, paid_at = now() WHERE id = $1", [payment.id, event.providerPaymentId])
    const problem = await (payment.purpose === 'subscription' ? activateSubscription : activateBooking)(tx, payment)
    if (problem) {
      await flag(tx, payment.id, problem)
      await notify(tx, payment.user_id, 'payment_review', {}, `payment:${payment.id}:review`)
      return 'paid_needs_review'
    }
    return 'activated'
  }
  if (event.type === 'failed' || event.type === 'cancelled') {
    if (!['created', 'pending'].includes(payment.status)) return 'no_change'
    await tx.query('UPDATE payments SET status = $2 WHERE id = $1', [payment.id, event.type])
    await tx.query("UPDATE fan_of_day_bookings SET status = 'lapsed', status_reason = 'Payment not completed' WHERE payment_id = $1 AND status = 'held'", [payment.id])
    await notify(tx, payment.user_id, 'payment_failed', {}, `payment:${payment.id}:${event.type}`)
    return event.type
  }
  if (event.type === 'refunded') {
    if (payment.status === 'refunded') return 'already_processed'
    if (!['paid', 'disputed'].includes(payment.status)) {
      await flag(tx, payment.id, `The gateway reported a refund while this payment was ${payment.status}.`)
      return 'unexpected_refund'
    }
    if (event.amount !== payment.amount) {
      await flag(tx, payment.id, `The gateway reported a partial refund of ${event.amount}. Only full refunds are handled automatically.`)
      return 'partial_refund'
    }
    // Also covers refunds made directly in the gateway's own dashboard.
    await tx.query(
      `INSERT INTO refunds (payment_id, amount, reason, status, provider_refund_id) VALUES ($1,$2,'Refunded at the payment gateway','processed',$3)
       ON CONFLICT (payment_id) DO UPDATE SET provider_refund_id = COALESCE(refunds.provider_refund_id, EXCLUDED.provider_refund_id)`, [payment.id, payment.amount, event.refundId])
    await completeRefund(tx, payment)
    return 'refunded'
  }
  if (event.type === 'refund_failed') {
    await tx.query("UPDATE refunds SET status = 'failed' WHERE payment_id = $1 AND status = 'processing'", [payment.id])
    await flag(tx, payment.id, 'The gateway could not complete the refund.')
    return 'refund_failed'
  }
  await tx.query("UPDATE payments SET status = 'disputed', exception = 'The customer disputed this payment.' WHERE id = $1 AND status = 'paid'", [payment.id])
  return 'disputed'
}

/** The only way a payment changes state. The event record and its effects commit together, once. */
export async function applyEvent(providerName, event) {
  return transaction(async (tx) => {
    const found = await tx.one('SELECT id, user_id FROM payments WHERE provider = $1 AND (provider_order_id = $2 OR provider_payment_id = $3) LIMIT 1',
      [providerName, event.orderId ?? null, event.providerPaymentId ?? null])
    const record = await tx.one(
      "INSERT INTO payment_events (provider, event_id, type, payment_id, provider_order_id, result) VALUES ($1,$2,$3,$4,$5,'') ON CONFLICT DO NOTHING RETURNING id",
      [providerName, event.eventId, event.type, found?.id ?? null, event.orderId ?? null])
    if (!record) return 'duplicate'
    let result = event.type === 'ignored' ? 'ignored' : 'unmatched'
    if (found) {
      await lockUser(tx, found.user_id) // same lock order as checkout: user first, then payment
      result = await transition(tx, event, await tx.one('SELECT * FROM payments WHERE id = $1 FOR UPDATE', [found.id]))
      await audit(tx, null, 'payment.event', 'payment', found.id, '', { type: event.type, result })
    }
    await tx.query('UPDATE payment_events SET result = $2 WHERE id = $1', [record.id, result])
    return result
  })
}

/** Mounted before the JSON parser, because the signature covers the exact bytes received. */
export const webhookRouter = express.Router()
webhookRouter.post('/payments/webhook', express.raw({ type: () => true, limit: '256kb' }), async (req, res) => {
  if (!Buffer.isBuffer(req.body)) throw badRequest('Invalid webhook signature.', 'INVALID_SIGNATURE')
  const provider = gateway()
  const result = await applyEvent(provider.name, provider.parseWebhook(req.body.toString('utf8'), req.headers))
  if (result === 'unmatched') log('warn', 'payment event matched no order', { provider: provider.name })
  res.json({ ok: true })
})

if (mockPayments) {
  const page = (body) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Test checkout</title>
    <style>body{font:18px system-ui;max-width:420px;margin:15vh auto;padding:0 20px}button{font:inherit;display:block;width:100%;padding:14px;margin:12px 0}</style>${body}`
  const found = (orderId) => db.one("SELECT * FROM payments WHERE provider = 'mock' AND provider_order_id = $1", [orderId])
  webhookRouter.get('/payments/mock-checkout/:orderId', async (req, res) => {
    const payment = await found(req.params.orderId)
    if (!payment) throw notFound('Order')
    res.type('html').send(page(`<h1>Test checkout</h1><p>For testing and demos only. No real money is used.</p><p>Amount: ₹${(payment.amount / 100).toFixed(payment.amount % 100 ? 2 : 0)}</p>
      <form method="post"><button name="outcome" value="paid">Pay</button><button name="outcome" value="failed">Fail the payment</button></form>`))
  })
  webhookRouter.post('/payments/mock-checkout/:orderId', express.urlencoded({ extended: false, limit: '2kb' }), async (req, res) => {
    const payment = await found(req.params.orderId)
    if (!payment) throw notFound('Order')
    const type = req.body?.outcome === 'paid' ? 'paid' : 'failed'
    const raw = JSON.stringify({ eventId: `${payment.id}:${type}`, type, orderId: payment.provider_order_id, providerPaymentId: `mockpay_${payment.id}`, amount: payment.amount, currency: payment.currency })
    await applyEvent('mock', mockPayments.parseWebhook(raw, { 'x-mock-signature': mockPayments.sign(raw) }))
    res.type('html').send(page('<h1>Done</h1><p>Close this page and go back to ALLU BABA.</p>'))
  })
}

r.get('/payments', { summary: 'Your payment history', auth: 'user', query: pageQuery, paginated: true }, ({ user, query }) => paginate(
  `SELECT p.id, p.purpose, p.amount, p.currency, p.status, p.paid_at, p.created_at, p.provider_payment_id AS reference, p.exception IS NOT NULL AS under_review,
     rf.status AS refund_status, COALESCE(pl.name, s.slot_date::text) AS item
   FROM payments p LEFT JOIN refunds rf ON rf.payment_id = p.id
   LEFT JOIN subscriptions sb ON sb.payment_id = p.id LEFT JOIN subscription_plans pl ON pl.id = sb.plan_id
   LEFT JOIN fan_of_day_bookings b ON b.payment_id = p.id LEFT JOIN fan_of_day_slots s ON s.id = b.slot_id
   WHERE p.user_id = $1 ORDER BY p.created_at DESC, p.id`, [user.id], query))

r.get('/payments/:id', { summary: 'Check the confirmed status of one payment. Use this after checkout, not the gateway page.', auth: 'user', params: idParams }, async ({ user, params }) => {
  const row = await db.one('SELECT * FROM payments WHERE id = $1 AND user_id = $2', [params.id, user.id])
  if (!row) throw notFound('Payment')
  return { ...publicPayment(row), purpose: row.purpose, under_review: Boolean(row.exception) }
})

// ── Subscriptions ──
const s = api('subscriptions')
export const subscriptionsRouter = s.router

/** Uses the clock, not the scheduler, so every client sees the plan end at the same moment. */
export const currentSubscription = (userId, tx = db) => tx.one(
  `SELECT s.id, p.key, p.name, p.name_te, p.benefits, p.benefits_te, p.fotd_discount_percent, p.can_post_in_clubs, p.animated_reactions, p.can_hide_club_posts, s.starts_at,
     (SELECT max(x.expires_at) FROM subscriptions x WHERE x.user_id = s.user_id AND x.status = 'active') AS expires_at
   FROM subscriptions s JOIN subscription_plans p ON p.id = s.plan_id
   WHERE s.user_id = $1 AND s.status = 'active' AND s.starts_at <= now() AND s.expires_at > now() ORDER BY s.expires_at DESC LIMIT 1`, [userId])

s.get('/subscriptions/plans', { summary: 'Available plans, benefits and terms' }, async () => ({
  enabled: paymentsAvailable && await setting('subscriptions_enabled'),
  items: await db.many('SELECT id, key, name, name_te, price, validity_days, benefits, benefits_te, fotd_discount_percent, terms FROM subscription_plans WHERE is_active ORDER BY sort_order, name'),
}))

s.get('/subscriptions/me', { summary: 'Your current plan and past plans', auth: 'user' }, async ({ user }) => ({
  current: await currentSubscription(user.id),
  history: await db.many(
    `SELECT s.id, p.name, p.name_te, CASE WHEN s.status = 'active' AND s.expires_at <= now() THEN 'expired' ELSE s.status END AS status, s.starts_at, s.expires_at
     FROM subscriptions s JOIN subscription_plans p ON p.id = s.plan_id WHERE s.user_id = $1 AND s.status <> 'pending' ORDER BY s.created_at DESC LIMIT 50`, [user.id]),
}))

s.post('/subscriptions', {
  summary: 'Start buying or renewing a plan. It becomes active only after the gateway confirms payment.', auth: 'member', limit: 'strict', status: 201,
  body: z.object({ plan_id: z.uuid(), idempotency_key: idempotencyKey }),
}, ({ user, body }) => startPayment(user, body.idempotency_key, 'subscription', async (tx) => {
  if (!(await setting('subscriptions_enabled', tx))) throw new ApiError(503, 'SUBSCRIPTIONS_DISABLED', 'Memberships are not available yet.')
  const plan = await tx.one('SELECT * FROM subscription_plans WHERE id = $1 AND is_active', [body.plan_id])
  if (!plan) throw notFound('Plan')
  const other = await tx.one("SELECT 1 FROM subscriptions WHERE user_id = $1 AND status = 'active' AND expires_at > now() AND plan_id <> $2", [user.id, plan.id])
  if (other) throw conflict('You can change plans once your current one ends.', 'DIFFERENT_PLAN_ACTIVE')
  return {
    amount: plan.price, description: `ALLU BABA ${plan.name} membership`,
    link: (t, paymentId) => t.query('INSERT INTO subscriptions (user_id, plan_id, payment_id, validity_days) VALUES ($1,$2,$3,$4)', [user.id, plan.id, paymentId, plan.validity_days]),
  }
}))

// ── Fan of the Day ──
const f = api('fan-of-the-day')
export const fotdRouter = f.router

f.get('/fan-of-the-day', { summary: "Today's Fan of the Day" }, async ({ user }) => {
  const rows = await db.many(
    `SELECT b.id, b.message, s.slot_date, s.label, s.ends_at, p.user_id, p.username, p.display_name, p.avatar_media_id, CASE WHEN p.show_city THEN p.city ELSE '' END AS city
     FROM fan_of_day_bookings b JOIN fan_of_day_slots s ON s.id = b.slot_id JOIN users u ON u.id = b.user_id JOIN user_profiles p ON p.user_id = u.id
     WHERE b.status = 'confirmed' AND s.starts_at <= now() AND s.ends_at > now() AND u.status = 'active'
       AND NOT EXISTS (SELECT 1 FROM blocks x WHERE (x.blocker_id = $1 AND x.blocked_id = u.id) OR (x.blocker_id = u.id AND x.blocked_id = $1)) ORDER BY s.starts_at`, [user?.id ?? null])
  return { items: rows.map(({ avatar_media_id: a, ...row }) => ({ ...row, avatar_url: publicMediaUrl(a) })) }
})

f.get('/fan-of-the-day/slots', { summary: 'Rules, upcoming slots, availability and your price' }, async ({ user }) => {
  const discount = user ? (await currentSubscription(user.id))?.fotd_discount_percent ?? 0 : 0
  const slots = await db.many(
    `SELECT s.id, s.slot_date, s.label, s.starts_at, s.ends_at, s.price, NOT EXISTS (SELECT 1 FROM fan_of_day_bookings b WHERE b.slot_id = s.id
       AND (b.status IN ('confirmed','completed') OR (b.status = 'held' AND b.hold_expires_at > now()))) AS available
     FROM fan_of_day_slots s WHERE s.is_active AND s.starts_at > now() ORDER BY s.starts_at LIMIT 60`)
  return {
    enabled: await setting('fotd_enabled'), rules: await setting('fotd_rules'),
    cancel_cutoff_hours: await setting('fotd_cancel_cutoff_hours'), discount_percent: discount,
    items: slots.map((slot) => ({ ...slot, your_price: discounted(slot.price, discount) })),
  }
})
const discounted = (price, percent) => Math.round(price * (100 - percent) / 100)

f.get('/fan-of-the-day/bookings', { summary: 'Your bookings', auth: 'member', query: pageQuery, paginated: true }, ({ user, query }) => paginate(
  `SELECT b.id, b.message, b.payment_id, b.hold_expires_at, b.status_reason, s.slot_date, s.label, s.starts_at, s.ends_at,
     CASE WHEN b.status = 'held' AND b.hold_expires_at <= now() THEN 'lapsed' ELSE b.status END AS status, p.checkout_url, rf.status AS refund_status
   FROM fan_of_day_bookings b JOIN fan_of_day_slots s ON s.id = b.slot_id
   LEFT JOIN payments p ON p.id = b.payment_id AND b.status = 'held' AND b.hold_expires_at > now() AND p.status = 'pending' LEFT JOIN refunds rf ON rf.payment_id = b.payment_id
   WHERE b.user_id = $1 ORDER BY b.created_at DESC, b.id`, [user.id], query))

/** Locks the slot, clears expired holds and confirms that it is free. */
async function claimSlot(tx, slotId) {
  const slot = await tx.one('SELECT * FROM fan_of_day_slots WHERE id = $1 AND is_active AND starts_at > now() FOR UPDATE', [slotId])
  if (!slot) throw notFound('Slot')
  await tx.query("UPDATE fan_of_day_bookings SET status = 'lapsed', status_reason = 'Payment window ended' WHERE slot_id = $1 AND status = 'held' AND hold_expires_at <= now()", [slotId])
  if (await tx.one("SELECT 1 FROM fan_of_day_bookings WHERE slot_id = $1 AND status IN ('held','confirmed','completed')", [slotId])) {
    throw conflict('Someone else has just taken this slot. Please choose another.', 'SLOT_TAKEN')
  }
  return slot
}

f.post('/fan-of-the-day/bookings', {
  summary: `Hold a slot for ${config.holdMinutes} minutes and start payment. Free slots are confirmed straight away.`, auth: 'contributor', limit: 'strict', status: 201,
  body: z.object({ slot_id: z.uuid(), message: text(200, 0).default(''), accept_rules: z.literal(true, 'Accept the booking rules to continue'), idempotency_key: idempotencyKey }),
}, async ({ user, body }) => {
  const checkEligible = async (tx) => {
    if (!(await setting('fotd_enabled', tx))) throw new ApiError(503, 'FOTD_DISABLED', 'Fan of the Day bookings are not open yet.')
    const days = await setting('fotd_min_account_age_days', tx)
    if (Date.now() - user.created_at.getTime() < days * 86_400_000) throw forbidden(`Your account must be at least ${days} days old.`, 'NOT_ELIGIBLE')
    const discount = (await currentSubscription(user.id, tx))?.fotd_discount_percent ?? 0
    const slot = await claimSlot(tx, body.slot_id)
    return { slot, amount: discounted(slot.price, discount) }
  }
  const free = await db.one('SELECT price = 0 AS free FROM fan_of_day_slots WHERE id = $1', [body.slot_id])
  if (free?.free) {
    return transaction(async (tx) => {
      await lockUser(tx, user.id)
      const mine = await tx.one("SELECT id FROM fan_of_day_bookings WHERE slot_id = $1 AND user_id = $2 AND status = 'confirmed'", [body.slot_id, user.id])
      if (mine) return { booking_id: mine.id, status: 'confirmed' }
      const { slot, amount } = await checkEligible(tx)
      if (amount > 0) throw conflict('The price of this slot has changed. Please check it and try again.', 'PRICE_CHANGED')
      const b = await tx.one("INSERT INTO fan_of_day_bookings (slot_id, user_id, message, status) VALUES ($1,$2,$3,'confirmed') RETURNING id", [slot.id, user.id, body.message])
      await notify(tx, user.id, 'fotd_confirmed', { date: slot.slot_date }, `fotd:${b.id}:confirmed`)
      return { booking_id: b.id, status: 'confirmed' }
    })
  }
  return startPayment(user, body.idempotency_key, 'fan_of_day', async (tx) => {
    const { slot, amount } = await checkEligible(tx)
    if (amount <= 0) throw conflict('The price of this slot has changed. Please check it and try again.', 'PRICE_CHANGED')
    const expiresAt = new Date(Date.now() + config.holdMinutes * 60_000)
    return {
      amount, expiresAt, description: `Fan of the Day ${slot.slot_date}`,
      link: (t, paymentId) => t.query("INSERT INTO fan_of_day_bookings (slot_id, user_id, payment_id, message, status, hold_expires_at) VALUES ($1,$2,$3,$4,'held',$5)",
        [slot.id, user.id, paymentId, body.message, expiresAt]),
    }
  })
})

async function cancelBooking(tx, booking, reason, actorId, refund) {
  await tx.query("UPDATE fan_of_day_bookings SET status = 'cancelled', status_reason = $2 WHERE id = $1", [booking.id, reason])
  if (refund && booking.payment_id) {
    await tx.query(
      "INSERT INTO refunds (payment_id, amount, reason, requested_by) SELECT id, amount, $2, $3 FROM payments WHERE id = $1 AND status = 'paid' ON CONFLICT DO NOTHING", [booking.payment_id, reason, actorId])
  }
  await notify(tx, booking.user_id, 'fotd_changed', { date: booking.slot_date, status: 'cancelled' }, `fotd:${booking.id}:cancelled`)
}
// Every booking change locks the slot before the booking, matching claimSlot, which avoids deadlocks.
const lockBooking = async (tx, bookingId) => {
  const ref = await tx.one('SELECT slot_id FROM fan_of_day_bookings WHERE id = $1', [bookingId])
  if (!ref) throw notFound('Booking')
  await tx.query('SELECT 1 FROM fan_of_day_slots WHERE id = $1 FOR UPDATE', [ref.slot_id])
  return tx.one('SELECT b.*, s.slot_date, s.starts_at, s.ends_at FROM fan_of_day_bookings b JOIN fan_of_day_slots s ON s.id = b.slot_id WHERE b.id = $1 FOR UPDATE OF b', [bookingId])
}

f.post('/fan-of-the-day/bookings/:id/cancel', { summary: 'Cancel before the cut-off and request a refund', auth: 'member', params: idParams }, ({ req, user, params }) => transaction(async (tx) => {
  const booking = await lockBooking(tx, params.id)
  if (booking.user_id !== user.id) throw notFound('Booking')
  if (!['held', 'confirmed'].includes(booking.status)) throw conflict('This booking can no longer be cancelled.')
  const cutoff = await setting('fotd_cancel_cutoff_hours', tx)
  if (booking.status === 'confirmed' && booking.starts_at.getTime() - Date.now() < cutoff * 3_600_000) {
    throw conflict(`Bookings can only be cancelled up to ${cutoff} hours before they start.`, 'CANCEL_CUTOFF')
  }
  await cancelBooking(tx, booking, 'Cancelled by member', user.id, true)
  await audit(tx, req, 'fotd.cancel', 'fotd_booking', booking.id, 'Cancelled by member')
  return { status: 'cancelled' }
}))

// ── Admin ──
const a = api('admin')
export const paymentsAdminRouter = a.router

a.get('/admin/fotd-bookings', { summary: 'List Fan of the Day bookings', permission: 'payments', query: pageQuery.extend({ status: text(20, 0).optional() }), paginated: true }, ({ query }) => paginate(
  `SELECT b.*, s.slot_date, s.label, p.display_name AS member, pay.amount, pay.status AS payment_status, rf.status AS refund_status
   FROM fan_of_day_bookings b JOIN fan_of_day_slots s ON s.id = b.slot_id JOIN user_profiles p ON p.user_id = b.user_id
   LEFT JOIN payments pay ON pay.id = b.payment_id LEFT JOIN refunds rf ON rf.payment_id = pay.id
   WHERE ($1::text IS NULL OR b.status = $1) ORDER BY s.starts_at DESC, b.created_at DESC, b.id`, [query.status || null], query))

a.post('/admin/fotd-bookings/:id/cancel', { summary: 'Cancel a booking and optionally request a refund', permission: 'payments', params: idParams, body: reasonBody.extend({ refund: z.boolean() }) },
  ({ req, user, params, body }) => transaction(async (tx) => {
    const booking = await lockBooking(tx, params.id)
    if (!['held', 'confirmed'].includes(booking.status)) throw conflict('Only held or confirmed bookings can be cancelled.')
    await cancelBooking(tx, booking, body.reason, user.id, body.refund)
    await audit(tx, req, 'fotd.cancel', 'fotd_booking', booking.id, body.reason, { refund: body.refund })
    return { status: 'cancelled' }
  }))

a.post('/admin/fotd-bookings/:id/reschedule', { summary: 'Move a booking to another free slot. Also settles late payments.', permission: 'payments', params: idParams, body: reasonBody.extend({ slot_id: z.uuid() }) },
  ({ req, params, body }) => transaction(async (tx) => {
    const before = await tx.one('SELECT slot_id FROM fan_of_day_bookings WHERE id = $1', [params.id])
    if (!before) throw notFound('Booking')
    await tx.query('SELECT 1 FROM fan_of_day_slots WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [[before.slot_id, body.slot_id]])
    const booking = await lockBooking(tx, params.id)
    const payment = booking.payment_id && await tx.one('SELECT status FROM payments WHERE id = $1', [booking.payment_id])
    const refund = booking.payment_id && await tx.one("SELECT 1 FROM refunds WHERE payment_id = $1 AND status NOT IN ('rejected','failed')", [booking.payment_id])
    const paidLate = ['held', 'lapsed'].includes(booking.status) && payment?.status === 'paid'
    if (refund || !(booking.status === 'confirmed' || paidLate)) throw conflict('Only confirmed or paid bookings without a refund can be moved.')
    const slot = await claimSlot(tx, body.slot_id)
    await tx.query("UPDATE fan_of_day_bookings SET slot_id = $2, status = 'confirmed', hold_expires_at = NULL, start_notified = false, status_reason = $3 WHERE id = $1", [booking.id, slot.id, body.reason])
    if (paidLate) await tx.query('UPDATE payments SET exception = NULL, resolution_note = $2 WHERE id = $1', [booking.payment_id, body.reason])
    await notify(tx, booking.user_id, 'fotd_changed', { date: slot.slot_date, status: 'confirmed' }, `fotd:${booking.id}:moved:${slot.id}`)
    await audit(tx, req, 'fotd.reschedule', 'fotd_booking', booking.id, body.reason, { from: before.slot_id, to: slot.id })
    return { status: 'confirmed' }
  }))

a.get('/admin/payments', {
  summary: 'List payments. Use exceptions=true for payments that need checking.', permission: 'payments', paginated: true,
  query: pageQuery.extend({ status: text(20, 0).optional(), exceptions: z.enum(['true', 'false']).optional() }),
}, ({ query }) => paginate(
  `SELECT p.id, p.purpose, p.amount, p.currency, p.status, p.provider, p.provider_order_id, p.provider_payment_id, p.exception, p.resolution_note, p.paid_at, p.created_at,
     up.display_name AS member, rf.id AS refund_id, rf.status AS refund_status
   FROM payments p JOIN user_profiles up ON up.user_id = p.user_id LEFT JOIN refunds rf ON rf.payment_id = p.id
   WHERE ($1::text IS NULL OR p.status = $1) AND ($2::boolean = false OR p.exception IS NOT NULL) ORDER BY p.created_at DESC, p.id`,
  [query.status || null, query.exceptions === 'true'], query))

a.get('/admin/payment-events', { summary: 'Gateway events and how each was handled', permission: 'payments', query: pageQuery, paginated: true }, ({ query }) =>
  paginate('SELECT * FROM payment_events ORDER BY created_at DESC, id', [], query))

a.post('/admin/payments/:id/reconcile', { summary: 'Check this payment with the gateway and apply the result', permission: 'payments', params: idParams }, async ({ req, params }) => {
  const payment = await db.one('SELECT * FROM payments WHERE id = $1', [params.id])
  if (!payment) throw notFound('Payment')
  const provider = gateway()
  if (payment.provider !== provider.name || !payment.provider_order_id) throw conflict('This payment cannot be checked with the current gateway.')
  const event = await provider.fetchOrder(payment.provider_order_id)
  // Checking again must be possible, so "ignored" results are not stored as events.
  const result = event.type === 'ignored' ? 'no_change' : await applyEvent(provider.name, event)
  await audit(db, req, 'payment.reconcile', 'payment', payment.id, '', { result })
  return { result }
})

a.post('/admin/payments/:id/resolve', { summary: 'Close a payment exception with a note. This does not change the payment.', permission: 'payments', params: idParams, body: reasonBody },
  ({ req, params, body }) => transaction(async (tx) => {
    const row = await tx.one('UPDATE payments SET exception = NULL, resolution_note = $2 WHERE id = $1 AND exception IS NOT NULL RETURNING id', [params.id, body.reason])
    if (!row) throw notFound('Payment exception')
    await audit(tx, req, 'payment.resolve_exception', 'payment', row.id, body.reason)
    return { ok: true }
  }))

a.post('/admin/payments/:id/refund', { summary: 'Request a full refund. It must then be approved.', permission: 'payments', status: 201, params: idParams, body: reasonBody },
  ({ req, user, params, body }) => transaction(async (tx) => {
    const row = await tx.one(
      "INSERT INTO refunds (payment_id, amount, reason, requested_by) SELECT id, amount, $2, $3 FROM payments WHERE id = $1 AND status = 'paid' ON CONFLICT DO NOTHING RETURNING *", [params.id, body.reason, user.id])
    if (!row) throw conflict('This payment cannot be refunded, or already has a refund.')
    await audit(tx, req, 'refund.request', 'payment', params.id, body.reason)
    return row
  }))

a.get('/admin/refunds', { summary: 'List refunds', permission: 'payments', query: pageQuery.extend({ status: text(20, 0).optional() }), paginated: true }, ({ query }) => paginate(
  `SELECT rf.*, up.display_name AS member, p.purpose FROM refunds rf JOIN payments p ON p.id = rf.payment_id JOIN user_profiles up ON up.user_id = p.user_id
   WHERE ($1::text IS NULL OR rf.status = $1) ORDER BY rf.created_at DESC, rf.id`, [query.status || null], query))

a.post('/admin/refunds/:id/decision', {
  summary: 'Approve a refund and send it to the gateway, or reject it. Failed refunds can be approved again.', permission: 'payments', params: idParams, body: reasonBody.extend({ approve: z.boolean() }),
}, async ({ req, user, params, body }) => {
  const claimed = await transaction(async (tx) => {
    // Moving to "processing" claims the refund, so two admins cannot both send it.
    const row = await tx.one("UPDATE refunds SET status = $2, processed_by = $3 WHERE id = $1 AND status IN ('requested','failed') RETURNING *",
      [params.id, body.approve ? 'processing' : 'rejected', user.id])
    if (!row) throw conflict('This refund has already been handled.')
    const payment = await tx.one('SELECT * FROM payments WHERE id = $1', [row.payment_id])
    if (body.approve && payment.status !== 'paid') throw conflict(`This payment is ${payment.status}, so it cannot be refunded.`)
    if (!body.approve) await notify(tx, payment.user_id, 'refund', { status: 'rejected' }, `refund:${payment.id}:rejected`)
    await audit(tx, req, body.approve ? 'refund.approve' : 'refund.reject', 'refund', row.id, body.reason)
    return { row, payment }
  })
  if (!body.approve) return { status: 'rejected' }
  const provider = gateway()
  let result
  try {
    if (provider.name !== claimed.payment.provider) throw Object.assign(new Error('Different gateway'), { providerStatus: 400 })
    result = await provider.refund(claimed.payment.provider_payment_id, claimed.row.amount, claimed.row.id)
  } catch (e) {
    if (e.providerStatus >= 400 && e.providerStatus < 500) {
      await db.query("UPDATE refunds SET status = 'failed' WHERE id = $1 AND status = 'processing'", [params.id])
      throw conflict('The gateway rejected this refund.', 'REFUND_REJECTED')
    }
    // After a timeout the refund may still have gone through, so retrying could pay twice.
    // It stays in processing until a webhook or a person settles it.
    await flag(db, claimed.payment.id, 'The refund result is unknown. Check the gateway before doing anything else.')
    throw new ApiError(502, 'REFUND_UNKNOWN', 'The gateway did not confirm this refund. Check its dashboard. Do not send it again.')
  }
  await transaction(async (tx) => {
    await lockUser(tx, claimed.payment.user_id)
    await tx.query('UPDATE refunds SET provider_refund_id = $2 WHERE id = $1', [params.id, result.refundId])
    const current = await tx.one('SELECT * FROM payments WHERE id = $1 FOR UPDATE', [claimed.payment.id])
    if (result.processed && current.status !== 'refunded') await completeRefund(tx, current)
  })
  return { status: result.processed ? 'processed' : 'processing' }
})

a.get('/admin/subscriptions', { summary: 'List subscriptions', permission: 'payments', query: pageQuery.extend({ status: text(20, 0).optional() }), paginated: true }, ({ query }) => paginate(
  `SELECT s.id, s.status, s.starts_at, s.expires_at, s.created_at, pl.name AS plan, up.display_name AS member, p.amount, p.status AS payment_status
   FROM subscriptions s JOIN subscription_plans pl ON pl.id = s.plan_id JOIN payments p ON p.id = s.payment_id JOIN user_profiles up ON up.user_id = s.user_id
   WHERE ($1::text IS NULL OR s.status = $1) ORDER BY s.created_at DESC, s.id`, [query.status || null], query))
