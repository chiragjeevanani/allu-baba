import { fileURLToPath } from 'node:url'
import { close, connect, db } from './index.js'

// Creates the indexes and reference data. Safe to run on every deploy: nothing is created twice.
// Unique indexes carry the rules the database itself must guarantee, such as one live booking per slot.

const has = (field) => ({ [field]: { $exists: true } })
const isText = (field) => ({ [field]: { $type: 'string' } })

/** [collection, keys, options]. id is unique everywhere, so it is added for every collection below. */
const INDEXES = [
  ['users', { phone: 1 }, { unique: true, partialFilterExpression: isText('phone') }],
  ['users', { referral_code: 1 }, { unique: true }],
  ['languages', { code: 1 }, { unique: true }],
  ['media_assets', { storage_key: 1 }, { unique: true }],
  ['media_assets', { status: 1, created_at: 1 }],
  ['user_profiles', { user_id: 1 }, { unique: true }],
  ['user_profiles', { username_lower: 1 }, { unique: true }],
  ['user_profiles', { fan_of_celebrity_id: 1 }],
  ['user_roles', { user_id: 1, role: 1 }, { unique: true }],
  ['user_sessions', { token_hash: 1 }, { unique: true }],
  ['user_sessions', { user_id: 1 }],
  ['user_sessions', { previous_hash: 1 }],
  ['otp_challenges', { phone: 1, created_at: -1 }],
  ['otp_challenges', { ip_hash: 1, created_at: -1 }],
  ['account_deletion_requests', { pending_key: 1 }, { unique: true, partialFilterExpression: has('pending_key') }],
  ['genres', { name: 1 }, { unique: true }],
  ['movies', { release_date: -1 }],
  ['movie_genres', { movie_id: 1, genre_id: 1 }, { unique: true }],
  ['movie_cast', { movie_id: 1, celebrity_id: 1 }, { unique: true }],
  ['movie_cast', { celebrity_id: 1 }],
  ['user_favourites', { user_id: 1, target: 1 }, { unique: true }],
  // Club names are unique unless the club was rejected, and each star has at most one official club.
  ['fan_clubs', { name_key: 1 }, { unique: true, partialFilterExpression: has('name_key') }],
  ['fan_clubs', { official_key: 1 }, { unique: true, partialFilterExpression: has('official_key') }],
  ['fan_club_members', { club_id: 1, user_id: 1 }, { unique: true }],
  ['fan_club_members', { user_id: 1, status: 1 }],
  ['club_admin_requests', { pending_key: 1 }, { unique: true, partialFilterExpression: has('pending_key') }],
  ['posts', { status: 1, created_at: -1 }],
  ['posts', { author_id: 1, created_at: -1 }],
  ['posts', { club_id: 1, created_at: -1 }],
  ['posts', { movie_id: 1, created_at: -1 }],
  ['posts', { celebrity_id: 1, created_at: -1 }],
  ['post_media', { media_id: 1 }, { unique: true }],
  ['post_media', { post_id: 1 }],
  ['post_hashtags', { post_id: 1, tag: 1 }, { unique: true }],
  ['post_hashtags', { tag: 1 }],
  ['comments', { post_id: 1, created_at: 1 }],
  ['comments', { parent_id: 1 }],
  ['reactions', { user_id: 1, post_id: 1, comment_id: 1 }, { unique: true }],
  ['reactions', { post_id: 1 }],
  ['reactions', { comment_id: 1 }],
  ['saved_posts', { user_id: 1, post_id: 1 }, { unique: true }],
  ['follows', { follower_id: 1, followee_id: 1 }, { unique: true }],
  ['follows', { followee_id: 1, status: 1 }],
  ['blocks', { blocker_id: 1, blocked_id: 1 }, { unique: true }],
  ['blocks', { blocked_id: 1 }],
  // One open report per person and item.
  ['reports', { open_key: 1 }, { unique: true, partialFilterExpression: has('open_key') }],
  ['reports', { status: 1, priority: -1, created_at: 1 }],
  ['moderation_actions', { subject_user_id: 1, created_at: -1 }],
  ['moderation_actions', { target_type: 1, target_id: 1 }],
  ['appeals', { action_id: 1 }, { unique: true }],
  ['payments', { user_id: 1, idempotency_key: 1 }, { unique: true }],
  ['payments', { provider: 1, provider_order_id: 1 }, { unique: true, partialFilterExpression: isText('provider_order_id') }],
  ['payments', { provider: 1, provider_payment_id: 1 }, { unique: true, partialFilterExpression: isText('provider_payment_id') }],
  ['payments', { status: 1, created_at: -1 }],
  ['payment_events', { provider: 1, event_id: 1 }, { unique: true }],
  ['refunds', { payment_id: 1 }, { unique: true }],
  ['refunds', { provider_refund_id: 1 }, { unique: true, partialFilterExpression: isText('provider_refund_id') }],
  ['subscription_plans', { key: 1 }, { unique: true }],
  ['subscriptions', { payment_id: 1 }, { unique: true }],
  ['subscriptions', { user_id: 1, status: 1, expires_at: 1 }],
  ['fan_of_day_slots', { slot_date: 1, label: 1 }, { unique: true }],
  // The database itself guarantees one live booking per slot, whatever the application does.
  ['fan_of_day_bookings', { live_slot: 1 }, { unique: true, partialFilterExpression: has('live_slot') }],
  ['fan_of_day_bookings', { payment_id: 1 }, { unique: true, partialFilterExpression: isText('payment_id') }],
  ['fan_of_day_bookings', { user_id: 1, created_at: -1 }],
  ['ticket_providers', { name: 1 }, { unique: true }],
  ['movie_ticket_links', { movie_id: 1, provider_id: 1, city: 1 }, { unique: true }],
  ['ott_platforms', { name: 1 }, { unique: true }],
  ['ott_releases', { status: 1, release_date: 1 }],
  ['ott_release_sources', { release_id: 1, url: 1 }, { unique: true }],
  ['job_categories', { name: 1 }, { unique: true }],
  ['user_job_interests', { user_id: 1, category_id: 1 }, { unique: true }],
  ['jobs', { status: 1, deadline: 1 }],
  ['news_sources', { name: 1 }, { unique: true }],
  ['news_articles', { source_url: 1 }, { unique: true, partialFilterExpression: isText('source_url') }],
  ['news_articles', { status: 1, published_at: -1 }],
  ['news_review_history', { article_id: 1, created_at: 1 }],
  ['youtube_channels', { url: 1 }, { unique: true }],
  ['youtube_videos', { url: 1 }, { unique: true }],
  ['tv_channels', { name: 1 }, { unique: true }],
  ['points_rules', { key: 1 }, { unique: true }],
  ['points_ledger', { user_id: 1, reference: 1 }, { unique: true }],
  ['points_ledger', { reverses_id: 1 }, { unique: true, partialFilterExpression: isText('reverses_id') }],
  ['points_ledger', { user_id: 1, created_at: -1 }],
  ['points_redemptions', { ledger_id: 1 }, { unique: true }],
  ['referrals', { invitee_id: 1 }, { unique: true }],
  ['referrals', { inviter_id: 1, created_at: -1 }],
  ['notifications', { user_id: 1, event_key: 1 }, { unique: true }],
  ['notifications', { user_id: 1, created_at: -1 }],
  ['notifications', { push_status: 1, push_next_at: 1 }],
  ['notification_preferences', { user_id: 1, category: 1 }, { unique: true }],
  ['device_tokens', { token: 1 }, { unique: true }],
  ['device_tokens', { user_id: 1 }],
  ['audit_logs', { created_at: -1 }],
  ['audit_logs', { target_type: 1, target_id: 1 }],
  ['app_settings', { key: 1 }, { unique: true }],
  ['language_strings', { language: 1, key: 1 }, { unique: true }],
  ['legal_pages', { slug: 1, language: 1 }, { unique: true }],
  ['youtube_shortcuts', { sort_order: 1 }],
  ['live_links', { kind: 1, sort_order: 1 }],
  ['banners', { sort_order: 1 }],
  ['designations', { key: 1 }, { unique: true, partialFilterExpression: isText('key') }],
  ['designations', { sort_order: 1 }],
  ['migrations', { key: 1 }, { unique: true }],
  ['user_profiles', { designation_id: 1 }],
  ['post_shares', { post_id: 1, user_id: 1 }, { unique: true }],
  ['job_applications', { user_id: 1, job_id: 1 }, { unique: true }],
  ['job_applications', { user_id: 1, created_at: -1 }],
  ['points_rewards', { cost: 1 }],
  ['tv_programmes', { channel_id: 1 }],
  ['grievances', { status: 1, created_at: -1 }],
  ['club_admin_requests', { club_id: 1, status: 1 }],
]

