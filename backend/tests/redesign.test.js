// The registration form and home page the client sent on 2 Dec 2026.
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { addCelebrity, as, db, gatewayEvent, guest, key, member, nextPhone, set, setup, signIn, staff, star, teardown } from './helpers.js'

let admin
before(async () => {
  await setup()
  admin = await staff('super_admin')
  await set('subscriptions_enabled', true)
  await db.updateMany('subscription_plans', {}, { $set: { is_active: true, benefits: ['A'], terms: 'T' } })
})
after(teardown)

async function subscribe(user) {
  const plan = await db.one('subscription_plans', { key: 'regular' })
  const order = (await user.post('/subscriptions', { plan_id: plan.id, idempotency_key: key() }, 201)).body
  assert.equal(await gatewayEvent(order.payment_id), 'activated')
}
const designation = async (k) => (await guest.get('/designations', 200)).body.items.find((d) => d.name === k)

describe('Registration', () => {
  test('saves every field on the form, in Hindi too', async () => {
    const director = await addCelebrity('Form Director', 'director')
    const [movie, genre, category] = [
      (await admin.post('/admin/movies', { title: 'Form Movie', language: 'te' }, 201)).body,
      await db.one('genres', { name: 'Comedy' }),
      await db.one('job_categories', { name: 'Acting' }),
    ]
    const fan = await designation('Fan')
    const api = as((await signIn(nextPhone())).body.accessToken)
    const me = (await api.post('/users/me/onboarding', {
      display_name: 'Shaik', username: 'Shaik123', designation_id: fan.id, city: 'Visakhapatnam', show_city: true, is_private: true,
      preferred_language: 'hi', gender: 'male', fan_of_celebrity_id: star.id, instagram_url: 'https://www.instagram.com/shaik', youtube_url: '',
      celebrity_ids: [director.id], movie_ids: [movie.id], genre_ids: [genre.id], job_category_ids: [category.id], interests: ['Dubbing', 'Editing'], accept_terms: true,
    }, 200)).body
    assert.deepEqual(
      [me.username, me.designation.name, me.city, me.is_private, me.preferred_language, me.interests, me.job_category_ids],
      ['shaik123', 'Fan', 'Visakhapatnam', true, 'hi', ['Dubbing', 'Editing'], [category.id]],
    )
    assert.deepEqual(me.favourite_celebrities.map((x) => x.name), ['Form Director', 'Signup Star'])
    assert.deepEqual([me.favourite_movies[0].name, me.favourite_genres[0].name], ['Form Movie', 'Comedy'])
  })
  test('President and Leader designations need a plan, and members can be filtered by designation', async () => {
    const president = await designation('Fan Area President')
    assert.equal(president.subscribers_only, true)
    const user = await member('Would Be President')
    assert.equal((await user.patch('/users/me', { designation_id: president.id }, 403)).body.error.code, 'SUBSCRIPTION_REQUIRED')
    await subscribe(user)
    assert.equal((await user.patch('/users/me', { designation_id: president.id }, 200)).body.designation.name, 'Fan Area President')
    const found = (await guest.get(`/profiles?designation_id=${president.id}`, 200)).body.items
    assert.deepEqual(found.map((x) => [x.id, x.designation.name, x.verified]), [[user.id, 'Fan Area President', true]])
    const listed = (await admin.get(`/admin/users?designation_id=${president.id}`, 200)).body.items
    assert.deepEqual(listed.map((x) => [x.id, x.designation]), [[user.id, 'Fan Area President']])
    // Admins can add their own designations. Removing one clears it from profiles.
    const made = (await admin.post('/admin/designations', { name: 'Dubbing Artist', subscribers_only: false, is_active: true }, 201)).body
    await user.patch('/users/me', { designation_id: made.id }, 200)
    await admin.del(`/admin/designations/${made.id}`, null, 204)
    assert.equal((await user.get('/users/me', 200)).body.designation, null)
  })
})

