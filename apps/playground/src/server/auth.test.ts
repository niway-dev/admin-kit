import { beforeAll, describe, expect, it } from 'vitest'
import { createDb } from '../db'
import { createApp } from './app'
import { createAuth } from './auth'

const ORIGIN = 'http://localhost:3000'
const credentials = { name: 'Ada', email: 'ada@example.com', password: 'correct-horse-battery' }

function post(app: ReturnType<typeof createApp>, path: string, body: unknown, cookie?: string) {
  return app.request(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  })
}

describe('playground auth', () => {
  let app: ReturnType<typeof createApp>

  beforeAll(async () => {
    const db = await createDb('file::memory:')
    app = createApp(
      createAuth(db, { baseURL: ORIGIN, secret: 'test-secret-test-secret-test-secret' }),
    )
  })

  it('serves health and reports the bundled kit', async () => {
    const res = await app.request(`${ORIGIN}/api/health`)
    expect(await res.json()).toEqual({ ok: true, kit: '@admin-kit/core' })
  })

  it('signs up, then signs in and reads the session', async () => {
    const signUp = await post(app, '/api/auth/sign-up/email', credentials)
    expect(signUp.status).toBe(200)

    const signIn = await post(app, '/api/auth/sign-in/email', {
      email: credentials.email,
      password: credentials.password,
    })
    expect(signIn.status).toBe(200)
    const cookie = signIn.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ')

    const session = await app.request(`${ORIGIN}/api/auth/get-session`, { headers: { cookie } })
    const body = (await session.json()) as { user: { email: string; role: string } }
    expect(body.user.email).toBe(credentials.email)
    // The admin plugin's default role proves its columns exist in the schema.
    expect(body.user.role).toBe('user')
  })

  it('rejects a wrong password', async () => {
    const res = await post(app, '/api/auth/sign-in/email', {
      email: credentials.email,
      password: 'not-the-password',
    })
    expect(res.status).toBe(401)
  })
})
