import { z } from 'zod'
import { db, transaction } from '../db/index.js'
import { notify } from '../lib/notify.js'
import { can } from '../lib/permissions.js'
import { api } from '../lib/route.js'
import { audit, badRequest, conflict, filters, forbidden, id, idParams, notFound, pageQuery, paginate, reasonBody, setting, text } from '../lib/util.js'
import { revokeSessions } from './auth.js'
import { afterPublish, visiblePost } from './social.js'

const r = api('reports')
export default r.router

const PRIORITY = { violence: 3, nudity: 3, hate: 3, scam: 3, harassment: 2, impersonation: 2, copyright: 2, spam: 1, other: 1 }

/** Reads the reported item as the reporter sees it, and keeps a copy as evidence in case it changes. */
async function resolveTarget(user, type, targetId) {
  if (type === 'post') {
    await visiblePost(user, targetId)
    return db.one("SELECT author_id AS subject, jsonb_build_object('text', body, 'link', link_url, 'kind', kind) AS evidence FROM posts WHERE id = $1", [targetId])
  }
  if (type === 'comment') {
    const c = await db.one("SELECT post_id, author_id AS subject, jsonb_build_object('text', body) AS evidence FROM comments WHERE id = $1 AND status = 'published'", [targetId])
    if (c) await visiblePost(user, c.post_id)
    return c
  }
  return db.one({
    profile: "SELECT p.user_id AS subject, jsonb_build_object('name', p.display_name, 'username', p.username, 'text', p.bio) AS evidence FROM user_profiles p JOIN users u ON u.id = p.user_id WHERE u.id = $1 AND u.status IN ('active','restricted')",
    job: "SELECT submitted_by AS subject, jsonb_build_object('name', title, 'text', description, 'contact', apply_value) AS evidence FROM jobs WHERE id = $1 AND status = 'approved'",
    club: "SELECT created_by AS subject, jsonb_build_object('name', name, 'text', description) AS evidence FROM fan_clubs WHERE id = $1 AND status = 'approved'",
  }[type], [targetId])
}

r.post('/reports', {
  summary: 'Report a post, comment, profile, job or club', auth: 'member', limit: 'strict', status: 201,
  body: z.object({ target_type: z.enum(['post', 'comment', 'profile', 'job', 'club']), target_id: id, category: z.enum(Object.keys(PRIORITY)), details: text(1000, 0).default('') }),
}, async ({ user, body }) => {
  const target = await resolveTarget(user, body.target_type, body.target_id)
  if (!target) throw notFound('Item')
  if (target.subject === user.id) throw badRequest('You cannot report your own content.')
  const row = await db.one(
    `INSERT INTO reports (reporter_id, target_type, target_id, subject_user_id, category, details, evidence, priority) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT DO NOTHING RETURNING id, status`,
    [user.id, body.target_type, body.target_id, target.subject, body.category, body.details, JSON.stringify(target.evidence), PRIORITY[body.category]])
  if (!row) throw conflict('You have already reported this. We are looking into it.')
  return row
})

r.get('/reports/decisions', { summary: 'Moderation decisions about you, and any appeals', auth: 'user', query: pageQuery, paginated: true }, async ({ user, query }) => ({
  appeals_enabled: await setting('appeals_enabled'),
  ...await paginate(
    `SELECT m.id, m.target_type, m.action, m.reason, m.created_at, a.status AS appeal_status, a.decision_reason
     FROM moderation_actions m LEFT JOIN appeals a ON a.action_id = m.id
     WHERE m.subject_user_id = $1 AND m.action NOT IN ('no_action','restore') ORDER BY m.created_at DESC, m.id`, [user.id], query),
}))
r.post('/reports/decisions/:id/appeal', { summary: 'Appeal a decision once', auth: 'user', limit: 'strict', status: 201, params: idParams, body: z.object({ message: text(1000, 10) }) }, async ({ user, params, body }) => {
  if (!(await setting('appeals_enabled'))) throw forbidden('Appeals are closed right now.')
  const row = await db.one(
    `INSERT INTO appeals (action_id, user_id, message) SELECT id, $2, $3 FROM moderation_actions
     WHERE id = $1 AND subject_user_id = $2 AND action NOT IN ('no_action','restore') ON CONFLICT DO NOTHING RETURNING id, status`, [params.id, user.id, body.message])
  if (!row) throw conflict('This decision cannot be appealed, or you have already appealed it.')
  return row
})

