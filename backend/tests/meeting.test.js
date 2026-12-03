// Changes agreed in the client meeting on 30 Nov 2026.
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { addCelebrity, as, db, gatewayEvent, guest, key, member, nextPhone, reason, set, setup, signIn, staff, star, teardown } from './helpers.js'

let admin
before(async () => {
  await setup()
  admin = await staff('super_admin')
  await set('subscriptions_enabled', true)
  await db.updateMany('subscription_plans', {}, { $set: { is_active: true, benefits: ['A'], terms: 'T' } })
})
after(teardown)

async function subscribe(user, planKey) {
  const plan = await db.one('subscription_plans', { key: planKey })
  const order = (await user.post('/subscriptions', { plan_id: plan.id, idempotency_key: key() }, 201)).body
  assert.equal(await gatewayEvent(order.payment_id), 'activated')
}

describe('Signing up', () => {
  test('asks for gender and a star, checks social links, and joins the star\'s club', async () => {
    const api = as((await signIn(nextPhone())).body.accessToken)
    const base = { display_name: 'New Fan', preferred_language: 'en', accept_terms: true }
    await api.post('/users/me/onboarding', base, 400)
    await api.post('/users/me/onboarding', { ...base, gender: 'female', fan_of_celebrity_id: star.id, instagram_url: 'https://evil.com/me' }, 400)
    const loner = await addCelebrity('No Club Star')
    assert.equal((await api.post('/users/me/onboarding', { ...base, gender: 'female', fan_of_celebrity_id: loner.id }, 400)).body.error.code, 'NO_FAN_CLUB')
    const me = (await api.post('/users/me/onboarding', {
      ...base, gender: 'female', fan_of_celebrity_id: star.id, instagram_url: 'https://www.instagram.com/newfan', youtube_url: '',
    }, 200)).body
    assert.deepEqual([me.fan_of.name, me.instagram_url, me.youtube_url], ['Signup Star', 'https://www.instagram.com/newfan', null])
    assert.equal(me.preferred_language, 'en')
    const club = (await api.get(`/fan-clubs/${star.club}`, 200)).body
    assert.equal(club.membership.status, 'active')
    const choices = (await guest.get('/celebrities?fan_club=true', 200)).body.items.map((c) => c.id)
    assert.ok(choices.includes(star.id) && !choices.includes(loner.id))
    const profile = (await guest.get(`/profiles/${me.id}`, 200)).body
    assert.equal(profile.links.instagram, 'https://www.instagram.com/newfan')
  })
  test('admins create official clubs, and fans of that star are added', async () => {
    const other = await addCelebrity('Second Star', 'actress')
    const fan = await member()
    await db.update('user_profiles', { user_id: fan.id }, { $set: { fan_of_celebrity_id: other.id } })
    const made = (await admin.post('/admin/clubs', { celebrity_id: other.id, name: 'Second Star Fans', description: 'The official club' }, 201)).body
    assert.equal(made.joined, 1)
    await admin.post('/admin/clubs', { celebrity_id: other.id, name: 'Another Official Club', description: 'A second official club' }, 409)
    const official = (await fan.get(`/fan-clubs/${made.id}`, 200)).body
    assert.equal(official.membership.status, 'active')
    assert.equal(official.is_official, true) // the apps show the official badge from this
  })
})

