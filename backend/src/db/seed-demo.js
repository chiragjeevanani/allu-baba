// Demo data for development. Every person, film and source is fictional. Refuses to run in production.
import { config } from '../config.js'
import { randomCode } from '../lib/util.js'
import { pool, transaction } from './index.js'
import { migrate } from './migrate.js'
import { seedMeeting } from './seed-demo-meeting.js'

if (config.isProduction && !config.demo) throw new Error('Demo data can only be added in production when DEMO_MODE=true')
await migrate()

await transaction(async (tx) => {
  if (await tx.one("SELECT 1 FROM users WHERE phone = '+919000000001'")) return console.log('Demo data is already there.')

  const addUser = async (phone, name, username, city, role, scopes = []) => {
    const { id } = await tx.one("INSERT INTO users (phone, referral_code, onboarded_at, terms_accepted_at, terms_version) VALUES ($1,$2,now(),now(),'draft-1') RETURNING id", [phone, randomCode()])
    await tx.query("INSERT INTO user_profiles (user_id, username, display_name, city, bio, preferred_language) VALUES ($1,$2,$3,$4,'Demo account','en')", [id, username, name, city])
    if (role) await tx.query('INSERT INTO user_roles (user_id, role, scopes) VALUES ($1,$2,$3)', [id, role, scopes])
    return id
  }
  const admin = await addUser('+919000000001', 'Demo Super Admin', 'demo_admin', 'Hyderabad', 'super_admin')
  await addUser('+919000000002', 'Demo Moderator', 'demo_moderator', 'Vijayawada', 'moderator')
  await addUser('+919000000003', 'Demo Editor', 'demo_editor', 'Tirupati', 'editor', ['news', 'movies', 'ott', 'discovery'])
  const asha = await addUser('+919000000011', 'Asha Demo', 'asha.demo', 'Hyderabad')
  const kiran = await addUser('+919000000012', 'Kiran Demo', 'kiran.demo', 'Visakhapatnam')

  const celebrity = (name, te, profession) => tx.one("INSERT INTO celebrities (name, name_te, profession, bio) VALUES ($1,$2,$3,'Fictional person used for demos.') RETURNING id", [name, te, profession])
  const hero = await celebrity('Arjun Velluri', 'అర్జున్ వెల్లూరి', 'actor')
  const heroine = await celebrity('Meera Kolanu', 'మీరా కొలను', 'actress')
  const director = await celebrity('S. Raghava Teja', 'ఎస్. రాఘవ తేజ', 'director')
  const movie = async (title, te, status, days, cast) => {
    const row = await tx.one(
      "INSERT INTO movies (title, title_te, language, release_status, release_date, locations, synopsis) VALUES ($1,$2,'te',$3,current_date + $4::int,'{Hyderabad,Vijayawada}','Fictional film used for demos.') RETURNING id", [title, te, status, days])
    for (const c of cast) await tx.query('INSERT INTO movie_cast VALUES ($1,$2)', [row.id, c.id])
    await tx.query("INSERT INTO movie_genres SELECT $1, id FROM genres WHERE name IN ('Action','Drama')", [row.id])
    return row.id
  }
  const storm = await movie('Godavari Storm', 'గోదావరి తుఫాన్', 'in_cinemas', -5, [hero, director])
  const lamp = await movie('The Last Lamp', 'చివరి దీపం', 'released', -70, [heroine, director])
  await movie('Midnight Charminar', 'అర్ధరాత్రి చార్మినార్', 'upcoming', 40, [hero, heroine])
  await tx.query('INSERT INTO user_favourites (user_id, celebrity_id) VALUES ($1,$2),($3,$4)', [asha, hero.id, kiran, heroine.id])

  // The films are fictional, so these links only open each provider's homepage.
  await tx.query("INSERT INTO movie_ticket_links (movie_id, provider_id, url, sort_order) SELECT $1, id, 'https://' || (CASE name WHEN 'BookMyShow' THEN 'in.bookmyshow.com' ELSE 'www.district.in' END), sort_order FROM ticket_providers WHERE name IN ('BookMyShow','District')", [storm])
  const ott = async (platform, title, te, status, days, type, movieId = null) => {
    const row = await tx.one(
      `INSERT INTO ott_releases (platform_id, movie_id, title, title_te, content_type, language, status, release_date, synopsis, genre_id, is_featured)
       SELECT p.id, $2::uuid, $3, $4, $5, 'te', $6, current_date + $7::int, 'Fictional listing used for demos.', (SELECT id FROM genres WHERE name = 'Drama'), $6 = 'released' FROM ott_platforms p WHERE p.name = $1 RETURNING id, platform_id`,
      [platform, movieId, title, te, type, status, days])
    if (!['unconfirmed', 'removed'].includes(status)) await tx.query('INSERT INTO ott_release_sources (release_id, url) SELECT $1, homepage_url FROM ott_platforms WHERE id = $2', [row.id, row.platform_id])
  }
  await ott('Aha', 'The Last Lamp', 'చివరి దీపం', 'released', -10, 'movie', lamp)
  await ott('Netflix', 'Monsoon Street', 'మాన్సూన్ స్ట్రీట్', 'upcoming', 14, 'series')
  await ott('ZEE5', 'Godavari Storm', 'గోదావరి తుఫాన్', 'unconfirmed', 45, 'movie', storm)

  const source = await tx.one("INSERT INTO news_sources (name, domains, permission_note) VALUES ('Demo Cinema Desk','{example.com}','Demo source only') RETURNING id")
  const news = (slug, title, te, summary, category, status) => tx.query(
    "INSERT INTO news_articles (source_id, source_url, title, title_te, summary, category, status, published_at, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,CASE WHEN $7 = 'published' THEN now() END,$8)",
    [source.id, `https://example.com/${slug}`, title, te, summary, category, status, admin])
  await news('storm', 'Godavari Storm adds early morning shows', 'గోదావరి తుఫాన్‌కు అదనపు ఉదయం ఆటలు', 'Demo item: theatres add early shows for the fictional film after strong weekend demand.', 'box_office', 'published')
  await news('charminar', 'Midnight Charminar trailer date announced', 'అర్ధరాత్రి చార్మినార్ ట్రైలర్ తేదీ ప్రకటన', 'Demo item: the team will release the first trailer next week.', 'trailer', 'pending_review')

  const club = async (name, description, visibility, owner, status = 'approved') => {
    const { id } = await tx.one("INSERT INTO fan_clubs (name, description, rules, category, visibility, status, created_by) VALUES ($1,$2,'Be respectful. No spoilers without a warning.','topic',$3,$4,$5) RETURNING id", [name, description, visibility, status, owner])
    if (status === 'approved') await tx.query("INSERT INTO fan_club_members VALUES ($1,$2,'admin','active','{publish,members,content}')", [id, owner])
    return id
  }
  const fdfs = await club('First Day First Show', 'For fans who never miss the first show.', 'public', asha)
  await club('Cinematography Circle', 'A private club for discussing frames and lenses.', 'private', kiran)
  await club('Classic Telugu Cinema', 'Remembering the golden era of Telugu films.', 'public', kiran, 'pending')
  await tx.query("INSERT INTO fan_club_members (club_id, user_id, status) VALUES ($1,$2,'active')", [fdfs, kiran])

  const post = async (author, body, minutes, extra = {}) => {
    const { id } = await tx.one("INSERT INTO posts (author_id, kind, body, club_id, movie_id, created_at) VALUES ($1,'text',$2,$3,$4, now() - make_interval(mins => $5)) RETURNING id", [author, body, extra.club, extra.movie, minutes])
    for (const [, tag] of body.matchAll(/#([\p{L}\p{M}\p{N}_]+)/gu)) await tx.query('INSERT INTO post_hashtags VALUES ($1,$2)', [id, tag.toLowerCase()])
    return id
  }
  const first = await post(asha, 'Interval scene lo theatre motham whistles! #GodavariStorm #FDFS', 25, { movie: storm })
  await post(kiran, 'చివరి దీపం చూశారా? క్లైమాక్స్ అద్భుతంగా ఉంది. #చివరిదీపం', 120, { movie: lamp })
  await post(asha, 'Meet at the main gate at 6 AM on Friday.', 60, { club: fdfs })
  await tx.query("INSERT INTO reactions (user_id, post_id, type) VALUES ($1,$2,'whistle')", [kiran, first])
  await tx.query("INSERT INTO comments (post_id, author_id, body) VALUES ($1,$2,'Same here! The background score was superb.')", [first, kiran])
  await tx.query("INSERT INTO follows VALUES ($1,$2,'accepted'),($2,$1,'accepted')", [asha, kiran])
  await tx.query(
    "INSERT INTO reports (reporter_id, target_type, target_id, subject_user_id, category, details, evidence, priority) VALUES ($1,'post',$2,$3,'spam','Demo report',$4,1)",
    [kiran, first, asha, JSON.stringify({ text: 'Interval scene lo theatre motham whistles!' })])

  const job = (category, title, status, flags) => tx.query(
    `INSERT INTO jobs (submitted_by, category_id, title, organisation, description, location, experience, eligibility, apply_method, apply_value, deadline, status, risk_flags, reviewed_at)
     SELECT $1, id, $3, 'Demo Films', 'Fictional listing used for demos. The team needs someone for a schedule lasting six weeks in Hyderabad.', 'Hyderabad', '2 years', 'Telugu speaker', 'email', 'jobs@example.com', current_date + 21, $4, $5, now()
     FROM job_categories WHERE name = $2`, [kiran, category, title, status, flags])
  await job('Assistant direction', 'Assistant director for a feature film', 'approved', [])
  await job('Acting', 'Open auditions, registration fee needed', 'pending', ['asks_for_money'])

  await tx.query("UPDATE subscription_plans SET is_active = true, terms = 'Demo terms. Prices and benefits are not final.', benefits = '{Demo member badge}', benefits_te = '{డెమో సభ్యుల బ్యాడ్జ్}'")
  await tx.query("UPDATE subscription_plans SET benefits = '{Demo member badge,20% off Fan of the Day}', benefits_te = '{డెమో సభ్యుల బ్యాడ్జ్,ఫ్యాన్ ఆఫ్ ది డేపై 20% తగ్గింపు}', fotd_discount_percent = 20 WHERE key = 'super'")
  await tx.query("UPDATE points_rules SET is_active = true, points = CASE key WHEN 'referral_rewarded' THEN 100 WHEN 'profile_completed' THEN 50 ELSE 5 END")
  await tx.query("INSERT INTO points_rewards (name, name_te, description, cost, is_active) VALUES ('Demo poster','డెమో పోస్టర్','Example reward',100,true)")
  await tx.query("UPDATE app_settings SET value = 'true' WHERE key IN ('subscriptions_enabled','fotd_enabled')")
  await tx.query("UPDATE app_settings SET value = $1 WHERE key = 'fotd_rules'", [JSON.stringify({
    en: 'Demo rules. You can cancel up to 48 hours before your slot and ask for a refund. To reschedule, contact support.',
    te: 'డెమో నియమాలు. మీ స్లాట్‌కు 48 గంటల ముందు వరకు రద్దు చేసి రీఫండ్ కోరవచ్చు. తేదీ మార్పు కోసం సహాయ బృందాన్ని సంప్రదించండి.',
  })])
  // Each slot is one Indian calendar day.
  await tx.query(
    `INSERT INTO fan_of_day_slots (slot_date, starts_at, ends_at, price)
     SELECT d, d::timestamp AT TIME ZONE 'Asia/Kolkata', (d + 1)::timestamp AT TIME ZONE 'Asia/Kolkata', 49900
     FROM (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date + n AS d FROM generate_series(0, 10) n) days`)
  await tx.query(
    "INSERT INTO fan_of_day_bookings (slot_id, user_id, message, status, start_notified) SELECT id, $1, 'Cinema is my celebration!', 'confirmed', true FROM fan_of_day_slots WHERE starts_at <= now() AND ends_at > now() LIMIT 1", [asha])
  const channel = await tx.one("INSERT INTO youtube_channels (name, url, description) VALUES ('YouTube Movies (demo link)','https://www.youtube.com/@youtubemovies','Replace with approved official channels') RETURNING id")
  await tx.query("INSERT INTO youtube_videos (channel_id, title, url, language) VALUES ($1,'Demo video link','https://www.youtube.com/feed/trending','te')", [channel.id])
  await tx.query("INSERT INTO tv_channels (name, url, domains, language, description) VALUES ('Demo TV','https://example.com','{example.com}','te','Replace with approved official channels')")
  console.log('Demo data added. Sign in as +919000000001 (Super Admin), 2 (moderator), 3 (editor), or 11 and 12 (fans).')
})
await transaction(seedMeeting)
console.log('Demo data for the client meeting changes is ready.')
await pool.end()
