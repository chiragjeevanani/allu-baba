import express from 'express'
import { z } from 'zod'
import { config } from '../config.js'
import { db, isDuplicate, lock, lockUser, transaction } from '../db/index.js'
import { publicMediaUrl } from '../lib/media.js'
import { notify } from '../lib/notify.js'
import { blockedIds } from '../lib/people.js'
import { api } from '../lib/route.js'
import { ApiError, audit, badRequest, byId, conflict, forbidden, idParams, log, notFound, pageQuery, paginate, reasonBody, setting, text, where } from '../lib/util.js'
import { gateway, mockPayments, paymentsAvailable } from '../providers/payment.js'

const r = api('payments')
export default r.router
const idempotencyKey = z.string().trim().min(8).max(100)
const DAY = 86_400_000

// ── Fan of the Day booking states ──
// A booking that is held, confirmed or completed owns its slot. It carries live_slot = slot_id, and a unique
// index on live_slot means the database itself allows only one such booking per slot.
const LIVE = ['held', 'confirmed', 'completed']
/** The update that moves a booking to a status, keeping live_slot right. */
export const bookingStatus = (status, slotId, extra = {}) => (LIVE.includes(status)
  ? { $set: { status, live_slot: slotId, ...extra } }
  : { $set: { status, ...extra }, $unset: { live_slot: '' } })
const slotTaken = () => conflict('Someone else has just taken this slot. Please choose another.', 'SLOT_TAKEN')

// ── Creating an order ──
/**
 * prepare(tx) validates the purchase, reserves what is being bought and returns { amount, description, expiresAt, link }.
 * link(tx, paymentId) ties the reservation to the payment in the same transaction.
 * Sending the same key again returns the first payment instead of creating another.
 */
async function startPayment(user, key, purpose, prepare) {
  const provider = gateway()
  let started
  try {
    started = await transaction(async (tx) => {
      await lockUser(tx, user.id)
      const existing = await tx.one('payments', { user_id: user.id, idempotency_key: key })
      if (existing) {
        if (existing.purpose !== purpose) throw conflict('This idempotency key was used for a different payment.')
        return { payment: existing, existing: true }
      }
      const order = await prepare(tx)
      const payment = await tx.insert('payments', {
        user_id: user.id, purpose, amount: order.amount, currency: 'INR', status: 'created', provider: provider.name, provider_order_id: null,
        provider_payment_id: null, checkout_url: null, idempotency_key: key, exception: null, resolution_note: null, paid_at: null,
      })
      await order.link(tx, payment.id)
      return { payment, order }
    })
  } catch (e) {
    if (isDuplicate(e)) throw slotTaken()
    throw e
  }
  if (started.existing) return publicPayment(started.payment)
  // The gateway is called outside the transaction, so a slow gateway never holds anything up.
  try {
    const { amount, currency, id } = started.payment
    const remote = await provider.createOrder({ id, amount, currency, description: started.order.description, expiresAt: started.order.expiresAt })
    return publicPayment(await db.change('payments', { id }, { $set: { status: 'pending', provider_order_id: remote.orderId, checkout_url: remote.checkoutUrl } }))
  } catch (e) {
    await transaction(async (tx) => {
      await tx.update('payments', { id: started.payment.id, status: 'created' }, { $set: { status: 'failed' } })
      await tx.updateMany('fan_of_day_bookings', { payment_id: started.payment.id, status: 'held' }, bookingStatus('lapsed', null, { status_reason: 'Payment could not be started' }))
    })
    throw e
  }
}
/** What the app or website needs to open Razorpay Checkout for a pending order. The key id is public; the secret never leaves the server. */
const checkoutFor = (p) => (p.status === 'pending' && p.provider === 'razorpay' && p.provider_order_id?.startsWith('order_')
  ? { provider: 'razorpay', key: config.RAZORPAY_KEY_ID, order_id: p.provider_order_id, amount: p.amount, currency: p.currency }
  : null)
const publicPayment = (p) => ({
  payment_id: p.id, status: p.status, amount: p.amount, currency: p.currency,
  checkout_url: p.status === 'pending' ? p.checkout_url : null, checkout: checkoutFor(p),
})

// ── Applying gateway events ──
const flag = (tx, paymentId, message) => tx.update('payments', { id: paymentId }, { $set: { exception: message } })

async function activateSubscription(tx, payment) {
  const sub = await tx.change('subscriptions', { payment_id: payment.id, status: 'pending' }, { $inc: { lock_version: 1 } })
  if (!sub) return 'The purchased subscription is not pending.'
  const plan = await tx.one('subscription_plans', { id: sub.plan_id })
  const latest = await tx.one('subscriptions', { user_id: payment.user_id, status: 'active', expires_at: { $gt: new Date() } }, { sort: { expires_at: -1 } })
  if (latest && latest.plan_id !== sub.plan_id) return 'The member already has a different active plan. Refund or fix this manually.'
  // A renewal starts when the current period ends, so no paid days are lost.
  const startsAt = latest?.expires_at ?? new Date()
  await tx.update('subscriptions', { id: sub.id }, { $set: { status: 'active', starts_at: startsAt, expires_at: new Date(startsAt.getTime() + sub.validity_days * DAY) } })
  await notify(tx, payment.user_id, 'subscription_active', { plan: plan.name }, `subscription:${sub.id}:active`)
}

