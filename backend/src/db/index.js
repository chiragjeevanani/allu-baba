import pg from 'pg'
import { config } from '../config.js'

pg.types.setTypeParser(20, Number) // bigint, used for counts
pg.types.setTypeParser(1082, (v) => v) // keep dates as YYYY-MM-DD so time zones cannot shift them

export const pool = new pg.Pool({
  connectionString: config.DATABASE_URL,
  ssl: config.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined,
  max: 15,
  statement_timeout: 15_000,
})
pool.on('error', (e) => console.error(JSON.stringify({ level: 'error', msg: 'idle database client error', error: e.message })))

const wrap = (client) => ({
  query: (sql, params) => client.query(sql, params),
  many: async (sql, params) => (await client.query(sql, params)).rows,
  one: async (sql, params) => (await client.query(sql, params)).rows[0] ?? null,
})

export const db = wrap(pool)

/** Runs fn in one transaction. Any thrown error rolls everything back. */
export async function transaction(fn) {
  const client = await pool.connect()
  let broken
  try {
    await client.query('BEGIN')
    const result = await fn(wrap(client))
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch((e) => { broken = e })
    throw error
  } finally {
    client.release(broken)
  }
}

/** Serialises work on one user (points balance, subscriptions) until the transaction ends. */
export const lockUser = (tx, userId) => tx.one('SELECT id, status FROM users WHERE id = $1 FOR UPDATE', [userId])
