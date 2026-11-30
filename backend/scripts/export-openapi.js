import { writeFile } from 'node:fs/promises'
import { pool } from '../src/db/index.js'
import '../src/app.js'
import { openapi } from '../src/lib/route.js'

const spec = openapi()
await writeFile(new URL('../../docs/openapi.json', import.meta.url), `${JSON.stringify(spec, null, 2)}\n`)
console.log(`Wrote docs/openapi.json with ${Object.values(spec.paths).reduce((n, p) => n + Object.keys(p).length, 0)} endpoints`)
await pool.end()
