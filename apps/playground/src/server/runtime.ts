import { createDb } from '../db'
import { createApp } from './app'
import { createAuth } from './auth'

const DEV_SECRET = 'admin-kit-playground-dev-secret-not-for-production'

function secret(): string {
  const value = process.env.BETTER_AUTH_SECRET
  if (value) return value
  if (process.env.NODE_ENV === 'production') {
    throw new Error('BETTER_AUTH_SECRET is required when NODE_ENV=production')
  }
  return DEV_SECRET
}

// One app per server process, created on first request so that importing this
// module (the route tree does, during the build) never opens the database.
let app: Promise<ReturnType<typeof createApp>> | undefined

export function getApp() {
  app ??= createDb(process.env.DATABASE_URL ?? 'file:./local.db').then((db) =>
    createApp(
      createAuth(db, {
        baseURL: process.env.BETTER_AUTH_URL ?? 'http://localhost:3000',
        secret: secret(),
        adminToken: process.env.ADMIN_KIT_TOKEN,
        waitlistReferrals: process.env.WAITLIST_REFERRALS !== 'off',
      }),
    ),
  )
  return app
}
