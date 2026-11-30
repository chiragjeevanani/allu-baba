import { z } from 'zod'
import { db, lock, transaction } from '../db/index.js'
import { notify } from '../lib/notify.js'
import { can } from '../lib/permissions.js'
import { VISIBLE_ACCOUNT } from '../lib/people.js'
import { api } from '../lib/route.js'
import { audit, badRequest, byId, conflict, forbidden, id, idParams, notFound, pageQuery, paginate, paginatePipeline, reasonBody, setting, text, where } from '../lib/util.js'
import { revokeSessions } from './auth.js'
import { afterPublish, visiblePost } from './social.js'

const r = api('reports')
export default r.router

const PRIORITY = { violence: 3, nudity: 3, hate: 3, scam: 3, harassment: 2, impersonation: 2, copyright: 2, spam: 1, other: 1 }

/** Display names by user id. */
export async function namesOf(ids, tx = db) {
  const rows = await tx.find('user_profiles', { user_id: { $in: [...new Set(ids.filter(Boolean))] } })
  return new Map(rows.map((p) => [p.user_id, p.display_name]))
}

/** Reads the reported item as the reporter sees it, and keeps a copy as evidence in case it changes. */
async function resolveTarget(user, type, targetId) {
  if (type === 'post') {
    const p = await visiblePost(user, targetId)
    return { subject: p.author_id, evidence: { text: p.body, link: p.link_url ?? null, kind: p.kind } }
  }
  if (type === 'comment') {
    const c = await db.one('comments', { id: targetId, status: 'published' })
    if (!c) return null
    await visiblePost(user, c.post_id)
    return { subject: c.author_id, evidence: { text: c.body } }
  }
  if (type === 'profile') {
    const account = await db.one('users', { id: targetId, status: VISIBLE_ACCOUNT.status })
    const p = account && await db.one('user_profiles', { user_id: targetId })
    return p && { subject: p.user_id, evidence: { name: p.display_name, username: p.username, text: p.bio } }
  }
  if (type === 'job') {
    const j = await db.one('jobs', { id: targetId, status: 'approved' })
    return j && { subject: j.submitted_by, evidence: { name: j.title, text: j.description, contact: j.apply_value } }
  }
  const c = await db.one('fan_clubs', { id: targetId, status: 'approved' })
  return c && { subject: c.created_by, evidence: { name: c.name, text: c.description } }
}

r.post('/reports', {
  summary: 'Report a post, comment, profile, job or club', auth: 'member', limit: 'strict', status: 201,
  body: z.object({ target_type: z.enum(['post', 'comment', 'profile', 'job', 'club']), target_id: id, category: z.enum(Object.keys(PRIORITY)), details: text(1000, 0).default('') }),
}, async ({ user, body }) => {
  const target = await resolveTarget(user, body.target_type, body.target_id)
  if (!target) throw notFound('Item')
  if (target.subject === user.id) throw badRequest('You cannot report your own content.')
  // open_key is only set while the report is open, so each person has one open report per item.
  const row = await db.insertIfNew('reports', { open_key: `${user.id}:${body.target_type}:${body.target_id}` }, {
    reporter_id: user.id, target_type: body.target_type, target_id: body.target_id, subject_user_id: target.subject, category: body.category,
    details: body.details, evidence: target.evidence, priority: PRIORITY[body.category], status: 'open', assigned_to: null, outcome: null,
    outcome_reason: null, resolved_at: null,
  })
  if (!row) throw conflict('You have already reported this. We are looking into it.')
  return { id: row.id, status: row.status }
})

r.get('/reports/decisions', { summary: 'Moderation decisions about you, and any appeals', auth: 'user', query: pageQuery, paginated: true }, async ({ user, query }) => ({
  appeals_enabled: await setting('appeals_enabled'),
  ...await paginate('moderation_actions', { subject_user_id: user.id, action: { $nin: ['no_action', 'restore'] } }, query, {
    map: async (rows) => {
      const appeals = await db.find('appeals', { action_id: { $in: rows.map((m) => m.id) } })
      return rows.map((m) => {
        const a = appeals.find((x) => x.action_id === m.id)
        return { id: m.id, target_type: m.target_type, action: m.action, reason: m.reason, created_at: m.created_at, appeal_status: a?.status ?? null, decision_reason: a?.decision_reason ?? null }
      })
    },
  }),
}))
r.post('/reports/decisions/:id/appeal', { summary: 'Appeal a decision once', auth: 'user', limit: 'strict', status: 201, params: idParams, body: z.object({ message: text(1000, 10) }) }, async ({ user, params, body }) => {
  if (!(await setting('appeals_enabled'))) throw forbidden('Appeals are closed right now.')
  const action = await db.one('moderation_actions', { id: params.id, subject_user_id: user.id, action: { $nin: ['no_action', 'restore'] } })
  const row = action && await db.insertIfNew('appeals', { action_id: action.id }, {
    user_id: user.id, message: body.message, status: 'open', decision_reason: null, decided_by: null, decided_at: null,
  })
  if (!row) throw conflict('This decision cannot be appealed, or you have already appealed it.')
  return { id: row.id, status: row.status }
})

