import { createAuth, type Auth } from './auth.server'
import { createDb } from './db.server'

const DEV_SECRET = 'example-tanstack-start-dev-secret-not-for-production'

export const DEFAULT_URL = 'http://localhost:3100'

function secret(): string {
  const value = process.env.BETTER_AUTH_SECRET
  if (value) return value
  if (process.env.NODE_ENV === 'production') {
    throw new Error('BETTER_AUTH_SECRET is required when NODE_ENV=production')
  }
  return DEV_SECRET
}

// One auth instance per server process, created on the first request so that
// importing this module (the route tree does, during the build) never opens
// the database.
let auth: Promise<Auth> | undefined

export function getAuth() {
  auth ??= createDb(process.env.DATABASE_URL ?? 'file:./local.db').then((db) =>
    createAuth(db, { baseURL: process.env.BETTER_AUTH_URL ?? DEFAULT_URL, secret: secret() }),
  )
  return auth
}
