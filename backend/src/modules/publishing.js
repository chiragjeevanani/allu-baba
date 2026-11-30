import { XMLParser } from 'fast-xml-parser'
import { z } from 'zod'
import { db, transaction } from '../db/index.js'
import { notify } from '../lib/notify.js'
import { api } from '../lib/route.js'
import { can } from '../lib/permissions.js'
import { ApiError, assertAllowedUrl, audit, badRequest, conflict, filters, forbidden, httpsUrl, id, idParams, like, log, notFound, pageQuery, paginate, reasonBody, setting, text, urlAllowed } from '../lib/util.js'

// ───────────── Jobs ─────────────
const j = api('jobs')
export const jobsRouter = j.router
export const TODAY = "(now() AT TIME ZONE 'Asia/Kolkata')::date" // deadlines are Indian calendar days

const jobBody = z.object({
  category_id: id, title: text(120, 5), organisation: text(120, 2), description: text(4000, 30), location: text(120, 2),
  experience: text(200, 0).default(''), eligibility: text(500, 0).default(''), compensation: text(200, 0).default(''),
  apply_method: z.enum(['email', 'phone', 'url']), apply_value: text(300, 5), deadline: z.iso.date(),
}).superRefine((b, ctx) => {
  const ok = { email: z.email(), phone: z.string().regex(/^\+?[\d\s-]{10,16}$/), url: httpsUrl }[b.apply_method].safeParse(b.apply_value).success
  if (!ok) ctx.addIssue({ code: 'custom', path: ['apply_value'], message: `Enter a valid ${b.apply_method === 'url' ? 'https link' : b.apply_method}` })
})

/** Rule-based warnings for reviewers. They never approve or reject anything. */
async function riskFlags(tx, job, jobId = null) {
  const all = `${job.title} ${job.description} ${job.eligibility} ${job.compensation}`.toLowerCase()
  const duplicate = await tx.one(
    `SELECT 1 FROM jobs WHERE status NOT IN ('rejected','closed','expired') AND lower(title) = lower($1) AND lower(organisation) = lower($2) AND ($3::uuid IS NULL OR id <> $3) LIMIT 1`,
    [job.title, job.organisation, jobId])
  return [
    /(registration|processing|security|audition|portfolio)\s*(fee|deposit|charge)|pay\s+(rs|₹|inr)|ఫీజు|డిపాజిట్/.test(all) && 'asks_for_money',
    /guaranteed\s+(role|job|selection)|100%\s*(selection|job)/.test(all) && 'unrealistic_promise',
    /aadhaa?r|bank\s+(account|details)|\botp\b|pan\s+card/.test(all) && 'asks_for_sensitive_data',
    duplicate && 'possible_duplicate',
    (!job.experience || !job.eligibility || job.description.length < 80) && 'incomplete',
  ].filter(Boolean)
}
async function checkJob(tx, body) {
  if (!(await tx.one('SELECT 1 FROM job_categories WHERE id = $1 AND is_active', [body.category_id]))) throw badRequest('Choose a job category from the list.')
  if (!(await tx.one(`SELECT 1 WHERE $1::date BETWEEN ${TODAY} AND ${TODAY} + 180`, [body.deadline]))) throw badRequest('Choose a deadline within the next 180 days.')
  const words = await setting('blocked_words', tx)
  const all = Object.values(body).join(' ').toLowerCase()
  if (words.some((w) => w.trim() && all.includes(w.trim().toLowerCase()))) throw badRequest('This listing contains words that are not allowed.', 'PROHIBITED_CONTENT')
}
const JOB_FIELDS = ['category_id', 'title', 'organisation', 'description', 'location', 'experience', 'eligibility', 'compensation', 'apply_method', 'apply_value', 'deadline']
const JOB = `SELECT j.*, c.name AS category, c.name_te AS category_te FROM jobs j JOIN job_categories c ON c.id = j.category_id`
const publicJob = ({ risk_flags: _f, reviewed_by: _b, submitted_by: _s, review_reason: _r, ...job }) => job
const LIVE = `j.status = 'approved' AND j.deadline >= ${TODAY} AND EXISTS (SELECT 1 FROM users u WHERE u.id = j.submitted_by AND u.status <> 'suspended')`