async function activateBooking(tx, payment) {
  const ref = await tx.one('fan_of_day_bookings', { payment_id: payment.id })
  const booking = ref && await lockBooking(tx, ref.id)
  if (!booking || !['held', 'lapsed'].includes(booking.status)) return 'The booking can no longer be confirmed. Refund or rebook it.'
  if (booking.ends_at <= new Date()) return 'Payment arrived after the slot ended. Refund or rebook it.'
  // A late payment may still take the slot, but only if nobody else has it. Stale holds are cleared first.
  await clearStaleHolds(tx, booking.slot_id, booking.id)
  if (await tx.exists('fan_of_day_bookings', { live_slot: booking.slot_id, id: { $ne: booking.id } })) {
    return 'Payment arrived after the hold ended and another member has the slot. Refund or rebook it.'
  }
  await tx.update('fan_of_day_bookings', { id: booking.id }, bookingStatus('confirmed', booking.slot_id, { hold_expires_at: null, status_reason: null }))
  await notify(tx, payment.user_id, 'fotd_confirmed', { date: booking.slot_date }, `fotd:${booking.id}:confirmed`)
}

async function completeRefund(tx, payment) {
  await tx.update('payments', { id: payment.id }, { $set: { status: 'refunded', exception: null } })
  await tx.updateMany('refunds', { payment_id: payment.id }, { $set: { status: 'processed' } })
  await tx.updateMany('subscriptions', { payment_id: payment.id, status: { $in: ['pending', 'active'] } }, { $set: { status: 'refunded' } })
  await tx.updateMany('fan_of_day_bookings', { payment_id: payment.id, status: { $ne: 'completed' } }, bookingStatus('refunded', null))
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
    await tx.update('payments', { id: payment.id }, { $set: { status: 'paid', provider_payment_id: event.providerPaymentId, paid_at: new Date() } })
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
    await tx.update('payments', { id: payment.id }, { $set: { status: event.type } })
    await tx.updateMany('fan_of_day_bookings', { payment_id: payment.id, status: 'held' }, bookingStatus('lapsed', null, { status_reason: 'Payment not completed' }))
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
    const existing = await tx.one('refunds', { payment_id: payment.id })
    if (!existing) {
      await tx.insert('refunds', {
        payment_id: payment.id, amount: payment.amount, reason: 'Refunded at the payment gateway', status: 'processed',
        provider_refund_id: event.refundId ?? null, requested_by: null, processed_by: null,
      })
    } else if (!existing.provider_refund_id && event.refundId) {
      await tx.update('refunds', { id: existing.id }, { $set: { provider_refund_id: event.refundId } })
    }
    await completeRefund(tx, payment)
    return 'refunded'
  }
  if (event.type === 'refund_failed') {
    await tx.update('refunds', { payment_id: payment.id, status: 'processing' }, { $set: { status: 'failed' } })
    await flag(tx, payment.id, 'The gateway could not complete the refund.')
    return 'refund_failed'
  }
  await tx.update('payments', { id: payment.id, status: 'paid' }, { $set: { status: 'disputed', exception: 'The customer disputed this payment.' } })
  return 'disputed'
}

