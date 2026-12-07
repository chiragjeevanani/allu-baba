// Demo data for development and client demos. Every person, film and source is fictional.
// Refuses to run in production unless DEMO_MODE=true. Safe to run again: it stops if the demo admin exists.
import { readFile } from 'node:fs/promises'
import { config } from '../config.js'
import { saveUpload } from '../lib/media.js'
import { randomCode, todayIST } from '../lib/util.js'
import { close, db, newId } from './index.js'
import { setup } from './setup.js'

if (config.isProduction && !config.demo) throw new Error('Demo data can only be added in production when DEMO_MODE=true')
await setup()

const DAY = 86_400_000
const day = (offset) => new Date(new Date(`${todayIST()}T00:00:00Z`).getTime() + offset * DAY).toISOString().slice(0, 10)
const istMidnight = (date) => new Date(`${date}T00:00:00+05:30`)
const art = (name) => readFile(new URL(`../../demo-art/${name}.jpg`, import.meta.url))

async function seed() {
  if (await db.exists('users', { phone: '+919000000001' })) return console.log('Demo data is already there.')
  const now = new Date()

  const addUser = async (phone, name, username, city, role, scopes = []) => {
    const user = await db.insert('users', {
      phone, status: 'active', status_reason: null, restricted_until: null, referral_code: randomCode(), onboarded_at: now, terms_accepted_at: now,
      terms_version: 'draft-1', deleted_at: null,
    })
    await db.insert('user_profiles', {
      user_id: user.id, username, username_lower: username, display_name: name, bio: 'Demo account', city, gender: 'undisclosed', avatar_media_id: null,
      preferred_language: 'en', interests: [], is_private: false, show_city: true, fan_of_celebrity_id: null, instagram_url: null, youtube_url: null,
    })
    if (role) await db.insert('user_roles', { user_id: user.id, role, scopes, granted_by: null })
    return user.id
  }
  const admin = await addUser('+919000000001', 'Demo Super Admin', 'demo_admin', 'Hyderabad', 'super_admin')
  await addUser('+919000000002', 'Demo Moderator', 'demo_moderator', 'Vijayawada', 'moderator')
  await addUser('+919000000003', 'Demo Editor', 'demo_editor', 'Tirupati', 'editor', ['news', 'movies', 'ott', 'discovery'])
  const asha = await addUser('+919000000011', 'Asha Demo', 'asha.demo', 'Hyderabad')
  const kiran = await addUser('+919000000012', 'Kiran Demo', 'kiran.demo', 'Visakhapatnam')

  // Artwork made for the demo. Each upload is stored like any other and marked as in use.
  const image = async (name) => {
    const media = await saveUpload(admin, 'catalogue', await art(name))
    await db.update('media_assets', { id: media.id }, { $set: { status: 'attached' } })
    return media.id
  }
  const rights = 'Demo art made with Google Stitch'

  const celebrity = (name, nameTe, profession, photo = null) => db.insert('celebrities', {
    name, name_te: nameTe, profession, bio: 'Fictional person used for demos.', photo_media_id: photo, image_rights: photo ? rights : '', is_active: true,
  })
  const hero = await celebrity('Arjun Velluri', 'అర్జున్ వెల్లూరి', 'actor', await image('actor'))
  const heroine = await celebrity('Meera Kolanu', 'మీరా కొలను', 'actress')
  const director = await celebrity('S. Raghava Teja', 'ఎస్. రాఘవ తేజ', 'director', await image('director'))
  const genres = await db.find('genres', { name: { $in: ['Action', 'Drama'] } })
  const movie = async (title, titleTe, status, offset, cast, poster = null) => {
    const row = await db.insert('movies', {
      title, title_te: titleTe, language: 'te', release_status: status, release_date: day(offset), locations: ['Hyderabad', 'Vijayawada'],
      synopsis: 'Fictional film used for demos.', poster_media_id: poster, image_rights: poster ? rights : '', is_active: true,
    })
    for (const c of cast) await db.insert('movie_cast', { movie_id: row.id, celebrity_id: c.id })
    for (const g of genres) await db.insert('movie_genres', { movie_id: row.id, genre_id: g.id })
    return row.id
  }
  const storm = await movie('Godavari Storm', 'గోదావరి తుఫాన్', 'in_cinemas', -5, [hero, director], await image('storm'))
  const lamp = await movie('The Last Lamp', 'చివరి దీపం', 'released', -70, [heroine, director])
  await movie('Midnight Charminar', 'అర్ధరాత్రి చార్మినార్', 'upcoming', 40, [hero, heroine])
  await db.insert('user_favourites', { user_id: asha, target: `celebrity:${hero.id}`, celebrity_id: hero.id })
  await db.insert('user_favourites', { user_id: kiran, target: `celebrity:${heroine.id}`, celebrity_id: heroine.id })

  // The films are fictional, so these links only open each provider's homepage.
  for (const p of await db.find('ticket_providers', { name: { $in: ['BookMyShow', 'District'] } })) {
    await db.insert('movie_ticket_links', {
      movie_id: storm, provider_id: p.id, url: p.name === 'BookMyShow' ? 'https://in.bookmyshow.com' : 'https://www.district.in', city: '', is_active: true, sort_order: p.sort_order,
    })
  }
  const drama = await db.one('genres', { name: 'Drama' })
  const ott = async (platformName, title, titleTe, status, offset, type, movieId = null) => {
    const platform = await db.one('ott_platforms', { name: platformName })
    const row = await db.insert('ott_releases', {
      platform_id: platform.id, movie_id: movieId, title, title_te: titleTe, content_type: type, language: 'te', status, release_date: day(offset),
      synopsis: 'Fictional listing used for demos.', genre_id: drama.id, is_featured: status === 'released', destination_url: null, region_note: '',
      poster_media_id: null, image_rights: '', is_active: true,
    })
    if (!['unconfirmed', 'removed'].includes(status)) await db.insert('ott_release_sources', { release_id: row.id, url: platform.homepage_url })
  }
  await ott('Aha', 'The Last Lamp', 'చివరి దీపం', 'released', -10, 'movie', lamp)
  await ott('Netflix', 'Monsoon Street', 'మాన్సూన్ స్ట్రీట్', 'upcoming', 14, 'series')
  await ott('ZEE5', 'Godavari Storm', 'గోదావరి తుఫాన్', 'unconfirmed', 45, 'movie', storm)

  const source = await db.insert('news_sources', { name: 'Demo Cinema Desk', domains: ['example.com'], feed_url: null, permission_note: 'Demo source only', is_active: true })
  const news = (slug, title, titleTe, summary, category, status) => db.insert('news_articles', {
    source_id: source.id, source_url: `https://example.com/${slug}`, title, title_te: titleTe, summary, summary_te: '', category, status,
    is_featured: false, published_at: status === 'published' ? now : null, corrected_at: null, duplicate_of: null, created_by: admin,
  })
  await news('storm', 'Godavari Storm adds early morning shows', 'గోదావరి తుఫాన్‌కు అదనపు ఉదయం ఆటలు', 'Demo item: theatres add early shows for the fictional film after strong weekend demand.', 'box_office', 'published')
  await news('charminar', 'Midnight Charminar trailer date announced', 'అర్ధరాత్రి చార్మినార్ ట్రైలర్ తేదీ ప్రకటన', 'Demo item: the team will release the first trailer next week.', 'trailer', 'pending_review')

  const club = async (name, description, visibility, owner, status, cover, extra = {}) => {
    const row = await db.insert('fan_clubs', {
      name, name_key: name.toLowerCase(), description, rules: 'Be respectful. No spoilers without a warning.', category: 'topic', celebrity_id: null, movie_id: null,
      cover_media_id: cover, visibility, status, is_official: false, review_reason: null, reviewed_by: null, reviewed_at: null, created_by: owner, ...extra,
    })
    if (status === 'approved') await db.insert('fan_club_members', { club_id: row.id, user_id: owner, role: 'admin', status: 'active', permissions: ['publish', 'members', 'content'] })
    return row.id
  }
  const fdfs = await club('First Day First Show', 'For fans who never miss the first show.', 'public', asha, 'approved', await image('crowd'))
  await club('Cinematography Circle', 'A private club for discussing frames and lenses.', 'private', kiran, 'approved', await image('camera'))
  await club('Classic Telugu Cinema', 'Remembering the golden era of Telugu films.', 'public', kiran, 'pending', await image('projector'))
  await db.insert('fan_club_members', { club_id: fdfs, user_id: kiran, role: 'member', status: 'active', permissions: [] })

  // One official club for each demo star. Meera's club has no cover, to show the fallback poster.
  for (const [star, name, picture] of [[hero, 'Arjun Velluri Fans', 'actor'], [heroine, 'Meera Kolanu Fans', null], [director, 'Raghava Teja Fans', 'director']]) {
    await club(name, 'The official fan club. Fans who choose this star when they sign up join automatically.', 'public', admin, 'approved', picture && await image(picture), {
      category: 'celebrity', celebrity_id: star.id, is_official: true, official_key: star.id, rules: "Be respectful. Celebrate, don't attack other fans.", reviewed_by: admin, reviewed_at: now,
    })
  }
  // Demo fans: Asha is a super member, so she can see the members-only features. Kiran has no plan.
  for (const [member, star] of [[asha, hero], [kiran, heroine]]) {
    await db.update('user_profiles', { user_id: member }, { $set: { fan_of_celebrity_id: star.id, instagram_url: 'https://www.instagram.com/' } })
    const official = await db.one('fan_clubs', { celebrity_id: star.id, is_official: true })
    await db.insertIfNew('fan_club_members', { club_id: official.id, user_id: member }, { role: 'member', status: 'active', permissions: [] })
  }

  const post = async (author, body, minutes, extra = {}) => {
    const row = await db.insert('posts', {
      author_id: author, kind: 'text', body, club_id: extra.club ?? null, movie_id: extra.movie ?? null, celebrity_id: null, link_url: null,
      is_announcement: false, status: 'published', moderation_note: null, created_at: new Date(now - minutes * 60_000),
    })
    for (const [, tag] of body.matchAll(/#([\p{L}\p{M}\p{N}_]+)/gu)) await db.insertIfNew('post_hashtags', { post_id: row.id, tag: tag.toLowerCase() }, {})
    return row.id
  }
  const first = await post(asha, 'Interval scene lo theatre motham whistles! #GodavariStorm #FDFS', 25, { movie: storm })
  await post(kiran, 'చివరి దీపం చూశారా? క్లైమాక్స్ అద్భుతంగా ఉంది. #చివరిదీపం', 120, { movie: lamp })
  await post(asha, 'Meet at the main gate at 6 AM on Friday.', 60, { club: fdfs })
  await db.insert('reactions', { user_id: kiran, post_id: first, comment_id: null, type: 'whistle' })
  await db.insert('comments', { post_id: first, parent_id: null, author_id: kiran, body: 'Same here! The background score was superb.', status: 'published', moderation_note: null })
  await db.insert('follows', { follower_id: asha, followee_id: kiran, status: 'accepted' })
  await db.insert('follows', { follower_id: kiran, followee_id: asha, status: 'accepted' })
  await db.insert('reports', {
    reporter_id: kiran, target_type: 'post', target_id: first, subject_user_id: asha, category: 'spam', details: 'Demo report',
    evidence: { text: 'Interval scene lo theatre motham whistles!' }, priority: 1, status: 'open', open_key: `${kiran}:post:${first}`,
    assigned_to: null, outcome: null, outcome_reason: null, resolved_at: null,
  })

  const category = async (name) => (await db.one('job_categories', { name })).id
  const job = async (categoryName, title, status, flags) => db.insert('jobs', {
    submitted_by: kiran, category_id: await category(categoryName), title, organisation: 'Demo Films',
    description: 'Fictional listing used for demos. The team needs someone for a schedule lasting six weeks in Hyderabad.', location: 'Hyderabad',
    experience: '2 years', eligibility: 'Telugu speaker', compensation: '', apply_method: 'email', apply_value: 'jobs@example.com', deadline: day(21),
    status, risk_flags: flags, review_reason: null, reviewed_by: null, reviewed_at: now,
  })
  await job('Assistant direction', 'Assistant director for a feature film', 'approved', [])
  await job('Acting', 'Open auditions, registration fee needed', 'pending', ['asks_for_money'])

  // Paid features are switched on for the demo, with placeholder prices and terms.
  await db.updateMany('subscription_plans', {}, { $set: { is_active: true, terms: 'Demo terms. Prices and benefits are not final.' } })
  await db.update('subscription_plans', { key: 'regular' }, {
    $set: { benefits: ['Post in fan clubs', 'Animated reactions'], benefits_te: ['ఫ్యాన్ క్లబ్‌లలో పోస్ట్ చేయండి', 'యానిమేటెడ్ స్పందనలు'] },
  })
  await db.update('subscription_plans', { key: 'super' }, {
    $set: {
      fotd_discount_percent: 20,
      benefits: ['Post in fan clubs', 'Animated reactions', 'Hide unfair posts in your clubs', '20% off Fan of the Day'],
      benefits_te: ['ఫ్యాన్ క్లబ్‌లలో పోస్ట్ చేయండి', 'యానిమేటెడ్ స్పందనలు', 'మీ క్లబ్‌లలో అనుచిత పోస్ట్‌లను దాచండి', 'ఫ్యాన్ ఆఫ్ ది డేపై 20% తగ్గింపు'],
    },
  })
  for (const [key, points] of [['referral_rewarded', 100], ['profile_completed', 50], ['post_published', 5]]) {
    await db.update('points_rules', { key }, { $set: { is_active: true, points } })
  }
  await db.insert('points_rewards', { name: 'Demo poster', name_te: 'డెమో పోస్టర్', description: 'Example reward', cost: 100, is_active: true })
  await db.insert('points_rewards', { name: 'Movie ticket voucher', name_te: 'సినిమా టికెట్ వోచర్', description: 'A gift voucher for one movie ticket, sent by our team', cost: 500, is_active: true })
  await db.updateMany('app_settings', { key: { $in: ['subscriptions_enabled', 'fotd_enabled'] } }, { $set: { value: true } })
  await db.update('app_settings', { key: 'fotd_rules' }, {
    $set: {
      value: {
        en: 'Demo rules. You can cancel up to 48 hours before your slot and ask for a refund. To reschedule, contact support.',
        te: 'డెమో నియమాలు. మీ స్లాట్‌కు 48 గంటల ముందు వరకు రద్దు చేసి రీఫండ్ కోరవచ్చు. తేదీ మార్పు కోసం సహాయ బృందాన్ని సంప్రదించండి.',
      },
    },
  })

  // Asha has an active super membership.
  const plan = await db.one('subscription_plans', { key: 'super' })
  const reference = `demo_${randomCode(12)}`
  const payment = await db.insert('payments', {
    user_id: asha, purpose: 'subscription', amount: plan.price, currency: 'INR', status: 'paid', provider: 'mock', provider_order_id: reference,
    provider_payment_id: reference, checkout_url: null, idempotency_key: reference, exception: null, resolution_note: null, paid_at: now,
  })
  await db.insert('subscriptions', {
    user_id: asha, plan_id: plan.id, payment_id: payment.id, validity_days: plan.validity_days, status: 'active', starts_at: now, expires_at: new Date(now.getTime() + plan.validity_days * DAY),
  })

  // Each Fan of the Day slot is one Indian calendar day. Kiran is today's Fan of the Day.
  for (let n = 0; n <= 10; n++) {
    const date = day(n)
    const slot = await db.insert('fan_of_day_slots', { slot_date: date, label: 'Full day', starts_at: istMidnight(date), ends_at: istMidnight(day(n + 1)), price: 49900, is_active: true })
    if (n === 0) {
      await db.insert('fan_of_day_bookings', {
        slot_id: slot.id, user_id: kiran, payment_id: null, message: 'Arjun anna fans, see you at the first show!', status: 'confirmed', live_slot: slot.id,
        hold_expires_at: null, status_reason: null, start_notified: true,
      })
    }
  }

  const channel = await db.insert('youtube_channels', {
    name: 'YouTube Movies (demo link)', url: 'https://www.youtube.com/@youtubemovies', description: 'Replace with approved official channels', is_featured: false, is_active: true, sort_order: 0,
  })
  await db.insert('youtube_videos', {
    channel_id: channel.id, movie_id: null, title: 'Demo video link', url: 'https://www.youtube.com/feed/trending', language: 'te', availability: 'available', is_featured: false, is_active: true,
  })
  await db.insert('tv_channels', {
    name: 'Demo TV', url: 'https://example.com', domains: ['example.com'], language: 'te', description: 'Replace with approved official channels', is_featured: false, is_active: true, sort_order: 0,
  })
  // The movie video tiles (trailers, interviews and so on) come from setup.js, so every database has them.
  // The client will supply the real links. These only show how the section looks.
  const live = [
    ['tv', 'Demo news channel', 'Replace with a free live TV link from the client', 'https://example.com/tv/news', 'te', 1],
    ['tv', 'Demo movie channel', 'Replace with a free live TV link from the client', 'https://example.com/tv/movies', 'te', 2],
    ['ott', 'Demo free movies', 'Replace with a free OTT link from the client', 'https://example.com/ott', 'te', 1],
    ['fm', 'Demo FM 98.3', 'Replace with a live FM link from the client', 'https://example.com/fm/983', 'te', 1],
    ['fm', 'Demo FM 104', 'Replace with a live FM link from the client', 'https://example.com/fm/104', 'hi', 2],
  ]
  for (const [kind, name, description, url, language, sortOrder] of live) {
    await db.insert('live_links', { id: newId(), kind, name, description, url, language, is_active: true, sort_order: sortOrder })
  }
  console.log('Demo data added. Sign in as +919000000001 (Super Admin), 2 (moderator), 3 (editor), or 11 and 12 (fans). The code is 123456.')
}

/**
 * Demo data for the redesign the client sent on 2 Dec 2026: banners on Home, designations, more directors and a
 * photo post. Safe to run again, so it also updates a database that already has the first demo data.
 */
async function seedRedesign() {
  const admin = await db.one('users', { phone: '+919000000001' })
  if (!admin || await db.exists('app_settings', { key: 'demo_redesign_seeded' })) return
  const user = async (phone) => (await db.one('users', { phone })).id
  const [asha, kiran] = [await user('+919000000011'), await user('+919000000012')]
  const image = async (owner, purpose, name) => {
    const media = await saveUpload(owner, purpose, await art(name))
    await db.update('media_assets', { id: media.id }, { $set: { status: 'attached' } })
    return media.id
  }
  const designation = async (key) => (await db.one('designations', { key }))?.id ?? null
  await db.update('user_profiles', { user_id: asha }, { $set: { designation_id: await designation('vip_hard_core_verified_fan') } })
  await db.update('user_profiles', { user_id: kiran }, { $set: { designation_id: await designation('fan') } })

  // Two more directors, for "Fav Star Director" when signing up.
  for (const [name, nameTe] of [['K. Satya Murthy', 'కె. సత్య మూర్తి'], ['Vamsi Rao', 'వంశీ రావు']]) {
    await db.insertIfNew('celebrities', { name }, { name_te: nameTe, profession: 'director', bio: 'Fictional person used for demos.', photo_media_id: null, image_rights: '', is_active: true })
  }

  // Banners at the top of Home. Admins change these in Settings, Banners.
  const banners = [['Godavari Storm in cinemas now', 'గోదావరి తుఫాన్ ఇప్పుడు థియేటర్లలో', 'storm'], ['First Day First Show', 'ఫస్ట్ డే ఫస్ట్ షో', 'crowd'], ['Meet the stars', 'తారలను కలవండి', 'actor']]
  for (const [i, [title, titleTe, picture]] of banners.entries()) {
    await db.insert('banners', { title, title_te: titleTe, link_url: null, media_id: await image(admin.id, 'catalogue', picture), starts_at: null, ends_at: null, is_active: true, sort_order: i + 1 })
  }

  // A photo post, so Home shows how pictures look.
  const club = await db.one('fan_clubs', { name: 'First Day First Show' })
  const storm = await db.one('movies', { title: 'Godavari Storm' })
  const post = await db.insert('posts', {
    author_id: kiran, kind: 'photo', body: 'Housefull at the first show! The crowd went wild. #GodavariStorm #FDFS', club_id: null, movie_id: storm?.id ?? null,
    celebrity_id: null, link_url: null, is_announcement: false, status: 'published', moderation_note: null, created_at: new Date(Date.now() - 10 * 60_000),
  })
  await db.insert('post_media', { post_id: post.id, media_id: await image(kiran, 'post', 'crowd'), sort_order: 0 })
  for (const tag of ['godavaristorm', 'fdfs']) await db.insertIfNew('post_hashtags', { post_id: post.id, tag }, {})
  await db.insertIfNew('reactions', { user_id: asha, post_id: post.id, comment_id: null }, { type: 'fire' })
  await db.insertIfNew('post_shares', { post_id: post.id, user_id: asha }, {})
  if (club) await db.insertIfNew('post_shares', { post_id: post.id, user_id: admin.id }, {})
  await db.insert('app_settings', { key: 'demo_redesign_seeded', value: true, description: 'Demo data for the redesign has been added', is_public: false })
  console.log('Demo data for the redesign added.')
}

/** Demo pictures for the places the client asked admins to control on 7 Dec 2026: login, Book Tickets and Fan Clubs. */
async function seedUiNotes() {
  const admin = await db.one('users', { phone: '+919000000001' })
  if (!admin || await db.exists('app_settings', { key: 'demo_ui_notes_seeded_3' })) return
  const image = async (name) => {
    const media = await saveUpload(admin.id, 'catalogue', await art(name))
    await db.update('media_assets', { id: media.id }, { $set: { status: 'attached' } })
    return media.id
  }
  const pictures = [
    ['login', 'Welcome to ALLU BABA', 'ALLU BABAకి స్వాగతం', 'crowd'], ['login', 'Celebrate your stars', 'మీ స్టార్‌లను సెలబ్రేట్ చేయండి', 'projector'],
    ['tickets', 'Godavari Storm in cinemas now', 'గోదావరి తుఫాన్ ఇప్పుడు థియేటర్లలో', 'storm'], ['tickets', 'Book the first day first show', 'ఫస్ట్ డే ఫస్ట్ షో బుక్ చేయండి', 'camera'],
    ['clubs', 'Join your star’s fan club', 'మీ స్టార్ ఫ్యాన్ క్లబ్‌లో చేరండి', 'actor'], ['clubs', 'Start a group for your area', 'మీ ఏరియా కోసం గ్రూప్ ప్రారంభించండి', 'director'],
  ]
  for (const [i, [placement, title, titleTe, picture]] of pictures.entries()) {
    if (await db.exists('banners', { placement, title })) continue
    await db.insert('banners', { placement, title, title_te: titleTe, link_url: null, media_id: await image(picture), starts_at: null, ends_at: null, is_active: true, sort_order: i + 1 })
  }
  // Every main group and every club gets a picture, as the client asked. Admins replace these in the admin panel.
  const pictureFor = { hero: 'actor', heroine: 'crowd', influencer: 'camera', director: 'director', music_director: 'projector', singer: 'crowd',
    dancer: 'crowd', producer: 'camera', comedian: 'actor', villain: 'storm', youtuber: 'camera', movie_lovers: 'projector' }
  const uploaded = {}
  const once = async (name) => (uploaded[name] ??= await image(name))
  for (const category of await db.find('club_categories', { banner_media_id: null })) {
    await db.update('club_categories', { id: category.id }, { $set: { banner_media_id: await once(pictureFor[category.key] ?? 'projector') } })
  }
  const names = Object.values(pictureFor)
  for (const [i, club] of (await db.find('fan_clubs', { cover_media_id: null, celebrity_id: null })).entries()) {
    await db.update('fan_clubs', { id: club.id }, { $set: { cover_media_id: await once(names[i % names.length]) } })
  }
  await db.insert('app_settings', { key: 'demo_ui_notes_seeded_3', value: true, description: 'Demo pictures for the login screen and Book Tickets have been added', is_public: false })
  console.log('Demo pictures for login, Book Tickets and Fan Clubs added.')
}

await seed()
await seedRedesign()
await seedUiNotes()
await close()
process.exit(0)
