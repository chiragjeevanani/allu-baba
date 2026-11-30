// "AC n" refers to section 22 of the MVP Developer Handover.
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import sharp from 'sharp'
import { expirePoints } from '../src/lib/points.js'
import { runTasks } from '../src/scheduler.js'
import { mockPayments } from '../src/providers/payment.js'
import { app, as, base, book, db, gatewayEvent, guest, key, makeSlot, member, nextPhone, reason, request, set, setup, signIn, staff, star, teardown } from './helpers.js'

let admin
before(async () => { await setup(); admin = await staff('super_admin') })
after(teardown)

const uploadPng = async (user, purpose = 'post', client = 'android') => request(app).post(`${base}/media`).set('x-client', client)
  .set('authorization', `Bearer ${user.token}`).field('purpose', purpose)
  .attach('file', await sharp({ create: { width: 20, height: 20, channels: 3, background: 'red' } }).png().toBuffer(), 'x.png')
const future = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

describe('AC 1: WhatsApp OTP and sessions', () => {
  test('codes are hashed, cooldown applies and attempts are limited', async () => {
    const phone = nextPhone()
    const { body } = await guest.post('/auth/otp/request', { phone }, 200)
    assert.ok(!JSON.stringify(body).includes('123456'))
    const row = await db.one('SELECT * FROM otp_challenges WHERE id = $1', [body.challengeId])
    assert.ok(!JSON.stringify(row).includes('123456'))
    assert.equal((await guest.post('/auth/otp/request', { phone }, 429)).body.error.code, 'OTP_COOLDOWN')
    for (let i = 0; i < 5; i++) {
      assert.equal((await guest.post('/auth/otp/verify', { challengeId: body.challengeId, code: '000000' }, 400)).body.error.code, 'OTP_INCORRECT')
    }
    assert.equal((await guest.post('/auth/otp/verify', { challengeId: body.challengeId, code: '123456' }, 400)).body.error.code, 'OTP_EXPIRED')
  })
  test('parallel guesses cannot get past the attempt limit', async () => {
    const { body } = await guest.post('/auth/otp/request', { phone: nextPhone() }, 200)
    const tries = await Promise.all(Array.from({ length: 15 }, () => guest.post('/auth/otp/verify', { challengeId: body.challengeId, code: '000000' })))
    assert.equal(tries.filter((r) => r.body.error.code === 'OTP_INCORRECT').length, 5)
  })
  test('expired and used codes are refused, and the hourly limit applies', async () => {
    const phone = nextPhone()
    const first = (await guest.post('/auth/otp/request', { phone }, 200)).body.challengeId
    await db.query("UPDATE otp_challenges SET expires_at = now() - interval '1 second' WHERE id = $1", [first])
    await guest.post('/auth/otp/verify', { challengeId: first, code: '123456' }, 400)
    for (let i = 0; i < 4; i++) {
      await db.query("UPDATE otp_challenges SET created_at = created_at - interval '2 minutes' WHERE phone = $1", [phone])
      await guest.post('/auth/otp/request', { phone }, 200)
    }
    await db.query("UPDATE otp_challenges SET created_at = created_at - interval '2 minutes' WHERE phone = $1", [phone])
    assert.equal((await guest.post('/auth/otp/request', { phone }, 429)).body.error.code, 'OTP_LIMIT')
    await db.query('DELETE FROM otp_challenges')
    const used = (await guest.post('/auth/otp/request', { phone }, 200)).body.challengeId
    await guest.post('/auth/otp/verify', { challengeId: used, code: '123456' }, 200)
    await guest.post('/auth/otp/verify', { challengeId: used, code: '123456' }, 400)
    await db.query('DELETE FROM otp_challenges')
  })
  test('refresh tokens rotate, and reusing an old one ends the session', async () => {
    const user = await member()
    const next = (await guest.post('/auth/refresh', { refreshToken: user.refreshToken }, 200)).body
    assert.notEqual(next.refreshToken, user.refreshToken)
    const grace = (await guest.post('/auth/refresh', { refreshToken: user.refreshToken }, 200)).body
    assert.equal(grace.refreshToken, undefined)
    await db.query("UPDATE user_sessions SET rotated_at = now() - interval '5 minutes' WHERE user_id = $1", [user.id])
    await guest.post('/auth/refresh', { refreshToken: user.refreshToken }, 401)
    await user.get('/users/me', 401)
  })
  test('browsers get the refresh token only in a protected cookie', async () => {
    const user = await member()
    const res = await signIn(user.phone, 'web')
    assert.equal(res.body.refreshToken, undefined)
    assert.match(res.headers['set-cookie'][0], /ab_rt_web=.*HttpOnly.*SameSite=Strict/)
  })
  test('signing out everywhere works at once', async () => {
    const user = await member()
    const other = as((await signIn(user.phone)).body.accessToken)
    await user.post('/auth/logout-all', {}, 204)
    await other.get('/users/me', 401)
  })
})

describe('AC 2: profiles and favourites', () => {
  test('a profile needs accepted terms, and can be updated', async () => {
    const api = as((await signIn(nextPhone())).body.accessToken)
    await api.post('/posts', { body: 'too early' }, 403)
    await api.post('/users/me/onboarding', { display_name: 'Ravi', preferred_language: 'te' }, 400)
    await api.post('/users/me/onboarding', { display_name: 'Ravi', preferred_language: 'te', accept_terms: true, gender: 'male', fan_of_celebrity_id: star.id }, 200)
    const another = await db.one("INSERT INTO celebrities (name, profession) VALUES ('Test Star','actor') RETURNING id")
    const me = (await api.patch('/users/me', { city: 'Hyderabad', username: 'ravi.fan', celebrity_ids: [another.id] }, 200)).body
    assert.equal(me.favourite_celebrities[0].name, 'Test Star')
    assert.ok(me.terms_version !== null)
    const profile = (await guest.get('/profiles/ravi.fan', 200)).body
    assert.equal(profile.city, 'Hyderabad')
    assert.equal(profile.phone, undefined)
    await (await member()).patch('/users/me', { username: 'RAVI.fan' }, 409)
    await api.patch('/users/me', { show_city: false }, 200)
    assert.equal((await guest.get('/profiles/ravi.fan', 200)).body.city, '')
  })
})

