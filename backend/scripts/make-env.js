// Creates a development .env with new random secrets. Never overwrites an existing file.
import { randomBytes } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'

const example = await readFile(new URL('../.env.example', import.meta.url), 'utf8')
const filled = example.replace(/^(JWT|HASH|MEDIA)_SECRET=$/gm, (line) => line + randomBytes(48).toString('hex'))
try {
  await writeFile(new URL('../.env', import.meta.url), filled, { flag: 'wx' })
  console.log('Created backend/.env for development.')
} catch (e) {
  if (e.code !== 'EEXIST') throw e
  console.log('backend/.env already exists, so it was not changed.')
}