describe('Fan club members', () => {
  before(() => set('club_posting_requires_subscription', true))
  after(() => set('club_posting_requires_subscription', false))

  test('only members with a plan can post, and only subscribers get animated reactions', async () => {
    const fan = await member()
    assert.equal((await fan.get(`/fan-clubs/${star.club}`, 200)).body.viewer.can_post, false)
    assert.equal((await fan.post('/posts', { body: 'hello', club_id: star.club }, 403)).body.error.code, 'SUBSCRIPTION_REQUIRED')
    const post = (await fan.post('/posts', { body: 'my own post' }, 201)).body
    assert.equal((await fan.put(`/reactions/post/${post.id}`, { reaction: 'blockbuster' }, 403)).body.error.code, 'SUBSCRIPTION_REQUIRED')
    await subscribe(fan, 'regular')
    assert.equal((await fan.get(`/fan-clubs/${star.club}`, 200)).body.viewer.can_post, true)
    await fan.post('/posts', { body: 'hello club', club_id: star.club }, 201)
    await fan.put(`/reactions/post/${post.id}`, { reaction: 'blockbuster' }, 204)
  })
  test('super members can hide posts, the author can appeal, and club admins can restore them', async () => {
    const [writer, keeper, regular] = [await member('Writer'), await member('Keeper'), await member('Regular')]
    await subscribe(writer, 'regular')
    await subscribe(regular, 'regular')
    await subscribe(keeper, 'super')
    const post = (await writer.post('/posts', { body: 'rival fans post', club_id: star.club }, 201)).body
    const own = (await keeper.post('/posts', { body: 'mine', club_id: star.club }, 201)).body
    assert.equal((await keeper.get(`/fan-clubs/${star.club}`, 200)).body.viewer.can_hide, true)
    await regular.post(`/fan-clubs/${star.club}/posts/${post.id}/super-hide`, { reason }, 403)
    await keeper.post(`/fan-clubs/${star.club}/posts/${own.id}/super-hide`, { reason }, 403)
    await keeper.post(`/fan-clubs/${star.club}/posts/${post.id}/super-hide`, { reason }, 200)
    await regular.get(`/posts/${post.id}`, 404)
    const { items: [decision] } = (await writer.get('/reports/decisions', 200)).body
    const appeal = (await writer.post(`/reports/decisions/${decision.id}/appeal`, { message: 'This was a fair fan post' }, 201)).body
    await admin.post(`/admin/appeals/${appeal.id}/decision`, { overturn: true, reason }, 200)
    await regular.get(`/posts/${post.id}`, 200)
    // A club admin can bring back what a super member hid.
    await keeper.post(`/fan-clubs/${star.club}/posts/${post.id}/super-hide`, { reason }, 200)
    const clubAdmin = await member('Club Admin')
    await db.update('fan_club_members', { club_id: star.club, user_id: clubAdmin.id }, { $set: { role: 'admin', permissions: ['content'] } })
    assert.equal((await clubAdmin.get(`/fan-clubs/${star.club}/hidden-posts`, 200)).body.items.length, 1)
    await clubAdmin.post(`/fan-clubs/${star.club}/posts/${post.id}/moderate`, { action: 'restore', reason }, 200)
    const adminPost = (await clubAdmin.post('/posts', { body: 'from the admin', club_id: star.club }, 201)).body
    await keeper.post(`/fan-clubs/${star.club}/posts/${adminPost.id}/super-hide`, { reason }, 403)
  })
})

describe('Content from the team', () => {
  test('news can be written by the team, and outside news stays short', async () => {
    const item = (await admin.post('/admin/news', { title: 'Our own story about release week', category: 'update', summary: 'x'.repeat(2000) }, 201)).body
    await admin.post(`/admin/news/${item.id}/submit`, {}, 200)
    await admin.post(`/admin/news/${item.id}/decision`, { status: 'published', reason }, 200)
    assert.equal((await guest.get(`/news/${item.id}`, 200)).body.publisher, 'ALLU BABA')
    const source = (await admin.post('/admin/news-sources', { name: 'Outside Desk', domains: ['outside.example'] }, 201)).body
    const long = { source_id: source.id, source_url: 'https://outside.example/a', title: 'Copied story from outside', category: 'update', summary: 'x'.repeat(900) }
    await admin.post('/admin/news', long, 400)
    await admin.post('/admin/news', { ...long, source_url: undefined }, 400)
  })
  test('YouTube shortcuts and free live links', async () => {
    await admin.post('/admin/youtube-shortcuts', { title: 'Trailers', url: 'https://evil.com/trailers' }, 400)
    await admin.post('/admin/youtube-shortcuts', { title: 'Latest trailers', url: 'https://www.youtube.com/results?search_query=telugu+trailers' }, 201)
    await admin.post('/admin/live-links', { kind: 'fm', name: 'City FM', url: 'http://radio.example' }, 400)
    await admin.post('/admin/live-links', { kind: 'fm', name: 'City FM', url: 'https://radio.example/live' }, 201)
    await admin.post('/admin/live-links', { kind: 'tv', name: 'Free TV', url: 'https://tv.example/live', language: 'te' }, 201)
    assert.equal((await guest.get('/youtube/shortcuts', 200)).body.items[0].title, 'Latest trailers')
    // The client's starting list (Radio Garden, TV and news channels, film news websites) is there too.
    assert.deepEqual((await guest.get('/live-links?kind=fm', 200)).body.items.map((l) => l.name), ['City FM', 'Radio Garden – Hyderabad'])
    const all = (await guest.get('/live-links', 200)).body.items
    assert.ok(all.some((l) => l.name === 'Free TV') && all.some((l) => l.kind === 'website' && l.name === '123telugu'))
  })
})