/** The only way a payment changes state. The event record and its effects are saved together, once. */
export async function applyEvent(providerName, event) {
  return transaction(async (tx) => {
    const matches = [event.orderId && { provider_order_id: event.orderId }, event.providerPaymentId && { provider_payment_id: event.providerPaymentId }].filter(Boolean)
    const found = matches.length ? await tx.one('payments', { provider: providerName, $or: matches }) : null
    const record = await tx.insertIfNew('payment_events', { provider: providerName, event_id: event.eventId }, {
      type: event.type, payment_id: found?.id ?? null, provider_order_id: event.orderId ?? null, result: '',
    })
    if (!record) return 'duplicate'
    let result = event.type === 'ignored' ? 'ignored' : 'unmatched'
    if (found) {
      await lockUser(tx, found.user_id) // same lock order as checkout: user first, then payment
      const payment = await tx.change('payments', { id: found.id }, { $inc: { lock_version: 1 } })
      result = await transition(tx, event, payment)
      await audit(tx, null, 'payment.event', 'payment', found.id, '', { type: event.type, result })
    }
    await tx.update('payment_events', { id: record.id }, { $set: { result } })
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
  const found = (orderId) => db.one('payments', { provider: 'mock', provider_order_id: orderId })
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

/** What each payment was for, plus its refund: { item, refund_status } by payment id. */
async function paymentDetails(payments, tx = db) {
  const ids = payments.map((p) => p.id)
  const [refunds, subs, bookings] = await Promise.all([
    tx.find('refunds', { payment_id: { $in: ids } }), tx.find('subscriptions', { payment_id: { $in: ids } }), tx.find('fan_of_day_bookings', { payment_id: { $in: ids } }),
  ])
  const [plans, slots] = await Promise.all([byId('subscription_plans', subs.map((s) => s.plan_id), tx), byId('fan_of_day_slots', bookings.map((b) => b.slot_id), tx)])
  return new Map(payments.map((p) => {
    const sub = subs.find((s) => s.payment_id === p.id)
    const booking = bookings.find((b) => b.payment_id === p.id)
    const refund = refunds.find((x) => x.payment_id === p.id)
    return [p.id, { item: plans.get(sub?.plan_id)?.name ?? slots.get(booking?.slot_id)?.slot_date ?? null, refund, refund_status: refund?.status ?? null, booking }]
  }))
}

r.get('/payments', { summary: 'Your payment history', auth: 'user', query: pageQuery, paginated: true }, ({ user, query }) =>
  paginate('payments', { user_id: user.id }, query, {
    map: async (rows) => {
      const details = await paymentDetails(rows)
      return rows.map((p) => ({
        id: p.id, purpose: p.purpose, amount: p.amount, currency: p.currency, status: p.status, paid_at: p.paid_at, created_at: p.created_at,
        reference: p.provider_payment_id, under_review: p.exception != null, refund_status: details.get(p.id).refund_status, item: details.get(p.id).item,
        // A Fan of the Day payment can only be finished while its slot is still held.
        can_pay: p.status === 'pending' && (p.purpose !== 'fan_of_day' || (details.get(p.id).booking?.status === 'held' && details.get(p.id).booking.hold_expires_at > new Date())),
      }))
    },
  }))

/**
 * While a payment is pending, asks the gateway for its status with the server's own key, so a payment is confirmed
 * even when the webhook is late or not set up. At most once every 3 seconds per payment.
 */
const lastCheck = new Map()
async function checkWithGateway(row) {
  if (row.status !== 'pending' || !row.provider_order_id || row.provider !== 'razorpay' || config.PAYMENT_PROVIDER !== 'razorpay') {
    lastCheck.delete(row.id)
    return row
  }
  if (Date.now() - (lastCheck.get(row.id) ?? 0) < 3000) return row
  lastCheck.set(row.id, Date.now())
  try {
    const event = await gateway().fetchOrder(row.provider_order_id)
    if (event.type === 'ignored') return row
    await applyEvent('razorpay', event)
    return await db.one('payments', { id: row.id })
  } catch (error) {
    log('warn', 'checking a payment with the gateway failed', { payment: row.id, error: error.message })
    return row
  }
}

r.get('/payments/:id', { summary: 'Check the confirmed status of one payment. Use this after checkout, not the gateway page.', auth: 'user', params: idParams }, async ({ user, params }) => {
  const found = await db.one('payments', { id: params.id, user_id: user.id })
  if (!found) throw notFound('Payment')
  const row = await checkWithGateway(found)
  return { ...publicPayment(row), purpose: row.purpose, under_review: Boolean(row.exception) }
})

// ── Subscriptions ──
const s = api('subscriptions')
export const subscriptionsRouter = s.router

/** Uses the clock, not the scheduler, so every client sees the plan end at the same moment. */
export async function currentSubscription(userId, tx = db) {
  const now = new Date()
  const sub = await tx.one('subscriptions', { user_id: userId, status: 'active', starts_at: { $lte: now }, expires_at: { $gt: now } }, { sort: { expires_at: -1 } })
  if (!sub) return null
  const [plan, last] = await Promise.all([
    tx.one('subscription_plans', { id: sub.plan_id }),
    tx.one('subscriptions', { user_id: userId, status: 'active' }, { sort: { expires_at: -1 } }),
  ])
  return {
    id: sub.id, key: plan.key, name: plan.name, name_te: plan.name_te, benefits: plan.benefits, benefits_te: plan.benefits_te,
    fotd_discount_percent: plan.fotd_discount_percent, can_post_in_clubs: plan.can_post_in_clubs, animated_reactions: plan.animated_reactions,
    can_hide_club_posts: plan.can_hide_club_posts, verified_badge: Boolean(plan.verified_badge), starts_at: sub.starts_at, expires_at: last.expires_at,
  }
}

/**
 * Each Fan of the Day booking gives one membership discount. A booking can be used again if that payment failed.
 * Returns the booking to use and the percentage, or null.
 */
async function fotdMembershipDiscount(tx, userId) {
  const percent = await setting('fotd_subscription_discount_percent', tx)
  if (!percent) return null
  const bookings = await tx.find('fan_of_day_bookings', { user_id: userId, status: { $in: ['confirmed', 'completed'] } }, { sort: { created_at: 1 } })
  for (const booking of bookings) {
    const used = booking.subscription_discount_payment_id && await tx.one('payments', { id: booking.subscription_discount_payment_id })
    if (!used || ['failed', 'cancelled'].includes(used.status)) return { booking, percent }
  }
  return null
}

/**
 * Checks a promo code for a plan and works out the price. Payments can't be below ₹1, so that is the lowest price.
 * Throws a clear error when the code can't be used.
 */
async function promoFor(tx, code, plan, userId) {
  const promo = await tx.one('promo_codes', { code: code.trim().toUpperCase(), is_active: true })
  const now = new Date()
  if (!promo || (promo.starts_at && promo.starts_at > now) || (promo.ends_at && promo.ends_at <= now)) {
    throw badRequest('This promo code is not valid.', 'PROMO_INVALID')
  }
  if (promo.plan_key && promo.plan_key !== plan.key) throw badRequest('This promo code is for a different plan.', 'PROMO_OTHER_PLAN')
  const taken = { promo_code_id: promo.id, status: { $ne: 'cancelled' } }
  if (await tx.exists('subscriptions', { ...taken, user_id: userId })) throw badRequest('You have already used this promo code.', 'PROMO_USED')
  if (promo.max_uses && await tx.count('subscriptions', taken) >= promo.max_uses) throw badRequest('This promo code has been used up.', 'PROMO_USED_UP')
  const off = promo.percent_off ? Math.round(plan.price * promo.percent_off / 100) : promo.amount_off ?? 0
  return { promo, price: Math.max(100, plan.price - off), validity_days: promo.validity_days ?? plan.validity_days }
}

s.post('/subscriptions/promo', {
  summary: 'Check a promo code for a plan, and see the price and how long the plan would last', auth: 'member', limit: 'strict',
  body: z.object({ plan_id: z.uuid(), code: text(30) }),
}, async ({ user, body }) => {
  const plan = await db.one('subscription_plans', { id: body.plan_id, is_active: true })
  if (!plan) throw notFound('Plan')
  const { promo, price, validity_days } = await promoFor(db, body.code, plan, user.id)
  return { code: promo.code, description: promo.description ?? '', price, validity_days }
})

s.get('/subscriptions/plans', { summary: 'Available plans, benefits and terms, with your price if you have a Fan of the Day discount' }, async ({ user }) => {
  const discount = user ? await fotdMembershipDiscount(db, user.id) : null
  return {
    enabled: paymentsAvailable && await setting('subscriptions_enabled'),
    fotd_discount_percent: discount?.percent ?? 0,
    items: (await db.find('subscription_plans', { is_active: true }, { sort: { sort_order: 1, name: 1 } })).map((p) => ({
      id: p.id, key: p.key, name: p.name, name_te: p.name_te, price: p.price, your_price: discount ? discounted(p.price, discount.percent) : p.price,
      validity_days: p.validity_days, benefits: p.benefits, benefits_te: p.benefits_te, fotd_discount_percent: p.fotd_discount_percent, terms: p.terms,
    })),
  }
})

s.get('/subscriptions/me', { summary: 'Your current plan and past plans', auth: 'user' }, async ({ user }) => {
  const rows = await db.find('subscriptions', { user_id: user.id, status: { $ne: 'pending' } }, { sort: { created_at: -1 }, limit: 50 })
  const plans = await byId('subscription_plans', rows.map((x) => x.plan_id))
  const now = new Date()
  return {
    current: await currentSubscription(user.id),
    history: rows.map((x) => ({
      id: x.id, name: plans.get(x.plan_id)?.name, name_te: plans.get(x.plan_id)?.name_te,
      status: x.status === 'active' && x.expires_at <= now ? 'expired' : x.status, starts_at: x.starts_at, expires_at: x.expires_at,
    })),
  }
})

s.post('/subscriptions', {
  summary: 'Start buying or renewing a plan. It becomes active only after the gateway confirms payment.', auth: 'member', limit: 'strict', status: 201,
  body: z.object({ plan_id: z.uuid(), idempotency_key: idempotencyKey, promo_code: text(30, 0).optional() }),
}, ({ user, body }) => startPayment(user, body.idempotency_key, 'subscription', async (tx) => {
  if (!(await setting('subscriptions_enabled', tx))) throw new ApiError(503, 'SUBSCRIPTIONS_DISABLED', 'Memberships are not available yet.')
  const plan = await tx.one('subscription_plans', { id: body.plan_id, is_active: true })
  if (!plan) throw notFound('Plan')
  const other = await tx.exists('subscriptions', { user_id: user.id, status: 'active', expires_at: { $gt: new Date() }, plan_id: { $ne: plan.id } })
  if (other) throw conflict('You can change plans once your current one ends.', 'DIFFERENT_PLAN_ACTIVE')
  // A promo code replaces the Fan of the Day discount, as only one discount applies.
  const promo = body.promo_code?.trim() ? await promoFor(tx, body.promo_code, plan, user.id) : null
  const discount = promo ? null : await fotdMembershipDiscount(tx, user.id)
  return {
    amount: promo ? promo.price : discount ? discounted(plan.price, discount.percent) : plan.price, description: `ALLU BABA ${plan.name} membership`,
    link: async (t, paymentId) => {
      await t.insert('subscriptions', {
        user_id: user.id, plan_id: plan.id, payment_id: paymentId, validity_days: promo?.validity_days ?? plan.validity_days, status: 'pending', starts_at: null, expires_at: null,
        fotd_discount_booking_id: discount?.booking.id ?? null, promo_code_id: promo?.promo.id ?? null,
      })
      if (discount) await t.update('fan_of_day_bookings', { id: discount.booking.id }, { $set: { subscription_discount_payment_id: paymentId } })
    },
  }
}))

// ── Fan of the Day ──
const f = api('fan-of-the-day')
export const fotdRouter = f.router

f.get('/fan-of-the-day', { summary: "Today's Fan of the Day" }, async ({ user }) => {
  const now = new Date()
  const slots = await db.find('fan_of_day_slots', { starts_at: { $lte: now }, ends_at: { $gt: now } }, { sort: { starts_at: 1 } })
  const bookings = await db.find('fan_of_day_bookings', { slot_id: { $in: slots.map((x) => x.id) }, status: 'confirmed' })
  const hidden = new Set(await blockedIds(user?.id))
  const active = new Set(await db.distinct('users', 'id', { id: { $in: bookings.map((b) => b.user_id) }, status: 'active' }))
  const people = new Map((await db.find('user_profiles', { user_id: { $in: bookings.map((b) => b.user_id) } })).map((p) => [p.user_id, p]))
  const stars = await byId('celebrities', [...people.values()].map((p) => p.fan_of_celebrity_id))
  const items = []
  for (const slot of slots) {
    for (const b of bookings.filter((x) => x.slot_id === slot.id && active.has(x.user_id) && !hidden.has(x.user_id))) {
      const p = people.get(b.user_id)
      items.push({
        id: b.id, message: b.message, slot_date: slot.slot_date, label: slot.label, ends_at: slot.ends_at, user_id: b.user_id,
        username: p.username, display_name: p.display_name, city: p.show_city ? p.city : '', avatar_url: publicMediaUrl(p.avatar_media_id),
        // Fans of the Day can promote their Instagram page.
        instagram_url: p.instagram_url ?? null,
        // The star they're the biggest fan of, shown as a hashtag such as #ArjunVelluriFan.
        fan_of: stars.has(p.fan_of_celebrity_id) ? { name: stars.get(p.fan_of_celebrity_id).name, name_te: stars.get(p.fan_of_celebrity_id).name_te ?? '' } : null,
      })
    }
  }
  return { items }
})

f.get('/fan-of-the-day/slots', { summary: 'Rules, upcoming slots, availability and your price' }, async ({ user }) => {
  const discount = user ? (await currentSubscription(user.id))?.fotd_discount_percent ?? 0 : 0
  const now = new Date()
  const slots = await db.find('fan_of_day_slots', { is_active: true, starts_at: { $gt: now } }, { sort: { starts_at: 1 }, limit: 60 })
  const taken = new Set(await db.distinct('fan_of_day_bookings', 'slot_id', {
    slot_id: { $in: slots.map((x) => x.id) },
    $or: [{ status: { $in: ['confirmed', 'completed'] } }, { status: 'held', hold_expires_at: { $gt: now } }],
  }))
  return {
    enabled: await setting('fotd_enabled'), rules: await setting('fotd_rules'),
    cancel_cutoff_hours: await setting('fotd_cancel_cutoff_hours'), discount_percent: discount,
    items: slots.map((slot) => ({
      id: slot.id, slot_date: slot.slot_date, label: slot.label, starts_at: slot.starts_at, ends_at: slot.ends_at, price: slot.price,
      available: !taken.has(slot.id), your_price: discounted(slot.price, discount),
    })),
  }
})
const discounted = (price, percent) => Math.round(price * (100 - percent) / 100)

f.get('/fan-of-the-day/bookings', { summary: 'Your bookings', auth: 'member', query: pageQuery, paginated: true }, ({ user, query }) =>
  paginate('fan_of_day_bookings', { user_id: user.id }, query, {
    map: async (rows) => {
      const now = new Date()
      const [slots, payments, refunds] = await Promise.all([
        byId('fan_of_day_slots', rows.map((b) => b.slot_id)), byId('payments', rows.map((b) => b.payment_id)),
        db.find('refunds', { payment_id: { $in: rows.map((b) => b.payment_id).filter(Boolean) } }),
      ])
      return rows.map((b) => {
        const slot = slots.get(b.slot_id)
        const payment = payments.get(b.payment_id)
        const holding = b.status === 'held' && b.hold_expires_at > now
        return {
          id: b.id, message: b.message, payment_id: b.payment_id, hold_expires_at: b.hold_expires_at, status_reason: b.status_reason,
          slot_date: slot?.slot_date, label: slot?.label, starts_at: slot?.starts_at, ends_at: slot?.ends_at,
          status: b.status === 'held' && !holding ? 'lapsed' : b.status,
          checkout_url: holding && payment?.status === 'pending' ? payment.checkout_url : null,
          can_pay: Boolean(holding && payment?.status === 'pending'),
          refund_status: refunds.find((x) => x.payment_id === b.payment_id)?.status ?? null,
        }
      })
    },
  }))

/** Lapses holds on a slot that have run out, except the given booking. */
const clearStaleHolds = (tx, slotId, exceptId) => tx.updateMany('fan_of_day_bookings',
  { slot_id: slotId, status: 'held', hold_expires_at: { $lte: new Date() }, ...(exceptId && { id: { $ne: exceptId } }) },
  bookingStatus('lapsed', null, { status_reason: 'Payment window ended' }))

/** Locks the slot, clears expired holds and confirms that it is free. */
async function claimSlot(tx, slotId) {
  await lock(tx, `slot:${slotId}`)
  const slot = await tx.one('fan_of_day_slots', { id: slotId, is_active: true, starts_at: { $gt: new Date() } })
  if (!slot) throw notFound('Slot')
  await clearStaleHolds(tx, slotId)
  if (await tx.exists('fan_of_day_bookings', { live_slot: slotId })) throw slotTaken()
  return slot
}

f.post('/fan-of-the-day/bookings', {
  summary: `Hold a slot for ${config.holdMinutes} minutes and start payment. Free slots are confirmed straight away.`, auth: 'contributor', limit: 'strict', status: 201,
  body: z.object({ slot_id: z.uuid(), message: text(200, 0).default(''), accept_rules: z.literal(true, 'Accept the booking rules to continue'), idempotency_key: idempotencyKey }),
}, async ({ user, body }) => {
  const checkEligible = async (tx) => {
    if (!(await setting('fotd_enabled', tx))) throw new ApiError(503, 'FOTD_DISABLED', 'Fan of the Day bookings are not open yet.')
    const days = await setting('fotd_min_account_age_days', tx)
    if (Date.now() - user.created_at.getTime() < days * DAY) throw forbidden(`Your account must be at least ${days} days old.`, 'NOT_ELIGIBLE')
    const discount = (await currentSubscription(user.id, tx))?.fotd_discount_percent ?? 0
    const slot = await claimSlot(tx, body.slot_id)
    return { slot, amount: discounted(slot.price, discount) }
  }
  const free = (await db.one('fan_of_day_slots', { id: body.slot_id }))?.price === 0
  if (free) {
    try {
      return await transaction(async (tx) => {
        await lockUser(tx, user.id)
        const mine = await tx.one('fan_of_day_bookings', { slot_id: body.slot_id, user_id: user.id, status: 'confirmed' })
        if (mine) return { booking_id: mine.id, status: 'confirmed' }
        const { slot, amount } = await checkEligible(tx)
        if (amount > 0) throw conflict('The price of this slot has changed. Please check it and try again.', 'PRICE_CHANGED')
        const b = await tx.insert('fan_of_day_bookings', {
          slot_id: slot.id, user_id: user.id, payment_id: null, message: body.message, status: 'confirmed', live_slot: slot.id,
          hold_expires_at: null, status_reason: null, start_notified: false,
        })
        await notify(tx, user.id, 'fotd_confirmed', { date: slot.slot_date }, `fotd:${b.id}:confirmed`)
        return { booking_id: b.id, status: 'confirmed' }
      })
    } catch (e) {
      if (isDuplicate(e)) throw slotTaken()
      throw e
    }
  }
  return startPayment(user, body.idempotency_key, 'fan_of_day', async (tx) => {
    const { slot, amount } = await checkEligible(tx)
    if (amount <= 0) throw conflict('The price of this slot has changed. Please check it and try again.', 'PRICE_CHANGED')
    const expiresAt = new Date(Date.now() + config.holdMinutes * 60_000)
    return {
      amount, expiresAt, description: `Fan of the Day ${slot.slot_date}`,
      link: (t, paymentId) => t.insert('fan_of_day_bookings', {
        slot_id: slot.id, user_id: user.id, payment_id: paymentId, message: body.message, status: 'held', live_slot: slot.id,
        hold_expires_at: expiresAt, status_reason: null, start_notified: false,
      }),
    }
  })
})

/** Asks for a full refund of a paid payment. Returns null when it is not paid or already has a refund. */
async function requestRefund(tx, paymentId, reason, actorId) {
  const payment = await tx.one('payments', { id: paymentId, status: 'paid' })
  if (!payment) return null
  return tx.insertIfNew('refunds', { payment_id: paymentId }, {
    amount: payment.amount, reason, status: 'requested', provider_refund_id: null, requested_by: actorId, processed_by: null,
  })
}

async function cancelBooking(tx, booking, reason, actorId, refund) {
  await tx.update('fan_of_day_bookings', { id: booking.id }, bookingStatus('cancelled', null, { status_reason: reason }))
  if (refund && booking.payment_id) await requestRefund(tx, booking.payment_id, reason, actorId)
  await notify(tx, booking.user_id, 'fotd_changed', { date: booking.slot_date, status: 'cancelled' }, `fotd:${booking.id}:cancelled`)
}
// Every booking change locks the slot before the booking, matching claimSlot.
async function lockBooking(tx, bookingId) {
  const ref = await tx.one('fan_of_day_bookings', { id: bookingId })
  if (!ref) throw notFound('Booking')
  await lock(tx, `slot:${ref.slot_id}`)
  const booking = await tx.change('fan_of_day_bookings', { id: bookingId }, { $inc: { lock_version: 1 } })
  const slot = await tx.one('fan_of_day_slots', { id: booking.slot_id })
  return { ...booking, slot_date: slot.slot_date, starts_at: slot.starts_at, ends_at: slot.ends_at }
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

a.get('/admin/fotd-bookings', { summary: 'List Fan of the Day bookings', permission: 'payments', query: pageQuery.extend({ status: text(20, 0).optional() }), paginated: true }, ({ query }) =>
  paginate('fan_of_day_bookings', where({ status: query.status }), query, {
    map: async (rows) => {
      const [slots, people, payments, refunds] = await Promise.all([
        byId('fan_of_day_slots', rows.map((b) => b.slot_id)),
        db.find('user_profiles', { user_id: { $in: rows.map((b) => b.user_id) } }),
        byId('payments', rows.map((b) => b.payment_id)),
        db.find('refunds', { payment_id: { $in: rows.map((b) => b.payment_id).filter(Boolean) } }),
      ])
      return rows.map(({ live_slot: _live, lock_version: _lock, ...b }) => ({
        ...b, slot_date: slots.get(b.slot_id)?.slot_date, label: slots.get(b.slot_id)?.label,
        member: people.find((p) => p.user_id === b.user_id)?.display_name, amount: payments.get(b.payment_id)?.amount ?? null,
        payment_status: payments.get(b.payment_id)?.status ?? null, refund_status: refunds.find((x) => x.payment_id === b.payment_id)?.status ?? null,
      }))
    },
  }))

a.post('/admin/fotd-bookings/:id/cancel', { summary: 'Cancel a booking and optionally request a refund', permission: 'payments', params: idParams, body: reasonBody.extend({ refund: z.boolean() }) },
  ({ req, user, params, body }) => transaction(async (tx) => {
    const booking = await lockBooking(tx, params.id)
    if (!['held', 'confirmed'].includes(booking.status)) throw conflict('Only held or confirmed bookings can be cancelled.')
    await cancelBooking(tx, booking, body.reason, user.id, body.refund)
    await audit(tx, req, 'fotd.cancel', 'fotd_booking', booking.id, body.reason, { refund: body.refund })
    return { status: 'cancelled' }
  }))

a.post('/admin/fotd-bookings/:id/reschedule', { summary: 'Move a booking to another free slot. Also settles late payments.', permission: 'payments', params: idParams, body: reasonBody.extend({ slot_id: z.uuid() }) },
  async ({ req, params, body }) => {
    try {
      return await transaction(async (tx) => {
        const before = await tx.one('fan_of_day_bookings', { id: params.id })
        if (!before) throw notFound('Booking')
        for (const slotId of [before.slot_id, body.slot_id].sort()) await lock(tx, `slot:${slotId}`)
        const booking = await lockBooking(tx, params.id)
        const payment = booking.payment_id && await tx.one('payments', { id: booking.payment_id })
        const refund = booking.payment_id && await tx.exists('refunds', { payment_id: booking.payment_id, status: { $nin: ['rejected', 'failed'] } })
        const paidLate = ['held', 'lapsed'].includes(booking.status) && payment?.status === 'paid'
        if (refund || !(booking.status === 'confirmed' || paidLate)) throw conflict('Only confirmed or paid bookings without a refund can be moved.')
        // The booking gives up its current slot first, so the new slot is the only one it holds.
        await tx.update('fan_of_day_bookings', { id: booking.id }, { $unset: { live_slot: '' } })
        const slot = await claimSlot(tx, body.slot_id)
        await tx.update('fan_of_day_bookings', { id: booking.id },
          bookingStatus('confirmed', slot.id, { slot_id: slot.id, hold_expires_at: null, start_notified: false, status_reason: body.reason }))
        if (paidLate) await tx.update('payments', { id: booking.payment_id }, { $set: { exception: null, resolution_note: body.reason } })
        await notify(tx, booking.user_id, 'fotd_changed', { date: slot.slot_date, status: 'confirmed' }, `fotd:${booking.id}:moved:${slot.id}`)
        await audit(tx, req, 'fotd.reschedule', 'fotd_booking', booking.id, body.reason, { from: before.slot_id, to: slot.id })
        return { status: 'confirmed' }
      })
    } catch (e) {
      if (isDuplicate(e)) throw slotTaken()
      throw e
    }
  })

a.get('/admin/payments', {
  summary: 'List payments. Use exceptions=true for payments that need checking.', permission: 'payments', paginated: true,
  query: pageQuery.extend({ status: text(20, 0).optional(), exceptions: z.enum(['true', 'false']).optional() }),
}, ({ query }) => paginate('payments', where({ status: query.status, exception: query.exceptions === 'true' ? { $ne: null } : undefined }), query, {
  map: async (rows) => {
    const [people, details] = await Promise.all([db.find('user_profiles', { user_id: { $in: rows.map((p) => p.user_id) } }), paymentDetails(rows)])
    return rows.map((p) => ({
      id: p.id, purpose: p.purpose, amount: p.amount, currency: p.currency, status: p.status, provider: p.provider, provider_order_id: p.provider_order_id,
      provider_payment_id: p.provider_payment_id, exception: p.exception, resolution_note: p.resolution_note, paid_at: p.paid_at, created_at: p.created_at,
      member: people.find((x) => x.user_id === p.user_id)?.display_name, refund_id: details.get(p.id).refund?.id ?? null, refund_status: details.get(p.id).refund_status,
    }))
  },
}))

a.get('/admin/payment-events', { summary: 'Gateway events and how each was handled', permission: 'payments', query: pageQuery, paginated: true }, ({ query }) =>
  paginate('payment_events', {}, query))

a.post('/admin/payments/:id/reconcile', { summary: 'Check this payment with the gateway and apply the result', permission: 'payments', params: idParams }, async ({ req, params }) => {
  const payment = await db.one('payments', { id: params.id })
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
    const row = await tx.change('payments', { id: params.id, exception: { $ne: null } }, { $set: { exception: null, resolution_note: body.reason } })
    if (!row) throw notFound('Payment exception')
    await audit(tx, req, 'payment.resolve_exception', 'payment', row.id, body.reason)
    return { ok: true }
  }))

a.post('/admin/payments/:id/refund', { summary: 'Request a full refund. It must then be approved.', permission: 'payments', status: 201, params: idParams, body: reasonBody },
  ({ req, user, params, body }) => transaction(async (tx) => {
    const row = await requestRefund(tx, params.id, body.reason, user.id)
    if (!row) throw conflict('This payment cannot be refunded, or already has a refund.')
    await audit(tx, req, 'refund.request', 'payment', params.id, body.reason)
    return row
  }))

a.get('/admin/refunds', { summary: 'List refunds', permission: 'payments', query: pageQuery.extend({ status: text(20, 0).optional() }), paginated: true }, ({ query }) =>
  paginate('refunds', where({ status: query.status }), query, {
    map: async (rows) => {
      const payments = await byId('payments', rows.map((x) => x.payment_id))
      const people = await db.find('user_profiles', { user_id: { $in: [...payments.values()].map((p) => p.user_id) } })
      return rows.map((x) => {
        const p = payments.get(x.payment_id)
        return { ...x, member: people.find((u) => u.user_id === p?.user_id)?.display_name, purpose: p?.purpose }
      })
    },
  }))

a.post('/admin/refunds/:id/decision', {
  summary: 'Approve a refund and send it to the gateway, or reject it. Failed refunds can be approved again.', permission: 'payments', params: idParams, body: reasonBody.extend({ approve: z.boolean() }),
}, async ({ req, user, params, body }) => {
  const claimed = await transaction(async (tx) => {
    // Moving to "processing" claims the refund, so two admins cannot both send it.
    const row = await tx.change('refunds', { id: params.id, status: { $in: ['requested', 'failed'] } },
      { $set: { status: body.approve ? 'processing' : 'rejected', processed_by: user.id } })
    if (!row) throw conflict('This refund has already been handled.')
    const payment = await tx.one('payments', { id: row.payment_id })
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
      await db.update('refunds', { id: params.id, status: 'processing' }, { $set: { status: 'failed' } })
      throw conflict('The gateway rejected this refund.', 'REFUND_REJECTED')
    }
    // After a timeout the refund may still have gone through, so retrying could pay twice.
    // It stays in processing until a webhook or a person settles it.
    await flag(db, claimed.payment.id, 'The refund result is unknown. Check the gateway before doing anything else.')
    throw new ApiError(502, 'REFUND_UNKNOWN', 'The gateway did not confirm this refund. Check its dashboard. Do not send it again.')
  }
  await transaction(async (tx) => {
    await lockUser(tx, claimed.payment.user_id)
    await tx.update('refunds', { id: params.id }, { $set: { provider_refund_id: result.refundId } })
    const current = await tx.change('payments', { id: claimed.payment.id }, { $inc: { lock_version: 1 } })
    if (result.processed && current.status !== 'refunded') await completeRefund(tx, current)
  })
  return { status: result.processed ? 'processed' : 'processing' }
})

a.get('/admin/subscriptions', { summary: 'List subscriptions', permission: 'payments', query: pageQuery.extend({ status: text(20, 0).optional() }), paginated: true }, ({ query }) =>
  paginate('subscriptions', where({ status: query.status }), query, {
    map: async (rows) => {
      const [plans, people, payments] = await Promise.all([
        byId('subscription_plans', rows.map((x) => x.plan_id)), db.find('user_profiles', { user_id: { $in: rows.map((x) => x.user_id) } }),
        byId('payments', rows.map((x) => x.payment_id)),
      ])
      return rows.map((x) => ({
        id: x.id, status: x.status, starts_at: x.starts_at, expires_at: x.expires_at, created_at: x.created_at, plan: plans.get(x.plan_id)?.name,
        member: people.find((p) => p.user_id === x.user_id)?.display_name, amount: payments.get(x.payment_id)?.amount, payment_status: payments.get(x.payment_id)?.status,
      }))
    },
  }))
