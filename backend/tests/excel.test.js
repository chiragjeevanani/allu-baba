// The client's Excel sheet of screens and rules (3 Dec 2026).
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { addCelebrity, book, db, gatewayEvent, guest, key, makeSlot, member, set, setup, staff, teardown } from './helpers.js'

let admin
before(async () => {
  await setup()
  admin = await staff('super_admin')
  await set('subscriptions_enabled', true)
  await set('fotd_enabled', true)
  await db.updateMany('subscription_plans', {}, { $set: { is_active: true, benefits: ['A'], terms: 'T' } })
})
after(teardown)

async function subscribe(user) {
  const plan = await db.one('subscription_plans', { key: 'regular' })
  const order = (await user.post('/subscriptions', { plan_id: plan.id, idempotency_key: key() }, 201)).body
  assert.equal(await gatewayEvent(order.payment_id), 'activated')
  return order
}
const future = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

describe('Clubs by category', () => {
  test('each category has its own club, its top stars and popular groups, and counts who is online', async () => {
    const categories = (await guest.get('/club-categories', 200)).body.items
    assert.deepEqual(categories.map((c) => c.name), ['Hero', 'Heroine', 'Influencer', 'Director', 'Music Director', 'Singer', 'Dancer', 'Producer', 'Comedian', 'Villain', 'YouTuber', 'Movie Lovers'])
    assert.ok(categories.every((c) => c.club_id))
    const hero = categories[0]
    // An official club for a hero shows under Top.
    const star = await addCelebrity('Top Hero', 'actor')
    const official = (await admin.post('/admin/clubs', { celebrity_id: star.id, name: 'Top Hero Fans', description: 'The official club' }, 201)).body
    await db.update('fan_clubs', { id: official.id }, { $set: { category_id: hero.id } })
    const fan = await member('Hero Fan')
    await fan.put(`/fan-clubs/${hero.club_id}/membership`, {}, 200)
    await fan.put(`/fan-clubs/${official.id}/membership`, {}, 200)
    const page = (await fan.get(`/club-categories/${hero.id}`, 200)).body
    assert.equal(page.club.membership.status, 'active')
    assert.deepEqual(page.top.map((c) => c.star.name), ['Top Hero'])
    assert.equal(page.member_count, 1)
    assert.equal(page.online_count, 1) // the fan was just active
    await fan.post('/posts', { body: 'Hero worship', club_id: hero.club_id }, 201)
    assert.equal((await guest.get(`/club-categories/${hero.id}/posts`, 200)).body.items[0].body, 'Hero worship')
    assert.equal((await guest.get(`/fan-clubs?category_id=${hero.id}`, 200)).body.items.length, 2)
  })
  test('only members with a plan can ask to create a club', async () => {
    await set('club_creation_requires_subscription', true)
    const user = await member('Club Maker')
    const club = { name: 'Dance Floor Fans', description: 'For everyone who loves film dances.', category: 'topic' }
    assert.equal((await user.post('/fan-clubs', club, 403)).body.error.code, 'SUBSCRIPTION_REQUIRED')
    await subscribe(user)
    const categoryId = (await guest.get('/club-categories', 200)).body.items.find((c) => c.name === 'Dancer').id
    await user.post('/fan-clubs', { ...club, category_id: categoryId }, 201)
    assert.equal((await db.one('fan_clubs', { name: 'Dance Floor Fans' })).category_id, categoryId)
    await set('club_creation_requires_subscription', false)
  })
})