describe('AC 3: social features', () => {
  test('posts, reactions, comments, replies, saves, hashtags and alerts', async () => {
    const [a, b] = [await member('Asha'), await member('Bala')]
    const post = (await a.post('/posts', { body: 'First day first show! #సినిమా #FDFS' }, 201)).body
    await b.put(`/reactions/post/${post.id}`, { reaction: 'whistle' }, 204)
    await b.put(`/reactions/post/${post.id}`, { reaction: 'fire' }, 204)
    const comment = (await b.post(`/posts/${post.id}/comments`, { body: 'Superb' }, 201)).body
    const reply = (await a.post(`/posts/${post.id}/comments`, { body: 'Thanks', parent_id: comment.id }, 201)).body
    await b.put(`/reactions/comment/${reply.id}`, { reaction: 'like' }, 204)
    await b.put(`/posts/${post.id}/save`, {}, 204)
    const seen = (await b.get(`/posts/${post.id}`, 200)).body
    assert.deepEqual([seen.reaction_count, seen.my_reaction, seen.comment_count, seen.saved], [1, 'fire', 2, true])
    assert.equal((await b.get('/posts/saved', 200)).body.items.length, 1)
    assert.equal((await guest.get(`/posts/${post.id}/comments?parent_id=${comment.id}`, 200)).body.items.length, 1)
    assert.ok((await guest.get('/posts/trending', 200)).body.items.some((t) => t.tag === 'సినిమా'))
    for (const feed of ['for_you', 'following', 'latest', 'popular']) {
      await b.get(`/posts?feed=${feed}`, 200)
      await guest.get(`/posts?feed=${feed}`, 200)
    }
    const types = (await a.get('/notifications', 200)).body.items.map((x) => x.type).sort()
    assert.deepEqual(types, ['comment', 'like'])
    await b.del(`/posts/${post.id}`, null, 404)
    await a.del(`/posts/${post.id}`, null, 204)
    await guest.get(`/posts/${post.id}`, 404)
  })
  test('private accounts and blocks are enforced everywhere', async () => {
    const [a, b] = [await member('Private', { is_private: true }), await member()]
    const post = (await a.post('/posts', { body: 'followers only #secretpost' }, 201)).body
    const hidden = async () => {
      await b.get(`/posts/${post.id}`, 404)
      await b.post(`/posts/${post.id}/comments`, { body: 'x' }, 404)
      await b.put(`/reactions/post/${post.id}`, { reaction: 'like' }, 404)
      await b.put(`/posts/${post.id}/save`, {}, 404)
      await b.post('/reports', { target_type: 'post', target_id: post.id, category: 'spam' }, 404)
      assert.ok(!(await b.get('/posts?limit=50', 200)).body.items.some((p) => p.id === post.id))
    }
    await hidden()
    assert.ok(!(await guest.get('/posts/trending', 200)).body.items.some((t) => t.tag === 'secretpost'))
    assert.equal((await b.put(`/follows/${a.id}`, {}, 200)).body.status, 'pending')
    await hidden()
    await a.post(`/follows/requests/${b.id}`, { accept: true }, 204)
    await b.get(`/posts/${post.id}`, 200)
    await a.put(`/follows/blocked/${b.id}`, {}, 204)
    await hidden()
    await b.get(`/profiles/${a.id}`, 404)
    await b.put(`/follows/${a.id}`, {}, 404)
  })
  test('blocked words send posts to review, and restricted members cannot post', async () => {
    await set('blocked_words', ['badword'])
    const [a, b] = [await member(), await member()]
    const post = (await a.post('/posts', { body: 'a BADWORD here' }, 201)).body
    assert.equal(post.status, 'pending')
    await a.get(`/posts/${post.id}`, 200)
    await b.get(`/posts/${post.id}`, 404)
    await admin.post(`/admin/content/post/${post.id}`, { action: 'restore', reason }, 200)
    await b.get(`/posts/${post.id}`, 200)
    await set('blocked_words', [])
    await admin.post(`/admin/users/${a.id}/status`, { status: 'restricted', days: 3, reason }, 200)
    assert.equal((await a.post('/posts', { body: 'hi' }, 403)).body.error.code, 'ACCOUNT_RESTRICTED')
    await admin.post(`/admin/users/${a.id}/status`, { status: 'suspended', reason }, 200)
    await a.get('/users/me', 401)
  })
})

describe('Media uploads', () => {
  test('content is checked, post media needs a signature, and files belong to their owner', async () => {
    const [a, b] = [await member(), await member()]
    const up = await uploadPng(a)
    assert.equal(up.status, 201, JSON.stringify(up.body))
    await b.post('/posts', { media_ids: [up.body.id] }, 400)
    const post = (await a.post('/posts', { media_ids: [up.body.id] }, 201)).body
    assert.equal(post.kind, 'photo')
    await a.post('/posts', { media_ids: [up.body.id] }, 400)
    const signed = new URL(post.media[0].url)
    const ok = await request(app).get(signed.pathname + signed.search)
    assert.deepEqual([ok.status, ok.headers['content-type']], [200, 'image/webp'])
    const part = await request(app).get(signed.pathname + signed.search).set('Range', 'bytes=0-9')
    assert.deepEqual([part.status, part.headers['content-length']], [206, '10'])
    assert.equal((await request(app).get(signed.pathname)).status, 404)
    assert.equal((await request(app).get(`${signed.pathname}?exp=${Date.now() + 1e9}&sig=${'0'.repeat(64)}`)).status, 404)
    const fake = await request(app).post(`${base}/media`).set('authorization', `Bearer ${a.token}`).field('purpose', 'post').attach('file', Buffer.from('<script>alert(1)</script>'), 'photo.png')
    assert.equal(fake.body.error.code, 'INVALID_FILE')
    assert.equal((await uploadPng(a, 'catalogue')).status, 403)
  })
})

