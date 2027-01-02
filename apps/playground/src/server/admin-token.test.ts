import { describe, expect, it } from 'vitest'
import { createDb } from '../db'
import { createApp } from './app'
import { createAuth } from './auth'

const ORIGIN = 'http://localhost:3000'
const TOKEN = 'playground-token-0123456789abcdef0123'
const ADMIN_ROUTES = ['/waitlist/list', '/early-access/list', '/features/list', '/feedback/list']

async function setup(adminToken?: string) {
  const db = await createDb('file::memory:')
  const app = createApp(
    createAuth(db, {
      baseURL: ORIGIN,
      secret: 'test-secret-test-secret-test-secret',
      adminToken,
    }),
  )
  return (path: string) =>
    app.request(`${ORIGIN}/api/auth${path}`, {
      headers: { authorization: `Bearer ${TOKEN}` },
    })
}

// ADMIN_KIT_TOKEN lets the operator CLI into every add-on but People.
describe('playground admin token', () => {
  it('opens the admin routes of every add-on when it is set', async () => {
    const get = await setup(TOKEN)
    for (const path of ADMIN_ROUTES) expect((await get(path)).status).toBe(200)
  })

  it('gives the token no operation its role does not list', async () => {
    const get = await setup(TOKEN)
    expect((await get('/people/list')).status).toBe(403)
  })

  it('accepts no token when it is unset', async () => {
    const get = await setup()
    for (const path of ADMIN_ROUTES) expect((await get(path)).status).toBe(401)
  })
})
