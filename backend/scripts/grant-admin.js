// Makes someone a Super Admin: npm run grant-admin -- +919876543210
// Needed once, for the first admin. After that, manage roles in the admin panel.
import { pool, transaction } from '../src/db/index.js'
import { migrate } from '../src/db/migrate.js'
import { audit, randomCode } from '../src/lib/util.js'

const phone = process.argv[2]
if (!/^\+[1-9]\d{7,14}$/.test(phone ?? '')) {
  console.error('Usage: npm run grant-admin -- +919876543210')
  process.exit(1)
}
await migrate()
await transaction(async (tx) => {
  let user = await tx.one('SELECT id FROM users WHERE phone = $1', [phone])
  if (!user) {
    user = await tx.one('INSERT INTO users (phone, referral_code) VALUES ($1,$2) RETURNING id', [phone, randomCode()])
    await tx.query("INSERT INTO user_profiles (user_id, username, display_name) VALUES ($1,$2,'Super Admin')", [user.id, `fan_${randomCode(10).toLowerCase()}`])
  }
  await tx.query("INSERT INTO user_roles (user_id, role) VALUES ($1,'super_admin') ON CONFLICT DO NOTHING", [user.id])
  await audit(tx, null, 'user.grant_super_admin_cli', 'user', user.id, 'Granted from the command line')
})
console.log('Done. They can now sign in to the admin panel with a WhatsApp code.')
await pool.end()
