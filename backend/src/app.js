import crypto from 'node:crypto'
import cookieParser from 'cookie-parser'
import cors from 'cors'
import express from 'express'
import helmet from 'helmet'
import swaggerUi from 'swagger-ui-express'
import { config } from './config.js'
import { client, connect } from './db/index.js'
import { openapi } from './lib/route.js'
import { log, notFound } from './lib/util.js'
import { authenticate } from './middleware/auth.js'
import { errorHandler } from './middleware/error.js'
import admin from './modules/admin.js'
import auth from './modules/auth.js'
import clubs, { clubsAdminRouter } from './modules/clubs.js'
import { catalogueRouter, liveRouter, ottRouter, ticketsRouter, tvRouter, youtubeRouter } from './modules/content.js'
import { appRouter, mediaRouter, notificationsRouter, pointsRouter, referralsRouter } from './modules/engagement.js'
import moderation, { moderationAdminRouter } from './modules/moderation.js'
import payments, { fotdRouter, paymentsAdminRouter, subscriptionsRouter, webhookRouter } from './modules/payments.js'
import { jobsRouter, newsRouter, publishingAdminRouter } from './modules/publishing.js'
import resources from './modules/resources.js'
import posts, { commentsRouter, followsRouter, reactionsRouter } from './modules/social.js'
import users, { profilesRouter } from './modules/users.js'

export const app = express()
app.set('trust proxy', config.TRUST_PROXY_HOPS)
app.disable('x-powered-by')

app.use((req, res, next) => {
  req.id = crypto.randomUUID()
  res.set('X-Request-Id', req.id)
  const started = Date.now()
  // Logs the path without its query string, which can hold signed media links.
  res.on('finish', () => log('info', 'request', { requestId: req.id, method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - started }))
  next()
})
app.use(helmet({
  // The development checkout form posts back to this API. Plain http cannot be upgraded on a local network.
  contentSecurityPolicy: { directives: { 'upgrade-insecure-requests': config.isProduction ? [] : null } },
}))
app.use(cors({ origin: config.corsOrigins, credentials: true, exposedHeaders: ['X-Request-Id'] }))

app.get('/health', async (_req, res) => {
  try {
    await connect()
    await client.db().command({ ping: 1 })
    res.json({ status: 'ok' })
  } catch {
    res.status(503).json({ status: 'database unavailable' })
  }
})

app.use('/api/v1', webhookRouter) // reads the raw body, so it comes before the JSON parser
app.use(express.json({ limit: '200kb' }))
app.use(cookieParser())
app.use('/api/v1', authenticate)
app.use('/api/v1', (req, res, next) => {
  if (req.method === 'GET') res.set('Cache-Control', 'private, no-store') // media sets its own value
  next()
})

for (const router of [
  auth, users, profilesRouter, posts, commentsRouter, reactionsRouter, followsRouter, clubs, catalogueRouter, ticketsRouter, ottRouter, youtubeRouter, tvRouter, liveRouter,
  jobsRouter, newsRouter, subscriptionsRouter, fotdRouter, payments, pointsRouter, referralsRouter, notificationsRouter, mediaRouter, appRouter, moderation,
  admin, clubsAdminRouter, publishingAdminRouter, moderationAdminRouter, paymentsAdminRouter, resources,
]) app.use('/api/v1', router)

const spec = openapi()
app.get('/openapi.json', (_req, res) => res.json(spec))
app.use('/docs', swaggerUi.serve, swaggerUi.setup(spec))
app.use(() => { throw notFound('Endpoint') })
app.use(errorHandler)