describe('AC 4 and 5: fan clubs', () => {
  const details = (extra = {}) => ({ name: `Club ${key()}`, description: 'A club for dedicated fans', category: 'topic', ...extra })
  async function liveClub(extra) {
    const owner = await member('Owner')
    const club = (await owner.post('/fan-clubs', details(extra), 201)).body
    assert.equal(club.status, 'pending')
    await guest.get(`/fan-clubs/${club.id}`, 404)
    await admin.post(`/admin/clubs/${club.id}/status`, { status: 'approved', reason }, 200)
    return { owner, club }
  }
  test('private club posts are protected by the API', async () => {
    const { owner, club } = await liveClub({ visibility: 'private' })
    const [fan, outsider] = [await member('Joiner'), await member('Outsider')]
    const post = (await owner.post('/posts', { body: 'members only #clubsecret', club_id: club.id, is_announcement: true }, 201)).body
    for (const who of [outsider, guest, fan]) {
      await who.get(`/posts/${post.id}`, 404)
      await who.get(`/posts/${post.id}/comments`, 404)
      assert.equal((await who.get(`/posts?club_id=${club.id}`, 200)).body.items.length, 0)
    }
    assert.ok(!(await guest.get('/posts/trending', 200)).body.items.some((t) => t.tag === 'clubsecret'))
    await outsider.post('/posts', { body: 'x', club_id: club.id }, 403)
    await outsider.get(`/fan-clubs/${club.id}/members`, 403)
    assert.equal((await fan.put(`/fan-clubs/${club.id}/membership`, {}, 200)).body.status, 'pending')
    await fan.get(`/posts/${post.id}`, 404)
    await owner.post(`/fan-clubs/${club.id}/members/${fan.id}`, { action: 'approve' }, 200)
    await fan.get(`/posts/${post.id}`, 200)
    await fan.put(`/posts/${post.id}/save`, {}, 204)
    await owner.post(`/fan-clubs/${club.id}/members/${fan.id}`, { action: 'ban' }, 200)
    await fan.get(`/posts/${post.id}`, 404)
    assert.equal((await fan.get('/posts/saved', 200)).body.items.length, 0)
    await fan.del(`/fan-clubs/${club.id}/membership`, null, 404)
    await fan.put(`/fan-clubs/${club.id}/membership`, {}, 403)
  })
  test('club admins can only use assigned permissions in their own club', async () => {
    const [one, two] = [await liveClub(), await liveClub()]
    const fan = await member('Helper')
    await fan.put(`/fan-clubs/${one.club.id}/membership`, {}, 200)
    await two.owner.post(`/fan-clubs/${one.club.id}/members/${fan.id}`, { action: 'ban' }, 403)
    await fan.post('/posts', { body: 'x', club_id: one.club.id, is_announcement: true }, 403)
    await fan.post(`/fan-clubs/${one.club.id}/admin-requests`, {}, 201)
    const { items } = (await admin.get('/admin/club-admin-requests?status=pending', 200)).body
    const wanted = items.find((x) => x.user_id === fan.id)
    await admin.post(`/admin/club-admin-requests/${wanted.id}/decision`, { approve: true, permissions: ['publish'], reason }, 200)
    await fan.post('/posts', { body: 'x', club_id: one.club.id, is_announcement: true }, 201)
    await fan.get(`/fan-clubs/${one.club.id}/members?status=pending`, 403)
    await fan.post(`/fan-clubs/${one.club.id}/members/${one.owner.id}`, { action: 'ban' }, 403)
    await one.owner.post(`/fan-clubs/${one.club.id}/members/${fan.id}`, { action: 'ban' }, 409)
    await admin.put(`/admin/clubs/${one.club.id}/members/${fan.id}`, { role: 'member', reason }, 200)
    await fan.post('/posts', { body: 'x', club_id: one.club.id, is_announcement: true }, 403)
  })
  test('club admins cannot undo a platform moderator decision', async () => {
    const { owner, club } = await liveClub()
    const fan = await member()
    await fan.put(`/fan-clubs/${club.id}/membership`, {}, 200)
    const post = (await fan.post('/posts', { body: 'hello club', club_id: club.id }, 201)).body
    await admin.post(`/admin/content/post/${post.id}`, { action: 'hide', reason }, 200)
    await owner.post(`/fan-clubs/${club.id}/posts/${post.id}/moderate`, { action: 'restore', reason }, 404)
    await admin.post(`/admin/content/post/${post.id}`, { action: 'restore', reason }, 200)
    await owner.post(`/fan-clubs/${club.id}/posts/${post.id}/moderate`, { action: 'hide', reason }, 200)
    assert.equal((await owner.get(`/fan-clubs/${club.id}/hidden-posts`, 200)).body.items.length, 1)
    await owner.post(`/fan-clubs/${club.id}/posts/${post.id}/moderate`, { action: 'restore', reason }, 200)
  })
})