j.get('/jobs/categories', { summary: 'Job categories' }, async () => ({ items: await db.many('SELECT id, name, name_te FROM job_categories WHERE is_active ORDER BY name') }))

j.get('/jobs', { summary: 'Open jobs that have been approved', query: pageQuery.extend({ q: text(80, 0).optional(), category_id: id.optional(), location: text(80, 0).optional() }), paginated: true }, async ({ query }) => {
  const f = filters().raw(LIVE).add('(j.title ILIKE ? OR j.organisation ILIKE ?)', like(query.q)).add('j.category_id = ?', query.category_id).add('j.location ILIKE ?', like(query.location))
  const page = await paginate(`${JOB} ${f.sql} ORDER BY j.reviewed_at DESC, j.id`, f.params, query)
  return { ...page, items: page.items.map(publicJob) }
})
j.get('/jobs/mine', { summary: 'Jobs you submitted, with review notes', auth: 'member', query: pageQuery, paginated: true }, async ({ user, query }) => {
  const page = await paginate(`${JOB} WHERE j.submitted_by = $1 ORDER BY j.created_at DESC, j.id`, [user.id], query)
  return { ...page, items: page.items.map((job) => ({ ...publicJob(job), review_reason: job.review_reason })) }
})
j.get('/jobs/:id', { summary: 'View a job', params: idParams }, async ({ user, params }) => {
  const row = await db.one(`${JOB} WHERE j.id = $2 AND (j.submitted_by = $1 OR (${LIVE}))`, [user?.id ?? null, params.id])
  if (!row) throw notFound('Job')
  const mine = row.submitted_by === user?.id
  return { ...publicJob(row), is_mine: mine, ...(mine && { review_reason: row.review_reason }) }
})
j.post('/jobs', { summary: 'Submit a job for Super Admin review', auth: 'contributor', limit: 'strict', status: 201, body: jobBody }, ({ user, body }) => transaction(async (tx) => {
  if (!(await setting('job_submissions_enabled', tx))) throw forbidden('Job submissions are closed right now.')
  const { today } = await tx.one("SELECT count(*) AS today FROM jobs WHERE submitted_by = $1 AND created_at > now() - interval '1 day'", [user.id])
  if (today >= 5) throw new ApiError(429, 'JOB_LIMIT', 'You can submit up to 5 jobs a day.')
  await checkJob(tx, body)
  return tx.one(`INSERT INTO jobs (${JOB_FIELDS.join(', ')}, submitted_by, risk_flags) VALUES (${JOB_FIELDS.map((_, i) => `$${i + 1}`).join(', ')}, $12, $13) RETURNING id, status`,
    [...JOB_FIELDS.map((k) => body[k]), user.id, await riskFlags(tx, body)])
}))
j.put('/jobs/:id', { summary: 'Edit a job that is waiting for review or needs changes. It goes back to review.', auth: 'contributor', params: idParams, body: jobBody }, ({ user, params, body }) => transaction(async (tx) => {
  await checkJob(tx, body)
  const row = await tx.one(
    `UPDATE jobs SET ${JOB_FIELDS.map((k, i) => `${k} = $${i + 1}`).join(', ')}, risk_flags = $12, status = 'pending'
     WHERE id = $13 AND submitted_by = $14 AND status IN ('pending','correction_requested') RETURNING id, status`,
    [...JOB_FIELDS.map((k) => body[k]), await riskFlags(tx, body, params.id), params.id, user.id])
  if (!row) throw conflict('This job can no longer be edited.')
  return row
}))
j.post('/jobs/:id/close', { summary: 'Close your own job', auth: 'member', params: idParams }, async ({ user, params }) => {
  const row = await db.one("UPDATE jobs SET status = 'closed' WHERE id = $1 AND submitted_by = $2 AND status IN ('pending','correction_requested','approved') RETURNING id, status", [params.id, user.id])
  if (!row) throw conflict('This job is already closed.')
  return row
})

const ja = api('admin')
export const publishingAdminRouter = ja.router