r.post('/grievances', {
  summary: 'Send a grievance, takedown, impersonation or correction request. You do not need to sign in.', limit: 'strict', status: 201,
  body: z.object({
    type: z.enum(['grievance', 'takedown', 'impersonation', 'correction']), name: text(100, 2), contact: text(150, 5),
    content_url: text(500, 0).default(''), description: text(3000, 20),
  }),
}, ({ user, body }) => db.one('INSERT INTO grievances (user_id, type, name, contact, content_url, description) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, status',
  [user?.id ?? null, body.type, body.name, body.contact, body.content_url, body.description]))

// ───────────── Staff ─────────────
const a = api('admin')
export const moderationAdminRouter = a.router
const isStaff = (tx, userId) => tx.one('SELECT 1 FROM user_roles WHERE user_id = $1', [userId])

/** Changes the content or account, and records the action, audit entry and notification together. */
async function act(tx, req, { action, type, targetId, subject, reason, days, reportId }) {
  if (action === 'restrict' || action === 'suspend') {
    if (!subject) throw badRequest('There is no account to restrict.')
    if (subject === req.user.id || (!can(req.user, '*') && await isStaff(tx, subject))) throw forbidden('You cannot restrict this account.')
    const row = await tx.one("UPDATE users SET status = $2, status_reason = $3, restricted_until = $4 WHERE id = $1 AND status <> 'deleted' RETURNING id",
      [subject, action === 'restrict' ? 'restricted' : 'suspended', reason, action === 'restrict' && days ? new Date(Date.now() + days * 86_400_000) : null])
    if (!row) throw conflict('This account no longer exists.')
    if (action === 'suspend') await revokeSessions(tx, subject, 'suspended')
  } else if (['hide', 'remove', 'restore'].includes(action)) {
    if (type === 'post' || type === 'comment') {
      const table = type === 'post' ? 'posts' : 'comments'
      const status = { hide: 'hidden', remove: 'removed', restore: 'published' }[action]
      const before = await tx.one(`SELECT * FROM ${table} WHERE id = $1 FOR UPDATE`, [targetId])
      if (!before) throw notFound('Content')
      if (before.moderation_note === 'Deleted by author') throw conflict('The author has already deleted this.')
      if (before.status === status) throw conflict(`This is already ${status}.`)
      await tx.query(`UPDATE ${table} SET status = $2, moderation_note = $3 WHERE id = $1`, [targetId, status, action === 'restore' ? null : reason])
      if (type === 'post' && action === 'restore' && before.status === 'pending') await afterPublish(tx, before)
    } else if (type === 'job' && action !== 'restore') {
      if (!(await tx.one("UPDATE jobs SET status = 'rejected', review_reason = $2 WHERE id = $1 AND status = 'approved' RETURNING id", [targetId, reason]))) throw conflict('This job is not live.')
    } else if (type === 'club') {
      const row = await tx.one(action === 'restore'
        ? "UPDATE fan_clubs SET status = 'approved', review_reason = $2 WHERE id = $1 AND status = 'suspended' RETURNING id"
        : "UPDATE fan_clubs SET status = 'suspended', review_reason = $2 WHERE id = $1 AND status = 'approved' RETURNING id", [targetId, reason])
      if (!row) throw conflict('The club cannot be changed that way.')
    } else {
      throw badRequest('This action does not apply here. Warn, restrict or suspend the account instead.')
    }
  }
  const saved = await tx.one(
    'INSERT INTO moderation_actions (report_id, actor_id, subject_user_id, target_type, target_id, action, reason) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
    [reportId, req.user.id, subject, type, targetId, action, reason])
  await audit(tx, req, `moderation.${action}`, type, targetId, reason, { reportId, subject })
  if (subject && action !== 'no_action') await notify(tx, subject, 'moderation', { action, reason, actionId: saved.id }, `moderation:${saved.id}`)
}

const outcomeBody = reasonBody.extend({
  action: z.enum(['no_action', 'warning', 'hide', 'remove', 'restore', 'restrict', 'suspend']), days: z.number().int().min(1).max(365).optional(),
})

a.get('/admin/reports', {
  summary: 'The report queue. Moderators see unassigned reports and their own.', permission: 'reports', paginated: true,
  query: pageQuery.extend({ status: z.enum(['open', 'in_review', 'resolved']).optional() }),
}, ({ user, query }) => {
  const f = filters().add('r.status = ?', query.status)
  if (!can(user, '*')) f.add('(r.assigned_to IS NULL OR r.assigned_to = ?)', user.id)
  return paginate(
    `SELECT r.*, rp.display_name AS reporter, sp.display_name AS subject, ap.display_name AS assignee,
       (SELECT count(*) FROM reports x WHERE x.target_type = r.target_type AND x.target_id = r.target_id) AS total_reports,
       (SELECT count(*) FROM moderation_actions m WHERE m.subject_user_id = r.subject_user_id AND m.action <> 'no_action') AS prior_actions
     FROM reports r LEFT JOIN user_profiles rp ON rp.user_id = r.reporter_id LEFT JOIN user_profiles sp ON sp.user_id = r.subject_user_id
     LEFT JOIN user_profiles ap ON ap.user_id = r.assigned_to ${f.sql} ORDER BY (r.status = 'resolved'), r.priority DESC, r.created_at, r.id`, f.params, query)
})

