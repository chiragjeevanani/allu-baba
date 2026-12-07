// The client's UI notes of 7 Dec 2026: polls, film reviews, editing posts and posts in your own language first.
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { db, gatewayEvent, guest, key, member, set, setup, staff, teardown } from './helpers.js'

let admin
before(async () => {
  await setup()
  admin = await staff('super_admin')
  await set('post_moderation_mode', 'auto')
  await set('subscriptions_enabled', true)
  await db.updateMany('subscription_plans', {}, { $set: { is_active: true, benefits: ['A'], terms: 'T' } })
})
after(teardown)

describe('Create Post', () => {
  test('a poll takes one vote per member, which they can change', async () => {
    const [author, fan, other] = [await member('Poll Author'), await member('Poll Fan'), await member('Poll Other')]
    await author.post('/posts', { poll: { question: 'Best song?', options: ['Only one'] } }, 400)
    const post = (await author.post('/posts', { body: 'Vote now', poll: { question: 'Best song?', options: ['Title song', 'Mass song'] } }, 201)).body
    assert.equal(post.kind, 'poll')
    assert.deepEqual([post.poll.question, post.poll.total, post.poll.my_vote], ['Best song?', 0, null])
    const [first, second] = post.poll.options
    let shown = (await fan.put(`/posts/${post.id}/vote`, { option_id: first.id }, 200)).body
    assert.deepEqual([shown.poll.total, shown.poll.my_vote], [1, first.id])
    await other.put(`/posts/${post.id}/vote`, { option_id: first.id }, 200)
    shown = (await fan.put(`/posts/${post.id}/vote`, { option_id: second.id }, 200)).body
    assert.deepEqual(shown.poll.options.map((o) => o.votes), [1, 1])
    assert.equal((await guest.get(`/posts/${post.id}`, 200)).body.poll.my_vote, null)
    await fan.put(`/posts/${post.id}/vote`, { option_id: 'not-an-option' }, 400)
  })

  test('a film review needs a movie and 1 to 5 stars', async () => {
    const author = await member('Reviewer')
    const movie = await db.insert('movies', { title: 'Review Film', title_te: '', status: 'published', is_active: true })
    await author.post('/posts', { body: 'Loved it', rating: 4 }, 400)
    await author.post('/posts', { body: 'Loved it', rating: 6, movie_id: movie.id }, 400)
    const post = (await author.post('/posts', { body: 'Loved it', rating: 4, movie_id: movie.id }, 201)).body
    assert.deepEqual([post.kind, post.rating, post.movie.id], ['review', 4, movie.id])
    const edited = (await author.patch(`/posts/${post.id}`, { rating: 5 }, 200)).body
    assert.equal(edited.rating, 5)
  })

  test('authors can edit their posts, which are marked as edited and get new hashtags', async () => {
    const [author, someone] = [await member('Editor Fan'), await member('Not The Author')]
    const post = (await author.post('/posts', { body: 'First try #old' }, 201)).body
    assert.equal(post.edited_at, null)
    await someone.patch(`/posts/${post.id}`, { body: 'Hacked' }, 404)
    const edited = (await author.patch(`/posts/${post.id}`, { body: 'Fixed it #new' }, 200)).body
    assert.equal(edited.body, 'Fixed it #new')
    assert.ok(edited.edited_at)
    const tags = await db.distinct('post_hashtags', 'tag', { post_id: post.id })
    assert.deepEqual(tags, ['new'])
    await author.patch(`/posts/${post.id}`, { body: '' }, 400)
  })
})

describe('Home in your language', () => {
  test('posts know their language, and the feed puts the member’s language first', async () => {
    const author = await member('Language Author')
    const telugu = (await author.post('/posts', { body: 'సినిమా చాలా బాగుంది' }, 201)).body
    const english = (await author.post('/posts', { body: 'What a film' }, 201)).body
    assert.deepEqual([telugu.language, english.language], ['te', 'en'])
    const order = async (language) => (await guest.get(`/posts?feed=latest&language=${language}&limit=50`, 200)).body.items.map((p) => p.id)
    const te = await order('te')
    assert.ok(te.indexOf(telugu.id) < te.indexOf(english.id))
    const en = await order('en')
    assert.ok(en.indexOf(english.id) < en.indexOf(telugu.id))
  })
})

describe('Promo codes', () => {
  test('admins make codes; members see the price, use a code once, and the plan lasts as long as the code says', async () => {
    const regular = await db.one('subscription_plans', { key: 'regular' })
    await admin.post('/admin/promo-codes', { code: 'nothing' }, 400)
    const trial = (await admin.post('/admin/promo-codes', { code: 'trial1', description: 'Three months for ₹1', amount_off: 100_000, validity_days: 90, plan_key: 'regular', max_uses: 2 }, 201)).body
    assert.equal(trial.code, 'TRIAL1')
    await admin.post('/admin/promo-codes', { code: 'TRIAL1', percent_off: 10 }, 409)
    const fan = await member('Promo Fan')
    const superPlan = await db.one('subscription_plans', { key: 'super' })
    assert.equal((await fan.post('/subscriptions/promo', { plan_id: superPlan.id, code: 'trial1' }, 400)).body.error.code, 'PROMO_OTHER_PLAN')
    assert.equal((await fan.post('/subscriptions/promo', { plan_id: regular.id, code: 'NOPE' }, 400)).body.error.code, 'PROMO_INVALID')
    assert.deepEqual((await fan.post('/subscriptions/promo', { plan_id: regular.id, code: 'trial1' }, 200)).body, { code: 'TRIAL1', description: 'Three months for ₹1', price: 100, validity_days: 90 })
    const order = (await fan.post('/subscriptions', { plan_id: regular.id, idempotency_key: key(), promo_code: 'trial1' }, 201)).body
    assert.equal(order.amount, 100)
    assert.equal(await gatewayEvent(order.payment_id), 'activated')
    const plan = (await fan.get('/subscriptions/me', 200)).body.current
    const days = Math.round((new Date(plan.expires_at) - new Date(plan.starts_at)) / 86_400_000)
    assert.equal(days, 90)
    assert.equal((await fan.post('/subscriptions/promo', { plan_id: regular.id, code: 'trial1' }, 400)).body.error.code, 'PROMO_USED')
    const listed = (await admin.get('/admin/promo-codes', 200)).body.items.find((p) => p.code === 'TRIAL1')
    assert.equal(listed.used, 1)
  })
})