r.post('/grievances', {
  summary: 'Send a grievance, takedown, impersonation or correction request. You do not need to sign in.', limit: 'strict', status: 201,
  body: z.object({
    type: z.enum(['grievance', 'takedown', 'impersonation', 'correction']), name: text(100, 2), contact: text(150, 5),
    content_url: text(500, 0).default(''), description: text(3000, 20),
  }),
}, async ({ user, body }) => {
  const row = await db.insert('grievances', { user_id: user?.id ?? null, ...body, status: 'open', resolution: '' })
  return { id: row.id, status: row.status }
})

// ───────────── Staff ─────────────
const a = api('admin')
export const moderationAdminRouter = a.router
const isStaff = (tx, userId) => tx.exists('user_roles', { user_id: userId })

/** Changes the content or account, and records the action, audit entry and notification together. */
async function act(tx, req, { action, type, targetId, subject, reason, days, reportId }) {
  if (action === 'restrict' || action === 'suspend') {
    if (!subject) throw badRequest('There is no account to restrict.')
    if (subject === req.user.id || (!can(req.user, '*') && await isStaff(tx, subject))) throw forbidden('You cannot restrict this account.')
    const row = await tx.change('users', { id: subject, status: { $ne: 'deleted' } }, {
      $set: { status: action === 'restrict' ? 'restricted' : 'suspended', status_reason: reason, restricted_until: action === 'restrict' && days ? new Date(Date.now() + days * 86_400_000) : null },
    })
    if (!row) throw conflict('This account no longer exists.')
    if (action === 'suspend') await revokeSessions(tx, subject, 'suspended')
  } else if (['hide', 'remove', 'restore'].includes(action)) {
    if (type === 'post' || type === 'comment') {
      const collection = type === 'post' ? 'posts' : 'comments'
      const status = { hide: 'hidden', remove: 'removed', restore: 'published' }[action]
      await lock(tx, `${type}:${targetId}`)
      const before = await tx.one(collection, { id: targetId })
      if (!before) throw notFound('Content')
      if (before.moderation_note === 'Deleted by author') throw conflict('The author has already deleted this.')
      if (before.status === status) throw conflict(`This is already ${status}.`)
      await tx.update(collection, { id: targetId }, { $set: { status, moderation_note: action === 'restore' ? null : reason } })
      if (type === 'post' && action === 'restore' && before.status === 'pending') await afterPublish(tx, before)
    } else if (type === 'job' && action !== 'restore') {
      if (!(await tx.change('jobs', { id: targetId, status: 'approved' }, { $set: { status: 'rejected', review_reason: reason } }))) throw conflict('This job is not live.')
    } else if (type === 'club') {
      const row = action === 'restore'
        ? await tx.change('fan_clubs', { id: targetId, status: 'suspended' }, { $set: { status: 'approved', review_reason: reason } })
        : await tx.change('fan_clubs', { id: targetId, status: 'approved' }, { $set: { status: 'suspended', review_reason: reason } })
      if (!row) throw conflict('The club cannot be changed that way.')
    } else {
      throw badRequest('This action does not apply here. Warn, restrict or suspend the account instead.')
    }
  }
  const saved = await tx.insert('moderation_actions', {
    report_id: reportId ?? null, actor_id: req.user.id, subject_user_id: subject ?? null, target_type: type, target_id: targetId, action, reason,
  })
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
  const match = { ...where({ status: query.status }), ...(!can(user, '*') && { $or: [{ assigned_to: null }, { assigned_to: user.id }] }) }
  return paginatePipeline('reports', [
    { $match: match },
    { $addFields: { closed: { $cond: [{ $eq: ['$status', 'resolved'] }, 1, 0] } } },
    { $sort: { closed: 1, priority: -1, created_at: 1, id: 1 } },
    { $project: { closed: 0 } },
  ], query, {
    map: async (rows) => {
      const names = await namesOf(rows.flatMap((x) => [x.reporter_id, x.subject_user_id, x.assigned_to]))
      return Promise.all(rows.map(async ({ open_key: _k, ...x }) => ({
        ...x, reporter: names.get(x.reporter_id) ?? null, subject: names.get(x.subject_user_id) ?? null, assignee: names.get(x.assigned_to) ?? null,
        total_reports: await db.count('reports', { target_type: x.target_type, target_id: x.target_id }),
        prior_actions: x.subject_user_id ? await db.count('moderation_actions', { subject_user_id: x.subject_user_id, action: { $ne: 'no_action' } }) : 0,
      })))
    },
  })
})

