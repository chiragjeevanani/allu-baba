import crypto from 'node:crypto'
import { config } from '../config.js'
import { callProvider } from '../lib/util.js'

export const generateOtp = () =>
  config.OTP_PROVIDER === 'mock' ? config.DEV_OTP_CODE : String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')

/** Sends an approved WhatsApp authentication template. There is deliberately no SMS fallback. */
export async function sendOtp(phone, code) {
  if (config.OTP_PROVIDER === 'mock') return
  await callProvider('WhatsApp', `https://graph.facebook.com/${config.WHATSAPP_API_VERSION}/${config.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${config.WHATSAPP_ACCESS_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp', to: phone.replace('+', ''), type: 'template',
      template: {
        name: config.WHATSAPP_OTP_TEMPLATE, language: { code: 'en_US' },
        components: [
          { type: 'body', parameters: [{ type: 'text', text: code }] },
          { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
        ],
      },
    }),
  })
}