// Reference data, as [collection, unique key fields, rows]. Existing rows are left as they are.
const REFERENCE = [
  ['languages', ['code'], [
    { code: 'te', name: 'Telugu', native_name: 'తెలుగు', ui_enabled: true, sort_order: 1 },
    { code: 'en', name: 'English', native_name: 'English', ui_enabled: true, sort_order: 2 },
    { code: 'hi', name: 'Hindi', native_name: 'हिन्दी', ui_enabled: true, sort_order: 3 },
    { code: 'ta', name: 'Tamil', native_name: 'தமிழ்', ui_enabled: false, sort_order: 4 },
    { code: 'ml', name: 'Malayalam', native_name: 'മലയാളം', ui_enabled: false, sort_order: 5 },
    { code: 'kn', name: 'Kannada', native_name: 'ಕನ್ನಡ', ui_enabled: false, sort_order: 6 },
  ]],
  ['roles', ['key'], [
    { key: 'moderator', name: 'Content Moderator', description: 'Reviews assigned reports and content' },
    { key: 'editor', name: 'Content Editor', description: 'Manages assigned news, movies, OTT and discovery content' },
    { key: 'super_admin', name: 'Super Admin', description: 'Full platform administration' },
  ]],
  ['genres', ['name'], [
    ['Action', 'యాక్షన్'], ['Drama', 'డ్రామా'], ['Comedy', 'కామెడీ'], ['Romance', 'రొమాన్స్'],
    ['Thriller', 'థ్రిల్లర్'], ['Family', 'ఫ్యామిలీ'], ['Historical', 'చారిత్రకం'], ['Fantasy', 'ఫాంటసీ'],
  ].map(([name, name_te]) => ({ name, name_te }))],
  ['job_categories', ['name'], [
    ['Acting', 'నటన'], ['Direction', 'దర్శకత్వం'], ['Assistant direction', 'సహాయ దర్శకత్వం'], ['Camera', 'కెమెరా'], ['Editing', 'ఎడిటింగ్'],
    ['Production', 'నిర్మాణం'], ['Writing', 'రచన'], ['Makeup', 'మేకప్'], ['Costume', 'కాస్ట్యూమ్'], ['Sound', 'సౌండ్'], ['Other film roles', 'ఇతర సినిమా ఉద్యోగాలు'],
  ].map(([name, name_te]) => ({ name, name_te, is_active: true }))],
  ['ticket_providers', ['name'], [
    ['BookMyShow', ['bookmyshow.com'], 1], ['District', ['district.in'], 2], ['PVR', ['pvrcinemas.com'], 3], ['INOX', ['inoxmovies.com'], 4],
  ].map(([name, domains, sort_order]) => ({ name, domains, sort_order, is_active: true }))],
  ['ott_platforms', ['name'], [
    ['Netflix', 'https://www.netflix.com', ['netflix.com']], ['Amazon Prime Video', 'https://www.primevideo.com', ['primevideo.com', 'amazon.in']],
    ['JioHotstar', 'https://www.hotstar.com', ['hotstar.com', 'jiohotstar.com']], ['ZEE5', 'https://www.zee5.com', ['zee5.com']],
    ['Sony LIV', 'https://www.sonyliv.com', ['sonyliv.com']], ['Aha', 'https://www.aha.video', ['aha.video']],
    ['Sun NXT', 'https://www.sunnxt.com', ['sunnxt.com']], ['ManoramaMAX', 'https://www.manoramamax.com', ['manoramamax.com']],
  ].map(([name, homepage_url, domains], i) => ({ name, homepage_url, domains, sort_order: i + 1, is_active: true }))],
  // Commercial values are product-owner decisions, so everything paid or rewarded ships switched off.
  ['subscription_plans', ['key'], [
    { key: 'regular', name: 'Regular', name_te: 'రెగ్యులర్', price: 9900, validity_days: 30, sort_order: 1, can_hide_club_posts: false },
    { key: 'super', name: 'Super', name_te: 'సూపర్', price: 19900, validity_days: 30, sort_order: 2, can_hide_club_posts: true },
  ].map((p) => ({ benefits: [], benefits_te: [], fotd_discount_percent: 0, terms: '', is_active: false, can_post_in_clubs: true, animated_reactions: true, verified_badge: true, ...p }))],
  // What members call themselves, chosen when they sign up. Admins can add and remove these. Some are only for members with a plan.
  ['designations', ['key'], [
    ['fan', 'Fan', 'అభిమాని', 'प्रशंसक', false], ['fan_area_president', 'Fan Area President', 'ఫ్యాన్ ఏరియా ప్రెసిడెంట్', 'फ़ैन एरिया प्रेसिडेंट', true],
    ['fan_club_president', 'Fan Club President', 'ఫ్యాన్ క్లబ్ ప్రెసిడెంట్', 'फ़ैन क्लब प्रेसिडेंट', true], ['fan_club_leader', 'Fan Club Leader', 'ఫ్యాన్ క్లబ్ లీడర్', 'फ़ैन क्लब लीडर', true],
    ['actor', 'Actor', 'నటుడు', 'अभिनेता', false], ['director', 'Director', 'దర్శకుడు', 'निर्देशक', false],
    ['youtuber', 'YouTuber', 'యూట్యూబర్', 'यूट्यूबर', false], ['reels_maker', 'Reels Maker', 'రీల్స్ మేకర్', 'रील्स मेकर', false],
  ].map(([key, name, name_te, name_hi, subscribers_only], i) => ({ key, name, name_te, name_hi, subscribers_only, sort_order: i + 1, is_active: true }))],
  ['points_rules', ['key'], [
    { key: 'profile_completed', description: 'Complete your profile', description_te: 'మీ ప్రొఫైల్ పూర్తి చేయండి', daily_limit: 1 },
    { key: 'post_published', description: 'Publish a post', description_te: 'పోస్ట్ ప్రచురించండి', daily_limit: 3 },
    { key: 'referral_rewarded', description: 'A friend you invited joins', description_te: 'మీరు ఆహ్వానించిన స్నేహితులు చేరి అర్హత సాధిస్తే', daily_limit: 10 },
  ].map((r) => ({ points: 0, expiry_days: 365, is_active: false, ...r }))],
  ['app_settings', ['key'], [
    ['subscriptions_enabled', false, 'Allow members to buy Regular and Super plans', true],
    ['fotd_enabled', false, 'Allow Fan of the Day bookings', true],
    ['fotd_rules', { en: 'Fan of the Day rules have not been published yet.', te: 'ఫ్యాన్ ఆఫ్ ది డే నియమాలు ఇంకా ప్రచురించలేదు.' }, 'Booking, cancellation, refund and rescheduling rules shown before payment', true],
    ['fotd_cancel_cutoff_hours', 48, 'Hours before a slot starts until which a member may cancel and request a refund', true],
    ['fotd_min_account_age_days', 0, 'Account age in days required to book Fan of the Day', true],
    ['post_moderation_mode', 'flagged', 'auto: publish at once. flagged: queue posts with a blocked word. queue: review every post', false],
    ['blocked_words', [], 'Words that send a post or comment to the review queue', false],
    ['job_submissions_enabled', true, 'Allow members to submit jobs for review', true],
    ['referral_qualifying_event', 'onboarding', 'What an invited friend must do before the inviter gets AB coins: onboarding or first_post', true],
    ['referral_daily_review_threshold', 5, 'Referrals per inviter per day before new ones need manual review', false],
    ['appeals_enabled', true, 'Allow members to appeal moderation decisions', true],
    ['terms_version', 'draft-1', 'Version recorded when a member accepts the terms', true],
    ['support_contact', '', 'Public grievance contact shown to members', true],
    ['club_posting_requires_subscription', true, 'Only members with a plan that allows it can post in fan clubs. Club admins can always post.', true],
    ['super_hide_daily_limit', 20, 'Posts a super member can hide in fan clubs each day', false],
  ].map(([key, value, description, is_public]) => ({ key, value, description, is_public }))],
  ['legal_pages', ['slug', 'language'], [
    ['terms', 'en', 'Terms of Use', 'Draft placeholder. The product owner must publish reviewed terms before launch.'],
    ['terms', 'te', 'వినియోగ నిబంధనలు', 'ముసాయిదా మాత్రమే. ప్రారంభానికి ముందు సమీక్షించిన నిబంధనలు ప్రచురించాలి.'],
    ['privacy', 'en', 'Privacy Policy', 'Draft placeholder. The product owner must publish a reviewed privacy policy before launch.'],
    ['privacy', 'te', 'గోప్యతా విధానం', 'ముసాయిదా మాత్రమే. ప్రారంభానికి ముందు సమీక్షించిన విధానం ప్రచురించాలి.'],
  ].map(([slug, language, title, body]) => ({ slug, language, title, body }))],
]

