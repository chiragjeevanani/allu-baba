// Makes someone a Super Admin: npm run grant-admin -- +919876543210
// Needed once, for the first admin. After that, manage roles in the admin panel.
import { close, transaction } from '../src/db/index.js'
import { setup } from '../src/db/setup.js'
import { audit } from '../src/lib/util.js'
import { createAccount } from '../src/modules/auth.js'

const phone = process.argv[2]
if (!/^\+[1-9]\d{7,14}$/.test(phone ?? '')) {
  console.error('Usage: npm run grant-admin -- +919876543210')
  process.exit(1)
}
await setup()
await transaction(async (tx) => {
  let user = await tx.one('users', { phone })
  if (!user) {
    user = await createAccount(tx, phone)
    await tx.update('user_profiles', { user_id: user.id }, { $set: { display_name: 'Super Admin' } })
  }
  await tx.insertIfNew('user_roles', { user_id: user.id, role: 'super_admin' }, { scopes: [], granted_by: null })
  await audit(tx, null, 'user.grant_super_admin_cli', 'user', user.id, 'Granted from the command line')
})
console.log('Done. They can now sign in to the admin panel with a WhatsApp code.')
await close()
process.exit(0)
