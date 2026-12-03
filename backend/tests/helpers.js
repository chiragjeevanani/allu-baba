import assert from 'node:assert/strict'
import request from 'supertest'
import { app } from '../src/app.js'
import { config } from '../src/config.js'
import { client, close, connect, db, transaction } from '../src/db/index.js'
import { setup as setupDb } from '../src/db/setup.js'
import { randomToken } from '../src/lib/util.js'
import { createAccount } from '../src/modules/auth.js'
import { applyEvent } from '../src/modules/payments.js'

export { app, db, request }
export const base = '/api/v1'
export const ago = (ms) => new Date(Date.now() - ms)
export const MINUTE = 60_000

/** Every new member must choose a star with an official fan club. Tests use this one. */
export const star = {}

/** A celebrity added straight to the database, as the admin panel would. */
export const addCelebrity = (name, profession = 'actor') => db.insert('celebrities', {
  name, name_te: '', profession, bio: '', photo_media_id: null, image_rights: '', is_active: true,
})

export async function setup() {
  await connect()
  await client.db(config.MONGODB_DB).dropDatabase()
  await setupDb()
  const creator = await transaction((tx) => createAccount(tx, '+910000000000'))
  star.id = (await addCelebrity('Signup Star')).id
  star.club = (await db.insert('fan_clubs', {
    name: 'Signup Star Fans', name_key: 'signup star fans', official_key: star.id, description: 'Official club for tests', rules: '', category: 'celebrity',
    celebrity_id: star.id, movie_id: null, cover_media_id: null, visibility: 'public', status: 'approved', is_official: true,
    review_reason: null, reviewed_by: null, reviewed_at: null, created_by: creator.id,
  })).id
  // Older tests post in clubs without a plan. The subscription rule has its own tests.
  await set('club_posting_requires_subscription', false)
  await set('club_creation_requires_subscription', false)
  await set('job_posting_requires_subscription', false)
  await set('job_contact_requires_subscription', false)
  await set('job_alerts_require_subscription', false)
}
export const teardown = () => close()

let counter = 10_000_000
export const nextPhone = () => `+9198${String(counter++)}`
export const key = () => randomToken()

export function as(token, client = 'android') {
  const call = (method) => async (path, body, status) => {
    let req = request(app)[method](base + path).set('x-client', client)
    if (token) req = req.set('authorization', `Bearer ${token}`)
    const res = await (body === undefined || body === null ? req : req.send(body))
    if (status) assert.equal(res.status, status, `${method.toUpperCase()} ${path} returned ${res.status}: ${JSON.stringify(res.body)}`)
    return res
  }
  return { get: (path, status) => call('get')(path, null, status), post: call('post'), put: call('put'), patch: call('patch'), del: call('delete') }
}
export const guest = as(null)

export async function signIn(phone, client = 'android', extra = {}) {
  const sent = await as(null, client).post('/auth/otp/request', { phone }, 200)
  const res = await as(null, client).post('/auth/otp/verify', { challengeId: sent.body.challengeId, code: '123456', ...extra }, 200)
  await db.removeMany('otp_challenges', {}) // keeps OTP limits from affecting unrelated tests
  return res
}

export async function member(name = 'Fan', profile = {}, device = {}) {
  const phone = nextPhone()
  const { body } = await signIn(phone, 'android', device)
  const api = as(body.accessToken)
  const me = (await api.post('/users/me/onboarding', { display_name: name, preferred_language: 'en', gender: 'undisclosed', fan_of_celebrity_id: star.id, accept_terms: true, ...profile }, 200)).body
  return { ...api, id: me.id, me, phone, token: body.accessToken, refreshToken: body.refreshToken }
}

export async function staff(role, scopes = []) {
  const user = await member(`Staff ${role}`)
  await db.insert('user_roles', { user_id: user.id, role, scopes, granted_by: null })
  const { body } = await signIn(user.phone, 'admin')
  return { ...as(body.accessToken, 'admin'), id: user.id, user }
}

export const set = (name, value) => db.update('app_settings', { key: name }, { $set: { value } })

/** Sends a gateway event the same way a verified webhook would. */
export async function gatewayEvent(paymentId, type = 'paid', changes = {}) {
  const p = await db.one('payments', { id: paymentId })
  return applyEvent('mock', {
    eventId: `${type}:${paymentId}`, type, orderId: p.provider_order_id, providerPaymentId: `pay_${paymentId}`, amount: p.amount, currency: 'INR', ...changes,
  })
}

export const reason = 'Test decision'
export async function makeSlot({ hours = 100, price = 50000 } = {}) {
  const start = new Date(Date.now() + hours * 3_600_000)
  return db.insert('fan_of_day_slots', {
    slot_date: start.toISOString().slice(0, 10), label: key().slice(0, 20), starts_at: start, ends_at: new Date(start.getTime() + 86_400_000), price, is_active: true,
  })
}
export const book = (user, slot, idempotencyKey = key()) =>
  user.post('/fan-of-the-day/bookings', { slot_id: slot.id, accept_rules: true, idempotency_key: idempotencyKey })

/** Makes every sign-in code for this phone two minutes older, to get past the cooldown. */
export const olderCodes = (phone) => db.updateMany('otp_challenges', { phone }, [{ $set: { created_at: { $subtract: ['$created_at', 2 * MINUTE] } } }])
