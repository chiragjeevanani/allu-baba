import jwt from 'jsonwebtoken'
import { config } from '../config.js'
import { callProvider } from '../lib/util.js'

let cached = { token: null, until: 0 }

async function accessToken() {
  if (cached.until > Date.now()) return cached.token
  const assertion = jwt.sign({ scope: 'https://www.googleapis.com/auth/firebase.messaging' }, config.FCM_PRIVATE_KEY.replace(/\\n/g, '\n'), {
    algorithm: 'RS256', issuer: config.FCM_CLIENT_EMAIL, audience: 'https://oauth2.googleapis.com/token', expiresIn: 3600,
  })
  const r = await callProvider('Firebase', 'https://oauth2.googleapis.com/token', {
    method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  })
  cached = { token: r.access_token, until: Date.now() + (r.expires_in - 120) * 1000 }
  return cached.token
}

/** Returns 'sent', or 'invalid_token' when the token should be deleted. Throws for failures worth retrying. */
export async function sendPush(deviceToken, { title, body, data }) {
  try {
    await callProvider('Firebase', `https://fcm.googleapis.com/v1/projects/${config.FCM_PROJECT_ID}/messages:send`, {
      method: 'POST',
      headers: { authorization: `Bearer ${await accessToken()}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        message: {
          token: deviceToken, notification: { title, body },
          data: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v)])),
          android: { priority: 'HIGH', notification: { channel_id: 'default' } },
        },
      }),
    })
    return 'sent'
  } catch (e) {
    if (e.providerStatus === 404 || e.providerBody?.error?.details?.some((d) => d.errorCode === 'UNREGISTERED')) return 'invalid_token'
    throw e
  }
}