const COLLECTIONS = [...new Set([...INDEXES.map(([name]) => name), ...REFERENCE.map(([name]) => name)])]

// Changes to data that already exists, as [name, collection, filter, update]. Each runs once per database,
// recorded in "migrations", so an admin's later change is never undone by a deploy.
const UPDATES = [
  ['2026-12-02-hindi', 'languages', { code: 'hi' }, { $set: { ui_enabled: true } }],
  ['2026-12-02-verified-badge', 'subscription_plans', { verified_badge: { $exists: false } }, { $set: { verified_badge: true } }],
]

export async function setup() {
  await connect()
  for (const name of COLLECTIONS) await db.col(name).createIndex({ id: 1 }, { unique: true, partialFilterExpression: has('id') })
  for (const [name, keys, options = {}] of INDEXES) await db.col(name).createIndex(keys, options)
  for (const [name, keyFields, rows] of REFERENCE) {
    for (const row of rows) await db.insertIfNew(name, Object.fromEntries(keyFields.map((k) => [k, row[k]])), row)
  }
  for (const [key, name, filter, update] of UPDATES) {
    if (await db.exists('migrations', { key })) continue
    await db.updateMany(name, filter, update)
    await db.insert('migrations', { key })
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await setup()
  console.log('database ready')
  await close()
}