describe('AC 6, 11, 12 and 13: content approval and links', () => {
  test('jobs only go live after approval, and warnings never decide', async () => {
    const [user, other] = [await member(), await member()]
    const category = (await guest.get('/jobs/categories', 200)).body.items[0]
    await other.patch('/users/me', { job_category_ids: [category.id] }, 200)
    const job = {
      category_id: category.id, title: 'Lead role auditions', organisation: 'Test Films', location: 'Hyderabad', deadline: future(10),
      description: 'Open audition for a feature film. A registration fee is needed and selection is guaranteed role.', apply_method: 'email', apply_value: 'cast@example.com',
    }
    await user.post('/jobs', { ...job, deadline: future(-3) }, 400)
    const { id } = (await user.post('/jobs', job, 201)).body
    await other.get(`/jobs/${id}`, 404)
    const row = (await admin.get('/admin/jobs?status=pending', 200)).body.items.find((x) => x.id === id)
    assert.ok(row.risk_flags.includes('asks_for_money') && row.risk_flags.includes('unrealistic_promise'))
    assert.equal(row.status, 'pending')
    await admin.post(`/admin/jobs/${id}/decision`, { status: 'correction_requested', reason }, 200)
    await user.put(`/jobs/${id}`, job, 200)
    await admin.post(`/admin/jobs/${id}/decision`, { status: 'approved', reason }, 200)
    const shown = (await other.get(`/jobs/${id}`, 200)).body
    assert.equal(shown.risk_flags, undefined)
    assert.ok((await other.get('/notifications', 200)).body.items.some((x) => x.type === 'job_match'))
    await db.query("UPDATE jobs SET deadline = current_date - 3 WHERE id = $1", [id])
    await other.get(`/jobs/${id}`, 404)
    await runTasks()
    assert.equal((await db.one('SELECT status FROM jobs WHERE id = $1', [id])).status, 'expired')
  })
  test('news needs an approved source, a summary and Super Admin approval', async () => {
    const editor = await staff('editor', ['news'])
    await editor.post('/admin/news-sources', { name: 'X', domains: ['x.com'] }, 403)
    const source = (await admin.post('/admin/news-sources', { name: 'Cine Daily', domains: ['cinedaily.example'] }, 201)).body
    const item = { source_id: source.id, source_url: 'https://www.cinedaily.example/a', title: 'Big Telugu film gets new release date', category: 'release_date' }
    await editor.post('/admin/news', { ...item, source_url: 'https://cinedaily.example.evil.com/a' }, 400)
    const article = (await editor.post('/admin/news', item, 201)).body
    await editor.post('/admin/news', item, 409)
    const twin = (await editor.post('/admin/news', { ...item, source_url: 'https://cinedaily.example/b', title: 'Big Telugu film gets a new release date' }, 201)).body
    assert.equal(twin.duplicate_of, article.id)
    await editor.post(`/admin/news/${article.id}/submit`, {}, 409)
    await editor.put(`/admin/news/${article.id}`, { ...item, summary: 'The film has a new date.' }, 200)
    await editor.post(`/admin/news/${article.id}/submit`, {}, 200)
    await editor.post(`/admin/news/${article.id}/decision`, { status: 'published', reason }, 403)
    await guest.get(`/news/${article.id}`, 404)
    await admin.post(`/admin/news/${article.id}/decision`, { status: 'published', reason, notify_members: true }, 200)
    const shown = (await guest.get(`/news/${article.id}`, 200)).body
    assert.deepEqual([shown.publisher, shown.source_url], ['Cine Daily', item.source_url])
    await editor.put(`/admin/news/${article.id}`, { ...item, summary: 'Changed', reason }, 403)
    await admin.post(`/admin/news/${article.id}/decision`, { status: 'unpublished', reason }, 200)
    await guest.get(`/news/${article.id}`, 404)
    assert.ok((await admin.get(`/admin/news/${article.id}/history`, 200)).body.items.length >= 5)
  })
  test('ticket, YouTube and TV links must use approved domains', async () => {
    const movie = (await admin.post('/admin/movies', { title: 'Link Test', language: 'te' }, 201)).body
    const provider = await db.one("SELECT id FROM ticket_providers WHERE name = 'BookMyShow'")
    const link = { movie_id: movie.id, provider_id: provider.id }
    for (const url of ['https://evil.com/bookmyshow.com', 'https://bookmyshow.com.evil.com', 'https://notbookmyshow.com', 'https://bookmyshow.com@evil.com', 'http://bookmyshow.com/x']) {
      await admin.post('/admin/ticket-links', { ...link, url }, 400)
    }
    const saved = (await admin.post('/admin/ticket-links', { ...link, url: 'https://in.bookmyshow.com/movies/x' }, 201)).body
    await admin.patch(`/admin/ticket-links/${saved.id}`, { url: 'https://evil.com' }, 400)
    const shown = (await guest.get('/tickets?q=Link Test', 200)).body.items[0]
    assert.equal(shown.ticket_links[0].provider, 'BookMyShow')
    assert.equal((await guest.get('/tickets?city=Hyderabad', 200)).body.items.length, 1)
    await admin.patch(`/admin/ticket-providers/${provider.id}`, { domains: ['new.example'] }, 200)
    assert.equal((await guest.get(`/movies/${movie.id}`, 200)).body.ticket_links.length, 0)
    await admin.post('/admin/youtube-channels', { name: 'Bad', url: 'https://youtube.com.evil.com/@x' }, 400)
    const channel = (await admin.post('/admin/youtube-channels', { name: 'Good', url: 'https://www.youtube.com/@x' }, 201)).body
    await admin.post('/admin/youtube-videos', { channel_id: channel.id, title: 'Teaser', url: 'https://youtu.be/abc', language: 'te' }, 201)
    assert.equal((await guest.get('/youtube/videos?language=te', 200)).body.items.length, 1)
    const tv = (await admin.post('/admin/tv-channels', { name: 'TV', url: 'https://tv.example/live', domains: ['tv.example'], language: 'te' }, 201)).body
    await admin.post('/admin/tv-programmes', { channel_id: tv.id, title: 'Show', url: 'https://pirate.example/x' }, 400)
  })
  test('OTT search, filters and statuses work, and confirmed releases need a source', async () => {
    const platform = await db.one("SELECT id FROM ott_platforms WHERE name = 'Aha'")
    const body = { platform_id: platform.id, title: 'OTT Test Title', content_type: 'movie', language: 'te', release_date: future(5) }
    assert.equal((await admin.post('/admin/ott-releases', { ...body, status: 'upcoming' }, 400)).body.error.code, 'SOURCE_REQUIRED')
    const release = (await admin.post('/admin/ott-releases', body, 201)).body
    assert.equal(release.status, 'unconfirmed')
    let shown = (await guest.get(`/ott-releases/${release.id}`, 200)).body
    assert.deepEqual([shown.is_confirmed, shown.link.kind], [false, 'homepage'])
    await admin.patch(`/admin/ott-releases/${release.id}`, { status: 'upcoming' }, 400)
    await admin.patch(`/admin/ott-releases/${release.id}`, { destination_url: 'https://evil.com' }, 400)
    await admin.patch(`/admin/ott-releases/${release.id}`, { status: 'upcoming', source_urls: ['https://www.aha.video/news'], destination_url: 'https://www.aha.video/title' }, 200)
    await admin.patch(`/admin/ott-releases/${release.id}`, { source_urls: [] }, 400)
    shown = (await guest.get(`/ott-releases/${release.id}`, 200)).body
    assert.deepEqual([shown.is_confirmed, shown.link.kind, shown.sources.length], [true, 'title', 1])
    const query = `/ott-releases?q=ott test&platform_id=${platform.id}&language=te&content_type=movie&status=upcoming`
    assert.equal((await guest.get(query, 200)).body.items.length, 1)
    assert.equal((await guest.get('/ott-releases?content_type=series', 200)).body.items.length, 0)
  })
})

