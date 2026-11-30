import { Router } from 'express'
import rateLimit, { ipKeyGenerator } from 'express-rate-limit'
import { z } from 'zod'
import { config } from '../config.js'
import { authorize } from '../middleware/auth.js'

/** Every endpoint is declared through api(), so the OpenAPI document cannot drift from the code. */
export const registry = []

const LIMITS = { read: 300, write: 60, strict: 10 } // requests a minute for each user or IP
const limiters = Object.fromEntries(Object.entries(LIMITS).map(([name, limit]) => [name, rateLimit({
  windowMs: 60_000, limit, standardHeaders: 'draft-8', legacyHeaders: false,
  skip: () => config.isTest,
  keyGenerator: (req) => req.user?.id ?? ipKeyGenerator(req.ip),
  handler: (_req, res) => res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests. Please wait a minute and try again.' } }),
})]))

/**
 * api(tag) returns { router, get, post, put, patch, del }.
 * Each call is get(path, { summary, auth, permission, params, query, body, limit, before, paginated }, handler).
 * The handler's return value is sent as JSON. undefined becomes 204.
 */
export function api(tag) {
  const router = Router()
  const add = (method) => (path, options, handler) => {
    const { auth = 'public', permission, params, query, body, before = [], status = 200 } = options
    const limit = options.limit ?? (method === 'get' ? 'read' : 'write')
    registry.push({ tag, method, path, ...options, auth: permission ? 'staff' : auth, limit, perMinute: LIMITS[limit] })
    router[method](path, limiters[limit], authorize(auth, permission), ...before, async (req, res) => {
      const input = {
        params: params ? params.parse(req.params) : req.params,
        query: query ? query.parse(req.query) : {},
        body: body ? body.parse(req.body ?? {}) : undefined,
      }
      const result = await handler({ req, res, user: req.user ?? null, ...input })
      if (res.headersSent || res.writableEnded) return
      if (result === undefined) res.status(204).end()
      else res.status(status).json(result)
    })
  }
  return { router, get: add('get'), post: add('post'), put: add('put'), patch: add('patch'), del: add('delete') }
}

const json = (schema) => z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any', target: 'openapi-3.0' })
const AUTH_TEXT = {
  public: 'Public. A signed-in user may see more.', user: 'Requires a signed-in user.', member: 'Requires a user who has finished onboarding.',
  contributor: 'Requires an onboarded user whose account is not restricted.',
}

export function openapi() {
  const paths = {}
  for (const r of registry) {
    const path = `/api/v1${r.path.replace(/:(\w+)/g, '{$1}')}`
    const parameters = []
    for (const [where, schema] of [['path', r.params], ['query', r.query]]) {
      if (!schema) continue
      const s = json(schema)
      for (const [name, value] of Object.entries(s.properties ?? {})) {
        parameters.push({ name, in: where, required: where === 'path' || (s.required ?? []).includes(name), schema: value })
      }
    }
    const error = { $ref: '#/components/responses/Error' }
    const success = r.status ?? 200
    ;(paths[path] ??= {})[r.method] = {
      tags: [r.tag], summary: r.summary,
      description: `${r.permission ? `Requires an admin-portal session with the "${r.permission}" permission.` : AUTH_TEXT[r.auth]} Limit: ${r.perMinute} requests a minute.`,
      security: r.auth === 'public' ? [{}, { bearer: [] }] : [{ bearer: [] }],
      parameters,
      ...(r.body && { requestBody: { required: true, content: { 'application/json': { schema: json(r.body) } } } }),
      ...(r.multipart && { requestBody: { required: true, content: { 'multipart/form-data': { schema: r.multipart } } } }),
      responses: {
        [success]: {
          description: 'Success',
          content: { 'application/json': { schema: r.paginated ? { $ref: '#/components/schemas/Page' } : { type: 'object' } } },
        },
        204: { description: 'Success with no content, when there is nothing to return' },
        400: error, 401: error, 403: error, 404: error, 409: error, 429: error,
      },
    }
  }
  return {
    openapi: '3.0.3',
    info: { title: 'ALLU BABA API', version: '1.0.0', description: 'One API for the website, Android app and admin panel. Amounts are in paise.' },
    servers: [{ url: config.PUBLIC_API_URL }],
    paths,
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
      schemas: {
        Page: {
          type: 'object', required: ['items', 'page', 'limit', 'hasMore'],
          properties: { items: { type: 'array', items: { type: 'object' } }, page: { type: 'integer' }, limit: { type: 'integer' }, hasMore: { type: 'boolean' } },
        },
        Error: {
          type: 'object',
          properties: { error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' }, details: {}, requestId: { type: 'string' } } } },
        },
      },
      responses: { Error: { description: 'Error', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } } },
    },
  }
}
