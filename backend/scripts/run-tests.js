// Runs the tests against a new, temporary PostgreSQL server, which is deleted afterwards.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import EmbeddedPostgres from 'embedded-postgres'

const root = fileURLToPath(new URL('..', import.meta.url))
const temp = await mkdtemp(path.join(tmpdir(), 'allu-test-'))
const port = 55000 + Math.floor(Math.random() * 900)
const server = new EmbeddedPostgres({
  databaseDir: path.join(temp, 'pg'), port, user: 'postgres', password: 'postgres', persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C'], postgresFlags: ['-h', '127.0.0.1'], onLog: () => {},
})
let code = 1
try {
  await server.initialise()
  await server.start()
  const secret = () => randomBytes(32).toString('hex')
  const child = spawn(process.execPath, ['--test', '--test-concurrency=1', 'tests/*.test.js'], {
    cwd: root, stdio: 'inherit',
    env: {
      ...process.env, NODE_ENV: 'test', DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${port}/postgres`, DATABASE_SSL: 'false',
      PUBLIC_API_URL: 'http://localhost:4000', JWT_SECRET: secret(), HASH_SECRET: secret(), MEDIA_SECRET: secret(),
      OTP_PROVIDER: 'mock', DEV_OTP_CODE: '123456', PAYMENT_PROVIDER: 'mock', STORAGE_PROVIDER: 'local', STORAGE_DIR: path.join(temp, 'uploads'),
      FCM_PROJECT_ID: '', FCM_CLIENT_EMAIL: '', FCM_PRIVATE_KEY: '',
    },
  })
  code = await new Promise((resolve) => child.on('exit', (c) => resolve(c ?? 1)))
} finally {
  await server.stop()
  await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => console.warn(`Could not delete ${temp}`))
}
process.exit(code)