ja.get('/admin/jobs', { summary: 'List jobs, their warnings and open report counts', permission: 'jobs', query: pageQuery.extend({ status: text(30, 0).optional(), q: text(80, 0).optional() }), paginated: true }, ({ query }) => {
  const f = filters().add('j.status = ?', query.status).add('(j.title ILIKE ? OR j.organisation ILIKE ?)', like(query.q))
  return paginate(
    `SELECT j.*, c.name AS category, p.display_name AS submitter, (SELECT count(*) FROM reports x WHERE x.target_type = 'job' AND x.target_id = j.id AND x.status <> 'resolved') AS open_reports
     FROM jobs j JOIN job_categories c ON c.id = j.category_id JOIN user_profiles p ON p.user_id = j.submitted_by ${f.sql}
     ORDER BY (j.status = 'pending') DESC, j.created_at DESC, j.id`, f.params, query)
})
ja.post('/admin/jobs/:id/decision', {
  summary: 'Approve, reject, ask for changes, close or expire a job', permission: 'jobs',
  params: idParams, body: reasonBody.extend({ status: z.enum(['approved', 'rejected', 'correction_requested', 'closed', 'expired']) }),
}, ({ req, user, params, body }) => transaction(async (tx) => {
  const job = await tx.one(`SELECT *, deadline >= ${TODAY} AS in_date FROM jobs WHERE id = $1 FOR UPDATE`, [params.id])
  if (!job) throw notFound('Job')
  const allowed = { pending: ['approved', 'rejected', 'correction_requested'], correction_requested: ['rejected'], approved: ['closed', 'expired', 'rejected'] }[job.status] ?? []
  if (!allowed.includes(body.status)) throw conflict(`A job that is ${job.status} cannot be changed to ${body.status}.`)
  if (body.status === 'approved' && !job.in_date) throw conflict('The deadline has passed. Ask the submitter to change it.')
  await tx.query('UPDATE jobs SET status = $2, review_reason = $3, reviewed_by = $4, reviewed_at = now() WHERE id = $1', [job.id, body.status, body.reason, user.id])
  const type = body.status === 'expired' ? 'job_closed' : `job_${body.status}`
  await notify(tx, job.submitted_by, type, { job: job.title, jobId: job.id, reason: body.reason }, `job:${job.id}:${body.status}:${job.updated_at.getTime()}`)
  if (body.status === 'approved') {
    const matches = await tx.many('SELECT user_id FROM user_job_interests WHERE category_id = $1 AND user_id <> $2', [job.category_id, job.submitted_by])
    await notify(tx, matches.map((m) => m.user_id), 'job_match', { job: job.title, jobId: job.id }, `job_match:${job.id}`)
  }
  await audit(tx, req, `job.${body.status}`, 'job', job.id, body.reason)
  return { status: body.status }
}))

// ───────────── News ─────────────
const n = api('news')
export const newsRouter = n.router
const CATEGORY = z.enum(['announcement', 'update', 'trailer', 'release_date', 'box_office', 'celebrity', 'industry', 'ott'])
const NEWS = `SELECT a.id, a.title, a.title_te, a.summary, a.summary_te, a.category, a.source_url, a.is_featured, a.published_at, a.corrected_at,
  COALESCE(s.name, 'ALLU BABA') AS publisher FROM news_articles a LEFT JOIN news_sources s ON s.id = a.source_id`

n.get('/news', { summary: 'Published news summaries, each with its publisher and original link', query: pageQuery.extend({ q: text(80, 0).optional(), category: CATEGORY.optional() }), paginated: true }, ({ query }) => {
  const f = filters().raw("a.status = 'published'").add('(a.title ILIKE ? OR a.title_te ILIKE ?)', like(query.q)).add('a.category = ?', query.category)
  return paginate(`${NEWS} ${f.sql} ORDER BY a.is_featured DESC, a.published_at DESC, a.id`, f.params, query)
})
n.get('/news/:id', { summary: 'View one news summary', params: idParams }, async ({ params }) => {
  const row = await db.one(`${NEWS} WHERE a.id = $1 AND a.status = 'published'`, [params.id])
  if (!row) throw notFound('News item')
  return row
})

