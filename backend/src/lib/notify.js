import { config } from '../config.js'
import { db } from '../db/index.js'
import { sendPush } from '../providers/push.js'
import { log } from './util.js'

export const CATEGORIES = {
  social: { essential: false }, clubs: { essential: false }, jobs: { essential: false }, news: { essential: false },
  featured: { essential: false }, points: { essential: false },
  payments: { essential: true }, account: { essential: true },
}

// [category, English title, English body, Telugu title, Telugu body]. {x} is replaced with data.x.
const T = {
  like: ['social', 'New reaction', '{name} reacted to your post', 'కొత్త స్పందన', '{name} మీ పోస్ట్‌కు స్పందించారు'],
  comment: ['social', 'New comment', '{name} commented on your post', 'కొత్త వ్యాఖ్య', '{name} మీ పోస్ట్‌పై వ్యాఖ్యానించారు'],
  reply: ['social', 'New reply', '{name} replied to your comment', 'కొత్త సమాధానం', '{name} మీ వ్యాఖ్యకు సమాధానమిచ్చారు'],
  follow: ['social', 'New follower', '{name} started following you', 'కొత్త ఫాలోవర్', '{name} మిమ్మల్ని ఫాలో అవుతున్నారు'],
  follow_request: ['social', 'Follow request', '{name} asked to follow you', 'ఫాలో అభ్యర్థన', '{name} మిమ్మల్ని ఫాలో అవ్వాలనుకుంటున్నారు'],
  follow_accepted: ['social', 'Request accepted', '{name} accepted your follow request', 'అభ్యర్థన అంగీకరించారు', '{name} మీ ఫాలో అభ్యర్థనను అంగీకరించారు'],
  club_approved: ['clubs', 'Fan club approved', '{club} is now live', 'ఫ్యాన్ క్లబ్ ఆమోదించబడింది', '{club} ఇప్పుడు అందుబాటులో ఉంది'],
  club_rejected: ['clubs', 'Fan club not approved', '{club}: {reason}', 'ఫ్యాన్ క్లబ్ ఆమోదించలేదు', '{club}: {reason}'],
  club_join_request: ['clubs', 'Join request', '{name} asked to join {club}', 'చేరిక అభ్యర్థన', '{name} {club}లో చేరాలనుకుంటున్నారు'],
  club_joined: ['clubs', 'You are in', 'Your request to join {club} was accepted', 'మీరు చేరారు', '{club}లో చేరే మీ అభ్యర్థన అంగీకరించబడింది'],
  club_join_rejected: ['clubs', 'Join request declined', 'Your request to join {club} was declined', 'అభ్యర్థన తిరస్కరించబడింది', '{club}లో చేరే మీ అభ్యర్థన తిరస్కరించబడింది'],
  club_admin: ['clubs', 'Club admin update', 'Your admin role in {club} has changed', 'క్లబ్ అడ్మిన్ మార్పు', '{club}లో మీ అడ్మిన్ పాత్ర మారింది'],
  club_announcement: ['clubs', '{club}', 'New announcement from the club', '{club}', 'క్లబ్ నుండి కొత్త ప్రకటన'],
  job_approved: ['jobs', 'Job published', '{job} is now live', 'ఉద్యోగం ప్రచురించబడింది', '{job} ఇప్పుడు అందుబాటులో ఉంది'],
  job_rejected: ['jobs', 'Job not approved', '{job}: {reason}', 'ఉద్యోగం ఆమోదించలేదు', '{job}: {reason}'],
  job_correction_requested: ['jobs', 'Job needs changes', '{job}: {reason}', 'ఉద్యోగంలో మార్పులు అవసరం', '{job}: {reason}'],
  job_closed: ['jobs', 'Job closed', '{job} is closed', 'ఉద్యోగం ముగిసింది', '{job} ముగిసింది'],
  job_match: ['jobs', 'New job for you', '{job}', 'మీ కోసం కొత్త ఉద్యోగం', '{job}'],
  news: ['news', 'Cinema news', '{title}', 'సినిమా వార్తలు', '{title}'],
  featured: ['featured', '{title}', '{message}', '{title}', '{message}'],
  fotd_confirmed: ['payments', 'Fan of the Day booked', 'Your slot on {date} is confirmed', 'ఫ్యాన్ ఆఫ్ ది డే బుక్ అయింది', '{date}న మీ స్లాట్ నిర్ధారించబడింది'],
  fotd_live: ['payments', 'You are Fan of the Day', 'Your placement is live now', 'ఈ రోజు ఫ్యాన్ మీరే', 'మీ ప్రదర్శన ఇప్పుడు ప్రారంభమైంది'],
  fotd_changed: ['payments', 'Fan of the Day booking changed', 'Your booking for {date} was {status}', 'బుకింగ్‌లో మార్పు', '{date} బుకింగ్: {status}'],
  subscription_active: ['payments', 'Membership active', 'Your {plan} membership is active', 'సభ్యత్వం ప్రారంభమైంది', 'మీ {plan} సభ్యత్వం ప్రారంభమైంది'],
  subscription_expiring: ['payments', 'Membership ending soon', 'Your {plan} membership ends on {date}', 'సభ్యత్వం త్వరలో ముగుస్తుంది', 'మీ {plan} సభ్యత్వం {date}న ముగుస్తుంది'],
  subscription_expired: ['payments', 'Membership ended', 'Your {plan} membership has ended', 'సభ్యత్వం ముగిసింది', 'మీ {plan} సభ్యత్వం ముగిసింది'],
  payment_failed: ['payments', 'Payment not completed', 'Your payment was not completed', 'చెల్లింపు పూర్తి కాలేదు', 'మీ చెల్లింపు పూర్తి కాలేదు'],
  payment_review: ['payments', 'Payment being checked', 'We received your payment and our team is checking it', 'చెల్లింపు పరిశీలనలో ఉంది', 'మీ చెల్లింపు అందింది, మా బృందం పరిశీలిస్తోంది'],
  refund: ['payments', 'Refund update', 'Your refund was {status}', 'రీఫండ్ సమాచారం', 'మీ రీఫండ్: {status}'],
  points: ['points', 'AB coins update', '{delta} AB coins: {reason}', 'AB కాయిన్ల సమాచారం', '{delta} AB కాయిన్లు: {reason}'],
  referral: ['points', 'Referral update', 'Your referral was {status}', 'రిఫరల్ సమాచారం', 'మీ రిఫరల్: {status}'],
  moderation: ['account', 'Moderation decision', '{action}. Reason: {reason}', 'మోడరేషన్ నిర్ణయం', '{action}. కారణం: {reason}'],
  report_closed: ['account', 'Report reviewed', 'We reviewed the report you sent', 'ఫిర్యాదు పరిశీలించబడింది', 'మీరు పంపిన ఫిర్యాదును పరిశీలించాము'],
  appeal: ['account', 'Appeal decision', 'Your appeal was {status}. {reason}', 'అప్పీల్ నిర్ణయం', 'మీ అప్పీల్: {status}. {reason}'],
  account: ['account', 'Account update', '{message}', 'ఖాతా సమాచారం', '{message}'],
}