a.post('/admin/reports/:id/assign', {
  summary: 'Take a report. A Super Admin can assign it to any moderator.', permission: 'reports', params: idParams, body: z.object({ user_id: id.optional() }),
}, ({ req, user, params, body }) => transaction(async (tx) => {
  const assignee = body.user_id ?? user.id
  const admin = can(user, '*')
  if (assignee !== user.id) {
    if (!admin) throw forbidden('Only a Super Admin can assign reports to other people.')
    if (!(await tx.one("SELECT 1 FROM user_roles WHERE user_id = $1 AND role IN ('moderator','super_admin')", [assignee]))) throw badRequest('This person is not a moderator.')
  }
  const row = await tx.one(
    "UPDATE reports SET assigned_to = $2, status = 'in_review' WHERE id = $1 AND status <> 'resolved' AND ($3::boolean OR assigned_to IS NULL OR assigned_to = $2) RETURNING id",
    [params.id, assignee, admin])
  if (!row) throw conflict('This report is closed, or someone else has taken it.')
  await audit(tx, req, 'report.assign', 'report', row.id, '', { assignee })
  return { assigned_to: assignee }
}))

a.post('/admin/reports/:id/decision', { summary: 'Decide a report assigned to you', permission: 'reports', params: idParams, body: outcomeBody }, ({ req, user, params, body }) => transaction(async (tx) => {
  const report = await tx.one('SELECT * FROM reports WHERE id = $1 FOR UPDATE', [params.id])
  if (!report) throw notFound('Report')
  if (report.status === 'resolved') throw conflict('This report has already been decided.')
  if (!can(user, '*') && report.assigned_to !== user.id) throw forbidden('Take this report before deciding it.')
  if (report.reporter_id === user.id || report.subject_user_id === user.id) throw forbidden('You are involved in this report, so someone else must decide it.')
  // Removed content can be reported by several people. Repeating the same action just closes each report.
  const alreadyDone = ['hide', 'remove'].includes(body.action) && await tx.one(
    "SELECT 1 FROM reports WHERE target_type = $1 AND target_id = $2 AND status = 'resolved' AND outcome = $3 AND resolved_at > $4", [report.target_type, report.target_id, body.action, report.created_at])
  if (!alreadyDone) {
    await act(tx, req, {
      action: body.action, type: report.target_type, targetId: report.target_id, subject: report.subject_user_id, reason: body.reason, days: body.days, reportId: report.id,
    })
  }
  await tx.query("UPDATE reports SET status = 'resolved', outcome = $2, outcome_reason = $3, resolved_at = now(), assigned_to = COALESCE(assigned_to, $4) WHERE id = $1",
    [report.id, body.action, body.reason, user.id])
  await notify(tx, report.reporter_id, 'report_closed', {}, `report:${report.id}`)
  return { outcome: body.action }
}))

a.get('/admin/content', {
  summary: 'Posts and comments waiting for review, or hidden or removed', permission: 'content', paginated: true,
  query: pageQuery.extend({ status: z.enum(['pending', 'hidden', 'removed']).default('pending'), type: z.enum(['post', 'comment']).default('post') }),
}, ({ query }) => {
  const table = query.type === 'post' ? 'posts' : 'comments'
  return paginate(
    `SELECT t.id, t.body, t.status, t.moderation_note, t.created_at, t.author_id, p.display_name AS author, $2::text AS type
     FROM ${table} t JOIN user_profiles p ON p.user_id = t.author_id WHERE t.status = $1 AND t.moderation_note IS DISTINCT FROM 'Deleted by author' ORDER BY t.created_at DESC, t.id`,
    [query.status, query.type], query)
})
a.post('/admin/content/:type/:id', {
  summary: 'Approve (restore), hide or remove a post or comment', permission: 'content',
  params: z.object({ type: z.enum(['post', 'comment']), id }), body: reasonBody.extend({ action: z.enum(['restore', 'hide', 'remove']) }),
}, ({ req, params, body }) => transaction(async (tx) => {
  const row = await tx.one(`SELECT author_id FROM ${params.type === 'post' ? 'posts' : 'comments'} WHERE id = $1`, [params.id])
  if (!row) throw notFound('Content')
  await act(tx, req, { action: body.action, type: params.type, targetId: params.id, subject: row.author_id, reason: body.reason })
  return { ok: true }
}))