describe('AC 7, 8 and 9: payments', () => {
  before(async () => { await set('fotd_enabled', true); await set('subscriptions_enabled', true) })

  test('twelve members booking one slot at the same time gives exactly one booking', async () => {
    const slot = await makeSlot()
    const users = []
    for (let i = 0; i < 12; i++) users.push(await member()) // sign in one by one, then book all together
    const results = await Promise.all(users.map((u) => book(u, slot)))
    assert.deepEqual(results.map((r) => r.status).sort(), [201, ...Array(11).fill(409)])
    const free = await makeSlot({ price: 0 })
    const freeResults = await Promise.all(users.map((u) => book(u, free)))
    assert.equal(freeResults.filter((r) => r.status === 201).length, 1)
  })
  test('only a verified event confirms a booking, and repeats have no effect', async () => {
    const [user, slot, k] = [await member(), await makeSlot(), key()]
    const order = (await book(user, slot, k)).body
    assert.equal((await book(user, slot, k)).body.payment_id, order.payment_id)
    assert.equal((await user.get(`/payments/${order.payment_id}`, 200)).body.status, 'pending')
    const results = await Promise.all(Array.from({ length: 6 }, () => gatewayEvent(order.payment_id)))
    assert.deepEqual(results.sort(), ['activated', ...Array(5).fill('duplicate')])
    assert.equal(await gatewayEvent(order.payment_id, 'paid', { eventId: key() }), 'already_processed')
    assert.equal((await user.get('/fan-of-the-day/bookings', 200)).body.items[0].status, 'confirmed')
    assert.equal((await user.get('/notifications', 200)).body.items.filter((n) => n.type === 'fotd_confirmed').length, 1)
    await (await member()).get(`/payments/${order.payment_id}`, 404)
  })
  test('webhooks with a bad signature are refused, and signed ones work', async () => {
    const [user, slot] = [await member(), await makeSlot()]
    const { payment_id: paymentId, amount } = (await book(user, slot)).body
    const raw = JSON.stringify({ eventId: key(), type: 'paid', orderId: `mock_${paymentId}`, providerPaymentId: `pay_${paymentId}`, amount, currency: 'INR' })
    const send = (signature, body = raw) => request(app).post(`${base}/payments/webhook`).set('content-type', 'application/json').set('x-mock-signature', signature).send(body)
    assert.equal((await send('wrong')).status, 400)
    assert.equal((await send(mockPayments.sign(raw), raw.replace('paid', 'failed'))).status, 400)
    assert.equal((await user.get(`/payments/${paymentId}`, 200)).body.status, 'pending')
    assert.equal((await send(mockPayments.sign(raw))).status, 200)
    assert.equal((await user.get(`/payments/${paymentId}`, 200)).body.status, 'paid')
  })
  test('a wrong amount or currency activates nothing and is flagged', async () => {
    for (const change of [{ amount: 1 }, { currency: 'USD' }]) {
      const [user, slot] = [await member(), await makeSlot()]
      const { payment_id: paymentId } = (await book(user, slot)).body
      assert.equal(await gatewayEvent(paymentId, 'paid', change), 'amount_mismatch')
      assert.equal((await user.get('/fan-of-the-day/bookings', 200)).body.items[0].status, 'held')
      assert.ok((await admin.get('/admin/payments?exceptions=true', 200)).body.items.some((p) => p.id === paymentId))
    }
  })
  test('a late payment never takes a slot from someone else, and can be rescheduled', async () => {
    const [a, b, slot, spare] = [await member(), await member(), await makeSlot(), await makeSlot()]
    const first = (await book(a, slot)).body
    await db.query("UPDATE fan_of_day_bookings SET hold_expires_at = now() - interval '1 minute' WHERE payment_id = $1", [first.payment_id])
    const second = (await book(b, slot)).body
    assert.equal(await gatewayEvent(second.payment_id), 'activated')
    assert.equal(await gatewayEvent(first.payment_id), 'paid_needs_review')
    const { id } = (await a.get('/fan-of-the-day/bookings', 200)).body.items[0]
    await admin.post(`/admin/fotd-bookings/${id}/reschedule`, { slot_id: slot.id, reason }, 409)
    await admin.post(`/admin/fotd-bookings/${id}/reschedule`, { slot_id: spare.id, reason }, 200)
    assert.equal((await a.get('/fan-of-the-day/bookings', 200)).body.items[0].status, 'confirmed')
  })
  test('cancelling follows the cut-off, and refunds are sent only once', async () => {
    const [user, slot, soon] = [await member(), await makeSlot(), await makeSlot({ hours: 5 })]
    const late = (await book(user, soon)).body
    await gatewayEvent(late.payment_id)
    const lateBooking = await db.one('SELECT id FROM fan_of_day_bookings WHERE payment_id = $1', [late.payment_id])
    await user.post(`/fan-of-the-day/bookings/${lateBooking.id}/cancel`, {}, 409)
    const { payment_id: paymentId } = (await book(user, slot)).body
    await gatewayEvent(paymentId)
    const booking = await db.one('SELECT id FROM fan_of_day_bookings WHERE payment_id = $1', [paymentId])
    await (await member()).post(`/fan-of-the-day/bookings/${booking.id}/cancel`, {}, 404)
    await user.post(`/fan-of-the-day/bookings/${booking.id}/cancel`, {}, 200)
    assert.equal((await book(await member(), slot)).status, 201)
    const refund = await db.one('SELECT id, status FROM refunds WHERE payment_id = $1', [paymentId])
    assert.equal(refund.status, 'requested')
    const decisions = await Promise.all([1, 2, 3].map(() => admin.post(`/admin/refunds/${refund.id}/decision`, { approve: true, reason })))
    assert.deepEqual(decisions.map((d) => d.status).sort(), [200, 409, 409])
    assert.equal((await user.get(`/payments/${paymentId}`, 200)).body.status, 'refunded')
    assert.equal(await gatewayEvent(paymentId, 'refunded'), 'already_processed')
  })
  test('live placements appear, then end on time', async () => {
    const [user, slot] = [await member('Star Fan'), await makeSlot({ price: 0 })]
    assert.equal((await book(user, slot)).body.status, 'confirmed')
    await db.query("UPDATE fan_of_day_slots SET starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour' WHERE id = $1", [slot.id])
    assert.ok((await guest.get('/fan-of-the-day', 200)).body.items.some((x) => x.user_id === user.id))
    await runTasks(); await runTasks()
    assert.equal((await user.get('/notifications', 200)).body.items.filter((n) => n.type === 'fotd_live').length, 1)
    await db.query("UPDATE fan_of_day_slots SET ends_at = now() - interval '1 minute' WHERE id = $1", [slot.id])
    assert.ok(!(await guest.get('/fan-of-the-day', 200)).body.items.some((x) => x.user_id === user.id))
  })
  test('subscriptions activate, renew, expire, refund and match on every client', async () => {
    const [regular, superPlan] = await db.many("UPDATE subscription_plans SET is_active = true, benefits = '{A}', terms = 'T', fotd_discount_percent = 20 RETURNING *")
    const user = await member()
    const buy = async (plan, status = 201) => (await user.post('/subscriptions', { plan_id: plan.id, idempotency_key: key() }, status)).body
    const [one, two, other] = [await buy(regular), await buy(regular), await buy(superPlan)]
    assert.equal((await user.get('/subscriptions/me', 200)).body.current, null)
    assert.equal(await gatewayEvent(one.payment_id), 'activated')
    assert.equal(await gatewayEvent(two.payment_id), 'activated')
    assert.equal(await gatewayEvent(other.payment_id), 'paid_needs_review')
    await buy(superPlan, 409)
    const { current } = (await user.get('/subscriptions/me', 200)).body
    assert.equal(Math.round((new Date(current.expires_at) - Date.now()) / 86_400_000), regular.validity_days * 2)
    const web = as((await signIn(user.phone, 'web')).body.accessToken, 'web')
    assert.deepEqual((await web.get('/subscriptions/me', 200)).body.current, current)
    const slot = await makeSlot({ price: 10000 })
    assert.equal((await user.get('/fan-of-the-day/slots', 200)).body.items.find((s) => s.id === slot.id).your_price, 8000)
    assert.equal((await book(user, slot)).body.amount, 8000)
    assert.equal(await gatewayEvent(two.payment_id, 'refunded'), 'refunded')
    await db.query("UPDATE subscriptions SET starts_at = now() - interval '9 days', expires_at = now() - interval '1 second' WHERE payment_id = $1", [one.payment_id])
    assert.equal((await user.get('/subscriptions/me', 200)).body.current, null) // before the scheduler runs
    await runTasks()
    assert.equal((await db.one('SELECT status FROM subscriptions WHERE payment_id = $1', [one.payment_id])).status, 'expired')
  })
})