const tokens = (s) => new Set(s.toLowerCase().match(/[\p{L}\p{M}\p{N}]{3,}/gu) ?? [])
/** Finds a recent article whose title shares at least 60% of its words. */
async function findDuplicate(tx, title, excludeId = null) {
  const mine = tokens(title)
  const recent = await tx.many("SELECT id, title FROM news_articles WHERE created_at > now() - interval '14 days' AND status NOT IN ('rejected','removed') AND ($1::uuid IS NULL OR id <> $1) ORDER BY created_at DESC LIMIT 500", [excludeId])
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
  const source = await tx.one('SELECT * FROM news_sources WHERE id = $1 AND is_active', [sourceId])
  if (!source) throw badRequest('Choose an approved news source.', 'SOURCE_NOT_APPROVED')
  assertAllowedUrl(url, source.domains, 'The original article')
}
const history = (tx, req, article, action, reason = '') => tx.query(
  'INSERT INTO news_review_history (article_id, actor_id, action, reason, snapshot) VALUES ($1,$2,$3,$4,$5)',
  [article.id, req.user.id, action, reason, JSON.stringify({ title: article.title, title_te: article.title_te, summary: article.summary, summary_te: article.summary_te, status: article.status, source_url: article.source_url })])

const articleBody = z.object({
  // Leave both empty for news written by the ALLU BABA team.
  source_id: id.nullable().default(null), source_url: httpsUrl.nullable().default(null), title: text(200, 5), title_te: text(200, 0).default(''),
  summary: text(5000, 0).default(''), summary_te: text(5000, 0).default(''), category: CATEGORY, is_featured: z.boolean().default(false),
})
const ARTICLE_FIELDS = Object.keys(articleBody.shape)