describe('Film jobs', () => {
  test('posting needs a plan, contacts are for members with a plan, and so are alerts', async () => {
    await set('job_posting_requires_subscription', true)
    await set('job_contact_requires_subscription', true)
    await set('job_alerts_require_subscription', true)
    const [poster, free, paid] = [await member('Poster'), await member('Free Seeker'), await member('Paid Seeker')]
    const category = (await guest.get('/jobs/categories', 200)).body.items[0]
    for (const who of [free, paid]) await who.patch('/users/me', { job_category_ids: [category.id] }, 200)
    const job = {
      category_id: category.id, title: 'Video editor wanted', organisation: 'Edit House', location: 'Hyderabad', deadline: future(10),
      description: 'We need an editor for a short film shooting next month in the city.', apply_method: 'phone', apply_value: '+91 98765 43210',
    }
    assert.equal((await poster.post('/jobs', job, 403)).body.error.code, 'SUBSCRIPTION_REQUIRED')
    await subscribe(poster)
    await subscribe(paid)
    const { id } = (await poster.post('/jobs', job, 201)).body
    await admin.post(`/admin/jobs/${id}/decision`, { status: 'approved', reason: 'Looks fine' }, 200)
    const seen = async (who) => (await who.get(`/jobs/${id}`, 200)).body
    assert.deepEqual([(await seen(free)).apply_value, (await seen(free)).contact_locked], [null, true])
    assert.deepEqual([(await seen(paid)).apply_value, (await seen(poster)).apply_value], ['+91 98765 43210', '+91 98765 43210'])
    assert.equal((await free.get('/jobs', 200)).body.items.find((x) => x.id === id).apply_value, null)
    const alerted = async (who) => (await who.get('/notifications', 200)).body.items.some((n) => n.type === 'job_match')
    assert.deepEqual([await alerted(free), await alerted(paid)], [false, true])
    for (const name of ['job_posting_requires_subscription', 'job_contact_requires_subscription', 'job_alerts_require_subscription']) await set(name, false)
  })
})

describe('Fan of the Day', () => {
  test('the Fan of the Day gets one discount on a membership, and their Instagram is shown', async () => {
    await set('fotd_subscription_discount_percent', 10)
    const fan = await member('Day Fan', { instagram_url: 'https://www.instagram.com/dayfan' })
    const plan = await db.one('subscription_plans', { key: 'regular' })
    const price = async () => (await fan.get('/subscriptions/plans', 200)).body.items.find((p) => p.id === plan.id).your_price
    assert.equal(await price(), plan.price)
    const slot = await makeSlot({ hours: 1 })
    const booking = (await book(fan, slot)).body
    await gatewayEvent(booking.payment_id)
    assert.equal(await price(), Math.round(plan.price * 0.9))
    const order = await subscribe(fan)
    assert.equal(order.amount, Math.round(plan.price * 0.9))
    assert.equal(await price(), plan.price) // used once
    await db.update('fan_of_day_slots', { id: slot.id }, { $set: { starts_at: new Date(Date.now() - 60_000) } })
    assert.equal((await guest.get('/fan-of-the-day', 200)).body.items.find((x) => x.user_id === fan.id).instagram_url, 'https://www.instagram.com/dayfan')
  })
})

describe('Discover, tickets and banners', () => {
  test("the client's channels and news websites are listed in groups with their free streams, even before every link is added", async () => {
    const tv = (await guest.get('/live-links?kind=tv', 200)).body.items
    assert.deepEqual([...new Set(tv.map((x) => x.group))], ['Hindi entertainment', 'Telugu entertainment'])
    assert.equal(tv.find((x) => x.name === 'ETV Telugu').url, 'https://freetv.studio/channel/ETVTelugu.in')
    assert.equal(tv.find((x) => x.name === 'Star Maa').url, 'https://freetv.studio/channel/StarMaa.in')
    // Sony Entertainment Television has no free stream yet, so it shows as coming soon.
    assert.equal(tv.find((x) => x.name === 'Sony Entertainment Television').url, null)
    assert.equal((await guest.get('/live-links?kind=news', 200)).body.items.length, 21)
    assert.equal((await guest.get('/live-links?kind=website&language=hi', 200)).body.items.length, 10)
  })
  test('booking sites open the member’s city, and banners know where they belong', async () => {
    const providers = (await guest.get('/tickets/providers?city=Hyderabad', 200)).body.items
    assert.deepEqual(providers.map((p) => p.name), ['BookMyShow', 'District', 'TicketNew', 'PVR INOX'])
    assert.equal(providers[0].url, 'https://in.bookmyshow.com/explore/movies-hyderabad')
    assert.equal(providers[2].url, 'https://ticketnew.com/movies/hyderabad')
    await admin.post('/admin/banners', { title: 'Welcome', placement: 'login', is_active: true, sort_order: 1 }, 201)
    await admin.post('/admin/banners', { title: 'New releases', is_active: true, sort_order: 2 }, 201)
    const banners = (await guest.get('/app/bootstrap', 200)).body.banners
    assert.deepEqual(banners.map((b) => [b.title, b.placement]), [['Welcome', 'login'], ['New releases', 'home']])
    const ott = (await guest.get('/ott-platforms', 200)).body.items
    assert.ok(ott.some((p) => p.name === 'Apple TV+') && ott.find((p) => p.name === 'Aha').tagline === 'Telugu Entertainment')
  })
})
