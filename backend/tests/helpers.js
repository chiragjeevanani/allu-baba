import assert from 'node:assert/strict'
import request from 'supertest'
import { app } from '../src/app.js'
import { db, pool } from '../src/db/index.js'
import { migrate } from '../src/db/migrate.js'
import { randomToken } from '../src/lib/util.js'
import { applyEvent } from '../src/modules/payments.js'

export { app, db, request }
export const base = '/api/v1'

/** Every new member must choose a star with an official fan club. Tests use this one. */
export const star = {}

export async function setup() {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public')
  await migrate()
  const { id: creator } = await db.one("INSERT INTO users (phone, referral_code) VALUES ('+910000000000', 'TESTSTAR') RETURNING id")
  await db.query("INSERT INTO user_profiles (user_id, username) VALUES ($1, 'test_creator')", [creator])
  star.id = (await db.one("INSERT INTO celebrities (name, profession) VALUES ('Signup Star', 'actor') RETURNING id")).id
  star.club = (await db.one(
    "INSERT INTO fan_clubs (name, description, category, celebrity_id, status, is_official, created_by) VALUES ('Signup Star Fans', 'Official club for tests', 'celebrity', $1, 'approved', true, $2) RETURNING id",
    [star.id, creator])).id
  // Older tests post in clubs without a plan. The subscription rule has its own tests.
  await set('club_posting_requires_subscription', false)
}
export const teardown = () => pool.end()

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
  await db.query('DELETE FROM otp_challenges') // keeps OTP limits from affecting unrelated tests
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
  await db.query('INSERT INTO user_roles (user_id, role, scopes) VALUES ($1,$2,$3)', [user.id, role, scopes])
  const { body } = await signIn(user.phone, 'admin')
  return { ...as(body.accessToken, 'admin'), id: user.id, user }
}

export const set = (name, value) => db.query('UPDATE app_settings SET value = $2 WHERE key = $1', [name, JSON.stringify(value)])

/** Sends a gateway event the same way a verified webhook would. */
export async function gatewayEvent(paymentId, type = 'paid', changes = {}) {
  const p = await db.one('SELECT * FROM payments WHERE id = $1', [paymentId])
  return applyEvent('mock', {
    eventId: `${type}:${paymentId}`, type, orderId: p.provider_order_id, providerPaymentId: `pay_${paymentId}`, amount: p.amount, currency: 'INR', ...changes,
  })
}

export const reason = 'Test decision'
export async function makeSlot({ hours = 100, price = 50000 } = {}) {
  const start = new Date(Date.now() + hours * 3_600_000)
  return db.one('INSERT INTO fan_of_day_slots (slot_date, label, starts_at, ends_at, price) VALUES ($1,$2,$3,$4,$5) RETURNING *',
    [start.toISOString().slice(0, 10), key().slice(0, 20), start, new Date(start.getTime() + 86_400_000), price])
}
export const book = (user, slot, idempotencyKey = key()) =>
  user.post('/fan-of-the-day/bookings', { slot_id: slot.id, accept_rules: true, idempotency_key: idempotencyKey })