// Status and action codes in messages, written as words people use. Unknown codes are shown as they are.
const WORDS = {
  en: {
    cancelled: 'cancelled', confirmed: 'confirmed', approved: 'approved', rejected: 'rejected', requested: 'requested',
    processing: 'started', processed: 'completed', failed: 'not completed', rewarded: 'rewarded', upheld: 'not changed', overturned: 'accepted',
    hide: 'Your post was hidden', remove: 'Your content was removed', warning: 'You received a warning', restrict: 'Your account was restricted',
    suspend: 'Your account was suspended', restore: 'Your post is visible again',
  },
  te: {
    cancelled: 'రద్దయింది', confirmed: 'నిర్ధారించబడింది', approved: 'ఆమోదించబడింది', rejected: 'తిరస్కరించబడింది', requested: 'అభ్యర్థన అందింది',
    processing: 'ప్రారంభమైంది', processed: 'పూర్తయింది', failed: 'పూర్తి కాలేదు', rewarded: 'రివార్డు అందింది', upheld: 'నిర్ణయం మారలేదు', overturned: 'అంగీకరించబడింది',
    hide: 'మీ పోస్ట్ దాచబడింది', remove: 'మీ కంటెంట్ తొలగించబడింది', warning: 'మీకు హెచ్చరిక వచ్చింది', restrict: 'మీ ఖాతాపై పరిమితులు విధించబడ్డాయి',
    suspend: 'మీ ఖాతా నిలిపివేయబడింది', restore: 'మీ పోస్ట్ మళ్లీ కనిపిస్తోంది',
  },
}
// Plain dates (YYYY-MM-DD) are read in UTC so they never shift a day. Moments in time are shown in India's time zone.
const dayFormat = (lang, timeZone) => new Intl.DateTimeFormat(`${lang}-IN`, { day: 'numeric', month: 'short', year: 'numeric', timeZone })
const DAY = { en: dayFormat('en', 'UTC'), te: dayFormat('te', 'UTC') }
const MOMENT = { en: dayFormat('en', 'Asia/Kolkata'), te: dayFormat('te', 'Asia/Kolkata') }

