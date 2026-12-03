import { config } from '../config.js'
import { ApiError, badRequest, callProvider, hmac, randomToken, safeEqual } from '../lib/util.js'

/*
 * Adapter contract:
 *   createOrder({ id, amount, currency, description, expiresAt }) → { orderId, checkoutUrl }
 *   parseWebhook(rawBody, headers) → event. Throws when the signature is wrong.
 *   fetchOrder(orderId) → event, used for reconciliation
 *   refund(providerPaymentId, amount, reference) → { refundId, processed }
 * Event: { eventId, type: paid|failed|cancelled|refunded|refund_failed|disputed|ignored,
 *          orderId, providerPaymentId, amount, currency, refundId }
 */

const auth = () => `Basic ${Buffer.from(`${config.RAZORPAY_KEY_ID}:${config.RAZORPAY_KEY_SECRET}`).toString('base64')}`
const razorpayCall = (path, options = {}) =>
  callProvider('The payment gateway', `https://api.razorpay.com/v1${path}`, { ...options, headers: { authorization: auth(), 'content-type': 'application/json' } })

// order.paid is for in-app checkout. The payment_link events are for links made before 3 Dec 2026.
const LINK_EVENTS = { 'order.paid': 'paid', 'payment_link.paid': 'paid', 'payment_link.cancelled': 'cancelled', 'payment_link.expired': 'cancelled' }
const OTHER_EVENTS = { 'refund.processed': 'refunded', 'refund.failed': 'refund_failed', 'payment.dispute.created': 'disputed' }

/** The paid payment of an order. A payment that is only authorized is captured here, in case the account doesn't capture automatically. */
async function fetchCheckoutOrder(orderId) {
  const order = await razorpayCall(`/orders/${encodeURIComponent(orderId)}`)
  const payments = (await razorpayCall(`/orders/${encodeURIComponent(orderId)}/payments`)).items ?? []
  let paid = payments.find((p) => p.status === 'captured')
  const authorized = payments.find((p) => p.status === 'authorized' && p.amount === order.amount)
  if (!paid && authorized) {
    paid = await razorpayCall(`/payments/${encodeURIComponent(authorized.id)}/capture`, {
      method: 'POST', body: JSON.stringify({ amount: authorized.amount, currency: authorized.currency }),
    })
  }
  return {
    eventId: `reconcile:${orderId}:${paid ? 'paid' : order.status}`,
    type: paid?.status === 'captured' ? 'paid' : 'ignored',
    orderId, providerPaymentId: paid?.id, amount: paid?.amount, currency: paid?.currency,
  }
}

const razorpay = {
  name: 'razorpay',
  // An order, paid with Razorpay Checkout inside the app or on the website. There is no page to open.
  async createOrder({ id, amount, currency, description }) {
    const order = await razorpayCall('/orders', {
      method: 'POST',
      body: JSON.stringify({ amount, currency, receipt: id, notes: { payment_id: id, description: description.slice(0, 250) } }),
    })
    return { orderId: order.id, checkoutUrl: null }
  },
  parseWebhook(raw, headers) {
    if (!safeEqual(hmac(raw, config.RAZORPAY_WEBHOOK_SECRET), headers['x-razorpay-signature'] ?? '')) {
      throw badRequest('Invalid webhook signature.', 'INVALID_SIGNATURE')
    }
    const body = JSON.parse(raw)
    const link = body.payload?.payment_link?.entity
    const payment = body.payload?.payment?.entity
    const refund = body.payload?.refund?.entity
    const dispute = body.payload?.dispute?.entity
    return {
      // The signed body identifies the event, so a forged event-id header cannot replay a payment.
      eventId: hmac(raw, 'razorpay-event'),
      type: LINK_EVENTS[body.event] ?? OTHER_EVENTS[body.event] ?? 'ignored',
      orderId: link?.id ?? body.payload?.order?.entity?.id,
      providerPaymentId: payment?.id ?? refund?.payment_id ?? dispute?.payment_id,
      amount: refund?.amount ?? payment?.amount,
      currency: refund?.currency ?? payment?.currency,
      refundId: refund?.id,
    }
  },
  async fetchOrder(orderId) {
    if (orderId.startsWith('order_')) return fetchCheckoutOrder(orderId)
    const link = await razorpayCall(`/payment_links/${encodeURIComponent(orderId)}`)
    const payment = (link.payments ?? []).find((p) => p.status === 'captured')
    return {
      eventId: `reconcile:${orderId}:${link.status}`,
      type: link.status === 'paid' && payment ? 'paid' : ['cancelled', 'expired'].includes(link.status) ? 'cancelled' : 'ignored',
      orderId, providerPaymentId: payment?.payment_id, amount: payment?.amount ?? link.amount_paid, currency: link.currency,
    }
  },
  async refund(providerPaymentId, amount, reference) {
    const r = await razorpayCall(`/payments/${encodeURIComponent(providerPaymentId)}/refund`, {
      method: 'POST', body: JSON.stringify({ amount, receipt: reference, notes: { reference } }),
    })
    return { refundId: r.id, processed: r.status === 'processed' }
  },
}

// Development only. Events go through the same signature check and handler as real ones.
const mock = {
  name: 'mock',
  async createOrder({ id }) {
    return { orderId: `mock_${id}`, checkoutUrl: `${config.PUBLIC_API_URL}/api/v1/payments/mock-checkout/mock_${id}` }
  },
  sign: (raw) => hmac(raw, config.HASH_SECRET),
  parseWebhook(raw, headers) {
    if (!safeEqual(mock.sign(raw), headers['x-mock-signature'] ?? '')) throw badRequest('Invalid webhook signature.', 'INVALID_SIGNATURE')
    return JSON.parse(raw)
  },
  async fetchOrder(orderId) { return { eventId: `reconcile:${orderId}`, type: 'ignored', orderId } },
  async refund() { return { refundId: `mockrfnd_${randomToken().slice(0, 12)}`, processed: true } },
}

const adapters = { razorpay, mock }
export const paymentsAvailable = config.PAYMENT_PROVIDER !== 'none'
export const mockPayments = config.PAYMENT_PROVIDER === 'mock' && (!config.isProduction || config.demo) ? mock : null
export function gateway() {
  const adapter = adapters[config.PAYMENT_PROVIDER]
  if (!adapter) throw new ApiError(503, 'PAYMENTS_UNAVAILABLE', 'Payments are not available yet.')
  return adapter
}