describe('AC 10: points and referrals', () => {
  before(async () => {
    await db.query("UPDATE points_rules SET points = 50, is_active = true, daily_limit = 2")
    await set('referral_qualifying_event', 'onboarding')
  })
  const referred = async (inviter, deviceId) => {
    const api = as((await signIn(nextPhone(), 'android', { deviceId })).body.accessToken)
    const me = (await api.post('/users/me/onboarding', { display_name: 'Friend', preferred_language: 'en', accept_terms: true, gender: 'male', fan_of_celebrity_id: star.id, referral_code: inviter.me.referral_code }, 200)).body
    return db.one('SELECT * FROM referrals WHERE invitee_id = $1', [me.id])
  }
  test('the ledger is append-only, idempotent and cannot be overspent', async () => {
    const user = await member()
    const balance = async () => (await user.get('/points', 200)).body.balance
    assert.equal(await balance(), 50)
    for (let i = 0; i < 4; i++) await user.post('/posts', { body: `post ${i}` }, 201)
    assert.equal(await balance(), 150)
    await assert.rejects(db.query('UPDATE points_ledger SET delta = 999 WHERE user_id = $1', [user.id]), /append-only/)
    await assert.rejects(db.query('DELETE FROM points_ledger WHERE user_id = $1', [user.id]), /append-only/)
    await assert.rejects(db.query('DELETE FROM audit_logs'), /append-only/)
    const reward = (await admin.post('/admin/points-rewards', { name: 'Poster', cost: 100, is_active: true }, 201)).body
    const spend = await Promise.all([1, 2, 3].map(() => user.post('/points/redemptions', { reward_id: reward.id, idempotency_key: key() })))
    assert.deepEqual(spend.map((r) => r.status).sort(), [201, 400, 400])
    assert.equal(await balance(), 50)
    const { id } = spend.find((r) => r.status === 201).body
    await admin.post(`/admin/redemptions/${id}/decision`, { approve: false, reason }, 200)
    assert.equal(await balance(), 150)
    const adjust = { user_id: user.id, delta: 25, reason, idempotency_key: key() }
    const entry = (await admin.post('/admin/points-adjustments', adjust, 201)).body
    await admin.post('/admin/points-adjustments', adjust, 409)
    await admin.post(`/admin/points-ledger/${entry.id}/reverse`, { reason }, 201)
    await admin.post(`/admin/points-ledger/${entry.id}/reverse`, { reason }, 409)
    assert.equal(await balance(), 150)
  })
  test('expiry uses the oldest points first and only happens once', async () => {
    const user = await member()
    const add = (type, delta, expires) => db.query(
      "INSERT INTO points_ledger (user_id, entry_type, delta, reference, reason, expires_at) VALUES ($1,$2,$3,$4,'test',$5)", [user.id, type, delta, key(), expires])
    await add('earned', 100, new Date(Date.now() - 1000))
    await add('redeemed', -30, null)
    await expirePoints(); await expirePoints()
    assert.equal((await user.get('/points', 200)).body.balance, 50) // 50 for the profile, 100 - 30 - 70 expired
  })
  test('clean referrals are rewarded once, and suspicious ones wait for review', async () => {
    const inviter = await member('Inviter', {}, { deviceId: 'inviter-phone' })
    const own = await as((await signIn(nextPhone())).body.accessToken)
    await own.post('/users/me/onboarding', { display_name: 'XX', preferred_language: 'en', accept_terms: true, referral_code: 'NOPE' }, 400)
    // Every test request comes from one IP address, so clear the hash to get a clean referral.
    await db.query('UPDATE user_sessions SET ip_hash = NULL WHERE user_id = $1', [inviter.id])
    const clean = await referred(inviter, 'friend-phone')
    assert.deepEqual([clean.status, clean.risk_flags], ['rewarded', []])
    const shared = await referred(inviter, 'inviter-phone')
    assert.deepEqual([shared.status, shared.risk_flags], ['review', ['shared_device']])
    assert.equal((await inviter.get('/points', 200)).body.balance, 100)
    assert.equal((await inviter.get('/referrals', 200)).body.items.find((x) => x.id === shared.id).status, 'pending')
    await admin.post(`/admin/referrals/${shared.id}/decision`, { approve: true, reason }, 200)
    await admin.post(`/admin/referrals/${shared.id}/decision`, { approve: true, reason }, 409)
    assert.equal((await inviter.get('/points', 200)).body.balance, 150)
  })
})

