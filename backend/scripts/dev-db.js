// Runs a real local MongoDB replica set without installing one. Data is kept in backend/.mongodata. Development only.
// A replica set is needed because the API uses transactions, as MongoDB Atlas does.
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { MongoMemoryReplSet } from 'mongodb-memory-server'

const dbPath = fileURLToPath(new URL('../.mongodata', import.meta.url))
mkdirSync(dbPath, { recursive: true })
await MongoMemoryReplSet.create({
  replSet: { count: 1, name: 'rs0', storageEngine: 'wiredTiger' },
  instanceOpts: [{ port: 27027, dbPath, ip: '127.0.0.1' }],
})
console.log('MongoDB is ready at mongodb://127.0.0.1:27027/?replicaSet=rs0. Press Ctrl+C to stop it.')
setInterval(() => {}, 60_000)