describe('Home', () => {
  test('posts show verified fans, follow state, shares and the top reactions', async () => {
    const [author, viewer, other] = [await member('Verified Author'), await member('Viewer'), await member('Other')]
    await subscribe(author)
    const post = (await author.post('/posts', { body: 'Trending now #home' }, 201)).body
    await viewer.put(`/reactions/post/${post.id}`, { reaction: 'fire' }, 204)
    await other.put(`/reactions/post/${post.id}`, { reaction: 'fire' }, 204)
    await author.put(`/reactions/post/${post.id}`, { reaction: 'like' }, 204)
    for (const who of [viewer, viewer, other]) await who.post(`/posts/${post.id}/shares`, {}, 200)
    assert.equal((await guest.post(`/posts/${post.id}/shares`, {}, 200)).body.share_count, 2) // guests aren't counted
    let shown = (await viewer.get(`/posts/${post.id}`, 200)).body
    assert.deepEqual([shown.author.verified, shown.author.follow_status, shown.share_count, shown.top_reactions], [true, null, 2, ['fire', 'like']])
    await viewer.put(`/follows/${author.id}`, {}, 200)
    shown = (await viewer.get(`/posts/${post.id}`, 200)).body
    assert.equal(shown.author.follow_status, 'accepted')
    const trending = (await guest.get('/posts?feed=trending', 200)).body.items
    assert.equal(trending[0].id, post.id)
    assert.ok((await guest.get('/posts/trending', 200)).body.items.some((t) => t.tag === 'home'))
  })
  test('the fan club strip has a picture for each club, and banners come from the admin panel', async () => {
    const photo = await db.insert('media_assets', { owner_id: admin.id, purpose: 'catalogue', kind: 'image', mime: 'image/webp', storage_key: `test/${key()}.webp`, status: 'attached', width: 10, height: 10 })
    await db.update('celebrities', { id: star.id }, { $set: { photo_media_id: photo.id } })
    const club = (await guest.get('/fan-clubs?limit=50', 200)).body.items.find((c) => c.id === star.club)
    assert.match(club.photo_url, new RegExp(`/media/${photo.id}$`))
    await admin.post('/admin/banners', { title: 'Big release', media_id: null, is_active: true, sort_order: 1 }, 201)
    assert.deepEqual((await guest.get('/app/bootstrap', 200)).body.banners.map((b) => b.title), ['Big release'])
  })
})

describe('My profile and About me', () => {
  test('jobs I applied for are kept, and only live jobs can be recorded', async () => {
    const [poster, seeker] = [await member('Poster'), await member('Seeker')]
    const category = await db.one('job_categories', { name: 'Acting' })
    const deadline = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10)
    const job = (await poster.post('/jobs', {
      category_id: category.id, title: 'Lead role audition', organisation: 'Test Films', location: 'Hyderabad',
      description: 'A long enough description for this test job posting.', apply_method: 'email', apply_value: 'jobs@example.com', deadline,
    }, 201)).body
    await seeker.post(`/jobs/${job.id}/applied`, {}, 404) // not approved yet
    await admin.post(`/admin/jobs/${job.id}/decision`, { status: 'approved', reason: 'Looks fine' }, 200)
    await seeker.post(`/jobs/${job.id}/applied`, {}, 204)
    await seeker.post(`/jobs/${job.id}/applied`, {}, 204)
    const applied = (await seeker.get('/jobs/applied', 200)).body.items
    assert.deepEqual(applied.map((x) => [x.id, x.title, Boolean(x.applied_at)]), [[job.id, 'Lead role audition', true]])
    assert.equal(applied[0].submitted_by, undefined)
    assert.equal((await poster.get('/jobs/applied', 200)).body.items.length, 0)
  })
  test('a profile lists videos on their own, and clubs with pictures', async () => {
    const user = await member('Video Maker')
    await user.post('/posts', { body: 'just text' }, 201)
    assert.equal((await guest.get(`/profiles/${user.id}/posts?kind=video`, 200)).body.items.length, 0)
    assert.equal((await guest.get(`/profiles/${user.id}/posts`, 200)).body.items.length, 1)
    const club = (await guest.get(`/profiles/${user.id}`, 200)).body.clubs.find((c) => c.id === star.club)
    assert.deepEqual([club.is_official, 'photo_url' in club], [true, true])
  })
})
