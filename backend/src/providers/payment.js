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

const LINK_EVENTS = { 'payment_link.paid': 'paid', 'payment_link.cancelled': 'cancelled', 'payment_link.expired': 'cancelled' }
const OTHER_EVENTS = { 'refund.processed': 'refunded', 'refund.failed': 'refund_failed', 'payment.dispute.created': 'disputed' }

const razorpay = {
  name: 'razorpay',
  async createOrder({ id, amount, currency, description, expiresAt }) {
    const link = await razorpayCall('/payment_links', {
      method: 'POST',
      body: JSON.stringify({
        amount, currency, accept_partial: false, reference_id: id, description,
        ...(expiresAt && { expire_by: Math.floor(expiresAt.getTime() / 1000) }),
        ...(config.PAYMENT_RETURN_URL && { callback_url: config.PAYMENT_RETURN_URL, callback_method: 'get' }),
      }),
    })
    return { orderId: link.id, checkoutUrl: link.short_url }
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
      orderId: link?.id,
      providerPaymentId: payment?.id ?? refund?.payment_id ?? dispute?.payment_id,
      amount: refund?.amount ?? payment?.amount,
      currency: refund?.currency ?? payment?.currency,
      refundId: refund?.id,
    }
  },
  async fetchOrder(orderId) {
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