describe('AC 14: notification choices', () => {
  test('optional alerts can be turned off, but essential ones cannot', async () => {
    const [a, b] = [await member(), await member()]
    await a.put('/notifications/preferences/social', { in_app: false, push: false }, 204)
    await a.put('/notifications/preferences/payments', { in_app: false, push: false }, 400)
    await b.put(`/follows/${a.id}`, {}, 200)
    assert.ok(!(await a.get('/notifications', 200)).body.items.some((n) => n.type === 'follow'))
  })
  test('notifications use the chosen language and can be marked as read', async () => {
    const [a, b] = [await member('Telugu', { preferred_language: 'te' }), await member()]
    await b.put(`/follows/${a.id}`, {}, 200)
    const item = (await a.get('/notifications', 200)).body.items.find((n) => n.type === 'follow')
    assert.equal(item.title, 'కొత్త ఫాలోవర్')
    await b.post('/notifications/read', { id: item.id }, 204)
    assert.ok((await a.get('/notifications', 200)).body.unread > 0)
    await a.post('/notifications/read', {}, 204)
    assert.equal((await a.get('/notifications', 200)).body.unread, 0)
  })
})

describe('AC 15: reports, appeals, roles and audit', () => {
  test('moderators only decide their own reports, and appeals reverse decisions', async () => {
    const [m1, m2, author, reporter] = [await staff('moderator'), await staff('moderator'), await member(), await member()]
    const post = (await author.post('/posts', { body: 'reported text' }, 201)).body
    const report = (await reporter.post('/reports', { target_type: 'post', target_id: post.id, category: 'hate' }, 201)).body
    await reporter.post('/reports', { target_type: 'post', target_id: post.id, category: 'hate' }, 409)
    await author.post('/reports', { target_type: 'post', target_id: post.id, category: 'hate' }, 400)
    const decision = { action: 'remove', reason }
    await m1.post(`/admin/reports/${report.id}/decision`, decision, 403)
    await m1.post(`/admin/reports/${report.id}/assign`, {}, 200)
    await m2.post(`/admin/reports/${report.id}/assign`, {}, 409)
    assert.ok(!(await m2.get('/admin/reports', 200)).body.items.some((x) => x.id === report.id))
    const row = (await m1.get('/admin/reports', 200)).body.items.find((x) => x.id === report.id)
    assert.equal(row.evidence.text, 'reported text')
    await m1.post(`/admin/reports/${report.id}/decision`, decision, 200)
    await reporter.get(`/posts/${post.id}`, 404)
    const { items: [made] } = (await author.get('/reports/decisions', 200)).body
    await reporter.post(`/reports/decisions/${made.id}/appeal`, { message: 'This was not mine at all' }, 409)
    const appeal = (await author.post(`/reports/decisions/${made.id}/appeal`, { message: 'Please look at this again' }, 201)).body
    await m1.post(`/admin/appeals/${appeal.id}/decision`, { overturn: true, reason }, 403)
    await m2.post(`/admin/appeals/${appeal.id}/decision`, { overturn: true, reason }, 200)
    await reporter.get(`/posts/${post.id}`, 200)
    const logs = (await admin.get(`/admin/audit-logs?target_id=${post.id}`, 200)).body.items
    assert.ok(logs.some((l) => l.action === 'moderation.remove' && l.reason === reason && l.actor))
  })
  test('each role can only use its own endpoints, and changes apply at once', async () => {
    const [mod, editor, user] = [await staff('moderator'), await staff('editor', ['ott']), await member()]
    for (const path of ['/admin/dashboard', '/admin/users', '/admin/payments', '/admin/settings']) {
      await guest.get(path, 401)
      await user.get(path, 403)
    }
    await mod.get('/admin/reports', 200)
    await editor.get('/admin/ott-releases', 200)
    for (const path of ['/admin/users', '/admin/payments', '/admin/jobs', '/admin/audit-logs', '/admin/clubs']) {
      await mod.get(path, 403)
      await editor.get(path, 403)
    }
    await editor.get('/admin/movies', 403)
    await editor.get('/admin/reports', 403)
    await mod.put(`/admin/users/${mod.id}/roles`, { roles: [{ role: 'super_admin' }], reason }, 403)
    assert.deepEqual(Object.keys((await mod.get('/admin/dashboard', 200)).body.queues).sort(), ['appeals', 'content', 'reports'])
    // A phone session of a staff member does not get staff access.
    await as((await signIn(mod.user.phone)).body.accessToken).get('/admin/reports', 403)
    await admin.put(`/admin/users/${mod.id}/roles`, { roles: [], reason }, 200)
    await mod.get('/admin/reports', 401)
    assert.equal((await admin.put(`/admin/users/${admin.id}/roles`, { roles: [], reason }, 409)).body.error.code, 'LAST_SUPER_ADMIN')
    const sent = (await as(null, 'admin').post('/auth/otp/request', { phone: user.phone }, 200)).body
    await as(null, 'admin').post('/auth/otp/verify', { challengeId: sent.challengeId, code: '123456' }, 403)
    await db.query('DELETE FROM otp_challenges')
  })
  test('settings are checked before they are saved', async () => {
    await admin.put('/admin/settings/fotd_cancel_cutoff_hours', { value: 'soon' }, 400)
    await admin.put('/admin/settings/fotd_cancel_cutoff_hours', { value: 24 }, 200)
    await admin.put('/admin/settings/unknown', { value: 1 }, 400)
    const boot = (await guest.get('/app/bootstrap', 200)).body
    assert.equal(boot.settings.fotd_cancel_cutoff_hours, 24)
    assert.equal(boot.settings.blocked_words, undefined)
    assert.deepEqual(boot.languages.map((l) => l.code), ['te', 'en'])
    assert.equal((await guest.get('/app/legal/terms?language=hi', 200)).body.language, 'en')
  })
  test('anyone can send a takedown request', async () => {
    await guest.post('/grievances', { type: 'takedown', name: 'Rights Owner', contact: 'me@example.com', description: 'Please remove this poster that I own.' }, 201)
    assert.equal((await admin.get('/admin/grievances', 200)).body.items.length, 1)
  })
})

