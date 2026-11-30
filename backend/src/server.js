import { app } from './app.js'
import { config } from './config.js'
import { pool } from './db/index.js'
import { migrate } from './db/migrate.js'
import { log } from './lib/util.js'
import { startScheduler } from './scheduler.js'

await migrate()
const server = app.listen(config.PORT, (error) => {
  if (error) throw error
  log('info', 'API started', { port: config.PORT, env: config.env, demo: config.demo, otp: config.OTP_PROVIDER, payments: config.PAYMENT_PROVIDER, push: config.pushEnabled })
})
const stopScheduler = startScheduler()

let stopping = false
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (stopping) return
    stopping = true
    log('info', 'shutting down')
    setTimeout(() => process.exit(1), 15_000).unref()
    server.close(async () => {
      await stopScheduler()
      await pool.end()
      process.exit(0)
    })
  })
}
