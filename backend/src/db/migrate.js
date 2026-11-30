import { readdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { pool, transaction } from './index.js'

const dir = new URL('./migrations/', import.meta.url)

export async function migrate() {
  await pool.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())')
  for (const name of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) {
    await transaction(async (tx) => {
      await tx.query('LOCK TABLE schema_migrations IN EXCLUSIVE MODE') // two deploys cannot race
      if (await tx.one('SELECT 1 FROM schema_migrations WHERE name = $1', [name])) return
      await tx.query(await readFile(new URL(name, dir), 'utf8'))
      await tx.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name])
      console.log(`applied ${name}`)
    })
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await migrate()
  await pool.end()
}
