import crypto from 'node:crypto'
import { MongoClient } from 'mongodb'
import { config } from '../config.js'

// MongoDB, through a small layer that every module uses in the same way inside and outside a transaction.
// Documents keep the UUID the API uses as both _id and id, so responses look exactly as before.

export const client = new MongoClient(config.MONGODB_URI, { maxPoolSize: 20, serverSelectionTimeoutMS: 15_000 })
let database
let connecting

/** Connects once. Every query waits for this, so callers never need to. */
export function connect() {
  connecting ??= client.connect().then(() => { database = client.db(config.MONGODB_DB) })
  return connecting
}
export const close = async () => { await client.close(); connecting = undefined }

// Collections whose entries can never change. Corrections are new, opposite entries.
const APPEND_ONLY = new Set(['points_ledger', 'audit_logs'])
// Collections with an updated_at field, which is kept up to date on every change.
const TOUCHED = new Set([
  'users', 'user_profiles', 'celebrities', 'movies', 'fan_clubs', 'fan_club_members', 'posts', 'grievances', 'payments', 'refunds',
  'subscription_plans', 'subscriptions', 'fan_of_day_slots', 'fan_of_day_bookings', 'ott_releases', 'jobs', 'news_articles',
  'points_redemptions', 'referrals', 'app_settings', 'legal_pages',
])

export const newId = () => crypto.randomUUID()
const strip = (doc) => {
  if (!doc) return doc ?? null
  const { _id, ...rest } = doc
  return rest
}
function touch(name, update) {
  if (!TOUCHED.has(name)) return update
  const set = update.$set ?? {}
  return { ...update, $set: { updated_at: new Date(), ...set } }
}
function guard(name) {
  if (APPEND_ONLY.has(name)) throw new Error(`${name} is append-only`)
}

/** The methods each module uses. With a session, everything runs inside that transaction. */
function handle(session) {
  const o = (extra = {}) => (session ? { ...extra, session } : extra)
  const col = (name) => database.collection(name)
  const ready = async () => { if (!database) await connect() }
  return {
    session,
    col: (name) => col(name),
    async find(name, filter = {}, { sort, limit, skip, projection } = {}) {
      await ready()
      const cursor = col(name).find(filter, o({ projection: { _id: 0, ...projection } }))
      if (sort) cursor.sort(sort)
      if (skip) cursor.skip(skip)
      if (limit) cursor.limit(limit)
      return cursor.toArray()
    },
    async one(name, filter, { sort, projection } = {}) {
      await ready()
      return strip(await col(name).findOne(filter, o({ sort, projection: { _id: 0, ...projection } })))
    },
    async count(name, filter = {}) { await ready(); return col(name).countDocuments(filter, o()) },
    async exists(name, filter) { await ready(); return Boolean(await col(name).findOne(filter, o({ projection: { _id: 1 } }))) },
    /** Stored documents lose _id like everywhere else. Grouped results keep it, because it holds the group's key. */
    async aggregate(name, pipeline) {
      await ready()
      return (await col(name).aggregate(pipeline, o()).toArray()).map((d) => (d.id !== undefined ? strip(d) : d))
    },
    async distinct(name, field, filter = {}) { await ready(); return col(name).distinct(field, filter, o()) },
    /** Inserts and returns the document. Adds id, created_at and updated_at when they are missing. */
    async insert(name, doc) {
      await ready()
      const id = doc.id ?? (doc._id === undefined ? newId() : undefined)
      const now = new Date()
      const full = {
        ...(id !== undefined && { _id: id, id }), ...(TOUCHED.has(name) && { updated_at: now }), created_at: now, ...doc,
      }
      await col(name).insertOne(full, o())
      return strip(full)
    },
    async insertMany(name, docs) {
      await ready()
      if (!docs.length) return []
      const now = new Date()
      const full = docs.map((doc) => {
        const id = doc.id ?? newId()
        return { _id: id, id, ...(TOUCHED.has(name) && { updated_at: now }), created_at: now, ...doc }
      })
      await col(name).insertMany(full, o())
      return full.map(strip)
    },
    /**
     * Inserts unless a document matching key already exists, like INSERT ... ON CONFLICT DO NOTHING.
     * Returns the new document, or null when one was already there.
     */
    async insertIfNew(name, key, doc) {
      await ready()
      const id = doc.id ?? newId()
      const now = new Date()
      const full = { _id: id, id, ...(TOUCHED.has(name) && { updated_at: now }), created_at: now, ...key, ...doc }
      const result = await col(name).updateOne(key, { $setOnInsert: full }, o({ upsert: true }))
      return result.upsertedCount ? strip(full) : null
    },
    async update(name, filter, update) { guard(name); await ready(); return (await col(name).updateOne(filter, touch(name, update), o())).modifiedCount },
    async updateMany(name, filter, update) { guard(name); await ready(); return (await col(name).updateMany(filter, touch(name, update), o())).modifiedCount },
    /** Updates one document and returns it as it is afterwards, or null when nothing matched. */
    async change(name, filter, update, { upsert = false, sort } = {}) {
      guard(name)
      await ready()
      return strip(await col(name).findOneAndUpdate(filter, touch(name, update), o({ returnDocument: 'after', upsert, sort, projection: { _id: 0 } })))
    },
    async remove(name, filter) { guard(name); await ready(); return (await col(name).deleteOne(filter, o())).deletedCount },
    async removeMany(name, filter) { guard(name); await ready(); return (await col(name).deleteMany(filter, o())).deletedCount },
  }
}

export const db = handle(null)

/**
 * Runs fn in one transaction. Any thrown error rolls everything back. MongoDB may run fn again when two
 * transactions touch the same document at once, so fn must only change data through tx.
 */
export async function transaction(fn) {
  await connect()
  const session = client.startSession()
  try {
    let result
    await session.withTransaction(async () => { result = await fn(handle(session)) }, {
      readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' },
    })
    return result
  } finally {
    await session.endSession()
  }
}

/**
 * Serialises work on one user (points balance, subscriptions) until the transaction ends, like SELECT ... FOR UPDATE.
 * Writing to the user's document makes any other transaction that does the same wait and retry.
 */
export const lockUser = (tx, userId) => tx.change('users', { id: userId }, { $inc: { lock_version: 1 } })

/**
 * Serialises transactions that use the same key until they end, like PostgreSQL's advisory locks.
 * Used for limits that must hold when requests arrive at the same moment, such as sign-in codes per phone.
 */
export const lock = (tx, key) => tx.col('locks').updateOne({ _id: key }, { $inc: { n: 1 } }, { upsert: true, session: tx.session })

/** True for MongoDB's duplicate key error, which a unique index raises. */
export const isDuplicate = (error) => error?.code === 11000 || error?.errorResponse?.code === 11000