describe('Account deletion', () => {
  test('needs an OTP, waits for open payments, and removes personal data', async () => {
    const [user, friend] = [await member('Delete Me', { bio: 'private bio', city: 'Guntur' }), await member()]
    const post = (await user.post('/posts', { body: 'my post' }, 201)).body
    await friend.put(`/follows/${user.id}`, {}, 200)
    const slot = await makeSlot()
    const { payment_id: paymentId } = (await book(user, slot)).body
    const { challengeId } = (await user.post('/users/me/deletion/otp', {}, 200)).body
    await guest.post('/auth/otp/verify', { challengeId, code: '123456' }, 400) // a deletion code cannot be used to sign in
    await user.post('/users/me/deletion', { challengeId, code: '000000' }, 400)
    await user.post('/users/me/deletion', { challengeId, code: '123456' }, 200)
    const { id } = (await admin.get('/admin/deletions?status=pending', 200)).body.items.find((x) => x.user_id === user.id)
    assert.equal((await admin.post(`/admin/deletions/${id}/complete`, { reason }, 409)).body.error.code, 'OPEN_PAYMENTS')
    await gatewayEvent(paymentId)
    const done = (await admin.post(`/admin/deletions/${id}/complete`, { reason }, 200)).body
    assert.match(done.retained_records, /Payment/)
    await user.get('/users/me', 401)
    await friend.get(`/posts/${post.id}`, 404)
    await friend.get(`/profiles/${user.id}`, 404)
    const left = JSON.stringify([
      await db.one('SELECT * FROM users WHERE id = $1', [user.id]), await db.one('SELECT * FROM user_profiles WHERE user_id = $1', [user.id]),
      await db.many('SELECT * FROM otp_challenges WHERE phone = $1', [user.phone]),
    ])
    for (const secret of [user.phone, 'Delete Me', 'private bio', 'Guntur']) assert.ok(!left.includes(secret))
    assert.ok(await db.one('SELECT 1 FROM payments WHERE user_id = $1', [user.id]))
    assert.notEqual((await signIn(user.phone)).body.onboarded, true)
  })
})

describe('API documentation and smoke test', () => {
  test('every required API group is documented, and the server is healthy', async () => {
    assert.equal((await request(app).get('/health')).body.status, 'ok')
    const spec = (await request(app).get('/openapi.json')).body
    const paths = Object.keys(spec.paths)
    for (const group of ['auth', 'users', 'profiles', 'celebrities', 'movies', 'posts', 'comments', 'reactions', 'follows', 'fan-clubs', 'fan-of-the-day', 'tickets',
      'ott-platforms', 'ott-releases', 'jobs', 'news', 'youtube', 'tv', 'subscriptions', 'payments', 'referrals', 'points', 'notifications', 'admin']) {
      assert.ok(paths.some((p) => p.startsWith(`/api/v1/${group}`)), `missing ${group}`)
    }
    const error = await request(app).get('/api/v1/nope')
    assert.deepEqual([error.status, error.body.error.code], [404, 'NOT_FOUND'])
  })
  test('every list in the admin panel loads', async () => {
    const spec = (await request(app).get('/openapi.json')).body
    for (const [path, methods] of Object.entries(spec.paths)) {
      if (!path.startsWith('/api/v1/admin/') || !methods.get || path.includes('{')) continue
      await admin.get(path.replace('/api/v1', ''), 200)
    }
    const names = ['movies', 'celebrities', 'genres', 'ott-platforms', 'ticket-providers', 'youtube-channels', 'tv-channels', 'news-sources', 'languages', 'fotd-slots']
    for (const name of names) await admin.get(`/admin/options/${name}`, 200)
  })
  test('every public list loads for guests', async () => {
    for (const path of ['/languages', '/genres', '/celebrities', '/movies', '/tickets', '/tickets/cities', '/ott-platforms', '/ott-releases', '/youtube/channels', '/youtube/videos',
      '/tv/channels', '/tv/programmes', '/jobs', '/news', '/fan-clubs', '/profiles', '/fan-of-the-day', '/fan-of-the-day/slots', '/subscriptions/plans']) await guest.get(path, 200)
  })
})