/** A value as it should read in a message: dates such as 4 Dec 2026, and codes as words. */
function word(value, lang) {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return MOMENT[lang].format(value)
  const text = String(value)
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return DAY[lang].format(new Date(`${text}T00:00:00Z`))
  return WORDS[lang][text] ?? text
}

/**
 * Records one event for many recipients. eventKey makes each event idempotent per person, so a retried
 * webhook or job cannot notify anyone twice. Safe to call inside a transaction: pushes are queued
 * here and sent later by deliverPushes().
 */
export async function notify(tx, userIds, type, data, eventKey) {
  const ids = [userIds].flat().filter(Boolean)
  if (!ids.length) return
  const [category, en, enBody, te, teBody] = T[type]
  const fill = (s, lang) => s.replace(/\{(\w+)\}/g, (_, k) => word(data[k], lang)).slice(0, 300)
  const essential = CATEGORIES[category].essential
  const users = await tx.find('users', { id: { $in: ids }, status: { $in: ['active', 'restricted'] } }, { projection: { id: 1 } })
  for (const { id: userId } of users) {
    const [profile, prefs, device] = await Promise.all([
      tx.one('user_profiles', { user_id: userId }, { projection: { preferred_language: 1 } }),
      tx.one('notification_preferences', { user_id: userId, category }),
      config.pushEnabled ? tx.exists('device_tokens', { user_id: userId }) : false,
    ])
    const inApp = essential || (prefs?.in_app ?? true)
    const push = (essential || (prefs?.push ?? true)) && config.pushEnabled && device
    if (!inApp && !push) continue
    const telugu = profile?.preferred_language === 'te'
    await tx.insertIfNew('notifications', { user_id: userId, event_key: eventKey }, {
      category, type, title: telugu ? fill(te, 'te') : fill(en, 'en'), body: telugu ? fill(teBody, 'te') : fill(enBody, 'en'),
      data: { ...data, type }, in_app: inApp, read_at: null,
      push_status: push ? 'queued' : 'skipped', push_attempts: 0, push_next_at: push ? new Date() : null, push_error: null,
    })
  }
}

const MAX_ATTEMPTS = 5

/** Sends queued pushes, retrying temporary failures with increasing delays. Run by the scheduler. */
export async function deliverPushes() {
  if (!config.pushEnabled) return
  const waiting = await db.find('notifications', { push_status: 'queued', push_next_at: { $lte: new Date() } }, { sort: { push_next_at: 1 }, limit: 100 })
  for (const queued of waiting) {
    // Moving push_next_at forward claims the notification, so two servers never send the same push.
    const n = await db.change('notifications', { id: queued.id, push_status: 'queued', push_attempts: queued.push_attempts }, {
      $inc: { push_attempts: 1 }, $set: { push_next_at: new Date(Date.now() + 120_000 * 2 ** queued.push_attempts) },
    })
    if (!n) continue
    const devices = await db.find('device_tokens', { user_id: n.user_id })
    const results = await Promise.allSettled(devices.map(async ({ token }) => {
      const result = await sendPush(token, { title: n.title, body: n.body, data: { ...n.data, notificationId: n.id } })
      if (result === 'invalid_token') await db.remove('device_tokens', { token })
      return result
    }))
    const sent = results.some((r) => r.status === 'fulfilled' && r.value === 'sent')
    const retryable = results.find((r) => r.status === 'rejected')
    const status = sent ? 'sent' : retryable && n.push_attempts < MAX_ATTEMPTS ? 'queued' : 'failed'
    await db.update('notifications', { id: n.id }, { $set: { push_status: status, push_error: sent ? null : retryable?.reason.code ?? 'NO_VALID_DEVICE' } })
    if (status === 'failed') log('warn', 'push delivery failed', { notificationId: n.id })
  }
}
