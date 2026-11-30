// Adds the demo data for the client meeting changes and the redesign. Safe to run more than once.
import { readFile } from 'node:fs/promises'
import { saveUpload } from '../lib/media.js'
import { randomCode } from '../lib/util.js'

const art = (name) => readFile(new URL(`../../demo-art/${name}.jpg`, import.meta.url))

export async function seedMeeting(tx) {
  const admin = await tx.one("SELECT id FROM users WHERE phone = '+919000000001'")
  if (!admin) return
  const user = (phone) => tx.one('SELECT id FROM users WHERE phone = $1', [phone])
  const [asha, kiran] = [await user('+919000000011'), await user('+919000000012')]
  const star = (name) => tx.one('SELECT id FROM celebrities WHERE name = $1', [name])
  const [arjun, meera, raghava] = [await star('Arjun Velluri'), await star('Meera Kolanu'), await star('S. Raghava Teja')]

  // Artwork, only where nothing is set yet.
  async function image(name) {
    const media = await saveUpload(admin.id, 'catalogue', await art(name))
    await tx.query("UPDATE media_assets SET status = 'attached' WHERE id = $1", [media.id])
    return media.id
  }
  const fill = async (table, column, where, values, name) => {
    const row = await tx.one(`SELECT id FROM ${table} WHERE ${where} AND ${column} IS NULL`, values)
    if (row) await tx.query(`UPDATE ${table} SET ${column} = $2, image_rights = 'Demo art made with Google Stitch' WHERE id = $1`, [row.id, await image(name)])
  }
  const cover = async (clubName, name) => {
    const row = await tx.one('SELECT id FROM fan_clubs WHERE name = $1 AND cover_media_id IS NULL', [clubName])
    if (row) await tx.query('UPDATE fan_clubs SET cover_media_id = $2 WHERE id = $1', [row.id, await image(name)])
  }
  await fill('movies', 'poster_media_id', "title = 'Godavari Storm'", [], 'storm')
  await fill('celebrities', 'photo_media_id', 'id = $1', [arjun.id], 'actor')
  await fill('celebrities', 'photo_media_id', 'id = $1', [raghava.id], 'director')
  await cover('First Day First Show', 'crowd')
  await cover('Cinematography Circle', 'camera')
  await cover('Classic Telugu Cinema', 'projector')

  // One official club for each demo star. Meera's club has no cover, to show the fallback poster.
  for (const [celebrity, name, picture] of [[arjun, 'Arjun Velluri Fans', 'actor'], [meera, 'Meera Kolanu Fans', null], [raghava, 'Raghava Teja Fans', 'director']]) {
    if (await tx.one('SELECT 1 FROM fan_clubs WHERE celebrity_id = $1 AND is_official', [celebrity.id])) continue
    await tx.query(
      `INSERT INTO fan_clubs (name, description, rules, category, celebrity_id, cover_media_id, visibility, status, is_official, created_by, reviewed_by, reviewed_at)
       VALUES ($1, 'The official fan club. Fans who choose this star when they sign up join automatically.', 'Be respectful. Celebrate, don''t attack other fans.',
         'celebrity', $2, $3, 'public', 'approved', true, $4, $4, now())`,
      [name, celebrity.id, picture && await image(picture), admin.id])
  }

  // Demo fans: Asha is a super member, so she can see the members-only features. Kiran has no plan.
  for (const [member, celebrity] of [[asha, arjun], [kiran, meera]]) {
    await tx.query("UPDATE user_profiles SET fan_of_celebrity_id = $2, gender = COALESCE(gender, 'undisclosed'), instagram_url = COALESCE(instagram_url, 'https://www.instagram.com/') WHERE user_id = $1 AND fan_of_celebrity_id IS NULL", [member.id, celebrity.id])
    await tx.query("INSERT INTO fan_club_members (club_id, user_id, status) SELECT id, $1, 'active' FROM fan_clubs WHERE celebrity_id = $2 AND is_official ON CONFLICT DO NOTHING", [member.id, celebrity.id])
  }
  if (!(await tx.one("SELECT 1 FROM subscriptions WHERE user_id = $1 AND status = 'active'", [asha.id]))) {
    const plan = await tx.one("SELECT id, price, validity_days FROM subscription_plans WHERE key = 'super'")
    const payment = await tx.one(
      "INSERT INTO payments (user_id, purpose, amount, status, provider, provider_order_id, provider_payment_id, idempotency_key, paid_at) VALUES ($1,'subscription',$2,'paid','mock',$3,$3,$3,now()) RETURNING id",
      [asha.id, plan.price, `demo_${randomCode(12)}`])
    await tx.query("INSERT INTO subscriptions (user_id, plan_id, payment_id, validity_days, status, starts_at, expires_at) VALUES ($1,$2,$3,$4,'active',now(), now() + make_interval(days => $4))",
      [asha.id, plan.id, payment.id, plan.validity_days])
  }
  await tx.query("UPDATE subscription_plans SET benefits = '{Post in fan clubs,Animated reactions}', benefits_te = '{ఫ్యాన్ క్లబ్‌లలో పోస్ట్ చేయండి,యానిమేటెడ్ స్పందనలు}' WHERE key = 'regular'")
  await tx.query("UPDATE subscription_plans SET benefits = '{Post in fan clubs,Animated reactions,Hide unfair posts in your clubs,20% off Fan of the Day}', benefits_te = '{ఫ్యాన్ క్లబ్‌లలో పోస్ట్ చేయండి,యానిమేటెడ్ స్పందనలు,మీ క్లబ్‌లలో అనుచిత పోస్ట్‌లను దాచండి,ఫ్యాన్ ఆఫ్ ది డేపై 20% తగ్గింపు}' WHERE key = 'super'")

  if (!(await tx.one('SELECT 1 FROM youtube_shortcuts'))) {
    await tx.query(`INSERT INTO youtube_shortcuts (title, title_te, url, sort_order) VALUES
      ('Latest trailers', 'తాజా ట్రైలర్‌లు', 'https://www.youtube.com/results?search_query=latest+telugu+movie+trailers', 1),
      ('New songs', 'కొత్త పాటలు', 'https://www.youtube.com/results?search_query=latest+telugu+songs', 2),
      ('Movie reviews', 'సినిమా సమీక్షలు', 'https://www.youtube.com/results?search_query=telugu+movie+reviews', 3),
      ('Interviews', 'ఇంటర్వ్యూలు', 'https://www.youtube.com/results?search_query=telugu+cinema+interviews', 4)`)
  }
  // The client will supply the real links. These only show how the section looks.
  if (!(await tx.one('SELECT 1 FROM live_links'))) {
    await tx.query(`INSERT INTO live_links (kind, name, description, url, language, sort_order) VALUES
      ('tv', 'Demo news channel', 'Replace with a free live TV link from the client', 'https://example.com/tv/news', 'te', 1),
      ('tv', 'Demo movie channel', 'Replace with a free live TV link from the client', 'https://example.com/tv/movies', 'te', 2),
      ('ott', 'Demo free movies', 'Replace with a free OTT link from the client', 'https://example.com/ott', 'te', 1),
      ('fm', 'Demo FM 98.3', 'Replace with a live FM link from the client', 'https://example.com/fm/983', 'te', 1),
      ('fm', 'Demo FM 104', 'Replace with a live FM link from the client', 'https://example.com/fm/104', 'hi', 2)`)
  }
  if (!(await tx.one("SELECT 1 FROM points_rewards WHERE name = 'Movie ticket voucher'"))) {
    await tx.query("INSERT INTO points_rewards (name, name_te, description, cost, is_active) VALUES ('Movie ticket voucher', 'సినిమా టికెట్ వోచర్', 'A gift voucher for one movie ticket, sent by our team', 500, true)")
  }
  await tx.query("UPDATE user_profiles SET preferred_language = 'en' WHERE user_id = ANY($1::uuid[])", [[asha.id, kiran.id]])
}
