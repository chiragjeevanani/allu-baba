// Runs a real local PostgreSQL without installing one. Data is kept in backend/.pgdata. Development only.
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import EmbeddedPostgres from 'embedded-postgres'

const databaseDir = fileURLToPath(new URL('../.pgdata', import.meta.url))
const server = new EmbeddedPostgres({
  databaseDir, port: 54329, user: 'postgres', password: 'postgres', persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C'], postgresFlags: ['-h', '127.0.0.1'], onLog: () => {},
})
if (!existsSync(`${databaseDir}/PG_VERSION`)) await server.initialise()
await server.start()
const client = server.getPgClient()
await client.connect()
if (!(await client.query("SELECT 1 FROM pg_database WHERE datname = 'allu_baba'")).rowCount) await client.query('CREATE DATABASE allu_baba')
await client.end()
console.log('PostgreSQL is ready at postgres://postgres:postgres@localhost:54329/allu_baba. Press Ctrl+C to stop it.')
setInterval(() => {}, 60_000)