a.get('/admin/moderation-history', { summary: 'Every moderation action', permission: 'reports', query: pageQuery.extend({ user_id: id.optional() }), paginated: true }, ({ query }) => {
  const f = filters().add('m.subject_user_id = ?', query.user_id)
  return paginate(
    `SELECT m.*, ap.display_name AS actor, sp.display_name AS subject FROM moderation_actions m LEFT JOIN user_profiles ap ON ap.user_id = m.actor_id
     LEFT JOIN user_profiles sp ON sp.user_id = m.subject_user_id ${f.sql} ORDER BY m.created_at DESC, m.id`, f.params, query)
})

a.get('/admin/appeals', { summary: 'Appeals', permission: 'reports', query: pageQuery.extend({ status: z.enum(['open', 'upheld', 'overturned']).optional() }), paginated: true }, ({ query }) => paginate(
  `SELECT a.*, m.action, m.reason, m.target_type, m.target_id, m.actor_id, p.display_name AS member, dp.display_name AS decided_by_moderator
   FROM appeals a JOIN moderation_actions m ON m.id = a.action_id JOIN user_profiles p ON p.user_id = a.user_id LEFT JOIN user_profiles dp ON dp.user_id = m.actor_id
   WHERE ($1::text IS NULL OR a.status = $1) ORDER BY (a.status = 'open') DESC, a.created_at, a.id`, [query.status || null], query))

a.post('/admin/appeals/:id/decision', {
  summary: 'Uphold or overturn a decision. Overturning it reverses the action. Only a Super Admin can review their own decision.', permission: 'reports',
  params: idParams, body: reasonBody.extend({ overturn: z.boolean() }),
}, ({ req, user, params, body }) => transaction(async (tx) => {
  const appeal = await tx.one(
    "SELECT a.*, m.action, m.target_type, m.target_id, m.actor_id FROM appeals a JOIN moderation_actions m ON m.id = a.action_id WHERE a.id = $1 AND a.status = 'open' FOR UPDATE OF a", [params.id])
  if (!appeal) throw conflict('This appeal has already been decided.')
  if (appeal.actor_id === user.id && !can(user, '*')) throw forbidden('Someone else must review an appeal against your decision.')
  const status = body.overturn ? 'overturned' : 'upheld'
  if (body.overturn) {
    if (['hide', 'remove', 'super_hide'].includes(appeal.action)) {
      if (appeal.target_type === 'job') {
        // Jobs always go back through Super Admin approval.
        await tx.query("UPDATE jobs SET status = 'pending' WHERE id = $1 AND status = 'rejected'", [appeal.target_id])
      } else {
        await act(tx, req, { action: 'restore', type: appeal.target_type, targetId: appeal.target_id, subject: appeal.user_id, reason: body.reason })
      }
    } else if (['restrict', 'suspend'].includes(appeal.action)) {
      await tx.query("UPDATE users SET status = 'active', status_reason = NULL, restricted_until = NULL WHERE id = $1 AND status = $2",
        [appeal.user_id, appeal.action === 'restrict' ? 'restricted' : 'suspended'])
    }
  }
  await tx.query('UPDATE appeals SET status = $2, decision_reason = $3, decided_by = $4, decided_at = now() WHERE id = $1', [appeal.id, status, body.reason, user.id])
  await notify(tx, appeal.user_id, 'appeal', { status, reason: body.reason }, `appeal:${appeal.id}`)
  await audit(tx, req, `appeal.${status}`, 'appeal', appeal.id, body.reason)
  return { status }
}))

a.get('/admin/grievances', { summary: 'Grievance, takedown, impersonation and correction requests', permission: 'grievances', query: pageQuery.extend({ status: text(20, 0).optional() }), paginated: true }, ({ query }) =>
  paginate("SELECT * FROM grievances WHERE ($1::text IS NULL OR status = $1) ORDER BY (status IN ('open','in_progress')) DESC, created_at, id", [query.status || null], query))
a.patch('/admin/grievances/:id', {
  summary: 'Update a request and record the outcome', permission: 'grievances', params: idParams,
  body: z.object({ status: z.enum(['in_progress', 'resolved', 'rejected']), resolution: text(2000, 3) }),
}, ({ req, params, body }) => transaction(async (tx) => {
  const row = await tx.one('UPDATE grievances SET status = $2, resolution = $3 WHERE id = $1 RETURNING *', [params.id, body.status, body.resolution])
  if (!row) throw notFound('Request')
  await audit(tx, req, `grievance.${body.status}`, 'grievance', row.id, body.resolution)
  return row
}))