a.post('/admin/reports/:id/assign', {
  summary: 'Take a report. A Super Admin can assign it to any moderator.', permission: 'reports', params: idParams, body: z.object({ user_id: id.optional() }),
}, ({ req, user, params, body }) => transaction(async (tx) => {
  const assignee = body.user_id ?? user.id
  const admin = can(user, '*')
  if (assignee !== user.id) {
    if (!admin) throw forbidden('Only a Super Admin can assign reports to other people.')
    if (!(await tx.exists('user_roles', { user_id: assignee, role: { $in: ['moderator', 'super_admin'] } }))) throw badRequest('This person is not a moderator.')
  }
  const row = await tx.change('reports', {
    id: params.id, status: { $ne: 'resolved' }, ...(!admin && { $or: [{ assigned_to: null }, { assigned_to: assignee }] }),
  }, { $set: { assigned_to: assignee, status: 'in_review' } })
  if (!row) throw conflict('This report is closed, or someone else has taken it.')
  await audit(tx, req, 'report.assign', 'report', row.id, '', { assignee })
  return { assigned_to: assignee }
}))

a.post('/admin/reports/:id/decision', { summary: 'Decide a report assigned to you', permission: 'reports', params: idParams, body: outcomeBody }, ({ req, user, params, body }) => transaction(async (tx) => {
  await lock(tx, `report:${params.id}`)
  const report = await tx.one('reports', { id: params.id })
  if (!report) throw notFound('Report')
  if (report.status === 'resolved') throw conflict('This report has already been decided.')
  if (!can(user, '*') && report.assigned_to !== user.id) throw forbidden('Take this report before deciding it.')
  if (report.reporter_id === user.id || report.subject_user_id === user.id) throw forbidden('You are involved in this report, so someone else must decide it.')
  // Removed content can be reported by several people. Repeating the same action just closes each report.
  const alreadyDone = ['hide', 'remove'].includes(body.action) && await tx.exists('reports', {
    target_type: report.target_type, target_id: report.target_id, status: 'resolved', outcome: body.action, resolved_at: { $gt: report.created_at },
  })
  if (!alreadyDone) {
    await act(tx, req, {
      action: body.action, type: report.target_type, targetId: report.target_id, subject: report.subject_user_id, reason: body.reason, days: body.days, reportId: report.id,
    })
  }
  await tx.update('reports', { id: report.id }, {
    $set: { status: 'resolved', outcome: body.action, outcome_reason: body.reason, resolved_at: new Date(), assigned_to: report.assigned_to ?? user.id },
    $unset: { open_key: '' },
  })
  await notify(tx, report.reporter_id, 'report_closed', {}, `report:${report.id}`)
  return { outcome: body.action }
}))

a.get('/admin/content', {
  summary: 'Posts and comments waiting for review, or hidden or removed', permission: 'content', paginated: true,
  query: pageQuery.extend({ status: z.enum(['pending', 'hidden', 'removed']).default('pending'), type: z.enum(['post', 'comment']).default('post') }),
}, ({ query }) => paginate(query.type === 'post' ? 'posts' : 'comments', { status: query.status, moderation_note: { $ne: 'Deleted by author' } }, query, {
  map: async (rows) => {
    const names = await namesOf(rows.map((t) => t.author_id))
    return rows.map((t) => ({
      id: t.id, body: t.body, status: t.status, moderation_note: t.moderation_note ?? null, created_at: t.created_at, author_id: t.author_id,
      author: names.get(t.author_id), type: query.type,
    }))
  },
}))
a.post('/admin/content/:type/:id', {
  summary: 'Approve (restore), hide or remove a post or comment', permission: 'content',
  params: z.object({ type: z.enum(['post', 'comment']), id }), body: reasonBody.extend({ action: z.enum(['restore', 'hide', 'remove']) }),
}, ({ req, params, body }) => transaction(async (tx) => {
  const row = await tx.one(params.type === 'post' ? 'posts' : 'comments', { id: params.id })
  if (!row) throw notFound('Content')
  await act(tx, req, { action: body.action, type: params.type, targetId: params.id, subject: row.author_id, reason: body.reason })
  return { ok: true }
}))

