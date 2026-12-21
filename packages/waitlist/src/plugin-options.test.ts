import type { IdentityPort } from '@admin-kit/core'
import type { BetterAuthCtx } from '@admin-kit/core/adapters/better-auth'
import { testCaptcha } from '@admin-kit/core/providers/captcha'
import { describe, expect, it } from 'vitest'
import { waitlist } from './plugin'
import { createHarness } from './test-harness'

// The experimental `captcha` and `identity` options of the Better Auth plugin.

describe('waitlist() captcha option', () => {
  it('verifies the x-captcha-response header on join, and leaves other routes alone', async () => {
    const captcha = testCaptcha((input) => input.token === 'good')
    const h = await createHarness(waitlist({ captcha }))

    expect((await h.post('/waitlist/join', { email: 'a@example.com' })).status).toBe(400)
    const refused = await h.post(
      '/waitlist/join',
      { email: 'a@example.com' },
      { 'x-captcha-response': 'bad' },
    )
    expect(refused.status).toBe(403)
    const joined = await h.post(
      '/waitlist/join',
      { email: 'a@example.com' },
      { 'x-captcha-response': 'good' },
    )
    expect(joined.status).toBe(200)
    expect(captcha.tokens).toEqual(['bad', 'good'])

    const admin = await h.sessionFor('admin@example.com', 'admin')
    await h.auth.api.waitlistStats({ headers: admin })
    expect(captcha.tokens).toHaveLength(2)
  })
})

describe('waitlist() identity option', () => {
  it('takes the caller from the identity instead of the Better Auth session', async () => {
    const operator = { id: 'op-1', email: 'ops@example.com', role: 'admin', emailVerified: true }
    const identity: IdentityPort<BetterAuthCtx> = {
      id: 'header-test',
      getUser: async (ctx) => (ctx.request?.headers.get('x-operator') === 'yes' ? operator : null),
    }
    const h = await createHarness(waitlist({ identity }))
    const stats = (headers: Record<string, string>) =>
      h.auth.handler(new Request(`${h.ORIGIN}/api/auth/waitlist/stats`, { headers }))

    expect((await stats({ 'x-operator': 'yes' })).status).toBe(200)
    // A real Better Auth admin session no longer counts: the identity replaced it.
    const session = await h.sessionFor('admin@example.com', 'admin')
    expect((await stats(Object.fromEntries(session))).status).toBe(401)

    // The status fallback reads the same identity: the operator joined, so it sees its entry.
    await h.auth.api.waitlistJoin({ body: { email: operator.email } })
    const status = (headers: Record<string, string>) =>
      h.auth.handler(new Request(`${h.ORIGIN}/api/auth/waitlist/status`, { headers }))
    expect((await status({})).status).toBe(401)
    const mine = await status({ 'x-operator': 'yes' })
    expect(await mine.json()).toMatchObject({ email: operator.email, status: 'pending' })
  })
})
