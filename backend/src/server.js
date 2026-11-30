import { app } from './app.js'
import { config } from './config.js'
import { close } from './db/index.js'
import { setup } from './db/setup.js'
import { log } from './lib/util.js'
import { startScheduler } from './scheduler.js'

await setup()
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
      await close()
      process.exit(0)
    })
  })
}