ja.get('/admin/news', { summary: 'List news items of any status', permission: 'news', query: pageQuery.extend({ status: text(20, 0).optional(), q: text(80, 0).optional() }), paginated: true }, ({ query }) => {
  const f = filters().add('a.status = ?', query.status).add('a.title ILIKE ?', like(query.q))
  return paginate(
    `SELECT a.*, COALESCE(s.name, 'ALLU BABA') AS publisher, d.title AS duplicate_title, p.display_name AS author FROM news_articles a LEFT JOIN news_sources s ON s.id = a.source_id
     LEFT JOIN news_articles d ON d.id = a.duplicate_of LEFT JOIN user_profiles p ON p.user_id = a.created_by ${f.sql}
     ORDER BY (a.status = 'pending_review') DESC, a.created_at DESC, a.id`, f.params, query)
})
ja.get('/admin/news/:id/history', { summary: 'Review history for a news item', permission: 'news', params: idParams }, async ({ params }) => ({
  items: await db.many('SELECT h.*, p.display_name AS actor FROM news_review_history h LEFT JOIN user_profiles p ON p.user_id = h.actor_id WHERE h.article_id = $1 ORDER BY h.created_at DESC', [params.id]),
}))
ja.post('/admin/news', { summary: 'Draft a news summary from an approved source', permission: 'news', status: 201, body: articleBody }, ({ req, user, body }) => transaction(async (tx) => {
  await checkArticle(tx, body)
  if (body.source_url && await tx.one('SELECT 1 FROM news_articles WHERE source_url = $1', [body.source_url])) throw conflict('This article has already been added.', 'DUPLICATE_NEWS')
  const row = await tx.one(
    `INSERT INTO news_articles (${ARTICLE_FIELDS.join(', ')}, created_by, duplicate_of) VALUES (${ARTICLE_FIELDS.map((_, i) => `$${i + 1}`).join(', ')}, $9, $10) RETURNING *`,
    [...ARTICLE_FIELDS.map((k) => body[k]), user.id, await findDuplicate(tx, body.title)])
  await history(tx, req, row, 'created')
  await audit(tx, req, 'news.create', 'news', row.id)
  return row
}))
ja.put('/admin/news/:id', {
  summary: 'Edit or correct a news item. Only a Super Admin can edit published items.', permission: 'news', params: idParams, body: articleBody.extend({ reason: text(500, 0).default('') }),
}, ({ req, user, params, body }) => transaction(async (tx) => {
  const current = await tx.one('SELECT * FROM news_articles WHERE id = $1 FOR UPDATE', [params.id])
  if (!current) throw notFound('News item')
  if (current.status === 'removed') throw conflict('Removed items cannot be edited.')
  const published = current.status === 'published'
  if (published && !can(user, 'news_publish')) throw forbidden('Only a Super Admin can correct published news.')
  if (published && (body.reason.length < 3 || !body.summary)) throw badRequest('Corrections need a summary and a reason.')
  await checkArticle(tx, body)
  // Edited items that were not live return to draft, so every change is reviewed before publishing.
  const row = await tx.one(
    `UPDATE news_articles SET ${ARTICLE_FIELDS.map((k, i) => `${k} = $${i + 2}`).join(', ')}, duplicate_of = $10,
       status = CASE WHEN status = 'published' THEN status ELSE 'draft' END, corrected_at = CASE WHEN status = 'published' THEN now() ELSE corrected_at END WHERE id = $1 RETURNING *`,
    [params.id, ...ARTICLE_FIELDS.map((k) => body[k]), await findDuplicate(tx, body.title, params.id)])
  await history(tx, req, row, published ? 'corrected' : 'edited', body.reason)
  await audit(tx, req, published ? 'news.correct' : 'news.edit', 'news', row.id, body.reason)
  return row
}))
ja.post('/admin/news/:id/submit', { summary: 'Send a draft for review', permission: 'news', params: idParams }, ({ req, params }) => transaction(async (tx) => {
  const row = await tx.one("UPDATE news_articles SET status = 'pending_review' WHERE id = $1 AND status = 'draft' AND summary <> '' RETURNING *", [params.id])
  if (!row) throw conflict('Only drafts that have a summary can be sent for review.')
  await history(tx, req, row, 'submitted')
  await audit(tx, req, 'news.submit', 'news', row.id)
  return { status: row.status }
}))
ja.post('/admin/news/:id/decision', {
  summary: 'Publish, reject, unpublish or remove a news item, and optionally notify members', permission: 'news_publish', params: idParams,
  body: reasonBody.extend({ status: z.enum(['published', 'rejected', 'unpublished', 'removed']), notify_members: z.boolean().default(false) }),
}, ({ req, params, body }) => transaction(async (tx) => {
  const current = await tx.one('SELECT * FROM news_articles WHERE id = $1 FOR UPDATE', [params.id])
  if (!current) throw notFound('News item')
  const allowed = { pending_review: ['published', 'rejected'], published: ['unpublished', 'removed'], unpublished: ['removed'], draft: ['removed'], rejected: ['removed'] }[current.status] ?? []
  if (!allowed.includes(body.status)) throw conflict(`A news item that is ${current.status} cannot be changed to ${body.status}.`)
  if (body.status === 'published') await checkSource(tx, current.source_id, current.source_url)
  const row = await tx.one("UPDATE news_articles SET status = $2, published_at = CASE WHEN $2 = 'published' THEN now() ELSE published_at END WHERE id = $1 RETURNING *", [params.id, body.status])
  await history(tx, req, row, body.status, body.reason)
  await audit(tx, req, `news.${body.status}`, 'news', row.id, body.reason)
  if (body.status === 'published' && body.notify_members) {
    const users = await tx.many("SELECT id FROM users WHERE status IN ('active','restricted') AND onboarded_at IS NOT NULL")
    await notify(tx, users.map((u) => u.id), 'news', { title: row.title, newsId: row.id }, `news:${row.id}`)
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
  const source = await db.one('SELECT * FROM news_sources WHERE id = $1 AND is_active AND feed_url IS NOT NULL', [params.id])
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
      const row = await tx.one(
        `INSERT INTO news_articles (source_id, source_url, title, category, created_by, duplicate_of) VALUES ($1,$2,$3,'update',$4,$5) ON CONFLICT (source_url) DO NOTHING RETURNING *`,
        [source.id, link, title, user.id, await findDuplicate(tx, title)])
      if (row) { added++; await history(tx, req, row, 'imported') }
    })
  }
  await audit(db, req, 'news.import', 'news_source', source.id, '', { added })
  return { added }
})
