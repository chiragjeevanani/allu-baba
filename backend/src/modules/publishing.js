import { XMLParser } from 'fast-xml-parser'
import { z } from 'zod'
import { db, isDuplicate, lock, transaction } from '../db/index.js'
import { notify } from '../lib/notify.js'
import { api } from '../lib/route.js'
import { can } from '../lib/permissions.js'
import { VISIBLE_ACCOUNT } from '../lib/people.js'
import {
  ApiError, assertAllowedUrl, audit, badRequest, byId, conflict, forbidden, httpsUrl, id, idParams, like, log, notFound, pageQuery, paginate, paginatePipeline,
  reasonBody, setting, text, todayIST, urlAllowed, where,
} from '../lib/util.js'
import { namesOf } from './moderation.js'
import { currentSubscription } from './payments.js'

// ───────────── Jobs ─────────────
const j = api('jobs')
export const jobsRouter = j.router
/** Adds days to a YYYY-MM-DD date. Deadlines are Indian calendar days. */
const addDays = (date, days) => new Date(new Date(`${date}T00:00:00Z`).getTime() + days * 86_400_000).toISOString().slice(0, 10)

const jobBody = z.object({
  category_id: id, title: text(120, 5), organisation: text(120, 2), description: text(4000, 30), location: text(120, 2),
  experience: text(200, 0).default(''), eligibility: text(500, 0).default(''), compensation: text(200, 0).default(''),
  apply_method: z.enum(['email', 'phone', 'url']), apply_value: text(300, 5), deadline: z.iso.date(),
}).superRefine((b, ctx) => {
  const ok = { email: z.email(), phone: z.string().regex(/^\+?[\d\s-]{10,16}$/), url: httpsUrl }[b.apply_method].safeParse(b.apply_value).success
  if (!ok) ctx.addIssue({ code: 'custom', path: ['apply_value'], message: `Enter a valid ${b.apply_method === 'url' ? 'https link' : b.apply_method}` })
})
const exact = (value) => ({ $regex: `^${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' })

/** Rule-based warnings for reviewers. They never approve or reject anything. */
async function riskFlags(tx, job, jobId = null) {
  const all = `${job.title} ${job.description} ${job.eligibility} ${job.compensation}`.toLowerCase()
  const duplicate = await tx.exists('jobs', {
    status: { $nin: ['rejected', 'closed', 'expired'] }, title: exact(job.title), organisation: exact(job.organisation), ...(jobId && { id: { $ne: jobId } }),
  })
  return [
    /(registration|processing|security|audition|portfolio)\s*(fee|deposit|charge)|pay\s+(rs|₹|inr)|ఫీజు|డిపాజిట్/.test(all) && 'asks_for_money',
    /guaranteed\s+(role|job|selection)|100%\s*(selection|job)/.test(all) && 'unrealistic_promise',
    /aadhaa?r|bank\s+(account|details)|\botp\b|pan\s+card/.test(all) && 'asks_for_sensitive_data',
    duplicate && 'possible_duplicate',
    (!job.experience || !job.eligibility || job.description.length < 80) && 'incomplete',
  ].filter(Boolean)
}
async function checkJob(tx, body) {
  if (!(await tx.exists('job_categories', { id: body.category_id, is_active: true }))) throw badRequest('Choose a job category from the list.')
  const today = todayIST()
  if (body.deadline < today || body.deadline > addDays(today, 180)) throw badRequest('Choose a deadline within the next 180 days.')
  const words = await setting('blocked_words', tx)
  const all = Object.values(body).join(' ').toLowerCase()
  if (words.some((w) => w.trim() && all.includes(w.trim().toLowerCase()))) throw badRequest('This listing contains words that are not allowed.', 'PROHIBITED_CONTENT')
}
const JOB_FIELDS = ['category_id', 'title', 'organisation', 'description', 'location', 'experience', 'eligibility', 'compensation', 'apply_method', 'apply_value', 'deadline']
const jobFields = (body) => Object.fromEntries(JOB_FIELDS.map((k) => [k, body[k]]))
/** Jobs with their category names. */
async function withCategory(rows) {
  const categories = await byId('job_categories', rows.map((x) => x.category_id))
  return rows.map((x) => ({ ...x, category: categories.get(x.category_id)?.name, category_te: categories.get(x.category_id)?.name_te }))
}
const publicJob = ({ risk_flags: _f, reviewed_by: _b, submitted_by: _s, review_reason: _r, ...job }) => job

/**
 * Members with a plan see the phone number or email to apply with. Everyone else sees that a contact exists.
 * Links to an application page are always shown. Returns a function that hides what the viewer can't see.
 */
async function contactFor(user) {
  const open = !(await setting('job_contact_requires_subscription')) || Boolean(user && await currentSubscription(user.id))
  return (job, mine = false) => (open || mine || job.apply_method === 'url' ? { ...job, contact_locked: false } : { ...job, apply_value: null, contact_locked: true })
}

/** Of the given members, those with an active plan. */
async function withPlan(tx, userIds) {
  const now = new Date()
  return tx.distinct('subscriptions', 'user_id', { user_id: { $in: userIds }, status: 'active', starts_at: { $lte: now }, expires_at: { $gt: now } })
}
/** Approved, in date, and posted by someone who is not suspended. */
const liveJobs = async () => ({ status: 'approved', deadline: { $gte: todayIST() }, submitted_by: { $nin: await db.distinct('users', 'id', { status: 'suspended' }) } })

j.get('/jobs/categories', { summary: 'Job categories' }, async () => ({
  items: (await db.find('job_categories', { is_active: true }, { sort: { name: 1 } })).map((c) => ({ id: c.id, name: c.name, name_te: c.name_te })),
}))

j.get('/jobs', { summary: 'Open jobs that have been approved', query: pageQuery.extend({ q: text(80, 0).optional(), category_id: id.optional(), location: text(80, 0).optional() }), paginated: true }, async ({ user, query }) => {
  const contact = await contactFor(user)
  const q = like(query.q)
  const match = { ...await liveJobs(), ...where({ category_id: query.category_id, location: like(query.location) }), ...(q && { $or: [{ title: q }, { organisation: q }] }) }
  return paginate('jobs', match, query, { sort: { reviewed_at: -1, id: 1 }, map: async (rows) => (await withCategory(rows)).map((job) => contact(publicJob(job))) })
})
j.get('/jobs/mine', { summary: 'Jobs you submitted, with review notes', auth: 'member', query: pageQuery, paginated: true }, ({ user, query }) =>
  paginate('jobs', { submitted_by: user.id }, query, { map: async (rows) => (await withCategory(rows)).map((job) => ({ ...publicJob(job), review_reason: job.review_reason })) }))
// Members apply on the employer's own email, phone or site. Tapping Apply records the job, so members can keep track.
j.get('/jobs/applied', { summary: 'Jobs you tapped Apply on, newest first', auth: 'member', query: pageQuery, paginated: true }, async ({ user, query }) => {
  const contact = await contactFor(user)
  return paginatePipeline('job_applications', [
    { $match: { user_id: user.id } },
    { $lookup: { from: 'jobs', localField: 'job_id', foreignField: 'id', as: 'job' } },
    { $unwind: '$job' },
    { $replaceRoot: { newRoot: { $mergeObjects: ['$job', { applied_at: '$created_at' }] } } },
    { $sort: { applied_at: -1, id: 1 } },
  ], query, { map: async (rows) => (await withCategory(rows)).map((job) => contact({ ...publicJob(job), applied_at: job.applied_at })) })
})
j.post('/jobs/:id/applied', { summary: 'Record that you applied for a job', auth: 'member', params: idParams }, async ({ user, params }) => {
  if (!(await db.exists('jobs', { id: params.id, ...await liveJobs() }))) throw notFound('Job')
  await db.insertIfNew('job_applications', { user_id: user.id, job_id: params.id }, {})
})

j.get('/jobs/:id', { summary: 'View a job', params: idParams }, async ({ user, params }) => {
  const found = await db.one('jobs', { id: params.id, $or: [{ submitted_by: user?.id ?? null }, await liveJobs()] })
  if (!found) throw notFound('Job')
  const [row] = await withCategory([found])
  const mine = row.submitted_by === user?.id
  const contact = await contactFor(user)
  return { ...contact(publicJob(row), mine), is_mine: mine, ...(mine && { review_reason: row.review_reason }) }
})
j.post('/jobs', { summary: 'Submit a job for Super Admin review', auth: 'contributor', limit: 'strict', status: 201, body: jobBody }, ({ user, body }) => transaction(async (tx) => {
  if (!(await setting('job_submissions_enabled', tx))) throw forbidden('Job submissions are closed right now.')
  if (await setting('job_posting_requires_subscription', tx) && !(await currentSubscription(user.id, tx))) {
    throw forbidden('Become a member to post film jobs.', 'SUBSCRIPTION_REQUIRED')
  }
  const today = await tx.count('jobs', { submitted_by: user.id, created_at: { $gt: new Date(Date.now() - 86_400_000) } })
  if (today >= 5) throw new ApiError(429, 'JOB_LIMIT', 'You can submit up to 5 jobs a day.')
  await checkJob(tx, body)
  const row = await tx.insert('jobs', {
    ...jobFields(body), submitted_by: user.id, risk_flags: await riskFlags(tx, body), status: 'pending', review_reason: null, reviewed_by: null, reviewed_at: null,
  })
  return { id: row.id, status: row.status }
}))
j.put('/jobs/:id', { summary: 'Edit a job that is waiting for review or needs changes. It goes back to review.', auth: 'contributor', params: idParams, body: jobBody }, ({ user, params, body }) => transaction(async (tx) => {
  await checkJob(tx, body)
  const row = await tx.change('jobs', { id: params.id, submitted_by: user.id, status: { $in: ['pending', 'correction_requested'] } },
    { $set: { ...jobFields(body), risk_flags: await riskFlags(tx, body, params.id), status: 'pending' } })
  if (!row) throw conflict('This job can no longer be edited.')
  return { id: row.id, status: row.status }
}))
j.post('/jobs/:id/close', { summary: 'Close your own job', auth: 'member', params: idParams }, async ({ user, params }) => {
  const row = await db.change('jobs', { id: params.id, submitted_by: user.id, status: { $in: ['pending', 'correction_requested', 'approved'] } }, { $set: { status: 'closed' } })
  if (!row) throw conflict('This job is already closed.')
  return { id: row.id, status: row.status }
})

const ja = api('admin')
export const publishingAdminRouter = ja.router

ja.get('/admin/jobs', { summary: 'List jobs, their warnings and open report counts', permission: 'jobs', query: pageQuery.extend({ status: text(30, 0).optional(), q: text(80, 0).optional() }), paginated: true }, ({ query }) => {
  const q = like(query.q)
  return paginatePipeline('jobs', [
    { $match: { ...where({ status: query.status }), ...(q && { $or: [{ title: q }, { organisation: q }] }) } },
    { $addFields: { waiting: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] } } },
    { $sort: { waiting: -1, created_at: -1, id: 1 } },
    { $project: { waiting: 0 } },
  ], query, {
    map: async (rows) => {
      const [shaped, names] = await Promise.all([withCategory(rows), namesOf(rows.map((x) => x.submitted_by))])
      return Promise.all(shaped.map(async (x) => ({
        ...x, category_te: undefined, submitter: names.get(x.submitted_by),
        open_reports: await db.count('reports', { target_type: 'job', target_id: x.id, status: { $ne: 'resolved' } }),
      })))
    },
  })
})
ja.post('/admin/jobs/:id/decision', {
  summary: 'Approve, reject, ask for changes, close or expire a job', permission: 'jobs',
  params: idParams, body: reasonBody.extend({ status: z.enum(['approved', 'rejected', 'correction_requested', 'closed', 'expired']) }),
}, ({ req, user, params, body }) => transaction(async (tx) => {
  await lock(tx, `job:${params.id}`)
  const job = await tx.one('jobs', { id: params.id })
  if (!job) throw notFound('Job')
  const allowed = { pending: ['approved', 'rejected', 'correction_requested'], correction_requested: ['rejected'], approved: ['closed', 'expired', 'rejected'] }[job.status] ?? []
  if (!allowed.includes(body.status)) throw conflict(`A job that is ${job.status} cannot be changed to ${body.status}.`)
  if (body.status === 'approved' && job.deadline < todayIST()) throw conflict('The deadline has passed. Ask the submitter to change it.')
  await tx.update('jobs', { id: job.id }, { $set: { status: body.status, review_reason: body.reason, reviewed_by: user.id, reviewed_at: new Date() } })
  const type = body.status === 'expired' ? 'job_closed' : `job_${body.status}`
  await notify(tx, job.submitted_by, type, { job: job.title, jobId: job.id, reason: body.reason }, `job:${job.id}:${body.status}:${job.updated_at.getTime()}`)
  if (body.status === 'approved') {
    // Job alerts are a membership benefit.
    const interested = await tx.distinct('user_job_interests', 'user_id', { category_id: job.category_id, user_id: { $ne: job.submitted_by } })
    const matches = await setting('job_alerts_require_subscription', tx) ? await withPlan(tx, interested) : interested
    await notify(tx, matches, 'job_match', { job: job.title, jobId: job.id }, `job_match:${job.id}`)
  }
  await audit(tx, req, `job.${body.status}`, 'job', job.id, body.reason)
  return { status: body.status }
}))

// ───────────── News ─────────────
const n = api('news')
export const newsRouter = n.router
const CATEGORY = z.enum(['announcement', 'update', 'trailer', 'release_date', 'box_office', 'celebrity', 'industry', 'ott'])

/** Published news as the apps show it. News with no source was written by the ALLU BABA team. */
async function toNews(rows) {
  const sources = await byId('news_sources', rows.map((a) => a.source_id))
  return rows.map((a) => ({
    id: a.id, title: a.title, title_te: a.title_te, summary: a.summary, summary_te: a.summary_te, category: a.category, source_url: a.source_url ?? null,
    is_featured: a.is_featured, published_at: a.published_at, corrected_at: a.corrected_at ?? null, publisher: sources.get(a.source_id)?.name ?? 'ALLU BABA',
  }))
}

n.get('/news', { summary: 'Published news summaries, each with its publisher and original link', query: pageQuery.extend({ q: text(80, 0).optional(), category: CATEGORY.optional() }), paginated: true }, ({ query }) => {
  const q = like(query.q)
  return paginate('news_articles', { status: 'published', ...where({ category: query.category }), ...(q && { $or: [{ title: q }, { title_te: q }] }) }, query, {
    sort: { is_featured: -1, published_at: -1, id: 1 }, map: toNews,
  })
})
n.get('/news/:id', { summary: 'View one news summary', params: idParams }, async ({ params }) => {
  const row = await db.one('news_articles', { id: params.id, status: 'published' })
  if (!row) throw notFound('News item')
  return (await toNews([row]))[0]
})

const tokens = (s) => new Set(s.toLowerCase().match(/[\p{L}\p{M}\p{N}]{3,}/gu) ?? [])
/** Finds a recent article whose title shares at least 60% of its words. */
async function findDuplicate(tx, title, excludeId = null) {
  const mine = tokens(title)
  const recent = await tx.find('news_articles', {
    created_at: { $gt: new Date(Date.now() - 14 * 86_400_000) }, status: { $nin: ['rejected', 'removed'] }, ...(excludeId && { id: { $ne: excludeId } }),
  }, { sort: { created_at: -1 }, limit: 500, projection: { id: 1, title: 1 } })
  return recent.find((a) => {
    const theirs = tokens(a.title)
    const shared = [...mine].filter((w) => theirs.has(w)).length
    return shared / (mine.size + theirs.size - shared || 1) >= 0.6
  })?.id ?? null
}
/** News from an outside source keeps to a short summary with a link. News written by the team can be longer. */
async function checkArticle(tx, body) {
  if (!body.source_id !== !body.source_url) throw badRequest('Choose a publisher and add the link to the original article, or leave both empty.')
  if (body.source_id && [body.summary, body.summary_te].some((s) => s.length > 800)) {
    throw badRequest('Summaries of outside news can be up to 800 characters. Write it in your own words and link to the original.')
  }
  if (body.source_id) await checkSource(tx, body.source_id, body.source_url)
}

async function checkSource(tx, sourceId, url) {
  if (!sourceId) return
  const source = await tx.one('news_sources', { id: sourceId, is_active: true })
  if (!source) throw badRequest('Choose an approved news source.', 'SOURCE_NOT_APPROVED')
  assertAllowedUrl(url, source.domains, 'The original article')
}
const history = (tx, req, article, action, reason = '') => tx.insert('news_review_history', {
  article_id: article.id, actor_id: req.user.id, action, reason,
  snapshot: { title: article.title, title_te: article.title_te, summary: article.summary, summary_te: article.summary_te, status: article.status, source_url: article.source_url ?? null },
})

const articleBody = z.object({
  // Leave both empty for news written by the ALLU BABA team.
  source_id: id.nullable().default(null), source_url: httpsUrl.nullable().default(null), title: text(200, 5), title_te: text(200, 0).default(''),
  summary: text(5000, 0).default(''), summary_te: text(5000, 0).default(''), category: CATEGORY, is_featured: z.boolean().default(false),
})
const ARTICLE_FIELDS = Object.keys(articleBody.shape)
const articleFields = (body) => Object.fromEntries(ARTICLE_FIELDS.map((k) => [k, body[k]]))

ja.get('/admin/news', { summary: 'List news items of any status', permission: 'news', query: pageQuery.extend({ status: text(20, 0).optional(), q: text(80, 0).optional() }), paginated: true }, ({ query }) =>
  paginatePipeline('news_articles', [
    { $match: where({ status: query.status, title: like(query.q) }) },
    { $addFields: { waiting: { $cond: [{ $eq: ['$status', 'pending_review'] }, 1, 0] } } },
    { $sort: { waiting: -1, created_at: -1, id: 1 } },
    { $project: { waiting: 0 } },
  ], query, {
    map: async (rows) => {
      const [sources, duplicates, names] = await Promise.all([
        byId('news_sources', rows.map((a) => a.source_id)), byId('news_articles', rows.map((a) => a.duplicate_of)), namesOf(rows.map((a) => a.created_by)),
      ])
      return rows.map((a) => ({
        ...a, publisher: sources.get(a.source_id)?.name ?? 'ALLU BABA', duplicate_title: duplicates.get(a.duplicate_of)?.title ?? null, author: names.get(a.created_by) ?? null,
      }))
    },
  }))
ja.get('/admin/news/:id/history', { summary: 'Review history for a news item', permission: 'news', params: idParams }, async ({ params }) => {
  const rows = await db.find('news_review_history', { article_id: params.id }, { sort: { created_at: -1 } })
  const names = await namesOf(rows.map((h) => h.actor_id))
  return { items: rows.map((h) => ({ ...h, actor: names.get(h.actor_id) ?? null })) }
})
ja.post('/admin/news', { summary: 'Draft a news summary from an approved source', permission: 'news', status: 201, body: articleBody }, async ({ req, user, body }) => {
  try {
    return await transaction(async (tx) => {
      await checkArticle(tx, body)
      if (body.source_url && await tx.exists('news_articles', { source_url: body.source_url })) throw conflict('This article has already been added.', 'DUPLICATE_NEWS')
      const row = await tx.insert('news_articles', {
        ...articleFields(body), created_by: user.id, duplicate_of: await findDuplicate(tx, body.title), status: 'draft', published_at: null, corrected_at: null,
      })
      await history(tx, req, row, 'created')
      await audit(tx, req, 'news.create', 'news', row.id)
      return row
    })
  } catch (e) {
    if (isDuplicate(e)) throw conflict('This article has already been added.', 'DUPLICATE_NEWS')
    throw e
  }
})
ja.put('/admin/news/:id', {
  summary: 'Edit or correct a news item. Only a Super Admin can edit published items.', permission: 'news', params: idParams, body: articleBody.extend({ reason: text(500, 0).default('') }),
}, ({ req, user, params, body }) => transaction(async (tx) => {
  await lock(tx, `news:${params.id}`)
  const current = await tx.one('news_articles', { id: params.id })
  if (!current) throw notFound('News item')
  if (current.status === 'removed') throw conflict('Removed items cannot be edited.')
  const published = current.status === 'published'
  if (published && !can(user, 'news_publish')) throw forbidden('Only a Super Admin can correct published news.')
  if (published && (body.reason.length < 3 || !body.summary)) throw badRequest('Corrections need a summary and a reason.')
  await checkArticle(tx, body)
  // Edited items that were not live return to draft, so every change is reviewed before publishing.
  const row = await tx.change('news_articles', { id: params.id }, {
    $set: {
      ...articleFields(body), duplicate_of: await findDuplicate(tx, body.title, params.id),
      status: published ? 'published' : 'draft', corrected_at: published ? new Date() : current.corrected_at ?? null,
    },
  })
  await history(tx, req, row, published ? 'corrected' : 'edited', body.reason)
  await audit(tx, req, published ? 'news.correct' : 'news.edit', 'news', row.id, body.reason)
  return row
}))
ja.post('/admin/news/:id/submit', { summary: 'Send a draft for review', permission: 'news', params: idParams }, ({ req, params }) => transaction(async (tx) => {
  const row = await tx.change('news_articles', { id: params.id, status: 'draft', summary: { $ne: '' } }, { $set: { status: 'pending_review' } })
  if (!row) throw conflict('Only drafts that have a summary can be sent for review.')
  await history(tx, req, row, 'submitted')
  await audit(tx, req, 'news.submit', 'news', row.id)
  return { status: row.status }
}))
ja.post('/admin/news/:id/decision', {
  summary: 'Publish, reject, unpublish or remove a news item, and optionally notify members', permission: 'news_publish', params: idParams,
  body: reasonBody.extend({ status: z.enum(['published', 'rejected', 'unpublished', 'removed']), notify_members: z.boolean().default(false) }),
}, ({ req, params, body }) => transaction(async (tx) => {
  await lock(tx, `news:${params.id}`)
  const current = await tx.one('news_articles', { id: params.id })
  if (!current) throw notFound('News item')
  const allowed = { pending_review: ['published', 'rejected'], published: ['unpublished', 'removed'], unpublished: ['removed'], draft: ['removed'], rejected: ['removed'] }[current.status] ?? []
  if (!allowed.includes(body.status)) throw conflict(`A news item that is ${current.status} cannot be changed to ${body.status}.`)
  if (body.status === 'published') await checkSource(tx, current.source_id, current.source_url)
  const row = await tx.change('news_articles', { id: params.id }, { $set: { status: body.status, ...(body.status === 'published' && { published_at: new Date() }) } })
  await history(tx, req, row, body.status, body.reason)
  await audit(tx, req, `news.${body.status}`, 'news', row.id, body.reason)
  if (body.status === 'published' && body.notify_members) {
    const users = await tx.distinct('users', 'id', VISIBLE_ACCOUNT)
    await notify(tx, users, 'news', { title: row.title, newsId: row.id }, `news:${row.id}`)
  }
  return { status: row.status }
}))

async function readFeed(source) {
  // The feed must be on the source's own domain. Redirects are refused, so a feed cannot point this server elsewhere.
  assertAllowedUrl(source.feed_url, source.domains, 'The feed')
  const response = await fetch(source.feed_url, { redirect: 'error', signal: AbortSignal.timeout(10_000), headers: { accept: 'application/rss+xml, application/atom+xml, application/xml' } })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > 2_000_000) throw new Error('Feed is larger than 2 MB')
    chunks.push(chunk)
  }
  const xml = new XMLParser({ ignoreAttributes: false, processEntities: true }).parse(Buffer.concat(chunks).toString('utf8'))
  return [xml?.rss?.channel?.item ?? xml?.feed?.entry ?? []].flat()
}

ja.post('/admin/news-sources/:id/fetch', { summary: "Import headlines and links from a source's permitted feed as drafts. Article text is never copied.", permission: 'news', limit: 'strict', params: idParams }, async ({ req, user, params }) => {
  const source = await db.one('news_sources', { id: params.id, is_active: true, feed_url: { $type: 'string' } })
  if (!source) throw notFound('Feed for this source')
  if (!source.permission_note) throw conflict('Record the permission to use this feed before importing from it.')
  let entries
  try {
    entries = await readFeed(source)
  } catch (e) {
    if (e instanceof ApiError) throw e
    log('warn', 'news feed failed', { sourceId: source.id, error: e.message })
    throw new ApiError(502, 'FEED_FAILED', 'This feed could not be read.')
  }
  let added = 0
  for (const item of entries.slice(0, 50)) {
    const links = [item.link].flat()
    const link = links.map((l) => (typeof l === 'string' ? l : l?.['@_href'])).find((l) => l && urlAllowed(l.trim(), source.domains))?.trim()
    const title = String(item.title?.['#text'] ?? item.title ?? '').replace(/<[^>]*>/g, '').trim().slice(0, 200)
    if (!link || title.length < 5) continue
    await transaction(async (tx) => {
      const row = await tx.insertIfNew('news_articles', { source_url: link }, {
        source_id: source.id, title, title_te: '', summary: '', summary_te: '', category: 'update', created_by: user.id,
        duplicate_of: await findDuplicate(tx, title), status: 'draft', is_featured: false, published_at: null, corrected_at: null,
      })
      if (row) { added++; await history(tx, req, row, 'imported') }
    })
  }
  await audit(db, req, 'news.import', 'news_source', source.id, '', { added })
  return { added }
})