a.get('/admin/moderation-history', { summary: 'Every moderation action', permission: 'reports', query: pageQuery.extend({ user_id: id.optional() }), paginated: true }, ({ query }) =>
  paginate('moderation_actions', where({ subject_user_id: query.user_id }), query, {
    map: async (rows) => {
      const names = await namesOf(rows.flatMap((m) => [m.actor_id, m.subject_user_id]))
      return rows.map((m) => ({ ...m, actor: names.get(m.actor_id) ?? null, subject: names.get(m.subject_user_id) ?? null }))
    },
  }))

a.get('/admin/appeals', { summary: 'Appeals', permission: 'reports', query: pageQuery.extend({ status: z.enum(['open', 'upheld', 'overturned']).optional() }), paginated: true }, ({ query }) =>
  paginatePipeline('appeals', [
    { $match: where({ status: query.status }) },
    { $addFields: { waiting: { $cond: [{ $eq: ['$status', 'open'] }, 1, 0] } } },
    { $sort: { waiting: -1, created_at: 1, id: 1 } },
    { $project: { waiting: 0 } },
  ], query, {
    map: async (rows) => {
      const actions = await byId('moderation_actions', rows.map((x) => x.action_id))
      const names = await namesOf([...rows.map((x) => x.user_id), ...[...actions.values()].map((m) => m.actor_id)])
      return rows.map((x) => {
        const m = actions.get(x.action_id)
        return {
          ...x, action: m?.action, reason: m?.reason, target_type: m?.target_type, target_id: m?.target_id, actor_id: m?.actor_id,
          member: names.get(x.user_id), decided_by_moderator: names.get(m?.actor_id) ?? null,
        }
      })
    },
  }))

a.post('/admin/appeals/:id/decision', {
  summary: 'Uphold or overturn a decision. Overturning it reverses the action. Only a Super Admin can review their own decision.', permission: 'reports',
  params: idParams, body: reasonBody.extend({ overturn: z.boolean() }),
}, ({ req, user, params, body }) => transaction(async (tx) => {
  await lock(tx, `appeal:${params.id}`)
  const appeal = await tx.one('appeals', { id: params.id, status: 'open' })
  if (!appeal) throw conflict('This appeal has already been decided.')
  const m = await tx.one('moderation_actions', { id: appeal.action_id })
  if (m.actor_id === user.id && !can(user, '*')) throw forbidden('Someone else must review an appeal against your decision.')
  const status = body.overturn ? 'overturned' : 'upheld'
  if (body.overturn) {
    if (['hide', 'remove', 'super_hide'].includes(m.action)) {
      if (m.target_type === 'job') {
        // Jobs always go back through Super Admin approval.
        await tx.update('jobs', { id: m.target_id, status: 'rejected' }, { $set: { status: 'pending' } })
      } else {
        await act(tx, req, { action: 'restore', type: m.target_type, targetId: m.target_id, subject: appeal.user_id, reason: body.reason })
      }
    } else if (['restrict', 'suspend'].includes(m.action)) {
      await tx.update('users', { id: appeal.user_id, status: m.action === 'restrict' ? 'restricted' : 'suspended' },
        { $set: { status: 'active', status_reason: null, restricted_until: null } })
    }
  }
  await tx.update('appeals', { id: appeal.id }, { $set: { status, decision_reason: body.reason, decided_by: user.id, decided_at: new Date() } })
  await notify(tx, appeal.user_id, 'appeal', { status, reason: body.reason }, `appeal:${appeal.id}`)
  await audit(tx, req, `appeal.${status}`, 'appeal', appeal.id, body.reason)
  return { status }
}))

a.get('/admin/grievances', { summary: 'Grievance, takedown, impersonation and correction requests', permission: 'grievances', query: pageQuery.extend({ status: text(20, 0).optional() }), paginated: true }, ({ query }) =>
  paginatePipeline('grievances', [
    { $match: where({ status: query.status }) },
    { $addFields: { waiting: { $cond: [{ $in: ['$status', ['open', 'in_progress']] }, 1, 0] } } },
    { $sort: { waiting: -1, created_at: 1, id: 1 } },
    { $project: { waiting: 0 } },
  ], query))
a.patch('/admin/grievances/:id', {
  summary: 'Update a request and record the outcome', permission: 'grievances', params: idParams,
  body: z.object({ status: z.enum(['in_progress', 'resolved', 'rejected']), resolution: text(2000, 3) }),
}, ({ req, params, body }) => transaction(async (tx) => {
  const row = await tx.change('grievances', { id: params.id }, { $set: { status: body.status, resolution: body.resolution } })
  if (!row) throw notFound('Request')
  await audit(tx, req, `grievance.${body.status}`, 'grievance', row.id, body.resolution)
  return row
}))
